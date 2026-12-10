import * as THREE from 'three';
import { SoundEngine } from '../audio/soundEngine';
import { CONTRADICTIONS, DIALOGUES, DOCUMENTS, POWER_ZONES, TAPES } from '../data/storyData';
import { BodycamOverlay, configureRealisticRenderer } from '../graphics/bodycamPost';
import { ENDING_SECONDS, SKIP_AFTER_SECONDS, crossedEndingCues, fallSightline, sampleEnding,
  type CameraPose, type CinematicEnding, type EndingCue, type EndingFrame } from '../graphics/endingChoreography';
import { buildBunkerWorld, type BunkerWorld, type HidingSpotPose } from '../graphics/worldBuilder';
import { FpsController, type TargetedInteractable } from '../player/fpsController';
import { cctvInterruption, cctvObservation } from '../systems/cctv';
import { stepHorrorDirector } from '../systems/horrorDirector';
import { clearGameState, hasSavedGame, loadGameState, saveGameState } from '../systems/saveSystem';
import { getReactiveRoomCallout } from '../systems/trustEffects';
import {
  applyTapeDecode,
  attemptExitEscape,
  chooseBulkheadSeal,
  chooseDialogueOption,
  collectKeyItem,
  collectTape,
  createInitialGameState,
  discoverBloodTrail,
  discoverDocument,
  inspectDocumentBack,
  isPowerOverloaded,
  isZonePowered,
  mountExitWheel,
  startDialogue,
  togglePowerZone,
  tryLinkContradiction,
  tryOpenSecretStash,
  tryUnlockArchiveCabinet,
  tryUnlockDormLocker,
  unlockNextHintTier,
  uvScanDocument,
} from '../systems/storyEngine';
import type {
  ArtifactSide,
  BulkheadChoice,
  DocumentId,
  EvidenceId,
  FlashlightMode,
  GameState,
  KeyItemId,
  OverlayType,
  PowerZoneId,
  StoryAct,
  TapeId,
  TapePlaybackMode,
} from '../types';
import { OverlayManager, type InspectTarget, type UserSettings } from '../ui/overlays';

const SETTINGS_KEY = 'station_sub07_v2_settings';

/** The reserve follows the player between hiding places. Releasing Space rearms
 * it after a gasp, so a held or repeating key cannot produce a chain of gasps. */
export class HidingBreath {
  reserve = 1;
  holding = false;
  gaspSec = 0;
  private needsRelease = false;

  step(pressed: boolean, dt: number): 'hold' | 'release' | 'gasp' | null {
    if (!pressed) this.needsRelease = false;
    if (this.gaspSec > 0) {
      const spent = Math.min(dt, this.gaspSec);
      this.gaspSec = Math.max(0, this.gaspSec - spent);
      dt -= spent;
    }
    const wasHolding = this.holding;
    this.holding = pressed && !this.needsRelease && this.gaspSec === 0 && (wasHolding || this.reserve >= 0.2);
    if (this.holding) {
      const pastEmpty = dt - this.reserve * 7.5;
      if (pastEmpty >= -1e-8) {
        this.reserve = Math.min(1, Math.max(0, pastEmpty - 0.6) / 4.5);
        this.holding = false;
        this.needsRelease = true;
        this.gaspSec = Math.max(0, 0.6 - Math.max(0, pastEmpty));
        return 'gasp';
      }
      this.reserve -= dt / 7.5;
    } else {
      this.reserve = Math.min(1, this.reserve + dt / 4.5);
    }
    if (this.holding !== wasHolding) return this.holding ? 'hold' : 'release';
    return null;
  }
}

interface EndingSequence {
  ending: CinematicEnding;
  elapsedSec: number;
  entry: CameraPose;
  fallYaw: number;
}

declare global {
  interface Window {
    __SUB07_DEBUG__?: {
      getState: () => GameState;
      teleport?: (pos: [number, number, number], yaw?: number, pitch?: number) => void;
      openOverlay?: (overlay: OverlayType, target?: InspectTarget) => void;
      startNew?: () => void;
      triggerAct3?: () => void;
    };
  }
}

export class GameApp {
  private readonly host: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: BunkerWorld;
  private readonly player: FpsController;
  private readonly sound: SoundEngine;
  private readonly bodycam: BodycamOverlay;
  private readonly ui: OverlayManager;

  private state: GameState;
  private settings: UserSettings;
  private target: TargetedInteractable | null = null;
  private lastActBanner: StoryAct = 1;
  private lastSpokenDialogueId: string | null = null;
  private endingSeq: EndingSequence | null = null;
  private readonly cinematicForward = new THREE.Vector3();
  private readonly cinematicUp = new THREE.Vector3();
  private dragHintShown = false;
  private lastSaveAt = 0;
  private lastFrameMs = 0;
  private disposed = false;
  private hidingSpot: HidingSpotPose | null = null;
  private lungs = new HidingBreath();
  private breathKeyDown = false;
  private readonly heardCalloutIds = new Set<string>();
  private roomCalloutPending = true;
  private hideLerp = 0;
  private readonly hideFromPos = new THREE.Vector3();
  private readonly hideInsideVec = new THREE.Vector3();
  private readonly hideForwardVec = new THREE.Vector3();
  private hidePeekYaw = 0;
  private hidePeekPitch = 0;
  private hideDragPoint: { x: number; y: number } | null = null;
  private eHeld = false;
  private exitCrankProgress = 0;
  private cranking = false;
  private lampBeforeCctv: FlashlightMode = 'off';
  private relockAfterCctv = false;
  private readonly listeners = new AbortController();

  constructor(host: HTMLElement) {
    this.host = host;
    this.settings = this.loadSettings();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.06, 65);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.domElement.className = 'webgl-stage';
    configureRealisticRenderer(this.renderer, this.scene);
    this.host.append(this.renderer.domElement);

    this.bodycam = new BodycamOverlay(this.host, this.renderer.domElement);
    this.world = buildBunkerWorld(this.scene);
    this.player = new FpsController(this.camera, this.renderer.domElement, this.scene, this.world.colliders);
    this.player.sensitivity = this.settings.sensitivity;
    this.player.setEnabled(false);

    this.sound = new SoundEngine();
    this.sound.setMasterVolume(this.settings.volume);
    this.sound.setMuted(this.settings.muted);
    this.sound.setTtsEnabled(this.settings.ttsEnabled);

    this.state = createInitialGameState();

    this.ui = new OverlayManager(this.host, {
      onStartNew: () => this.startNewInvestigation(),
      onContinue: () => this.continueSavedInvestigation(),
      onResume: () => this.resumeGameplay(),
      onSave: () => {
        const ok = this.persist();
        this.ui.toast(ok ? '已保存当前调查进度。' : '存档失败，浏览器存储受限。', ok ? 'green' : 'amber');
      },
      onReset: () => {
        clearGameState();
        this.ui.setHasSave(false);
        this.startNewInvestigation();
      },
      onCloseOverlay: () => this.closeOverlay(),
      onOpenCaseBoard: () => this.openOverlay('case_board'),
      onOpenInspect: (target, returnToBoard) => this.openInspect(target, returnToBoard),
      onInspectBack: (docId) => this.handleInspectBack(docId),
      onInspectUvReveal: (docId, side) => this.handleInspectUvReveal(docId, side),
      onInspectUvToggle: (enabled) => this.sound.playUvHum(enabled),
      onToggleZone: (zoneId) => this.handleToggleZone(zoneId),
      onCctvFrame: (source, state, screen) => this.world.renderCctvConsoleFrame(this.renderer, source, state, screen),
      onCctvSwitch: () => this.sound.playCctvSwitch(),
      onCctvServo: active => this.sound.playCctvServo(active),
      onStartTape: (tapeId, mode) => this.handleStartTape(tapeId, mode),
      onUpdateTapeMode: (tapeId, mode) => this.handleUpdateTapeMode(tapeId, mode),
      onStopTape: () => this.sound.stopTapePlayback(),
      getTapeWave: (out) => this.sound.getTapeAnalyserData(out),
      onUnlockDormLocker: (code) => this.handleUnlockDormLocker(code),
      onUnlockArchiveCabinet: (code) => this.handleUnlockArchiveCabinet(code),
      onChooseBulkhead: (choice) => this.handleChooseBulkhead(choice),
      onChooseDialogue: (choiceId) => this.handleChooseDialogue(choiceId),
      onLinkContradiction: (a, b) => this.handleLinkContradiction(a, b),
      onUnlockHint: (hintId) => {
        this.state = unlockNextHintTier(this.state, hintId);
        this.persist();
      },
      onNotesChange: (notes) => {
        this.state = { ...this.state, notes };
        this.persist();
      },
      onSettingsChange: (patch) => this.applySettings(patch),
    });

    this.ui.setHasSave(hasSavedGame());
    this.ui.setSettings(this.settings);
    this.ui.show('title', this.state);

    this.bindEvents();
    this.exposeDebugHook();
    this.syncWorldFromState(true);
    this.lastFrameMs = performance.now();
    this.renderer.setAnimationLoop(this.tick);
  }

  private loadSettings(): UserSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<UserSettings>;
        return {
          sensitivity: typeof parsed.sensitivity === 'number' ? parsed.sensitivity : 0.0022,
          volume: typeof parsed.volume === 'number' ? parsed.volume : 0.78,
          muted: Boolean(parsed.muted),
          ttsEnabled: Boolean(parsed.ttsEnabled),
        };
      }
    } catch {
      /* ignore storage failure */
    }
    return { sensitivity: 0.0022, volume: 0.78, muted: false, ttsEnabled: false };
  }

  private applySettings(patch: Partial<UserSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.player.sensitivity = this.settings.sensitivity;
    this.sound.setMasterVolume(this.settings.volume);
    this.sound.setMuted(this.settings.muted);
    this.sound.setTtsEnabled(this.settings.ttsEnabled);
    this.ui.setSettings(this.settings);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      /* ignore */
    }
  }

  private bindEvents(): void {
    const opts = { signal: this.listeners.signal };
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.bodycam.resize();
    }, opts);

    this.renderer.domElement.addEventListener('mousedown', (e) => {
      if (this.endingSeq) {
        if(e.button===0) this.skipEnding();
        return;
      }
      if (this.ui.current === 'none' && this.state.started && !this.endingSeq) {
        void this.sound.unlock().catch(() => {});
        if (this.hidingSpot) {
          if (e.button === 0 && !this.player.isLocked()) {
            this.hideDragPoint = { x: e.clientX, y: e.clientY };
          }
          return;
        }
        if (!this.player.isLocked()) {
          void this.player.requestPointerLock().catch(() => {
            if (!this.dragHintShown) {
              this.dragHintShown = true;
              this.ui.toast('按住鼠标左键拖动即可转动视角，WASD 可直接移动。', 'amber');
            }
          });
        }
      }
    }, opts);

    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.hideDragPoint = null;
    }, opts);

    document.addEventListener('mousemove', (e) => {
      if (!this.hidingSpot || this.ui.current !== 'none' || this.endingSeq) return;
      let dx = e.movementX;
      let dy = e.movementY;
      if (!this.player.isLocked()) {
        if (!(e.buttons & 1)) {
          this.hideDragPoint = null;
          return;
        }
        if (!this.hideDragPoint) return;
        dx = e.clientX - this.hideDragPoint.x;
        dy = e.clientY - this.hideDragPoint.y;
        this.hideDragPoint.x = e.clientX;
        this.hideDragPoint.y = e.clientY;
      }
      this.hidePeekYaw = THREE.MathUtils.clamp(this.hidePeekYaw - dx * this.settings.sensitivity, -0.84, 0.84);
      this.hidePeekPitch = THREE.MathUtils.clamp(this.hidePeekPitch - dy * this.settings.sensitivity, -0.36, 0.34);
    }, opts);

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyE') { this.eHeld = false; this.releaseCrank(); }
      if (e.code === 'Space') this.releaseBreath();
      this.ui.handleCctvKey(e.code, false);
    }, opts);

    window.addEventListener('blur', () => {
      this.eHeld = false;
      this.releaseBreath();
      this.releaseCrank();
      this.ui.stopCctvPan();
      this.hideDragPoint = null;
    }, opts);
    document.addEventListener('visibilitychange', () => {
      this.lastFrameMs=performance.now();
      if (document.hidden) this.releaseBreath();
    }, opts);

    window.addEventListener('keydown', (e) => {
      if (this.disposed) return;
      if (this.endingSeq && e.code==='Space') {
        e.preventDefault();
        if(!e.repeat) this.skipEnding();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === 'TEXTAREA' || tag === 'INPUT';

      if (e.code === 'Escape') {
        if (this.ui.current === 'title' || this.ui.current === 'ending' || this.endingSeq) return;
        e.preventDefault();
        if (this.ui.current === 'none') {
          if (this.hidingSpot) this.exitHidingSpot();
          else if (!e.repeat) this.openOverlay('pause');
        } else if (this.ui.current === 'pause') {
          this.resumeGameplay();
        } else {
          this.closeOverlay();
        }
        return;
      }

      if (this.ui.current === 'cctv_monitor') {
        if (this.ui.handleCctvKey(e.code, true)) e.preventDefault();
        return;
      }
      if (e.code === 'Tab' && this.state.started && !this.endingSeq && this.state.ending === 'none') {
        e.preventDefault();
        if (this.ui.current === 'case_board') this.closeOverlay();
        else if (this.ui.current === 'none') this.openOverlay('case_board');
        return;
      }

      if (typing) return;

      if (e.code === 'KeyU' && this.ui.current === 'inspect') {
        e.preventDefault();
        if (!e.repeat) this.ui.toggleInspectUv();
        return;
      }

      if (this.ui.current === 'none' && this.state.started && !this.endingSeq) {
        if (e.code === 'KeyE') this.eHeld = true;
        if (this.ui.handleDialogueHotkeys(e.code, this.state)) {
          e.preventDefault();
          return;
        }
        if (this.hidingSpot) {
          if (e.code === 'Space') {
            e.preventDefault();
            if (!e.repeat) this.breathKeyDown = true;
            return;
          }
          if ((e.code === 'KeyE' || e.code === 'KeyC') && !e.repeat) {
            e.preventDefault();
            this.exitHidingSpot();
            return;
          }
          if ((e.code === 'KeyF' || e.code === 'KeyU') && !e.repeat) {
            e.preventDefault();
            this.ui.toast('躲在掩体里不要开灯，以免暴露位置！', 'amber');
            return;
          }
          return;
        }
        if (e.code === 'KeyE' && !e.repeat) {
          e.preventDefault();
          this.handleInteract();
          return;
        }
        if ((e.code === 'KeyF' || e.code === 'KeyU') && !e.repeat) {
          this.sound.playFlashlightClick();
        }
      }
    }, opts);
  }

  private exposeDebugHook(): void {
    const qa = new URLSearchParams(window.location.search).has('qa');
    window.__SUB07_DEBUG__ = {
      getState: () => structuredClone(this.state),
      ...(qa && {
        startNew: () => this.startNewInvestigation(),
        teleport: (pos: [number, number, number], yaw = 0, pitch = 0) => {
          this.player.setPose(pos, yaw, pitch);
          this.roomCalloutPending = true;
          this.ui.clearRoomCallout();
          this.state = {
            ...this.state,
            playerPos: [...pos],
            playerYaw: yaw,
            playerPitch: pitch,
            currentRoom: this.world.getRoomAt(pos[0], pos[2]),
          };
        },
        openOverlay: (overlay: OverlayType, target?: InspectTarget) => {
          if (overlay === 'inspect' && target) this.openInspect(target, false);
          else this.openOverlay(overlay);
        },
      }),
    };
  }

  private startNewInvestigation(): void {
    void this.sound.unlock().catch(() => {});
    this.endingSeq = null;
    this.hidingSpot = null;
    this.resetRunFeedback();
    this.hideDragPoint = null;
    this.eHeld = false;
    this.exitCrankProgress = 0;
    this.ui.setHidingOverlay(null, false);
    this.ui.setCrankProgress(null);
    this.lastSpokenDialogueId = null;
    this.state = { ...createInitialGameState(), started: true };
    this.lastActBanner = 1;
    this.player.setPose(this.state.playerPos, this.state.playerYaw, this.state.playerPitch);
    this.player.setFlashlightMode('white');
    this.state = { ...this.state, flashlightMode: 'white' };
    this.syncWorldFromState(true);
    this.openOverlay('none');
    this.ui.showActBanner(1);
    this.ui.toast('进入七号封存站总控室。看看桌上的派工单，再往主廊查一圈。', 'default');
    this.persist();
    void this.player.requestPointerLock().catch(() => {});
  }

  private continueSavedInvestigation(): void {
    const saved = loadGameState();
    if (!saved) {
      this.startNewInvestigation();
      return;
    }
    void this.sound.unlock().catch(() => {});
    this.endingSeq = null;
    this.hidingSpot = null;
    this.resetRunFeedback();
    this.hideDragPoint = null;
    this.eHeld = false;
    this.exitCrankProgress = 0;
    this.ui.setHidingOverlay(null, false);
    this.ui.setCrankProgress(null);
    this.lastSpokenDialogueId = saved.activeDialogueId;
    this.state = { ...saved, started: true };
    this.lastSaveAt = saved.elapsedSec;
    this.lastActBanner = this.state.act;
    this.player.setPose(this.state.playerPos, this.state.playerYaw, this.state.playerPitch);
    this.player.setFlashlightMode(this.state.flashlightMode);
    this.syncWorldFromState(true);
    if (this.state.ending !== 'none') {
      this.beginEndingSequence(this.state.ending);
      this.renderEnding(0,performance.now()/1000,true);
    } else {
      this.openOverlay('none');
      this.ui.toast('已读取上次夜班存档。', 'green');
      void this.player.requestPointerLock().catch(() => {});
    }
  }

  private resumeGameplay(): void {
    this.openOverlay('none');
    void this.player.requestPointerLock().catch(() => {});
  }

  private openOverlay(overlay: OverlayType): void {
    const leavingCctv = this.ui.current === 'cctv_monitor' && overlay !== 'cctv_monitor';
    if (overlay === 'cctv_monitor') {
      if (this.ui.current === overlay || !this.state.started || this.state.ending !== 'none' || this.endingSeq) return;
      this.sound.playCctvSwitch();
      if (this.interruptCctvIfUnsafe()) return;
      this.lampBeforeCctv = this.player.flashlightMode;
      this.relockAfterCctv = this.player.isLocked();
      this.player.setFlashlightMode('off');
    } else if (leavingCctv) {
      this.player.setFlashlightMode(this.lampBeforeCctv);
      this.state = { ...this.state, flashlightMode: this.lampBeforeCctv };
    }
    this.eHeld = false;
    this.releaseCrank();
    this.releaseBreath();
    this.roomCalloutPending = true;
    this.player.setEnabled(
      overlay === 'none' && !this.hidingSpot && this.state.started && !this.endingSeq && this.state.ending === 'none',
    );
    this.ui.show(overlay, this.state);
    if (overlay === 'none') {
      this.maybeTriggerDialogueAudio();
      if (leavingCctv && this.relockAfterCctv) void this.player.requestPointerLock().catch(() => {});
    }
  }

  private interruptCctvIfUnsafe(): boolean {
    const reason = cctvInterruption(this.state);
    if (!reason) return false;
    if (this.ui.current === 'cctv_monitor') {
      // An interrupted operator keeps the lamp down on the first playable frame.
      this.lampBeforeCctv = 'off';
      this.sound.playCctvStaticBurst();
      this.closeOverlay();
    }
    const message = reason === 'danger' ? '门外的脚步近了。离开监视台，找地方躲。'
      : reason === 'blackout' ? '全站的灯都灭了。离开监视台，贴墙躲好。'
      : '监视台没电。去泵房合上第一路。';
    this.ui.toast(message, reason === 'power' ? 'amber' : 'crimson');
    return true;
  }

  private closeOverlay(): void {
    this.openOverlay('none');
  }

  private openInspect(target: InspectTarget, returnToBoard = false, liftingGrate = false): void {
    if (!liftingGrate) this.sound.playPaperRustle();
    this.ui.show('inspect', this.state, { inspectTarget: target, returnToBoard, liftingGrate });
    this.player.setEnabled(false);
  }

  private syncWorldFromState(restoring = false): void {
    if (restoring) {
      this.sound.setCinematicMix('game');
      this.world.resetTransientVisuals();
      this.ui.resetCctvMounts();
      const escaped = this.state.ending !== 'none' && this.state.ending !== 'bad_killed_underground';
      this.world.setExitCrankProgress(escaped ? 1 : 0);
      this.world.setExitDoorOpenProgress(escaped && this.state.ending !== 'bad_freed_killer' ? 1 : 0);
      this.cranking = false;
    }
    this.world.setPumpGrateOpened(this.state.discoveredDocuments.includes('ITEM-ZHOU-REMAINS'), restoring);
    this.world.setDormLockerOpened(this.state.dormLockerUnlocked);
    this.world.setArchiveCabinetOpened(this.state.archiveCabinetUnlocked);
    this.world.setSecretStashOpened(this.state.secretStashOpened);
    this.world.setBulkheadChoice(this.state.bulkheadChoice, restoring);
    this.world.setShenViewportState(this.state);
    this.world.setExitWheelMounted(this.state.wheelMountedOnExit);
    for (const id of ['TAPE-WANG', 'TAPE-2001'] as TapeId[]) {
      this.world.setItemCollected(id, this.state.collectedTapes.includes(id));
    }
    for (const id of ['ITEM-ARC-KEY', 'ITEM-WHEEL-MAIN', 'ITEM-WHEEL-BACKUP'] as KeyItemId[]) {
      this.world.setItemCollected(id, this.state.keyItems.includes(id));
    }
  }

  private persist(): boolean {
    const pose = this.player.getPose();
    const safePos: [number, number, number] = this.hidingSpot
      ? [...this.hidingSpot.exitPos]
      : [pose.pos[0], pose.pos[1], pose.pos[2]];
    this.state = {
      ...this.state,
      playerPos: safePos,
      playerYaw: this.hidingSpot ? this.hidingSpot.insideYaw : pose.yaw,
      playerPitch: this.hidingSpot ? 0 : pose.pitch,
      flashlightMode: this.player.flashlightMode,
      battery: this.player.battery,
    };
    const saved = saveGameState(this.state);
    this.ui.setHasSave(saved || hasSavedGame());
    this.lastSaveAt = this.state.elapsedSec;
    this.roomCalloutPending = true;
    return saved;
  }

  private resetRunFeedback(): void {
    this.breathKeyDown = false;
    this.lungs = new HidingBreath();
    this.heardCalloutIds.clear();
    this.roomCalloutPending = true;
    this.ui.resetFieldNotes();
  }

  private deliverRoomCallout(): void {
    if (!this.roomCalloutPending || this.ui.current !== 'none') return;
    this.roomCalloutPending = false;
    const line = getReactiveRoomCallout(this.state, this.state.currentRoom, [...this.heardCalloutIds]);
    if (!line) return;
    this.heardCalloutIds.add(line.id);
    this.ui.showRoomCallout(line);
    this.sound.playIntercomStart(line.channel, true);
  }

  private updateBreath(dt: number): void {
    const cue = this.lungs.step(this.breathKeyDown && this.hidingSpot !== null, dt);
    if (cue === 'hold') this.sound.playBreathHoldStart();
    if (cue === 'release') this.sound.playBreathRelease();
    if (cue === 'gasp') this.sound.playBreathGasp();
  }

  private releaseBreath(): void {
    this.breathKeyDown = false;
    this.updateBreath(0);
  }

  private canCrankExitDoor(): boolean {
    return (
      this.state.wheelMountedOnExit &&
      isZonePowered(this.state, 'ZONE_EXIT_VALVE') &&
      this.state.bulkheadChoice !== 'none' &&
      !this.state.horror.blackoutActive &&
      this.state.ending === 'none'
    );
  }

  private releaseCrank(): void {
    if (this.cranking) this.sound.playWheelCrankRelease();
    this.cranking = false;
  }

  private updateExitCrank(dt: number): void {
    const previous = this.exitCrankProgress;
    if (this.eHeld && this.target?.def.kind === 'exit_door' && this.canCrankExitDoor()) {
      this.cranking = true;
      this.exitCrankProgress = Math.min(1, previous + dt / 3.5);
      if (Math.floor(this.exitCrankProgress / .15) > Math.floor(previous / .15))
        this.sound.playWheelCrankTick(this.exitCrankProgress);
    } else {
      this.releaseCrank();
      if (!previous) return;
      this.exitCrankProgress = Math.max(0, previous - dt * .35);
    }
    this.world.setExitCrankProgress(this.exitCrankProgress);
    this.ui.setCrankProgress(this.exitCrankProgress > 0 && this.ui.current === 'none' ? this.exitCrankProgress : null);
    if (this.exitCrankProgress === 1) {
      this.cranking = false;
      this.state = attemptExitEscape(this.state);
      if (this.state.ending !== 'none') {
        this.persist();
        this.beginEndingSequence(this.state.ending);
      }
    }
  }

  private enterHidingSpot(pose: HidingSpotPose): void {
    this.hideFromPos.copy(this.camera.position);
    this.hidingSpot = pose;
    this.hideLerp = 0;
    this.hidePeekYaw = 0;
    this.hidePeekPitch = 0;
    this.hideDragPoint = null;
    this.eHeld = false;
    this.player.setFlashlightMode('off');
    this.state = { ...this.state, flashlightMode: 'off', currentRoom: pose.roomId };
    this.player.setEnabled(false);
    this.sound.playHideEnter(pose.style);
    this.ui.setHidingOverlay(pose.style, this.state.horror.stalker.active, pose.label);
  }

  private exitHidingSpot(silent = false): void {
    const spot = this.hidingSpot;
    if (!spot) return;
    this.releaseBreath();
    this.hidingSpot = null;
    this.hideDragPoint = null;
    this.ui.setHidingOverlay(null, false);
    this.player.setPose(spot.exitPos, spot.insideYaw, 0);
    if (this.ui.current === 'none' && !this.endingSeq && this.state.ending === 'none') {
      this.player.setEnabled(true);
    }
    this.sound.playHideExit(silent);
  }

  private announceAutoDeductions(prevSolved: readonly string[]): void {
    for (const id of this.state.solvedContradictions) {
      if (prevSolved.includes(id)) continue;
      const spec = CONTRADICTIONS.find((c) => c.id === id);
      if (spec) {
        this.ui.toast(`破绽已记入卷宗：${spec.title}`, 'crimson');
      }
    }
  }

  private checkActBannerAndDialogue(): void {
    if (this.state.act > this.lastActBanner) {
      this.lastActBanner = this.state.act;
      this.ui.showActBanner(this.state.act);
    }
    if (this.ui.current === 'none') {
      this.maybeTriggerDialogueAudio();
    }
  }

  private maybeTriggerDialogueAudio(): void {
    const id = this.state.activeDialogueId;
    if (!id || id === this.lastSpokenDialogueId) return;
    const node = DIALOGUES[id];
    if (!node) return;
    this.lastSpokenDialogueId = id;
    if (node.channel !== 'narration') {
      this.sound.playIntercomStart(node.channel);
    }
    if (node.speaker === 'CHEN' || node.speaker === 'SHEN') {
      this.sound.speakOptionalTts(node.lines.join(' '), node.speaker);
    }
  }

  private handleInteract(): void {
    if (!this.target) return;
    const def = this.target.def;
    switch (def.kind) {
      case 'document': {
        const docId = (def.targetId ?? def.id) as DocumentId;
        const liftingGrate = docId === 'ITEM-ZHOU-REMAINS' && !this.state.discoveredDocuments.includes(docId);
        const prevCount = this.state.discoveredEvidence.length;
        const prevSolved = this.state.solvedContradictions;
        this.state = discoverDocument(this.state, docId);
        if (liftingGrate) {
          this.world.setPumpGrateOpened(true);
          this.sound.playGrateLift();
        }
        if (this.state.discoveredEvidence.length > prevCount) {
          this.ui.toast(`已收存物证：${DOCUMENTS[docId].title}`, 'amber');
          this.announceAutoDeductions(prevSolved);
          this.persist();
        }
        this.openInspect(docId, false, liftingGrate);
        break;
      }
      case 'tape': {
        const tapeId = (def.targetId ?? def.id) as TapeId;
        this.state = collectTape(this.state, tapeId);
        this.world.setItemCollected(tapeId, true);
        this.ui.toast(`已拾取磁带：${TAPES[tapeId].label}（前往档案室磁带机听辨）`, 'amber');
        this.persist();
        this.openInspect(tapeId, false);
        break;
      }
      case 'key_item': {
        const itemId = (def.targetId ?? def.id) as KeyItemId;
        this.state = collectKeyItem(this.state, itemId);
        this.world.setItemCollected(itemId, true);
        if (itemId === 'ITEM-ARC-KEY') {
          this.sound.playDoorUnlock();
          this.ui.toast('已取得：档案室物证柜钥匙。', 'green');
        } else {
          this.sound.playWheelMount();
          this.ui.toast('已取得：地表气密主闸液压手轮！', 'green');
          this.openInspect('wheel', false);
        }
        this.persist();
        break;
      }
      case 'blood_trail': {
        if (this.state.flashlightMode === 'uv' || this.state.horror.bloodTrailDiscovered) {
          const prevSolved = this.state.solvedContradictions;
          this.state = discoverBloodTrail(this.state);
          this.ui.toast('365nm 紫外显影：两道新鲜拖曳血痕一路拐进了隔离室！', 'uv');
          this.announceAutoDeductions(prevSolved);
          this.persist();
        } else {
          this.ui.toast('水泥地面有反复擦拭过的暗色拖痕——按 [U] 切到 365nm 紫外灯照照看。', 'amber');
        }
        break;
      }
      case 'intercom_chen': {
        if (this.state.horror.blackoutActive) {
          this.ui.toast('全站断电中，北阁广播一片死寂——他已经亲自下到走廊了！', 'crimson');
          return;
        }
        const targetNode =
          this.state.act >= 4
            ? 'ACT4_FINAL_STANDOFF_CHEN'
            : this.state.discoveredEvidence.includes('CLUE-ZHOU-DEAD')
              ? 'ACT2_CHEN_PUMP_CALL'
              : 'ACT1_CHEN_INTRO';
        const next = startDialogue(this.state, targetNode);
        if (next === this.state) {
          this.sound.playIntercomStart('pa_intercom');
          this.ui.toast('喇叭里只有微弱电流声，北阁那边暂时没有搭话。', 'default');
        } else {
          this.state = next;
          this.lastSpokenDialogueId = null;
          this.maybeTriggerDialogueAudio();
        }
        break;
      }
      case 'intercom_shen': {
        if (this.state.horror.blackoutActive) {
          this.ui.toast('暗道听筒没有信号——先躲过走廊里的人！', 'crimson');
          return;
        }
        const targetNode = this.state.act >= 4 && this.state.seenDialogues.includes('ACT3_SHEN_HANDSET')
          ? 'ACT4_FINAL_STANDOFF_SHEN'
          : 'ACT3_SHEN_HANDSET';
        const next = startDialogue(this.state, targetNode);
        if (next === this.state) {
          this.sound.playIntercomStart('duct_handset');
          this.ui.toast('门后传来极轻的敲击声。等你查清真相撑过断电，她才会接听内线。', 'default');
        } else {
          this.state = next;
          this.lastSpokenDialogueId = null;
          this.maybeTriggerDialogueAudio();
        }
        break;
      }
      case 'cctv_desk': {
        this.openOverlay('cctv_monitor');
        break;
      }
      case 'breaker_panel': {
        this.openOverlay('breaker');
        break;
      }
      case 'tape_deck': {
        this.openOverlay('tape_deck');
        break;
      }
      case 'dorm_locker': {
        if (this.state.dormLockerUnlocked) {
          const prevCount = this.state.discoveredEvidence.length;
          const prevSolved = this.state.solvedContradictions;
          this.state = discoverDocument(this.state, 'DOC-LETTER');
          if (this.state.discoveredEvidence.length > prevCount) {
            this.ui.toast(`已收存物证：${DOCUMENTS['DOC-LETTER'].title}`, 'amber');
            this.announceAutoDeductions(prevSolved);
            this.persist();
          }
          this.openInspect('DOC-LETTER', false);
        } else {
          this.openOverlay('dorm_locker');
        }
        break;
      }
      case 'archive_cabinet': {
        if (this.state.archiveCabinetUnlocked) {
          const prevCount = this.state.discoveredEvidence.length;
          const prevSolved = this.state.solvedContradictions;
          this.state = discoverDocument(this.state, 'DOC-PHOTO');
          if (this.state.discoveredEvidence.length > prevCount) {
            this.ui.toast(`已收存物证：${DOCUMENTS['DOC-PHOTO'].title}`, 'amber');
            this.announceAutoDeductions(prevSolved);
            this.persist();
          }
          this.openInspect('DOC-PHOTO', false);
        } else {
          this.openOverlay('archive_cabinet');
        }
        break;
      }
      case 'secret_stash': {
        if (this.state.secretStashOpened) {
          this.ui.toast('暗格里藏着的总账与备用手轮已经取出。', 'default');
        } else if (!this.state.discoveredEvidence.includes('CLUE-SCRATCH-STASH')) {
          this.ui.toast('这块北墙水泥板有点松动，但你还不确定里面藏着什么——或许隔离室里留着线索。', 'amber');
        } else {
          const prevSolved = this.state.solvedContradictions;
          this.state = tryOpenSecretStash(this.state);
          this.syncWorldFromState();
          this.sound.playDoorUnlock();
          this.ui.toast('推开松动水泥板：取出《全员收款总账》与王磊藏匿的【备用液压手轮】！', 'green');
          this.announceAutoDeductions(prevSolved);
          this.persist();
          this.openInspect('DOC-LEDGER', false);
        }
        break;
      }
      case 'bulkhead_control': {
        this.openOverlay('bulkhead_control');
        break;
      }
      case 'door': {
        if (def.requiresZone && !isZonePowered(this.state, def.requiresZone)) {
          this.sound.playDoorLocked();
          const z = POWER_ZONES[def.requiresZone];
          this.ui.toast(`电磁门已锁死：先去旧泵房配电柜合上【第${z.code}路 · ${z.name}】。`, 'amber');
        } else {
          this.sound.playDoorUnlock();
          this.ui.toast('气密铁门已通电解锁，可直接通行。', 'green');
        }
        break;
      }
      case 'exit_door': {
        this.handleExitDoorInteract();
        break;
      }
      case 'hide_spot': {
        const pose = this.world.getHidingSpotPose(def.id);
        if (pose) this.enterHidingSpot(pose);
        break;
      }
    }
  }

  private handleExitDoorInteract(): void {
    if (this.state.horror.blackoutActive) {
      this.sound.playDoorLocked();
      this.ui.toast('全站断电！先活过走廊里的巡查再想办法撤离！', 'crimson');
      return;
    }
    const hasWheel =
      this.state.keyItems.includes('ITEM-WHEEL-MAIN') || this.state.keyItems.includes('ITEM-WHEEL-BACKUP');
    if (!this.state.wheelMountedOnExit) {
      if (!hasWheel) {
        this.sound.playDoorLocked();
        this.ui.toast('出口的手动液压手轮被人卸走了！必须先找回手轮。', 'crimson');
        return;
      }
      this.state = mountExitWheel(this.state);
      this.world.setExitWheelMounted(true);
      this.sound.playWheelMount();
      this.ui.toast('已将铸铁液压手轮装回 EXIT-00 阀轴！', 'green');
      this.persist();
    }
    if (!isZonePowered(this.state, 'ZONE_EXIT_VALVE')) {
      this.sound.playDoorLocked();
      this.ui.toast('主闸液压泵未通电：先去配电井合上【第四路 · 地表主闸】。', 'amber');
      return;
    }
    if (this.state.bulkheadChoice === 'none') {
      this.sound.playDoorLocked();
      this.ui.toast('主闸连锁未解除：必须先前往 DUCT-07 防爆隔断总阀做出抉择。', 'amber');
      return;
    }
    if (this.exitCrankProgress < 0.05) {
      this.ui.toast('按住 [E] 不放，强行摇开铸铁气密手轮！', 'amber');
    }
  }

  private handleInspectBack(docId: DocumentId): GameState {
    const prev = this.state;
    this.state = inspectDocumentBack(this.state, docId);
    if (this.state.discoveredEvidence.length > prev.discoveredEvidence.length) {
      this.ui.toast('翻看背面发现关键隐情，已记入案件卷宗！', 'crimson');
      this.announceAutoDeductions(prev.solvedContradictions);
    }
    if (prev !== this.state) this.persist();
    return this.state;
  }

  private handleInspectUvReveal(docId: DocumentId, side: ArtifactSide): GameState {
    const prev = this.state.uvScannedDocuments.length;
    const prevSolved = this.state.solvedContradictions;
    this.state = uvScanDocument(this.state, docId, side);
    if (this.state.uvScannedDocuments.length > prev) {
      this.ui.toast('365nm 紫外荧光显影成功！隐藏字迹已记入卷宗。', 'uv');
      this.announceAutoDeductions(prevSolved);
      this.persist();
    }
    return this.state;
  }

  private handleToggleZone(zoneId: PowerZoneId): void {
    this.state = togglePowerZone(this.state, zoneId);
    this.sound.playBreakerSwitch(true);
    if (isPowerOverloaded(this.state.zones)) {
      this.sound.playAlarmPulse();
      this.ui.toast('柴油机剧烈抖动，电压骤降——负荷超限，快断掉一路！', 'crimson');
    }
    this.persist();
    this.ui.refresh(this.state);
  }

  private handleStartTape(tapeId: TapeId, mode: TapePlaybackMode): void {
    this.sound.startTapePlayback(TAPES[tapeId], mode);
    this.checkTapeDecode(tapeId, mode);
  }

  private handleUpdateTapeMode(tapeId: TapeId, mode: TapePlaybackMode): void {
    this.sound.updateTapeMode(mode);
    this.checkTapeDecode(tapeId, mode);
  }

  private checkTapeDecode(tapeId: TapeId, mode: TapePlaybackMode): void {
    const wasDecoded = this.state.decodedTapes.includes(tapeId);
    const wasBlackout = this.state.horror.act3Triggered;
    const prevSolved = this.state.solvedContradictions;
    const next = applyTapeDecode(this.state, tapeId, mode);
    if (next === this.state) return;
    this.state = next;
    this.persist();
    if (!wasDecoded) {
      this.ui.toast(`录音原话已还原：${TAPES[tapeId].label}`, 'crimson');
      this.announceAutoDeductions(prevSolved);
    }
    if (!wasBlackout && this.state.horror.act3Triggered) {
      // Dramatic Act 3 Blackout Climax! Close tape deck so player faces the sudden darkness & Chen Mo's unmasking!
      this.sound.stopTapePlayback();
      this.openOverlay('none');
      this.checkActBannerAndDialogue();
      this.ui.toast('全站突然断电！立刻熄灯 [F]，钻进侧室空铁皮柜或床底掩体躲藏！', 'crimson');
    } else {
      this.ui.refresh(this.state);
    }
  }

  private handleUnlockDormLocker(code: string): boolean {
    const next = tryUnlockDormLocker(this.state, code);
    if (next === this.state) {
      this.sound.playKeypadBeep(false);
      this.ui.toast('拨轮密码不对。翻翻宿舍里的职工体检簿和留班便签。', 'amber');
      return false;
    }
    this.state = next;
    this.syncWorldFromState();
    this.sound.playDoorUnlock();
    this.ui.toast('衣柜已打开！取得「档案室物证柜钥匙」，柜内留有周海家书。', 'green');
    this.persist();
    return true;
  }

  private handleUnlockArchiveCabinet(code?: string): boolean {
    const next = tryUnlockArchiveCabinet(this.state, code);
    if (next === this.state) {
      this.sound.playKeypadBeep(false);
      this.ui.toast('密码错误。可用衣柜钥匙或帽衬里的四位编号开锁。', 'amber');
      return false;
    }
    this.state = next;
    this.syncWorldFromState();
    this.sound.playDoorUnlock();
    this.ui.toast('监控物证柜已打开！里面放着 2001 年拍立得老照片。', 'green');
    this.persist();
    return true;
  }

  private handleChooseBulkhead(choice: BulkheadChoice): void {
    const next = chooseBulkheadSeal(this.state, choice);
    if (next === this.state) return;
    this.state = next;
    this.syncWorldFromState();
    this.sound.playBulkheadSeal(choice);
    if(choice==='SEAL_SHEN' || choice==='SEAL_BOTH') this.sound.playBarRattle(choice==='SEAL_BOTH'?1:.78);
    this.lastSpokenDialogueId = null;
    this.persist();
    this.maybeTriggerDialogueAudio();
  }

  private handleChooseDialogue(choiceId: string): void {
    const prevSolved = this.state.solvedContradictions;
    const res = chooseDialogueOption(this.state, choiceId);
    this.state = res.state;
    this.announceAutoDeductions(prevSolved);
    if (res.angerBurst) {
      this.sound.playAlarmPulse();
    }
    if (!this.state.activeDialogueId) {
      this.sound.playIntercomEnd();
      this.lastSpokenDialogueId = null;
    } else {
      this.lastSpokenDialogueId = null;
      this.maybeTriggerDialogueAudio();
    }
    if (res.triggeredBlackout) {
      this.ui.toast('陈默拉断了全站总闸！立刻关手电 [F] 躲进掩体或暗处！', 'crimson');
    }
    this.checkActBannerAndDialogue();
    this.persist();
  }

  private handleLinkContradiction(a: EvidenceId, b: EvidenceId): { matched: boolean; alreadySolved?: boolean; title?: string } {
    const prevCount = this.state.solvedContradictions.length;
    const next = tryLinkContradiction(this.state, a, b);
    if (next.solvedContradictions.length > prevCount) {
      this.state = next;
      const solvedId = next.solvedContradictions[next.solvedContradictions.length - 1];
      const spec = CONTRADICTIONS.find((c) => c.id === solvedId);
      this.sound.playKeypadBeep(true);
      this.ui.toast(`破绽已戳穿：${spec?.title ?? solvedId}`, 'crimson');
      this.persist();
      return { matched: true, title: spec?.title };
    }
    const already = CONTRADICTIONS.find((c) => {
      const bMatches = [c.evidenceB, ...(c.alternateEvidenceB ? [c.alternateEvidenceB] : [])];
      const direct = c.evidenceA === a && bMatches.includes(b);
      const rev = c.evidenceA === b && bMatches.includes(a);
      return (direct || rev) && this.state.solvedContradictions.includes(c.id);
    });
    if (already) {
      this.sound.playKeypadBeep(true);
      this.ui.toast(`「${already.title}」已自动记入卷宗。`, 'green');
      return { matched: true, alreadySolved: true, title: already.title };
    }
    this.sound.playKeypadBeep(false);
    this.ui.toast('这两条线索之间没有直接矛盾，换一组再比对。', 'amber');
    return { matched: false };
  }

  private cameraPose(): CameraPose {
    const { x, y, z } = this.camera.position;
    return { x, y, z, yaw: this.camera.rotation.y, pitch: this.camera.rotation.x, roll: this.camera.rotation.z };
  }

  private beginEndingSequence(ending: CinematicEnding): void {
    this.ui.clearRoomCallout();
    this.exitHidingSpot(true);
    this.eHeld = false;
    this.cranking = false;
    this.exitCrankProgress = 0;
    this.world.setExitCrankProgress(ending === 'bad_killed_underground' ? 0 : 1);
    this.ui.setCrankProgress(null);
    const entry = this.cameraPose(), [x,y,z] = this.state.horror.stalker.position;
    const fallYaw = ending === 'bad_killed_underground' ? fallSightline(entry, {x,y,z}, this.world.colliders) : entry.yaw;
    this.endingSeq = { ending, elapsedSec: -.001, entry, fallYaw };
    this.sound.setCinematicMix('ending');
    this.player.setEnabled(false);
    this.ui.hideForEnding();
  }

  private playEndingCue(cue: EndingCue, frame: EndingFrame): void {
    switch (cue) {
      case 'hydraulics': return this.sound.playBlastDoorOpen(frame.ending === 'bad_freed_killer' ? .22 : 1);
      case 'duct': return this.sound.playBarRattle(1);
      case 'loft': return this.sound.playSealedLoftKnock();
      case 'step': return this.sound.playEndingBoot(frame.camera.x, Math.max(.06, frame.camera.y - 1.50), frame.camera.z, .49);
      case 'boot':
        if (frame.chen) this.sound.playEndingBoot(frame.chen.x, .07, frame.chen.z, .86);
        return;
      case 'drop': return this.sound.playBodycamDrop();
      case 'stop': return this.sound.playBodycamPowerOff();
      case 'slam': return this.sound.playAirlockTrapSlam();
      case 'phone': return this.sound.playPhonePickupDistant();
      case 'heart': return this.sound.playEndingHeartbeat(1 - .65 * frame.hypoxia);
      case 'hiss':
        return this.sound.playHorrorEvent({ id: 'vestibule-vent', type: 'sedative_hiss', roomId: 'COR-02',
          intensity: 1, position: [19.35, 2.86, .78], timestampMs: 0 }, this.camera.position);
    }
  }

  private skipEnding(): void {
    if (this.endingSeq && this.endingSeq.elapsedSec >= SKIP_AFTER_SECONDS) this.renderEnding(0, performance.now() / 1000, true);
  }

  private renderEnding(dt: number, nowSec: number, skip = false): void {
    const seq = this.endingSeq!;
    const duration = ENDING_SECONDS[seq.ending], previous = seq.elapsedSec;
    seq.elapsedSec = skip ? duration : Math.min(duration, Math.max(0, previous) + dt);
    const frame = sampleEnding(seq.ending, seq.elapsedSec / duration, seq.entry, seq.fallYaw);
    const pose = frame.camera;
    this.camera.position.set(pose.x, pose.y, pose.z);
    this.camera.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
    this.camera.getWorldDirection(this.cinematicForward);
    this.cinematicUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const fallen = seq.ending === 'bad_killed_underground';
    const lamp = fallen || pose.x > 22.5 || frame.hypoxia > .6 ? 'off' : this.state.flashlightMode;
    this.player.setFlashlightMode(lamp);
    this.sound.updateListener(this.camera.position, this.cinematicForward, this.cinematicUp);
    if (!skip) {
      this.sound.playRainAmbience(frame.rain);
      for (const cue of crossedEndingCues(seq.ending, previous, seq.elapsedSec)) this.playEndingCue(cue, frame);
    }
    this.world.setEndingFrame(frame);
    this.world.updatePowerVisuals(this.state.zones, fallen, false, dt);
    this.world.updateHorrorVisuals(this.state.horror, this.camera.position, this.cinematicForward, lamp, dt, nowSec, this.state.elapsedSec);
    this.renderer.render(this.scene, this.camera);
    this.bodycam.update(this.state.horror, frame, nowSec);
    if (seq.elapsedSec >= duration) {
      this.endingSeq = null;
      this.sound.setCinematicMix('debrief');
      this.world.setEndingFrame(null);
      this.openOverlay('ending');
    }
  }

  private tick = (nowMs: number): void => {
    if (this.disposed) return;
    const frameSeconds=Math.max(0,(nowMs-this.lastFrameMs)/1000);
    const dt = Math.min(0.1,frameSeconds);
    this.lastFrameMs = nowMs;
    const nowSec = nowMs / 1000;

    if (!this.state.started || this.ui.current === 'title') {
      // Atmospheric slow breathing camera inside CR-01 looking toward ISO-06 glass & CCTV desk
      const sway = Math.sin(nowSec * 0.28);
      this.camera.position.set(-0.6 + sway * 0.85, 1.58 + Math.sin(nowSec * 0.6) * 0.03, 2.35);
      this.camera.lookAt(0.1 + sway * 0.35, 1.48, -5.2);
      this.world.updatePowerVisuals(this.state.zones, false, false, dt);
      this.world.updateHorrorVisuals(this.state.horror, this.camera.position, new THREE.Vector3(0, 0, -1), 'off', dt, nowSec, this.state.elapsedSec);
      this.renderer.render(this.scene, this.camera);
      this.bodycam.update(this.state.horror, null, nowSec);
      return;
    }

    if (this.endingSeq) {
      if(!document.hidden) this.renderEnding(frameSeconds,nowSec);
      return;
    }
    if(this.ui.current==='ending') return;

    // Active exploration, hiding-spot peek & horror simulation
    let activePos: THREE.Vector3;
    let activeForward: THREE.Vector3;
    let isMoving = false;
    let isSprinting = false;
    let isCrouching = false;
    let roomId = this.state.currentRoom;
    let hiding = false;

    if (this.ui.current === 'none' && !document.hidden) this.updateBreath(dt);
    if (this.hidingSpot) {
      this.hideLerp = Math.min(1, this.hideLerp + dt * 5.2);
      const ease = 1 - (1 - this.hideLerp) ** 3;
      this.hideInsideVec.set(
        this.hidingSpot.insidePos[0],
        this.hidingSpot.insidePos[1],
        this.hidingSpot.insidePos[2],
      );
      this.camera.position.lerpVectors(this.hideFromPos, this.hideInsideVec, ease);
      const breath = Math.sin(nowSec * (1.8 + this.state.horror.heartbeatIntensity * 2.2)) * 0.004;
      this.camera.position.y += breath * (this.lungs.holding ? 0.23 : 1);
      this.camera.rotation.set(
        this.hidePeekPitch,
        this.hidingSpot.insideYaw + this.hidePeekYaw,
        0,
        'YXZ',
      );
      this.camera.getWorldDirection(this.hideForwardVec);
      activePos = this.camera.position;
      activeForward = this.hideForwardVec;
      isCrouching = true;
      roomId = this.hidingSpot.roomId;
      hiding = true;
    } else {
      const motion = this.player.update(
        dt,
        this.world.colliders,
        this.state.horror.dread,
        this.state.horror.injuries,
        this.state.horror.heartbeatIntensity,
      );
      if (motion.stepped) {
        this.sound.playFootstep(motion.surface, motion.isCrouching);
      }
      activePos = motion.position;
      activeForward = motion.forward;
      isMoving = motion.isMoving;
      isSprinting = motion.isSprinting;
      isCrouching = motion.isCrouching;
      roomId = this.world.getRoomAt(motion.position.x, motion.position.z);
      hiding = this.world.isPlayerInHidingSpot(motion.position, roomId, motion.isCrouching);
    }

    const lookingGlass = this.world.isLookingAtObservationGlass(activePos, activeForward);

    const watching = this.ui.current === 'cctv_monitor';
    if ((this.ui.current === 'none' || (watching && !this.interruptCctvIfUnsafe())) && this.state.ending === 'none') {
      const prevInjuries = this.state.horror.injuries;
      const prev = this.state;
      const result = stepHorrorDirector(
        this.state,
        watching ? cctvObservation(activePos, activeForward, this.ui.watchingCctvGlass) : {
          isMoving,
          isSprinting,
          isCrouching,
          flashlightMode: this.player.flashlightMode,
          roomId,
          playerPos: activePos,
          playerForward: activeForward,
          lookingAtObservationGlass: lookingGlass,
          inHidingSpot: hiding,
          holdingBreath: this.lungs.holding,
          breathGasp: this.lungs.gaspSec > 0,
          sightBlocked: this.world.sightBlocked,
        },
        dt,
      );
      this.state = {
        ...result.state,
        battery: this.player.battery,
      };
      if (watching) this.interruptCctvIfUnsafe();
      if (prev.currentRoom !== this.state.currentRoom || prev.activeDialogueId !== this.state.activeDialogueId
        || prev.act !== this.state.act || prev.horror.stalker.active !== this.state.horror.stalker.active) {
        this.roomCalloutPending = true;
        this.ui.clearRoomCallout();
      }

      // Sync knockback position if stalker just grabbed & injured player
      if (this.state.horror.injuries > prevInjuries) {
        const shelter = this.hidingSpot;
        if (shelter) this.exitHidingSpot(true);
        if (this.state.ending === 'bad_killed_underground') {
          this.persist();
          this.beginEndingSequence('bad_killed_underground');
        } else {
          const pose = this.player.getPose();
          this.player.setPose(shelter?.exitPos ?? this.state.playerPos, pose.yaw, pose.pitch);
          this.ui.toast('你被陈默抓伤了！镜片开裂——立刻熄灯躲进掩体，再被抓到就完了！', 'crimson');
        }
      }

      for (const ev of result.events) {
        this.sound.playHorrorEvent(ev, activePos);
        if (ev.type === 'exit_slam') {
          this.ui.toast('东头气密主闸在身后轰然反锁！', 'crimson');
        } else if (ev.type === 'slot_note_slide') {
          this.ui.toast('头顶铁管敲响三声——北侧焊门缝下推出了一张带血折纸！', 'amber');
        } else if (ev.type === 'blackout_end') {
          this.ui.toast('北阁检修梯重新合上了，主廊应急照明恢复。', 'green');
          this.persist();
        } else if (ev.type === 'pump_bulb_pop') {
          this.ui.toast('头顶灯泡炸灭——背后传来一阵潮湿的烟咳！', 'crimson');
        } else if (ev.type === 'dorm_door_rattle') {
          this.ui.toast('宿舍铁门被猛地晃响，有人就在门外！', 'crimson');
        } else if (ev.type === 'distant_lantern_pass') {
          this.ui.toast('主廊东头深处晃过一盏昏黄提灯……', 'amber');
        }
      }

      if(this.endingSeq) {this.renderEnding(0,nowSec);return;}
      this.checkActBannerAndDialogue();
      if (this.state.elapsedSec - this.lastSaveAt >= 10) this.persist();
    }
    if (!watching && this.ui.current === 'none' && this.state.ending === 'none') {
      this.target = this.hidingSpot ? null : this.player.getTargetedInteractable(this.world.interactables, 2.8);

      // Auto-discover blood trail if aiming UV flashlight directly at it
      if (
        this.target?.def.kind === 'blood_trail' &&
        this.player.flashlightMode === 'uv' &&
        !this.state.horror.bloodTrailDiscovered
      ) {
        const prevSolved = this.state.solvedContradictions;
        this.state = discoverBloodTrail(this.state);
        this.ui.toast('365nm 紫外光下浮现两道新鲜拖曳血痕，直通隔离室！', 'uv');
        this.announceAutoDeductions(prevSolved);
        this.persist();
      }

    } else {
      this.target = null;
    }
    this.updateExitCrank(dt);
    if(this.endingSeq) {this.renderEnding(0,nowSec);return;}

    this.sound.updateListener(activePos, activeForward, this.camera.up);
    this.deliverRoomCallout();
    this.sound.updateAmbience(this.state.zones, this.state.horror, dt);
    this.world.updatePowerVisuals(
      this.state.zones,
      this.state.horror.blackoutActive,
      isPowerOverloaded(this.state.zones),
      dt,
    );
    this.world.setShenViewportState(this.state);
    this.world.updateHorrorVisuals(
      this.state.horror,
      activePos,
      activeForward,
      this.player.flashlightMode,
      dt,
      nowSec,
      this.state.elapsedSec,
    );
    for (const cue of this.world.consumeLoftAudioCues()) {
      if (this.state.ending === 'none') this.sound.playLoftHatch(cue);
    }

    if (this.ui.current === 'cctv_monitor') {
      this.ui.updateCctvMonitor(this.state, dt, nowSec);
    } else {
      this.renderer.render(this.scene, this.camera);
      this.bodycam.update(this.state.horror, null, nowSec, this.lungs.holding);
    }
    if (this.hidingSpot) {
      const s = this.state.horror.stalker;
      const near = s.active && Math.hypot(s.position[0] - activePos.x, s.position[2] - activePos.z) < 7;
      this.ui.setHidingOverlay(this.hidingSpot.style, near || (this.state.horror.dormRattleSec ?? 0) > 0,
        this.hidingSpot.label, this.lungs.reserve, this.lungs.holding, this.lungs.gaspSec > 0);
    }
    this.ui.updateHud(this.state, this.target?.def ?? null, isCrouching, {
      hidingLabel: this.hidingSpot?.label ?? null,
      holdingBreath: this.lungs.holding,
      canCrankExit: this.canCrankExitDoor(),
    });
  };

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.listeners.abort();
    this.ui.dispose();
    this.player.dispose();
    this.sound.dispose();
    this.bodycam.dispose();
    this.world.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
