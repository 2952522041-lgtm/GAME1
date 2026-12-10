import type { ExpansionDocumentId, ExpansionRoomId } from './data/expansionData';
import type { ExpansionProgress } from './systems/act5Engine';

export type RoomId =
  | 'CR-01'
  | 'COR-02'
  | 'PWR-03'
  | 'DOR-04'
  | 'ARC-05'
  | 'ISO-06'
  | 'DUCT-07';

export type PlayableRoomId = RoomId | ExpansionRoomId;
export type HidingSpotId = 'hide_cr_desk' | 'hide_pwr_tank' | 'hide_dorm_bunk' | 'hide_arc_cabinet';
export type InspectDocumentId = DocumentId | ExpansionDocumentId;
export type DeckTapeId = TapeId | 'TAPE-ZHAO';

export type PowerZoneId =
  | 'ZONE_CORRIDOR'
  | 'ZONE_DORM_ARC'
  | 'ZONE_ISO'
  | 'ZONE_EXIT_VALVE';

export type StoryAct = 1 | 2 | 3 | 4;

export type CharacterId = 'CHEN' | 'SHEN' | 'ZHOU' | 'LIN' | 'WANG' | 'PLAYER';

export type DocumentId =
  | 'DOC-ORDER'
  | 'DOC-SLOT-NOTE'
  | 'DOC-PUMP-LOG'
  | 'ITEM-ZHOU-REMAINS'
  | 'ITEM-HARDHAT'
  | 'DOC-MEDICAL'
  | 'DOC-LETTER'
  | 'DOC-EXP-LOG'
  | 'DOC-PHOTO'
  | 'DOC-SCRATCH'
  | 'DOC-LEDGER';

export type TapeId = 'TAPE-WANG' | 'TAPE-2001';

export type KeyItemId =
  | 'ITEM-ARC-KEY'
  | 'ITEM-WHEEL-MAIN'
  | 'ITEM-WHEEL-BACKUP';

export type EvidenceId =
  | DocumentId
  | TapeId
  | 'CLUE-BLOOD-TRAIL-UV'
  | 'CLUE-ZHOU-DEAD'
  | 'CLUE-WANG-TAPE'
  | 'CLUE-2001-TAPE'
  | 'CLUE-PHOTO-REFLECTION'
  | 'CLUE-CHEN-LEFT-HAND'
  | 'CLUE-SCRATCH-STASH';

export type BulkheadChoice = 'none' | 'SEAL_SHEN' | 'SEAL_CHEN' | 'SEAL_BOTH';

export type FlashlightMode = 'off' | 'white' | 'uv';

/** Player preferences are stored independently of the playable V2 checkpoint. */
export interface UserSettings {
  sensitivity: number;
  volume: number;
  muted: boolean;
  ttsEnabled: boolean;
  reduceMotion: boolean;
  brightness: number;
  largeSubtitles: boolean;
}

export const DEFAULT_USER_SETTINGS: Readonly<UserSettings> = {
  sensitivity: 0.0022, volume: 0.78, muted: false, ttsEnabled: false,
  reduceMotion: false, brightness: 1, largeSubtitles: false,
};

export const SETTING_RANGES = {
  sensitivity: { min: 0.0008, max: 0.0045, step: 0.0001 },
  volume: { min: 0, max: 1, step: 0.02 },
  brightness: { min: 0.8, max: 1.35, step: 0.05 },
} as const;

export type EndingType =
  | 'none'
  | 'true_dawn_escape'
  | 'bad_freed_killer'
  | 'secret_seal_both'
  | 'bad_killed_underground';

export type OverlayType =
  | 'none'
  | 'title'
  | 'pause'
  | 'inspect'
  | 'cctv_monitor'
  | 'breaker'
  | 'tape_deck'
  | 'dorm_locker'
  | 'archive_cabinet'
  | 'gate_cabinet'
  | 'feature_phone'
  | 'bulkhead_control'
  | 'case_board'
  | 'archive_gallery'
  | 'ending';

export type InteractableKind =
  | 'loft_fitting'
  | 'document'
  | 'tape'
  | 'key_item'
  | 'intercom_chen'
  | 'intercom_shen'
  | 'cctv_desk'
  | 'breaker_panel'
  | 'tape_deck'
  | 'dorm_locker'
  | 'archive_cabinet'
  | 'secret_stash'
  | 'bulkhead_control'
  | 'door'
  | 'exit_door'
  | 'blood_trail'
  | 'hide_spot';

export interface InteractableDef {
  id: string;
  kind: InteractableKind;
  label: string;
  sublabel?: string;
  roomId: PlayableRoomId;
  targetId?: string;
  requiresZone?: PowerZoneId;
}

export interface PowerZoneSpec {
  id: PowerZoneId;
  code: string;
  name: string;
  description: string;
  defaultOn: boolean;
}

export interface CharacterDossier {
  id: CharacterId;
  name: string;
  role: string;
  claimedStatus: string;
  knownTraits: string;
  portraitHint: string;
}

export type ArtifactVisualKind =
  | 'paper'
  | 'blood_note'
  | 'diary'
  | 'medical'
  | 'polaroid'
  | 'remains'
  | 'hardhat'
  | 'scratch_plate'
  | 'ledger';

export type ArtifactSide = 'front' | 'back';

export interface DocumentSpec {
  id: DocumentId;
  title: string;
  subtitle: string;
  roomId: RoomId;
  kind: ArtifactVisualKind;
  frontText: string[];
  backText: string[];
  uvFrontText?: string[];
  uvBackText?: string[];
  summary: string;
  horrorNote?: string;
  unlocksEvidence: EvidenceId[];
  uvUnlocksEvidence?: EvidenceId[];
}

export interface TapePlaybackMode {
  speed: 'normal' | 'slow';
  reverse: boolean;
}

export interface TapeSpec {
  id: TapeId;
  label: string;
  roomId: RoomId;
  durationSec: number;
  normalTranscript: string;
  hintText: string;
  requiredMode: TapePlaybackMode;
  decodedTranscript: string;
  speakerMood: 'terrified' | 'cold';
  unlocksEvidence: EvidenceId;
}

export interface ContradictionSpec {
  id: string;
  title: string;
  evidenceA: EvidenceId;
  evidenceB: EvidenceId;
  conclusion: string;
  exposesCharacter: 'CHEN' | 'SHEN' | 'SPONSOR';
}

export interface DialogueChoice {
  id: string;
  text: string;
  requiresEvidence?: EvidenceId;
  nextNodeId?: string;
  chenTrustDelta?: number;
  shenTrustDelta?: number;
  triggersBlackout?: boolean;
  angerBurst?: boolean;
  unlocksEvidence?: EvidenceId;
}

export interface DialogueNode {
  id: string;
  speaker: 'CHEN' | 'SHEN' | 'SYSTEM';
  speakerLabel: string;
  channel: 'pa_intercom' | 'duct_handset' | 'slot_whisper' | 'narration';
  lines: string[];
  choices?: DialogueChoice[];
  autoAdvanceNextId?: string;
}

export interface HintTier {
  id: string;
  act: StoryAct;
  title: string;
  tier1: string;
  tier2: string;
  tier3: string;
}

export interface StalkerState {
  active: boolean;
  phase: 'dormant' | 'approaching' | 'patrolling' | 'hunting' | 'banging_door' | 'retreating';
  position: [number, number, number];
  yaw: number;
  patrolTimerSec: number;
  detection: number; // 0..100
  alertReason: string;
  doorBangTimerSec: number;
  nextWaveSec?: number;
  peekingRoom?: RoomId | null;
  /** Live patrol intent, reconstructed from the V2 pose, cue and clocks on load. */
  investigateRoom?: Exclude<RoomId, 'COR-02' | 'ISO-06'> | null;
  investigationPhase?: 'approach' | 'sweep' | 'back_out' | 'diverted' | null;
  distractedWaveMs?: number | null;
}

export interface HorrorEvent {
  id: string;
  type:
    | 'exit_slam'
    | 'slot_note_slide'
    | 'pipe_triple_knock'
    | 'glass_figure_loom'
    | 'blackout_start'
    | 'blackout_end'
    | 'stalker_footsteps'
    | 'crowbar_scrape'
    | 'door_pounding'
    | 'stalker_grab_hit'
    | 'cctv_figure_flash'
    | 'intercom_cough'
    | 'sedative_hiss'
    | 'pump_bulb_pop'
    | 'dorm_door_rattle'
    | 'distant_lantern_pass'
    | 'alarm_siren';
  roomId: RoomId;
  intensity: number;
  timestampMs: number;
  position?: [number, number, number];
}

export interface HorrorState {
  dread: number; // 0..100
  noiseDb: number; // 20..95
  peakDread: number;
  blackoutActive: boolean;
  blackoutRemainingSec: number;
  overloadTimerSec: number;
  windowFigureAlpha: number;
  windowFigureClose: boolean;
  cmosGlitch: number; // 0..1
  injuries: number; // 0..2 (2 => bad_killed_underground)
  heartbeatIntensity: number; // 0..1
  slotNoteSlid: boolean;
  bloodTrailDiscovered: boolean;
  act3Triggered: boolean;
  act3Survived: boolean;
  pumpScareDone?: boolean;
  dormScareDone?: boolean;
  corridorFlashDone?: boolean;
  pumpBlackoutSec?: number;
  dormRattleSec?: number;
  corridorLanternSec?: number;
  escapeAlarmActive?: boolean;
  stalker: StalkerState;
}

export interface GameState {
  version: number;
  expansion?: ExpansionProgress;
  started: boolean;
  elapsedSec: number;
  act: StoryAct;
  currentRoom: PlayableRoomId;
  playerPos: [number, number, number];
  playerYaw: number;
  playerPitch: number;
  hidingSpotId?: HidingSpotId | null;
  breathReserve?: number;
  breathGaspSec?: number;
  loftVisited?: boolean;
  flashlightMode: FlashlightMode;
  battery: number; // 0..100
  zones: Record<PowerZoneId, boolean>;
  discoveredDocuments: DocumentId[];
  viewedDocumentBacks: InspectDocumentId[];
  uvScannedDocuments: DocumentId[];
  collectedTapes: TapeId[];
  decodedTapes: TapeId[];
  keyItems: KeyItemId[];
  discoveredEvidence: EvidenceId[];
  solvedContradictions: string[];
  dormLockerUnlocked: boolean;
  archiveCabinetUnlocked: boolean;
  secretStashOpened: boolean;
  wheelMountedOnExit: boolean;
  bulkheadChoice: BulkheadChoice;
  chenTrust: number; // -100..100
  shenTrust: number; // -100..100
  seenDialogues: string[];
  activeDialogueId: string | null;
  hintLevelsUnlocked: Record<string, number>;
  horror: HorrorState;
  ending: EndingType;
  notes: string;
}
