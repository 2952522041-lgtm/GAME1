import type { BulkheadChoice, EndingType } from '../types';

export type CinematicEnding = Exclude<EndingType, 'none'>;
export interface Position { x: number; y: number; z: number }
export interface CameraPose extends Position { yaw: number; pitch: number; roll: number }
export interface ChenPose { x: number; z: number; yaw: number; stride: number; crouch: number; reach: number }
export interface EndingFrame {
  ending: EndingType;
  seconds: number;
  camera: CameraPose;
  door: number;
  shutter: number;
  rain: number;
  mist: number;
  alarm: number;
  shenRun: number | null;
  chen: ChenPose | null;
  bloom: number;
  hypoxia: number;
  tear: number;
  powerDown: number;
  cut: number;
}

export const ENDING_SECONDS: Record<CinematicEnding, number> = {
  true_dawn_escape: 7, secret_seal_both: 7.5, bad_freed_killer: 7, bad_killed_underground: 6,
};
export const SKIP_AFTER_SECONDS = 1.5;
export const EXIT_STAIRS = { foot: 19.98, tread: .32, riser: .13, count: 14 } as const;
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function ease(t: number, from: number, to: number) {
  const p = clamp((t - from) / (to - from));
  return p * p * (3 - 2 * p);
}
function angle(a: number, b: number, t: number) {
  return a + t * Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

// The lens follows a continuous slope through the centres of the actual concrete treads.
export function stairHeight(x: number) {
  const { foot, tread, count, riser } = EXIT_STAIRS;
  return clamp((x - foot) / tread + .5, 0, count) * riser;
}

type Obstacle = { minX: number; maxX: number; minZ: number; maxZ: number; active: boolean };

function rayInterval(direction: number, origin: number, min: number, max: number) {
  if (Math.abs(direction) < 1e-7) {
    return origin < min || origin > max ? [Infinity, -Infinity] : [-Infinity, Infinity];
  }
  const a = (min - origin) / direction, b = (max - origin) / direction;
  return [Math.min(a, b), Math.max(a, b)];
}

// Choose a clear patch of floor at the actual grab, including grabs at a side-room doorway.
// A swept shoulder-width segment prevents staging Chen inside the pipe chase or a jamb.
export function fallSightline(entry: CameraPose, attacker: Position, obstacles: readonly Obstacle[]): number {
  const dx = attacker.x - entry.x, dz = attacker.z - entry.z;
  const preferred = Math.hypot(dx, dz) > .08 ? Math.atan2(-dx, -dz) : entry.yaw + Math.PI;
  let best = preferred, bestClearance = -1;
  for (let i = 0; i < 24; i++) {
    const yaw = preferred + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 12;
    const vx = -Math.sin(yaw), vz = -Math.cos(yaw);
    let clear = 2.35;
    for (const b of obstacles) {
      if (!b.active) continue;
      const [x0, x1] = rayInterval(vx, entry.x, b.minX - .22, b.maxX + .22);
      const [z0, z1] = rayInterval(vz, entry.z, b.minZ - .22, b.maxZ + .22);
      const near = Math.max(0, x0, z0);
      if (near <= Math.min(x1, z1)) clear = Math.min(clear, near);
    }
    if (clear > bestClearance) { best = yaw; bestClearance = clear; }
    if (clear >= 2.35) break;
  }
  return best;
}

export function sampleEnding(ending: EndingType, progress: number, entry: CameraPose, fallYaw = entry.yaw): EndingFrame {
  const t = ending === 'none' ? 0 : clamp(Number.isFinite(progress) ? progress : 0) * ENDING_SECONDS[ending];
  const camera = { ...entry };
  const frame: EndingFrame = { ending, seconds: t, camera, door: 0, shutter: 0, rain: 0, mist: 0,
    alarm: 0, shenRun: null, chen: null, bloom: 0, hypoxia: 0, tear: 0, powerDown: 0, cut: 0 };
  if (ending === 'none') return frame;
  const east = -Math.PI / 2;
  if (ending === 'true_dawn_escape' || ending === 'secret_seal_both') {
    const alone = ending === 'secret_seal_both';
    const walk = ease(t, alone ? 1.22 : .26, alone ? 5.85 : 5.38);
    const moving = Math.sin(Math.PI * walk), step = (24.72 - entry.x) * walk * 5.4;
    camera.x = mix(entry.x, 24.72, walk);
    camera.z = mix(entry.z, .19, ease(t, .04, 1.72)) + moving * .027 * Math.sin(step);
    camera.y = mix(entry.y, 1.58, ease(t, 0, 1.25)) + stairHeight(camera.x) + moving * .026 * Math.sin(step * 2);
    const back = alone ? ease(t, 2.62, 3.60) * (1 - ease(t, 3.87, 4.96)) : 0;
    camera.yaw = angle(entry.yaw, east, ease(t, 0, 1.2)) + back * 2.93
      - (alone ? 0 : .19 * ease(t, 2.34, 2.89) * (1 - ease(t, 3.91, 4.98)));
    camera.pitch = mix(entry.pitch, .105, ease(t, 0, 1.42)) - .30 * back + .045 * ease(t, 5.24, 6.35);
    camera.roll = entry.roll * (1 - ease(t, 0, .8)) + moving * .015 * Math.cos(step) - back * .065;
    frame.door = ease(t, 0, alone ? 2 : 2.6);
    frame.rain = frame.door * mix(.20, 1, ease(t, 1.75, 5.65));
    frame.alarm = alone ? 1 - ease(t, 1.9, 4.3) : 0;
    if (!alone && t >= 2.6 && t < 5.2) frame.shenRun = clamp((t - 2.6) / 2.6);
    frame.bloom = alone ? .18 * ease(t, 3.92, 5.35) : .95 * ease(t, 5.2, 7);
    if (alone) {
      frame.powerDown = ease(t, 5.2, 7.24);
      frame.rain *= 1 - ease(t, 6.68, 7.49);
    }
  } else if (ending === 'bad_freed_killer') {
    const step = ease(t, .10, 1.50), turn = ease(t, 1.61, 2.39), slump = ease(t, 4.79, 6.91);
    camera.x = mix(entry.x, 19.29, step) - .085 * slump;
    camera.z = mix(entry.z, .62, ease(t, 0, 1.38));
    camera.y = mix(entry.y, 1.55, step) + .026 * Math.sin(step * Math.PI * 2) - .98 * slump;
    camera.yaw = angle(entry.yaw, east, ease(t, 0, 1.43)) - (Math.PI - .045) * turn;
    camera.pitch = mix(entry.pitch, -.025, step) - .075 * Math.sin(turn * Math.PI) - 1.08 * slump;
    camera.roll = entry.roll * (1 - step) + .115 * Math.sin(turn * Math.PI) - .17 * slump;
    frame.door = .22 * ease(t, 0, 1.23);
    frame.shutter = ease(t, 1.43, 1.80);
    frame.mist = ease(t, 1.83, 6.36);
    frame.hypoxia = ease(t, 3.18, 6.90);
    frame.bloom = .82 * ease(t, 5.14, 6.98);
    if (t >= 1.8) {
      const walk = ease(t, 1.80, 3.68);
      frame.chen = { x: 16.95 + .74 * walk, z: -.67 + 1.20 * walk, yaw: Math.PI / 2 - .06,
        stride: Math.sin(walk * 9.42) * Math.sin(Math.PI * walk), crouch: 0, reach: 0 };
    }
  } else {
    const drop = clamp((t - .12) / .58);
    const impactAge = Math.max(0, t - .70);
    const bounce = Math.abs(Math.sin(impactAge * 13)) * Math.exp(-impactAge * 6.6) * (1 - ease(t, 1.1, 1.4));
    const floor = ease(t, 0, 1.32), approach = ease(t, 1.40, 3.27);
    const crouch = ease(t, 2.83, 4.22), reach = ease(t, 4.20, 5.46);
    const vx = -Math.sin(fallYaw), vz = -Math.cos(fallYaw);
    camera.x += vx * .085 * floor;
    camera.z += vz * .085 * floor;
    camera.y = mix(entry.y, .14, drop * drop) + .18 * bounce;
    camera.yaw = angle(entry.yaw, fallYaw, floor) + .37 * Math.sin(drop * Math.PI);
    camera.pitch = mix(entry.pitch, .13, floor) - .94 * Math.sin(Math.PI * drop) + .19 * bounce + .44 * crouch;
    camera.roll = mix(entry.roll, .38, floor) + 1.93 * Math.sin(Math.PI * drop) - .30 * bounce;
    camera.roll *= 1 - ease(t, 4.60, 5.56);
    frame.tear = .74 * Math.sin(Math.PI * ease(t, 0, .39)) + bounce
      + .96 * ease(t, 5.35, 5.67) * (1 - ease(t, 5.74, 5.91));
    frame.bloom = .50 * bounce;
    frame.cut = ease(t, 5.76, 5.90);
    const distance = mix(2.23, .82, approach);
    frame.chen = { x: camera.x + vx * distance, z: camera.z + vz * distance, yaw: fallYaw,
      stride: Math.sin(approach * 12.57) * Math.sin(Math.PI * approach), crouch, reach };
  }
  return frame;
}

export type EndingCue = 'hydraulics' | 'duct' | 'loft' | 'step' | 'slam' | 'hiss' | 'heart'
  | 'phone' | 'drop' | 'boot' | 'stop';
type CueSheet = ReadonlyArray<readonly [number, EndingCue]>;
const cues: Record<CinematicEnding, CueSheet> = {
  true_dawn_escape: [[0,'hydraulics'],[.91,'step'],[1.58,'step'],[2.25,'step'],[2.85,'step'],
    [3.49,'step'],[4.13,'step'],[4.77,'step']],
  secret_seal_both: [[0,'hydraulics'],[.13,'duct'],[.46,'loft'],[1.13,'duct'],[1.47,'loft'],
    [1.94,'step'],[2.60,'step'],[3.23,'step'],[3.89,'step'],[4.54,'step'],[5.17,'step'],[6.88,'stop']],
  bad_freed_killer: [[0,'hydraulics'],[.79,'step'],[1.80,'slam'],[1.89,'hiss'],[3.16,'heart'],
    [3.87,'heart'],[4.78,'heart'],[5.40,'phone'],[6.01,'heart']],
  bad_killed_underground: [[.70,'drop'],[1.77,'boot'],[2.24,'boot'],[2.77,'boot'],[5.77,'stop']],
};
// Half-open on the left. A long frame can cross several marks without duplicating or losing a cue.
export function crossedEndingCues(ending: CinematicEnding, previous: number, current: number): EndingCue[] {
  return cues[ending].filter(([time]) => time > previous && time <= current).map(([, cue]) => cue);
}

export interface ShenViewportState { activeDialogueId: string | null; bulkheadChoice: BulkheadChoice; shenTrust: number }
export function shenReaction({ activeDialogueId: id, bulkheadChoice: choice }: ShenViewportState) {
  if (choice === 'SEAL_CHEN') return 'release';
  if (choice === 'SEAL_SHEN' || choice === 'SEAL_BOTH') return 'sealed';
  if (id === 'ACT3_SHEN_ICE' || id === 'ACT4_SHEN_RECEIPT') return 'confronted';
  if (id === 'intercom_shen' || id?.includes('_SHEN_') || id === 'ACT4_FINAL_STANDOFF_SHEN') return 'speaking';
  return 'idle';
}
export function sampleShenViewport(state: ShenViewportState, player: Position, age: number, time: number,
  mode = shenReaction(state)) {
  const across = player.z + 5.825, ahead = 15.50 - player.x;
  const near = ahead >= 0 ? 1 - ease(Math.hypot(ahead, across), .6, 3.4) : 0;
  const trust = clamp(state.shenTrust / 100, -1, 1);
  const freeze = mode === 'confronted', sealed = mode === 'sealed';
  const withdraw = freeze ? ease(age, .63, 2.70) : sealed ? ease(age, 1.50, 3.22) : 0;
  const release = freeze ? ease(age, .45, 1.37) : sealed ? ease(age, 1.33, 2.36) : 0;
  const relief = mode === 'release' ? ease(age, .15, 1.33) : 0;
  const press = sealed ? ease(age, .14, .54) * (1 - ease(age, 1.14, 2.08)) : 0;
  const gaze = near * (freeze ? 0 : 1 - withdraw);
  const speaking = mode === 'speaking' ? 1 : 0;
  return {
    mode, near, withdraw, release, relief, press,
    handBack: withdraw * ease(release, .64, .97),
    bodyZ: mix(-.415 + near * (.082 + trust * .018), -.159, press) + .069 * relief - .44 * withdraw,
    yaw: gaze * clamp(Math.atan2(across, Math.max(.15, ahead)), -.58, .58),
    pitch: -gaze * clamp(Math.atan2(player.y - 1.62, Math.max(.28, Math.hypot(ahead, across))), -.31, .27),
    breath: freeze ? 0 : (.0043 + .0032 * press) * Math.sin(time * 1.43) * (1 - withdraw),
    nod: speaking * .035 * Math.sin(age * 3.64) * ease(age, 0, .30),
    grip: (1 - release) * (.79 + .17 * speaking + .17 * press),
    raise: relief * (1 - ease(age, 2.12, 3.28)),
    cassette: mode === 'release' ? ease(age, .72, 2.40) : 0,
    rattle: press > 0 ? press * Math.sin(age * 41) * .0045 : 0,
  };
}
