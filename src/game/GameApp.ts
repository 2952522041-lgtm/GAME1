import * as THREE from 'three';
import { SoundEngine } from '../audio/soundEngine';
import { CIRCUITS, CONTRADICTIONS, DOCUMENTS, TAPES } from '../data/truthTable';
import { BodycamOverlay, configureRealisticRenderer } from '../graphics/bodycamPost';
import { buildBunkerWorld, type BunkerWorld } from '../graphics/worldBuilder';
import { FpsController } from '../player/fpsController';
import {
  applyTapeDecode, canOpenExitAirlock, collectTape, createInitialGameState, discoverDocument,
  getTotalPowerKw, markTerminalAuditViewed, submitForensicProtocol, tickOscilloscopeCapacitor,
  toggleCircuit, TRANSDUCER_RING, triggerExitAirlock, triggerSecretEnding, tryLinkContradiction,
  tryUnlockEvidenceBox, unlockNextHintTier, updateOscilloscope, uvScanDocument,
} from '../systems/puzzleEngine';
import { clearGameState, hasSavedGame, loadGameState, saveGameState } from '../systems/saveSystem';
import { stepThreatDirector } from '../systems/threatDirector';
import type {
  AnomalyEvent, CircuitId, DocumentId, EndingType, EvidenceId, ForensicSubmission, GameState,
  InteractableDef, OverlayType, RoomId, TapeFilterState, TapeId,
} from '../types';
import { OverlayManager, type InspectionId, type Settings } from '../ui/overlays';

type Ending = Exclude<EndingType, 'none'>;
type ReturnView = { view: OverlayType; item?: InspectionId };
const SETTINGS_KEY = 'station_sub07_settings_v1';
const CUT_ORDER: CircuitId[] = ['CORRIDOR_LIGHT', 'ARCHIVE_DECK', 'CHAMBER_LOCK', 'CHAMBER_AMP', 'AIRLOCK_HYDRO', 'CTRL_CORE'];
const UP = new THREE.Vector3(0, 1, 0);
const clamp = THREE.MathUtils.clamp;

interface DebugReader {
  readonly currentRoom: RoomId;
  readonly overlay: OverlayType;
  readonly state: GameState;
  snapshot(): GameState;
  openOverlay?(view: OverlayType, item?: InspectionId): void;
  teleport?(pos: [number, number, number], yaw?: number, pitch?: number): void;
}
declare global { interface Window { readonly __SUB07_DEBUG__?: DebugReader } }

function readSettings(): Settings {
  const defaults = { sensitivity: .002, volume: .8, muted: false };
  try {
    const data = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return {
      sensitivity: Number.isFinite(data.sensitivity) ? clamp(data.sensitivity, .0005, .005) : defaults.sensitivity,
      volume: Number.isFinite(data.volume) ? clamp(data.volume, 0, 1) : defaults.volume,
      muted: typeof data.muted === 'boolean' ? data.muted : defaults.muted,
    };
  } catch { return defaults; }
}

export class GameApp {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(64, 1, .055, 65);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world: BunkerWorld;
  private readonly player: FpsController;
  private readonly sound = new SoundEngine();
  private readonly sensor: BodycamOverlay;
  private readonly ui: OverlayManager;
  private readonly shutter = document.createElement('div');
  private readonly filmCaption = document.createElement('div');
  private readonly filmLight = new THREE.PointLight(0xa4c2cb, 4.5, 7, 2);
  private readonly backupLights: THREE.SpotLight[] = [];
  private readonly direction = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly look = new THREE.Object3D();
  private readonly listenerUp = new THREE.Vector3();
  private readonly uvItems: { id: DocumentId; pos: THREE.Vector3; inks: THREE.MeshStandardMaterial[] }[] = [];
  private readonly listeners = new AbortController();
  private state = createInitialGameState();
  private prefs = readSettings();
  private target: InteractableDef | null = null;
  private readonly history: ReturnView[] = [];
  private scopeMonitor = false;
  private checkpoint = 0;
  private lastPick = -Infinity;
  private lastRender = -Infinity;
  private lastFrame = performance.now();
  private titleTime = 0;
  private frameId = 0;
  private blackoutUntil = 0;
  private prepareRecoveryFrame = false;
  private hiddenAt = 0;
  private film?: { ending: Ending; start: number; stage: number };
  private nativeEscapeAt = -Infinity;
  private dragLookHintShown = false;
  private disposed = false;

  constructor(private readonly root: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    configureRealisticRenderer(this.renderer, this.scene);
    // Three r183 folds the soft PCF kernel into PCFShadowMap.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    const canvas = this.renderer.domElement;
    canvas.className = 'world-canvas'; canvas.tabIndex = -1; canvas.setAttribute('aria-label', '七号静音站第一人称视野');
    root.append(canvas);
    this.world = buildBunkerWorld(this.scene);
    this.player = new FpsController(this.camera, canvas, this.scene, this.world.colliders);
    this.player.setEnabled(false);
    this.player.sensitivity = this.prefs.sensitivity;
    this.sound.setMasterVolume(this.prefs.volume); this.sound.setMuted(this.prefs.muted);
    this.filmLight.position.set(-.65, 2.5, -7.2);
    this.scene.add(this.filmLight);
    this.scene.traverse(node => {
      if (node instanceof THREE.SpotLight && this.world.getRoomAt(node.position.x, node.position.z) === 'PWR-03') {
        this.backupLights.push(node);
      }
    });
    this.prepareUvItems();
    this.sensor = new BodycamOverlay(root, canvas);
    this.shutter.className = 'signal-shutter'; this.shutter.setAttribute('aria-hidden', 'true');
    this.filmCaption.className = 'film-caption'; this.filmCaption.hidden = true;
    root.append(this.shutter, this.filmCaption);
    this.ui = new OverlayManager(root, {
      state: () => this.state, hasSave: hasSavedGame,
      start: () => this.start(false), resumeSave: () => this.start(true), close: () => this.closeOverlay(),
      inspect: id => this.inspect(id), scan: id => this.scan(id),
      inspectLamp: uv => this.sound.playUvHum(uv), flipPaper: () => this.sound.playPaperRustle(),
      circuit: id => {
        this.commit(toggleCircuit(this.state, id)); this.sound.playBreakerSwitch(true);
        this.world.updatePowerVisuals(this.state.circuits, getTotalPowerKw(this.state.circuits), .12);
      },
      playTape: (id, filter) => {
        if (!this.state.circuits.ARCHIVE_DECK || !this.state.collectedTapes.includes(id)) return;
        this.sound.startTapePlayback(TAPES[id], filter); this.decode(id, filter);
      },
      filterTape: (id, filter) => { this.sound.updateTapeFilter(filter); this.decode(id, filter); },
      stopTape: () => this.sound.stopTapePlayback(), tapeSamples: out => this.sound.getTapeAnalyserData(out),
      readAudit: () => {
        if (this.commit(markTerminalAuditViewed(this.state))) this.ui.toast('审计底页已归档 · 三份记录已加入证据板');
      },
      submit: form => this.submit(form),
      tune: dials => {
        if (!this.state.circuits.CTRL_CORE) return;
        const previous = this.state.oscilloscope.mode;
        this.commit(updateOscilloscope(this.state, dials)); this.monitor(this.scopeMonitor);
        if (previous !== 'cancelled' && this.state.oscilloscope.mode === 'cancelled') this.ui.toast('消音锁定 · 储能保持器已充满');
      },
      monitor: on => this.monitor(on), keypadClick: () => this.sound.playKeypadBeep(),
      unlockBox: code => {
        const opened = this.commit(tryUnlockEvidenceBox(this.state, code));
        this.sound.playKeypadBeep(opened);
        if (opened) {
          this.sound.playDoorUnlock(); this.world.setEvidenceBoxOpened(true);
          this.ui.toast('封存箱已开启 · TAPE-C 与 DOC-05 可在箱内检取');
        }
        return opened;
      },
      openExit: () => this.exit(), compare: (a, b) => this.compare(a, b),
      writeNote: notes => this.commit({ ...this.state, notes }),
      unlockHint: id => this.commit(unlockNextHintTier(this.state, id)),
      settings: () => this.prefs, configure: prefs => this.configure(prefs),
      save: () => {
        const saved = saveGameState(this.state);
        this.ui.toast(saved ? '调查记录已保存' : '存档写入失败，请检查本地存储。', saved ? 'green' : 'amber');
      },
    });
    this.ui.show('title');
    const options = { signal: this.listeners.signal };
    canvas.addEventListener('click', () => { if (this.free()) this.lockPointer(); }, options);
    document.addEventListener('keydown', this.keyDown, { ...options, capture: true });
    document.addEventListener('pointerlockchange', this.pointerChange, options);
    document.addEventListener('pointerlockerror', this.showDragLookHint, options);
    document.addEventListener('visibilitychange', this.visibility, options);
    window.addEventListener('resize', this.resize, options);
    window.addEventListener('pagehide', () => this.save(), options);
    this.installDebug(); this.resize();
    this.frameId = requestAnimationFrame(this.frame);
  }

  private prepareUvItems() {
    for (const item of this.world.interactables) {
      const id = item.userData.interactable.id as DocumentId;
      if (!DOCUMENTS[id]?.uvFrontText && !DOCUMENTS[id]?.uvBackText) continue;
      // The fallen badge lies ink-side up under the grate.
      if (id === 'ITEM-BADGE') item.rotateY(Math.PI);
      const inks: THREE.MeshStandardMaterial[] = [];
      item.traverse(part => {
        if (!(part instanceof THREE.Mesh)) return;
        for (const m of Array.isArray(part.material) ? part.material : [part.material])
          if (m instanceof THREE.MeshStandardMaterial && m.emissiveMap) inks.push(m);
      });
      this.uvItems.push({ id, pos: item.getWorldPosition(new THREE.Vector3()), inks });
    }
  }

  private start(resume: boolean) {
    const source = resume ? loadGameState() : createInitialGameState();
    if (!source) { this.ui.toast('未找到可读取的调查存档。', 'amber'); return; }
    if (!resume) clearGameState();
    this.state = { ...source, started: true };
    // A page can close between two relays in the containment sequence.
    if (this.state.ending === 'bad_protocol_zero') {
      for (const feed of CUT_ORDER) if (this.state.circuits[feed]) this.state = toggleCircuit(this.state, feed);
    }
    this.film = undefined; this.blackoutUntil = 0; this.target = null;
    this.root.removeAttribute('data-sequence'); this.filmCaption.hidden = true;
    this.shutter.style.opacity = '0';
    this.renderer.toneMappingExposure = 1.05; this.filmLight.intensity = 0;
    this.monitor(false); this.sound.setMasterVolume(this.prefs.volume);
    this.player.battery = this.state.battery;
    this.player.setPose(this.state.playerPos, this.state.playerYaw, this.state.playerPitch);
    this.player.setFlashlightMode(this.state.flashlightMode);
    this.world.setEvidenceBoxOpened(this.state.evidenceBoxUnlocked);
    for (const tape of Object.values(TAPES)) this.world.setItemCollected(tape.id, this.state.collectedTapes.includes(tape.id));
    this.world.setExitDoorOpenProgress(this.state.ending === 'true_zero_phase' ? 1 : 0);
    this.world.updatePowerVisuals(this.state.circuits, getTotalPowerKw(this.state.circuits), 2);
    this.updateUv(false); this.ui.reset();
    this.history.length = 0;
    this.checkpoint = this.state.elapsedSec; this.lastFrame = performance.now(); this.lastPick = -Infinity;
    this.exchange(this.state.ending === 'none' ? 'none' : 'ending');
    if (this.state.ending === 'none') this.lockPointer();
    this.save();
  }

  private save() { if (this.state.started) saveGameState(this.state); }
  private commit(next: GameState) {
    if (next === this.state) return false;
    this.state = next; this.save(); return true;
  }
  private configure(prefs: Partial<Settings>) {
    this.prefs = { ...this.prefs, ...prefs };
    this.player.sensitivity = this.prefs.sensitivity;
    this.sound.setMasterVolume(this.prefs.volume); this.sound.setMuted(this.prefs.muted);
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.prefs)); } catch { /* Settings still apply for this session. */ }
  }
  private free() { return this.ui.current === 'none' && this.state.started && !this.film && !this.blackoutUntil && this.state.ending === 'none'; }
  private showDragLookHint = () => {
    if (this.dragLookHintShown || this.disposed || !this.free() || this.player.isLocked()) return;
    this.dragLookHintShown = true;
    this.ui.toast('按住鼠标左键拖动，即可转动记录仪视角。', 'amber');
  };
  private lockPointer() {
    if (!this.free()) return;
    void this.sound.unlock().catch(() => this.ui.toast('音频未启动，再次点击画面可恢复监听。', 'amber'));
    void this.player.requestPointerLock().catch(this.showDragLookHint);
  }

  private exchange(view: OverlayType, item?: InspectionId) {
    this.target = null; this.lastPick = this.lastRender = -Infinity;
    this.ui.show(view, item);
    this.player.setEnabled(view === 'none' && !this.film && !this.blackoutUntil);
    if (view !== 'inspect') this.sound.playUvHum(view === 'none' && this.state.flashlightMode === 'uv' && this.state.battery > 0);
  }
  private openBoard() {
    if (this.ui.current === 'inspect' && this.history.at(-1)?.view === 'evidence_board') {
      this.closeOverlay(); return;
    }
    if (this.ui.current !== 'none') this.history.push({ view: this.ui.current, item: this.ui.inspected });
    this.exchange('evidence_board');
  }
  private closeOverlay() {
    if (this.film || this.blackoutUntil) return;
    const dest = this.history.pop() ?? { view: 'none' };
    this.exchange(dest.view, dest.item);
    if (dest.view === 'none') this.lockPointer();
  }
  private pointerChange = () => {
    if (!this.player.isLocked() && this.free()) {
      this.nativeEscapeAt = performance.now(); this.exchange('pause'); this.save();
    }
  };
  private visibility = () => {
    this.lastFrame = performance.now();
    const now = this.lastFrame / 1000;
    if (document.hidden) this.hiddenAt = now;
    else if (this.hiddenAt) {
      const away = now - this.hiddenAt;
      if (this.film) this.film.start += away;
      if (this.blackoutUntil) this.blackoutUntil += away;
      this.hiddenAt = 0;
    }
    if (document.hidden && this.state.started) {
      if (this.free()) this.exchange('pause');
      this.save();
    }
  };
  private keyDown = (e: KeyboardEvent) => {
    if (e.isComposing || !this.state.started) return;
    if (this.film || this.blackoutUntil) { e.preventDefault(); return; }
    const view = this.ui.current;
    if (view === 'ending' || view === 'title' || e.metaKey || e.altKey) return;
    if (e.code === 'Escape') {
      e.preventDefault(); if (e.repeat || performance.now() - this.nativeEscapeAt < 160) return;
      if (view === 'none') { this.exchange('pause'); this.save(); } else this.closeOverlay();
      return;
    }
    const editing = e.target instanceof HTMLElement && e.target.matches('input:not([type=range]),select,textarea,[contenteditable=true]');
    if (e.code === 'Tab' && !e.shiftKey && (!editing || view === 'evidence_board')) {
      e.preventDefault(); if (e.repeat) return;
      if (view === 'evidence_board') this.closeOverlay();
      else this.openBoard();
      return;
    }
    if (editing || e.ctrlKey && view !== 'none' || e.repeat) return;
    if (view !== 'none') { if (this.ui.handleKey(e.key)) e.preventDefault(); return; }
    if (e.code === 'KeyE') { e.preventDefault(); this.interact(); }
    if (e.code === 'KeyF' || e.code === 'KeyU') {
      e.preventDefault();
      const mode = e.code === 'KeyF' ? 'white' : 'uv';
      this.player.setFlashlightMode(this.player.flashlightMode === mode ? 'off' : mode);
      this.state.flashlightMode = this.player.flashlightMode;
      this.sound.playFlashlightClick(); this.sound.playUvHum(this.player.flashlightMode === 'uv' && this.player.battery > 0);
    }
  };

  private inspect(id: InspectionId) {
    if (id in DOCUMENTS) {
      const doc = DOCUMENTS[id as DocumentId];
      if (this.commit(discoverDocument(this.state, doc.id))) this.ui.toast('已发现物证：' + doc.title);
      if (!this.state.discoveredDocuments.includes(doc.id)) return;
    } else if (id in TAPES) {
      const tape = TAPES[id as TapeId];
      if (this.commit(collectTape(this.state, tape.id))) {
        this.world.setItemCollected(tape.id, true); this.ui.toast('已收存录音：' + tape.label);
      }
      if (!this.state.collectedTapes.includes(tape.id)) return;
    }
    if (this.ui.current === 'evidence_board') this.history.push({ view: 'evidence_board' });
    this.sound.playPaperRustle(); this.exchange('inspect', id);
  }
  private scan(id: DocumentId) {
    if (!this.commit(uvScanDocument(this.state, id))) return;
    const message = id === 'ITEM-BADGE' ? '紫外荧光显影：发现隐藏编号 4927'
      : id === 'DOC-06' ? '紫外荧光显影：铜环标定刻线已归档' : '紫外荧光显影：校验笔迹已归档';
    this.ui.toast(message, 'violet');
  }
  private updateUv(active: boolean) {
    const lit = active && this.player.flashlightMode === 'uv' && this.player.battery > 0;
    for (const { id, pos, inks } of this.uvItems) {
      this.offset.copy(pos).sub(this.camera.position);
      const distance = this.offset.length();
      const inBeam = lit && DOCUMENTS[id].roomId === this.state.currentRoom && distance < 2.65
        && this.offset.normalize().dot(this.direction) > Math.cos(.22);
      for (const ink of inks) ink.emissiveIntensity = inBeam ? 2.3 : 0;
      if (inBeam && !this.state.uvScannedDocuments.includes(id)) this.scan(id);
    }
  }
  private decode(id: TapeId, filter: TapeFilterState) {
    if (this.commit(applyTapeDecode(this.state, id, filter))) this.ui.toast('检验完成：' + id + ' 誊录已加入证据板');
  }
  private monitor(active: boolean) {
    this.scopeMonitor = active; const osc = this.state.oscilloscope;
    this.sound.setOscilloscopePreview(active, osc.frequencyHz, osc.phaseDeg, osc.harmonicRatio, osc.residualPercent);
  }
  private compare(a: EvidenceId, b: EvidenceId) {
    const before = this.state.solvedContradictions;
    if (this.commit(tryLinkContradiction(this.state, a, b))) {
      const link = CONTRADICTIONS.find(c => !before.includes(c.id) && this.state.solvedContradictions.includes(c.id))!;
      this.sound.playTerminalKey(); return '矛盾成立。' + link.conclusion;
    }
    const known = CONTRADICTIONS.find(c => before.includes(c.id) && [a, b].includes(c.evidenceA) && [a, b].includes(c.evidenceB));
    return known ? '已归档。' + known.conclusion : '两份物证尚不能相互印证。可替换一个比对槽继续核查。';
  }
  private pick() {
    const hit = this.player.getTargetedInteractable(this.world.interactables);
    if (!hit) return null;
    return hit.def.roomId === this.state.currentRoom || hit.def.kind === 'door' ? hit.def : null;
  }
  private interact() {
    const def = this.pick(); if (!def) return;
    switch (def.kind) {
      case 'document': case 'badge': case 'tape': this.inspect((def.targetId ?? def.id) as InspectionId); break;
      case 'breaker_panel': this.exchange('breaker'); break;
      case 'terminal': case 'oscilloscope': case 'tape_deck': case 'evidence_box': this.exchange(def.kind); break;
      case 'whiteboard': this.inspect('whiteboard'); break;
      case 'exit_door': this.exit(); break;
      case 'door':
        if (this.state.circuits.CHAMBER_LOCK) { this.sound.playDoorUnlock(); this.ui.toast('气密锁已释放，可进入观察廊。'); }
        else { this.sound.playDoorLocked(); this.ui.toast('气密锁无供电。请在配电井合上 ' + CIRCUITS.CHAMBER_LOCK.code + '。', 'amber'); }
        break;
      case 'transducer_ring': this.enterRing(); break;
    }
  }

  private submit(form: ForensicSubmission) {
    this.sound.playTerminalKey(); this.commit(submitForensicProtocol(this.state, form));
    if (this.state.ending === 'bad_protocol_zero') this.beginFilm('bad_protocol_zero');
    else if (this.state.protocolVerified) { this.sound.playKeypadBeep(); this.ui.toast('撤离协议已核验通过'); }
    else { this.sound.playKeypadBeep(false); this.ui.toast('协议复核失败 · 再次错误将永久封站', 'red'); }
  }
  private exit() {
    const result = triggerExitAirlock(this.state);
    if (!canOpenExitAirlock(this.state)) { this.sound.playDoorLocked(); this.ui.toast(result.reason, 'amber'); return; }
    this.commit(result.state); this.beginFilm('true_zero_phase');
  }
  private enterRing() {
    if (this.state.currentRoom !== 'ANE-05' || !this.state.circuits.CHAMBER_LOCK || this.state.oscilloscope.mode !== 'constructive') {
      this.ui.toast('环内拾音器待机。铜轨上的细微振动延伸至总控台。'); return;
    }
    // Operating the ring from its outer rail takes one step over the brass rim.
    const pos = this.player.getPose().pos, ring = TRANSDUCER_RING;
    const dx = pos[0] - ring.x, dz = pos[2] - ring.z, distance = Math.hypot(dx, dz);
    if (distance >= ring.radius) {
      pos[0] = ring.x + dx / distance * (ring.radius - .12); pos[2] = ring.z + dz / distance * (ring.radius - .12);
      this.player.setPose(pos, this.state.playerYaw, this.state.playerPitch);
      this.state.playerPos = pos;
    }
    if (this.commit(triggerSecretEnding(this.state))) this.beginFilm('secret_echo_10');
  }

  private beginFilm(ending: Ending) {
    this.history.length = 0;
    this.film = { ending, start: performance.now() / 1000, stage: -1 };
    this.exchange('none'); this.player.setFlashlightMode('off'); this.sound.playUvHum(false); this.updateUv(false);
    this.root.dataset.sequence = ending; this.filmCaption.hidden = false;
    this.filmCaption.textContent = {
      true_zero_phase: 'EXIT-00　/　均压阀开启',
      bad_protocol_zero: 'PROTOCOL 0　/　隔离序列执行中',
      secret_echo_10: 'CAM-04　/　2001-11-14　23:17:00',
    }[ending];
    if (ending === 'true_zero_phase') { this.world.setExitDoorOpenProgress(0); this.sound.playBlastDoorOpen(); }
    if (ending === 'bad_protocol_zero') {
      this.filmLight.color.setHex(0xda3828);
      this.filmLight.position.copy(this.camera.position); this.filmLight.position.y = 2.5;
      this.sound.playAnomalyCue({ type: 'tape_click', id: 'rewind', roomId: 'CR-01', timestampMs: 0, intensity: 1 }, this.camera.position);
    }
  }

  private advanceFilm(now: number, dt: number) {
    const film = this.film!;
    const age = now - film.start, duration = film.ending === 'true_zero_phase' ? 3.2 : 2.8;
    const t = clamp(age / duration, 0, 1), ease = t * t * (3 - 2 * t);
    const s = this.state;
    if (film.ending === 'true_zero_phase') {
      this.world.setExitDoorOpenProgress(ease);
      this.offset.set(14.65, 1.57, .08);
      this.camera.position.lerp(this.offset, 1 - Math.exp(-dt * 3.2));
      this.lookCamera(17.8, 1.37, -.05, dt * 4);
      this.sound.updateAmbience(s.circuits, 0, 'cancelled', dt);
    } else if (film.ending === 'bad_protocol_zero') {
      const stage = Math.min(CUT_ORDER.length - 1, Math.floor(age / .43));
      while (film.stage < stage) {
        const feed = CUT_ORDER[++film.stage];
        if (this.state.circuits[feed]) this.state = toggleCircuit(this.state, feed);
        if (film.stage % 2 === 0) this.sound.playAlarmPulse();
        this.sound.playBreakerSwitch(true);
      }
      this.filmLight.intensity = 5 + 11 * Math.sin(age * 6) ** 2;
      this.renderer.toneMappingExposure = 1.05 - ease * .64;
      this.sound.updateAmbience(this.state.circuits, 95, 'idle', dt);
    } else {
      const stage = Math.min(3, Math.floor(age / .65));
      if (stage !== film.stage) {
        film.stage = stage;
        const osc = s.oscilloscope;
        this.sound.setOscilloscopePreview(true, osc.frequencyHz * [.75, 1, 1.25, 1.5][stage], osc.phaseDeg, osc.harmonicRatio, 200);
      }
      this.lookCamera(TRANSDUCER_RING.x, 1.45, TRANSDUCER_RING.z, dt * 3);
      this.camera.rotateZ(Math.sin(age * 20) * .012 * ease);
      this.sound.updateAmbience(s.circuits, 65 + ease * 35, 'constructive', dt);
    }
    this.sound.setMasterVolume(this.prefs.volume * (1 - THREE.MathUtils.smoothstep(t, .79, 1)));
    this.shutter.style.opacity = String(THREE.MathUtils.smoothstep(t, .88, 1) * .88);
    if (t >= 1) {
      this.film = undefined; this.monitor(false); this.sound.setMasterVolume(0);
      this.filmCaption.hidden = true; this.shutter.style.opacity = '0';
      this.exchange('ending'); this.save();
    }
  }

  private lookCamera(x: number, y: number, z: number, speed: number) {
    this.look.position.copy(this.camera.position);
    // Mirror the target because Object3D's forward axis is opposite the camera's.
    this.offset.set(x, y, z).sub(this.look.position).negate().add(this.look.position);
    this.look.lookAt(this.offset);
    this.camera.quaternion.slerp(this.look.quaternion, 1 - Math.exp(-speed));
  }

  private onAnomaly(event: AnomalyEvent) {
    this.sound.playAnomalyCue(event, this.camera.position);
    if (event.type === 'breaker_trip') {
      this.sound.playAlarmPulse(); this.ui.toast('电路过载：配电井跳闸', 'red'); this.save();
    }
    if (event.type !== 'sensory_breach') return;
    this.history.length = 0;
    this.blackoutUntil = performance.now() / 1000 + 1.6;
    this.prepareRecoveryFrame = true;
    this.root.dataset.sequence = 'blackout'; this.shutter.style.opacity = '1';
    // Preserve an existing pointer lock through the signal loss.
    this.ui.show('none'); this.target = null;
    this.player.setPose(this.state.playerPos, this.state.playerYaw, this.state.playerPitch);
    this.sound.playUvHum(false); this.updateUv(false);
    this.ui.toast('声学过载：记录仪信号中断 1.6 秒，备用电源重启', 'amber'); this.save();
  }

  private stepStation(dt: number, now: number) {
    const motion = this.player.update(dt, this.state.threat.level);
    const pose = this.player.getPose();
    if (this.state.battery > 0 && this.player.battery === 0) this.sound.playUvHum(false);
    this.state.currentRoom = this.world.getRoomAt(pose.pos[0], pose.pos[2]);
    this.state.playerYaw = pose.yaw; this.state.playerPitch = pose.pitch; this.state.battery = this.player.battery;
    this.direction.copy(motion.forward);
    const active = this.ui.current === 'none';
    this.updateUv(active);
    const result = stepThreatDirector(this.state, {
      isMoving: active && motion.isMoving, isCrouching: active && motion.isCrouching,
      isSprinting: active && motion.isSprinting, flashlightMode: this.player.flashlightMode,
      lookingAtObservationGlass: this.world.isLookingAtObservationGlass(pose.pos, motion.forward),
      oscilloscopeActiveUncalibrated: this.ui.current === 'oscilloscope' && this.state.circuits.CTRL_CORE && this.state.oscilloscope.mode === 'idle',
      playerPos: pose.pos, playerForward: motion.forward,
    }, dt);
    this.state = tickOscilloscopeCapacitor(result.state, dt);
    if (motion.stepped && active) this.sound.playFootstep(motion.surface, motion.isCrouching);
    for (const event of result.events) this.onAnomaly(event);
    if (active && !this.blackoutUntil && now - this.lastPick >= .05) { this.target = this.pick(); this.lastPick = now; }
    if (active && !this.blackoutUntil && this.state.oscilloscope.mode === 'constructive' && this.world.isInsideTransducerRing(pose.pos)) {
      if (this.commit(triggerSecretEnding(this.state))) this.beginFilm('secret_echo_10');
    }
    this.sound.updateAmbience(this.state.circuits, this.state.threat.level, this.state.oscilloscope.mode, dt);
    if (this.state.elapsedSec - this.checkpoint >= 5) { this.checkpoint = this.state.elapsedSec; this.save(); }
  }

  private frame = (ms: number) => {
    if (this.disposed) return;
    const now = ms / 1000, dt = Math.max(0, (ms - this.lastFrame) / 1000);
    this.lastFrame = ms;
    if (!document.hidden) {
      const view = this.ui.current;
      if (view === 'title') {
        this.titleTime += Math.min(dt, .1);
        const drift = Math.sin(this.titleTime * .105);
        this.camera.position.set(-3.02 + drift * .32, 1.69 + drift * .045, .05 + Math.cos(this.titleTime * .09) * .22);
        this.camera.lookAt(-.64 + drift * .23, 1.42, -3.5);
      } else if (this.film) this.advanceFilm(now, dt);
      else if (this.blackoutUntil) {
        if (now >= this.blackoutUntil) {
          this.blackoutUntil = 0; this.lastRender = now;
          this.root.removeAttribute('data-sequence'); this.shutter.style.opacity = '0';
          this.player.setEnabled(true); this.sound.playUvHum(this.player.flashlightMode === 'uv' && this.player.battery > 0);
          this.showDragLookHint();
        }
      } else if (view !== 'pause' && view !== 'ending') this.stepStation(dt, now);
      this.camera.getWorldDirection(this.direction);
      this.listenerUp.copy(UP).applyQuaternion(this.camera.quaternion);
      this.sound.updateListener(this.camera.position, this.direction, this.listenerUp);
      const s = this.state;
      // Workstation canvases keep the display refresh rate. The mostly covered
      // bunker can redraw less often while its instruments and relays stay live.
      const interval = this.ui.current === 'none' ? 0 : this.ui.current === 'title' ? 1 / 30
        : this.ui.current === 'ending' || this.ui.current === 'pause' ? 1 : 1 / 12;
      // Expose the recovery room once behind the closed shutter. Opening the
      // shutter can then meet the recorder deadline even on a cold GPU cache.
      const recoveryFrame = this.blackoutUntil > 0 && this.prepareRecoveryFrame && now >= this.blackoutUntil - 1.5;
      if (recoveryFrame || (!this.blackoutUntil && now > this.lastRender && now - this.lastRender >= interval)) {
        this.prepareRecoveryFrame = false;
        const step = Number.isFinite(this.lastRender) ? now - this.lastRender : .1;
        this.lastRender = now;
        this.world.updatePowerVisuals(s.circuits, getTotalPowerKw(s.circuits), step);
        this.world.updateOscilloscopeScreen(s.oscilloscope, s.circuits.CTRL_CORE, now);
        this.world.updateAnomalies(s.threat, this.camera.position, this.direction, step);
        // The cooling bay's hardwired backup fixture survives an ordinary breaker trip.
        if (s.ending === 'bad_protocol_zero' && (this.film?.stage ?? CUT_ORDER.length) >= 2)
          for (const lamp of this.backupLights) lamp.intensity = 0;
        this.renderer.render(this.scene, this.camera);
        this.sensor.update(s.threat, s.ending, now);
      }
      this.ui.update(s, this.target, now);
    }
    this.frameId = requestAnimationFrame(this.frame);
  };

  private resize = () => {
    const width = this.root.clientWidth || window.innerWidth, height = this.root.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false); this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix(); this.sensor.resize(); this.lastRender = -Infinity;
  };
  private installDebug() {
    const app = this;
    const debug: DebugReader = {
      get currentRoom() { return app.state.currentRoom; }, get overlay() { return app.ui.current; },
      get state() { return structuredClone(app.state); }, snapshot: () => structuredClone(app.state),
    };
    // QA navigation is opt-in. The regular hook only exposes detached snapshots.
    if (new URLSearchParams(location.search).has('qa')) {
      debug.teleport = (pos, yaw = 0, pitch = 0) => {
        if (!app.state.started || app.film || app.state.ending !== 'none' || !pos.every(Number.isFinite)) return;
        app.player.setPose(pos, yaw, pitch); app.state.playerPos = [...pos]; app.state.playerYaw = yaw; app.state.playerPitch = pitch;
        app.state.currentRoom = app.world.getRoomAt(pos[0], pos[2]); app.lastPick = -Infinity;
      };
      debug.openOverlay = (view, item) => {
        if (!app.state.started || app.film || app.state.ending !== 'none') return;
        if (view === 'inspect') { if (item) app.inspect(item); return; }
        if (view === 'evidence_board') { if (app.ui.current !== view) app.openBoard(); return; }
        if (view !== 'ending' && view !== 'title') { app.history.length = 0; app.exchange(view); }
      };
    }
    Object.defineProperty(window, '__SUB07_DEBUG__', { value: Object.freeze(debug), configurable: true });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.save(); cancelAnimationFrame(this.frameId); this.listeners.abort();
    this.ui.dispose(); this.player.dispose(); this.sound.dispose(); this.sensor.dispose(); this.world.dispose();
    this.filmLight.dispose(); this.scene.clear(); this.renderer.dispose(); this.renderer.domElement.remove();
    this.shutter.remove(); this.filmCaption.remove(); this.root.removeAttribute('data-sequence');
    Reflect.deleteProperty(window, '__SUB07_DEBUG__');
  }
}
