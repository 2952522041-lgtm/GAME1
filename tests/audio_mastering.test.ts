import { Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SoundEngine } from '../src/audio/soundEngine';
import type { ExpansionEnvironment } from '../src/audio/expansionAudio';
import { TAPES } from '../src/data/storyData';
import { createInitialGameState } from '../src/systems/storyEngine';
import type { HorrorEvent, RoomId } from '../src/types';

type Point = [number, number, number];
type Automation = { kind: 'set' | 'linear' | 'exp' | 'target'; value: number; at: number; constant?: number };

function finite(n: number) {
  if (!Number.isFinite(Math.fround(n))) throw new RangeError('Non-finite Web Audio value: ' + n);
  return n;
}

class Param {
  events: Automation[] = [];
  private initial: number;
  constructor(value = 0) { this.initial = value; }
  get value() { return this.initial; }
  set value(n: number) { this.initial = finite(n); }
  get endpoint() { return this.events.at(-1)?.value ?? this.value; }
  private add(kind: Automation['kind'], value: number, at: number, constant?: number) {
    if (finite(at) < 0) throw new RangeError('Negative time');
    this.events.push({ kind, value: finite(value), at, constant });
  }
  setValueAtTime(v: number, t: number) { this.add('set', v, t); }
  linearRampToValueAtTime(v: number, t: number) { this.add('linear', v, t); }
  exponentialRampToValueAtTime(v: number, t: number) {
    if (v <= 0) throw new RangeError('Non-positive exponential endpoint');
    this.add('exp', v, t);
  }
  setTargetAtTime(v: number, t: number, constant: number) {
    if (finite(constant) <= 0) throw new RangeError('Invalid time constant');
    this.add('target', v, t, constant);
  }
  cancelScheduledValues(at: number) { this.events = this.events.filter(e => e.at < finite(at)); }
}

class Samples {
  readonly channels: Float32Array[];
  readonly duration: number;
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    this.duration = length / sampleRate;
  }
  getChannelData(i: number) { return this.channels[i]; }
}

type Kind = 'destination' | 'gain' | 'filter' | 'convolver' | 'panner' | 'delay' | 'compressor' | 'shaper'
  | 'oscillator' | 'sample' | 'analyser';

// Trace real connections, including modulation, and keep scheduled and finished sources distinct.
// Closing this context deliberately leaves every source and connection visible to the assertions.
class AudioPart {
  outputs: (AudioPart | Param)[] = [];
  disconnects = 0;
  gain = new Param(1); frequency = new Param(350); Q = new Param(1); detune = new Param();
  playbackRate = new Param(1); delayTime = new Param();
  threshold = new Param(); knee = new Param(); ratio = new Param(); attack = new Param(); release = new Param();
  positionX = new Param(); positionY = new Param(); positionZ = new Param();
  type = ''; refDistance = 1; rolloffFactor = 1; distanceModel = ''; panningModel = '';
  curve?: Float32Array; buffer?: Samples; loop = false;
  startAt?: number; stopAt = Infinity; ended = false; onended: (() => void) | null = null;
  constructor(readonly context: Context, readonly kind: Kind) { context.nodes.push(this); }
  get position(): Point { return [this.positionX.value, this.positionY.value, this.positionZ.value]; }
  connect(out: AudioPart | Param) { this.outputs.push(out); return out; }
  disconnect() { this.outputs.length = 0; this.disconnects++; }
  start(at = 0, offset = 0) {
    if (this.startAt !== undefined || (this.buffer && (offset < 0 || finite(offset) >= this.buffer.duration))) {
      throw new RangeError('Invalid source start');
    }
    this.startAt = finite(at);
  }
  stop(at = this.context.currentTime) {
    if (this.startAt === undefined) throw new Error('Source has not started');
    this.stopAt = finite(at);
  }
}

class Context {
  currentTime = 2;
  sampleRate = 48000;
  state: AudioContextState = 'running';
  nodes: AudioPart[] = [];
  destination = new AudioPart(this, 'destination');
  listener = { positionX: new Param(), positionY: new Param(), positionZ: new Param(),
    forwardX: new Param(), forwardY: new Param(), forwardZ: new Param(-1),
    upX: new Param(), upY: new Param(1), upZ: new Param() };
  createGain() { return new AudioPart(this, 'gain'); }
  createBiquadFilter() { return new AudioPart(this, 'filter'); }
  createPanner() { return new AudioPart(this, 'panner'); }
  createConvolver() { return new AudioPart(this, 'convolver'); }
  createDelay() { return new AudioPart(this, 'delay'); }
  createDynamicsCompressor() { return new AudioPart(this, 'compressor'); }
  createWaveShaper() { return new AudioPart(this, 'shaper'); }
  createBufferSource() { return new AudioPart(this, 'sample'); }
  createOscillator() { return new AudioPart(this, 'oscillator'); }
  createAnalyser() { return new AudioPart(this, 'analyser'); }
  createBuffer(ch: number, frames: number, rate: number) { return new Samples(ch, frames, rate); }
  async close() { this.state = 'closed'; }
  advance(seconds: number) {
    this.currentTime += seconds;
    for (const node of this.nodes) {
      if (node.ended || node.stopAt > this.currentTime) continue;
      node.ended = true;
      node.onended?.();
    }
  }
  of(kind: Kind) { return this.nodes.filter(n => n.kind === kind); }
  inputs(out: AudioPart | Param) { return this.nodes.filter(n => n.outputs.includes(out)); }
  capture(play: () => void) {
    const mark = this.nodes.length;
    play();
    return this.nodes.slice(mark);
  }
}

const forward = new Vector3(0, 0, -1);
const look = (engine: SoundEngine, ...at: Point) => engine.updateListener(new Vector3(...at), forward);
const environment = (zone: ExpansionEnvironment['zone'], extra: Partial<ExpansionEnvironment> = {}): ExpansionEnvironment =>
  ({ zone, vanRunning: true, vanPos: [33.5, 1.82, 6.5], rainIntensity: 1, dt: 0, ...extra });

function requirePart(nodes: AudioPart[], find: (node: AudioPart) => boolean) {
  const result = nodes.find(find);
  if (!result) throw new Error('Missing audio node');
  return result;
}
const output = (node: AudioPart) => node.outputs[0] as AudioPart;
const sources = (nodes: AudioPart[]) => nodes.filter(n => n.startAt !== undefined);
const oscillators = (nodes: AudioPart[]) => nodes.filter(n => n.kind === 'oscillator');
const peak = (nodes: AudioPart[]) => Math.max(...nodes.flatMap(n => n.gain.events.filter(e => e.kind === 'linear').map(e => e.value)));
const band = (ctx: Context, hz: number) => requirePart(ctx.of('filter'), n => n.frequency.value === hz);

function reaches(node: AudioPart, destination: AudioPart): boolean {
  return node === destination || node.outputs.some(out => out instanceof AudioPart && reaches(out, destination));
}

const engines: SoundEngine[] = [];
async function rig(change?: (ctx: Context) => void, prepare?: (engine: SoundEngine) => void) {
  const ctx = new Context();
  change?.(ctx);
  vi.stubGlobal('AudioContext', class { constructor() { return ctx; } });
  const engine = new SoundEngine();
  engines.push(engine);
  prepare?.(engine);
  await engine.unlock();
  return { ctx, engine, ...createInitialGameState() };
}
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  vi.unstubAllGlobals();
});

function released(ctx: Context) {
  expect(sources(ctx.nodes).filter(n => n.stopAt > ctx.currentTime || n.onended !== null)).toEqual([]);
  const leaking = ctx.nodes.filter(n => n !== ctx.destination && (n.outputs.length || n.disconnects !== 1));
  expect(leaking.map(n => n.kind)).toEqual([]);
  expect(ctx.destination.disconnects).toBe(0);
}

describe('mastering and the final fader', () => {
  it.each([true, false])('bounds both channels after summing and makeup, compressor available = %s', async available => {
    const { ctx, engine, zones, horror } = await rig(c => {
      if (!available) Object.defineProperty(c, 'createDynamicsCompressor', { value: undefined });
    });
    const [master] = ctx.inputs(ctx.destination), [ceiling] = ctx.inputs(master);
    expect(ctx.inputs(ctx.destination)).toHaveLength(1);
    expect(ctx.inputs(master)).toHaveLength(1);
    expect(ceiling.kind).toBe('shaper');
    const shelf = requirePart(ctx.of('filter'), n => n.type === 'highshelf');
    if (available) {
      const [comp] = ctx.of('compressor');
      expect(shelf.outputs).toEqual([comp]);
      expect(ctx.inputs(ceiling)).toEqual([comp]);
      expect(comp.threshold.value).toBeLessThan(0);
      expect(comp.ratio.value).toBeGreaterThan(1);
      expect(comp.knee.value).toBeGreaterThan(0);
      expect(comp.attack.value).toBeLessThan(comp.release.value);
    } else expect(shelf.outputs).toEqual([ceiling]);
    engine.setMasterVolume(2);
    const full = master.gain.endpoint;
    const curve = ceiling.curve!;
    expect(curve[(curve.length - 1) * 0.625]).toBeCloseTo(0.25, 5);
    expect(curve.every((v, i) => Number.isFinite(v) && (!i || v >= curve[i - 1]) && Math.abs(v * full) < 1)).toBe(true);
    expect(curve[1] - curve[0]).toBeLessThan(0.00001);
    expect(curve.at(-1)).toBeCloseTo(-curve[0], 5);
    const pos = new Vector3(8, 1.65, 5);
    engine.updateListener(pos, forward);
    const peakScene = ctx.capture(() => {
      for (const type of ['blackout_start', 'door_pounding', 'alarm_siren', 'stalker_footsteps'] as const) {
        engine.playHorrorEvent({ type, roomId: 'PWR-03', intensity: 1, id: type, timestampMs: 0 }, pos);
      }
      engine.updateAmbience(zones, { ...horror, blackoutActive: true, heartbeatIntensity: 1, dread: 95 }, 0.016);
      engine.playFootstep('concrete', false);
    });
    expect(sources(peakScene).length).toBeGreaterThan(20);
    expect(sources(peakScene).every(n => reaches(n, ceiling))).toBe(true);
    expect(ctx.inputs(ctx.destination)).toEqual([master]);
    engine.setMuted(true);
    engine.setMasterVolume(0.3);
    engine.setMuted(false);
    engine.setMasterVolume(NaN);
    expect(master.gain.endpoint).toBeCloseTo(0.3 * full);
    expect(master.gain.events.slice(-4).map(e => e.value)).toEqual([0, 0, 0.3 * full, 0.3 * full]);
    expect(master.gain.events.every(e => e.kind === 'target' && e.constant! > 0 && e.constant! < 0.05)).toBe(true);
    engine.dispose();
    released(ctx);
  });

  it('runs the master alone with a compressor stub and reduced fader automation', async () => {
    const { ctx, engine, horror, zones } = await rig(c => {
      for (const factory of ['createWaveShaper', 'createBuffer', 'createBiquadFilter']) {
        Object.defineProperty(c, factory, { value: undefined });
      }
      c.createDynamicsCompressor = () => {
        const partial = new AudioPart(c, 'compressor');
        for (const name of ['attack', 'knee', 'ratio']) Object.defineProperty(partial, name, { value: undefined });
        return partial;
      };
    });
    const [master] = ctx.inputs(ctx.destination);
    Object.defineProperty(master.gain, 'setTargetAtTime', { value: undefined });
    engine.setMuted(true);
    expect(master.gain.events.at(-1)).toMatchObject({ kind: 'linear', value: 0 });
    engine.updateAmbience(zones, horror, 0.1);
    engine.playFootstep('concrete', false);
    engine.playBreathHoldStart();
    engine.playHideEnter();
    engine.dispose();
    released(ctx);
  });

  it('plays and releases dry cues with value-only gains and optional DSP factories absent', async () => {
    const { ctx, engine, zones, horror } = await rig(c => {
      for (const factory of ['createDynamicsCompressor', 'createConvolver', 'createDelay', 'createAnalyser', 'createWaveShaper']) {
        Object.defineProperty(c, factory, { value: undefined });
      }
      c.createGain = () => {
        const node = new AudioPart(c, 'gain');
        for (const name of ['cancelScheduledValues', 'setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) {
          Object.defineProperty(node.gain, name, { value: undefined });
        }
        return node;
      };
      c.createBufferSource = () => {
        const node = new AudioPart(c, 'sample');
        Object.defineProperty(node, 'playbackRate', { value: undefined });
        return node;
      };
    });
    engine.setMasterVolume(0.5);
    engine.updateAmbience(zones, horror, 0.016);
    engine.playFootstep('grate', false);
    engine.playIntercomStart('pa_intercom');
    engine.playBreathHoldStart();
    engine.playBreathRelease();
    engine.updateEnvironment(environment('loft'));
    engine.playPaCoaxRip();
    engine.updateEnvironment(environment('guardhouse'));
    engine.playVanHornSignal();
    engine.startTapePlayback({ ...TAPES['TAPE-WANG'], durationSec: 1 }, { speed: 'slow', reverse: false });
    const trace = new Uint8Array(24);
    engine.getTapeAnalyserData(trace);
    expect(trace.every(v => v === 128)).toBe(true);
    expect(sources(ctx.nodes).length).toBeGreaterThan(20);
    engine.dispose();
    released(ctx);
  });
});

function roomSends(ctx: Context) {
  return [...ctx.of('convolver')].sort((a, b) => b.buffer!.duration - a.buffer!.duration)
    .map(conv => ctx.inputs(conv)[0].gain); // concrete tail, metal modes, absorption by lining
}

describe('room acoustics on the game entry points', () => {
  it('changes the early returns, damping and bed for each of the seven station rooms', async () => {
    const { ctx, engine, zones, horror } = await rig();
    const sends = roomSends(ctx);
    expect(sends).toHaveLength(3);
    const impulses = ctx.of('convolver').map(c => c.buffer!);
    expect(impulses.every(b => b.channels.length === 2 && b.channels.every(ch => ch.some(v => v !== 0) && ch.every(Number.isFinite)))).toBe(true);
    const pressure = output(requirePart(ctx.of('oscillator'), n => n.frequency.value === 38)).gain;
    const draft = ctx.inputs(requirePart(ctx.of('panner'), n => n.position[0] === 15.5))[0].gain;
    const points: [RoomId, Point][] = [
      ['CR-01', [0, 1.65, 0]], ['COR-02', [8, 1.65, 0]], ['PWR-03', [8, 1.65, 6]],
      ['DOR-04', [14, 1.65, 5]], ['ARC-05', [8, 1.65, -6]], ['DUCT-07', [14, 1.65, -7]], ['ISO-06', [0, 1.65, -8]],
    ];
    const wet = new Map<RoomId, number>(), damping = new Map<RoomId, number>();
    const wetFilter = output(output(ctx.of('convolver')[0]));
    for (const [room, at] of points) {
      look(engine, ...at);
      engine.updateAmbience(zones, horror, 0.016);
      const levels = sends.map(p => p.endpoint);
      expect(levels.filter(v => v > 0)).toHaveLength(1);
      wet.set(room, Math.max(...levels));
      damping.set(room, wetFilter.frequency.endpoint);
      expect(draft.endpoint > 0).toBe(room === 'DUCT-07');
      expect(pressure.endpoint > 0).toBe(room === 'ISO-06');
      if (room === 'DUCT-07') expect(levels[1]).toBeGreaterThan(0);
      if (room === 'DOR-04' || room === 'ARC-05') expect(levels[2]).toBeGreaterThan(0);
    }
    expect(new Set(wet.values()).size).toBe(7);
    expect(wet.get('COR-02')).toBeCloseTo(0.38);
    expect(wet.get('ISO-06')).toBeCloseTo(0.02);
    expect(wet.get('ISO-06')!).toBeLessThan(wet.get('COR-02')! / 12);
    expect(damping.get('ARC-05')!).toBeLessThan(damping.get('DOR-04')!);
    expect(damping.get('DOR-04')!).toBeLessThan(damping.get('COR-02')! / 2);
    expect(wet.get('PWR-03')!).toBeGreaterThan(wet.get('COR-02')!);
  });

  it('strikes the 100/50 Hz ballasts by zone and loads the diesel only beyond two circuits', async () => {
    const { ctx, engine, zones, horror } = await rig();
    look(engine, 8, 1.65, 6);
    const motor = requirePart(ctx.of('sample'), n => n.loop && n.buffer!.duration > 19 && n.buffer!.duration < 20);
    const strain = ctx.inputs(motor.playbackRate)[0].gain;
    const corridor = output(requirePart(ctx.of('oscillator'), n => n.frequency.value === 100 && n.type === 'sine'));
    const dorm = output(requirePart(ctx.of('oscillator'), n => n.frequency.value === 99.5));
    const mains = requirePart(ctx.of('oscillator'), n => n.frequency.value === 50);
    expect(output(output(mains))).toBe(corridor);
    const sump = ctx.inputs(requirePart(ctx.of('panner'), n => n.position[0] === 9.5))[0];
    expect(sump.gain.endpoint).toBeGreaterThan(0);
    zones.ZONE_CORRIDOR = true; zones.ZONE_DORM_ARC = false; zones.ZONE_ISO = false; zones.ZONE_EXIT_VALVE = false;
    engine.updateAmbience(zones, horror, 0.016);
    expect(corridor.gain.endpoint).toBeGreaterThan(0);
    expect(dorm.gain.endpoint).toBe(0);
    zones.ZONE_DORM_ARC = true;
    engine.updateAmbience(zones, horror, 0.016);
    expect(dorm.gain.endpoint).toBeGreaterThan(0);
    expect(motor.playbackRate.endpoint).toBe(1);
    zones.ZONE_ISO = true;
    engine.updateAmbience(zones, horror, 0.016);
    expect(motor.playbackRate.endpoint).toBeGreaterThan(1.06);
    expect(strain.endpoint).toBeGreaterThan(0);
    engine.updateAmbience(zones, { ...horror, blackoutActive: true }, 0.016);
    expect(motor.playbackRate.endpoint).toBeLessThan(0.2);
    expect([strain.endpoint, corridor.gain.endpoint, dorm.gain.endpoint]).toEqual([0, 0, 0]);
    look(engine, 8, 1.65, 0);
    expect(sump.gain.endpoint).toBe(0);
  });

  it('puts one drip at each visible impact, including after a long frame or a room change', async () => {
    const { ctx, engine, zones, horror } = await rig();
    const timeline = { currentTime: 0 };
    vi.stubGlobal('document', { timeline });
    look(engine, 8, 1.65, 0);
    const frame = (seconds: number) => {
      ctx.advance(seconds - timeline.currentTime / 1000);
      timeline.currentTime = seconds * 1000;
      const nodes = ctx.capture(() => engine.updateAmbience(zones, horror, 0.016));
      return nodes.filter(n => n.kind === 'panner' && n.position[0] === 10.2 && n.position[2] === 0.2);
    };
    expect(frame(0.98)).toHaveLength(0);
    expect(frame(1.025)).toHaveLength(1);
    expect(frame(1.04)).toHaveLength(0);
    look(engine, 14, 1.65, 5);
    expect(frame(3.206)).toHaveLength(0);
    look(engine, 8, 1.65, 0);
    expect(frame(22.70)).toHaveLength(0);
    expect(frame(22.825)).toHaveLength(1);
  });

  it('keeps LOFT-08 dry and cuts current and retiring CRT feeds at the pull and on Continue', async () => {
    const { ctx, engine } = await rig();
    const loft = () => engine.updateEnvironment(environment('loft'));
    const carriers = () => ctx.of('oscillator').filter(n => n.frequency.value === 15625);
    const rail = (node: AudioPart) => output(output(node));
    look(engine, 8, 6.75, -0.5);
    loft();
    expect(Math.max(...roomSends(ctx).map(p => p.endpoint))).toBeLessThan(0.05);
    expect(rail(carriers()[0]).gain.value).toBe(1);
    expect(output(rail(carriers()[0])).frequency.value).toBeLessThan(4500);
    expect(output(output(rail(carriers()[0]))).position[0]).toBeCloseTo(10.87);
    engine.updateEnvironment(environment('none'));
    loft();
    engine.playPaCoaxRip();
    expect(carriers()).toHaveLength(2);
    for (const carrier of carriers()) {
      expect(rail(carrier).gain.events.some(e => e.kind === 'linear' && e.value === 0 && e.at <= ctx.currentTime + 0.010)).toBe(true);
    }
    engine.updateEnvironment(environment('none'));
    loft();
    expect(rail(carriers().at(-1)!).gain.value).toBe(0);
    expect(sources(ctx.capture(() => engine.playIntercomStart('pa_intercom')))).toHaveLength(0);
    expect(sources(ctx.capture(() => engine.restoreLoftAudio(true)))).toHaveLength(0);
    loft();
    expect(rail(carriers().at(-1)!).gain.value).toBe(0);
    engine.restoreLoftAudio(false);
    loft();
    expect(rail(carriers().at(-1)!).gain.value).toBe(1);
  });

  it('restores a saved coax cut before the first user gesture', async () => {
    const { ctx, engine } = await rig(undefined, e => e.restoreLoftAudio(true));
    engine.updateEnvironment(environment('loft'));
    const carrier = requirePart(ctx.of('oscillator'), n => n.frequency.value === 15625);
    expect(output(output(carrier)).gain.value).toBe(0);
    expect(ctx.of('oscillator').some(n => n.frequency.value === 60)).toBe(false);
  });

  it('crossfades SUR-08 and GATE-09 on the same rain loops and resolves the wipers as the listener approaches', async () => {
    const { ctx, engine } = await rig();
    engine.setCinematicMix('courtyard');
    look(engine, 21, 2.6, -3);
    engine.updateEnvironment(environment('courtyard'));
    const wash = output(band(ctx, 430)).gain, roof = output(band(ctx, 2170)).gain;
    const motor = output(band(ctx, 720)).gain, wiper = output(band(ctx, 860)).gain;
    const far = [motor.endpoint, wiper.endpoint], open = wash.endpoint;
    expect(open).toBeGreaterThan(0);
    expect(roof.endpoint).toBe(0);
    look(engine, 33, 2.6, 6);
    expect(motor.endpoint).toBeGreaterThan(far[0]);
    expect(wiper.endpoint / far[1]).toBeGreaterThan(motor.endpoint / far[0]);
    const count = ctx.nodes.length;
    for (const zone of ['guardhouse', 'courtyard', 'guardhouse'] as const) {
      look(engine, zone === 'guardhouse' ? 35.1 : 34.9, 3.4, 0);
      engine.updateEnvironment(environment(zone));
      expect(wash.endpoint < open && roof.endpoint > 0).toBe(zone === 'guardhouse');
      expect(wash.events.at(-1)?.constant).toBe(roof.events.at(-1)?.constant);
      expect(roof.events.at(-1)?.constant).toBeGreaterThan(0.20);
      expect(roomSends(ctx).every(p => p.endpoint === 0)).toBe(true);
    }
    engine.updateEnvironment(environment('guardhouse', { dt: NaN, rainIntensity: Infinity, vanPos: [NaN, 1, 2] }));
    expect([roof.endpoint, wash.endpoint, wiper.endpoint]).toEqual([0, 0, 0]);
    expect(motor.endpoint).toBeGreaterThan(0);
    expect(ctx.nodes).toHaveLength(count);
  });
});

describe('contact, breathing and distance cues', () => {
  it('varies consecutive heels and sole filters in a narrow band and gives each gait its own envelope', async () => {
    const { ctx, engine } = await rig();
    look(engine, 6, 1.65, 0);
    const step = (interval: number, crouched = false) => {
      ctx.advance(interval);
      const nodes = ctx.capture(() => engine.playFootstep('concrete', crouched));
      const heel = oscillators(nodes)[0];
      const onset = output(heel).gain.events.find(e => e.kind === 'linear')!;
      return { pitch: heel.frequency.value, touch: onset.at - heel.startAt!, weight: onset.value,
        edge: requirePart(nodes, n => n.type === 'bandpass').frequency.value,
        toe: nodes.find(n => n.kind === 'sample')!.startAt! - heel.startAt! };
    };
    const walk = Array.from({ length: 8 }, () => step(0.49));
    expect(new Set(walk.map(s => s.pitch)).size).toBe(8);
    expect(new Set(walk.map(s => s.edge)).size).toBe(8);
    expect(walk.every(s => s.pitch > 85 && s.pitch < 97 && s.toe > 0.04 && s.toe < 0.075)).toBe(true);
    const crouch = step(0.61, true), sprint = step(0.34);
    expect(crouch.weight).toBeLessThan(Math.min(...walk.map(s => s.weight)) * 0.4);
    expect(crouch.touch).toBeGreaterThan(walk[0].touch);
    expect(sprint.weight).toBeGreaterThan(Math.max(...walk.map(s => s.weight)) * 1.15);
    expect(sprint.touch).toBeLessThan(walk[0].touch);
    expect(sprint.toe).toBeLessThan(crouch.toe);
  });

  it('adds a wet contact and rising toe bead only over the ground-floor corridor puddle', async () => {
    const { ctx, engine } = await rig();
    const step = (x: number, z: number, grate = false) => {
      look(engine, x, 1.65, z);
      return sources(ctx.capture(() => engine.playFootstep(grate ? 'grate' : 'concrete', false)));
    };
    const dry = step(9.19, 0.2).length;
    for (const [x, z] of [[11.21, 0.2], [10.2, -0.31], [10.2, 0.71], [10.2, 6]]) expect(step(x, z)).toHaveLength(dry);
    for (const [x, z] of [[9.2, -0.3], [10.2, 0.2], [11.2, 0.7]]) {
      const wet = step(x, z);
      expect(wet).toHaveLength(dry + 2);
      expect(wet.some(n => n.kind === 'oscillator' && n.frequency.endpoint > n.frequency.value * 1.5)).toBe(true);
    }
    expect(step(10.2, 0.2, true)).toHaveLength(step(8, 0, true).length);
    engine.updateEnvironment(environment('loft'));
    expect(step(10.2, 0.2)).toHaveLength(dry);
  });

  it('gives both paging edges a metallic horn ring and the handset a short, muffled switch contact', async () => {
    const { ctx, engine } = await rig();
    look(engine, 14, 1.65, -8);
    const paOpen = ctx.capture(() => engine.playIntercomStart('pa_intercom'));
    const paClose = ctx.capture(() => engine.playIntercomEnd());
    const phoneOpen = ctx.capture(() => engine.playIntercomStart('duct_handset'));
    const phoneClose = ctx.capture(() => engine.playIntercomEnd());
    for (const nodes of [paOpen, paClose]) {
      const ring = requirePart(nodes, n => n.type === 'bandpass' && n.Q.value >= 4);
      expect(ring.frequency.value).toBeGreaterThanOrEqual(700);
      expect(ring.frequency.value).toBeLessThanOrEqual(2400);
      const [noise] = ctx.inputs(ring);
      expect(noise.stopAt - noise.startAt!).toBeGreaterThan(0.15);
      expect(output(output(ring)).position[1]).toBeGreaterThan(2);
    }
    for (const nodes of [phoneOpen, phoneClose]) {
      const contact = requirePart(nodes, n => n.type === 'bandpass');
      expect(contact.frequency.value).toBeLessThan(900);
      expect(contact.frequency.endpoint).toBeLessThan(contact.frequency.value);
      expect(sources(nodes).every(n => n.stopAt - n.startAt! < 0.09)).toBe(true);
      expect(output(output(contact)).position[2]).toBe(-8.5);
    }
  });

  it.each(['stalker_footsteps', 'crowbar_scrape', 'door_pounding'] as const)(
    'keeps %s locatable along the corridor, through the doorway, and inside the dorm', async type => {
      const { ctx, engine } = await rig();
      look(engine, 14, 1.65, 4.5);
      const emit = (position: Point) => {
        const event: HorrorEvent = { id: type, type, position, roomId: 'COR-02', timestampMs: 0, intensity: 1 };
        const nodes = ctx.capture(() => engine.playHorrorEvent(event, new Vector3(14, 1.65, 4.5)));
        const panner = requirePart(nodes, n => n.kind === 'panner');
        expect(panner.position).toEqual(position);
        expect(panner.panningModel).toBe('HRTF');
        expect(panner.distanceModel).toBe('inverse');
        return requirePart(ctx.inputs(panner), n => n.type === 'lowpass').frequency;
      };
      const downHall = emit([6, 0.1, 0]), doorway = emit([14, 0.1, 2.15]), inside = emit([14, 0.1, 3.7]);
      expect(doorway.value).toBeGreaterThan(downHall.value);
      expect(inside.value).toBeGreaterThan(doorway.value * 1.5);
      look(engine, 6, 1.65, 0);
      expect(downHall.endpoint).toBeGreaterThan(doorway.endpoint);
      expect(downHall.events.at(-1)?.kind).toBe('target');
    });

  it('softens the ambient bed on hold, keeps the heartbeat dry, and distinguishes relief from a gasp', async () => {
    const { ctx, engine, horror, zones } = await rig();
    const hold = ctx.capture(() => engine.playBreathHoldStart());
    const focus = requirePart(ctx.of('filter'), n => n.type === 'lowpass' && n.frequency.events.at(-1)?.kind === 'target');
    expect(focus.frequency.endpoint).toBeLessThan(1500);
    const beats = ctx.capture(() => engine.updateAmbience(zones, { ...horror, heartbeatIntensity: 1 }, 0.016));
    const heart = requirePart(oscillators(beats), n => n.frequency.value < 60);
    const heartFilter = output(output(heart));
    expect(heartFilter.frequency.endpoint).toBeLessThan(70);
    expect(heartFilter).not.toBe(focus);
    expect(sources(beats).every(n => n.kind === 'oscillator')).toBe(true);
    const relief = ctx.capture(() => engine.playBreathRelease());
    expect(focus.frequency.endpoint).toBeGreaterThan(8000);
    expect(sources(relief).every(n => n.stopAt - n.startAt! > 0.5)).toBe(true);
    engine.playBreathHoldStart();
    const gasp = ctx.capture(() => engine.playBreathGasp());
    expect(focus.frequency.endpoint).toBeGreaterThan(8000);
    expect(peak(relief)).toBeLessThan(0.12);
    expect(peak(gasp)).toBeGreaterThan(peak(relief) * 2);
    expect(peak(hold)).toBeLessThan(peak(gasp));
    engine.playBreathHoldStart();
    engine.setCinematicMix('game');
    expect(focus.frequency.endpoint).toBeGreaterThan(8000);
  });
});

describe('lifetime of the entire mix', () => {
  it('reclaims finished one-shots and synchronously stops active, retiring and future sources while suspended', async () => {
    const { ctx, engine, zones, horror } = await rig();
    const short = ctx.capture(() => engine.playFootstep('concrete', false));
    ctx.advance(1);
    expect(short.every(n => n.disconnects === 1)).toBe(true);

    const pos = new Vector3(8, 1.65, 5);
    engine.updateListener(pos, forward);
    engine.updateAmbience(zones, { ...horror, heartbeatIntensity: 1, dread: 90 }, 0.016);
    for (const type of ['blackout_start', 'door_pounding', 'alarm_siren', 'pump_bulb_pop', 'stalker_grab_hit'] as const) {
      engine.playHorrorEvent({ id: type, type, intensity: 1, roomId: 'PWR-03', timestampMs: 0 }, pos);
    }
    engine.playBreathHoldStart();
    engine.playRainAmbience(1);
    engine.stopRainAmbience();
    engine.playRainAmbience(0.5);
    const tape = { ...TAPES['TAPE-WANG'], durationSec: 2 };
    engine.startTapePlayback(tape, { speed: 'normal', reverse: false });
    engine.updateTapeMode({ speed: 'slow', reverse: true });
    engine.startTapePlayback(tape, { speed: 'normal', reverse: false });
    engine.stopTapePlayback();
    engine.startTapePlayback(tape, { speed: 'slow', reverse: false });
    engine.updateEnvironment(environment('loft'));
    engine.updateEnvironment(environment('courtyard'));
    engine.playEmergency110Connect();
    engine.playDawnSirens(0.9);
    engine.updateEnvironment(environment('none'));
    expect(sources(ctx.nodes).some(n => n.startAt! > ctx.currentTime + 5)).toBe(true);
    expect(sources(ctx.nodes).some(n => n.loop && n.stopAt > ctx.currentTime && Number.isFinite(n.stopAt))).toBe(true);
    ctx.state = 'suspended';
    engine.dispose();
    released(ctx);
    const count = ctx.nodes.length;
    await engine.unlock();
    engine.playBreathRelease();
    engine.playFootstep('concrete', false);
    engine.updateEnvironment(environment('loft'));
    engine.dispose();
    expect(ctx.nodes).toHaveLength(count);
    expect(ctx.state).toBe('closed');
    released(ctx);
  });
});
