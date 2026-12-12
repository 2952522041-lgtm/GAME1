import type { Vector3 } from 'three';
import type { BulkheadChoice, DialogueNode, HorrorEvent, HorrorState, PowerZoneId, RoomId, TapePlaybackMode, TapeSpec } from '../types';
import type { EXPANSION_TAPES } from '../data/expansionData';
import { ExpansionAudio, FootfallPattern, scheduleValue, type ExpansionEnvironment, type ExpansionPosition, type ExpansionSurface } from './expansionAudio';
import { isPowerOverloaded } from '../systems/storyEngine';

type PlayableTape = TapeSpec | typeof EXPANSION_TAPES['TAPE-ZHAO'];

type Point = [number, number, number];
type SceneMix = 'game' | 'courtyard' | 'ending' | 'debrief';
type IntercomChannel = Exclude<DialogueNode['channel'], 'narration'>;
const DIESEL: Point = [6.62, 1.1, 6.66];
const PUMP_BULB: Point = [8.57, 3.03, 5.33];
const DORM_DOOR: Point = [14, 1.2, 2.15];
const PUDDLE: Point = [10.2, 0.1, 0.2];
const EXIT: Point = [18.9, 1.35, 0];
const VIEWPORT: Point = [15.50, 1.585, -5.825];
const SLOT: Point = [14, 0.06, -2.22];
const PIPE: Point = [13.8, 2.78, -1.9];
const GLASS: Point = [0, 1.65, -4];
const HANDSET: Point = [13.8, 1.45, -8.5];
const BULKHEAD: Point = [10.1, 1.15, -10.0];
const DECK: Point = [8.4, 1.05, -5.9];
const MONITOR: Point = [-2.26, 1.18, -3.03];
const PANEL: Point = [11.60, 1.43, 4.97];
const SUMP: Point = [9.5, .08, 7.52];
const LOFT: Point = [5.85, 2.92, -0.71];
const LOFT_FLOOR: Point = [6.41, 0.08, -1.23];
const PA: Record<RoomId, Point> = {
  'CR-01': [-2.5, 2.93, 1.2], 'COR-02': [10.8, 2.78, 1.95],
  'PWR-03': [5.75, 2.84, 6.1], 'DOR-04': [16.3, 2.84, 2.4],
  'ARC-05': [10.81, 2.94, -5.58], 'ISO-06': [1.8, 3.35, -9.8],
  'DUCT-07': [13.8, 2.38, -2.4],
};
const LAMPS: ReadonlyArray<readonly [PowerZoneId, Point, number]> = [
  ['ZONE_CORRIDOR', [-0.68, 3.03, -0.34], 100], ['ZONE_CORRIDOR', [10.3, 2.83, 0], 100.6],
  ['ZONE_DORM_ARC', [15.2, 3.03, 5.4], 99.5], ['ZONE_DORM_ARC', [8.54, 3.03, -6.2], 101],
  ['ZONE_ISO', [13.25, 2.42, -8.5], 99.2], ['ZONE_EXIT_VALVE', [18.5, 2.72, 0.1], 100],
];
const ROOMS: Record<RoomId, { send: number; dampingHz: number; lining: 'concrete' | 'damped' | 'metal' }> = {
  'CR-01':   { send: 0.28, dampingHz: 2650, lining: 'concrete' },
  'COR-02':  { send: 0.38, dampingHz: 3900, lining: 'concrete' },
  'PWR-03':  { send: 0.47, dampingHz: 2350, lining: 'concrete' },
  'DOR-04':  { send: 0.17, dampingHz: 1460, lining: 'damped' },
  'ARC-05':  { send: 0.12, dampingHz: 980,  lining: 'damped' },
  'DUCT-07': { send: 0.41, dampingHz: 2760, lining: 'metal' },
  'ISO-06':  { send: 0.02, dampingHz: 620,  lining: 'damped' },
};
// The falling condensation in worldBuilder starts .32 s into each 2.18 s cycle.
const DRIP_PERIOD = 2.18;
const DRIP_IMPACT = 0.32 + Math.sqrt(2 * 2.40 / 9.81);
const TAU = 2 * Math.PI;
const DIESEL_COAST_SEC = 2.95;
const MASTER_TRIM = 0.66;
const BED_RATE = 16000;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const wrap = (n: number, length: number) => ((n % length) + length) % length;
const between = (low: number, high: number) => low + (high - low) * Math.random();

const MICRO_CUES = [
  'bulkhead groan', 'pipe sigh', 'plaster grain', 'door latch', 'overhead steps',
  'vent louver', 'tool clink', 'rubber drag', 'grate flex', 'room resonance',
] as const;

function scatter([x, y, z]: Point, spread: number, height = 0): Point {
  return [x + between(-spread, spread), y + between(-height, height), z + between(-spread, spread)];
}

function roomAt(x: number, z: number): RoomId {
  if (x >= -5 && x <= 5 && z >= -11 && z <= -4) return 'ISO-06';
  if (x >= 5 && x <= 15.5 && z >= -11 && z < -2.2 && (x >= 12 || z <= -9)) return 'DUCT-07';
  if (x >= 5 && x <= 12 && z < -2.2 && z >= -9) return 'ARC-05';
  if (x >= 5 && x <= 19 && z > 2.2 && z <= 9.2) return x < 12 ? 'PWR-03' : 'DOR-04';
  if (x >= 5 && Math.abs(z) <= 2.2) return 'COR-02';
  return 'CR-01';
}

function ramp(param: AudioParam, value: number, now: number, duration: number, exponential = false) {
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
  else {
    const current = param.value;
    param.cancelScheduledValues?.(now);
    param.setValueAtTime?.(current, now);
  }
  scheduleValue(param, value, now + duration, duration === 0 ? 'step' : exponential ? 'exp' : 'linear');
}

function approach(param: AudioParam, value: number, now: number, seconds: number) {
  if (param.setTargetAtTime) param.setTargetAtTime(value, now, seconds);
  else ramp(param, value, now, seconds * 3);
}

function place(p: PannerNode, x: number, y: number, z: number) {
  if (p.positionX && p.positionY && p.positionZ) {
    p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z;
  } else p.setPosition?.(x, y, z);
}

/** Connections with the same lifetime, e.g. the room buses or a single boot contact. */
class AudioGraph {
  private readonly nodes: AudioNode[] = [];

  own<T extends AudioNode>(node: T): T { this.nodes.push(node); return node; }

  gain(out: AudioNode, level: number) {
    const node = this.own(out.context.createGain());
    node.gain.value = level;
    node.connect(out);
    return node;
  }

  pan(out: AudioNode, at: Point) {
    const p = this.own(out.context.createPanner());
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 1.6;
    p.rolloffFactor = 0.8;
    place(p, ...at);
    p.connect(out);
    return p;
  }

  oscillator(out: AudioNode, hz: number, shape: OscillatorType = 'sine') {
    const osc = this.own(out.context.createOscillator());
    osc.type = shape;
    osc.frequency.value = hz;
    osc.connect(out);
    return osc;
  }

  modulator(ctx: BaseAudioContext, target: AudioParam, hz: number, depth: number) {
    const amount = this.own(ctx.createGain());
    amount.gain.value = depth;
    amount.connect(target);
    return this.oscillator(amount, hz);
  }

  filter(out: AudioNode, type: BiquadFilterType, hz: number, q = 0.7) {
    const filter = this.own(out.context.createBiquadFilter());
    filter.type = type;
    filter.frequency.value = Math.min(hz, out.context.sampleRate * 0.46);
    if (filter.Q) filter.Q.value = q;
    filter.connect(out);
    return filter;
  }

  disconnect() {
    for (const node of this.nodes) node.disconnect?.();
    this.nodes.length = 0;
  }
}

function masteringBus(ctx: AudioContext, graph: AudioGraph, master: GainNode): AudioNode {
  let output: AudioNode = master;
  const ceiling = ctx.createWaveShaper?.();
  if (ceiling) {
    graph.own(ceiling);
    // After compressor makeup and before the fader. Unity slope through ordinary
    // peaks, then a quadratic shoulder reaching +/-0.88 with zero slope at the edge.
    ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => {
      const x = i / 1024 - 1, excess = Math.max(0, Math.abs(x) - 0.76);
      return x - Math.sign(x) * excess * excess / 0.48;
    });
    ceiling.oversample = 'none';
    ceiling.connect(master);
    output = ceiling;
  }
  const compressor = ctx.createDynamicsCompressor?.();
  if (compressor) graph.own(compressor);
  if (compressor?.connect) {
    if (compressor.threshold) compressor.threshold.value = -12;
    if (compressor.knee) compressor.knee.value = 10;
    if (compressor.ratio) compressor.ratio.value = 5;
    if (compressor.attack) compressor.attack.value = 0.005;
    if (compressor.release) compressor.release.value = 0.19;
    compressor.connect(output);
    output = compressor;
  }
  if (!ctx.createBiquadFilter || !output.context) return output;
  const shelf = graph.filter(output, 'highshelf', 4200);
  if (shelf.gain) shelf.gain.value = -3;
  return shelf;
}

function seamlessBed(ctx: BaseAudioContext, seconds: number, sample: (t: number) => number, coherent = false) {
  const buffer = ctx.createBuffer(1, Math.round(BED_RATE * seconds), BED_RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = sample(i / BED_RATE);
  // Keep recording *past* the loop boundary. Its first sample naturally
  // follows the final stored sample, including the filters' internal state.
  const overlap = Math.round(1.4 * BED_RATE);
  for (let i = 0; i < overlap; i++) {
    const angle = Math.PI * 0.5 * i / (overlap - 1);
    const head = Math.sin(angle), tail = Math.cos(angle);
    const continuation = sample((data.length + i) / BED_RATE);
    data[i] = coherent ? data[i] * head * head + continuation * tail * tail
      : data[i] * head + continuation * tail;
  }
  return buffer;
}

function airBuffer(ctx: BaseAudioContext, seconds: number) {
  let body = 0, air = 0;
  return seamlessBed(ctx, seconds, () => {
    const grain = between(-1, 1);
    body += 0.026 * (grain - body);
    air += 0.38 * (grain - air);
    return 1.4 * body + 0.76 * air + 0.12 * grain;
  });
}

function bunkerImpulse(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate;
  const impulse = ctx.createBuffer(2, Math.round(1.35 * rate), rate);
  // Different path lengths to each ear, in ms. The direct sound has its own bus.
  const arrivals = [[7.3, 12.1, 19.7, 28.4, 41.2, 59.0], [9.1, 15.4, 17.9, 32.1, 38.6, 64.3]];
  const returns = [0.42, 0.33, 0.26, -0.19, 0.15, 0.10];
  const lowK = 1 - Math.exp(-TAU * 720 / rate), midK = 1 - Math.exp(-TAU * 3400 / rate);
  const lowDecay = Math.exp(-Math.log(1000) / (1.32 * rate));
  const midDecay = Math.exp(-Math.log(1000) / (0.74 * rate));
  const highDecay = Math.exp(-Math.log(1000) / (0.34 * rate));
  for (let ch = 0; ch < impulse.numberOfChannels; ch++) {
    const data = impulse.getChannelData(ch);
    const diffuseAt = Math.round((0.025 + ch * 0.002) * rate);
    let low = 0, mid = 0;
    let bass = 0.029 * Math.sqrt(48000 / rate), body = bass * 0.76, air = bass * 0.34;
    for (let i = diffuseAt; i < data.length; i++) {
      const white = 2 * Math.random() - 1;
      low += lowK * (white - low);
      mid += midK * (white - mid);
      const density = Math.min(1, (i - diffuseAt) / (0.038 * rate));
      data[i] = density * (bass * low + body * (mid - low) + air * (white - mid));
      bass *= lowDecay; body *= midDecay; air *= highDecay;
    }
    arrivals[ch].forEach((ms, index) => {
      const tap = Math.round(ms * rate / 1000);
      const pole = Math.exp(-TAU * (5000 - index * 600) / rate);
      let reflection = returns[index] * (1 - pole);
      for (let i = tap; i < tap + Math.ceil(0.002 * rate); i++) {
        data[i] += reflection;
        reflection *= pole;
      }
    });
  }
  return impulse;
}

function ductImpulse(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate;
  const impulse = ctx.createBuffer(2, Math.ceil(0.48 * rate), rate);
  for (let ear = 0; ear < 2; ear++) {
    const data = impulse.getChannelData(ear);
    const flight = 0.0081 + ear * 0.0007;
    // Close sheet-metal returns, then the two bending modes of the duct lining.
    for (let bounce = 1; bounce < 19; bounce++) {
      const tap = Math.round(rate * (bounce * flight + 0.0006 * Math.sin(bounce * 1.7)));
      data[tap] += 0.48 * (-0.82) ** (bounce - 1);
    }
    for (let i = Math.ceil(flight * rate); i < data.length; i++) {
      const t = i / rate - flight;
      data[i] += (48000 / rate) * (0.0018 * Math.sin(TAU * (386 + ear * 7) * t) * Math.exp(-17 * t)
        + 0.0012 * Math.sin(TAU * (1048 - ear * 13) * t) * Math.exp(-32 * t));
    }
  }
  return impulse;
}

function linedImpulse(ctx: BaseAudioContext, concrete: AudioBuffer) {
  const length = Math.round(ctx.sampleRate * 0.28);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ear = 0; ear < 2; ear++) {
    const dry = concrete.getChannelData(ear), wet = impulse.getChannelData(ear);
    for (let i = 0; i < length; i++) wet[i] = dry[i] * Math.exp(-30 * i / ctx.sampleRate);
  }
  return impulse;
}

function dieselBuffer(ctx: BaseAudioContext) {
  let exhaust = 0;
  return seamlessBed(ctx, 19.3, t => {
    // A whole number of firing cycles keeps the flywheel in phase across the
    // overlap. The exhaust itself is stochastic and carries across the splice.
    const cycle = TAU * t / 19.3;
    const shaft = 536 * cycle + 0.57 * Math.sin(3 * cycle) + 0.19 * Math.sin(11 * cycle);
    exhaust += 0.16 * (between(-1, 1) - exhaust);
    const pressure = 0.45 * Math.sin(shaft) + 0.26 * Math.sin(2 * shaft + 0.4)
      + 0.13 * Math.sin(4 * shaft) + 0.075 * Math.sin(6 * shaft + 0.2);
    return pressure * (0.88 + 0.10 * Math.sin(shaft / 4))
      + (0.22 + 0.16 * Math.cos(shaft)) * exhaust;
  }, true);
}

// Aspirated noise excites two vocal-tract resonances. A little residual voicing,
// consonant onset and uneven gaps give the whisper an audible reading direction.
function recordPhrase(track: Float32Array, rate: number, start: number, speed: number, frightened: boolean) {
  const vowels = [[480, 1450], [300, 2180], [720, 1190], [360, 870], [580, 1740]];
  let cursor = Math.floor(start * rate);
  for (let syllable = 0; syllable < 12; syllable++) {
    const [f1, f2] = vowels[(3 * syllable + Math.floor(syllable / 3)) % vowels.length];
    const length = ((frightened ? 0.13 : 0.22) + 0.033 * (syllable % 4)) / speed;
    const r1 = Math.exp(-Math.PI * 100 * speed / rate), r2 = Math.exp(-Math.PI * 165 * speed / rate);
    const w1 = TAU * f1 * speed / rate, w2 = TAU * f2 * speed / rate;
    const a1 = 2 * r1 * Math.cos(w1), a2 = 2 * r2 * Math.cos(w2);
    const drive1 = (1 - r1) * 2 * Math.sin(w1), drive2 = (1 - r2) * 2 * Math.sin(w2);
    let y1 = 0, prev1 = 0, y2 = 0, prev2 = 0, phase = 0;
    for (let n = 0; n < length * rate && cursor + n < track.length; n++) {
      const t = n / rate;
      const u = t / length;
      const pitch = speed * ((frightened ? 128 : 97) + 11 * Math.sin(2.7 * syllable) + 14 * (1 - u));
      phase = (phase + pitch / rate) % 1;
      const age = phase / pitch * speed;
      const vowel = Math.exp(-260 * age) * Math.sin(TAU * f1 * age)
        + 0.56 * Math.exp(-430 * age) * Math.sin(TAU * f2 * age);
      const breath = 2 * Math.random() - 1;
      const next1 = drive1 * breath + a1 * y1 - r1 * r1 * prev1;
      const next2 = drive2 * breath + a2 * y2 - r2 * r2 * prev2;
      prev1 = y1; y1 = next1; prev2 = y2; y2 = next2;
      const envelope = Math.min(1, t * 65 * speed) * (1 - u * u);
      track[cursor + n] += envelope * (0.86 * y1 + 0.70 * y2 + (frightened ? 0.28 : 0.35) * vowel
        + 0.10 * breath * Math.exp(-u * 18));
    }
    cursor += Math.round((length + (syllable % 4 === 3 ? 0.21 : 0.037) / speed) * rate);
  }
}

function recordStrike(track: Float32Array, rate: number, at: number, hz: number, decay: number, level: number) {
  const offset = Math.round(at * rate);
  for (let i = 0; i < rate * 7 / decay && offset + i < track.length; i++) {
    const t = i / rate;
    track[offset + i] += level * Math.exp(-decay * t) * (Math.sin(TAU * hz * t)
      + 0.23 * Math.sin(TAU * hz * 2.71 * t));
  }
}

const TAPE_MOTION = [{ hz: 0.67, depth: 0.0028 }, { hz: 7.3, depth: 0.00085 }];

function recordTape(ctx: AudioContext, tape: PlayableTape) {
  // The limited recording bandwidth is intentional. Playback uses the device rate.
  const rate = 16000;
  const buffer = ctx.createBuffer(1, Math.max(1, Math.round(tape.durationSec * rate)), rate);
  const data = buffer.getChannelData(0);
  const speed = tape.requiredMode.speed === 'slow' ? 2 : 1;
  const frightened = tape.speakerMood === 'terrified';
  let lastNoise = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const white = 2 * Math.random() - 1;
    const hiss = 0.029 * (white - 0.72 * lastNoise);
    lastNoise = white;
    const motor = 0.022 * Math.sin(TAU * 83 * t + 0.35 * Math.sin(TAU * 1.3 * t));
    data[i] = hiss + motor;
  }
  for (let at = 0.22; at < tape.durationSec; at += (frightened ? 5.3 : 6.5) / speed) {
    recordPhrase(data, rate, at, speed, frightened);
    const latch = at + 3.1 / speed;
    for (const gap of frightened ? [0, 0.43, 0.61] : [0]) {
      recordStrike(data, rate, latch + gap / speed, 84 * speed, 14 * speed, 0.48);
      recordStrike(data, rate, latch + (gap + 0.012) / speed, 327 * speed, 29 * speed, 0.24);
    }
    const chime = at + (frightened ? 4.25 : 0.48) / speed;
    recordStrike(data, rate, chime, 860 * speed, 6 * speed, frightened ? 0.10 : 0.28);
    recordStrike(data, rate, chime + 0.24 / speed, 610 * speed, 5 * speed, frightened ? 0.09 : 0.24);
  }
  // Oxide loss belongs to a place on the reel and runs backwards with the tape.
  for (let at = 1.2 + Math.random() * 2; at < tape.durationSec; at += 3.1 + Math.random() * 5.7) {
    const width = Math.round((0.012 + Math.random() * 0.029) * rate);
    const offset = Math.round(at * rate);
    for (let n = 0; n < width && offset + n < data.length; n++) {
      const u = n / width;
      const scrape = (Math.random() - 0.5) * 0.19 * Math.exp(-u * 26);
      data[offset + n] = data[offset + n] * (1 - 0.88 * Math.sin(Math.PI * u) ** 2) + scrape;
    }
  }
  const edge = Math.min(160, Math.floor(data.length / 2));
  for (let i = 0; i < edge; i++) {
    data[i] *= i / edge;
    data[data.length - i - 1] *= i / edge;
  }
  if (tape.requiredMode.reverse) data.reverse(); // Tail-out archival reel.
  return buffer;
}

interface Transport {
  graph: AudioGraph;
  buffer: AudioBuffer;
  backwards?: AudioBuffer;
  mode: TapePlaybackMode;
  source?: AudioBufferSourceNode;
  envelope?: GainNode;
  start: number;
  offset: number; // seconds from the head of the forward recording
  head: BiquadFilterNode;
  motion: OscillatorNode[];
  analyser?: AnalyserNode;
}

interface RoomField {
  input: GainNode;
  ambience: GainNode;
  ambienceFilter: BiquadFilterNode;
  pressure: GainNode;
  bedLevel: GainNode;
  exterior: BiquadFilterNode;
  exteriorLevel: GainNode;
  concreteSend: GainNode;
  dampedSend: GainNode;
  ductSend: GainNode;
  damping: BiquadFilterNode;
  reflections: GainNode;
  reflectionDuck: GainNode;
  micFilter: BiquadFilterNode;
  micLevel: GainNode;
}

interface Emitter {
  graph: AudioGraph;
  input: AudioNode;
  at: Point;
  occlusion?: BiquadFilterNode;
  cutoff: number;
  key: string;
  voices: number;
}

interface BodySounds {
  level: GainNode;
  breathLevel: GainNode;
  heart: BiquadFilterNode;
  heartLevel: GainNode;
}

export class SoundEngine {
  private expansion?: ExpansionAudio;
  private zone: ExpansionEnvironment['zone'] = 'none';
  private sceneMix: SceneMix = 'game';
  private chenPaLive = true;
  private ctx?: AudioContext;
  private masterGain?: GainNode;
  private mixBus?: AudioNode;
  private readonly buses = new AudioGraph();
  private field?: RoomField;
  private room: RoomId = 'CR-01';
  private readonly location: Point = [0, 1.65, 2.2];
  private readonly facing: Point = [0, 0, -1];
  private readonly up: Point = [0, 1, 0];
  private noise?: AudioBuffer;
  private body?: BodySounds;
  private nextBeatAt = 0;
  private heartAudible = false;
  private nextBreathAt = 0;
  private inhale = true;
  private holdingBreath = false;
  private hideStyle?: 'locker' | 'bunk' | 'desk';
  private generator?: {
    motor: AudioBufferSourceNode; level: GainNode; wall: GainNode; muffle: BiquadFilterNode; emergencyHum: GainNode;
    strain: GainNode; sump: GainNode;
  };
  private draft?: GainNode;
  private strings?: GainNode;
  private stringTarget = 0;
  private blackout = false;
  private coastUntil = 0;
  private zones?: Record<PowerZoneId, boolean>;
  private stalkerPosition?: Point;
  private pumpScareTimestamp?: number;
  private rearMouth?: { node: PannerNode; graph: AudioGraph; side: number; until: number };
  private alarmUntil = 0;
  private lastDripCycle?: number;
  private microIn?: number;
  private lastMicroCueIdx = -1;
  private microBag: number[] = [];
  private readonly boots = new FootfallPattern();
  private uv?: GainNode;
  private uvActive = false;
  private servo?: GainNode;
  private overloadHum?: GainNode;
  private overloaded = false;
  private volume = 0.8;
  private muted = false;
  private disposed = false;
  private ttsEnabled = false;
  private utterance?: SpeechSynthesisUtterance;
  private intercom?: { channel: IntercomChannel; at: Point };
  private tape?: Transport;
  private rainBuffer?: AudioBuffer;
  private rain?: {
    level: GainNode;
    layers: AudioBufferSourceNode[];
    nextTap: number;
  };
  private readonly sources = new Map<AudioScheduledSourceNode, { release: () => void; envelope?: GainNode }>();
  private readonly beds: (OscillatorNode | AudioBufferSourceNode)[] = [];
  private readonly ballasts: { zone: PowerZoneId; level: GainNode; powered: boolean }[] = [];
  private readonly emitters = new Map<string, Emitter>();
  private readonly recordings = new Map<PlayableTape['id'], { format: string; buffer: AudioBuffer }>();

  async unlock(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const Audio = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      const ctx = this.ctx = new Audio();
      const master = this.masterGain = this.buses.own(ctx.createGain());
      master.gain.value = this.muted ? 0 : this.volume * MASTER_TRIM;
      this.mixBus = masteringBus(ctx, this.buses, master);
      master.connect(ctx.destination);
      if (this.mixBus.context && [ctx.createBuffer, ctx.createBufferSource, ctx.createOscillator, ctx.createBiquadFilter, ctx.createPanner]
        .every(factory => typeof factory === 'function')) {
        this.expansion = new ExpansionAudio(ctx, this.mixBus);
        this.expansion.setPaSabotaged(!this.chenPaLive);
        this.noise = airBuffer(ctx, 23.1);
        this.field = this.buildField(this.mixBus);
        this.buildBeds(this.field.bedLevel);
        this.buildStrings(this.field);
        const now = ctx.currentTime;
        for (const source of this.beds) {
          if ('buffer' in source && source.buffer) source.start(now, between(0, source.buffer.duration));
          else source.start(now);
        }
        ramp(this.field.bedLevel.gain, this.sceneMix === 'game' ? 1 : 0, now, 0.75);
        this.applyRoom(0);
        this.applyListener();
        this.updateBallasts();
      }
    }
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') await this.ctx.resume?.();
  }

  restoreLoftAudio(sabotaged: boolean): void {
    this.expansion?.stopAll();
    this.chenPaLive = !sabotaged;
    this.expansion?.setPaSabotaged(sabotaged);
  }
  updateEnvironment(environment: ExpansionEnvironment): void {
    if (environment.zone !== this.zone) {
      this.zone = environment.zone;
      this.applyRoom(0.19);
    }
    this.expansion?.updateEnvironment(environment);
  }
  playSurfaceFootstep(surface: ExpansionSurface, crouching: boolean): void { this.expansion?.playSurfaceFootstep(surface,crouching); }
  playDriverFootstep(at: ExpansionPosition): void { this.expansion?.playDriverFootstep(at); }
  playVanHornSignal(): void { this.expansion?.playVanHornSignal(); }
  playWrenchDrumClang(at: ExpansionPosition): void { this.expansion?.playWrenchDrumClang(at); }
  playYardBreakerTrip(): void { this.expansion?.playYardBreakerTrip(); }
  playFeaturePhoneKey(digit: string): void { this.expansion?.playFeaturePhoneKey(digit); }
  playFeaturePhoneRing(at?: ExpansionPosition): void { this.expansion?.playFeaturePhoneRing(at); }
  playEmergency110Connect(): void { this.expansion?.playEmergency110Connect(); }
  playDawnSirens(level: number, at?: ExpansionPosition): void { this.expansion?.playDawnSirens(level, at); }
  playVanEngineRev(): void { this.expansion?.playVanEngineRev(); }
  playLadderClimb(rung: number, up: boolean): void { this.expansion?.playLadderClimb(rung,up); }
  playLoftBoltSlide(locked: boolean): void { this.expansion?.playLoftBoltSlide(locked); }
  playPaCoaxRip(): void {
    this.chenPaLive = false;
    this.stopSpeech();
    this.expansion?.playPaCoaxRip();
  }
  isUnlocked(): boolean { return this.ctx?.state === 'running'; }
  setMasterVolume(v: number): void {
    if (Number.isFinite(v)) this.volume = clamp(v, 0, 1);
    this.applyVolume();
  }
  setMuted(muted: boolean): void { this.muted = muted; this.applyVolume(); }

  private applyVolume() {
    if (this.masterGain) approach(this.masterGain.gain, this.muted ? 0 : this.volume * MASTER_TRIM,
      this.ctx!.currentTime ?? 0, 0.012);
    if (this.muted || this.volume === 0) this.stopSpeech();
  }

  private buildField(mixBus: AudioNode): RoomField {
    const ctx = mixBus.context, graph = this.buses;
    const micLevel = graph.gain(mixBus, 1);
    const micFilter = graph.filter(micLevel, 'lowpass', 18000);
    const input = graph.gain(micFilter, 1);
    const ambienceFilter = graph.filter(input, 'lowpass', this.holdingBreath ? 1050 : 18000);
    const ambience = graph.gain(ambienceFilter, 0);
    const pressure = graph.gain(ambienceFilter, 0);
    const exteriorLevel = graph.gain(input, 1);
    const exterior = graph.filter(exteriorLevel, 'lowpass', 18000);
    const reflectionDuck = graph.gain(micFilter, 1);
    const damping = graph.filter(reflectionDuck, 'lowpass', 2650);
    const reflections = graph.gain(damping, 1);
    const send = (impulse?: AudioBuffer) => {
      const level = graph.own(ctx.createGain());
      level.gain.value = 0;
      const convolver = impulse && ctx.createConvolver?.();
      if (convolver) {
        graph.own(convolver);
        convolver.normalize = false;
        convolver.buffer = impulse;
        convolver.connect(reflections);
        level.connect(convolver);
        input.connect(level);
      }
      return level;
    };
    const concrete = typeof ctx.createConvolver === 'function' ? bunkerImpulse(ctx) : undefined;
    return { input, ambience, ambienceFilter, pressure, bedLevel: graph.gain(ambience, 0), exterior, exteriorLevel,
      concreteSend: send(concrete), dampedSend: send(concrete && linedImpulse(ctx, concrete)),
      ductSend: send(concrete && ductImpulse(ctx)), damping, reflections, reflectionDuck, micFilter, micLevel };
  }

  private loop(buffer: AudioBuffer, output: AudioNode) {
    const source = this.buses.own(output.context.createBufferSource());
    source.buffer = buffer;
    source.loop = true;
    source.connect(output);
    this.beds.push(source);
    return source;
  }

  private buildBeds(out: GainNode) {
    const ctx = out.context, graph = this.buses;
    const air = graph.filter(graph.gain(out, 0.047), 'lowpass', 133);
    this.loop(airBuffer(ctx, 13.7), air);
    const ductAir = graph.filter(graph.gain(graph.pan(out, PIPE), 0.053), 'lowpass', 94);
    const turbulence = this.loop(this.noise!, ductAir);
    this.draft = graph.gain(graph.pan(out, VIEWPORT), 0);
    const grille = graph.filter(this.draft, 'bandpass', 510, 1.3);
    turbulence.connect(grille);
    this.beds.push(graph.modulator(ctx, air.frequency, 0.037, 24), graph.modulator(ctx, grille.frequency, 0.11, 72));
    this.beds.push(graph.oscillator(this.field!.pressure, 38), graph.oscillator(graph.gain(this.field!.pressure, 0.16), 76.2));

    const wall = graph.gain(graph.pan(out, DIESEL), 0);
    const level = graph.gain(wall, this.blackout ? 0 : 0.31);
    const muffle = graph.filter(level, 'lowpass', 128);
    const motor = this.loop(dieselBuffer(ctx), muffle);
    const strain = graph.own(ctx.createGain());
    strain.gain.value = this.overloaded ? 0.043 : 0;
    if (motor.playbackRate) {
      strain.connect(motor.playbackRate);
      this.beds.push(graph.oscillator(strain, 5.3, 'triangle'));
      motor.playbackRate.value = this.blackout ? 0.14 : this.overloaded ? 1.12 : 1;
    }
    this.beds.push(graph.modulator(ctx, muffle.frequency, 0.027, 19));
    const sump = graph.gain(graph.pan(out, SUMP), 0);
    if (ctx.createDelay) {
      const returnPath = graph.own(ctx.createDelay(0.1));
      returnPath.delayTime.value = 0.068;
      level.connect(returnPath);
      returnPath.connect(graph.filter(sump, 'lowpass', 540, 0.85));
    }
    const emergencyHum = graph.gain(graph.pan(out, PA['COR-02']), this.blackout ? 0.024 : 0);
    this.generator = { motor, level, wall, muffle, emergencyHum, strain, sump };
    this.beds.push(graph.oscillator(emergencyHum, 48), graph.oscillator(graph.gain(emergencyHum, 0.21), 96));

    for (const [zone, at, hz] of LAMPS) {
      const level = graph.gain(graph.pan(out, at), 0);
      this.ballasts.push({ zone, level, powered: false });
      this.beds.push(graph.oscillator(level, hz), graph.oscillator(graph.gain(level, 0.22), hz / 2));
      turbulence.connect(graph.filter(graph.gain(level, 0.48), 'bandpass', 680, 1.1));
    }

    const bodyLevel = graph.gain(this.mixBus!, 1);
    const heartLevel = graph.gain(bodyLevel, 0);
    this.body = { level: bodyLevel, breathLevel: graph.gain(bodyLevel, this.holdingBreath ? 0 : 1),
      heartLevel, heart: graph.filter(heartLevel, 'lowpass', this.holdingBreath ? 63 : 98, 0.55) };
    this.uv = graph.gain(this.field!.input, this.uvActive ? 0.009 : 0);
    this.beds.push(graph.oscillator(this.uv, 910, 'triangle'));
    this.servo = graph.gain(graph.pan(out, MONITOR), 0);
    this.overloadHum = graph.gain(graph.pan(out, PANEL), this.overloaded ? 0.064 : 0);
    this.beds.push(graph.oscillator(this.servo, 149, 'triangle'), graph.oscillator(graph.gain(this.servo, .18), 307),
      graph.oscillator(this.overloadHum, 100, 'triangle'), graph.oscillator(graph.gain(this.overloadHum, .34), 103));
  }

  private buildStrings(field: RoomField) {
    const ctx = field.input.context, graph = this.buses;
    const level = this.strings = graph.gain(field.ambience, 0);
    const bridge = graph.filter(level, 'lowpass', 240, 0.55);
    if (ctx.createDelay) {
      const chorus = graph.own(ctx.createDelay(0.04));
      chorus.delayTime.value = 0.016;
      bridge.connect(chorus);
      chorus.connect(graph.gain(level, 0.21));
      this.beds.push(graph.modulator(ctx, chorus.delayTime, 0.17, 0.0024));
    }
    for (const [hz, bowRate, detune] of [[36.71, 0.083, -5], [73.42, 0.117, 7]]) {
      const bow = graph.gain(bridge, 0.35);
      const string = graph.oscillator(bow, hz, 'sawtooth');
      const body = graph.oscillator(graph.gain(bow, 0.78), hz, 'triangle');
      this.beds.push(string, body, graph.modulator(ctx, bow.gain, bowRate, 0.14));
      if (body.detune) body.detune.value = detune;
      if (string.detune) this.beds.push(graph.modulator(ctx, string.detune, bowRate * 1.63, 3.4));
    }
  }

  private applyRoom(seconds: number) {
    const field = this.field;
    if (!field) return;
    const ctx = field.input.context, now = ctx.currentTime;
    const loft = this.zone === 'loft';
    const outside = this.zone === 'courtyard' || this.zone === 'guardhouse' || this.sceneMix === 'courtyard';
    const iso = !loft && !outside && this.room === 'ISO-06';
    const room = ROOMS[this.room];
    const wet = outside ? 0 : loft ? 0.035 : room.send;
    const lining = loft ? 'damped' : room.lining;
    const fade = iso ? Math.min(seconds, 0.035) : seconds;
    // Quench concrete already ringing on the other side of the isolation seal.
    ramp(field.reflections.gain, iso ? 0.22 : 1, now, fade);
    ramp(field.concreteSend.gain, lining === 'concrete' ? wet : 0, now, fade);
    ramp(field.dampedSend.gain, lining === 'damped' ? wet : 0, now, fade);
    ramp(field.ductSend.gain, lining === 'metal' ? wet : 0, now, fade);
    ramp(field.damping.frequency, loft ? 840 : room.dampingHz, now, fade);
    ramp(field.ambience.gain, iso || outside ? 0 : loft ? 0.035 : 1, now, fade);
    ramp(field.pressure.gain, iso && this.sceneMix === 'game' ? 0.012 : 0, now, seconds);
    ramp(field.exteriorLevel.gain, iso ? 0.045 : 1, now, seconds);
    ramp(field.exterior.frequency, iso ? 330 : Math.min(18000, ctx.sampleRate * 0.46), now, seconds);
    ramp(this.body!.level.gain, this.sceneMix === 'game' ? (iso ? 1.25 : 1) : 0, now, seconds);
    if (this.draft) ramp(this.draft.gain, this.room === 'DUCT-07' ? 0.066 : 0, now, seconds);
    if (this.generator) {
      const near = this.room === 'PWR-03', hall = this.room === 'COR-02';
      ramp(this.generator.wall.gain, near ? 1 : hall ? 0.43 : 0.12, now, seconds);
      ramp(this.generator.muffle.frequency, near ? 320 : hall ? 139 : 84, now, seconds);
      ramp(this.generator.sump.gain, near ? 0.23 : 0, now, seconds);
    }
  }

  updateListener(pos: Vector3, forward: Vector3, up?: Vector3): void {
    if (![pos.x, pos.y, pos.z, forward.x, forward.y, forward.z, up?.x ?? 0, up?.y ?? 1, up?.z ?? 0]
      .every(n => Number.isFinite(Math.fround(n)))) return;
    this.location[0] = pos.x; this.location[1] = pos.y; this.location[2] = pos.z;
    this.facing[0] = forward.x; this.facing[1] = forward.y; this.facing[2] = forward.z;
    this.up[0] = up?.x ?? 0; this.up[1] = up?.y ?? 1; this.up[2] = up?.z ?? 0;
    const room = roomAt(pos.x, pos.z);
    if (this.room !== room) {
      this.room = room;
      this.applyRoom(0.14);
    }
    this.expansion?.setListenerPose(this.location, this.facing);
    this.applyListener();
    for (const emitter of this.emitters.values()) {
      if (!emitter.occlusion) continue;
      const cutoff = this.threatCutoff(emitter.at);
      if (cutoff === emitter.cutoff) continue;
      emitter.cutoff = cutoff;
      approach(emitter.occlusion.frequency, cutoff, emitter.input.context.currentTime, 0.055);
    }
  }

  private applyListener() {
    const listener = this.ctx?.listener;
    if (!listener) return;
    this.placeRearMouth(...this.location);
    if (!listener.positionX || !listener.forwardX || !listener.upX) {
      listener.setPosition?.(...this.location);
      listener.setOrientation?.(...this.facing, ...this.up);
      return;
    }
    [listener.positionX.value, listener.positionY.value, listener.positionZ.value] = this.location;
    [listener.forwardX.value, listener.forwardY.value, listener.forwardZ.value] = this.facing;
    [listener.upX.value, listener.upY.value, listener.upZ.value] = this.up;
  }

  private placeRearMouth(x: number, y: number, z: number) {
    const mouth = this.rearMouth;
    if (!mouth) return;
    if (mouth.node.context.currentTime >= mouth.until) {
      mouth.graph.disconnect();
      this.rearMouth = undefined;
      return;
    }
    const [fx, fy, fz] = this.facing, [ux, uy, uz] = this.up;
    const rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    const side = mouth.side / (Math.hypot(rx, ry, rz) || 1);
    const back = 0.34 / (Math.hypot(fx, fy, fz) || 1);
    place(mouth.node, x - back * fx + side * rx, y - 0.035 - back * fy + side * ry, z - back * fz + side * rz);
  }

  private updateBody(horror: HorrorState) {
    const body = this.body!;
    const now = body.level.context.currentTime;
    const pulse = clamp((horror.heartbeatIntensity - 0.25) / 0.75, 0, 1);
    if ((pulse > 0) !== this.heartAudible) {
      this.heartAudible = pulse > 0;
      ramp(body.heartLevel.gain, this.heartAudible ? 1 : 0, now, 0.012);
    }
    if (this.heartAudible && now >= this.nextBeatAt) {
      const weight = (this.holdingBreath ? 0.14 : 0.26) * Math.sqrt(pulse) * between(0.88, 1);
      this.tone(58, 0.16, weight, { output: body.heart, endHz: 36, attack: 0.023 });
      this.tone(48, 0.125, weight * between(0.48, 0.61),
        { output: body.heart, delay: 0.19, endHz: 32, attack: 0.016 });
      this.nextBeatAt = now + 60 / (62 + 54 * pulse) * between(0.96, 1.05);
    }

    if (this.holdingBreath || now < this.nextBreathAt) return;
    const [x, eye, z] = this.location;
    const stalker = horror.stalker;
    const inCover = this.hideStyle !== undefined || eye < 1.24;
    const proximity = inCover && stalker?.active
      ? clamp(1 - Math.hypot(stalker.position[0] - x, stalker.position[2] - z) / 9, 0, 1) : 0;
    const strain = clamp(0.24 * horror.injuries + 0.65 * proximity + 0.15 * pulse, 0, 1);
    const pace = 1 + 0.63 * strain;
    const duration = (this.inhale ? between(1.18, 1.64) : between(1.66, 2.28)) / pace;
    const level = (0.039 + 0.15 * strain) * between(0.85, 1.05);
    this.breathStroke(this.inhale, duration, level, { output: body.breathLevel });
    const rest = this.inhale ? between(0.15, 0.36) : between(0.54, 1.18);
    this.nextBreathAt = now + duration + rest / pace;
    this.inhale = !this.inhale;
  }

  private updateStrings(horror: HorrorState, tense: boolean) {
    const strings = this.strings!;
    const target = tense ? 0.035 + 0.048 * clamp((horror.dread - 45) / 55, 0, 1)
      + (horror.stalker?.active ? 0.031 : 0) + (horror.escapeAlarmActive ? 0.023 : 0) : 0;
    if (target === this.stringTarget || (target > 0 && this.stringTarget > 0 && Math.abs(target - this.stringTarget) < 0.003)) return;
    ramp(strings.gain, target, strings.context.currentTime, tense ? 2.8 : 0.025);
    this.stringTarget = target;
  }

  private updateBallasts() {
    if (!this.ctx || !this.zones) return;
    const now = this.ctx.currentTime;
    for (const lamp of this.ballasts) {
      const powered = !this.blackout && this.zones[lamp.zone];
      if (powered === lamp.powered) continue;
      lamp.powered = powered;
      const level = lamp.level.gain;
      ramp(level, powered ? 0.013 : 0, now, 0.012);
      if (powered) {
        const strike = now + 0.055 + Math.random() * 0.05;
        scheduleValue(level, 0.002, strike, 'linear');
        scheduleValue(level, 0.017, strike + 0.026, 'linear');
        scheduleValue(level, 0.003, strike + 0.073, 'linear');
        scheduleValue(level, 0.0045, strike + 0.19, 'linear');
      }
    }
  }

  private setBlackout(active: boolean) {
    if (active === this.blackout) return;
    this.blackout = active;
    if (!this.generator) return;
    const { motor, level, emergencyHum } = this.generator;
    const now = level.context.currentTime;
    // Pitch and firing cadence fall together as the flywheel loses momentum.
    if (motor.playbackRate) {
      const runningRate = this.zones && isPowerOverloaded(this.zones) ? 1.12 : 1;
      ramp(motor.playbackRate, active ? 0.14 : runningRate, now, active ? 2.65 : 1.05, true);
    }
    ramp(level.gain, active ? 0 : 0.31, now, active ? DIESEL_COAST_SEC : 0.72);
    ramp(emergencyHum.gain, active ? 0.024 : 0, now, active ? 0.10 : 0.22);
    this.tone(126, 0.21, 0.47, { at: DIESEL, endHz: 53, delay: 0.045 });
    this.burst(650, 0.075, 0.48, { at: DIESEL, delay: 0.05 });
    this.updateBallasts();
  }

  updateAmbience(zones: Record<PowerZoneId, boolean>, horror: HorrorState, dt: number): void {
    this.zones = zones;
    this.stalkerPosition = horror.stalker?.position;
    // A momentary overload emits a trip even when the long stalker blackout is inactive.
    this.setBlackout(horror.blackoutActive || (this.ctx?.currentTime ?? 0) < this.coastUntil);
    this.updateBallasts();
    const overload = !this.blackout && isPowerOverloaded(zones);
    if (overload !== this.overloaded) {
      this.overloaded = overload;
      if (this.generator && this.overloadHum) {
        const now = this.overloadHum.context.currentTime;
        ramp(this.overloadHum.gain, overload ? 0.064 : 0, now, 0.12);
        ramp(this.generator.strain.gain, overload ? 0.043 : 0, now, 0.24);
        const rate = this.generator.motor.playbackRate;
        if (!this.blackout && rate) ramp(rate, overload ? 1.12 : 1, now, 0.56, true);
        if (overload) this.burst(183, 0.19, 0.28, { at: DIESEL, q: 1.5, endHz: 93, attack: 0.018 });
      }
    }
    if (!this.field || !this.isUnlocked()) return;
    this.updateBody(horror);
    const tense = horror.stalker?.active === true || horror.dread > 45 || horror.escapeAlarmActive === true;
    this.updateStrings(horror, tense);
    const elapsed = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    if (this.zone !== 'none' || this.sceneMix !== 'game') return;
    if (this.room === 'COR-02') {
      // The document timeline is the requestAnimationFrame clock driving the visible ripple.
      const frameTime = globalThis.document?.timeline?.currentTime;
      const time = (typeof frameTime === 'number' ? frameTime : performance.now()) / 1000;
      const cycle = Math.floor((time - DRIP_IMPACT) / DRIP_PERIOD);
      const age = time - (cycle * DRIP_PERIOD + DRIP_IMPACT);
      if (this.lastDripCycle !== cycle && age < Math.min(0.12, elapsed + 0.016)) this.waterDrop(0, 1);
      this.lastDripCycle = cycle;
    }
    const roomScare = (horror.pumpBlackoutSec ?? 0) > 0 || (horror.dormRattleSec ?? 0) > 0 || (horror.corridorLanternSec ?? 0) > 0;
    if (tense || this.blackout || roomScare || this.ctx!.currentTime < this.alarmUntil || this.room === 'ISO-06') {
      this.microIn = undefined;
      return;
    }
    this.microIn = (this.microIn ?? between(52, 108)) - elapsed;
    if (this.microIn <= 0) {
      this.playMicroCue();
      this.microIn = between(52, 108);
    }
  }

  private waterDrop(delay: number, weight: number) {
    const at = PUDDLE;
    const top = between(1160, 1560), bubble = between(top * 0.71, top * 0.86);
    const opts = { at, ambient: true, delay };
    this.tone(bubble, between(0.047, 0.094), weight * between(0.063, 0.12), { ...opts, endHz: top, attack: 0.006 });
    this.burst(between(660, 1050), between(0.073, 0.16), weight * between(0.12, 0.24),
      { ...opts, delay: delay + between(0.006, 0.018), attack: 0.012, endHz: between(330, 550) });
  }

  private distantSource(a: Point, b: Point): Point {
    const [x, , z] = this.location;
    const da = Math.hypot(a[0] - x, a[2] - z), db = Math.hypot(b[0] - x, b[2] - z);
    const useA = Math.min(da, db) > 6 ? Math.random() < 0.5 : da > db;
    return scatter(useA ? a : b, 0.4, 0.09);
  }

  private playMicroCue() {
    if (!this.microBag.length) this.microBag = MICRO_CUES.map((_, i) => i);
    const choices = this.microBag.filter(i => i !== this.lastMicroCueIdx);
    const idx = choices[Math.floor(Math.random() * choices.length)];
    this.microBag.splice(this.microBag.indexOf(idx), 1);
    this.lastMicroCueIdx = idx;
    const [x, , z] = this.location;
    const pitch = between(0.88, 1.12);
    switch (MICRO_CUES[idx]) {
      case 'bulkhead groan': {
        const source = { at: this.distantSource(BULKHEAD, EXIT), ambient: true };
        this.tone(74 * pitch, 1.72, 0.14, { ...source, shape: 'triangle', attack: 0.44, hold: 0.25, endHz: 61 * pitch });
        this.burst(228 * pitch, 1.25, 0.23, { ...source, delay: 0.12, attack: 0.36, q: 2.1, endHz: 154 });
        break;
      }
      case 'pipe sigh': {
        const source = { at: this.distantSource(PIPE, [5.4, 2.84, 7.8]), ambient: true };
        this.burst(530 * pitch, 1.32, 0.29, { ...source, q: 2.5, attack: 0.32, hold: 0.16, endHz: 255 });
        this.tone(163 * pitch, 0.82, 0.039, { ...source, delay: 0.14, attack: 0.22, endHz: 151 * pitch });
        break;
      }
      case 'plaster grain': {
        const at = scatter([x, 0.04, z], 1.65);
        this.burst(1310 * pitch, 0.028, 0.073, { at: [at[0], 2.8, at[2]], ambient: true });
        const delay = between(0.59, 0.76);
        this.burst(920 * pitch, 0.042, 0.14, { at, ambient: true, delay });
        this.tone(670 * pitch, 0.034, 0.031, { at, ambient: true, delay: delay + 0.072, endHz: 490 });
        break;
      }
      case 'door latch': {
        const source = { at: this.distantSource(DORM_DOOR, [4.95, 1.15, 0]), ambient: true };
        this.burst(645 * pitch, 0.065, 0.23, source);
        this.tone(289 * pitch, 0.13, 0.105, { ...source, delay: 0.041, endHz: 240 });
        break;
      }
      case 'overhead steps': {
        const at = scatter([x, 4.4, z], 1.2, 0.14);
        const next: Point = [at[0] + between(0.5, 0.79), at[1], at[2] + between(-0.35, 0.35)];
        const gap = between(0.82, 1.17);
        this.tone(77 * pitch, 0.21, 0.062, { at, ambient: true, attack: 0.023, endHz: 38 });
        this.tone(69 * pitch, 0.24, 0.045, { at: next, ambient: true, delay: gap, attack: 0.031, endHz: 35 });
        this.burst(238, 0.16, 0.085, { at: next, ambient: true, delay: gap + 0.038, endHz: 126 });
        break;
      }
      case 'vent louver': {
        const source = { at: this.distantSource(PA['DOR-04'], PA['DUCT-07']), ambient: true };
        this.burst(183, 0.77, 0.14, { ...source, attack: 0.18, endHz: 114 });
        for (const delay of [0.12, between(0.21, 0.25), between(0.32, 0.39)]) {
          this.tone(between(244, 285), 0.11, between(0.048, 0.082), { ...source, delay, shape: 'triangle', endHz: 217 });
        }
        break;
      }
      case 'tool clink': {
        const source = { at: this.distantSource(DIESEL, DECK), ambient: true };
        this.tone(407 * pitch, 0.29, 0.11, source);
        this.tone(863 * pitch, 0.14, 0.039, { ...source, delay: 0.006 });
        this.burst(710, 0.037, 0.15, source);
        break;
      }
      case 'rubber drag': {
        const source = { at: this.distantSource([5.4, 0.08, -0.5], [18.1, 0.08, 0.6]), ambient: true };
        this.burst(430 * pitch, 1.22, 0.28, { ...source, attack: 0.21, hold: 0.36, endHz: 225 });
        this.burst(740 * pitch, 0.53, 0.12, { ...source, delay: 0.41, attack: 0.15, endHz: 390 });
        break;
      }
      case 'grate flex': {
        const source = { at: this.distantSource([9.2, 0.08, 6.8], [13.6, 0.08, -8.3]), ambient: true };
        this.tone(145 * pitch, 0.63, 0.11, { ...source, shape: 'triangle', attack: 0.19, endHz: 106 });
        this.burst(364 * pitch, 0.29, 0.14, { ...source, delay: 0.12, attack: 0.072, endHz: 238 });
        this.tone(191 * pitch, 0.13, 0.051, { ...source, delay: 0.68, endHz: 173 });
        break;
      }
      case 'room resonance': {
        const source = { at: this.distantSource(PA['ARC-05'], PA['CR-01']), ambient: true };
        this.tone(83 * pitch, 2.24, 0.103, { ...source, attack: 0.62, hold: 0.21 });
        this.burst(158 * pitch, 1.63, 0.17, { ...source, delay: 0.12, q: 3.1, attack: 0.41, endHz: 118 });
        break;
      }
    }
  }

  private threatCutoff([x, y, z]: Point) {
    const [lx, ly, lz] = this.location;
    const distance = Math.hypot(x - lx, y - ly, z - lz);
    const throughDoor = roomAt(x, z) !== this.room;
    return 50 * Math.round((730 + (throughDoor ? 2650 : 6600) / (1 + 0.24 * distance)) / 50);
  }

  private emitterAt(at: Point, ambient = false, threat = false): Emitter {
    const key = (ambient ? 'air/' : threat ? 'chen/' : '') + at.join(',');
    let emitter = this.emitters.get(key);
    if (!emitter) {
      const field = this.field!;
      const output = ambient ? field.ambience : roomAt(at[0], at[2]) === 'ISO-06' ? field.input : field.exterior;
      const graph = new AudioGraph(), panner = graph.pan(output, at);
      const cutoff = threat ? this.threatCutoff(at) : 0;
      const occlusion = threat ? graph.filter(panner, 'lowpass', cutoff, 0.6) : undefined;
      if (threat) { panner.refDistance = 1.35; panner.rolloffFactor = 1; }
      emitter = { graph, input: occlusion ?? panner, cutoff, occlusion, at: [...at], key, voices: 0 };
      this.emitters.set(key, emitter);
    }
    emitter.voices++;
    return emitter;
  }

  private track(source: AudioScheduledSourceNode, release: () => void, envelope?: GainNode) {
    const finish = () => {
      source.onended = null;
      this.sources.delete(source);
      release();
    };
    this.sources.set(source, { release: finish, envelope });
    source.onended = finish;
  }

  private pulse(hz: number, duration: number, level: number, noise: boolean,
    options: PulseOptions) {
    const ctx = this.ctx, output = options.output ?? this.field?.input;
    if (!ctx || !this.noise || !output || ctx.state !== 'running' || !Number.isFinite(level) || level <= 0) return;
    const at = ctx.currentTime + (options.delay ?? 0);
    const graph = new AudioGraph();
    const emitter = options.at && this.emitterAt(options.at, options.ambient, options.threat);
    const env = graph.gain(emitter?.input ?? output, 0);
    const attack = Math.min(duration * 0.8, options.attack ?? 0.003);
    scheduleValue(env.gain, 0, at);
    scheduleValue(env.gain, level, at + attack, 'linear');
    if (options.hold) scheduleValue(env.gain, level * 0.88, at + attack + options.hold, 'linear');
    const releaseEnd = at + duration - Math.min(0.006, 0.08 * duration);
    scheduleValue(env.gain, level * 0.008, releaseEnd, 'exp');
    scheduleValue(env.gain, 0, at + duration, 'linear');
    let source: OscillatorNode | AudioBufferSourceNode;
    let filter: BiquadFilterNode | undefined;
    if (noise) {
      const src = graph.own(ctx.createBufferSource());
      src.buffer = this.noise!;
      filter = graph.filter(env, 'bandpass', hz, options.q ?? 0.7);
      if (options.endHz) {
        scheduleValue(filter.frequency, hz, at);
        scheduleValue(filter.frequency, options.endHz, at + duration, 'exp');
      }
      src.connect(filter);
      src.start(at, between(0, this.noise!.duration - duration));
      source = src;
    } else {
      if (options.lowpass) filter = graph.filter(env, 'lowpass', options.lowpass, 0.55);
      const osc = graph.oscillator(filter ?? env, hz, options.shape);
      scheduleValue(osc.frequency, hz, at);
      if (options.crestHz) scheduleValue(osc.frequency, options.crestHz, at + attack, 'exp');
      scheduleValue(osc.frequency, options.endHz ?? hz, at + duration, 'exp');
      osc.start(at);
      source = osc;
    }
    this.track(source, () => {
      graph.disconnect();
      if (emitter && --emitter.voices === 0) {
        emitter.graph.disconnect();
        this.emitters.delete(emitter.key);
      }
      options.onEnd?.();
    }, env);
    source.stop?.(at + duration);
  }

  private tone(hz: number, duration: number, level: number, opts: PulseOptions = {}) {
    this.pulse(hz, duration, level, false, opts);
  }
  private burst(hz: number, duration: number, level: number, opts: PulseOptions = {}) {
    this.pulse(hz, duration, level, true, opts);
  }

  private breathStroke(inhale: boolean, duration: number, level: number, opts: PulseOptions) {
    const mouth = between(0.95, 1.05);
    const shape = { ...opts, attack: duration * (inhale ? 0.47 : 0.23), hold: duration * 0.16 };
    this.burst(620, duration, level, { ...shape, q: 1.45, endHz: (inhale ? 684 : 509) * mouth });
    this.burst(1380, duration, level * (inhale ? 0.43 : 0.26),
      { ...shape, q: 2.1, endHz: (inhale ? 1450 : 1090) * mouth });
  }

  private holdBreath(seconds: number) {
    const breath = this.body!.breathLevel, now = breath.context.currentTime;
    this.inhale = false;
    this.nextBreathAt = Math.max(this.nextBreathAt, now + seconds);
    ramp(breath.gain, 0, now, 0.025);
    if (this.holdingBreath) return;
    scheduleValue(breath.gain, 0, this.nextBreathAt);
    scheduleValue(breath.gain, 1, this.nextBreathAt + 0.08, 'linear');
  }

  playFootstep(surface: 'concrete' | 'grate', crouch: boolean, floor = 0): void {
    if (!this.isUnlocked() || !this.field || !Number.isFinite(Math.fround(floor))) return;
    const { weight, side, pitch, grit, roll, attack, run } = this.boots.next(this.ctx!.currentTime, crouch);
    const heel = (crouch ? 77 : 91 + 9 * run) * pitch;
    const length = Math.hypot(this.facing[0], this.facing[2]) || 1;
    const fx = this.facing[0] / length, fz = this.facing[2] / length;
    const at: Point = [this.location[0] - fz * side, floor + .07, this.location[2] + fx * side];
    const toe: Point = [at[0] + 0.18 * fx, floor + .035, at[2] + 0.18 * fz];
    this.tone(heel, 0.14 + 0.03 * grit, 0.27 * weight, { at, endHz: heel * 0.46, attack });
    const edge = (crouch ? 0.7 : 1 + 0.18 * run) * pitch;
    this.burst((420 + 110 * grit) * edge, 0.095, (0.39 - 0.18 * grit) * weight,
      { at: toe, delay: roll, endHz: 245 * edge, attack });
    if (surface === 'grate') {
      const bar = (302 + 25 * grit) * pitch;
      this.tone(bar, between(0.16, 0.29), 0.105 * weight, { at, shape: 'triangle', endHz: bar * 0.93 });
      this.tone(bar * 2.47, 0.14, 0.038 * weight, { at: toe, delay: roll + 0.012 });
    } else {
      this.burst((1050 + 250 * grit) * edge, 0.068 + 0.04 * grit, (0.12 + 0.23 * grit) * weight,
        { at, delay: attack, endHz: 630 * edge });
      this.burst(1440 * edge, 0.036, 0.14 * grit * weight, { at: toe, delay: roll + 0.027 });
      if (this.room === 'COR-02' && this.zone === 'none' && this.sceneMix === 'game'
        && this.location[0] >= 9.2 && this.location[0] <= 11.2 && this.location[2] >= -0.3 && this.location[2] <= 0.7) {
        // Water squeezed out under the sole, then a small bead lifting at the toe.
        this.burst(1830 * edge, 0.095, 0.23 * weight, { at, attack, endHz: 870 * edge });
        this.tone(690 * pitch, 0.056, 0.073 * weight, { at: toe, delay: roll, endHz: 1160 * pitch });
      }
    }
  }
  playFlashlightClick(at?: Point): void {
    this.burst(between(1750, 2280), 0.022, 0.24, { at });
    this.tone(between(460, 540), 0.033, 0.065, { at, endHz: 295 });
  }
  playBreakerSwitch(heavy = false): void {
    this.burst(1600, 0.038, 0.34);
    this.tone(heavy ? 115 : 205, heavy ? 0.24 : 0.12, heavy ? 0.36 : 0.22, { endHz: 49, delay: 0.034 });
    this.burst(520, 0.095, 0.29, { delay: 0.038 });
  }
  playDoorUnlock(): void {
    this.burst(1750, 0.047, 0.22); this.tone(460, 0.16, 0.08, { endHz: 290, shape: 'triangle' });
    this.burst(460, 0.12, 0.45, { delay: 0.16 });
  }
  playDoorLocked(): void {
    this.tone(145, 0.12, 0.22, { endHz: 73 }); this.burst(860, 0.1, 0.3, { delay: 0.06 });
  }
  playPaperRustle(): void {
    for (let i = 0; i < 5; i++) this.burst(1600 + 1400 * Math.random(), 0.105, 0.16,
      { delay: i * 0.045, attack: 0.024 });
  }
  playKeypadBeep(ok = true): void {
    this.tone(ok ? 988 : 197, ok ? 0.095 : 0.23, 0.12, { shape: ok ? 'sine' : 'triangle' });
  }
  playTerminalKey(): void { this.burst(2200, 0.023, 0.19); this.tone(320, 0.031, 0.045); }
  playCctvSwitch(): void {
    this.burst(1960, .023, .26, { at: MONITOR });
    this.tone(355, .046, .10, { at: MONITOR, delay: .016, endHz: 173, shape: 'triangle' });
  }
  playCctvServo(active: boolean): void {
    if (this.servo) ramp(this.servo.gain, active ? .038 : 0, this.servo.context.currentTime, active ? .065 : .09);
  }
  playCctvStaticBurst(): void {
    this.burst(2300, .16, .86, { at: MONITOR, endHz: 720, q: .65 });
    this.steelHit(MONITOR, .038, .28, 140, .11);
  }
  playGrateLift(): void {
    this.steelHit(SUMP, 0, .40, 208, .16);
    this.burst(490, .68, .48, { at: SUMP, delay: .06, attack: .11, hold: .24, q: 2.3, endHz: 1040 });
    this.tone(143, .58, .18, { at: SUMP, delay: .12, attack: .11, shape: 'triangle', endHz: 91 });
    this.steelHit(SUMP, .79, .67, 117, .29);
  }
  playAlarmPulse(): void { this.klaxon(0.64, 0.76); }

  private klaxon(weight: number, duration: number, at?: Point) {
    if (!this.ctx || !this.isUnlocked()) return;
    this.alarmUntil = Math.max(this.alarmUntil, this.ctx.currentTime + duration);
    const horn = between(112, 118);
    const swell = { at, attack: duration * 0.24, hold: duration * 0.37 };
    this.tone(horn * 0.7, duration, 0.34 * weight,
      { ...swell, shape: 'sawtooth', lowpass: 480, crestHz: horn, endHz: horn * 0.83 });
    this.tone(horn * 1.06, duration, 0.14 * weight,
      { ...swell, shape: 'triangle', lowpass: 610, crestHz: horn * 1.49, endHz: horn * 1.24 });
    this.burst(315, duration * 0.82, 0.16 * weight,
      { at, delay: 0.035, attack: duration * 0.20, hold: duration * 0.21, q: 1.4, endHz: 216 });
  }
  playBlastDoorOpen(opening = 1): void {
    const at = EXIT;
    this.tone(120, 0.4, 0.42, { endHz: 38, at });
    const travel=opening<.5?1.12:2.48;
    this.burst(790, travel, 0.54, { attack: 0.24, at });
    this.tone(51, travel+.16, 0.27, { endHz: 79, attack: 0.46, shape: 'triangle', at });
    this.burst(340, 0.32, 0.53, { delay: travel, at });
  }

  setCinematicMix(mode: SceneMix): void {
    this.sceneMix = mode;
    this.stopRainAmbience();
    this.stopSpeech();
    this.holdingBreath = false;
    this.hideStyle = undefined;
    const ctx = this.ctx;
    if (!ctx || !this.field) return;
    const now = ctx.currentTime;
    for (const [source, { envelope }] of this.sources) {
      if (!envelope) continue;
      ramp(envelope.gain, 0, now, .025);
      source.stop?.(now + .03);
    }
    const stationLevel = mode === 'game' ? 1 : mode === 'ending' ? .12 : 0;
    ramp(this.field.bedLevel.gain, stationLevel, now, .22);
    this.applyRoom(.22);
    if (this.strings) {
      this.stringTarget = 0;
      ramp(this.strings.gain, 0, now, .12);
    }
    if (mode === 'game' && this.body) {
      ramp(this.body.breathLevel.gain, 1, now, .09);
      ramp(this.body.heart.frequency, 98, now, .12);
    }
    ramp(this.field.ambienceFilter.frequency, Math.min(18000, ctx.sampleRate * .46), now, .15);
    ramp(this.field.micFilter.frequency, Math.min(18000, ctx.sampleRate * .46), now, .09);
    ramp(this.field.micLevel.gain, 1, now, .09);
  }

  playRainAmbience(intensity: number): void {
    const level = Number.isFinite(intensity) ? clamp(intensity, 0, 1) : 0;
    if (level === 0) { this.stopRainAmbience(); return; }
    const ctx = this.ctx;
    if (!ctx || !this.field || !this.isUnlocked()) return;
    if (!this.rain) {
      if (!this.rainBuffer) {
        let low = 0, mid = 0, high = 0;
        this.rainBuffer = seamlessBed(ctx, 5.31, () => {
          const white = between(-1, 1);
          low = .993 * low + .052 * white;
          mid = .94 * mid + .16 * white;
          high = .57 * high + .37 * white;
          return .51 * low + .47 * mid + .36 * high + .08 * white;
        });
      }
      const graph = new AudioGraph(), bus = graph.gain(this.field.input, 0);
      // Separate, decorrelated drops on the near rail and the far concrete return.
      const buffer = this.rainBuffer;
      let remaining = 2;
      const layers = [-1.72, 1.92].map((z, i) => {
        const panner = graph.pan(bus, [23.6 + i * 1.4, 2.9, z]);
        panner.refDistance = 3.8;
        const band = graph.filter(panner, 'bandpass', i ? 2450 : 890, .53);
        const source = graph.own(ctx.createBufferSource());
        source.buffer = buffer;
        source.loop = true;
        source.connect(band);
        source.start(ctx.currentTime, i * 2.13);
        this.track(source, () => { if (--remaining === 0) graph.disconnect(); });
        return source;
      });
      this.rain = {level: bus, layers, nextTap: ctx.currentTime + .22};
    }
    approach(this.rain.level.gain, level * 0.51, ctx.currentTime, 0.06);
    if(ctx.currentTime>=this.rain.nextTap) {
      const at:Point=[between(22.3,25.4),between(1.4,1.85),between(-1.22,1.22)];
      this.burst(1830,.044,.21*level,{at,endHz:735});
      this.tone(between(650,890),.079,.073*level,{at,endHz:1100});
      this.rain.nextTap=ctx.currentTime+between(.17,.55);
    }
  }

  stopRainAmbience(): void {
    const rain = this.rain;
    if (!rain) return;
    this.rain = undefined;
    const now = rain.level.context.currentTime;
    ramp(rain.level.gain, 0, now, .06);
    for (const source of rain.layers) source.stop?.(now + .065);
  }

  playAirlockTrapSlam(at: Point = [18.76,.58,.44]): void {
    this.steelHit(at,0,1.58,74,.81);
    this.burst(240,.29,1.09,{at,endHz:68});
    this.steelHit(at,.083,.65,221,.34);
    this.burst(1770,.65,.40,{at,delay:.095,attack:.06,endHz:560});
  }
  playGateWireSnap(at: Point): void {
    this.steelHit(at, 0, .28, 532, .16);
    this.burst(2600, .032, .24, { at, delay:.048, endHz:840 });
  }

  playBodycamDrop(): void {
    const at:Point=[this.location[0],.07,this.location[2]];
    this.tone(105,.20,.91,{at,endHz:31});
    this.burst(316,.092,1.65,{output:this.mixBus,endHz:80});
    this.burst(1790,.039,.63,{at,endHz:770});
    this.steelHit(at,.14,.36,470,.076);
    this.burst(1170,.044,.32,{at,delay:.27,endHz:490});
  }

  playBodycamPowerOff(): void {
    this.burst(2640,.021,.56,{output:this.mixBus});
    this.tone(310,.065,.17,{output:this.mixBus,endHz:86,delay:.011});
    this.tone(1110,.19,.058,{output:this.mixBus,endHz:168,shape:'triangle',lowpass:1480});
  }

  playBarRattle(intensity:number): void {
    if (!Number.isFinite(intensity) || intensity <= 0) return;
    const weight = Math.min(intensity, 1);
    for(const [delay,hz] of [[0,149],[.095,212],[.235,161],[.38,133]]) {
      this.steelHit(VIEWPORT,delay,.54*weight,hz,.23);
      this.burst(670,.085,.23*weight,{at:VIEWPORT,delay,endHz:280});
    }
    this.tone(78,.41,.28*weight,{at:VIEWPORT,delay:.54,endHz:54});
  }

  playSealedLoftKnock(): void {
    this.steelHit(LOFT,0,1.15,80,.51);
    this.steelHit(LOFT,.24,.85,96,.35);
  }

  playPhonePickupDistant(): void {
    const at:Point=[15.3,1.55,-1.72];
    for(const delay of [0,.19]) {
      this.tone(422,.14,.16,{at,delay,shape:'triangle',lowpass:695,attack:.026});
      this.tone(459,.14,.074,{at,delay,lowpass:690});
    }
    this.burst(680,.049,.38,{at,delay:.48,endHz:290});
    this.tone(447,.37,.09,{at,delay:.51,attack:.04,endHz:441});
  }

  playEndingHeartbeat(weight:number): void {
    this.tone(57,.18,.29*weight,{output:this.mixBus,endHz:34,attack:.033});
    this.tone(46,.15,.15*weight,{output:this.mixBus,endHz:29,delay:.20,attack:.022});
  }

  playEndingBoot(x:number,y:number,z:number,weight:number): void { this.wetBoot([x,y,z],0,weight); }
  playWheelMount(): void {
    this.steelHit(EXIT, 0, 0.76, 157, 0.28);
    this.burst(710, 0.37, 0.28, { at: EXIT, delay: 0.14, attack: 0.09, endHz: 330 });
    this.steelHit(EXIT, 0.48, 0.53, 218, 0.18);
  }

  playWheelCrankTick(progress: number): void {
    const load = Number.isFinite(progress) ? clamp(progress, 0, 1) : 0;
    const tooth = (74 + 19 * load) * between(0.98, 1.02);
    const travel = between(0.13, 0.20);
    this.tone(tooth, travel + 0.09, 0.21, { at: EXIT, shape: 'triangle', attack: 0.033, endHz: tooth * 0.83 });
    this.burst(tooth * 5.3, travel, 0.41, { at: EXIT, attack: 0.028, hold: 0.038, endHz: tooth * 7.2 });
    this.steelHit(EXIT, travel, 0.33, tooth * 1.76, 0.16);
  }
  playWheelCrankRelease(): void {
    this.steelHit(EXIT, 0, .78, 114, .32);
    this.tone(76, .24, .20, { at: EXIT, delay: .025, endHz: 41 });
  }

  playHideEnter(style: 'locker' | 'bunk' | 'desk' = 'desk'): void {
    this.hideStyle = style;
    if (!this.body || !this.isUnlocked()) return;
    const at = scatter(this.location, 0.29, 0.11);
    if (style === 'locker') {
      this.burst(between(440, 570), 0.58, 0.24, { at, attack: 0.11, hold: 0.13, q: 2.5, endHz: 288 });
      this.tone(204, 0.42, 0.083, { at, shape: 'triangle', attack: 0.083, endHz: 157 });
      this.steelHit(at, 0.49, 0.16, 238, 0.12);
    } else {
      const bunk = style === 'bunk';
      this.burst(bunk ? 570 : 415, between(0.42, 0.61), 0.26, { at, attack: 0.12, hold: 0.09, endHz: 265 });
      this.tone(bunk ? 172 : 99, bunk ? 0.39 : 0.21, 0.084,
        { at, delay: 0.15, shape: 'triangle', attack: 0.064, endHz: bunk ? 131 : 71 });
    }
    this.burst(420, 0.22, 0.06, { output: this.body!.level, attack: 0.05, endHz: 250, delay: 0.07 });
  }

  playHideExit(silent = false): void {
    const locker = this.hideStyle === 'locker';
    this.hideStyle = undefined;
    if (silent || !this.isUnlocked()) return;
    const at = scatter(this.location, 0.25);
    this.burst(between(510, 810), between(0.21, 0.34), 0.19, { at, attack: 0.058, endHz: 340 });
    if (locker) this.steelHit(at, 0.052, 0.13, 286, 0.083);
    else this.burst(410, 0.14, 0.13, { at, delay: 0.12, endHz: 260 });
  }

  playBreathHoldStart(): void {
    this.holdingBreath = true;
    if (!this.body || !this.isUnlocked()) return;
    const now = this.body.level.context.currentTime;
    approach(this.field!.ambienceFilter.frequency, 1050, now, 0.095);
    ramp(this.body.breathLevel.gain, 0, now, 0.055);
    ramp(this.body.heart.frequency, 63, now, 0.16);
    this.breathStroke(true, 0.16, 0.075, { output: this.body.level });
    this.burst(360, 0.08, 0.034, { output: this.body.level, endHz: 210, delay: 0.12 });
  }

  playBreathRelease(): void {
    this.holdingBreath = false;
    if (!this.body || !this.isUnlocked()) return;
    const now = this.body.level.context.currentTime;
    approach(this.field!.ambienceFilter.frequency, Math.min(18000, this.body.level.context.sampleRate * 0.46), now, 0.16);
    ramp(this.body.breathLevel.gain, 1, now, 0.12);
    ramp(this.body.heart.frequency, 98, now, 0.18);
    this.breathStroke(false, 0.68, 0.082, { output: this.body.level });
    this.inhale = true;
    this.nextBreathAt = now + 0.75;
  }

  playBreathGasp(): void {
    this.holdingBreath = false;
    if (!this.body || !this.isUnlocked()) return;
    const output = this.body.level, now = output.context.currentTime;
    approach(this.field!.ambienceFilter.frequency, Math.min(18000, output.context.sampleRate * 0.46), now, 0.08);
    ramp(this.body.breathLevel.gain, 1, now, 0.12);
    ramp(this.body.heart.frequency, 98, now, 0.09);
    this.burst(980, 0.32, 0.37, { output, attack: 0.027, hold: 0.046, endHz: 1630 });
    this.breathStroke(true, 0.44, 0.23, { output, delay: 0.11 });
    this.inhale = false;
    this.nextBreathAt = now + 0.72;
  }
  playBulkheadSeal(choice: BulkheadChoice): void {
    if (choice === 'none') return;
    if (choice !== 'SEAL_SHEN') this.steelHit([12.36, 1.18, -6.90], .47, .91, 127, .32);
    if (choice !== 'SEAL_CHEN') this.steelHit([12.36, 1.18, -7.66], choice === 'SEAL_BOTH' ? .64 : .47, .96, 94, .39);
    this.tone(84, 1.62, 0.43, { at: BULKHEAD, shape: 'triangle', attack: 0.21, hold: 0.71, endHz: 47 });
    this.burst(580, 1.58, 0.55, { at: BULKHEAD, attack: 0.17, hold: 0.75, endHz: 260 });
    this.steelHit(BULKHEAD, 1.54, 1.15, 73, 0.72);
    this.steelHit(BULKHEAD, 1.85, 0.67, 169, 0.21);
  }
  playLoftHatch(action: 'open' | 'breach' | 'close'): void {
    if (!this.field || !this.isUnlocked()) return;
    if (action === 'open') {
      this.steelHit(LOFT, 0, 0.56, 295, 0.16);
      this.burst(520, 0.48, 0.36, { at: LOFT, delay: 0.14, q: 2.8, attack: 0.08, endHz: 310 });
      this.tone(168, 0.42, 0.16, { at: LOFT, delay: 0.15, shape: 'triangle', attack: 0.06, endHz: 118 });
      this.steelHit(LOFT, 0.52, 0.52, 224, 0.22);
      this.steelHit([LOFT[0], 1.55, LOFT[2] - 0.38], 0.84, 0.68, 178, 0.28);
      this.steelHit([LOFT[0], 0.14, LOFT[2] - 0.38], 1.18, 0.58, 134, 0.24);
    } else if (action === 'breach') {
      this.steelHit(LOFT, 0, 0.95, 198, 0.32);
      this.burst(880, 0.22, 0.55, { at: LOFT, delay: 0.02, endHz: 340 });
      this.steelHit(LOFT_FLOOR, 0.34, 1.55, 86, 0.92);
      this.burst(320, 0.34, 1.05, { at: LOFT_FLOOR, delay: 0.34, endHz: 96 });
      this.steelHit(LOFT_FLOOR, 0.55, 0.72, 132, 0.38);
      this.steelHit(LOFT_FLOOR, 0.71, 0.42, 168, 0.21);
    } else {
      this.steelHit([LOFT[0], 1.60, LOFT[2] - 0.38], 0, 0.48, 215, 0.22);
      this.burst(640, 0.32, 0.28, { at: LOFT, delay: 0.08, endHz: 420 });
      this.steelHit(LOFT, 0.44, 1.02, 92, 0.54);
      this.burst(240, 0.24, 0.66, { at: LOFT, delay: 0.44, endHz: 88 });
      this.steelHit(LOFT, 0.68, 0.46, 310, 0.14);
    }
  }
  playUvHum(active: boolean): void {
    this.uvActive = active;
    if (this.uv) approach(this.uv.gain, active ? 0.009 : 0, this.uv.context.currentTime, 0.06);
  }

  private steelHit(at: Point, delay: number, weight: number, hz: number, tail: number, threat = false) {
    const body = hz * between(0.966, 1.034);
    const source = { at, delay, threat };
    this.tone(body, tail, 0.46 * weight, { ...source, endHz: body * 0.87, attack: 0.009 });
    this.tone(body * 2.71, tail * 0.76, 0.14 * weight, { ...source, endHz: body * 2.64 });
    this.tone(body * between(4.65, 5.13), tail * 0.41, 0.054 * weight, source);
    this.burst(360 + body * 4.7, between(0.039, 0.077), 0.51 * weight, source);
  }

  private wetBoot(at: Point, delay: number, weight: number, threat = false) {
    const heel = between(77, 115);
    const source = { at, delay, threat };
    this.tone(heel, between(0.18, 0.26), 0.48 * weight, { ...source, attack: 0.012, endHz: between(35, 46) });
    this.burst(between(365, 535), 0.15, between(0.40, 0.58) * weight, { ...source, endHz: 220 });
    this.burst(between(690, 1130), between(0.12, 0.20), 0.31 * weight,
      { ...source, delay: delay + between(0.072, 0.15), attack: 0.023, endHz: 430 });
  }

  private paperSlide(at: Point, weight: number) {
    this.burst(1780, 0.37, 0.51 * weight, { at, attack: 0.09, hold: 0.07, endHz: 3600 });
    this.burst(920, 0.29, 0.29 * weight, { at, delay: 0.052, attack: 0.06, endHz: 530 });
    this.burst(3850, 0.049, 0.37 * weight, { at, delay: 0.31 });
  }

  private smokerCough(source: PulseOptions, weight: number, delay = 0) {
    const throat = between(0.91, 1.06);
    this.breathStroke(true, 0.17, 0.24 * weight, { ...source, delay });
    for (const [gap, length, force] of [[0.18, between(0.15, 0.20), 1], [between(0.41, 0.49), 0.26, 0.62]]) {
      const onset = delay + gap;
      this.burst(820 * throat, length, 0.59 * weight * force, { ...source, delay: onset, q: 1.4, endHz: 420, hold: 0.028 });
      this.burst(1410 * throat, length * 0.75, 0.23 * weight * force, { ...source, delay: onset + 0.018, q: 2.2, endHz: 930 });
      this.tone(132 * throat, length, 0.13 * weight * force, { ...source, delay: onset + 0.012, shape: 'triangle', endHz: 75 });
    }
  }

  private hornSquelch(at: Point, closing: boolean, weight: number) {
    const tail = closing ? 0.083 : 0.043;
    this.burst(closing ? 890 : 2310, closing ? 0.11 : 0.082, 0.44 * weight,
      { at, attack: 0.007, q: 1.4, endHz: closing ? 2240 : 760 });
    // The phenolic diaphragm rings after the relay opens, even in a dead room.
    this.burst(1320, 0.19, 0.21 * weight, { at, delay: tail, q: 4.2, endHz: 1250 });
    this.tone(1810, 0.115, 0.032 * weight, { at, delay: tail, endHz: 1770 });
  }

  private handsetClick(at: Point, closing: boolean) {
    this.burst(closing ? 690 : 820, 0.046, 0.32, { at, q: 2.7, endHz: 520 });
    this.tone(closing ? 286 : 348, 0.067, 0.11, { at, endHz: 241, delay: 0.012 });
  }

  playIntercomStart(channel: IntercomChannel, brief = false): void {
    if (channel === 'pa_intercom' && !this.chenPaLive) return;
    if (brief) {
      if (channel === 'pa_intercom') {
        this.hornSquelch(PA[this.room], false, 0.46);
      } else if (channel === 'duct_handset') {
        this.handsetClick(HANDSET, false);
      } else {
        // Air reaches the isolation-side vent even with the handset off-hook.
        const at: Point = this.room === 'ISO-06' ? [4.58, 1.72, -9.8] : SLOT;
        this.breathStroke(false, 0.55, 0.19, { at });
      }
      return;
    }
    this.stopSpeech();
    const at = channel === 'pa_intercom' ? PA[this.room] : channel === 'duct_handset' ? HANDSET : SLOT;
    this.intercom = { channel, at };
    if (channel === 'slot_whisper') { this.paperSlide(at, 0.66); return; }
    if (channel === 'duct_handset') {
      this.handsetClick(at, false);
      return;
    }
    this.hornSquelch(at, false, 1);
    this.smokerCough({ at }, 0.49, 0.24);
  }

  playIntercomEnd(): void {
    this.stopSpeech();
    const { channel, at } = this.intercom ?? { channel: 'pa_intercom', at: PA[this.room] };
    this.intercom = undefined;
    if (channel === 'duct_handset') this.handsetClick(at, true);
    else if (channel === 'pa_intercom' && this.chenPaLive) this.hornSquelch(at, true, 0.84);
  }

  setTtsEnabled(enabled: boolean): void {
    this.ttsEnabled = enabled;
    if (!enabled) this.stopSpeech();
  }

  stopSpeech() {
    if (!this.utterance) return;
    this.utterance = undefined;
    try {
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel?.();
    } catch { /* The platform speech service may already have shut down. */ }
  }

  speakOptionalTts(text: string, speaker: 'CHEN' | 'SHEN' | 'GU'): void {
    if (!this.ttsEnabled || this.disposed || this.muted || this.volume === 0 || !text.trim() || typeof window === 'undefined') return;
    const previous = this.utterance;
    try {
      const synth = window.speechSynthesis;
      if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;
      const line = new window.SpeechSynthesisUtterance(text);
      const chen = speaker !== 'SHEN';
      line.lang = /[\u3400-\u9fff]/u.test(text) ? 'zh-CN' : window.navigator.language;
      const locale = line.lang.split('-')[0].toLowerCase();
      const voices = (synth.getVoices?.() ?? []).filter(voice => voice.lang.toLowerCase().startsWith(locale));
      const preferred = chen ? /yunxi|yunyang|yunjian|kangkang|yunfeng|david|daniel|\bmale\b/i
        : /xiaoxiao|huihui|ting.?ting|mei.?jia|yaoyao|samantha|zira|\bfemale\b/i;
      line.voice = voices.find(v => v.localService && preferred.test(v.name))
        ?? voices.find(v => preferred.test(v.name)) ?? voices.find(v => v.localService) ?? voices[0] ?? null;
      line.pitch = speaker === 'GU' ? 0.87 : chen ? 0.70 : 0.92;
      line.rate = speaker === 'GU' ? 0.96 : chen ? 0.83 : 1.04;
      // Platform speech has its own output, so mirror the master trim here.
      line.volume = this.volume * MASTER_TRIM * (chen ? 0.74 : 0.52);
      line.onend = line.onerror = () => { if (this.utterance === line) this.utterance = undefined; };
      this.utterance = line;
      synth.speak(line);
    } catch {
      // Some embedded browsers expose speechSynthesis without an installed service.
      this.utterance = previous;
    }
  }

  playHorrorEvent(event: HorrorEvent | (Omit<HorrorEvent, 'type' | 'roomId'> & { type: 'stalker_grab_hit'; roomId: 'SUR-08' | 'GATE-09' }), playerPos: Vector3): void {
    if (event.type === 'blackout_start' || event.type === 'blackout_end') {
      const trip = event.type === 'blackout_start';
      this.coastUntil = trip && this.ctx ? this.ctx.currentTime + DIESEL_COAST_SEC : 0;
      this.setBlackout(trip);
    }
    if (!this.field || !this.isUnlocked()) return;
    const weight = 0.45 + 0.55 * clamp(event.intensity, 0, 1);
    const position = event.position;
    switch (event.type) {
      case 'exit_slam': {
        const at = position ?? EXIT;
        this.steelHit(at, 0, 1.95 * weight, 78, 1.25);
        this.burst(245, 0.49, 1.30 * weight, { at, endHz: 83, hold: 0.048 });
        this.steelHit(at, 0.29, 1.08 * weight, 142, 0.49);
        this.steelHit(at, 0.53, 0.92 * weight, 101, 0.62);
        break;
      }
      case 'slot_note_slide': {
        const at = position ?? SLOT;
        this.paperSlide(at, weight);
        this.wetBoot([at[0] + 0.18, 0.09, at[2] - 0.9], 0.39, 0.36 * weight);
        this.wetBoot([at[0] + 0.32, 0.09, at[2] - 2.35], 0.64, 0.24 * weight);
        break;
      }
      case 'pipe_triple_knock': {
        const at = position ?? PIPE;
        const pipeY = event.roomId === 'DUCT-07' ? 2.43 : 2.78;
        for (const [index, delay] of [0, 0.48, 0.65].entries()) {
          this.steelHit(at, delay, (index === 0 ? 0.91 : 0.76) * weight, 174, 0.43);
          // A second, thinner return travels down the overhead pipe with each blow.
          this.tone(504, 0.58, 0.14 * weight, { at: [at[0] - 1.8, pipeY, at[2]], delay: delay + 0.024, endHz: 498 });
        }
        break;
      }
      case 'glass_figure_loom': {
        const at = position ?? GLASS;
        this.tone(83, 1.39, 0.21 * weight, { at, attack: 0.48, hold: 0.17, endHz: 69, shape: 'triangle' });
        this.tone(126, 1.25, 0.13 * weight, { at, attack: 0.39, endHz: 116 });
        this.burst(369, 1.05, 0.20 * weight, { at, q: 3.8, attack: 0.3, endHz: 272 });
        this.tone(131, 0.14, 0.27 * weight, { at, delay: 0.80, endHz: 67 });
        this.burst(516, 0.07, 0.23 * weight, { at, delay: 0.81 });
        break;
      }
      case 'blackout_start': {
        const at = position ?? DIESEL;
        this.burst(2570, 0.096, 1.26 * weight, { at, endHz: 690 });
        this.tone(163, 0.39, 0.85 * weight, { at, endHz: 33 });
        break;
      }
      case 'blackout_end': {
        const at = position ?? DIESEL;
        this.burst(2790, 0.039, 0.94 * weight, { at });
        this.steelHit(at, 0.042, 0.68 * weight, 203, 0.15);
        break;
      }
      case 'stalker_footsteps':
        this.wetBoot(position ?? this.stalkerPosition ?? [playerPos.x, 0.1, playerPos.z + 1.2], 0, weight, true);
        break;
      case 'crowbar_scrape': {
        const at = position ?? this.stalkerPosition ?? [13.7, 0.75, -2.12];
        const source = { at, threat: true };
        this.burst(between(1060, 1560), 1.43, 0.61 * weight, { ...source, q: 2.2, attack: 0.14, hold: 0.57, endHz: 670 });
        this.burst(between(1770, 2230), 0.81, 0.27 * weight, { ...source, q: 2.9, delay: 0.26, attack: 0.24, endHz: 1210 });
        this.tone(391, 1.16, 0.13 * weight, { ...source, shape: 'triangle', attack: 0.19, endHz: 294 });
        this.steelHit(at, 1.37, 0.40 * weight, 185, 0.21, true);
        break;
      }
      case 'door_pounding': {
        const at = position ?? (event.roomId === 'DUCT-07' ? BULKHEAD : [14, 1.38, -2.18]);
        for (const [i, delay] of [0, 0.36, 0.87].entries()) {
          this.steelHit(at, delay, (i === 2 ? 1.45 : 1.12) * weight, 94 - 6 * i, 0.61, true);
          this.burst(286, 0.20, 0.63 * weight, { at, threat: true, delay: delay + 0.02, endHz: 107 });
        }
        break;
      }
      case 'stalker_grab_hit':
        this.grabHit(position ?? [playerPos.x, playerPos.y - 0.24, playerPos.z], weight);
        break;
      case 'cctv_figure_flash': {
        const at = position ?? PA[event.roomId];
        this.burst(1940, 0.033, 0.39 * weight, { at });
        this.tone(112, 0.21, 0.15 * weight, { at, endHz: 59 });
        break;
      }
      case 'intercom_cough':
        if (!this.chenPaLive) break;
        // The director also emits a cough at the exact pump-scare timestamp.
        // Its close-miked performance is already on the bulb's audio timeline.
        if (event.roomId === 'PWR-03' && event.timestampMs === this.pumpScareTimestamp) this.pumpScareTimestamp = undefined;
        else this.smokerCough({ at: position ?? PA[event.roomId] }, 0.58 * weight);
        break;
      case 'sedative_hiss': {
        const at = position ?? [-3.8, 2.85, -8.6];
        this.steelHit(at, 0, 0.32 * weight, 371, 0.09);
        this.burst(3470, 2.76, 0.90 * weight, { at, delay: 0.045, attack: 0.068, hold: 1.49, endHz: 1030 });
        this.burst(740, 2.31, 0.46 * weight, { at, delay: 0.22, attack: 0.35, hold: 0.82, endHz: 450 });
        break;
      }
      case 'pump_bulb_pop': {
        this.pumpScareTimestamp = event.timestampMs;
        this.tone(between(1710, 1960), 0.042, 0.13 * weight, { at: PUMP_BULB, endHz: 1170 });
        this.burst(2180, 0.037, 0.41 * weight, { at: PUMP_BULB, endHz: 970 });
        this.burst(1190, 0.046, 0.32 * weight, { at: PUMP_BULB, delay: 0.021, endHz: 490 });
        const beds = this.field.bedLevel, now = beds.context.currentTime;
        ramp(beds.gain, 0, now, 0.056);
        scheduleValue(beds.gain, 0, now + 1.48);
        scheduleValue(beds.gain, 1, now + 2.6, 'linear');
        // Let the first concrete reflections answer the glass, then cut the
        // diesel's reverberant tail before the close breath breaks the silence.
        const tail = this.field.reflectionDuck.gain;
        ramp(tail, 1, now, 0.012);
        scheduleValue(tail, 1, now + 0.038);
        scheduleValue(tail, 0, now + 0.082, 'linear');
        scheduleValue(tail, 0, now + 0.31);
        scheduleValue(tail, 1, now + 0.79, 'linear');

        // Close, dry HRTF detail follows the ear through a turn during the gap.
        const graph = this.rearMouth?.graph ?? new AudioGraph();
        const mouth = this.rearMouth?.node ?? graph.pan(this.field.micFilter, this.location);
        this.rearMouth = { graph, node: mouth, side: Math.random() < 0.5 ? -0.17 : 0.17, until: now + 1.5 };
        this.placeRearMouth(playerPos.x, playerPos.y, playerPos.z);
        this.holdBreath(1.36);
        this.breathStroke(false, 0.49, 0.62 * weight, { output: mouth, delay: 0.28 });
        this.burst(284, 0.36, 0.30 * weight, { output: mouth, delay: 0.31, q: 2.6, attack: 0.084, endHz: 164 });
        this.smokerCough({ output: mouth }, 0.72 * weight, 0.64);
        break;
      }
      case 'dorm_door_rattle': {
        const at = position ?? DORM_DOOR;
        const handle: Point = [at[0] + 0.35, at[1] - 0.14, at[2]];
        for (let delay = 0; delay < 1.48; delay += between(0.14, 0.26)) {
          this.steelHit(at, delay, between(0.43, 0.86) * weight, between(67, 88), 0.21);
          this.burst(between(590, 920), 0.082, 0.32 * weight, { at: handle, delay: delay + between(0.02, 0.052), endHz: 350 });
        }
        this.steelHit(at, 1.55, 1.12 * weight, 72, 0.25);
        this.tone(268, 0.12, 0.12 * weight, { at: handle, delay: 1.68, endHz: 219 });
        break;
      }
      case 'distant_lantern_pass': {
        const [x, , z] = position ?? [16.8, 1.4, 0];
        this.wetBoot([x, 0.07, z], 0, 0.46 * weight);
        this.wetBoot([x + 0.66, 0.07, z - 0.16], between(0.83, 1.12), 0.33 * weight);
        this.steelHit([x + 0.42, 0.86, z + 0.19], between(0.37, 0.59), 0.16 * weight, 376, 0.32);
        break;
      }
      case 'alarm_siren':
        this.klaxon(weight, between(1.55, 1.81), position ?? [18.9, 2.5, 0]);
        break;
    }
  }

  private grabHit(at: Point, weight: number) {
    const { micFilter, micLevel } = this.field!;
    const ctx = micFilter.context, now = ctx.currentTime;
    this.tone(108, 0.43, 1.08 * weight, { at, endHz: 36 });
    this.burst(260, 0.24, 0.86 * weight, { at, endHz: 120 });
    ramp(micLevel.gain, 0.18, now, 0.045);
    scheduleValue(micLevel.gain, 0.18, now + 0.24);
    scheduleValue(micLevel.gain, 1, now + 1.6, 'linear');
    ramp(micFilter.frequency, 450, now, 0.04);
    scheduleValue(micFilter.frequency, 450, now + 0.25);
    scheduleValue(micFilter.frequency, Math.min(18000, ctx.sampleRate * 0.46), now + 1.6, 'exp');

    const output = this.mixBus!;
    const graph = new AudioGraph();
    const band = graph.filter(graph.gain(output, 0.23 * weight), 'lowpass', 2450);
    const overload = ctx.createWaveShaper?.();
    if (overload) {
      graph.own(overload);
      overload.curve = new Float32Array([-0.90, -0.90, -0.88, -0.65, 0, 0.67, 0.87, 0.88, 0.88]);
      overload.oversample = '2x';
      overload.connect(band);
    }
    let remaining = 2;
    const crushed = { output: overload ?? band, onEnd: () => { if (--remaining === 0) graph.disconnect(); } };
    this.burst(730, 0.11, 2.8, { ...crushed, attack: 0.007, hold: 0.02 });
    this.tone(96, 0.13, 2.6, { ...crushed, endHz: 39 });
    this.tone(1640, 1.64, 0.022 * weight, { output, endHz: 1290, attack: 0.10, hold: 0.22 });
  }

  private transportClick(release = false) {
    this.burst(release ? 1420 : 2080, 0.036, 0.45, { at: DECK });
    this.tone(release ? 278 : 191, 0.078, 0.21, { at: DECK, endHz: 91, delay: 0.018 });
  }

  startTapePlayback(tape: PlayableTape, mode: TapePlaybackMode): void {
    const ctx = this.ctx;
    if (!ctx || !this.field || !Number.isFinite(tape.durationSec) || tape.durationSec <= 0) return;
    const format = [tape.durationSec, tape.speakerMood, tape.requiredMode.speed, tape.requiredMode.reverse].join('/');
    let recording = this.recordings.get(tape.id);
    if (recording?.format !== format) {
      recording = { format, buffer: recordTape(ctx, tape) };
      this.recordings.set(tape.id, recording);
    }
    const previous = this.tape;
    const graph = new AudioGraph(), speaker = graph.pan(this.field.exterior, DECK);
    const analyser = ctx.createAnalyser?.();
    if (analyser) {
      graph.own(analyser);
      analyser.fftSize = 2048;
      analyser.connect(speaker);
    }
    const head = graph.filter(graph.filter(analyser ?? speaker, 'lowpass', 3160), 'highpass', 86);
    this.tape = { graph, buffer: recording.buffer, mode: { ...mode }, head, analyser, start: 0, offset: 0, motion: [] };
    if (previous) this.releaseTransport(previous);
    this.transportClick();
    this.runTransport(this.tape, 0);
  }

  private runTransport(tape: Transport, offset: number) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const graph = new AudioGraph(), src = graph.own(ctx.createBufferSource());
    if (tape.mode.reverse && !tape.backwards) {
      const b = tape.buffer;
      tape.backwards = ctx.createBuffer(1, b.length, b.sampleRate);
      const samples = tape.backwards.getChannelData(0);
      samples.set(b.getChannelData(0));
      samples.reverse();
    }
    src.buffer = tape.mode.reverse ? tape.backwards! : tape.buffer;
    const speed = tape.mode.speed === 'slow' ? 0.5 : 1;
    if (src.playbackRate) src.playbackRate.value = speed;
    src.loop = true;
    const env = graph.gain(tape.head, 0);
    src.connect(env);
    approach(env.gain, 1, now, 0.004);
    tape.motion = (src.playbackRate ? TAPE_MOTION : []).map(({ hz, depth }) => {
      const motion = new AudioGraph();
      const lfo = motion.modulator(ctx, src.playbackRate, hz, speed * depth);
      this.track(lfo, () => motion.disconnect());
      lfo.start(now);
      return lfo;
    });
    this.track(src, () => {
      graph.disconnect();
      if (this.tape !== tape && tape.source === src) tape.graph.disconnect();
    });
    tape.source = src;
    tape.envelope = env;
    tape.start = now;
    tape.offset = offset;
    src.start(now, wrap(tape.mode.reverse ? -offset : offset, tape.buffer.duration));
  }

  private releaseTransport(tape: Transport) {
    const now = tape.head.context.currentTime;
    if (tape.envelope) approach(tape.envelope.gain, 0, now, 0.004);
    tape.source?.stop?.(now + 0.026);
    for (const lfo of tape.motion) lfo.stop?.(now + 0.026);
  }

  updateTapeMode(mode: TapePlaybackMode): void {
    const tape = this.tape;
    if (!tape || !this.ctx) return;
    const old = tape.mode;
    if (old.speed === mode.speed && old.reverse === mode.reverse) return;
    const elapsed = this.ctx.currentTime - tape.start;
    // Integrate capstan wow/flutter to pick up the same piece of oxide on either head.
    const travel = TAPE_MOTION.reduce((t, { hz, depth }) =>
      t + depth * (1 - Math.cos(TAU * hz * elapsed)) / (TAU * hz), elapsed);
    const speed = (old.reverse ? -1 : 1) * (old.speed === 'slow' ? 0.5 : 1);
    const position = wrap(tape.offset + travel * speed, tape.buffer.duration);
    this.releaseTransport(tape);
    tape.mode = { ...mode };
    this.transportClick();
    this.runTransport(tape, position);
  }

  stopTapePlayback(): void {
    if (!this.tape) return;
    const tape = this.tape;
    this.tape = undefined;
    this.releaseTransport(tape);
    if (!this.disposed) this.transportClick(true);
  }

  /** Unsigned time-domain samples for the deck trace. Silence is centered at 128. */
  getTapeAnalyserData(out: Uint8Array): void {
    const analyser = this.tape?.analyser;
    if (!analyser?.getByteTimeDomainData) { out.fill(128); return; }
    // DOM declarations require an ArrayBuffer-backed view. A caller may also
    // supply a shared view or a plot wider than the analyser window.
    if (out.length > analyser.fftSize) out.fill(128, analyser.fftSize);
    if (out.buffer instanceof ArrayBuffer) {
      analyser.getByteTimeDomainData(new Uint8Array(out.buffer, out.byteOffset, out.length));
    } else {
      const copy = new Uint8Array(Math.min(out.length, analyser.fftSize));
      analyser.getByteTimeDomainData(copy);
      out.set(copy);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.expansion?.dispose();
    this.expansion = undefined;
    this.rain = this.rainBuffer = undefined;
    this.tape = undefined;
    this.stopSpeech();
    const ctx = this.ctx;
    // A suspended/closed context need never dispatch 'ended'. Reclaim even
    // crossfading transports, retiring rain loops and cues scheduled in the future.
    for (const [source, { release }] of this.sources) {
      source.onended = null;
      source.stop?.(ctx?.currentTime);
      release();
    }
    for (const bed of this.beds) bed.stop?.(ctx?.currentTime);
    this.beds.length = 0;
    this.ballasts.length = 0;
    this.recordings.clear();
    this.rearMouth?.graph.disconnect();
    this.rearMouth = undefined;
    this.buses.disconnect();
    this.ctx = undefined;
    this.masterGain = undefined;
    this.mixBus = undefined;
    this.field = undefined;
    this.body = undefined;
    this.generator = undefined;
    this.draft = undefined;
    this.strings = undefined;
    this.uv = undefined;
    this.servo = this.overloadHum = undefined;
    this.noise = undefined;
    if (ctx && ctx.state !== 'closed') void ctx.close?.()?.catch(() => {});
  }
}

interface PulseOptions {
  at?: Point;
  ambient?: boolean;
  threat?: boolean;
  onEnd?: () => void;
  output?: AudioNode;
  delay?: number;
  attack?: number;
  hold?: number;
  endHz?: number;
  crestHz?: number;
  lowpass?: number;
  shape?: OscillatorType;
  q?: number;
}
