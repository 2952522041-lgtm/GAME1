export type RoomId =
  | 'CR-01'
  | 'COR-02'
  | 'PWR-03'
  | 'ARC-04'
  | 'ANE-ACCESS'
  | 'ANE-05';

export type CircuitId =
  | 'CTRL_CORE'
  | 'CORRIDOR_LIGHT'
  | 'ARCHIVE_DECK'
  | 'CHAMBER_LOCK'
  | 'CHAMBER_AMP'
  | 'AIRLOCK_HYDRO';

export type StaffId = 'LIN-01' | 'CHEN-02' | 'ZHOU-03' | 'SHEN-04';

export type DocumentId =
  | 'DOC-01'
  | 'DOC-02'
  | 'DOC-03'
  | 'DOC-04'
  | 'DOC-05'
  | 'DOC-06'
  | 'ITEM-BADGE';

export type TapeId = 'TAPE-A' | 'TAPE-B' | 'TAPE-C';

export type EvidenceId =
  | DocumentId
  | TapeId
  | 'LOG-SWIPE-2314'
  | 'LOG-OVERRIDE-2316'
  | 'LOG-VOLT-2317'
  | 'CLUE-BADGE-UV'
  | 'CLUE-TAPE-A-FREQ'
  | 'CLUE-TAPE-B-VOICE'
  | 'CLUE-TAPE-C-HARMONIC'
  | 'CLUE-PLATE-UV';

export type FlashlightMode = 'off' | 'white' | 'uv';

export type EndingType = 'none' | 'true_zero_phase' | 'bad_protocol_zero' | 'secret_echo_10';

export type OverlayType =
  | 'none'
  | 'title'
  | 'pause'
  | 'inspect'
  | 'breaker'
  | 'tape_deck'
  | 'terminal'
  | 'oscilloscope'
  | 'evidence_box'
  | 'evidence_board'
  | 'airlock_keypad'
  | 'ending';

export type InteractableKind =
  | 'document'
  | 'tape'
  | 'badge'
  | 'breaker_panel'
  | 'tape_deck'
  | 'terminal'
  | 'oscilloscope'
  | 'evidence_box'
  | 'door'
  | 'exit_door'
  | 'transducer_ring'
  | 'whiteboard';

export interface InteractableDef {
  id: string;
  kind: InteractableKind;
  label: string;
  sublabel?: string;
  roomId: RoomId;
  targetId?: string;
  requiresCircuit?: CircuitId;
}

export interface CircuitSpec {
  id: CircuitId;
  code: string;
  name: string;
  description: string;
  kw: number;
  defaultOn: boolean;
}

export interface StaffProfile {
  id: StaffId;
  name: string;
  role: string;
  clearance: string;
  bio: string;
}

export interface DocumentSpec {
  id: DocumentId;
  title: string;
  subtitle: string;
  roomId: RoomId;
  kind: 'paper' | 'strip_chart' | 'blueprint' | 'metal_plate' | 'badge';
  frontText: string[];
  backText: string[];
  uvBackText?: string[];
  uvFrontText?: string[];
  summary: string;
  unlocksEvidence: EvidenceId[];
  uvUnlocksEvidence?: EvidenceId[];
}

export interface TapeFilterState {
  reverse: boolean;
  halfSpeed: boolean;
  bandpass: boolean;
}

export interface TapeSpec {
  id: TapeId;
  label: string;
  roomId: RoomId;
  durationSec: number;
  normalTranscript: string;
  processedHint: string;
  requiredFilter: TapeFilterState;
  decodedTranscript: string;
  carrierHz: number;
  harmonicRatio?: number;
  unlocksEvidence: EvidenceId;
}

export interface ContradictionSpec {
  id: string;
  title: string;
  evidenceA: EvidenceId;
  evidenceB: EvidenceId;
  conclusion: string;
}

export interface HintTier {
  id: string;
  stage: 'power' | 'archive' | 'forensics' | 'oscilloscope' | 'escape';
  title: string;
  tier1: string;
  tier2: string;
  tier3: string;
}

export interface OscilloscopeState {
  frequencyHz: number;
  phaseDeg: number;
  harmonicRatio: number; // 1.0, 1.25, 1.5 (3:2), 2.0
  mode: 'idle' | 'cancelled' | 'constructive';
  residualPercent: number;
  capacitorHoldSec: number;
}

export interface ForensicSubmission {
  culprit: StaffId | '';
  timestamp: string;
  anchorCircuit: CircuitId | '';
}

export interface AnomalyEvent {
  id: string;
  type:
    | 'pipe_knock'
    | 'chair_rotate'
    | 'glass_silhouette'
    | 'fluorescent_die'
    | 'tape_click'
    | 'footsteps_behind'
    | 'breathing_vent'
    | 'breaker_trip'
    | 'sensory_breach';
  roomId: RoomId;
  intensity: number;
  timestampMs: number;
}

export interface ThreatState {
  level: number; // 0..100
  noiseDb: number; // 20..95
  peakLevel: number;
  breachCount: number;
  overloadTimerSec: number;
  silhouetteAlpha: number;
  cmosGlitch: number; // 0..1
  chairRotated: boolean;
  corridorLightDead: boolean;
  glassCondensationVisible: boolean;
  cooldownSec: number;
}

export interface GameState {
  version: number;
  started: boolean;
  elapsedSec: number;
  currentRoom: RoomId;
  playerPos: [number, number, number];
  playerYaw: number;
  playerPitch: number;
  flashlightMode: FlashlightMode;
  battery: number; // 0..100
  circuits: Record<CircuitId, boolean>;
  discoveredDocuments: DocumentId[];
  uvScannedDocuments: DocumentId[];
  collectedTapes: TapeId[];
  decodedTapes: TapeId[];
  discoveredEvidence: EvidenceId[];
  solvedContradictions: string[];
  evidenceBoxUnlocked: boolean;
  terminalAuditViewed: boolean;
  oscilloscope: OscilloscopeState;
  protocolSubmitted: boolean;
  protocolVerified: boolean;
  protocolAttempts: number;
  protocolSubmission: ForensicSubmission;
  hintLevelsUnlocked: Record<string, number>;
  threat: ThreatState;
  ending: EndingType;
  notes: string;
}
