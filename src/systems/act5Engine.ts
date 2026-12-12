import {
  EXPANSION_DIALOGUES, EXPANSION_ENDINGS, EXPANSION_ENDING_DETAILS, EXPANSION_WAYPOINTS as W,
  GATE_CABINET_CODE, getExpansionDialogueChoices, getExpansionRoomAt,
  type Act5Ending, type ExpansionCalloutId, type ExpansionEvidenceId, type ExpansionPoint, type ExpansionWaypointId,
} from '../data/expansionData';
import { isStatement, STATEMENTS, type StatementId } from '../data/testimonies';
import type { FlashlightMode, GameState } from '../types';
import { createInitialLoftState, getLoftDialogueContext, type LoftState } from './loftEngine';
import { attemptExitEscape } from './storyEngine';
import type { ShenStance } from './trustEffects';

export type Act5Route = 'SEAL_CHEN' | 'SEAL_BOTH';
export type PolicePhone = 'ridge_signal' | 'gate_phone';
type Distraction = 'yard_breaker' | 'shen_wrench' | 'fuel_drums';
export interface VanPatrol {
  loopTick: number;
  lightTick: number;
  remainderSec: number;
  detection: number;
  catches: 0 | 1 | 2;
  graceTicks: number;
  diversion: { source: Distraction; ticksLeft: number; origin: ExpansionPoint } | null;
}
export interface Act5State {
  active: boolean;
  /** Active play since EXIT-00, independent of time spent underground. */
  elapsedSec?: number;
  route: Act5Route | null;
  /** World-space feet, including the existing staircase. On a first catch, apply this position to the controller. */
  playerPos: ExpansionPoint;
  evidence: ExpansionEvidenceId[];
  solvedContradictions: string[];
  shenStance: ShenStance;
  shenOutcome: 'absent' | 'waiting' | 'distracted_driver' | 'traded_key' | 'fled';
  activeDialogueId: string | null;
  guCallSource: 'player_phone' | 'gate_phone' | null;
  yardBreakerOff: boolean;
  gateLineConnected: boolean;
  gateCabinetUnlocked: boolean;
  policeCall: PolicePhone | null;
  /** The underground log is copied at the sill. New replies stay here even after hanging up. */
  recordings?: StatementId[];
  priority?: StatementId | null;
  vanPatrol: VanPatrol;
  ending: Act5Ending | 'none';
  hushCause: 'money' | 'caught' | null;
  lastCallout: ExpansionCalloutId | null;
}
/** Optional siblings of the existing V2 game payload in an outer save envelope. */
export interface ExpansionProgress { loft?: LoftState; act5?: Act5State }

export { getCaseDiscoveries } from './caseFile';

export function createInitialAct5State(): Act5State {
  return {
    active: false, elapsedSec: 0, route: null, playerPos: [...W.exit_sill.position], evidence: [], solvedContradictions: [], shenStance: 'cautious',
    shenOutcome: 'absent', activeDialogueId: null, guCallSource: null, yardBreakerOff: false,
    gateLineConnected: false, gateCabinetUnlocked: false, policeCall: null, recordings: [], priority: null, ending: 'none', hushCause: null, lastCallout: null,
    vanPatrol: { loopTick: 0, lightTick: 0, remainderSec: 0, detection: 0, catches: 0, graceTicks: 0, diversion: null },
  };
}

/** Invoke on the crank interaction, or with its saved V2 result before showing the old survival card. */
export function enterAct5FromExit(state: Act5State, game: GameState, loft: LoftState = createInitialLoftState()): Act5State {
  if (state.route || game.act !== 4 || loft.playerInLoft) return state;
  const exit = attemptExitEscape(game);
  const route = exit.bulkheadChoice;
  if (!(route === 'SEAL_CHEN' && exit.ending === 'true_dawn_escape')
    && !(route === 'SEAL_BOTH' && exit.ending === 'secret_seal_both')) return state;
  const context = getLoftDialogueContext(loft, exit);
  const evidence = new Set(context.evidence);
  // Older completed survival saves can predate the copy Shen passes through the small window.
  if (route === 'SEAL_CHEN') evidence.add('TAPE-WANG');
  return { ...state, active: true, route, recordings: game.seenDialogues.filter(isStatement), evidence: [...evidence], solvedContradictions: [...context.solvedContradictions],
    shenStance: context.shenStance, shenOutcome: route === 'SEAL_CHEN' ? 'waiting' : 'absent', lastCallout: 'yard_arrival' };
}

function freeToAct(state: Act5State): boolean {
  return state.route !== null && state.ending === 'none' && state.activeDialogueId === null;
}
function distance(a: ExpansionPoint, b: ExpansionPoint): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}
export function atAct5Waypoint(state: Act5State, id: ExpansionWaypointId): boolean {
  const anchor = W[id];
  return getExpansionRoomAt(state.playerPos) === anchor.roomId && distance(state.playerPos, anchor.position) <= 1.25
    && Math.abs(state.playerPos[1] - anchor.position[1]) <= 1;
}
function withCue(state: Act5State, id: ExpansionCalloutId): Act5State {
  return state.lastCallout === id ? state : { ...state, lastCallout: id };
}

/** No code selects the brass key. Opening the drawer takes the original carbon; lifting the phone is a separate action. */
export function unlockGateCabinet(state: Act5State, code?: string): Act5State {
  if (!freeToAct(state) || !atAct5Waypoint(state, 'gate_cabinet') || state.gateCabinetUnlocked) return state;
  if (code === undefined ? !state.evidence.includes('ITEM-GATE-KEY') : code !== GATE_CABINET_CODE) return state;
  return { ...state, gateCabinetUnlocked: true, evidence: [...state.evidence, 'DOC-GU-STUB'] };
}
export function reconnectGateLine(state: Act5State): Act5State {
  if (!freeToAct(state) || state.gateLineConnected || !atAct5Waypoint(state, 'gate_junction')) return state;
  return { ...state, gateLineConnected: true, lastCallout: state.guCallSource ? null : 'phone_rings' };
}
function startGuCall(state: Act5State, source: 'player_phone' | 'gate_phone'): Act5State {
  return state.guCallSource ? state : { ...state, guCallSource: source, activeDialogueId: 'ACT5_GU_CALL' };
}
export function answerGatePhone(state: Act5State): Act5State {
  if (!freeToAct(state) || !atAct5Waypoint(state, 'gate_phone')) return state;
  return state.gateLineConnected ? startGuCall(state, 'gate_phone') : withCue(state, 'phone_cut');
}
export function collectPlayerPhone(state: Act5State): Act5State {
  if (!freeToAct(state) || !atAct5Waypoint(state, 'gate_cabinet') || !state.gateCabinetUnlocked || state.evidence.includes('ITEM-PLAYER-PHONE')) return state;
  return startGuCall({ ...state, evidence: [...state.evidence, 'ITEM-PLAYER-PHONE'] }, 'player_phone');
}
export function callAct5Police(state: Act5State, source: PolicePhone): Act5State {
  if (!freeToAct(state) || state.policeCall || !atAct5Waypoint(state, source)) return state;
  if (source === 'gate_phone' ? !state.gateLineConnected || !state.guCallSource : !state.evidence.includes('ITEM-PLAYER-PHONE')) return state;
  return { ...state, policeCall: source, evidence: [...new Set<ExpansionEvidenceId>([...state.evidence, 'CLUE-110-CALLED'])],
    lastCallout: source === 'gate_phone' ? 'gate_call' : 'ridge_call' };
}

/** The LCD rings before the player actually picks up the receiver. Keep that distinction on Continue. */
export function acceptGuCall(state: Act5State): Act5State {
  if (!state.guCallSource || !state.activeDialogueId || EXPANSION_DIALOGUES[state.activeDialogueId]?.speaker !== 'GU'
    || state.evidence.includes('CLUE-GU-CALL')) return state;
  return { ...state, evidence: [...state.evidence, 'CLUE-GU-CALL'] };
}

export function startShenRainDialogue(state: Act5State): Act5State {
  if (!freeToAct(state) || state.route !== 'SEAL_CHEN' || state.shenOutcome !== 'waiting'
    || getExpansionRoomAt(state.playerPos) !== 'SUR-08' || distance(state.playerPos, W.shaft_awning.position) > 3.6) return state;
  return { ...state, activeDialogueId: 'ACT5_SHEN_RAIN_MEET' };
}

export const ACT5_PATROL = {
  tickSec: 0.25, legTicks: 40, inspectTicks: 8, lightPeriodTicks: 64, graceTicks: 32,
  distractionTicks: { yard_breaker: 64, shen_wrench: 96, fuel_drums: 48 }, warnAt: 50,
} as const;
const stops = ['driver_van', 'fuel_shed', 'gate_porch'] as const;
const loopTicks = ACT5_PATROL.legTicks * stops.length;
export function isValidPatrolClock(loopTick: unknown, remainderSec: unknown): boolean {
  return typeof loopTick === 'number' && Number.isInteger(loopTick) && loopTick >= 0 && loopTick < loopTicks
    && typeof remainderSec === 'number' && Number.isFinite(remainderSec) && remainderSec >= 0 && remainderSec < ACT5_PATROL.tickSec;
}
function normalizedPatrol(patrol: VanPatrol): VanPatrol {
  return isValidPatrolClock(patrol.loopTick, patrol.remainderSec) ? patrol : { ...patrol, loopTick: 0, remainderSec: 0 };
}
const coverRadii = { drainage_ditch: 1.45, pine_shadow: 1.6, fuel_drums: 1.15 } as const;
export function isInsideGuardhouse(position: ExpansionPoint): boolean {
  // The porch is exposed up to the door jamb and the edge of the window.
  return getExpansionRoomAt(position) === 'GATE-09' && (position[2] < -.2 || position[0] > 35.94);
}
export function getAct5Cover(position: ExpansionPoint, crouching = true): keyof typeof coverRadii | null {
  if (getExpansionRoomAt(position) !== 'SUR-08') return null;
  for (const site of ['drainage_ditch', 'pine_shadow', 'fuel_drums'] as const) {
    if ((crouching || site === 'pine_shadow') && distance(position, W[site].position) <= coverRadii[site]) return site;
  }
  return null;
}
function interpolate(a: ExpansionPoint, b: ExpansionPoint, t: number): ExpansionPoint {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function bearing(a: ExpansionPoint, b: ExpansionPoint): number {
  return Math.atan2(b[0] - a[0], b[2] - a[2]);
}
function driverPose(patrol: VanPatrol, partialTick = 0) {
  const { legTicks, inspectTicks } = ACT5_PATROL;
  const loopTime = (patrol.loopTick + (patrol.diversion ? 0 : partialTick)) % loopTicks;
  const leg = Math.floor(loopTime / legTicks);
  const from = W[stops[leg]].position;
  let destination: ExpansionWaypointId = stops[(leg + 1) % stops.length];
  const to = W[destination].position;
  const progress = Math.max(0, loopTime % legTicks - inspectTicks) / (legTicks - inspectTicks);
  let position = interpolate(from, to, progress);
  let yaw = bearing(from, to);
  if (patrol.diversion) {
    const { source, origin } = patrol.diversion;
    const ticksLeft = patrol.diversion.ticksLeft - partialTick;
    const spent = ACT5_PATROL.distractionTicks[source] - ticksLeft;
    destination = source === 'yard_breaker' ? 'yard_breaker' : 'fuel_drums';
    const target = W[destination].position;
    // A second noise can turn him around mid-walk. Keep his current feet through the first turn beat.
    const travelTicks = 20;
    if (ticksLeft <= travelTicks) {
      yaw = bearing(target, position);
      position = interpolate(target, position, 1 - ticksLeft / travelTicks);
    } else {
      yaw = bearing(origin, target);
      position = interpolate(origin, target, Math.min(1, Math.max(0, spent - 1) / travelTicks));
    }
  }
  const sweep = (patrol.lightTick + partialTick) * 2 * Math.PI / ACT5_PATROL.lightPeriodTicks;
  return { position, destination, beamYaw: yaw + 0.32 * Math.sin(sweep * 2),
    headlightYaw: bearing(W.driver_van.position, W.shaft_awning.position) + 0.34 * Math.sin(sweep) };
}
/** Yaw zero faces +Z. Between detection beats, interpolate the same walk and lamp sweep for rendering. */
export function getVanPatrolPose(state: Act5State) {
  const p = normalizedPatrol(state.vanPatrol);
  return { ...driverPose(p, p.remainderSec / ACT5_PATROL.tickSec), headlightPosition: W.driver_van.position, porchLit: !state.yardBreakerOff };
}
function divertDriver(state: Act5State, source: Distraction): Act5State {
  return { ...state, vanPatrol: { ...state.vanPatrol, detection: 0,
    diversion: { source, ticksLeft: ACT5_PATROL.distractionTicks[source], origin: getVanPatrolPose(state).position } } };
}
export function triggerYardDistraction(state: Act5State): Act5State {
  if (!freeToAct(state) || !atAct5Waypoint(state, 'yard_breaker') || state.yardBreakerOff) return state;
  return divertDriver({ ...state, yardBreakerOff: true, lastCallout: 'breaker_off' }, 'yard_breaker');
}
export function strikeFuelDrums(state: Act5State): Act5State {
  if (!freeToAct(state) || !atAct5Waypoint(state, 'fuel_drums') || state.vanPatrol.diversion?.source === 'fuel_drums') return state;
  return divertDriver(state, 'fuel_drums');
}

export function getAct5DialogueChoices(state: Act5State) {
  return state.route && state.ending === 'none' ? getExpansionDialogueChoices(state.activeDialogueId, state) : [];
}
function hearReply(state: Act5State, activeDialogueId: string): Act5State {
  const recordings = state.recordings ?? [];
  if (!isStatement(activeDialogueId) || recordings.includes(activeDialogueId)) return { ...state, activeDialogueId };
  return { ...state, activeDialogueId, recordings: [...recordings, activeDialogueId] };
}

export function resolveShenRainChoice(state: Act5State, choiceId: string): Act5State {
  if (state.route !== 'SEAL_CHEN' || state.shenOutcome !== 'waiting' || !state.activeDialogueId
    || EXPANSION_DIALOGUES[state.activeDialogueId]?.speaker !== 'SHEN') return state;
  const choice = getAct5DialogueChoices(state).find(option => option.id === choiceId);
  if (!choice) return state;
  if (choice.nextNodeId) return hearReply(state, choice.nextNodeId);
  switch (choice.effect) {
    case 'shen_wrench':
      return divertDriver({ ...state, activeDialogueId: null, shenOutcome: 'distracted_driver', lastCallout: 'wrench_thrown' }, 'shen_wrench');
    case 'shen_key':
      return { ...state, activeDialogueId: null, shenOutcome: 'traded_key', lastCallout: 'shen_key',
        evidence: state.evidence.includes('ITEM-GATE-KEY') ? state.evidence : [...state.evidence, 'ITEM-GATE-KEY'] };
    case 'shen_leave':
      return { ...state, activeDialogueId: null, shenOutcome: 'fled', lastCallout: 'shen_left' };
    default:
      return state;
  }
}
export function resolveGuPhoneChoice(state: Act5State, choiceId: string): Act5State {
  if (!state.guCallSource || !state.activeDialogueId || EXPANSION_DIALOGUES[state.activeDialogueId]?.speaker !== 'GU') return state;
  const choice = getAct5DialogueChoices(state).find(option => option.id === choiceId);
  if (!choice) return state;
  if (choice.nextNodeId) return hearReply(state, choice.nextNodeId);
  if (choice.effect === 'gu_hush') return { ...state, activeDialogueId: null, ending: 'act5_hushed_disappearance', hushCause: 'money' };
  return choice.effect === 'gu_refuse' ? { ...state, activeDialogueId: null } : state;
}

export function chooseAct5DialogueOption(state: Act5State, choiceId: string): Act5State {
  return state.activeDialogueId && EXPANSION_DIALOGUES[state.activeDialogueId]?.speaker === 'GU'
    ? resolveGuPhoneChoice(state, choiceId) : resolveShenRainChoice(state, choiceId);
}

export interface Act5StealthInput {
  playerPos: ExpansionPoint;
  playerForward: ExpansionPoint;
  isSprinting: boolean;
  isMoving?: boolean;
  isCrouching?: boolean;
  inCover?: boolean;
  flashlightMode: FlashlightMode;
}
function whiteLightMeetsBeam(input: Act5StealthInput, pose: ReturnType<typeof driverPose>): boolean {
  const dx = input.playerPos[0] - pose.position[0], dy = input.playerPos[1] - pose.position[1], dz = input.playerPos[2] - pose.position[2];
  const range = Math.hypot(dx, dy, dz);
  if (input.flashlightMode !== 'white' || range > 8) return false;
  const [fx, fy, fz] = input.playerForward;
  const length = Math.hypot(fx, fy, fz);
  if (length === 0) return false;
  if (range < 0.01) return true;
  return dx * Math.sin(pose.beamYaw) + dz * Math.cos(pose.beamYaw) > range * 0.68
    && -(dx * fx + dy * fy + dz * fz) > range * length * 0.8;
}
function crossesAwning(from: ExpansionPoint, to: ExpansionPoint): boolean {
  const target = W.shaft_awning.position;
  const dx = to[0] - from[0], dz = to[2] - from[2];
  const t = ((target[0] - from[0]) * dx + (target[2] - from[2]) * dz) / (dx * dx + dz * dz || 1);
  return distance(interpolate(from, to, Math.max(0, Math.min(1, t))), target) <= 1.3;
}

// Called only on a fresh copy of the patrol. A diversion spends its own time before the loop resumes.
function advancePatrol(p: VanPatrol, ticks: number) {
  p.lightTick = (p.lightTick + ticks) % ACT5_PATROL.lightPeriodTicks;
  p.graceTicks = Math.max(0, p.graceTicks - ticks);
  const diverted = Math.min(ticks, p.diversion?.ticksLeft ?? 0);
  if (p.diversion) {
    const left = p.diversion.ticksLeft - diverted;
    p.diversion = left ? { ...p.diversion, ticksLeft: left } : null;
  }
  p.loopTick = (p.loopTick + ticks - diverted) % loopTicks;
}

/** Hold one controller observation for dt. Conversations pause the patrol. Fixed beats survive frame splits and saves. */
export function stepAct5Stealth(state: Act5State, input: Act5StealthInput, dtSec: number): Act5State {
  const patrol = normalizedPatrol(state.vanPatrol);
  if (patrol !== state.vanPatrol) state = { ...state, vanPatrol: patrol };
  if (!freeToAct(state) || !Number.isFinite(dtSec) || dtSec <= 0 || !input.playerForward.every(Number.isFinite)) return state;
  const room = getExpansionRoomAt(input.playerPos);
  if (room !== 'SUR-08' && room !== 'GATE-09') return state;
  if (state.shenOutcome === 'waiting' && crossesAwning(state.playerPos, input.playerPos)) {
    return { ...state, playerPos: [...W.shaft_awning.position], activeDialogueId: 'ACT5_SHEN_RAIN_MEET' };
  }
  const p = { ...state.vanPatrol };
  const next: Act5State = { ...state, playerPos: [...input.playerPos], vanPatrol: p };
  const seconds = p.remainderSec + dtSec;
  let ticks = Math.floor((seconds + 1e-10) / ACT5_PATROL.tickSec);
  if (!Number.isSafeInteger(ticks)) return state;
  p.remainderSec = Math.max(0, seconds - ticks * ACT5_PATROL.tickSec);
  const splash = input.isSprinting && input.isMoving !== false && !input.isCrouching && distance(input.playerPos, W.yard_puddle.position) <= 2.1;
  const sheltered = input.inCover !== false && (getAct5Cover(input.playerPos, input.isCrouching === true) !== null
    || isInsideGuardhouse(input.playerPos));
  const quietTicks = sheltered || (!splash && input.flashlightMode !== 'white') ? ticks
    : Math.min(ticks, Math.max(p.graceTicks, p.diversion?.ticksLeft ?? 0));
  p.detection = Math.max(0, p.detection - 8 * quietTicks);
  advancePatrol(p, quietTicks);
  ticks -= quietTicks;
  const startLoop = p.loopTick, startLight = p.lightTick;
  let cycleStart = ticks, startDetection = p.detection;
  while (ticks > 0) {
    const pose = driverPose(p);
    const heard = splash && distance(input.playerPos, pose.position) <= 6;
    const seen = whiteLightMeetsBeam(input, pose);
    const before = p.detection;
    p.detection = Math.max(0, Math.min(100, before + (heard || seen ? 7 : -8)));
    advancePatrol(p, 1);
    ticks--;
    if (before < ACT5_PATROL.warnAt && p.detection >= ACT5_PATROL.warnAt) next.lastCallout = 'driver_alert';
    if (p.detection < 100) {
      // A held observation repeats when both clocks and suspicion return to the same point.
      if (p.loopTick === startLoop && p.lightTick === startLight) {
        if (p.detection === startDetection) ticks %= cycleStart - ticks;
        cycleStart = ticks;
        startDetection = p.detection;
      }
      continue;
    }
    if (p.catches === 1) {
      p.catches = 2;
      next.ending = 'act5_hushed_disappearance';
      next.hushCause = 'caught';
      p.remainderSec = 0;
      return next;
    }
    // The rest of this observation is spent in the ditch, even after a long suspended frame.
    p.catches = 1;
    p.detection = 0;
    p.graceTicks = ACT5_PATROL.graceTicks;
    next.playerPos = [...W.drainage_ditch.position];
    next.lastCallout = 'first_catch';
    advancePatrol(p, ticks);
    break;
  }
  return next;
}

function verifiedClip(state: Act5State): StatementId | undefined {
  const id = state.priority;
  if (isStatement(id) && state.recordings?.includes(id) && state.evidence.includes(STATEMENTS[id].proof)) return id;
}

/** On the dual-seal route the investigator can also hand over the recorder to the dawn patrol. */
export function reportedClip(state?: Act5State): StatementId | undefined {
  if (!state || state.ending === 'none' || (!state.policeCall && state.ending === 'act5_hushed_disappearance')) return;
  return verifiedClip(state);
}

export function attemptAct5Escape(state: Act5State): Act5State {
  if (!freeToAct(state) || !atAct5Waypoint(state, 'road_barrier')) return state;
  if (!state.policeCall && state.route !== 'SEAL_BOTH') return withCue(state, 'barrier_locked');
  // A corroborated admission on the emergency line gives officers grounds to recover the third drawer.
  const id = verifiedClip(state);
  const statement = id && STATEMENTS[id];
  const recorded = state.policeCall && statement && 'implicatesGu' in statement && statement.implicatesGu;
  const full = recorded || state.route === 'SEAL_BOTH' || (state.evidence.includes('DOC-LEDGER') && state.evidence.includes('DOC-GU-STUB'));
  return { ...state, ending: full ? 'act5_full_reckoning' : 'act5_dawn_witness',
    shenOutcome: state.shenOutcome === 'waiting' ? 'fled' : state.shenOutcome };
}
export function getAct5EndingScene(state: Act5State): { title: string; lines: string[] } | null {
  if (state.ending === 'none') return null;
  const scene = EXPANSION_ENDINGS[state.ending];
  const lines = [...scene.lines];
  if (state.ending === 'act5_hushed_disappearance') lines.unshift(EXPANSION_ENDING_DETAILS[state.hushCause === 'money' ? 'money' : 'caught']);
  if (state.ending === 'act5_full_reckoning') {
    if (!state.gateCabinetUnlocked) lines.splice(1, 0, EXPANSION_ENDING_DETAILS.policeDrawer);
    if (!state.policeCall) lines.unshift(EXPANSION_ENDING_DETAILS.dawnRound);
    if (state.route === 'SEAL_BOTH') lines.push(EXPANSION_ENDING_DETAILS.both);
    else if (state.evidence.includes('DOC-LEDGER')) lines.push(EXPANSION_ENDING_DETAILS.ledger);
    else lines.push('接警台传来一段录音。民警把顾承安的原话放给司机听，问他车里还坐过谁。');
  }
  const clip = reportedClip(state);
  if (clip) {
    if (state.ending !== 'act5_hushed_disappearance') lines.push(STATEMENTS[clip].coda);
    else lines.push('接警台还留着许明放过来的那段录音。值早班的人把事故簿翻回上一页，重新拨了山口的电话。');
  }
  return { title: scene.title, lines };
}
