import * as THREE from 'three';
import { CIRCUIT_LIST, DOCUMENTS, TAPES } from '../data/truthTable';
import type { CircuitId, DocumentId, InteractableDef, OscilloscopeState, RoomId, TapeId, ThreatState } from '../types';
import { buildEvidenceModel } from './inspectViewer';
import {
  createAcousticFoamPBR, createBrushedMetalPBR, createConcreteFloorPBR, createConcretePBR,
  createCondensationAnomalyTexture, createCrtScreenTexture, createDocumentTexture, createGratePBR,
  createIndustrialTilePBR, createObservationGlassPBR, createRustedSteelPBR, createSignageTexture,
  createWhiteboardTexture, createWoodDeskPBR, disposeMeshResources, drawCrtFrame, seededRandom,
} from './textures';

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  id?: string;
  active: boolean;
}

type Circuits = Readonly<Record<CircuitId, boolean>>;
type Position = THREE.Vector3 | readonly [number, number, number];
type XYZ = [number, number, number];
type Parent = THREE.Object3D;

export interface BunkerWorld {
  colliders: ColliderBox[];
  interactables: THREE.Object3D[];
  updatePowerVisuals(circuits: Circuits, totalKw: number, dt: number): void;
  updateOscilloscopeScreen(osc: OscilloscopeState, powered: boolean, timeSec: number): void;
  updateAnomalies(threat: ThreatState, playerPos: Position, playerForward: Position, dt: number): void;
  setEvidenceBoxOpened(opened: boolean): void;
  setExitDoorOpenProgress(progress: number): void;
  setItemCollected(targetId: string, collected: boolean): void;
  getRoomAt(x: number, z: number): RoomId;
  isLookingAtObservationGlass(playerPos: Position, playerForward: Position): boolean;
  isInsideTransducerRing(playerPos: Position): boolean;
  dispose(): void;
}

type Bay = [RoomId, number, number, number, number, number];
const bays: Bay[] = [
  ['CR-01', -5, 5, -4, 4, 3.2],
  ['COR-02', 5, 17, -2.2, 2.2, 3],
  ['PWR-03', 5, 13, 2.2, 9.2, 3.2],
  ['ARC-04', 5, 11.5, -9, -2.2, 3.2],
  ['ANE-ACCESS', 11.5, 14.5, -11, -2.2, 3.2],
  ['ANE-ACCESS', 5, 11.5, -11, -9, 3.2],
  ['ANE-05', -5, 5, -11, -4, 3.6],
];

function getRoomAt(x: number, z: number): RoomId {
  // Also resolve the exit threshold and positions infinitesimally outside a wall.
  let nearest: RoomId = 'CR-01', distance = Infinity;
  for (const [room, west, east, north, south] of bays) {
    const d = Math.max(west - x, 0, x - east) ** 2 + Math.max(north - z, 0, z - south) ** 2;
    if (d === 0) return room;
    if (d < distance) { distance = d; nearest = room; }
  }
  return nearest;
}

function readPosition(target: THREE.Vector3, pos: Position) {
  return pos instanceof THREE.Vector3 ? target.copy(pos) : target.fromArray(pos);
}

function group(parent: Parent, name: string, x = 0, y = 0, z = 0) {
  const result = new THREE.Group();
  result.name = name;
  result.position.set(x, y, z);
  parent.add(result);
  return result;
}

function mesh(parent: Parent, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const result = new THREE.Mesh(geometry, material);
  result.position.set(x, y, z);
  result.castShadow = result.receiveShadow = true;
  parent.add(result);
  return result;
}

// Keep animation pivots and pick targets intact. Repeated hardware within a bay
// (keys, bolts, radiator fins, tray rungs) shares one draw call per finish.
function batchHardware(parent: Parent, cellSize = 5) {
  const batches = new Map<string, THREE.Mesh[]>();
  for (const child of [...parent.children]) {
    if (child instanceof THREE.Group) { batchHardware(child); continue; }
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh || child.name ||
        Array.isArray(child.material) || child.material.transparent || child.children.length) continue;
    const cell = [Math.floor(child.position.x / cellSize), Math.floor(child.position.z / cellSize)];
    const key = [child.geometry.uuid, child.material.uuid, child.castShadow, child.receiveShadow, ...cell].join('/');
    const batch = batches.get(key);
    if (batch) batch.push(child); else batches.set(key, [child]);
  }
  for (const members of batches.values()) {
    if (members.length < 3) continue;
    const first = members[0];
    const instances = new THREE.InstancedMesh(first.geometry, first.material, members.length);
    instances.castShadow = first.castShadow;
    instances.receiveShadow = first.receiveShadow;
    members.forEach((part, index) => {
      part.updateMatrix();
      instances.setMatrixAt(index, part.matrix);
      parent.remove(part);
    });
    parent.add(instances);
  }
}

export function buildBunkerWorld(scene: THREE.Scene): BunkerWorld {
  const root = group(scene, 'STATION SUB-07');
  const colliders: ColliderBox[] = [], interactables: THREE.Object3D[] = [];
  const concrete = createConcretePBR(), slab = createConcreteFloorPBR(), tile = createIndustrialTilePBR();
  const steel = createRustedSteelPBR(), alloy = createBrushedMetalPBR(0xbbbcb0);
  const olive = createBrushedMetalPBR(0x81866b), brass = createBrushedMetalPBR(0xcfab73);
  const copper = createBrushedMetalPBR(0xc27c57), wood = createWoodDeskPBR(), grate = createGratePBR();
  const foam = createAcousticFoamPBR(), glass = createObservationGlassPBR();
  const rubber = new THREE.MeshStandardMaterial({ color: 0x242829, roughness: .87 });
  const ceramic = new THREE.MeshStandardMaterial({ color: 0xb7ae92, roughness: .32 });
  const insulation = createConcretePBR();
  insulation.color.set(0xb2b2a0);
  insulation.bumpScale = .004;
  const cube = new THREE.BoxGeometry(), round = new THREE.CylinderGeometry(1, 1, 1, 20);
  const sphere = new THREE.SphereGeometry(1, 20, 14), face = new THREE.PlaneGeometry();
  const axisY = new THREE.Vector3(0, 1, 0);
  const tau = Math.PI * 2;
  const random = seededRandom(7001);

  function box(p: Parent, m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
    const part = mesh(p, cube, m, x, y, z);
    part.scale.set(w, h, d);
    return part;
  }
  function ellipsoid(p: Parent, m: THREE.Material, x: number, y: number, z: number, rx: number, ry: number, rz: number) {
    const part = mesh(p, sphere, m, x, y, z);
    part.scale.set(rx, ry, rz);
    return part;
  }
  function rod(p: Parent, m: THREE.Material, a: XYZ, b: XYZ, radius: number) {
    const delta = new THREE.Vector3(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
    const part = mesh(p, round, m, (a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2);
    part.scale.set(radius, delta.length(), radius);
    part.quaternion.setFromUnitVectors(axisY, delta.normalize());
    return part;
  }
  function torus(p: Parent, m: THREE.Material, x: number, y: number, z: number, radius: number, tube: number) {
    return mesh(p, new THREE.TorusGeometry(radius, tube, 8, 48), m, x, y, z);
  }
  function printSurface(p: Parent, tex: THREE.Texture, x: number, y: number, z: number, w: number, h: number) {
    const part = mesh(p, face, new THREE.MeshStandardMaterial({ map: tex, roughness: .74 }), x, y, z);
    part.scale.set(w, h, 1);
    part.castShadow = false;
    return part;
  }
  function sign(p: Parent, code: string, zh: string, en: string, x: number, y: number, z: number,
                yaw = 0, width = 1, accent = '#b99a59') {
    const plate = group(p, code + ' signage', x, y, z);
    plate.rotation.y = yaw;
    box(plate, steel, 0, 0, 0, width + .025, width * .3125 + .025, .029);
    printSurface(plate, createSignageTexture(code, zh, en, accent), 0, 0, .016, width, width * .3125);
    return plate;
  }
  function collider(x: number, z: number, w: number, d: number, id?: string) {
    const c = { minX: x-w/2, maxX: x+w/2, minZ: z-d/2, maxZ: z+d/2, active: true, id };
    colliders.push(c);
    return c;
  }
  function register(p: Parent, def: InteractableDef) {
    p.name = def.id;
    p.userData.interactable = def;
    interactables.push(p);
  }

  // Metric UVs keep formwork, tile joints and grate apertures at the same
  // physical pitch across long walls, short piers and differently sized rooms.
  function slabBox(m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, pitch = 3) {
    const geometry = new THREE.BoxGeometry(w, h, d);
    const uv = geometry.attributes.uv, normal = geometry.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const horizontal = normal.getX(i) ? d : w;
      const vertical = normal.getY(i) ? d : h;
      uv.setXY(i, uv.getX(i) * horizontal / pitch, uv.getY(i) * vertical / pitch);
    }
    return mesh(root, geometry, m, x, y, z);
  }
  for (const [room, x0, x1, z0, z1, height] of bays) {
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    const chamber = room === 'ANE-05';
    slabBox(room === 'CR-01' || room === 'ARC-04' ? tile : slab, x, chamber ? -.73 : -.1, z, x1-x0, .2, z1-z0);
    slabBox(concrete, x, height + .09, z, x1-x0, .18, z1-z0);
    if (chamber) {
      slabBox(grate, x, -.025, z, x1-x0, .05, z1-z0, 1.55);
      for (let i = -4.8; i < 5; i += 1.2) {
        box(root, steel, i, -.145, z, .05, .18, z1-z0);
        box(root, alloy, i, -.049, z, .11, .02, z1-z0);
      }
    }
  }
  type Axis = 'x' | 'z'; // Axis along the wall, as opposed to its normal.
  function wall(axis: Axis, line: number, lo: number, hi: number, top: number, base = 0) {
    const mid = (lo + hi)/2, length = hi-lo, depth = .2;
    const x = axis === 'x' ? mid : line, z = axis === 'z' ? mid : line;
    const w = axis === 'x' ? length : depth, d = axis === 'z' ? length : depth;
    slabBox(concrete, x, (top+base)/2, z, w, top-base, d);
    if (!base) collider(x, z, w, d);
  }
  function opening(axis: Axis, line: number, lo: number, hi: number, top: number) {
    const mid = (lo+hi)/2, portal = group(root, 'Recessed bulkhead frame',
      axis === 'x' ? mid : line, 0, axis === 'x' ? line : mid);
    portal.rotation.y = axis === 'z' ? Math.PI/2 : 0;
    wall(axis, line, lo, hi, top, 2.43);
    for (const side of [-1, 1]) {
      const post = side*((hi-lo)/2+.055);
      box(portal, steel, post, 1.215, 0, .11, 2.43, .34);
      for (const lip of [-.18, .18]) {
        box(portal, alloy, post, 1.205, lip, .09, 2.41, .025);
        for (const y of [.2, 1.17, 2.19]) ellipsoid(portal, rubber, post, y, lip * 1.08, .019, .019, .011);
      }
    }
    box(portal, steel, 0, 2.46, 0, hi-lo+.21, .12, .36);
    box(portal, alloy, 0, .009, 0, hi-lo, .018, .32);
  }

  wall('z', -5, -11, 4, 3.6);
  wall('x', 4, -5, 5, 3.2);
  wall('x', -11, -5, 5, 3.6);
  wall('x', -11, 5, 14.5, 3.2);
  wall('z', 5, -11, -10.8, 3.6);
  opening('z', 5, -10.8, -9.2, 3.6);
  wall('z', 5, -9.2, -.8, 3.6);
  opening('z', 5, -.8, .8, 3.2);
  wall('z', 5, .8, 9.2, 3.2);
  wall('x', -4, -5, -3.2, 3.6);
  wall('x', -4, 3.2, 5, 3.6);
  wall('x', -4, -3.2, 3.2, .95);
  wall('x', -4, -3.2, 3.2, 3.6, 2.55);
  for (const z of [-2.2, 2.2]) {
    wall('x', z, 5, 7.2, 3.2);
    opening('x', z, 7.2, 8.8, 3.2);
  }
  wall('x', -2.2, 8.8, 12.2, 3.2);
  opening('x', -2.2, 12.2, 13.8, 3.2);
  wall('x', -2.2, 13.8, 17, 3.2);
  wall('x', 2.2, 8.8, 17, 3.2);
  wall('x', 9.2, 5, 13, 3.2);
  wall('z', 13, 2.2, 9.2, 3.2);
  wall('x', -9, 5, 11.5, 3.2);
  wall('z', 11.5, -9, -2.2, 3.2);
  wall('z', 14.5, -11, -2.2, 3.2);
  wall('z', 17, -2.2, -1.2, 3);
  opening('z', 17, -1.2, 1.2, 3);
  wall('z', 17, 1.2, 2.2, 3);

  const glazing = group(root, 'Laminated observation glass', 0, 1.75, -4);
  for (const depth of [-.074, .074]) {
    const pane = mesh(glazing, face, glass, 0, 0, depth);
    pane.scale.set(6.4, 1.6, 1);
    pane.castShadow = false;
    for (const x of [-3.19, 3.19]) box(glazing, steel, x, 0, depth, .065, 1.66, .09);
    for (const y of [-.8, .8]) box(glazing, alloy, 0, y, depth, 6.46, .067, .09);
    box(glazing, steel, -1.68, 0, depth, .038, 1.6, .08);
  }
  const breathFilm = new THREE.MeshBasicMaterial({ map: createCondensationAnomalyTexture(), transparent: true, depthWrite: false });
  const film = mesh(glazing, face, breathFilm, .3, 0, .08);
  film.scale.set(2, 1, 1);
  film.castShadow = film.visible = false;

  const items = new Map<string, THREE.Group>();
  const collected = new Set<string>();
  let evidenceOpen = false;
  function evidence(id: DocumentId | TapeId, x: number, y: number, z: number, tilt = -Math.PI/2, yaw = 0) {
    const spec = id in DOCUMENTS ? DOCUMENTS[id as DocumentId] : TAPES[id as TapeId];
    const item = buildEvidenceModel(spec).object;
    item.position.set(x, y, z);
    item.rotation.set(tilt, yaw, 0, 'YXZ');
    root.add(item);
    items.set(id, item);
    register(item, { id, targetId: id, kind: 'frontText' in spec ? (spec.kind === 'badge' ? 'badge' : 'document') : 'tape',
      label: 'title' in spec ? spec.title : spec.label, roomId: spec.roomId });
    return item;
  }
  function syncItem(id: string) {
    const item = items.get(id);
    if (!item) return;
    item.visible = !collected.has(id) && (evidenceOpen || (id !== 'TAPE-C' && id !== 'DOC-05'));
    // Three raycasts invisible objects as well. Keep the live pick list in sync.
    const index = interactables.indexOf(item);
    if (item.visible && index < 0) interactables.push(item);
    if (!item.visible && index >= 0) interactables.splice(index, 1);
  }
  function bench(x: number, z: number, w: number, d: number, surface = wood, h = .82) {
    const b = group(root, 'Bolted workbench', x, 0, z);
    box(b, surface, 0, h-.035, 0, w, .07, d);
    box(b, steel, 0, h-.11, 0, w-.05, .11, d-.08);
    for (const dx of [-w/2+.09, w/2-.09]) for (const dz of [-d/2+.09, d/2-.09]) {
      box(b, olive, dx, h/2, dz, .065, h, .065);
      box(b, rubber, dx, .027, dz, .11, .05, .11);
    }
    box(b, alloy, 0, .23, -d*.38, w-.13, .055, .055);
    collider(x, z, w, d);
    return b;
  }
  function controlKnob(p: Parent, x: number, y: number, z: number, r: number) {
    rod(p, rubber, [x,y,z], [x,y,z+.06], r);
    box(p, ceramic, x, y+r*.52, z+.061, r*.13, r*.65, .004);
  }
  function display(texture: THREE.Texture) {
    return new THREE.MeshStandardMaterial({ color: 0x475a4f, map: texture, emissive: 0xeeffed,
      emissiveMap: texture, emissiveIntensity: .95, roughness: .26, metalness: .12 });
  }
  const consoleDesk = bench(0, -3.28, 5.65, 1.10);
  for (const side of [-1, 1]) {
    const x = side * 2.21;
    box(consoleDesk, olive, x, .38, -.02, .90, .68, .89);
    box(consoleDesk, steel, x, .40, .44, .84, .60, .03);
    for (let i = 0; i < 10; i++) box(consoleDesk, rubber, x-.31+i*.068, .29, .46, .028, .22, .009);
    sign(consoleDesk, side < 0 ? 'CPU-01' : 'OSC-02', side < 0 ? '审计主机' : '信号发生器',
      side < 0 ? 'LOG RECORDER' : 'PHASE GENERATOR', x, .58, .47, 0, .46);
    for (const dx of [-.39,.39]) for (const y of [.14,.66])
      ellipsoid(consoleDesk, alloy, x+dx, y, .46, .014, .014, .008);
  }
  for (let i = 0; i < 3; i++) {
    const x = -.95 + i*.095;
    const cable = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x,.73,-.41), new THREE.Vector3(x+.05,.23,-.41),
      new THREE.Vector3(x+.21,.068,-.37), new THREE.Vector3(1.77,.10+i*.03,-.31),
    ]);
    mesh(consoleDesk, new THREE.TubeGeometry(cable,20,.012,6,false), rubber);
  }
  sign(root,'OBS / 01','双层声学观察窗','LAMINATED ACOUSTIC GLAZING',-3.94,1.91,-3.872,0,1.12);
  const terminal = group(root, 'terminal', -1.7, .82, -3.34);
  const scope = group(root, 'oscilloscope', 1, .82, -3.38);
  register(terminal, { id: 'terminal', kind: 'terminal', label: '审计终端', roomId: 'CR-01', requiresCircuit: 'CTRL_CORE' });
  register(scope, { id: 'oscilloscope', kind: 'oscilloscope', label: '主示波器', roomId: 'CR-01', requiresCircuit: 'CTRL_CORE' });
  const terminalTex = createCrtScreenTexture('terminal', 'AUDIT BUS  /  READY');
  const scopeTex = createCrtScreenTexture('oscilloscope', 'CH A + B');
  const terminalScreen = display(terminalTex), scopeScreen = display(scopeTex);
  for (const [p, screen, width] of [[terminal, terminalScreen, .86], [scope, scopeScreen, 1.26]] as const) {
    const isScope = p === scope;
    box(p, rubber, 0, .04, 0, width*.8, .08, .41);
    box(p, olive, 0, .35, -.035, width, .56, .50);
    box(p, steel, 0, .35, .222, width-.027, .51, .046);
    const offset = isScope ? -.15 : 0;
    box(p, rubber, offset, .36, .25, .71, .445, .047);
    const crtGlass = new THREE.PlaneGeometry(.66,.385,16,10);
    const vertices = crtGlass.attributes.position;
    for (let i=0; i<vertices.count; i++) {
      const u=vertices.getX(i)/.33, v=vertices.getY(i)/.1925;
      vertices.setZ(i,.021*(1-u*u)*(1-v*v));
    }
    crtGlass.computeVertexNormals();
    mesh(p,crtGlass,screen,offset,.36,.276);
    box(p, steel, 0, .33, -.315, width*.71, .40, .16);
    for (let i=0; i<12; i++) box(p, rubber, -width*.38+i*.054, .633, -.03, .017, .006, .24);
    if (isScope) {
      for (let i=0; i<6; i++) controlKnob(p, .335 + (i%2)*.132, .19 + Math.floor(i/2)*.15, .247, .044);
      for (const x of [-.37, -.24]) rod(p, brass, [x,.10,.246], [x,.10,.28], .017);
    } else {
      controlKnob(p,.307,.116,.246,.025);
      box(p,alloy,-.21,.116,.25,.17,.021,.009);
      const keyboard = group(p, 'Audit keyboard', 0, .033, .40);
      box(keyboard, rubber, 0, 0, 0, .76, .055, .20);
      for (let row=0; row<4; row++) for (let col=0; col<14; col++)
        box(keyboard, olive, -.334+col*.051, .036, -.066+row*.044, .044, .028, .035);
    }
  }
  evidence('DOC-01', -.48, .833, -3.08, -Math.PI/2, -.16);
  const chair = group(root, 'chair', 0, 0, -2.5);
  rod(chair, alloy, [0,.09,0], [0,.53,0], .055);
  for (let i=0; i<5; i++) {
    const x=.29*Math.sin(i*tau/5), z=.29*Math.cos(i*tau/5);
    rod(chair, alloy, [0,.17,0], [x,.094,z], .027);
    ellipsoid(chair, rubber, x, .065, z, .05, .06, .04);
  }
  const swivel = group(chair, 'Swivel seat');
  swivel.rotation.y = 1.07;
  ellipsoid(swivel, rubber, 0, .53, 0, .286, .081, .253);
  rod(swivel, alloy, [0,.39,.15], [0,.92,.20], .034);
  ellipsoid(swivel, rubber, 0, .91, .19, .25, .235, .055);
  collider(0, -2.5, .49, .48, 'chair');
  const board = group(root, 'whiteboard', -4.85, 1.66, -.53);
  board.rotation.y = Math.PI/2;
  register(board, { id:'whiteboard', kind:'whiteboard', label:'声学干涉实验板', roomId:'CR-01' });
  box(board, alloy, 0, 0, 0, 2.23, 1.29, .06);
  printSurface(board, createWhiteboardTexture(), 0, 0, .032, 2.16, 1.216);
  box(board, alloy, 0, -.66, .055, 2.20, .027, .13);
  rod(board, rubber, [-.3,-.628,.08], [-.14,-.628,.08], .012);

  const rack = group(root, 'Communications rack', -4.53, 0, 2.36);
  rack.rotation.y = Math.PI/2;
  for (const x of [-.82,.82]) for (const z of [-.29,.29]) box(rack, olive, x, 1.05, z, .05, 2.1, .05);
  for (const y of [.18,.77,1.40,2.04]) box(rack, steel, 0, y, 0, 1.7,.045,.63);
  box(rack, olive, -.29, 1.01, -.03, .72,.42,.37);
  for (let i=0; i<12; i++) box(rack, rubber, -.56+i*.031, 1.01, .16, .014,.26,.014);
  controlKnob(rack, .001, .97, .162, .05);
  rod(rack, alloy, [-.55,1.21,-.11], [-.81,1.7,-.11], .009);
  evidence('TAPE-A', -4.39, .802, 1.88, -Math.PI/2, .85);
  collider(-4.53, 2.36, .66, 1.71);

  // Front faces of equipment are local +Z. Instruments share the same dial
  // construction so the kW needle can move against a permanently engraved scale.
  function gauge(p: Parent, x: number, y: number, z: number, r: number, unit: string, maximum: number) {
    const dial = group(p, unit + ' gauge', x, y, z);
    rod(dial, alloy, [0,0,-.04], [0,0,0], r*1.10);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#c2bda4'; g.fillRect(0, 0, 256, 256);
    g.translate(128,128); g.strokeStyle = g.fillStyle = '#33392e';
    g.textBaseline='middle'; g.textAlign='center'; g.font='17px monospace';
    for (let i=0; i<=24; i++) {
      const angle = (i/24-.5)*Math.PI*1.42;
      const dx = Math.sin(angle), dy = -Math.cos(angle), major = i%4 === 0;
      g.lineWidth = major ? 3 : 1.5;
      g.beginPath(); g.moveTo(dx*112,dy*112); g.lineTo(dx*(major?92:102),dy*(major?92:102)); g.stroke();
      if (major) g.fillText(String(Math.round(maximum*i/24)),dx*75,dy*75);
    }
    g.font='bold 23px monospace'; g.fillText(unit, 0, 48);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    mesh(dial, new THREE.CircleGeometry(r, 36), new THREE.MeshStandardMaterial({ map:texture, roughness:.48 }), 0,0,.001);
    const needle = group(dial, 'Needle', 0,0,.004);
    box(needle, rubber, 0,r*.36,0,r*.042,r*.94,.004);
    ellipsoid(dial, brass, 0,0,.009,r*.094,r*.094,.009);
    needle.rotation.z = .65;
    return needle;
  }
  function wheel(p: Parent, x: number, y: number, z: number, radius: number) {
    const handwheel = group(p, 'Cast handwheel', x,y,z);
    torus(handwheel, steel, 0,0,0,radius, radius*.098);
    for (let i=0; i<5; i++) {
      const a=i*tau/5;
      rod(handwheel, alloy, [0,0,-.07], [radius*Math.sin(a),radius*Math.cos(a),0], radius*.057);
    }
    rod(handwheel, brass, [0,0,-.19], [0,0,-.03], radius*.165);
    return handwheel;
  }

  const exitHinge = group(root, 'exit_door', 17, 0, -1.20);
  register(exitHinge, { id:'exit_door', kind:'exit_door', label:'地表撤离主闸', roomId:'COR-02', requiresCircuit:'AIRLOCK_HYDRO' });
  const hatch = group(exitHinge, 'Armored pressure leaf', 0,0,1.2);
  hatch.rotation.y = -Math.PI/2;
  box(hatch, rubber, 0,1.19,0,2.39,2.38,.20);
  box(hatch, steel, 0,1.19,.07,2.34,2.35,.19);
  for (const x of [-.90,.90]) {
    box(hatch, alloy, x,1.19,.17,.105,2.14,.09);
    for (let i=0; i<7; i++) ellipsoid(hatch, steel, x,.21+i*.31,.224,.035,.035,.021);
  }
  for (const y of [.32,1.99]) box(hatch, olive, 0,y,.175,1.75,.13,.08);
  const exitWheel = wheel(hatch, -.15,1.16,.39,.37);
  gauge(hatch, -.39,1.71,.196,.115,'MPa',12);
  gauge(hatch, -.09,1.71,.196,.098,'bar',60);
  for (const y of [.59,1.50]) {
    rod(hatch, alloy, [-.96,y,.28], [-.10,y+.11,.28], .039);
    rod(hatch, olive, [-.96,y,.28], [-.56,y+.05,.28], .076);
    rod(hatch, alloy, [.28,y-.01,.25], [1.06,y-.01,.25], .052);
  }
  const keypad = group(hatch, 'Evacuation keypad', .67,1.17,.235);
  box(keypad, rubber, 0,0,0,.31,.48,.09);
  const hydroLed = new THREE.MeshStandardMaterial({ color:0x817954, emissive:0x9ee8b6, emissiveIntensity:0 });
  box(keypad, hydroLed, 0,.15,.049,.21,.069,.01);
  for (let i=0; i<12; i++) box(keypad, alloy, (i%3-1)*.075, .054-Math.floor(i/3)*.067,.062,.057,.05,.027);
  const exitStop = collider(17,0,.34,2.4,'exit_door');
  // The ending reveals an illuminated concrete stair tunnel beyond the seal.
  const tunnel = group(root, 'Surface stairwell', 17.1, 0, 0);
  box(tunnel, concrete, 2,2,-1.30,4,4,.19);
  box(tunnel, concrete, 2,2,1.30,4,4,.19);
  box(tunnel, concrete, 2,3.91,0,4,.18,2.6);
  for (let i=0; i<12; i++) box(tunnel, slab, .16+i*.32, -.05+i*.075, 0,.33,.1+i*.15,2.42);
  const sky = new THREE.MeshBasicMaterial({ color:0xafcddd, fog:false });
  box(tunnel, sky, 3.95,2,0,.03,4,2.5);
  const daylight = new THREE.PointLight(0xbadfff,0,6,2);
  daylight.position.set(18.45,2.15,0); root.add(daylight);

  const slidingDoors: { leaf: THREE.Group; stop: ColliderBox; x: number; z: number; alongX: boolean }[] = [];
  function pressureDoor(id: string, x: number, z: number, alongX: boolean, roomId: RoomId) {
    const leaf = group(root, id, x,0,z);
    leaf.rotation.y = alongX ? 0 : -Math.PI/2;
    // The sliding leaf, grab handle and signage disappear between the two
    // faces of the receiver. Its leading edge stays outside the clear opening.
    const pocketLength=1.97, pocketOffset=.80+pocketLength/2;
    const px=x+(alongX?pocketOffset:0), pz=z+(alongX?0:pocketOffset);
    const pocket=group(root,'Armored door pocket',px,0,pz);
    pocket.rotation.y=leaf.rotation.y;
    for(const side of [-1,1]) {
      box(pocket,olive,0,1.20,side*.192,pocketLength,2.40,.041);
      for(const dx of [-.84,.84]) for(const y of [.16,1.20,2.24])
        ellipsoid(pocket,steel,dx,y,side*.218,.027,.027,.013);
    }
    collider(px,pz,alongX?pocketLength:.43,alongX?.43:pocketLength);
    box(leaf, steel, 0,1.19,0,1.60,2.38,.105);
    for (const side of [-1,1]) {
      const skin = group(leaf, 'Pressure skin');
      skin.rotation.y = side < 0 ? Math.PI : 0;
      box(skin, olive, 0,1.18,.06,1.46,2.23,.05);
      for (const y of [.31,.86,1.43,2.04]) box(skin, steel, 0,y,.09,1.43,.061,.035);
      sign(skin, 'ANE-05', '气密隔离', 'ACOUSTIC SEAL', 0,1.77,.092,0,.82);
      rod(skin, alloy, [.48,.97,.15], [.48,1.29,.15], .022);
    }
    register(leaf, { id, kind:'door', label:'静音舱气密门', roomId, requiresCircuit:'CHAMBER_LOCK' });
    slidingDoors.push({ leaf, x,z, alongX, stop:collider(x,z,alongX?1.6:.21,alongX?.21:1.6,id) });
  }
  pressureDoor('door_ane_inner', 5,-10,false,'ANE-ACCESS');
  pressureDoor('door_ane_access', 13,-2.2,true,'COR-02');
  sign(root,'CR-01','总控室','AUDIT & SIGNAL CONTROL',4.87,1.91,-2.79,-Math.PI/2,.94);
  sign(root,'ARC-04','物证档案','MAGNETIC ARCHIVE',6.27,1.84,-2.071,0,1.20);
  sign(root,'PWR-03','配电冷却','POWER & COOLING',9.81,1.84,2.07,Math.PI,1.20);
  sign(root,'EXIT-00','地表撤离','SURFACE AIRLOCK',16.20,1.85,-2.07,0,1.14);
  const reader = group(root, 'CR-COR card reader', 10.22,1.45,-2.052);
  box(reader, steel, 0,0,0,.25,.37,.10);
  box(reader, rubber, 0,0,.06,.175,.26,.034);
  box(reader, hydroLed, 0,.073,.082,.095,.021,.008);
  box(reader, alloy, 0,-.07,.084,.131,.012,.008);
  box(root, olive, 10.85,1.53,-2.068,.36,.48,.05);
  evidence('DOC-02', 10.85,1.53,-2.035,0);
  box(root, alloy, 10.85,1.668,-2.024,.094,.024,.015);

  const transformer = group(root, 'Oil-cooled step-down transformer', 7.56,0,7.48);
  box(transformer, concrete, 0,.12,0,3.18,.24,1.88);
  box(transformer, olive, 0,.97,0,2.69,1.46,1.25);
  box(transformer, steel, 0,1.73,0,2.82,.12,1.40);
  for (const side of [-1,1]) for (let i=0; i<24; i++)
    box(transformer, olive, -1.27+i*.11,.97,side*.716,.034,1.25,.27);
  for (const x of [-.89,0,.89]) {
    rod(transformer, ceramic, [x,1.77,0], [x,2.28,0], .086);
    for (let i=0; i<5; i++)
      rod(transformer, ceramic, [x,1.82+i*.083,0], [x,1.855+i*.083,0], .15-i*.009);
    rod(transformer, copper, [x,2.28,0], [x,2.46,0], .046);
    rod(transformer, copper, [x,2.43,0], [x,2.43,1.38], .035);
  }
  sign(transformer,'T-03','降压变压器','OIL IMMERSED / 630 kVA',0,1.15,-.87,Math.PI,.95);
  collider(7.56,7.48,3.18,1.88,'transformer');
  for (let i=0; i<3; i++) {
    const x=5.33+i*.21;
    rod(root, i===0?copper:steel, [x,.29,8.78], [x,2.75,8.78], .078);
    rod(root, steel, [x,2.75,8.78], [x,2.75,4.32], .078);
    wheel(root, x,1.24,8.62,.10).rotation.y=Math.PI;
  }
  slabBox(grate, 7.55,.017,6.08,2.88,.034,.64,1.36);
  for (const z of [5.75,6.41]) box(root, alloy, 7.55,.024,z,2.92,.034,.034);
  evidence('ITEM-BADGE', 8.30,.032,5.71,-Math.PI/2,-.24);
  bench(11.26,8.45,2.45,.92);
  evidence('DOC-03', 11.28,.827,8.37,-Math.PI/2,Math.PI+.13);

  const panel = group(root, 'breaker_panel',12.76,1.47,5.46);
  panel.rotation.y = -Math.PI/2;
  register(panel, { id:'breaker_panel', kind:'breaker_panel', label:'六回路配电柜', roomId:'PWR-03' });
  box(panel, olive, 0,0,0,1.96,1.48,.24);
  box(panel, steel, 0,0,.126,1.84,1.36,.028);
  sign(panel,'MDB / 03','低压配电','LOAD DISTRIBUTION',-.34,.46,.153,0,.85);
  const loadNeedle = gauge(panel,.54,.42,.17,.163,'kW',36);
  const schedule = createDocumentTexture(
    CIRCUIT_LIST.map(c => c.code + '   ' + c.id + '   ' + c.kw.toFixed(1) + ' kW'),
    {id:'MDB-03',title:'回路额定负载',subtitle:'CONTINUOUS DUTY   /   18.0 kW'},
  );
  box(panel,olive,1.22,0,-.123,.38,.49,.04);
  printSurface(panel,schedule,1.22,0,-.101,.35,.46);
  const switches = CIRCUIT_LIST.map((spec,i) => {
    const x = -.725+i*.29;
    box(panel, rubber, x,-.14,.154,.238,.43,.041);
    const toggle = group(panel,spec.id,x,-.14,.199);
    box(toggle, alloy, 0,.046,.051,.069,.09,.14);
    box(toggle, rubber, 0,.091,.117,.172,.069,.08);
    const led = new THREE.MeshStandardMaterial({ color:0x647a58, emissive:0x9adc85 });
    ellipsoid(panel,led,x,.137,.168,.023,.023,.014);
    const tex = createSignageTexture(spec.code,spec.id.replaceAll('_',' '),spec.kw.toFixed(1)+' kW','#a59668');
    printSurface(panel,tex,x,-.469,.148,.262,.099);
    return { id:spec.id, toggle, led };
  });
  for (let i=0;i<6;i++) rod(root,alloy,[12.8,.03,4.9+i*.2],[12.8,.735,4.9+i*.2],.026);
  collider(12.76,5.46,.33,1.96,'breaker_panel');

  // Three parallel drawer banks stop short of the entrance and leave a
  // continuous central working aisle between the evidence table and cabinets.
  for (const z of [-4.35,-6.24,-8.18]) {
    const cabinet = group(root,'Archive drawer bank',5.99,0,z);
    cabinet.rotation.y=Math.PI/2;
    box(cabinet,olive,0,.82,0,1.40,1.64,1.25);
    for(let row=0;row<4;row++) for(const x of [-.346,.346]) {
      const y=.229+row*.392;
      box(cabinet,steel,x,y,.634,.669,.367,.027);
      box(cabinet,olive,x,y,.655,.635,.335,.022);
      box(cabinet,ceramic,x,y+.055,.674,.225,.074,.01);
      rod(cabinet,alloy,[x-.113,y-.037,.702],[x+.113,y-.037,.702],.016);
    }
    collider(5.99,z,1.26,1.40);
  }
  box(root,olive,6.70,1.008,-6.23,.46,.041,.64);
  evidence('TAPE-B',6.76,1.04,-6.25,-Math.PI/2,.9);
  bench(9.13,-7.99,3.8,1.02);
  const deck = group(root,'tape_deck',8.18,.82,-8.06);
  register(deck,{ id:'tape_deck',kind:'tape_deck',label:'磁带取证分析仪',roomId:'ARC-04',requiresCircuit:'ARCHIVE_DECK' });
  const transport = group(deck,'Inclined transport');
  transport.rotation.x=-.16;
  box(transport,wood,0,.39,0,1.03,.77,.37);
  box(transport,alloy,0,.39,.194,.96,.72,.04);
  const reels: THREE.Group[]=[];
  for(const x of [-.232,.232]) {
    const reel=group(transport,'Magnetic reel',x,.515,.238);
    rod(reel,copper,[0,0,-.012],[0,0,.012],x<0?.167:.126);
    torus(reel,alloy,0,0,.025,.19,.012);
    for(let i=0;i<3;i++) {
      const a=i*tau/3;
      rod(reel,alloy,[0,0,.035],[.184*Math.sin(a),.184*Math.cos(a),.026],.023);
    }
    rod(reel,rubber,[0,0,.02],[0,0,.059],.049);
    reels.push(reel);
  }
  for (const x of [-.148,.148]) rod(transport,alloy,[x,.247,.215],[x,.247,.264],.035);
  for (const side of [-1,1]) {
    rod(transport,rubber,[side*.39,.46,.24],[side*.15,.227,.24],.006);
    gauge(transport,side*.32,.146,.227,.069,'VU',12);
  }
  for(let i=0;i<5;i++) box(transport,rubber,-.16+i*.082,.083,.231,.065,.064,.049);
  evidence('DOC-04',9.24,.828,-7.84,-Math.PI/2,.19);
  const lamp=group(root,'Archive task lamp',9.23,.822,-8.34);
  rod(lamp,olive,[0,0,0],[0,.039,0],.145);
  rod(lamp,alloy,[0,.03,0],[.16,.44,0],.019);
  rod(lamp,alloy,[.16,.44,0],[-.06,.61,.17],.016);
  mesh(lamp,new THREE.ConeGeometry(.12,.14,28,1,true),olive,-.07,.57,.17);
  const lampBulb=new THREE.MeshStandardMaterial({color:0xd3caba,emissive:0xffddb0});
  ellipsoid(lamp,lampBulb,-.07,.516,.17,.06,.026,.06);

  const strongbox=group(root,'evidence_box',10.37,.82,-7.94);
  register(strongbox,{id:'evidence_box',kind:'evidence_box',label:'机械锁物证箱',roomId:'ARC-04'});
  box(strongbox,rubber,0,.047,0,.84,.094,.52);
  for(const x of [-.415,.415]) box(strongbox,steel,x,.145,0,.032,.29,.54);
  for(const z of [-.252,.252]) box(strongbox,olive,0,.145,z,.82,.29,.028);
  const lid=group(strongbox,'Hinged evidence lid',0,.297,-.267);
  box(lid,steel,0,.009,.267,.876,.052,.555);
  box(lid,olive,0,.04,.267,.81,.018,.48);
  for(const x of [-.27,.27]) rod(strongbox,alloy,[x-.068,.30,-.267],[x+.068,.30,-.267],.026);
  box(strongbox,steel,0,.193,.28,.30,.102,.032);
  for(let i=0;i<4;i++) {
    const x=-.091+i*.06;
    rod(strongbox,brass,[x-.024,.196,.301],[x+.024,.196,.301],.036);
  }
  evidence('TAPE-C',10.13,.93,-7.94,-Math.PI/2,.14);
  evidence('DOC-05',10.50,.927,-7.94,-Math.PI/2,-.07);
  syncItem('TAPE-C'); syncItem('DOC-05');

  // All pyramids use the same four flat-shaded faces. Skip the complete
  // glazing reveal and the inner door pocket, including the projecting tips.
  const wedge = new THREE.ConeGeometry(.25*Math.SQRT2,.24,4,1,true);
  wedge.rotateY(Math.PI/4);
  wedge.translate(0,.12,0);
  const wedges: THREE.Matrix4[] = [];
  const placement = new THREE.Object3D();
  function foamPatch(x: number, y: number, z: number, normal: THREE.Vector3, w: number, h: number) {
    placement.position.set(x,y,z);
    placement.quaternion.setFromUnitVectors(axisY,normal);
    placement.scale.set(w/.5,1,h/.5);
    placement.updateMatrix();
    wedges.push(placement.matrix.clone());
  }
  for(const side of [-1,1]) {
    const normalZ = new THREE.Vector3(0,0,-side), normalX = new THREE.Vector3(-side,0,0);
    for(let row=0;row<7;row++) {
      const y=.26+row*.505;
      for(let col=0;col<20;col++) {
        const x=-4.75+col*.5;
        if(side===1 && Math.abs(x)<3.46 && y>.69 && y<2.82) continue;
        foamPatch(x,y,side===1?-4.105:-10.895,normalZ,.493,.50);
      }
      for(let col=0;col<14;col++) {
        const z=-10.75+col*.5;
        if(side===1 && z < -8.95 && y<2.69) continue;
        foamPatch(side*4.895,y,z,normalX,.50,.493);
      }
    }
  }
  const down = new THREE.Vector3(0,-1,0);
  for(let i=0;i<20;i++) for(let j=0;j<14;j++)
    foamPatch(-4.75+i*.50,3.595,-10.75+j*.50,down,.493,.493);
  const absorber = new THREE.InstancedMesh(wedge,foam,wedges.length);
  absorber.name='Anechoic wedge lining';
  absorber.castShadow=absorber.receiveShadow=true;
  wedges.forEach((matrix,i)=>absorber.setMatrixAt(i,matrix));
  root.add(absorber);

  const ringZ=-7.58, ringRadius=1.47;
  const ring=group(root,'transducer_ring',0,0,ringZ);
  register(ring,{id:'transducer_ring',kind:'transducer_ring',label:'神经声学换能阵列',roomId:'ANE-05'});
  torus(ring,brass,0,.067,0,ringRadius,.065).rotation.x=Math.PI/2;
  torus(ring,steel,0,.035,0,ringRadius+.12,.028).rotation.x=Math.PI/2;
  const ampLed = new THREE.MeshStandardMaterial({ color:0x8b734a,emissive:0xefaa53,emissiveIntensity:0 });
  for(let i=0;i<16;i++) {
    const a=i*tau/16, x=ringRadius*Math.sin(a), z=ringRadius*Math.cos(a);
    const mount=group(ring,'Resonator shoe',x,.09,z);
    mount.rotation.y=a;
    box(mount,steel,0,0,0,.17,.088,.22);
    rod(mount,brass,[0,.043,0],[0,.066,0],.039);
    if(i%4===0) box(mount,ampLed,0,.047,.077,.075,.007,.019);
  }
  rod(ring,steel,[0,.005,0],[0,.14,0],.4);
  rod(ring,alloy,[0,.14,0],[0,.69,0],.105);
  box(ring,rubber,0,.67,0,.57,.115,.55);
  box(ring,steel,0,.72,-.22,.47,.16,.14);
  const spine=group(ring,'Transducer backrest',0,.7,-.24);
  spine.rotation.x=-.13;
  box(spine,alloy,0,.38,0,.47,.82,.11);
  for(let i=0;i<4;i++) ellipsoid(spine,rubber,0,.12+i*.18,.067,.24-i*.009,.10,.07);
  rod(spine,alloy,[0,.61,0],[0,1.08,0],.043);
  ellipsoid(spine,rubber,0,1.0,.025,.16,.13,.085);
  for(const x of [-.32,.32]) {
    rod(ring,alloy,[x,.45,-.15],[x,.89,-.15],.028);
    box(ring,rubber,x,.91,0,.094,.071,.43);
    box(ring,brass,x,.946,.053,.10,.024,.078);
  }
  collider(0,ringZ,.66,.65,'transducer_chair');
  rod(ring,steel,[-.72,3.44,-.31],[-.72,2.60,-.31],.044);
  rod(ring,alloy,[-.72,2.60,-.31],[.03,2.32,.025],.025);
  rod(ring,rubber,[.03,2.35,.025],[.03,2.06,.025],.037);
  ellipsoid(ring,alloy,.03,2.04,.025,.059,.074,.059);
  const pedestal=group(root,'Calibration pedestal',2.23,0,-7.24);
  box(pedestal,steel,0,.05,0,.54,.1,.48);
  box(pedestal,alloy,0,.54,0,.17,1,.18);
  box(pedestal,brass,0,1.045,0,.49,.05,.34).rotation.x=.22;
  evidence('DOC-06',2.23,1.079,-7.24,-Math.PI/2+.22);
  collider(2.23,-7.24,.54,.48);

  const shadowSkin = new THREE.MeshStandardMaterial({ color:0x121517,roughness:1,transparent:true,depthWrite:false });
  const figure=group(root,'Silhouette behind observation glass',-1.38,0,-9.62);
  figure.rotation.y=.42;
  ellipsoid(figure,shadowSkin,0,1.85,0,.117,.153,.108);
  ellipsoid(figure,shadowSkin,0,1.47,0,.214,.298,.114);
  ellipsoid(figure,shadowSkin,0,1.09,0,.157,.185,.119);
  for(const side of [-1,1]) {
    const x=side*.10;
    rod(figure,shadowSkin,[x,1.07,.006],[x*1.06,.60,side*.038],.081);
    rod(figure,shadowSkin,[x*1.06,.60,side*.038],[x*1.17,.13,side*.062],.055);
    ellipsoid(figure,shadowSkin,x*1.17,.071,.039+side*.062,.064,.062,.111);
    rod(figure,shadowSkin,[side*.174,1.61,0],[side*.239,1.29,.008],.057);
    rod(figure,shadowSkin,[side*.239,1.29,.008],[side*.258,1.00,.043],.042);
    ellipsoid(figure,shadowSkin,side*.259,.957,.05,.042,.077,.045);
  }
  figure.visible=false;
  figure.traverse(o=>{o.castShadow=false;});

  function pipeRun(a: XYZ, b: XYZ, radius: number, jacket: THREE.Material) {
    const p=group(root,'Sleeved service main',...a);
    const length=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    p.quaternion.setFromUnitVectors(axisY,new THREE.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2]).normalize());
    rod(p,jacket,[0,0,0],[0,length,0],radius);
    for(let at=.27;at<length-.12;at+=.98) {
      rod(p,alloy,[0,at,0],[0,at+.024,0],radius+.009);
      if(at+ .055<length) rod(p,rubber,[0,at+.037,0],[0,at+.044,0],radius+.003);
    }
  }
  for(let i=0;i<3;i++)
    pipeRun([5.14,2.65+i*.06,1.13+i*.29],[16.83,2.65+i*.06,1.13+i*.29],.071+i*.015,i===1?steel:insulation);
  for(const x of [5.9,9.35,12.75,16.13]) {
    box(root,alloy,x,2.52,1.42,.071,.058,1.02);
    for(const z of [.97,1.88]) rod(root,steel,[x,2.52,z],[x,3,z],.012);
  }
  pipeRun([-4.68,2.89,3.32],[4.72,2.89,3.32],.12,insulation);
  pipeRun([5.51,2.86,3.02],[12.76,2.86,3.02],.099,insulation);
  pipeRun([14.06,2.78,-10.68],[14.06,2.78,-2.44],.088,steel);
  pipeRun([5.24,2.78,-10.68],[14.06,2.78,-10.68],.088,steel);
  function cableTray(x: number, z: number, length:number, y:number, yaw=0) {
    const tray=group(root,'Ladder cable tray',x,y,z);
    tray.rotation.y=yaw;
    for(const side of [-1,1]) box(tray,alloy,0,0,side*.20,length,.09,.025);
    for(let at=.12;at<length;at+=.34) box(tray,steel,at-length/2,-.038,0,.045,.025,.42);
    for(let i=0;i<5;i++)
      rod(tray,i===2?copper:rubber,[-length/2,-.006,-.131+i*.065],[length/2,-.006,-.131+i*.065],.023);
    for(let at=.36;at<length;at+=2.35) for(const side of [-1,1])
      rod(tray,alloy,[at-length/2,0,side*.2],[at-length/2,.28,side*.2],.011);
  }
  cableTray(11,-1.29,11.58,2.76);
  cableTray(-3.3,0,7.64,2.95,Math.PI/2);
  cableTray(10.81,-5.58,6.35,2.94,Math.PI/2);
  cableTray(8.33,-9.41,6.10,2.95);
  const leakX=11.34, leakZ=1.13;
  rod(root,copper,[leakX,2.65,leakZ],[leakX,2.38,leakZ],.028);
  rod(root,brass,[leakX,2.415,leakZ],[leakX,2.445,leakZ],.057);

  // A blurred rectangular strip in a dark reflection field supplies the broad
  // specular highlight of the ceiling fixture even when the flashlight is off.
  const envCanvas=document.createElement('canvas'); envCanvas.width=256;envCanvas.height=128;
  const env=envCanvas.getContext('2d')!;
  env.fillStyle='#373e41';env.fillRect(0,0,256,128);
  for (const [x,y,w,h,color] of [[24,36,72,7,'#d5dbca'],[163,49,35,4,'#b9c9d1'],[113,67,18,21,'#695547']] as const) {
    env.fillStyle=color;env.fillRect(x,y,w,h);
  }
  const reflection=new THREE.CanvasTexture(envCanvas);
  reflection.colorSpace=THREE.SRGBColorSpace; reflection.mapping=THREE.EquirectangularReflectionMapping;
  for(const metal of [alloy,brass,copper,steel,olive,grate,glass]) {metal.envMap=reflection;metal.envMapIntensity=.23;}
  const wet=new THREE.MeshPhysicalMaterial({color:0x333b38,roughness:.066,metalness:.24,clearcoat:1,
    clearcoatRoughness:.045,envMap:reflection,envMapIntensity:.58});
  const outline=new THREE.Shape();
  for(let i=0;i<=60;i++) {
    const a=tau*i/60, variation=1+.10*Math.sin(3*a)+.065*Math.cos(7*a+.4)+.035*Math.sin(11*a);
    const x=Math.cos(a)*1.07*variation, y=Math.sin(a)*.45*variation;
    if(i===0) outline.moveTo(x,y); else outline.lineTo(x,y);
  }
  const pool=mesh(root,new THREE.ShapeGeometry(outline),wet,leakX,.004,leakZ);
  pool.rotation.x=-Math.PI/2;pool.castShadow=false;
  const drip=ellipsoid(root,wet,leakX,2.3,leakZ,.009,.022,.009);
  drip.name='Falling condensation';
  const ripple=torus(root,wet,leakX,.007,leakZ,.11,.002);
  ripple.rotation.x=-Math.PI/2;

  const ambient=new THREE.HemisphereLight(0xb3c6d4,0x5f594a,.32);
  root.add(ambient);
  type Fixture = { feed?: CircuitId; lamp: THREE.SpotLight; diffuser: THREE.MeshStandardMaterial; intensity: number };
  const fixtures: Fixture[]=[];
  function fluorescent(x:number, height:number, z:number, intensity:number, target:XYZ, feed?:CircuitId, shadows=false, yaw=0) {
    const housing=group(root,'Fluorescent luminaire',x,height-.055,z);
    housing.rotation.y=yaw;
    box(housing,steel,0,-.043,0,1.61,.086,.32);
    box(housing,ceramic,0,-.096,0,1.49,.03,.267);
    const diffuser=new THREE.MeshStandardMaterial({color:0xbcc1ad,emissive:0xdde7d1,roughness:.37});
    for(const dz of [-.078,.078]) {
      rod(housing,diffuser,[-.70,-.129,dz],[.70,-.129,dz],.031);
      for(const dx of [-.728,.728]) box(housing,rubber,dx,-.126,dz,.059,.085,.083);
    }
    const lamp=new THREE.SpotLight(0xe2ead9,intensity,12,1.22,.65,2);
    lamp.position.set(x,height-.224,z);
    lamp.target.position.set(...target);
    lamp.castShadow=shadows;
    if(shadows) {
      lamp.shadow.mapSize.set(512,512);
      lamp.shadow.camera.near=.18;
      lamp.shadow.camera.far=12;
      lamp.shadow.bias=-.0004;
      lamp.shadow.normalBias=.013;
      lamp.shadow.autoUpdate=false;
      lamp.shadow.needsUpdate=true;
    }
    root.add(lamp,lamp.target);
    fixtures.push({feed,lamp,diffuser,intensity});
  }
  fluorescent(-.68,3.2,-.34,58,[0,.55,-2.7],'CTRL_CORE',true);
  fluorescent(8.25,3,-.18,32,[8,0,-.08],'CORRIDOR_LIGHT');
  fluorescent(14.4,3,-.1,31,[15.6,.4,.08],'CORRIDOR_LIGHT');
  fluorescent(9.88,3.2,5.99,54,[8.72,.35,6.82],undefined,true);
  fluorescent(8.54,3.2,-6.20,48,[8.83,.48,-7.60],'ARCHIVE_DECK',true);
  fluorescent(13.16,3.2,-7.60,28,[12.85,0,-7.24],'CHAMBER_LOCK',false,Math.PI/2);
  fluorescent(-2.65,3.30,-8.88,34,[.15,.42,-8.0],'CHAMBER_LOCK',true);
  function refreshShadows(room: RoomId) {
    for (const {lamp} of fixtures)
      if (lamp.castShadow && getRoomAt(lamp.position.x,lamp.position.z)===room) lamp.shadow.needsUpdate=true;
  }
  const emergencyLens=new THREE.MeshStandardMaterial({ color:0x904038,emissive:0xe64b31,emissiveIntensity:.9 });
  const emergencyLights:THREE.PointLight[]=[];
  function bulkhead(x:number,y:number,z:number,yaw:number,light:boolean) {
    const unit=group(root,'Caged emergency bulkhead',x,y,z);
    unit.rotation.y=yaw;
    box(unit,steel,0,0,0,.33,.23,.095);
    ellipsoid(unit,emergencyLens,0,0,.05,.135,.086,.068);
    for(const dx of [-.088,-.04,.01,.06,.107])
      rod(unit,alloy,[dx,-.083,.098],[dx,.083,.098],.006);
    if(light) {
      const glow=new THREE.PointLight(0xff5a38,3.6,4.5,2);
      glow.position.set(0,-.04,.21);unit.add(glow);emergencyLights.push(glow);
    }
  }
  bulkhead(15.13,2.23,2.058,Math.PI,true);
  bulkhead(-2.66,2.21,-10.60,0,true);
  bulkhead(7.18,2.23,-8.85,0,false);
  bulkhead(6.22,2.15,-9.145,Math.PI,false);
  const taskLight=new THREE.PointLight(0xffdeae,0,2.1,2);
  taskLight.position.set(-.07,.49,.17);lamp.add(taskLight);

  const dustCoords = new Float32Array(680*3);
  for(let i=0;i<dustCoords.length;i+=3) {
    const [,x0,x1,z0,z1,h]=bays[Math.floor(random()*bays.length)];
    dustCoords[i]=x0+.24+random()*(x1-x0-.48);
    dustCoords[i+1]=.17+random()*(h-.45);
    dustCoords[i+2]=z0+.24+random()*(z1-z0-.48);
  }
  const dustGeometry=new THREE.BufferGeometry();
  dustGeometry.setAttribute('position',new THREE.BufferAttribute(dustCoords,3));
  const dustCanvas=document.createElement('canvas');
  dustCanvas.width=dustCanvas.height=16;
  const dg=dustCanvas.getContext('2d')!, disk=dg.createRadialGradient(8,8,0,8,8,8);
  disk.addColorStop(0,'#ffffffe0');disk.addColorStop(.38,'#ffffff6b');disk.addColorStop(1,'#ffffff00');
  dg.fillStyle=disk;dg.fillRect(0,0,16,16);
  const dust=new THREE.Points(dustGeometry,new THREE.PointsMaterial({map:new THREE.CanvasTexture(dustCanvas),
    color:0xbdc7b5,size:.015,transparent:true,opacity:.28,depthWrite:false}));
  dust.name='Suspended concrete dust';root.add(dust);

  batchHardware(root);
  // Some consumers climb to the root of a pick, others read the first mesh.
  for(const object of [...interactables, ...items.values()]) {
    const def = object.userData.interactable as InteractableDef;
    object.traverse(part=>{part.userData.interactable=def;});
  }
  const position=new THREE.Vector3(), forward=new THREE.Vector3(), toChair=new THREE.Vector3();
  function looking(pos:Position, direction:Position) {
    readPosition(position,pos);readPosition(forward,direction);
    if(position.x < -5 || position.x > 5 || position.z <= -4 || position.z > 4 || forward.z>=-.00001) return false;
    const t=(-4-position.z)/forward.z;
    const y=position.y+t*forward.y;
    return Math.abs(position.x+t*forward.x)<=3.2 && y>=.95 && y<=2.55;
  }
  let time=0, slide=0, deadTube=false, flicker=1, terminalOn=true;
  let lastScopeTime=-Infinity, scopeOn=true;
  const lastScope={frequencyHz:NaN,phaseDeg:NaN,harmonicRatio:NaN,mode:'',residualPercent:NaN};
  const scopeContext=(scopeTex.image as HTMLCanvasElement).getContext('2d')!;
  const terminalContext=(terminalTex.image as HTMLCanvasElement).getContext('2d')!;
  let previousFeeds:Circuits=Object.fromEntries(CIRCUIT_LIST.map(s=>[s.id,s.defaultOn])) as Record<CircuitId,boolean>;
  function lightFixtures(circuits:Circuits) {
    for(const f of fixtures) {
      let value = !f.feed || circuits[f.feed] ? 1 : 0;
      if(f.feed==='CORRIDOR_LIGHT') value *= deadTube && f===fixtures[1] ? 0 : flicker;
      f.lamp.intensity=f.intensity*value;
      f.diffuser.emissiveIntensity=value*2.4;
    }
  }
  function updatePowerVisuals(circuits:Circuits,totalKw:number,dt:number) {
    const step=Math.max(0,dt);
    previousFeeds=circuits;
    lightFixtures(circuits);
    switches.forEach(({id,toggle,led})=>{
      const on=circuits[id];
      toggle.rotation.x=THREE.MathUtils.damp(toggle.rotation.x,on?-.61:.69,13,step);
      led.emissiveIntensity=on?2.6:.018;
    });
    const needleAngle=(.5-THREE.MathUtils.clamp(totalKw/36,0,1))*Math.PI*1.42;
    loadNeedle.rotation.z=THREE.MathUtils.damp(loadNeedle.rotation.z,needleAngle,11,step);
    const target=circuits.CHAMBER_LOCK?1:0;
    const oldSlide=slide;
    slide=THREE.MathUtils.damp(slide,target,4.3,step);
    if(Math.abs(slide-target)<.001) slide=target;
    if (Math.floor(oldSlide*8)!==Math.floor(slide*8)) refreshShadows('ANE-05');
    for(const d of slidingDoors) {
      const travel=slide*1.79;
      d.leaf.position.set(d.x+(d.alongX?travel:0),0,d.z+(d.alongX?0:travel));
      if(d.alongX) {d.stop.minX=d.leaf.position.x-.8;d.stop.maxX=d.leaf.position.x+.8;}
      else {d.stop.minZ=d.leaf.position.z-.8;d.stop.maxZ=d.leaf.position.z+.8;}
      d.stop.active=travel<1.6;
    }
    const archive=circuits.ARCHIVE_DECK;
    if(archive) for(const reel of reels) reel.rotation.z=(reel.rotation.z-step*2.7)%tau;
    taskLight.intensity=archive?2.3:0;lampBulb.emissiveIntensity=archive?1.6:0;
    ampLed.emissiveIntensity=circuits.CHAMBER_AMP?1.6:0;
    hydroLed.emissiveIntensity=circuits.AIRLOCK_HYDRO?1.3:.015;
    if(terminalOn!==circuits.CTRL_CORE) {
      terminalOn=circuits.CTRL_CORE;
      drawCrtFrame(terminalContext,terminalOn?'terminal':'off','AUDIT BUS  /  READY');
      terminalTex.needsUpdate=true;
      terminalScreen.emissiveIntensity=terminalOn?.95:0;
    }
  }
  updatePowerVisuals(previousFeeds,CIRCUIT_LIST.reduce((n,s)=>n+(s.defaultOn?s.kw:0),0),2);
  let disposed=false;
  return {
    colliders,interactables,getRoomAt,updatePowerVisuals,
    updateOscilloscopeScreen(osc,powered,timeSec) {
      const changed=scopeOn!==powered || lastScope.frequencyHz!==osc.frequencyHz || lastScope.phaseDeg!==osc.phaseDeg ||
        lastScope.harmonicRatio!==osc.harmonicRatio || lastScope.mode!==osc.mode ||
        lastScope.residualPercent!==Math.round(osc.residualPercent);
      if(!changed && (!powered || (timeSec>=lastScopeTime && timeSec-lastScopeTime<1/15))) return;
      scopeOn=powered;lastScopeTime=timeSec;
      Object.assign(lastScope,osc,{residualPercent:Math.round(osc.residualPercent)});
      drawCrtFrame(scopeContext,powered?'oscilloscope':'off',
        osc.frequencyHz.toFixed(1)+' Hz   '+osc.phaseDeg.toFixed(0)+'°   RES '+lastScope.residualPercent+'%',
        osc.phaseDeg,osc.frequencyHz,osc.harmonicRatio,timeSec);
      scopeTex.needsUpdate=true;scopeScreen.emissiveIntensity=powered?.95:0;
    },
    updateAnomalies(threat,pos,direction,dt) {
      const step=Math.max(0,dt);
      time+=step;
      readPosition(position,pos);readPosition(forward,direction).normalize();
      toChair.set(0,1,-2.5).sub(position);
      const oldAngle=swivel.rotation.y;
      if(toChair.lengthSq()>1.44 && toChair.normalize().dot(forward)<Math.cos(75*Math.PI/180))
        swivel.rotation.y=THREE.MathUtils.damp(swivel.rotation.y,threat.chairRotated?0:1.07,4.8,step);
      if (Math.floor(oldAngle*20)!==Math.floor(swivel.rotation.y*20)) refreshShadows('CR-01');
      // The actual two-sided aperture masks the figure at glancing angles.
      // Restrict it to control-room observers so it cannot appear inside the lab.
      figure.visible=threat.silhouetteAlpha>.01 && getRoomAt(position.x,position.z)==='CR-01';
      shadowSkin.opacity=THREE.MathUtils.clamp(threat.silhouetteAlpha,0,1)*.64;
      film.visible=threat.glassCondensationVisible;
      breathFilm.opacity=.50+.10*Math.sin(time*.52);
      glazing.position.z=-4+(threat.level>=75?.0018*Math.sin(time*41):0);
      deadTube=threat.corridorLightDead;
      flicker=threat.level>=25 && Math.sin(time*23)*Math.cos(time*3.71)>.84?.25:1;
      lightFixtures(previousFeeds);
      const alarm=threat.level>=75?1+.65*Math.sin(time*4.8):1;
      emergencyLens.emissiveIntensity=.93*alarm;
      for(const glow of emergencyLights) glow.intensity=3.6*alarm;
      const fall=(time*.71)%1;
      drip.position.y=Math.max(.013,2.38-4.9*(fall*.89)**2);
      drip.visible=fall<.79;
      ripple.visible=fall>=.78;
      ripple.scale.setScalar(.1+Math.max(0,fall-.78)*7);
      dust.position.set(.078*Math.sin(time*.23),.073*Math.sin(time*.39),.10*Math.cos(time*.28));
    },
    setEvidenceBoxOpened(opened) {
      if (evidenceOpen===opened) return;
      evidenceOpen=opened;lid.rotation.x=opened?-1.91:0;
      refreshShadows('ARC-04');
      syncItem('TAPE-C');syncItem('DOC-05');
    },
    setExitDoorOpenProgress(progress) {
      const t=THREE.MathUtils.clamp(progress,0,1);
      const angle=t*Math.PI*.50;
      exitHinge.rotation.y=angle;exitWheel.rotation.z=-t*tau*1.5;
      exitStop.minX=17-.17;exitStop.maxX=17+2.4*Math.sin(angle)+.17;
      exitStop.maxZ=-1.2+2.4*Math.cos(angle)+.14*Math.sin(angle);
      exitStop.active=t<.995;daylight.intensity=26*t;
    },
    setItemCollected(id,value) {
      const item=items.get(id);
      if(!item || collected.has(id)===value) return;
      if(value) collected.add(id); else collected.delete(id);
      syncItem(id);
      refreshShadows(item.userData.interactable.roomId);
    },
    isLookingAtObservationGlass:looking,
    isInsideTransducerRing(pos) {
      readPosition(position,pos);
      return Math.hypot(position.x,position.z-ringZ)<ringRadius-.07;
    },
    dispose() {
      if(disposed)return;
      disposed=true;root.removeFromParent();
      for(const f of fixtures) f.lamp.shadow.dispose();
      disposeMeshResources(root);root.clear();interactables.length=colliders.length=0;items.clear();
    },
  };
}
