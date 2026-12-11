import * as THREE from 'three';
import { createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPANSION_ROOM_BOUNDS, EXPANSION_WAYPOINTS as W, GATE_CABINET_CODE, type ExpansionPoint, type ExpansionWaypointId } from '../src/data/expansionData';
import { ACT5_ENDING_DURATIONS, sampleAct5Ending } from '../src/graphics/act5Choreography';
import { buildAct5World, type Act5InteractableDef, type Act5World } from '../src/graphics/act5WorldBuilder';
import type { ColliderBox } from '../src/graphics/worldBuilder';
import {
  attemptAct5Escape, callAct5Police, collectPlayerPhone, createInitialAct5State, getVanPatrolPose, reconnectGateLine, resolveGuPhoneChoice, resolveShenRainChoice,
  stepAct5Stealth, triggerYardDistraction, unlockGateCabinet, type Act5State,
} from '../src/systems/act5Engine';

const floor = EXPANSION_ROOM_BOUNDS['GATE-09'].minY;
const outside = (route: Act5State['route'] = 'SEAL_BOTH'): Act5State => ({
  ...createInitialAct5State(), route, shenOutcome: route === 'SEAL_CHEN' ? 'waiting' : 'absent',
});
const observe = (position: ExpansionPoint) => ({ playerPos: position, playerForward: [0, 0, -1] as const, isSprinting: false, flashlightMode: 'off' as const });
const feet = (point: ExpansionPoint): [number, number, number] => [...point];

function entryCamera(x: number, z: number, yaw: number, pitch = 0) {
  const camera = new THREE.PerspectiveCamera(68, 16/9, .06, 65);
  camera.position.set(x, floor + 1.65, z); camera.rotation.set(pitch, yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
  return camera;
}

// Incident RGB on a receiver, with Three's spotlight penumbra and distance cutoff.
function beaconIrradiance(light: THREE.SpotLight, point: THREE.Vector3, normal: THREE.Vector3) {
  const source=light.getWorldPosition(new THREE.Vector3()), ray=point.clone().sub(source);
  const distance=ray.length(), axis=light.target.getWorldPosition(new THREE.Vector3()).sub(source).normalize();
  ray.normalize();
  const cone=THREE.MathUtils.smoothstep(ray.dot(axis),Math.cos(light.angle),Math.cos(light.angle*(1-light.penumbra)));
  const falloff=Math.max(0,1-(distance/light.distance)**4)**2 / distance**light.decay;
  return light.color.clone().multiplyScalar(light.intensity*cone*falloff*Math.max(0,-normal.dot(ray)));
}

function finiteTransforms(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  root.traverse(o => expect(o.matrixWorld.elements.every(Number.isFinite), o.name).toBe(true));
}
function clear(boxes: ColliderBox[], x: number, z: number) {
  // Same circle/AABB separation and 35 cm radius as FpsController.
  return boxes.every(b => {
    if (!b.active) return true;
    const dx = Math.max(b.minX - x, 0, x - b.maxX), dz = Math.max(b.minZ - z, 0, z - b.maxZ);
    return dx * dx + dz * dz >= .35 ** 2 - 1e-10;
  });
}
function reachableFromSill(boxes: ColliderBox[]) {
  const width = 221, rows = 201, seen = new Uint8Array(width * rows), open = new Uint8Array(seen.length);
  const x = (i: number) => 19 + (i % width) / 10, z = (i: number) => -10 + Math.floor(i / width) / 10;
  for (let i = 0; i < open.length; i++) {
    const px = x(i), pz = z(i);
    open[i] = Number((px < 35 || (pz >= -4.5 && pz < 2.5 && px < 41)) && clear(boxes, px, pz));
  }
  const start = 100 * width + 1, queue = [start]; seen[start] = 1;
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    for (const next of [i - 1, i + 1, i - width, i + width]) {
      if (!open[next] || seen[next] || Math.abs(x(i) - x(next)) > .11) continue;
      if (!clear(boxes, (x(i) + x(next)) / 2, (z(i) + z(next)) / 2)) continue;
      seen[next] = 1; queue.push(next);
    }
  }
  return (px: number, pz: number) => {
    if (!clear(boxes, px, pz)) return false;
    const ix = Math.round((px - 19) * 10), iz = Math.round((pz + 10) * 10);
    for (let a = ix - 1; a <= ix + 1; a++) for (let b = iz - 1; b <= iz + 1; b++) {
      if (a < 0 || a >= width || b < 0 || b >= rows) continue;
      const i = b * width + a;
      if (seen[i] && Math.hypot(x(i) - px, z(i) - pz) < .16 && clear(boxes, (x(i) + px) / 2, (z(i) + pz) / 2)) return true;
    }
    return false;
  };
}

describe('standalone Act 5 exterior', () => {
  const scene = new THREE.Scene(), bunkerLight = new THREE.PointLight(0xffffff, 1.3);
  const fog = new THREE.FogExp2(0x101010, .03), background = new THREE.Color(0x121213);
  let world: Act5World, hiddenAtMount: boolean;
  const node = (name: string) => {
    const o = world.root.getObjectByName(name);
    if (!o) throw new Error('Missing world object ' + name);
    return o;
  };
  const light = (name: string) => node(name) as THREE.PointLight;
  const rain = () => (node('Wind-driven courtyard rain') as THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>).material;
  const ids = () => world.interactables.map(o => (o.userData.interactable as Act5InteractableDef).id);
  const tick = (state: Act5State, dt = 1 / 60, time = 1) => world.update(state, feet(state.playerPos), dt, time);
  beforeAll(() => {
    scene.add(bunkerLight); scene.background = background; scene.fog = fog;
    vi.stubGlobal('document', { createElement: () => createCanvas(1, 1) });
    try { world = buildAct5World(scene); hiddenAtMount = !world.root.visible; }
    finally { vi.unstubAllGlobals(); }
  });
  beforeEach(() => {
    world.setVisible(true); tick(createInitialAct5State(), 8, 0);
  });
  afterAll(() => { world.dispose(); bunkerLight.dispose(); });

  it('mounts hidden and isolates every light, mesh, pick and collision on repeated visibility changes', () => {
    expect(hiddenAtMount).toBe(true);
    const boxes = world.colliders, picks = world.interactables, count = boxes.length;
    expect(count).toBeGreaterThan(0);
    for (const visible of [false, true, false, true]) {
      world.setVisible(visible); world.setVisible(visible);
      const seen: THREE.Object3D[] = []; scene.traverseVisible(o => seen.push(o));
      expect(seen.includes(node('Cold overcast sky'))).toBe(visible);
      expect(seen.includes(light('Duty room fluorescent'))).toBe(visible);
      expect(seen.includes(bunkerLight)).toBe(true);
      if (!visible) expect(seen).toEqual([scene, bunkerLight]);
      expect(world.root.parent).toBe(scene); expect(boxes).toHaveLength(count);
      expect(boxes.every(b => b.active === visible)).toBe(true);
      expect(world.interactables).toBe(picks); expect(picks.length > 0).toBe(visible);
    }
    expect(scene.fog).toBe(fog); expect(scene.background).toBe(background); expect(scene.environment).toBeNull();
  });

  it('builds finite metre-scale geometry, valid indices, instance transforms and populated material maps', () => {
    const geometries = new Set<THREE.BufferGeometry>();
    world.root.traverse(o => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) geometries.add(o.geometry);
      if (o instanceof THREE.InstancedMesh) expect(o.instanceMatrix.array.every(Number.isFinite), o.name).toBe(true);
    });
    for (const geo of geometries) {
      const position = geo.getAttribute('position');
      expect(position.count).toBeGreaterThan(0);
      for (const a of [...Object.values(geo.attributes), ...Object.values(geo.morphAttributes).flat()]) {
        expect(a!.array.every(Number.isFinite), geo.name).toBe(true);
      }
      if (geo.index) expect(geo.index.array.every(i => i >= 0 && i < position.count)).toBe(true);
    }
    finiteTransforms(world.root);
    const ground = node('Rain-soaked courtyard') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
    const albedo = ground.material.map as THREE.DataTexture;
    expect(albedo.image.width).toBeGreaterThan(1); expect(ground.material.roughnessMap).toBe(ground.material.bumpMap);
    const forestry = node('清源林场管理处').children.find(o => o instanceof THREE.Mesh && o.material.map?.name === 'GATE-09/enamel') as THREE.Mesh;
    expect((forestry.material as THREE.MeshStandardMaterial).map!.offset.y).toBeCloseTo(1 / 3);
  });

  it('joins the exact EXIT-00 sill, fourteen risers, top landing and flush tin threshold', () => {
    expect(world.getGroundHeight(W.exit_sill.position[0], 0)).toBe(0);
    const treads = world.root.getObjectsByProperty('name', 'Concrete tread');
    expect(treads).toHaveLength(14);
    for (let i = 0; i <= 60; i++) expect(world.getGroundHeight(19.8 + 3 * i / 60, 0)).toBeCloseTo(floor * i / 60, 9);
    treads.forEach((t, i) => {
      const box = new THREE.Box3().setFromObject(t);
      expect(box.max.x).toBeCloseTo(19.8 + 3 * (i + 1) / 14, 6);
      expect(box.max.y).toBeCloseTo(.13 * (i + 1), 6);
    });
    for (const [x, z] of [[19.2, -6], [22.8, 0], [23.22, -1.98], [26.8, -2.7], [34.99, -1], [35, -1], [40.99, 2.4]]) {
      expect(world.getGroundHeight(x, z)).toBe(floor);
    }
    const ray = new THREE.Raycaster(new THREE.Vector3(20.4, 5, 0), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(node('Rain-soaked courtyard'))).toHaveLength(0);
    expect(ray.intersectObjects(treads).length).toBeGreaterThan(0);
    for (const [x, z] of [[25.14, 0], [23.2, -1.98], [30, -5]]) {
      ray.ray.origin.set(x, 5, z);
      expect(ray.intersectObject(node('Rain-soaked courtyard'))[0].point.y).toBeCloseTo(floor, 6);
    }
  });

  it('classifies the material underfoot and the physical height of stealth cover', () => {
    expect(world.getOutdoorSurface(20.15, 0)).toBe('concrete');
    expect(world.getOutdoorSurface(24.85, -.45)).toBe('concrete');
    expect(world.getOutdoorSurface(23.1, 4.3)).toBe('gravel');
    expect(world.getOutdoorSurface(32.25, 4.8)).toBe('mud');
    expect(world.getOutdoorSurface(32.755, 6.5)).toBe('mud');
    expect(world.getOutdoorSurface(34.99, -1)).toBe('gravel');
    expect(world.getOutdoorSurface(35, -1)).toBe('tin');
    expect(world.getOutdoorSurface(38, 1.5)).toBe('tin');
    for (const id of ['fuel_drums', 'drainage_ditch', 'pine_shadow'] as const) {
      const [x, , z] = W[id].position;
      expect(world.isInOutdoorCover(x, z, true)).toBe(true);
      expect(world.isInOutdoorCover(x, z, false)).toBe(id === 'pine_shadow');
    }
    expect(world.isInOutdoorCover(38, -1, false)).toBe(true);
    expect(world.isInOutdoorCover(35, .6, true)).toBe(false);
    expect(world.isInOutdoorCover(32.25, 4.8, true)).toBe(false);
  });

  it('has a continuous player-width route from the sill to every SUR-08 and GATE-09 waypoint', () => {
    const reaches = reachableFromSill(world.colliders);
    for (const [id, site] of Object.entries(W)) {
      if (site.roomId === 'SUR-08' || site.roomId === 'GATE-09') expect(reaches(site.position[0], site.position[2]), id).toBe(true);
    }
    for (const [x, z] of [[22.8, 0], [23.22, -1.98], [35, -1]]) expect(reaches(x, z)).toBe(true);
    for (let z = -1.8; z <= -.2; z += .05) {
      expect(world.colliders.some(b => b.active && b.minX < 35 && b.maxX > 35 && b.minZ < z && b.maxZ > z)).toBe(false);
    }
    for (let x = 34; x <= 36; x += .05) for (const z of [-1.44, -1, -.56]) expect(clear(world.colliders, x, z)).toBe(true);
    for (const b of world.colliders) {
      expect([b.minX, b.minZ, b.maxX, b.maxZ].every(Number.isFinite)).toBe(true);
      expect(b.minX).toBeLessThan(b.maxX); expect(b.minZ).toBeLessThan(b.maxZ);
    }
  });

  it('offers ray-pickable physical props at their engine action anchors and a clear west sightline', () => {
    tick(outside('SEAL_CHEN'));
    const marks: Record<string, [string, number, number, number]> = {
      act5_fuel_drums: ['fuel_drums', 28.57, 2.35, 4.20], act5_yard_breaker: ['yard_breaker', 27.25, 2.75, 6.46],
      act5_barrier: ['road_barrier', 34.90, 2.79, 8.45], act5_ridge_signal: ['ridge_signal', 32.07, 2.76, -8.60],
      act5_gate_junction: ['gate_junction', 34.92, 2.83, -3.65], act5_gate_phone: ['gate_phone', 36.9, 2.81, -4.02],
      act5_gate_cabinet: ['gate_cabinet', 40.50, 3.18, .31], act5_shen_rain: ['shaft_awning', 25.48, 3.04, -1.31],
    };
    expect(new Set(ids())).toEqual(new Set(Object.keys(marks)));
    world.root.updateMatrixWorld(true);
    for (const target of world.interactables) {
      const def = target.userData.interactable as Act5InteractableDef, mark = marks[def.id];
      const site = W[def.waypoint].position, eye = new THREE.Vector3(site[0], floor + 1.65, site[2]);
      const aim = target.name === 'Stairwell bell pull' ? node('Worn wooden bell grip').getWorldPosition(new THREE.Vector3())
        : new THREE.Vector3(mark[1], mark[2], mark[3]);
      const direction = aim.sub(eye).normalize();
      expect(def.waypoint).toBe(mark[0]); expect(def.roomId).toBe(W[def.waypoint].roomId); expect(def.label).toBeTruthy();
      expect(new THREE.Raycaster(eye, direction, 0, 2.8).intersectObject(target, true).length, def.id).toBeGreaterThan(0);
    }
    const look = new THREE.Raycaster(new THREE.Vector3(36.5, floor + 1.52, .62), new THREE.Vector3(-1, 0, 0), 0, 2);
    const sight = look.intersectObject(node('GATE-09 · 山口值班亭'), true);
    expect(sight.some(h => h.object.name === 'Rain-streaked glass')).toBe(true);
    expect(sight.some(h => h.object.name === 'Oxidised west siding')).toBe(false);
    const exteriorEye = new THREE.Vector3(34.43, floor + 1.65, -3.65);
    const throughWall = new THREE.Raycaster(exteriorEye, new THREE.Vector3(36.9, 2.81, -4.02).sub(exteriorEye).normalize(), 0, 2.8);
    expect(throughWall.intersectObject(node('Hand generator case')).length).toBeGreaterThan(0);
    expect(throughWall.intersectObject(node('act5_gate_phone'), true)).toHaveLength(0);
  });

  it('updates a ground-locked patrol and its beam between beats while the parked van sweeps its lamps and wipers', () => {
    const van = node('SUR-08 pickup van'), driver = node('SUR-08 raincoat driver');
    expect(van.position.toArray()).toEqual(W.driver_van.position); expect(driver.visible).toBe(false);
    const driverStart = outside(), sample = observe(W.driver_van.position);
    let s = stepAct5Stealth(driverStart, sample, 3.125); tick(s, .125, 3.125);
    const initialWiper = node('Wiper spindle').rotation.z, start = driver.position.clone();
    expect(driver.visible).toBe(true);
    expect(van.worldToLocal(start.clone()).x).toBeGreaterThan(1.25);
    s = stepAct5Stealth(s, sample, .07); tick(s, .07, 3.195);
    expect(s.vanPatrol.remainderSec).toBeGreaterThan(0); expect(driver.position.distanceTo(start)).toBeGreaterThan(0);
    expect(driver.position.distanceTo(start)).toBeLessThan(.10); expect(driver.position.y).toBe(floor);
    expect(node('Wiper spindle').rotation.z).not.toBe(initialWiper);
    for (const [name, yaw] of [['Dipped beam axis', getVanPatrolPose(s).headlightYaw - .018], ['Searchlight aim', getVanPatrolPose(s).beamYaw]] as const) {
      const axis = node(name), dir = axis.getWorldDirection(new THREE.Vector3());
      expect(Math.cos(Math.atan2(dir.x, dir.z) - yaw)).toBeCloseTo(1, 6);
      expect(dir.y).toBeLessThan(0);
      const lamp = axis.children.find(child => child instanceof THREE.SpotLight) as THREE.SpotLight;
      const source = lamp.getWorldPosition(new THREE.Vector3());
      expect(source.distanceTo(axis.getWorldPosition(new THREE.Vector3()))).toBeLessThan(.001);
      const actualRay = lamp.target.getWorldPosition(new THREE.Vector3()).sub(source).normalize();
      expect(actualRay.dot(dir)).toBeCloseTo(1, 6);
    }
    const localEye = new THREE.Vector3(1.71, 1.52, 0), center = new THREE.Vector3(0, 1.52, 0);
    van.localToWorld(localEye); van.localToWorld(center);
    expect(new THREE.Raycaster(localEye, center.sub(localEye).normalize(), 0, 1.71).intersectObject(van, true)).toHaveLength(0);
    for (const lamp of ['Halogen left', 'Halogen right']) {
      const spot = node(lamp) as THREE.SpotLight;
      expect(spot.intensity).toBeGreaterThan(230); expect(spot.distance).toBeGreaterThan(20);
      const origin = spot.getWorldPosition(new THREE.Vector3());
      const direction = spot.target.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
      const groundHit = origin.addScaledVector(direction, (floor-origin.y)/direction.y);
      expect(groundHit.x).toBeGreaterThan(19); expect(groundHit.x).toBeLessThan(35);
      expect(Math.abs(groundHit.z)).toBeLessThan(10);
      const beam = node(lamp + ' rain mist') as THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
      expect(beam.visible).toBe(true); expect(beam.material.blending).toBe(THREE.AdditiveBlending);
      expect(beam.material.uniforms.gain.value).toBeGreaterThan(.4);
    }
    for (let tickIndex=0; tickIndex<120; tickIndex++) {
      const patrol = {...driverStart, vanPatrol:{...driverStart.vanPatrol, loopTick:tickIndex}};
      tick(patrol, .25, tickIndex*.25);
      const local = van.worldToLocal(driver.position.clone());
      expect(local.x > 1.2 || Math.abs(local.z) > 2.5, 'patrol tick ' + tickIndex).toBe(true);
      const mark = new THREE.Vector3(...getVanPatrolPose(patrol).position);
      if (mark.distanceTo(van.position) > 5) expect(driver.position.distanceTo(mark)).toBeLessThan(.001);
    }
    tick({ ...s, ending: 'act5_full_reckoning' }); expect(driver.visible).toBe(false);
  });

  it('feathers the waterline into gravel and preserves both the clear coat and the reflected sky', () => {
    const pools = world.root.getObjectsByProperty('name','Standing water in wheel rut') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>[];
    expect(pools.length).toBeGreaterThan(4);
    for (const pool of pools) {
      expect(pool.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
      expect(pool.material).toMatchObject({transparent:true,depthWrite:false});
      expect(pool.material.roughness).toBeCloseTo(.11,2);
      expect(pool.material.clearcoat).toBeGreaterThan(.6);
      expect(pool.material.clearcoatRoughness).toBeLessThan(.18);
      expect(pool.material.opacity).toBeGreaterThan(.65);
      expect(pool.material.opacity).toBeLessThan(.85);
      expect(pool.material.envMap?.mapping).toBe(THREE.EquirectangularReflectionMapping);
    }
    const mask = pools[0].material.alphaMap as THREE.CanvasTexture;
    expect(mask.isCanvasTexture).toBe(true);
    const canvas = mask.image as HTMLCanvasElement, size = canvas.width;
    const pixels = canvas.getContext('2d')!.getImageData(0,0,size,size).data;
    const green = (x:number,y:number) => pixels[4*(y*size+x)+1];
    expect(green(size/2,size/2)).toBe(255);
    for (let i=0; i<size; i++) expect(green(i,0)+green(0,i)+green(i,size-1)+green(size-1,i)).toBe(0);
    const row = Array.from({length:size},(_,x)=>green(x,size/2));
    expect(row.filter(value=>value>0 && value<255).length).toBeGreaterThan(size*.44);
    expect(row).not.toEqual([...row].reverse());
    // A second band of opacity outside the feather would draw a dark rim.
    for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]) {
      let previous=255, rise=0;
      for (let r=1; r<size/2; r++) {
        const alpha=green(size/2+dx*r,size/2+dy*r);
        rise=Math.max(rise,alpha-previous); previous=alpha;
      }
      expect(rise).toBeLessThanOrEqual(2);
    }
    const gravel=(node('Rain-soaked courtyard') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>).material;
    const aggregate=(gravel.roughnessMap as THREE.DataTexture).image, packed=aggregate.data!;
    let lowest=255;
    for (let i=1;i<packed.length;i+=4) lowest=Math.min(lowest,packed[i]);
    expect(gravel.roughness*lowest/255).toBeGreaterThanOrEqual(.86);
    expect(gravel.clearcoat).toBe(0); expect(gravel.specularIntensity).toBeLessThan(.2);
    expect(pools[0].material.envMapIntensity).toBeGreaterThan(3*gravel.envMapIntensity);
    const eye=entryCamera(25.5,1.8,-1.25,-.05).position, up=new THREE.Vector3(0,1,0);
    const sodium=light('Sodium porch light').getWorldPosition(new THREE.Vector3());
    expect(pools.some(pool=>{
      const reflection=pool.position.clone().sub(eye).normalize().reflect(up);
      return reflection.dot(sodium.clone().sub(pool.position).normalize()) > .995;
    })).toBe(true);
    // At the centre of the headlit rut the substrate must still carry fine gravel relief.
    const yard=EXPANSION_ROOM_BOUNDS['SUR-08'], rut=pools.find(p=>p.position.x===30.85)!;
    const ix=Math.floor((rut.position.x-yard.minX)/(yard.maxX-yard.minX)*aggregate.width);
    const iz=Math.floor((rut.position.z-yard.minZ)/(yard.maxZ-yard.minZ)*aggregate.height);
    const heights: number[]=[];
    for (let z=iz-3;z<=iz+3;z++) for (let x=ix-3;x<=ix+3;x++) heights.push(packed[4*(z*aggregate.width+x)]);
    expect(Math.max(...heights)-Math.min(...heights)).toBeGreaterThan(50);
  });

  it('varies the gravel tone across metre-scale patches in the headlight pool', () => {
    const ground=node('Rain-soaked courtyard') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>;
    const { data, width, height }=(ground.material.map as THREE.DataTexture).image;
    const yard=EXPANSION_ROOM_BOUNDS['SUR-08'];
    const sx=width/(yard.maxX-yard.minX), sz=height/(yard.maxZ-yard.minZ);
    const patches: number[]=[];
    let warmest=0;
    for (let z=0; z<4; z+=.75) for (let x=27; x<32; x+=.75) {
      let sum=0, count=0;
      for (let iz=Math.floor((z-yard.minZ)*sz); iz<(z+.75-yard.minZ)*sz; iz++) {
        for (let ix=Math.floor((x-yard.minX)*sx); ix<(x+.75-yard.minX)*sx; ix++) {
          const i=4*(iz*width+ix);
          sum+=data![i+1]; count++;
          warmest=Math.max(warmest,data![i]-data![i+2]);
        }
      }
      patches.push(sum/count);
    }
    expect(Math.max(...patches)-Math.min(...patches)).toBeGreaterThan(16);
    expect(warmest).toBeLessThan(15);
  });

  it('frames the waiting silhouette and keeps the awning above the entrance camera', () => {
    const state = outside('SEAL_CHEN'), camera = entryCamera(22.96,0,-1.48);
    world.update(state,[22.96,floor,0],.2,1);
    const actor=node('act5_shen_rain'), rim=node('Shen cold dawn rim') as THREE.SpotLight;
    expect(actor.visible).toBe(true); expect(rim.parent).toBe(actor); expect(rim.intensity).toBeGreaterThan(3);
    expect(rim.intensity).toBeLessThan(4);
    expect(node('Soaked coat and shoulders').rotation.y).toBeLessThan(-.1);
    expect(actor.getObjectsByProperty('name','Bent raincoat elbow').some(elbow=>elbow.rotation.x < -.8)).toBe(true);
    expect(rim.color.b).toBeGreaterThan(rim.color.r);
    for (const name of ['Rain face','Shen boot sole']) {
      const projected = node(name).getWorldPosition(new THREE.Vector3()).project(camera);
      expect(Math.abs(projected.x)).toBeLessThan(.85); expect(Math.abs(projected.y)).toBeLessThan(1);
      expect(projected.z).toBeLessThan(1);
    }
    actor.updateWorldMatrix(true,true);
    for (const sole of actor.getObjectsByProperty('name','Shen boot sole') as THREE.Mesh[]) {
      const vertices=sole.geometry.getAttribute('position'), vertex=new THREE.Vector3();
      for (let i=0; i<vertices.count; i++) {
        vertex.fromBufferAttribute(vertices,i).applyMatrix4(sole.matrixWorld).project(camera);
        expect(vertex.y).toBeGreaterThan(-.98);
      }
    }
    const ray = new THREE.Raycaster();
    for (const x of [-.65,0,.65]) {
      ray.setFromCamera(new THREE.Vector2(x,.70), camera);
      expect(ray.intersectObject(node('Dripping corrugated canopy'))).toHaveLength(0);
    }
    tick(outside()); expect(actor.visible).toBe(false); expect(rim.intensity).toBe(0);
  });

  it('plants the waiting boots on feathered contact shadows and keeps their shadows on the gravel during a step', () => {
    tick(outside('SEAL_CHEN'));
    const actor=node('act5_shen_rain'), boots=actor.getObjectsByProperty('name','Shen boot sole');
    const shadows=actor.getObjectsByProperty('name','Shen boot contact shadow') as THREE.Mesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>[];
    expect(boots).toHaveLength(2); expect(shadows).toHaveLength(2);
    const centers=boots.map(b=>actor.worldToLocal(b.getWorldPosition(new THREE.Vector3())));
    expect(Math.abs(centers[1].z-centers[0].z)).toBeGreaterThan(.15);
    const knees=actor.getObjectsByProperty('name','Bent trouser knee').map(k=>actor.worldToLocal(k.getWorldPosition(new THREE.Vector3())));
    expect(knees[0].z).toBeGreaterThan((centers[0].z+centers[1].z)/2+.08);
    for (const stride of [0,.8,-.8]) {
      const frame=sampleAct5Ending('act5_dawn_witness',3.4);
      if (stride) world.applyEndingFrame({...frame,shen:{...frame.shen!,stride}},.1,3.4);
      world.root.updateMatrixWorld(true);
      const elevations=boots.map((boot,i)=>{
        const sole=new THREE.Box3().setFromObject(boot,true), center=sole.getCenter(new THREE.Vector3());
        const shadow=shadows[i], contact=shadow.getWorldPosition(new THREE.Vector3());
        expect(Math.hypot(center.x-contact.x,center.z-contact.z)).toBeLessThan(.012);
        expect(contact.y-world.getGroundHeight(contact.x,contact.z)).toBeCloseTo(.006,4);
        expect(shadow.material).toMatchObject({transparent:true,depthWrite:false});
        const alpha=(shadow.material.alphaMap as THREE.DataTexture).image;
        const row=alpha.width*Math.floor(alpha.height/2);
        expect(alpha.data![4*row+1]).toBeLessThan(2);
        expect(alpha.data![4*(row+alpha.width/2)+1]).toBe(255);
        return sole.min.y-floor;
      });
      expect(Math.min(...elevations)).toBeCloseTo(0,4);
      if (stride) expect(Math.max(...elevations)).toBeGreaterThan(.04);
      else expect(Math.max(...elevations)).toBeCloseTo(0,4);
    }
    tick(outside()); expect(actor.visible).toBe(false);
  });

  it('shapes charcoal ankle boots with a tapered toe and a darker bevelled rubber lip', () => {
    const boots=node('act5_shen_rain').getObjectsByProperty('name','Mud-stained ankle boot');
    expect(boots).toHaveLength(2);
    for (const boot of boots) {
      const part=(name:string)=>boot.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>;
      const sole=part('Shen boot sole'), vamp=part('Creased boot vamp'), ankle=part('Soft ankle upper');
      for (const {material} of [sole,vamp,ankle]) {
        const rgb=material.color.clone().convertLinearToSRGB().toArray();
        expect(Math.max(...rgb)).toBeLessThan(.24);
        expect(Math.max(...rgb)-Math.min(...rgb)).toBeLessThan(.04);
        expect(material.map && material.roughnessMap).toBeTruthy();
        expect(material.specularIntensity).toBeLessThan(.45);
      }
      expect(sole.material.color.g).toBeLessThan(vamp.material.color.g*.65);
      expect(vamp.material.clearcoat).toBeGreaterThan(sole.material.clearcoat);
      const vertices=sole.geometry.getAttribute('position');
      sole.geometry.computeBoundingBox();
      const bounds=sole.geometry.boundingBox!;
      function widthBetween(start:number,end:number) {
        const section=new THREE.Box3(), p=new THREE.Vector3();
        for (let i=0; i<vertices.count; i++) {
          p.fromBufferAttribute(vertices,i);
          const t=(p.z-bounds.min.z)/(bounds.max.z-bounds.min.z);
          if (t>=start && t<=end) section.expandByPoint(p);
        }
        return section.getSize(p).x;
      }
      const ball=widthBetween(.55,.81), toe=widthBetween(.93,1);
      expect(ball).toBeGreaterThan(.09); expect(toe).toBeGreaterThan(.03);
      expect(toe).toBeLessThan(.85*ball);
      expect(bounds.max.y-bounds.min.y).toBeGreaterThan(.016);
      const normals=sole.geometry.getAttribute('normal');
      expect(Array.from({length:normals.count},(_,i)=>Math.abs(normals.getY(i))).some(y=>y>.15 && y<.95)).toBe(true);
    }
  });

  it('cuts the sodium lamp, dims the fluorescent and moves the breaker lever on a real diversion', () => {
    const state = { ...outside(), playerPos: W.yard_breaker.position }, breaker = node('Knife lever pivot');
    tick(state, 2, 1); const tube = node('Duty room fluorescent') as THREE.SpotLight;
    const on = tube.intensity, raised = breaker.rotation.x, fill = light('Duty desk bounced light');
    expect(tube).toBeInstanceOf(THREE.SpotLight); expect(on).toBeGreaterThan(36); expect(fill.intensity).toBeGreaterThan(3);
    const source = tube.getWorldPosition(new THREE.Vector3()), axis = tube.target.getWorldPosition(new THREE.Vector3()).sub(source).normalize();
    expect(axis.y).toBeLessThan(-.94);
    const camera = entryCamera(36.3,-1,-1.2,-.08);
    for (const name of ['Bakelite telephone base','Pressed door 2','Folded desk top']) {
      const pos = node(name).getWorldPosition(new THREE.Vector3());
      expect(pos.distanceTo(source)).toBeLessThan(tube.distance);
      expect(pos.clone().sub(source).normalize().dot(axis)).toBeGreaterThan(Math.cos(tube.angle));
      const ndc = pos.project(camera);
      expect(Math.abs(ndc.x)).toBeLessThan(.95); expect(Math.abs(ndc.y)).toBeLessThan(.85);
    }
    const panels = world.root.getObjectsByProperty('name','East siding') as THREE.Mesh[];
    expect(new Set(panels.map(panel=>panel.geometry.attributes.uv.getX(0))).size).toBeGreaterThan(2);
    const cut = triggerYardDistraction(state); tick(cut, .05, 1);
    expect(light('Sodium porch light').intensity).toBe(0); expect(light('Sodium porch light').visible).toBe(false);
    expect(breaker.rotation.x).toBeGreaterThan(raised); expect(breaker.rotation.x).toBeLessThan(2.47);
    tick(cut, 1, 1); expect(breaker.rotation.x).toBeCloseTo(2.47, 2);
    expect(tube.intensity).toBeGreaterThan(0); expect(tube.intensity).toBeLessThan(.12*on);
    expect(fill.intensity).toBeLessThan(1); expect(tube.color.r).toBeGreaterThan(tube.color.b);
    tick(state, 2, 1); expect(light('Sodium porch light').visible).toBe(true);
  });

  it('suspends both ends of the guardhouse ballast from the ridge', () => {
    const ballast=new THREE.Box3().setFromObject(node('Fluorescent ballast'),true);
    const ridge=new THREE.Box3().setFromObject(node('Rolled ridge cap'),true);
    const rods=world.root.getObjectsByProperty('name','Ballast hanger rod');
    expect(rods).toHaveLength(2);
    for (const rod of rods) {
      const bounds=new THREE.Box3().setFromObject(rod,true);
      expect(bounds.intersectsBox(ballast) && bounds.intersectsBox(ridge)).toBe(true);
      expect(rod.position.z).toBeCloseTo(node('Rolled ridge cap').position.z);
    }
    expect(Math.abs(rods[1].position.x-rods[0].position.x)).toBeGreaterThan(1);
  });

  it('tucks the stool clear of the desk, leaves the rubber runner walkable and sets the notice shadow against the ribs', () => {
    const stool=new THREE.Box3().setFromObject(node('Wooden duty stool'),true);
    const desk=new THREE.Box3().setFromObject(node('Night duty desk'),true);
    const mat=new THREE.Box3().setFromObject(node('Ribbed rubber entry mat'),true);
    const collider=world.colliders.find(b=>b.id==='Duty stool')!;
    expect(collider.active).toBe(true);
    expect([collider.minX,collider.maxX,collider.minZ,collider.maxZ]).toEqual([stool.min.x,stool.max.x,stool.min.z,stool.max.z]);
    expect(stool.min.x-desk.max.x).toBeGreaterThan(.06);
    expect(stool.min.x-desk.max.x).toBeLessThan(.40);
    expect(stool.min.y).toBeCloseTo(floor,2);
    expect(mat.min.x).toBeGreaterThan(35); expect(mat.min.x).toBeLessThan(35.25);
    expect(mat.min.z).toBeGreaterThan(-1.8); expect(mat.max.z).toBeLessThan(-.2);
    expect(mat.max.y-floor).toBeLessThan(.015);
    for (let x=mat.min.x; x<=mat.max.x; x+=.10) {
      for (const z of [-1.44,-1,-.56]) expect(clear(world.colliders,x,z)).toBe(true);
    }
    const swing=world.colliders.find(b=>b.id==='Compartment three swing')!;
    expect(stool.max.z).toBeLessThan(swing.minZ-.35);
    expect(mat.max.x).toBeLessThan(swing.minX-.35);
    expect(clear(world.colliders,40.04,1.25)).toBe(true);
    const notice=node('Weathered line service notice'), shadow=node('Pinned notice shadow') as THREE.Mesh;
    const wall=new THREE.Box3().setFromObject(node('East siding'),true);
    expect(shadow.position.x).toBeGreaterThan(notice.position.x);
    expect(shadow.position.x).toBeLessThan(wall.min.x);
    expect(shadow.position.y).toBeLessThan(notice.position.y);
    expect(shadow.quaternion.angleTo(notice.quaternion)).toBeLessThan(.001);
    expect(shadow.material).toMatchObject({transparent:true,depthWrite:false});
  });

  it('leaves alternating silt heels and wet sole lugs readable against the runner ribs', () => {
    const runner=node('Tracked rubber tread') as THREE.Mesh<THREE.PlaneGeometry,THREE.MeshPhysicalMaterial>;
    const ink=(runner.material.map as THREE.DataTexture).image;
    const relief=(runner.material.roughnessMap as THREE.DataTexture).image;
    const steps=[[.22,-.12],[.84,.11],[1.44,-.09],[2.01,.13],[2.55,-.11],[3.00,.10]];
    const camera=entryCamera(35.6,-1,-Math.PI/2,-.08);
    const {width,height}=runner.geometry.parameters;
    let visible=0;
    const heelTones: number[]=[];
    function sample(along:number,across:number) {
      const x=Math.floor(ink.width*along/3.20), y=Math.floor(ink.height*(.5+across/1.30));
      const i=4*(y*ink.width+x)+1, clean=4*x+1; // Same rib, on the clean border.
      return {tone:ink.data![i]-ink.data![clean], roughnessDrop:(relief.data![clean]-relief.data![i])*runner.material.roughness/255};
    }
    for (const [center,lane] of steps) {
      function patch(from:number,to:number) {
        let tone=0, roughnessDrop=0, count=0;
        for (let u=from; u<to; u+=.005) for (let v=-.030; v<=.030; v+=.005) {
          const pixel=sample(center+u,lane+v);
          tone+=pixel.tone; roughnessDrop+=pixel.roughnessDrop; count++;
        }
        return {tone:tone/count,roughnessDrop:roughnessDrop/count};
      }
      const heel=patch(-.135,-.075), arch=patch(-.054,-.037), ball=patch(.005,.112);
      expect(heel.tone).toBeGreaterThan(26); expect(ball.tone).toBeGreaterThan(17);
      expect(arch.tone).toBeLessThan(5);
      expect(heel.roughnessDrop).toBeGreaterThan(.20); expect(ball.roughnessDrop).toBeGreaterThan(.13);
      heelTones.push(heel.tone);
      const lugs=Array.from({length:23},(_,i)=>sample(center+.005+i*.005,lane+.026).tone>26);
      expect(lugs.slice(1).filter((value,i)=>value!==lugs[i]).length).toBeGreaterThanOrEqual(3);
      const forefoot=runner.localToWorld(new THREE.Vector3(((center+.06)/3.20-.5)*width,lane*height/1.30,0)).project(camera);
      if (Math.abs(forefoot.x)<1 && Math.abs(forefoot.y)<1 && Math.abs(forefoot.z)<1) visible++;
    }
    expect(heelTones.at(-1)!).toBeLessThan(heelTones[0]*.84);
    expect(visible).toBeGreaterThanOrEqual(2);
  });

  it('keeps the full door and its pull outside a 35 cm hinge-side stance in both directions', () => {
    const state = {...outside(), playerPos:W.gate_cabinet.position}, open = unlockGateCabinet(state,GATE_CABINET_CODE);
    const hinge = node('Compartment 3 hinge');
    const margin = world.colliders.find(b=>b.id==='Compartment three swing')!;
    expect(clear(world.colliders,40.04,1.25)).toBe(true);
    const [x,,z] = state.playerPos;
    for (const s of [open,state]) for (let frame=0; frame<75; frame++) {
      tick(s,1/60,frame/60);
      const swept = new THREE.Box3().setFromObject(hinge,true);
      expect(swept.min.x).toBeGreaterThanOrEqual(margin.minX); expect(swept.max.x).toBeLessThanOrEqual(margin.maxX);
      expect(swept.min.z).toBeGreaterThanOrEqual(margin.minZ); expect(swept.max.z).toBeLessThanOrEqual(margin.maxZ);
      const door = {minX:swept.min.x,maxX:swept.max.x,minZ:swept.min.z,maxZ:swept.max.z,active:true};
      expect(clear([door],40.04,1.25)).toBe(true);
      for (let back=0;back<=.70;back+=.07) expect(clear([...world.colliders,door],x-back,z)).toBe(true);
    }
  });

  it('exposes the signed carbon and feature phone in compartment three, then removes the collected phone from picking', () => {
    const locked = { ...outside(), playerPos: W.gate_cabinet.position };
    const stub = node('DOC-GU-STUB'), mobile = node('ITEM-PLAYER-PHONE');
    // The asset contains named shelf mounts; the registered objects are their children.
    const signed = stub.children.find(o => o.name === 'DOC-GU-STUB')!, handset = mobile.children.find(o => o.name === 'ITEM-PLAYER-PHONE')!;
    tick(locked); expect(ids()).not.toContain('DOC-GU-STUB'); expect(handset.visible).toBe(false);
    const open = unlockGateCabinet(locked, GATE_CABINET_CODE); tick(open, .05);
    const hinge = node('Compartment 3 hinge'), first = hinge.rotation.y;
    expect(first).toBeLessThan(0); expect(first).toBeGreaterThan(-1.92);
    tick(open, 2); expect(hinge.rotation.y).toBeCloseTo(-1.92, 4); expect(node('Compartment 2 hinge').rotation.y).toBe(0);
    expect(signed.visible && handset.visible).toBe(true);
    expect(world.interactables).toContain(signed); expect(world.interactables).toContain(handset);
    world.root.updateMatrixWorld(true);
    const eye = new THREE.Vector3(locked.playerPos[0], floor + 1.05, locked.playerPos[2]);
    for (const [prop, aim] of [[signed, node('Signed top copy')], [handset, node('Recessed olive LCD')]]) {
      const direction = aim.getWorldPosition(new THREE.Vector3()).sub(eye).normalize();
      const hit = new THREE.Raycaster(eye, direction, 0, 2.8).intersectObjects(world.interactables, true)[0];
      let owner: THREE.Object3D | null = hit?.object;
      while (owner && !owner.userData.interactable) owner = owner.parent;
      expect(owner, prop.name).toBe(prop);
    }
    const taken = collectPlayerPhone(open); tick(taken);
    expect(handset.visible).toBe(false); expect(world.interactables).not.toContain(handset); expect(world.interactables).toContain(signed);
    world.setVisible(false); world.setVisible(true); expect(ids()).not.toContain('ITEM-PLAYER-PHONE');
    tick(reconnectGateLine({ ...outside(), playerPos: W.gate_junction.position }), .3, .13);
    expect(node('Loose copper end').rotation.z).toBeGreaterThan(2);
    expect(node('Landline receiver').rotation.z).not.toBe(0);
  });

  it('can report from the ridge and reach the barrier using the actual walkable floor on the phone route', () => {
    let state = outside('SEAL_CHEN');
    function visit(mark: ExpansionWaypointId) {
      const [x, , z] = W[mark].position;
      const position: ExpansionPoint = [x, world.getGroundHeight(x, z), z];
      state = stepAct5Stealth(state, observe(position), .25); tick(state);
    }
    visit('shaft_awning'); state = resolveShenRainChoice(state, 'let_pass');
    visit('gate_cabinet'); state = collectPlayerPhone(unlockGateCabinet(state, GATE_CABINET_CODE));
    state = resolveGuPhoneChoice(state, 'hang_up');
    visit('ridge_signal');
    expect(state.playerPos[1]).toBe(floor); expect(W.ridge_signal.position[1]).toBe(2.75);
    state = callAct5Police(state, 'ridge_signal'); expect(state.policeCall).toBe('ridge_signal');
    visit('road_barrier'); state = attemptAct5Escape(state); expect(state.ending).toBe('act5_dawn_witness');
    if (state.ending === 'none') throw new Error('The checkpoint did not resolve an ending');
    world.applyEndingFrame(sampleAct5Ending(state.ending, 6), .016, 6);
    expect(node('Approaching ridge patrol').visible).toBe(true);
  });

  it('lets Shen turn to the player, walk past the culvert and fade, without a departing interaction or a phantom on load', () => {
    const entry = outside('SEAL_CHEN'), shen = node('act5_shen_rain'), face = node('Rain face');
    world.update(entry, [22.8, floor, -.3], .25, .25); const head = face.rotation.y, start = shen.position.clone();
    world.update(entry, [25.8, floor, -.3], .16, .41);
    expect(face.rotation.y).not.toBe(head); expect(shen.visible).toBe(true); expect(ids()).toContain('act5_shen_rain');
    const meet = stepAct5Stealth(entry, observe(W.shaft_awning.position), .125);
    const gone = resolveShenRainChoice(meet, 'let_pass'); expect(gone.shenOutcome).toBe('fled');
    tick(gone, .2, .6); expect(shen.position.distanceTo(start)).toBeGreaterThan(0); expect(shen.position.distanceTo(start)).toBeLessThan(.25);
    expect(shen.visible).toBe(true); expect(ids()).not.toContain('act5_shen_rain');
    tick(gone, 4, 4.6);
    const coat = (node('Waterlogged coat with gathered hem') as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material;
    expect(coat.opacity).toBeGreaterThan(0); expect(coat.opacity).toBeLessThan(1); expect(shen.position.y).toBe(floor);
    tick(gone, 1.2, 5.8); expect(shen.visible).toBe(false);
    tick(outside()); tick(gone, .1, 9); expect(shen.visible).toBe(false);
    tick(entry); expect(shen.position.toArray()).toEqual(start.toArray()); expect(coat.opacity).toBe(1);
  });

  it('pools the rain field, drifts the mist, sways twelve trees and keeps the patrol beacons dark in play', () => {
    const trees = world.root.getObjectsByProperty('name', 'Mountain pine');
    expect(trees).toHaveLength(12);
    expect(trees.filter(t => Math.abs(t.position.z) > 9.5 || t.position.x > 40.5)).toHaveLength(10);
    const crown = trees[0].getObjectByName('Branch whorl 7')!, first = crown.rotation.z;
    const drops = node('Wind-driven courtyard rain') as THREE.LineSegments, geometry = drops.geometry;
    const center = (rain().uniforms.center.value as THREE.Vector2).clone();
    world.update(outside(), [33.5, floor, 6.5], .18, 2.6);
    expect(crown.rotation.z).not.toBe(first);
    expect(geometry.attributes.position.count).toBeGreaterThan(2000); expect(drops.geometry).toBe(geometry);
    expect(rain().uniforms.clock.value).toBe(2.6); expect(rain().uniforms.center.value.x).toBeGreaterThan(center.x);
    expect(rain().uniforms.center.value.x).toBeLessThan(32);
    const mist = node('Drifting mountain mist') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    expect(mist.material.uniforms.clock.value).toBe(2.6); expect(light('Ridge blue beacon').intensity).toBe(0);
    expect(node('Approaching ridge patrol').visible).toBe(false);
  });

  it.each(Object.keys(ACT5_ENDING_DURATIONS) as (keyof typeof ACT5_ENDING_DURATIONS)[])('stages and rewinds %s from its sampled frame', ending => {
    const lights = node('Approaching ridge patrol'), shen = node('act5_shen_rain'), driver = node('SUR-08 raincoat driver');
    const door = node('Sliding van door'); let closedZ = 0;
    for (const seconds of [3.35, 6.1, ACT5_ENDING_DURATIONS[ending], 1.42]) {
      const frame = sampleAct5Ending(ending, seconds);
      world.applyEndingFrame(frame, .016, seconds);
      expect(world.interactables).toHaveLength(0);
      expect(light('Halogen left').intensity).toBeCloseTo(frame.vanHeadlights * 310);
      expect(rain().uniforms.amount.value).toBe(frame.rain);
      expect(shen.visible).toBe(!!frame.shen && frame.shen.opacity > .002);
      expect(driver.visible).toBe(!!frame.driver && frame.driver.opacity > .002);
      if (frame.shen) expect(shen.position.toArray()).toEqual([frame.shen.x, frame.shen.y, frame.shen.z]);
      if (frame.driver) expect(driver.position.toArray()).toEqual([frame.driver.x, frame.driver.y, frame.driver.z]);
      expect(lights.visible).toBe(frame.patrolPosition !== null);
      if (frame.patrolPosition) {
        expect(lights.position.toArray()).toEqual([frame.patrolPosition.x, frame.patrolPosition.y, frame.patrolPosition.z]);
        if (seconds < 6.5) expect(light('Ridge red beacon').intensity + light('Ridge blue beacon').intensity).toBeGreaterThan(0);
      }
      if (frame.patrolAim) {
        const spot = node('Patrol headlights') as THREE.SpotLight;
        expect(spot.target.position.toArray()).toEqual([frame.patrolAim.x, frame.patrolAim.y, frame.patrolAim.z]);
        expect(spot.intensity).toBeCloseTo(frame.patrolHeadlights * 70);
      }
      if (ending === 'act5_hushed_disappearance' && seconds === 6.1) {
        closedZ = door.position.z;
        world.root.updateMatrixWorld(true);
        const { camera } = frame, forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(camera.pitch, camera.yaw, camera.roll, 'YXZ'));
        const ray = new THREE.Raycaster(new THREE.Vector3(camera.x, camera.y, camera.z), forward, 0, 2.8);
        expect(ray.intersectObject(door, true).length).toBeGreaterThan(0);
        expect(light('Halogen left').intensity).toBe(0);
      }
      tick({ ...outside(), ending });
      expect(rain().uniforms.amount.value).toBe(frame.rain);
    }
    if (ending === 'act5_hushed_disappearance') expect(Math.abs(closedZ - door.position.z)).toBeGreaterThan(1);
    finiteTransforms(world.root); tick(outside()); expect(lights.visible).toBe(false);
    expect(ids()).toContain('act5_barrier'); expect(driver.visible).toBe(true);
  });

  it.each(Object.keys(ACT5_ENDING_DURATIONS) as (keyof typeof ACT5_ENDING_DURATIONS)[])('keeps pine timber and foliage out of the near view throughout %s', ending => {
    const camera=new THREE.PerspectiveCamera(68,1280/720,.06,3);
    const trees=world.root.getObjectsByProperty('name','Mountain pine'), branches: THREE.Mesh[]=[];
    expect(trees.length).toBeGreaterThan(8);
    for (const tree of trees) tree.traverse(o=>{
      if (o instanceof THREE.Mesh) { o.geometry.computeBoundingBox(); branches.push(o); }
    });
    const clipCube=new THREE.Box3(new THREE.Vector3(-1,-1,-1),new THREE.Vector3(1,1,1));
    const frustum=new THREE.Frustum(), extent=new THREE.Box3(), bounds=new THREE.Box3(), transform=new THREE.Matrix4();
    const end=ACT5_ENDING_DURATIONS[ending];
    for (const seconds of [3.4, ...Array.from({length: Math.ceil(end*5)+1},(_,i)=>Math.min(i/5,end))]) {
      const frame=sampleAct5Ending(ending,seconds), p=frame.camera;
      world.applyEndingFrame(frame,.016,seconds);
      world.root.updateMatrixWorld(true);
      camera.position.set(p.x,p.y,p.z); camera.rotation.set(p.pitch,p.yaw,p.roll,'YXZ');
      camera.fov=frame.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(transform.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      extent.copy(clipCube).applyMatrix4(transform.invert());
      const clipped=branches.find(mesh=>{
        bounds.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
        return bounds.distanceToPoint(camera.position)<2.20 || (extent.intersectsBox(bounds) && frustum.intersectsBox(bounds));
      });
      expect(clipped?.name,ending+' at '+seconds+'s').toBeUndefined();
    }
  });

  it('keeps the striped boom in view past the van during the sweep and in the final dossier shot', () => {
    const arm=node('Box section barrier arm') as THREE.Mesh<THREE.BoxGeometry>;
    const paintedEnd=arm.localToWorld(new THREE.Vector3(-.038,.080,arm.geometry.parameters.depth*.475));
    for (const seconds of [3.4,ACT5_ENDING_DURATIONS.act5_full_reckoning]) {
      const frame=sampleAct5Ending('act5_full_reckoning',seconds), p=frame.camera;
      world.applyEndingFrame(frame,.016,seconds); world.root.updateMatrixWorld(true);
      const camera=new THREE.PerspectiveCamera(frame.fov,16/9,.06,65);
      camera.position.set(p.x,p.y,p.z); camera.rotation.set(p.pitch,p.yaw,p.roll,'YXZ'); camera.updateMatrixWorld();
      const ndc=paintedEnd.clone().project(camera);
      expect(Math.max(Math.abs(ndc.x),Math.abs(ndc.y))).toBeLessThan(.92);
      expect(ndc.z).toBeGreaterThan(0); expect(ndc.z).toBeLessThan(1);
      const sight=paintedEnd.clone().sub(camera.position);
      const ray=new THREE.Raycaster(camera.position,sight.clone().normalize(),.06,sight.length());
      expect(ray.intersectObject(node('SUR-08 pickup van'),true)).toHaveLength(0);
    }
  });

  it('alternates measurable red and blue light on the latch bay and wet rut from the 3.4 s camera mark', () => {
    const gate=node('act5_barrier'), brace=node('Diagonal gate brace');
    const post=gate.getObjectsByProperty('name','Oxidised straining post').at(-1)!;
    const arm=node('Box section barrier arm') as THREE.Mesh<THREE.BoxGeometry>;
    const end=arm.geometry.parameters.depth/2;
    function westFace(object: THREE.Object3D, at=object.getWorldPosition(new THREE.Vector3())) {
      const ray=new THREE.Raycaster(at.clone().add(new THREE.Vector3(-.4,0,0)),new THREE.Vector3(1,0,0),0,1);
      const hit=ray.intersectObject(object,false)[0];
      expect(hit,object.name).toBeDefined();
      return {name:object.name,point:hit.point,normal:hit.normal!.transformDirection(object.matrixWorld)};
    }
    const pool=node('Standing water in wheel rut');
    const receivers=[
      westFace(post), westFace(brace),
      westFace(arm,arm.localToWorld(new THREE.Vector3(0,0,end-.54))),
      westFace(node('Diagonal red warning bands'),arm.localToWorld(new THREE.Vector3(0,0,end-.19))),
      {name:pool.name,point:pool.getWorldPosition(new THREE.Vector3()),normal:new THREE.Vector3(0,1,0)},
    ];
    const red=node('Ridge red beacon') as THREE.SpotLight, blue=node('Ridge blue beacon') as THREE.SpotLight;
    expect(red.color.r).toBeGreaterThan(6*red.color.b);
    expect(blue.color.b).toBeGreaterThan(6*blue.color.r);
    for (const seconds of [3.4,3.85]) {
      world.applyEndingFrame(sampleAct5Ending('act5_full_reckoning',seconds),.016,seconds);
      for (const {name,point,normal} of receivers) {
        const r=beaconIrradiance(red,point,normal).r, b=beaconIrradiance(blue,point,normal).b;
        const [leading,trailing]=seconds===3.4 ? [r,b] : [b,r];
        const label=name+' at '+seconds+' s';
        expect(leading,label).toBeGreaterThan(.045);
        expect(trailing,label).toBeGreaterThan(.006);
        expect(leading,label).toBeGreaterThan(2*trailing);
      }
    }
  });

  it('separates crimson on the striped face from blue on the wet upper rail in the sweep and dawn hold', () => {
    const bands = node('Diagonal red warning bands');
    const rail = node('act5_barrier').getObjectsByProperty('name', 'Tension rail').at(-1)!;
    const red = node('Ridge red beacon') as THREE.SpotLight, blue = node('Ridge blue beacon') as THREE.SpotLight;
    const onSurface = (object: THREE.Object3D, from: THREE.Vector3, toward: THREE.Vector3) => {
      const hit = new THREE.Raycaster(from, toward, 0, 2).intersectObject(object)[0];
      expect(hit, object.name).toBeDefined();
      const normal = hit.normal!.transformDirection(object.matrixWorld);
      return beaconIrradiance(red, hit.point, normal).add(beaconIrradiance(blue, hit.point, normal));
    };
    for (const seconds of [3.4, ACT5_ENDING_DURATIONS.act5_full_reckoning]) {
      world.applyEndingFrame(sampleAct5Ending('act5_full_reckoning', seconds), .016, seconds);
      world.root.updateMatrixWorld(true);
      // The approach sees past the bumper to the last stripe. The close shot reveals the left bay.
      const stripeZ = seconds === 3.4 ? 9.46 : 6.32;
      const stripe = onSurface(bands, new THREE.Vector3(34.5, floor + 1.05, stripeZ), new THREE.Vector3(1, 0, 0));
      const steel = onSurface(rail, new THREE.Vector3(35, floor + 2, 9.4), new THREE.Vector3(0, -1, 0));
      expect(stripe.r).toBeGreaterThan(.09);
      expect(stripe.r).toBeGreaterThan(4 * Math.max(stripe.g, stripe.b));
      expect(steel.b).toBeGreaterThan(.012);
      expect(steel.b).toBeGreaterThan(4 * Math.max(steel.r, steel.g));
    }
  });

  it('catches a cool patrol reflection in the wet rut below the witness pines after the siren', () => {
    const pine=new THREE.Vector3(...W.pine_shadow.position);
    const pools=world.root.getObjectsByProperty('name','Standing water in wheel rut');
    const rut=pools.reduce((a,b)=>a.position.distanceToSquared(pine)<b.position.distanceToSquared(pine) ? a : b);
    const point=rut.getWorldPosition(new THREE.Vector3()), up=new THREE.Vector3(0,1,0);
    const blue=node('Ridge blue beacon') as THREE.SpotLight, red=node('Ridge red beacon') as THREE.SpotLight;
    const witness=(seconds:number)=>world.applyEndingFrame(sampleAct5Ending('act5_dawn_witness',seconds),.016,seconds);
    witness(3.4); expect(beaconIrradiance(blue,point,up).b).toBe(0);
    for (const seconds of [6.05,ACT5_ENDING_DURATIONS.act5_dawn_witness]) {
      witness(seconds);
      const cool=beaconIrradiance(blue,point,up).b;
      expect(cool).toBeGreaterThan(.15); expect(cool).toBeLessThan(1);
      expect(beaconIrradiance(red,point,up).r).toBeLessThan(.25*cool);
    }
  });

  it.each(['act5_full_reckoning','act5_dawn_witness'] as const)('opens the horizon and brings patrol light across the wet scenery in %s', ending => {
    const sky=node('Cold overcast sky') as THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
    const ridge=node('Far mountain ridgeline') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshBasicMaterial>;
    const fill=node('Mountain skylight') as THREE.HemisphereLight;
    const beam=node('Ridge red beacon') as THREE.SpotLight;
    const night=ridge.material.color.clone(), initialFill=fill.intensity;
    const end=ACT5_ENDING_DURATIONS[ending];
    world.applyEndingFrame(sampleAct5Ending(ending,3.4),.016,3.4);
    expect(sky.material.uniforms.dawn.value).toBeGreaterThan(0);
    world.applyEndingFrame(sampleAct5Ending(ending,5.35),.016,5.35);
    const rising=sky.material.uniforms.dawn.value, aim=beam.target.position.clone();
    expect(rising).toBeGreaterThan(0); expect(rising).toBeLessThan(1);
    world.applyEndingFrame(sampleAct5Ending(ending,end),.016,end);
    expect(sky.material.uniforms.dawn.value).toBeCloseTo(1);
    expect(fill.intensity).toBeGreaterThan(initialFill*3);
    expect(ridge.material.color.b).toBeGreaterThan(night.b*5);
    expect(beam.target.position.distanceTo(aim)).toBeGreaterThan(.25);
    const subject=ending==='act5_full_reckoning' ? W.road_barrier.position : W.pine_shadow.position;
    expect(beam.target.position.distanceTo(new THREE.Vector3(...subject))).toBeLessThan(3.5);
    expect(beam.getWorldPosition(new THREE.Vector3()).distanceTo(beam.target.position)).toBeLessThan(beam.distance);
    tick(outside());
    expect(ridge.material.color).toEqual(night);
    expect(fill.intensity).toBe(initialFill);
  });

  it('keeps the patrol lights moving behind the dossier and stops when the screen closes', () => {
    const screen = { isConnected: true }, reduced = { matches: true };
    let redraw: FrameRequestCallback;
    const request = vi.fn((callback: FrameRequestCallback) => { redraw = callback; return 1; });
    const render = vi.fn(), cancel = vi.fn();
    const renderer = { getRenderTarget: () => null, domElement: { parentElement:
      { querySelector: (selector: string) => selector === '.ending-screen' ? screen : null } }, render } as unknown as THREE.WebGLRenderer;
    const sky = node('Cold overcast sky') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const camera = new THREE.PerspectiveCamera(), sweep = node('Patrol headlights') as THREE.SpotLight;
    const frame = sampleAct5Ending('act5_full_reckoning', ACT5_ENDING_DURATIONS.act5_full_reckoning);
    vi.stubGlobal('window', { matchMedia: () => reduced }); vi.stubGlobal('document', { hidden: false });
    vi.stubGlobal('requestAnimationFrame', request); vi.stubGlobal('cancelAnimationFrame', cancel);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    try {
      world.applyEndingFrame(frame, .016, frame.seconds);
      const drawSky = () => sky.onAfterRender(renderer, scene, camera, sky.geometry, sky.material, world.root);
      drawSky(); expect(request).not.toHaveBeenCalled();
      reduced.matches = false; drawSky(); drawSky(); expect(request).toHaveBeenCalledTimes(1);
      redraw!(1536);
      expect(render).toHaveBeenCalledWith(scene, camera);
      expect(light('Ridge red beacon').intensity).toBeGreaterThan(light('Ridge blue beacon').intensity);
      const aim = sweep.target.position.x;
      redraw!(1982);
      expect(light('Ridge blue beacon').intensity).toBeGreaterThan(light('Ridge red beacon').intensity);
      expect(sweep.target.position.x).not.toBeCloseTo(aim);
      screen.isConnected = false; redraw!(2100);
      expect(cancel).toHaveBeenCalledTimes(1); expect(render).toHaveBeenCalledTimes(2);
    } finally {
      tick(outside()); clock.mockRestore(); vi.unstubAllGlobals();
    }
  });

  it('disposes every owned geometry, material, texture, instance buffer and light shadow once, even while hidden', () => {
    const other = buildAct5World(scene), releases = new Map<THREE.EventDispatcher<{ dispose: object }>, number>();
    other.root.traverse(o => {
      if (o instanceof THREE.InstancedMesh) releases.set(o, 0);
      if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return;
      releases.set(o.geometry, 0);
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        releases.set(m, 0);
        for (const v of Object.values(m)) if (v instanceof THREE.Texture) releases.set(v, 0);
        if (m instanceof THREE.ShaderMaterial) for (const u of Object.values(m.uniforms)) if (u.value instanceof THREE.Texture) releases.set(u.value, 0);
      }
    });
    let shadows = 0, freed = 0;
    other.root.traverse(o => {
      if (o instanceof THREE.PointLight || o instanceof THREE.SpotLight || o instanceof THREE.DirectionalLight) {
        shadows++; const release = o.shadow.dispose.bind(o.shadow);
        o.shadow.dispose = () => { freed++; release(); };
      }
    });
    for (const owned of releases.keys()) owned.addEventListener('dispose', () => releases.set(owned, releases.get(owned)! + 1));
    const live = light('Duty room fluorescent'); other.setVisible(false); other.dispose(); other.dispose();
    expect([...releases.values()].every(n => n === 1)).toBe(true); expect(freed).toBe(shadows); expect(freed).toBeGreaterThan(0);
    other.setVisible(true); other.update(outside(), [23, floor, 0], .016, 1); other.applyEndingFrame(sampleAct5Ending('act5_dawn_witness', 2), .016, 2);
    expect(other.root.parent).toBeNull(); expect(other.interactables).toHaveLength(0); expect(other.colliders).toHaveLength(0);
    expect(world.root.parent).toBe(scene); expect(live.intensity).toBeGreaterThan(0);
  });
});
