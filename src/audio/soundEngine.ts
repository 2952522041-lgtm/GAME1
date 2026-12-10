import type { Vector3 } from 'three';
import { CIRCUIT_LIST, TRUTH_CONSTANTS } from '../data/truthTable';
import type { AnomalyEvent, CircuitId, OscilloscopeState, TapeFilterState, TapeSpec } from '../types';

type Point = [number, number, number];
const TRANSFORMER: Point = [7.56, 1.4, 7.48];
const PUDDLE: Point = [11.34, 0.04, 1.13];
const CHAMBER: Point = [0, 1.6, -7.5];
const VENTS: Record<AnomalyEvent['roomId'], Point> = {
  'CR-01': [-2.5, 2.93, 1.2], 'COR-02': [9.35, 2.79, 1.42],
  'PWR-03': [5.75, 2.84, 6.1], 'ARC-04': [10.81, 2.94, -5.58],
  'ANE-ACCESS': [14.06, 2.78, -7.6], 'ANE-05': [1.8, 3.35, -9.8],
};
const LAMPS: ReadonlyArray<readonly [CircuitId, Point, number]> = [
  ['CTRL_CORE', [-0.68, 3.03, -0.34], 100],
  ['CORRIDOR_LIGHT', [14.4, 2.83, -0.1], 100], // the far fitting survives the near tube's failure
  ['ARCHIVE_DECK', [8.54, 3.03, -6.2], 120],
  ['CHAMBER_LOCK', [13.16, 3.03, -7.6], 100], ['CHAMBER_LOCK', [-2.65, 3.13, -8.88], 120],
];
const TAU = 2 * Math.PI;
const OPEN_AIR_HZ = 3400, CHAMBER_AIR_HZ = 680, BODY_LEVEL = 0.095;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const wrap = (n: number, length: number) => ((n % length) + length) % length;

function roomSendAt(x: number, z: number) {
  if (x >= -5 && x <= 5 && z >= -11 && z <= -4) return 0;
  if (x >= 5 && x <= 17 && z >= -2.2 && z <= 2.2) return 0.54; // long concrete corridor
  if (x >= 5 && x <= 13 && z > 2.2 && z <= 9.2) return 0.42;
  if (x >= 5 && x <= 11.5 && z >= -9 && z < -2.2) return 0.20; // shelving breaks up reflections
  if (x > 5 && z < -2.2) return 0.46; // access passage
  return 0.31; // control room
}

function ramp(param: AudioParam, value: number, now: number, duration: number) {
  const current = param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(current, now);
  param.linearRampToValueAtTime(value, now + duration);
}

function gain(out: AudioNode, level: number) {
  const node = out.context.createGain();
  node.gain.value = level;
  node.connect(out);
  return node;
}

function pan(out: AudioNode, [x, y, z]: Point) {
  const p = out.context.createPanner();
  p.panningModel = 'HRTF';
  p.distanceModel = 'inverse';
  p.refDistance = 1.6;
  p.rolloffFactor = 0.8;
  p.setPosition(x, y, z);
  p.connect(out);
  return p;
}

function oscillator(out: AudioNode, hz: number, shape: OscillatorType = 'sine') {
  const osc = out.context.createOscillator();
  osc.type = shape;
  osc.frequency.value = hz;
  osc.connect(out);
  return osc;
}

function modulator(ctx: BaseAudioContext, target: AudioParam, hz: number, depth: number) {
  const amount = ctx.createGain();
  amount.gain.value = depth;
  amount.connect(target);
  const lfo = oscillator(amount, hz);
  lfo.onended = () => { lfo.disconnect(); amount.disconnect(); };
  return lfo;
}

function filterNode(out: AudioNode, type: BiquadFilterType, hz: number, q = 0.7) {
  const filter = out.context.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = hz;
  filter.Q.value = q;
  filter.connect(out);
  return filter;
}

function noiseBuffer(ctx: BaseAudioContext) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
  return buffer;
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

// Aspirated noise excites two vocal-tract resonances. A little residual voicing,
// consonant onset and uneven gaps give the whisper an audible reading direction.
function recordPhrase(track: Float32Array, rate: number, start: number, speed: number) {
  const vowels = [[480, 1450], [300, 2180], [720, 1190], [360, 870], [580, 1740]];
  let cursor = Math.floor(start * rate);
  for (let syllable = 0; syllable < 12; syllable++) {
    const [f1, f2] = vowels[(3 * syllable + Math.floor(syllable / 3)) % vowels.length];
    const length = (0.16 + 0.033 * (syllable % 4)) / speed;
    const r1 = Math.exp(-Math.PI * 100 * speed / rate), r2 = Math.exp(-Math.PI * 165 * speed / rate);
    const w1 = TAU * f1 * speed / rate, w2 = TAU * f2 * speed / rate;
    const a1 = 2 * r1 * Math.cos(w1), a2 = 2 * r2 * Math.cos(w2);
    const drive1 = (1 - r1) * 2 * Math.sin(w1), drive2 = (1 - r2) * 2 * Math.sin(w2);
    let y1 = 0, prev1 = 0, y2 = 0, prev2 = 0, phase = 0;
    for (let n = 0; n < length * rate && cursor + n < track.length; n++) {
      const t = n / rate;
      const u = t / length;
      const pitch = speed * (108 + 11 * Math.sin(2.7 * syllable) + 14 * (1 - u));
      phase = (phase + pitch / rate) % 1;
      const age = phase / pitch * speed;
      const vowel = Math.exp(-260 * age) * Math.sin(TAU * f1 * age)
        + 0.56 * Math.exp(-430 * age) * Math.sin(TAU * f2 * age);
      const breath = 2 * Math.random() - 1;
      const next1 = drive1 * breath + a1 * y1 - r1 * r1 * prev1;
      const next2 = drive2 * breath + a2 * y2 - r2 * r2 * prev2;
      prev1 = y1; y1 = next1; prev2 = y2; y2 = next2;
      const envelope = Math.min(1, t * 65 * speed) * (1 - u * u);
      track[cursor + n] += envelope * (0.86 * y1 + 0.70 * y2 + 0.11 * vowel + 0.10 * breath * Math.exp(-u * 18));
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

function heartbeatBuffer(ctx: BaseAudioContext) {
  const rate = 16000;
  const buffer = ctx.createBuffer(1, rate * 4, rate);
  const data = buffer.getChannelData(0);
  for (const beat of [0.08, 1.11, 2.07, 3.09]) {
    recordStrike(data, rate, beat, 46, 24, 0.61);
    recordStrike(data, rate, beat + 0.19, 64, 37, 0.34);
  }
  return buffer;
}

const TAPE_MOTION = [{ hz: 0.67, depth: 0.0028 }, { hz: 7.3, depth: 0.00085 }];

function recordTape(ctx: AudioContext, tape: TapeSpec) {
  // The limited recording bandwidth is intentional. Playback uses the device rate.
  const rate = 16000;
  const buffer = ctx.createBuffer(1, Math.max(1, Math.round(tape.durationSec * rate)), rate);
  const data = buffer.getChannelData(0);
  const ratio = tape.harmonicRatio ?? TRUTH_CONSTANTS.targetHarmonicRatio;
  const fast = tape.id === 'TAPE-B' ? 2 : 1;
  const carrierLevel = fast === 2 ? 0.048 : 0.17;
  const overtoneLevel = tape.harmonicRatio !== undefined ? 0.13 : 0.018;
  let lastNoise = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const angle = TAU * tape.carrierHz * fast * t;
    const white = 2 * Math.random() - 1;
    const hiss = 0.032 * (white - 0.72 * lastNoise);
    lastNoise = white;
    const motor = 0.079 * Math.sin(TAU * 156 * t + 0.35 * Math.sin(TAU * 1.3 * t))
      + 0.042 * Math.sin(TAU * 309 * t);
    data[i] = hiss + motor + carrierLevel * Math.sin(angle) + overtoneLevel * Math.sin(angle * ratio);
  }
  for (let at = 0.55; at < tape.durationSec; at += 8.3) {
    recordPhrase(data, rate, at, fast);
    if (tape.id !== 'TAPE-B') continue;
    const seal = at + 1.84;
    let air = 0;
    for (let n = 0, i = Math.round(seal * rate); n < 0.20 * rate && i < data.length; n++, i++) {
      air += 0.48 * (Math.random() * 2 - 1 - air);
      data[i] += 0.13 * air * Math.sin(Math.PI * n / (0.20 * rate)) ** 2;
    }
    recordStrike(data, rate, seal + 0.13, 880 * fast, 8 * fast, 0.28);
    recordStrike(data, rate, seal + 0.28, 660 * fast, 6 * fast, 0.24);
    recordStrike(data, rate, seal + 0.62, 370 * fast, 38 * fast, 0.29);
    recordStrike(data, rate, seal + 0.64, 78 * fast, 15 * fast, 0.48);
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
  if (tape.id === 'TAPE-C') data.reverse(); // This reel was recorded tail-out.
  return buffer;
}

interface Transport {
  buffer: AudioBuffer;
  backwards?: AudioBuffer;
  settings: TapeFilterState;
  required: TapeFilterState;
  source?: AudioBufferSourceNode;
  envelope?: GainNode;
  start: number;
  offset: number; // seconds measured from the head of the forward recording
  dry: GainNode;
  wet: GainNode;
  head: GainNode;
  motion: OscillatorNode[];
  analyser: AnalyserNode;
}

interface ScopeVoice {
  freq: number;
  phase: number;
  ratio: number;
  bus: GainNode;
  sources: OscillatorNode[];
}

interface RoomField {
  input: GainNode;
  send: GainNode;
  reflections: GainNode;
  micFilter: BiquadFilterNode;
  micLevel: GainNode;
}

export class SoundEngine {
  private ctx?: AudioContext;
  private master?: GainNode;
  private field?: RoomField;
  private roomWet = roomSendAt(0, 2.2);
  private noise?: AudioBuffer;
  private air?: BiquadFilterNode;
  private body?: GainNode;
  private heart?: AudioBufferSourceNode;
  private transformer?: GainNode;
  private chamber?: GainNode;
  private chamberPulse?: OscillatorNode;
  private uv?: GainNode;
  private uvActive = false;
  private volume = 0.8;
  private muted = false;
  private disposed = false;
  private dripIn = 2.4;
  private creakIn = 23 + Math.random() * 24;
  private facing: Point = [0, 0, -1];
  private tape?: Transport;
  private scope?: ScopeVoice;
  private readonly beds: AudioScheduledSourceNode[] = [];
  private readonly ballasts: { circuit: CircuitId; gain: GainNode; powered: boolean }[] = [];
  private readonly recordings = new Map<TapeSpec['id'], { format: string; buffer: AudioBuffer }>();

  async unlock(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const Audio = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      const ctx = this.ctx = new Audio();
      this.master = gain(ctx.destination, this.muted ? 0 : this.volume);
      this.noise = noiseBuffer(ctx);
      this.field = this.buildField(this.master);
      this.buildBeds(this.field.input);
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  isUnlocked(): boolean { return this.ctx?.state === 'running'; }
  setMasterVolume(v: number): void {
    if (Number.isFinite(v)) this.volume = clamp(v, 0, 1);
    this.applyVolume();
  }
  setMuted(muted: boolean): void { this.muted = muted; this.applyVolume(); }

  private applyVolume() {
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.master.context.currentTime, 0.016);
  }

  private buildField(master: GainNode): RoomField {
    const ctx = master.context;
    const micLevel = gain(master, 1);
    const micFilter = filterNode(micLevel, 'lowpass', Math.min(18000, ctx.sampleRate * 0.46));
    const input = gain(micFilter, 1);
    const reflections = gain(micFilter, this.roomWet === 0 ? 0 : 1);
    const concrete = ctx.createConvolver();
    concrete.normalize = false; // the discrete wall returns carry calibrated amplitudes
    concrete.buffer = bunkerImpulse(ctx);
    concrete.connect(reflections);
    const send = gain(concrete, this.roomWet);
    input.connect(send);
    return { input, send, reflections, micFilter, micLevel };
  }

  private buildBeds(out: GainNode) {
    const ctx = out.context;
    const air = ctx.createBufferSource();
    air.buffer = this.noise!;
    air.loop = true;
    const inside = this.roomWet === 0;
    this.air = filterNode(gain(pan(out, VENTS['CR-01']), 0.14), 'lowpass', inside ? CHAMBER_AIR_HZ : OPEN_AIR_HZ);
    air.connect(filterNode(this.air, 'highpass', 80));
    const mains = this.transformer = gain(pan(out, TRANSFORMER), 0.08);
    const sub = this.chamber = gain(pan(out, CHAMBER), 0.05);
    const tremolo = gain(sub, 0.74);
    const pulse = this.chamberPulse = modulator(ctx, tremolo.gain, 0.57, 0.23);

    const pump = gain(pan(out, [5.65, -1.3, 7.4]), 0.058);
    const impeller = gain(pump, 0.68);
    air.connect(filterNode(gain(impeller, 0.45), 'bandpass', 190, 1.7));
    this.beds.push(modulator(ctx, impeller.gain, 0.82, 0.27), oscillator(impeller, 29.4),
      oscillator(gain(impeller, 0.48), 58.8, 'triangle'), oscillator(gain(impeller, 0.19), 117.6));
    for (const [circuit, at, hz] of LAMPS) {
      const ballast = gain(pan(out, at), 0);
      this.ballasts.push({ circuit, gain: ballast, powered: false });
      this.beds.push(oscillator(ballast, hz, 'triangle'));
    }

    // Bone-conducted sound stays centered as the listener turns.
    this.body = gain(this.master!, inside ? BODY_LEVEL : 0);
    const heart = this.heart = ctx.createBufferSource();
    heart.buffer = heartbeatBuffer(ctx);
    heart.loop = true;
    heart.connect(filterNode(this.body, 'lowpass', 155));
    this.beds.push(heart, oscillator(gain(this.body, 0.32), 18.4), oscillator(gain(this.body, 0.10), 36.8));
    this.uv = gain(out, this.uvActive ? 0.009 : 0);
    this.beds.push(air, pulse, oscillator(mains, 50), oscillator(gain(mains, 0.35), 100, 'triangle'),
      oscillator(tremolo, 18.9), oscillator(gain(tremolo, 0.62), 38),
      oscillator(gain(tremolo, 0.15), 76), oscillator(this.uv, 910, 'triangle'));
    for (const source of this.beds) source.start();
  }

  updateListener(pos: Vector3, forward: Vector3, up: Vector3): void {
    this.facing[0] = forward.x;
    this.facing[1] = forward.y;
    this.facing[2] = forward.z;
    const wet = roomSendAt(pos.x, pos.z);
    if (wet !== this.roomWet) {
      this.roomWet = wet;
      if (this.field && this.air && this.body) {
        const now = this.field.input.context.currentTime;
        const inside = wet === 0;
        ramp(this.field.send.gain, wet, now, 0.22);
        // Close the return as well so a tail already in flight dies at the threshold.
        ramp(this.field.reflections.gain, inside ? 0 : 1, now, 0.28);
        ramp(this.air.frequency, inside ? CHAMBER_AIR_HZ : OPEN_AIR_HZ, now, 0.37);
        ramp(this.body.gain, inside ? BODY_LEVEL : 0, now, 0.55);
      }
    }
    if (!this.ctx) return;
    const listener = this.ctx.listener;
    if (!listener.positionX) {
      listener.setPosition(pos.x, pos.y, pos.z);
      listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      return;
    }
    const now = this.ctx.currentTime;
    const set = (p: AudioParam, v: number) => p.setTargetAtTime(v, now, 0.022);
    set(listener.positionX, pos.x); set(listener.positionY, pos.y); set(listener.positionZ, pos.z);
    set(listener.forwardX, forward.x); set(listener.forwardY, forward.y); set(listener.forwardZ, forward.z);
    set(listener.upX, up.x); set(listener.upY, up.y); set(listener.upZ, up.z);
  }

  updateAmbience(circuits: Record<CircuitId, boolean>, threatLevel: number,
    oscMode: OscilloscopeState['mode'], dt: number): void {
    if (!this.ctx || !this.field || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const kw = CIRCUIT_LIST.reduce((sum, c) => sum + (circuits[c.id] ? c.kw : 0), 0);
    const stress = clamp(threatLevel / 100, 0, 1);
    const chamber = (circuits.CHAMBER_AMP ? 0.13 : 0.042) + stress * 0.14;
    this.chamber?.gain.setTargetAtTime(oscMode === 'cancelled' ? 0 : chamber * (oscMode === 'constructive' ? 1.8 : 1), now, 0.32);
    this.chamberPulse?.frequency.setTargetAtTime(0.43 + stress * stress * 1.6, now, 0.3);
    this.transformer?.gain.setTargetAtTime(0.018 + kw * 0.0038 + (kw > 18 ? 0.043 : 0), now, 0.2);
    this.heart?.playbackRate.setTargetAtTime(0.96 + stress * 0.5, now, 0.7);
    for (const lamp of this.ballasts) {
      const powered = circuits[lamp.circuit];
      if (lamp.powered === powered) continue;
      lamp.powered = powered;
      ramp(lamp.gain.gain, powered ? 0.022 : 0, now, 0.055);
    }
    const elapsed = Math.max(0, dt);
    this.dripIn -= elapsed;
    if (this.dripIn <= 0) {
      const output = pan(this.field.input, PUDDLE);
      const bubble = 520 + Math.random() * 220;
      const rebound = 0.07 + Math.random() * 0.085;
      this.tone(bubble, 0.105, 0.13, { output, endHz: bubble * 1.68 });
      this.burst(2250, 0.024, 0.15, { output });
      this.tone(bubble * 1.32, 0.083, 0.071, { output, endHz: bubble * 2.25, delay: rebound });
      this.burst(1870, 0.035, 0.077, { output, delay: rebound });
      this.dripIn = 2.1 + Math.random() * 4.7;
    }
    this.creakIn -= elapsed;
    if (this.creakIn <= 0) {
      const output = pan(this.field.input, Math.random() < 0.5 ? [16.82, 2.15, 0.65] : [12.95, 2.06, -2.18]);
      const bend = 141 + 31 * Math.random();
      this.tone(bend, 0.77, 0.063, { output, endHz: bend * 0.85, attack: 0.23, shape: 'triangle' });
      this.burst(615, 0.43, 0.11, { output, q: 3.6, delay: 0.11, attack: 0.07 });
      this.tone(bend * 2.78, 0.19, 0.038, { output, endHz: bend * 2.66, delay: 0.48 });
      this.creakIn = 32 + Math.random() * 51;
    }
  }

  private pulse(hz: number, duration: number, level: number, noise: boolean,
    options: PulseOptions) {
    const ctx = this.ctx, output = options.output ?? this.field?.input;
    if (!ctx || !output || ctx.state !== 'running') return;
    const at = ctx.currentTime + (options.delay ?? 0);
    const emitter = options.at && pan(output, options.at);
    const env = gain(emitter ?? output, 0);
    const attack = Math.min(duration * 0.8, options.attack ?? 0.003);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level, at + attack);
    if (options.hold) env.gain.linearRampToValueAtTime(level * 0.8, at + attack + options.hold);
    env.gain.exponentialRampToValueAtTime(0.00001, at + duration);
    let source: OscillatorNode | AudioBufferSourceNode;
    let filter: BiquadFilterNode | undefined;
    if (noise) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise!;
      src.loop = true;
      filter = filterNode(env, 'bandpass', hz, options.q ?? 0.7);
      if (options.endHz) {
        filter.frequency.setValueAtTime(hz, at);
        filter.frequency.exponentialRampToValueAtTime(options.endHz, at + duration);
      }
      src.connect(filter);
      src.start(at, Math.random() * this.noise!.duration);
      source = src;
    } else {
      const osc = oscillator(env, hz, options.shape);
      osc.frequency.setValueAtTime(hz, at);
      osc.frequency.exponentialRampToValueAtTime(options.endHz ?? hz, at + duration);
      osc.start(at);
      source = osc;
    }
    source.onended = () => {
      source.disconnect(); filter?.disconnect(); env.disconnect(); emitter?.disconnect();
    };
    source.stop(at + duration);
  }

  private tone(hz: number, duration: number, level: number, opts: PulseOptions = {}) {
    this.pulse(hz, duration, level, false, opts);
  }
  private burst(hz: number, duration: number, level: number, opts: PulseOptions = {}) {
    this.pulse(hz, duration, level, true, opts);
  }

  playFootstep(surface: 'concrete' | 'grate', crouch: boolean): void {
    const weight = (crouch ? 0.37 : 1) * (0.83 + Math.random() * 0.17);
    this.tone(93 + 13 * Math.random(), 0.13, 0.23 * weight, { endHz: 42 });
    this.burst(720, 0.09, 0.25 * weight);
    this.burst(1850, 0.13, 0.12 * weight, { delay: 0.056 });
    if (surface === 'grate') {
      this.tone(427, 0.21, 0.088 * weight, { shape: 'triangle' });
      this.tone(1097, 0.15, 0.048 * weight, { delay: 0.012 });
    }
  }
  playFlashlightClick(): void { this.burst(3400, 0.018, 0.33); this.tone(610, 0.025, 0.09, { endHz: 310 }); }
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
  playAlarmPulse(): void {
    this.tone(453, 0.6, 0.18, { endHz: 570, attack: 0.14, shape: 'triangle' });
    this.tone(610, 0.55, 0.07, { endHz: 720, attack: 0.12 });
  }
  playBlastDoorOpen(): void {
    const at: Point = [16.8, 1.35, 0];
    this.tone(120, 0.4, 0.42, { endHz: 38, at });
    this.burst(790, 2.8, 0.54, { attack: 0.32, at });
    this.tone(51, 3.1, 0.27, { endHz: 79, attack: 0.8, shape: 'triangle', at });
    this.burst(340, 0.37, 0.6, { delay: 2.8, at });
  }
  playUvHum(active: boolean): void {
    this.uvActive = active;
    if (this.uv) this.uv.gain.setTargetAtTime(active ? 0.009 : 0, this.uv.context.currentTime, 0.06);
  }

  playAnomalyCue(event: AnomalyEvent, playerPos: Vector3): void {
    const world = this.field?.input;
    if (!world || this.ctx?.state !== 'running') return;
    const weight = 0.45 + 0.55 * clamp(event.intensity, 0, 1);
    switch (event.type) {
      case 'pipe_knock': {
        const length = Math.hypot(this.facing[0], this.facing[2]);
        const fx = length > 0.001 ? this.facing[0] / length : 0;
        const fz = length > 0.001 ? this.facing[2] / length : -1;
        [0, 0.21, 0.55].forEach((delay, tap) => {
          const lateral = (tap - 1) * 1.35, back = 2.45 + tap * 0.35;
          const output = pan(world, [playerPos.x - fx * back - fz * lateral, 2.78,
            playerPos.z - fz * back + fx * lateral]);
          const mode = 312 - tap * 9;
          this.tone(mode, 0.48, 0.20 * weight, { output, delay, endHz: mode * 0.993 });
          this.tone(mode * 2.67, 0.22, 0.087 * weight, { output, delay });
          this.burst(1670, 0.035, 0.34 * weight, { output, delay });
        });
        break;
      }
      case 'footsteps_behind': {
        let delay = 0;
        for (let i = 0; i < 4; i++) {
          const at: Point = [-2.35 + i * 1.07, 0.12, -5.3 + (i % 2) * 0.18];
          const output = filterNode(pan(world, at), 'lowpass', 510, 0.63);
          this.tone(102 - (i % 2) * 11, 0.22, 0.36 * weight, { output, delay, endHz: 47 });
          this.burst(780, 0.19, 0.42 * weight, { output, delay: delay + 0.034, endHz: 310 });
          this.tone(225, 0.09, 0.075 * weight, { output, delay: delay + 0.14, endHz: 325 });
          delay += 0.56 + Math.random() * 0.14;
        }
        break;
      }
      case 'tape_click':
        this.burst(2160, 0.043, 0.52 * weight, { at: [8, 1.2, -6] });
        this.tone(166, 0.48, 0.14 * weight, { at: [8, 1.2, -6], endHz: 240, delay: 0.04 });
        break;
      case 'breathing_vent': {
        const output = filterNode(pan(world, VENTS[event.roomId]), 'lowpass', 1680);
        const inhale = 1.22 + Math.random() * 0.55;
        const exhale = inhale + 0.16 + Math.random() * 0.38;
        this.burst(510, inhale, 0.46 * weight, { output, attack: inhale * 0.53, hold: 0.17, endHz: 930 });
        this.burst(640, 1.64 + Math.random() * 0.48, 0.53 * weight,
          { output, delay: exhale, attack: 0.31, hold: 0.48, endHz: 275 });
        this.burst(225, 0.62, 0.21 * weight, { output, delay: exhale + 0.1, attack: 0.13, q: 1.8 });
        break;
      }
      case 'breaker_trip':
        this.burst(1800, 0.08, 0.68 * weight, { at: TRANSFORMER });
        this.tone(155, 0.35, 0.5 * weight, { at: TRANSFORMER, endHz: 42, delay: 0.04 });
        break;
      case 'sensory_breach':
        this.sensoryBreach(weight);
        break;
      case 'chair_rotate': this.burst(830, 0.67, 0.23 * weight, { at: [0, 0.6, -2.5], q: 3, attack: 0.1 }); break;
      case 'fluorescent_die':
        this.burst(2900, 0.17, 0.47 * weight, { at: [8.25, 2.83, -0.18] });
        break;
      case 'glass_silhouette': {
        const output = pan(world, [-0.6, 1.75, -4.04]);
        this.tone(481, 0.91, 0.054 * weight, { output, attack: 0.27, hold: 0.16, endHz: 483 });
        this.tone(486, 0.83, 0.039 * weight, { output, attack: 0.32, endHz: 484 });
        this.burst(926, 0.69, 0.12 * weight, { output, q: 6.2, attack: 0.21 });
        this.tone(57, 0.82, 0.18 * weight, { output, attack: 0.13, endHz: 29 });
        break;
      }
    }
  }

  private sensoryBreach(weight: number) {
    const { micFilter, micLevel } = this.field!;
    const ctx = micFilter.context, now = ctx.currentTime;
    ramp(micLevel.gain, 0.13, now, 0.032);
    micLevel.gain.setValueAtTime(0.13, now + 0.21);
    micLevel.gain.linearRampToValueAtTime(1, now + 1.4);
    ramp(micFilter.frequency, 410, now, 0.032);
    micFilter.frequency.setValueAtTime(410, now + 0.21);
    micFilter.frequency.exponentialRampToValueAtTime(Math.min(18000, ctx.sampleRate * 0.46), now + 1.4);

    const output = this.master!;
    const overload = ctx.createWaveShaper();
    overload.curve = new Float32Array([-0.90, -0.90, -0.88, -0.65, 0, 0.67, 0.87, 0.88, 0.88]);
    overload.oversample = '2x';
    overload.connect(filterNode(gain(output, 0.16 * weight), 'lowpass', 2450));
    this.burst(730, 0.105, 2.8, { output: overload, attack: 0.007, hold: 0.02 });
    this.tone(96, 0.12, 2.6, { output: overload, endHz: 39, attack: 0.008 });
    this.tone(54, 0.78, 0.26 * weight, { output, endHz: 21, attack: 0.075, hold: 0.10 });
    this.tone(2320, 1.4, 0.036 * weight, { output, endHz: 2070, attack: 0.08, hold: 0.56 });
  }

  startTapePlayback(tape: TapeSpec, filter: TapeFilterState): void {
    const ctx = this.ctx, master = this.master;
    if (!ctx || !master) return;
    this.stopTapePlayback();
    const format = [tape.durationSec, tape.carrierHz, tape.harmonicRatio].join('/');
    let recording = this.recordings.get(tape.id);
    if (recording?.format !== format) {
      recording = { format, buffer: recordTape(ctx, tape) };
      this.recordings.set(tape.id, recording);
    }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.connect(master);
    const dry = gain(analyser, 0), wet = gain(analyser, 0);
    const speaker = filterNode(dry, 'lowpass', 840, 0.64);
    const head = gain(filterNode(speaker, 'highpass', 142), 1);
    // A little top-end leakage carries the oxide noise above the boxy monitor.
    head.connect(filterNode(gain(dry, 0.22), 'highpass', 3100));
    const voice = tape.id === 'TAPE-B';
    const fifth = tape.harmonicRatio ?? TRUTH_CONSTANTS.targetHarmonicRatio;
    head.connect(filterNode(wet, 'bandpass', voice ? 1150 : tape.carrierHz * Math.sqrt(fifth), voice ? 0.68 : 1.45));
    // Preserve the low latch impact on B and the fainter spoken count on the calibration reels.
    head.connect(filterNode(gain(wet, voice ? 0.30 : 0.43), 'bandpass', voice ? 115 : 1390, 0.90));
    this.tape = { buffer: recording.buffer, settings: { ...filter }, required: tape.requiredFilter,
      head, dry, wet, analyser, start: 0, offset: 0, motion: [] };
    this.mixTapeHeads(this.tape);
    this.runTransport(this.tape, 0);
  }

  private mixTapeHeads(tape: Transport) {
    const { settings, required } = tape;
    const aligned = settings.reverse === required.reverse && settings.halfSpeed === required.halfSpeed
      && settings.bandpass === required.bandpass;
    const now = tape.head.context.currentTime;
    // Off-speed or backwards monitoring still passes through the analysis band.
    // At alignment the narrow head can reject the motor bleed from the monitor.
    ramp(tape.dry.gain, settings.bandpass ? (aligned ? 0 : 0.34) : 0.88, now, 0.032);
    ramp(tape.wet.gain, settings.bandpass ? (aligned ? 1.10 : 0.48) : 0, now, 0.032);
  }

  private runTransport(tape: Transport, offset: number) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    if (tape.settings.reverse && !tape.backwards) {
      const b = tape.buffer;
      tape.backwards = ctx.createBuffer(1, b.length, b.sampleRate);
      const samples = tape.backwards.getChannelData(0);
      samples.set(b.getChannelData(0));
      samples.reverse();
    }
    src.buffer = tape.settings.reverse ? tape.backwards! : tape.buffer;
    const speed = tape.settings.halfSpeed ? 0.5 : 1;
    src.playbackRate.value = speed;
    src.loop = true;
    const env = gain(tape.head, 0);
    src.connect(env);
    env.gain.setTargetAtTime(1, now, 0.004);
    tape.motion = TAPE_MOTION.map(({ hz, depth }) => modulator(ctx, src.playbackRate, hz, speed * depth));
    for (const lfo of tape.motion) lfo.start(now);
    src.onended = () => {
      src.disconnect(); env.disconnect();
      if (this.tape !== tape && tape.source === src) {
        tape.head.disconnect(); tape.dry.disconnect(); tape.wet.disconnect(); tape.analyser.disconnect();
      }
    };
    tape.source = src;
    tape.envelope = env;
    tape.start = now;
    tape.offset = offset;
    src.start(now, wrap(tape.settings.reverse ? -offset : offset, tape.buffer.duration));
  }

  private releaseTransport(tape: Transport) {
    const now = tape.analyser.context.currentTime;
    tape.envelope?.gain.setTargetAtTime(0, now, 0.004);
    tape.source?.stop(now + 0.026);
    for (const lfo of tape.motion) lfo.stop(now + 0.026);
  }

  updateTapeFilter(filter: TapeFilterState): void {
    const tape = this.tape;
    if (!tape || !this.ctx) return;
    const now = this.ctx.currentTime;
    const old = tape.settings;
    const changeTransport = old.reverse !== filter.reverse || old.halfSpeed !== filter.halfSpeed;
    if (!changeTransport && old.bandpass === filter.bandpass) return;
    tape.settings = { ...filter };
    this.mixTapeHeads(tape);
    if (changeTransport) {
      const elapsed = now - tape.start;
      // Integral of the two capstan speed LFOs since this source started.
      const travel = TAPE_MOTION.reduce((t, { hz, depth }) =>
        t + depth * (1 - Math.cos(TAU * hz * elapsed)) / (TAU * hz), elapsed);
      const speed = (old.reverse ? -1 : 1) * (old.halfSpeed ? 0.5 : 1);
      const position = wrap(tape.offset + travel * speed, tape.buffer.duration);
      this.releaseTransport(tape);
      this.runTransport(tape, position);
    }
  }

  stopTapePlayback(): void {
    if (this.tape) this.releaseTransport(this.tape);
    this.tape = undefined;
  }

  /** Unsigned time-domain samples for the deck trace. Silence is centered at 128. */
  getTapeAnalyserData(out: Uint8Array): void {
    const analyser = this.tape?.analyser;
    if (!analyser) { out.fill(128); return; }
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

  setOscilloscopePreview(active: boolean, freqHz: number, phaseDeg: number, harmonicRatio: number, residualPercent: number): void {
    const ctx = this.ctx, master = this.master;
    if (!ctx || !master) return;
    if (!active) { this.releaseScope(); return; }
    const phase = wrap(phaseDeg, 360);
    const existing = this.scope;
    const volume = 0.085 + 0.035 * clamp(residualPercent / 200, 0, 1);
    if (existing && existing.freq === freqHz && existing.phase === phase && existing.ratio === harmonicRatio) {
      existing.bus.gain.setTargetAtTime(volume, ctx.currentTime, 0.018);
      return;
    }
    this.releaseScope();
    const bus = gain(master, 0);
    const sources: OscillatorNode[] = [];
    // Both channels start on the same sample. A half turn inverts the polarity
    // of both partials, including the non-integer fifth on the second branch.
    const start = ctx.currentTime + 0.006;
    const amplitude = gain(bus, 0.84);
    const partial = gain(amplitude, 0.3);
    const channel = (hz: number, degrees: number, ratio: number) => {
      const angle = degrees * Math.PI / 180;
      const wave = ctx.createPeriodicWave(new Float32Array([0, Math.sin(angle)]),
        new Float32Array([0, Math.cos(angle)]), { disableNormalization: true });
      for (const [out, frequency] of [[amplitude, hz], [partial, hz * ratio]] as const) {
        const osc = oscillator(out, frequency);
        osc.setPeriodicWave(wave);
        osc.start(start);
        sources.push(osc);
      }
    };
    channel(TRUTH_CONSTANTS.targetFreqHz, TRUTH_CONSTANTS.anomalyPhaseDeg, TRUTH_CONSTANTS.targetHarmonicRatio);
    channel(freqHz, phase, harmonicRatio);
    const tremolo = ctx.createOscillator();
    tremolo.frequency.value = 1.37;
    const depth = ctx.createGain();
    depth.gain.value = 0.16;
    tremolo.connect(depth).connect(amplitude.gain);
    tremolo.start(start);
    sources.push(tremolo);
    bus.gain.setTargetAtTime(volume, start, 0.012);
    this.scope = { freq: freqHz, phase, ratio: harmonicRatio, bus, sources };
  }

  private releaseScope() {
    const scope = this.scope;
    if (!scope) return;
    const now = scope.bus.context.currentTime;
    scope.bus.gain.cancelScheduledValues(now);
    scope.bus.gain.setTargetAtTime(0, now, 0.005);
    for (const osc of scope.sources) {
      osc.onended = () => { osc.disconnect(); scope.bus.disconnect(); };
      osc.stop(now + 0.032);
    }
    this.scope = undefined;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopTapePlayback();
    this.releaseScope();
    for (const bed of this.beds) { bed.stop(); bed.disconnect(); }
    this.beds.length = 0;
    this.ballasts.length = 0;
    this.recordings.clear();
    this.field?.input.disconnect();
    this.field?.send.disconnect();
    this.field?.reflections.disconnect();
    this.field?.micFilter.disconnect();
    this.field?.micLevel.disconnect();
    this.field = undefined;
    this.air = undefined;
    this.body = undefined;
    this.heart = undefined;
    this.master?.disconnect();
    const ctx = this.ctx;
    this.ctx = undefined;
    this.noise = undefined;
    this.master = undefined;
    this.chamber = undefined;
    this.transformer = undefined;
    this.chamberPulse = undefined;
    this.uv = undefined;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
  }
}

interface PulseOptions {
  at?: Point;
  output?: AudioNode;
  delay?: number;
  attack?: number;
  hold?: number;
  endHz?: number;
  shape?: OscillatorType;
  q?: number;
}
