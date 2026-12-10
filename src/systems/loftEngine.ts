import {
  EXPANSION_DIALOGUE_HOOKS, EXPANSION_TAPES, EXPANSION_WAYPOINTS, getExpansionContradictions,
  type ExpansionCalloutId, type ExpansionDialogueContext, type ExpansionEvidenceId, type LoftDocumentId, type LoftItemId,
} from '../data/expansionData';
import type { GameState, TapePlaybackMode } from '../types';
import { HORROR_TIMING } from './storyEngine';
import { getTrustProfile } from './trustEffects';

export type { LoftDocumentId, LoftItemId } from '../data/expansionData';
type LoftCue = Extract<ExpansionCalloutId, `loft_${string}`>;

export interface LoftState {
  /** Permanent service release. Borrowing a lowered ladder does not release the catch. */
  hatchUnlocked: boolean;
  playerInLoft: boolean;
  paSabotaged: boolean;
  discoveredLoftDocs: LoftDocumentId[];
  collectedLoftItems: LoftItemId[];
  zhaoTape: 'missing' | 'collected' | 'decoded';
  logReadUnderUv: boolean;
  loftEscapeUrgencySec: number;
  boltDropped: boolean;
  lastPatrolStartMs: number | null;
  lastCallout: LoftCue | null;
}
export const LOFT_TIMING = { ladderDownSec: 1.5, warningSec: 7, returnWalkSec: 4, boltDelaySec: 8 } as const;

export function createInitialLoftState(): LoftState {
  return { hatchUnlocked: false, playerInLoft: false, paSabotaged: false, discoveredLoftDocs: [], collectedLoftItems: [],
    zhaoTape: 'missing', logReadUnderUv: false, loftEscapeUrgencySec: 0, boltDropped: false, lastPatrolStartMs: null, lastCallout: null };
}

function atFitting(game: GameState, fitting: 'hatch_foot' | 'hatch_release'): boolean {
  const [x, , z] = EXPANSION_WAYPOINTS[fitting].position;
  return game.currentRoom === 'COR-02' && Math.hypot(game.playerPos[0] - x, game.playerPos[2] - z) <= 1.15;
}
function canUseServiceHatch(game: GameState): boolean {
  return game.act === 4 && game.ending === 'none' && !game.horror.blackoutActive && game.bulkheadChoice !== 'SEAL_SHEN';
}
function knowsStickyCatch(game: GameState): boolean {
  return game.bulkheadChoice === 'none' && game.seenDialogues.includes('ACT3_SHEN_HANDSET');
}

/** The wall ring opens the service side of the mesh, including after either north seal. */
export function releaseLoftHatch(state: LoftState, game: GameState): LoftState {
  if (state.hatchUnlocked || state.playerInLoft || !canUseServiceHatch(game)) return state;
  if (!atFitting(game, 'hatch_release') && !(atFitting(game, 'hatch_foot') && knowsStickyCatch(game))) return state;
  return { ...state, hatchUnlocked: true };
}

function patrolStartMs(game: GameState): number {
  return Math.round((game.elapsedSec - game.horror.stalker.patrolTimerSec) * 1000);
}
function ladderDown(game: GameState): boolean {
  const s = game.horror.stalker;
  return s.active && s.phase === 'patrolling' && s.patrolTimerSec >= LOFT_TIMING.ladderDownSec
    && s.patrolTimerSec < HORROR_TIMING.patrolDurationSec - 1.5;
}
export function canEnterLoft(state: LoftState, game: GameState): boolean {
  if (state.playerInLoft || !canUseServiceHatch(game) || !atFitting(game, 'hatch_foot')) return false;
  if (game.bulkheadChoice !== 'none') return state.hatchUnlocked;
  if (game.horror.stalker.active) return ladderDown(game) && state.lastPatrolStartMs !== patrolStartMs(game);
  return state.hatchUnlocked || knowsStickyCatch(game);
}
export function enterLoft(state: LoftState, game: GameState): LoftState {
  if (!canEnterLoft(state, game)) return state;
  const onSweep = game.bulkheadChoice === 'none' && ladderDown(game);
  const seconds = onSweep ? HORROR_TIMING.patrolDurationSec - game.horror.stalker.patrolTimerSec + LOFT_TIMING.returnWalkSec : 0;
  return { ...state, playerInLoft: true, hatchUnlocked: state.hatchUnlocked || knowsStickyCatch(game),
    loftEscapeUrgencySec: seconds, boltDropped: false, lastPatrolStartMs: onSweep ? patrolStartMs(game) : state.lastPatrolStartMs,
    lastCallout: !onSweep ? null : seconds <= LOFT_TIMING.warningSec ? 'loft_warning' : 'loft_open' };
}
export function exitLoft(state: LoftState): LoftState {
  if (!state.playerInLoft) return state;
  return { ...state, playerInLoft: false, loftEscapeUrgencySec: 0, boltDropped: false, lastCallout: null };
}
export function dropLoftBolt(state: LoftState): LoftState {
  if (!state.playerInLoft || state.loftEscapeUrgencySec <= 0 || state.boltDropped) return state;
  return { ...state, boltDropped: true, loftEscapeUrgencySec: state.loftEscapeUrgencySec + LOFT_TIMING.boltDelaySec, lastCallout: 'loft_bolt' };
}
/** Supply unpaused play seconds. On timeout the player slips down to hatch_foot with their pockets intact. */
export function stepLoftUrgency(state: LoftState, dtSec: number): LoftState {
  if (!state.playerInLoft || state.loftEscapeUrgencySec <= 0 || !Number.isFinite(dtSec) || dtSec <= 0) return state;
  const left = state.loftEscapeUrgencySec - dtSec;
  if (left <= 1e-9) return { ...exitLoft(state), lastCallout: 'loft_slip_out' };
  return { ...state, loftEscapeUrgencySec: left,
    lastCallout: left <= LOFT_TIMING.warningSec && state.loftEscapeUrgencySec > LOFT_TIMING.warningSec ? 'loft_warning' : state.lastCallout };
}
export function discoverLoftDocument(state: LoftState, id: LoftDocumentId): LoftState {
  if (!state.playerInLoft || state.discoveredLoftDocs.includes(id)) return state;
  return { ...state, discoveredLoftDocs: [...state.discoveredLoftDocs, id] };
}
export function collectLoftItem(state: LoftState, id: LoftItemId): LoftState {
  if (!state.playerInLoft || state.collectedLoftItems.includes(id)) return state;
  return { ...state, collectedLoftItems: [...state.collectedLoftItems, id] };
}
export function readLoftLogUnderUv(state: LoftState): LoftState {
  if (!state.playerInLoft || state.logReadUnderUv || !state.discoveredLoftDocs.includes('DOC-LOFT-LOG')) return state;
  return { ...state, logReadUnderUv: true };
}
export function collectLoftTape(state: LoftState): LoftState {
  return state.playerInLoft && state.zhaoTape === 'missing' ? { ...state, zhaoTape: 'collected' } : state;
}
export function playLoftTape(state: LoftState, mode: TapePlaybackMode): LoftState {
  const required = EXPANSION_TAPES['TAPE-ZHAO'].requiredMode;
  if (!state.playerInLoft || state.zhaoTape !== 'collected' || required.speed !== mode.speed || required.reverse !== mode.reverse) return state;
  return { ...state, zhaoTape: 'decoded' };
}

/** Cutting these two leads affects Chen's live PA and north monitor. The battery tape deck stays usable. */
export function sabotageLoftPa(state: LoftState): LoftState {
  if (!state.playerInLoft || state.paSabotaged) return state;
  return { ...state, paSabotaged: true, lastCallout: state.loftEscapeUrgencySec > 0 ? 'loft_sabotage' : 'loft_sabotage_grille' };
}
export function getLoftSurveillance(state: LoftState) {
  return { chenPaLive: !state.paSabotaged, northMonitorLive: !state.paSabotaged };
}

/** Recompute on either source changing, including when the archive log is found after the raid. */
export function getLoftDialogueContext(state: LoftState, game: GameState): ExpansionDialogueContext {
  const evidence = new Set<ExpansionEvidenceId>([...game.discoveredEvidence, ...game.discoveredDocuments, ...game.collectedTapes,
    ...state.discoveredLoftDocs, ...state.collectedLoftItems]);
  if (state.zhaoTape !== 'missing') evidence.add('TAPE-ZHAO');
  if (state.zhaoTape === 'decoded') evidence.add('CLUE-ZHAO-VOICE');
  if (state.logReadUnderUv) evidence.add('CLUE-GATE-NUMBER');
  const found = [...evidence];
  return { evidence: found, solvedContradictions: [...new Set([...game.solvedContradictions,
    ...getExpansionContradictions(found).map(link => link.id)])], shenStance: getTrustProfile(game).shenStance };
}
export function getLoftConfrontation(state: LoftState, game: GameState, speaker: 'CHEN' | 'SHEN'): string | null {
  if (game.act !== 4 || game.ending !== 'none' || game.bulkheadChoice !== 'none') return null;
  if (!state.paSabotaged && !state.discoveredLoftDocs.length && !state.collectedLoftItems.length && state.zhaoTape === 'missing') return null;
  return speaker === 'CHEN' ? EXPANSION_DIALOGUE_HOOKS.ACT4_FINAL_STANDOFF_CHEN : EXPANSION_DIALOGUE_HOOKS.ACT4_FINAL_STANDOFF_SHEN;
}
