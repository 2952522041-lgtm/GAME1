import * as THREE from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  EXPANSION_DOCUMENTS, EXPANSION_ITEMS, EXPANSION_ROOM_BOUNDS, EXPANSION_WAYPOINTS as W,
  type ExpansionPoint, type ExpansionWaypointId,
} from '../data/expansionData';
import { getAct5Cover, getVanPatrolPose, type Act5State } from '../systems/act5Engine';
import type { InteractableDef } from '../types';
import { ACT5_ENDING_DURATIONS, samplePatrolBeacons, type Act5EndingFrame } from './act5Choreography';
import { EXIT_STAIRS } from './endingChoreography';
import { buildDutyStool, buildGuardhouseCabinet, buildMountainPine, buildPickupVan, buildSurfaceDriver, buildYardBreakerBox } from './expansionAssets';
import { buildFeaturePhoneProp, buildGuStubLedgerProp, ExpansionGroup, expansionGeometry } from './expansionProps';
import { createExpansionFinish, createGateSignageTexture } from './expansionTextures';
import { createConcreteFloorPBR, createConcretePBR, createWoodDeskPBR, seededRandom } from './textures';
import type { ColliderBox } from './worldBuilder';

export interface Act5InteractableDef extends Omit<InteractableDef, 'roomId'> {
  roomId: 'SUR-08' | 'GATE-09';
  waypoint: ExpansionWaypointId;
}

export interface Act5World {
  root: THREE.Group;
  colliders: ColliderBox[];
  interactables: THREE.Object3D[];
  setVisible(visible: boolean): void;
  getGroundHeight(x: number, z: number): number;
  getOutdoorSurface(x: number, z: number): 'concrete' | 'gravel' | 'mud' | 'tin';
  isInOutdoorCover(x: number, z: number, isCrouching: boolean): boolean;
  update(act5: Act5State, playerPos: ExpansionPoint, dt: number, nowSec: number): void;
  applyEndingFrame(frame: Act5EndingFrame, dt: number, nowSec: number): void;
  dispose(): void;
}

const { box, group, mesh, oval, rod, wire, plaque, imprint, rounded, extrude } = expansionGeometry;
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
const yard = EXPANSION_ROOM_BOUNDS['SUR-08'], gate = EXPANSION_ROOM_BOUNDS['GATE-09'];
const deck = gate.minY, halfPi = Math.PI / 2, tau = 2 * Math.PI;
const stairFoot = 19.8, stairHead = 22.8, stairSide = 1.38, landingEnd = 25.12;
const doorNorth = -1.8, doorSouth = -.2, windowX = 35.94;
const meeting: ExpansionPoint = [25.66, deck, -1.31];
const porchSocket = new THREE.Vector3(34.57, deck + 2.71, -.34);
type XYZ = [number, number, number];
type Solid = (id: string, minX: number, maxX: number, minZ: number, maxZ: number) => void;
type Register = (object: THREE.Object3D, id: string, kind: InteractableDef['kind'], waypoint: ExpansionWaypointId,
  label?: string, targetId?: string) => void;

function inGate(x: number, z: number) {
  return x >= gate.minX && x < gate.maxX && z >= gate.minZ && z < gate.maxZ;
}

function getGroundHeight(x: number, z: number) {
  if (x < yard.minX) return 0;
  if (Math.abs(z) <= stairSide && x < stairHead) return deck * clamp((x - stairFoot) / (stairHead - stairFoot), 0, 1);
  return deck;
}

// The two tyre grooves, churned soil and footstep query sample the same metre-space field.
const pools = [
  { x: W.yard_puddle.position[0], z: W.yard_puddle.position[2], rx: .92, rz: .48 },
  { x: 25.78, z: 1.05, rx: .86, rz: .31 }, { x: 28.24, z: -2.10, rx: 1.07, rz: .23 },
  { x: 29.32, z: .96, rx: .42, rz: .62 }, { x: 24.25, z: 6.85, rx: .62, rz: .36 },
  { x: 30.85, z: 2.38, rx: 1.24, rz: .41 },
];
function rutDistance(x: number, z: number) {
  const center = W.driver_van.position[0] - .215 * (z - W.driver_van.position[2]) - .11 * Math.max(0, 4.7 - z) ** 2;
  return Math.abs(Math.abs(x - center) - .745);
}
function siltRadiusSquared(x: number, z: number) {
  const rut = Math.max(rutDistance(x,z)/.18, 1 + (-4.6-z)/.32);
  const churn = Math.max(Math.abs(z+2.7)/.43, Math.abs(x-26.8)/1.6);
  let nearest = Math.min(rut*rut, churn*churn);
  for (const p of pools) {
    const dx=(x-p.x)/(p.rx+.28), dz=(z-p.z)/(p.rz+.21);
    nearest = Math.min(nearest, dx*dx + dz*dz);
  }
  return nearest;
}
function getOutdoorSurface(x: number, z: number): ReturnType<Act5World['getOutdoorSurface']> {
  if (inGate(x, z)) return 'tin';
  if (x < yard.minX || (x <= landingEnd && Math.abs(z) <= stairSide) || Math.abs(z) >= 9.62) return 'concrete';
  return siltRadiusSquared(x,z) < 1 ? 'mud' : 'gravel';
}
function isInOutdoorCover(x: number, z: number, crouching: boolean) {
  if (inGate(x, z)) return z < doorSouth || x > windowX;
  const cover = getAct5Cover([x, getGroundHeight(x, z), z]);
  return cover === 'pine_shadow' || (crouching && cover !== null);
}

function yardStock() {
  const concrete = createConcretePBR(), tread = createConcreteFloorPBR(), timber = createWoodDeskPBR();
  concrete.color.setHex(0x9ca5a1); concrete.roughness = .72;
  tread.color.setHex(0x88948e); tread.roughness = .48;
  timber.color.setHex(0x81715b); timber.roughness = .54;
  return {
    concrete, tread, timber,
    iron: createExpansionFinish('paint', 0x655b4e, .66), sheet: createExpansionFinish('paint', 0x727b75, .81),
    zinc: createExpansionFinish('alloy', 0x949992, .74), dark: createExpansionFinish('rubber', 0x363c3b, .38),
  };
}
type Stock = ReturnType<typeof yardStock>;

function dataMap(name: string, pixels: Uint8Array, w: number, h: number, color = false) {
  const t = new THREE.DataTexture(pixels, w, h);
  t.name = name; t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

function puddleShore() {
  const size = 128, pixels = new Uint8Array(size * size * 4);
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 4) {
    const u = (x + .5) * 2 / size - 1, v = (y + .5) * 2 / size - 1, a = Math.atan2(v, u);
    const shore = .83 + .056 * Math.sin(3*a) + .037 * Math.cos(5*a + .7) + .032 * Math.sin(9*a);
    const silt = .017 * Math.sin(31*u + 7*v) * Math.cos(27*v - 4*u);
    const wet = 255 * (1 - smoothstep(Math.hypot(u, v) + silt, shore - .48, shore + .065));
    // Three samples the green channel of alphaMap, including on a canvas texture.
    pixels.set([wet, wet, wet, 255], i);
  }
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  if (canvas) canvas.width = canvas.height = size;
  const ink = canvas?.getContext('2d');
  if (!canvas || !ink) return dataMap('Silt feathering at the waterline', pixels, size, size);
  const image = ink.createImageData(size, size);
  image.data.set(pixels); ink.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.name = 'Silt feathering at the waterline'; map.anisotropy = 8;
  return map;
}

// Own the reflection source on the exterior materials. Wet surfaces can reflect the cloud bank
// even in an empty Scene, and the bunker can keep its own environment through the handoff.
function setMountainReflections(root: THREE.Group) {
  const w = 128, h = 64, radiance = new Uint16Array(w * h * 4);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const az = (x + .5) * tau / w, el = (y + .5) * Math.PI / h - halfPi;
    const ridge = .04 + .047 * Math.sin(3 * az) + .031 * Math.cos(8 * az);
    const open = smoothstep(el, ridge - .025, ridge + .04);
    const clouds = .78 + .16 * Math.cos(az * 3.0 + el * 4.1) + .06 * Math.sin(az * 9.0 - el * 12.0);
    const band = clouds * (.049 + .16 * Math.exp(-13 * (el - .23) ** 2)) * open;
    radiance[i] = THREE.DataUtils.toHalfFloat(.007 + .59 * band);
    radiance[i + 1] = THREE.DataUtils.toHalfFloat(.009 + .79 * band);
    radiance[i + 2] = THREE.DataUtils.toHalfFloat(.010 + band);
    radiance[i + 3] = 0x3c00;
  }
  const map = new THREE.DataTexture(radiance, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  map.name = 'Wet mountain sky reflections'; map.mapping = THREE.EquirectangularReflectionMapping;
  map.colorSpace = THREE.LinearSRGBColorSpace; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true;
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m instanceof THREE.MeshStandardMaterial && m.envMap !== map) {
        m.envMap = map;
        m.envMapIntensity *= .75;
      }
    }
  });
}

function buildYardFloor(root: THREE.Group) {
  const w = 512, h = 640, random = seededRandom(70809);
  const color = new Uint8Array(w * h * 4), relief = new Uint8Array(color.length);
  const deposits = new ImprovedNoise();
  for (let iz = 0, i = 0; iz < h; iz++) for (let ix = 0; ix < w; ix++, i += 4) {
    const x = lerp(yard.minX, yard.maxX, (ix + .5) / w), z = lerp(yard.minZ, yard.maxZ, (iz + .5) / h);
    const silt = 1 - smoothstep(siltRadiusSquared(x,z), .24, 1.85), grain = random();
    const stone = lerp(46,29,silt) * grain**3 + 5*silt*grain;
    // Broad shale beds show through finer, cross-grained silt washed down the yard.
    const bed = deposits.noise(.42*x + .16*z, .31*z - .08*x, 2.73);
    const wash = deposits.noise(.77*x - .29*z, 1.07*z + .18*x + .85*bed, 11.43);
    const tread = 7 * smoothstep(z,-4.83,-4.37) * (1-smoothstep(rutDistance(x,z),.10,.19)) * Math.cos(z*35+x*16);
    const v = 55 - 2*silt + stone*(1 + .22*bed) + 23*bed + 8*wash + tread;
    color.set([v + 1 + 4*silt - 3*bed, v + 1, v - 1 - 2*silt + 4*bed, 255], i);
    relief.set([58 + stone * 3 + tread, 238 - 12*silt + grain * 15, 0, 255], i);
  }
  const packed = dataMap('Yard aggregate height and wet roughness', relief, w, h);
  const aggregate = new THREE.MeshPhysicalMaterial({
    map: dataMap('Washed shale, tyre grooves and silt', color, w, h, true), roughnessMap: packed, bumpMap: packed,
    bumpScale: .023, roughness: .98, specularIntensity: .12,
  });
  const vertices: number[] = [], uvs: number[] = [];
  function patch(x0: number, x1: number, z0: number, z1: number) {
    for (const [x, z] of [[x0, z0], [x0, z1], [x1, z0], [x1, z0], [x0, z1], [x1, z1]]) {
      vertices.push(x, deck, z); uvs.push((x - yard.minX) / (yard.maxX - yard.minX), (z - yard.minZ) / (yard.maxZ - yard.minZ));
    }
  }
  patch(yard.minX, landingEnd, yard.minZ, -stairSide);
  patch(yard.minX, landingEnd, stairSide, yard.maxZ);
  patch(landingEnd, yard.maxX, yard.minZ, yard.maxZ);
  const ground = new THREE.BufferGeometry();
  ground.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  ground.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); ground.computeVertexNormals();
  mesh(root, 'Rain-soaked courtyard', ground, aggregate).castShadow = false;
  const shale = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0x555b58, roughness: .91 }), 680);
  shale.name = 'Loose wet shale'; shale.receiveShadow = true;
  const pebble = new THREE.Object3D(), tint = new THREE.Color();
  for (let i = 0; i < shale.count; i++) {
    let x: number, z: number;
    do { x = lerp(19, 35, random()); z = lerp(-9.55, 9.55, random()); } while (getOutdoorSurface(x, z) !== 'gravel');
    pebble.position.set(x, deck + .001, z); pebble.rotation.set(random() * .3, random() * tau, random() * .26);
    pebble.scale.set(.012 + random() * .036, .004 + random() * .010, .012 + random() * .024); pebble.updateMatrix();
    shale.setMatrixAt(i, pebble.matrix); shale.setColorAt(i, tint.setScalar(.35 + .62 * random()));
  }
  root.add(shale);

  const water = new THREE.MeshPhysicalMaterial({ color: 0x47565c, ior: 1.333,
    roughness: .11, clearcoat: .78, clearcoatRoughness: .13, envMapIntensity: 3.8, alphaMap: puddleShore(),
    transparent: true, opacity: .74, depthWrite: false });
  const clock = { value: 0 }, rainfall = { value: 1 };
  water.onBeforeCompile = shader => {
    shader.uniforms.poolClock = clock; shader.uniforms.rainfall = rainfall;
    shader.vertexShader = 'varying vec2 poolXZ;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n poolXZ=(modelMatrix*vec4(position,1.)).xz;');
    shader.fragmentShader = 'varying vec2 poolXZ; uniform float poolClock,rainfall;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float waterDepth = diffuseColor.a / opacity;
        roughnessFactor = mix(.53, roughnessFactor, waterDepth);`)
      .replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec2 grid=poolXZ*5.8, cell=floor(grid);
      vec2 seed=fract(sin(vec2(dot(cell,vec2(17.1,91.4)),dot(cell,vec2(61.7,27.3))))*3751.5);
      vec2 q=fract(grid)-.5-.28*(seed-.5);
      float r=length(q), age=fract(.91*poolClock+seed.x), wave=r-.52*age;
      float ring=sin(104.*wave)*exp(-560.*wave*wave)*(1.-age)*(1.-smoothstep(.28,.47,r));
      vec2 ripple=waterDepth*(.29*rainfall*ring*q/max(r,.015)+.031*sin(grid.yx*1.7+poolClock*.6));
      normal=normalize(normal+mat3(viewMatrix)*vec3(ripple.x,0.,ripple.y));
      // Gravel shows through the film between reflected sky and lamp glints.
      float grazing=1.-saturate(dot(normal,normalize(vViewPosition)));
      diffuseColor.a*=.43+.57*pow(grazing,3.);`)
      .replace('#include <clearcoat_normal_fragment_begin>', `#include <clearcoat_normal_fragment_begin>
      #ifdef USE_CLEARCOAT
        clearcoatNormal = normal;
      #endif`);
  };
  const film = new THREE.PlaneGeometry(2, 2);
  for (const [i, p] of pools.entries()) {
    const pool = mesh(root, 'Standing water in wheel rut', film, water, p.x, deck + .004, p.z);
    pool.scale.set(p.rx, p.rz, 1); pool.rotation.set(-halfPi, 0, i * Math.PI + .13 * Math.sin(p.z));
    pool.castShadow = false; pool.renderOrder = 1;
  }
  return (time: number, amount: number) => { clock.value = time; rainfall.value = amount; };
}

// Sheet vertices follow the folds, so silhouettes and highlights survive a grazing view from the porch.
function corrugated(parent: THREE.Object3D, name: string, w: number, h: number, mat: THREE.Material,
  x: number, y: number, z: number, yaw = 0) {
  const waves = Math.max(1, Math.round(w / .102));
  const geo = new THREE.PlaneGeometry(w, h, waves * 6, 1), { position: pos, uv } = geo.attributes;
  const phase = Math.sin(x * 13.17 + z * 7.73 + y * 2.19);
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, .013 * Math.cos(tau * waves * (pos.getX(i) / w + .5)));
    uv.setXY(i, uv.getX(i) * w / (2.64 + phase * .41) + .73 * phase,
      uv.getY(i) * h / (2.07 - phase * .32) + .46 * Math.cos(z + x));
  }
  geo.computeVertexNormals();
  const panel = mesh(parent, name, geo, mat, x, y, z); panel.rotation.y = yaw;
  return panel;
}

function buildShaft(root: THREE.Group, stock: Stock, solid: Solid) {
  const stairs = group(root, 'EXIT-00 exterior stairwell'), sill = W.exit_sill.position[0];
  const { count, riser } = EXIT_STAIRS, run = (stairHead - stairFoot) / count;
  box(stairs, 'Wet concrete sill', stairFoot - sill, .14, 2 * stairSide, stock.tread, (sill + stairFoot) / 2, -.07, 0);
  box(stairs, 'Concrete adit lintel', .92, .16, 2.92, stock.concrete, sill + .40, 2.99, 0);
  for (let i = 0; i < count; i++) {
    const x = stairFoot + (i + .5) * run, height = (i + 1) * riser;
    box(stairs, 'Concrete tread', run, height, 2 * stairSide, stock.tread, x, height / 2, 0);
    box(stairs, 'Worn tread nosing', .028, .014, 2.56, stock.iron, x - run / 2 + .019, height - .006, 0);
  }
  box(stairs, 'Top landing', landingEnd - stairHead, .18, 2 * stairSide, stock.tread, (stairHead + landingEnd) / 2, deck - .09, 0);
  for (const side of [-1, 1]) {
    const z = side * stairSide;
    box(stairs, 'Portal bearing wall', .83, 2.93, .17, stock.concrete, sill + .355, 1.465, z);
    box(stairs, 'Damp retaining cheek', stairHead - sill, deck + .32, .17, stock.concrete, (stairHead + sill) / 2, (deck + .32) / 2, z);
    box(stairs, 'Coping', stairHead - sill, .065, .204, stock.tread, (stairHead + sill) / 2, deck + .328, z);
    solid('Exit retaining wall', sill, stairHead, z - .085, z + .085);
    const railZ = side * 1.24;
    wire(stairs, 'Returned iron handrail', [[sill + .04, .68, railZ], [sill + .13, .88, railZ], [stairFoot, .90, railZ],
    [stairHead, deck + .90, railZ], [stairHead + .17, deck + .90, railZ], [stairHead + .23, deck + .72, railZ]], .028, stock.iron);
    for (const x of [19.47, 20.28, 21.18, 22.08, 22.68]) {
      const y = getGroundHeight(x, 0);
      rod(stairs, 'Rail upright', [x, y, railZ], [x, y + .89, railZ], .016, .016, stock.iron);
    }
  }
  const height = 3.16, pitch = .12;
  const cover = group(stairs, 'Shaft rain awning', 23.30, deck + height, -1.04);
  const tin = stock.zinc.clone(); tin.side = THREE.DoubleSide; tin.color.setHex(0xb0b4a9); tin.metalness = .42;
  const roof = corrugated(cover, 'Dripping corrugated canopy', 3.12, 4.06, tin, 0, 0, 0);
  roof.rotation.x = -halfPi + pitch;
  for (const x of [-1.42, 1.42]) {
    rod(cover, 'Galvanised downstand', [x, -height, -1.84], [x, .20, -1.84], .038, .038, stock.zinc);
    rod(cover, 'Canopy knee brace', [x, -.50, -1.84], [x, .074, -1.13], .024, .024, stock.iron);
    box(cover, 'Roof purlin', .062, .085, 3.91, stock.iron, x, -.064, 0).rotation.x = pitch;
    solid('Rain awning post', cover.position.x + x - .045, cover.position.x + x + .045, -2.925, -2.835);
  }
  // Someone coming up the sheltered side can also summon Shen at the stair bell.
  const pull = group(stairs, 'Stairwell bell pull', 23.22, deck + 1.43, -1.98);
  rod(pull, 'Tin signal bell', [0,height-1.44,0], [0,height-1.32,0], .088, .030, stock.iron, 20);
  rod(pull, 'Bell cord', [0, .06, 0], [0, height - 1.32, 0], .006, .006, stock.dark);
  box(pull, 'Worn wooden bell grip', .17, .062, .064, stock.timber, 0, 0, 0, .018);
  return pull;
}

function fenceRun(parent: THREE.Group, stock: Stock, solid: Solid, x0: number, z0: number, x1: number, z1: number, height = 1.78) {
  const length = Math.hypot(x1 - x0, z1 - z0);
  const run = group(parent, 'Chain-link span', x0, deck, z0);
  run.rotation.y = Math.atan2(x1 - x0, z1 - z0);
  solid('Perimeter mesh', Math.min(x0, x1) - .035, Math.max(x0, x1) + .035, Math.min(z0, z1) - .035, Math.max(z0, z1) + .035);
  const spans = Math.ceil(length / 2.45);
  for (let i = 0; i <= spans; i++) {
    const z = length * i / spans;
    rod(run, 'Oxidised straining post', [0, 0, z], [0, height + .06, z], .034, .03, stock.iron);
  }
  for (const y of [.12, height]) rod(run, 'Tension rail', [0, y, 0], [0, y, length], .019, .019, stock.zinc);
  // Clip both diagonal families to the same frame. One draw call carries the woven wire of a span.
  const matrices: THREE.Matrix4[] = [], up = new THREE.Vector3(0, 1, 0);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), stitch = new THREE.Object3D();
  for (const hand of [-1, 1]) {
    for (let start = -height; start <= length + height; start += .142) {
      const end = start + hand * .79 * (height - .12);
      const lo = Math.max(0, Math.min(start, end)), hi = Math.min(length, Math.max(start, end));
      if (hi - lo < .008) continue;
      a.set(hand * .005, .12 + (lo - start) / (hand * .79), lo);
      b.set(hand * .005, .12 + (hi - start) / (hand * .79), hi);
      stitch.position.copy(a).lerp(b, .5);
      stitch.scale.set(.0055, a.distanceTo(b), .0055);
      stitch.quaternion.setFromUnitVectors(up, b.sub(a).normalize()); stitch.updateMatrix();
      matrices.push(stitch.matrix.clone());
    }
  }
  const lattice = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true), stock.iron, matrices.length);
  lattice.name = 'Diamond wire fabric'; lattice.receiveShadow = true;
  matrices.forEach((m, i) => lattice.setMatrixAt(i, m)); run.add(lattice);
  return run;
}

function enamel(parent: THREE.Object3D, name: string, rowFromBottom: number, width: number,
  x: number, y: number, z: number, yaw: number, stock: Stock) {
  const panel = group(parent, name, x, y, z); panel.rotation.y = yaw;
  const map = createGateSignageTexture(); map.repeat.y = 1 / 3; map.offset.y = rowFromBottom / 3; map.anisotropy = 8;
  const height = width * 160 / 768;
  box(panel, 'Folded enamel backing', width + .018, height + .018, .025, stock.iron);
  const lettering = imprint(map, stock.sheet);
  lettering.metalness = .24; lettering.roughness = .67;
  plaque(panel, name, width, height, lettering, 0, 0, .014);
}

function buildPerimeter(root: THREE.Group, stock: Stock, solid: Solid, register: Register) {
  const fence = group(root, 'Forestry perimeter');
  fenceRun(fence, stock, solid, 19, -10, 35, -10);
  fenceRun(fence, stock, solid, 19, 10, 35, 10);
  fenceRun(fence, stock, solid, 19, -10, 19, -stairSide);
  fenceRun(fence, stock, solid, 19, stairSide, 19, 10);
  fenceRun(fence, stock, solid, 35, -10, 35, gate.minZ);
  fenceRun(fence, stock, solid, 35, gate.maxZ, 35, 2.82);
  const gateMesh = fenceRun(fence, stock, solid, 35, 2.82, 35, 9.72, 1.45);
  rod(gateMesh, 'Diagonal gate brace', [.012,.12,4.60], [.012,1.45,6.90], .014, .014, stock.zinc, 16);
  fenceRun(fence, stock, solid, 35, 9.72, 35, 10);

  const leaf = group(root, 'Locked forestry gate', 34.963, deck, W.road_barrier.position[2]);
  leaf.attach(gateMesh);
  register(leaf, 'act5_barrier', 'door', 'road_barrier', '查看山路网门的挂链');
  const z0 = 2.85 - leaf.position.z, z1 = 9.65 - leaf.position.z;
  const white = createExpansionFinish('paint', 0xc1baa4, .68), red = createExpansionFinish('paint', 0x873d32, .71);
  white.clearcoatRoughness = red.clearcoatRoughness = .32;
  box(leaf, 'Box section barrier arm', .074, .195, z1 - z0, white, 0, 1.05, (z0 + z1) / 2);
  const stripes: number[] = [], stripeUV: number[] = [];
  for (let z = z0; z < z1; z += .80) {
    const end = Math.min(z1, z + .39);
    const corners = [[z, .954], [end, .954], [Math.min(z1, end + .12), 1.146], [Math.min(z1, z + .12), 1.146]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [along,y] = corners[i];
      stripes.push(-.038,y,along); stripeUV.push((along-z0)/(z1-z0),(y-1.05)/.195+.5);
    }
  }
  const paint = new THREE.BufferGeometry();
  paint.setAttribute('position', new THREE.Float32BufferAttribute(stripes, 3));
  paint.setAttribute('uv', new THREE.Float32BufferAttribute(stripeUV, 2)); paint.computeVertexNormals();
  mesh(leaf, 'Diagonal red warning bands', paint, red);
  // The chain is on the latch stile alongside the patrol mark, within reach of the yard side.
  box(leaf, 'Latch stile', .065, 1.61, .072, stock.iron, 0, .805, 0);
  const link = new THREE.TorusGeometry(.043, .009, 6, 14);
  for (let i = 0; i < 12; i++) {
    const ring = mesh(leaf, 'Twisted chain link', link, stock.iron, -.046 - .031 * Math.sin(i * .37), 1.28 - i * .031, .040 * Math.cos(i * .72));
    ring.rotation.y = halfPi + (i % 2) * 1.1; ring.scale.y = .72;
  }
  box(leaf, 'Iron padlock', .052, .094, .077, stock.zinc, -.076, .91, .016, .009);
  enamel(leaf, '清源林场管理处', 1, 1.46, -.052, 1.57, -1.24, -halfPi, stock);
}

function buildYardProps(root: THREE.Group, stock: Stock, solid: Solid, register: Register) {
  // Keep the player marks on the sheltered side of each object, including the ditch respawn.
  const drums = group(root, 'Diesel drums', ...W.fuel_drums.position);
  register(drums, 'act5_fuel_drums', 'hide_spot', 'fuel_drums', '柴油桶 · 扳手落点');
  const skins = [0x746044, 0x535e54, 0x745646].map(c => createExpansionFinish('paint', c, .72));
  const profile = [[0, 0], [.262, 0], [.286, .023], [.282, .067], [.282, .245], [.293, .266], [.294, .286],
  [.282, .306], [.283, .539], [.294, .561], [.293, .580], [.282, .596], [.282, .836], [.291, .85], [.289, .871], [.274, .871], [.270, .851], [0, .85]];
  const drum = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 32);
  for (const [i, [dx, dz]] of [[-.63, .79], [.02, 1.00], [.66, .77]].entries()) {
    mesh(drums, 'Rolled 200 L diesel drum', drum, skins[i], dx, 0, dz);
    rod(drums, 'Threaded bung', [dx + .13, .850, dz], [dx + .13, .866, dz], .039, .041, stock.zinc, 8);
    const [x, , z] = W.fuel_drums.position;
    solid('Diesel drum', x + dx - .277, x + dx + .277, z + dz - .277, z + dz + .277);
  }
  const [cx, , cz] = W.drainage_ditch.position, culvert = group(root, 'Covered drainage culvert', cx, deck, cz - .81);
  box(culvert, 'Culvert headwall', 3.10, .60, .22, stock.concrete, 0, .30, 0);
  box(culvert, 'Wet coping', 3.17, .055, .27, stock.tread, 0, .613, 0);
  solid('Culvert headwall', cx - 1.59, cx + 1.59, cz - .945, cz - .675);
  const grate = new THREE.InstancedMesh(new THREE.BoxGeometry(.035, .019, .31), stock.iron, 34);
  grate.name = 'Slotted drain cover';
  for (let i = 0; i < grate.count; i++) grate.setMatrixAt(i, new THREE.Matrix4().makeTranslation(-1.47 + i * .089, .012, .27));
  culvert.add(grate);
  for (const z of [-9.79, 9.79]) box(root, 'Concrete perimeter gutter', 15.92, .075, .34, stock.tread, 27, deck - .034, z);

  const shed = group(root, 'Open fuel shed', 27.9, deck, 6.98);
  corrugated(shed, 'Shed back sheet', 4.12, 2.20, stock.sheet, 0, 1.10, .93, Math.PI);
  solid('Fuel shed back wall', 25.84, 29.96, 7.86, 7.96);
  const roof = corrugated(shed, 'Fuel shed roof', 4.47, 2.55, stock.sheet, 0, 2.25, -.05);
  roof.rotation.x = -halfPi + .105;
  for (const dx of [-1.90, 1.90]) {
    box(shed, 'Weathered shed post', .14, 2.31, .14, stock.timber, dx, 1.155, -.99);
    solid('Shed post', 27.9 + dx - .07, 27.9 + dx + .07, 5.92, 6.06);
  }
  const breaker = buildYardBreakerBox();
  const [bx, , bz] = W.yard_breaker.position;
  breaker.position.set(bx, deck, bz + .71); breaker.rotation.y = Math.PI; root.add(breaker);
  register(breaker, 'act5_yard_breaker', 'breaker_panel', 'yard_breaker', '拉下院灯闸刀');
  box(root, 'Breaker mounting post', .14, 2.19, .15, stock.timber, bx, deck + 1.095, bz + .90);
  solid('Yard breaker and post', bx - .30, bx + .30, bz + .51, bz + .98);
  wire(root, 'Armoured porch lamp feed', [[bx, deck + 1.25, bz + .87], [bx, deck + 2.50, bz + .9], [31, deck + 2.12, 4.25],
  [35.8, deck + 2.53, 1.6]], .012, stock.dark);

  const reel = group(shed, 'Wooden cable reel', .25, .41, .29);
  rod(reel, 'Cable core', [-.23, 0, 0], [.23, 0, 0], .27, .27, stock.dark, 24);
  for (const s of [-1, 1]) {
    rod(reel, 'Plywood reel flange', [s * .23, 0, 0], [s * .27, 0, 0], .41, .41, stock.timber, 30);
    rod(reel, 'Iron axle washer', [s * .27, 0, 0], [s * .279, 0, 0], .067, .067, stock.iron);
  }
  const winding = new THREE.TorusGeometry(.272, .012, 6, 32);
  for (let i = 0; i < 15; i++) mesh(reel, 'Cable winding', winding, stock.dark, -.20 + i * .028, 0, 0).rotation.y = halfPi;
  solid('Cable reel', 27.87, 28.43, 6.86, 7.68);
  const tarp = createExpansionFinish('cloth', 0x3e514d, .92);
  const stack = group(shed, 'Tarpaulin over packing cases', 1.34, 0, .26);
  box(stack, 'Tarp-wrapped crates', .93, .57, .68, tarp, 0, .285, 0, .052);
  const cloth = new THREE.PlaneGeometry(1.18, .96, 22, 18).rotateX(-halfPi), p = cloth.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), edge = Math.max(0, (Math.abs(x) - .42) * 7, (Math.abs(z) - .29) * 6);
    p.setY(i, .60 - .26 * edge + .018 * Math.sin(29 * x + 7 * z) * (.5 + edge));
  }
  cloth.computeVertexNormals(); mesh(stack, 'Sagging rain fly', cloth, tarp);
  solid('Covered crates', 28.69, 29.81, 6.79, 7.67);

  const [rx, ry, rz] = W.ridge_signal.position;
  const marker = group(root, 'Survey benchmark', rx - .38, deck, rz - .79);
  box(marker, 'Wet concrete ridge post', .38, 1.28, .39, stock.concrete, 0, .64, 0, .025);
  box(marker, 'Brass survey datum', .16, .11, .015, stock.zinc, 0, ry - deck, .201);
  rod(marker, 'Survey stud', [0, 1.28, 0], [0, 1.307, 0], .061, .045, stock.zinc, 16);
  register(marker, 'act5_ridge_signal', 'key_item', 'ridge_signal', '在界桩旁用手机报 110');
  solid('Ridge survey post', rx - .57, rx - .19, rz - .985, rz - .595);
  return breaker;
}

function dutyPaper(heading: string, lines: string[]) {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  if (canvas) { canvas.width = 384; canvas.height = 292; }
  const ink = canvas?.getContext('2d');
  if (!ink) return dataMap(heading, new Uint8Array([179, 176, 154, 255]), 1, 1, true);
  ink.fillStyle = '#bcb8a4'; ink.fillRect(0, 0, 384, 292);
  ink.fillStyle = '#66564a'; ink.fillRect(0, 0, 384, 55);
  ink.fillStyle = '#ded7b8'; ink.font = 'bold 25px serif'; ink.fillText(heading, 16, 38);
  ink.font = '22px serif';
  lines.forEach((line, i) => {
    const y = 87 + i * 37;
    ink.fillStyle = '#6f7162'; ink.fillRect(13, y + 9, 355, 1);
    ink.fillStyle = '#42473f'; ink.fillText(line, 18, y);
  });
  const wear = seededRandom(heading.charCodeAt(0));
  for (let i = 0; i < 48; i++) {
    const x = wear() * 384, reach = 7 + wear() ** 2 * 42;
    ink.fillStyle = i % 3 ? '#73522d13' : '#51482b24';
    ink.fillRect(x, i % 2 ? 292 - reach : 0, .6 + wear() * 3, reach);
  }
  ink.fillStyle = '#eee3bc55'; ink.fillRect(0, 150, 384, 2);
  const t = new THREE.CanvasTexture(ink.canvas); t.colorSpace = THREE.SRGBColorSpace; t.name = heading;
  return t;
}

// Each leaking row of fasteners leaves a different set of soft, tapering oxide runs.
function runoffPrint(seed: number) {
  const width = 96, height = 128, pixels = new Uint8Array(width*height*4), rng = seededRandom(seed);
  const runs = Array.from({length:14}, () => ({
    x: .06+.88*rng(), top: .74+.22*rng(), drop: .15+.61*rng(), width: .003+.014*rng(), drift: .006*rng(),
  }));
  for (let y=0,i=0; y<height; y++) for (let x=0; x<width; x++,i+=4) {
    const u=x/width, v=y/height;
    let oxide=0;
    for (const mark of runs) {
      const t=(mark.top-v)/mark.drop;
      if (t<0 || t>1) continue;
      const d=(u-mark.x-mark.drift*Math.sin(t*7))/(mark.width*(1.2-.7*t));
      oxide+=Math.exp(-d*d)*(1-t)*smoothstep(t,0,.035);
    }
    pixels.set([124,76,45,Math.min(1,oxide)*(.55+.45*rng())*200],i);
  }
  return new THREE.MeshStandardMaterial({map:dataMap('Rust below loose rivets',pixels,width,height,true),
    transparent:true,depthWrite:false,roughness:.95});
}

function contactInk(shape: 'sole' | 'paper') {
  const size = 64, pixels = new Uint8Array(size*size*4);
  for (let y=0, i=0; y<size; y++) for (let x=0; x<size; x++, i+=4) {
    const u = (x+.5)*2/size-1, v = (y+.5)*2/size-1;
    const distance = shape === 'paper' ? Math.max(Math.abs(u), Math.abs(v)) : Math.hypot(u,v);
    const shade = 255*(1-smoothstep(distance, shape === 'paper' ? .79 : .17, 1));
    pixels.set([shade,shade,shade,255],i);
  }
  return new THREE.MeshBasicMaterial({ color: 0x101519, transparent: true, depthWrite: false,
    opacity: shape === 'paper' ? .44 : .64, alphaMap: dataMap('Contact penumbra · '+shape,pixels,size,size) });
}

function bootSilt(u: number, v: number, side: number) {
  const heel = 1 - smoothstep(((u+.104)/.046)**4 + (v/.052)**4, .65, 1.1);
  const heelGroove = smoothstep(Math.abs(u+.107+.18*v), .003, .013);
  const ball = 1 - smoothstep(((u-.061)/.091)**2 + ((v-.004*side)/.061)**2, .73, 1.09);
  const chevrons = smoothstep(Math.cos((u+.52*Math.abs(v))*tau/.048), -.55, .29);
  const split = smoothstep(Math.abs(v-.005*side), .003, .012);
  const toeDrag = 1 - smoothstep(((u-.121)/.047)**2 + ((v-.021*side)/.030)**2, .24, 1);
  return Math.max(heel*(.28+.72*heelGroove), ball*(.24+.76*chevrons*split), .35*toeDrag);
}

function buildEntryMat(shack: THREE.Group, edging: THREE.Material) {
  const length = 3.20, width = 1.30;
  const mat = group(shack, 'Ribbed rubber entry mat', 35.14+length/2, deck, -1);
  box(mat, 'Bevelled rubber border', length,.012,width,edging,0,.006,0,.005).castShadow = false;
  const w=640, h=256, ink=new Uint8Array(w*h*4), relief=new Uint8Array(ink.length), random=seededRandom(914);
  const tracks = [[.22,-.12,.15],[.84,.11,-.08],[1.44,-.09,.10],[2.01,.13,-.14],[2.55,-.11,.18],[3.00,.10,-.12]];
  for (let y=0,i=0; y<h; y++) for (let x=0; x<w; x++,i+=4) {
    const along=(x+.5)*length/w, across=((y+.5)/h-.5)*width;
    const rib=smoothstep(Math.cos(along*tau/.034),-.74,.40);
    const grain=random();
    let transfer=0;
    for (const [cx,cz,skew] of tracks) {
      const u=along-cx, v=across-cz-u*skew;
      if (Math.abs(u)<.17 && Math.abs(v)<.073) {
        transfer=bootSilt(u,v,Math.sign(cz));
        break;
      }
    }
    // Successive steps shed less silt. It collects on rib crowns and softens the grooves.
    const wet=transfer*(1-.10*along)*(.82+.18*rib)*(.85+.15*grain);
    const value=29+14*rib+4*grain;
    ink.set([value-2+86*wet,value+1+68*wet,value+49*wet,255],i);
    relief.set([lerp(73+104*rib,139+42*rib,wet),230-135*wet,0,255],i);
  }
  const rubber=dataMap('Rib height and damp tread roughness',relief,w,h);
  const tread=new THREE.MeshPhysicalMaterial({ map:dataMap('Wet boot tracks on rubber',ink,w,h,true),
    bumpMap:rubber,bumpScale:.0016,roughnessMap:rubber,roughness:.98,specularIntensity:.37 });
  const surface=plaque(mat,'Tracked rubber tread',length-.043,width-.043,tread,0,.0125,0);
  surface.rotation.x=-halfPi;
}

function buildGatehouse(root: THREE.Group, stock: Stock, solid: Solid, register: Register) {
  const shack = group(root, 'GATE-09 · 山口值班亭');
  const shell = group(shack, 'Guardhouse envelope');
  const eave = deck + 2.56, ridge = gate.maxY - .10, mid = (gate.minZ + gate.maxZ) / 2;
  const steelFloor = createExpansionFinish('alloy', 0x706f62, .48);
  box(shack, 'Seamed tin floor', 6, .12, 7, steelFloor, 38, deck - .06, mid);
  for (let x = 35.98; x < 41; x += .99) box(shack, 'Rolled floor seam', .016, .005, 6.96, stock.zinc, x, deck + .002, mid);
  // The window bay sits behind the west porch. The open jamb itself is exactly on x = 35.
  function westSheet(x: number, z0: number, z1: number, bottom: number = deck, top = eave) {
    return corrugated(shell, 'Oxidised west siding', z1 - z0, top - bottom, stock.sheet, x, (bottom + top) / 2, (z0 + z1) / 2, -halfPi);
  }
  function southSheet(x0: number, x1: number, bottom: number = deck, top = eave) {
    return corrugated(shell, 'Road-side siding', x1 - x0, top - bottom, stock.sheet, (x0 + x1) / 2, (bottom + top) / 2, gate.maxZ, 0);
  }
  const sill = deck + .94, lintel = deck + 2.04;
  westSheet(35, gate.minZ, doorNorth);
  westSheet(35, doorNorth, doorSouth, deck + 2.22);
  for (const [bottom, top] of [[deck, sill], [lintel, eave]]) {
    corrugated(shell, 'Porch return', windowX - 35, top - bottom, stock.sheet, (windowX + 35) / 2, (bottom + top) / 2, doorSouth + .034, Math.PI);
  }
  westSheet(windowX, doorSouth, .07); westSheet(windowX, 2.08, gate.maxZ);
  westSheet(windowX, .07, 2.08, deck, sill); westSheet(windowX, .07, 2.08, lintel, eave);
  southSheet(35, 37.22); southSheet(39.14, 41); southSheet(37.22, 39.14, deck, sill); southSheet(37.22, 39.14, lintel, eave);
  for (let i = 0; i < 3; i++) {
    corrugated(shell, 'East siding', 7 / 3, eave - deck, stock.sheet, 41, (deck + eave) / 2, gate.minZ + (i + .5) * 7 / 3, halfPi);
    corrugated(shell, 'North siding', 2, eave - deck, stock.sheet, 36 + 2 * i, (deck + eave) / 2, gate.minZ, Math.PI);
  }
  solid('Shack west wall', 34.978, 35.045, gate.minZ, doorNorth);
  solid('Porch return', 35, windowX, doorSouth, doorSouth + .08);
  solid('Window bay', windowX - .026, windowX + .026, doorSouth, gate.maxZ);
  solid('Shack north wall', 35, 41, gate.minZ - .055, gate.minZ);
  solid('Shack east wall', 41, 41.065, gate.minZ, gate.maxZ);
  solid('Shack south wall', 35, 41, gate.maxZ, gate.maxZ + .055);

  const glass = new THREE.MeshPhysicalMaterial({
color: 0x8da8a7, roughness: .22, metalness: .15, clearcoat: .92,
    transparent: true, opacity: .17, depthWrite: false, side: THREE.DoubleSide
});
  const streak = new THREE.MeshPhysicalMaterial({ color: 0x96acaf, roughness: .17, transparent: true, opacity: .28, depthWrite: false });
  function windowBay(name: string, x: number, z: number, yaw: number, w: number, blinds: boolean) {
    const frame = group(shell, name, x, sill, z); frame.rotation.y = yaw;
    const glassHeight = lintel - sill;
    const pane = plaque(frame, 'Rain-streaked glass', w, glassHeight, glass, 0, glassHeight / 2, 0);
    pane.castShadow = false;
    for (const u of [-w / 2, 0, w / 2]) box(frame, 'Steel glazing bar', .033, glassHeight + .05, .045, stock.iron, u, glassHeight / 2, 0);
    for (const y of [0, glassHeight]) box(frame, 'Window channel', w + .05, .045, .086, stock.zinc, 0, y, 0);
    const r = seededRandom(981);
    for (let i = 0; i < 15; i++) {
      const u = (r() - .5) * (w - .06), y = .2 + r() * .83, length = .06 + r() * .30;
      wire(frame, 'Glass rivulet', [[u, y, .009], [u + .003, y - length * .45, .009], [u - .001, y - length, .009]], .0012 + r() * .0016, streak).castShadow = false;
    }
    if (blinds) for (let i = 0; i < 5; i++) box(frame, 'Half-raised blind', w - .04, .013, .067, stock.sheet, 0, glassHeight - .054 - i * .047, -.043).rotation.x = -.32;
  }
  windowBay('West observation window', windowX, 1.075, -halfPi, 2.01, false);
  windowBay('Porch return window', (windowX + 35) / 2, doorSouth + .034, 0, windowX - 35, false);
  windowBay('Window onto the road', 38.18, gate.maxZ, 0, 1.92, true);
  for (const z of [doorNorth - .028, doorSouth + .028]) box(shack, 'Galvanised jamb', .086, 2.23, .056, stock.zinc, 35, deck + 1.115, z);
  box(shack, 'West door head', .088, .069, 1.72, stock.zinc, 35, deck + 2.24, -1);
  box(shack, 'Flush threshold', .24, .024, 1.60, stock.zinc, 35, deck - .011, -1);
  buildEntryMat(shack, stock.dark);
  for (const side of [-1, 1]) {
    const reach = 3.78, rise = ridge - eave;
    const sheet = corrugated(shack, 'Pitched corrugated roof', 6.89, Math.hypot(reach, rise), stock.sheet, 37.91, (ridge + eave) / 2, mid + side * reach / 2);
    sheet.rotation.x = -halfPi + side * Math.atan2(rise, reach);
    rod(shack, 'Rain gutter', [34.49, eave - .031, mid + side * reach], [41.34, eave - .031, mid + side * reach], .049, .049, stock.zinc, 12);
  }
  rod(shack, 'Rolled ridge cap', [34.44, ridge, mid], [41.38, ridge, mid], .071, .071, stock.iron, 12);
  for (const x of [35, 41]) {
    const gable = new THREE.BufferGeometry();
    gable.setAttribute('position', new THREE.Float32BufferAttribute([x, eave, gate.minZ, x, ridge, mid, x, eave, gate.maxZ], 3));
    gable.computeVertexNormals(); mesh(shack, 'Gable infill', gable, stock.sheet);
  }
  enamel(shack, 'GATE-09 · 山口值班亭', 2, 1.76, 34.93, deck + 2.44, -1, -halfPi, stock);

  const cabinet = buildGuardhouseCabinet();
  cabinet.position.set(gate.maxX - .30, deck, .31); cabinet.rotation.y = -1.40; shack.add(cabinet);
  register(cabinet, 'act5_gate_cabinet', 'archive_cabinet', 'gate_cabinet', '察看值班亭三格铁柜');
  function cabinetFootprint(name: string, x0: number, x1: number, z0: number, z1: number) {
    const bounds = new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x1, 0, z1));
    cabinet.updateMatrixWorld(); bounds.applyMatrix4(cabinet.matrixWorld);
    solid(name, bounds.min.x, bounds.max.x, bounds.min.z, bounds.max.z);
  }
  cabinetFootprint('Three-compartment cabinet', -.36, .36, -.24, .24);
  // Reserve the whole arc from the hinge through 110°, including the folded pull.
  // Reserving it while closed also protects a player already here when the key turns.
  cabinetFootprint('Compartment three swing', -.59, .33, .19, .86);
  const card = dutyPaper('三号柜 · 车班表', ['09 / 11　赵建国　收车', '10 / 19　王　磊　下井', '赵的月　　王的日', '每样两位，前头添零']);
  const shiftSheet = imprint(card);
  plaque(cabinet.getObjectByName('Compartment 2 hinge')!, 'Lock combination card', .235, .177, shiftSheet, .19, -.12, .024);
  const clipboard = group(shack, 'Cabinet shift board', 40.95, deck + 1.20, W.gate_cabinet.position[2]);
  clipboard.rotation.y = -halfPi;
  box(clipboard, 'Fibreboard back', .49, .40, .018, stock.timber);
  plaque(clipboard, 'Shift rota carbon copy', .44, .335, shiftSheet, 0, 0, .012);
  box(clipboard, 'Spring clip', .13, .029, .020, stock.zinc, 0, .17, .021);
  cabinet.attach(clipboard);
  const stub = buildGuStubLedgerProp(), mobile = buildFeaturePhoneProp('off');
  cabinet.slots['DOC-GU-STUB'].add(stub); cabinet.slots['ITEM-PLAYER-PHONE'].add(mobile);
  register(stub, 'DOC-GU-STUB', 'document', 'gate_cabinet', EXPANSION_DOCUMENTS['DOC-GU-STUB'].title, 'DOC-GU-STUB');
  register(mobile, 'ITEM-PLAYER-PHONE', 'key_item', 'gate_cabinet', EXPANSION_ITEMS['ITEM-PLAYER-PHONE'].title, 'ITEM-PLAYER-PHONE');
  stub.visible = mobile.visible = false;
  const desk = group(shack, 'Night duty desk', 38.00, deck, -4.03);
  desk.rotation.y = -.10;
  box(desk, 'Folded desk top', 2.45, .054, .60, stock.sheet, 0, .843, 0, .012);
  for (const x of [-1.13, 1.13]) for (const z of [-.25, .25]) box(desk, 'Steel desk leg', .044, .826, .044, stock.iron, x, .413, z);
  box(desk, 'Drawer pedestal', .52, .62, .51, stock.sheet, .55, .52, 0, .009);
  for (const y of [.41, .67]) box(desk, 'Drawer pull', .19, .023, .026, stock.zinc, .55, y, .268);
  const deskBounds = new THREE.Box3().setFromObject(desk);
  solid('Duty desk', deskBounds.min.x, deskBounds.max.x, deskBounds.min.z, deskBounds.max.z);
  const stool = buildDutyStool(stock.timber);
  stool.position.set(39.58, deck, -3.56); stool.rotation.y = .31; shack.add(stool);
  const seat = new THREE.Box3().setFromObject(stool, true);
  solid('Duty stool', seat.min.x, seat.max.x, seat.min.z, seat.max.z);
  const phone = group(desk, 'Magneto landline', .40, .873, .12);
  phone.rotation.y = -.55;
  register(phone, 'act5_gate_phone', 'intercom_chen', 'gate_phone', '接听或摇通值班电话');
  box(phone, 'Bakelite telephone base', .32, .13, .245, stock.dark, 0, .065, 0, .027);
  for (const x of [-.087, .087]) {
    rod(phone, 'Nickel bell cup', [x, .125, .043], [x, .157, .043], .048, .023, stock.zinc, 18);
    box(phone, 'Receiver fork', .019, .083, .040, stock.iron, x, .155, -.033);
  }
  const receiver = group(phone, 'Landline receiver', 0, .202, -.037);
  wire(receiver, 'Curved handset grip', [[-.143, -.019, 0], [-.092, .022, 0], [.089, .022, 0], [.143, -.019, 0]], .020, stock.dark);
  for (const x of [-.139, .139]) oval(receiver, 'Receiver capsule', .040, .036, .047, stock.dark, x, -.020, 0);
  const magneto = group(desk, 'Landline magneto generator', -1.08, .872, .12);
  box(magneto, 'Hand generator case', .255, .214, .18, stock.timber, 0, .108, 0, .013);
  rod(magneto, 'Generator bell', [0,.15,.089], [0,.15,.113], .061, .045, stock.zinc, 20);
  wire(magneto, 'Magneto crank', [[.124,.115,0],[.156,.115,0],[.156,.045,.036],[.199,.045,.036]], .009, stock.zinc);
  wire(magneto, 'Twisted desk line', [[.08,.034,-.066],[.28,.010,-.22],[.95,.009,-.24],[1.40,.032,-.11]], .005, stock.dark);
  phone.attach(magneto);
  const cord: XYZ[] = [[-.139, .184, -.042]];
  for (let i = 0; i <= 50; i++) cord.push([-.19 + .010 * Math.cos(i * .85), .18 - .0029 * i, -.045 + .013 * Math.sin(i * .85)]);
  cord.push([-.13, .050, -.08]); wire(phone, 'Coiled handset lead', cord, .004, stock.dark);
  const flask = group(desk, 'Vacuum thermos', .99, .87, -.13);
  rod(flask, 'Tin thermos jacket', [0, .015, 0], [0, .332, 0], .066, .060, stock.iron, 22);
  rod(flask, 'Thermos cup', [0, .33, 0], [0, .384, 0], .049, .051, stock.zinc, 20);
  wire(flask, 'Flask handle', [[.054, .25, 0], [.102, .23, 0], [.107, .126, 0], [.058, .109, 0]], .008, stock.dark);
  const calendar = dutyPaper('清源林场 · 夜班轮值', ['二〇〇四年　十一月', '一　二　三　四　五　六　日', '１　２　３　４　５　６　７', '８　９　10　11　12　13　⑭', '15　16　17　18　19　20　21']);
  plaque(shack, 'Wall shift calendar', .68, .517, imprint(calendar), 38.53, deck + 1.54, gate.minZ + .029).rotation.z = -.035;
  const repairs = dutyPaper('外线交接', ['山口值班亭　手摇外线', '雨天先查墙外接线盒', '交班前试铃　　王']);
  const notice = plaque(shack, 'Weathered line service notice', .64, .48, imprint(repairs), 40.973, deck + 1.58, -1.86);
  notice.rotation.set(0, -halfPi, .023, 'YXZ');
  const shadow = plaque(shack, 'Pinned notice shadow', .697, .537, contactInk('paper'), 40.982, notice.position.y-.014, notice.position.z+.012);
  shadow.quaternion.copy(notice.quaternion);
  for (const x of [-.267,.267]) oval(notice, 'Notice pin', .008,.008,.004, stock.iron, x,.211,.002);
  plaque(shack, 'Runoff behind the duty calendar', 1.61, 1.36, runoffPrint(911), 38.44, deck+1.23, gate.minZ+.018);
  plaque(shack, 'Runoff at the east seam', .96, 1.87, runoffPrint(1019), gate.maxX-.018, deck+1.24, -.71).rotation.y=-halfPi;

  const junction = group(shack, 'Outside telephone junction', 34.943, deck + 1.04, W.gate_junction.position[2]); junction.rotation.y = -halfPi;
  register(junction, 'act5_gate_junction', 'breaker_panel', 'gate_junction', '接回墙外的电话线');
  box(junction, 'Open splice box', .22, .265, .081, stock.sheet, 0, 0, 0, .009);
  box(junction, 'Splice box cover', .12, .257, .021, stock.iron, -.15, 0, .077).rotation.y = -.83;
  const lead = group(junction, 'Loose copper end', .036, -.015, .055);
  wire(lead, 'Telephone wire tail', [[0, 0, 0], [.008, -.083, .007], [.041, -.141, .019]], .004, stock.dark);
  wire(junction, 'Drop wire to magneto', [[-.052, -.075, .045], [-.06, -.25, .042], [-.063, -.48, .038]], .006, stock.dark);

  const sodium = new THREE.MeshStandardMaterial({ color: 0xe3ad6d, emissive: 0xffae53 });
  const fixture = group(shack, 'Sodium porch lantern', porchSocket.x, porchSocket.y, porchSocket.z);
  wire(fixture, 'Porch lantern bracket', [[.43,.03,0],[.37,.14,0],[.09,.16,0],[0,.084,0]], .018, stock.iron);
  rod(fixture, 'Enamel reflector', [0, .008, 0], [0, .087, 0], .154, .065, stock.iron, 24);
  oval(fixture, 'Amber prismatic diffuser', .11, .064, .11, sodium, 0, -.022, 0);
  const porch = new THREE.PointLight(0xffb56b, 12, 10, 2);
  porch.name = 'Sodium porch light'; porch.position.y = -.13; fixture.add(porch);
  const cold = new THREE.Color(0xe1efff), battery = new THREE.Color(0xe9aa7c);
  const phosphor = new THREE.MeshStandardMaterial({ color: 0xc4cfca, emissive: cold });
  box(shack, 'Fluorescent ballast', 1.20, .079, .17, stock.iron, 38.47, eave - .11, mid);
  for (const x of [37.96,38.98]) {
    rod(shack, 'Ballast hanger rod', [x,eave-.078,mid], [x,ridge-.05,mid], .013, .013, stock.iron);
  }
  rod(shack, 'Fluorescent tube', [37.92, eave - .174, mid], [39.02, eave - .174, mid], .022, .022, phosphor, 14);
  const tube = new THREE.SpotLight(cold, 49, 6.2, 1.19, .50, 2);
  tube.name = 'Duty room fluorescent'; tube.position.set(38.47, eave - .24, mid);
  tube.target.position.set(38.94, deck + .12, -1.53); shack.add(tube, tube.target);
  tube.castShadow = true; tube.shadow.mapSize.set(512, 512); tube.shadow.normalBias = .011;
  tube.shadow.camera.near = .12; tube.shadow.autoUpdate = false; tube.shadow.needsUpdate = true;
  const fill = new THREE.PointLight(0xcbd9dc, 5.6, 4.4, 2);
  fill.name = 'Duty desk bounced light'; fill.position.set(39.31, deck + 1.48, -1.75); shack.add(fill);
  const hinge = cabinet.getObjectByName('Compartment 3 hinge')!;
  let shadowAngle = Infinity;
  return {
shell, cabinet, stub, mobile, porch, receiver, lead, light(powered: boolean, time: number) {
      const flutter = .96 + .037 * Math.sin(time * 37) + .025 * Math.sin(time * 71);
      const amber = powered ? flutter * (1 - .29 * Math.max(0, Math.cos(time * 2.63)) ** 36) : 0;
      porch.intensity = 14 * amber; porch.visible = powered; sodium.emissiveIntensity = 1.65 * amber;
      tube.color.copy(powered ? cold : battery); phosphor.emissive.copy(tube.color); fill.color.copy(tube.color);
      tube.intensity = (powered ? 49 : 3.4) * flutter; fill.intensity = powered ? 5.6 : .48;
      phosphor.emissiveIntensity = powered ? 2.2 * flutter : .25;
      if (Math.abs(hinge.rotation.y - shadowAngle) > .025) {
        tube.shadow.needsUpdate = true; shadowAngle = hinge.rotation.y;
      }
    }
};
}

function buildParkedVan(root: THREE.Group, stock: Stock, solid: Solid) {
  const van = buildPickupVan(), doors: THREE.Group[] = [];
  const lining = new THREE.MeshStandardMaterial({ color: 0x1c211e, roughness: .96 });
  // Keep the transit aisle open for a restored player and the ending camera.
  const sides = van.getObjectsByProperty('name', 'Wheel-arched side pressing') as THREE.Mesh<THREE.ExtrudeGeometry, THREE.Material>[];
  const closed = sides[0].geometry, shapes = closed.parameters.shapes;
  const sideShape = (Array.isArray(shapes) ? shapes[0] : shapes).clone();
  const doorBlank = rounded(1.40, 1.39, .036, -.18, 1.08);
  sideShape.holes.push(doorBlank);
  const punched = extrude(sideShape, .035, .004).rotateY(-halfPi);
  const doorSkin = extrude(doorBlank, .031, .003).rotateY(-halfPi);
  for (const side of sides) {
    side.geometry = punched;
    const sign = Math.sign(side.position.x);
    const door = group(van, sign < 0 ? 'Sliding van door' : 'Yard-side cargo door');
    doors.push(door);
    mesh(door, 'Sliding door skin', doorSkin, side.material, side.position.x, 0, 0);
    box(door, 'Dark interior door lining', .029, 1.39, 1.42, lining, sign * .784, 1.075, -.18, .008);
    box(door, 'Interior kick plate', .037, .37, 1.42, lining, sign * .765, .208, -.18, .006);
    box(van, 'Inner rear wheel tub', .10, .72, 1.27, lining, sign * .706, .379, -1.54, .035);
    for (const y of [.55, .74, 1.43]) box(door, 'Pressed internal rib', .019, .038, 1.29, stock.iron, sign * .762, y, -.18, .005);
    for (const part of [...van.children]) {
      if (!(part instanceof THREE.Mesh) || !['Glazing rubber', 'Tinted side glass', 'Door shut line', 'Recessed pull handle', 'Handle grip', 'Side rubbing strip'].includes(part.name)) continue;
      part.geometry.computeBoundingBox();
      const center = part.geometry.boundingBox!.getCenter(new THREE.Vector3()).add(part.position);
      if (center.x * sign < .7 || center.z < -.9 || center.z > .39) continue;
      if (part.name === 'Side rubbing strip') { part.scale.z = .66; part.position.z = -.18; }
      door.add(part);
    }
  }
  closed.dispose();
  for (const name of ['Underframe', 'Load deck']) {
    const panel = van.getObjectByName(name) as THREE.Mesh;
    panel.geometry.computeBoundingBox();
    const length = panel.geometry.boundingBox!.getSize(new THREE.Vector3()).z;
    const front = panel.clone(), end = panel.position.z + length / 2, start = end - length;
    panel.scale.z = (-.90 - start) / length; panel.position.z = (start - .90) / 2;
    front.scale.z = (end - .54) / length; front.position.z = (end + .54) / 2; van.add(front);
  }
  box(van, 'Recessed loading well', 1.69, .029, 1.45, stock.dark, 0, .0145, -.18);
  const yaw = Math.PI - .215, [vx, , vz] = W.driver_van.position;
  van.position.set(...W.driver_van.position); van.rotation.y = yaw; root.add(van);
  const sine = Math.sin(yaw), cosine = Math.cos(yaw);
  for (const [near, far] of [[-2.18, -.91], [.55, 2.18]]) {
    for (let z = near; z < far; z += .32) for (const x of [-.85, 0]) {
      const corners = [[x, z], [x + .85, z], [x, Math.min(far, z + .32)], [x + .85, Math.min(far, z + .32)]];
      const xs = corners.map(([u, v]) => vx + cosine * u + sine * v), zs = corners.map(([u, v]) => vz - sine * u + cosine * v);
      solid('Van body', Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs));
    }
  }
  const axes = van.getObjectsByProperty('name', 'Dipped beam axis');
  function update(dt: number, time: number, power: number, beamYaw: number, shut: number) {
    van.update(dt, time, power);
    axes.forEach((axis, i) => axis.rotation.set(.092, beamYaw - yaw + (i ? 1 : -1) * .018, 0, 'YXZ'));
    doors.forEach((door, i) => {
      const sign = Math.sign(sides[i].position.x);
      door.position.set(sign * .093 * (1 - shut), 0, -1.44 * (1 - shut));
    });
  }
  update(0, 0, .85, -2.25, 0);
  const headlamp = van.localToWorld(new THREE.Vector3(0, .87, 2.164));
  function patrolFeet(mark: ExpansionPoint, feet: THREE.Vector3) {
    // The simulation stops at the van centre. Walk along its yard-side flank
    // until clear of the bumper, then smoothly rejoin the surveyed patrol leg.
    van.worldToLocal(feet.set(...mark));
    const alongSide = Math.max(0, 1.48 - .50 * feet.x) * (1 - smoothstep(Math.abs(feet.z), 2.55, 4.1));
    return feet.set(mark[0] + cosine * alongSide, mark[1], mark[2] - sine * alongSide);
  }
  return { update, headlamp, patrolFeet };
}

function opacityControl(root: THREE.Object3D) {
  const mats = new Map<THREE.Material, { alpha: number; transparent: boolean; depthWrite: boolean }>();
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!(m instanceof THREE.ShaderMaterial)) mats.set(m, { alpha: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite });
    }
  });
  let last = 1;
  return (amount: number) => {
    root.visible = amount > .002;
    if (last === amount) return;
    last = amount;
    for (const [m, original] of mats) {
      m.opacity = amount * original.alpha;
      const transparent = amount < .999 || original.transparent;
      if (m.transparent !== transparent) { m.transparent = transparent; m.needsUpdate = true; }
      m.depthWrite = amount < .999 ? false : original.depthWrite;
    }
  };
}

function shenBootGeometry() {
  // A pinched instep, wider ball and rounded toe leave a narrow welt around the upper.
  const footprint = new THREE.Shape();
  footprint.moveTo(0,-.105);
  footprint.bezierCurveTo(-.032,-.105,-.041,-.098,-.041,-.078);
  footprint.bezierCurveTo(-.042,-.047,-.031,-.023,-.041,.006);
  footprint.bezierCurveTo(-.052,.037,-.052,.069,-.036,.091);
  footprint.quadraticCurveTo(-.023,.108,.004,.108);
  footprint.bezierCurveTo(.030,.107,.043,.087,.046,.065);
  footprint.bezierCurveTo(.052,.027,.039,-.023,.039,-.052);
  footprint.bezierCurveTo(.040,-.089,.042,-.105,0,-.105);
  const sole = extrude(footprint,.022,.0035).rotateX(halfPi);

  // The toe rolls up into the vamp while the heel counter stays almost upright.
  const sections = [ // height, half-width, back and front of each horizontal section
    [.018,.044,-.068,.133], [.033,.047,-.069,.138], [.046,.048,-.067,.129],
    [.062,.046,-.065,.104], [.083,.044,-.062,.062], [.100,.042,-.057,.033],
  ];
  const vamp = new THREE.LatheGeometry(sections.map(([y,r]) => new THREE.Vector2(r,y)), 24);
  const pos = vamp.attributes.position;
  for (let i=0; i<pos.count; i++) {
    const [,width,back,front] = sections[i % sections.length];
    pos.setZ(i, lerp(back,front,(1+pos.getZ(i)/width)/2));
  }
  vamp.computeVertexNormals();
  const ankle = new THREE.LatheGeometry([
    [.041,.085],[.046,.097],[.043,.115],[.044,.134],[.048,.162],[.050,.168],[.049,.176],[.038,.177],
  ].map(([r,y]) => new THREE.Vector2(r,y)), 24).scale(1,1,1.08);
  return { sole, vamp, ankle };
}

function buildRainFigure(root: THREE.Group) {
  const actor = group(root, 'Shen Lan in the rain', ...meeting);
  const coat = createExpansionFinish('cloth', 0x404e52, .44), cuffs = createExpansionFinish('cloth', 0x465153, .35);
  coat.specularIntensity = cuffs.specularIntensity = .36;
  const pants = createExpansionFinish('cloth', 0x454744, .60);
  const bootLeather = createExpansionFinish('rubber', 0x313330, .18);
  bootLeather.specularIntensity = .27; bootLeather.clearcoatRoughness = .54;
  const soleRubber = createExpansionFinish('rubber', 0x202321, .07);
  soleRubber.specularIntensity = .16;
  const footwear = shenBootGeometry();
  const skin = new THREE.MeshPhysicalMaterial({ color: 0x806b5e, roughness: .84, specularIntensity: .20, clearcoat: .05, clearcoatRoughness: .55 });
  const hair = new THREE.MeshPhysicalMaterial({ color: 0x151719, roughness: .74, clearcoat: .12, clearcoatRoughness: .43 });
  const lips = new THREE.MeshStandardMaterial({ color: 0x66504b, roughness: .72 });
  const torso = group(actor, 'Soaked coat and shoulders');
  const profile = [[.49, .234, .157], [.515, .238, .159], [.71, .210, .145], [.94, .186, .126], [1.08, .157, .126],
  [1.22, .171, .136], [1.32, .20, .122], [1.365, .183, .102], [1.409, .085, .081]];
  const coatGeo = new THREE.LatheGeometry(profile.map(([y, r]) => new THREE.Vector2(r, y)), 40), cloth = coatGeo.attributes.position;
  for (let i = 0; i < cloth.count; i++) {
    const x = cloth.getX(i), z = cloth.getZ(i), y = cloth.getY(i), a = Math.atan2(x, z);
    const row = profile[i % profile.length], fold = 1 + (.022 + .044 * (1 - smoothstep(y, .5, 1.28))) * Math.cos(a * 10 + y * 3.5);
    cloth.setXYZ(i, x * fold, y + .008 * Math.cos(6 * a) * (1 - smoothstep(y, .50, .86)), z * row[2] / row[1] * fold);
  }
  coatGeo.computeVertexNormals(); coat.side = THREE.DoubleSide;
  mesh(torso, 'Waterlogged coat with gathered hem', coatGeo, coat);
  wire(torso, 'Front placket', [[.018, .51, .16], [.021, .75, .149], [.025, 1.08, .134], [.044, 1.25, .133], [.063, 1.38, .087]], .007, cuffs);
  const collar = coat.clone();
  collar.color.setHex(0x39464a); collar.clearcoat = .12; collar.specularIntensity = .21;
  for (const s of [-1, 1]) {
    const lapel = new THREE.PlaneGeometry(1,1,3,8), { position, uv } = lapel.attributes;
    for (let i=0; i<position.count; i++) {
      const t=1-uv.getY(i), across=uv.getX(i)-.5, fold=Math.sin(Math.PI*t);
      position.setXYZ(i, s*(.096-.057*t+.013*fold+across*(.048-.030*t)),
        1.398-(s>0 ? .122 : .104)*t+across*.025,
        .055+.083*t+.020*fold+.008*Math.cos(across*Math.PI)*fold);
    }
    lapel.computeVertexNormals();
    mesh(torso, 'Turned collar', lapel, collar);
    wire(torso, 'Pocket welt', [[s * .099, .823, .132], [s * .128, .857, .111], [s * .149, .893, .090]], .006, cuffs);
    wire(torso, 'Shoulder seam', [[s * .079, 1.395, .02], [s * .146, 1.366, .041], [s * .193, 1.323, .031]], .003, cuffs);
  }
  const horn = new THREE.MeshStandardMaterial({ color: 0x44453e, roughness: .57 });
  for (const [y, z] of [[.72, .161], [.91, .141], [1.10, .132], [1.27, .134]]) oval(torso, 'Horn coat button', .008, .008, .003, horn, .028, y, z);
  rod(torso, 'Neck', [0, 1.365, 0], [0, 1.487, 0], .059, .054, skin, 16);
  const head = group(torso, 'Rain face', 0, 1.525, .007);
  const face = new THREE.SphereGeometry(1, 56, 48), pos = face.attributes.position, tones: number[] = [];
  const mound = (x: number, y: number) => Math.exp(-x * x - y * y);
  const widthAt = (ny: number) => .070 + .031 * smoothstep(ny, -.93, .35);
  function faceDepth(x: number, y: number, nz: number) {
    const ax = Math.abs(x);
    const relief = .021 * mound(x / .013, (y - .008) / .044) + .023 * mound(x / .017, (y + .019) / .014)
      + .008 * mound((ax - .019) / .009, (y + .018) / .012) + .011 * mound((ax - .051) / .023, (y + .01) / .028)
      - .011 * mound((ax - .038) / .020, (y - .026) / .013) + .008 * mound((ax - .035) / .027, (y - .043) / .012)
      + .008 * mound(x / .031, (y + .053) / .006) + .006 * mound(x / .024, (y + .062) / .007)
      + .010 * mound(x / .032, (y + .092) / .020);
    return .088 * nz + Math.max(0, nz) * relief;
  }
  function skinZ(x: number, y: number) {
    const ny = y / .134;
    return faceDepth(x, y, Math.sqrt(Math.max(0, 1 - ny * ny - (x / widthAt(ny)) ** 2)));
  }
  const pores = seededRandom(111401);
  for (let i = 0; i < pos.count; i++) {
    const ny = pos.getY(i), nz = pos.getZ(i), y = ny * .134, x = pos.getX(i) * widthAt(ny);
    pos.setXYZ(i, x, y, faceDepth(x, y, nz));
    const orbital = Math.max(0, nz) * mound((Math.abs(x) - .036) / .027, (y - .02) / .018);
    const cheek = Math.max(0, nz) * mound((Math.abs(x) - .057) / .028, (y + .023) / .034);
    const grain = .98 + .035 * pores();
    tones.push(grain - .15 * orbital, grain - .23 * orbital - .085 * cheek, grain - .16 * orbital - .07 * cheek);
  }
  face.setAttribute('color', new THREE.Float32BufferAttribute(tones, 3)); face.computeVertexNormals();
  const complexion = skin.clone(); complexion.vertexColors = true; mesh(head, 'Face in wet lamplight', face, complexion);
  const mouth: XYZ[] = [[-.024, -.055, 0], [-.009, -.057, 0], [.002, -.056, 0], [.012, -.055, 0], [.022, -.054, 0]];
  for (const point of mouth) point[2] = skinZ(point[0], point[1]) + .0008;
  wire(head, 'Closed mouth', mouth, .0013, lips);
  const eye = new THREE.MeshPhysicalMaterial({ color: 0x72665c, roughness: .45, clearcoat: .30 });
  for (const s of [-1, 1]) {
    const eyeX = s * .036, eyeY = .021;
    oval(head, 'Half-lidded eye', .010, .0035, .0023, eye, eyeX, eyeY, skinZ(eyeX, eyeY) + .0008).rotation.y = s * .43;
    oval(head, 'Iris', .0034, .0026, .0011, hair, eyeX, eyeY, skinZ(eyeX, eyeY) + .003);
    const lid: XYZ[] = [[s * .021, .022, 0], [s * .036, .025, 0], [s * .052, .022, 0]];
    const brow: XYZ[] = [[s * .019, .039, 0], [s * .036, .045, 0], [s * .055, .042, 0]];
    for (const point of [...lid, ...brow]) point[2] = skinZ(point[0], point[1]) + .0015;
    wire(head, 'Wet upper lid', lid, .0018, lips);
    wire(head, 'Brow', brow, .0026, hair);
  }
  const scalp = new THREE.SphereGeometry(1, 32, 22), strands = scalp.attributes.position;
  for (let i = 0; i < strands.count; i++) {
    const x = strands.getX(i), y = strands.getY(i), z = strands.getZ(i);
    const fall = 1 - smoothstep(z, -.35, .73);
    strands.setXYZ(i, .106 * x, .083 + y * .072 - (1 - y) * (.108 * fall + .015 * x), -.015 + z * .100 - .027 * fall);
  }
  scalp.computeVertexNormals(); mesh(head, 'Rain-flattened hair', scalp, hair);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
    wire(head, 'Wet strand', [[s * (.056 + i * .008), .094, .066], [s * (.077 + i * .005), .035, .065],
    [s * (.079 + i * .006), -.055, .056], [s * (.068 + i * .008), -.109 - i * .009, .045]], .0017 + i * .0005, hair);
  }
  const hipY = .782, penumbra = contactInk('sole'), arms: THREE.Group[] = [];
  const legs: { hip: THREE.Group; boot: THREE.Group; shadow: THREE.Mesh; side: number }[] = [];
  for (const s of [-1, 1]) {
    const hip = group(actor, 'Walking leg', s*.078, hipY, 0);
    const soleZ = s<0 ? .095 : -.079, ankleX = s<0 ? -.044 : .012;
    const knee: XYZ = [ankleX*.61, -.355, s<0 ? .153 : .013];
    rod(hip, 'Trouser thigh', [0,0,0], knee, .078,.059,pants,16);
    oval(hip, 'Bent trouser knee', .059,.063,.059, pants, ...knee);
    rod(hip, 'Tapered trouser calf', knee, [ankleX,-.642,soleZ], .058,.041,pants,16);
    const boot = group(hip,'Mud-stained ankle boot', ankleX,-hipY,soleZ);
    boot.rotation.y = s<0 ? -.22 : .065;
    mesh(boot,'Shen boot sole',footwear.sole,soleRubber,0,.011,.034).scale.x=s;
    mesh(boot,'Creased boot vamp',footwear.vamp,bootLeather);
    mesh(boot,'Soft ankle upper',footwear.ankle,bootLeather,0,0,-.012);
    const shadow = plaque(actor,'Shen boot contact shadow',.246,.36,penumbra,
      hip.position.x+ankleX+.034*Math.sin(boot.rotation.y),.006,soleZ+.034);
    shadow.rotation.set(-halfPi,0,boot.rotation.y);
    shadow.renderOrder=2; shadow.raycast=()=>{};
    legs.push({hip,boot,shadow,side:s});
    const arm = group(torso, 'Coat sleeve', s * .162, 1.321, .002); arms.push(arm);
    // The sleeve head rolls from the collar over the deltoid, then hangs off the upper arm.
    const rings = [[-.24,.052],[-.15,.057],[-.068,.066],[-.022,.073],[.009,.070],[.032,.057],[.047,.033],[.051,0]];
    const upper = new THREE.LatheGeometry(rings.map(([y,r]) => new THREE.Vector2(r,y)), 24);
    const p = upper.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), drop = smoothstep(y, -.24, .052);
      p.setXYZ(i, p.getX(i) + s * lerp(.062,-.026,drop), y, .93*p.getZ(i) + .025*(1-drop));
    }
    upper.computeVertexNormals();
    mesh(arm, 'Sleeve shoulder', upper, coat);
    const elbow = group(arm, 'Bent raincoat elbow', s * .062, -.238, .025);
    elbow.rotation.set(s > 0 ? -1.0 : -.29, 0, s > 0 ? -.67 : .13);
    oval(elbow, 'Gathered elbow', .052, .053, .050, coat, 0, 0, 0);
    rod(elbow, 'Soaked cuff', [0,0,0], [0,-.214,0], .052, .037, coat, 20);
    rod(elbow, 'Turned cuff hem', [0,-.197,0], [0,-.218,0], .039, .039, cuffs, 20);
    oval(elbow, 'Relaxed fingers', .024, .051, .018, skin, 0, -.247, .006);
    oval(elbow, 'Bent thumb', .011, .025, .011, skin, -s*.017, -.240, .020).rotation.z = s * .24;
  }
  const rim = new THREE.SpotLight(0xafcee4, 3.6, 3.7, .64, .78, 2);
  rim.name = 'Shen cold dawn rim'; rim.position.set(-.96, 2.34, -.73);
  rim.target.position.set(0, 1.13, .02); actor.add(rim, rim.target);
  const fade = opacityControl(actor); actor.visible = false;
  head.rotation.x = .11; head.rotation.z = -.057;
  return {
actor, head, pose(stride: number, opacity: number) {
      fade(opacity);
      rim.intensity = 3.6 * opacity;
      for (const { hip, boot, shadow, side } of legs) {
        const swing=side*.31*stride, lift=.070*Math.max(0,side*stride);
        const sin=Math.sin(swing), cos=Math.cos(swing);
        hip.rotation.x=swing; boot.rotation.x=-swing;
        // Rotate around the hip, then plant the supporting sole at gravel height.
        hip.position.y=hipY*cos+boot.position.z*sin+lift;
        shadow.position.z=boot.position.z*cos-hipY*sin+.034*Math.cos(boot.rotation.y);
        shadow.scale.setScalar(1+lift*1.7);
      }
      arms.forEach((arm, i) => { arm.rotation.x = (i ? -1 : 1) * .18 * stride - (i ? .24 : .065); });
      torso.rotation.set(.083, -.17, -.042 + .013 * stride);
      torso.position.set(.028, -.016 * Math.abs(stride), -.048);
    }
};
}

function buildMountainRim(root: THREE.Group, stock: Stock, solid: Solid) {
  const rim = group(root, 'Mountain forest rim');
  const slope = (x: number, z: number) => deck + .16 * Math.max(0, Math.abs(z) - 10, x - 41, 19 - x)
    + (x <= 19 ? 1.27 * (1 - smoothstep(Math.abs(z), stairSide, 3.8)) : 0);
  const rock = createExpansionFinish('bark', 0x464e46, .49);
  function bank(x0: number, x1: number, z0: number, z1: number) {
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 12, 12).rotateX(-halfPi);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = (x0 + x1) / 2 + p.getX(i), z = (z0 + z1) / 2 + p.getZ(i);
      p.setXYZ(i, x, slope(x, z) - .045, z);
    }
    geo.computeVertexNormals(); mesh(rim, 'Pine litter bank', geo, rock);
  }
  bank(-10, 53, -34, -10); bank(-10, 53, 10, 34);
  bank(-10, 19, -10, -stairSide); bank(-10, 19, stairSide, 10);
  bank(-10, 19, -stairSide, stairSide);
  bank(35, 53, -10, gate.minZ); bank(35, 53, gate.maxZ, 10); bank(41, 53, gate.minZ, gate.maxZ);
  const sites = [[20.65, -10.78, 6.3], [25.14, -11.24, 7.8], [30.20, -12.5, 6.6], [36.67, -10.85, 8.2],
  [42.91, -7.5, 7.4], [44.73, -1.14, 8.6], [43.61, 6.06, 6.3], [38.25, 16.15, 7.6], [29.55, 14.65, 6.7],
  [22.08, 10.98, 7.3], [30.99, -5.65, 5.6], [23.19, -7.66, 5.1]];
  const trees = sites.map(([x, z, height], i) => {
    const tree = buildMountainPine(7409 + i * 317, height);
    if (i < 10) batchDistantBranches(tree);
    tree.position.set(x, slope(x, z) - (i < 10 ? .045 : 0), z); tree.rotation.y = i * 2.39; rim.add(tree);
    if (i >= 10) solid('Pine bole', x - .14, x + .14, z - .14, z + .14);
    return tree;
  });
  // Dark, broken terrain behind the individual wet crowns closes the gaps at eye level.
  const peaks: number[] = [], r = seededRandom(1911);
  const heights = Array.from({ length: 96 }, (_, i) => 6.2 + 1.8 * Math.sin(i * .32) + 2.5 * Math.sin(i * .13) + r() * .9);
  for (let i = 0; i < 96; i++) {
    const j = (i + 1) % 96, a = i * tau / 96, b = (i + 1) * tau / 96;
    const x0 = 31 + 43 * Math.cos(a), z0 = 43 * Math.sin(a), x1 = 31 + 43 * Math.cos(b), z1 = 43 * Math.sin(b);
    peaks.push(x0, -2, z0, x0, heights[i], z0, x1, heights[j], z1, x0, -2, z0, x1, heights[j], z1, x1, -2, z1);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(peaks, 3));
  const nightRidge = new THREE.Color(0x101b20), dawnRidge = new THREE.Color(0x687b86);
  const ridge = mesh(rim, 'Far mountain ridgeline', geo, new THREE.MeshBasicMaterial({ color: nightRidge, side: THREE.DoubleSide, fog: false }));
  ridge.castShadow = ridge.receiveShadow = false;
  // A short concrete verge follows the mountain road beyond the red and white boom.
  box(rim, 'Mountain road verge', 8.20, .15, .21, stock.concrete, 39.17, deck + .018, 9.48);
  return (time: number, dawn = 0) => {
    ridge.material.color.lerpColors(nightRidge, dawnRidge, dawn);
    trees.forEach((tree, i) => tree.update(time + i * .37));
  };
}

// At the perimeter, adjacent whorls share a moving pivot. Keep the original needle and wood
// geometry, silhouette and materials, with three draws per crown section instead of three per whorl.
function batchDistantBranches(tree: THREE.Group) {
  tree.updateMatrixWorld(true);
  const whorls = tree.children.filter(o => o instanceof THREE.Group);
  const local = new THREE.Matrix4();
  for (let i = 0; i < whorls.length; i += 4) {
    const section = whorls.slice(i, i + 4);
    if (section.length === 1) continue;
    const pivot = section[0], inverse = pivot.matrixWorld.clone().invert();
    for (const name of ['Woody boughs', 'Needle sprays', 'Needle fans']) {
      const parts = section.map(tier => tier.getObjectByName(name) as THREE.Mesh);
      const geometry = mergeGeometries(parts.map(part => part.geometry.applyMatrix4(local.multiplyMatrices(inverse, part.matrixWorld))));
      mesh(pivot, name, geometry, parts[0].material);
      for (const part of parts) { part.removeFromParent(); part.geometry.dispose(); }
    }
  }
}

function buildWeather(root: THREE.Group) {
  const skyMat = new THREE.ShaderMaterial({
side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { horizon: { value: new THREE.Color('#0e151c') }, zenith: { value: new THREE.Color('#06090d') }, dawn: { value: 0 } },
    vertexShader: `varying vec3 direction;
      void main(){ direction=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=p.xyww; }`,
    fragmentShader: `varying vec3 direction; uniform vec3 horizon,zenith; uniform float dawn;
      void main(){
        vec3 d=normalize(direction); float t=smoothstep(-.025,.87,d.y);
        float cloud=.91+.075*sin(18.*d.y+3.4*d.z+sin(8.*d.x))+.025*sin(41.*d.y-7.*d.x);
        vec3 steel=mix(vec3(.39,.51,.62),vec3(.14,.23,.35),t);
        vec3 sky=mix(mix(horizon,zenith,t),steel,dawn);
        // A break below the eastern cloud deck catches light before the yard does.
        float east=smoothstep(-.22,.88,d.x);
        float height=d.y-.145-.019*sin(5.*d.z+1.3*d.x);
        float bank=exp(-height*height/.012)*east;
        vec3 ochre=mix(vec3(.30,.177,.091),vec3(1.0,.67,.37),dawn);
        sky=mix(sky,ochre,bank*(.045+.84*smoothstep(0.,.31,dawn)));
        sky*=cloud*smoothstep(-.30,-.018,d.y);
        gl_FragColor=vec4(sky,1.);
        #include <colorspace_fragment>
      }`});
  const sky = mesh(root, 'Cold overcast sky', new THREE.SphereGeometry(58, 48, 20), skyMat, 30, deck, 0);
  sky.renderOrder = -100; sky.frustumCulled = false; sky.castShadow = sky.receiveShadow = false;
  const nightFill = new THREE.Color(0xa4bfd4), dawnFill = new THREE.Color(0xd2e3ef);
  const nightGround = new THREE.Color(0x535951), dawnGround = new THREE.Color(0x968c7c);
  const fill = new THREE.HemisphereLight(nightFill, nightGround, .73); fill.name = 'Mountain skylight'; root.add(fill);
  const skyLight = new THREE.DirectionalLight(0xaec9dc, .48);
  skyLight.name = 'Cloud bank over the yard'; skyLight.position.set(38, 15, 6); skyLight.target.position.set(28, deck, 0);
  skyLight.castShadow = true; Object.assign(skyLight.shadow.camera, { left: -14, right: 14, top: 13, bottom: -13, near: 1, far: 37 });
  skyLight.shadow.camera.updateProjectionMatrix(); skyLight.shadow.mapSize.set(1024, 1024);
  skyLight.shadow.bias = -.00028; skyLight.shadow.normalBias = .018; root.add(skyLight, skyLight.target);
  skyLight.shadow.autoUpdate = false; skyLight.shadow.needsUpdate = true;
  let shadowTime = -Infinity;

  const positions: number[] = [], tips: number[] = [], r = seededRandom(5710);
  for (let i = 0; i < 2200; i++) {
    const x = (r() - .5) * 24, y = r() * 8.8, z = (r() - .5) * 25;
    positions.push(x, y, z, x, y, z); tips.push(0, 1);
  }
  const field = new THREE.BufferGeometry();
  field.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); field.setAttribute('tip', new THREE.Float32BufferAttribute(tips, 1));
  const rainMat = new THREE.ShaderMaterial({
transparent: true, depthWrite: false, uniforms: {
      clock: { value: 0 }, amount: { value: 1 }, center: { value: new THREE.Vector2(29, 0) }, vanXZ: { value: new THREE.Vector2(W.driver_van.position[0], W.driver_van.position[2]) },
      headlamp: { value: new THREE.Vector3() }, vanYaw: { value: 0 }, vanPower: { value: 0 },
      lantern: { value: new THREE.Vector3() }, lampYaw: { value: 0 }, lampPower: { value: 0 }, porch: { value: 1 },
      porchSocket: { value: porchSocket },
    }, vertexShader: `attribute float tip; uniform float clock,amount,vanPower,vanYaw,lampPower,lampYaw,porch;
    uniform vec2 center,vanXZ; uniform vec3 headlamp,lantern,porchSocket; varying float brightness,warmth;
    float cone(vec3 d,float yaw,float reach) {
      float dist=length(d);
      return smoothstep(.88,.985,dot(normalize(d+.0001),vec3(sin(yaw),-.06,cos(yaw))))*(1.-smoothstep(1.,reach,dist));
    }
    void main(){
      float seed=fract(position.y*13.87+position.z*.43);
      float h=mod(position.y-clock*(5.4+2.6*seed),8.8)+tip*(.13+.14*seed);
      vec3 p=vec3(position.x+center.x+.105*h,1.82+h,position.z+center.y-.16*h);
      float lamp=vanPower*cone(p-headlamp,vanYaw,13.)+lampPower*cone(p-lantern,lampYaw,8.);
      lamp+=porch*(1.-smoothstep(.4,4.3,length(p-porchSocket)));
      warmth=clamp(lamp,0.,1.);
      brightness=amount*(.09+.43*warmth)*(.50+.50*seed)*(.40+.60*tip)*smoothstep(0.,.17,h);
      vec2 v=p.xz-vanXZ;
      vec2 bay=vec2(-.97698*v.x-.21335*v.y,.21335*v.x-.97698*v.y);
      bool sheltered=(p.x>34.46 && p.x<41.36 && p.z> -4.79 && p.z<2.79 && p.y<5.0)
        || (p.x>21.74 && p.x<24.86 && p.z> -3.07 && p.z<.99 && p.y<4.98-.12*(p.z+1.04))
        || (p.x>25.67 && p.x<30.13 && p.z>5.65 && p.z<8.20 && p.y<4.12)
        || (abs(bay.x)<.85 && abs(bay.y)<2.12 && p.y<3.74);
      if(sheltered || p.x<19.) brightness=0.;
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`, fragmentShader: `varying float brightness,warmth; void main(){
      gl_FragColor=vec4(mix(vec3(.29,.37,.43),vec3(.84,.72,.48),warmth),brightness);
      #include <colorspace_fragment>
    }`});
  const rain = new THREE.LineSegments(field, rainMat); rain.name = 'Wind-driven courtyard rain'; rain.frustumCulled = false;
  rain.renderOrder = 3; root.add(rain);
  const mistMat = new THREE.ShaderMaterial({
side: THREE.DoubleSide, transparent: true, depthWrite: false,
    uniforms: { clock: { value: 0 }, amount: { value: .45 } }, vertexShader: `varying vec2 st; varying vec3 world;
      void main(){st=uv;world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
    fragmentShader: `varying vec2 st; varying vec3 world; uniform float clock,amount;
      float hash(vec2 p){return fract(sin(dot(p,vec2(19.19,73.41)))*43758.545);}
      float noise(vec2 p){vec2 b=floor(p),f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(hash(b),hash(b+vec2(1,0)),f.x),mix(hash(b+vec2(0,1)),hash(b+vec2(1)),f.x),f.y);}
      void main(){vec2 flow=vec2(.66*world.x+.43*world.z-clock*.19,world.y*1.71+clock*.037);
        float density=.64*noise(flow)+.36*noise(2.37*flow);
        vec2 edge=smoothstep(vec2(0.),vec2(.15),st)*smoothstep(vec2(0.),vec2(.20),1.-st);
        gl_FragColor=vec4(.20,.26,.30,amount*.43*edge.x*edge.y*(1.-st.y)*density);
        #include <colorspace_fragment>
      }`});
  for (const [x, z, yaw, w, h] of [[28.8, -7.6, .09, 16, 1.72], [29.4, 6.8, -.16, 10.2, 1.15], [31.2, -2.4, .71, 7.7, .98], [40.7, 7.5, -.19, 10.8, 2.18]]) {
    const bank = mesh(root, 'Drifting mountain mist', new THREE.PlaneGeometry(w, h), mistMat, x, deck + h / 2, z);
    bank.rotation.y = yaw; bank.castShadow = bank.receiveShadow = false; bank.renderOrder = 2;
  }
  return {
    sky, rain: rainMat.uniforms, dispose: () => skyLight.dispose(), update(x: number, z: number, dt: number, time: number, water: number, mist: number, dawn: number) {
      const u = rainMat.uniforms, center = u.center.value;
      center.set(damp(center.x, clamp(x, 27, 32), 2.3, dt), damp(center.y, clamp(z, -2.3, 2.3), 2.3, dt));
      u.clock.value = mistMat.uniforms.clock.value = time; u.amount.value = water; rain.visible = water > .001;
      mistMat.uniforms.amount.value = mist; skyMat.uniforms.dawn.value = dawn;
      fill.color.lerpColors(nightFill,dawnFill,dawn); fill.groundColor.lerpColors(nightGround,dawnGround,dawn);
      fill.intensity = .73 + 2.27 * dawn;
      skyLight.intensity = .48 + 1.12 * dawn;
      if (time < shadowTime || time - shadowTime >= .20) { skyLight.shadow.needsUpdate = true; shadowTime = time; }
    }
};
}

function buildRidgeLights(root: THREE.Group) {
  const lights = group(root, 'Approaching ridge patrol');
  function beacon(side: 'red' | 'blue', color: number, offset: number) {
    const name = 'Ridge ' + side + ' beacon';
    const gateIntensity = side === 'red' ? 540 : 480;
    const light = new THREE.SpotLight(color, 0, 26, .50, .78, 2); light.name = name; light.position.x = offset;
    lights.add(light); root.add(light.target);
    const lens = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const dome = oval(lights, name + ' lens', .095, .061, .075, lens, offset, 0, 0);
    return (power: number, frame?: Act5EndingFrame, seconds = 0) => {
      lens.opacity = power;
      light.intensity = power * (frame?.ending === 'act5_full_reckoning' ? gateIntensity : 115);
      if (!frame) return;
      const pass = Math.sin(seconds * 1.7 + offset);
      if (frame.ending === 'act5_dawn_witness') {
        const [x,y,z] = W.pine_shadow.position;
        dome.position.set(offset, 0, 0);
        light.position.set(offset, 1, 0); light.angle = .50;
        light.target.position.set(x + .52 + 1.25*pass, y + .30 + .22*pass, z + .65);
        return;
      }
      const [x,y,z] = W.road_barrier.position;
      const dawn = smoothstep(frame.seconds, 4, 6.3);
      // The grille lamp skims the painted face while the roof lamp catches the top rail.
      if (side === 'red') {
        light.position.set(offset - .52, -.86, .64); light.angle = .43 - .17*dawn;
        light.target.position.set(x + .375, y + .94 + .13*pass, z - 1.48 + .96*pass - .36*dawn);
      } else {
        light.angle = .50 - .16*dawn;
        light.target.position.set(x + .41, y + .96 + .28*pass + .5*dawn, z - .55 + 1.55*pass + 1.4*dawn);
      }
      dome.position.copy(light.position);
    };
  }
  const red = beacon('red', 0xf03d4c, -.34), blue = beacon('blue', 0x487dff, .34);
  const sweep = new THREE.SpotLight(0xdae7ec, 0, 25, .30, .65, 2);
  sweep.name = 'Patrol headlights'; sweep.position.y = -.28; lights.add(sweep); root.add(sweep.target); lights.visible = false;
  return (frame: Act5EndingFrame | null, dossierTime?: number) => {
    const pos = frame?.patrolPosition;
    lights.visible = !!pos && frame?.ending !== 'act5_hushed_disappearance';
    if (!lights.visible || !pos || !frame) { red(0); blue(0); sweep.intensity = 0; return; }
    lights.position.copy(pos);
    const time = dossierTime ?? frame.seconds;
    const levels = dossierTime === undefined ? frame : samplePatrolBeacons(frame.ending,time);
    red(levels.patrolRed,frame,time); blue(levels.patrolBlue,frame,time);
    if (frame.patrolAim) sweep.target.position.copy(frame.patrolAim);
    if (dossierTime !== undefined && frame.patrolAim) sweep.target.position.x += 1.35 * Math.sin((dossierTime-frame.seconds) * .86);
    sweep.intensity = frame.patrolHeadlights * 70;
  };
}

// FpsController raycasts only the supplied roots. A pane can transmit light while still
// preventing the player from reaching a phone or a switch on the other side of the wall.
function installOutdoorPicking(targets: Iterable<THREE.Object3D>, shell: THREE.Group) {
  const walls: THREE.Mesh[] = [];
  shell.traverse(o => { if (o instanceof THREE.Mesh) walls.push(o); });
  const candidates: THREE.Intersection[] = [], obstacles: THREE.Intersection[] = [];
  function visible(hit: THREE.Intersection) {
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) if (!o.visible) return false;
    return true;
  }
  for (const target of targets) {
    const surfaces: THREE.Mesh[] = [];
    target.traverse(o => { if (o instanceof THREE.Mesh) surfaces.push(o); });
    target.raycast = (ray, hits) => {
      if (target.userData.interactable && target.visible) {
        candidates.length = 0;
        ray.intersectObjects(surfaces, false, candidates);
        const hit = candidates.find(visible);
        if (hit) {
          obstacles.length = 0;
          ray.intersectObjects(walls, false, obstacles);
          if (!obstacles.length || hit.distance <= obstacles[0].distance + .001) hits.push(hit);
        }
      }
      // Raycaster normally descends even invisible groups, including a cabinet's locked evidence.
      return false;
    };
  }
}

/** Owns its scene subtree, collision boxes and live pick list. Show it when handing off at EXIT-00. */
export function buildAct5World(scene: THREE.Scene): Act5World {
  const root = new ExpansionGroup();
  root.name = 'Act 5 · 井口雨夜';
  root.visible = false;
  const colliders: ColliderBox[] = [], interactables: THREE.Object3D[] = [];
  const picks = new Map<THREE.Object3D, { def: Act5InteractableDef; enabled: boolean }>();
  let cinematic = false;
  const solid: Solid = (id, minX, maxX, minZ, maxZ) => { colliders.push({ id, minX, maxX, minZ, maxZ, active: false }); };
  const register: Register = (object, id, kind, waypoint, label, targetId) => {
    const site = W[waypoint];
    if (site.roomId !== 'SUR-08' && site.roomId !== 'GATE-09') throw new Error('Act 5 requires an exterior waypoint');
    const def: Act5InteractableDef = { id, kind, waypoint, roomId: site.roomId, label: label ?? site.label, targetId: targetId ?? waypoint };
    object.name = id;
    picks.set(object, { def, enabled: true });
  };
  function syncPicks() {
    interactables.length = 0;
    for (const [object, { def, enabled }] of picks) {
      if (root.visible && !cinematic && enabled) {
        object.userData.interactable = def;
        interactables.push(object);
      } else delete object.userData.interactable;
    }
  }
  const stock = yardStock();
  stock.sheet.side = THREE.DoubleSide;
  const puddles = buildYardFloor(root);
  const bell = buildShaft(root, stock, solid);
  buildPerimeter(root, stock, solid, register);
  const breaker = buildYardProps(root, stock, solid, register);
  const shack = buildGatehouse(root, stock, solid, register);
  const van = buildParkedVan(root, stock, solid);
  const driver = buildSurfaceDriver(), shen = buildRainFigure(root);
  root.add(driver);
  driver.visible = false;
  register(shen.actor, 'act5_shen_rain', 'intercom_shen', 'shaft_awning', '在雨棚下和沈岚说话');
  register(bell, 'act5_shen_rain', 'intercom_shen', 'shaft_awning', '轻拉梯铃，招呼沈岚');
  bell.name = 'Stairwell bell pull';
  installOutdoorPicking(picks.keys(), shack.shell);
  const shenPick = picks.get(shen.actor)!, stubPick = picks.get(shack.stub)!, phonePick = picks.get(shack.mobile)!;
  const bellPick = picks.get(bell)!;
  bellPick.enabled = shenPick.enabled = stubPick.enabled = phonePick.enabled = false;
  const wind = buildMountainRim(root, stock, solid);
  const weather = buildWeather(root), patrolLights = buildRidgeLights(root);
  // Merge static unnamed opaque leaf meshes and prune tiny (<18cm) shadow casters for Act 5 smoothness.
  {
    const skipRe = /hinge|door|leaf|cabinet|van|driver|shen|bell|phone|stub|barrier|breaker|patrol|lantern|searchlight|beam|wind|pine|rain|puddle|stool/i;
    const mergeSubtree = (room: THREE.Object3D) => {
      room.updateWorldMatrix(true, true);
      const invRoom = room.matrixWorld.clone().invert();
      const rel = new THREE.Matrix4();
      const buckets = new Map<string, THREE.Mesh[]>();
      const collect = (node: THREE.Object3D, skip: boolean) => {
        const skipHere = skip || Boolean(node.userData.interactable) || (node !== room && skipRe.test(node.name));
        for (const obj of [...node.children]) {
          if (obj instanceof THREE.Group) { collect(obj, skipHere); continue; }
          if (skipHere || !(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh || obj.name || obj.children.length ||
              obj.userData.interactable || Array.isArray(obj.material) || obj.material.transparent || obj.material.visible === false) continue;
          const g = obj.geometry;
          if (!g || !g.attributes.position || !g.attributes.normal) continue;
          const key = [obj.material.uuid, obj.castShadow ? 1 : 0, obj.receiveShadow ? 1 : 0, Object.keys(g.attributes).sort().join(',')].join('|');
          const list = buckets.get(key);
          if (list) list.push(obj); else buckets.set(key, [obj]);
        }
      };
      collect(room, false);
      for (const list of buckets.values()) {
        if (list.length < 2) continue;
        const first = list[0];
        const keepIndex = list.every(m => Boolean(m.geometry.index));
        const parts = list.map(m => { rel.multiplyMatrices(invRoom, m.matrixWorld); const c = (!keepIndex && m.geometry.index) ? m.geometry.toNonIndexed() : m.geometry.clone(); c.applyMatrix4(rel); return c; });
        const merged = mergeGeometries(parts, false);
        for (const p of parts) p.dispose();
        if (!merged) continue;
        const combined = new THREE.Mesh(merged, first.material);
        combined.castShadow = first.castShadow; combined.receiveShadow = first.receiveShadow;
        for (const m of list) m.removeFromParent();
        room.add(combined);
      }
    };
    for (const child of [...root.children]) {
      if (child instanceof THREE.Group && !skipRe.test(child.name)) mergeSubtree(child);
    }
    const b = new THREE.Box3(), s = new THREE.Vector3();
    root.updateWorldMatrix(true, true);
    root.traverse(node => {
      if (!(node instanceof THREE.Mesh) || node instanceof THREE.InstancedMesh || !node.castShadow) return;
      const g = node.geometry;
      if (!g) return;
      if (!g.boundingBox) g.computeBoundingBox();
      if (!g.boundingBox) return;
      b.copy(g.boundingBox).applyMatrix4(node.matrixWorld);
      b.getSize(s);
      if (Math.max(s.x, s.y, s.z) < 0.18) node.castShadow = false;
    });
  }
  // Gameplay stops rendering when the dossier opens. Keep its actual final camera and
  // light sources for the two dawn vistas, without replaying the ending or its cues.
  let dossierFrame: Act5EndingFrame | null = null, dossierRequest = 0;
  function stopDossier() {
    dossierFrame = null;
    if (dossierRequest) cancelAnimationFrame(dossierRequest);
    dossierRequest = 0;
  }
  weather.sky.onAfterRender = (renderer, _, camera) => {
    const frame = dossierFrame;
    if (!frame || dossierRequest || renderer.getRenderTarget() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const host = renderer.domElement.parentElement;
    const start = performance.now();
    let last = start, screen: Element | null = null;
    const redraw = (now: number) => {
      screen ??= host?.querySelector('.ending-screen') ?? null;
      if (!screen?.isConnected || !root.visible || dossierFrame !== frame) { stopDossier(); return; }
      dossierRequest = requestAnimationFrame(redraw);
      if (document.hidden || now - last < 1000 / 15) return;
      const seconds = frame.seconds + (now - start) / 1000;
      patrolLights(frame, seconds); puddles(seconds, frame.rain);
      weather.update(camera.position.x, camera.position.z, (now-last)/1000, seconds, frame.rain, frame.mist, 1);
      last = now;
      renderer.render(scene, camera);
    };
    dossierRequest = requestAnimationFrame(redraw);
  };
  const fadeDriver = opacityControl(driver), lampAxis = driver.getObjectByName('Searchlight aim')!;
  const searchlight = driver.getObjectByName('Industrial searchlight') as THREE.SpotLight;
  searchlight.position.set(0, 0, 0);
  const cone = driver.getObjectByName('Industrial searchlight rain mist') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  const worldRotation = new THREE.Quaternion(), parentRotation = new THREE.Quaternion(), rotation = new THREE.Euler(0, 0, 0, 'YXZ');
  const rain = weather.rain;
  rain.headlamp.value.copy(van.headlamp);
  const lastFeet = new THREE.Vector3(), feet = new THREE.Vector3();
  let tracking = false, waiting = false, departure = Infinity;
  const path = new THREE.CatmullRomCurve3([new THREE.Vector3(...meeting), new THREE.Vector3(26.18, deck, -2.02),
  new THREE.Vector3(28.83, deck, -2.48), new THREE.Vector3(...W.pine_shadow.position), new THREE.Vector3(30.09, deck, -6.35)]);
  const tangent = new THREE.Vector3(), location = new THREE.Vector3();

  function turnToward(from: number, to: number, dt: number) {
    return from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * (1 - Math.exp(-8 * dt));
  }
  function drawDriver(position: THREE.Vector3Like, yaw: number, beamYaw: number, walking: number, alert: number, alpha: number, dt: number, time: number) {
    driver.update({ position, yaw, walking, alert, dt, time });
    // The lantern hangs from an articulated arm. Aim the optic in world space after posing the wrist.
    lampAxis.parent!.getWorldQuaternion(parentRotation);
    worldRotation.setFromEuler(rotation.set(.085, beamYaw, 0, 'YXZ'));
    lampAxis.quaternion.copy(parentRotation.invert()).multiply(worldRotation);
    fadeDriver(alpha);
    searchlight.intensity *= alpha;
    cone.material.uniforms.gain.value *= alpha;
    searchlight.getWorldPosition(rain.lantern.value);
    rain.lampYaw.value = beamYaw;
    rain.lampPower.value = alpha;
  }
  function drawVan(dt: number, time: number, headlights: number, yaw: number, door: number) {
    van.update(dt, time, headlights, yaw, door);
    rain.vanYaw.value = yaw;
    rain.vanPower.value = headlights;
  }
  function drawMeeting(available: boolean, left: boolean, player: ExpansionPoint, dt: number) {
    if (available) {
      if (!waiting) {
        shen.actor.position.set(...meeting);
        shen.actor.rotation.y = -.98;
      }
      waiting = true;
      departure = Infinity;
      const toward = Math.atan2(player[0] - meeting[0], player[2] - meeting[2]);
      shen.actor.rotation.y = turnToward(shen.actor.rotation.y, toward, dt * .32);
      const delta = toward - shen.actor.rotation.y;
      const gaze = clamp(Math.atan2(Math.sin(delta), Math.cos(delta)), -.57, .57);
      shen.head.rotation.y = turnToward(shen.head.rotation.y, gaze + .10, dt);
      shen.pose(0, 1);
      return;
    }
    if (waiting && left) departure = 0;
    waiting = false;
    if (!left || departure >= 5) {
      departure = Infinity;
      shen.pose(0, 0);
      return;
    }
    departure = Math.min(5, departure + dt);
    const t = smoothstep(departure, 0, 5);
    path.getPointAt(t, location);
    path.getTangentAt(t, tangent);
    shen.actor.position.copy(location);
    shen.actor.rotation.y = turnToward(shen.actor.rotation.y, Math.atan2(tangent.x, tangent.z), dt);
    shen.head.rotation.y = turnToward(shen.head.rotation.y, 0, dt);
    const stride = Math.sin(departure * 6.3) * Math.sqrt(Math.sin(Math.PI * t));
    shen.pose(stride, 1 - smoothstep(t, .68, 1));
  }
  function setVisible(visible: boolean) {
    if (root.disposed) return;
    if (!visible) {
      stopDossier();
      tracking = waiting = false;
      departure = Infinity;
      cinematic = false;
    }
    root.visible = visible;
    for (const box of colliders) box.active = visible;
    syncPicks();
  }
  function update(state: Act5State, player: ExpansionPoint, dt: number, nowSec: number) {
    if (!root.visible || root.disposed || (cinematic && state.ending !== 'none')) return;
    if (dossierFrame) stopDossier();
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0, time = Number.isFinite(nowSec) ? nowSec : 0;
    const playing = state.route !== null && state.ending === 'none', wasCinematic = cinematic;
    cinematic = state.ending !== 'none';
    patrolLights(null);
    const lit = !state.yardBreakerOff;
    breaker.setPowered(lit, step);
    shack.cabinet.setThirdDoorOpen(state.gateCabinetUnlocked, step);
    shack.light(lit, time);
    rain.porch.value = Number(lit);
    shack.stub.visible = state.gateCabinetUnlocked;
    shack.mobile.visible = shack.stub.visible && !state.evidence.includes('ITEM-PLAYER-PHONE');
    shack.receiver.rotation.z = state.gateLineConnected && !state.guCallSource ? .028 * Math.sin(time * 52) * Math.max(0, Math.cos(time * 2.1)) : 0;
    shack.lead.rotation.z = state.gateLineConnected ? 2.51 : 0;
    const meet = playing && state.route === 'SEAL_CHEN' && state.shenOutcome === 'waiting';
    const left = playing && state.route === 'SEAL_CHEN' && state.shenOutcome !== 'absent' && !meet;
    drawMeeting(meet, left, player, step);
    if (wasCinematic !== cinematic || shenPick.enabled !== meet ||
      stubPick.enabled !== shack.stub.visible || phonePick.enabled !== shack.mobile.visible) {
      bellPick.enabled = shenPick.enabled = meet;
      stubPick.enabled = shack.stub.visible;
      phonePick.enabled = shack.mobile.visible;
      syncPicks();
    }
    const pose = getVanPatrolPose(state);
    drawVan(step, time, playing ? .87 : 0, pose.headlightYaw, 0);
    if (playing) {
      van.patrolFeet(pose.position, feet);
      const speed = tracking && step > 0 ? feet.distanceTo(lastFeet) / step : 0;
      const yaw = tracking ? turnToward(driver.rotation.y, pose.beamYaw, step) : pose.beamYaw;
      drawDriver(feet, yaw, pose.beamYaw, Math.min(1, speed), state.vanPatrol.detection / 100, 1, step, time);
      lastFeet.copy(feet);
    } else {
      driver.visible = false;
      rain.lampPower.value = 0;
    }
    tracking = playing;
    wind(time);
    puddles(time, 1);
    weather.update(player[0], player[2], step, time, 1, .48, 0);
  }
  function applyEndingFrame(frame: Act5EndingFrame, dt: number, nowSec: number) {
    if (root.disposed) return;
    if (dossierFrame) stopDossier();
    if (frame.ending !== 'act5_hushed_disappearance' && frame.seconds >= ACT5_ENDING_DURATIONS[frame.ending]) dossierFrame = frame;
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0, time = Number.isFinite(nowSec) ? nowSec : frame.seconds;
    if (!cinematic) {
      cinematic = true;
      syncPicks();
    }
    tracking = waiting = false;
    departure = Infinity;
    drawVan(step, time, frame.vanHeadlights, frame.vanHeadlightYaw, frame.vanDoor);
    if (frame.driver) {
      const p = frame.driver;
      drawDriver(p, p.yaw, p.yaw, Math.abs(p.stride), 1, p.opacity, step, time);
    } else {
      driver.visible = false;
      rain.lampPower.value = 0;
    }
    if (frame.shen) {
      shen.actor.position.copy(frame.shen);
      shen.actor.rotation.y = frame.shen.yaw;
      shen.head.rotation.y = 0;
      shen.pose(frame.shen.stride, frame.shen.opacity);
    } else shen.pose(0, 0);
    patrolLights(frame, dossierFrame?.seconds);
    puddles(time, frame.rain);
    const dawn = frame.ending === 'act5_hushed_disappearance' ? 0 : smoothstep(frame.exposure, .34, 1);
    wind(time,dawn);
    weather.update(frame.camera.x, frame.camera.z, step, time, frame.rain, frame.mist, dawn);
  }
  setMountainReflections(root);
  scene.add(root);
  root.updateMatrixWorld(true);
  return {
    root, colliders, interactables, setVisible, getGroundHeight, getOutdoorSurface, isInOutdoorCover, update, applyEndingFrame,
    dispose() {
      if (root.disposed) return;
      setVisible(false);
      weather.dispose();
      root.dispose();
      root.clear();
      picks.clear();
      colliders.length = 0;
    },
  };
}
