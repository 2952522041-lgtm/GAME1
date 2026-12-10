import { EXPANSION_WAYPOINTS } from '../data/expansionData';

export type ExpansionPosition = readonly [number, number, number];
export type ExpansionZone = 'none' | 'loft' | 'courtyard' | 'guardhouse';
export type ExpansionSurface = 'gravel' | 'mud' | 'tin' | 'loft_wood';

export interface ExpansionEnvironment {
  zone: ExpansionZone;
  /** World coordinates of the engine. Omit to keep its last position. */
  vanPos?: ExpansionPosition;
  rainIntensity: number;
  vanRunning: boolean;
  /** Elapsed game time in seconds. Envelopes and clue rhythms use the audio clock. */
  dt: number;
}

type Point = ExpansionPosition;
type Texture = 'air' | 'drops' | 'diesel' | 'wiper';
const HATCH: Point = [5.85, 2.92, -0.71];
const DEFAULT_VAN = EXPANSION_WAYPOINTS.driver_van.position;
const RATE = 16000;
const TAU = 2 * Math.PI;
const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const unit = (n: number) => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
const validPoint = (p: Point) => p.every(n => Number.isFinite(Math.fround(n)));

export function scheduleValue(param: AudioParam, value: number, at: number, curve: 'step' | 'linear' | 'exp' = 'step') {
  if (curve === 'exp' && param.exponentialRampToValueAtTime) param.exponentialRampToValueAtTime(value, at);
  else if (curve !== 'step' && param.linearRampToValueAtTime) param.linearRampToValueAtTime(value, at);
  else if (param.setValueAtTime) param.setValueAtTime(value, at);
  else param.value = value;
}

/** The controller supplies the contact itself. Its stride interval carries the running speed. */
export class FootfallPattern {
  private seed = Math.floor(Math.random() * 0x100000000);
  private previous = -Infinity;
  private side = -1;

  private sample() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 0x100000000;
  }

  next(now: number, crouch: boolean) {
    const interval = now - this.previous;
    this.previous = now;
    this.side *= -1;
    // The normal 2.45 m/s walk lands every .47 s, a full sprint about every .34 s.
    const run = crouch || interval < 0.16 ? 0 : unit((0.45 - interval) / 0.11);
    return {
      run, side: this.side * (0.12 + 0.025 * this.sample()),
      pitch: 0.96 + 0.08 * this.sample() + 0.012 * this.side,
      grit: 0.23 + 0.56 * this.sample(),
      weight: (crouch ? 0.30 : 1 + 0.32 * run) * (0.93 + 0.10 * this.sample()),
      attack: crouch ? 0.025 : 0.011 - 0.006 * run,
      roll: (crouch ? 0.079 : 0.049 - 0.018 * run) + 0.017 * this.sample(),
    };
  }
}

function place(node: PannerNode | AudioListener, [x, y, z]: Point) {
  if (node.positionX && node.positionY && node.positionZ) {
    node.positionX.value = x;
    node.positionY.value = y;
    node.positionZ.value = z;
  } else node.setPosition?.(x, y, z);
}

function airTexture(ctx: BaseAudioContext) {
  const buffer = ctx.createBuffer(2, Math.round(3.73 * RATE), RATE);
  for (let ear = 0; ear < 2; ear++) {
    const data = buffer.getChannelData(ear);
    let low = 0, mid = 0;
    const grain = () => {
      const white = between(-1, 1);
      low += 0.032 * (white - low);
      mid += 0.38 * (white - mid);
      return 0.90 * low + 0.55 * mid + 0.32 * white;
    };
    for (let i = 0; i < data.length; i++) data[i] = grain();
    // Continue the noise through the splice. Each ear has its own recording.
    const overlap = Math.round(0.16 * RATE);
    for (let i = 0; i < overlap; i++) {
      const angle = Math.PI * 0.5 * i / (overlap - 1);
      data[i] = Math.sin(angle) * data[i] + Math.cos(angle) * grain();
    }
  }
  return buffer;
}

function dropTexture(ctx: BaseAudioContext) {
  const buffer = ctx.createBuffer(2, Math.round(4.91 * RATE), RATE);
  for (let ear = 0; ear < 2; ear++) {
    const data = buffer.getChannelData(ear);
    for (let offset = 0; offset < data.length; offset += Math.round(between(0.003, 0.032) * RATE)) {
      const hz = between(570, 3280), level = between(0.11, 0.48);
      const decay = Math.exp(-1 / (RATE * between(0.0017, 0.006)));
      let amplitude = level;
      for (let n = 0; amplitude > 0.001; n++, amplitude *= decay) {
        // A bead breaks on contact, followed by the short pitched splash.
        data[(offset + n) % data.length] += amplitude * (0.58 * Math.sin(TAU * hz * n / RATE) + between(-0.42, 0.42));
      }
    }
  }
  return buffer;
}

function motorTexture(ctx: BaseAudioContext) {
  const buffer = ctx.createBuffer(1, 4 * RATE, RATE);
  const data = buffer.getChannelData(0);
  let exhaust = 0;
  for (let i = 0; i < data.length; i++) {
    const turn = TAU * i / data.length;
    // Four unevenly loaded cylinders, 780 rpm, two firings per revolution.
    const firing = 104 * turn + 0.23 * Math.sin(3 * turn) + 0.09 * Math.sin(7 * turn);
    exhaust += 0.14 * (between(-1, 1) - exhaust);
    // The knock is silent at the splice while the flywheel stays in phase.
    const knock = Math.max(0, -Math.cos(firing)) ** 8;
    data[i] = (0.91 + 0.09 * Math.sin(firing / 4)) * (0.31 * Math.sin(firing)
      + 0.27 * Math.sin(2 * firing + 0.38) + 0.16 * Math.sin(3 * firing) + knock * exhaust);
  }
  return buffer;
}

function wiperTexture(ctx: BaseAudioContext) {
  const buffer = ctx.createBuffer(1, Math.round(2.71 * RATE), RATE);
  const data = buffer.getChannelData(0);
  for (const [start, duration, returning] of [[0.08, 0.58, 0], [0.75, 0.48, 1]]) {
    let rubber = 0, phase = 0;
    for (let n = 0; n < duration * RATE; n++) {
      const u = n / (duration * RATE), sweep = Math.sin(Math.PI * u);
      rubber += (0.09 + 0.23 * sweep) * (between(-1, 1) - rubber);
      phase += TAU * (returning ? 215 - 63 * u : 138 + 71 * u) / RATE;
      data[Math.round(start * RATE) + n] = sweep * (0.72 * rubber + 0.08 * Math.sin(phase) * (1 - sweep));
    }
  }
  return buffer;
}

const makeTexture = { air: airTexture, drops: dropTexture, diesel: motorTexture, wiper: wiperTexture };

interface Stroke {
  delay?: number;
  attack?: number;
  hold?: number;
  endHz?: number;
  shape?: OscillatorType;
  q?: number;
}

/** One acoustic event or bed owns its entire graph, including future notes. */
class Sound {
  readonly ctx: BaseAudioContext;
  readonly start: number;
  private readonly nodes: AudioNode[] = [];
  private readonly params: AudioParam[] = [];
  private readonly targets = new Map<AudioParam, number>();
  private readonly sources = new Set<AudioScheduledSourceNode>();

  constructor(public output: AudioNode, private readonly air: () => AudioBuffer,
    private readonly released: (sound: Sound) => void) {
    this.ctx = output.context;
    this.start = this.ctx.currentTime;
  }

  private own<T extends AudioNode>(node: T) {
    this.nodes.push(node);
    return node;
  }

  private source<T extends AudioScheduledSourceNode>(node: T, out: AudioNode) {
    this.own(node).connect(out);
    this.sources.add(node);
    node.onended = () => {
      node.onended = null;
      this.sources.delete(node);
      if (!this.sources.size) this.disconnect();
    };
    return node;
  }

  gain(level: number, out = this.output) {
    const gain = this.own(this.ctx.createGain());
    gain.gain.value = level;
    this.params.push(gain.gain);
    gain.connect(out);
    return gain;
  }

  filter(type: BiquadFilterType, hz: number, q = 0.7, out = this.output) {
    const filter = this.own(this.ctx.createBiquadFilter());
    filter.type = type;
    filter.frequency.value = Math.min(hz, this.ctx.sampleRate * 0.46);
    if (filter.Q) filter.Q.value = q;
    this.params.push(filter.frequency);
    filter.connect(out);
    return filter;
  }

  pan(at: Point, out = this.output) {
    const panner = this.own(this.ctx.createPanner());
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.6;
    panner.rolloffFactor = 0.8;
    place(panner, at);
    panner.connect(out);
    return panner;
  }

  delay(seconds: number, out: AudioNode) {
    const delay = this.own(this.ctx.createDelay(seconds));
    delay.delayTime.value = seconds;
    delay.connect(out);
    return delay;
  }

  oscillator(hz: number, shape: OscillatorType, out: AudioNode) {
    const oscillator = this.source(this.ctx.createOscillator(), out);
    oscillator.type = shape;
    oscillator.frequency.value = Math.min(hz, this.ctx.sampleRate * 0.46);
    this.params.push(oscillator.frequency);
    return oscillator;
  }

  modulate(param: AudioParam, hz: number, depth: number) {
    const amount = this.own(this.ctx.createGain());
    amount.gain.value = depth;
    amount.connect(param);
    this.oscillator(hz, 'sine', amount).start(this.start);
  }

  loop(buffer: AudioBuffer, out: AudioNode, offset = 0) {
    const source = this.source(this.ctx.createBufferSource(), out);
    source.buffer = buffer;
    source.loop = true;
    source.start(this.start, offset);
    return source;
  }

  target(param: AudioParam, value: number, seconds: number, at = this.ctx.currentTime) {
    if (this.targets.get(param) === value) return;
    this.targets.set(param, value);
    if (param.setTargetAtTime) param.setTargetAtTime(value, at, seconds);
    else scheduleValue(param, value, at + 3 * seconds, 'linear');
  }

  private envelope(at: number, duration: number, level: number, stroke: Stroke) {
    const env = this.gain(0);
    const attack = Math.min(stroke.attack ?? 0.004, duration * 0.6);
    const release = duration - Math.min(0.006, duration * 0.1);
    scheduleValue(env.gain, 0, at);
    scheduleValue(env.gain, level, at + attack, 'linear');
    if (stroke.hold) scheduleValue(env.gain, level, at + Math.min(attack + stroke.hold, release));
    scheduleValue(env.gain, level * 0.008, at + release, 'exp');
    scheduleValue(env.gain, 0, at + duration, 'linear');
    return env;
  }

  private glide(param: AudioParam, at: number, duration: number, endHz?: number) {
    if (endHz === undefined) return;
    scheduleValue(param, param.value, at);
    scheduleValue(param, Math.min(endHz, this.ctx.sampleRate * 0.46), at + duration, 'exp');
  }

  tone(hz: number, duration: number, level: number, stroke: Stroke = {}) {
    const at = this.start + (stroke.delay ?? 0);
    const osc = this.oscillator(hz, stroke.shape ?? 'sine', this.envelope(at, duration, level, stroke));
    this.glide(osc.frequency, at, duration, stroke.endHz);
    osc.start(at);
    osc.stop?.(at + duration);
  }

  noise(hz: number, duration: number, level: number, stroke: Stroke = {}) {
    const buffer = this.air(), at = this.start + (stroke.delay ?? 0);
    const band = this.filter('bandpass', hz, stroke.q ?? 0.75, this.envelope(at, duration, level, stroke));
    this.glide(band.frequency, at, duration, stroke.endHz);
    const source = this.source(this.ctx.createBufferSource(), band);
    source.buffer = buffer;
    source.start(at, between(0, buffer.duration - duration));
    source.stop?.(at + duration);
  }

  stopAt(time: number) {
    for (const source of this.sources) source.stop?.(time);
  }

  stop() {
    for (const param of this.params) param.cancelScheduledValues?.(0);
    for (const source of this.sources) source.onended = null;
    this.stopAt(this.ctx.currentTime);
    this.sources.clear();
    this.disconnect();
  }

  private disconnect() {
    for (const node of this.nodes) node.disconnect?.();
    this.nodes.length = this.params.length = 0;
    this.targets.clear();
    this.released(this);
  }
}

interface Yard {
  sound: Sound;
  wash: GainNode;
  gravel: GainNode;
  roof: GainNode;
  wind: GainNode;
  motor: GainNode;
  wipers: GainNode;
  van: PannerNode;
  rain: number;
  running: boolean;
  nextDrop: number;
}

/** Mount on the unlocked engine's mix bus. The host owns its context and destination. */
export class ExpansionAudio {
  private destination?: AudioNode;
  private readonly sounds = new Set<Sound>();
  private textures: Partial<Record<Texture, AudioBuffer>> = {};
  private outside?: { wall: BiquadFilterNode; level: GainNode; echo?: DelayNode; sound: Sound };
  private loft?: { sound: Sound; level: GainNode };
  private readonly monitors = new Map<Sound, GainNode>();
  private yard?: Yard;
  private siren?: { sound: Sound; level: GainNode };
  private zone: ExpansionZone = 'none';
  private vanPos: Point = DEFAULT_VAN;
  private position: Point = [0, 1.65, 0];
  private forward: Point = [0, 0, -1];
  private boots = new FootfallPattern();
  private coaxPulled = false;

  constructor(context?: AudioContext, masterDestination: AudioNode | undefined = context?.destination) {
    this.destination = masterDestination;
  }

  private get output() {
    return this.destination?.context.state === 'running' ? this.destination : undefined;
  }

  private texture(ctx: BaseAudioContext, kind: Texture) {
    return this.textures[kind] ??= makeTexture[kind](ctx);
  }

  private group(out: AudioNode) {
    const sound = new Sound(out, () => this.texture(out.context, 'air'), released => {
      this.sounds.delete(released);
      this.monitors.delete(released);
      if (this.siren?.sound === released) this.siren = undefined;
    });
    this.sounds.add(sound);
    return sound;
  }

  setListenerPose(pos: Point, forward: Point): void {
    const listener = this.output?.context.listener;
    if (!listener || !validPoint(pos) || !validPoint(forward)) return;
    const length = Math.hypot(...forward);
    if (!length) return;
    this.position = [...pos];
    this.forward = [forward[0] / length, forward[1] / length, forward[2] / length];
    const [x, y, z] = this.forward;
    const up: Point = Math.abs(y) > 0.999 ? [0, 0, 1] : [0, 1, 0];
    place(listener, pos);
    if (listener.forwardX) {
      listener.forwardX.value = x;
      listener.forwardY.value = y;
      listener.forwardZ.value = z;
      [listener.upX.value, listener.upY.value, listener.upZ.value] = up;
    } else listener.setOrientation?.(x, y, z, ...up);
    if (this.yard) this.updateVan(this.yard);
  }

  private nearListener(side: number, height: number, reach: number): Point {
    // SoundEngine can already be driving the shared listener every frame.
    const l = this.output?.context.listener;
    const [x, y, z] = l?.positionX ? [l.positionX.value, l.positionY.value, l.positionZ.value] : this.position;
    const fx = l?.forwardX?.value ?? this.forward[0], fz = l?.forwardZ?.value ?? this.forward[2];
    const length = Math.hypot(fx, fz) || 1;
    return [x + (fx * reach - fz * side) / length, y + height, z + (fz * reach + fx * side) / length];
  }

  private exterior(out: AudioNode) {
    if (this.outside) return this.outside;
    const sound = this.group(out);
    const indoors = this.zone === 'guardhouse';
    const level = sound.gain(indoors ? 0.43 : 1);
    const wall = sound.filter('lowpass', indoors ? 490 : 6400, 0.65, level);
    // The retaining wall answers first. The weaker, darker return off the
    // opposite slope arrives later and survives the end of the dry note.
    const echo = typeof sound.ctx.createDelay === 'function'
      ? sound.delay(0.19, sound.filter('lowpass', 1460, 0.62, sound.gain(0.20, wall))) : undefined;
    if (echo) echo.connect(sound.delay(0.24, sound.filter('lowpass', 850, 0.62, sound.gain(0.095, wall))));
    return this.outside = { wall, level, echo, sound };
  }

  private cue(at?: Point, outdoor = false, reflects = false) {
    const out = this.output;
    if (!out || (at && !validPoint(at))) return;
    const field = outdoor ? this.exterior(out) : undefined;
    const sound = this.group(field?.wall ?? out);
    if (at) {
      const panner = sound.pan(at);
      if (reflects && field?.echo) panner.connect(field.echo);
      sound.output = panner;
    }
    return sound;
  }

  private buildLoft(out: AudioNode) {
    const sound = this.group(out), level = sound.gain(0);
    const below = sound.filter('lowpass', 116, 0.55, sound.pan(HATCH, level));
    sound.oscillator(49.8, 'triangle', sound.gain(0.074, below)).start(sound.start);
    sound.oscillator(100.3, 'sine', sound.gain(0.016, below)).start(sound.start);
    const dust = sound.filter('lowpass', 520, 0.6, sound.gain(0.023, level));
    const air = sound.loop(this.texture(sound.ctx, 'air'), dust);
    const [rigX, deckY, rigZ] = EXPANSION_WAYPOINTS.pa_rig.position;
    const cabinet = sound.filter('lowpass', 3600, 0.58, sound.pan([rigX + 0.32, deckY + 1.15, rigZ], level));
    // A broad plywood bending mode just overhead, excited by the air through the hatch.
    air.connect(sound.filter('bandpass', 206, 1.8, sound.gain(0.024, sound.pan([8.3, 7.48, -1.1], level))));
    const monitor = sound.gain(this.coaxPulled ? 0 : 1, cabinet);
    // The cabinet absorbs the PAL line carrier. The winding's quieter lower mode
    // and the dry, narrow wash behind the glass give the monitor its audible pitch.
    if (15625 < sound.ctx.sampleRate * 0.46) {
      sound.oscillator(15625, 'sine', sound.gain(0.0016, monitor)).start(sound.start);
      sound.oscillator(15625 / 8, 'sine', sound.gain(0.0028, monitor)).start(sound.start);
    }
    air.connect(sound.filter('bandpass', 2450, 0.8, sound.gain(0.021, monitor)));
    this.monitors.set(sound, monitor);
    return { sound, level };
  }

  private buildYard(out: AudioNode): Yard {
    const wall = this.exterior(out).wall, sound = this.group(out);
    const wash = sound.gain(0, wall), gravel = sound.gain(0, wall), roof = sound.gain(0);
    const wind = sound.gain(0, wall);
    const van = sound.pan(this.vanPos, wall), motor = sound.gain(0, van), wipers = sound.gain(0, van);
    const air = this.texture(sound.ctx, 'air');
    sound.loop(air, sound.filter('highpass', 430, 0.65, wash));
    const drops = sound.loop(this.texture(sound.ctx, 'drops'), sound.filter('bandpass', 1160, 0.74, gravel));
    // The same water excites two sheet modes and the cavity under the eaves.
    drops.connect(sound.filter('bandpass', 2170, 4.8, roof));
    drops.connect(sound.filter('bandpass', 765, 3.3, sound.gain(0.76, roof)));
    drops.connect(sound.filter('lowpass', 380, 1.8, sound.gain(0.58, roof)));
    const gust = sound.gain(0.61, wind), pines = sound.filter('lowpass', 315, 0.65, gust);
    sound.loop(air, pines, 1.57);
    sound.modulate(gust.gain, 0.085, 0.32);
    sound.modulate(pines.frequency, 0.057, 105);
    const [pineX, groundY, pineZ] = EXPANSION_WAYPOINTS.pine_shadow.position;
    const needles = sound.filter('bandpass', 740, 0.8, sound.gain(0.23, sound.pan([pineX, groundY + 3.6, pineZ], gust)));
    sound.loop(air, needles, 2.34);
    sound.loop(this.texture(sound.ctx, 'diesel'), sound.filter('lowpass', 720, 0.65, motor));
    sound.loop(this.texture(sound.ctx, 'wiper'), sound.filter('bandpass', 860, 0.73, wipers));
    return { sound, wash, gravel, roof, wind, van, motor, wipers, rain: 0, running: false, nextDrop: 0.36 };
  }

  private updateVan({ sound, motor, wipers, running, rain }: Yard) {
    const [x, y, z] = this.position;
    const distance = Math.round(4 * Math.hypot(x - this.vanPos[0], y - this.vanPos[1], z - this.vanPos[2])) / 4;
    // HRTF inverse distance carries both. Rubber on glass loses definition
    // sooner than the engine block as the listener backs away.
    const near = 1 / (1 + Math.max(0, distance - 1.6) / 6);
    sound.target(motor.gain, running ? 0.25 + 0.08 * near : 0, 0.20);
    sound.target(wipers.gain, running ? rain * (0.10 + 0.29 * near) : 0, 0.15);
  }

  updateEnvironment({ zone, rainIntensity, vanRunning, vanPos, dt }: ExpansionEnvironment): void {
    const out = this.output;
    if (!out) return;
    this.zone = zone;
    if (vanPos && validPoint(vanPos) && vanPos.some((v, i) => v !== this.vanPos[i])) {
      this.vanPos = [...vanPos];
      if (this.yard) place(this.yard.van, vanPos);
    }
    if (zone === 'loft') this.loft ??= this.buildLoft(out);
    if (this.loft) {
      const { sound, level } = this.loft;
      sound.target(level.gain, zone === 'loft' ? 1 : 0, 0.18);
      if (zone !== 'loft') {
        sound.stopAt(out.context.currentTime + 1.45);
        this.loft = undefined;
      }
    }
    const underRoof = zone === 'guardhouse', courtyard = zone === 'courtyard';
    const onSurface = courtyard || underRoof;
    if (!onSurface && this.siren) this.siren.sound.target(this.siren.level.gain, 0, 0.23);
    if (onSurface) this.yard ??= this.buildYard(out);
    if (onSurface && this.outside) {
      const { sound, wall, level } = this.outside;
      sound.target(wall.frequency, Math.min(underRoof ? 490 : 6400, out.context.sampleRate * 0.46), 0.24);
      sound.target(level.gain, underRoof ? 0.43 : 1, 0.32);
    }
    const yard = this.yard;
    if (!yard) return;
    const { sound, wash, gravel, roof, wind } = yard;
    const rain = unit(rainIntensity);
    // Matched envelopes trade the same continuous drop recording at the threshold.
    sound.target(wash.gain, rain * (courtyard ? 0.24 : underRoof ? 0.085 : 0), 0.32);
    sound.target(gravel.gain, courtyard ? 0.42 * rain : 0, 0.32);
    sound.target(roof.gain, underRoof ? 0.81 * rain : 0, 0.32);
    sound.target(wind.gain, onSurface ? 0.13 + 0.17 * rain : 0, 0.41);
    yard.running = onSurface && vanRunning;
    yard.rain = rain;
    this.updateVan(yard);
    if (!onSurface) {
      sound.stopAt(out.context.currentTime + 2.5);
      this.yard = undefined;
      return;
    }
    if (!rain) return;
    yard.nextDrop -= Math.min(0.25, unit(dt));
    if (yard.nextDrop <= 0) {
      yard.nextDrop = between(0.33, 0.94) / (0.4 + rain);
      const drop = this.group(underRoof ? roof : gravel);
      drop.output = drop.pan(this.nearListener(between(-1.5, 1.5), underRoof ? 0.83 : -1.3, between(-0.8, 1.4)));
      drop.noise(underRoof ? 2480 : 1780, 0.031, 0.25);
      drop.tone(underRoof ? between(670, 780) : between(820, 1240), underRoof ? 0.18 : 0.052, 0.078);
    }
  }

  playLadderClimb(stepIndex: number, ascending: boolean): void {
    const rung = Number.isFinite(stepIndex) ? Math.abs(Math.trunc(stepIndex)) % 4 : 0;
    const sound = this.cue(this.nearListener(rung % 2 ? -0.12 : 0.12, -0.93, 0.23));
    if (!sound) return;
    const hz = [274, 307, 286, 321][rung], contact = ascending ? 0.043 : 0;
    sound.noise(ascending ? 470 : 810, 0.16, 0.28, { delay: ascending ? 0 : 0.048, endHz: ascending ? 820 : 370, attack: 0.017 });
    sound.tone(hz, 0.34, 0.17, { delay: contact, endHz: hz * 0.98 });
    sound.tone(hz * 2.71, 0.14, 0.062, { delay: contact });
    sound.noise(1640, 0.028, 0.29, { delay: contact });
    sound.tone(hz, 0.13, 0.044, { delay: contact + 0.026 });
  }

  playLoftBoltSlide(locked: boolean): void {
    const sound = this.cue(HATCH);
    if (!sound) return;
    const seat = locked ? 0.31 : 0.23;
    sound.tone(182, 0.09, 0.13, { endHz: 97 });
    sound.noise(locked ? 540 : 1170, seat, 0.35, { attack: 0.045, hold: 0.09, q: 1.5, endHz: locked ? 1410 : 410 });
    sound.noise(2070, 0.032, locked ? 0.41 : 0.26, { delay: seat });
    sound.tone(locked ? 142 : 216, 0.24, 0.22, { delay: seat, endHz: locked ? 113 : 163 });
    sound.tone(578, 0.075, 0.072, { delay: seat + 0.019 });
  }

  setPaSabotaged(sabotaged: boolean): void {
    this.coaxPulled = sabotaged;
    for (const [sound, monitor] of this.monitors) {
      const now = sound.ctx.currentTime, rail = monitor.gain;
      if (rail.cancelAndHoldAtTime) rail.cancelAndHoldAtTime(now);
      else {
        const current = rail.value;
        rail.cancelScheduledValues?.(now);
        rail.setValueAtTime?.(current, now);
      }
      scheduleValue(rail, sabotaged ? 0 : 1, now + 0.008, 'linear');
    }
  }

  playPaCoaxRip(): void {
    this.setPaSabotaged(true);
    const sound = this.cue(this.nearListener(0.17, -0.25, 0.4));
    if (!sound) return;
    sound.noise(1260, 0.07, 0.33, { endHz: 2610, q: 1.4, attack: 0.017 });
    sound.tone(740, 0.041, 0.105, { delay: 0.047, endHz: 289 });
    sound.tone(60, 0.11, 0.16, { delay: 0.053, hold: 0.075 });
    sound.noise(2990, 0.106, 0.39, { delay: 0.072, hold: 0.094 });
    // The rail falls at the pull. The loose connector grounds at the last crackle.
    for (const [bed, monitor] of this.monitors) bed.target(monitor.gain, 0, 0.003, sound.start + 0.17);
  }

  private gravel(sound: Sound, weight: number, roll: number) {
    sound.noise(between(420, 610), 0.105, 0.38 * weight, { endHz: 290 });
    for (const delay of [0.008, roll, roll + between(0.022, 0.049)]) {
      sound.noise(between(980, 2470), between(0.031, 0.068), 0.29 * weight, { delay, endHz: 610 });
    }
  }

  playSurfaceFootstep(surface: ExpansionSurface, crouching: boolean): void {
    const out = this.output;
    if (!out) return;
    const { side, weight, roll, pitch, attack, run } = this.boots.next(out.context.currentTime, crouching);
    const sound = this.cue(this.nearListener(side, crouching ? -0.87 : -1.54, 0.16));
    if (!sound) return;
    const heel = (crouching ? 79 : 93 + 8 * run) * pitch;
    sound.tone(heel, 0.17, 0.21 * weight, { attack, endHz: heel * 0.46 });
    switch (surface) {
      case 'gravel':
        this.gravel(sound, weight, roll);
        break;
      case 'mud':
        sound.noise(345 * pitch, 0.22, 0.47 * weight, { attack: 0.019, endHz: 165 });
        sound.noise(390, 0.16, 0.32 * weight, { delay: roll + 0.06, attack: 0.041, q: 2.3, endHz: 1050 });
        sound.tone(between(165, 205), 0.061, 0.095 * weight, { delay: roll + 0.17, endHz: 350 });
        break;
      case 'tin':
        sound.noise(1780 * pitch, 0.048, 0.30 * weight);
        sound.tone(183, 0.43, 0.19 * weight, { endHz: 176 });
        sound.tone(492, 0.25, 0.086 * weight);
        sound.tone(837, 0.12, 0.046 * weight, { delay: roll });
        break;
      case 'loft_wood':
        sound.noise(310 * pitch, 0.10, 0.37 * weight, { endHz: 190 });
        sound.tone(254, 0.26, 0.063 * weight, { delay: roll, attack: 0.066, endHz: 379, shape: 'triangle' });
        sound.noise(930, 0.24, 0.22 * weight, { delay: roll, attack: 0.052, q: 3.7, endHz: 610 });
        break;
    }
  }

  playDriverFootstep(position: Point, intensity = 1): void {
    const weight = unit(intensity);
    if (weight < 0.000001) return; // Below -120 dB the contact is inaudible.
    const sound = this.cue(position, true);
    if (!sound) return;
    sound.tone(between(87, 105), 0.24, 0.38 * weight, { attack: 0.012, endHz: 39 });
    this.gravel(sound, weight, 0.067);
    sound.noise(1220, 0.18, 0.48 * weight, { delay: 0.027, attack: 0.023, endHz: 490 });
    sound.tone(469, 0.071, 0.083 * weight, { delay: 0.133, endHz: 792 });
  }

  playVanHornSignal(): void {
    const sound = this.cue(this.vanPos, true, true);
    if (!sound) return;
    sound.output = sound.filter('lowpass', 1730);
    // 三短一长. Both diaphragms share each press and its release.
    for (const [delay, duration] of [[0, 0.17], [0.36, 0.17], [0.72, 0.17], [1.19, 0.79]]) {
      const breath = { delay, attack: 0.025, hold: duration - 0.069 };
      sound.tone(347, duration, 0.22, { ...breath, shape: 'triangle', endHz: 341 });
      sound.tone(429, duration, 0.11, { ...breath, shape: 'triangle', endHz: 426 });
    }
  }

  playVanEngineRev(): void {
    const sound = this.cue(this.vanPos, true, true);
    if (!sound) return;
    sound.tone(41, 1.14, .34, { shape: 'sawtooth', attack: .16, hold: .40, endHz: 86 });
    sound.noise(215, 1.28, .38, { attack: .14, hold: .37, endHz: 480 });
  }

  playWrenchDrumClang(position: Point): void {
    const sound = this.cue(position, true, true);
    if (!sound) return;
    sound.noise(2380, 0.033, 0.58, { endHz: 1180 });
    // The head flexes low. The shorter, inharmonic shell modes locate the rim.
    for (const [hz, seconds, level] of [[107, 1.18, 0.37], [261, 0.82, 0.18], [584, 0.56, 0.11], [1369, 0.31, 0.062]]) {
      sound.tone(hz, seconds, level, { endHz: hz * 0.984 });
    }
    sound.noise(1090, 0.076, 0.30, { delay: 0.118 });
    sound.tone(317, 0.39, 0.105, { delay: 0.123 });
  }

  playYardBreakerTrip(): void {
    const sound = this.cue(this.nearListener(0.26, -0.3, 0.48), true);
    if (!sound) return;
    sound.tone(164, 0.19, 0.28, { endHz: 76 });
    sound.noise(1460, 0.044, 0.44, { endHz: 640 });
    sound.noise(2180, 0.033, 0.25, { delay: 0.041 });
    sound.tone(100, 0.51, 0.087, { delay: 0.039, endHz: 84, shape: 'triangle' });
    sound.tone(1420, 0.63, 0.043, { delay: 0.039, endHz: 710 });
  }

  playFeaturePhoneKey(digit: string): void {
    const index = '123456789*0#'.indexOf(digit);
    if (digit.length !== 1 || index < 0) return;
    const sound = this.cue();
    if (!sound) return;
    const touch = { attack: 0.006, hold: 0.075 };
    sound.tone([697, 770, 852, 941][Math.floor(index / 3)], 0.096, 0.071, touch);
    sound.tone([1209, 1336, 1477][index % 3], 0.096, 0.085, touch);
  }

  playFeaturePhoneRing(position?: Point): void {
    const sound = this.cue(position);
    if (!sound) return;
    sound.output = sound.filter('lowpass', 2260, 0.58);
    for (const phrase of [0, 1.43]) {
      for (const [gap, hz, length] of [[0, 740, 0.14], [0.19, 988, 0.14], [0.38, 880, 0.15], [0.58, 659, 0.33]]) {
        sound.tone(hz, length, 0.067, { delay: phrase + gap, attack: 0.008, hold: length - 0.031, shape: 'square' });
      }
    }
  }

  playEmergency110Connect(): void {
    const sound = this.cue();
    if (!sound) return;
    sound.noise(860, 0.026, 0.28, { endHz: 410 });
    sound.noise(2130, 0.43, 0.12, { delay: 0.016, attack: 0.026, endHz: 790 });
    // China's public-network ring-back in ITU Operational Bulletin 781 (2003).
    for (const delay of [0.51, 5.51, 10.51]) sound.tone(450, 1, 0.079, { delay, attack: 0.014, hold: 0.95 });
  }

  playDawnSirens(intensity: number, position?: Point): void {
    const weight = unit(intensity);
    if (!this.output) return;
    if (this.siren) {
      this.siren.sound.target(this.siren.level.gain, weight, 0.23);
      return;
    }
    if (!weight) return;
    const [x, y, z] = this.vanPos;
    const sound = this.cue(position ?? [x + 13, y + 1.4, z - 8], true, true);
    if (!sound) return;
    const level = sound.gain(weight);
    this.siren = { sound, level };
    const swell = sound.gain(0, level), band = sound.filter('lowpass', 870, 0.62, swell);
    const at = sound.start, length = 8.4;
    scheduleValue(swell.gain, 0, at);
    scheduleValue(swell.gain, 0.064, at + 1.1, 'linear');
    scheduleValue(swell.gain, 0.31, at + 7.4, 'linear');
    scheduleValue(swell.gain, 0, at + length, 'linear');
    scheduleValue(band.frequency, 870, at);
    scheduleValue(band.frequency, 1840, at + 7.4, 'linear');
    const horn = sound.oscillator(526, 'triangle', band);
    let pitch = 526;
    scheduleValue(horn.frequency, pitch, at);
    for (let i = 1; i <= 12; i++) {
      const change = at + i * 0.64;
      scheduleValue(horn.frequency, pitch, change);
      pitch = i % 2 ? 698 : 526;
      scheduleValue(horn.frequency, pitch, change + 0.095, 'exp');
    }
    horn.start(at);
    horn.stop?.(at + length);
  }

  /** Immediately silence this instance, including fades and notes waiting to start. */
  stopAll(): void {
    for (const sound of this.sounds) sound.stop();
    this.loft = undefined;
    this.yard = undefined;
    this.outside = undefined;
    this.siren = undefined;
    this.textures = {};
    this.zone = 'none';
    this.coaxPulled = false;
    this.boots = new FootfallPattern();
    this.vanPos = DEFAULT_VAN;
  }

  dispose(): void {
    this.stopAll();
    this.destination = undefined;
  }
}
