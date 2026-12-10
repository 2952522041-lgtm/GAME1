import { describe, expect, it } from 'vitest';
import { ExpansionAudio, type ExpansionEnvironment, type ExpansionPosition, type ExpansionSurface } from '../src/audio/expansionAudio';

function finite(n: number) {
  if (!Number.isFinite(n)) throw new RangeError('Non-finite audio argument');
  return n;
}

function time(n: number) {
  if (finite(n) < 0) throw new RangeError('Negative audio time');
  return n;
}

interface Automation {
  kind: 'set' | 'linear' | 'exp' | 'target';
  value: number;
  at: number;
  constant?: number;
}

class Param {
  private initial = 0;
  events: Automation[] = [];
  cancellations: number[] = [];

  constructor(value: number) { this.value = value; }
  get value() { return this.initial; }
  set value(value: number) { this.initial = finite(Math.fround(value)); }
  private add(kind: Automation['kind'], value: number, at: number, constant?: number) {
    finite(Math.fround(value));
    this.events.push({ kind, value, at: time(at), constant });
    return this;
  }
  setValueAtTime(v: number, at: number) { return this.add('set', v, at); }
  linearRampToValueAtTime(v: number, at: number) { return this.add('linear', v, at); }
  exponentialRampToValueAtTime(v: number, at: number) {
    if (Math.fround(v) <= 0) throw new RangeError('Non-positive exponential endpoint');
    return this.add('exp', v, at);
  }
  setTargetAtTime(v: number, at: number, constant: number) {
    if (finite(constant) <= 0) throw new RangeError('Non-positive time constant');
    return this.add('target', v, at, constant);
  }
  cancelScheduledValues(at: number) {
    this.cancellations.push(time(at));
    this.events = this.events.filter(e => e.at < at);
  }
  get target() { return this.events.filter(e => e.kind === 'target').at(-1)?.value; }
}

class Node {
  outputs: (Node | Param)[] = [];
  disconnects = 0;
  constructor(readonly context: Context) { context.nodes.push(this); }
  connect(to: Node | Param) {
    if (to instanceof Node && this.context !== to.context) throw new Error('Cross-context connection');
    this.outputs.push(to);
    return to;
  }
  disconnect() { this.disconnects++; this.outputs = []; }
}
class Gain extends Node { gain = new Param(1); }
class Filter extends Node { type = 'lowpass'; frequency = new Param(350); Q = new Param(1); }
class Delay extends Node { delayTime = new Param(0); }

class Panner extends Node {
  positionX = new Param(0); positionY = new Param(0); positionZ = new Param(0);
  panningModel = 'equalpower'; distanceModel = 'linear'; refDistance = 1; rolloffFactor = 1;
  legacyPosition?: ExpansionPosition;
  setPosition(x: number, y: number, z: number) { this.legacyPosition = [finite(x), finite(y), finite(z)]; }
  get xyz() { return this.legacyPosition ?? [this.positionX.value, this.positionY.value, this.positionZ.value]; }
}

class Listener {
  positionX = new Param(0); positionY = new Param(1.65); positionZ = new Param(0);
  forwardX = new Param(0); forwardY = new Param(0); forwardZ = new Param(-1);
  upX = new Param(0); upY = new Param(1); upZ = new Param(0);
  legacyPosition?: number[]; legacyOrientation?: number[];
  setPosition(...xyz: number[]) { this.legacyPosition = xyz.map(finite); }
  setOrientation(...axes: number[]) { this.legacyOrientation = axes.map(finite); }
}

class Buffer {
  readonly channels: Float32Array[];
  readonly duration: number;
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    this.duration = length / sampleRate;
  }
  getChannelData(channel: number) { return this.channels[channel]; }
}

class Source extends Node {
  startTime?: number;
  stops: number[] = [];
  ended = false;
  onended: (() => void) | null = null;
  start(at = 0) {
    if (this.startTime !== undefined) throw new Error('Started twice');
    this.startTime = time(at);
  }
  stop(at = this.context.currentTime) {
    if (this.startTime === undefined) throw new Error('Stopped before start was scheduled');
    this.stops.push(time(at));
  }
  get endTime() { return this.stops.at(-1) ?? Infinity; }
}
class Osc extends Source { type = 'sine'; frequency = new Param(440); }
class Sample extends Source {
  buffer?: Buffer;
  loop = false;
  offset = 0;
  start(at = 0, offset = 0) {
    if (!this.buffer || time(offset) >= this.buffer.duration) throw new Error('Invalid buffer offset');
    this.offset = offset;
    super.start(at);
  }
}

class Context {
  nodes: Node[] = [];
  listener = new Listener();
  destination = new Node(this);
  currentTime = 12.5;
  sampleRate = 48000;
  state: AudioContextState = 'running';
  closes = 0;
  resumes = 0;
  legacy = false;
  createGain() { return new Gain(this); }
  createOscillator() { return new Osc(this); }
  createBufferSource() { return new Sample(this); }
  createBiquadFilter() { return new Filter(this); }
  createDelay() { return new Delay(this); }
  createPanner() {
    const node = new Panner(this);
    if (this.legacy) Object.defineProperty(node, 'positionX', { value: undefined });
    return node;
  }
  createBuffer(channels: number, frames: number, rate: number) { return new Buffer(channels, frames, rate); }
  get sources() { return this.nodes.filter((n): n is Source => n instanceof Source); }
  get oscillators() { return this.nodes.filter((n): n is Osc => n instanceof Osc); }
  get panners() { return this.nodes.filter((n): n is Panner => n instanceof Panner); }
  advance(seconds: number) {
    if (this.state !== 'running') return;
    this.currentTime += time(seconds);
    // A later stop replaces an earlier scheduled stop, including for future notes.
    for (const src of this.sources) {
      if (src.ended || src.endTime > this.currentTime) continue;
      src.ended = true;
      src.onended?.();
    }
  }
  async resume() { this.resumes++; this.state = 'running'; }
  async close() { this.closes++; this.state = 'closed'; }
}

function fixture() {
  const ctx = new Context(), master = ctx.createGain();
  master.connect(ctx.destination);
  const audio = new ExpansionAudio(ctx as unknown as AudioContext, master as unknown as AudioNode);
  const owned = () => ctx.nodes.filter(n => n !== master && n !== ctx.destination);
  const released = () => {
    expect(owned().every(n => n.disconnects === 1 && !n.outputs.length)).toBe(true);
    expect(ctx.sources.every(s => s.onended === null && Number.isFinite(s.endTime))).toBe(true);
    expect(master.outputs).toEqual([ctx.destination]);
    expect([master.disconnects, ctx.destination.disconnects, ctx.resumes, ctx.closes]).toEqual([0, 0, 0, 0]);
  };
  return { ctx, master, audio, owned, released };
}

function room(zone: ExpansionEnvironment['zone'], changes: Partial<ExpansionEnvironment> = {}): ExpansionEnvironment {
  return { zone, rainIntensity: 1, vanRunning: true, dt: 1 / 60, ...changes };
}

const origin: ExpansionPosition = [35, 3, -4];
const surfaces: ExpansionSurface[] = ['gravel', 'mud', 'tin', 'loft_wood'];
type Cue = [string, (audio: ExpansionAudio) => void];
const cues: Cue[] = [
  ['ascending rung', a => a.playLadderClimb(2, true)], ['descending rung', a => a.playLadderClimb(3, false)],
  ['seating the bolt', a => a.playLoftBoltSlide(true)], ['drawing the bolt', a => a.playLoftBoltSlide(false)],
  ['coax rip', a => a.playPaCoaxRip()],
  ...surfaces.map((surface): Cue => [surface + ' step', a => a.playSurfaceFootstep(surface, false)]),
  ['driver boot', a => a.playDriverFootstep(origin)], ['horn signal', a => a.playVanHornSignal()],
  ['wrench on drum', a => a.playWrenchDrumClang(origin)], ['knife switch', a => a.playYardBreakerTrip()],
  ['keypad', a => a.playFeaturePhoneKey('0')], ['handheld ring', a => a.playFeaturePhoneRing()],
  ['landline ring', a => a.playFeaturePhoneRing(origin)], ['110 connection', a => a.playEmergency110Connect()],
  ['dawn sirens', a => a.playDawnSirens(0.8)],
];

function exercise(audio: ExpansionAudio) {
  audio.setListenerPose(origin, [1, 0, 0]);
  for (const zone of ['none', 'loft', 'courtyard', 'guardhouse', 'none'] as const) audio.updateEnvironment(room(zone));
  for (const [, play] of cues) play(audio);
}

function reaches(node: Node, destination: Node): boolean {
  return node === destination || node.outputs.some(n => n instanceof Node && reaches(n, destination));
}

function band(ctx: Context, type: string, hz: number) {
  const node = ctx.nodes.find((n): n is Filter => n instanceof Filter && n.type === type && n.frequency.value === hz);
  if (!node) throw new Error('Missing filter at ' + hz);
  return node;
}

function params(nodes: Node[]) {
  return nodes.flatMap(n => Object.values(n).filter((v): v is Param => v instanceof Param));
}

describe('expansion audio graph ownership', () => {
  it('is inert without a context, before unlock, after context closure and after disposal', () => {
    const absent = new ExpansionAudio();
    exercise(absent);
    absent.stopAll();
    absent.dispose();
    exercise(absent);

    const { ctx, audio, owned, released } = fixture();
    ctx.state = 'suspended';
    exercise(audio);
    expect(owned()).toHaveLength(0);
    expect(ctx.listener.positionX.value).toBe(0);
    ctx.state = 'running';
    audio.playFeaturePhoneKey('1');
    expect(ctx.sources).toHaveLength(2);
    ctx.state = 'closed';
    exercise(audio);
    expect(ctx.sources).toHaveLength(2);
    audio.dispose();
    ctx.state = 'running';
    exercise(audio);
    audio.dispose();
    released();
    expect(ctx.sources).toHaveLength(2);
  });

  it('uses the context destination when only a context is supplied', () => {
    const ctx = new Context();
    const audio = new ExpansionAudio(ctx as unknown as AudioContext);
    audio.playFeaturePhoneRing();
    expect(ctx.sources.every(s => reaches(s, ctx.destination))).toBe(true);
    audio.dispose();
    expect(ctx.destination.disconnects).toBe(0);
  });

  it('cancels future notes and retiring beds synchronously while suspended, then permits a fresh scene', () => {
    const { ctx, audio, owned, released } = fixture();
    exercise(audio);
    const automated = params(owned()).filter(p => p.events.length);
    expect(ctx.sources.some(s => s.startTime! > ctx.currentTime + 5)).toBe(true);
    expect(ctx.sources.some(s => s instanceof Sample && s.loop && s.endTime > ctx.currentTime)).toBe(true);
    ctx.state = 'suspended';
    audio.stopAll();
    audio.stopAll();
    expect(automated.every(p => p.cancellations.length && !p.events.length)).toBe(true);
    expect(ctx.sources.every(s => s.endTime === ctx.currentTime)).toBe(true);
    released();
    ctx.state = 'running';
    ctx.advance(20);
    audio.updateEnvironment(room('guardhouse'));
    expect(owned().some(n => n instanceof Sample && n.loop && n.endTime === Infinity)).toBe(true);
    audio.dispose();
    audio.dispose();
    released();
    const count = owned().length;
    exercise(audio);
    expect(owned()).toHaveLength(count);
  });
});

describe('mountain and loft acoustics', () => {
  it('crossfades the hatch, open rain and roof modes, muffling the wind and moving van at the threshold', () => {
    const { audio, ctx, owned, master, released } = fixture();
    audio.updateEnvironment(room('none'));
    expect(owned()).toHaveLength(0);
    audio.updateEnvironment(room('loft'));
    const hatch = ctx.panners.find(p => Math.abs(p.xyz[0] - 5.85) < 0.001)!;
    const loft = hatch.outputs[0] as Gain;
    expect(loft.gain.target).toBe(1);
    expect(band(ctx, 'lowpass', 116).outputs).toContain(hatch);
    expect(ctx.oscillators.some(s => s.frequency.value === 15625)).toBe(true);
    ctx.advance(0.1);
    audio.updateEnvironment(room('courtyard', { vanPos: origin }));
    expect(loft.gain.target).toBe(0);
    const van = ctx.panners.find(p => p.xyz[0] === origin[0])!;
    expect(van.xyz).toEqual(origin);
    expect(van).toMatchObject({ panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1.6, rolloffFactor: 0.8 });
    const wall = van.outputs[0] as Filter, transmission = wall.outputs[0] as Gain;
    const wash = band(ctx, 'highpass', 430).outputs[0] as Gain;
    const gravel = band(ctx, 'bandpass', 1160).outputs[0] as Gain;
    const roof = band(ctx, 'bandpass', 2170).outputs[0] as Gain;
    const wind = (band(ctx, 'lowpass', 315).outputs[0] as Gain).outputs[0] as Gain;
    const motor = band(ctx, 'lowpass', 720).outputs[0] as Gain;
    const wipers = band(ctx, 'bandpass', 860).outputs[0] as Gain;
    expect([wash, gravel, wind].every(n => n.outputs.includes(wall) && n.gain.target! > 0)).toBe(true);
    expect([motor, wipers].every(n => n.outputs.includes(van) && n.gain.target! > 0)).toBe(true);
    expect(roof.outputs).toEqual([master]);
    expect(roof.gain.target).toBe(0);
    const outdoorCutoff = wall.frequency.target!, outdoorWash = wash.gain.target!;

    const count = owned().length, eventCount = () => params(owned()).reduce((sum, p) => sum + p.events.length, 0);
    const initialEvents = eventCount();
    for (let i = 0; i < 120; i++) audio.updateEnvironment(room('courtyard', { dt: 0 }));
    expect([owned().length, eventCount()]).toEqual([count, initialEvents]);
    ctx.advance(0.1);
    audio.updateEnvironment(room('guardhouse', { vanPos: [32, 3, -2] }));
    expect(owned()).toHaveLength(count);
    expect(van.xyz).toEqual([32, 3, -2]);
    expect(roof.gain.target!).toBeGreaterThan(0);
    expect(wash.gain.target!).toBeLessThan(outdoorWash);
    expect(gravel.gain.target).toBe(0);
    expect(wall.frequency.target!).toBeLessThan(outdoorCutoff / 4);
    expect(transmission.gain.target!).toBeLessThan(1);
    expect(wind.gain.target!).toBeGreaterThan(0);
    expect(motor.gain.target!).toBeGreaterThan(0);
    for (const p of [roof.gain, wash.gain, gravel.gain, wall.frequency, transmission.gain]) {
      expect(p.events.at(-1)).toMatchObject({ kind: 'target', at: ctx.currentTime });
      expect(p.events.at(-1)!.constant!).toBeGreaterThan(0);
    }
    audio.updateEnvironment(room('guardhouse', { rainIntensity: 0 }));
    expect([roof, wash, wipers].map(n => n.gain.target)).toEqual([0, 0, 0]);
    expect(motor.gain.target!).toBeGreaterThan(0);
    audio.updateEnvironment(room('guardhouse', { vanRunning: false }));
    expect([motor, wipers].map(n => n.gain.target)).toEqual([0, 0]);
    audio.updateEnvironment(room('none'));
    expect([wash, gravel, roof, wind, motor, wipers].every(n => n.gain.target === 0)).toBe(true);
    expect(ctx.sources.every(s => s.endTime > ctx.currentTime && Number.isFinite(s.endTime))).toBe(true);
    ctx.advance(3);
    expect(ctx.sources.every(s => s.ended && s.disconnects === 1)).toBe(true);
    audio.dispose();
    released();
  });

  it('synthesizes decorrelated stereo rain and two rubber sweeps with a quiet park interval', () => {
    const { ctx, audio } = fixture();
    audio.updateEnvironment(room('courtyard'));
    const loops = ctx.sources.filter((s): s is Sample => s instanceof Sample && s.loop);
    const rain = loops.find(s => s.outputs.includes(band(ctx, 'highpass', 430)))!.buffer!;
    expect(rain.numberOfChannels).toBe(2);
    const [l, r] = rain.channels;
    let left = 0, right = 0, cross = 0;
    for (let i = 0; i < l.length; i++) { left += l[i] ** 2; right += r[i] ** 2; cross += l[i] * r[i]; }
    expect(Math.min(left, right) / l.length).toBeGreaterThan(0.001);
    expect(Math.abs(cross / Math.sqrt(left * right))).toBeLessThan(0.15);
    const wiper = loops.find(s => s.outputs.includes(band(ctx, 'bandpass', 860)))!.buffer!;
    const samples = wiper.getChannelData(0);
    const audible = (from: number, to: number) => samples.subarray(from * wiper.sampleRate, to * wiper.sampleRate).some(v => Math.abs(v) > 0.003);
    expect([audible(0.1, 0.6), audible(0.68, 0.74), audible(0.8, 1.22), audible(1.3, wiper.duration)]).toEqual([true, false, true, false]);
    expect(loops.every(s => s.buffer!.channels.every(ch => ch.every(Number.isFinite)))).toBe(true);
    audio.dispose();
  });

  it('adds individual overhead drops without replaying missed frames in a burst', () => {
    const { ctx, audio } = fixture();
    audio.setListenerPose(origin, [0, 0, -1]);
    audio.updateEnvironment(room('guardhouse', { dt: 0 }));
    const before = ctx.panners.length;
    audio.updateEnvironment(room('guardhouse', { dt: 90 }));
    audio.updateEnvironment(room('guardhouse', { dt: 90 }));
    expect(ctx.panners).toHaveLength(before + 1);
    expect(ctx.panners.at(-1)!.xyz[1]).toBeGreaterThan(origin[1]);
    ctx.advance(0.3);
    expect(ctx.panners.at(-1)!.disconnects).toBe(1);
    audio.dispose();
  });

  it('drops the monitor feed at the connector snap and keeps the rig silent on re-entry', () => {
    const { ctx, audio } = fixture();
    audio.updateEnvironment(room('loft'));
    const monitorLevel = () => {
      const flyback = ctx.oscillators.filter(o => o.frequency.value === 15625).at(-1)!;
      return ((flyback.outputs[0] as Gain).outputs[0] as Gain).gain;
    };
    const monitor = monitorLevel();
    expect(monitor.value).toBe(1);
    audio.playPaCoaxRip();
    expect(ctx.oscillators.some(o => o.frequency.value === 60)).toBe(true);
    expect(monitor.events.at(-1)).toMatchObject({ kind: 'target', value: 0 });
    expect(monitor.events.at(-1)!.at - ctx.currentTime).toBeCloseTo(0.17);
    audio.updateEnvironment(room('none'));
    audio.updateEnvironment(room('loft'));
    expect(monitorLevel().value).toBe(0);
    ctx.advance(2);
    expect(ctx.oscillators.filter(o => o.frequency.value === 15625 && !o.ended)).toHaveLength(1);
    audio.stopAll();
    audio.updateEnvironment(room('loft'));
    expect(monitorLevel().value).toBe(1);
    audio.dispose();
  });
});

describe('spatial foley and story cues', () => {
  it.each(cues)('%s schedules an audible envelope, reaches the master and releases on the audio clock', (_name, play) => {
    const { ctx, audio, master, owned, released } = fixture();
    play(audio);
    expect(ctx.sources.length).toBeGreaterThan(0);
    const envelopes = owned().filter(n => n instanceof Gain && n.gain.events.some(e => e.kind === 'linear' && e.value > 0));
    expect(envelopes.length).toBeGreaterThan(0);
    for (const src of ctx.sources) {
      expect(src.startTime!).toBeGreaterThanOrEqual(ctx.currentTime);
      expect(src.endTime).toBeGreaterThan(src.startTime!);
      expect(src.endTime).toBeLessThan(ctx.currentTime + 15);
      expect(reaches(src, master)).toBe(true);
      if (src instanceof Sample) {
        expect(src.loop).toBe(false);
        expect(src.offset + src.endTime - src.startTime!).toBeLessThanOrEqual(src.buffer!.duration);
      }
    }
    ctx.advance(16);
    expect(ctx.sources.every(s => s.ended && s.disconnects === 1)).toBe(true);
    expect(ctx.panners.every(p => p.disconnects === 1)).toBe(true);
    expect(envelopes.every(e => e.disconnects === 1)).toBe(true);
    audio.dispose();
    released();
  });

  it('uses four different footfall spectra and takes weight off every material when crouching', () => {
    const { ctx, audio } = fixture();
    const signatures = new Set<string>();
    for (const surface of surfaces) {
      let mark = ctx.nodes.length;
      audio.playSurfaceFootstep(surface, false);
      const standing = ctx.nodes.slice(mark);
      signatures.add(standing.filter(n => n instanceof Filter || n instanceof Osc).map(n => n.constructor.name).join('/'));
      const crest = (nodes: Node[]) => Math.max(...params(nodes).flatMap(p => p.events.filter(e => e.kind === 'linear').map(e => e.value)));
      mark = ctx.nodes.length;
      audio.playSurfaceFootstep(surface, true);
      expect(crest(ctx.nodes.slice(mark))).toBeLessThan(crest(standing) * 0.46);
    }
    expect(signatures.size).toBe(4);
    audio.dispose();
  });

  it('takes footsteps from the shared listener and preserves explicit positions for the driver, drum and phone', () => {
    const { ctx, audio } = fixture();
    ctx.listener.positionX.value = 12;
    ctx.listener.positionZ.value = -2;
    ctx.listener.forwardX.value = 1;
    ctx.listener.forwardZ.value = 0;
    audio.playSurfaceFootstep('gravel', false);
    audio.playSurfaceFootstep('mud', false);
    const [right, left] = ctx.panners;
    expect(right.xyz[0]).toBeGreaterThan(12);
    expect(right.xyz[2]).toBeGreaterThan(-2);
    expect(left.xyz[2]).toBeLessThan(-2);
    audio.setListenerPose(origin, [-4, 0, 0]);
    expect([ctx.listener.positionX.value, ctx.listener.positionY.value, ctx.listener.positionZ.value]).toEqual(origin);
    expect([ctx.listener.forwardX.value, ctx.listener.forwardY.value, ctx.listener.forwardZ.value]).toEqual([-1, 0, 0]);
    audio.playDriverFootstep(origin, 0.5);
    audio.playWrenchDrumClang(origin);
    audio.playFeaturePhoneRing(origin);
    expect(ctx.panners.slice(2).map(p => p.xyz)).toEqual([origin, origin, origin]);
    audio.dispose();
  });

  it('supports legacy listener and HRTF position setters', () => {
    const { ctx, audio } = fixture();
    ctx.legacy = true;
    for (const key of ['positionX', 'forwardX']) Object.defineProperty(ctx.listener, key, { value: undefined });
    audio.setListenerPose(origin, [2, 0, 0]);
    expect(ctx.listener.legacyPosition).toEqual(origin);
    expect(ctx.listener.legacyOrientation).toEqual([1, 0, 0, 0, 1, 0]);
    audio.updateEnvironment(room('courtyard', { vanPos: origin }));
    expect(ctx.panners[0].legacyPosition).toEqual(origin);
    audio.playSurfaceFootstep('mud', false);
    expect(ctx.panners.at(-1)!.legacyPosition![0]).toBeGreaterThan(origin[0]);
    audio.dispose();
  });

  it('clamps weather and intensity and keeps invalid coordinates and clocks out of the graph', () => {
    const { ctx, audio, owned } = fixture();
    ctx.sampleRate = 22050;
    audio.updateEnvironment(room('loft'));
    expect(ctx.oscillators.every(o => o.frequency.value < 1000)).toBe(true);
    audio.updateEnvironment(room('courtyard', { vanPos: origin, rainIntensity: Infinity, dt: NaN }));
    const wash = band(ctx, 'highpass', 430).outputs[0] as Gain;
    expect(wash.gain.target).toBe(0);
    audio.updateEnvironment(room('courtyard', { rainIntensity: 1, dt: -1 }));
    const full = wash.gain.target;
    audio.updateEnvironment(room('courtyard', { vanPos: [NaN, 1, 0], rainIntensity: 32, dt: Infinity }));
    expect(wash.gain.target).toBe(full);
    audio.setListenerPose([0, Infinity, 0], [1, 0, 0]);
    audio.setListenerPose(origin, [0, 0, 0]);
    expect(ctx.listener.positionX.value).toBe(0);
    const count = owned().length;
    audio.playDriverFootstep(origin, NaN);
    audio.playDriverFootstep(origin, Number.MIN_VALUE);
    audio.playDriverFootstep(origin, -1);
    audio.playDriverFootstep([Infinity, 0, 0], 1);
    audio.playWrenchDrumClang([0, NaN, 1]);
    audio.playDawnSirens(Infinity);
    expect(owned()).toHaveLength(count);
    audio.playLadderClimb(Infinity, false);
    audio.playVanHornSignal();
    expect(ctx.panners.at(-1)!.xyz).toEqual(origin);
    audio.dispose();
  });

  it('plays three separated short horn presses and one long press from the van through two damped returns', () => {
    const { ctx, audio, master } = fixture();
    audio.updateEnvironment(room('none', { vanPos: origin }));
    audio.playVanHornSignal();
    const van = ctx.panners[0];
    expect(van.xyz).toEqual(origin);
    const starts = [...new Set(ctx.oscillators.map(o => o.startTime!))];
    expect(starts).toHaveLength(4);
    const durations = starts.map(at => {
      const horns = ctx.oscillators.filter(o => o.startTime === at);
      expect(horns).toHaveLength(2);
      expect(horns[0].endTime).toBe(horns[1].endTime);
      return horns[0].endTime - at;
    });
    for (let i = 0; i < 3; i++) {
      expect(durations[i]).toBeCloseTo(durations[0]);
      expect(durations[i]).toBeLessThan(0.25);
      expect(starts[i] + durations[i] + 0.1).toBeLessThan(starts[i + 1]);
    }
    expect(durations[3]).toBeGreaterThan(3 * durations[0]);
    const returns = ctx.nodes.filter((n): n is Delay => n instanceof Delay);
    expect(returns).toHaveLength(2);
    expect(van.outputs).toContain(returns[0]);
    expect(returns[0].outputs).toContain(returns[1]);
    expect(returns.every(n => n.delayTime.value > 0.1 && reaches(n, master))).toBe(true);
    audio.dispose();
  });

  it('dials the row and column of each physical key and ignores invalid input', () => {
    const { ctx, audio } = fixture();
    const keys: [string, number, number][] = [
      ['1', 697, 1209], ['2', 697, 1336], ['3', 697, 1477], ['4', 770, 1209], ['5', 770, 1336], ['6', 770, 1477],
      ['7', 852, 1209], ['8', 852, 1336], ['9', 852, 1477], ['*', 941, 1209], ['0', 941, 1336], ['#', 941, 1477],
    ];
    for (const [key, row, column] of keys) {
      audio.playFeaturePhoneKey(key);
      const [low, high] = ctx.oscillators.slice(-2);
      expect([low.frequency.value, high.frequency.value]).toEqual([row, column]);
      expect(low.startTime).toBe(high.startTime);
      expect(low.endTime).toBe(high.endTime);
    }
    for (const invalid of ['', '12', 'X']) audio.playFeaturePhoneKey(invalid);
    expect(ctx.sources).toHaveLength(keys.length * 2);
    audio.dispose();
  });

  it('keeps the piezo tune monophonic and clears cellular static before the Chinese ring-back', () => {
    const { ctx, audio } = fixture();
    audio.playFeaturePhoneRing();
    const notes = ctx.oscillators;
    expect(notes.every((n, i) => n.type === 'square' && (!i || n.startTime! > notes[i - 1].endTime))).toBe(true);
    expect(band(ctx, 'lowpass', 2260)).toBeDefined();
    audio.playEmergency110Connect();
    const rings = ctx.oscillators.filter(n => n.frequency.value === 450);
    const line = ctx.sources.filter(s => s instanceof Sample);
    expect(line).toHaveLength(2);
    expect(Math.max(...line.map(s => s.endTime))).toBeLessThan(rings[0].startTime!);
    expect(rings).toHaveLength(3);
    for (const [i, ring] of rings.entries()) {
      expect(ring.endTime - ring.startTime!).toBeCloseTo(1);
      if (i) expect(ring.startTime! - rings[i - 1].endTime).toBeCloseTo(4);
    }
    audio.dispose();
  });

  it('brings the two-tone patrol up the pass as a single finite crescendo', () => {
    const { ctx, audio } = fixture();
    audio.playDawnSirens(0.12);
    const horn = ctx.oscillators[0], count = ctx.nodes.length;
    const pitches = horn.frequency.events.filter(e => e.kind === 'exp').map(e => e.value);
    expect(new Set(pitches).size).toBe(2);
    expect(pitches.every((hz, i) => !i || hz !== pitches[i - 1])).toBe(true);
    const filter = horn.outputs[0] as Filter, swell = filter.outputs[0] as Gain;
    const [far, near, end] = swell.gain.events.filter(e => e.kind === 'linear');
    expect(near.value).toBeGreaterThan(far.value * 3);
    expect(near.at - far.at).toBeGreaterThan(4);
    expect(end.value).toBe(0);
    expect(filter.frequency.events.at(-1)!.value).toBeGreaterThan(filter.frequency.value);
    audio.playDawnSirens(0.81);
    expect(ctx.nodes).toHaveLength(count);
    expect((swell.outputs[0] as Gain).gain.target).toBe(0.81);
    ctx.advance(10);
    audio.playDawnSirens(1);
    expect(ctx.oscillators).toHaveLength(2);
    audio.dispose();
  });
});
