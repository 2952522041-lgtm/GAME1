import type { FlashlightMode, GameState, HorrorEvent, RoomId, StalkerState } from '../types';
import { advanceStoryAct, BLACKOUT_DURATION_SEC, HORROR_TIMING, isPowerOverloaded, OVERLOAD_TRIP_SEC, startDialogue } from './storyEngine';
import { canTriggerShenPipeDistraction, getShenPipeDistraction, getTrustGameplayModifiers, getTrustPatrolClockRate } from './trustEffects';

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
  holdingBreath?: boolean;
  breathGasp?: boolean;
  sightBlocked?: (from: Point, to: Point) => boolean;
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

type SearchRoom = Exclude<RoomId, 'COR-02' | 'ISO-06'>;
type FloorPoint = readonly [number, number];
interface SearchRoute {
  door: FloorPoint;
  inside: FloorPoint;
  yaw: number;
  approach: string;
}
// Through the centre of each 1.6 m opening. Each straight aisle leaves room for
// both shoulders before the pump skid, bunk/table, archive desk or duct fittings.
export const SEARCH_ROUTES: Record<SearchRoom, SearchRoute> = {
  'CR-01':   { door: [5, 0],      inside: [2.65, 0],   yaw: -Math.PI / 2, approach: '脚步转向总控室，停在桌前的门道上。' },
  'PWR-03':  { door: [7.8, 2.2],  inside: [7.8, 4.4],  yaw: 0,            approach: '撬棍磕了一下泵房的门框。' },
  'DOR-04':  { door: [14, 2.2],   inside: [14, 4.45],  yaw: 0,            approach: '他放轻脚步，朝宿舍门口过来了。' },
  'ARC-05':  { door: [7.8, -2.2], inside: [7.8, -4.3], yaw: Math.PI,      approach: '提灯压低了，门缝里的光转向档案室。' },
  'DUCT-07': { door: [14, -2.2],  inside: [14, -4.0],  yaw: Math.PI,      approach: '暗道口传来鞋底擦过水泥的声音。' },
};
const searchRooms = Object.keys(SEARCH_ROUTES) as SearchRoom[];
const SWEEP = '提灯的光柱扫进了屋里，先别出声。';
const BACK_OUT = '鞋跟擦过门槛，他正往主廊退。';
const PIPE_TURN = '暗道管子突然急敲三下，他扭头朝东边去了。';
const HATCH_CLOSED = '北阁的踏板合上了。';
const SWEEP_SEC = 2.9;
const RETURN_SPEED = 3.3;
export const HELD_BREATH_DB = 18;
export const WORK_LAMP_HALF_ANGLE = 0.30;

function isSearchRoom(room: RoomId): room is SearchRoom {
  return room !== 'COR-02' && room !== 'ISO-06';
}

function floorRoom(x: number, z: number): RoomId {
  if (x < 5) return 'CR-01';
  if (z > 2.2) return x < 12 ? 'PWR-03' : 'DOR-04';
  if (z < -2.2) return x < 12 ? 'ARC-05' : 'DUCT-07';
  return 'COR-02';
}

// V2 persists the announced destination, the actor pose and the stop timer.
// Decode that same target after a reload, including during a blackout when
// peekingRoom must be null. No second save slot or new required fields.
export function getInvestigationRoom(s: StalkerState): SearchRoom | null {
  if (!s.active || s.phase !== 'patrolling') return null;
  if (s.investigateRoom !== undefined) return s.investigateRoom;
  if (s.alertReason === SWEEP) {
    const room = floorRoom(s.position[0], s.position[2]);
    return isSearchRoom(room) ? room : null;
  }
  return searchRooms.find(room => SEARCH_ROUTES[room].approach === s.alertReason) ?? null;
}

function copyStalker(s: StalkerState, elapsedSec: number): StalkerState {
  const copy: StalkerState = { ...s, position: [...s.position] };
  if (!s.active) return copy;
  const room = getInvestigationRoom(s);
  let phase = s.investigationPhase;
  if (phase === undefined) {
    if (s.alertReason === PIPE_TURN) phase = 'diverted';
    else if (s.alertReason === BACK_OUT) phase = 'back_out';
    else if (room) phase = s.alertReason === SWEEP ? 'sweep' : 'approach';
    else phase = null;
  }
  const spentWave = s.distractedWaveMs ?? ((s.nextWaveSec ?? 0) > 0 ? Math.round((elapsedSec - s.patrolTimerSec) * 1000) : null);
  // The V2 validator enumerates an exact schema. Keep the typed intent on the
  // live copy only. Its durable equivalents above survive even an old reader.
  Object.defineProperties(copy, {
    investigateRoom: { value: room, writable: true, enumerable: false },
    investigationPhase: { value: phase, writable: true, enumerable: false },
    distractedWaveMs: { value: spentWave, writable: true, enumerable: false },
  });
  return copy;
}

// The hall centreline is clear of the pipe chase at (11.48, 1.61). All turns
// happen on that line, including a change of target halfway across a threshold.
export function nextPatrolWaypoint(x: number, z: number, tx: number, tz: number): FloorPoint {
  if (Math.abs(x - tx) > EPS) {
    if (Math.abs(z) > 2.2 + EPS) return [x, Math.sign(z) * 2.2];
    if (Math.abs(z) > EPS) return [x, 0];
    if ((x < 5 - EPS && tx > 5) || (x > 5 + EPS && tx < 5)) return [5, 0];
    return [tx, 0];
  }
  if (Math.abs(z) > 2.2 + EPS && Math.sign(z) * tz < 2.2) return [tx, Math.sign(z) * 2.2];
  if (Math.abs(tz) > 2.2 && Math.sign(tz) * z < 2.2 - EPS) return [tx, Math.sign(tz) * 2.2];
  return [tx, tz];
}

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
  if (!isSearchRoom(room)) return false;
  const [doorX, doorZ] = SEARCH_ROUTES[room].door;
  if (room === 'CR-01') return x >= 4 && x <= doorX && Math.abs(z) <= 0.8;
  return Math.abs(x - doorX) <= 0.8 && Math.abs(z - doorZ) <= 0.9;
}

// Trace the line to someone deeper inside across the actual opening in the wall.
function seesThroughDoor(room: RoomId, from: Point, to: Point): boolean {
  if (!isSearchRoom(room)) return false;
  const [x, , z] = from;
  const dx = to[0] - x, dz = to[2] - z;
  if (room === 'CR-01') {
    const t = (5 - x) / dx;
    return t >= 0 && t <= 1 && inDoorway(room, 5, z + t * dz);
  }
  const [, doorZ] = SEARCH_ROUTES[room].door;
  const t = (doorZ - z) / dz;
  return t >= 0 && t <= 1 && inDoorway(room, x + t * dx, doorZ);
}

function playerSearchCue(input: HorrorDirectorInput, pose: Point): SearchRoom | null {
  const [x, , z] = pose;
  if (isSearchRoom(input.roomId)) {
    return input.isSprinting || (input.flashlightMode === 'white' && inDoorway(input.roomId, x, z)) ? input.roomId : null;
  }
  if (input.roomId !== 'COR-02' || input.flashlightMode !== 'white') return null;
  const [fx, , fz] = vector(input.playerForward);
  return searchRooms.find(room => {
    const { door, yaw } = SEARCH_ROUTES[room];
    return Math.hypot(x - door[0], z - door[1]) < 1.05 && fx * Math.sin(yaw) + fz * Math.cos(yaw) > 0.65;
  }) ?? null;
}

function moveStalker(s: StalkerState, targetX: number, targetZ: number, travel: number): boolean {
  let [x, , z] = s.position;
  while (travel > EPS) {
    const [wx, wz] = nextPatrolWaypoint(x, z, targetX, targetZ);
    const dx = wx - x, dz = wz - z, distance = Math.hypot(dx, dz);
    if (distance <= EPS) break;
    s.yaw = Math.atan2(dx, dz);
    if (travel < distance) {
      s.position = [x + dx * travel / distance, 0, z + dz * travel / distance];
      return false;
    }
    x = wx; z = wz;
    s.position = [x, 0, z];
    travel -= distance;
  }
  return Math.hypot(x - targetX, z - targetZ) <= EPS;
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
  let pushed: Point;
  if (input.roomId === 'COR-02') pushed = [clamp(x + awayX * 1.1, 5.35, 18.65), y, clamp(z + awayZ * 1.1, -1.85, 1.85)];
  else if (input.roomId === 'CR-01') pushed = [x - 1.1, y, z];
  else pushed = [x, y, z + Math.sign(z) * 1.1];
  if (!input.sightBlocked?.(state.playerPos, pushed)) state.playerPos = pushed;
  s.phase = 'retreating';
  s.detection = 0;
  s.doorBangTimerSec = 2.6;
  s.alertReason = '他撞上墙，松了手。趁现在离开灯下。';
}

function startCorridorPatrol(state: GameState, emit: Emit) {
  const h = state.horror;
  const final = state.bulkheadChoice === 'SEAL_BOTH';
  h.blackoutRemainingSec = final ? 0 : HORROR_TIMING.patrolDurationSec;
  h.stalker = copyStalker({
    active: true, phase: 'patrolling', patrolTimerSec: 0, detection: 0, doorBangTimerSec: 0, nextWaveSec: 0,
    peekingRoom: null, position: [WEST, 0, 0], yaw: Math.PI / 2,
    alertReason: final ? '检修板砸在地上。他追出来了。' : '主廊亮起一盏手提灯。',
  }, state.elapsedSec);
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

function startInvestigation(s: StalkerState, room: SearchRoom, emit: Emit) {
  s.phase = 'patrolling';
  s.investigateRoom = room;
  s.investigationPhase = 'approach';
  s.peekingRoom = null;
  s.alertReason = SEARCH_ROUTES[room].approach;
  s.doorBangTimerSec = 0.8;
  emit('crowbar_scrape', floorRoom(s.position[0], s.position[2]), 0.65, s.position);
}

function investigate(s: StalkerState, room: SearchRoom, dt: number, emit: Emit) {
  const route = SEARCH_ROUTES[room];
  if (s.investigationPhase === 'sweep') {
    s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
    s.yaw = route.yaw + 0.70 * Math.cos(Math.PI * s.doorBangTimerSec / SWEEP_SEC);
    if (s.doorBangTimerSec <= EPS) {
      s.investigateRoom = null;
      s.investigationPhase = 'back_out';
      s.alertReason = BACK_OUT;
    }
    return;
  }
  if (s.doorBangTimerSec > EPS) {
    s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
    s.yaw = Math.atan2(route.inside[0] - s.position[0], route.inside[1] - s.position[2]);
    return;
  }
  if (moveStalker(s, ...route.inside, 2.25 * dt)) {
    s.investigationPhase = 'sweep';
    s.alertReason = SWEEP;
    s.doorBangTimerSec = SWEEP_SEC;
    s.yaw = route.yaw - 0.70;
    emit('stalker_footsteps', room, 0.72, s.position);
  }
}

// Some rounds are just doorway checks. The saved station clock fixes which
// opening receives a longer search, independently of where the player hides.
const quietRounds: readonly (SearchRoom | null)[] = [null, null, 'DOR-04', 'PWR-03', 'CR-01', 'ARC-05'];
function sweepDoorways(state: GameState, dt: number, emit: Emit) {
  const s = state.horror.stalker;
  const time = s.patrolTimerSec % HORROR_TIMING.patrolDurationSec;
  const stop = patrolStops.find(stop => time < stop.until)!;
  const waveStart = Math.round((state.elapsedSec - s.patrolTimerSec) * 1000) / 1000;
  const cycleSec = HORROR_TIMING.patrolDurationSec + HORROR_TIMING.patrolCooldownSec;
  const quietRoom = state.bulkheadChoice === 'none' ? quietRounds[Math.floor(waveStart / cycleSec) % quietRounds.length] : null;
  const firstRoom = time < patrolStops[0].until && (quietRoom === 'CR-01' || quietRoom === 'PWR-03') ? quietRoom : null;
  const stopX = firstRoom ? Math.max(WEST, SEARCH_ROUTES[firstRoom].door[0]) : stop.x;
  const arrived = moveStalker(s, stopX, 0, 2.65 * dt);
  const peek = arrived ? firstRoom ?? stop.room : null;
  if (peek && peek === quietRoom && time < 8 && peek !== s.peekingRoom) {
    startInvestigation(s, peek, emit);
    return;
  }
  if (arrived) s.yaw = stop.yaw + 0.24 * Math.sin(time * 2);
  if (peek && peek !== s.peekingRoom) emit('crowbar_scrape', 'COR-02', 0.78, s.position);
  s.peekingRoom = peek;
  s.phase = 'patrolling';
  s.doorBangTimerSec = 0;
  s.alertReason = peek ? '门口的脚步停了，灯照了进来。' : '撬棍沿着主廊刮过来。';
}

function chase(s: StalkerState, state: GameState, input: HorrorDirectorInput, dt: number) {
  const [x, , z] = state.playerPos;
  if (isSearchRoom(input.roomId)) {
    const { door, inside } = SEARCH_ROUTES[input.roomId];
    // Follow the lamp into the aisle, stopping short of furniture and cover.
    const tx = input.roomId === 'CR-01' ? clamp(x, inside[0], door[0]) : door[0];
    const tz = clamp(z, Math.min(door[1], inside[1]), Math.max(door[1], inside[1]));
    if (moveStalker(s, tx, tz, 3.7 * dt)) s.yaw = Math.atan2(x - tx, z - tz);
  } else {
    const tx = clamp(x, 5.38, 18.48);
    const south = tx > 10.8 && tx < 12.16 ? 0.78 : 1.80;
    moveStalker(s, tx, clamp(z, -1.80, south), 3.7 * dt);
  }
}

function tryPipeDistraction(state: GameState, emit: Emit): boolean {
  const s = state.horror.stalker;
  // The knock arms the upcoming cooldown early. A fresh wave starts with zero,
  // so the V2 clock also remembers a spent knock across a mid-wave save/load.
  if (!canTriggerShenPipeDistraction(state, s.distractedWaveMs)) return false;
  const help = getShenPipeDistraction(state, s.distractedWaveMs)!;
  s.distractedWaveMs = help.waveStartMs;
  s.investigationPhase = 'diverted';
  s.investigateRoom = null;
  s.nextWaveSec = state.horror.blackoutActive ? HORROR_TIMING.firstPatrolDelaySec : HORROR_TIMING.patrolCooldownSec;
  s.detection = help.detectionAfter;
  s.phase = 'patrolling';
  s.peekingRoom = null;
  s.doorBangTimerSec = help.durationSec;
  s.alertReason = PIPE_TURN;
  emit('pipe_triple_knock', help.targetRoomId, 0.95, [help.targetPosition[0], 2.43, -2.6]);
  return true;
}

function stepDiversion(s: StalkerState, dt: number) {
  const [x, z] = SEARCH_ROUTES['DUCT-07'].door;
  if (moveStalker(s, x, z + 0.6, 3.8 * dt)) s.yaw = Math.PI;
  s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
  if (s.doorBangTimerSec <= EPS) {
    s.investigationPhase = null;
    s.alertReason = '敲击停了。他还在听。';
  }
}

function updateDetection(state: GameState, input: HorrorDirectorInput, actorRoom: RoomId, hiddenDark: boolean, dt: number) {
  const h = state.horror, s = h.stalker;
  const [px, , pz] = state.playerPos;
  const dx = px - s.position[0], dz = pz - s.position[2], distance = Math.hypot(dx, dz);
  const searching = s.investigateRoom;
  const following = s.phase === 'hunting';
  const cone = searching || actorRoom !== 'COR-02' ? Math.cos(WORK_LAMP_HALF_ANGLE) : 0.78;
  const inLamp = distance < 7.5 && dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw) > distance * cone;
  const lookingInside = following || ((s.peekingRoom === input.roomId || searching === input.roomId) && inLamp);
  let sightline = false;
  if (actorRoom === input.roomId) {
    sightline = actorRoom === 'COR-02' || inLamp || following || distance < 1.35;
  } else if (actorRoom === 'COR-02') {
    sightline = (lookingInside || inDoorway(input.roomId, px, pz)) && seesThroughDoor(input.roomId, s.position, state.playerPos);
  } else if (input.roomId === 'COR-02') {
    sightline = seesThroughDoor(actorRoom, s.position, state.playerPos);
  }
  if (sightline && input.sightBlocked?.(s.position, state.playerPos)) sightline = false;
  const darkCover = input.isCrouching && !input.isSprinting && input.flashlightMode === 'off' && input.roomId !== 'COR-02'
    && (h.blackoutActive || !input.isMoving || !inLamp);
  const inOpen = !input.inHidingSpot && distance < 7.5 && (!input.isCrouching || inLamp);
  const visibleMovement = input.isMoving && !input.isCrouching && distance < 9;
  const gasp = input.inHidingSpot && input.breathGasp && distance <= 5.5
    && (actorRoom === input.roomId || (actorRoom === 'COR-02' && seesThroughDoor(input.roomId, s.position, state.playerPos)));
  const held = hiddenDark && input.holdingBreath && !input.breathGasp;
  const exposed = sightline && (hiddenDark ? following && distance < 4.2
    : !darkCover && (input.flashlightMode === 'white' || input.isSprinting || inOpen || visibleMovement));
  if (exposed) {
    const gain = input.flashlightMode === 'white' || input.isSprinting ? 52 : 34;
    s.detection = Math.min(100, s.detection + gain * getTrustGameplayModifiers(state).detectionMultiplier * (held ? 0.22 : 1) * dt);
  } else if (gasp) {
    s.detection = Math.min(100, s.detection + 28 * dt);
  } else if (hiddenDark && !held && searching === actorRoom && actorRoom === input.roomId && distance < 5.5) {
    // Breathing may draw his ear. A quiet hiding spot alone never starts a hunt.
    s.detection = s.detection > 24 ? Math.max(24, s.detection - 44 * dt) : Math.min(24, s.detection + 4 * dt);
  } else {
    s.detection = Math.max(0, s.detection - (held ? 68 : 44) * dt);
  }
  return { exposed, heardGaspBesideHim: gasp && sightline && distance < 1.9 };
}

function followPatrol(state: GameState, input: HorrorDirectorInput, dt: number, before: number, emit: Emit) {
  const h = state.horror, s = h.stalker;
  if (s.investigationPhase === 'diverted' || tryPipeDistraction(state, emit)) {
    stepDiversion(s, dt);
    return;
  }
  const [px, , pz] = state.playerPos;
  const actorRoom = floorRoom(s.position[0], s.position[2]);
  const hiddenDark = input.inHidingSpot && input.flashlightMode === 'off';
  const following = s.phase === 'hunting';
  const previousDetection = s.detection;
  const { exposed, heardGaspBesideHim } = updateDetection(state, input, actorRoom, hiddenDark, dt);
  if (previousDetection < 45 && s.detection >= 45 && tryPipeDistraction(state, emit)) {
    stepDiversion(s, dt);
    return;
  }
  if ((exposed || heardGaspBesideHim)
    && (s.detection >= 55 || (following && s.detection >= 22))) {
    s.phase = 'hunting';
    s.investigateRoom = null;
    s.investigationPhase = null;
    s.peekingRoom = null;
    s.alertReason = heardGaspBesideHim ? '他听见了那口吸气声。' : input.flashlightMode === 'white' ? '他看见了白光。' : input.isSprinting ? '他听见你在跑。' : '提灯停在了你身上。';
    s.doorBangTimerSec = 0;
    chase(s, state, input, dt);
    if (following && Math.hypot(px - s.position[0], pz - s.position[2]) < 1.35) grab(state, input, emit);
    return;
  }
  const cue = state.bulkheadChoice === 'none' && !hiddenDark ? playerSearchCue(input, state.playerPos) : null;
  const searching = s.investigateRoom;
  if (searching) {
    if (cue && cue !== searching) startInvestigation(s, cue, emit);
    else investigate(s, searching, dt, emit);
    return;
  }
  if (s.investigationPhase === 'back_out' || actorRoom !== 'COR-02') {
    s.phase = 'patrolling';
    s.peekingRoom = null;
    s.alertReason = BACK_OUT;
    s.investigationPhase = 'back_out';
    const tx = Math.max(WEST, s.position[0]);
    if (moveStalker(s, tx, 0, 2.6 * dt)) {
      s.alertReason = '脚步回到了主廊。';
      s.investigationPhase = null;
    }
    return;
  }
  if (cue) {
    startInvestigation(s, cue, emit);
  } else if (!h.blackoutActive) {
    sweepDoorways(state, dt, emit);
  } else if (!exposed && crossed(before, s.patrolTimerSec, 11, 7)) {
    s.phase = 'banging_door';
    s.peekingRoom = null;
    s.doorBangTimerSec = 1.6;
    s.alertReason = '他在试门，把撬棍拖过门板。';
    emit('door_pounding', 'COR-02', 0.95, s.position);
    emit('crowbar_scrape', 'COR-02', 0.85, s.position);
    raiseDread(state, 8);
  } else if (s.phase === 'banging_door' && s.doorBangTimerSec > 0 && !exposed) {
    s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
  } else {
    s.phase = 'patrolling';
    s.peekingRoom = null;
    s.doorBangTimerSec = 0;
    s.alertReason = '提灯沿主廊慢慢扫过去。';
    const span = EAST - WEST;
    const leg = (s.patrolTimerSec * 1.85) % (2 * span);
    moveStalker(s, WEST + Math.min(leg, 2 * span - leg), 0, 2.65 * dt);
    s.yaw = (leg < span ? Math.PI / 2 : -Math.PI / 2) + 0.55 * Math.sin(s.patrolTimerSec * 2);
  }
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
  const returnDistance = Math.abs(s.position[0] - WEST) + Math.abs(s.position[2]);
  const returning = !finalPursuit && h.blackoutRemainingSec <= Math.max(1.5, returnDistance / RETURN_SPEED + 0.25);
  if (returning || (s.phase === 'retreating' && s.doorBangTimerSec > 0)) {
    if (s.phase !== 'retreating') s.doorBangTimerSec = 0;
    s.phase = 'retreating';
    s.investigateRoom = null;
    s.investigationPhase = null;
    s.peekingRoom = null;
    s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
    s.detection = Math.max(0, s.detection - 45 * dt);
    if (returning) s.alertReason = '脚步往回收了，北阁的梯子响了一声。';
    moveStalker(s, WEST, 0, RETURN_SPEED * dt);
  } else {
    followPatrol(state, input, dt, before, emit);
  }
  if (!s.active) return;
  if (!s.peekingRoom && s.investigationPhase !== 'sweep' && crossed(before, s.patrolTimerSec, 2.4, 1.2)) {
    emit('stalker_footsteps', floorRoom(s.position[0], s.position[2]), 0.65 + 0.3 * s.detection / 100, s.position);
  }
  if (!h.blackoutActive && crossed(before, s.patrolTimerSec, 3.2, 0.6)) h.cmosGlitch = Math.max(h.cmosGlitch, 0.42);
  if (!finalPursuit && h.blackoutRemainingSec <= EPS) {
    h.blackoutRemainingSec = 0;
    s.active = false;
    s.phase = 'dormant';
    s.detection = 0;
    s.doorBangTimerSec = 0;
    s.peekingRoom = null;
    s.nextWaveSec = h.blackoutActive ? HORROR_TIMING.firstPatrolDelaySec : HORROR_TIMING.patrolCooldownSec;
    s.alertReason = HATCH_CLOSED;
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
  const gasp = input.inHidingSpot && input.breathGasp;
  const quiet = input.inHidingSpot && input.holdingBreath;
  const noise = gasp ? 64 : quiet ? HELD_BREATH_DB : input.isSprinting ? 86 : input.isMoving ? (input.isCrouching ? 31 : 53) : 22;
  // V2 records the 20 dB floor of the mic. The live breath channel can go quieter.
  h.noiseDb = gasp ? 64 : Math.max(20, h.noiseDb + (noise - h.noiseDb) * (1 - Math.exp(-dt * 3)));
  const pressure = h.blackoutActive || h.escapeAlarmActive ? 43 : h.stalker.active ? 34 : state.act >= 2 ? 13 : 4;
  const target = pressure + h.injuries * 16 + h.stalker.detection * 0.32 + (input.isSprinting ? 7 : 0);
  const rise = target > h.dread ? getTrustGameplayModifiers(state).ambientDreadMultiplier : 1;
  h.dread += (target - h.dread) * (1 - Math.exp(-dt * 0.2 * rise));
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
    horror: { ...state.horror, stalker: copyStalker(state.horror.stalker, state.elapsedSec) },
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
    const patrolClockRate = getTrustPatrolClockRate(next);
    const rate = patrolClockRate * (!final && input.isSprinting ? 2 : 1);
    let waveDelay = s.nextWaveSec ?? (final ? HORROR_TIMING.finalChaseDelaySec : HORROR_TIMING.firstPatrolDelaySec);
    // Lifting the steel stash before his first round is audible upstairs. Even a
    // complacent Chen checks on the ordinary schedule once that plate has fallen.
    if (waiting && !final && next.secretStashOpened && s.patrolTimerSec === BLACKOUT_DURATION_SEC && s.alertReason === HATCH_CLOSED) {
      waveDelay = Math.min(waveDelay, HORROR_TIMING.firstPatrolDelaySec * patrolClockRate);
      s.alertReason = '暗格钢板磕了一声。北阁有人挪了步。';
      emit('stalker_footsteps', 'COR-02', 0.5, [WEST, 2.7, 0]);
    }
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
        const patrol = h.stalker;
        if (patrol.active && !final && patrol.phase !== 'retreating' && patrol.investigationPhase !== 'diverted') {
          startInvestigation(patrol, 'PWR-03', emit);
        }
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
