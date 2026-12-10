import type { FlashlightMode, GameState, HorrorEvent, RoomId } from '../types';
import { advanceStoryAct, BLACKOUT_DURATION_SEC, isPowerOverloaded, OVERLOAD_TRIP_SEC, startDialogue } from './storyEngine';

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
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));
const vector = (p: VectorInput): Point => 'x' in p ? [p.x, p.y, p.z] : [...p];

// All clocks belong to the save. A crossing fires once, even at a frame boundary.
function crossed(from: number, to: number, period: number, first: number): boolean {
  return Math.floor((from - first + EPS) / period) < Math.floor((to - first + EPS) / period);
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
    raiseDread(next, 12);
    next = startDialogue(next, 'ACT1_CHEN_INTRO');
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
  s.patrolTimerSec = Math.min(BLACKOUT_DURATION_SEC, before + dt);
  h.blackoutRemainingSec = Math.max(0, BLACKOUT_DURATION_SEC - s.patrolTimerSec);
  const [px, , pz] = state.playerPos;
  const dx = px - s.position[0], dz = pz - s.position[2], distance = Math.hypot(dx, dz);
  const sightline = input.roomId === 'COR-02' || inDoorway(input.roomId, px, pz);
  const darkCover = input.isCrouching && !input.isSprinting && input.flashlightMode === 'off'
    && (input.inHidingSpot || input.roomId !== 'COR-02');
  const inLamp = distance < 7.5 && dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw) > distance * 0.78;
  const inOpen = !input.inHidingSpot && distance < 7.5 && (!input.isCrouching || inLamp);
  const exposed = sightline && !darkCover && (input.flashlightMode === 'white' || input.isSprinting || inOpen);

  if (h.blackoutRemainingSec < 1.5 || (s.phase === 'retreating' && s.doorBangTimerSec > 0)) {
    s.phase = 'retreating';
    s.doorBangTimerSec = Math.max(0, s.doorBangTimerSec - dt);
    s.detection = Math.max(0, s.detection - 45 * dt);
    moveStalker(state, WEST, 0, 2.9 * dt);
  } else {
    s.detection = clamp(s.detection + (exposed ? (input.flashlightMode === 'white' || input.isSprinting ? 52 : 34) : -44) * dt, 0, 100);
    if (exposed && (s.detection >= 55 || (s.phase === 'hunting' && s.detection >= 22))) {
      s.phase = 'hunting';
      s.alertReason = input.flashlightMode === 'white' ? '他看见了白光。' : input.isSprinting ? '他听见你在跑。' : '提灯停在了你身上。';
      s.doorBangTimerSec = 0;
      moveStalker(state, clamp(px, 5.05, 18.95), clamp(pz, -2.15, 2.15), 3.7 * dt);
      if (Math.hypot(px - s.position[0], pz - s.position[2]) < 1.35) grab(state, input, emit);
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
  if (crossed(before, s.patrolTimerSec, 2.4, 1.2)) emit('stalker_footsteps', 'COR-02', 0.65 + 0.3 * s.detection / 100, s.position);
  if (h.blackoutRemainingSec <= EPS) {
    h.blackoutActive = false;
    h.blackoutRemainingSec = 0;
    h.act3Survived = true;
    s.active = false;
    s.phase = 'dormant';
    s.detection = 0;
    s.doorBangTimerSec = 0;
    s.alertReason = '北阁的踏板合上了。';
    state.zones = { ...state.zones, ZONE_CORRIDOR: true };
    if (state.activeDialogueId === 'ACT3_CHEN_UNMASKED') state.activeDialogueId = null;
    emit('blackout_end', 'COR-02', 0.8, [WEST, 2.7, 0]);
  }
}

function stepAtmosphere(state: GameState, input: HorrorDirectorInput, dt: number, emit: Emit) {
  const h = state.horror;
  const before = state.elapsedSec - dt;
  const noise = input.isSprinting ? 86 : input.isMoving ? (input.isCrouching ? 31 : 53) : 22;
  h.noiseDb += (noise - h.noiseDb) * (1 - Math.exp(-dt * 3));
  const target = (h.blackoutActive ? 43 : state.act >= 2 ? 13 : 4) + h.injuries * 16 + h.stalker.detection * 0.32 + (input.isSprinting ? 7 : 0);
  h.dread += (target - h.dread) * (1 - Math.exp(-dt * 0.2));
  h.peakDread = Math.max(h.peakDread, h.dread);
  h.cmosGlitch = Math.max(0, h.cmosGlitch - dt * 0.62);
  h.windowFigureAlpha = Math.max(0, h.windowFigureAlpha - dt * 0.8);
  h.windowFigureClose = h.windowFigureAlpha > 0;
  // During the patrol Chen and his lamp are physically in the corridor.
  if (h.blackoutActive) return;
  if (state.bulkheadChoice === 'none' && input.lookingAtObservationGlass && (input.roomId === 'CR-01' || input.roomId === 'ISO-06')
    && crossed(before, state.elapsedSec, 37, 3)) {
    h.windowFigureAlpha = 1;
    h.windowFigureClose = true;
    emit('glass_figure_loom', 'ISO-06', 0.88, [0, 1.65, -4.1]);
    raiseDread(state, 9);
  }
  if (state.bulkheadChoice === 'none' && input.roomId === 'CR-01' && crossed(before, state.elapsedSec, 31, 9)) {
    h.cmosGlitch = 0.7;
    emit('cctv_figure_flash', 'CR-01', 0.7, [0, 1.2, -3]);
  }
  if (crossed(before, state.elapsedSec, 29, 13)) emit('intercom_cough', 'CR-01', 0.45, [4, 2.4, 0]);
  if (crossed(before, state.elapsedSec, 41, 23)) emit('pipe_triple_knock', 'DUCT-07', 0.48, [14, 1.2, -3]);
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
  next = entryCues(next, input, emit);
  let remaining = dt;
  while (remaining > 0 && next.ending === 'none') {
    const h = next.horror;
    const overloaded = isPowerOverloaded(next.zones);
    // Split exactly at a trip or retreat. A long frame still plays the entire encounter.
    let step = remaining;
    if (h.blackoutActive) step = Math.min(step, 0.125, h.blackoutRemainingSec);
    else if (overloaded) step = Math.min(step, OVERLOAD_TRIP_SEC - h.overloadTimerSec);
    const stunned = h.stalker.phase === 'retreating' && h.stalker.doorBangTimerSec > 2;
    if (!stunned) next.playerPos = [...pose];
    next.elapsedSec += step;
    stepAtmosphere(next, input, step, emit);
    if (h.blackoutActive) stepPatrol(next, input, step, emit);
    else if (overloaded) {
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
