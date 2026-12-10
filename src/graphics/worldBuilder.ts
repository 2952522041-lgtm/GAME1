import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { DOCUMENTS, POWER_ZONE_LIST, TAPES } from '../data/storyData';
import type {
  BulkheadChoice, DocumentId, FlashlightMode, HorrorState, InteractableDef, KeyItemId,
  PowerZoneId, RoomId, TapeId,
} from '../types';
import { buildArtifactModel } from './inspectViewer';
import {
  createAcousticFoamPBR, createBloodDragPBR, createBrushedMetalPBR, createCalendarTexture,
  createCctvFeedTexture, createConcreteFloorPBR, createConcretePBR, createFingernailScratchTexture,
  createGlassCondensationHandprintTexture, createGratePBR, createIndustrialTilePBR,
  createObservationGlassPBR, createRustedSteelPBR, createSignageTexture, createUvBloodLuminolTexture,
  createWoodDeskPBR, disposeMeshResources, drawCctvFeedFrame, seededRandom,
} from './textures';

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  active: boolean;
  id?: string;
}

export interface BunkerWorld {
  colliders: ColliderBox[];
  interactables: THREE.Object3D[];
  updatePowerVisuals(zones: Record<PowerZoneId, boolean>, blackoutActive: boolean, overloaded: boolean, dt: number): void;
  updateHorrorVisuals(horror: HorrorState, playerPos: THREE.Vector3, playerForward: THREE.Vector3,
    flashlightMode: FlashlightMode, dt: number, nowSec: number): void;
  setDormLockerOpened(opened: boolean): void;
  setArchiveCabinetOpened(opened: boolean): void;
  setSecretStashOpened(opened: boolean): void;
  setBulkheadChoice(choice: BulkheadChoice): void;
  setExitWheelMounted(mounted: boolean): void;
  setExitDoorOpenProgress(progress: number): void;
  setItemCollected(targetId: string, collected: boolean): void;
  getRoomAt(x: number, z: number): RoomId;
  isLookingAtObservationGlass(playerPos: THREE.Vector3, playerForward: THREE.Vector3): boolean;
  isPlayerInHidingSpot(playerPos: THREE.Vector3, roomId: RoomId, isCrouching: boolean): boolean;
  dispose(): void;
}

type XYZ = [number, number, number];
type Parent = THREE.Object3D;
type Finish = THREE.Material;
type Axis = 'x' | 'z'; // Along the opening.
type Bay = [RoomId, number, number, number, number, number];
type ItemId = DocumentId | TapeId | KeyItemId;
const bays: Bay[] = [
  ['CR-01', -5, 5, -4, 4, 3.2],
  ['COR-02', 5, 19, -2.2, 2.2, 3],
  ['PWR-03', 5, 12, 2.2, 9.2, 3.2],
  ['DOR-04', 12, 19, 2.2, 9.2, 3.2],
  ['ARC-05', 5, 12, -9, -2.2, 3.2],
  ['DUCT-07', 12, 15.5, -11, -2.2, 2.6],
  ['DUCT-07', 5, 12, -11, -9, 2.6],
  ['ISO-06', -5, 5, -11, -4, 3.6],
];
const itemLabels: Record<ItemId, string> = {
  'DOC-ORDER': '夜班清场派工单', 'DOC-SLOT-NOTE': '门缝推出的染血字条',
  'DOC-PUMP-LOG': '柴油机操作牌与背面字迹', 'ITEM-ZHOU-REMAINS': '格栅下的周海遗物与遗骸痕迹',
  'ITEM-HARDHAT': '床底染血黄色安全帽', 'DOC-MEDICAL': '2001年职工体检与急诊簿',
  'DOC-LETTER': '周海未寄出的家书', 'ITEM-ARC-KEY': '档案室物证柜钥匙',
  'TAPE-WANG': '桌底暗藏的录音带（王磊）', 'TAPE-2001': '2001年11月14日值班循环带',
  'DOC-EXP-LOG': '“白纸”续期观察记录', 'DOC-PHOTO': '2001年监控拍立得老照片',
  'DOC-LEDGER': '“白纸计划”全员收款总账', 'ITEM-WHEEL-BACKUP': '王磊藏匿的备用液压手轮',
  'DOC-SCRATCH': '椅底指甲刻痕拓片', 'ITEM-WHEEL-MAIN': '被卸走的撤离门液压手轮',
};
const { clamp, damp, smoothstep } = THREE.MathUtils;
const halfPi = Math.PI / 2, tau = 2 * Math.PI;

function getRoomAt(x: number, z: number): RoomId {
  let nearest: RoomId = 'CR-01', best = Infinity;
  for (const [id, west, east, north, south] of bays) {
    const distance = Math.max(west - x, 0, x - east) ** 2 + Math.max(north - z, 0, z - south) ** 2;
    if (distance === 0) return id;
    if (distance < best) { best = distance; nearest = id; }
  }
  return nearest;
}

function isLookingAtObservationGlass(pos: THREE.Vector3, forward: THREE.Vector3) {
  if (Math.abs(pos.x) > 5 || pos.z < -11 || pos.z > 4 || Math.abs(forward.z) < 1e-6) return false;
  const t = (-4 - pos.z) / forward.z;
  const y = pos.y + forward.y * t;
  return t > 0 && Math.abs(pos.x + forward.x * t) <= 3.2 && y >= .95 && y <= 2.55;
}

function group(parent: Parent, name: string, x = 0, y = 0, z = 0, yaw = 0) {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  parent.add(g);
  return g;
}

function mesh<M extends Finish>(parent: Parent, geo: THREE.BufferGeometry, mat: M, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

function painted(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  paint(canvas.getContext('2d')!);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function matte(color: number, roughness = .84, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

// Batch only siblings. A hinge, actor joint or evidence root keeps its own transform
// and pick ownership, including when it contains instanced hardware.
function batchHardware(parent: Parent) {
  const batches = new Map<string, THREE.Mesh[]>();
  for (const obj of parent.children) {
    if (obj instanceof THREE.Group) batchHardware(obj);
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh || obj.name || obj.children.length ||
        Array.isArray(obj.material) || obj.material.transparent) continue;
    const key = [obj.geometry.uuid, obj.material.uuid, obj.castShadow, obj.receiveShadow].join('/');
    const list = batches.get(key);
    if (list) list.push(obj); else batches.set(key, [obj]);
  }
  for (const list of batches.values()) {
    if (list.length < 3) continue;
    const first = list[0], batch = new THREE.InstancedMesh(first.geometry, first.material, list.length);
    batch.castShadow = first.castShadow; batch.receiveShadow = first.receiveShadow;
    list.forEach((obj, index) => {
      obj.updateMatrix(); batch.setMatrixAt(index, obj.matrix); obj.removeFromParent();
    });
    parent.add(batch);
  }
}

// The controller raycasts registered roots. Resolve the nearest piece of scenery
// on the same ray so a thin shared wall, a tabletop or a shelf can hide evidence.
function installPickOcclusion(root: Parent) {
  const scenery: THREE.Mesh[] = [], targets: THREE.Object3D[] = [];
  function gather(object: Parent) {
    if (object.userData.interactable) { targets.push(object); return; }
    if (object instanceof THREE.Mesh) scenery.push(object);
    for (const child of object.children) gather(child);
  }
  gather(root);

  function visible(object: Parent | null) {
    for (let node = object; node; node = node.parent) if (!node.visible) return false;
    return true;
  }
  const obstacleHits: THREE.Intersection[] = [], targetHits: THREE.Intersection[] = [];
  const lastRay = new THREE.Ray();
  let cached: THREE.Raycaster | undefined, near = 0, far = 0, mask = 0, limit = Infinity;
  function distanceToScenery(ray: THREE.Raycaster) {
    if (cached !== ray || near !== ray.near || far !== ray.far ||
        mask !== ray.layers.mask || !lastRay.equals(ray.ray)) {
      cached = ray; near = ray.near; far = ray.far; mask = ray.layers.mask;
      lastRay.copy(ray.ray); obstacleHits.length = 0;
      ray.intersectObjects(scenery, false, obstacleHits);
      limit = obstacleHits.find(hit => visible(hit.object))?.distance ?? Infinity;
    }
    return limit;
  }
  for (const target of targets) {
    const surfaces: THREE.Mesh[] = [];
    target.traverse(node => { if (node instanceof THREE.Mesh) surfaces.push(node); });
    target.raycast = (ray, hits) => {
      if (visible(target)) {
        targetHits.length = 0;
        ray.intersectObjects(surfaces, false, targetHits);
        const first = targetHits.find(hit => visible(hit.object));
        if (first && first.distance <= distanceToScenery(ray) + .0001) hits.push(first);
      }
      // These exact child meshes have already been tested.
      return false;
    };
  }
  return () => { cached = undefined; };
}

const cameraStations: { id: RoomId; title: string; eye: XYZ; aim: XYZ }[] = [
  { id: 'COR-02', title: '中央主廊', eye: [5.48, 2.62, -1.82], aim: [16, 1.02, .15] },
  { id: 'DOR-04', title: '值班宿舍', eye: [12.45, 2.86, 2.6], aim: [16.6, .96, 7.4] },
  { id: 'ISO-06', title: '隔离椅', eye: [-3.87, 3.08, -4.45], aim: [0, .89, -7.55] },
];

// Capture between main-camera frames, at most one tube per field. Never sample a
// render target while drawing to it, or advance a shadow map for a security camera.
function captureCamera(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
  target: THREE.WebGLRenderTarget, tubes: Parent) {
  const prior = renderer.getRenderTarget(), side = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  const xr = renderer.xr.enabled, auto = renderer.shadowMap.autoUpdate, dirty = renderer.shadowMap.needsUpdate;
  const visible = tubes.visible;
  try {
    tubes.visible = false; renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(target);
    if (!renderer.autoClear) renderer.clear();
    renderer.render(scene, camera);
  } finally {
    renderer.setRenderTarget(prior, side, mip);
    renderer.shadowMap.autoUpdate = auto; renderer.shadowMap.needsUpdate = dirty;
    renderer.xr.enabled = xr; tubes.visible = visible;
  }
}

export function buildBunkerWorld(scene: THREE.Scene): BunkerWorld {
  const root = group(scene, 'SUB-07 · Night clearance');
  const colliders: ColliderBox[] = [], interactables: THREE.Object3D[] = [];
  const items = new Map<string, { object: THREE.Group; exposed: boolean; tucked: boolean }>();
  const collected = new Set<string>();
  const random = seededRandom(20041114);
  const concrete = createConcretePBR(), slab = createConcreteFloorPBR(), tile = createIndustrialTilePBR();
  const steel = createRustedSteelPBR(), alloy = createBrushedMetalPBR(0xc6c7bb);
  const olive = createBrushedMetalPBR(0x858c72), brass = createBrushedMetalPBR(0xc3a16c);
  const wood = createWoodDeskPBR(), grate = createGratePBR();
  const rubber = matte(0x272c2b), enamel = matte(0x873e2e, .46, .34);
  const ivory = matte(0xc9c6ac, .41), black = matte(0x151a1b), fabric = matte(0x626152, 1);
  const blood = matte(0x492822, .55), leather = matte(0x4e3b30, .49);
  const cube = new THREE.BoxGeometry(), disc = new THREE.CylinderGeometry(1, 1, 1, 20);
  const orb = new THREE.SphereGeometry(1, 18, 12), face = new THREE.PlaneGeometry();
  const up = new THREE.Vector3(0, 1, 0);
  const rings = new Map<string, THREE.TorusGeometry>();

  function box(p: Parent, m: Finish, x: number, y: number, z: number, w: number, h: number, d: number) {
    const part = mesh(p, cube, m, x, y, z); part.scale.set(w, h, d); return part;
  }
  function cushion(p: Parent, m: Finish, x: number, y: number, z: number, w: number, h: number, d: number, bevel: number) {
    return mesh(p, new RoundedBoxGeometry(w,h,d,3,bevel), m, x,y,z);
  }
  // Small-scale grain and long, broken compression creases survive a grazing lamp.
  function wornSurface(cloth: boolean) {
    return painted(384,384,g=>{
      const r=seededRandom(cloth?407:2312);
      g.fillStyle=cloth?'#96988c':'#927b68';g.fillRect(0,0,384,384);
      const pixels=g.getImageData(0,0,384,384);
      for(let y=0,i=0;y<384;y++) for(let x=0;x<384;x++,i+=4) {
        const grain=(r()-.47)*33+(cloth?((x%3===0?6:0)-(y%4===0?8:0)):0);
        for(let c=0;c<3;c++) pixels.data[i+c]+=grain;
      }
      g.putImageData(pixels,0,0);
      for(let i=0;i<95;i++) {
        const x=r()*384,y=r()*384,len=4+r()**3*103,dy=(r()-.51)*13;
        g.beginPath();g.moveTo(x,y);g.quadraticCurveTo(x+len*.52,y+dy*.17-4,x+len,y+dy);
        g.strokeStyle=cloth?'#3a403626':'#33231c3b';g.lineWidth=.5+r()*2.1;g.stroke();
      }
      if(!cloth) for(let i=0;i<90;i++) {
        const x=223+(r()+r()-1)*103,y=255+(r()+r()-1)*103,rad=2+r()**2*33;
        const stain=g.createRadialGradient(x,y,0,x,y,rad);
        stain.addColorStop(0,'#4d201b58');stain.addColorStop(1,'#4d201b00');
        g.fillStyle=stain;g.fillRect(x-rad,y-rad,2*rad,2*rad);
      }
    });
  }
  const hideMap=wornSurface(false), clothMap=wornSurface(true);
  leather.map=leather.bumpMap=hideMap;leather.bumpScale=.0016;leather.roughness=.76;
  blood.map=blood.bumpMap=hideMap;blood.bumpScale=.0009;blood.roughness=.70;
  fabric.map=fabric.bumpMap=clothMap;fabric.bumpScale=.0011;
  function oval(p: Parent, m: Finish, x: number, y: number, z: number, rx: number, ry: number, rz: number) {
    const part = mesh(p, orb, m, x, y, z); part.scale.set(rx, ry, rz); return part;
  }
  function rod(p: Parent, m: Finish, a: XYZ, b: XYZ, radius: number) {
    const delta = new THREE.Vector3(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
    const part = mesh(p, disc, m, (a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2);
    part.scale.set(radius, delta.length(), radius);
    part.quaternion.setFromUnitVectors(up, delta.normalize());
    return part;
  }
  function cable(p: Parent, m: Finish, points: XYZ[], r: number, segments = points.length * 4) {
    return mesh(p, new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(points.map(v => new THREE.Vector3(...v))), segments, r, 7, false), m);
  }
  function ring(p: Parent, m: Finish, x: number, y: number, z: number, r: number, tube: number) {
    const key = r + '/' + tube;
    let geo = rings.get(key);
    if (!geo) { geo = new THREE.TorusGeometry(r, tube, 7, 40); rings.set(key, geo); }
    return mesh(p, geo, m, x, y, z);
  }
  function lathe(p: Parent, m: Finish, profile: number[][], x = 0, y = 0, z = 0) {
    return mesh(p, new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), 32), m, x, y, z);
  }
  function plane<M extends Finish>(p: Parent, m: M, x: number, y: number, z: number, w: number, h: number) {
    const part = mesh(p, face, m, x, y, z);
    part.scale.set(w, h, 1); part.castShadow = false;
    return part;
  }
  function print(p: Parent, map: THREE.Texture, x: number, y: number, z: number, w: number, h: number) {
    return plane(p, new THREE.MeshStandardMaterial({ map, roughness: .76 }), x, y, z, w, h);
  }
  function sign(p: Parent, code: string, zh: string, en: string, x: number, y: number, z: number,
    yaw = 0, w = 1, accent = '#ac925b') {
    const plate = group(p, code + ' enamel plate', x, y, z, yaw);
    box(plate, steel, 0, 0, 0, w + .016, w * .313 + .016, .023);
    print(plate, createSignageTexture(code, zh, en, accent), 0, 0, .013, w, w * .313);
    return plate;
  }
  function collider(x: number, z: number, w: number, d: number, id: string): ColliderBox {
    const bounds = { minX: x-w/2, maxX: x+w/2, minZ: z-d/2, maxZ: z+d/2, active: true, id };
    colliders.push(bounds);
    return bounds;
  }
  function hingedColliders(leaf: Parent, left: number, right: number, back: number, front: number, id: string) {
    const count=4, width=(right-left)/count, depth=front-back;
    const sections=Array.from({length:count},()=>collider(0,0,0,0,id));
    return function place(active=true) {
      leaf.updateWorldMatrix(true,false);
      const e=leaf.matrixWorld.elements;
      const halfX=(Math.abs(e[0])*width+Math.abs(e[8])*depth)/2;
      const halfZ=(Math.abs(e[2])*width+Math.abs(e[10])*depth)/2;
      for(const [i,b] of sections.entries()) {
        const along=left+(i+.5)*width, across=(back+front)/2;
        const x=e[12]+along*e[0]+across*e[8], z=e[14]+along*e[2]+across*e[10];
        b.minX=x-halfX; b.maxX=x+halfX; b.minZ=z-halfZ; b.maxZ=z+halfZ; b.active=active;
      }
    };
  }
  function register<T extends Parent>(obj: T, def: InteractableDef) {
    obj.name = def.id; obj.userData.interactable = def;
    interactables.push(obj);
    return obj;
  }
  function syncItem(id: string) {
    const item = items.get(id);
    if (!item) return;
    const available = item.exposed && !collected.has(id);
    item.object.visible = available || (item.tucked && !collected.has(id));
    const index = interactables.indexOf(item.object);
    if (available && index < 0) interactables.push(item.object);
    if (!available && index >= 0) interactables.splice(index, 1);
  }
  function expose(id: ItemId, exposed: boolean) {
    const item = items.get(id)!;
    if (item.exposed !== exposed) { item.exposed = exposed; syncItem(id); }
  }
  function item(p: Parent, id: ItemId, x: number, y: number, z: number, tilt = -halfPi, yaw = 0, exposed = true) {
    let object: THREE.Group, roomId: RoomId, kind: InteractableDef['kind'];
    if (id === 'ITEM-ARC-KEY') {
      roomId = 'DOR-04'; kind = 'key_item'; object = new THREE.Group();
      ring(object, brass, 0, .033, 0, .022, .0045);
      box(object, brass, 0, -.015, 0, .010, .063, .006);
      for (const [dy, w] of [[-.027,.018],[-.043,.023]]) box(object, brass, .006, dy, 0, w, .008, .006);
      ring(object, alloy, 0, .062, .003, .015, .0018);
      box(object, ivory, .014, .096, .003, .046, .054, .004).rotation.z = -.26;
    } else if (id === 'ITEM-WHEEL-MAIN' || id === 'ITEM-WHEEL-BACKUP') {
      roomId = id === 'ITEM-WHEEL-MAIN' ? 'ISO-06' : 'DUCT-07';
      kind = 'key_item'; object = buildArtifactModel('wheel');
    } else if (id === 'TAPE-2001' || id === 'TAPE-WANG') {
      const spec = TAPES[id]; roomId = spec.roomId; kind = 'tape'; object = buildArtifactModel(spec);
    } else {
      const spec = DOCUMENTS[id]; roomId = spec.roomId; kind = 'document'; object = buildArtifactModel(spec);
    }
    p.add(object); object.position.set(x, y, z); object.rotation.set(tilt, yaw, 0, 'YXZ');
    register(object, { id, kind, label: itemLabels[id], targetId: id, roomId });
    items.set(id, { object, exposed, tucked: id === 'DOC-SLOT-NOTE' });
    syncItem(id);
    return object;
  }

  // Architectural faces have metre-based UVs. All shared boundaries are built once.
  const shell = group(root, 'Cast concrete shell');
  function masonry(m: Finish, x: number, y: number, z: number, w: number, h: number, d: number, pitch = 3) {
    const geo = new THREE.BoxGeometry(w, h, d), { uv, normal } = geo.attributes;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (normal.getX(i) ? d : w) / pitch,
      uv.getY(i) * (normal.getY(i) ? d : h) / pitch);
    return mesh(shell, geo, m, x, y, z);
  }
  function floor(m: Finish, west: number, east: number, north: number, south: number, y = 0) {
    masonry(m, (west+east)/2, y-.08, (north+south)/2, east-west, .16, south-north);
  }
  function wall(axis: Axis, line: number, lo: number, hi: number, top: number, base = 0) {
    const mid = (lo+hi)/2, x = axis === 'x' ? mid : line, z = axis === 'z' ? mid : line;
    const w = axis === 'x' ? hi-lo : .16, d = axis === 'z' ? hi-lo : .16;
    masonry(concrete, x, (top+base)/2, z, w, top-base, d);
    if (base === 0) collider(x, z, w, d, 'wall');
  }
  function opening(axis: Axis, line: number, lo: number, hi: number, height: number) {
    const width = hi-lo, mid = (lo+hi)/2;
    const frame = group(shell, 'Recessed doorway', axis === 'x' ? mid : line, 0, axis === 'z' ? mid : line,
      axis === 'z' ? halfPi : 0);
    wall(axis, line, lo, hi, height, 2.34);
    for (const side of [-1, 1]) {
      const x = side * (width/2 + .055);
      box(frame, steel, x, 1.17, 0, .11, 2.34, .24);
      for (const z of [-.124,.124]) {
        box(frame, alloy, x, 1.17, z, .084, 2.34, .011);
        for (const y of [.18,1.14,2.16]) oval(frame, steel, x, y, z*1.07, .013,.013,.008);
      }
    }
    box(frame, steel, 0, 2.39, 0, width+.22, .10, .24);
    // Sill plates are flush with the walking surface and have no vertical collider.
    box(frame, alloy, 0, -.01, 0, width, .022, .24);
  }
  function buildShell() {
    for (const [id, w, e, n, s, h] of bays) {
      masonry(concrete, (w+e)/2, h+.08, (n+s)/2, e-w, .16, s-n);
      if (id === 'PWR-03') {
        floor(slab, w,e,n,6.67); floor(slab,w,e,8.38,s);
        floor(slab,w,8.48,6.67,8.38); floor(slab,10.52,e,6.67,8.38);
        floor(slab,8.48,10.52,6.67,8.38,-.63);
      } else if (id === 'ISO-06') {
        floor(slab,w,e,n,s,-1.06);
        floor(grate,-2.15,2.15,n,s); floor(grate,2.15,e,n,-9.02);
        collider(-3.575,-7.5,2.85,7,'West walkway edge');
        collider(3.575,-6.51,2.85,5.02,'East walkway edge');
      } else floor(id === 'CR-01' || id === 'DOR-04' || id === 'ARC-05' ? tile : slab,w,e,n,s);
    }
    wall('z',-5,-11,4,3.6); wall('x',4,-5,5,3.2);
    wall('x',-11,-5,5,3.6);
    // The two walled recesses have a real back and sill, with space behind their fronts.
    wall('x',-11,5,7.48,2.6); wall('x',-11,7.48,9.12,.65);
    wall('x',-11,7.48,9.12,2.6,1.68); wall('x',-11,9.12,15.5,2.6);
    wall('z',5,-11,-10.8,3.6); opening('z',5,-10.8,-9.2,3.6);
    wall('z',5,-9.2,-.8,3.6); opening('z',5,-.8,.8,3.2); wall('z',5,.8,9.2,3.2);
    wall('x',-4,-5,-3.2,3.6); wall('x',-4,3.2,5,3.6);
    wall('x',-4,-3.2,3.2,.95); wall('x',-4,-3.2,3.2,3.6,2.55);
    for (const z of [-2.2,2.2]) {
      wall('x',z,5,7,3.2); opening('x',z,7,8.6,3.2);
      wall('x',z,8.6,13.2,3.2); opening('x',z,13.2,14.8,3.2); wall('x',z,14.8,19,3.2);
    }
    wall('x',9.2,5,19,3.2); wall('z',12,2.2,9.2,3.2); wall('z',19,2.2,9.2,3.2);
    wall('x',-9,5,12,3.2); wall('z',12,-9,-2.2,3.2);
    wall('z',15.5,-11,-6.28,2.6); wall('z',15.5,-6.28,-5.37,1.36);
    wall('z',15.5,-6.28,-5.37,2.6,1.81); wall('z',15.5,-5.37,-2.2,2.6);
    wall('z',19,-2.2,-1.2,3); opening('z',19,-1.2,1.2,3); wall('z',19,1.2,2.2,3);
  }
  buildShell();

  function bench(p: Parent, name: string, x: number, z: number, w: number, d: number, h: number, top: Finish) {
    const table = group(p, name, x, 0, z);
    box(table, top, 0,h-.035,0,w,.07,d);
    for (const dx of [-w/2+.075,w/2-.075]) {
      box(table, steel, dx,h-.11,0,.064,.14,d-.10);
      for (const dz of [-d/2+.075,d/2-.075]) {
        box(table, steel, dx,h/2,dz,.058,h,.058);
        box(table, rubber, dx,.024,dz,.091,.048,.091);
      }
    }
    box(table, olive, 0,.24,-d*.38,w-.14,.066,.046);
    collider(x,z,w,d,name);
    return table;
  }
  function bolts(p: Parent, w: number, h: number, z: number) {
    for (const x of [-w/2,w/2]) for (const y of [-h/2,h/2]) {
      rod(p, alloy, [x,y,z], [x,y,z+.012], .015);
      box(p, rubber, x,y,z+.013,.015,.003,.002).rotation.z = x+y;
    }
  }
  function gauge(p: Parent, x: number, y: number, z: number, r: number, unit: string) {
    const body = group(p, unit + ' gauge', x,y,z);
    rod(body, alloy, [0,0,-.031],[0,0,0],r*1.12);
    const map = painted(160,160,g => {
      g.fillStyle='#cbc7ac'; g.fillRect(0,0,160,160);
      g.translate(80,80); g.textAlign='center'; g.fillStyle=g.strokeStyle='#30362f';
      for (let i=0;i<=25;i++) {
        g.save(); g.rotate((i/25-.5)*4.52);
        g.fillRect(-1.1,-70,2.2,i%5?6:14);
        if (!(i%5)) { g.font='12px monospace'; g.fillText(String(i/5),0,-44); }
        g.restore();
      }
      g.font='bold 17px monospace'; g.fillText(unit,0,30);
    });
    mesh(body,new THREE.CircleGeometry(r,32),new THREE.MeshStandardMaterial({map,roughness:.54}),0,0,.002);
    const hand = group(body,'Gauge needle',0,0,.007);
    box(hand,enamel,0,r*.29,0,r*.048,r*.96,.005);
    oval(body,brass,0,0,.012,r*.085,r*.085,.008);
    hand.rotation.z = .67;
    return hand;
  }
  function pipe(p: Parent, a: XYZ, b: XYZ, r: number, material: Finish = steel) {
    rod(p,material,a,b,r);
    const v = new THREE.Vector3(...a), direction = new THREE.Vector3(...b).sub(v);
    const length=direction.length(); direction.normalize();
    for (let s=.22;s<length-.08;s+=1.15) {
      const start=v.clone().addScaledVector(direction,s), end=start.clone().addScaledVector(direction,.035);
      rod(p,alloy,start.toArray(),end.toArray(),r+.012);
    }
  }
  function toggle(p: Parent, x: number, y: number, z: number, size: number, grip: Finish) {
    const mount = group(p,'Lever bearing',x,y,z);
    mount.scale.setScalar(size);
    box(mount,rubber,0,0,0,.13,.34,.04);
    rod(mount,brass,[-.086,0,.045],[.086,0,.045],.036);
    const lever = group(mount,'Throw lever',0,0,.049);
    rod(lever,alloy,[0,0,0],[0,.045,.17],.022);
    rod(lever,grip,[-.077,.045,.17],[.077,.045,.17],.029);
    return lever;
  }
  function indicator(p: Parent, x: number, y: number, z: number, tint: number) {
    const lens=matte(tint,.28); lens.emissive.setHex(tint);
    ring(p,rubber,x,y,z,.034,.007);
    oval(p,lens,x,y,z,.032,.032,.020);
    return lens;
  }
  function wardrobe(p: Parent, id: 'dorm_locker'|'archive_cabinet', roomId: RoomId, label: string,
    x: number, z: number, yaw: number, w: number, h: number, d: number) {
    const casing=group(p,label,x,0,z,yaw);
    box(casing,olive,0,h/2,-d/2,w,h,.045);
    for (const side of [-1,1]) box(casing,olive,side*(w/2-.017),h/2,0,.034,h,d);
    for (const shelf of [.055,.89,1.36,h-.025]) box(casing,alloy,0,shelf,0,w,.040,d);
    const halfW=w/2-.018;
    const leftDoor=register(group(casing,'Hinged left front',-w/2+.018,0,d/2),{id,kind:id,roomId,label});
    const rightDoor=register(group(casing,'Hinged right front',w/2-.018,0,d/2),{id,kind:id,roomId,label});
    const buildLeaf=(hinge: Parent, dir: 1|-1, tag: boolean) => {
      const leaf=group(hinge,'Rolled steel skin',dir*halfW/2,h/2,0);
      box(leaf,olive,0,0,0,halfW-.012,h-.035,.036);
      box(leaf,steel,dir*(halfW/2-.028),0,.022,.020,h-.08,.012);
      for (const side of [-1,1]) {
        rod(leaf,alloy,[-dir*(halfW/2-.007),side*h*.34-.075,0],[-dir*(halfW/2-.007),side*h*.34+.075,0],.020);
      }
      for (let i=0;i<5;i++) box(leaf,rubber,0,h*.31-i*.045,.021,halfW*.58,.012,.009);
      box(leaf,steel,dir*(halfW*.36),.01,.031,.062,.21,.022);
      rod(leaf,brass,[dir*(halfW*.36),-.055,.068],[dir*(halfW*.36),.085,.068],.016);
      if (tag) {
        sign(leaf,id==='dorm_locker'?'D / 03':'E / 19',id==='dorm_locker'?'周　海':'封存物证',
          id==='dorm_locker'?'PERSONAL':'EVIDENCE',0,h*.14,.024,0,halfW*.82);
      }
    };
    buildLeaf(leftDoor,1,true);
    buildLeaf(rightDoor,-1,false);
    const sideways=Math.abs(Math.sin(yaw))>.5;
    collider(x,z,sideways?d:w,sideways?w:d,id+' case');
    let travel=0, opened=false;
    const contents: ItemId[]=id==='dorm_locker'?['DOC-LETTER','ITEM-ARC-KEY']:['DOC-PHOTO'];
    function pose() {
      const swing=2.05*smoothstep(travel,0,1);
      leftDoor.rotation.y=-swing;
      rightDoor.rotation.y=swing;
      for (const child of contents) if (items.has(child)) expose(child,opened && travel>.35);
    }
    pose();
    return { casing, set(value:boolean) {
      opened=value;
      if (!value) for (const child of contents) expose(child,false);
    }, update(dt:number) {
      const next=clamp(travel+(opened?1:-1)*dt*1.65,0,1);
      if (next!==travel) { travel=next; pose(); }
    }};
  }

  const beamOrigin = { value: new THREE.Vector3() }, beamAim = { value: new THREE.Vector3(0,0,-1) };
  const traces: { mesh: THREE.Mesh; rooms: RoomId[] }[] = [];
  function uvMaterial(map: THREE.Texture, tint = 0xffffff, useAlphaOnly = false) {
    const mat = new THREE.MeshBasicMaterial({map,color:tint,transparent:true,depthWrite:false,
      side:THREE.DoubleSide,blending:THREE.AdditiveBlending,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-4});
    mat.customProgramCacheKey=()=>useAlphaOnly?'UV contact print':'UV blood deposition';
    mat.onBeforeCompile=shader=>{
      shader.uniforms.beamOrigin=beamOrigin; shader.uniforms.beamAim=beamAim;
      shader.vertexShader='varying vec3 tracePoint;\n'+shader.vertexShader.replace('#include <worldpos_vertex>',
        '#include <worldpos_vertex>\ntracePoint=(modelMatrix*vec4(transformed,1.)).xyz;');
      shader.fragmentShader='varying vec3 tracePoint; uniform vec3 beamOrigin, beamAim;\n'+shader.fragmentShader
        .replace('#include <map_fragment>', [
          '#include <map_fragment>', useAlphaOnly ? 'diffuseColor.rgb=diffuse;' : '',
          'vec3 delta=tracePoint-beamOrigin;',
          'float reach=max(.001,length(delta));',
          'diffuseColor.a *= smoothstep(.965,.988,dot(delta/reach,beamAim))*(1.-smoothstep(5.,11.,reach));',
        ].join('\n'));
    };
    return mat;
  }
  function trace(p: Parent, mat: Finish, x: number, y: number, z: number, w: number, h: number, rooms: RoomId[]) {
    const patch=plane(p,mat,x,y,z,w,h);
    patch.renderOrder=5; patch.visible=false; patch.raycast=()=>{};
    traces.push({mesh:patch,rooms}); return patch;
  }
  const driedBlood=createBloodDragPBR(), luminol=uvMaterial(createUvBloodLuminolTexture());
  // The transparent margin around a transfer is bare concrete. Use a small
  // copy of its coverage for picking, including prints that only show under UV.
  const maskCanvas=document.createElement('canvas');
  maskCanvas.width=64; maskCanvas.height=128;
  const maskCtx=maskCanvas.getContext('2d')!;
  maskCtx.drawImage(luminol.map!.image as HTMLCanvasElement,0,0,64,128);
  const coverage=maskCtx.getImageData(0,0,64,128).data;
  function smear(p: Parent, room: RoomId, ax:number, az:number, bx:number, bz:number, width:number) {
    const x=(ax+bx)/2, z=(az+bz)/2, len=Math.hypot(bx-ax,bz-az);
    const angle=Math.atan2(ax-bx,az-bz);
    const patch=plane(p,driedBlood,x,.006,z,width,len);
    patch.rotation.set(-halfPi,angle,0,'YXZ'); patch.renderOrder=2;
    const hitSurface=patch.raycast.bind(patch);
    patch.raycast=(ray,hits)=>{
      const start=hits.length;
      hitSurface(ray,hits);
      for(let i=hits.length-1;i>=start;i--) {
        const uv=hits[i].uv!;
        const col=clamp(Math.floor(uv.x*64),0,63), row=clamp(Math.floor((1-uv.y)*128),0,127);
        if(coverage[(row*64+col)*4+3]<10) hits.splice(i,1);
      }
    };
    const blue=trace(p,luminol,x,.008,z,width,len,[room]); blue.rotation.copy(patch.rotation);
  }
  function buildWindow() {
    const glazing=group(root,'Double-glazed observation window',0,1.75,-4);
    const glass=createObservationGlassPBR();
    for (const depth of [-.055,.055]) {
      const pane=plane(glazing,glass,0,0,depth,6.4,1.6); pane.renderOrder=3;
      for (const x of [-3.23,3.23]) box(glazing,steel,x,0,depth,.06,1.72,.075);
      for (const y of [-.832,.832]) box(glazing,alloy,0,y,depth,6.50,.064,.08);
      box(glazing,steel,-1.96,0,depth,.035,1.60,.045);
    }
    const fogMap=createGlassCondensationHandprintTexture();
    const film=new THREE.MeshBasicMaterial({map:fogMap,color:0xa9b9b1,transparent:true,opacity:.33,depthWrite:false,side:THREE.DoubleSide});
    const fog=plane(glazing,film,.88,-.04,.059,1.22,.61); fog.renderOrder=4;
    trace(glazing,uvMaterial(fogMap,0x78d8ff,true),.88,-.04,.061,1.22,.61,['CR-01','ISO-06']);
    // Broken arcs and gaps between the pads keep the pressure transfer human-sized.
    const transfer=painted(192,256,g=>{
      const dye=seededRandom(237);
      g.translate(99,151); g.rotate(-.18);
      function pad(x:number,y:number,rx:number,ry:number,angle:number) {
        g.save(); g.translate(x,y); g.rotate(angle);
        for(let i=1;i<22;i++) {
          g.beginPath(); g.ellipse(0,0,rx*i/22,ry*i/22,0,.4*dye(),tau-dye()*1.1);
          g.lineWidth=1+dye(); g.strokeStyle='rgba(131,59,43,'+(.20+dye()*.47)+')'; g.stroke();
        }
        g.restore();
      }
      pad(-11,3,22,34,-.42); pad(14,14,20,20,.34);
      for (const [x,y,l,a] of [[-42,-15,29,-.64],[-23,-48,43,-.22],[-6,-55,48,-.06],[12,-51,43,.10],[28,-38,33,.23]]) {
        pad(x,y,5.4,l*.42,a); pad(x+Math.sin(a)*l*.53,y-l*.61,6.2,10,a);
      }
      for(let i=0;i<15;i++) {
        const x=(dye()-.5)*44;
        g.fillStyle='rgba(110,51,40,.19)'; g.fillRect(x,24,1+dye()*2,6+dye()*54);
      }
    });
    const old=new THREE.MeshStandardMaterial({map:transfer,roughness:.44,side:THREE.DoubleSide,transparent:true,opacity:.62,depthWrite:false});
    plane(glazing,old,.91,-.02,.063,.34,.45).renderOrder=4;
    trace(glazing,uvMaterial(transfer,0x91edff,true),.91,-.02,.065,.34,.45,['CR-01','ISO-06']);
    sign(root,'OBS / 01','隔离观察窗','OBSERVATION • LAMINATED',3.99,1.93,-3.901,0,1.22);
  }

  function buildControl() {
    const room=group(root,'CR-01 · 值班总控室');
    const desk=bench(room,'Control desk',-2.26,-3.15,4.24,1.16,.82,wood);
    for (const x of [-1.63,1.67]) {
      box(desk,olive,x,.40,-.02,.72,.70,.90);
      for(let i=0;i<7;i++) box(desk,rubber,x-.21+i*.068,.39,.44,.024,.21,.01);
    }
    const bank=register(group(desk,'Monitor bank'),{id:'cctv_desk',kind:'cctv_desk',roomId:'CR-01',label:'站内监控台'});
    let seenBy: THREE.WebGLRenderer|undefined, nextField=0, sequence=0;
    const feeds=cameraStations.map((station,index)=>{
      const crt=group(bank,station.id+' CRT',-1.37+index*.94,.82,-.11,(1-index)*.09);
      box(crt,rubber,0,.048,-.05,.72,.096,.43);
      box(crt,olive,0,.383,-.03,.89,.65,.49);
      box(crt,steel,0,.394,.226,.873,.625,.047);
      box(crt,rubber,-.033,.398,.256,.753,.555,.043);
      for(let i=0;i<11;i++) box(crt,rubber,-.34+i*.061,.712,-.04,.019,.008,.27);
      const stamp=createCctvFeedTexture(station.id,station.title,false,0);
      const material=new THREE.MeshBasicMaterial({map:stamp,toneMapped:false});
      const target=new THREE.WebGLRenderTarget(240,180,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
      const signal={value:0}, flash={value:0};
      material.onBeforeCompile=s=>{
        s.uniforms.liveCamera={value:target.texture}; s.uniforms.liveSignal=signal; s.uniforms.frameSlip=flash;
        s.fragmentShader='uniform sampler2D liveCamera; uniform float liveSignal, frameSlip;\n'+s.fragmentShader
          .replace('#include <map_fragment>',[
            'vec3 tape=texture2D(map,vMapUv).rgb;',
            'vec3 actual=texture2D(liveCamera,vMapUv).rgb;',
            'float luma=dot(actual,vec3(.24,.65,.11));',
            'float scan=.92+.08*sin(vMapUv.y*930.);',
            'float phosphor=(.027+1.16*pow(clamp(luma,0.,1.),.72))*scan;',
            'float osd=(step(.90,vMapUv.y)+step(vMapUv.y,.092))*smoothstep(.40,.64,tape.r);',
            'vec3 feed=mix(vec3(phosphor)*vec3(.92,1.,.96),vec3(.78),osd);',
            'diffuseColor.rgb*=mix(tape,feed,liveSignal*(1.-frameSlip));',
          ].join('\n'));
      };
      const surface=plane(crt,material,-.033,.399,.28,.696,.522);
      surface.name=station.id+' phosphor'; surface.onAfterRender=renderer=>{seenBy=renderer;};
      rod(crt,brass,[.37,.20,.25],[.37,.20,.278],.024);
      indicator(crt,.37,.135,.25,0x9db67a);
      const camera=new THREE.PerspectiveCamera(64,4/3,.12,25);
      camera.position.set(...station.eye); camera.lookAt(...station.aim);
      camera.userData.securityCamera=true;
      return {station,stamp,ctx:stamp.image.getContext('2d')!,material,target,camera,signal,flash};
    });
    const keys=group(bank,'Video switcher',-.46,.85,.364);
    box(keys,rubber,0,0,0,1.26,.065,.245);
    for(let j=0;j<3;j++) for(let i=0;i<13;i++)
      box(keys,(i===12?enamel:olive),-.54+i*.089,.047,-.072+j*.070,.072,.026,.054);
    const clipboard=group(desk,'Dispatch clipboard',1.52,.831,.31,-.12);
    box(clipboard,wood,0,0,0,.255,.017,.35);
    item(clipboard,'DOC-ORDER',0,.010,0);
    const mug=group(desk,'Coffee mug',.75,.824,.29);
    lathe(mug,ivory,[[.031,0],[.047,.008],[.055,.103],[.050,.105],[.043,.096],[.038,.02],[0,.02]]);
    cable(mug,ivory,[[-.046,.083,0],[-.077,.077,0],[-.081,.050,0],[-.046,.029,0]],.007);
    rod(mug,leather,[0,.067,0],[0,.069,0],.046);
    const stain=mesh(mug,new THREE.TorusGeometry(.049,.003,4,36,5.8),leather,.105,.001,.012);
    stain.rotation.x=-halfPi;
    for (let c=0;c<3;c++) {
      const points:XYZ[]=[[-1.38+c*.92,1.10,-.40],[-1.28+c*.92,.844,-.46]];
      for (let k=0;k<=26;k++) {
        const a=k*tau/11;
        points.push([-.12+c*.36+.14*Math.cos(a),.834+k*.0008,-.34+.14*Math.sin(a)]);
      }
      points.push([1.92,.80,-.44],[1.95,.24,-.36],[1.63,.16,-.24]);
      cable(desk,rubber,points,.008,66);
    }
    const seat=group(room,'Swivel chair',-2.95,0,-1.90,.64);
    rod(seat,alloy,[0,.10,0],[0,.51,0],.049);
    for(let i=0;i<5;i++) {
      const x=.28*Math.cos(i*tau/5),z=.28*Math.sin(i*tau/5);
      rod(seat,alloy,[0,.15,0],[x,.080,z],.024); oval(seat,rubber,x,.055,z,.049,.050,.043);
    }
    oval(seat,rubber,0,.50,0,.26,.070,.24);
    rod(seat,alloy,[0,.39,.17],[0,.91,.21],.027);
    oval(seat,leather,0,.91,.20,.24,.21,.052);
    collider(-2.95,-1.90,.54,.55,'Swivel chair');
    const pa=register(group(room,'Wall PA',4.88,1.54,-2.63,-halfPi),
      {id:'intercom_cr01',kind:'intercom_chen',roomId:'CR-01',label:'总控室广播对讲机'});
    box(pa,olive,0,0,0,.53,.69,.13); bolts(pa,.47,.62,.068);
    for(let i=0;i<9;i++) box(pa,black,0,.22-i*.027,.070,.35,.013,.008);
    box(pa,rubber,-.085,-.19,.091,.144,.10,.046); indicator(pa,.115,-.17,.069,0xcc764a);
    sign(pa,'PA / 1','按住通话','TRANSMIT',0,-.062,.069,0,.31);
    pipe(room,[-4.69,2.87,3.30],[4.66,2.87,3.30],.092);
    return {
      power(level:number) { for(const f of feeds) f.material.color.setScalar(level); },
      update(h:HorrorState, inRoom:boolean, time:number) {
        const renderer=seenBy; seenBy=undefined;
        if(!inRoom || (time<nextField && time>=nextField-1)) return;
        nextField=time+.12;
        const f=feeds[sequence++%feeds.length];
        // The director encodes cctv_figure_flash as a .7 CMOS glitch in HorrorState.
        const slipped=h.cmosGlitch>.38 && !h.stalker.active;
        const withFigure=(h.stalker.active && f.station.id==='COR-02') || slipped;
        const tapeTime=slipped ? time-time%5.6+Math.min(time%5.6,.9) : time;
        drawCctvFeedFrame(f.ctx,f.station.id,f.station.title,withFigure,h.cmosGlitch,tapeTime);
        f.stamp.needsUpdate=true;
        f.flash.value=slipped?1:0;
        if(renderer && f.material.color.r>.03) {
          captureCamera(renderer,scene,f.camera,f.target,bank); f.signal.value=1;
        }
      },
      dispose() { for(const f of feeds) f.target.dispose(); seenBy=undefined; },
    };
  }

  function buildCorridor() {
    const room=group(root,'COR-02 · 中央主廊');
    const trail=register(group(room,'Floor transfer'),{id:'blood_trail',kind:'blood_trail',roomId:'COR-02',label:'地面拖拽血痕'});
    smear(trail,'COR-02',5.21,-.10,9.47,-.51,1.07);
    smear(trail,'COR-02',9.39,-.49,12.78,-.68,.91);
    smear(trail,'COR-02',12.72,-.64,14.04,-2.18,.88);
    for (const [x,z,id,zh,en] of [
      [6.12,-2.099,'ARC-05','监控档案室','TAPE ARCHIVE'],[12.23,-2.099,'DUCT-07','地下检修道','MAINTENANCE'],
      [9.54,2.099,'PWR-03','配电与旧泵房','DIESEL / PUMPS'],[15.76,2.099,'DOR-04','值班宿舍','BUNKS / INFIRMARY'],
    ] as const) sign(room,id,zh,en,x,1.89,z,z>0?Math.PI:0,1.16);
    sign(room,'CR-01','值班总控室','WATCH OFFICE',5.10,1.88,1.48,halfPi,1.02);
    for(let i=0;i<3;i++) pipe(room,[5.13,2.66+i*.057,1.15+i*.28],[18.84,2.66+i*.057,1.15+i*.28],.065+i*.017,i===1?olive:steel);
    for(const x of [6.15,9.65,13.1,17.1]) {
      box(room,alloy,x,2.51,1.42,.065,.047,1.02);
      for(const z of [.98,1.88]) rod(room,steel,[x,2.52,z],[x,2.98,z],.015);
    }
    // A welded service hatch sits beside the open passage. Its bottom seam lies over
    // a metal shoe, so the tucked paper is covered until it clears the slot.
    const slot=group(room,'Welded transfer slot',15.62,0,-2.09);
    box(slot,steel,0,.70,-.015,1.24,1.32,.074);
    box(slot,olive,0,.72,.027,1.11,1.19,.035);
    for(const x of [-.58,.58]) {
      box(slot,alloy,x,.71,.055,.018,1.27,.013);
      for(let j=0;j<11;j++) oval(slot,steel,x,.15+j*.112,.060,.018,.041,.012);
    }
    box(slot,black,0,.053,.043,.94,.061,.018);
    box(slot,steel,0,.080,.076,1.00,.027,.082);
    sign(slot,'07 / B','焊死　禁撬','SEALED TRANSFER',0,.83,.055,0,.68);
    const note=item(room,'DOC-SLOT-NOTE',15.62,.014,-2.22,-halfPi,-.07,false);
    let slide=0;
    const pillar=group(room,'Pipe chase',11.48,0,1.61);
    box(pillar,concrete,0,1.50,0,.65,3,.88);
    for(const x of [-.31,.31]) box(pillar,steel,x,.55,-.45,.047,1.10,.030);
    const chase=collider(11.48,1.61,.65,.88,'Pipe chase');
    const cover=new THREE.Box3(new THREE.Vector3(chase.minX,0,chase.minZ),new THREE.Vector3(chase.maxX,3,chase.maxZ));

    pipe(room,[10.2,2.66,1.15],[10.2,2.66,.2],.042);
    rod(room,steel,[10.2,2.67,.2],[10.2,2.42,.2],.033);
    rod(room,brass,[10.2,2.46,.2],[10.2,2.43,.2],.052);
    // A rough, shallow perimeter and a clear wet centre catch the ceiling strip at grazing angles.
    const env=painted(256,128,g=>{
      const wash=g.createLinearGradient(0,0,0,128); wash.addColorStop(0,'#657678');
      wash.addColorStop(.57,'#323d3b'); wash.addColorStop(1,'#212321');
      g.fillStyle=wash; g.fillRect(0,0,256,128);
      g.fillStyle='#d7e2d3'; g.fillRect(31,31,70,5); g.fillRect(168,43,34,3);
      g.fillStyle='#706952'; g.fillRect(117,53,22,12);
    });
    env.mapping=THREE.EquirectangularReflectionMapping;
    for(const metal of [steel,olive,alloy,brass,grate]) {metal.envMap=env; metal.envMapIntensity=.44;}
    const wet=new THREE.MeshPhysicalMaterial({color:0x59625c,roughness:.085,metalness:.34,clearcoat:1,
      clearcoatRoughness:.04,envMap:env,envMapIntensity:.93});
    const outline=new THREE.Shape();
    for(let i=0;i<=72;i++) {
      const a=i*tau/72, r=1+.095*Math.sin(3*a+.2)+.064*Math.cos(7*a)+.033*Math.sin(11*a);
      const x=1.08*r*Math.cos(a),y=.44*r*Math.sin(a);
      if (i===0) outline.moveTo(x,y); else outline.lineTo(x,y);
    }
    const footprint=new THREE.ShapeGeometry(outline);
    const {position,uv}=footprint.attributes;
    for(let i=0;i<position.count;i++) uv.setXY(i,(5.2+position.getX(i))/3,(2+position.getY(i))/3);
    const dampSlab=slab.clone();
    dampSlab.color.setHex(0xb6bdba);dampSlab.roughness=.56;dampSlab.bumpScale=.002;
    const margin=mesh(room,footprint,dampSlab,10.2,.002,.2);
    margin.scale.set(1.025,1.04,1);margin.rotation.x=-halfPi;margin.castShadow=false;
    const pool=new Reflector(footprint,{textureWidth:256,textureHeight:160,multisample:0,clipBias:.002,shader:{
      uniforms:{color:{value:null},textureMatrix:{value:null},tDiffuse:{value:null},waterTime:{value:0}},
      vertexShader:[
        'uniform mat4 textureMatrix; varying vec4 film; varying vec3 surface; varying vec2 local;',
        'void main(){local=position.xy;surface=(modelMatrix*vec4(position,1.)).xyz;',
        'film=textureMatrix*vec4(position,1.);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      ].join('\n'),
      fragmentShader:[
        'uniform sampler2D tDiffuse; uniform float waterTime;',
        'varying vec4 film; varying vec3 surface; varying vec2 local;',
        'void main(){float age=mod(waterTime,2.18)-1.0195;float r=length(local);',
        'float crest=exp(-90.*abs(r-.45*age))*step(0.,age)*(1.-smoothstep(.5,1.,age));',
        'vec2 offset=.004*crest*sin(54.*(r-.45*age))*local/max(r,.001);',
        'vec3 reflected=texture2D(tDiffuse,film.xy/film.w+offset).rgb;',
        'float incidence=abs(normalize(cameraPosition-surface).y);',
        'float fresnel=.08+.83*pow(1.-incidence,3.);',
        'gl_FragColor=vec4(reflected*vec3(.90,.97,.94),.13+fresnel);',
        '#include <tonemapping_fragment>','#include <colorspace_fragment>','}',
      ].join('\n'),
    }});
    const film=pool.material as THREE.ShaderMaterial;
    film.transparent=true;film.depthWrite=false;
    pool.position.set(10.2,.004,.2);pool.rotation.x=-halfPi;pool.name='Reflective leak puddle';
    pool.renderOrder=1;room.add(pool);
    let lastReflection=-Infinity;
    const reflect=pool.onBeforeRender.bind(pool);
    pool.onBeforeRender=(...args)=>{
      const camera=args[2],time=film.uniforms.waterTime.value;
      if(camera.userData.securityCamera || (time>=lastReflection && time-lastReflection<.085)) return;
      lastReflection=time;reflect(...args);
    };
    const drop=oval(room,wet,10.2,2.413,.2,.011,.018,.011); drop.name='Falling condensation';
    const rippleGeo=new THREE.TorusGeometry(1,.015,6,48);
    const waves=[0,.15].map(delay=>{
      const m=new THREE.MeshBasicMaterial({color:0xa0b5b0,transparent:true,depthWrite:false});
      const wave=mesh(room,rippleGeo,m,10.2,.008,.2);
      wave.name='Puddle ripple'; wave.rotation.x=-halfPi; wave.castShadow=wave.visible=false;
      return {wave,delay};
    });
    function update(h:HorrorState,dt:number,time:number) {
      film.uniforms.waterTime.value=time;
      slide=clamp(slide+(h.slotNoteSlid?1:-1)*dt*1.20,0,1);
      const t=smoothstep(slide,0,1);
      note.position.set(15.62-.10*t,.014,-2.22+.89*t);
      note.rotation.y=-.07-.18*t;
      expose('DOC-SLOT-NOTE',h.slotNoteSlid && slide>.30);
      const phase=time%2.18, fall=Math.max(0,phase-.32), flight=Math.sqrt(2*2.40/9.81);
      drop.visible=fall<flight; drop.position.y=2.413-4.905*Math.min(fall,flight)**2;
      drop.scale.set(.011,.015+.021*Math.min(fall,flight),.011).multiplyScalar(.4+.6*Math.min(phase/.32,1));
      for(const {wave,delay} of waves) {
        const age=fall-flight-delay;
        wave.visible=age>=0 && age<.88;
        if(wave.visible) {
          const radius=.021+.40*age;
          wave.scale.set(radius,radius,.09);
          wave.material.opacity=.43*(1-age/.88)**1.6;
        }
      }
    }
    return {cover,update,dispose:()=>pool.getRenderTarget().dispose()};
  }

  function buildExit() {
    const hinge=group(root,'Surface blast gate hinge',19.06,0,-1.22);
    const leaf=register(group(hinge,'Pressure leaf',0,0,1.22,-halfPi),
      {id:'exit_door',kind:'exit_door',label:'地表气密主闸 EXIT-00',roomId:'COR-02',requiresZone:'ZONE_EXIT_VALVE'});
    box(leaf,rubber,0,1.16,0,2.39,2.32,.18);
    box(leaf,steel,0,1.16,.076,2.35,2.29,.15);
    for(const x of [-1.03,1.03]) {
      box(leaf,olive,x,1.16,.166,.15,2.18,.065);
      for(let i=0;i<7;i++) oval(leaf,alloy,x,.18+i*.323,.205,.029,.029,.017);
    }
    for(const y of [.31,.79,1.58,2.05]) box(leaf,steel,0,y,.16,1.95,.076,.056);
    sign(leaf,'EXIT-00','地表气密主闸','SURFACE BULKHEAD',0,1.91,.201,0,1.30);
    const dogs=[-.91,.91].map(x=> {
      const bolt=group(leaf,'Retracting locking dog',x,.68,.22);
      rod(bolt,alloy,[-.26,0,0],[.26,0,0],.048);
      return bolt;
    });
    gauge(leaf,.54,1.38,.211,.102,'bar');
    const pilot=indicator(leaf,.55,1.09,.207,0x98b67a);
    rod(leaf,steel,[0,1.14,.16],[0,1.14,.23],.146);
    rod(leaf,alloy,[0,1.14,.21],[0,1.14,.34],.073);
    box(leaf,brass,0,1.14,.36,.042,.042,.12);
    const wheel=buildArtifactModel('wheel');
    wheel.name='Mounted cast-iron wheel'; wheel.scale.setScalar(1.85);
    wheel.position.set(0,1.14,.382); leaf.add(wheel); wheel.visible=false;
    const stop=collider(19.0,0,.27,2.4,'exit_door');
    const placeLeaf=hingedColliders(leaf,-1.195,1.195,-.091,.224,'Surface gate leaf');
    const stairs=group(root,'Surface stairwell beyond EXIT-00');
    floor(slab,19,22.25,-1.31,1.31);
    for(const z of [-1.32,1.32]) {
      box(stairs,concrete,20.64,1.52,z,3.35,3.04,.12);
      collider(20.64,z,3.35,.12,'Exit jamb return');
    }
    box(stairs,concrete,20.64,3.01,0,3.35,.16,2.76);
    for(let i=0;i<8;i++) box(stairs,slab,20.10+i*.28,.045+i*.055,0,.28,.09+i*.11,2.55);
    const glow=new THREE.MeshBasicMaterial({color:0xb9cbd0,fog:false});
    box(stairs,glow,22.28,1.54,0,.08,3.08,2.65); collider(22.28,0,.08,2.76,'Surface landing');
    return {wheel,pilot,set(progress:number) {
      const p=clamp(progress,0,1);
      wheel.rotation.z=-tau*1.65*smoothstep(p,0,.78);
      dogs.forEach((bolt,i)=>{bolt.position.x=(i?1:-1)*(.91-.29*smoothstep(p,0,.28));});
      const angle=halfPi*smoothstep(p,.17,1);
      hinge.rotation.y=angle;
      stop.active=angle===0;
      placeLeaf(!stop.active);
    }};
  }

  function buildPower() {
    const room=group(root,'PWR-03 · 配电与旧泵房');
    const skid=group(room,'Diesel generator skid',6.62,0,6.66,halfPi);
    box(skid,steel,0,.155,0,2.83,.25,1.24);
    for(const x of [-1.23,1.23]) for(const z of [-.45,.45])
      box(skid,rubber,x,.075,z,.19,.15,.19);
    const motor=group(skid,'Diesel on rubber mounts',0,.28,0);
    box(motor,olive,-.22,.37,0,1.75,.71,.77);
    box(motor,steel,-.22,.65,0,1.83,.10,.86);
    for(let i=0;i<4;i++) {
      const x=-.88+i*.43;
      box(motor,olive,x,.83,-.035,.33,.31,.60);
      oval(motor,olive,x,.985,-.035,.174,.080,.293);
      for(const dz of [-.19,.19]) rod(motor,alloy,[x,.99,dz],[x,1.026,dz],.021);
      cable(motor,steel,[[x,.82,.25],[x,.82,.45],[x-.07,.73,.51],[x-.13,.64,.51]],.055);
      rod(motor,brass,[x-.04,.30,.398],[x,.57,.409],.016);
    }
    pipe(motor,[-1.02,.64,.51],[.63,.64,.51],.066);
    rod(motor,olive,[.66,.39,0],[1.20,.39,0],.38);
    for(let i=0;i<9;i++) rod(motor,steel,[.68+i*.055,.39,0],[.697+i*.055,.39,0],.39);
    box(motor,black,-1.20,.59,0,.20,1.05,1.0);
    for(let i=0;i<15;i++) box(motor,alloy,-1.315,.13+i*.065,0,.018,.019,.92);
    gauge(motor,.24,.42,.408,.085,'OIL'); gauge(motor,-.07,.43,.408,.077,'H₂O');
    cable(skid,steel,[[-.98,.92,.51],[-1.13,1.02,.49],[-1.16,1.46,.32],[-1.16,1.55,-.19],
      [-1.16,1.55,-.57],[-1.16,2.05,-.69]],.087);
    pipe(skid,[-1.16,1.98,-.69],[-1.16,2.91,-.69],.103);
    pipe(room,[5.40,2.84,3.15],[5.40,2.84,8.90],.116);
    collider(6.62,6.66,1.52,2.91,'Diesel skid');
    const tag=group(room,'Bolted operating sign',5.12,1.52,4.45,halfPi);
    box(tag,ivory,0,0,0,.32,.41,.028);
    item(tag,'DOC-PUMP-LOG',0,0,.018,0); bolts(tag,.295,.374,.014);
    const panel=register(group(room,'Distribution cabinet',11.76,1.43,4.97,-halfPi),
      {id:'breaker_panel',kind:'breaker_panel',label:'老柴油机四区分路配电柜',roomId:'PWR-03'});
    box(panel,olive,0,0,0,1.64,1.34,.25);
    box(panel,steel,0,-.007,.136,1.56,1.26,.035);
    sign(panel,'GEN / 04','四区分路　限合两路','DIESEL DISTRIBUTION',0,.45,.161,0,1.10);
    bolts(panel,1.46,1.16,.155);
    const switches=POWER_ZONE_LIST.map((zone,i)=>{
      const x=-.54+i*.36;
      const lever=toggle(panel,x,-.097,.166,1.03,rubber);
      const green=indicator(panel,x-.05,.215,.168,0x77cf91), red=indicator(panel,x+.05,.215,.168,0xc94c35);
      sign(panel,zone.code,zone.name,'',x,-.405,.161,0,.32);
      return {id:zone.id,lever,green,red};
    });
    collider(11.76,4.97,.32,1.65,'Distribution cabinet');
    const sump=group(room,'Half-lifted sump grate',9.5,0,7.525);
    for(const x of [-1.02,1.02]) box(sump,steel,x,-.30,0,.048,.63,1.73);
    for(const z of [-.85,.85]) box(sump,steel,0,-.30,z,2.07,.63,.048);
    const water=matte(0x242e2c,.11,.32);
    box(sump,water,0,-.47,0,2.01,.017,1.67);
    for(const x of [-1.02,1.02]) box(sump,alloy,x,.013,0,.080,.035,1.79);
    for(const z of [-.85,.85]) box(sump,alloy,0,.013,z,2.11,.035,.071);
    const lid=group(sump,'Raised iron grating',0,.037,.83);
    lid.rotation.x=.67;
    for(let i=0;i<20;i++) box(lid,steel,-.945+i*.1,0,-.655,.028,.045,1.31);
    for(const z of [-1.31,-.67,0]) box(lid,alloy,0,0,z,2.00,.045,.031);
    rod(sump,steel,[.85,-.03,-.54],[.85,.80,-.19],.022);
    collider(9.50,7.525,2.00,1.65,'Open sump');
    // The grate lifted the empty jacket by one cuff. The trouser folds, laced
    // work shoe and exposed paired bones read as a single deposit in the silt.
    const clothes=matte(0x55574c,.98), bone=matte(0x9c8869,.89);
    clothes.map=clothes.bumpMap=clothMap; clothes.bumpScale=.002;clothes.side=THREE.DoubleSide;
    const remains=group(sump,'Collapsed pump-room workwear',-.23,-.34,.19,-.34);
    const jacket=mesh(remains,coatGeometry([[-.32,.156,.022,.005],[-.29,.213,.030,0],
      [-.22,.188,.037,.012],[-.15,.201,.029,.006],[-.10,.179,.043,.002],[-.036,.193,.051,-.009],
      [.074,.203,.061,-.011],[.15,.223,.051,0],[.19,.211,.048,.009],[.215,.089,.021,.002]],.10),clothes);
    jacket.rotation.x=-halfPi;
    cable(remains,clothes,[[-.04,.040,.30],[-.026,.063,.18],[-.02,.071,.014],[-.010,.063,-.15]],.009);
    for(let j=0;j<4;j++) oval(remains,rubber,-.022,.062,-.132+j*.098,.009,.002,.009);
    const collar=group(remains,'Frayed jacket collar',0,.046,-.18);
    for(const side of [-1,1]) box(collar,clothes,side*.061,.013,.028,.069,.026,.106).rotation.y=side*.47;
    box(remains,clothes,.103,.059,-.088,.089,.012,.090).rotation.y=.11;
    const sleeve=mesh(remains,coatGeometry([[-.17,.059,.032,0],[-.14,.067,.034,-.008],
      [-.10,.059,.027,0],[.02,.084,.048,.012],[.12,.074,.034,0],[.17,.097,.045,0]],.12),clothes,-.213,.033,-.040);
    sleeve.rotation.set(-1.35,.28,-.54,'YXZ');
    const shoe=group(remains,'Laced work shoe',-.32,-.013,.31,-.49);
    cushion(shoe,rubber,0,0,0,.155,.030,.282,.014);
    oval(shoe,leather,0,.039,.042,.075,.044,.098);
    const upper=mesh(shoe,coatGeometry([[.010,.074,.095,-.029],[.045,.069,.085,-.031],
      [.087,.061,.064,-.046],[.121,.053,.046,-.065],[.126,.044,.040,-.066]],.055),leather);
    upper.rotation.z=-.084;
    for(let i=0;i<4;i++) for(const side of [-1,1])
      rod(shoe,fabric,[side*.031,.070+i*.010,.03-i*.021],[-side*.031,.076+i*.010,.01-i*.021],.0033);
    for(const side of [-1,1]) {
      const x=.106+side*.022;
      cable(remains,bone,[[x,.044,-.178],[x+.012,.041,-.245],[x+.055,.037,-.355]],side<0?.011:.014);
      oval(remains,bone,x+.055,.037,-.355,.019,.012,.024);
    }
    box(sump,steel,.16,-.162,-.57,.69,.039,.48);
    item(sump,'ITEM-ZHOU-REMAINS',.16,-.134,-.59,-halfPi,.13);
    return {switches,motor};
  }

  function buildDorm() {
    const room=group(root,'DOR-04 · 值班宿舍与医务角');
    const ticking=matte(0xa29c81,.98);
    const textile=painted(256,256,g=>{
      g.fillStyle='#898976'; g.fillRect(0,0,256,256);
      const r=seededRandom(1114);
      for(let i=0;i<145;i++) {
        const x=r()*256,y=r()*256,s=2+r()**3*32;
        const stain=g.createRadialGradient(x,y,0,x,y,s);
        stain.addColorStop(0,i%5?'#564c333e':'#593d2f65'); stain.addColorStop(1,'#57513b00');
        g.fillStyle=stain;g.fillRect(x-s,y-s,s*2,s*2);
      }
      g.fillStyle='#787969'; for(let i=0;i<256;i+=4) g.fillRect(0,i,256,.52);
    });
    const blanket=new THREE.MeshStandardMaterial({map:textile,bumpMap:textile,bumpScale:.0018,roughness:1,side:THREE.DoubleSide});
    for(const [bedIndex,z] of [4.60,7.58].entries()) {
      const bed=group(room,'Steel double bunk '+(bedIndex+1),18.06,0,z);
      for(const x of [-.55,.55]) for(const dz of [-1.05,1.05])
        rod(bed,olive,[x,.025,dz],[x,2.03,dz],.035);
      for(const h of [.47,1.48]) {
        box(bed,rubber,0,h-.047,0,1.13,.084,2.12);
        box(bed,ticking,0,h+.045,0,1.09,.12,2.04);
        oval(bed,ivory,.016,h+.147,-.757,.423,.090,.205).rotation.y=.055;
        const sheet=new THREE.PlaneGeometry(1,1,22,29);
        const vertices=sheet.attributes.position;
        for(let i=0;i<vertices.count;i++) {
          const u=vertices.getX(i)+.5,v=vertices.getY(i)+.5;
          const x=-.65+u*1.26, dz=-.47+v*1.47;
          const fold=.016*Math.sin(u*20+v*5)+.008*Math.cos(33*v-6*u);
          const hem=.14*Math.max(0,1-u/.085)**1.3+.07*Math.max(0,(u-.93)/.07);
          vertices.setXYZ(i,x+.012*Math.sin(14*v),h+.129+fold-hem,dz+.036*Math.sin(9*u+v*2));
        }
        sheet.computeVertexNormals(); mesh(bed,sheet,blanket);
        for(const x of [-.56,.56]) rod(bed,olive,[x,h,-1.07],[x,h,1.07],.028);
      }
      for(const dz of [.73,1.04]) rod(bed,alloy,[-.58,.049,dz],[-.58,1.79,dz],.021);
      for(let i=0;i<5;i++) rod(bed,alloy,[-.58,.22+i*.29,.73],[-.58,.22+i*.29,1.04],.016);
      rod(bed,olive,[-.55,1.81,-1.05],[-.55,1.81,.32],.023);
      collider(18.06,z,1.18,2.16,'Bunk');
    }
    item(room,'ITEM-HARDHAT',17.50,.013,4.46,-halfPi,.57);
    const dining=bench(room,'Ration table',14.35,6.68,1.86,1.10,.78,wood);
    for(const dx of [-1.21,1.21]) for(const dz of [-.43,.43]) {
      const stool=group(dining,'Welded dining stool',dx,0,dz);
      box(stool,wood,0,.39,0,.32,.06,.32);
      for(const a of [-.12,.12]) for(const b of [-.12,.12]) box(stool,steel,a,.18,b,.031,.36,.031);
      collider(14.35+dx,6.68+dz,.32,.32,'Stool');
    }
    const ration=matte(0x746042,.7), broth=matte(0x66503c,.31);
    const bowls=[[-.60,-.28],[.53,-.25],[-.63,.29],[.55,.29],[-.05,.065]];
    for(const [i,[dx,dz]] of bowls.entries()) {
      const bowl=group(dining,'Enamel ration bowl '+(i+1),dx,.786,dz,i*.71);
      lathe(bowl,ivory,[[.049,0],[.054,.008],[.079,.025],[.102,.064],[.114,.093],[.112,.099],
        [.106,.098],[.096,.072],[.066,.033],[.038,.023],[0,.023]]);
      ring(bowl,olive,0,.097,0,.109,.0034).rotation.x=-halfPi;
      rod(bowl,broth,[0,.036,0],[0,.038,0],.064);
      for(let j=0;j<11;j++) {
        const a=random()*tau,r=.052*Math.sqrt(random());
        oval(bowl,j%3?ration:ivory,Math.cos(a)*r,.040+random()*.006,Math.sin(a)*r,.009,.004,.005);
      }
      rod(bowl,wood,[.068,.098,-.15],[.082,.101,.103],.0033);
    }
    const tinLabel=painted(320,100,g=>{
      g.fillStyle='#b6a177';g.fillRect(0,0,320,100);g.fillStyle='#804936';g.fillRect(0,8,320,9);
      g.font='bold 23px sans-serif';g.fillStyle='#383d34';g.fillText('午餐肉罐头',14,49);
      g.font='bold 18px monospace';g.fillText('批次 2004-10',15,80);g.fillText('10 / 2004',191,49);
    });
    const tinSkin=new THREE.MeshStandardMaterial({map:tinLabel,roughness:.75,metalness:.20});
    for (const [i,x] of [-.28,.28].entries()) {
      const can=group(dining,'Opened 2004-10 ration tin',x,.785,-.40,i*.7);
      rod(can,tinSkin,[0,.005,0],[0,.11,0],.051);
      rod(can,black,[0,.111,0],[0,.113,0],.047);
      ring(can,alloy,0,.113,0,.051,.003).rotation.x=halfPi;
      const lid=group(can,'Peeled lid',0,.113,-.042);
      lid.rotation.x=-.90; rod(lid,alloy,[0,0,.037],[0,.002,.037],.045);
    }
    const cal=group(room,'Dorm tear-off calendar',13.79,1.71,9.097,Math.PI);
    box(cal,wood,0,0,0,.48,.65,.029);print(cal,createCalendarTexture(),0,0,.018,.456,.615);
    sign(room,'03','周海　柜锁用回家那天的月和日','十一月十四　回家换被',18.895,1.22,5.77,-halfPi,.78);
    const med=group(room,'Medical corner',12.35,0,4.68,halfPi);
    for(const x of [-.86,.86]) for(const z of [-.23,.23]) box(med,olive,x,.90,z,.044,1.8,.044);
    for(const y of [.29,.96,1.58]) box(med,alloy,0,y,0,1.82,.041,.54);
    const amber=new THREE.MeshPhysicalMaterial({color:0x924b1e,roughness:.22,metalness:.09,clearcoat:1});
    for(let i=0;i<7;i++) {
      const x=-.66+(i%4)*.16,z=-.075+Math.floor(i/4)*.143;
      rod(med,amber,[x,1.61,z],[x,1.747,z],.035);
      rod(med,amber,[x,1.745,z],[x,1.788,z],.023); rod(med,alloy,[x,1.782,z],[x,1.804,z],.025);
      rod(med,ivory,[x,1.636,z],[x,1.681,z],.0355);
    }
    for(let i=0;i<3;i++) {
      const x=.36+i*.14;
      rod(med,ticking,[x,1.665,-.062],[x,1.665,.08],.063);
      ring(med,blood,x,1.665,.081,.041,.006);
    }
    sign(med,'MED','值班医务角','SEDATIVE STORE',.33,1.61,-.21,0,.70);
    item(med,'DOC-MEDICAL',.10,.988,.10,-halfPi,.15);
    collider(12.35,4.68,.54,1.84,'Medical shelves');
    const locker=wardrobe(room,'dorm_locker','DOR-04','周海个人铁皮衣柜',16.50,8.78,Math.PI,1.05,2.03,.57);
    item(locker.casing,'DOC-LETTER',-.12,.918,.092,-halfPi,.13,false);
    item(locker.casing,'ITEM-ARC-KEY',.16,1.48,.065,-.12,-.04,false);
    rod(locker.casing,brass,[.16,1.55,-.24],[.16,1.55,.071],.010);
    return locker;
  }

  function buildArchive() {
    const room=group(root,'ARC-05 · 监控与磁带档案室');
    function filing(x:number,z:number,yaw:number,count:number) {
      const row=group(room,'Olive file drawers',x,0,z,yaw);
      for(let i=0;i<count;i++) {
        const cx=(i-(count-1)/2)*.64;
        box(row,olive,cx,.81,0,.62,1.62,.59);
        for(let j=0;j<4;j++) {
          const y=.22+j*.389;
          box(row,steel,cx,y,.301,.566,.35,.024);
          box(row,ivory,cx,y+.059,.316,.118,.048,.007);
          rod(row,alloy,[cx-.079,y-.047,.351],[cx+.079,y-.047,.351],.012);
        }
      }
      collider(x,z,.62,count*.64,'Filing cabinets');
    }
    filing(5.45,-7.30,halfPi,3); filing(11.55,-4.12,-halfPi,3);
    const shelf=group(room,'Open accession shelves',5.43,0,-4.87,halfPi);
    for(const x of [-.64,.64]) for(const z of [-.22,.22]) box(shelf,olive,x,.93,z,.036,1.86,.036);
    for(const y of [.16,.71,1.24,1.85]) box(shelf,olive,0,y,0,1.34,.040,.49);
    for(let i=0;i<6;i++) box(shelf,i%2?fabric:wood,-.52+i*.084,.91,-.052,.075,.36,.27);
    item(shelf,'TAPE-2001',.21,1.270,.132,-halfPi,.11);
    collider(5.43,-4.87,.50,1.34,'Accession shelf');
    const desk=bench(room,'Archive worktable',7.95,-7.87,3.00,1.12,.88,wood);
    box(desk,olive,.25,.515,.075,1.1,.034,.62);
    const tape=item(desk,'TAPE-WANG',.415,.553,.358,-.53,-.11);
    // The tape leans on a torn strip under the front lip, its label facing the aisle.
    box(desk,fabric,.418,.562,.318,.119,.037,.008).rotation.z=.14;
    tape.scale.setScalar(1.12);
    item(desk,'DOC-EXP-LOG',.89,.905,.213,-halfPi,-.11);
    const deck=register(group(desk,'Cassette transport',-.66,.882,.016),
      {id:'tape_deck',kind:'tape_deck',roomId:'ARC-05',label:'磁带放音分析机',requiresZone:'ZONE_DORM_ARC'});
    box(deck,rubber,0,.033,0,1.05,.066,.55);
    box(deck,olive,0,.33,-.02,1.11,.56,.42);
    const fascia=group(deck,'Transport fascia',0,.334,.202); fascia.rotation.x=-.14;
    box(fascia,alloy,0,0,0,1.067,.519,.04);
    box(fascia,black,-.125,.028,.031,.62,.285,.022);
    const reels=[-.282,.033].map(x=>{
      const hub=group(fascia,'Cassette reel',x,.035,.053);
      rod(hub,leather,[0,0,-.01],[0,0,0],.097);
      ring(hub,ivory,0,0,.008,.059,.009);
      for(let i=0;i<3;i++) {
        const a=i*tau/3;
        rod(hub,ivory,[.017*Math.cos(a),.017*Math.sin(a),.009],[.056*Math.cos(a),.056*Math.sin(a),.009],.006);
      }
      return hub;
    });
    gauge(fascia,.327,.092,.032,.075,'VU');
    for(let i=0;i<6;i++) box(fascia,i===1?enamel:rubber,-.39+i*.133,-.167,.058,.099,.047,.056);
    const lamp=group(desk,'Archive desk lamp',1.19,.88,-.32);
    rod(lamp,olive,[0,0,0],[0,.037,0],.137);
    cable(lamp,alloy,[[0,.032,0],[.05,.25,0],[.03,.44,.015],[-.13,.49,.095],[-.19,.44,.14]],.016);
    const shade=lathe(lamp,olive,[[.14,0],[.15,.016],[.123,.069],[.045,.12],[.025,.127]],-.19,.398,.14);
    shade.rotation.z=-.18;
    const bulb=matte(0xcbb995,.36);bulb.emissive.setHex(0xffce8b);
    oval(shade,bulb,0,.015,0,.057,.031,.057);
    const taskLight=new THREE.PointLight(0xffcf95,0,2.2);taskLight.position.set(-.19,.359,.14);lamp.add(taskLight);
    const cabinet=wardrobe(room,'archive_cabinet','ARC-05','带锁监控物证柜',11.51,-7.15,-halfPi,1.28,1.95,.63);
    item(cabinet.casing,'DOC-PHOTO',.11,.959,.152,-.81,.065,false);
    box(cabinet.casing,leather,.11,.928,.096,.12,.068,.042);
    return {cabinet,reels,taskLight,bulb};
  }

  function buildDuct() {
    const room=group(root,'DUCT-07 · 地下检修暗室与双闸枢纽');
    for(const [i,x] of [12.40,12.70,15.08].entries())
      pipe(room,[x,2.34,-2.36],[x,2.34,-10.59],i===2?.108:.069);
    for(const z of [-10.69,-9.32]) pipe(room,[5.18,2.36,z],[14.98,2.36,z],.081);
    for(const z of [-3.6,-6.7,-9.54])
      for (const x of [12.42,15.08]) rod(room,alloy,[x,2.33,z],[x,2.59,z],.018);
    smear(room,'DUCT-07',14.02,-2.2,13.83,-6.31,.88);
    smear(room,'DUCT-07',13.82,-6.32,13.51,-9.99,.77);
    smear(room,'DUCT-07',13.53,-10.03,9.27,-9.96,.77);
    smear(room,'DUCT-07',9.30,-9.96,5.05,-10.03,.86);

    const port=group(room,'Barred inspection viewport',15.50,1.585,-5.825,-halfPi);
    box(port,black,0,0,-.49,.93,.46,.05);
    for(const x of [-.454,.454]) box(port,steel,x,0,-.18,.039,.455,.60);
    for(const y of [-.220,.220]) box(port,steel,0,y,-.18,.935,.033,.60);
    for(let i=0;i<6;i++) rod(port,steel,[-.36+i*.144,-.212,.089],[-.36+i*.144,.212,.089],.013);
    const faceShade=matte(0x675848,.91);
    oval(port,black,-.072,.037,-.31,.132,.172,.097);
    oval(port,faceShade,-.071,.004,-.239,.095,.130,.052);
    oval(port,black,-.07,.105,-.207,.102,.045,.045);
    const eyes=matte(0x94826b,.27); eyes.emissive.setHex(0x776950); eyes.emissiveIntensity=.16;
    for(const dx of [-.033,.033]) {
      oval(port,rubber,-.071+dx,.048,-.192,.024,.011,.008);
      oval(port,eyes,-.071+dx,.048,-.182,.009,.0045,.004);
    }
    for(let i=0;i<3;i++) oval(port,faceShade,.184+i*.026,-.18,-.012,.013,.039,.026);
    const phone=register(group(room,'Wall handset',15.33,1.42,-4.83,-halfPi),
      {id:'intercom_shen',kind:'intercom_shen',label:'暗道内线听筒（沈岚）',roomId:'DUCT-07'});
    box(phone,steel,0,0,0,.41,.59,.14); bolts(phone,.33,.50,.073);
    cable(phone,rubber,[[-.118,.135,.089],[-.072,.18,.161],[.01,.139,.183],[.09,-.064,.183],[.076,-.15,.161]],.034);
    oval(phone,black,-.087,.153,.12,.069,.058,.057);oval(phone,black,.074,-.135,.136,.065,.060,.055);
    const cord:XYZ[]=[];
    for(let i=0;i<=75;i++) {
      const t=i/75,a=t*tau*15;
      cord.push([.083-.19*t+.012*Math.cos(a),-.168-.263*Math.sin(t*Math.PI)+.011*Math.sin(a),.10+.041*Math.sin(t*Math.PI)]);
    }
    cable(phone,rubber,cord,.005,130);
    sign(phone,'L / 2','检修内线','HANDSET',0,-.225,.075,0,.265);
    const controls=register(group(room,'Twin interlocks',12.20,1.38,-7.28,halfPi),
      {id:'bulkhead_control',kind:'bulkhead_control',label:'双侧防爆隔断总阀',roomId:'DUCT-07'});
    box(controls,olive,0,0,0,1.52,1.27,.17); bolts(controls,1.42,1.18,.086);
    sign(controls,'07 / V','双侧防爆隔断','INTERLOCK MANIFOLD',0,.448,.091,0,.91);
    const locks=([-1,1] as const).map((side,i)=>{
      const x=side*.382;
      const needle=gauge(controls,x,.208,.094,.108,'bar');
      const lever=toggle(controls,x,-.13,.098,1.54,i?brass:enamel);
      sign(controls,i?'S / 2':'N / 1',i?'隔离暗道':'北检修阁','',x,-.48,.094,0,.39);
      return {needle,lever};
    });
    collider(12.20,-7.28,.28,1.54,'Lock valve cabinet');

    const niche=group(room,'Maintenance recess',8.30,0,-11);
    box(niche,black,0,1.17,-.43,1.65,1.05,.044);
    for(const x of [-.806,.806]) box(niche,concrete,x,1.17,-.16,.035,1.08,.55);
    for(const y of [.67,1.665]) box(niche,steel,0,y,-.16,1.65,.040,.55);
    const panel=register(group(niche,'Loose inspection slab',0,1.16,.097),
      {id:'secret_stash',kind:'secret_stash',label:'北墙松动水泥检修板',roomId:'DUCT-07'});
    box(panel,steel,0,0,0,1.66,1.05,.053);
    box(panel,concrete,0,.006,.038,1.61,1.005,.055);
    for(const x of [-.72,.72]) for(const y of [-.418,.418])
      rod(panel,alloy,[x,y,.065],[x,y,.073],.019);
    box(panel,rubber,.61,-.343,.071,.136,.023,.013).rotation.z=-.07;
    item(niche,'DOC-LEDGER',-.33,.811,-.085,-.69,-.09,false);
    item(niche,'ITEM-WHEEL-BACKUP',.31,1.24,-.172,0,-.10,false);
    rod(niche,brass,[.31,1.24,-.39],[.31,1.24,-.16],.010);
    box(niche,wood,-.33,.728,-.20,.24,.093,.094);
    let travel=0, opened=false;
    const stash={set(v:boolean) {
      opened=v;
      if (!v) { expose('DOC-LEDGER',false); expose('ITEM-WHEEL-BACKUP',false); }
    },update(dt:number) {
      const next=clamp(travel+(opened?1:-1)*1.05*dt,0,1);
      if(next===travel) return;
      travel=next;
      panel.position.x=1.69*smoothstep(travel,0,1);
      panel.position.z=.097+.034*smoothstep(travel,0,.18);
      expose('DOC-LEDGER',opened && travel>.88); expose('ITEM-WHEEL-BACKUP',opened && travel>.88);
    }};

    const door=register(group(room,'Isolation lock',5,0,-10,halfPi),
      {id:'door_iso',kind:'door',requiresZone:'ZONE_ISO',label:'隔离室气密铁门',roomId:'DUCT-07'});
    const leaf=group(door,'Sliding isolation leaf');
    box(leaf,steel,0,1.16,0,1.60,2.32,.090);
    for(const side of [-1,1]) {
      const skin=group(leaf,'Pressure skin',0,0,0,side===1?0:Math.PI);
      box(skin,olive,0,1.16,.048,1.54,2.26,.038);
      for(const y of [.29,.87,1.56,2.06]) box(skin,steel,0,y,.075,1.47,.060,.028);
      sign(skin,'ISO-06','感官剥夺隔离室','ISOLATION',0,1.74,.09,0,.94);
    }
    // The motor housing can still be targeted after the plate enters its pocket.
    box(door,steel,0,2.43,.079,1.47,.17,.18);
    const lamp=indicator(door,.59,2.43,.18,0xdb7444);
    const stop=collider(5,-10,.17,1.60,'door_iso');
    let position=0;
    function updateDoor(powered:boolean,dt:number) {
      position=clamp(position+(powered?1:-1)*1.35*dt,0,1);
      const distance=1.70*smoothstep(position,0,1);
      leaf.position.x=-distance;
      stop.minZ=Math.min(-9.2,-10.8+distance); stop.maxZ=-9.2;
      stop.active=distance<1.60;
      leaf.visible=distance<1.67;
      lamp.emissive.setHex(powered?0x72c68e:0xc76637); lamp.emissiveIntensity=1.1;
    }
    return {stash,locks,updateDoor};
  }

  function buildIsolation() {
    const room=group(root,'ISO-06 · 感官剥夺隔离室');
    const foam=createAcousticFoamPBR(); foam.color.setHex(0x9e9c92);
    // Each panel field is a single draw. Local +Y is the tip of a worn four-sided wedge.
    const wedge=new THREE.ConeGeometry(1,1,4,1,false,Math.PI/4);
    const stamp=new THREE.Object3D(), shade=new THREE.Color();
    function foamField(x:number,y:number,z:number,w:number,h:number,yaw:number) {
      const cols=Math.max(1,Math.round(w/.235)), rows=Math.max(1,Math.round(h/.235));
      const field=new THREE.InstancedMesh(wedge,foam,cols*rows);
      field.name='Stained acoustic wedges'; field.position.set(x,y,z); field.rotation.y=yaw;
      field.receiveShadow=field.castShadow=true;
      for(let j=0;j<rows;j++) for(let i=0;i<cols;i++) {
        const depth=.105+.040*random(), idx=j*cols+i;
        stamp.position.set(((i+.5)/cols-.5)*w,((j+.5)/rows-.5)*h,depth*.48);
        stamp.rotation.set(halfPi,0,0);
        stamp.scale.set(w/cols*.713,depth,h/rows*.713);
        stamp.updateMatrix(); field.setMatrixAt(idx,stamp.matrix);
        const age=.62+.36*random(), dampPatch=(j/rows<.33 && Math.sin(i*.41+j*.25)>.1);
        shade.setRGB(age,dampPatch?age*.70:age*.95,dampPatch?age*.54:age*.88);
        field.setColorAt(idx,shade);
      }
      room.add(field);
    }
    foamField(0,1.79,-10.914,9.82,3.37,0);
    foamField(-4.914,1.79,-7.50,6.82,3.37,halfPi);
    foamField(4.914,1.79,-6.54,4.91,3.37,-halfPi);
    foamField(0,.43,-4.086,9.82,.84,Math.PI);
    foamField(0,3.07,-4.086,9.82,.95,Math.PI);
    for(const x of [-4.14,4.14]) foamField(x,1.75,-4.086,1.53,1.60,Math.PI);
    for(const x of [-2.115,2.115]) {
      const end=x<0?-10.79:-8.94;
      box(room,alloy,x,-.04,-7.49,.079,.09,6.94);
      for(let z=-4.53;z>=end;z-=.99) rod(room,steel,[x,-.87,z],[x,.69,z],.022);
      rod(room,steel,[x,.69,-4.41],[x,.69,end],.026);
    }
    box(room,steel,3.57,-.02,-9.04,2.84,.11,.071);
    for(const x of [2.27,3.46,4.69]) rod(room,steel,[x,-.86,-9.02],[x,.63,-9.02],.023);
    rod(room,alloy,[2.20,.63,-9.02],[4.77,.63,-9.02],.023);
    for(let z=-10.77;z<-4;z+=.79) box(room,steel,0,-.19,z,4.29,.19,.055);
    for(let i=0;i<3;i++) pipe(room,[-4.45,-.57,-10.45+i*.23],[4.44,-.57,-10.45+i*.23],.062);
    smear(room,'ISO-06',4.95,-10.00,1.38,-9.96,.76);
    smear(room,'ISO-06',1.39,-9.96,.18,-7.58,.97);
    const scratches=new THREE.MeshStandardMaterial({map:createFingernailScratchTexture(),transparent:true,depthWrite:false,roughness:.71});
    for(const [z,w] of [[-9.02,.32],[-10.885,.14]]) {
      const cheek=group(room,'Scored inner door jamb',4.889,1.02,z,-halfPi);
      box(cheek,steel,0,0,0,w,1.94,.031);
      plane(cheek,scratches,0,0,.018,w*.97,1.89);
    }
    const chair=group(room,'Bolted restraint chair',.02,0,-7.51,.19);
    box(chair,steel,0,.034,0,1.18,.071,1.29);
    for(const x of [-.48,.48]) for(const z of [-.52,.52]) {
      rod(chair,alloy,[x,.069,z],[x,.093,z],.052);
      mesh(chair,new THREE.CylinderGeometry(.029,.031,.025,6),steel,x,.10,z);
    }
    for(const x of [-.29,.29]) for(const z of [-.28,.28]) {
      rod(chair,steel,[x*1.19,.073,z*1.19],[x,.66,z],.046);
      box(chair,alloy,x*1.16,.105,z*1.16,.14,.055,.14);
    }
    box(chair,steel,0,.626,.01,.74,.115,.71);
    const pad=cushion(chair,leather,0,.713,.028,.666,.112,.62,.043);pad.rotation.x=-.055;
    cable(chair,leather,[[-.306,.717,-.20],[-.316,.713,.22],[-.289,.710,.313],
      [0,.709,.332],[.29,.71,.313],[.316,.714,.22],[.306,.717,-.20]],.006);
    const back=group(chair,'Restraining backrest',0,.66,-.278); back.rotation.x=-.105;
    for(const x of [-.295,.295]) rod(back,alloy,[x,-.16,0],[x,1.01,0],.033);
    box(back,steel,0,.53,0,.63,.96,.093);
    cushion(back,leather,0,.52,.068,.614,.915,.107,.042);
    for(const side of [-1,1]) {
      cable(back,leather,[[side*.277,.102,.108],[side*.290,.19,.115],
        [side*.290,.826,.115],[side*.270,.94,.105]],.0055);
      rod(back,alloy,[side*.086,.91,.032],[side*.086,1.067,.032],.015);
    }
    cushion(back,leather,0,1.062,.052,.354,.196,.125,.056);
    for(const y of [.32,.72]) {
      cushion(back,blood,0,y,.135,.627,.078,.019,.007);
      for(const side of [-1,1]) {
        box(back,blood,side*.308,y,.065,.015,.078,.160);
        rod(back,brass,[.174,y+side*.043,.155],[.269,y+side*.043,.155],.006);
        rod(back,brass,[.221+side*.047,y-.042,.155],[.221+side*.047,y+.042,.155],.006);
      }
      rod(back,alloy,[.210,y,.161],[.266,y,.161],.004);
      for(const x of [-.25,-.20,-.15]) oval(back,black,x,y,.147,.006,.004,.002);
    }
    for(const side of [-1,1]) {
      const x=side*.424;
      rod(chair,steel,[side*.32,.36,.18],[x,.98,.14],.032);
      cushion(chair,leather,x,1.005,.046,.142,.071,.56,.024);
      for(const z of [.165,-.066]) {
        const cuff=group(chair,'Bloodstained leather wrist cuff',x,1.039,z);
        const band=mesh(cuff,new THREE.CylinderGeometry(.074,.074,.065,24,1,true),blood,0,.030,0);
        band.rotation.x=halfPi;band.scale.z=.73;
        box(cuff,brass,.058,.060,.004,.030,.043,.074);
      }
      rod(chair,alloy,[side*.27,.55,.29],[side*.25,.21,.51],.026);
    }
    box(chair,steel,0,.194,.45,.63,.044,.23);
    const scratch=item(chair,'DOC-SCRATCH',-.064,.395,.339,-.21,0);
    box(chair,steel,-.064,.386,.321,.284,.185,.024).rotation.x=scratch.rotation.x;
    item(chair,'ITEM-WHEEL-MAIN',.228,.101,-.516,-halfPi,.15);
    collider(.02,-7.51,1.21,1.32,'Restraint chair base');
  }

  // A ring describes a horizontal cross-section of cloth (height, half-width,
  // half-depth, forward displacement). The displaced shoulders meet the hood.
  function coatGeometry(rings: number[][], pleat: number) {
    const n=24, positions:number[]=[], uv:number[]=[], indices:number[]=[];
    for(const [j,[y,rx,rz,offset]] of rings.entries()) {
      for(let i=0;i<=n;i++) {
        const a=i*tau/n, fold=1+pleat*Math.cos(7*a+.48*j)+.025*Math.cos(3*a);
        positions.push(rx*fold*Math.sin(a),y,offset+rz*fold*Math.cos(a));
        uv.push(i/n,j/(rings.length-1));
        if(i<n && j<rings.length-1) {
          const k=j*(n+1)+i;indices.push(k,k+1,k+n+2,k,k+n+2,k+n+1);
        }
      }
    }
    const geom=new THREE.BufferGeometry();
    geom.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geom.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geom.setIndex(indices);geom.computeVertexNormals();return geom;
  }
  function buildHuman(name:string,patrol:boolean) {
    const actor=group(root,name);
    const body=group(actor,'Body weight');
    const coat=matte(patrol?0x343a33:0x252c29,.85), folds=matte(0x42483c,.88);
    const trousers=matte(0x393e34,.96), boots=matte(0x393630,.78), skin=matte(0x806653,.96);
    const dark=matte(0x262a25,.83);
    for(const m of [coat,folds,trousers]) {m.map=m.bumpMap=clothMap; m.bumpScale=.0018;}
    coat.side=THREE.DoubleSide;
    boots.map=boots.bumpMap=hideMap; boots.bumpScale=.0011;
    const finishes=[coat,folds,trousers,boots,skin,dark];
    if(!patrol) for(const m of finishes) m.alphaHash=true;
    const torso=group(body,'Hunched shoulders',0,.91,0);
    mesh(torso,coatGeometry([[-.235,.21,.16,0],[-.22,.243,.179,.003],[-.026,.218,.154,.001],
      [.174,.19,.139,-.012],[.39,.218,.162,-.004],[.478,.263,.162,.022],
      [.543,.221,.141,.045],[.578,.124,.099,.070],[.589,.075,.072,.078]],.038),coat);
    cable(torso,folds,[[0,-.214,.177],[.004,.063,.15],[.004,.35,.155],[.007,.48,.185],[.039,.555,.153]],.007);
    for(const side of [-1,1]) {
      cable(torso,folds,[[side*.131,.042,.123],[side*.171,.065,.10],[side*.199,.077,.055]],.009);
      cable(torso,folds,[[side*.044,.532,.145],[side*.12,.502,.149],[side*.221,.464,.122]],.009);
    }
    const pocket=cushion(torso,coat,-.115,.345,.143,.113,.117,.013,.006);
    pocket.rotation.y=-.25;
    box(pocket,folds,0,.042,.012,.111,.032,.009).rotation.z=.027;
    box(torso,boots,.012,.443,.175,.012,.042,.008).rotation.z=-.18;
    const head=group(torso,'Bowed head',-.012,.620,.076);
    head.rotation.x=.13;
    mesh(head,coatGeometry([[-.080,.042,.045,.009],[-.055,.055,.056,.023],[-.040,.044,.066,.032],
      [-.022,.061,.071,.029],[.010,.074,.076,.023],[.043,.085,.080,.020],
      [.073,.088,.074,.021],[.099,.085,.080,.021],[.145,.079,.068,.014],
      [.174,.057,.051,.014],[.188,.005,.006,.014]],.013),skin);
    oval(head,skin,0,.054,.097,.013,.033,.014).rotation.x=-.25;
    oval(head,skin,.002,.031,.113,.018,.011,.014);
    for(const side of [-1,1]) {
      oval(head,dark,side*.033,.072,.090,.016,.0038,.004).rotation.z=side*.09;
      oval(head,skin,side*.034,.083,.092,.027,.008,.009).rotation.z=side*.13;
    }
    cable(head,dark,[[-.021,-.004,.094],[-.006,-.007,.103],[.006,-.006,.103],[.023,-.006,.093]],.0019);
    // The hood is a hollow surface with a cut face opening. Its brow casts an
    // actual shadow over the eye sockets instead of covering the face with a cap.
    const hood=new THREE.PlaneGeometry(1,1,28,18), vertices=hood.attributes.position, tex=hood.attributes.uv;
    const lip:XYZ[][]=[[],[]];
    for(let i=0;i<vertices.count;i++) {
      const t=tex.getY(i),u=tex.getX(i), gap=Math.sin(Math.PI*t)**.69*1.01;
      const a=gap+(tau-2*gap)*u, round=Math.sqrt(Math.max(.001,1-((t-.43)/.57)**2));
      const rx=(.125+.009*Math.cos(t*7))*round, rz=(.139+.013*Math.sin(t*6))*round;
      const front=Math.max(0,Math.cos(a));
      const x=rx*Math.sin(a), y=-.116+.311*t, z=-.004+rz*Math.cos(a)+.058*front*t;
      vertices.setXYZ(i,x,y,z);
      if(u===0 || u===1) lip[u===0?0:1].push([x,y,z]);
    }
    hood.computeVertexNormals();mesh(head,hood,coat);
    for(const edge of lip) cable(head,folds,edge,.0045,25);
    function sleeve(p:Parent,a:XYZ,b:XYZ,top:number,bottom:number,m:Finish) {
      const delta=new THREE.Vector3(...b).sub(new THREE.Vector3(...a)), h=delta.length();
      const part=mesh(p,coatGeometry([[0,top*.80,top*.77,0],[h*.10,top,top*.98,0],
        [h*.38,top*.93,top*.86,.004],[h*.65,bottom*1.17,bottom*1.13,-.003],
        [h*.77,bottom*.97,bottom,.003],[h*.87,bottom*1.14,bottom*1.07,-.002],[h,bottom,bottom,0]],.063),m,...a);
      part.quaternion.setFromUnitVectors(up,delta.normalize());
    }
    const arms=([-1,1] as const).map(side=>{
      const upper=group(torso,'Sleeved shoulder',side*.213,.464,.030);
      sleeve(upper,[0,.038,0],[side*.069,-.263,.027],.104,.070,coat);
      const lower=group(upper,'Bent elbow',side*.070,-.252,.028);
      const carriesLamp = side === -1 && patrol;
      const handZ = carriesLamp ? .200 : .055, handY = carriesLamp ? -.175 : -.251;
      sleeve(lower,[0,.027,-.008],[-side*.019,handY+.018,handZ],.071,.052,coat);
      const hand=group(lower,'Work glove',-side*.019,handY,handZ);
      oval(hand,boots,0,-.011,.014,.045,.050,.034);
      for(let i=0;i<4;i++) oval(hand,boots,-.028+i*.018,-.043,.033,.010,.030-i*.002,.015);
      oval(hand,boots,-side*.034,-.015,.039,.014,.031,.016).rotation.z=-side*.28;
      return {upper,lower,hand};
    });
    const legs=([-1,1] as const).map(side=>{
      const hip=group(body,'Hip',side*.111,.849,.008);
      sleeve(hip,[0,.045,-.002],[side*.006,-.39,.015],.114,.079,trousers);
      const knee=group(hip,'Knee',0,-.378,.016);
      sleeve(knee,[0,.025,.002],[side*.011,-.286,-.012],.084,.067,trousers);
      sleeve(knee,[side*.011,-.246,-.015],[side*.012,-.397,-.018],.068,.068,boots);
      oval(knee,boots,side*.012,-.399,.046,.077,.055,.137);
      cushion(knee,dark,side*.012,-.443,.041,.150,.033,.240,.014);
      return {hip,knee};
    });
    actor.visible=false;
    return {actor,body,torso,head,arms,legs,finishes};
  }

  function buildActors() {
    const window=buildHuman('Observation window figure',false);
    window.actor.position.set(.37,0,-6.16);
    window.actor.rotation.y=-.085;
    const man=buildHuman('stalkerGroup',true);
    const bar=group(man.arms[1].hand,'Forged iron crowbar',0,-.004,.023);
    bar.rotation.set(-.36,.07,-.10);
    cable(bar,steel,[[0,.175,0],[0,.11,0],[0,-.43,0],[.005,-.50,.022],[.012,-.527,.079],[.012,-.502,.122]],.016,28);
    const claw=box(bar,alloy,.012,-.497,.127,.026,.012,.063);claw.rotation.x=.29;
    box(bar,steel,0,.177,0,.021,.057,.012).rotation.z=-.08;
    const lamp=group(man.arms[0].hand,'Amber inspection lamp',0,-.091,.038);
    cable(lamp,rubber,[[-.065,.042,0],[-.064,.107,0],[.062,.107,0],[.065,.042,0]],.012);
    const beam=group(lamp,'Lamp sweep');
    rod(beam,olive,[0,0,-.089],[0,0,.051],.072);
    rod(beam,brass,[0,0,.05],[0,0,.091],.084);
    const lens=matte(0xffda98,.21);lens.emissive.setHex(0xffbd66);lens.emissiveIntensity=2.7;
    rod(beam,lens,[0,0,.087],[0,0,.095],.068);
    for(const x of [-.035,.035]) rod(beam,alloy,[x,-.056,.102],[x,.056,.102],.005);
    const spot=new THREE.SpotLight(0xffbb70,58,13,.365,.42,2);
    spot.name='Stalker work-lamp'; spot.castShadow=true;spot.shadow.mapSize.set(512,512);
    spot.shadow.camera.near=.12; spot.shadow.bias=-.00024; spot.shadow.normalBias=.014;
    spot.position.z=.113;spot.target.position.set(0,0,7);
    beam.add(spot,spot.target);
    const spill=new THREE.PointLight(0xf6b170,.58,1.32,2);
    spill.position.set(-.04,.092,.094);beam.add(spill);
    const length=5.7;
    const air=new THREE.ShaderMaterial({
      uniforms:{glow:{value:new THREE.Color(0xffb45c)}},
      vertexShader:[
        'varying float along; varying vec3 normalEye, towardEye;',
        'void main(){vec4 mv=modelViewMatrix*vec4(position,1.);',
        'along=1.-uv.y; normalEye=normalMatrix*normal; towardEye=-mv.xyz;',
        'gl_Position=projectionMatrix*mv;}',
      ].join('\n'),
      fragmentShader:[
        'uniform vec3 glow; varying float along; varying vec3 normalEye, towardEye;',
        'void main(){float rim=abs(dot(normalize(normalEye),normalize(towardEye)));',
        'float a=.022*smoothstep(.005,.08,along)*(1.-smoothstep(.09,1.,along))*pow(min(1.,rim),1.35);',
        'gl_FragColor=vec4(glow,a);',
        '#include <colorspace_fragment>','}',
      ].join('\n'), transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.BackSide,
    });
    const coneGeo=new THREE.ConeGeometry(Math.tan(spot.angle)*length,length,32,1,true);
    coneGeo.translate(0,-length/2,0).rotateX(-halfPi);
    const cone=mesh(beam,coneGeo,air,0,0,.11); cone.name='Amber light in dust';cone.raycast=()=>{};
    cone.castShadow=cone.receiveShadow=false;
    const destination=new THREE.Vector3();
    let stride=0, walking=0;
    return function update(h:HorrorState,dt:number,time:number) {
      const alpha=clamp(h.windowFigureAlpha,0,1), silhouette=window.actor;
      if(alpha>0 && !silhouette.visible) silhouette.position.z=-6.16;
      silhouette.visible=alpha>.001;
      if(silhouette.visible) {
        silhouette.position.z=damp(silhouette.position.z,h.windowFigureClose?-4.38:-6.16,9,dt);
        window.head.rotation.z=-.063+.009*Math.sin(time*1.1);
        for(const finish of window.finishes) finish.opacity=alpha;
      }
      const s=h.stalker,actor=man.actor;
      if(!s.active) {actor.visible=false;walking=0;return;}
      destination.fromArray(s.position);
      if(!actor.visible) {
        actor.position.copy(destination);actor.rotation.y=s.yaw;stride=0;
      }
      actor.visible=true;
      const beforeX=actor.position.x,beforeZ=actor.position.z;
      actor.position.lerp(destination,1-Math.exp(-12*dt));
      const da=s.yaw-actor.rotation.y;
      actor.rotation.y+=Math.atan2(Math.sin(da),Math.cos(da))*(1-Math.exp(-10*dt));
      const distance=Math.hypot(actor.position.x-beforeX,actor.position.z-beforeZ);
      walking=damp(walking,clamp(distance/Math.max(.001,dt)/1.55,0,1),9,dt);
      stride=(stride+distance*4.25)%tau;
      const step=Math.sin(stride)*walking, sway=Math.cos(stride)*walking;
      man.body.position.set(.026*sway,-.012+.037*Math.abs(step),.017*step);
      man.torso.rotation.set(.095+.025*Math.abs(step),-.055*step,.041*sway);
      man.head.rotation.set(.14+.031*step,.13*Math.sin(time*1.3),-.06-.025*sway);
      man.legs.forEach(({hip,knee},i)=>{
        const v=i?step:-step;
        hip.rotation.x=.025-.43*v; knee.rotation.x=.07+.49*Math.max(0,v);
      });
      man.arms[0].upper.rotation.x=-.22+.17*step;
      man.arms[1].upper.rotation.x=.06-.33*step;
      man.arms[1].lower.rotation.x=s.phase==='banging_door'?-.72-.53*Math.cos(time*5.8):-.10;
      beam.rotation.set(.18+.048*Math.cos(time*2.12),.29*Math.sin(time*1.8),0,'YXZ');
    };
  }

  function buildLights() {
    const rig=group(root,'Station practical lighting');
    const ambient=new THREE.HemisphereLight(0xc1d3d6,0x756b5b,.56);rig.add(ambient);
    const fixtures:{lamp:THREE.SpotLight; diffuser:THREE.MeshStandardMaterial; intensity:number;
      feed?:PowerZoneId; pilot:number; phase:number}[]=[];
    function fixture(x:number,h:number,z:number,target:XYZ,intensity:number,tint:number,feed?:PowerZoneId,
      yaw=0,pilot=0,chair=false) {
      const unit=group(rig,chair?'Chair examination light':'Porcelain fluorescent fixture',x,h-.045,z,yaw);
      const diffuser=matte(0xc8c9b9,.33);diffuser.emissive.setHex(tint);
      if(chair) {
        rod(unit,steel,[0,.013,0],[0,-.22,0],.027);
        lathe(unit,olive,[[.26,0],[.266,.02],[.183,.13],[.082,.18]],0,-.36,0);
        rod(unit,diffuser,[0,-.359,0],[0,-.367,0],.226);
      } else {
        box(unit,steel,0,-.031,0,1.47,.074,.284);
        box(unit,ivory,0,-.077,0,1.39,.028,.248);
        for(const dz of [-.065,.065]) {
          rod(unit,diffuser,[-.63,-.12,dz],[.63,-.12,dz],.024);
          for(const x of [-.65,.65]) box(unit,rubber,x,-.116,dz,.038,.069,.068);
        }
      }
      const lamp = new THREE.SpotLight(tint, intensity, chair ? 7 : 9.2, chair ? .54 : 1.12, chair ? .30 : .70, 2);
      lamp.position.set(x, h - (chair ? .44 : .21), z);
      lamp.target.position.set(...target);
      lamp.castShadow=chair;
      if(chair) {lamp.shadow.mapSize.set(512,512);lamp.shadow.bias=-.00022;lamp.shadow.normalBias=.012;}
      rig.add(lamp,lamp.target);
      fixtures.push({lamp,diffuser,intensity,feed,pilot,phase:fixtures.length*1.73});
    }
    fixture(-1.82,3.2,-.11,[-1.72,.55,-2.47],61,0xe3e4ce,'ZONE_CORRIDOR');
    fixture(8.05,3,.02,[8.68,.15,-.18],41,0xe1e5d8,'ZONE_CORRIDOR');
    fixture(15.73,3,-.16,[15.16,.34,-.04],42,0xc5d8dc,'ZONE_CORRIDOR');
    fixture(8.57,3.2,5.33,[8.82,.35,6.79],65,0xd4dfd7);
    fixture(15.86,3.2,5.56,[15.99,.51,6.53],57,0xe8d6b2,'ZONE_DORM_ARC');
    fixture(8.35,3.2,-5.87,[8.28,.56,-7.36],52,0xd8dfcb,'ZONE_DORM_ARC');
    fixture(13.77,2.6,-6.89,[13.72,.35,-6.62],26,0xbfcec8,'ZONE_ISO',halfPi);
    fixture(8.48,2.6,-10.01,[8.21,.64,-10.48],21,0xd7c4a1,'ZONE_ISO');
    // A battery pilot in the examination head leaves the empty chair legible through the glass.
    fixture(.33,3.58,-6.70,[.02,.67,-7.56],83,0xd8ecff,'ZONE_ISO',0,.24,true);
    fixture(-2.72,3.51,-9.58,[-2.42,1.57,-10.91],14,0xa1b4ba,'ZONE_ISO',0,.17);
    const red=matte(0x943c2b,.32);red.emissive.setHex(0xfa4931);
    const emergencies:THREE.PointLight[]=[];
    for(const [x,y,z,yaw] of [[4.87,2.38,1.68,-halfPi],[16.70,2.26,-2.075,0],[8.81,2.18,-8.885,0],
      [14.20,2.22,-10.885,0],[-2.47,2.37,-10.80,0]]) {
      const sconce=group(rig,'Caged emergency bulkhead',x,y,z,yaw);
      box(sconce,steel,0,0,0,.30,.218,.068);
      oval(sconce,red,0,0,.048,.123,.080,.059);
      for(const dx of [-.082,-.032,.018,.068]) rod(sconce,alloy,[dx,-.075,.097],[dx,.075,.097],.005);
      const lamp=new THREE.PointLight(0xff5033,1.1,4.3,2);lamp.position.z=.16;sconce.add(lamp);emergencies.push(lamp);
    }
    for(const station of cameraStations) {
      const camera=group(rig,station.id+' ceiling camera',...station.eye);camera.lookAt(...station.aim);
      box(camera,olive,0,.012,-.139,.151,.125,.249);
      box(camera,steel,0,.087,-.099,.176,.017,.31);
      rod(camera,black,[0,0,-.025],[0,0,.028],.043);
      rod(camera,alloy,[0,0,.016],[0,0,.025],.034);
    }
    return function update(zones: Record<PowerZoneId,boolean>, blackout: boolean, overload: boolean, t: number) {
      ambient.intensity = blackout ? .075 : .53;
      const flashAge = (t % 1.54) / .24;
      const pulse = blackout ? .16 + .84 * Math.exp(-flashAge * flashAge) : .075;
      red.emissiveIntensity = .39 + pulse * 2.9;
      for (const lamp of emergencies) lamp.intensity = (blackout ? 6.1 : 2.4) * pulse;
      for (const f of fixtures) {
        const on = !blackout && (!f.feed || zones[f.feed]);
        const cycle = (t + f.phase) % (overload ? 1.45 : 7.13);
        const bounce = (cycle > .09 && cycle < .123) || (cycle > .16 && cycle < .19);
        const mains = bounce ? (overload ? .23 : .65) : 1;
        const level = on ? mains : blackout ? 0 : f.pilot;
        f.lamp.intensity = f.intensity * level;
        f.diffuser.emissiveIntensity = 2.25 * level;
      }
    };
  }

  buildWindow();
  const control=buildControl(), corridor=buildCorridor(), exit=buildExit();
  const power=buildPower(), dorm=buildDorm(), archive=buildArchive(), duct=buildDuct();
  buildIsolation();
  const updateActors=buildActors(), updateLights=buildLights();
  batchHardware(root);
  root.updateWorldMatrix(true,true);
  const invalidatePick=installPickOcclusion(root);
  let clock=0, choice:BulkheadChoice='none';
  const sightline=new THREE.Ray(), coverHit=new THREE.Vector3();
  let patrolling=false, disposed=false;
  function updatePowerVisuals(zones: Record<PowerZoneId,boolean>, blackoutActive: boolean, overloaded: boolean, dt: number) {
    invalidatePick();
    const elapsed = Math.max(0, dt);
    clock += elapsed;
    updateLights(zones, blackoutActive, overloaded, clock);
    control.power(blackoutActive ? .36 : zones.ZONE_CORRIDOR ? 1 : .012);
    const deckOn = zones.ZONE_DORM_ARC && !blackoutActive;
    archive.taskLight.intensity = deckOn ? 3.4 : 0;
    archive.bulb.emissiveIntensity = deckOn ? 2 : 0;
    if (deckOn) for (const reel of archive.reels) reel.rotation.z = (reel.rotation.z - elapsed * 2.8) % tau;
    for (const {id,lever,red,green} of power.switches) {
      const energized = zones[id] && !blackoutActive;
      lever.rotation.x = damp(lever.rotation.x, energized ? -.81 : .76, 12, elapsed);
      green.emissiveIntensity = energized ? 1.95 : .025;
      red.emissiveIntensity = energized ? .025 : blackoutActive ? .08 : 1.34;
    }
    power.motor.position.y=.28+(blackoutActive?0:.0022*Math.sin(clock*57));
    power.motor.rotation.z=blackoutActive?0:.0017*Math.sin(clock*49);
    exit.pilot.emissiveIntensity = zones.ZONE_EXIT_VALVE && !blackoutActive ? 1.84 : .035;
    duct.updateDoor(zones.ZONE_ISO && !blackoutActive,elapsed);
    dorm.update(elapsed); archive.cabinet.update(elapsed); duct.stash.update(elapsed);
    for(const [i,{needle,lever}] of duct.locks.entries()) {
      const locked = choice === 'SEAL_BOTH' || choice === (i ? 'SEAL_SHEN' : 'SEAL_CHEN');
      lever.rotation.x = damp(lever.rotation.x, locked ? .91 : -.69, 10, elapsed);
      needle.rotation.z = damp(needle.rotation.z, locked ? -1.64 : 1.28, 7, elapsed);
    }
  }
  updatePowerVisuals({ZONE_CORRIDOR:true,ZONE_DORM_ARC:false,ZONE_ISO:false,ZONE_EXIT_VALVE:false},false,false,1);
  exit.set(0);
  return {
    colliders,interactables,getRoomAt,isLookingAtObservationGlass,updatePowerVisuals,
    updateHorrorVisuals(horror,playerPos,playerForward,flashlightMode,dt,nowSec) {
      invalidatePick();
      const room=getRoomAt(playerPos.x,playerPos.z), elapsed=Math.max(0,dt);
      patrolling=horror.stalker.active;
      if(patrolling) {
        sightline.origin.fromArray(horror.stalker.position);
        sightline.origin.y+=1.53;
      }
      beamOrigin.value.copy(playerPos);beamAim.value.copy(playerForward).normalize();
      for(const patch of traces) patch.mesh.visible=flashlightMode==='uv' && patch.rooms.includes(room);
      corridor.update(horror,elapsed,nowSec);updateActors(horror,elapsed,nowSec);
      control.update(horror,room==='CR-01',nowSec);
    },
    setDormLockerOpened:dorm.set,setArchiveCabinetOpened:archive.cabinet.set,setSecretStashOpened:duct.stash.set,
    setBulkheadChoice(value) {choice=value;},
    setExitWheelMounted(mounted) {exit.wheel.visible=mounted;},
    setExitDoorOpenProgress:exit.set,
    setItemCollected(id,value) {
      if(!items.has(id)) return;
      if(value) collected.add(id); else collected.delete(id);
      syncItem(id);
    },
    isPlayerInHidingSpot(pos,id,crouching) {
      if(!crouching || getRoomAt(pos.x,pos.z)!==id) return false;
      switch(id) {
        case 'CR-01': return pos.x<-.6 || (pos.x<3.6 && Math.abs(pos.z)>1.37);
        case 'COR-02': {
          if(!patrolling) return Math.abs(pos.x-11.48)<1.19 && pos.z>1.17;
          sightline.direction.subVectors(pos,sightline.origin).normalize();
          return sightline.intersectBox(corridor.cover,coverHit)!==null &&
            sightline.origin.distanceToSquared(coverHit)<sightline.origin.distanceToSquared(pos);
        }
        case 'ARC-05': case 'DUCT-07': return pos.z<-3.28;
        case 'DOR-04': case 'PWR-03': return pos.z>3.28;
        case 'ISO-06': return true;
      }
    },
    dispose() {
      if(disposed) return;
      disposed=true;
      root.removeFromParent();
      control.dispose();corridor.dispose();
      root.traverse(o=>{if(o instanceof THREE.SpotLight || o instanceof THREE.PointLight) o.dispose();});
      disposeMeshResources(root);root.clear();
      items.clear();collected.clear();interactables.length=colliders.length=traces.length=0;
    },
  };
}
