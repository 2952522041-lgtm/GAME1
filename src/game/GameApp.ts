import * as THREE from 'three';
import { SoundEngine } from '../audio/soundEngine';
import { BUNKER_RESUME_POINTS, CONTRADICTIONS, DIALOGUES, DOCUMENTS, EVIDENCE_CATALOG, POWER_ZONES, TAPES } from '../data/storyData';
import { ACT5_CALL_CLUES, EXPANSION_CALLOUTS, EXPANSION_CONTRADICTIONS, EXPANSION_DIALOGUES, EXPANSION_DOCUMENTS,
  EXPANSION_TAPES, EXPANSION_WAYPOINTS as W, getExpansionDialogueChoices, getExpansionRoomAt,
  type ExpansionEvidenceId, type ExpansionPoint, type ExpansionWaypointId } from '../data/expansionData';
import { ACT5_ENDING_DURATIONS, crossedAct5Cues, LOFT_CLIMB_SECONDS, sampleAct5Ending, sampleLoftClimb,
  type Act5Cue, type Act5EndingType } from '../graphics/act5Choreography';
import { buildAct5World, type Act5World, type Act5InteractableDef } from '../graphics/act5WorldBuilder';
import { inspectViewerStats, isExpansionInspectId, type ExpansionInspectId } from '../graphics/inspectViewer';
import { LOFT_FLOOR_Y, LOFT_STEP_OFF } from '../graphics/loftWorldBuilder';
import { BODYCAM_EXPOSURE, BodycamOverlay, configureRealisticRenderer } from '../graphics/bodycamPost';
import { ENDING_SECONDS, SKIP_AFTER_SECONDS, crossedEndingCues, fallSightline, sampleEnding,
  type CameraPose, type CinematicEnding, type EndingCue, type EndingFrame } from '../graphics/endingChoreography';
import { buildBunkerWorld, type BunkerWorld, type HidingSpotPose } from '../graphics/worldBuilder';
import { FpsController } from '../graphics/fpsController';
import type { ColliderBoxLike, TargetedInteractable } from '../player/fpsController';
import { cctvInterruption, cctvObservation } from '../systems/cctv';
import { acceptGuCall, answerGatePhone, atAct5Waypoint, attemptAct5Escape, callAct5Police, chooseAct5DialogueOption,
  collectPlayerPhone, createInitialAct5State, enterAct5FromExit, getCaseDiscoveries, getVanPatrolPose, reconnectGateLine, startShenRainDialogue,
  stepAct5Stealth, strikeFuelDrums, triggerYardDistraction, unlockGateCabinet, type Act5Route, type Act5State,
  type Act5StealthInput, type PolicePhone } from '../systems/act5Engine';
import { stepHorrorDirector } from '../systems/horrorDirector';
import { loadCaseArchive, recordRunOutcome, saveCaseArchive, type ArchiveEndingId } from '../systems/dossierArchive';
import { SAVE_KEY, hasSavedGame, loadGameState, restoreExpansion, saveGameState } from '../systems/saveSystem';
import { collectLoftItem, collectLoftTape, createInitialLoftState, discoverLoftDocument, dropLoftBolt,
  enterLoft, exitLoft, getLoftConfrontation, getLoftDialogueContext, getLoftSurveillance, readLoftLogUnderUv,
  releaseLoftHatch, sabotageLoftPa, stepLoftUrgency, type LoftState } from '../systems/loftEngine';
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
  HORROR_TIMING,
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
  DeckTapeId,
  EvidenceId,
  FlashlightMode,
  GameState,
  InspectDocumentId,
  KeyItemId,
  OverlayType,
  PlayableRoomId,
  PowerZoneId,
  StoryAct,
  TapeId,
  TapePlaybackMode,
  UserSettings,
} from '../types';
import { DEFAULT_USER_SETTINGS, SETTING_RANGES } from '../types';
import { DECK_TAPES, loftHatchStatus, OverlayManager, type InspectTarget, type PhoneMode, type PhoneView } from '../ui/overlays';

const SETTINGS_KEY = 'station_sub07_v2_settings';
const QUALITY_KEY = 'station_sub07_v2_quality';
export type GraphicsQuality = 'low' | 'medium' | 'high';
// V2 has no room-visit history. Bind the board's visit marker to the exact
// checkpoint so replacing or restoring an older slot cannot spoil another run.
const DUCT_VISIT_KEY = SAVE_KEY + '_duct_visit';
function checkpointStamp(raw: string): string {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619);
  return raw.length + '-' + (hash >>> 0).toString(16);
}

function savedDuctVisit(): boolean {
  try {
    const stamp = localStorage.getItem(DUCT_VISIT_KEY);
    const raw = stamp && localStorage.getItem(SAVE_KEY);
    return !!raw && checkpointStamp(raw) === stamp;
  } catch { return false; }
}

function normalizeSettings(stored: Partial<UserSettings> | null): UserSettings {
  const readNumber = (key: keyof typeof SETTING_RANGES) => {
    const value = stored?.[key], { min, max } = SETTING_RANGES[key];
    return typeof value === 'number' && Number.isFinite(value)
      ? THREE.MathUtils.clamp(value, min, max) : DEFAULT_USER_SETTINGS[key];
  };
  const brightnessSteps = 1 / SETTING_RANGES.brightness.step;
  return {
    sensitivity: readNumber('sensitivity'), volume: readNumber('volume'),
    brightness: Math.round(readNumber('brightness') * brightnessSteps) / brightnessSteps,
    muted: stored?.muted === true, ttsEnabled: stored?.ttsEnabled === true,
    reduceMotion: stored?.reduceMotion === true, largeSubtitles: stored?.largeSubtitles === true,
  };
}
const emptyLoft=createInitialLoftState();
const emptyAct5=createInitialAct5State();
const FIELD_FOV=68;
const isOutdoorRoom = (room: PlayableRoomId): room is 'SUR-08' | 'GATE-09' => room === 'SUR-08' || room === 'GATE-09';

/** The FPS springs operate relative to the walking surface. Picking, the lamp, audio and saved poses use world space. */
export class FloorFpsController extends FpsController {
  private readonly floorFrame = new THREE.Group();
  private retainingPointer = false;
  constructor(camera: THREE.PerspectiveCamera, element: HTMLElement, scene: THREE.Scene, colliders: readonly ColliderBoxLike[]) {
    super(camera,element,scene,colliders);
    this.floorFrame.name='Player walking surface';
    scene.add(this.floorFrame);
    this.floorFrame.add(camera);
  }
  setFloorY(floorY: number, standingEye = 1.65) {
    this.floorFrame.position.y = floorY + (standingEye - 1.65);
  }
  suspendForClimb(): void {
    // Clearing the movement keys must not surrender the browser's mouse capture mid-rung.
    this.retainingPointer = true;
    try { this.setEnabled(false); } finally { this.retainingPointer = false; }
    this.setViewmodelVisible(false);
  }
  override exitPointerLock(): void {
    if (!this.retainingPointer) super.exitPointerLock();
  }
  override setPose([x,y,z]: [number,number,number],yaw: number,pitch: number) {
    // The base constructor also sets the initial ground pose, before the frame is attached.
    super.setPose([x,y-(this.floorFrame?.position.y ?? 0),z],yaw,pitch);
  }
  override getPose() {
    const pose=super.getPose();
    pose.pos[1]+=this.floorFrame.position.y;
    return pose;
  }
  override dispose() {
    super.dispose();
    this.floorFrame.removeFromParent();
  }
}

type ClimbDirection = 'up' | 'down';
interface LoftClimb { direction: ClimbDirection; elapsed: number; rung: number; entry: CameraPose }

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
      openArchiveGallery?: () => void;
      startNew?: () => void;
      triggerAct3?: () => void;
      enterLoft?: () => void;
      setLoftState?: (patch: Partial<LoftState>) => void;
      openInspectExpansion?: (id: ExpansionInspectId) => void;
      enterAct5?: (route?: Act5Route) => void;
      openGateCabinet?: () => void;
      openFeaturePhone?: (mode?: PhoneMode) => void;
      playAct5Ending?: (ending: Act5EndingType, atSec?: number) => void;
    };
  }
}

export class GameApp {
  private readonly host: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  // Phase-2 fields: assigned in completeStartup() so the title can paint first.
  private world!: BunkerWorld;
  /** Built lazily at the surface exit; every activation path funnels through ensureAct5World(). */
  private act5World: Act5World | null = null;
  private exteriorColliders: readonly ColliderBoxLike[] = [];
  private player!: FloorFpsController;
  private readonly sound: SoundEngine;
  private readonly bodycam: BodycamOverlay;
  private readonly ui: OverlayManager;

  private state: GameState;
  private settings: UserSettings;
  private graphicsQuality: GraphicsQuality = 'medium';
  private adaptiveScale = 1;
  private slowFrameStreak = 0;
  private fastFrameStreak = 0;
  private target: TargetedInteractable | null = null;
  private lastActBanner: StoryAct = 1;
  private lastSpokenDialogueId: string | null = null;
  private archiveReturnTo: OverlayType = 'title';
  private endingSeq: EndingSequence | { ending: Act5EndingType; elapsedSec: number } | null = null;
  private driverStride = 0;
  private outdoorCrouched = false;
  private get act5(): Act5State { return this.state.expansion?.act5 ?? emptyAct5; }
  private set act5(act5: Act5State) {
    this.state = { ...this.state, expansion: { ...this.state.expansion, act5 } };
  }
  private get fieldHorror(): GameState['horror'] {
    const { horror } = this.state, catches = this.act5.active ? this.act5.vanPatrol.catches : 0;
    return catches ? { ...horror, injuries: Math.min(2, horror.injuries + catches) } : horror;
  }
  private loftClimb: LoftClimb | null = null;
  private get loft(): LoftState { return this.state.expansion?.loft ?? emptyLoft; }
  private set loft(loft: LoftState) {
    if (loft!==this.loft) this.state={...this.state,expansion:{...this.state.expansion,loft}};
  }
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
  // Startup telemetry (02a/02d) and scene-draw counters (04a). Cheap scalars, always on.
  private readonly startupMarks: Record<string, number> = {};
  private mainRenders = 0;
  private act5WorldBuilds = 0;
  private act5WorldBuildMs = 0;

  private markStartup(label: string): void {
    this.startupMarks[label] = performance.now();
    this.publishStartupPerf();
  }

  /** The Act 5 courtyard is only built once the investigation can actually reach it (02c). */
  private ensureAct5World(): Act5World {
    if (this.act5World) return this.act5World;
    const start = performance.now();
    this.act5World = buildAct5World(this.scene);
    this.act5WorldBuilds++;
    this.act5WorldBuildMs = performance.now() - start;
    this.act5World.setVisible(false);
    this.exteriorColliders = [...this.world.colliders, ...this.act5World.colliders];
    this.publishStartupPerf();
    return this.act5World;
  }

  private publishStartupPerf(): void {
    const host = window as unknown as Record<string, unknown>;
    const perf = (host.__SUB07_PERF__ ?? {}) as Record<string, unknown>;
    // Merge so a titlePainted stamp written by main.ts survives later publishes.
    perf.marks = { ...(perf.marks ?? {}), ...this.startupMarks };
    perf.bunkerStages = this.world?.buildProfile ?? [];
    perf.act5WorldBuilds = this.act5WorldBuilds;
    perf.act5WorldBuildMs = this.act5WorldBuildMs;
    perf.mainRenders = () => this.mainRenders;
    perf.inspectRenders = () => inspectViewerStats.renders;
    host.__SUB07_PERF__ = perf;
  }

  /** Every presented main-scene frame goes through here so the draw counter (04a) stays exact. */
  private renderMainScene(): void {
    this.mainRenders++;
    this.renderer.render(this.scene, this.camera);
  }

  constructor(host: HTMLElement) {
    // Phase 1 is deliberately light so the browser can paint the title before the
    // synchronous underground build runs in completeStartup().
    this.markStartup('constructorStart');
    this.host = host;
    this.settings = this.loadSettings();
    this.graphicsQuality = this.loadGraphicsQuality();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FIELD_FOV, window.innerWidth / window.innerHeight, 0.06, 65);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: false, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.domElement.className = 'webgl-stage';
    configureRealisticRenderer(this.renderer, this.scene);
    this.host.append(this.renderer.domElement);

    this.bodycam = new BodycamOverlay(this.host, this.renderer.domElement);
    this.applyGraphicsQuality(this.graphicsQuality, false);

    this.sound = new SoundEngine();
    this.sound.setMasterVolume(this.settings.volume);
    this.sound.setMuted(this.settings.muted);
    this.sound.setTtsEnabled(this.settings.ttsEnabled);

    this.state = { ...createInitialGameState(), expansion:restoreExpansion() };

    this.ui = new OverlayManager(this.host, {
      onStartNew: () => this.startNewInvestigation(),
      onContinue: () => this.continueSavedInvestigation(),
      onResume: () => this.resumeGameplay(),
      onReturnTitle: () => this.returnToTitle(),
      onSave: () => {
        const ok = this.persist();
        this.ui.toast(ok ? '已保存当前调查进度。' : '存档失败，浏览器存储受限。', ok ? 'green' : 'amber');
      },
      onReset: () => this.startNewInvestigation(),
      onCloseOverlay: () => this.closeOverlay(),
      onOpenArchiveGallery: () => this.openOverlay('archive_gallery'),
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
      onUnlockGateCabinet: (code) => this.handleGateCabinetCode(code),
      onAnswerGu: () => {
        this.sound.playFeaturePhoneKey('#');
        this.act5 = acceptGuCall(this.act5);
        this.persist();
        this.ui.refresh(this.state);
      },
      onDial110: source => this.handlePoliceCall(source),
      onPhoneKey: digit => this.sound.playFeaturePhoneKey(digit),
      onChooseBulkhead: (choice) => this.handleChooseBulkhead(choice),
      onChooseDialogue: (choiceId) => this.handleChooseDialogue(choiceId),
      onLinkContradiction: (a, b) => this.handleLinkContradiction(a, b),
      onUnlockHint: (hintId) => {
        this.state = unlockNextHintTier(this.state, hintId);
        this.persist();
        this.ui.refresh(this.state);
      },
      onNotesChange: (notes) => {
        this.state = { ...this.state, notes };
        this.persist();
      },
      onSettingsChange: (patch) => this.applySettings(patch),
      onGraphicsQualityChange: (q) => this.applyGraphicsQuality(q, true),
      hasSaveNow: () => hasSavedGame(),
    });

    this.ui.setHasSave(hasSavedGame());
    this.ui.setSettings(this.settings);
    this.ui.setGraphicsQuality(this.graphicsQuality);
    this.ui.setStartupReady(false);
    this.ui.show('title', this.state);
    this.markStartup('titleShown');

    this.bindEvents();
    this.exposeDebugHook();
  }

  /** Phase 2 of boot: build the playable world and open the loop. Paints the title first in the browser. */
  completeStartup(): void {
    if (this.world) return;
    this.markStartup('worldBuildStart');
    this.world = buildBunkerWorld(this.scene);
    this.markStartup('worldBuildEnd');
    // Act 5 courtyard is deferred until the investigation approaches the surface exit (02c).
    this.exteriorColliders = [...this.world.colliders];
    this.player = new FloorFpsController(this.camera, this.renderer.domElement, this.scene, this.world.colliders);
    this.player.sensitivity = this.settings.sensitivity;
    this.player.reduceMotion = this.settings.reduceMotion;
    this.player.setEnabled(false);
    this.syncWorldFromState(true);
    this.ui.setStartupReady(true);
    this.lastFrameMs = performance.now();
    this.renderer.setAnimationLoop(this.tick);
    this.markStartup('startupReady');
  }

  private loadGraphicsQuality(): GraphicsQuality {
    try {
      const raw = localStorage.getItem(QUALITY_KEY);
      if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
    } catch {
      /* ignore */
    }
    return 'medium';
  }

  private targetPixelRatio(): number {
    const dpr = window.devicePixelRatio || 1;
    if (this.graphicsQuality === 'low') return Math.min(dpr, 0.78);
    if (this.graphicsQuality === 'high') return Math.min(dpr, 1.5);
    const base = window.innerWidth >= 1100 ? Math.min(dpr, 1.0) : Math.min(dpr, 1.25);
    return Math.max(0.65, base * this.adaptiveScale);
  }

  private applyGraphicsQuality(quality: GraphicsQuality, persist: boolean): void {
    this.graphicsQuality = quality;
    this.adaptiveScale = 1;
    this.slowFrameStreak = 0;
    this.fastFrameStreak = 0;
    const shadowsOn = quality !== 'low';
    if (this.renderer.shadowMap) {
      this.renderer.shadowMap.enabled = shadowsOn;
      this.renderer.shadowMap.needsUpdate = shadowsOn;
    }
    this.renderer.setPixelRatio(this.targetPixelRatio());
    this.bodycam.setPerformanceMode(quality === 'low');
    this.ui?.setGraphicsQuality(quality);
    if (persist) {
      try { localStorage.setItem(QUALITY_KEY, quality); } catch { /* ignore */ }
    }
  }

  private stepAdaptivePerformance(frameMs: number): void {
    if (this.graphicsQuality !== 'medium' || document.hidden || frameMs <= 0 || frameMs > 400) return;
    if (frameMs > 42) {
      this.slowFrameStreak++;
      this.fastFrameStreak = 0;
      if (this.slowFrameStreak >= 24 && this.adaptiveScale > 0.68) {
        this.adaptiveScale = this.adaptiveScale > 0.85 ? 0.80 : 0.68;
        this.slowFrameStreak = 0;
        this.renderer.setPixelRatio(this.targetPixelRatio());
        this.bodycam.setPerformanceMode(this.adaptiveScale <= 0.70);
      }
    } else if (frameMs < 24) {
      this.fastFrameStreak++;
      this.slowFrameStreak = 0;
      if (this.fastFrameStreak >= 90 && this.adaptiveScale < 1) {
        this.adaptiveScale = this.adaptiveScale < 0.75 ? 0.80 : 1;
        this.fastFrameStreak = 0;
        this.renderer.setPixelRatio(this.targetPixelRatio());
        this.bodycam.setPerformanceMode(false);
      }
    } else {
      this.slowFrameStreak = 0;
    }
  }

  private loadSettings(): UserSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return normalizeSettings(JSON.parse(raw));
    } catch {
      /* ignore storage failure */
    }
    return { ...DEFAULT_USER_SETTINGS };
  }

  private applySettings(patch: Partial<UserSettings>): void {
    const previous = this.settings;
    this.settings = normalizeSettings({ ...previous, ...patch });
    this.player.sensitivity = this.settings.sensitivity;
    this.player.reduceMotion = this.settings.reduceMotion;
    if (previous.volume !== this.settings.volume) this.sound.setMasterVolume(this.settings.volume);
    if (previous.muted !== this.settings.muted) this.sound.setMuted(this.settings.muted);
    if (previous.ttsEnabled !== this.settings.ttsEnabled) this.sound.setTtsEnabled(this.settings.ttsEnabled);
    this.ui.setSettings(this.settings);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      /* ignore */
    }
  }

  private updateExposure(multiplier = 1, dt?: number): void {
    const target = BODYCAM_EXPOSURE * (this.settings?.brightness ?? DEFAULT_USER_SETTINGS.brightness) * multiplier;
    const current = this.renderer.toneMappingExposure;
    this.renderer.toneMappingExposure = dt === undefined || Math.abs(current - target) < 0.0005
      ? target : THREE.MathUtils.damp(current, target, 14, dt);
  }

  private bindEvents(): void {
    const opts = { signal: this.listeners.signal };
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(this.targetPixelRatio());
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.bodycam.resize();
    }, opts);

    this.renderer.domElement.addEventListener('mousedown', (e) => {
      if (this.loftClimb) return;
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
      if (this.disposed || this.loftClimb) return;
      if (this.endingSeq && e.code==='Space') {
        e.preventDefault();
        if(!e.repeat) this.skipEnding();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === 'TEXTAREA' || tag === 'INPUT';

      if (e.code === 'Escape') {
        // A pending overwrite warning owns Esc first: cancelling keeps the current screen untouched.
        if (this.ui.cancelOverwriteConfirm()) {
          e.preventDefault();
          return;
        }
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
      // R4a: while the overwrite warning is open it owns Tab, wherever focus currently sits.
      if (e.code === 'Tab' && this.ui.confirmPending) {
        e.preventDefault();
        this.ui.moveOverwriteFocus(e.shiftKey);
        return;
      }
      if (e.code === 'Tab' && (this.ui.current === 'none' || this.ui.current === 'case_board')
        && this.state.started && !this.endingSeq && this.state.ending === 'none') {
        e.preventDefault();
        // 06a: Tab opens the dossier with focus inside; further Tabs (also from the
        // memo textarea) walk its controls, Shift+Tab walks back, Esc closes it.
        if (this.ui.current === 'case_board') this.ui.moveBoardFocus(e.shiftKey);
        else this.openOverlay('case_board');
        return;
      }

      if (typing) return;

      if (e.code === 'KeyP' && this.act5.active && !this.endingSeq && this.act5.ending === 'none'
        && this.act5.evidence.includes('ITEM-PLAYER-PHONE')
        && (this.ui.current === 'none' || this.ui.current === 'inspect' || this.ui.current === 'feature_phone')) {
        e.preventDefault();
        if (!e.repeat) {
          if (this.ui.current === 'feature_phone') this.closeOverlay();
          else this.openFieldPhone();
        }
        return;
      }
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
        if (e.code === 'KeyE' && !e.repeat && !this.act5.activeDialogueId) {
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
        openArchiveGallery: () => this.openOverlay('archive_gallery'),
        startNew: () => this.startNewInvestigation(),
        teleport: (pos: [number, number, number], yaw = 0, pitch = 0) => {
          const currentRoom=this.playableRoomAt(pos);
          this.loftClimb=null;
          if (currentRoom==='LOFT-08') this.loft={...this.loft,playerInLoft:true};
          else this.loft=exitLoft(this.loft);
          this.setWalkingSurface(pos);
          this.player.setPose(pos, yaw, pitch);
          if (this.act5.active) this.act5 = { ...this.act5, playerPos: this.feetAt(pos) };
          this.roomCalloutPending = true;
          this.ui.clearRoomCallout();
          this.state = {
            ...this.state,
            playerPos: [...pos],
            playerYaw: yaw,
            playerPitch: pitch,
            currentRoom,
          };
        },
        enterLoft: () => {
          if (!this.state.started) void this.sound.unlock().catch(() => {});
          this.endingSeq=this.loftClimb=null;
          this.exitHidingSpot(true);
          this.state={...this.state,started:true,act:4,ending:'none',activeDialogueId:null,bulkheadChoice:'none',
            horror:{...this.state.horror,act3Triggered:true,act3Survived:true,blackoutActive:false,
              blackoutRemainingSec:0,injuries:0,escapeAlarmActive:false,
              stalker:{...createInitialGameState().horror.stalker,nextWaveSec:HORROR_TIMING.firstPatrolDelaySec}}};
          this.lastFrameMs=performance.now();
          this.lastActBanner=4;
          this.act5=createInitialAct5State();
          this.loft={...exitLoft(this.loft),hatchUnlocked:true,playerInLoft:true};
          this.placeAtLadderStop('up');
          this.syncWorldFromState(true);
          this.openOverlay('none');
        },
        setLoftState: (patch: Partial<LoftState>) => {
          const before=this.loft;
          const base=patch.playerInLoft === false ? exitLoft(before) : before;
          this.loft={...base,...structuredClone(patch)};
          if (before.playerInLoft!==this.loft.playerInLoft) {
            this.loftClimb=null;
            this.placeAtLadderStop(this.loft.playerInLoft?'up':'down');
            this.openOverlay('none');
          }
          if (before.paSabotaged!==this.loft.paSabotaged) this.sound.restoreLoftAudio(this.loft.paSabotaged);
          this.world.updateLoftState(this.loft,5);
        },
        openInspectExpansion: (id: ExpansionInspectId) => {
          if (isExpansionInspectId(id)) this.openInspect(id);
        },
        enterAct5: (route: Act5Route = 'SEAL_CHEN') => this.debugEnterAct5(route),
        openGateCabinet: () => {
          this.debugPlaceOutside('gate_cabinet');
          this.openOverlay('gate_cabinet');
        },
        openFeaturePhone: (mode: PhoneMode = 'incoming_gu') => this.debugPhone(mode),
        playAct5Ending: (ending: Act5EndingType, atSec = 0) => {
          if (!Object.hasOwn(ACT5_ENDING_DURATIONS, ending)) return;
          if (!this.act5.active || this.act5.ending !== 'none') this.debugEnterAct5('SEAL_CHEN');
          this.act5 = { ...this.act5, activeDialogueId: null, ending, hushCause: ending === 'act5_hushed_disappearance' ? 'caught' : null };
          this.beginAct5Ending(ending, atSec);
          this.renderEnding(0, performance.now()/1000);
        },
        openOverlay: (overlay: OverlayType, target?: InspectTarget) => {
          if (overlay === 'inspect' && target) this.openInspect(target, false);
          else this.openOverlay(overlay);
        },
      }),
    };
  }

  private debugEnterAct5(route: Act5Route): void {
    void this.sound.unlock().catch(() => {});
    this.exitHidingSpot(true);
    this.endingSeq = this.loftClimb = null;
    const initial = createInitialGameState();
    let game: GameState = { ...initial, started: true, act: 4, currentRoom: 'COR-02',
      playerPos: [18.2, 1.65, 0], horror: { ...initial.horror, act3Triggered: true, act3Survived: true },
      expansion: { loft: exitLoft(this.loft), act5: createInitialAct5State() } };
    if (route === 'SEAL_BOTH') {
      game = discoverDocument(game, 'ITEM-ZHOU-REMAINS');
      game = tryOpenSecretStash(discoverDocument(game, 'DOC-SCRATCH'));
    }
    game = mountExitWheel(collectKeyItem(game, 'ITEM-WHEEL-MAIN'));
    this.state = chooseBulkheadSeal({ ...game, zones: { ...game.zones, ZONE_EXIT_VALVE: true } }, route);
    this.lastActBanner = 4;
    this.lastFrameMs = performance.now();
    this.lastSaveAt = this.state.elapsedSec;
    this.player.battery = this.state.battery;
    this.player.setFlashlightMode('off');
    this.activateAct5(attemptExitEscape(this.state), false);
    this.placeOutside([22.96, 1.82, 0], -1.48);
    this.syncWorldFromState(true);
    this.openOverlay('none');
  }

  private debugPlaceOutside(site: ExpansionWaypointId): void {
    if (!this.act5.active || this.act5.ending !== 'none' || this.loft.playerInLoft) this.debugEnterAct5('SEAL_BOTH');
    this.placeOutside(W[site].position, -Math.PI / 2);
  }

  private debugPhone(mode: PhoneMode): void {
    this.debugPlaceOutside('gate_cabinet');
    if (this.act5.activeDialogueId) this.act5 = { ...this.act5, activeDialogueId: null };
    this.act5 = collectPlayerPhone(unlockGateCabinet(this.act5, '0919'));
    if (mode === 'incoming_gu' && !this.guOnLine())
      this.act5 = { ...this.act5, guCallSource:'player_phone', activeDialogueId:'ACT5_GU_CALL' };
    if (mode !== 'incoming_gu' && this.guOnLine()) this.act5 = chooseAct5DialogueOption(this.act5, 'hang_up');
    if (mode === 'dial_110') this.debugPlaceOutside('ridge_signal');
    this.openOverlay('feature_phone', { mode, source:'ridge_signal' });
  }

  private startNewInvestigation(): void {
    // Stage and write the fresh checkpoint first: when a slot already exists, a failed
    // write must leave the live investigation and the old slot untouched (01c).
    const fresh: GameState = { ...createInitialGameState(), started: true, flashlightMode: 'white',
      expansion: restoreExpansion() };
    const hadSave = hasSavedGame();
    const saved = saveGameState(fresh);
    if (!saved && hadSave) {
      this.ui.setHasSave(true);
      this.ui.toast('新夜班存档写入失败，浏览器存储受限；当前进度已保留，可稍后重试。', 'amber');
      return;
    }
    if (saved) {
      try {
        // The duct-visit board marker belongs to the checkpoint that was just replaced.
        if (localStorage.getItem(DUCT_VISIT_KEY) !== null) localStorage.removeItem(DUCT_VISIT_KEY);
      } catch { /* A blocked store also cannot hold a stale marker. */ }
    }
    // R3a: with no old slot to protect, a blocked store must not trap the player on the
    // title — the first night runs in memory and says so until a save succeeds.
    void this.sound.unlock().catch(() => {});
    this.endingSeq = null;
    this.loftClimb = null;
    this.hidingSpot = null;
    this.resetRunFeedback();
    this.hideDragPoint = null;
    this.eHeld = false;
    this.exitCrankProgress = 0;
    this.ui.setHidingOverlay(null, false);
    this.ui.setCrankProgress(null);
    this.lastSpokenDialogueId = null;
    this.state = fresh;
    this.lastActBanner = 1;
    this.setWalkingSurface();
    this.player.battery = fresh.battery;
    this.player.setPose(fresh.playerPos, fresh.playerYaw, fresh.playerPitch);
    this.player.setFlashlightMode('white');
    this.syncWorldFromState(true);
    this.openOverlay('none');
    this.ui.showActBanner(1);
    this.ui.toast('进入七号封存站总控室。看看桌上的派工单，再往主廊查一圈。', 'default');
    if (!saved) this.ui.toast('浏览器存储受限：本次夜班进度尚未保存，可在暂停菜单「立即存档」重试。', 'amber');
    this.ui.setHasSave(saved);
    this.lastSaveAt = fresh.elapsedSec;
    this.roomCalloutPending = true;
    void this.player.requestPointerLock().catch(() => {});
  }

  private continueSavedInvestigation(): void {
    const saved = loadGameState();
    if (!saved) {
      this.openOverlay('title');
      return;
    }
    void this.sound.unlock().catch(() => {});
    this.endingSeq = null;
    this.loftClimb = null;
    this.hidingSpot = null;
    this.resetRunFeedback(saved.currentRoom === 'DUCT-07' || saved.zones.ZONE_ISO || savedDuctVisit());
    this.hideDragPoint = null;
    this.eHeld = false;
    this.exitCrankProgress = 0;
    this.ui.setHidingOverlay(null, false);
    this.ui.setCrankProgress(null);
    this.lastSpokenDialogueId = saved.activeDialogueId;
    this.state = { ...saved, started: true, expansion: restoreExpansion(saved.expansion) };
    // R1a: a surface checkpoint must prepare the courtyard through the same lazy entry
    // before any walking height, pose or collider is restored on a cold instance.
    if (this.act5.active) this.ensureAct5World();
    this.lungs.reserve = saved.breathReserve ?? 1;
    this.lungs.gaspSec = saved.breathGaspSec ?? 0;
    const legacyYard = !!saved.expansion?.act5?.route && saved.expansion.act5.active === undefined && !this.loft.playerInLoft;
    const legacyEscape = saved.ending === 'true_dawn_escape' || saved.ending === 'secret_seal_both';
    const resumeYardFeet = legacyYard || (legacyEscape && this.act5.active && !this.loft.playerInLoft);
    if (legacyEscape || legacyYard) this.activateAct5(attemptExitEscape(this.state), !resumeYardFeet);
    this.lastSaveAt = saved.elapsedSec;
    this.lastActBanner = this.state.act;
    this.setWalkingSurface();
    this.player.battery=saved.battery;
    this.player.setPose(this.state.playerPos, this.state.playerYaw, this.state.playerPitch);
    if (resumeYardFeet) this.placeOutside(this.act5.playerPos, saved.playerYaw, saved.playerPitch);
    if (this.loft.playerInLoft && this.world.getRoomAt(saved.playerPos[0],saved.playerPos[2],saved.playerPos[1])!=='LOFT-08')
      this.placeAtLadderStop('up');
    this.player.setFlashlightMode(this.state.flashlightMode);
    this.syncWorldFromState(true);
    const spot = saved.hidingSpotId && this.world.getHidingSpotPose(saved.hidingSpotId);
    if (spot && spot.roomId === this.state.currentRoom && this.state.ending === 'none' && this.act5.ending === 'none') {
      this.enterHidingSpot(spot, true);
    } else {
      this.clearObstructedSpawn();
    }
    if (this.act5.active && this.act5.ending !== 'none') {
      this.beginAct5Ending(this.act5.ending);
      this.renderEnding(0, performance.now()/1000, true);
    } else if (this.state.ending !== 'none') {
      this.beginEndingSequence(this.state.ending);
      this.renderEnding(0,performance.now()/1000,true);
    } else {
      if (this.guOnLine()) this.openFieldPhone();
      else this.openOverlay('none');
      this.ui.toast('已读取上次夜班存档。', 'green');
      if (legacyEscape && !resumeYardFeet) this.announceYard();
      else if (resumeYardFeet) this.persist();
      void this.player.requestPointerLock().catch(() => {});
    }
  }

  private resumeGameplay(): void {
    this.openOverlay('none');
    void this.player.requestPointerLock().catch(() => {});
  }

  private returnToTitle(): void {
    if (!this.persist()) {
      this.ui.toast('存档失败，当前调查仍在暂停。', 'amber');
      return;
    }
    this.state = { ...createInitialGameState(), expansion: restoreExpansion() };
    this.target = null;
    this.hidingSpot = null;
    this.exitCrankProgress = 0;
    this.ui.setCrankProgress(null);
    this.ui.setHidingOverlay(null, false);
    this.player.setFloorY(0);
    this.player.setFlashlightMode('off');
    this.syncWorldFromState(true);
    this.sound.updateEnvironment({ zone: 'none', rainIntensity: 0, vanRunning: false, dt: 0 });
    this.sound.setCinematicMix('debrief');
    this.openOverlay('title');
  }

  private openOverlay(overlay: OverlayType, phone?: PhoneView): void {
    if (overlay === 'title') this.ui.setHasSave(hasSavedGame());
    if (overlay === 'archive_gallery') {
      if (this.ui.current === overlay || this.endingSeq || this.loftClimb) return;
      this.archiveReturnTo = this.ui.current;
    }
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
    this.player?.setEnabled(
      overlay === 'none' && !this.hidingSpot && this.state.started && !this.endingSeq && this.state.ending === 'none'
        && !this.act5.activeDialogueId && this.act5.ending === 'none',
    );
    const viewState = overlay === 'archive_gallery' && this.archiveReturnTo === 'title' ? loadGameState() ?? this.state : this.state;
    this.ui.show(overlay, viewState, { phone });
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
    if (this.ui.current === 'archive_gallery') {
      this.openOverlay(this.archiveReturnTo);
      return;
    }
    if (this.guOnLine()) {
      if (this.ui.current === 'feature_phone') this.handleChooseDialogue('hang_up');
      else this.openFieldPhone();
      return;
    }
    this.openOverlay('none');
  }

  private outdoorFloor(x: number, z: number): number {
    return x >= W.exit_sill.position[0] ? this.act5World!.getGroundHeight(x,z) : 0;
  }

  private readonly followOutdoorFloor = (x: number, z: number) => this.player.setFloorY(this.outdoorFloor(x,z));

  private feetAt([x,,z]: ExpansionPoint): GameState['playerPos'] {
    return [x, this.loft.playerInLoft ? LOFT_FLOOR_Y : this.outdoorFloor(x,z), z];
  }

  private setWalkingSurface(pos: ExpansionPoint = this.state.playerPos): void {
    if (this.loft.playerInLoft) this.player.setFloorY(LOFT_FLOOR_Y, 1.57);
    else this.player.setFloorY(this.act5.active ? this.outdoorFloor(pos[0],pos[2]) : 0);
    this.player.setViewmodelVisible(true);
  }

  private clearObstructedSpawn(): void {
    const { currentRoom, playerPos } = this.state;
    if (currentRoom === 'LOFT-08' || isOutdoorRoom(currentRoom)) return;
    const [x,,z] = playerPos;
    const obstructed = this.world.colliders.some(b => b.active &&
      Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ)) < .35 - 1e-9);
    if (!obstructed) return;
    const pos: GameState['playerPos'] = [...BUNKER_RESUME_POINTS[currentRoom]];
    this.state = { ...this.state, playerPos: pos };
    this.player.setPose(pos, this.state.playerYaw, this.state.playerPitch);
  }

  private playableRoomAt([x,y,z]: ExpansionPoint): PlayableRoomId {
    if (this.act5.active && x >= W.exit_sill.position[0]) {
      const room = getExpansionRoomAt([x,y,z]);
      if (room) return room;
    }
    return this.world.getRoomAt(x,z,y);
  }

  private placeOutside([x,,z]: ExpansionPoint, yaw: number, pitch = 0): void {
    const floor = this.outdoorFloor(x,z);
    const pos: GameState['playerPos'] = [x, floor + 1.65, z];
    this.player.setFloorY(floor);
    this.player.setPose(pos, yaw, pitch);
    this.act5 = { ...this.act5, playerPos: [x, floor, z] };
    this.state = { ...this.state, playerPos: pos, playerYaw: yaw, playerPitch: pitch, currentRoom: this.playableRoomAt(pos) };
    this.target = null;
  }

  private placeAtLadderStop(direction: ClimbDirection): void {
    const up=direction==='up', end=sampleLoftClimb(direction,1);
    const pos: GameState['playerPos']=[up ? LOFT_STEP_OFF : end.x,end.y,end.z];
    this.setWalkingSurface();
    this.player.setPose(pos,-Math.PI/2,0);
    this.state={...this.state,loftVisited:true,currentRoom:up?'LOFT-08':'COR-02',playerPos:pos,playerYaw:-Math.PI/2,playerPitch:0};
    this.target=null;
    this.roomCalloutPending=true;
  }

  private beginLoftClimb(direction: ClimbDirection): void {
    const up=direction==='up', before=this.loft;
    const next=up ? enterLoft(before,this.state) : exitLoft(before);
    if (before===next) {
      this.sound.playDoorLocked();
      this.ui.toast(loftHatchStatus(this.state),'amber');
      return;
    }
    const entry=this.cameraPose();
    this.loftClimb={ direction,entry,elapsed:0,rung:0 };
    this.loft=next;
    this.eHeld=false;
    this.target=null;
    this.ui.clearRoomCallout();
    this.releaseCrank();
    this.player.suspendForClimb();
    this.player.setFloorY(0);
    this.camera.position.set(entry.x,entry.y,entry.z);
    this.sound.playLoftHatch('open');
    if (!up && before.boltDropped) this.sound.playLoftBoltSlide(false);
    this.ui.updateHud(this.state,null,false);
  }

  private renderLoftClimb(climb: LoftClimb, dt: number, now: number): void {
    climb.elapsed=Math.min(LOFT_CLIMB_SECONDS,climb.elapsed+dt);
    const p=climb.elapsed/LOFT_CLIMB_SECONDS, up=climb.direction==='up';
    const travel=THREE.MathUtils.clamp((p-.13)/.71,0,1);
    const pose=sampleLoftClimb(climb.direction,travel), start=sampleLoftClimb(climb.direction,0);
    const align=1-THREE.MathUtils.smoothstep(p,0,.16), land=THREE.MathUtils.smoothstep(p,.83,1);
    const entry=climb.entry;
    this.camera.position.set(pose.x+(entry.x-start.x)*align+(up?LOFT_STEP_OFF-pose.x:0)*land,
      pose.y+(entry.y-start.y)*align,pose.z+(entry.z-start.z)*align);
    this.camera.rotation.set(pose.pitch+entry.pitch*align,pose.yaw+Math.atan2(Math.sin(entry.yaw),Math.cos(entry.yaw))*align-land*Math.PI/2,
      pose.roll+entry.roll*align,'YXZ');
    this.camera.getWorldDirection(this.cinematicForward);
    this.player.setFlashlightMode(this.player.flashlightMode);
    this.sound.updateListener(this.camera.position,this.cinematicForward,this.camera.up);
    while (climb.rung<6 && p>=.12+climb.rung*.14) this.sound.playLadderClimb(climb.rung++,up);
    this.sound.updateEnvironment({zone:this.camera.position.y>=4.5?'loft':'none',dt,rainIntensity:0,vanRunning:false});
    this.world.updateLoftState(this.loft,dt,true);
    this.world.updatePowerVisuals(this.state.zones,false,isPowerOverloaded(this.state.zones),dt);
    this.world.updateHorrorVisuals(this.state.horror,this.camera.position,this.cinematicForward,this.player.flashlightMode,dt,now,this.state.elapsedSec);
    this.renderMainScene();
    this.bodycam.update(this.state.horror,null,now);
    if (p<1) return;
    this.loftClimb=null;
    this.placeAtLadderStop(climb.direction);
    this.player.setEnabled(true);
    if (this.loft.lastCallout) this.ui.toast(EXPANSION_CALLOUTS[this.loft.lastCallout],'amber');
    this.persist();
  }

  private advanceLoftUrgency(dt: number): void {
    const before=this.loft;
    const next=stepLoftUrgency(before,dt);
    if (next===before) return;
    this.loft=next;
    if (next.lastCallout==='loft_slip_out') {
      this.sound.playLoftHatch('breach');
      this.sound.playLadderClimb(0,false);
      this.placeAtLadderStop('down');
      this.persist();
    }
    if (next.lastCallout && next.lastCallout!==before.lastCallout) this.ui.toast(EXPANSION_CALLOUTS[next.lastCallout],'crimson');
  }

  private handleLoftFitting(id: string): void {
    const before=this.loft;
    switch (id) {
      case 'loft_hatch_up': return this.beginLoftClimb('up');
      case 'loft_hatch_down': return this.beginLoftClimb('down');
      case 'loft_hatch_release':
        this.loft=releaseLoftHatch(before,this.state);
        this.ui.toast(this.loft.hatchUnlocked?'止动环已经松开。北阁梯脚就在西边。':'止动环在铁板背后。靠近检修牌再拉。','amber');
        if (this.loft!==before) this.sound.playDoorUnlock();
        break;
      case 'loft_bolt':
        this.loft=dropLoftBolt(before);
        if (this.loft===before) {
          this.ui.toast(before.boltDropped?'铁栓已横住梯口。':'楼下没有脚步，梯口可以通行。','default');
          return;
        }
        this.sound.playLoftBoltSlide(true);
        this.ui.toast(EXPANSION_CALLOUTS.loft_bolt,'amber');
        break;
      case 'loft_pa_rig':
        this.loft=sabotageLoftPa(before);
        if (this.loft===before) { this.ui.toast('插头垂在架边。北阁信号已切断。','default'); return; }
        this.sound.playPaCoaxRip();
        if (this.state.activeDialogueId && DIALOGUES[this.state.activeDialogueId]?.channel==='pa_intercom')
          this.state={...this.state,activeDialogueId:null};
        this.ui.clearRoomCallout();
        this.ui.toast(EXPANSION_CALLOUTS[this.loft.lastCallout!],'crimson');
        break;
    }
    if (this.loft!==before) this.persist();
  }

  private pickUpLoftEvidence(id: string): void {
    if (!this.loft.playerInLoft || !isExpansionInspectId(id)) return;
    switch (id) {
      case 'DOC-ZHAO-NOTES': case 'DOC-GU-DISPATCH': case 'DOC-LOFT-LOG':
        this.loft=discoverLoftDocument(this.loft,id);
        this.ui.toast('已收存物证：'+EXPANSION_DOCUMENTS[id].title,'amber');
        break;
      case 'TAPE-ZHAO':
        this.loft=collectLoftTape(this.loft);
        this.ui.toast('已收存「09.11 赵」。档案室的卡座能放这盘带。','amber');
        break;
      case 'ITEM-GATE-KEY': case 'ITEM-BLUE-TICKET':
        this.loft=collectLoftItem(collectLoftItem(this.loft,'ITEM-GATE-KEY'),'ITEM-BLUE-TICKET');
        this.ui.toast('铜钥匙和另一半蓝票穿在同一根铁丝上。','green');
        break;
      default: return;
    }
    this.persist();
    this.openInspect(id);
  }

  private openInspect(target: InspectTarget, returnToBoard = false, liftingGrate = false): void {
    if (!liftingGrate) this.sound.playPaperRustle();
    this.ui.show('inspect', this.state, { inspectTarget: target, returnToBoard, liftingGrate });
    this.player.setEnabled(false);
  }

  private syncWorldFromState(restoring = false): void {
    if (restoring) {
      this.sound.restoreLoftAudio(this.loft.paSabotaged);
      this.world.updateLoftState(this.loft,5,this.loft.playerInLoft || (this.loft.hatchUnlocked && this.state.bulkheadChoice!=='SEAL_SHEN'));
      this.sound.setCinematicMix(this.act5.active ? 'courtyard' : 'game');
      this.camera.fov = FIELD_FOV;
      this.camera.updateProjectionMatrix();
      this.updateExposure();
      this.driverStride = 0;
      this.outdoorCrouched = false;
      this.act5World?.setVisible(false);
      this.world.resetTransientVisuals(isZonePowered(this.state, 'ZONE_ISO'), this.state.playerPos);
      this.ui.resetCctvMounts();
      const escaped = this.state.ending !== 'none' && this.state.ending !== 'bad_killed_underground';
      this.world.setExteriorPlayable(this.act5.active);
      this.world.setExitCrankProgress(this.act5.active || escaped ? 1 : 0);
      this.world.setExitDoorOpenProgress(this.act5.active || (escaped && this.state.ending !== 'bad_freed_killer') ? 1 : 0);
      if (this.act5.active) {
        // A direct surface save funnels through the same lazy yard initialisation as a live escape.
        const yard = this.ensureAct5World();
        yard.setVisible(true);
        yard.update(this.act5, this.act5.playerPos, 4, performance.now()/1000);
        this.updateYardEnvironment(this.state.currentRoom, 0);
      }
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
    if (this.act5.active) {
      // Evidence reread or recovered on a trip back down still belongs to this investigation.
      this.act5 = { ...this.act5, playerPos: this.feetAt(safePos), ...getCaseDiscoveries(this.state) };
    }
    this.state = {
      ...this.state,
      playerPos: safePos,
      hidingSpotId: this.hidingSpot?.id ?? null,
      breathReserve: this.lungs?.reserve ?? 1,
      breathGaspSec: this.lungs?.gaspSec ?? 0,
      playerYaw: this.hidingSpot ? this.hidingSpot.insideYaw : pose.yaw,
      playerPitch: this.hidingSpot ? 0 : pose.pitch,
      flashlightMode: this.player.flashlightMode,
      battery: this.player.battery,
    };
    const saved = saveGameState(this.state);
    if (saved) {
      try {
        if (this.ui.hasVisitedDuct) localStorage.setItem(DUCT_VISIT_KEY, checkpointStamp(JSON.stringify(this.state)));
        else if (localStorage.getItem(DUCT_VISIT_KEY) !== null) localStorage.removeItem(DUCT_VISIT_KEY);
      } catch { /* A full storage area can still hold a valid playable checkpoint. */ }
    }
    this.ui.setHasSave(saved || hasSavedGame());
    this.lastSaveAt = this.state.elapsedSec;
    this.roomCalloutPending = true;
    return saved;
  }

  private resetRunFeedback(ductVisited = false): void {
    this.breathKeyDown = false;
    this.lungs = new HidingBreath();
    this.heardCalloutIds.clear();
    this.roomCalloutPending = true;
    this.ui.resetFieldNotes(ductVisited);
  }

  private deliverRoomCallout(): void {
    if (!this.roomCalloutPending || this.ui.current !== 'none') return;
    this.roomCalloutPending = false;
    if (this.act5.active || this.state.currentRoom==='LOFT-08' || isOutdoorRoom(this.state.currentRoom)) return;
    const line = getReactiveRoomCallout(this.state, this.state.currentRoom, [...this.heardCalloutIds]);
    if (!line || (line.channel==='pa_intercom' && !getLoftSurveillance(this.loft).chenPaLive)) return;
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
      !this.act5.active && this.state.wheelMountedOnExit &&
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
    if (this.act5.active) return;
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
      const exit = attemptExitEscape(this.state);
      if (this.activateAct5(exit)) {
        this.syncWorldFromState(true);
        this.sound.playBlastDoorOpen(1);
        this.sound.playVanHornSignal();
        this.announceYard();
      } else if (exit.ending !== 'none') {
        this.state = exit;
        this.persist();
        this.beginEndingSequence(exit.ending);
      }
    }
  }

  private activateAct5(exit: GameState, fileExit = true): boolean {
    if (exit.ending !== 'true_dawn_escape' && exit.ending !== 'secret_seal_both') return false;
    const act5 = enterAct5FromExit(this.act5, exit, this.loft);
    if (!act5.active) return false;
    this.ensureAct5World();
    if (fileExit) this.fileEnding(exit.ending, { ...exit, expansion: { ...exit.expansion, act5 } });
    this.eHeld = this.cranking = false;
    this.exitCrankProgress = 0;
    this.target = null;
    this.ui.setCrankProgress(null);
    this.ui.clearRoomCallout();
    this.state = { ...exit, ending: 'none', activeDialogueId: null, expansion: { ...exit.expansion, act5 },
      horror: { ...exit.horror, dread: 0, heartbeatIntensity: 0, cmosGlitch: 0, escapeAlarmActive: false,
        pumpBlackoutSec: 0, dormRattleSec: 0, corridorLanternSec: 0 } };
    return true;
  }

  private announceYard(): void {
    this.ui.showActBanner(5);
    this.ui.toast('走出井口。雨夜山院停着顾承安的接应车，小心车灯与巡逻手电。', 'amber');
    this.persist();
  }

  private updateYardEnvironment(room: PlayableRoomId, dt: number): void {
    const zone = room === 'GATE-09' ? 'guardhouse' : room === 'LOFT-08' ? 'loft'
      : isOutdoorRoom(room) || room === 'COR-02' ? 'courtyard' : 'none';
    this.sound.updateEnvironment({ zone, dt, rainIntensity: room === 'COR-02' ? .55 : 1, vanRunning: true, vanPos: W.driver_van.position });
  }

  private enterHidingSpot(pose: HidingSpotPose, restoring = false): void {
    this.hideFromPos.copy(this.camera.position);
    this.hidingSpot = pose;
    this.hideLerp = restoring ? 1 : 0;
    this.hidePeekYaw = 0;
    this.hidePeekPitch = 0;
    this.hideDragPoint = null;
    this.eHeld = false;
    this.player.setFlashlightMode('off');
    this.state = { ...this.state, flashlightMode: 'off', currentRoom: pose.roomId, hidingSpotId: pose.id };
    this.player.setEnabled(false);
    if (restoring) this.camera.position.set(...pose.insidePos);
    else this.sound.playHideEnter(pose.style);
    this.ui.setHidingOverlay(pose.style, this.state.horror.stalker.active, pose.label, this.lungs.reserve, false, this.lungs.gaspSec > 0);
  }

  private exitHidingSpot(silent = false): void {
    const spot = this.hidingSpot;
    if (!spot) return;
    this.releaseBreath();
    this.hidingSpot = null;
    this.state = { ...this.state, hidingSpotId: null };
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
    const id = this.act5.activeDialogueId ?? this.state.activeDialogueId;
    if (!id || id === this.lastSpokenDialogueId) return;
    const node = Object.hasOwn(EXPANSION_DIALOGUES,id) ? EXPANSION_DIALOGUES[id] : DIALOGUES[id];
    if (!node) return;
    this.lastSpokenDialogueId = id;
    if (node.channel==='pa_intercom' && !getLoftSurveillance(this.loft).chenPaLive) return;
    if (node.channel==='pa_intercom' || node.channel==='duct_handset' || node.channel==='slot_whisper') {
      this.sound.playIntercomStart(node.channel);
    }
    if (node.speaker === 'CHEN' || node.speaker === 'SHEN') {
      this.sound.speakOptionalTts(node.lines.join(' '), node.speaker);
    }
  }

  private handleInteract(): void {
    if (!this.target) return;
    const def = this.target.def;
    if (isOutdoorRoom(def.roomId)) {
      if (this.act5.active && this.act5.ending === 'none' && !this.act5.activeDialogueId)
        this.handleOutdoorInteract(def as Act5InteractableDef);
      return;
    }
    if (def.kind==='loft_fitting') return this.handleLoftFitting(def.id);
    if (def.roomId==='LOFT-08') return this.pickUpLoftEvidence(def.targetId ?? def.id);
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
        if (def.id==='loft_grille') {
          const branch=getLoftConfrontation(this.loft,this.state,'CHEN');
          if (branch) this.startLoftDialogue(branch);
          else this.ui.toast('网后只有管道里的一点回声。','default');
          return;
        }
        if (!getLoftSurveillance(this.loft).chenPaLive) {
          this.ui.toast('广播线已拔掉。要找陈默，只能到北阁梯脚的检修网前。','amber');
          return;
        }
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
          const [x,,z] = this.player.getPose().pos;
          if (def.id === 'door_iso' && this.world.releaseIsolationDoorFromInside(x, z)) {
            this.sound.playDoorUnlock();
            this.ui.toast('室内机械解锁柄已拉下。穿过门槛后，铁门会重新落锁。', 'green');
            break;
          }
          this.sound.playDoorLocked();
          const zone = POWER_ZONES[def.requiresZone];
          this.ui.toast(`电磁门已锁死：先去旧泵房配电柜合上【第${zone.code}路 · ${zone.name}】。`, 'amber');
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

  private handleOutdoorInteract(def: Act5InteractableDef): void {
    const before = this.act5;
    if (def.id === 'act5_shen_rain') {
      const next = startShenRainDialogue(before);
      if (next !== before) this.meetShen(next);
      return;
    }
    if (!atAct5Waypoint(before, def.waypoint)) {
      this.ui.toast('再靠近一点。'+W[def.waypoint].label+'就在眼前。', 'amber');
      return;
    }
    switch (def.id) {
      case 'act5_yard_breaker':
        this.act5 = triggerYardDistraction(before);
        if (this.act5 !== before) this.sound.playYardBreakerTrip();
        this.ui.toast(before.yardBreakerOff ? '闸刀已经落下。门廊的黄灯灭着。' : EXPANSION_CALLOUTS.breaker_off, 'amber');
        break;
      case 'act5_fuel_drums':
        if (this.act5World!.isInOutdoorCover(before.playerPos[0], before.playerPos[2], this.outdoorCrouched)) {
          this.ui.toast('桶沿挡住了手电。贴低身子，等脚步走远。', 'green');
          return;
        }
        this.act5 = strikeFuelDrums(before);
        if (this.act5 !== before) this.sound.playWrenchDrumClang(W.fuel_drums.position);
        this.ui.toast('桶皮响了。司机朝这边来，蹲下贴着桶走。', 'amber');
        break;
      case 'act5_gate_junction':
        this.act5 = reconnectGateLine(before);
        if (this.act5 !== before) {
          const [x,y,z] = W.gate_junction.position;
          this.sound.playGateWireSnap([x,y+1.04,z]);
          if (!before.guCallSource) this.sound.playFeaturePhoneRing(W.gate_phone.position);
        }
        this.ui.toast(before.gateLineConnected ? '铜夹咬住了。亭内可以拨外线。' : '断线接牢了。去亭里摇电话。', 'green');
        break;
      case 'act5_gate_cabinet':
        if (!before.gateCabinetUnlocked) return this.openOverlay('gate_cabinet');
        if (before.evidence.includes('ITEM-PLAYER-PHONE')) return this.openInspect('DOC-GU-STUB');
        return this.liftPlayerPhone();
      case 'DOC-GU-STUB':
        if (before.gateCabinetUnlocked) this.openInspect('DOC-GU-STUB');
        return;
      case 'ITEM-PLAYER-PHONE': return this.liftPlayerPhone();
      case 'act5_gate_phone':
        this.act5 = answerGatePhone(before);
        if (this.guOnLine()) this.sound.playFeaturePhoneRing(W.gate_phone.position);
        this.persist();
        return this.openFieldPhone('gate_phone');
      case 'act5_ridge_signal':
        if (!before.evidence.includes('ITEM-PLAYER-PHONE')) {
          this.ui.toast('界桩旁能收到信号。自己的手机还在值班亭三号柜里。', 'amber');
          return;
        }
        return this.openFieldPhone('ridge_signal');
      case 'act5_barrier':
        this.act5 = attemptAct5Escape(before);
        if (this.act5.ending !== 'none') {
          this.persist();
          this.beginAct5Ending(this.act5.ending);
          return;
        }
        this.sound.playDoorLocked();
        this.ui.toast('路口铁栅锁着——先去值班亭三号铁柜取回底联与手机，并设法拨通 110。', 'amber');
        break;
    }
    if (this.act5 !== before) this.persist();
  }

  private meetShen(next: Act5State): void {
    const pose = this.player.getPose();
    // The encounter waypoint is a feet mark. The actor stands beside it under the roof.
    const shen = this.act5World!.root.getObjectByName('act5_shen_rain')!;
    const dx = shen.position.x - pose.pos[0], dz = shen.position.z - pose.pos[2];
    this.player.setPose(pose.pos, Math.atan2(-dx,-dz), Math.atan2(shen.position.y+1.52-pose.pos[1], Math.hypot(dx,dz)));
    this.act5 = { ...next, playerPos: this.feetAt(pose.pos) };
    this.target = null;
    this.openOverlay('none');
    this.persist();
  }

  private handleGateCabinetCode(code?: string): boolean {
    const next = unlockGateCabinet(this.act5, code);
    this.sound.playKeypadBeep(next.gateCabinetUnlocked);
    if (!next.gateCabinetUnlocked) return false;
    this.act5 = next;
    this.sound.playDoorUnlock();
    this.ui.toast('第三格弹开了。底联下面压着你的手机。', 'green');
    this.persist();
    this.openInspect('DOC-GU-STUB');
    return true;
  }

  private liftPlayerPhone(): void {
    const next = collectPlayerPhone(this.act5);
    if (next === this.act5) return;
    this.act5 = next;
    this.sound.playFeaturePhoneRing();
    this.ui.toast('合上后盖，手机亮了。按 [P] 拿起手机。', 'green');
    this.persist();
    this.openInspect('ITEM-PLAYER-PHONE');
  }

  private guOnLine(): boolean {
    const id = this.act5.activeDialogueId;
    return !!id && EXPANSION_DIALOGUES[id]?.speaker === 'GU';
  }

  private openFieldPhone(source?: PolicePhone): void {
    if (!this.act5.active || this.act5.ending !== 'none' || (this.act5.activeDialogueId && !this.guOnLine())) return;
    source ??= this.guOnLine() && this.act5.guCallSource === 'gate_phone' ? 'gate_phone' : 'ridge_signal';
    const mode = this.guOnLine() ? 'incoming_gu' : source === 'gate_phone' || this.act5.policeCall
      || atAct5Waypoint(this.act5, 'ridge_signal') ? 'dial_110' : 'signal_search';
    this.openOverlay('feature_phone', { mode, source });
  }

  private handlePoliceCall(source: PolicePhone): void {
    const next = callAct5Police(this.act5, source);
    if (next === this.act5) return;
    this.act5 = next;
    this.sound.playEmergency110Connect();
    this.ui.toast(EXPANSION_CALLOUTS[source === 'gate_phone' ? 'gate_call' : 'ridge_call'], 'green');
    this.persist();
    this.ui.refresh(this.state);
  }

  private handleExitDoorInteract(): void {
    if (this.act5.active) {
      this.ui.toast('主闸已经敞开。沿湿台阶上山口。');
      return;
    }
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

  private handleInspectBack(docId: InspectDocumentId): GameState {
    if (isExpansionInspectId(docId)) {
      const owned=docId==='DOC-GU-STUB' ? this.state.expansion?.act5?.evidence.includes(docId) : this.loft.discoveredLoftDocs.includes(docId);
      if (owned && !this.state.viewedDocumentBacks.includes(docId)) {
        this.state={...this.state,viewedDocumentBacks:[...this.state.viewedDocumentBacks,docId]};
        this.persist();
      }
      return this.state;
    }
    const prev = this.state;
    this.state = inspectDocumentBack(this.state, docId);
    if (this.state.discoveredEvidence.length > prev.discoveredEvidence.length) {
      this.ui.toast('翻看背面发现关键隐情，已记入案件卷宗！', 'crimson');
      this.announceAutoDeductions(prev.solvedContradictions);
    }
    if (prev !== this.state) this.persist();
    return this.state;
  }

  private handleInspectUvReveal(docId: InspectDocumentId, side: ArtifactSide): GameState {
    if (isExpansionInspectId(docId)) {
      if (docId==='DOC-LOFT-LOG' && side==='back' && !this.loft.logReadUnderUv && this.loft.discoveredLoftDocs.includes(docId)) {
        // A pocketed binder can also be scanned when reopened from the case board downstairs.
        this.loft=this.loft.playerInLoft ? readLoftLogUnderUv(this.loft) : {...this.loft,logReadUnderUv:true};
        this.ui.toast('365nm 显影：山口值班亭的电话和平面图已记入卷宗。','uv');
        this.persist();
      }
      return this.state;
    }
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

  private handleStartTape(tapeId: DeckTapeId, mode: TapePlaybackMode): void {
    this.sound.startTapePlayback(DECK_TAPES[tapeId], mode);
    this.checkTapeDecode(tapeId, mode);
  }

  private handleUpdateTapeMode(tapeId: DeckTapeId, mode: TapePlaybackMode): void {
    this.sound.updateTapeMode(mode);
    this.checkTapeDecode(tapeId, mode);
  }

  private checkTapeDecode(tapeId: DeckTapeId, mode: TapePlaybackMode): void {
    if (tapeId==='TAPE-ZHAO') {
      const {requiredMode}=EXPANSION_TAPES[tapeId];
      if (this.loft.zhaoTape==='collected' && mode.speed===requiredMode.speed && mode.reverse===requiredMode.reverse) {
        this.loft={...this.loft,zhaoTape:'decoded'};
        this.ui.toast('录音原话已还原：09.11 赵。','crimson');
        this.persist();
        this.ui.refresh(this.state);
      }
      return;
    }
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

  private startLoftDialogue(id: string): void {
    this.state={...this.state,activeDialogueId:id,seenDialogues:this.state.seenDialogues.includes(id)
      ? this.state.seenDialogues : [...this.state.seenDialogues,id]};
    this.lastSpokenDialogueId=null;
    this.maybeTriggerDialogueAudio();
    this.persist();
  }

  private handleChooseDialogue(choiceId: string): void {
    if (this.act5.activeDialogueId) {
      const before = this.act5;
      const next = chooseAct5DialogueOption(before, choiceId);
      if (next === before) return;
      this.act5 = next;
      if (next.shenOutcome !== before.shenOutcome) {
        if (next.shenOutcome === 'distracted_driver') this.sound.playWrenchDrumClang(W.fuel_drums.position);
        if (next.lastCallout) this.ui.toast(EXPANSION_CALLOUTS[next.lastCallout], 'amber');
      }
      this.persist();
      if (next.ending !== 'none') return this.beginAct5Ending(next.ending);
      if (!next.activeDialogueId) this.openOverlay('none');
      else {
        this.maybeTriggerDialogueAudio();
        this.ui.refresh(this.state);
      }
      return;
    }
    const id=this.state.activeDialogueId;
    if (choiceId==='ask_loft' && (id==='ACT4_FINAL_STANDOFF_CHEN' || id==='ACT4_FINAL_STANDOFF_SHEN') && !this.loft.playerInLoft) {
      const branch=getLoftConfrontation(this.loft,this.state,id==='ACT4_FINAL_STANDOFF_CHEN'?'CHEN':'SHEN');
      if (branch) this.startLoftDialogue(branch);
      return;
    }
    if (id && Object.hasOwn(EXPANSION_DIALOGUES,id)) {
      const choice=getExpansionDialogueChoices(id,getLoftDialogueContext(this.loft,this.state)).find(c=>c.id===choiceId);
      if (!choice) return;
      if (choice.nextNodeId) this.startLoftDialogue(choice.nextNodeId);
      else {
        this.state={...this.state,activeDialogueId:null};
        if (EXPANSION_DIALOGUES[id].channel==='duct_handset') this.sound.playIntercomEnd();
        this.lastSpokenDialogueId=null;
        this.persist();
      }
      return;
    }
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

  private handleLinkContradiction(a: ExpansionEvidenceId, b: ExpansionEvidenceId): { matched: boolean; alreadySolved?: boolean; title?: string } {
    const coreId=(id: ExpansionEvidenceId): id is EvidenceId=>Object.hasOwn(EVIDENCE_CATALOG,id);
    if (!coreId(a) || !coreId(b)) {
      const context=getLoftDialogueContext(this.loft,this.state);
      const link=EXPANSION_CONTRADICTIONS.find(c=>context.solvedContradictions.includes(c.id)
        && ((c.evidenceA===a && c.evidenceB===b) || (c.evidenceA===b && c.evidenceB===a)));
      this.sound.playKeypadBeep(!!link);
      this.ui.toast(link?'已印证：'+link.title:'这两条线索之间没有直接矛盾。',link?'green':'amber');
      return link ? {matched:true,alreadySolved:true,title:link.title} : {matched:false};
    }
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
    const { x, y, z } = this.camera.getWorldPosition(new THREE.Vector3());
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

  private beginAct5Ending(ending: Act5EndingType, atSec = 0): void {
    this.ensureAct5World();
    this.endingSeq = { ending, elapsedSec: THREE.MathUtils.clamp(Number.isFinite(atSec) ? atSec : 0, 0, ACT5_ENDING_DURATIONS[ending]) };
    this.target = null;
    this.openOverlay('none');
    this.player.setFlashlightMode('off');
    // Sampled cameras are already in world space, including the courtyard's elevation.
    this.player.setFloorY(0);
    this.ui.clearRoomCallout();
    this.ui.hideForEnding();
  }

  private playAct5Cue(cue: Act5Cue): void {
    switch (cue) {
      case 'siren_rise': {
        const [x,y,z] = W.ridge_signal.position;
        return this.sound.playDawnSirens(1, [x,y+1.2,z]);
      }
      case 'phone_110_connect': return this.sound.playEmergency110Connect();
      case 'bodycam_off': return this.sound.playBodycamPowerOff();
      case 'van_door_slam': return this.sound.playAirlockTrapSlam([...W.driver_van.position]);
      case 'engine_rev': return this.sound.playVanEngineRev();
      case 'van_headlights_kill': return this.sound.playFlashlightClick([...W.driver_van.position]);
      case 'shen_vanish': return this.sound.playEndingBoot(...W.pine_shadow.position, .32);
    }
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

  private fileEnding(endingId: ArchiveEndingId, game = this.state): void {
    const loft = game.expansion?.loft;
    const facts = getCaseDiscoveries(game);
    const archive = loadCaseArchive();
    const next = recordRunOutcome(archive, {
      endingId, elapsedSec: game.elapsedSec, contradictions: facts.solvedContradictions,
      // V1 indexes physical evidence and deductions. Telephone events live in the playable V2 slot.
      evidenceIds: facts.evidence.filter(id => !Object.hasOwn(ACT5_CALL_CLUES, id)),
      loftVisited: !!(game.loftVisited || (loft && (loft.playerInLoft || loft.paSabotaged || loft.lastPatrolStartMs !== null
        || loft.discoveredLoftDocs.length || loft.collectedLoftItems.length || loft.zhaoTape !== 'missing'))),
      act5Reached: !!game.expansion?.act5?.active,
    });
    if (next !== archive && !saveCaseArchive(next)) this.ui.toast('案卷写入失败，浏览器存储受限。', 'amber');
  }

  private renderEnding(dt: number, nowSec: number, skip = false): void {
    const seq = this.endingSeq!;
    if (!('entry' in seq)) {
      const duration = ACT5_ENDING_DURATIONS[seq.ending], previous = seq.elapsedSec;
      seq.elapsedSec = skip ? duration : Math.min(duration, previous + dt);
      const frame = sampleAct5Ending(seq.ending, seq.elapsedSec);
      const pose = frame.camera;
      this.camera.position.set(pose.x, pose.y, pose.z);
      this.camera.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
      this.camera.fov = frame.fov;
      this.camera.updateProjectionMatrix();
      this.updateExposure(.52 + frame.exposure);
      this.camera.getWorldDirection(this.cinematicForward);
      this.cinematicUp.set(0,1,0).applyQuaternion(this.camera.quaternion);
      this.sound.updateListener(this.camera.position, this.cinematicForward, this.cinematicUp);
      this.act5World!.applyEndingFrame(frame, dt, nowSec);
      if (!skip) {
        this.sound.updateEnvironment({ zone: 'courtyard', rainIntensity: frame.rain, vanRunning: frame.vanHeadlights > 0,
          vanPos: W.driver_van.position, dt });
        for (const cue of crossedAct5Cues(seq.ending, previous, seq.elapsedSec)) this.playAct5Cue(cue);
      }
      this.renderMainScene();
      this.bodycam.update(this.fieldHorror, frame, nowSec);
      if (seq.elapsedSec >= duration - 1e-6) {
        this.endingSeq = null;
        this.sound.updateEnvironment({ zone:'none', rainIntensity:0, vanRunning:false, dt:0 });
        this.sound.setCinematicMix('debrief');
        this.fileEnding(seq.ending);
        this.openOverlay('ending');
      }
      return;
    }
    const duration = ENDING_SECONDS[seq.ending], previous = seq.elapsedSec;
    seq.elapsedSec = skip ? duration : Math.min(duration, Math.max(0, previous) + dt);
    const frame = sampleEnding(seq.ending, seq.elapsedSec / duration, seq.entry, seq.fallYaw);
    const pose = frame.camera;
    this.updateExposure();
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
    this.renderMainScene();
    this.bodycam.update(this.state.horror, frame, nowSec);
    if (seq.elapsedSec >= duration - 1e-6) {
      this.endingSeq = null;
      this.sound.setCinematicMix('debrief');
      this.world.setEndingFrame(null);
      this.fileEnding(seq.ending);
      this.openOverlay('ending');
    }
  }

  private stepOutdoor(input: Act5StealthInput, dt: number): boolean {
    const before = this.act5;
    const next = stepAct5Stealth(before, input, dt);
    if (next === before) {
      if (input.playerPos.some((value, index) => value !== before.playerPos[index])) {
        this.act5 = { ...before, playerPos: [...input.playerPos] };
      }
      return false;
    }
    const patrol = getVanPatrolPose(next);
    const last = getVanPatrolPose(before);
    this.driverStride += Math.hypot(patrol.position[0]-last.position[0], patrol.position[2]-last.position[2]);
    if (this.driverStride >= .77) {
      this.driverStride %= .77;
      this.sound.playDriverFootstep(patrol.position);
    }
    if (next.vanPatrol.loopTick < before.vanPatrol.loopTick) this.sound.playVanHornSignal();
    this.act5 = next;
    const dread = next.vanPatrol.catches > before.vanPatrol.catches ? 100 : next.vanPatrol.detection;
    const horror = this.state.horror;
    this.state = { ...this.state, horror: { ...horror, dread, peakDread: Math.max(horror.peakDread,dread),
      heartbeatIntensity: dread/100, noiseDb: input.isSprinting ? 72 : input.isMoving ? (input.isCrouching ? 32 : 44) : 30 } };
    if (next.activeDialogueId && !before.activeDialogueId) this.meetShen(next);
    if (next.vanPatrol.catches > before.vanPatrol.catches) {
      this.sound.playHorrorEvent({ id:'yard-grab', type:'stalker_grab_hit', roomId:'SUR-08', position:[...patrol.position],
        intensity:1, timestampMs:this.state.elapsedSec*1000 }, this.camera.getWorldPosition(this.cinematicUp));
      if (next.ending === 'none') {
        this.placeOutside(next.playerPos, this.player.getPose().yaw);
        this.ui.toast(EXPANSION_CALLOUTS.first_catch, 'crimson');
      }
      this.persist();
      if (next.ending !== 'none') this.beginAct5Ending(next.ending);
    }
    if (input.inCover) return false;
    const dx = input.playerPos[0]-patrol.headlightPosition[0], dz = input.playerPos[2]-patrol.headlightPosition[2];
    const distance = Math.hypot(dx,dz);
    return distance < 11 && dx*Math.sin(patrol.headlightYaw)+dz*Math.cos(patrol.headlightYaw) > .95*distance;
  }

  private tick = (nowMs: number): void => {
    if (this.disposed || !this.world) return;
    const frameSeconds=Math.max(0,(nowMs-this.lastFrameMs)/1000);
    const dt = Math.min(0.1,frameSeconds);
    this.lastFrameMs = nowMs;
    const nowSec = nowMs / 1000;
    if (this.ui.current === 'archive_gallery') return;
    if (!this.endingSeq && this.ui.current !== 'ending') {
      const prevExp = this.renderer.toneMappingExposure;
      this.updateExposure(1, dt);
      if ((this.ui.current === 'pause' || this.ui.current === 'case_board') &&
          Math.abs(this.renderer.toneMappingExposure - prevExp) < 1e-4) {
        return;
      }
    }

    if (!this.state.started || this.ui.current === 'title') {
      this.camera.position.set(-.6, 1.58, 2.35);
      this.camera.lookAt(.1, 1.48, -5.2);
      if (!this.settings.reduceMotion) {
        this.camera.position.x += .014 * Math.sin(nowSec * .28);
        this.camera.position.y += .010 * Math.sin(nowSec * .57);
        this.camera.rotation.y += .007 * Math.sin(nowSec * .23);
        this.camera.rotation.x += .004 * Math.sin(nowSec * .47);
      }
      this.world.setTitleMonitorTime(this.settings.reduceMotion ? null : nowSec);
      this.camera.getWorldDirection(this.cinematicForward);
      this.world.updatePowerVisuals(this.state.zones, false, false, dt);
      this.world.updateHorrorVisuals(this.state.horror, this.camera.position, this.cinematicForward, 'off', dt, nowSec, this.state.elapsedSec);
      this.renderMainScene();
      this.bodycam.update(this.state.horror, null, nowSec);
      return;
    }

    if (this.endingSeq) {
      if(!document.hidden) this.renderEnding(frameSeconds,nowSec);
      return;
    }
    if (this.loftClimb) {
      if (!document.hidden) this.renderLoftClimb(this.loftClimb,frameSeconds,nowSec);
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
    let inHeadlights = false;
    const exterior = this.act5.active && !this.loft.playerInLoft;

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
        exterior ? this.exteriorColliders : this.world.getCollidersAtElevation(this.player.getPose().pos[1]),
        this.state.horror.dread,
        this.fieldHorror.injuries,
        this.state.horror.heartbeatIntensity,
        exterior ? this.followOutdoorFloor : undefined,
      );
      if (motion.stepped) {
        if (this.loft.playerInLoft) this.sound.playSurfaceFootstep('loft_wood',motion.isCrouching);
        else if (exterior && motion.position.x >= W.exit_sill.position[0]) {
          const surface = this.act5World!.getOutdoorSurface(motion.position.x, motion.position.z);
          if (surface === 'concrete') this.sound.playFootstep(surface, motion.isCrouching, this.outdoorFloor(motion.position.x,motion.position.z));
          else this.sound.playSurfaceFootstep(surface, motion.isCrouching);
        } else this.sound.playFootstep(motion.surface, motion.isCrouching);
      }
      activePos = motion.position;
      activeForward = motion.forward;
      isMoving = motion.isMoving;
      isSprinting = motion.isSprinting;
      isCrouching = motion.isCrouching;
      roomId = this.playableRoomAt([motion.position.x, motion.position.y, motion.position.z]);
      hiding = roomId==='LOFT-08' || (!isOutdoorRoom(roomId) && this.world.isPlayerInHidingSpot(motion.position, roomId, motion.isCrouching));
    }

    const lookingGlass = this.world.isLookingAtObservationGlass(activePos, activeForward);

    const watching = this.ui.current === 'cctv_monitor';
    const upstairs=roomId==='LOFT-08';
    if (this.act5.active) {
      this.outdoorCrouched = isCrouching;
      const play = !document.hidden && this.ui.current === 'none' && !this.act5.activeDialogueId && !this.state.activeDialogueId;
      const pose = this.player.getPose();
      this.state = { ...this.state, currentRoom: roomId, playerPos: pose.pos, playerYaw: pose.yaw, playerPitch: pose.pitch,
        elapsedSec: this.state.elapsedSec + (play ? dt : 0), flashlightMode: this.player.flashlightMode, battery: this.player.battery };
      if (play) {
        this.act5 = { ...this.act5, elapsedSec: (this.act5.elapsedSec ?? 0) + dt };
        const [x,,z] = pose.pos;
        inHeadlights = this.stepOutdoor({ playerPos:this.feetAt(pose.pos), playerForward:activeForward.toArray(),
          isMoving, isSprinting, isCrouching, flashlightMode:this.player.flashlightMode,
          inCover:this.act5World!.isInOutdoorCover(x,z,isCrouching) }, dt);
        if (this.endingSeq) { this.renderEnding(0,nowSec); return; }
        this.camera.getWorldPosition(activePos);
        this.camera.getWorldDirection(activeForward);
      }
      if (play && this.state.elapsedSec - this.lastSaveAt >= 10) this.persist();
    } else if (!document.hidden && !isOutdoorRoom(roomId) && (this.ui.current === 'none' || (watching && !this.interruptCctvIfUnsafe())) && this.state.ending === 'none') {
      const prevInjuries = this.state.horror.injuries;
      const prev = this.state;
      const result = stepHorrorDirector(
        this.state,
        watching ? cctvObservation(activePos, activeForward, this.ui.watchingCctvGlass) : {
          isMoving: !upstairs && isMoving,
          isSprinting: !upstairs && isSprinting,
          isCrouching,
          flashlightMode: upstairs?'off':this.player.flashlightMode,
          roomId: roomId==='LOFT-08'?'COR-02':roomId,
          playerPos: activePos,
          playerForward: activeForward,
          lookingAtObservationGlass: !upstairs && lookingGlass,
          inHidingSpot: hiding,
          holdingBreath: this.lungs.holding,
          breathGasp: this.lungs.gaspSec > 0,
          sightBlocked: upstairs ? () => true : this.world.sightBlocked,
        },
        upstairs ? frameSeconds : dt,
      );
      this.state = {
        ...result.state,
        ...(upstairs && {currentRoom:'LOFT-08',flashlightMode:this.player.flashlightMode}),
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
      if (upstairs) {
        this.advanceLoftUrgency(frameSeconds);
        if (!this.loft.playerInLoft) {
          activePos=this.camera.position;
          activeForward=this.camera.getWorldDirection(this.cinematicForward);
        }
      }
      if (this.state.elapsedSec - this.lastSaveAt >= 10) this.persist();
    }
    if (!watching && this.ui.current === 'none' && this.state.ending === 'none' && !this.act5.activeDialogueId) {
      const picks = exterior ? [...this.world.interactables, ...this.act5World!.interactables] : this.world.interactables;
      this.target = this.hidingSpot ? null : this.player.getTargetedInteractable(picks, 2.8);
      if (this.target && (this.target.def.roomId==='LOFT-08')!==this.loft.playerInLoft) this.target=null;
      // Approaching the surface exit is the cue to prepare the Act 5 courtyard (02c):
      // it is ready before the crank, so the handoff itself never stalls on a build.
      if (this.target?.def.kind === 'exit_door' && !this.act5.active) this.ensureAct5World();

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
    if (this.act5.active) {
      this.updateYardEnvironment(roomId, dt);
      this.act5World!.update(this.act5, this.act5.playerPos, dt, nowSec);
    } else {
      this.sound.updateEnvironment({zone:this.loft.playerInLoft?'loft':'none',dt,rainIntensity:0,vanRunning:false});
      this.sound.updateAmbience(this.state.zones, this.state.horror, dt);
    }
    this.deliverRoomCallout();
    this.world.updatePowerVisuals(
      this.state.zones,
      this.state.horror.blackoutActive,
      isPowerOverloaded(this.state.zones),
      dt,
      this.player.getPose().pos,
    );
    this.world.setShenViewportState(this.state);
    this.world.updateLoftState(this.loft,dt,this.loft.playerInLoft || (this.loft.hatchUnlocked && this.state.bulkheadChoice!=='SEAL_SHEN'));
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
    } else if (this.ui.current === 'inspect') {
      // 04b: the evidence loupe owns the frame. Keep the last presented field frame
      // beneath the modal instead of re-drawing the covered main scene every tick.
      this.bodycam.update(this.fieldHorror, null, nowSec, this.lungs.holding);
    } else {
      this.renderMainScene();
      this.bodycam.update(this.fieldHorror, null, nowSec, this.lungs.holding);
      this.stepAdaptivePerformance(frameSeconds * 1000);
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
      inHeadlights,
    });
  };

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.listeners.abort();
    this.ui.dispose();
    this.player?.dispose();
    this.sound.dispose();
    this.bodycam.dispose();
    this.act5World?.dispose();
    if (this.world) this.world.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
