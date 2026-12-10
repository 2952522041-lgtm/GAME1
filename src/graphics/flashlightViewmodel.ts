import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { FlashlightMode } from '../types';

export const VIEWMODEL_LAYER = 1;
export type InteractImpulse = 'pick' | 'crank' | 'hit';

/** Gait is in radians, bob in metres and wrist/shake in camera-local radians. */
export interface HandMotion {
  gait: number;
  bob: number;
  sprint: number;
  crouch: number;
  breath: number;
  shakePitch: number;
  shakeYaw: number;
  wristPitch: number;
  wristYaw: number;
  wallDistance: number;
}

const { clamp, damp, smoothstep } = THREE.MathUtils;
const TAU = 2 * Math.PI;
const LENS_DEPTH = 0.117;
const CLOTH_SIDES = 24;
const HALOGEN_GLASS = new THREE.Color(0xffc486);
const UV_GLASS = new THREE.Color(0x653bce);
type Point = [number, number, number];
type Section = [x: number, y: number, z: number, width: number, thickness: number];
type Finish = THREE.MeshStandardMaterial;

function mesh(parent: THREE.Object3D, name: string, geometry: THREE.BufferGeometry, material: Finish | Finish[]) {
  const part = new THREE.Mesh(geometry, material);
  part.name = name;
  parent.add(part);
  return part;
}

// The lathe stations run from tail to nose in metres. Every optic shares the -Z axis.
function turned(parent: THREE.Object3D, name: string, material: Finish, stations: [number, number][]) {
  const geometry = new THREE.LatheGeometry(stations.map(([depth, radius]) => new THREE.Vector2(radius, depth)), 48);
  return mesh(parent, name, geometry.rotateX(-Math.PI / 2), material);
}

function cord(parent: THREE.Object3D, name: string, material: Finish, points: Point[], radius: number) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  return mesh(parent, name, new THREE.TubeGeometry(curve, 28, radius, 6, false), material);
}

// Tileable material-space patterns keep the machining and weave fixed to the surface.
function surfaceMap(name: string, sample: (u: number, v: number) => number, repeatX: number, repeatY: number) {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.round(255 * clamp(sample(x / size, y / size), 0, 1));
      data[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, size, size);
  map.name = name;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

/** Cross-sections follow the bend of a sewn piece. Width stays across the knuckles. */
function sewnForm(sections: Section[], widthAxis: Point, sides: number, folds = 0) {
  const positions: number[] = [], colors: number[] = [], uvs: number[] = [], indices: number[] = [];
  const centers = sections.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const tangent = new THREE.Vector3(), across = new THREE.Vector3(), up = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < sections.length; i++) {
    const [, , , width, thickness] = sections[i];
    tangent.subVectors(centers[Math.min(i + 1, centers.length - 1)], centers[Math.max(i - 1, 0)]).normalize();
    across.set(...widthAxis);
    across.addScaledVector(tangent, -tangent.dot(across)).normalize();
    up.crossVectors(tangent, across);
    for (let j = 0; j <= sides; j++) {
      const a = TAU * j / sides;
      const gather = 1 + folds * (Math.sin(5 * a + i * 0.4) + 0.5 * Math.cos(7 * a - i * 0.6));
      p.copy(centers[i]).addScaledVector(across, width * Math.cos(a) * gather)
        .addScaledVector(up, thickness * Math.sin(a) * gather);
      positions.push(p.x, p.y, p.z);
      const wear = 0.88 + 0.10 * Math.cos(3 * a - i * 0.37) + 0.06 * Math.sin(7 * a + i);
      colors.push(wear, wear * 0.99, wear * 0.97);
      uvs.push(j / sides, i / (sections.length - 1));
      if (j === sides || i === sections.length - 1) continue;
      const k = i * (sides + 1) + j, next = k + sides + 1;
      indices.push(k, k + 1, next, k + 1, next + 1, next);
    }
  }
  const last = (sections.length - 1) * (sides + 1);
  for (let j = 1; j < sides - 1; j++) indices.push(0, j + 1, j, last, last + j, last + j + 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // Weld shading across the duplicated UV seam.
  const normal = geo.getAttribute('normal');
  for (let i = 0; i < sections.length; i++) {
    const first = i * (sides + 1);
    p.fromBufferAttribute(normal, first).add(up.fromBufferAttribute(normal, first + sides)).normalize();
    normal.setXYZ(first, p.x, p.y, p.z);
    normal.setXYZ(first + sides, p.x, p.y, p.z);
  }
  return geo;
}

function buildTorch(body: THREE.Group, knurl: THREE.DataTexture) {
  const metal = (color: number, roughness: number, metalness: number) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const alloy = metal(0x414542, 0.47, 0.83), steel = metal(0x939590, 0.43, 0.86);
  const brass = metal(0x8f7850, 0.53, 0.76), rubber = metal(0x272826, 0.88, 0.02);
  const checkered = alloy.clone();
  checkered.bumpMap = knurl;
  checkered.bumpScale = 0.00054;
  const lampGlass = new THREE.MeshPhysicalMaterial({ color: 0x829391, metalness: 0.12, roughness: 0.14,
    clearcoat: 1, transparent: true, opacity: 0.28, depthWrite: false, emissive: HALOGEN_GLASS, emissiveIntensity: 0 });
  const filament = metal(0xb8ac92, 0.24, 0.58);
  filament.emissive.setHex(0xffc48a);
  filament.emissiveIntensity = 0;
  const diode = metal(0x292534, 0.22, 0.32);
  diode.emissive.copy(UV_GLASS);
  diode.emissiveIntensity = 0;

  turned(body, 'Anodized barrel', alloy, [
    [-0.091, 0.021], [-0.087, 0.023], [0.035, 0.023], [0.038, 0.025], [0.059, 0.025],
    [0.067, 0.029], [0.077, 0.034], [0.083, 0.034], [0.084, 0.033], [0.086, 0.0345],
    [0.090, 0.0345], [0.091, 0.0335], [0.093, 0.035], [0.107, 0.035]
  ]);
  turned(body, 'Diamond-cut shoulder', checkered, [[0.040, 0.025], [0.042, 0.026], [0.059, 0.026], [0.062, 0.025]]);
  turned(body, 'Rubber grip boot', rubber, [
    [-0.068, 0.023], [-0.065, 0.025], [-0.059, 0.025], [-0.057, 0.024], [-0.055, 0.025],
    [0.013, 0.025], [0.015, 0.024], [0.017, 0.025], [0.022, 0.025], [0.025, 0.023]
  ]);
  turned(body, 'Knurled battery cap', checkered, [[-0.100, 0], [-0.100, 0.018], [-0.1015, 0.019],
    [-0.1015, 0.0205], [-0.0995, 0.0215], [-0.097, 0.024],
    [-0.075, 0.024], [-0.073, 0.022]]);
  turned(body, 'Brass battery-cap ring', brass, [[-0.074, 0.022], [-0.073, 0.0236], [-0.070, 0.0236], [-0.069, 0.022]]);
  turned(body, 'Slotted heel plug', alloy, [[-0.1013, 0], [-0.1013, 0.0074], [-0.1002, 0.0081], [-0.100, 0.0081]]);
  mesh(body, 'Heel plug slot', new RoundedBoxGeometry(0.010, 0.0014, 0.0004, 1, 0.00015), rubber)
    .position.z = 0.10135;
  const rubbedSteel = steel.clone();
  rubbedSteel.vertexColors = true;
  const crown = turned(body, 'Worn bezel crown', rubbedSteel, [[0.100, 0.0348], [0.102, 0.0364], [0.1075, 0.0364],
    [0.1085, 0.0353], [0.1122, 0.0353], [0.1132, 0.0364], [0.118, 0.0364], [0.120, 0.0346],
    [0.120, 0.0318], [0.113, 0.0312]]);
  const surface = crown.geometry.getAttribute('position'), patina: number[] = [];
  for (let i = 0; i < surface.count; i++) {
    const a = Math.atan2(surface.getY(i), surface.getX(i)), depth = -surface.getZ(i);
    const rub = 0.55 + 0.45 * Math.sin(3 * a + 0.6 * Math.cos(9 * a));
    const edge = 0.42 + 0.45 * rub + 0.33 * smoothstep(depth, 0.115, 0.120);
    patina.push(edge, edge * 0.97, edge * 0.90);
  }
  crown.geometry.setAttribute('color', new THREE.Float32BufferAttribute(patina, 3));
  const lensEdge = metal(0x75827f, 0.28, 0.22);
  turned(body, 'Lens edge in bezel groove', lensEdge, [[0.1088, 0.0354], [0.1093, 0.0359],
    [0.1116, 0.0359], [0.1119, 0.0354]]);
  turned(body, 'Spun reflector cup', steel, [[0.114, 0.028], [0.111, 0.025], [0.105, 0.020],
    [0.099, 0.013], [0.096, 0.006], [0.096, 0]]);
  turned(body, 'Halogen capsule', filament, [[0.096, 0.0043], [0.102, 0.0043], [0.105, 0.0025], [0.106, 0]]);
  turned(body, 'Main lens', lampGlass, [[0.113, 0.0265], [0.115, 0.0265], [0.1165, 0.015], [LENS_DEPTH, 0]]);
  turned(body, 'UV emitter seat', rubber, [[0.113, 0.0318], [0.115, 0.0313], [0.115, 0.0267], [0.113, 0.0265]]);
  turned(body, 'UV emitter ring', diode, [[0.1148, 0.0301], [0.1154, 0.0301], [0.1154, 0.0294], [0.1148, 0.0294]]);
  const dies = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 6), diode, 8);
  const die = new THREE.Object3D();
  die.scale.set(0.0016, 0.0016, 0.001);
  for (let i = 0; i < dies.count; i++) {
    die.position.set(0.0287 * Math.cos(i * TAU / 8), 0.0287 * Math.sin(i * TAU / 8), -0.1152);
    die.updateMatrix();
    dies.setMatrixAt(i, die.matrix);
  }
  dies.name = 'Recessed 365 nm diodes';
  body.add(dies);

  const track = new THREE.Group();
  track.position.set(-0.014, 0.019, -0.032);
  track.rotation.z = 0.63;
  body.add(track);
  mesh(track, 'Switch channel', new RoundedBoxGeometry(0.018, 0.005, 0.045, 2, 0.002), alloy);
  const slide = mesh(track, 'Thumb slide switch', new RoundedBoxGeometry(0.015, 0.006, 0.022, 2, 0.002), rubber);
  const rib = new THREE.BoxGeometry(0.013, 0.0015, 0.0016);
  for (let i = -2; i <= 2; i++) mesh(slide, 'Slider rib', rib, alloy).position.set(0, 0.003, 0.0034 * i);
  cord(body, 'Braided wrist lanyard', rubber, [[-0.014, 0.004, 0.099], [-0.033, -0.002, 0.109],
    [-0.059, -0.032, 0.106], [-0.060, -0.058, 0.084], [-0.039, -0.060, 0.077],
    [-0.019, -0.020, 0.098], [-0.010, -0.003, 0.099]], 0.0017);
  cord(body, 'Tail-cap staple', brass, [[-0.015, 0.007, 0.098], [-0.015, 0.006, 0.103],
    [-0.012, -0.005, 0.103], [-0.011, -0.006, 0.098]], 0.0018);
  return { slide, lampGlass, lensEdge, filament, diode };
}

function buildSleeve(canvas: Finish, hem: Finish) {
  const sleeve = new THREE.Group();
  const sections: Section[] = [
    [0.037, -0.018, 0.044, 0.034, 0.029], [0.040, -0.021, 0.047, 0.038, 0.032],
    [0.048, -0.027, 0.054, 0.038, 0.032], [0.053, -0.031, 0.058, 0.035, 0.030],
    [0.059, -0.036, 0.062, 0.045, 0.039], [0.069, -0.043, 0.067, 0.049, 0.041],
    [0.081, -0.053, 0.073, 0.043, 0.038], [0.095, -0.065, 0.080, 0.053, 0.046],
    [0.111, -0.081, 0.086, 0.055, 0.048], [0.127, -0.098, 0.091, 0.052, 0.046],
    [0.156, -0.135, 0.095, 0.062, 0.056], [0.184, -0.183, 0.096, 0.067, 0.061],
    [0.200, -0.224, 0.092, 0.068, 0.060]
  ];
  const cloth = sewnForm(sections, [1, 0, 0], CLOTH_SIDES, 0.049);
  const hemIndices = CLOTH_SIDES * 6 * 3;
  cloth.addGroup(0, hemIndices, 1);
  cloth.addGroup(hemIndices, cloth.index!.count - hemIndices, 0);
  mesh(sleeve, 'Contractor jacket cuff', cloth, [canvas, hem]);
  const surface = cloth.getAttribute('position');
  const vertex = (row: number, column: number) =>
    new THREE.Vector3().fromBufferAttribute(surface, row * (CLOTH_SIDES + 1) + column);
  const seam = sections.map((_, i) => vertex(i, 8).toArray() as Point);
  const seamThread = new THREE.MeshStandardMaterial({ color: 0x4b4d49, roughness: 1 });
  cord(sleeve, 'Felled sleeve seam', seamThread, seam, 0.0016);

  // Short pale stitches break at the worn inside edge, leaving three loose ends.
  const thread = new THREE.MeshStandardMaterial({ color: 0x878279, roughness: 1 });
  const stitches = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), thread, CLOTH_SIDES);
  const stitch = new THREE.Object3D(), axis = new THREE.Vector3(0, 1, 0), delta = new THREE.Vector3();
  for (let j = 0; j < CLOTH_SIDES; j++) {
    const a = vertex(1, j), b = vertex(1, j + 1);
    if (j >= 8 && j <= 10) b.add(new THREE.Vector3(-0.0016, 0.002, -0.004 * (j - 7)));
    delta.subVectors(b, a);
    stitch.position.lerpVectors(a, b, 0.5);
    stitch.scale.set(0.00065, delta.length() * 0.33, 0.00065);
    stitch.quaternion.setFromUnitVectors(axis, delta.normalize());
    stitch.updateMatrix();
    stitches.setMatrixAt(j, stitch.matrix);
  }
  stitches.name = 'Frayed lockstitch';
  sleeve.add(stitches);
  return sleeve;
}

function buildHand(body: THREE.Group, weave: THREE.DataTexture, dye: THREE.DataTexture) {
  const textile = (color: number, roughness: number, bumpScale: number) =>
    new THREE.MeshStandardMaterial({ color, map: dye, roughness, vertexColors: true, bumpMap: weave, bumpScale });
  const knit = textile(0x3d3b34, 0.96, 0.00046);
  const leather = textile(0x494036, 0.66, 0.00018);
  const canvas = textile(0x5e6468, 0.97, 0.00060), hem = textile(0x484d4e, 0.96, 0.00048);
  const palm: Section[] = [
    [0.040, -0.019, 0.056, 0.028, 0.024], [0.029, -0.009, 0.033, 0.033, 0.025],
    [0.028, -0.006, 0.009, 0.034, 0.022], [0.028, -0.009, -0.016, 0.027, 0.017],
    [0.027, -0.011, -0.032, 0.017, 0.012]
  ];
  mesh(body, 'Cotton glove back', sewnForm(palm, [0, 1, 0], 20, 0.028), knit);
  for (const [i, name] of ['Index', 'Middle', 'Ring', 'Little'].entries()) {
    const z = -0.027 + i * 0.017, size = [0.96, 1, 0.94, 0.80][i];
    const finger: Section[] = [
      [0.035, -0.013, z + 0.003, 0.010, 0.009], [0.024, -0.025, z, 0.010, 0.011],
      [0.010, -0.031, z - 0.002, 0.0094, 0.0086], [-0.009, -0.031, z, 0.0093, 0.0081],
      [-0.022, -0.021, z + 0.003, 0.009, 0.008], [-0.027, -0.007, z + 0.005, 0.0085, 0.0075],
      [-0.026, 0.002, z + 0.007, 0.0065, 0.0052], [-0.025, 0.005, z + 0.007, 0.003, 0.0025]
    ];
    for (const section of finger) { section[3] *= size; section[4] *= size; }
    mesh(body, name + ' leather finger', sewnForm(finger, [0, 0, 1], 14), leather);
  }
  const thumbSections: Section[] = [
    [0.026, 0.004, 0.039, 0.020, 0.017], [0.015, 0.018, 0.030, 0.019, 0.015],
    [0.001, 0.028, 0.015, 0.016, 0.012], [-0.012, 0.032, 0.002, 0.0125, 0.010],
    [-0.017, 0.034, -0.009, 0.0105, 0.009], [-0.019, 0.032, -0.019, 0.0095, 0.0078],
    [-0.019, 0.0315, -0.024, 0.006, 0.005]
  ];
  const thumbGeo = sewnForm(thumbSections, [1, 0, 0], 16);
  const seamPath = thumbSections.map((_, i) =>
    new THREE.Vector3().fromBufferAttribute(thumbGeo.getAttribute('position'), i * 17 + 10));
  const welt = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seamPath), 20, 0.00085, 6, false);
  for (const geo of [thumbGeo, welt]) {
    const vertices = geo.getAttribute('position'), travel = new Float32Array(vertices.count * 3);
    for (let i = 0; i < vertices.count; i++) travel[i * 3 + 2] = -0.018 * (1 - smoothstep(vertices.getZ(i), -0.016, 0.027));
    geo.morphTargetsRelative = true;
    geo.morphAttributes.position = [new THREE.BufferAttribute(travel, 3)];
  }
  const seamThread = new THREE.MeshStandardMaterial({ color: 0x63564a, roughness: 0.95 });
  const thumb = [mesh(body, 'Switch thumb', thumbGeo, leather), mesh(body, 'Thumb welt', welt, seamThread)];
  return { thumb, sleeve: buildSleeve(canvas, hem) };
}

export class FlashlightViewmodel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly emitter = new THREE.Group();
  readonly bounds = new THREE.Box3();
  private readonly knurl = surfaceMap('Diamond knurl', (u, v) =>
    Math.min(0.5 + 0.5 * Math.cos(TAU * (u + v)), 0.5 + 0.5 * Math.cos(TAU * (u - v))), 46, 8);
  private readonly weave = surfaceMap('Canvas twill', (u, v) =>
    0.5 + 0.26 * Math.sin(4 * TAU * u) * Math.cos(TAU * (u + v)) + 0.20 * Math.cos(4 * TAU * v), 30, 13);
  private readonly dye = surfaceMap('Rubbed dye and cuff oil', (u, v) => {
    const stain = Math.max(0, Math.cos(TAU * (u - 0.28) + 0.4 * Math.sin(TAU * v))) ** 8 * (1 - smoothstep(v, 0.05, 0.55));
    const yarn = Math.cos(TAU * (12 * u + v)) * Math.cos(TAU * (9 * v + u));
    return 0.89 + 0.045 * yarn + 0.055 * Math.sin(TAU * (3 * u + 2 * v)) - 0.23 * stain;
  }, 2, 1);
  private readonly torch = buildTorch(this.body, this.knurl);
  private readonly glove = buildHand(this.body, this.weave, this.dye);
  private readonly gripBounds = new THREE.Box3().setFromObject(this.body);
  private readonly sleeveBounds = new THREE.Box3().setFromObject(this.glove.sleeve);
  private readonly wrist = new THREE.Vector3(0.038, -0.019, 0.045);
  private readonly forearmRotation = new THREE.Quaternion();
  private mode: FlashlightMode = 'off';
  private raised = 0;
  private detent = 0;
  private wall = 0;
  private readonly recoil = new THREE.Vector2();
  private readonly impulse = new THREE.Vector2();
  private disposed = false;

  constructor() {
    this.dye.colorSpace = THREE.LinearSRGBColorSpace;
    this.root.name = 'Flashlight grip pose';
    this.body.name = 'Xu Ming | flashlight and gray jacket';
    this.body.add(this.glove.sleeve);
    this.body.traverse(part => part.layers.set(VIEWMODEL_LAYER));
    this.emitter.name = 'Optical axis at lens';
    this.emitter.position.z = -LENS_DEPTH;
    this.root.add(this.body, this.emitter);
    this.bounds.copy(this.gripBounds).union(this.sleeveBounds);
    this.torch.slide.position.set(0, 0.004, 0.009);
    this.setEmission(0, 0);
  }

  reset(mode: FlashlightMode): void {
    this.mode = mode;
    this.raised = Number(mode !== 'off');
    this.detent = mode === 'off' ? 0 : mode === 'white' ? 0.5 : 1;
    this.wall = 0;
    this.recoil.set(0, 0);
    this.impulse.set(0, 0);
  }

  triggerInteractImpulse(kind: InteractImpulse = 'pick'): void {
    const pitch = kind === 'hit' ? 4.8 : kind === 'crank' ? -1.8 : -2.6;
    const roll = kind === 'hit' ? -3.6 : kind === 'crank' ? 4.2 : 0.8;
    this.impulse.set(clamp(this.impulse.x + pitch, -6, 6), clamp(this.impulse.y + roll, -6, 6));
  }

  update(dt: number, mode: FlashlightMode, motion: HandMotion, camera: THREE.PerspectiveCamera): void {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    if (this.mode !== mode) {
      this.impulse.x = clamp(this.impulse.x + 1.25, -6, 6);
      this.mode = mode;
    }
    // Exact response (position + impulse * t) * exp(-kt); repeated clicks stay bounded.
    const decay = Math.exp(-19 * step);
    this.recoil.addScaledVector(this.impulse, step).multiplyScalar(decay);
    this.impulse.multiplyScalar(decay);
    this.raised = damp(this.raised, Number(mode !== 'off'), 10, step);
    this.detent = damp(this.detent, mode === 'off' ? 0 : mode === 'white' ? 0.5 : 1, 33, step);
    const press = Math.sin(TAU * this.detent) ** 2;
    this.torch.slide.position.set(0, 0.004 - 0.0012 * press, 0.009 - 0.018 * this.detent);
    for (const part of this.glove.thumb) {
      part.morphTargetInfluences![0] = this.detent;
      part.position.y = -0.0012 * press;
    }

    const nearWall = 1 - smoothstep(motion.wallDistance, 0.35, 0.55);
    this.wall = damp(this.wall, nearWall, nearWall > this.wall ? 22 : 8, step);
    const rest = 1 - this.raised, run = motion.sprint, crouch = motion.crouch;
    const sway = motion.bob * (1 - 0.46 * crouch);
    const side = sway * Math.sin(motion.gait), heel = sway * Math.sin(2 * motion.gait);
    const depth = 0.455 - 0.014 * rest - 0.020 * run - 0.125 * this.wall - 0.10 * this.recoil.x;
    const fov = Math.tan(camera.fov * Math.PI / 360) / (camera.zoom * Math.tan(68 * Math.PI / 360));
    const frame = depth / 0.455 * fov;
    const x = 0.253 * Math.min(1.14, camera.aspect / 1.67) - 0.033 * run - 0.016 * this.wall;
    const y = -0.211 - 0.018 * rest - 0.015 * run - 0.006 * crouch - 0.005 * this.wall;
    this.root.position.set(x * frame + 0.40 * side - 0.050 * motion.wristYaw,
      y * frame + 0.48 * heel + 0.0024 * motion.breath + 0.045 * motion.wristPitch, -depth);
    this.root.rotation.set(0.094 - 0.205 * rest - 0.18 * run - 0.13 * this.wall + motion.wristPitch
      + motion.shakePitch * 3.2 + 0.006 * motion.breath + 0.50 * heel + this.recoil.x,
    0.107 + 0.10 * rest + 0.43 * run + 0.32 * this.wall + motion.wristYaw + motion.shakeYaw * 3.2 + 0.55 * side,
    -0.045 - 0.05 * rest + 0.17 * run + 0.14 * this.wall + 0.62 * side + this.recoil.y, 'YXZ');
    this.root.scale.setScalar(1);

    // The hand turns at the wrist while the elbow stays down by the ribs.
    const sleeve = this.glove.sleeve;
    sleeve.quaternion.identity().slerp(this.forearmRotation.copy(this.root.quaternion).invert(), 0.88);
    sleeve.position.copy(this.wrist).negate().applyQuaternion(sleeve.quaternion).add(this.wrist);
    sleeve.updateMatrix();
    this.bounds.copy(this.sleeveBounds).applyMatrix4(sleeve.matrix).union(this.gripBounds);
  }

  setEmission(white: number, uv: number): void {
    this.torch.filament.emissiveIntensity = 3.2 * white;
    this.torch.lampGlass.emissiveIntensity = 0.7 * white;
    this.torch.diode.emissiveIntensity = 1.55 * uv;
    const total = white + uv;
    this.torch.lensEdge.emissive.lerpColors(HALOGEN_GLASS, UV_GLASS, total ? uv / total : 0);
    this.torch.lensEdge.emissiveIntensity = 0.24 * white + 0.17 * uv;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    this.body.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      geometries.add(part.geometry);
      for (const m of Array.isArray(part.material) ? part.material : [part.material]) materials.add(m);
      part.dispose();
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    this.knurl.dispose();
    this.weave.dispose();
    this.dye.dispose();
    this.root.removeFromParent();
    this.emitter.clear();
    this.body.clear();
  }
}
