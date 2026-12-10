import type { Vector3 } from 'three';
import type { DialogueNode, HorrorEvent, HorrorState, PowerZoneId, RoomId, TapePlaybackMode, TapeSpec } from '../types';

type Point = [number, number, number];
type IntercomChannel = Exclude<DialogueNode['channel'], 'narration'>;
const DIESEL: Point = [8.5, 1.3, 6.2];
const PUDDLE: Point = [10.2, 0.1, 0.2];
const EXIT: Point = [18.9, 1.35, 0];
const SLOT: Point = [14, 0.06, -2.22];
const PIPE: Point = [13.8, 2.78, -1.9];
const GLASS: Point = [0, 1.65, -4];
const HANDSET: Point = [13.8, 1.45, -8.5];
const BULKHEAD: Point = [10.1, 1.15, -10.0];
const DECK: Point = [8.4, 1.05, -5.9];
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
const ROOM_SEND: Record<RoomId, number> = {
  'CR-01': 0.34, 'COR-02': 0.57, 'PWR-03': 0.44, 'DOR-04': 0.25, 'ARC-05': 0.21,
  'DUCT-07': 0.52, 'ISO-06': 0,
};
const TAU = 2 * Math.PI;
const DIESEL_COAST_SEC = 2.95;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const wrap = (n: number, length: number) => ((n % length) + length) % length;

function roomAt(x: number, z: number): RoomId {
  if (x >= -5 && x <= 5 && z >= -11 && z <= -4) return 'ISO-06';
  if (x >= 5 && x <= 15.5 && z >= -11 && z < -2.2 && (x >= 12 || z <= -9)) return 'DUCT-07';
  if (x >= 5 && x <= 12 && z < -2.2 && z >= -9) return 'ARC-05';
  if (x >= 5 && x <= 19 && z > 2.2 && z <= 9.2) return x < 12 ? 'PWR-03' : 'DOR-04';
  if (x >= 5 && x <= 19 && Math.abs(z) <= 2.2) return 'COR-02';
  return 'CR-01';
}

function ramp(param: AudioParam, value: number, now: number, duration: number, exponential = false) {
  const current = param.value;
  param.cancelScheduledValues(now);
  if (duration === 0) { param.setValueAtTime(value, now); return; }
  param.setValueAtTime(current, now);
  if (exponential) param.exponentialRampToValueAtTime(value, now + duration);
  else param.linearRampToValueAtTime(value, now + duration);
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
  if (p.positionX) {
    p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z;
  } else p.setPosition(x, y, z);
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

function dieselBuffer(ctx: BaseAudioContext) {
  const rate = 16000;
  const buffer = ctx.createBuffer(1, rate * 2, rate);
  const data = buffer.getChannelData(0);
  let exhaust = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const firing = 28 * t + 0.055 * Math.sin(TAU * 1.5 * t);
    const stroke = firing % 1;
    const white = Math.random() * 2 - 1;
    exhaust += 0.22 * (white - exhaust);
    const knock = Math.exp(-9 * stroke) * (0.32 * Math.sin(TAU * 8 * stroke) + 0.19 * white);
    const pressure = 0.51 * Math.sin(TAU * stroke) + 0.28 * Math.sin(2 * TAU * stroke + 0.4);
    data[i] = (pressure + knock) * (0.89 + 0.11 * Math.sin(TAU * firing / 4))
      + exhaust * (0.32 + 0.69 * Math.exp(-3.7 * stroke));
  }
  return buffer;
}

function breathingBuffer(ctx: BaseAudioContext) {
  const rate = 16000;
  const buffer = ctx.createBuffer(1, Math.round(4.16 * rate), rate);
  const data = buffer.getChannelData(0);
  let mouth = 0, chest = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const inhale = t < 1.54;
    const phase = inhale ? t / 1.54 : (t - 1.68) / 2.15;
    const air = Math.sin(Math.PI * clamp(phase, 0, 1)) ** 1.35;
    const white = Math.random() * 2 - 1;
    mouth += (inhale ? 0.58 : 0.33) * (white - mouth);
    chest += 0.065 * (mouth - chest);
    const throat = inhale ? 1 : 0.78 + 0.22 * Math.sin(TAU * 11 * t + Math.sin(TAU * 2.4 * t));
    data[i] = air * throat * (mouth - 0.55 * chest);
  }
  return buffer;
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
  buffer: AudioBuffer;
  backwards?: AudioBuffer;
  mode: TapePlaybackMode;
  source?: AudioBufferSourceNode;
  envelope?: GainNode;
  start: number;
  offset: number; // seconds from the head of the forward recording
  head: BiquadFilterNode;
  speaker: PannerNode;
  motion: OscillatorNode[];
  analyser: AnalyserNode;
}

interface RoomField {
  input: GainNode;
  ambience: GainNode;
  exterior: BiquadFilterNode;
  exteriorLevel: GainNode;
  concreteSend: GainNode;
  ductSend: GainNode;
  reflections: GainNode;
  micFilter: BiquadFilterNode;
  micLevel: GainNode;
}

interface Emitter {
  node: PannerNode;
  key: string;
  voices: number;
}

interface BodySounds {
  level: GainNode;
  heart: AudioBufferSourceNode;
  heartLevel: GainNode;
  breath: AudioBufferSourceNode;
  breathLevel: GainNode;
  breathFilter: BiquadFilterNode;
}

export class SoundEngine {
  private ctx?: AudioContext;
  private master?: GainNode;
  private field?: RoomField;
  private room: RoomId = 'CR-01';
  private readonly location: Point = [0, 1.65, 2.2];
  private readonly facing: Point = [0, 0, -1];
  private readonly up: Point = [0, 1, 0];
  private noise?: AudioBuffer;
  private body?: BodySounds;
  private heartbeatIntensity = 0;
  private injuries = 0;
  private generator?: { motor: AudioBufferSourceNode; level: GainNode; emergencyHum: GainNode };
  private blackout = false;
  private coastUntil = 0;
  private zones?: Record<PowerZoneId, boolean>;
  private stalkerPosition?: Point;
  private drip?: PannerNode;
  private dripIn = 2.4;
  private leftBoot = false;
  private uv?: GainNode;
  private uvActive = false;
  private volume = 0.8;
  private muted = false;
  private disposed = false;
  private ttsEnabled = false;
  private utterance?: SpeechSynthesisUtterance;
  private intercomAt?: Point;
  private tape?: Transport;
  private readonly beds: AudioScheduledSourceNode[] = [];
  private readonly ballasts: { zone: PowerZoneId; level: GainNode; powered: boolean }[] = [];
  private readonly emitters = new Map<string, Emitter>();
  private readonly recordings = new Map<TapeSpec['id'], { format: string; buffer: AudioBuffer }>();

  async unlock(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const Audio = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      const ctx = this.ctx = new Audio();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -7;
      limiter.knee.value = 6;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.16;
      limiter.connect(ctx.destination);
      this.master = gain(limiter, this.muted ? 0 : this.volume);
      this.noise = noiseBuffer(ctx);
      this.field = this.buildField(this.master);
      this.buildBeds(this.field.ambience);
      this.applyRoom(0);
      this.applyListener();
      this.updateBody();
      this.updateBallasts();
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
    if (this.muted || this.volume === 0) this.stopSpeech();
  }

  private buildField(master: GainNode): RoomField {
    const ctx = master.context;
    const micLevel = gain(master, 1);
    const micFilter = filterNode(micLevel, 'lowpass', Math.min(18000, ctx.sampleRate * 0.46));
    const input = gain(micFilter, 1);
    const exteriorLevel = gain(input, 1);
    const exterior = filterNode(exteriorLevel, 'lowpass', Math.min(18000, ctx.sampleRate * 0.46));
    const reflections = gain(micFilter, 0);
    const send = (impulse: AudioBuffer) => {
      const convolver = ctx.createConvolver();
      convolver.normalize = false;
      convolver.buffer = impulse;
      convolver.connect(reflections);
      const level = gain(convolver, 0);
      input.connect(level);
      return level;
    };
    return { input, ambience: gain(input, 0), exterior, exteriorLevel, concreteSend: send(bunkerImpulse(ctx)),
      ductSend: send(ductImpulse(ctx)), reflections, micFilter, micLevel };
  }

  private loop(buffer: AudioBuffer, output: AudioNode) {
    const source = output.context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(output);
    this.beds.push(source);
    return source;
  }

  private buildBeds(out: GainNode) {
    const ctx = out.context;
    const level = gain(pan(out, DIESEL), this.blackout ? 0 : 0.70);
    const motor = this.loop(dieselBuffer(ctx), filterNode(level, 'lowpass', 880));
    motor.playbackRate.value = this.blackout ? 0.14 : 1;
    const emergencyHum = gain(pan(out, PA['COR-02']), this.blackout ? 0.13 : 0);
    this.generator = { motor, level, emergencyHum };
    this.beds.push(oscillator(emergencyHum, 48), oscillator(gain(emergencyHum, 0.21), 96));
    this.drip = pan(out, PUDDLE);

    const hiss = ctx.createBufferSource();
    hiss.buffer = this.noise!;
    hiss.loop = true;
    this.beds.push(hiss);
    for (const [zone, at, hz] of LAMPS) {
      const level = gain(pan(out, at), 0);
      this.ballasts.push({ zone, level, powered: false });
      this.beds.push(oscillator(level, hz, 'triangle'), oscillator(gain(level, 0.16), hz * 4.02));
      hiss.connect(filterNode(gain(level, 0.83), 'bandpass', 1830, 1.9));
    }

    // Bone conduction and air at the player's lips bypass both spatial returns.
    const bodyLevel = gain(this.master!, 1);
    const heartLevel = gain(bodyLevel, 0.055), breathLevel = gain(bodyLevel, 0.095);
    const breathFilter = filterNode(breathLevel, 'lowpass', 1100);
    this.body = { level: bodyLevel, heartLevel, breathLevel, breathFilter,
      heart: this.loop(heartbeatBuffer(ctx), filterNode(heartLevel, 'lowpass', 185)),
      breath: this.loop(breathingBuffer(ctx), breathFilter) };
    this.uv = gain(this.field!.input, this.uvActive ? 0.009 : 0);
    this.beds.push(oscillator(this.uv, 910, 'triangle'));
    for (const source of this.beds) source.start();
  }

  private applyRoom(seconds: number) {
    const field = this.field;
    if (!field) return;
    const now = field.input.context.currentTime;
    const iso = this.room === 'ISO-06', duct = this.room === 'DUCT-07';
    const wet = ROOM_SEND[this.room];
    // Closing the return cuts even a slam already ringing when the player crosses the seal.
    ramp(field.reflections.gain, iso ? 0 : 1, now, iso ? 0 : seconds);
    ramp(field.concreteSend.gain, duct ? 0 : wet, now, iso ? 0 : seconds);
    ramp(field.ductSend.gain, duct ? wet : 0, now, iso ? 0 : seconds);
    ramp(field.ambience.gain, iso ? 0 : 1, now, seconds);
    // Only a little structure-borne bass makes it through the isolation door.
    ramp(field.exteriorLevel.gain, iso ? 0.045 : 1, now, seconds);
    ramp(field.exterior.frequency, iso ? 330 : Math.min(18000, field.input.context.sampleRate * 0.46), now, seconds);
    ramp(this.body!.level.gain, iso ? 2.1 : 1, now, seconds);
  }

  updateListener(pos: Vector3, forward: Vector3, up?: Vector3): void {
    this.location[0] = pos.x; this.location[1] = pos.y; this.location[2] = pos.z;
    this.facing[0] = forward.x; this.facing[1] = forward.y; this.facing[2] = forward.z;
    this.up[0] = up?.x ?? 0; this.up[1] = up?.y ?? 1; this.up[2] = up?.z ?? 0;
    const room = roomAt(pos.x, pos.z);
    if (this.room !== room) {
      this.room = room;
      this.applyRoom(0.14);
    }
    this.applyListener();
  }

  private applyListener() {
    const listener = this.ctx?.listener;
    if (!listener) return;
    if (!listener.positionX) {
      listener.setPosition(...this.location);
      listener.setOrientation(...this.facing, ...this.up);
      return;
    }
    [listener.positionX.value, listener.positionY.value, listener.positionZ.value] = this.location;
    [listener.forwardX.value, listener.forwardY.value, listener.forwardZ.value] = this.facing;
    [listener.upX.value, listener.upY.value, listener.upZ.value] = this.up;
  }

  private updateBody() {
    const body = this.body;
    if (!body) return;
    const now = body.level.context.currentTime, pulse = this.heartbeatIntensity, wounds = this.injuries;
    body.heart.playbackRate.setTargetAtTime(1 + 1.05 * pulse + 0.11 * wounds, now, 0.52);
    body.heartLevel.gain.setTargetAtTime(0.055 + 0.21 * pulse + 0.04 * wounds, now, 0.32);
    body.breath.playbackRate.setTargetAtTime(1 + 0.9 * pulse + 0.23 * wounds, now, 0.65);
    body.breathLevel.gain.setTargetAtTime(0.095 + 0.24 * pulse + 0.09 * wounds, now, 0.34);
    body.breathFilter.frequency.setTargetAtTime(1100 + 820 * pulse + 560 * wounds, now, 0.47);
  }

  private updateBallasts() {
    if (!this.ctx || !this.zones) return;
    const now = this.ctx.currentTime;
    for (const lamp of this.ballasts) {
      const powered = !this.blackout && this.zones[lamp.zone];
      if (powered === lamp.powered) continue;
      lamp.powered = powered;
      const level = lamp.level.gain;
      ramp(level, powered ? 0.047 : 0, now, 0.012);
      if (powered) {
        const strike = now + 0.055 + Math.random() * 0.05;
        level.linearRampToValueAtTime(0.002, strike);
        level.linearRampToValueAtTime(0.062, strike + 0.026);
        level.linearRampToValueAtTime(0.006, strike + 0.073);
        level.linearRampToValueAtTime(0.034, strike + 0.19);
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
    ramp(motor.playbackRate, active ? 0.14 : 1, now, active ? 2.65 : 1.05, true);
    ramp(level.gain, active ? 0 : 0.70, now, active ? DIESEL_COAST_SEC : 0.72);
    ramp(emergencyHum.gain, active ? 0.13 : 0, now, active ? 0.10 : 0.22);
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
    const pulse = clamp(horror.heartbeatIntensity, 0, 1), wounds = clamp(horror.injuries, 0, 2);
    if (Math.abs(pulse - this.heartbeatIntensity) > 0.002 || wounds !== this.injuries) {
      this.heartbeatIntensity = pulse;
      this.injuries = wounds;
      this.updateBody();
    }
    if (!this.isUnlocked() || !this.drip) return;
    this.dripIn -= Number.isFinite(dt) ? Math.max(0, dt) : 0;
    if (this.dripIn <= 0) {
      const output = this.drip;
      const bubble = 520 + Math.random() * 220;
      const rebound = 0.07 + Math.random() * 0.085;
      this.tone(bubble, 0.105, 0.23, { output, endHz: bubble * 1.68 });
      this.burst(2250, 0.024, 0.19, { output });
      this.tone(bubble * 1.32, 0.083, 0.12, { output, endHz: bubble * 2.25, delay: rebound });
      this.burst(1870, 0.035, 0.10, { output, delay: rebound });
      this.dripIn = 2.1 + Math.random() * 4.7;
    }
  }

  private emitterAt(at: Point): Emitter {
    const key = at.join(',');
    let emitter = this.emitters.get(key);
    if (!emitter) {
      const field = this.field!;
      const output = roomAt(at[0], at[2]) === 'ISO-06' ? field.input : field.exterior;
      emitter = { node: pan(output, at), key, voices: 0 };
      this.emitters.set(key, emitter);
    }
    emitter.voices++;
    return emitter;
  }

  private pulse(hz: number, duration: number, level: number, noise: boolean,
    options: PulseOptions) {
    const ctx = this.ctx, output = options.output ?? this.field?.input;
    if (!ctx || !output || ctx.state !== 'running') return;
    const at = ctx.currentTime + (options.delay ?? 0);
    const emitter = options.at && this.emitterAt(options.at);
    const env = gain(emitter?.node ?? output, 0);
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
      source.disconnect(); filter?.disconnect(); env.disconnect();
      if (emitter && --emitter.voices === 0) {
        emitter.node.disconnect();
        this.emitters.delete(emitter.key);
      }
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
    const side = this.leftBoot ? -0.13 : 0.13;
    this.leftBoot = !this.leftBoot;
    const at: Point = [this.location[0] - this.facing[2] * side, 0.07, this.location[2] + this.facing[0] * side];
    this.tone(93 + 13 * Math.random(), 0.13, 0.26 * weight, { at, endHz: 42 });
    this.burst(720, 0.09, 0.28 * weight, { at });
    this.burst(1850, 0.13, 0.14 * weight, { at, delay: 0.056 });
    if (surface === 'grate') {
      this.tone(427, 0.21, 0.10 * weight, { at, shape: 'triangle' });
      this.tone(1097, 0.15, 0.055 * weight, { at, delay: 0.012 });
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
    const at = EXIT;
    this.tone(120, 0.4, 0.42, { endHz: 38, at });
    this.burst(790, 2.8, 0.54, { attack: 0.32, at });
    this.tone(51, 3.1, 0.27, { endHz: 79, attack: 0.8, shape: 'triangle', at });
    this.burst(340, 0.37, 0.6, { delay: 2.8, at });
  }
  playWheelMount(): void {
    this.steelHit(EXIT, 0, 0.76, 157, 0.28);
    this.burst(710, 0.37, 0.28, { at: EXIT, delay: 0.14, attack: 0.09, endHz: 330 });
    this.steelHit(EXIT, 0.48, 0.53, 218, 0.18);
  }
  playBulkheadSeal(): void {
    this.tone(84, 1.62, 0.43, { at: BULKHEAD, shape: 'triangle', attack: 0.21, hold: 0.71, endHz: 47 });
    this.burst(580, 1.58, 0.55, { at: BULKHEAD, attack: 0.17, hold: 0.75, endHz: 260 });
    this.steelHit(BULKHEAD, 1.54, 1.15, 73, 0.72);
    this.steelHit(BULKHEAD, 1.85, 0.67, 169, 0.21);
  }
  playUvHum(active: boolean): void {
    this.uvActive = active;
    if (this.uv) this.uv.gain.setTargetAtTime(active ? 0.009 : 0, this.uv.context.currentTime, 0.06);
  }

  private steelHit(at: Point, delay: number, weight: number, hz: number, tail: number) {
    this.tone(hz, tail, 0.64 * weight, { at, delay, endHz: hz * 0.81 });
    this.tone(hz * 2.71, tail * 0.76, 0.21 * weight, { at, delay, endHz: hz * 2.64 });
    this.tone(hz * 5.13, tail * 0.41, 0.093 * weight, { at, delay, shape: 'triangle' });
    this.burst(480 + hz * 7, 0.061, 0.72 * weight, { at, delay });
  }

  private wetBoot(at: Point, delay: number, weight: number) {
    const heel = 105 + Math.random() * 13;
    this.tone(heel, 0.22, 0.62 * weight, { at, delay, endHz: 39 });
    this.burst(475, 0.15, 0.70 * weight, { at, delay, endHz: 220 });
    // The leather sole peels away after the heel lands.
    this.burst(1360, 0.12, 0.37 * weight, { at, delay: delay + 0.105, attack: 0.019, endHz: 620 });
  }

  private paperSlide(at: Point, weight: number) {
    this.burst(1780, 0.37, 0.51 * weight, { at, attack: 0.09, hold: 0.07, endHz: 3600 });
    this.burst(920, 0.29, 0.29 * weight, { at, delay: 0.052, attack: 0.06, endHz: 530 });
    this.burst(3850, 0.049, 0.37 * weight, { at, delay: 0.31 });
  }

  private smokerCough(at: Point, weight: number, delay = 0) {
    this.burst(970, 0.17, 0.22 * weight, { at, delay, attack: 0.09, endHz: 1480 });
    for (const [gap, length, force] of [[0.18, 0.17, 1], [0.43, 0.26, 0.67]]) {
      const onset = delay + gap;
      this.burst(1040, length, 0.68 * weight * force, { at, delay: onset, q: 1.4, endHz: 510, hold: 0.028 });
      this.burst(1890, length * 0.75, 0.25 * weight * force, { at, delay: onset + 0.018, q: 2.2, endHz: 1390 });
      this.tone(156, length, 0.16 * weight * force, { at, delay: onset + 0.012, shape: 'triangle', endHz: 83 });
    }
  }

  playIntercomStart(channel: IntercomChannel): void {
    this.stopSpeech();
    const at = this.intercomAt = channel === 'pa_intercom' ? PA[this.room] : channel === 'duct_handset' ? HANDSET : SLOT;
    if (channel === 'slot_whisper') { this.paperSlide(at, 0.66); return; }
    if (channel === 'duct_handset') {
      this.burst(610, 0.072, 0.58, { at, endHz: 390 });
      this.tone(348, 0.085, 0.15, { at, endHz: 241, delay: 0.044 });
      this.burst(1470, 0.12, 0.23, { at, delay: 0.068, endHz: 790 });
      return;
    }
    this.burst(2240, 0.025, 0.56, { at });
    this.tone(207, 0.062, 0.23, { at, endHz: 94, delay: 0.013 });
    this.burst(2460, 0.26, 0.55, { at, delay: 0.052, endHz: 760, q: 1.35 });
    this.smokerCough(at, 0.49, 0.24);
  }

  playIntercomEnd(): void {
    this.stopSpeech();
    const at = this.intercomAt ?? PA[this.room];
    this.burst(930, 0.21, 0.47, { at, attack: 0.012, hold: 0.055, endHz: 2670 });
    this.burst(2630, 0.025, 0.36, { at, delay: 0.205 });
    this.intercomAt = undefined;
  }

  setTtsEnabled(enabled: boolean): void {
    this.ttsEnabled = enabled;
    if (!enabled) this.stopSpeech();
  }

  private stopSpeech() {
    if (!this.utterance) return;
    this.utterance = undefined;
    try {
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel?.();
    } catch { /* The platform speech service may already have shut down. */ }
  }

  speakOptionalTts(text: string, speaker: 'CHEN' | 'SHEN'): void {
    if (!this.ttsEnabled || this.disposed || this.muted || this.volume === 0 || !text.trim() || typeof window === 'undefined') return;
    const previous = this.utterance;
    try {
      const synth = window.speechSynthesis;
      if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;
      const line = new window.SpeechSynthesisUtterance(text);
      const chen = speaker === 'CHEN';
      line.lang = /[\u3400-\u9fff]/u.test(text) ? 'zh-CN' : window.navigator.language;
      const locale = line.lang.split('-')[0].toLowerCase();
      const voices = (synth.getVoices?.() ?? []).filter(voice => voice.lang.toLowerCase().startsWith(locale));
      const preferred = chen ? /yunxi|yunyang|yunjian|kangkang|yunfeng|david|daniel|\bmale\b/i
        : /xiaoxiao|huihui|ting.?ting|mei.?jia|yaoyao|samantha|zira|\bfemale\b/i;
      line.voice = voices.find(v => v.localService && preferred.test(v.name))
        ?? voices.find(v => preferred.test(v.name)) ?? voices.find(v => v.localService) ?? voices[0] ?? null;
      line.pitch = chen ? 0.70 : 0.92;
      line.rate = chen ? 0.83 : 1.04;
      line.volume = this.volume * (chen ? 0.74 : 0.52);
      line.onend = line.onerror = () => { if (this.utterance === line) this.utterance = undefined; };
      this.utterance = line;
      synth.speak(line);
    } catch {
      // Some embedded browsers expose speechSynthesis without an installed service.
      this.utterance = previous;
    }
  }

  playHorrorEvent(event: HorrorEvent, playerPos: Vector3): void {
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
        this.wetBoot(position ?? this.stalkerPosition ?? [playerPos.x, 0.1, playerPos.z + 1.2], 0, weight);
        break;
      case 'crowbar_scrape': {
        const at = position ?? this.stalkerPosition ?? [13.7, 0.75, -2.12];
        this.burst(1970, 1.43, 0.91 * weight, { at, q: 3.2, attack: 0.14, hold: 0.57, endHz: 840 });
        this.burst(3290, 0.81, 0.56 * weight, { at, q: 6, delay: 0.26, attack: 0.24, endHz: 2040 });
        this.tone(391, 1.16, 0.13 * weight, { at, shape: 'triangle', attack: 0.19, endHz: 294 });
        this.steelHit(at, 1.37, 0.40 * weight, 185, 0.21);
        break;
      }
      case 'door_pounding': {
        const at = position ?? (event.roomId === 'DUCT-07' ? BULKHEAD : [14, 1.38, -2.18]);
        for (const [i, delay] of [0, 0.36, 0.87].entries()) {
          this.steelHit(at, delay, (i === 2 ? 1.45 : 1.12) * weight, 94 - 6 * i, 0.61);
          this.burst(286, 0.20, 0.63 * weight, { at, delay: delay + 0.02, endHz: 107 });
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
        this.smokerCough(position ?? PA[event.roomId], 0.58 * weight);
        break;
      case 'sedative_hiss': {
        const at = position ?? [-3.8, 2.85, -8.6];
        this.steelHit(at, 0, 0.32 * weight, 371, 0.09);
        this.burst(3470, 2.76, 0.90 * weight, { at, delay: 0.045, attack: 0.068, hold: 1.49, endHz: 1030 });
        this.burst(740, 2.31, 0.46 * weight, { at, delay: 0.22, attack: 0.35, hold: 0.82, endHz: 450 });
        break;
      }
    }
  }

  private grabHit(at: Point, weight: number) {
    const { micFilter, micLevel } = this.field!;
    const ctx = micFilter.context, now = ctx.currentTime;
    this.tone(108, 0.43, 1.08 * weight, { at, endHz: 36 });
    this.burst(260, 0.24, 0.86 * weight, { at, endHz: 120 });
    ramp(micLevel.gain, 0.18, now, 0.045);
    micLevel.gain.setValueAtTime(0.18, now + 0.24);
    micLevel.gain.linearRampToValueAtTime(1, now + 1.6);
    ramp(micFilter.frequency, 450, now, 0.04);
    micFilter.frequency.setValueAtTime(450, now + 0.25);
    micFilter.frequency.exponentialRampToValueAtTime(Math.min(18000, ctx.sampleRate * 0.46), now + 1.6);

    const output = this.master!;
    const overload = ctx.createWaveShaper();
    overload.curve = new Float32Array([-0.90, -0.90, -0.88, -0.65, 0, 0.67, 0.87, 0.88, 0.88]);
    overload.oversample = '2x';
    overload.connect(filterNode(gain(output, 0.23 * weight), 'lowpass', 2450));
    this.burst(730, 0.11, 2.8, { output: overload, attack: 0.007, hold: 0.02 });
    this.tone(96, 0.13, 2.6, { output: overload, endHz: 39 });
    this.tone(2590, 2.63, 0.053 * weight, { output, endHz: 2310, attack: 0.07, hold: 0.38 });
  }

  private transportClick(release = false) {
    this.burst(release ? 1420 : 2080, 0.036, 0.45, { at: DECK });
    this.tone(release ? 278 : 191, 0.078, 0.21, { at: DECK, endHz: 91, delay: 0.018 });
  }

  startTapePlayback(tape: TapeSpec, mode: TapePlaybackMode): void {
    const ctx = this.ctx;
    if (!ctx || !this.field || !Number.isFinite(tape.durationSec) || tape.durationSec <= 0) return;
    const format = [tape.durationSec, tape.speakerMood, tape.requiredMode.speed, tape.requiredMode.reverse].join('/');
    let recording = this.recordings.get(tape.id);
    if (recording?.format !== format) {
      recording = { format, buffer: recordTape(ctx, tape) };
      this.recordings.set(tape.id, recording);
    }
    if (this.tape) this.releaseTransport(this.tape);
    const speaker = pan(this.field.exterior, DECK);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.connect(speaker);
    const head = filterNode(filterNode(analyser, 'lowpass', 3160), 'highpass', 86);
    this.tape = { buffer: recording.buffer, mode: { ...mode }, head, speaker, analyser, start: 0, offset: 0, motion: [] };
    this.transportClick();
    this.runTransport(this.tape, 0);
  }

  private runTransport(tape: Transport, offset: number) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    if (tape.mode.reverse && !tape.backwards) {
      const b = tape.buffer;
      tape.backwards = ctx.createBuffer(1, b.length, b.sampleRate);
      const samples = tape.backwards.getChannelData(0);
      samples.set(b.getChannelData(0));
      samples.reverse();
    }
    src.buffer = tape.mode.reverse ? tape.backwards! : tape.buffer;
    const speed = tape.mode.speed === 'slow' ? 0.5 : 1;
    src.playbackRate.value = speed;
    src.loop = true;
    const env = gain(tape.head, 0);
    src.connect(env);
    env.gain.setTargetAtTime(1, now, 0.004);
    tape.motion = TAPE_MOTION.map(({ hz, depth }) => modulator(ctx, src.playbackRate, hz, speed * depth));
    for (const lfo of tape.motion) lfo.start(now);
    src.onended = () => {
      src.disconnect();
      env.disconnect();
      if (this.tape !== tape && tape.source === src) {
        tape.head.disconnect();
        tape.analyser.disconnect();
        tape.speaker.disconnect();
      }
    };
    tape.source = src;
    tape.envelope = env;
    tape.start = now;
    tape.offset = offset;
    src.start(now, wrap(tape.mode.reverse ? -offset : offset, tape.buffer.duration));
  }

  private releaseTransport(tape: Transport) {
    const now = tape.analyser.context.currentTime;
    tape.envelope?.gain.setTargetAtTime(0, now, 0.004);
    tape.source?.stop(now + 0.026);
    for (const lfo of tape.motion) lfo.stop(now + 0.026);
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
    this.releaseTransport(this.tape);
    this.tape = undefined;
    if (!this.disposed) this.transportClick(true);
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

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopTapePlayback();
    this.stopSpeech();
    for (const bed of this.beds) { bed.stop(); bed.disconnect(); }
    this.beds.length = 0;
    this.ballasts.length = 0;
    this.recordings.clear();
    for (const emitter of this.emitters.values()) emitter.node.disconnect();
    this.emitters.clear();
    this.drip?.disconnect();
    this.master?.disconnect();
    const ctx = this.ctx;
    this.ctx = undefined;
    this.master = undefined;
    this.field = undefined;
    this.body = undefined;
    this.generator = undefined;
    this.drip = undefined;
    this.uv = undefined;
    this.noise = undefined;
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
