import type { FlashlightMode, GameState, HorrorEvent, RoomId } from '../types';
import { advanceStoryAct, BLACKOUT_DURATION_SEC, HORROR_TIMING, isPowerOverloaded, OVERLOAD_TRIP_SEC, startDialogue } from './storyEngine';

export { triggerAct3Blackout } from './storyEngine';

type Point = [number, number, number];
type VectorInput = readonly [number, number, number] | { readonly x: number; readonly y: number; readonly z: number };
export interface HorrorDirectorInput {
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  flashlightMode: FlashlightMode;
  roomId: RoomId;
  playerPos: VectorInput;
  playerForward: VectorInput;
  lookingAtObservationGlass: boolean;
  inHidingSpot: boolean;
}
export interface HorrorDirectorResult { state: GameState; events: HorrorEvent[] }
type Emit = (type: HorrorEvent['type'], room: RoomId, intensity: number, position?: Point, time?: number) => void;
const EPS = 1e-8;
const WEST = 5.8;
const EAST = 17.5;
const SIREN_PERIOD = 4.2;
const POUND_PERIOD = 5.5;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));
const vector = (p: VectorInput): Point => 'x' in p ? [p.x, p.y, p.z] : [...p];

// All clocks belong to the save. A crossing fires once, even at a frame boundary.
function crossed(from: number, to: number, period: number, first: number): boolean {
  return Math.floor((from - first + EPS) / period) < Math.floor((to - first + EPS) / period);
}
function untilNextBeat(age: number, period: number): number {
  return (Math.floor((age + EPS) / period) + 1) * period - age;
}
function raiseDread(state: GameState, amount: number) {
  const h = state.horror;
  h.dread = clamp(h.dread + amount, 0, 100);
  h.peakDread = Math.max(h.peakDread, h.dread);
}

function entryCues(state: GameState, input: HorrorDirectorInput, emit: Emit): GameState {
  let next = state;
  if (next.act === 1 && !next.seenDialogues.includes('ACT1_CHEN_INTRO')
    && (input.roomId === 'COR-02' || next.discoveredDocuments.includes('DOC-ORDER'))) {
    emit('exit_slam', 'COR-02', 1, [18.9, 1.4, 0]);
    if (next.horror.windowFigureAlpha < 1) emit('glass_figure_loom', 'ISO-06', 1, [0, 1.65, -4.1]);
    next.horror.windowFigureAlpha = 1;
    next.horror.windowFigureClose = true;
    raiseDread(next, 12);
    next = startDialogue(next, 'ACT1_CHEN_INTRO');
  }
  if (input.roomId === 'COR-02' && !next.horror.corridorFlashDone) {
    next.horror.corridorFlashDone = true;
    next.horror.corridorLanternSec = HORROR_TIMING.corridorLanternSec;
    emit('distant_lantern_pass', 'COR-02', 0.86, [16.8, 1.4, 0]);
  }
  if (input.roomId === 'COR-02' && !next.horror.slotNoteSlid && next.act < 3) {
    next.horror.slotNoteSlid = true;
    emit('pipe_triple_knock', 'COR-02', 0.72, [14, 1.4, -2.2]);
    emit('slot_note_slide', 'COR-02', 0.48, [14, 0.04, -2.2]);
  }
  if (input.roomId === 'COR-02' && next.horror.slotNoteSlid && !next.activeDialogueId && !next.seenDialogues.includes('ACT1_SHEN_SLOT')) {
    next = startDialogue(next, 'ACT1_SHEN_SLOT');
  }
  return next;
}

function stepRoomScares(state: GameState, input: HorrorDirectorInput, dt: number, emit: Emit) {
  const h = state.horror;
  // The full duration is the saved, armed edge. A partially spent timer has already sounded.
  const onset = state.elapsedSec - dt;
  if (h.pumpBlackoutSec === HORROR_TIMING.pumpBlackoutSec) {
    const [x, y, z] = state.playerPos;
    const [fx, , fz] = vector(input.playerForward);
    const length = Math.hypot(fx, fz);
    const behind: Point = length > EPS ? [x - 0.8 * fx / length, y, z - 0.8 * fz / length] : [x, y, z + 0.8];
    emit('pump_bulb_pop', 'PWR-03', 1, behind, onset);
    emit('intercom_cough', 'PWR-03', 0.95, behind, onset);
  }
  if (h.dormRattleSec === HORROR_TIMING.dormRattleSec) {
    emit('dorm_door_rattle', 'DOR-04', 1, [14, 1.2, 2.15], onset);
    emit('stalker_footsteps', 'DOR-04', 0.85, [14, 0.08, 1.95], onset);
  }
  for (const timer of ['pumpBlackoutSec', 'dormRattleSec', 'corridorLanternSec'] as const) {
    const left = (h[timer] ?? 0) - dt;
    h[timer] = left > EPS ? left : 0;
  }
}

// Only the narrow mouth of each side room can be seen from the corridor.
function inDoorway(room: RoomId, x: number, z: number): boolean {
  switch (room) {
    case 'CR-01': return x >= 4 && x <= 5 && Math.abs(z) <= 0.8;
    case 'PWR-03': return z >= 2.2 && z <= 3.1 && x >= 7 && x <= 8.6;
    case 'DOR-04': return z >= 2.2 && z <= 3.1 && x >= 13.2 && x <= 14.8;
    case 'ARC-05': return z <= -2.2 && z >= -3.1 && x >= 7 && x <= 8.6;
    case 'DUCT-07': return z <= -2.2 && z >= -3.1 && x >= 13.2 && x <= 14.8;
    default: return false;
  }
}

// Trace the line to someone deeper inside across the actual opening in the wall.
function seesThroughDoor(room: RoomId, from: Point, to: Point): boolean {
  const [x, , z] = from;
  const dx = to[0] - x, dz = to[2] - z;
  if (room === 'CR-01') {
    const t = (5 - x) / dx;
    return t >= 0 && t <= 1 && inDoorway(room, 5, z + t * dz);
  }
  const doorZ = room === 'PWR-03' || room === 'DOR-04' ? 2.2 : -2.2;
  const t = (doorZ - z) / dz;
  return t >= 0 && t <= 1 && inDoorway(room, x + t * dx, doorZ);
}

function moveStalker(state: GameState, targetX: number, targetZ: number, travel: number) {
  const stalker = state.horror.stalker;
  const [x, , z] = stalker.position;
  const dx = targetX - x, dz = targetZ - z;
  const distance = Math.hypot(dx, dz);
  if (distance === 0) return;
  const fraction = Math.min(1, travel / distance);
  stalker.position = [x + dx * fraction, 0, z + dz * fraction];
  stalker.yaw = Math.atan2(dx, dz);
}

function grab(state: GameState, input: HorrorDirectorInput, emit: Emit) {
  const h = state.horror, s = h.stalker;
  h.injuries += 1;
  raiseDread(state, 38);
  h.cmosGlitch = 1;
  emit('stalker_grab_hit', input.roomId, 1, s.position);
  if (h.injuries === 2) {
    state.ending = 'bad_killed_underground';
    state.activeDialogueId = null;
    h.blackoutActive = false;
    h.blackoutRemainingSec = 0;
    s.active = false;
    s.phase = 'dormant';
    s.peekingRoom = null;
    h.escapeAlarmActive = false;
    s.alertReason = '记录仪落到了地上。';
    return;
  }
  const [x, y, z] = state.playerPos;
  const dx = x - s.position[0], dz = z - s.position[2], distance = Math.hypot(dx, dz);
  const forward = vector(input.playerForward);
  const awayX = distance > EPS ? dx / distance : -forward[0];
  const awayZ = distance > EPS ? dz / distance : -forward[2];
  if (input.roomId === 'COR-02') state.playerPos = [clamp(x + awayX * 1.1, 5.35, 18.65), y, clamp(z + awayZ * 1.1, -1.85, 1.85)];
  else if (input.roomId === 'CR-01') state.playerPos = [x - 1.1, y, z];
  else state.playerPos = [x, y, z + Math.sign(z) * 1.1];
  s.phase = 'retreating';
  s.detection = 0;
  s.doorBangTimerSec = 2.6;
  s.alertReason = '他撞上墙，松了手。趁现在离开灯下。';
}

function startCorridorPatrol(state: GameState, emit: Emit) {
  const h = state.horror;
  const final = state.bulkheadChoice === 'SEAL_BOTH';
  h.blackoutRemainingSec = final ? 0 : HORROR_TIMING.patrolDurationSec;
  h.stalker = {
    active: true, phase: 'patrolling', patrolTimerSec: 0, detection: 0, doorBangTimerSec: 0, nextWaveSec: 0,
    peekingRoom: null, position: [WEST, 0, 0], yaw: Math.PI / 2,
    alertReason: final ? '检修板砸在地上。他追出来了。' : '主廊亮起一盏手提灯。',
  };
  h.cmosGlitch = Math.max(h.cmosGlitch, 0.55);
  emit('crowbar_scrape', 'COR-02', 0.9, h.stalker.position);
  emit('stalker_footsteps', 'COR-02', 0.88, h.stalker.position);
}

// In a lit patrol he stops at the mouths of the side rooms and turns his lamp inside.
const patrolStops: { until: number; x: number; room: RoomId | null; yaw: number }[] = [
  { until: 3.5, x: 7.8, room: 'ARC-05', yaw: Math.PI },
  { until: 8, x: 14, room: 'DOR-04', yaw: 0 },
  { until: 10, x: EAST, room: null, yaw: -Math.PI / 2 },
  { until: 13, x: 14, room: 'DUCT-07', yaw: Math.PI },
  { until: HORROR_TIMING.patrolDurationSec, x: 7.8, room: 'PWR-03', yaw: 0 },
];

function sweepDoorways(state: GameState, dt: number, emit: Emit) {
  const s = state.horror.stalker;
  const time = s.patrolTimerSec % HORROR_TIMING.patrolDurationSec;
  const stop = patrolStops.find(stop => time < stop.until)!;
  moveStalker(state, stop.x, 0, 2.65 * dt);
  const arrived = Math.abs(s.position[0] - stop.x) < EPS && Math.abs(s.position[2]) < EPS;
  const peek = arrived ? stop.room : null;
  if (arrived) s.yaw = stop.yaw + 0.24 * Math.sin(time * 2);
  if (peek && peek !== s.peekingRoom) emit('crowbar_scrape', 'COR-02', 0.78, s.position);
  s.peekingRoom = peek;
  s.phase = 'patrolling';
  s.doorBangTimerSec = 0;
  s.alertReason = peek ? '门口的脚步停了，灯照了进来。' : '撬棍沿着主廊刮过来。';
}

function stepPatrol(state: GameState, input: HorrorDirectorInput, dt: number, emit: Emit) {
  const h = state.horror, s = h.stalker;
  const before = s.patrolTimerSec;
  if (s.phase === 'approaching' && before === 0) {
    emit('blackout_start', 'COR-02', 1, [5.8, 2.7, 0], state.elapsedSec - dt);
    emit('glass_figure_loom', 'ISO-06', 1, [0, 1.65, -4.1], state.elapsedSec - dt);
    emit('crowbar_scrape', 'COR-02', 0.9, s.position, state.elapsedSec - dt);
    emit('stalker_footsteps', 'COR-02', 0.82, s.position, state.elapsedSec - dt);
    h.windowFigureAlpha = 1;
    h.windowFigureClose = true;
  }
  const finalPursuit = state.bulkheadChoice === 'SEAL_BOTH';
  const duration = h.blackoutActive ? BLACKOUT_DURATION_SEC : HORROR_TIMING.patrolDurationSec;
  s.patrolTimerSec = finalPursuit ? before + dt : Math.min(duration, before + dt);
  if (!finalPursuit) h.blackoutRemainingSec = duration - s.patrolTimerSec;
  const [px, , pz] = state.playerPos;
  const dx = px - s.position[0], dz = pz - s.position[2], distance = Math.hypot(dx, dz);
  const inLamp = distance < 7.5 && dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw) > distance * 0.78;
  const following = s.phase === 'hunting';
  const lookingInside = following || (s.peekingRoom === input.roomId && inLamp);
  const sightline = input.roomId === 'COR-02' || inDoorway(input.roomId, px, pz)
    || (lookingInside && seesThroughDoor(input.roomId, s.position, state.playerPos));
  const darkCover = input.isCrouching && !input.isSprinting && input.flashlightMode === 'off' && input.roomId !== 'COR-02'
    && (h.blackoutActive || !input.isMoving || !inLamp);
  const inOpen = !input.inHidingSpot && distance < 7.5 && (!input.isCrouching || inLamp);
  const visibleMovement = input.isMoving && !input.isCrouching && distance < 9;
  const exposed = sightline && (input.inHidingSpot && input.flashlightMode === 'off'
    ? following && distance < 4.2
    : !darkCover && (input.flashlightMode === 'white' || input.isSprinting || inOpen || visibleMovement));

  if ((!finalPursuit && h.blackoutRemainingSec < 1.5) || (s.phase === 'retreating' && s.doorBangTimerSec > 0)) {
    s.phase = 'retreating';
    s.peekingRoom = null;
    s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
    s.detection = Math.max(0, s.detection - 45 * dt);
    moveStalker(state, WEST, 0, 2.9 * dt);
  } else {
    s.detection = clamp(s.detection + (exposed ? (input.flashlightMode === 'white' || input.isSprinting ? 52 : 34) : -44) * dt, 0, 100);
    if (exposed && (s.detection >= 55 || (s.phase === 'hunting' && s.detection >= 22))) {
      s.phase = 'hunting';
      s.peekingRoom = null;
      s.alertReason = input.flashlightMode === 'white' ? '他看见了白光。' : input.isSprinting ? '他听见你在跑。' : '提灯停在了你身上。';
      s.doorBangTimerSec = 0;
      moveStalker(state, clamp(px, 5.05, 18.95), clamp(pz, -2.15, 2.15), 3.7 * dt);
      if (Math.hypot(px - s.position[0], pz - s.position[2]) < 1.35) grab(state, input, emit);
    } else if (!h.blackoutActive) {
      sweepDoorways(state, dt, emit);
    } else if (!exposed && crossed(before, s.patrolTimerSec, 11, 7)) {
      s.phase = 'banging_door';
      s.doorBangTimerSec = 1.6;
      s.alertReason = '他在试门，把撬棍拖过门板。';
      emit('door_pounding', 'COR-02', 0.95, s.position);
      emit('crowbar_scrape', 'COR-02', 0.85, s.position);
      raiseDread(state, 8);
    } else if (s.phase === 'banging_door' && s.doorBangTimerSec > 0 && !exposed) {
      s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
    } else {
      s.phase = 'patrolling';
      s.doorBangTimerSec = 0;
      s.alertReason = '提灯沿主廊慢慢扫过去。';
      const span = EAST - WEST;
      const leg = (s.patrolTimerSec * 1.85) % (2 * span);
      moveStalker(state, WEST + Math.min(leg, 2 * span - leg), 0, 2.65 * dt);
      s.yaw = (leg < span ? Math.PI / 2 : -Math.PI / 2) + 0.55 * Math.sin(s.patrolTimerSec * 2);
    }
  }
  if (!s.active) return;
  if (!s.peekingRoom && crossed(before, s.patrolTimerSec, 2.4, 1.2)) emit('stalker_footsteps', 'COR-02', 0.65 + 0.3 * s.detection / 100, s.position);
  if (!h.blackoutActive && crossed(before, s.patrolTimerSec, 3.2, 0.6)) h.cmosGlitch = Math.max(h.cmosGlitch, 0.42);
  if (!finalPursuit && h.blackoutRemainingSec <= EPS) {
    h.blackoutRemainingSec = 0;
    s.active = false;
    s.phase = 'dormant';
    s.detection = 0;
    s.doorBangTimerSec = 0;
    s.peekingRoom = null;
    s.nextWaveSec = h.blackoutActive ? HORROR_TIMING.firstPatrolDelaySec : HORROR_TIMING.patrolCooldownSec;
    s.alertReason = '北阁的踏板合上了。';
    if (h.blackoutActive) {
      h.blackoutActive = false;
      h.act3Survived = true;
      state.act = 4;
      state.zones = { ...state.zones, ZONE_CORRIDOR: true };
      if (state.activeDialogueId === 'ACT3_CHEN_UNMASKED') state.activeDialogueId = null;
      emit('blackout_end', 'COR-02', 0.8, [WEST, 2.7, 0]);
    }
  }
}

function stepAtmosphere(state: GameState, input: HorrorDirectorInput, dt: number, emit: Emit) {
  const h = state.horror;
  const before = state.elapsedSec - dt;
  const noise = input.isSprinting ? 86 : input.isMoving ? (input.isCrouching ? 31 : 53) : 22;
  h.noiseDb += (noise - h.noiseDb) * (1 - Math.exp(-dt * 3));
  const pressure = h.blackoutActive || h.escapeAlarmActive ? 43 : h.stalker.active ? 34 : state.act >= 2 ? 13 : 4;
  const target = pressure + h.injuries * 16 + h.stalker.detection * 0.32 + (input.isSprinting ? 7 : 0);
  h.dread += (target - h.dread) * (1 - Math.exp(-dt * 0.2));
  h.peakDread = Math.max(h.peakDread, h.dread);
  h.cmosGlitch = Math.max(0, h.cmosGlitch - dt * 0.62);
  h.windowFigureAlpha = Math.max(0, h.windowFigureAlpha - dt * 0.8);
  h.windowFigureClose = h.windowFigureAlpha > 0;
  // During the patrol Chen and his lamp are physically in the corridor.
  if (h.stalker.active) return;
  if (state.bulkheadChoice === 'none' && input.lookingAtObservationGlass && (input.roomId === 'CR-01' || input.roomId === 'ISO-06')
    && crossed(before, state.elapsedSec, 79, 3)) {
    h.windowFigureAlpha = 1;
    h.windowFigureClose = true;
    emit('glass_figure_loom', 'ISO-06', 0.88, [0, 1.65, -4.1]);
    raiseDread(state, 9);
  }
  if (state.bulkheadChoice === 'none' && input.roomId === 'CR-01' && crossed(before, state.elapsedSec, 71, 9)) {
    h.cmosGlitch = 0.7;
    emit('cctv_figure_flash', 'CR-01', 0.7, [0, 1.2, -3]);
  }
  if (state.act < 3 && state.bulkheadChoice === 'none' && crossed(before, state.elapsedSec, 149, 18)) {
    emit('intercom_cough', 'CR-01', 0.45, [4, 2.4, 0]);
  }
  if (state.bulkheadChoice === 'none' && crossed(before, state.elapsedSec, 173, 24)) {
    emit('pipe_triple_knock', 'DUCT-07', 0.48, [14, 1.2, -3]);
  }
}

export function stepHorrorDirector(state: GameState, input: HorrorDirectorInput, dt: number): HorrorDirectorResult {
  const events: HorrorEvent[] = [];
  if (!Number.isFinite(dt) || dt <= 0 || state.ending !== 'none' || state.elapsedSec + dt > Number.MAX_SAFE_INTEGER / 1000) return { state, events };
  const pose = vector(input.playerPos);
  if (!pose.every(Number.isFinite) || !vector(input.playerForward).every(Number.isFinite)) return { state, events };
  // Only these private copies are integrated in place. Event positions own a snapshot too.
  let next: GameState = {
    ...state, currentRoom: input.roomId, flashlightMode: input.flashlightMode,
    horror: { ...state.horror, stalker: { ...state.horror.stalker, position: [...state.horror.stalker.position] } },
  };
  const emit: Emit = (type, roomId, intensity, position, time) => {
    const timestampMs = Math.round((time ?? next.elapsedSec) * 1000);
    events.push({ id: type + '-' + timestampMs, type, roomId, intensity, timestampMs, ...(position && { position: [...position] as Point }) });
  };
  let firstSample = true;
  let remaining = dt;
  while (remaining > 0 && next.ending === 'none') {
    const h = next.horror, s = h.stalker;
    const overloaded = isPowerOverloaded(next.zones);
    const final = next.bulkheadChoice === 'SEAL_BOTH';
    const waiting = h.act3Survived && !h.blackoutActive && !s.active && (next.bulkheadChoice === 'none' || (final && h.escapeAlarmActive));
    const waveDelay = s.nextWaveSec ?? (final ? HORROR_TIMING.finalChaseDelaySec : HORROR_TIMING.firstPatrolDelaySec);
    const rate = !final && input.isSprinting ? 2 : 1;
    if (waiting && waveDelay <= EPS) {
      startCorridorPatrol(next, emit);
      continue;
    }
    // The encounter clock starts at the lever, then restarts when Chen enters nine seconds later.
    const alarmAge = s.patrolTimerSec + (final && s.active ? HORROR_TIMING.finalChaseDelaySec : 0);
    let step = s.active || firstSample ? Math.min(remaining, 0.125) : remaining;
    if (s.active && !final) step = Math.min(step, h.blackoutRemainingSec);
    if (waiting) step = Math.min(step, waveDelay / rate);
    if (overloaded) step = Math.min(step, OVERLOAD_TRIP_SEC - h.overloadTimerSec);
    if (h.escapeAlarmActive) step = Math.min(step, untilNextBeat(alarmAge, SIREN_PERIOD), untilNextBeat(alarmAge, POUND_PERIOD));
    const stunned = s.phase === 'retreating' && s.doorBangTimerSec > 2;
    if (!stunned) next.playerPos = [...pose];
    next.elapsedSec += step;
    stepRoomScares(next, input, step, emit);
    stepAtmosphere(next, input, step, emit);
    if (firstSample) {
      next = entryCues(next, input, emit);
      firstSample = false;
    }
    if (h.escapeAlarmActive) {
      if (crossed(alarmAge, alarmAge + step, SIREN_PERIOD, 0)) emit('alarm_siren', 'COR-02', 1, [18.9, 2.5, 0]);
      if (crossed(alarmAge, alarmAge + step, POUND_PERIOD, 0)) emit('door_pounding', 'DUCT-07', 0.96, [10.1, 1.15, -10]);
      if (!s.active) s.patrolTimerSec += step;
    }
    if (s.active) stepPatrol(next, input, step, emit);
    if (waiting) {
      s.nextWaveSec = Math.max(0, waveDelay - step * rate);
      if (s.nextWaveSec <= EPS) startCorridorPatrol(next, emit);
    }
    if (overloaded) {
      h.overloadTimerSec += step;
      if (h.overloadTimerSec >= OVERLOAD_TRIP_SEC - EPS) {
        next.zones = { ZONE_CORRIDOR: next.zones.ZONE_CORRIDOR, ZONE_DORM_ARC: false, ZONE_ISO: false, ZONE_EXIT_VALVE: false };
        h.overloadTimerSec = 0;
        h.cmosGlitch = 1;
        raiseDread(next, 25);
        emit('blackout_start', 'PWR-03', 0.92, [9, 1.2, 6]);
      }
    }
    h.heartbeatIntensity = clamp(h.dread / 100 + h.injuries * 0.08, 0, 1);
    remaining -= step;
  }
  next = advanceStoryAct(next);
  if (next.horror.act3Survived && input.roomId === 'DUCT-07' && !next.activeDialogueId && !next.seenDialogues.includes('ACT3_SHEN_HANDSET')) {
    next = startDialogue(next, 'ACT3_SHEN_HANDSET');
  }
  return { state: next, events };
}
