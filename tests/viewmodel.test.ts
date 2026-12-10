import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as THREE from 'three';
import { FlashlightViewmodel, type HandMotion } from '../src/graphics/flashlightViewmodel';
import { FpsController, type ColliderBoxLike, type MovementTelemetry, type TargetedInteractable } from '../src/player/fpsController';
import type { FlashlightMode } from '../src/types';

const cleanup: { dispose(): void }[] = [];
afterEach(() => {
  for (const item of cleanup.splice(0)) item.dispose();
  vi.restoreAllMocks();
});

function handRig() {
  const model = new FlashlightViewmodel();
  cleanup.push(model);
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.12, 65);
  const motion: HandMotion = { gait: 0, bob: 0, sprint: 0, crouch: 0, breath: 0, shakePitch: 0,
    shakeYaw: 0, wristPitch: 0, wristYaw: 0, wallDistance: Infinity };
  const tick = (mode: FlashlightMode, dt = 1 / 60, frames = 1) => {
    for (let i = 0; i < frames; i++) model.update(dt, mode, motion, camera);
    model.root.updateMatrixWorld(true);
  };
  return { model, motion, camera, tick };
}

class InputDocument extends EventTarget {
  readonly defaultView = new EventTarget();
  pointerLockElement: EventTarget | null = null;
  exitPointerLock() {
    this.pointerLockElement = null;
    this.dispatchEvent(new Event('pointerlockchange'));
  }
}

function playerRig(colliders: ColliderBoxLike[] = []) {
  const doc = new InputDocument();
  const element = Object.assign(new EventTarget(), {
    ownerDocument: doc, requestPointerLock() {
      doc.pointerLockElement = element;
      doc.dispatchEvent(new Event('pointerlockchange'));
    }
  });
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.12, 65);
  const scene = new THREE.Scene();
  const player = new FpsController(camera, element as unknown as HTMLElement, scene, colliders);
  cleanup.push(player);
  const key = (code: string, down = true) =>
    doc.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup', { cancelable: true }), { code }));
  const body = scene.getObjectByName('Xu Ming | flashlight and gray jacket')!;
  const emitter = scene.getObjectByName('Optical axis at lens')!;
  const spot = emitter.children.find(c => c instanceof THREE.SpotLight) as THREE.SpotLight;
  const frame = (count = 1, dt = 1 / 60, dread = 0, injuries = 0) => {
    for (let i = 0; i < count; i++) player.update(dt, colliders, dread, injuries);
  };
  return { scene, camera, doc, player, key, body, grip: body.parent!, emitter, spot, frame };
}

function part(root: THREE.Object3D, name: string) {
  const obj = root.getObjectByName(name);
  expect(obj, name).toBeInstanceOf(THREE.Mesh);
  return obj as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

function projectedBounds(mesh: THREE.Mesh, camera: THREE.PerspectiveCamera, include = (_i: number) => true) {
  const box = new THREE.Box3(), vertex = new THREE.Vector3();
  for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
    if (!include(i)) continue;
    mesh.getVertexPosition(i, vertex);
    box.expandByPoint(mesh.localToWorld(vertex).project(camera));
  }
  return box;
}

describe('contractor hand and industrial torch', () => {
  it('has finite model-scale fittings, a recessed UV annulus, and an emitter on the front glass', () => {
    const { model } = handRig();
    expect([...model.bounds.min, ...model.bounds.max].every(Number.isFinite)).toBe(true);
    expect(model.bounds.getSize(new THREE.Vector3()).length()).to.be.within(0.35, 0.65);
    for (const name of ['Anodized barrel', 'Spun reflector cup', 'Worn bezel crown', 'Recessed 365 nm diodes',
      'UV emitter ring', 'Thumb slide switch', 'Switch thumb', 'Contractor jacket cuff', 'Braided wrist lanyard']) {
      expect(part(model.body, name).geometry.getAttribute('position').count).toBeGreaterThan(8);
    }
    const glass = part(model.body, 'Main lens');
    const box = new THREE.Box3().setFromObject(glass);
    expect(box.min.z).toBeCloseTo(model.emitter.position.z, 6);
    expect(glass.material.emissiveIntensity).toBe(0);
    expect(new THREE.Box3().setFromObject(part(model.body, 'UV emitter ring')).min.z).toBeGreaterThan(box.min.z);
  });

  it('disposes every unique geometry, finish, relief map and instance buffer once', () => {
    const { model } = handRig();
    new THREE.Scene().add(model.root);
    const resources = new Set<{ addEventListener(type: 'dispose', listener: () => void): void }>();
    model.body.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      resources.add(node);
      resources.add(node.geometry);
      if (node instanceof THREE.InstancedMesh) resources.add(node.instanceMatrix);
      for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
        resources.add(m);
        for (const prop of Object.values(m)) if (prop instanceof THREE.Texture) resources.add(prop);
      }
    });
    const events = Array.from(resources, r => {
      const disposed = vi.fn();
      r.addEventListener('dispose', disposed);
      return disposed;
    });
    model.dispose();
    model.dispose();
    expect(model.root.parent).toBeNull();
    for (const disposed of events) expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('raises from rest and seats the thumb in each detent while its base stays sewn to the palm', () => {
    const { model, tick } = handRig();
    const switchPart = part(model.body, 'Thumb slide switch'), thumb = part(model.body, 'Switch thumb');
    const end = thumb.geometry.getAttribute('position').count - 1;
    const vertex = (i: number) => thumb.getVertexPosition(i, new THREE.Vector3()).z;
    tick('off');
    const start = switchPart.position.z, tip = vertex(end), base = vertex(0), rest = model.root.position.y;
    tick('white');
    expect(switchPart.position.z).to.be.within(0, start);
    expect(model.root.position.y).toBeGreaterThan(rest);
    tick('white', 1 / 60, 75);
    const white = switchPart.position.z, aim = model.root.rotation.x;
    expect(vertex(end) - tip).toBeCloseTo(white - start, 6);
    tick('uv', 1 / 60, 2);
    expect(model.root.rotation.x).toBeGreaterThan(aim + 0.01);
    tick('uv', 1 / 60, 75);
    expect(switchPart.position.z - white).toBeCloseTo(white - start, 6);
    expect(vertex(end) - tip).toBeCloseTo(switchPart.position.z - start, 6);
    expect(vertex(0)).toBe(base);
    tick('off', 1 / 60, 120);
    expect(switchPart.position.z).toBeCloseTo(start, 7);
    expect(model.root.position.y).toBeCloseTo(rest, 7);
    expect(model.root.rotation.x).toBeLessThan(aim - 0.1);
  });

  it('has distinct pick, crank and hit responses that settle at different frame rates', () => {
    const { model, tick } = handRig();
    model.reset('white');
    tick('white', 0);
    const pitch = model.root.rotation.x, roll = model.root.rotation.z;
    for (const kind of ['pick', 'crank', 'hit'] as const) {
      model.triggerInteractImpulse(kind);
      tick('white', 1 / 120, 6);
      const kick = model.root.rotation.x - pitch;
      if (kind === 'hit') expect(kick).toBeGreaterThan(0.07);
      else expect(kick).toBeLessThan(-0.025);
      if (kind === 'crank') expect(model.root.rotation.z - roll).toBeGreaterThan(0.07);
      tick('white', 0.25, 5);
      expect(model.root.rotation.x).toBeCloseTo(pitch, 7);
      expect(model.root.rotation.z).toBeCloseTo(roll, 7);
    }
    model.triggerInteractImpulse('hit');
    tick('white', 0.05);
    const singleStep = model.root.rotation.x;
    model.reset('white');
    model.triggerInteractImpulse('hit');
    tick('white', 1 / 240, 12);
    expect(model.root.rotation.x).toBeCloseTo(singleStep, 8);
  });

  it('keeps the lens in the lower frame and carries the sleeve through the frame edge', () => {
    const { model, camera, motion, tick } = handRig();
    for (const [fov, aspect] of [[55, 4 / 3], [68, 16 / 9], [90, 21 / 9], [68, 9 / 16]]) {
      camera.fov = fov; camera.aspect = aspect; camera.updateProjectionMatrix();
      for (const mode of ['off', 'white'] as const) {
        for (const sprint of [0, 1]) {
          motion.sprint = sprint;
          for (const distance of [1, 0.35]) {
            model.reset(mode);
            motion.wallDistance = distance;
            tick(mode, 0.25, 5);
            const lens = projectedBounds(part(model.body, 'Main lens'), camera);
            const sleeve = part(model.body, 'Contractor jacket cuff');
            const cuff = projectedBounds(sleeve, camera);
            const uv = sleeve.geometry.getAttribute('uv');
            const elbow = projectedBounds(sleeve, camera, i => uv.getY(i) === 1);
            expect(lens.max.y).toBeLessThan(-0.25);
            expect(lens.max.y).toBeGreaterThan(-1);
            expect(cuff.max.y).toBeGreaterThan(-1);
            expect(elbow.max.y).toBeLessThan(-1);
            expect(cuff.min.z).toBeGreaterThan(-1);
          }
        }
      }
    }
  });

  it('smooths wall tuck and recovery, clamps both ends and tolerates irregular frame times', () => {
    const { model, motion, tick } = handRig();
    model.reset('white');
    tick('white');
    const free = model.root.position.z;
    motion.wallDistance = 0.35;
    tick('white');
    const first = model.root.position.z;
    tick('white', 1 / 60, 90);
    const close = model.root.position.z;
    expect(first).to.be.within(free + 0.005, close - 0.005);
    expect(close - free).to.be.within(0.10, 0.16);
    motion.wallDistance = -20;
    for (const dt of [50, 0, -1, Infinity, NaN, 0.0000001]) {
      tick('white', dt);
      expect(model.root.position.z).toBeCloseTo(close, 7);
      expect(model.root.matrixWorld.elements.every(Number.isFinite)).toBe(true);
    }
    motion.wallDistance = 10;
    tick('white');
    expect(model.root.position.z).to.be.within(free + 0.01, close - 0.005);
    tick('white', 1 / 30, 90);
    expect(model.root.position.z).toBeCloseTo(free, 7);
  });
});

describe('first-person integration', () => {
  it('hides the physical model immediately on camera handoff, including live CCTV during exploration', () => {
    const { player, camera, body, spot, frame } = playerRig();
    const cctv = new THREE.PerspectiveCamera();
    const bounce = body.getObjectByName('Reflected light on jacket cuff') as THREE.PointLight;
    expect(bounce.distance).toBe(.9);
    expect(bounce.intensity).toBeGreaterThan(0);
    expect(camera.layers.test(bounce.layers)).toBe(true);
    expect(cctv.layers.test(bounce.layers)).toBe(false);
    body.traverse(node => {
      if (node instanceof THREE.Mesh) {
        expect(camera.layers.test(node.layers)).toBe(true);
        expect(cctv.layers.test(node.layers)).toBe(false);
      }
    });
    expect(body.visible).toBe(true);
    player.toggleWhite(); frame(40);
    player.setViewmodelVisible(false);
    expect(body.visible).toBe(false);
    expect(spot.intensity).toBeGreaterThan(0);
    player.setEnabled(false);
    player.setViewmodelVisible(true);
    expect(body.visible).toBe(false);
    player.setPose([1, 1.65, 1], 0.1, -0.4);
    frame();
    expect(body.visible).toBe(false);
    player.setEnabled(true);
    expect(body.visible).toBe(true);
    player.setViewmodelVisible(false);
    player.setEnabled(false); player.setEnabled(true); frame();
    expect(body.visible).toBe(false);
    player.dispose();
    expect(camera.layers.mask).toBe(1);
  });

  it('drives both optics and the downstream beam from the same wet contact and battery gain', () => {
    const { player, body, emitter, spot, frame } = playerRig();
    const glass = part(body, 'Main lens').material, uv = part(body, 'UV emitter ring').material;
    vi.spyOn(Math, 'random').mockReturnValue(0.6);
    player.setPose([10.2, 1.65, 0.2], 1.7, -0.15);
    player.toggleWhite();
    frame(90);
    expect(glass.emissiveIntensity / 0.7).toBeCloseTo(spot.intensity / 56, 8);
    expect(uv.emissiveIntensity).toBe(0);
    const beam = spot.target.getWorldPosition(new THREE.Vector3()).sub(spot.getWorldPosition(new THREE.Vector3())).normalize();
    const axis = new THREE.Vector3(0, 0, -1).applyQuaternion(emitter.getWorldQuaternion(new THREE.Quaternion()));
    expect(beam.dot(axis)).toBeCloseTo(1, 8);
    const lens = part(body, 'Main lens');
    const front = new THREE.Vector3(0, 0, lens.geometry.boundingBox!.min.z);
    expect(lens.localToWorld(front).distanceTo(spot.getWorldPosition(new THREE.Vector3()))).toBeLessThan(0.00001);
    // Sample fast enough to catch the short contact bounce under the leaking pipe.
    let minimum = 1;
    for (let i = 0; i < 240; i++) { frame(1, 1 / 120); minimum = Math.min(minimum, glass.emissiveIntensity / 0.7); }
    expect(minimum).toBeLessThan(0.93);
    player.battery = 4;
    player.toggleUv(); frame(60);
    expect(glass.emissiveIntensity).toBeLessThan(0.000001);
    expect(uv.emissiveIntensity / 1.55).toBeCloseTo(spot.intensity / 26, 7);
    expect(spot.intensity / 26).to.be.within(0.1, 0.64);
    player.update(30);
    expect(player.battery).toBe(0);
    expect([glass.emissiveIntensity, uv.emissiveIntensity, spot.intensity]).toEqual([0, 0, 0]);
    expect(player.flashlightMode).toBe('uv');
    player.toggleUv(); player.update(10);
    expect(player.battery).toBeCloseTo(1.4, 6);
    expect(body.visible).toBe(true);
  });

  it('clears moving doors and side jambs on their first active frame and keeps normal depth testing', () => {
    const front = { minX: -2, maxX: 2, minZ: -0.40, maxZ: -0.35, active: false };
    const jamb = { minX: 0.35, maxX: 0.42, minZ: -0.9, maxZ: 0.28, active: false };
    const { player, body, grip, camera, frame } = playerRig([front, jamb]);
    player.toggleWhite();
    for (const [yaw, pitch] of [[0, 0], [-0.43, 0.18], [-1.15, -0.62], [-0.7, 1.28]]) {
      front.active = jamb.active = false;
      player.setPose([0, 1.65, 0], yaw, pitch);
      frame(30);
      front.active = jamb.active = true;
      for (const dt of [0, 0.001, 0.10, 0.25]) {
        player.update(dt);
        const bounds = new THREE.Box3().setFromObject(body, true);
        expect(bounds.min.z).toBeGreaterThan(front.maxZ);
        expect(bounds.max.x).toBeLessThan(jamb.minX);
        expect(body.visible).toBe(true);
        for (const name of ['Anodized barrel', 'Contractor jacket cuff', 'Braided wrist lanyard']) {
          const fitting = part(body, name);
          expect(projectedBounds(fitting, camera).min.z, name).toBeGreaterThan(-1);
          for (const m of Array.isArray(fitting.material) ? fitting.material : [fitting.material]) expect(m.depthTest).toBe(true);
        }
      }
    }
    const tucked = grip.scale.x;
    expect(tucked).toBeLessThan(0.95);
    const bounce = body.getObjectByName('Reflected light on jacket cuff') as THREE.PointLight;
    const tuckedLight = bounce.intensity;
    front.active = jamb.active = false;
    player.update(0);
    expect(grip.scale.x).toBeCloseTo(tucked, 7);
    frame();
    expect(grip.scale.x).to.be.within(tucked, 0.99);
    frame(90);
    expect(grip.scale.x).toBe(1);
    expect(bounce.intensity * tucked ** 2).toBeCloseTo(tuckedLight, 7);
    front.active = true;
    player.setPose([0, 1.65, 0], 0, 0);
    expect(bounce.intensity).toBeLessThan(.32);
    player.setPose([0, 1.65, 8], 0, 0);
    expect(bounce.intensity).toBeCloseTo(.32, 7);
  });

  it('shares the boot rhythm with the hand, tucks at a sprint, steadies in a crouch and follows the wrist on a turn', async () => {
    const { player, grip, camera, doc, key, frame } = playerRig();
    player.toggleWhite(); frame(90);
    const aim = grip.rotation.y;
    await player.requestPointerLock();
    doc.dispatchEvent(Object.assign(new Event('mousemove'), { movementX: 140, movementY: 0 }));
    frame();
    expect(grip.rotation.y).toBeGreaterThan(aim + 0.025);
    frame(50);
    expect(grip.rotation.y).toBeCloseTo(aim, 5);
    key('KeyW'); frame(45);
    const sampleSway = () => {
      const positions: number[] = [];
      for (let i = 0; i < 120; i++) { frame(); positions.push(grip.position.x); }
      return Math.max(...positions) - Math.min(...positions);
    };
    const walk = sampleSway(), walkY = grip.position.y;
    expect(walk).toBeGreaterThan(0.010);
    key('ShiftLeft'); frame(90);
    expect(grip.rotation.y).toBeGreaterThan(aim + 0.3);
    expect(grip.position.y).toBeLessThan(walkY + 0.005);
    key('KeyC'); frame(90);
    expect(player.update(0).isCrouching).toBe(true);
    expect(camera.position.y).toBeLessThan(1.08);
    expect(sampleSway()).toBeLessThan(walk * 0.4);
  });

  it('alternates footfall intervals and load on the injured side while retaining 92% sprint speed', () => {
    const run = (injuries: number) => {
      const { player, camera, key, frame } = playerRig();
      key('KeyW');
      frame(120, 1 / 120, 0, injuries);
      const times: number[] = [], rolls: number[] = [];
      for (let i = 0; i < 600; i++) {
        if (player.update(1 / 120, [], 0, injuries).stepped) times.push(i);
        rolls.push(camera.rotation.z);
        expect(camera.position.y).to.be.within(1.60, 1.70);
      }
      key('ShiftLeft'); frame(90, 1 / 60, 0, injuries);
      const z = player.getPose().pos[2];
      frame(60, 1 / 60, 0, injuries);
      return { intervals: times.slice(1).map((t, i) => t - times[i]), rolls, speed: z - player.getPose().pos[2] };
    };
    const healthy = run(0), hurt = run(1);
    expect(Math.max(...healthy.intervals) - Math.min(...healthy.intervals)).toBeLessThanOrEqual(1);
    for (let i = 1; i < hurt.intervals.length; i++) expect(Math.abs(hurt.intervals[i] - hurt.intervals[i - 1])).toBeGreaterThan(9);
    expect(Math.max(...healthy.rolls)).toBe(0);
    expect(Math.max(...hurt.rolls)).to.be.within(0.004, 0.011);
    expect(Math.min(...hurt.rolls)).toBeLessThan(0.001);
    expect(healthy.speed).toBeCloseTo(4.25, 4);
    expect(hurt.speed / healthy.speed).toBeCloseTo(0.92, 4);
  });

  it('steadies both camera and hand under dread or injury without altering saved aim', () => {
    const { player, camera, grip } = playerRig();
    const sample = (dread: number, injured: number, hold: number) => {
      player.setBreathHoldFactor(hold);
      player.setPose([0, 1.65, 0], 0, 0);
      const angle = grip.rotation.y;
      let hand = 0, eye = 0, lift = 0;
      for (let i = 0; i < 240; i++) {
        player.update(1 / 120, [], dread, injured);
        hand = Math.max(hand, Math.abs(grip.rotation.y - angle));
        eye = Math.max(eye, Math.abs(camera.rotation.y));
        lift = Math.max(lift, Math.abs(camera.position.y - 1.65));
      }
      return { eye, hand, lift };
    };
    expect(sample(55, 0, 0).hand).toBe(0);
    expect(sample(68, 0, 0).hand).toBeGreaterThan(0.0005);
    expect(sample(0, 1, 0).eye).toBeGreaterThan(0.0004);
    const free = sample(100, 1, 0), held = sample(100, 1, 2);
    for (const k of ['eye', 'hand', 'lift'] as const) expect(held[k]).toBeLessThan(free[k] * 0.20);
    for (const dt of [0.00000001, 10_000, -50, 0, NaN, Infinity]) {
      player.update(dt, [], 100, true, 1);
      expect([...camera.position, ...grip.position, ...grip.quaternion].every(Number.isFinite)).toBe(true);
      expect(Math.abs(camera.rotation.z)).toBeLessThan(0.025);
      expect(grip.position.length()).toBeLessThan(0.8);
    }
    expect(player.getPose()).toEqual({ pos: [0, 1.65, 0], yaw: 0, pitch: 0 });
  });

  it('places metal steps on the actual sump lid and plants a softer concrete step in the puddle', () => {
    const { player, camera, key } = playerRig();
    for (const [x, z, expected] of [[8.48, 6.67, 'grate'], [10.52, 8.38, 'grate'], [9.5, 6.2, 'concrete'],
      [10.53, 7.5, 'concrete'], [10.2, 0.2, 'concrete']] as const) {
      player.setPose([x, 1.65, z], 0, 0);
      expect(player.update(0).surface).toBe(expected);
    }
    const plant = (x: number) => {
      player.setPose([x, 1.65, 1.24], 0, 0);
      key('KeyW');
      let dip = 0;
      for (let i = 0; i < 92; i++) {
        expect(player.update(1 / 120).surface).toBe('concrete');
        dip = Math.max(dip, 1.65 - camera.position.y);
      }
      return dip;
    };
    expect(plant(10.2)).toBeLessThan(plant(13.0) * 0.91);
  });

  it('keeps the gameplay API, both update call forms, center picking, input and teardown usable', async () => {
    const { player, doc, scene, key, spot } = playerRig();
    expectTypeOf(player.sensitivity).toEqualTypeOf<number>();
    expectTypeOf(player.flashlightMode).toEqualTypeOf<FlashlightMode>();
    expectTypeOf(player.battery).toEqualTypeOf<number>();
    expectTypeOf(player.update).returns.toEqualTypeOf<MovementTelemetry>();
    expectTypeOf<MovementTelemetry['surface']>().toEqualTypeOf<'concrete' | 'grate'>();
    expectTypeOf(player.getTargetedInteractable).returns.toEqualTypeOf<TargetedInteractable | null>();
    expectTypeOf(player.requestPointerLock).returns.toEqualTypeOf<Promise<void>>();
    player.sensitivity = 0.003;
    player.battery = 48;
    player.setPose([1, 1.50, 1], 0, 0);
    const target = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), new THREE.MeshBasicMaterial());
    target.position.set(1, 1.50, 0.3);
    target.userData.interactable = { id: 'test-switch' };
    scene.add(target);
    expect(player.getTargetedInteractable([target])?.def).toBe(target.userData.interactable);
    expect(player.update(0, 34)).toBe(player.update(0, [], 18, false, 0));
    player.setFlashlightMode('white');
    key('KeyU'); expect(player.flashlightMode).toBe('uv');
    key('KeyU'); expect(player.flashlightMode).toBe('off');
    key('KeyF'); expect(player.flashlightMode).toBe('white');
    player.flashlightMode = 'uv';
    player.update(1);
    expect(player.battery).toBeCloseTo(47.52, 6);
    await player.requestPointerLock(); expect(player.isLocked()).toBe(true);
    player.triggerInteractImpulse(); player.triggerInteractImpulse('crank');
    player.exitPointerLock(); expect(doc.pointerLockElement).toBeNull();
    const shadowDisposed = vi.fn();
    spot.shadow.map = new THREE.WebGLRenderTarget(8, 8);
    spot.shadow.map.addEventListener('dispose', shadowDisposed);
    player.dispose(); player.dispose();
    expect(shadowDisposed).toHaveBeenCalledTimes(1);
    key('KeyF');
    expect(player.flashlightMode).toBe('uv');
    expect(player.getTargetedInteractable([target])).toBeNull();
    expect(scene.children).toEqual([target]);
    target.geometry.dispose(); target.material.dispose();
  });
});
