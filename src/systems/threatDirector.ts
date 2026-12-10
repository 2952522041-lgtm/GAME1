import { TRUTH_CONSTANTS } from '../data/truthTable';
import type { AnomalyEvent, CircuitId, FlashlightMode, GameState, RoomId } from '../types';
import { getTotalPowerKw, toggleCircuit } from './puzzleEngine';

type Coordinates = readonly [number, number, number];
type Position = Coordinates | Readonly<{ x: number; y: number; z: number }>;

export interface ThreatInput {
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  flashlightMode: FlashlightMode;
  lookingAtObservationGlass: boolean;
  oscilloscopeActiveUncalibrated: boolean;
  playerPos: Position;
  playerForward: Position;
}

const TRIP_DELAY = 6;
const BREACH_COOLDOWN = 18;
const EPS = 1e-9;
const OPTIONAL_FEEDS: CircuitId[] = ['ARCHIVE_DECK', 'CHAMBER_LOCK', 'CHAMBER_AMP', 'AIRLOCK_HYDRO'];
const CONTROL_CHAIR: Coordinates = [0, 1.0, -2.5];
const FLASH_PERIOD = 7;
const FLASH_OFFSET = 0.25;
const FLASH_DURATION = 0.8;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high));
}

function coordinates(point: Position): Coordinates {
  return 'x' in point ? [point.x, point.y, point.z] : point;
}

function threatPerSecond(input: ThreatInput, kw: number): number {
  const movingUpright = input.isMoving && !input.isCrouching;
  const motion = movingUpright ? (input.isSprinting ? 4 : 0.8) : -2.5;
  const load = kw > TRUTH_CONSTANTS.warnBudgetKw ? 6 : kw > 16 ? 2.5 : kw <= 12.5 ? -1.5 : 0;
  const light = input.flashlightMode === 'off' ? -2
    : input.flashlightMode === 'white' && input.lookingAtObservationGlass ? 3 : 0;
  return motion + load + light + (input.oscilloscopeActiveUncalibrated ? 4 : 0);
}

function noiseFloorDb(input: ThreatInput, kw: number, level: number): number {
  // Independent sources add in mean-square pressure. A quiet footstep barely
  // changes the meter beside an overloaded transformer.
  const ambientDb = kw > 20 ? 69 : kw > 18 ? 58 : kw > 16 ? 49 : kw > 0 ? 32 : 24;
  let pressureSquared = 10 ** (ambientDb / 10);
  if (input.isMoving) {
    const stepDb = input.isCrouching ? 35 : input.isSprinting ? 73 : 51;
    pressureSquared += 10 ** (stepDb / 10);
  }
  if (input.oscilloscopeActiveUncalibrated) pressureSquared += 10 ** (62 / 10);
  if (level >= 25) pressureSquared += 10 ** ((26 + (level - 25) * 0.4) / 10);
  return clamp(10 * Math.log10(pressureSquared), 24, 92);
}

function chairOutsideView(input: ThreatInput): boolean {
  const position = coordinates(input.playerPos);
  const [x, y, z] = CONTROL_CHAIR.map((coord, i) => coord - position[i]);
  const distance = Math.hypot(x, y, z);
  const [fx, fy, fz] = coordinates(input.playerForward);
  const forwardLength = Math.hypot(fx, fy, fz);
  if (distance < 1.2 || forwardLength === 0) return false;
  // Leave a wide margin around the camera frustum, including the edge of the seat.
  return (x * fx + y * fy + z * fz) / (distance * forwardLength) < Math.cos(75 * Math.PI / 180);
}

function emit(events: AnomalyEvent[], type: AnomalyEvent['type'], roomId: RoomId, sec: number, level: number) {
  const timestampMs = Math.round(sec * 1000);
  events.push({ id: type + '-' + timestampMs, type, roomId, intensity: clamp(level / 100, 0, 1), timestampMs });
}

interface Cue {
  type: AnomalyEvent['type'];
  threshold: number;
  period: number;
  offset: number;
  room?: RoomId;
}

const CUES: Cue[] = [
  { type: 'pipe_knock', threshold: 25, period: 13, offset: 2 },
  { type: 'glass_silhouette', threshold: 48, period: FLASH_PERIOD, offset: FLASH_OFFSET, room: 'ANE-05' },
  { type: 'footsteps_behind', threshold: 50, period: 11, offset: 2.5, room: 'ANE-05' },
  { type: 'tape_click', threshold: 52, period: 19, offset: 1.5, room: 'ARC-04' },
  { type: 'breathing_vent', threshold: 75, period: 9, offset: 3.5 },
];

function manifestations(state: GameState, input: ThreatInput, start: number, startLevel: number, rate: number, events: AnomalyEvent[]) {
  const end = state.elapsedSec;
  const peak = Math.max(startLevel, state.threat.level);
  const onset = (threshold: number) => startLevel >= threshold ? start : start + (threshold - startLevel) / rate;

  if (peak >= 25 && !state.threat.chairRotated && state.currentRoom === 'CR-01' && chairOutsideView(input)) {
    emit(events, 'chair_rotate', 'CR-01', onset(25), Math.max(25, startLevel));
    state.threat.chairRotated = true;
  }
  if (peak >= 40 && !state.threat.corridorLightDead && state.circuits.CORRIDOR_LIGHT) {
    emit(events, 'fluorescent_die', 'COR-02', onset(40), Math.max(40, startLevel));
    state.threat.corridorLightDead = true;
  }
  for (const cue of CUES) {
    if (peak < cue.threshold) continue;
    if (cue.type === 'glass_silhouette' && !input.lookingAtObservationGlass) continue;
    if (cue.type === 'tape_click' && !state.circuits.ARCHIVE_DECK) continue;
    const room = cue.room ?? state.currentRoom;
    // A rising threshold sounds once. The silhouette instead follows a short,
    // station-clocked light pulse so its visible fade agrees with the event.
    const crossing = startLevel < cue.threshold && cue.type !== 'glass_silhouette' ? onset(cue.threshold) : -Infinity;
    if (Number.isFinite(crossing)) emit(events, cue.type, room, crossing, cue.threshold);
    const firstBeat = Math.max(0, Math.floor((start - cue.offset + EPS) / cue.period) + 1);
    const lastAudible = rate < 0 ? Math.min(end, start + (cue.threshold - startLevel) / rate) : end;
    for (let at = cue.offset + firstBeat * cue.period; at <= lastAudible + EPS; at += cue.period) {
      const level = clamp(startLevel + (at - start) * rate, 0, 100);
      if (level + EPS >= cue.threshold && Math.abs(at - crossing) > 0.001) emit(events, cue.type, room, at, level);
    }
  }
}

function tripOptionalBreakers(state: GameState): GameState {
  let next = state;
  for (const circuit of OPTIONAL_FEEDS) {
    if (next.circuits[circuit]) next = toggleCircuit(next, circuit);
  }
  return next;
}

function setCameraResponse(state: GameState, input: ThreatInput) {
  const threat = state.threat;
  const stress = clamp((threat.level - 25) / 75, 0, 1);
  const vibration = 0.85 + 0.15 * Math.sin(state.elapsedSec * 3.4) ** 2;
  const recovery = (threat.cooldownSec / BREACH_COOLDOWN) ** 3;
  threat.cmosGlitch = clamp(Math.max(recovery, stress * stress * (3 - 2 * stress) * vibration), 0, 1);
  threat.glassCondensationVisible = threat.level >= 48 && threat.cooldownSec === 0;
  const flashAge = (state.elapsedSec - FLASH_OFFSET) % FLASH_PERIOD;
  const flashing = input.lookingAtObservationGlass && threat.glassCondensationVisible && flashAge >= 0 && flashAge < FLASH_DURATION;
  threat.silhouetteAlpha = flashing ? (0.22 + 0.2 * stress) * Math.sin(Math.PI * flashAge / FLASH_DURATION) ** 2 : 0;
}

/** Advances the station clock. Events use station time, so a loaded save continues the same sequence. */
export function stepThreatDirector(state: GameState, input: ThreatInput, dt: number): { state: GameState; events: AnomalyEvent[] } {
  const events: AnomalyEvent[] = [];
  if (!Number.isFinite(dt) || dt <= 0 || state.ending !== 'none') return { state, events };
  let next: GameState = { ...state, threat: { ...state.threat }, playerPos: [...coordinates(input.playerPos)], flashlightMode: input.flashlightMode };
  const end = state.elapsedSec + dt;
  let activeInput = input;
  let peakNoise = state.threat.noiseDb - 24 * dt;

  // Integrate up to each physical transition. In particular, the rest of a long
  // frame after a trip uses the reduced load and after a purge uses the cooldown.
  while (next.elapsedSec < end) {
    const start = next.elapsedSec;
    const startLevel = next.threat.level;
    const kw = getTotalPowerKw(next.circuits);
    const overloaded = kw > TRUTH_CONSTANTS.overloadBudgetKw;
    const cooldown = next.threat.cooldownSec;
    const rate = cooldown > 0 ? 0 : threatPerSecond(activeInput, kw);
    const untilTrip = overloaded ? Math.max(0, TRIP_DELAY - next.threat.overloadTimerSec) : Infinity;
    const untilBreach = cooldown > 0 ? Infinity : startLevel >= 100 ? 0 : rate > 0 ? (100 - startLevel) / rate : Infinity;
    const span = Math.min(end - start, untilTrip, untilBreach, cooldown > 0 ? cooldown : Infinity);
    next.elapsedSec = start + span;
    next.threat.level = clamp(startLevel + span * rate, 0, 100);
    next.threat.peakLevel = Math.max(next.threat.peakLevel, startLevel, next.threat.level);
    next.threat.cooldownSec = Math.max(0, cooldown - span);
    next.threat.overloadTimerSec = overloaded ? next.threat.overloadTimerSec + span : 0;
    if (cooldown === 0 && span > 0) manifestations(next, activeInput, start, startLevel, rate, events);

    if (untilTrip <= span + EPS) {
      emit(events, 'breaker_trip', 'PWR-03', next.elapsedSec, 92);
      next = tripOptionalBreakers(next);
      next.threat.overloadTimerSec = 0;
      next.threat.level = Math.min(100, next.threat.level + 12);
      next.threat.peakLevel = Math.max(next.threat.peakLevel, next.threat.level);
      peakNoise = Math.max(peakNoise, 90 - 24 * (end - next.elapsedSec));
    }
    if (cooldown === 0 && (untilBreach <= span + EPS || next.threat.level >= 100)) {
      emit(events, 'sensory_breach', next.currentRoom, next.elapsedSec, 100);
      next = tripOptionalBreakers(next);
      next.threat.level = 38;
      next.threat.peakLevel = 100;
      next.threat.breachCount += 1;
      next.threat.cooldownSec = BREACH_COOLDOWN;
      next.threat.overloadTimerSec = 0;
      next.currentRoom = 'CR-01';
      next.playerPos = [0, 1.65, 2.2];
      next.playerYaw = 0;
      next.playerPitch = 0;
      activeInput = { ...input, isMoving: false, isSprinting: false, lookingAtObservationGlass: false,
        oscilloscopeActiveUncalibrated: false, playerPos: next.playerPos, playerForward: [0, 0, -1] };
      peakNoise = Math.max(peakNoise, 92 - 24 * (end - next.elapsedSec));
    }
  }
  const background = noiseFloorDb(activeInput, getTotalPowerKw(next.circuits), next.threat.level);
  next.threat.noiseDb = clamp(Math.max(peakNoise, background), 24, 92);
  setCameraResponse(next, activeInput);
  events.sort((a, b) => a.timestampMs - b.timestampMs);
  return { state: next, events };
}
