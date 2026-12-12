import * as THREE from 'three';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ViewNode } from './helpers/viewNode';
import { CONTRADICTIONS, CORE_TRUTHS } from '../src/data/storyData';
import { GameApp, HidingBreath } from '../src/game/GameApp';
import { buildBunkerWorld, type BunkerWorld, type HidingSpotPose } from '../src/graphics/worldBuilder';
import {
  getInvestigationRoom, stepHorrorDirector, type HorrorDirectorInput,
} from '../src/systems/horrorDirector';
import { loadGameState, saveGameState } from '../src/systems/saveSystem';
import { createInitialGameState, triggerAct3Blackout } from '../src/systems/storyEngine';
import { createInitialAct5State } from '../src/systems/act5Engine';
import { getEndingSceneForState, getTrustProfile } from '../src/systems/trustEffects';
import type { GameState, HorrorEvent, RoomId } from '../src/types';
import { OverlayManager } from '../src/ui/overlays';

type Point = GameState['playerPos'];
const hidden: HorrorDirectorInput = {
  playerPos: [0, 1.65, -7], roomId: 'ISO-06', playerForward: [0, 0, 1], flashlightMode: 'off',
  inHidingSpot: true, isCrouching: true, isMoving: false, isSprinting: false, lookingAtObservationGlass: false,
};
const hall: HorrorDirectorInput = {
  ...hidden, roomId: 'COR-02', playerPos: [17, 1.65, 0], inHidingSpot: false, isCrouching: false, flashlightMode: 'white',
};
const step = (s: GameState, input: HorrorDirectorInput, dt: number) => stepHorrorDirector(s, input, dt).state;
const cut = () => triggerAct3Blackout({ ...createInitialGameState(), started: true });
const waiting = () => step(cut(), hidden, 28);
function litWave(waveStart = 52) {
  const s = waiting();
  s.elapsedSec = waveStart - 24;
  return step(s, hidden, 24);
}
function memorySlot() {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => entries.get(k) ?? null,
    setItem: (k: string, v: string) => entries.set(k, v), removeItem: (k: string) => entries.delete(k),
  });
}
function roundTrip(s: GameState) {
  expect(saveGameState(s)).toBe(true);
  const loaded = loadGameState()!;
  expect(loaded).toEqual(s);
  return loaded;
}
const knocks = (events: HorrorEvent[]) => events.filter(e => e.type === 'pipe_triple_knock' && e.roomId === 'DUCT-07');

describe('trust at the controls of the director', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([[8, 29, 30], [0, 24, 26], [-20, 24, 23]])('times the actual patrol boundaries at Chen stance %i', (chenTrust, first, next) => {
    memorySlot();
    let s = { ...waiting(), chenTrust };
    for (const delay of [first, next]) {
      s = roundTrip(step(s, hidden, delay / 2));
      s = step(s, hidden, delay / 2 - 0.01);
      expect(s.horror.stalker.active).toBe(false);
      s = step(s, hidden, 0.01);
      expect(s.horror.stalker.active).toBe(true);
      expect(s.horror.blackoutRemainingSec).toBeCloseTo(18);
      s = step(s, hidden, 18);
    }
  });

  it('slows rising ambient dread and scales guarded acquisition only until Chen starts hunting', () => {
    const start = createInitialGameState();
    const calm = step({ ...start, chenTrust: 8 }, hidden, 2);
    const wary = step(start, hidden, 2);
    expect(calm.horror.dread).toBeLessThan(wary.horror.dread);
    start.horror.dread = start.horror.peakDread = 60;
    expect(step({ ...start, chenTrust: 8 }, hidden, 2).horror.dread).toBe(step(start, hidden, 2).horror.dread);
    const patrol = litWave();
    const guarded = step({ ...patrol, chenTrust: -20 }, hall, 0.5);
    expect(guarded.horror.stalker.detection).toBeCloseTo(step({ ...patrol, chenTrust: 8 }, hall, 0.5).horror.stalker.detection * 1.12);
    const tracking = step(guarded, hall, 0.5);
    expect(tracking.horror.stalker.phase).toBe('hunting');
    expect(step(tracking, hall, 0.1).horror.stalker.detection).toBe(step({ ...tracking, chenTrust: 8 }, hall, 0.1).horror.stalker.detection);
  });

  it.each(['blackout', 'lit'])('buys one three-second diversion in a %s patrol, including after a reload', mode => {
    memorySlot();
    const s = mode === 'blackout' ? cut() : litWave();
    s.shenTrust = 8;
    s.horror.stalker.detection = 46;
    const first = stepHorrorDirector(s, hidden, 0.1);
    expect(knocks(first.events)).toHaveLength(1);
    expect(knocks(first.events)[0].position![0]).toBe(14);
    expect(first.state.horror.stalker.detection).toBe(11);
    expect(first.state.horror.stalker.distractedWaveMs).toBe(Math.round(s.elapsedSec * 1000));
    expect(first.state.horror.stalker.investigationPhase).toBe('diverted');
    expect(first.state.horror.stalker.alertReason).toBe('暗道管子突然急敲三下，他扭头朝东边去了。');
    const through = stepHorrorDirector(roundTrip(first.state), hall, 2.88);
    expect(knocks(through.events)).toHaveLength(0);
    expect(through.state.horror.stalker.position[0]).toBeCloseTo(14);
    expect(through.state.horror.stalker.position[2]).toBeCloseTo(-1.6);
    expect(through.state.horror.stalker.detection).toBe(11);
    const spent = step(roundTrip(through.state), hidden, 0.1);
    expect(spent.horror.stalker.alertReason).not.toBe(first.state.horror.stalker.alertReason);
    spent.horror.stalker.detection = 65;
    const second = stepHorrorDirector(spent, hall, 0.1);
    expect(knocks(second.events)).toHaveLength(0);
    const rest = step(second.state, hidden, second.state.horror.blackoutRemainingSec);
    const next = step(rest, hidden, rest.horror.stalker.nextWaveSec!);
    expect(next.horror.stalker.active).toBe(true);
    const close: HorrorDirectorInput = { ...hall, playerPos: [6, 1.65, 0] };
    const again = stepHorrorDirector(next, close, 0.1);
    expect(knocks(again.events)).toHaveLength(1);
    expect(again.state.horror.stalker.detection).toBe(0);
  });

  it.each([[-20, 'none'], [7, 'none'], [100, 'SEAL_SHEN'], [100, 'SEAL_BOTH']] as const)(
    'keeps the pipes silent at Shen stance %i and seal %s', (shenTrust, bulkheadChoice) => {
      const s = { ...litWave(), shenTrust, bulkheadChoice };
      s.horror.stalker.detection = 60;
      expect(knocks(stepHorrorDirector(s, hall, 0.5).events)).toHaveLength(0);
    });

  it('intercepts the first crossing of 45 before a sprint turns into a grab', () => {
    const s = { ...litWave(), shenTrust: 8 };
    s.horror.stalker.detection = 43;
    const spike = stepHorrorDirector(s, { ...hall, isSprinting: true }, 0.1);
    expect(knocks(spike.events)).toHaveLength(1);
    expect(spike.state.horror.stalker.detection).toBeCloseTo(43 + 5.2 - 35);
    expect(spike.state.horror.injuries).toBe(0);
  });
});

// Independent floor survey. Test the travelled segments against the actual wall,
// furniture and door colliders built by Three, including the actor's shoulders.
const aisles = [
  { room: 'CR-01', x: 5, z: 0, dx: -1, dz: 0 },
  { room: 'PWR-03', x: 7.8, z: 2.2, dx: 0, dz: 1 },
  { room: 'DOR-04', x: 14, z: 2.2, dx: 0, dz: 1 },
  { room: 'ARC-05', x: 7.8, z: -2.2, dx: 0, dz: -1 },
  { room: 'DUCT-07', x: 14, z: -2.2, dx: 0, dz: -1 },
] as const;
describe('a work lamp crossing the actual bunker thresholds', () => {
  let world: BunkerWorld;
  const scene = new THREE.Scene();
  beforeAll(() => {
    const noop = () => {};
    const gradient = new Proxy({}, { get: () => noop });
    const pixels = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) });
    vi.stubGlobal('Path2D', class { constructor() { return gradient; } });
    vi.stubGlobal('document', { createElement: () => {
      const canvas = { width: 300, height: 150, getContext: (): object => ctx };
      const methods: Record<string, unknown> = { canvas, createImageData: pixels,
        getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w,h),
        measureText: (t: string) => ({ width: t.length * 9 }), createPattern: () => gradient,
        createLinearGradient: () => gradient, createRadialGradient: () => gradient };
      const ctx = new Proxy(methods, { get: (obj, key: string) => obj[key] ?? noop });
      return canvas;
    } });
    world = buildBunkerWorld(scene);
    memorySlot();
  });
  afterAll(() => { world?.dispose(); vi.unstubAllGlobals(); });

  function clearSegment(x0: number, z0: number, x1: number, z1: number) {
    const samples = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.06));
    for (let i = 1; i <= samples; i++) {
      const x = x0 + (x1 - x0) * i / samples, z = z0 + (z1 - z0) * i / samples;
      const obstacle = world.colliders.find(b => b.active && Math.hypot(
        Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ),
      ) < 0.29);
      expect(obstacle?.id, `shoulder at (${x}, ${z})`).toBeUndefined();
    }
  }

  it.each(aisles)('remembers a single footfall, searches $room, and retraces the clear aisle', ({ room, x, z, dx, dz }) => {
    const sound: HorrorDirectorInput = { ...hall, roomId: room, playerPos: [x + dx * 1.8, 1.65, z + dz * 1.8],
      isSprinting: true, isMoving: true, flashlightMode: 'off' };
    let s = step(cut(), sound, 0.05);
    expect(getInvestigationRoom(s.horror.stalker)).toBe(room);
    expect(s.horror.stalker.investigateRoom).toBe(room);
    const lampYaws: number[] = [], crossings: number[] = [];
    let depth = 0, returned = false;
    const events: HorrorEvent[] = [];
    for (let n = 0; n < 560 && s.horror.stalker.active; n++) {
      const [px, , pz] = s.horror.stalker.position;
      const tick = stepHorrorDirector(s, hidden, 0.05);
      s = tick.state; events.push(...tick.events);
      const chen = s.horror.stalker, [nx, , nz] = chen.position;
      clearSegment(px, pz, nx, nz);
      const prev = (px - x) * dx + (pz - z) * dz, here = (nx - x) * dx + (nz - z) * dz;
      if ((prev <= 0 && here > 0) || (prev > 0 && here <= 0)) {
        expect(Math.abs((nx - x) * dz - (nz - z) * dx)).toBeLessThan(0.001);
        crossings.push(Math.sign(here - prev));
      }
      if (here > 0) {
        depth = Math.max(depth, here);
        expect(world.getRoomAt(nx, nz)).toBe(room);
      }
      if (chen.alertReason === '提灯的光柱扫进了屋里，先别出声。') {
        if (!lampYaws.length) s = roundTrip(s);
        lampYaws.push(chen.yaw);
      }
      if (depth > 1.5 && world.getRoomAt(nx, nz) === 'COR-02') returned = true;
    }
    expect(depth).toBeGreaterThanOrEqual(1.5);
    expect(depth).toBeLessThanOrEqual(2.6);
    expect(crossings).toEqual([1, -1]);
    expect(lampYaws.length * 0.05).toBeGreaterThanOrEqual(2.5);
    expect(lampYaws.length * 0.05).toBeLessThanOrEqual(3.2);
    expect(lampYaws.at(-1)! - lampYaws[0]).toBeGreaterThan(1);
    expect(events.some(e => e.type === 'stalker_footsteps' && e.roomId === room)).toBe(true);
    expect(returned).toBe(true);
    expect(s.horror.stalker.position).toEqual([5.8, 0, 0]);
  });

  it.each([[88, 'DOR-04'], [132, 'PWR-03'], [176, 'CR-01'], [220, 'ARC-05']] as const)(
    'searches %s seconds into the shift without any noise or light (%s)', (clock, room) => {
      let s = litWave(clock);
      const yaws = [];
      for (let i = 0; i < 360; i++) {
        s = step(s, { ...hidden, sightBlocked: world.sightBlocked }, 0.05);
        const chen = s.horror.stalker;
        if (getInvestigationRoom(chen) === room && chen.alertReason === '提灯的光柱扫进了屋里，先别出声。') {
          yaws.push(chen.yaw);
        }
      }
      expect(yaws.length * 0.05).toBeGreaterThanOrEqual(2.5);
      expect(s.horror.stalker.active).toBe(false);
      expect(s.horror.injuries).toBe(0);
    });

  it('distinguishes a white beam at either side of the jamb from UV and a light behind the adjoining wall', () => {
    const s = litWave();
    const doorway: HorrorDirectorInput = { ...hall, roomId: 'PWR-03', playerPos: [7.8, 1.65, 2.7] };
    expect(getInvestigationRoom(step(s, doorway, 0.1).horror.stalker)).toBe('PWR-03');
    expect(getInvestigationRoom(step(s, { ...doorway, flashlightMode: 'uv' }, 0.1).horror.stalker)).toBeNull();
    expect(getInvestigationRoom(step(s, { ...doorway, playerPos: [10.8, 1.65, 2.7] }, 0.1).horror.stalker)).toBeNull();
    const spill: HorrorDirectorInput = { ...hall, playerPos: [7.8, 1.65, 1.8], playerForward: [0, 0, 1] };
    expect(getInvestigationRoom(step(s, spill, 0.1).horror.stalker)).toBe('PWR-03');
  });

  it('hears a generator trip from another room, even after the switches have cut out', () => {
    const s = litWave();
    s.zones.ZONE_ISO = s.zones.ZONE_DORM_ARC = true;
    s.horror.overloadTimerSec = 4.9;
    const trip = stepHorrorDirector(s, hidden, 0.1);
    expect(trip.events.some(e => e.type === 'blackout_start' && e.roomId === 'PWR-03')).toBe(true);
    expect(getInvestigationRoom(trip.state.horror.stalker)).toBe('PWR-03');
    const inside = step(roundTrip(trip.state), hidden, 4.3);
    expect(inside.horror.stalker.position[2]).toBeGreaterThan(3.7);
    expect(inside.zones.ZONE_ISO).toBe(false);
  });

  it('faces a visible player in the same aisle and loses their light behind the fuel tank', () => {
    const s = step(litWave(132), hidden, 4.5);
    const chen = s.horror.stalker;
    expect(world.getRoomAt(chen.position[0], chen.position[2])).toBe('PWR-03');
    chen.yaw = Math.PI / 2;
    const open: HorrorDirectorInput = { ...hall, roomId: 'PWR-03', playerPos: [9.3, 1.65, 4.5], sightBlocked: world.sightBlocked };
    expect(step(s, open, 0.1).horror.stalker.detection).toBeGreaterThan(0);
    const blocked: Point = [11.4, 1.65, 3.68];
    expect(world.sightBlocked(chen.position, blocked)).toBe(true);
    expect(step(s, { ...open, playerPos: blocked }, 0.1).horror.stalker.detection).toBe(0);
  });

  it('takes the rendered actor out through the same doorway when a valve recalls him mid-sweep', () => {
    world.resetTransientVisuals();
    let s = step(litWave(88), hidden, 10.0);
    const pos = new THREE.Vector3(18.04, 0.42, 4.39), forward = new THREE.Vector3(-1, 0, 0);
    const draw = (t: number) => world.updateHorrorVisuals(s.horror, pos, forward, 'off', 0.05, t);
    draw(10);
    const actor = scene.getObjectByName('stalkerGroup')!;
    expect(actor.position.z).toBeGreaterThan(3.7);
    s = createInitialGameState(); // The interlock installs a fresh dormant stalker immediately.
    let passedDoor = false, reachedLadder = false;
    for (let i = 0; i < 160 && actor.visible; i++) {
      const { x, z } = actor.position;
      draw(10 + i * 0.05);
      clearSegment(x, z, actor.position.x, actor.position.z);
      if (z > 2.2 && actor.position.z <= 2.2) { expect(actor.position.x).toBeCloseTo(14); passedDoor = true; }
      if (actor.position.y > 0.3 && actor.position.x < 6.1) reachedLadder = true;
    }
    expect([passedDoor, reachedLadder, actor.visible]).toEqual([true, true, false]);
  });

  it('sweeps the rendered amber spotlight across the same aisle that the director can see', () => {
    world.resetTransientVisuals();
    const lamp = scene.getObjectByName('Stalker work-lamp') as THREE.SpotLight;
    const eye = new THREE.Vector3(9.81, 0.6, 4.79), gaze = new THREE.Vector3(-1, 0, 0);
    const origin = new THREE.Vector3(), beam = new THREE.Vector3();
    const angles: number[] = [];
    let s = litWave(132);
    for (let i = 0; i < 160; i++) {
      s = step(s, hidden, 0.05);
      world.updateHorrorVisuals(s.horror, eye, gaze, 'off', 0.05, i * 0.05);
      const chen = s.horror.stalker;
      if (chen.investigationPhase !== 'sweep' || chen.doorBangTimerSec > 2.4) continue;
      lamp.getWorldPosition(origin);
      lamp.target.getWorldPosition(beam).sub(origin);
      const angle = Math.atan2(beam.x, beam.z);
      expect(Math.abs(angle - chen.yaw)).toBeLessThan(lamp.angle);
      angles.push(angle);
    }
    expect(Math.min(...angles)).toBeLessThan(-0.35);
    expect(Math.max(...angles)).toBeGreaterThan(0.35);
  });

  it('retraces the archive opening before answering a knock at the duct', () => {
    let s = step(litWave(220), hidden, 4.5);
    expect(s.horror.stalker.investigateRoom).toBe('ARC-05');
    s.shenTrust = 8;
    s.horror.stalker.detection = 51;
    let crossedDoor = false;
    for (let i = 0; i < 48; i++) {
      const [x, , z] = s.horror.stalker.position;
      s = step(s, hidden, 0.05);
      const [nx, , nz] = s.horror.stalker.position;
      clearSegment(x, z, nx, nz);
      if (z < -2.2 && nz >= -2.2) {
        expect(nx).toBeCloseTo(7.8);
        crossedDoor = true;
      }
      if (nz < -2.2) expect(nx).toBeCloseTo(7.8);
    }
    expect(crossedDoor).toBe(true);
    expect(s.horror.stalker.position[0]).toBeGreaterThan(10);
    expect(s.horror.stalker.investigationPhase).toBe('diverted');
  });
});

describe('breathing under cover', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('drains for 7.5 seconds, gasps once for 0.6 seconds, and requires a release to rearm', () => {
    const lungs = new HidingBreath();
    expect(lungs.step(true, 0)).toBe('hold');
    for (let i = 0; i < 74; i++) expect(lungs.step(true, 0.1)).toBeNull();
    expect(lungs.reserve).toBeCloseTo(0.1 / 7.5);
    expect(lungs.step(true, 0.1)).toBe('gasp');
    expect(lungs.reserve).toBe(0);
    expect(lungs.holding).toBe(false);
    lungs.step(true, 0.59);
    expect(lungs.gaspSec).toBeCloseTo(0.01);
    for (let i = 0; i < 80; i++) expect(lungs.step(true, 0.1)).toBeNull();
    expect(lungs.reserve).toBe(1);
    expect(lungs.gaspSec).toBe(0);
    lungs.step(false, 0);
    expect(lungs.step(true, 0.01)).toBe('hold');
    expect(lungs.holding).toBe(true);
  });

  it('allows early release, recovery outside cover, and another deliberate hold', () => {
    const lungs = new HidingBreath();
    lungs.step(true, 6);
    expect(lungs.reserve).toBeCloseTo(0.2);
    expect(lungs.step(false, 0)).toBe('release');
    lungs.step(false, 1.8);
    expect(lungs.reserve).toBeCloseTo(0.6);
    lungs.step(false, 1.8);
    expect(lungs.reserve).toBe(1);
    expect(lungs.step(true, 0.1)).toBe('hold');
  });

  it('suppresses the search at the real tank hide and gives a nearby gasp an audible, survivable cost', () => {
    const inside = step(litWave(132), hidden, 4.5);
    expect(getInvestigationRoom(inside.horror.stalker)).toBe('PWR-03');
    const tank: HorrorDirectorInput = { ...hidden, roomId: 'PWR-03', playerPos: [9.81, 0.6, 4.79] };
    const normal = step(inside, tank, 0.9);
    expect(normal.horror.stalker.detection).toBeGreaterThan(0);
    const held = step(inside, { ...tank, holdingBreath: true }, 0.9);
    expect(held.horror.stalker.detection).toBe(0);
    expect(held.horror.noiseDb).toBeCloseTo(20);
    const gasp = step(held, { ...tank, breathGasp: true }, 0.6);
    expect(gasp.horror.noiseDb).toBe(64);
    expect(gasp.horror.stalker.detection).toBeCloseTo(16.8);
    expect(gasp.horror.injuries).toBe(0);
    expect(step(gasp, tank, 20).ending).toBe('none');
    const distant = step(held, { ...hidden, breathGasp: true }, 0.6);
    expect(distant.horror.stalker.detection).toBe(0);
  });

  it('keeps an active close chase dangerous even when the player enters cover and holds Space', () => {
    const tracked = step(litWave(), hall, 1.2);
    const x = tracked.horror.stalker.position[0];
    const caught = step(tracked, { ...hidden, roomId: 'COR-02', playerPos: [x + 3.5, 1.65, 0], holdingBreath: true }, 1.1);
    expect(caught.horror.injuries).toBe(1);
    expect(caught.ending).toBe('none');
    expect(step(caught, hidden, 18).horror.injuries).toBe(1);
  });

  it('routes Space, blur, E and Escape through the live hide controls, foley and the safe V2 save pose', () => {
    memorySlot();
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', new EventTarget());
    const app: GameApp = Object.create(GameApp.prototype);
    const lungs = new HidingBreath(), listeners = new AbortController();
    const sound = { playHideEnter: vi.fn(), playHideExit: vi.fn(), playBreathHoldStart: vi.fn(),
      playBreathRelease: vi.fn(), playBreathGasp: vi.fn() };
    const player = { setFlashlightMode: vi.fn(), setEnabled: vi.fn(), setPose: vi.fn(), flashlightMode: 'off',
      getPose: () => ({ pos: [5.62, 1.5, -3.19], yaw: 0, pitch: 0 }), battery: 80 };
    const ui = { current: 'none', setHidingOverlay: vi.fn(), handleDialogueHotkeys: () => false,
      handleCctvKey: vi.fn(), stopCctvPan: vi.fn(), setHasSave: vi.fn(), cancelOverwriteConfirm: () => false };
    Object.assign(app, { state: { ...createInitialGameState(), started: true }, lungs, sound, player, ui, listeners,
      camera: new THREE.PerspectiveCamera(), hideFromPos: new THREE.Vector3(), renderer: { domElement: new EventTarget() } });
    const locker: HidingSpotPose = { id: 'hide_arc_cabinet', roomId: 'ARC-05', label: '档案室空铁皮柜',
      style: 'locker', insidePos: [5.62, 1.50, -3.19], exitPos: [6.78, 1.65, -3.12], insideYaw: 0 };
    const press = (code: string, repeat = false) =>
      win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code, repeat }));
    app['bindEvents']();
    app['enterHidingSpot'](locker);
    expect(sound.playHideEnter).toHaveBeenCalledWith('locker');
    expect(player.setFlashlightMode).toHaveBeenCalledWith('off');
    press('Space');
    app['updateBreath'](1);
    press('Space', true);
    app['updateBreath'](1);
    expect(sound.playBreathHoldStart).toHaveBeenCalledTimes(1);
    expect(app['persist']()).toBe(true);
    expect(loadGameState()!.playerPos).toEqual(locker.exitPos);
    win.dispatchEvent(new Event('blur'));
    expect(lungs.holding).toBe(false);
    expect(sound.playBreathRelease).toHaveBeenCalledTimes(1);
    press('Escape');
    expect(app['hidingSpot']).toBeNull();
    expect(ui.current).toBe('none');
    expect(player.setPose).toHaveBeenCalledWith(locker.exitPos, locker.insideYaw, 0);
    expect(player.setEnabled).toHaveBeenLastCalledWith(true);
    app['enterHidingSpot'](locker);
    expect(lungs.reserve).toBeCloseTo(1 - 2 / 7.5);
    press('Space');
    for (let i = 0; i < 115; i++) app['updateBreath'](0.1);
    expect(sound.playBreathGasp).toHaveBeenCalledTimes(1);
    press('KeyE');
    expect(sound.playHideExit).toHaveBeenCalledTimes(2);
    expect(app['hidingSpot']).toBeNull();
    listeners.abort();
  });
});

// These panels only need text, classes, scroll offsets and click handlers.
// Exercise the production render and delivery methods without a WebGL context.
function panel() {
  vi.stubGlobal('document', { createElement: () => new ViewNode() });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), setTimeout, clearTimeout });
  const modal = new ViewNode(), banner = new ViewNode(), source = new ViewNode(), caption = new ViewNode();
  const ui: OverlayManager = Object.create(OverlayManager.prototype);
  Object.assign(ui, { modalLayer: modal, caseTab: 'dossier', caseScroll: new Map(), renderedModalKey: '',
    activeOverlay: 'none', cb: {}, roomCallout: banner, calloutSource: source, calloutText: caption });
  return { ui, modal, banner, source, caption };
}

describe('reactive captions, field notes and debrief', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it.each([[false, false], [false, true], [true, false], [true, true]])(
    'describes the double seal with ledger=%s and signed counterfoil=%s', (ledger, stub) => {
      const { ui, modal } = panel();
      const s = waiting();
      s.discoveredEvidence.push('CLUE-WANG-TAPE');
      if (ledger) {
        s.discoveredDocuments.push('DOC-LEDGER');
        s.discoveredEvidence.push('DOC-LEDGER');
      } else s.discoveredEvidence.push('CLUE-PHOTO-REFLECTION');
      if (stub) s.expansion = { act5: { ...createInitialAct5State(), evidence: ['DOC-GU-STUB'] } };
      ui['renderBulkheadModal'](s);
      const card = modal.querySelector('.is-secret').text;
      expect(card.includes('十四个月')).toBe(ledger);
      expect(card.includes('派工底联')).toBe(stub);
      expect(card.includes('04号')).toBe(!ledger);
      const lines = getEndingSceneForState({ ...s, ending: 'secret_seal_both' })!.lines.join('');
      expect(lines.includes('十四张收条')).toBe(ledger);
      expect(lines.includes('派工底联')).toBe(stub);
    });

  it('shows when the five-second overload timer resumes, including time spent away from the panel', () => {
    const { ui, modal } = panel();
    const s = createInitialGameState();
    s.zones.ZONE_ISO = s.zones.ZONE_DORM_ARC = true;
    s.horror.overloadTimerSec = 2;
    ui['renderBreakerModal'](s);
    expect(modal.text).toMatch(/离开面板后继续计时.*5 秒.*剩余 3 秒/);
  });

  it('redacts all eight case-board headings and reveals each title and conclusion only at its own milestone', () => {
    const { ui, modal } = panel();
    Object.assign(ui, { activeOverlay: 'case_board', caseTab: 'evidence' });
    const state = createInitialGameState();
    ui['renderModal'](state);
    expect(modal.querySelectorAll('.truth-pill-title').map(n => n.text)).toEqual([
      '核心疑点 I · 广播里的“周海”', '核心疑点 II · 夜班外包记录', '核心疑点 III · 观察窗后的看守',
    ]);
    expect(modal.querySelectorAll('.contradiction-pending').map(n => n.children[0].text)).toEqual(
      ['待核验疑点 01', '待核验疑点 02', '待核验疑点 03', '待核验疑点 04', '待核验疑点 05']);
    for (const truth of CORE_TRUTHS) {
      expect(modal.text).not.toContain(truth.title); expect(modal.text).not.toContain(truth.summary);
    }
    for (const link of CONTRADICTIONS) {
      expect(modal.text).not.toContain(link.title); expect(modal.text).not.toContain(link.conclusion);
      const solved = { ...state, discoveredEvidence: [link.evidenceA, link.evidenceB], solvedContradictions: [link.id] };
      ui['renderModal'](solved);
      expect(modal.querySelectorAll('.contradiction-solved').map(n => n.children[0].text)).toEqual(['✓ ' + link.title]);
      expect(modal.text).toContain(link.conclusion);
      for (const truth of CORE_TRUTHS) {
        // The two clues in each pair only establish the full story for Wang and Shen.
        const complete = (link.id === 'monthly-bait' && truth.id === 'monthly_trap')
          || (link.id === 'shen-blood-hands' && truth.id === 'shen_guilt');
        expect(modal.text.includes(truth.title)).toBe(complete);
        expect(modal.text.includes(truth.summary)).toBe(complete);
      }
      ui['renderModal'](state);
    }
  });

  it('delivers a room entry, an evidence follow-up and an isolated whisper without interrupting play', () => {
    vi.useFakeTimers();
    const { ui, banner, source, caption } = panel();
    const sound = { playIntercomStart: vi.fn() };
    const app: GameApp = Object.create(GameApp.prototype);
    const state = { ...createInitialGameState(), currentRoom: 'ARC-05' as RoomId, chenTrust: 8 };
    Object.assign(app, { ui, sound, state, heardCalloutIds: new Set(), roomCalloutPending: true });
    app['deliverRoomCallout']();
    expect(caption.textContent).toContain('小许');
    expect(source.textContent).toContain('站内广播');
    expect(ui.current).toBe('none');
    expect(state.activeDialogueId).toBeNull();
    expect(sound.playIntercomStart).toHaveBeenCalledWith('pa_intercom', true);
    expect(banner.classList.contains('is-live')).toBe(true);
    vi.advanceTimersByTime(5500);
    expect(banner.classList.contains('is-live')).toBe(false);
    app['roomCalloutPending'] = true;
    app['deliverRoomCallout']();
    expect(sound.playIntercomStart).toHaveBeenCalledTimes(1);
    state.discoveredEvidence.push('CLUE-2001-TAPE');
    app['roomCalloutPending'] = true;
    app['deliverRoomCallout']();
    expect(caption.textContent).toContain('倒回去');
    state.act = 4; state.currentRoom = 'ISO-06'; state.shenTrust = 8;
    app['roomCalloutPending'] = true;
    app['deliverRoomCallout']();
    expect(source.textContent).toContain('通风管 / 沈岚');
    expect(banner.classList.contains('is-whisper')).toBe(true);
    expect(sound.playIntercomStart).toHaveBeenCalledWith('slot_whisper', true);
    app['resetRunFeedback']();
    expect(app['heardCalloutIds'].size).toBe(0);
    expect(banner.classList.contains('is-live')).toBe(false);
    app['deliverRoomCallout']();
    expect(sound.playIntercomStart).toHaveBeenCalledTimes(4);
  });

  it('shows evidence and stance in dossier cards and restores the scroll position across tabs and refreshes', () => {
    const { ui, modal } = panel();
    const s = { ...createInitialGameState(), chenTrust: -20, shenTrust: 8 };
    s.solvedContradictions.push('dead-zhou');
    Object.assign(ui, { activeOverlay: 'case_board' });
    ui['renderModal'](s);
    expect(modal.querySelectorAll('.dossier-card')).toHaveLength(6);
    const statuses = modal.querySelectorAll('.dossier-status').map(n => n.textContent);
    expect(statuses[0]).toContain('北阁替他交班的是陈默');
    const stances = modal.querySelectorAll('.dossier-stance');
    expect(stances.map(n => n.children[1].textContent)).toEqual([getTrustProfile(s).chenRemark, getTrustProfile(s).shenRemark]);
    expect(stances[0].children[0].textContent).toBe('点全名');
    modal.querySelector('.modal-body').scrollTop = 135;
    modal.querySelectorAll('.case-tab')[0].click();
    modal.querySelector('.case-pane').scrollTop = 57;
    modal.querySelectorAll('.case-tab')[1].click();
    expect(modal.querySelector('.modal-body').scrollTop).toBe(135);
    ui['renderModal']({ ...s, chenTrust: 8 });
    expect(modal.querySelector('.dossier-stance').children[0].textContent).toBe('替你填单');
    expect(modal.querySelector('.modal-body').scrollTop).toBe(135);
    modal.querySelectorAll('.case-tab')[0].click();
    expect(modal.querySelector('.case-pane').scrollTop).toBe(57);
  });

  it.each(['true_dawn_escape', 'bad_freed_killer', 'secret_seal_both', 'bad_killed_underground'] as const)(
    'renders every reactive paragraph and exactly one coda for %s', ending => {
      const { ui, modal } = panel();
      const s = { ...waiting(), ending, chenTrust: -20, shenTrust: 8 };
      s.solvedContradictions = CONTRADICTIONS.map(link => link.id);
      const scene = getEndingSceneForState(s)!;
      ui['renderEndingScreen'](s);
      const story = modal.querySelector('.ending-story').children;
      expect(story[1].textContent).toBe(scene.title);
      expect(story.slice(2).map(n => n.textContent)).toEqual(scene.lines);
      expect(modal.querySelectorAll('.ending-coda').map(n => n.textContent)).toEqual([scene.coda]);
      if (ending === 'secret_seal_both') expect(story.some(n => n.textContent.includes('十四张收条'))).toBe(true);
    });
});
