import { EXPANSION_WAYPOINTS as W, type Act5Ending, type ExpansionPoint } from '../data/expansionData';
import type { CameraPose, Position } from './endingChoreography';

export type Act5EndingType = Act5Ending;
export const LOFT_CLIMB_SECONDS = 1.6;
export const ACT5_ENDING_DURATIONS = {
  act5_full_reckoning: 7.5,
  act5_dawn_witness: 7,
  act5_hushed_disappearance: 6.5,
} as const satisfies Record<Act5EndingType, number>;

const tau = Math.PI * 2;
const mix = (a: number, b: number, weight: number) => a + (b - a) * weight;
function ease(time: number, start: number, end: number) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/** Normalized progress over LOFT_CLIMB_SECONDS. The upper landing takes a slightly stooped eye. */
export function sampleLoftClimb(direction: 'up' | 'down', progress: number): CameraPose {
  const travel = ease(Number.isFinite(progress) ? progress : 0, 0, 1);
  const height = direction === 'up' ? travel : 1 - travel;
  const [x, floor, z] = W.hatch_foot.position;
  const eye = mix(floor + 1.65, W.loft_landing.position[1] + 1.57, height);
  const moving = 4 * height * (1 - height);
  const pull = height * 8 * tau;
  // The lens stays between the rails. Alternating shoulders roll it without moving it into the lip.
  return { x, y: eye + .021 * moving * Math.sin(pull), z,
    yaw: .009 * moving * Math.sin(pull / 2),
    pitch: moving * ((direction === 'up' ? .49 : -.43) + .016 * Math.cos(pull)),
    roll: .019 * moving * Math.sin(pull / 2) };
}

/** Feet in world space. Actor and headlight yaw face +Z at zero, as in getVanPatrolPose. */
export interface Act5ActorPose extends Position {
  yaw: number;
  stride: number;
  opacity: number;
}

/** Camera uses the existing YXZ, -Z-forward pose. Light and lens weights are all in [0, 1]. */
export interface Act5EndingFrame {
  ending: Act5EndingType;
  seconds: number;
  camera: CameraPose;
  fov: number;
  shen: Act5ActorPose | null;
  driver: Act5ActorPose | null;
  patrolRed: number;
  patrolBlue: number;
  patrolHeadlights: number;
  /** Beacon and siren origin, from the pine ridge down the road toward the gate. */
  patrolPosition: Position | null;
  /** World-space spot on the van swept by the approaching patrol lamps. */
  patrolAim: Position | null;
  vanHeadlights: number;
  vanHeadlightYaw: number;
  vanDoor: number;
  rain: number;
  mist: number;
  exposure: number;
  bloom: number;
  blur: number;
  powerDown: number;
  tear: number;
  cut: number;
  /** Muffled wiper impulse inside the closed van. */
  wiper: number;
}

function offset([x, y, z]: ExpansionPoint, dx: number, dy: number, dz: number): Position {
  return { x: x + dx, y: y + dy, z: z + dz };
}
function between(a: Position, b: Position, t: number): Position {
  return { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), z: mix(a.z, b.z, t) };
}
function sightline(eye: Position, target: Position): CameraPose {
  const dx = target.x - eye.x, dz = target.z - eye.z;
  return { ...eye, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(target.y - eye.y, Math.hypot(dx, dz)), roll: 0 };
}
function pan(eye: Position, from: Position, to: Position, turn: number): CameraPose {
  const a = sightline(eye, from), b = sightline(eye, to);
  const arc = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  return { ...a, yaw: a.yaw + turn * arc, pitch: mix(a.pitch, b.pitch, turn) };
}
function walkActor(from: Position, to: Position, step: number, opacity: number): Act5ActorPose {
  return { ...between(from, to, step), yaw: Math.atan2(to.x - from.x, to.z - from.z),
    stride: 4 * step * (1 - step) * Math.sin(step * tau), opacity };
}

// The sound and caption edges share their physical marks with the lens, lamps and actors.
const killLamps = 4.82, switchOff = 6.30, vanish = 4.84, witnessSiren = 5.16, slam = 3.46, rev = 5.18;
export type Act5Cue = 'siren_rise' | 'van_headlights_kill' | 'bodycam_off' | 'phone_110_connect'
  | 'shen_vanish' | 'van_door_slam' | 'engine_rev';
const cues: Record<Act5EndingType, ReadonlyArray<readonly [number, Act5Cue]>> = {
  act5_full_reckoning: [[.62, 'siren_rise'], [killLamps, 'van_headlights_kill'], [switchOff, 'bodycam_off']],
  act5_dawn_witness: [[.52, 'phone_110_connect'], [vanish, 'shen_vanish'], [witnessSiren, 'siren_rise']],
  act5_hushed_disappearance: [[slam, 'van_door_slam'], [rev, 'engine_rev']],
};

/** Seconds in (fromSec, toSec]. A stalled frame can deliver several cues in time order. */
export function crossedAct5Cues(ending: Act5EndingType, fromSec: number, toSec: number): Act5Cue[] {
  return cues[ending].filter(([time]) => fromSec < time && time <= toSec).map(([, cue]) => cue);
}

/** The patrol keeps turning its beacons while the final shot holds behind the dossier. */
export function samplePatrolBeacons(ending: Act5EndingType, seconds: number) {
  const witness = ending === 'act5_dawn_witness';
  const crest = ending === 'act5_full_reckoning' ? .86 * ease(seconds, .24, 2.5)
    : witness ? .70 * ease(seconds, witnessSiren, 5.64) : 0;
  // From the porch the blue side turns into view with the first distant siren.
  const rotation = (witness ? seconds - witnessSiren : seconds) * tau * 1.12;
  const phase = .5 + (witness ? -.5 : .5) * Math.cos(rotation);
  // At the gate the low grille lamp still grazes the paint between red sweeps.
  const red = witness ? .55 * phase ** 2 : mix(phase ** 2, 1, .14 * ease(seconds, 4, 6.3));
  return { patrolRed: crest * red, patrolBlue: crest * (1 - phase) ** 2 };
}

function fullReckoning(t: number) {
  const barrier = W.road_barrier.position, van = W.driver_van.position;
  const walk = ease(t, 0, 2.5), lower = ease(t, 5.2, 6.54);
  const eye = between(offset(W.perimeter_fence.position, -3.45, 1.62, -.08), offset(barrier, -3.72, 1.62, .98), walk);
  const footfall = Math.sin(Math.PI * walk) * Math.sin(walk * tau * 3);
  eye.y += .024 * footfall - .26 * lower;
  // Look along the wet flank first. Follow the fence behind the bumper as the
  // lamps die, reaching the latch in time to lower the recorder.
  eye.x += 3.31 * ease(t, killLamps, 6.88);
  eye.z += .11 * lower;
  const vanRoof = offset(van, 0, 1.16, 0), horizon = ease(t, 5.2, 7.4);
  const followBoom = ease(t, 1.9, 3.15);
  const boom = offset(barrier, .35, mix(2.03,1.33,followBoom), mix(-5.30,.60,followBoom));
  const camera = t < 5.2 ? pan(eye, boom, vanRoof, ease(t, 2.85, 4.50))
    : pan(eye, vanRoof, offset(barrier, 4.75, 2.38, -1.92), horizon);
  camera.roll = .012 * footfall - .034 * lower;
  camera.pitch -= .10 * lower * (1 - horizon);

  const dawn = ease(t, 4.0, 7.35);
  const sweep = ease(t, 2.5, 4.95);
  const ridgeLamp = offset(W.ridge_signal.position, .44, .64 + 1.08 * ease(t, .24, 2.45), -.24);
  const approach = between(ridgeLamp, offset(W.gate_junction.position, -.46, 1.18, .72), sweep);
  // Round the bend on the yard side so both beacons rake the painted face of the boom.
  approach.x -= .40 * Math.sin(Math.PI*sweep);
  const flicker = ease(t, 4.05, 4.34) * (.5 + .5 * Math.cos((t - 4.05) * tau * 5));
  return { camera,
    patrolHeadlights: ease(t, 2.5, 3.35) * (1 - .75 * dawn),
    patrolPosition: between(approach, offset(barrier, -2.90, 1.30, -5.60), dawn),
    patrolAim: offset(van, mix(-1.4, 1.32, sweep), mix(.56, 1.18, sweep), 0),
    vanHeadlights: .82 * (1 - .78 * flicker) * (1 - ease(t, killLamps - .10, killLamps)),
    vanHeadlightYaw: Math.atan2(barrier[0] - van[0], barrier[2] - van[2]),
    rain: mix(.93, .26, dawn), mist: mix(.46, .24, dawn), exposure: .34 + .09 * ease(t, .4, 3.3) + .57 * dawn,
    bloom: .08 * Math.sin(sweep * Math.PI) + .96 * dawn, blur: .09 * lower,
    powerDown: ease(t, switchOff, 6.68) };
}

function dawnWitness(t: number) {
  const pine = W.pine_shadow.position, stand = offset(pine, 0, 0, 0);
  const eye = offset(W.gate_porch.position, .035, 1.6, -1.59);
  const camera = pan(eye, offset(W.ridge_signal.position, 0, 1.94, 0), offset(pine, 0, .94, 0), ease(t, 2.4, 4.36));
  const fade = ease(t, 5, 7);
  camera.pitch += .15 * fade;
  let shen: Act5ActorPose | null = null;
  if (t >= 2.4 && t < vanish) {
    // She plants both feet at the edge from 3.25 to 3.85, then takes one more step into the mist.
    shen = t < 3.85
      ? walkActor(offset(pine, .70, 0, .54), stand, ease(t, 2.4, 3.25), ease(t, 2.4, 2.68))
      : walkActor(stand, offset(pine, -.70, 0, -.54), ease(t, 3.85, vanish), 1 - ease(t, 4.38, vanish));
  }
  const firstLight = ease(t, 0, 2.4);
  const patrolPosition = t < witnessSiren ? null : between(offset(W.ridge_signal.position, .44, 1.18, -.24),
    offset(W.gate_junction.position, -.46, 1.18, .72), .42 * ease(t, witnessSiren, 7));
  return { camera, shen, patrolPosition, rain: .82 - .42 * fade, mist: .56 - .14 * firstLight,
    exposure: .30 + .32 * firstLight + .38 * fade, bloom: .12 * firstLight + .82 * fade,
    blur: .06 * firstLight + .12 * fade };
}

function hushedDisappearance(t: number) {
  const van = W.driver_van.position;
  const outside = offset(van, -.62, 1.48, -1.82), inside = offset(van, .16, .78, .05);
  const grab = ease(t, 2, 2.44), pull = ease(t, 2.14, 3.17);
  const eye = between(outside, inside, pull);
  eye.x += .31 * Math.sin(Math.PI * grab);
  const camera = { ...sightline(outside, offset(van, 0, 1.04, 0)), ...eye };
  camera.yaw += .77 * grab - .23 * pull;
  camera.pitch += .14 * Math.sin(Math.PI * grab) - .32 * pull;
  camera.roll = -.48 * grab + .29 * pull;

  const door = ease(t, 2.92, slam);
  const block = ease(t, .86, 2);
  const driver = t < slam ? walkActor(offset(van, .33, 0, -.32), offset(van, -.44, 0, -1.30), block, 1 - door) : null;
  const align = ease(t, 0, 1.08);
  const glare = align * (1 - .87 * block) * (1 - door);
  const cut = ease(t, 6.12, 6.46);
  const tear = ease(t, 4.6, 4.92) * (.42 + .58 * Math.sin(t * 26) ** 2) * (1 - cut);
  const wiper = .16 * ease(t, slam, 3.66) * Math.max(0, Math.cos((t - 3.74) * tau / .94)) ** 6 * (1 - cut);
  camera.roll += .016 * wiper + .03 * ease(t, rev, 5.46) * Math.sin(t * 34) * (1 - cut);
  return { camera, driver, vanDoor: door, vanHeadlights: (.64 + .36 * align) * (1 - door),
    vanHeadlightYaw: Math.atan2(outside.x - van[0], outside.z - van[2]) + .58 * (1 - align),
    rain: 1 - door, mist: .51 * (1 - door), exposure: (.055 + .22 * (1 - door) + .72 * glare) * (1 - cut),
    bloom: .98 * glare, blur: .35 * glare + .49 * Math.sin(grab * Math.PI) + .42 * tear, tear, cut, wiper };
}

const shots = {
  act5_full_reckoning: fullReckoning, act5_dawn_witness: dawnWitness, act5_hushed_disappearance: hushedDisappearance,
};

/** Sample elapsed seconds directly. Each result owns its poses and can be sampled out of order. */
export function sampleAct5Ending(ending: Act5EndingType, elapsedSec: number): Act5EndingFrame {
  const seconds = Number.isFinite(elapsedSec) ? Math.max(0, Math.min(elapsedSec, ACT5_ENDING_DURATIONS[ending])) : 0;
  const fov = ending === 'act5_hushed_disappearance' ? 68 + 8 * ease(seconds, 2, 3.25)
    : 68 - 5 * ease(seconds, 1.4, 4.4);
  return { ending, seconds, fov, shen: null, driver: null, ...samplePatrolBeacons(ending, seconds), patrolHeadlights: 0,
    patrolPosition: null, patrolAim: null, vanHeadlights: 0, vanHeadlightYaw: 0, vanDoor: 0,
    powerDown: 0, tear: 0, cut: 0, wiper: 0,
    ...shots[ending](seconds) };
}
