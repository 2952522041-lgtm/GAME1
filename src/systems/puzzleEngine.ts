import {
  CIRCUIT_LIST, CONTRADICTIONS, DOCUMENTS, HINT_TIERS, TAPES, TERMINAL_LOGS, TRUTH_CONSTANTS,
} from '../data/truthTable';
import type {
  CircuitId, DocumentId, EvidenceId, ForensicSubmission, GameState, OscilloscopeState,
  TapeFilterState, TapeId,
} from '../types';

const truth = TRUTH_CONSTANTS;
export const SAVE_VERSION = 1;
export const CAPACITOR_HOLD_SEC = 90;
// The playable inner edge of the brass ring in ANE-05 (1.47 m to the rail centerline).
export const TRANSDUCER_RING = Object.freeze({ x: 0, z: -7.58, radius: 1.47 - 0.07 });

export function createInitialGameState(): GameState {
  return {
    version: SAVE_VERSION, started: false, elapsedSec: 0,
    currentRoom: 'CR-01', playerPos: [0, 1.65, 2.2], playerYaw: 0, playerPitch: 0,
    flashlightMode: 'off', battery: 100,
    circuits: Object.fromEntries(CIRCUIT_LIST.map(c => [c.id, c.defaultOn])) as GameState['circuits'],
    discoveredDocuments: [], uvScannedDocuments: [], collectedTapes: [], decodedTapes: [],
    discoveredEvidence: [], solvedContradictions: [], evidenceBoxUnlocked: false, terminalAuditViewed: false,
    oscilloscope: { frequencyHz: 40, phaseDeg: 0, harmonicRatio: 1, mode: 'idle', residualPercent: 100, capacitorHoldSec: 0 },
    protocolSubmitted: false, protocolVerified: false, protocolAttempts: 0,
    protocolSubmission: { culprit: '', timestamp: '', anchorCircuit: '' },
    hintLevelsUnlocked: Object.fromEntries(HINT_TIERS.map(hint => [hint.id, 0])),
    threat: {
      level: 0, noiseDb: 32, peakLevel: 0, breachCount: 0, overloadTimerSec: 0,
      silhouetteAlpha: 0, cmosGlitch: 0, chairRotated: false, corridorLightDead: false,
      glassCondensationVisible: false, cooldownSec: 0,
    },
    ending: 'none', notes: '',
  };
}

export function getTotalPowerKw(circuits: GameState['circuits']): number {
  return CIRCUIT_LIST.reduce((sum, circuit) => sum + (circuits[circuit.id] ? circuit.kw : 0), 0);
}

export function getPowerStatus(circuits: GameState['circuits']): 'safe' | 'warning' | 'overload' {
  const kw = getTotalPowerKw(circuits);
  if (kw > truth.overloadBudgetKw) return 'overload';
  return kw > truth.warnBudgetKw ? 'warning' : 'safe';
}

export function isCircuitPowered(state: GameState, circuitId: CircuitId): boolean {
  return state.circuits[circuitId];
}

export function toggleCircuit(state: GameState, circuitId: CircuitId): GameState {
  const circuits = { ...state.circuits, [circuitId]: !state.circuits[circuitId] };
  const timerCleared = state.threat.overloadTimerSec > 0 && getPowerStatus(circuits) !== 'overload';
  const next = { ...state, circuits, threat: timerCleared ? { ...state.threat, overloadTimerSec: 0 } : state.threat };
  if (circuitId !== 'CTRL_CORE' && circuitId !== 'CHAMBER_AMP') return next;
  return { ...next, oscilloscope: readOscilloscope(next.oscilloscope, circuits) };
}

function addEvidence(existing: EvidenceId[], additions: EvidenceId[]): EvidenceId[] {
  return [...new Set([...existing, ...additions])];
}

export function discoverDocument(state: GameState, docId: DocumentId): GameState {
  if (docId === 'DOC-05' && !state.evidenceBoxUnlocked) return state;
  if (state.discoveredDocuments.includes(docId)) return state;
  return {
    ...state, discoveredDocuments: [...state.discoveredDocuments, docId],
    discoveredEvidence: addEvidence(state.discoveredEvidence, DOCUMENTS[docId].unlocksEvidence),
  };
}

export function uvScanDocument(state: GameState, docId: DocumentId): GameState {
  // Inspection can begin with the UV lamp already on.
  const next = discoverDocument(state, docId);
  if (!next.discoveredDocuments.includes(docId) || next.uvScannedDocuments.includes(docId)) return next;
  return {
    ...next, uvScannedDocuments: [...next.uvScannedDocuments, docId],
    discoveredEvidence: addEvidence(next.discoveredEvidence, DOCUMENTS[docId].uvUnlocksEvidence ?? []),
  };
}

export function tryUnlockEvidenceBox(state: GameState, code: string): GameState {
  if (state.evidenceBoxUnlocked || code !== truth.evidenceBoxCode) return state;
  return { ...state, evidenceBoxUnlocked: true };
}

export function collectTape(state: GameState, tapeId: TapeId): GameState {
  if (tapeId === 'TAPE-C' && !state.evidenceBoxUnlocked) return state;
  if (state.collectedTapes.includes(tapeId)) return state;
  return {
    ...state, collectedTapes: [...state.collectedTapes, tapeId],
    discoveredEvidence: addEvidence(state.discoveredEvidence, [tapeId]),
  };
}

/** A preview of one pass of the deck. Only applyTapeDecode records a successful pass. */
export function evaluateTapeFilter(tapeId: TapeId, filter: TapeFilterState) {
  const tape = TAPES[tapeId];
  const required = tape.requiredFilter;
  const directionOK = filter.reverse === required.reverse;
  const speedOK = filter.halfSpeed === required.halfSpeed;
  const bandOK = filter.bandpass === required.bandpass;
  const matched = directionOK && speedOK && bandOK;
  return {
    matched, signalQuality: 0.1 + (directionOK ? 0.2 : 0) + (speedOK ? 0.2 : 0) + (bandOK ? 0.5 : 0),
    transcript: matched ? tape.decodedTranscript : tape.normalTranscript, newlyDecoded: matched,
  };
}

export function applyTapeDecode(state: GameState, tapeId: TapeId, filter: TapeFilterState): GameState {
  if (!state.circuits.ARCHIVE_DECK || !state.collectedTapes.includes(tapeId) || state.decodedTapes.includes(tapeId)) return state;
  if (!evaluateTapeFilter(tapeId, filter).matched) return state;
  return {
    ...state, decodedTapes: [...state.decodedTapes, tapeId],
    discoveredEvidence: addEvidence(state.discoveredEvidence, [TAPES[tapeId].unlocksEvidence]),
  };
}

export function markTerminalAuditViewed(state: GameState): GameState {
  if (!state.circuits.CTRL_CORE || state.terminalAuditViewed) return state;
  const evidence = Object.values(TERMINAL_LOGS).flat().flatMap(row => row.evidenceId ? [row.evidenceId] : []);
  return { ...state, terminalAuditViewed: true, discoveredEvidence: addEvidence(state.discoveredEvidence, evidence) };
}

export function tryLinkContradiction(state: GameState, evA: EvidenceId, evB: EvidenceId): GameState {
  if (!state.discoveredEvidence.includes(evA) || !state.discoveredEvidence.includes(evB)) return state;
  const link = CONTRADICTIONS.find(({ evidenceA, evidenceB }) =>
    (evidenceA === evA && evidenceB === evB) || (evidenceA === evB && evidenceB === evA));
  if (!link || state.solvedContradictions.includes(link.id)) return state;
  return { ...state, solvedContradictions: [...state.solvedContradictions, link.id] };
}

const TAU = 2 * Math.PI;
function wrapPhase(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

function phaseDistance(a: number, b: number): number {
  return Math.abs(wrapPhase(a - b + 180) - 180);
}

function sampleWave(t: number, freq: number, phaseRad: number, ratio: number): number {
  const carrier = TAU * t * freq;
  // Both branches share the output polarity. A half-turn inverts the fifth as well.
  return Math.sin(carrier + phaseRad) + 0.3 * Math.sin(carrier * ratio + phaseRad);
}

// Four carrier periods, centered on the phase measurement. A Hann taper keeps
// the arbitrary edges of the scope capture out of the RMS reading.
const CAPTURE = Array.from({ length: 128 }, (_, i) => {
  const u = (i + 0.5) / 128;
  const t = (u - 0.5) * 4 / truth.targetFreqHz;
  const window = Math.sin(Math.PI * u) ** 2;
  const reference = window * sampleWave(t, truth.targetFreqHz, truth.anomalyPhaseDeg * Math.PI / 180, truth.targetHarmonicRatio);
  return { t, window, reference };
});
const REFERENCE_ENERGY = CAPTURE.reduce((sum, frame) => sum + frame.reference ** 2, 0);

export function computeWaveInterference(freqHz: number, phaseDeg: number, harmonicRatio: number) {
  const freqErrorHz = Math.abs(freqHz - truth.targetFreqHz);
  // Unsigned separation from channel A: 0° in phase, 180° in antiphase.
  const phaseDeltaDeg = phaseDistance(phaseDeg, truth.anomalyPhaseDeg);
  const harmonicMatch = harmonicRatio === truth.targetHarmonicRatio;
  const phaseRad = wrapPhase(phaseDeg) * Math.PI / 180;
  const player = CAPTURE.map(({ t, window }) => window * sampleWave(t, freqHz, phaseRad, harmonicRatio));
  const playerEnergy = player.reduce((sum, v) => sum + v * v, 0);
  let residualPercent = 100;
  let mode: OscilloscopeState['mode'] = 'idle';
  if (Number.isFinite(playerEnergy) && playerEnergy > 0 && freqHz > 0 && harmonicRatio > 0) {
    // The two channels are level-matched to the same solo RMS before summation.
    const gain = Math.sqrt(REFERENCE_ENERGY) / Math.sqrt(playerEnergy);
    const combinedEnergy = CAPTURE.reduce((sum, { reference }, i) => sum + (reference + gain * player[i]) ** 2, 0);
    residualPercent = 100 * Math.sqrt(combinedEnergy / REFERENCE_ENERGY);
    if (harmonicMatch && freqErrorHz <= 0.5) {
      if (phaseDistance(phaseDeg, truth.cancelPhaseDeg) <= 6 && residualPercent <= 12) mode = 'cancelled';
      if (phaseDistance(phaseDeg, truth.constructivePhaseDeg) <= 6 && residualPercent >= 185) mode = 'constructive';
    }
  }
  return { residualPercent, mode, freqErrorHz, phaseDeltaDeg, harmonicMatch };
}

function readOscilloscope(scope: OscilloscopeState, circuits: GameState['circuits']): OscilloscopeState {
  if (!circuits.CTRL_CORE || !circuits.CHAMBER_AMP) {
    if (scope.capacitorHoldSec > 0) return { ...scope, mode: 'cancelled' };
    return { ...scope, mode: 'idle', residualPercent: 100 };
  }
  const { mode, residualPercent } = computeWaveInterference(scope.frequencyHz, scope.phaseDeg, scope.harmonicRatio);
  return { ...scope, mode, residualPercent, capacitorHoldSec: mode === 'cancelled' ? CAPACITOR_HOLD_SEC : 0 };
}

type ScopeSettings = Pick<OscilloscopeState, 'frequencyHz' | 'phaseDeg' | 'harmonicRatio'>;

export function updateOscilloscope(state: GameState, partial: Partial<ScopeSettings>): GameState {
  const { frequencyHz, phaseDeg, harmonicRatio } = partial;
  const scope = { ...state.oscilloscope };
  if (frequencyHz !== undefined && Number.isFinite(frequencyHz) && frequencyHz > 0) scope.frequencyHz = frequencyHz;
  if (phaseDeg !== undefined && Number.isFinite(phaseDeg)) scope.phaseDeg = wrapPhase(phaseDeg);
  if (harmonicRatio !== undefined && Number.isFinite(harmonicRatio) && harmonicRatio > 0) scope.harmonicRatio = harmonicRatio;
  return { ...state, oscilloscope: readOscilloscope(scope, state.circuits) };
}

export function tickOscilloscopeCapacitor(state: GameState, dt: number): GameState {
  if (!Number.isFinite(dt) || dt <= 0) return state;
  const scope = state.oscilloscope;
  if (state.circuits.CTRL_CORE && state.circuits.CHAMBER_AMP) {
    if (scope.mode !== 'cancelled' || scope.capacitorHoldSec === CAPACITOR_HOLD_SEC) return state;
    return { ...state, oscilloscope: { ...scope, capacitorHoldSec: CAPACITOR_HOLD_SEC } };
  }
  if (scope.capacitorHoldSec <= 0) return state;
  // Subtracting 1/60 repeatedly can otherwise buy a spurious frame at expiry.
  const remaining = scope.capacitorHoldSec - dt > 1e-9 ? scope.capacitorHoldSec - dt : 0;
  return {
    ...state,
    oscilloscope: { ...scope, capacitorHoldSec: remaining, mode: remaining > 0 ? 'cancelled' : 'idle',
      residualPercent: remaining > 0 ? scope.residualPercent : 100 },
  };
}

function normalizeTimestamp(timestamp: string): string {
  const text = timestamp.normalize('NFKC').trim();
  const match = /^(\d{2})\s*:\s*(\d{2})(?::00)?$/.exec(text) ?? /^(\d{2})(\d{2})$/.exec(text);
  return match ? match[1] + ':' + match[2] : text;
}

export function submitForensicProtocol(state: GameState, submission: ForensicSubmission): GameState {
  if (state.ending !== 'none' || state.protocolVerified || !state.circuits.CTRL_CORE) return state;
  const timestamp = normalizeTimestamp(submission.timestamp);
  const verified = submission.culprit === truth.culprit && timestamp === truth.trueTimestamp && submission.anchorCircuit === truth.anchorCircuit;
  const submitted = { ...state, protocolSubmitted: true, protocolVerified: verified, protocolSubmission: { ...submission, timestamp } };
  if (verified) return submitted;
  const attempts = state.protocolAttempts + 1;
  const level = Math.min(100, state.threat.level + 25);
  return {
    ...submitted, protocolAttempts: attempts, ending: attempts >= 2 ? 'bad_protocol_zero' : 'none',
    threat: { ...state.threat, level, peakLevel: Math.max(level, state.threat.peakLevel) },
  };
}

function exitLockReason(state: GameState): string {
  if (state.ending !== 'none') return '本次值班记录已封存。';
  if (!state.protocolVerified) return '撤离协议尚未核验，请在总控终端提交责任人、时分和声锚回路。';
  if (state.oscilloscope.mode !== 'cancelled' && state.oscilloscope.capacitorHoldSec <= 0) return '声压联锁未释放，请取得消音锁定并在储能保持期内启闸。';
  if (!state.circuits.AIRLOCK_HYDRO) return '主闸油压不足，请合上 C-06 地表撤离液压回路。';
  return '';
}

export function canOpenExitAirlock(state: GameState): boolean {
  return exitLockReason(state) === '';
}

export function triggerExitAirlock(state: GameState): { state: GameState; opened: boolean; reason: string } {
  const reason = exitLockReason(state);
  if (reason) return { state, opened: false, reason };
  return { state: { ...state, ending: 'true_zero_phase' }, opened: true, reason: '' };
}

export function canTriggerSecretEnding(state: GameState): boolean {
  const [x, y, z] = state.playerPos;
  return state.ending === 'none' && state.oscilloscope.mode === 'constructive'
    && state.circuits.CHAMBER_LOCK && state.currentRoom === 'ANE-05' && y >= 0 && y <= 3.6
    && Math.hypot(x - TRANSDUCER_RING.x, z - TRANSDUCER_RING.z) < TRANSDUCER_RING.radius;
}

export function triggerSecretEnding(state: GameState): GameState {
  return canTriggerSecretEnding(state) ? { ...state, ending: 'secret_echo_10' } : state;
}

export function unlockNextHintTier(state: GameState, hintId: string): GameState {
  if (!HINT_TIERS.some(hint => hint.id === hintId)) return state;
  const level = state.hintLevelsUnlocked[hintId] ?? 0;
  if (level >= 3) return state;
  return { ...state, hintLevelsUnlocked: { ...state.hintLevelsUnlocked, [hintId]: level + 1 } };
}
