import type { Vector3 } from 'three';
import { CIRCUIT_LIST, TRUTH_CONSTANTS } from '../data/truthTable';
import type { AnomalyEvent, CircuitId, OscilloscopeState, TapeFilterState, TapeSpec } from '../types';

type Point = [number, number, number];
const TRANSFORMER: Point = [9.5, 1.4, 6.2];
const PUDDLE: Point = [10.2, 0.1, 0.2];
const CHAMBER: Point = [0, 1.6, -7.5];
const TAU = 2 * Math.PI;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const wrap = (n: number, length: number) => ((n % length) + length) % length;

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

// A glottal impulse excites two damped formants. The changing vowel pair,
// consonant burst and asymmetric envelope preserve an audible direction.
function recordPhrase(track: Float32Array, rate: number, start: number, speed: number) {
  const vowels = [[480, 1450], [300, 2180], [720, 1190], [360, 870], [580, 1740]];
  let cursor = Math.floor(start * rate);
  for (let syllable = 0; syllable < 12; syllable++) {
    const [f1, f2] = vowels[(3 * syllable + Math.floor(syllable / 3)) % vowels.length];
    const length = (0.16 + 0.033 * (syllable % 4)) / speed;
    let phase = 0;
    for (let n = 0; n < length * rate && cursor + n < track.length; n++) {
      const t = n / rate;
      const u = t / length;
      const pitch = speed * (108 + 11 * Math.sin(2.7 * syllable) + 14 * (1 - u));
      phase = (phase + pitch / rate) % 1;
      const age = phase / pitch * speed;
      const vowel = Math.exp(-260 * age) * Math.sin(TAU * f1 * age)
        + 0.56 * Math.exp(-430 * age) * Math.sin(TAU * f2 * age);
      const attack = Math.min(1, t * 65 * speed);
      const breath = (Math.random() - 0.5) * Math.exp(-u * 18);
      track[cursor + n] += 0.31 * attack * (1 - u * u) * (vowel + breath);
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

function recordTape(ctx: AudioContext, tape: TapeSpec) {
  // The limited recording bandwidth is intentional. Playback uses the device rate.
  const rate = 16000;
  const buffer = ctx.createBuffer(1, Math.max(1, Math.round(tape.durationSec * rate)), rate);
  const data = buffer.getChannelData(0);
  const ratio = tape.harmonicRatio ?? 2;
  let lastNoise = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const wow = t + 0.00055 * Math.sin(TAU * 0.73 * t) + 0.00007 * Math.sin(TAU * 7.4 * t);
    const angle = TAU * tape.carrierHz * wow;
    const white = 2 * Math.random() - 1;
    const hiss = 0.042 * (white - 0.65 * lastNoise);
    lastNoise = white;
    data[i] = hiss + 0.18 * Math.sin(angle) + 0.10 * Math.sin(angle * ratio)
      + 0.024 * Math.sin(TAU * 96 * wow) * (1 + 0.4 * Math.sin(TAU * 1.3 * t));
  }
  const fast = tape.id === 'TAPE-B' ? 2 : 1;
  for (let at = 0.55; at < tape.durationSec; at += 8.3) {
    recordPhrase(data, rate, at, fast);
    if (tape.id !== 'TAPE-B') continue;
    recordStrike(data, rate, at + 2, 880 * fast, 8 * fast, 0.23);
    recordStrike(data, rate, at + 2.19, 660 * fast, 6 * fast, 0.20);
    recordStrike(data, rate, at + 2.7, 68 * fast, 15 * fast, 0.45);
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
  source?: AudioBufferSourceNode;
  envelope?: GainNode;
  start: number;
  offset: number; // seconds measured from the head of the forward recording
  dry: GainNode;
  wet: GainNode;
  filter: BiquadFilterNode;
  analyser: AnalyserNode;
}

interface ScopeVoice {
  freq: number;
  phase: number;
  ratio: number;
  bus: GainNode;
  sources: OscillatorNode[];
}

export class SoundEngine {
  private ctx?: AudioContext;
  private master?: GainNode;
  private noise?: AudioBuffer;
  private transformer?: GainNode;
  private chamber?: GainNode;
  private chamberPulse?: OscillatorNode;
  private uv?: GainNode;
  private uvActive = false;
  private volume = 0.8;
  private muted = false;
  private disposed = false;
  private dripIn = 2.4;
  private facing: Point = [0, 0, -1];
  private tape?: Transport;
  private scope?: ScopeVoice;
  private readonly beds: AudioScheduledSourceNode[] = [];

  async unlock(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const Audio = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      const ctx = this.ctx = new Audio();
      this.master = gain(ctx.destination, this.muted ? 0 : this.volume);
      this.noise = noiseBuffer(ctx);
      this.buildBeds(this.master);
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

  private buildBeds(out: GainNode) {
    const ctx = out.context;
    const air = ctx.createBufferSource();
    air.buffer = this.noise!;
    air.loop = true;
    air.connect(filterNode(gain(pan(out, [-2.5, 2.9, 1.2]), 0.23), 'lowpass', 260));
    const mains = this.transformer = gain(pan(out, TRANSFORMER), 0.08);
    const sub = this.chamber = gain(pan(out, CHAMBER), 0.05);
    const tremolo = gain(sub, 0.74);
    const pulse = this.chamberPulse = ctx.createOscillator();
    pulse.frequency.value = 0.57;
    const depth = ctx.createGain();
    depth.gain.value = 0.23;
    pulse.connect(depth).connect(tremolo.gain);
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
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const kw = CIRCUIT_LIST.reduce((sum, c) => sum + (circuits[c.id] ? c.kw : 0), 0);
    const stress = clamp(threatLevel / 100, 0, 1);
    const chamber = (circuits.CHAMBER_AMP ? 0.13 : 0.042) + stress * 0.14;
    this.chamber?.gain.setTargetAtTime(oscMode === 'cancelled' ? 0 : chamber * (oscMode === 'constructive' ? 1.8 : 1), now, 0.32);
    this.chamberPulse?.frequency.setTargetAtTime(0.43 + stress * stress * 1.6, now, 0.3);
    this.transformer?.gain.setTargetAtTime(0.018 + kw * 0.0038 + (kw > 18 ? 0.043 : 0), now, 0.2);
    this.dripIn -= Math.max(0, dt);
    if (this.dripIn <= 0) {
      this.tone(920, 0.086, 0.08, { endHz: 1620, at: PUDDLE });
      this.burst(2400, 0.025, 0.035, { at: PUDDLE });
      this.dripIn = 2.1 + Math.random() * 4.7;
    }
  }

  private pulse(hz: number, duration: number, level: number, noise: boolean,
    options: PulseOptions) {
    const ctx = this.ctx, master = this.master;
    if (!ctx || !master || ctx.state !== 'running') return;
    const at = ctx.currentTime + (options.delay ?? 0);
    const emitter = options.at && pan(master, options.at);
    const env = gain(emitter || master, 0);
    const attack = Math.min(duration * 0.8, options.attack ?? 0.003);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level, at + attack);
    env.gain.exponentialRampToValueAtTime(0.00001, at + duration);
    let source: OscillatorNode | AudioBufferSourceNode;
    let filter: BiquadFilterNode | undefined;
    if (noise) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise!;
      src.loop = true;
      filter = filterNode(env, 'bandpass', hz, options.q ?? 0.7);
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
    const weight = 0.45 + 0.55 * clamp(event.intensity, 0, 1);
    const length = Math.hypot(this.facing[0], this.facing[2]) || 1;
    const behind: Point = [playerPos.x - 2.7 * this.facing[0] / length, 2.5,
      playerPos.z - 2.7 * this.facing[2] / length];
    switch (event.type) {
      case 'pipe_knock':
        for (const delay of [0, 0.23, 0.61]) {
          this.tone(362, 0.32, 0.26 * weight, { at: behind, delay, shape: 'triangle' });
          this.burst(1600, 0.045, 0.38 * weight, { at: behind, delay });
        }
        break;
      case 'footsteps_behind':
        for (let i = 0; i < 5; i++) {
          const at: Point = [-2.5 + i * 0.92, 0.18, -5.25];
          this.tone(108, 0.2, 0.33 * weight, { at, delay: 0.56 * i, endHz: 52 });
          this.burst(1330, 0.14, 0.32 * weight, { at, delay: 0.56 * i + 0.04 });
        }
        break;
      case 'tape_click':
        this.burst(2160, 0.043, 0.52 * weight, { at: [8, 1.2, -6] });
        this.tone(166, 0.48, 0.14 * weight, { at: [8, 1.2, -6], endHz: 240, delay: 0.04 });
        break;
      case 'breathing_vent':
        this.burst(740, 1.4, 0.57 * weight, { at: behind, attack: 0.55 });
        this.burst(430, 1.8, 0.65 * weight, { at: behind, attack: 0.33, delay: 1.5 });
        break;
      case 'breaker_trip':
        this.burst(1800, 0.08, 0.68 * weight, { at: TRANSFORMER });
        this.tone(155, 0.35, 0.5 * weight, { at: TRANSFORMER, endHz: 42, delay: 0.04 });
        break;
      case 'sensory_breach':
        this.tone(72, 2.9, 0.68 * weight, { at: behind, attack: 0.9, endHz: 24 });
        this.burst(210, 2.3, 0.55 * weight, { at: behind, attack: 0.85 });
        break;
      case 'chair_rotate': this.burst(830, 0.67, 0.23 * weight, { at: [0, 0.6, -2.5], q: 3, attack: 0.1 }); break;
      case 'fluorescent_die': this.burst(2900, 0.17, 0.47 * weight, { at: [10, 2.85, 0] }); break;
      case 'glass_silhouette': this.tone(126, 0.6, 0.14 * weight, { at: [0, 1.7, -4.1], attack: 0.19 }); break;
    }
  }

  startTapePlayback(tape: TapeSpec, filter: TapeFilterState): void {
    const ctx = this.ctx, master = this.master;
    if (!ctx || !master) return;
    this.stopTapePlayback();
    const buffer = recordTape(ctx, tape);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.connect(master);
    const dry = gain(analyser, filter.bandpass ? 0 : 0.65);
    const wet = gain(analyser, filter.bandpass ? 0.95 : 0);
    // The deck's analysis head selects the speech band on B and the low-frequency
    // instrumentation band on the calibration reels.
    const band = filterNode(wet, 'bandpass', tape.id === 'TAPE-B' ? 1100 : tape.carrierHz * 1.22, 0.76);
    this.tape = { buffer, settings: { ...filter }, dry, wet, filter: band, analyser, start: 0, offset: 0 };
    this.runTransport(this.tape, 0);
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
    src.playbackRate.value = tape.settings.halfSpeed ? 0.5 : 1;
    src.loop = true;
    const env = gain(tape.dry, 0);
    env.connect(tape.filter);
    src.connect(env);
    env.gain.setTargetAtTime(1, now, 0.004);
    src.onended = () => {
      src.disconnect(); env.disconnect();
      if (this.tape !== tape && tape.source === src) {
        tape.dry.disconnect(); tape.filter.disconnect(); tape.wet.disconnect(); tape.analyser.disconnect();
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
  }

  updateTapeFilter(filter: TapeFilterState): void {
    const tape = this.tape;
    if (!tape || !this.ctx) return;
    const now = this.ctx.currentTime;
    const old = tape.settings;
    if (old.bandpass !== filter.bandpass) {
      tape.wet.gain.setTargetAtTime(filter.bandpass ? 0.95 : 0, now, 0.014);
      tape.dry.gain.setTargetAtTime(filter.bandpass ? 0 : 0.65, now, 0.014);
    }
    const changeTransport = old.reverse !== filter.reverse || old.halfSpeed !== filter.halfSpeed;
    const speed = (old.reverse ? -1 : 1) * (old.halfSpeed ? 0.5 : 1);
    const position = wrap(tape.offset + (now - tape.start) * speed, tape.buffer.duration);
    tape.settings = { ...filter };
    if (changeTransport) {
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
  delay?: number;
  attack?: number;
  endHz?: number;
  shape?: OscillatorType;
  q?: number;
}
