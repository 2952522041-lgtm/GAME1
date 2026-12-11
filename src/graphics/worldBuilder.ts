import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DOCUMENTS, HIDING_SPOT_ROOMS, POWER_ZONE_LIST, TAPES } from '../data/storyData';
import { CCTV_CHANNELS, CCTV_HEIGHT, CCTV_WIDTH, clampCctvPan, type CctvClip } from '../systems/cctv';
import { HORROR_TIMING } from '../systems/storyEngine';
import { getExpansionRoomAt } from '../data/expansionData';
import type { LoftState } from '../systems/loftEngine';
import { buildLoftWorld } from './loftWorldBuilder';
import { getInvestigationRoom, nextPatrolWaypoint, SEARCH_ROUTES, WORK_LAMP_HALF_ANGLE } from '../systems/horrorDirector';
import type {
  BulkheadChoice, DocumentId, FlashlightMode, HidingSpotId, HorrorState, InteractableDef, KeyItemId,
  PowerZoneId, RoomId, TapeId,
} from '../types';
import { buildArtifactModel } from './inspectViewer';
import { EXIT_STAIRS, sampleShenViewport, shenReaction, stairHeight, type EndingFrame, type ShenViewportState } from './endingChoreography';
import type { CctvScreen, CctvSource, MonitorState } from './cctvScreen';
import {
  createAcousticFoamPBR, createBloodDragPBR, createBrushedMetalPBR, createCalendarTexture,
  createCctvFeedTexture, createConcreteFloorPBR, createConcretePBR, createFingernailScratchTexture,
  createGlassCondensationHandprintTexture, createGratePBR, createIndustrialTilePBR,
  createObservationGlassPBR, createRustedSteelPBR, createSignageTexture, createUvBloodLuminolTexture,
  createWoodDeskPBR, disposeMeshResources, drawCctvFeedFrame, seededRandom,
} from './textures';

export interface ColliderBox {
  minY?: number;
  maxY?: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  active: boolean;
  id?: string;
}

export interface HidingSpotPose {
  id: HidingSpotId;
  roomId: RoomId;
  label: string;
  style: 'locker' | 'bunk' | 'desk';
  insidePos: [number, number, number];
  insideYaw: number;
  exitPos: [number, number, number];
}

/** One measured slice of the underground build: shared material prep, a room, or the final batch pass. */
export interface BuildStage {
  label: string;
  ms: number;
}

export interface BunkerWorld {
  colliders: ColliderBox[];
  loftColliders: ColliderBox[];
  getCollidersAtElevation(y: number): ColliderBox[];
  updateLoftState(state: LoftState, dt: number, serviceOpen?: boolean): void;
  interactables: THREE.Object3D[];
  /** Per-stage build timings (shared materials, each room, final batch pass) for startup profiling. */
  buildProfile: readonly BuildStage[];
  updatePowerVisuals(zones: Record<PowerZoneId, boolean>, blackoutActive: boolean, overloaded: boolean, dt: number,
    player?: XYZ): void;
  releaseIsolationDoorFromInside(x: number, z: number): boolean;
  updateHorrorVisuals(horror: HorrorState, playerPos: THREE.Vector3, playerForward: THREE.Vector3,
    flashlightMode: FlashlightMode, dt: number, nowSec: number, shiftElapsedSec?: number): void;
  renderCctvConsoleFrame(renderer: THREE.WebGLRenderer, source: CctvSource, state: MonitorState,
    screen: CctvScreen): void;
  setTitleMonitorTime(seconds: number | null): void;
  setDormLockerOpened(opened: boolean): void;
  setArchiveCabinetOpened(opened: boolean): void;
  setSecretStashOpened(opened: boolean): void;
  setBulkheadChoice(choice: BulkheadChoice, immediate?: boolean): void;
  setShenViewportState(state: ShenViewportState): void;
  setEndingFrame(frame: EndingFrame | null): void;
  setExitWheelMounted(mounted: boolean): void;
  setExitCrankProgress(progress: number): void;
  setExitDoorOpenProgress(progress: number): void;
  setExteriorPlayable(playable: boolean): void;
  setPumpGrateOpened(opened: boolean, immediate?: boolean): void;
  setItemCollected(targetId: string, collected: boolean): void;
  consumeLoftAudioCues(): ('open' | 'breach' | 'close')[];
  resetTransientVisuals(isolationPowered?: boolean, playerPos?: XYZ): void;
  getRoomAt(x: number, z: number): RoomId;
  getRoomAt(x: number, z: number, y: number): RoomId | 'LOFT-08';
  sightBlocked(from: XYZ, to: XYZ): boolean;
  getHidingSpotPose(id: string): HidingSpotPose | null;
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

/** The saved eye and the controller disc may be on opposite sides of a shared threshold. */
export function isOnBunkerFloor([x, y, z]: XYZ, room: RoomId): boolean {
  let hasFloor = false, overlapsRoom = false;
  for (const [id, west, east, north, south, ceiling] of bays) {
    if (y < 0 || y >= ceiling) continue;
    const dx = Math.max(west - x, 0, x - east), dz = Math.max(north - z, 0, z - south);
    if (dx === 0 && dz === 0) hasFloor = true;
    if (id === room && dx * dx + dz * dz <= .35 ** 2) overlapsRoom = true;
  }
  return hasFloor && overlapsRoom;
}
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
const doorways: Record<RoomId, readonly [number, number]> = {
  'CR-01':SEARCH_ROUTES['CR-01'].door, 'PWR-03':SEARCH_ROUTES['PWR-03'].door,
  'DOR-04':SEARCH_ROUTES['DOR-04'].door, 'ARC-05':SEARCH_ROUTES['ARC-05'].door,
  'DUCT-07':SEARCH_ROUTES['DUCT-07'].door, 'ISO-06':[5,-10], 'COR-02':[19,0],
};

function getRoomAt(x: number, z: number): RoomId;
function getRoomAt(x: number, z: number, y: number): RoomId | 'LOFT-08';
function getRoomAt(x: number, z: number, y = 0): RoomId | 'LOFT-08' {
  if (y >= 4.5 && getExpansionRoomAt([x,y,z]) === 'LOFT-08') return 'LOFT-08';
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

// The hand torch can approach within centimetres of the inspection port.
function softenTorchHighlight(material: THREE.MeshStandardMaterial, shoulder: number) {
  material.customProgramCacheKey = () => 'sub07-soften-torch';
  material.onBeforeCompile = shader => {
    shader.uniforms.highlightShoulder = { value: shoulder };
    shader.fragmentShader = 'uniform float highlightShoulder;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float shoulder = highlightShoulder;
       #ifdef USE_COLOR
         // Retain the sculpted orbit and cheek occlusion even at arm's length.
         shoulder *= max(.07, vColor.r * vColor.r);
       #endif
       outgoingLight /= 1.0 + max(max(outgoingLight.r, outgoingLight.g), outgoingLight.b) / shoulder;
       #include <opaque_fragment>`);
  };
}

// Linear radiance: narrow overhead tubes, cool wall bounce and an amber service hatch.
// Three filters this panorama for each PBR roughness using the scene's own renderer.
function bunkerEnvironment() {
  const w = 256, h = 128, data = new Uint16Array(w * h * 4);
  const emitters = [
    [.16,.74,.44,.027, 2.0,3.1,3.3], [2.88,.60,.36,.021, 1.6,2.5,2.6],
    [-1.56,.18,.085,.19, 2.5,1.05,.32], [1.62,-.20,.27,.045, .14,.26,.27],
  ];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const az = ((x + .5) / w - .5) * tau, el = ((y + .5) / h - .5) * Math.PI;
    const bounce = Math.exp(-8 * (el - .03) ** 2) * (.68 + .32 * Math.cos(2 * az));
    let r = .013 + .044 * bounce, g = .019 + .085 * bounce, b = .020 + .092 * bounce;
    for (const [a,e,width,height,red,green,blue] of emitters) {
      const dx = Math.abs(THREE.MathUtils.euclideanModulo(az - a + Math.PI, tau) - Math.PI) / width;
      const dy = Math.abs(el - e) / height;
      const core = 1 - smoothstep(Math.max(dx,dy), .80, 1.12);
      const glow = core + .13 * Math.exp(-.52 * dx * dx - .09 * dy * dy);
      r += red * glow; g += green * glow; b += blue * glow;
    }
    data[i] = THREE.DataUtils.toHalfFloat(r); data[i+1] = THREE.DataUtils.toHalfFloat(g);
    data[i+2] = THREE.DataUtils.toHalfFloat(b); data[i+3] = 0x3c00;
  }
  const env = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  env.name = 'Bunker practical reflections';
  env.mapping = THREE.EquirectangularReflectionMapping;
  env.colorSpace = THREE.LinearSRGBColorSpace;
  env.minFilter = env.magFilter = THREE.LinearFilter;
  env.needsUpdate = true;
  return env;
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

function hasLightDescendant(node: THREE.Object3D): boolean {
  if (node instanceof THREE.Light) return true;
  for (const child of node.children) if (hasLightDescendant(child)) return true;
  return false;
}

const SKIP_MERGE_RE = /hinge|door|leaf|locker|cabinet|stash|grate|wheel|lever|stalker|actor|occupant|shen|driver|van|bolt|plug|receiver|lead|lamp|lantern|rotor|ripple|drop|note|needle|bar|arm|head|torso|leg|hand|phone|pickup|puddle|reflector|viewport|sump|stool|bench|chair|motor|switch|desk|console|monitor|cctv|bank|hatch|ladder|interlock/i;

function mergeStaticRoom(room: Parent) {
  room.updateWorldMatrix(true, true);
  const invRoom = room.matrixWorld.clone().invert();
  const rel = new THREE.Matrix4();
  const buckets = new Map<string, THREE.Mesh[]>();
  const collect = (node: THREE.Object3D, skip: boolean) => {
    const skipHere = skip || Boolean(node.userData.interactable) || (node !== room && SKIP_MERGE_RE.test(node.name));
    for (const child of [...node.children]) {
      if (child instanceof THREE.Group) {
        collect(child, skipHere);
        continue;
      }
      if (skipHere || !(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh || child.name || child.children.length ||
          child.userData.interactable || Array.isArray(child.material) || child.material.transparent || child.material.visible === false) continue;
      const geo = child.geometry;
      if (!geo || !geo.attributes.position || !geo.attributes.normal) continue;
      const attrs = Object.keys(geo.attributes).sort().join(',');
      const key = [child.material.uuid, child.castShadow ? 1 : 0, child.receiveShadow ? 1 : 0, attrs].join('|');
      const list = buckets.get(key);
      if (list) list.push(child); else buckets.set(key, [child]);
    }
  };
  collect(room, false);
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const first = list[0];
    const keepIndex = list.every(m => Boolean(m.geometry.index));
    const parts: THREE.BufferGeometry[] = [];
    for (const m of list) {
      rel.multiplyMatrices(invRoom, m.matrixWorld);
      const g = (!keepIndex && m.geometry.index) ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(rel);
      parts.push(g);
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) continue;
    const combined = new THREE.Mesh(merged, first.material);
    combined.castShadow = first.castShadow;
    combined.receiveShadow = first.receiveShadow;
    for (const m of list) m.removeFromParent();
    room.add(combined);
  }
}

function mergeStaticMeshes(root: Parent) {
  for (const child of [...root.children]) {
    if (child instanceof THREE.Group && !SKIP_MERGE_RE.test(child.name)) mergeStaticRoom(child);
  }
}

function pruneSmallShadows(root: Parent, minExtent = 0.18) {
  const bounds = new THREE.Box3(), size = new THREE.Vector3();
  root.updateWorldMatrix(true, true);
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh) || node instanceof THREE.InstancedMesh || !node.castShadow) return;
    const geo = node.geometry;
    if (!geo) return;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox) return;
    bounds.copy(geo.boundingBox).applyMatrix4(node.matrixWorld);
    bounds.getSize(size);
    if (Math.max(size.x, size.y, size.z) < minExtent) node.castShadow = false;
  });
}

// The controller raycasts registered roots. Resolve the nearest piece of scenery
// on the same ray so a thin shared wall, a tabletop or a shelf can hide evidence.
function installPickOcclusion(root: Parent) {
  const scenery: THREE.Mesh[] = [], targets: THREE.Object3D[] = [];
  function gather(object: Parent) {
    if (object.userData.cinematicScenery) return;
    if (object.userData.interactable) { targets.push(object); return; }
    if (object instanceof THREE.Mesh) scenery.push(object);
    for (const child of object.children) gather(child);
  }
  gather(root);

  function visible(object: Parent | null) {
    for (let node = object; node; node = node.parent) if (!node.visible) return false;
    return true;
  }
  const visibleScenery: THREE.Mesh[] = [], obstacleHits: THREE.Intersection[] = [], targetHits: THREE.Intersection[] = [];
  const lastRay = new THREE.Ray();
  let cached: THREE.Raycaster | undefined, near = 0, far = 0, mask = 0, limit = Infinity;
  function distanceToScenery(ray: THREE.Raycaster) {
    if (cached !== ray || near !== ray.near || far !== ray.far ||
        mask !== ray.layers.mask || !lastRay.equals(ray.ray)) {
      cached = ray; near = ray.near; far = ray.far; mask = ray.layers.mask;
      lastRay.copy(ray.ray); obstacleHits.length = 0; visibleScenery.length = 0;
      for (const obj of scenery) if (visible(obj)) visibleScenery.push(obj);
      ray.intersectObjects(visibleScenery, false, obstacleHits);
      limit = obstacleHits[0]?.distance ?? Infinity;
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

// Desk previews borrow the previous shadows. The full-screen console replaces
// the main view and can update the moving work-lamp's shadow on its own field.
function captureCamera(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
  target: THREE.WebGLRenderTarget, tubes: Parent, liveShadows=false) {
  const prior = renderer.getRenderTarget(), side = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  const xr = renderer.xr.enabled, auto = renderer.shadowMap.autoUpdate, dirty = renderer.shadowMap.needsUpdate;
  const visible = tubes.visible;
  try {
    tubes.visible = false; renderer.xr.enabled = false;
    if(!liveShadows) renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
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
  const buildProfile: BuildStage[] = [];
  const prologueStart = performance.now();
  const stage = <T>(label: string, run: () => T): T => {
    const start = performance.now();
    try {
      return run();
    } finally {
      buildProfile.push({ label, ms: performance.now() - start });
    }
  };
  const root = group(scene, 'SUB-07 · Night clearance');
  const priorEnvironment = scene.environment, priorIntensity = scene.environmentIntensity;
  const environment = bunkerEnvironment();
  scene.environment = environment;
  scene.environmentIntensity = .34;
  const colliders: ColliderBox[] = [], interactables: THREE.Object3D[] = [];
  const hidingSpots = new Map<string, HidingSpotPose>();
  const items = new Map<string, { object: THREE.Group; exposed: boolean; tucked: boolean }>();
  const collected = new Set<string>();
  const random = seededRandom(20041114);
  const concrete = createConcretePBR(), slab = createConcreteFloorPBR(), tile = createIndustrialTilePBR();
  const controlTile = tile.clone();
  controlTile.name = 'Grimed watch-office tile';
  controlTile.color.setHex(0x98a2a1);
  const steel = createRustedSteelPBR(), alloy = createBrushedMetalPBR(0xc6c7bb);
  const olive = createBrushedMetalPBR(0x858c72), brass = createBrushedMetalPBR(0xc3a16c);
  const cabinetPaint = olive.clone(), cabinetSteel = steel.clone(), cabinetTrim = alloy.clone();
  cabinetPaint.color.setHex(0x9ca48e); cabinetPaint.metalness = .51; cabinetPaint.roughness = .89;
  cabinetSteel.metalness = .59; cabinetSteel.roughness = .87;
  cabinetTrim.color.setHex(0xcbd0c3); cabinetTrim.metalness = .69; cabinetTrim.roughness = .77;
  for (const finish of [cabinetPaint,cabinetSteel,cabinetTrim]) {
    finish.envMap = environment; finish.envMapIntensity = .88;
  }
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
  function spot(p: Parent, name: string, lamp: THREE.SpotLight, from: XYZ, toward: XYZ) {
    lamp.name = name;
    lamp.position.set(...from);
    lamp.target.position.set(...toward);
    p.add(lamp, lamp.target);
    return lamp;
  }
  function print(p: Parent, map: THREE.Texture, x: number, y: number, z: number, w: number, h: number) {
    return plane(p, new THREE.MeshStandardMaterial({ map, roughness: .76 }), x, y, z, w, h);
  }
  function sign(p: Parent, code: string, zh: string, en: string, x: number, y: number, z: number,
    yaw = 0, w = 1, accent = '#ac925b') {
    const plate = group(p, code + ' enamel plate', x, y, z, yaw);
    box(plate, steel, 0, 0, 0, w + .016, w * .313 + .016, .023);
    return print(plate, createSignageTexture(code, zh, en, accent), 0, 0, .013, w, w * .313).material;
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
  function hidingSpot(parent: Parent, id: HidingSpotId, label: string, style: HidingSpotPose['style'],
    insidePos: XYZ, exitPos: XYZ) {
    const roomId = HIDING_SPOT_ROOMS[id];
    const [x,z] = doorways[roomId];
    const insideYaw = Math.atan2(insidePos[0] - x, insidePos[2] - z); // Camera looks down local -Z.
    hidingSpots.set(id, {id, roomId, label, style, insidePos, insideYaw, exitPos});
    return register(group(parent, label), {id, kind:'hide_spot', roomId, label, sublabel:'屏息躲藏，避开搜查'});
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
  const floorStamps: THREE.Matrix4[] = [], wallStamps: THREE.Matrix4[] = [];
  const wearStamps: THREE.Matrix4[] = [];
  const stamp = new THREE.Object3D(), rootInverse = new THREE.Matrix4();
  function stampDecal(list: THREE.Matrix4[], parent: Parent, x: number, y: number, z: number,
    w: number, h: number, pitch: number, yaw = 0, roll = 0) {
    parent.updateWorldMatrix(true, false);
    rootInverse.copy(root.matrixWorld).invert();
    stamp.position.set(x,y,z); stamp.scale.set(w,h,1); stamp.rotation.set(pitch,yaw,roll,'YXZ');
    stamp.updateMatrix();
    list.push(new THREE.Matrix4().multiplyMatrices(rootInverse,parent.matrixWorld).multiply(stamp.matrix));
  }
  function floorContact(p: Parent, w: number, d: number, x = 0, z = 0) {
    stampDecal(floorStamps,p,x,.0025,z,w,d,-halfPi);
  }
  function floorWear(p: Parent, x: number, z: number, w: number, d: number, yaw: number) {
    stampDecal(wearStamps,p,x,.0018,z,w,d,-halfPi,yaw);
  }
  function grounded(p: Parent, name: string, x: number, z: number, yaw: number, w: number, d: number) {
    const prop = group(p,name,x,0,z,yaw);
    floorContact(prop,w+.44,d+.44);
    return prop;
  }
  function bakeContactDecals() {
    const footprint = painted(96,96,g => {
      const pixels = g.createImageData(96,96);
      for (let y=0; y<96; y++) for (let x=0; x<96; x++) {
        const u=(x+.5)/48-1, v=(y+.5)/48-1, radius=(u**4+v**4)**.25;
        pixels.data[(y*96+x)*4+3] = 104*(1-smoothstep(radius,.32,1));
      }
      g.putImageData(pixels,0,0);
    });
    const seam = painted(128,64,g => {
      const fade=g.createLinearGradient(0,64,0,0);
      fade.addColorStop(0,'rgba(11,15,12,.58)'); fade.addColorStop(.24,'rgba(17,20,15,.30)');
      fade.addColorStop(.65,'rgba(26,28,20,.09)'); fade.addColorStop(1,'rgba(26,28,20,0)');
      g.fillStyle=fade; g.fillRect(0,0,128,64);
      const dampness=seededRandom(418);
      for (let i=0; i<26; i++) {
        g.save(); g.translate(dampness()*128,64); g.scale(2+dampness()*9,8+dampness()*36);
        const stain=g.createRadialGradient(0,0,0,0,0,1);
        stain.addColorStop(0,'rgba(27,29,18,.15)'); stain.addColorStop(1,'rgba(27,29,18,0)');
        g.fillStyle=stain; g.fillRect(-1,-1,2,1); g.restore();
      }
    });
    const wear = painted(256,192,g => {
      const r=seededRandom(30104);
      for (let i=0;i<58;i++) {
        g.save();
        g.translate(128+(r()+r()-1)*86,96+(r()+r()-1)*64);
        g.rotate((r()-.5)*.7); g.scale(5+34*r(),3+16*r());
        const patch=g.createRadialGradient(0,0,0,0,0,1);
        patch.addColorStop(0,i%4?'#25241c24':'#71695829'); patch.addColorStop(1,'#29271d00');
        g.fillStyle=patch; g.fillRect(-1,-1,2,2); g.restore();
      }
      for(let i=0;i<36;i++) {
        const x=64+r()*120,y=48+r()*96;
        g.beginPath(); g.moveTo(x,y); g.quadraticCurveTo(x+8,y-2,x+11+22*r(),y-3-6*r());
        g.strokeStyle='#312d2442'; g.lineWidth=.5+1.4*r(); g.stroke();
      }
    });
    function batch(name: string, map: THREE.Texture, matrices: THREE.Matrix4[]) {
      const material = new THREE.MeshBasicMaterial({map, transparent:true, depthWrite:false, toneMapped:false});
      const decals = new THREE.InstancedMesh(face,material,matrices.length);
      matrices.forEach((matrix,i)=>decals.setMatrixAt(i,matrix));
      decals.name=name; decals.renderOrder=-2; decals.raycast=()=>{};
      root.add(decals);
    }
    batch('Floor contact shadows',footprint,floorStamps);
    batch('Wall seam shadows',seam,wallStamps);
    batch('Damp traffic wear',wear,wearStamps);
  }
  const wallRuns: {axis: Axis; line: number; lo: number; hi: number}[] = [];
  function masonry(m: Finish, x: number, y: number, z: number, w: number, h: number, d: number, pitch = 3, parent: Parent = shell) {
    const geo = new THREE.BoxGeometry(w, h, d), { uv, normal } = geo.attributes;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (normal.getX(i) ? d : w) / pitch,
      uv.getY(i) * (normal.getY(i) ? d : h) / pitch);
    return mesh(parent, geo, m, x, y, z);
  }
  function floor(m: Finish, west: number, east: number, north: number, south: number, y = 0) {
    masonry(m, (west+east)/2, y-.08, (north+south)/2, east-west, .16, south-north);
  }
  function wall(axis: Axis, line: number, lo: number, hi: number, top: number, base = 0, finish = concrete) {
    const mid = (lo+hi)/2, x = axis === 'x' ? mid : line, z = axis === 'z' ? mid : line;
    const w = axis === 'x' ? hi-lo : .16, d = axis === 'z' ? hi-lo : .16;
    masonry(finish, x, (top+base)/2, z, w, top-base, d);
    if (base > 0) return;
    collider(x, z, w, d, 'wall');
    wallRuns.push({axis,line,lo,hi});
    box(shell,rubber,x,.065,z,axis==='x'?w:.20,.13,axis==='z'?d:.20);
    for (const side of [-1,1]) {
      const dx = axis==='z' ? side : 0, dz = axis==='x' ? side : 0;
      const yaw = Math.atan2(dx,dz);
      stampDecal(wallStamps,shell,x+dx*.081,.263,z+dz*.081,hi-lo,.27,0,yaw);
    }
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
  const LOFT_X = 5.85, LOFT_Z = -0.71, LOFT_W = 0.94, LOFT_D = 0.94;
  function buildShell() {
    for (const [id, w, e, n, s, h] of bays) {
      if (id === 'COR-02') {
        const lx0 = LOFT_X - LOFT_W / 2, lx1 = LOFT_X + LOFT_W / 2;
        const lz0 = LOFT_Z - LOFT_D / 2, lz1 = LOFT_Z + LOFT_D / 2;
        masonry(concrete, (w + lx0) / 2, h + .08, (n + s) / 2, lx0 - w, .16, s - n);
        masonry(concrete, (lx1 + e) / 2, h + .08, (n + s) / 2, e - lx1, .16, s - n);
        masonry(concrete, LOFT_X, h + .08, (n + lz0) / 2, LOFT_W, .16, lz0 - n);
        masonry(concrete, LOFT_X, h + .08, (lz1 + s) / 2, LOFT_W, .16, s - lz1);
      } else {
        masonry(concrete, (w+e)/2, h+.08, (n+s)/2, e-w, .16, s-n);
      }
      if (id === 'PWR-03') {
        floor(slab, w,e,n,6.67); floor(slab,w,e,8.38,s);
        floor(slab,w,8.48,6.67,8.38); floor(slab,10.52,e,6.67,8.38);
        floor(slab,8.48,10.52,6.67,8.38,-.63);
      } else if (id === 'ISO-06') {
        floor(slab,w,e,n,s,-1.06);
        floor(grate,-2.15,2.15,n,s); floor(grate,2.15,e,n,-9.02);
        collider(-3.575,-7.5,2.85,7,'West walkway edge');
        collider(3.575,-6.51,2.85,5.02,'East walkway edge');
      } else if (id === 'CR-01') floor(controlTile,w,e,n,s);
      else floor(id === 'DOR-04' || id === 'ARC-05' ? tile : slab,w,e,n,s);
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
    const sill = concrete.clone();
    sill.name = 'Damp concrete under inspection grille';
    sill.roughness = .96; sill.metalness = 0;
    sill.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 wallPos = cameraPosition - vViewPosition * mat3(viewMatrix);
        float damp = smoothstep(.72, 1.23, wallPos.y) * (1. - smoothstep(.19, .455, abs(wallPos.z + 5.825)));
        diffuseColor.rgb *= mix(vec3(1.), vec3(.38, .43, .40), damp);
        roughnessFactor = mix(roughnessFactor, .96, damp);`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          // Wet porous concrete retains its photographic grain in the close torch.
          // Limit incident irradiance before albedo; clipping the final colour prints a flat disc.
          vec3 incident = reflectedLight.directDiffuse / max(material.diffuseColor, vec3(.001));
          reflectedLight.directDiffuse /= 1. + damp * max(max(incident.r, incident.g), incident.b) / .36;
          reflectedLight.directSpecular *= 1. - .97 * damp;`);
    };
    wall('z',15.5,-11,-6.28,2.6); wall('z',15.5,-6.28,-5.37,1.36,0,sill);
    wall('z',15.5,-6.28,-5.37,2.6,1.81); wall('z',15.5,-5.37,-2.2,2.6);
    wall('z',19,-2.2,-1.2,3); opening('z',19,-1.2,1.2,3); wall('z',19,1.2,2.2,3);
    // Only the junction of two actual wall runs gets a corner return. The L-shaped
    // duct, open thresholds and both sides of the observation sill stay clear.
    for (const [,w,e,n,s,h] of bays) for (const sx of [1,-1]) for (const sz of [1,-1]) {
      const x=sx===1?w:e, z=sz===1?n:s, reach=.23;
      const solid = (axis: Axis, line: number, at: number) =>
        wallRuns.some(run=>run.axis===axis && run.line===line && at>run.lo && at<run.hi);
      if (!solid('z',x,z+sz*reach) || !solid('x',z,x+sx*reach)) continue;
      const cx=x+sx*.082, cz=z+sz*.082, y=(h+.13)/2;
      stampDecal(wallStamps,shell,cx+sx*reach/2,y,cz,h-.13,reach,0,sz>0?0:Math.PI,-sx*sz*halfPi);
      stampDecal(wallStamps,shell,cx,y,cz+sz*reach/2,h-.13,reach,0,sx*halfPi,sx*sz*halfPi);
    }
  }
  buildShell();

  function bench(p: Parent, name: string, x: number, z: number, w: number, d: number, h: number, top: Finish,
    openKneehole = false) {
    const table = grounded(p,name,x,z,0,w,d);
    cushion(table, top, 0,h-.031,0,w,.062,d,.012);
    cushion(table, steel, 0,h-.066,0,w-.022,.018,d-.022,.006);
    for (const dx of [-w/2+.075,w/2-.075]) {
      box(table, steel, dx,h-.11,0,.064,.14,d-.10);
      for (const dz of [-d/2+.075,d/2-.075]) {
        box(table, steel, dx,h/2,dz,.058,h,.058);
        box(table, rubber, dx,.024,dz,.091,.048,.091);
        floorContact(table,.27,.27,dx,dz);
      }
    }
    box(table, olive, 0,.24,-d*.38,w-.14,.066,.046);
    if (!openKneehole) collider(x,z,w,d,name);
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
    const run=rod(p,material,a,b,r);
    const v = new THREE.Vector3(...a), direction = new THREE.Vector3(...b).sub(v);
    const length=direction.length(); direction.normalize();
    for (let s=.22;s<length-.08;s+=1.15) {
      const start=v.clone().addScaledVector(direction,s), end=start.clone().addScaledVector(direction,.035);
      rod(p,alloy,start.toArray(),end.toArray(),r+.012);
    }
    return run;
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
  function indicator(p: Parent, x: number, y: number, z: number, tint: number, radius=.032) {
    const lens=matte(tint,.28); lens.emissive.setHex(tint);
    ring(p,rubber,x,y,z,radius*1.06,radius*.22);
    oval(p,lens,x,y,z,radius,radius,radius*.62);
    return lens;
  }
  function wardrobe(p: Parent, id: 'dorm_locker'|'archive_cabinet', roomId: RoomId, label: string,
    x: number, z: number, yaw: number, w: number, h: number, d: number) {
    const casing=grounded(p,label,x,z,yaw,w,d);
    box(casing,rubber,0,.034,-.026,w-.085,.068,d-.096);
    cushion(casing,cabinetPaint,0,h+.005,0,w,.043,d,.012);
    box(casing,cabinetPaint,0,h/2,-d/2,w,h,.045);
    for (const side of [-1,1]) box(casing,cabinetPaint,side*(w/2-.017),h/2,0,.034,h,d);
    for (const shelf of [.055,.89,1.36,h-.025]) box(casing,alloy,0,shelf,0,w,.040,d);
    const halfW=w/2-.018;
    const leftDoor=register(group(casing,'Hinged left front',-w/2+.018,0,d/2),{id,kind:id,roomId,label});
    const rightDoor=register(group(casing,'Hinged right front',w/2-.018,0,d/2),{id,kind:id,roomId,label});
    const buildLeaf=(hinge: Parent, dir: 1|-1, tag: boolean) => {
      const leaf=group(hinge,'Rolled steel skin',dir*halfW/2,h/2,0);
      cushion(leaf,cabinetPaint,0,0,0,halfW-.012,h-.035,.036,.009);
      box(leaf,cabinetTrim,dir*(halfW/2-.028),0,.022,.020,h-.08,.012);
      for (const side of [-1,1]) {
        rod(leaf,alloy,[-dir*(halfW/2-.007),side*h*.34-.075,0],[-dir*(halfW/2-.007),side*h*.34+.075,0],.020);
      }
      for (let i=0;i<5;i++) box(leaf,rubber,0,h*.31-i*.045,.021,halfW*.58,.012,.009);
      const pullX=dir*halfW*.36;
      cushion(leaf,cabinetSteel,pullX,.01,.031,.068,.21,.022,.006);
      for (const y of [-.055,.085]) rod(leaf,cabinetTrim,[pullX,y,.040],[pullX,y,.068],.012);
      rod(leaf,brass,[pullX,-.055,.068],[pullX,.085,.068],.016);
      if (tag) {
        sign(leaf,id==='dorm_locker'?'D / 03':'E / 19',id==='dorm_locker'?'周　海':'封存物证',
          id==='dorm_locker'?'PERSONAL':'EVIDENCE',0,h*.14,.024,0,halfW*.82);
      }
    };
    buildLeaf(leftDoor,1,true);
    buildLeaf(rightDoor,-1,false);
    const sideways=Math.abs(Math.sin(yaw))>.5;
    collider(x,z,sideways?d:w,sideways?w:d,id+' case');
    // Reserve the full arc before the key turns, including the projecting handles.
    const openAngle = 2.05;
    const reach = Math.hypot(halfW, .09);
    const span = w + 2 * (.09 - halfW * Math.cos(openAngle));
    const depth = reach + .09;
    const front = (d + reach - .09) / 2;
    collider(x + Math.sin(yaw) * front, z + Math.cos(yaw) * front,
      sideways ? depth : span, sideways ? span : depth, id + ' door swing');
    let travel=0, opened=false;
    const contents: ItemId[]=id==='dorm_locker'?['DOC-LETTER','ITEM-ARC-KEY']:['DOC-PHOTO'];
    function pose() {
      const swing=openAngle*smoothstep(travel,0,1);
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
    glazing.traverse(part => {
      if (part instanceof THREE.Mesh && part.material.transparent) part.receiveShadow = false;
    });
    const legend=sign(root,'OBS / 01','隔离观察窗','OBSERVATION • LAMINATED',3.99,1.93,-3.901,0,1.22);
    legend.emissiveMap=legend.map; legend.emissive.setHex(0xffffff); legend.emissiveIntensity=.018;
    return glazing;
  }

  function buildControl() {
    const room=group(root,'CR-01 · 值班总控室');
    const desk=bench(room,'Control desk',-2.26,-3.15,4.24,1.16,.82,wood,true);
    for (const x of [-1.63,1.67]) {
      box(desk,rubber,x,.054,-.064,.65,.10,.78);
      cushion(desk,olive,x,.429,-.02,.72,.66,.90,.016);
      for(let i=0;i<7;i++) box(desk,rubber,x-.21+i*.068,.39,.44,.024,.21,.01);
      collider(-2.26+x,-3.15,.91,1.10,'Control desk pedestal');
    }
    collider(-2.26,-3.62,3.98,.07,'Control desk rear rail');
    const knee=hidingSpot(desk,'hide_cr_desk','总控台暗底','desk',[-1.69,.52,-2.87],[-1.54,1.65,-1.85]);
    box(knee,olive,0,.46,-.47,2.54,.51,.034);
    cable(knee,alloy,[[.35,.75,.563],[.35,.68,.605],[.73,.68,.605],[.73,.75,.563]],.014);
    box(knee,rubber,.54,.68,.604,.19,.032,.034);
    const bank=register(group(desk,'Monitor bank'),{id:'cctv_desk',kind:'cctv_desk',roomId:'CR-01',
      label:'站内监控台',requiresZone:'ZONE_CORRIDOR'});
    let seenBy: THREE.WebGLRenderer|undefined, nextField=0, sequence=0;
    const rig=group(root,'Ceiling camera mounts');
    const mounts=CCTV_CHANNELS.map(station=>{
      const camera=new THREE.PerspectiveCamera(station.fov,4/3,.12,32);
      camera.position.set(...station.eye); camera.rotation.order='YXZ'; camera.lookAt(...station.aim);
      camera.userData.securityCamera=true; camera.name=station.code; rig.add(camera);
      const hood=group(camera,station.code+' housing',0,0,0,Math.PI);
      box(hood,olive,0,.012,-.139,.151,.125,.249);
      box(hood,steel,0,.087,-.099,.176,.017,.31);
      rod(hood,black,[0,0,-.025],[0,0,.028],.043);
      rod(hood,alloy,[0,0,.016],[0,0,.025],.034);
      const ceiling=bays.find(([id])=>id===station.room)![5];
      box(rig,steel,camera.position.x,ceiling-.025,camera.position.z,.17,.05,.16);
      rod(rig,alloy,[camera.position.x,ceiling-.04,camera.position.z],
        [camera.position.x,camera.position.y+.099,camera.position.z],.023);
      return {station,camera,baseYaw:camera.rotation.y};
    });
    const titleBandY={value:-1};
    const feeds=mounts.slice(0,3).map(({station,camera},index)=>{
      const crt=group(bank,station.code+' CRT',-1.37+index*.94,.82,-.11,(1-index)*.09);
      box(crt,rubber,0,.048,-.05,.72,.096,.43);
      box(crt,olive,0,.383,-.03,.89,.65,.49);
      box(crt,steel,0,.394,.226,.873,.625,.047);
      box(crt,rubber,-.033,.398,.256,.753,.555,.043);
      for(let i=0;i<11;i++) box(crt,rubber,-.34+i*.061,.712,-.04,.019,.008,.27);
      const stamp=createCctvFeedTexture(station.code,station.title);
      const material=new THREE.MeshBasicMaterial({map:stamp,toneMapped:false});
      const target=new THREE.WebGLRenderTarget(240,180,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
      const signal={value:0}, flash={value:0};
      material.customProgramCacheKey=()=>'sub07-crt-feed';
      material.onBeforeCompile=s=>{
        s.uniforms.liveCamera={value:target.texture}; s.uniforms.liveSignal=signal; s.uniforms.frameSlip=flash;
        s.uniforms.titleBandY=titleBandY;
        s.fragmentShader='uniform sampler2D liveCamera; uniform float liveSignal, frameSlip, titleBandY;\n'+s.fragmentShader
          .replace('#include <map_fragment>',[
            'vec3 tape=texture2D(map,vMapUv).rgb;',
            'vec2 shift=vec2(.013*frameSlip*step(.94,sin(vMapUv.y*53.)),0.);',
            'vec3 actual=texture2D(liveCamera,clamp(vMapUv+shift,0.,1.)).rgb;',
            'float luma=dot(actual,vec3(.24,.65,.11));',
            'float scan=.92+.08*sin(vMapUv.y*930.);',
            'float phosphor=(.027+1.16*pow(clamp(luma,0.,1.),.72))*scan;',
            'float osd=(step(.90,vMapUv.y)+step(vMapUv.y,.092))*smoothstep(.40,.64,tape.r);',
            'vec3 feed=mix(vec3(phosphor)*vec3(.92,1.,.96),vec3(.78),osd);',
            'float voltageBand=1.-smoothstep(.02,.15,abs(vMapUv.y-titleBandY));',
            'diffuseColor.rgb*=mix(tape,feed,liveSignal)*(1.-.045*voltageBand);',
          ].join('\n'));
      };
      const surface=plane(crt,material,-.033,.399,.28,.696,.522);
      surface.name=station.code+' phosphor'; surface.onAfterRender=renderer=>{seenBy=renderer;};
      rod(crt,brass,[.37,.20,.25],[.37,.20,.278],.024);
      indicator(crt,.37,.135,.25,0x9db67a);
      return {station,stamp,ctx:stamp.image.getContext('2d')!,material,target,camera,signal,flash};
    });
    const keys=group(bank,'Video switcher',-.46,.85,.364);
    box(keys,rubber,0,0,0,1.26,.065,.245);
    for(let j=0;j<3;j++) for(let i=0;i<13;i++)
      box(keys,(i===12?enamel:olive),-.54+i*.089,.047,-.072+j*.070,.072,.026,.054);
    const phosphorSpill=new THREE.PointLight(0x9dbbad,.29,1.38,2);
    phosphorSpill.name='Console phosphor spill';
    // Attach to desk (not bank) so captureCamera hiding bank never changes active light count.
    phosphorSpill.position.set(-.51,1.13,.34); desk.add(phosphorSpill);
    const clipboard=group(desk,'Dispatch clipboard',1.52,.831,.31,-.12);
    box(clipboard,wood,0,0,0,.255,.017,.35);
    item(clipboard,'DOC-ORDER',0,.010,0);
    const mug=group(desk,'Coffee mug',.75,.824,.29);
    lathe(mug,ivory,[[.031,0],[.047,.008],[.055,.103],[.050,.105],[.043,.096],[.038,.02],[0,.02]]);
    cable(mug,ivory,[[-.046,.083,0],[-.077,.077,0],[-.081,.050,0],[-.046,.029,0]],.007);
    rod(mug,leather,[0,.067,0],[0,.069,0],.046);
    const stain=mesh(mug,new THREE.TorusGeometry(.049,.003,4,36,5.8),leather,.105,.001,.012);
    stain.rotation.x=-halfPi;
    const ashtray=group(desk,'Pressed steel ashtray',1.14,.821,.385,-.24);
    lathe(ashtray,alloy,[[0,0],[.088,0],[.102,.007],[.113,.029],[.111,.035],
      [.095,.034],[.077,.012],[0,.012]]);
    const ash=matte(0x625e56,.99), filter=matte(0xb08551,.90);
    rod(ashtray,ash,[0,.012,0],[0,.0135,0],.070);
    for (const [x,z,angle,len] of [[-.036,.016,.57,.042],[.022,-.018,-.61,.035],[.112,.059,.29,.039]]) {
      const stub=group(ashtray,'Crushed filter',x,x>.10?.006:.020,z,angle);
      rod(stub,filter,[-len/2,0,0],[0,0,0],.0045);
      rod(stub,ivory,[0,0,0],[len*.36,.001,0],.0043);
      rod(stub,ash,[len*.36,.001,0],[len/2,.002,.0015],.0037);
    }
    for (let c=0;c<3;c++) {
      const points:XYZ[]=[[-1.38+c*.92,1.10,-.40],[-1.28+c*.92,.844,-.46]];
      for (let k=0;k<=26;k++) {
        const a=k*tau/11;
        points.push([-.12+c*.36+.14*Math.cos(a),.834+k*.0008,-.34+.14*Math.sin(a)]);
      }
      points.push([1.92,.80,-.44],[1.95,.24,-.36],[1.63,.16,-.24]);
      cable(desk,rubber,points,.008,66);
    }
    const seat=grounded(room,'Swivel chair',-2.95,-1.90,.64,.57,.57);
    const scuffs=painted(256,256,g=>{
      const r=seededRandom(1704);
      const stain=g.createRadialGradient(127,114,16,127,114,116);
      stain.addColorStop(0,'#34342b66');stain.addColorStop(.65,'#35372d33');stain.addColorStop(1,'#35372d00');
      g.fillStyle=stain;g.fillRect(0,0,256,256);
      for(let i=0;i<72;i++) {
        const a=r()*tau;
        g.beginPath();g.arc(127+(r()-.5)*48,114+(r()-.5)*59,25+r()*59,a,a+.09+r()*.62);
        g.strokeStyle=i%3?'#28292355':'#48493a44';g.lineWidth=.6+r()*2.1;g.stroke();
      }
    });
    const marks=plane(room,new THREE.MeshStandardMaterial({map:scuffs,transparent:true,depthWrite:false,
      roughness:1}),-2.95,.004,-1.96,1.92,2.18);
    marks.rotation.x=-halfPi;
    marks.name='Caster arcs in watch-office tile'; marks.raycast=()=>{};
    floorWear(room,-2.63,-1.40,2.35,1.72,-.49);
    floorWear(room,.58,-2.49,2.41,1.13,.20);
    for (const z of [-3.85,3.85]) floorContact(room,9.94,.28,0,z);
    floorContact(room,.27,7.94,-4.85,0);
    for(const z of [-2.42,2.42]) floorContact(room,.27,3.08,4.85,z);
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
      bank,mounts,
      setTitleMonitorTime(seconds:number|null) {
        // A shallow horizontal dip rolls off the glass before the next field begins.
        titleBandY.value=seconds===null ? -1 : (seconds*.17)%1.4-.2;
      },
      power(level:number) {
        for(const f of feeds) f.material.color.setScalar(level);
        phosphorSpill.intensity=level>.03 ? .29*level : 0;
      },
      update(h:HorrorState, inRoom:boolean, time:number, shiftElapsedSec:number, renderWithRoom?: (room: RoomId, fn: () => void) => void) {
        const renderer=seenBy; seenBy=undefined;
        if(!renderer || !inRoom || (time<nextField && time>=nextField-1)) return;
        const onTitle = titleBandY.value !== -1;
        nextField=time+(onTitle ? (sequence >= feeds.length ? 2.5 : .45) : .40);
        const f=feeds[sequence++%feeds.length];
        if(f.material.color.r<=.03) return;
        drawCctvFeedFrame(f.ctx,f.station.code,f.station.title,shiftElapsedSec);
        f.stamp.needsUpdate=true;
        f.flash.value=h.cmosGlitch;
        const paint = () => captureCamera(renderer,scene,f.camera,f.target,bank);
        if (renderWithRoom) renderWithRoom(f.station.room, paint); else paint();
        f.signal.value=1;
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
    for (let i=0; i<2; i++) {
      const z=1.72+i*.09;
      cable(room,rubber,[[6.15,2.53,z],[7.57,2.36,z-.13],[9.65,2.53,z],[11.36,2.20+i*.08,z-.19],
        [13.1,2.53,z],[15.03,2.39,z-.09],[17.1,2.53,z]],.013+i*.004,48);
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
    const wet=new THREE.MeshPhysicalMaterial({color:0x59625c,roughness:.085,metalness:.34,clearcoat:1,
      clearcoatRoughness:.04});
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
    dampSlab.color.setHex(0xb6bdba);dampSlab.roughness=.56;dampSlab.normalScale.setScalar(.28);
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
      const renderer=args[0], camera=args[2], time=film.uniforms.waterTime.value;
      if(camera.userData.securityCamera || (time>=lastReflection && time-lastReflection<.22)) return;
      if(camera.position.distanceToSquared(pool.position)>81) return;
      lastReflection=time;
      const auto=renderer.shadowMap.autoUpdate, dirty=renderer.shadowMap.needsUpdate;
      renderer.shadowMap.autoUpdate=renderer.shadowMap.needsUpdate=false;
      try { reflect(...args); } finally { renderer.shadowMap.autoUpdate=auto; renderer.shadowMap.needsUpdate=dirty; }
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

  // Cross-sections of one noise field. Depth testing each section lets boots,
  // steps and the shutter cut into the mist, including when the lens is inside it.
  function mistVolume(parent: Parent, name: string, lo: XYZ, hi: XYZ, fromVent: boolean) {
    const positions: number[] = [], axis: number[] = [];
    for (const horizontal of [false,true]) {
      const count = horizontal ? 8 : 16;
      for (let i=0; i<count; i++) {
        const t=(i+.5)/count;
        for (const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]) {
          positions.push(THREE.MathUtils.lerp(lo[0],hi[0],horizontal?u:t),
            THREE.MathUtils.lerp(lo[1],hi[1],horizontal?t:u),THREE.MathUtils.lerp(lo[2],hi[2],v));
          axis.push(horizontal?1:0);
        }
      }
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setAttribute('horizontal',new THREE.Float32BufferAttribute(axis,1));
    const air=new THREE.ShaderMaterial({
      uniforms:{time:{value:0},amount:{value:0},low:{value:new THREE.Vector3(...lo)},high:{value:new THREE.Vector3(...hi)},
        tint:{value:new THREE.Color(fromVent?0xc7cec7:0xa0b9c3)}},
      defines:fromVent?{VENT:1}:{}, side:THREE.DoubleSide,transparent:true,depthWrite:false,
      vertexShader:`attribute float horizontal; varying float layer; varying vec3 p;
        void main(){layer=horizontal;p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec3 p; varying float layer; uniform vec3 low,high,tint; uniform float amount,time;
        float hash(vec3 i){return fract(sin(dot(i,vec3(27.1,61.7,113.5)))*4375.3);}
        float noise3(vec3 p){
          vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1)),f.x),f.y),f.z);
        }
        void main(){
          vec3 q=(p-low)/(high-low), eye=normalize(cameraPosition-p);
          float weight=mix(eye.x*eye.x,eye.y*eye.y,layer);
          vec3 flow=p*vec3(1.2,2.1,1.6);
          #ifdef VENT
            flow.y+=time*.91; flow.z+=.24*sin(time+p.y);
          #else
            flow.x+=time*.64; flow.z+=time*.13;
          #endif
          float n=.68*noise3(flow)+.32*noise3(flow*2.4+.18*time);
          float edge=smoothstep(0.,.13,q.x)*(1.-smoothstep(.82,1.,q.x))*
            smoothstep(0.,.12,q.z)*(1.-smoothstep(.86,1.,q.z));
          #ifdef VENT
            float front=1.-1.45*sqrt(amount);
            float density=smoothstep(front-.16,front+.14,q.y+.22*(n-.5))*(.18+.70*n);
          #else
            float ground=clamp((p.x-19.98)/.32+.5,0.,14.)*.13;
            float density=exp(-max(0.,p.y-ground)*1.35)*(.14+.55*n);
          #endif
          gl_FragColor=vec4(tint,clamp(weight*edge*amount*density,0.,.65));
          #include <colorspace_fragment>
        }`,
    });
    const layers=mesh(parent,geo,air);
    layers.name=name; layers.renderOrder=2; layers.raycast=()=>{};
    layers.castShadow=layers.receiveShadow=layers.visible=false;
    return (amount:number,time:number)=>{
      layers.visible=amount>.0001;
      air.uniforms.amount.value=amount; air.uniforms.time.value=time;
    };
  }

  function buildSurface() {
    const oldStops: ColliderBox[] = [];
    const exterior=group(root,'Rain at the mountain shaft');
    exterior.userData.cinematicScenery=true;
    exterior.visible=false;
    const stairs=group(exterior,'Surface stairwell beyond EXIT-00');
    const wet=slab.clone(); wet.color.setHex(0x989f9e); wet.roughness=.28; wet.normalScale.setScalar(.50);
    const wallFinish=concrete.clone(); wallFinish.color.setHex(0x9ca6a3); wallFinish.roughness=.66;
    const rail=steel.clone(); rail.roughness=.38;
    const film=new THREE.MeshPhysicalMaterial({color:0x626f70,roughness:.16,metalness:.20,clearcoat:.88,
      clearcoatRoughness:.095,normalMap:slab.normalMap,normalScale:new THREE.Vector2(.15,.15)});
    const {foot,tread,riser,count}=EXIT_STAIRS, top=foot+count*tread, grade=riser*count;
    box(stairs,wet,19.50,-.072,0,1.05,.144,2.66);
    for(let i=0;i<count;i++) {
      const x=foot+(i+.5)*tread, h=(i+1)*riser;
      box(stairs,wet,x,h/2,0,tread,h,2.68);
      box(stairs,film,x-.072,h+.001,-.20,.081,.003,1.73);
      for(const side of [-1,1]) {
        const z=side*1.38, crown=2.8+Math.max(0,i-7)*.095;
        box(stairs,wallFinish,x,crown/2,z,tread,crown,.17);
        box(stairs,wet,x,crown+.017,z,tread,.034,.21);
        if(i%3===0) {
          rod(stairs,rail,[x,h,z-side*.14],[x,h+.88,z-side*.14],.020);
          box(stairs,steel,x,h+.13,z-side*.08,.085,.077,.18);
        }
      }
    }
    for(const side of [-1,1]) {
      box(stairs,wallFinish,19.49,1.45,side*1.38,1.04,2.9,.17);
      oldStops.push(collider((19+top)/2,side*1.38,top-19,.17,'Exit retaining wall'));
      cable(stairs,rail,[[19.65,.63,side*1.24],[19.78,.90,side*1.24],[foot,.95,side*1.24],
        [top-.18,grade+.87,side*1.24],[top+.09,grade+.87,side*1.24],[top+.13,grade+.67,side*1.24]],.032,36);
    }
    box(stairs,concrete,19.85,2.99,0,1.78,.16,2.85);
    box(stairs,wet,top+.72,grade-.10,0,1.44,.20,2.79);
    box(stairs,steel,21.82,1.41,-1.015,.18,2.82,.64); // Hinge-side return on the old rain hood.
    oldStops.push(collider(top+1.42,0,.10,2.76,'Surface landing'));
    for(const z of [-.76,.05,.78]) {
      box(stairs,black,19.35,2.895,z,.29,.034,.30);
      for(let i=0;i<5;i++) box(stairs,alloy,19.23+i*.06,2.866,z,.018,.033,.28).rotation.z=-.36;
    }

    const ground=matte(0x333d38,.96);
    box(exterior,ground,35,grade-.22,0,18.25,.42,34);
    const sky=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,
      vertexShader:`varying vec3 sky;void main(){sky=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec3 sky;void main(){
        vec3 d=normalize(sky); float y=smoothstep(-.06,.72,d.y);
        float cloud=.025*sin(24.*d.y+4.*d.z+1.6*sin(7.*d.x))+.014*sin(52.*d.y-6.*d.z);
        gl_FragColor=vec4(mix(vec3(.60,.70,.72),vec3(.19,.29,.36),y)+cloud,1.);
        #include <colorspace_fragment>
      }`});
    const dome=mesh(exterior,new THREE.SphereGeometry(37,40,18),sky,24,2,0);
    dome.name='Cloud ceiling'; dome.renderOrder=-5; dome.castShadow=dome.receiveShadow=false; dome.raycast=()=>{};
    const weather=seededRandom(71104);
    for(const [distance,base,tint] of [[47,6.2,0x84979d],[38,4.1,0x647c82],[32,2.8,0x455d60]]) {
      const points:number[]=[];
      let last=base;
      for(let i=0;i<68;i++) {
        const z=i-34, height=base+1.38*Math.sin(i*.14+distance)+.57*Math.sin(i*.37)+weather()*.25;
        points.push(distance,-.6,z,distance,last,z,distance,height,z+1,distance,-.6,z,distance,height,z+1,distance,-.6,z+1);
        last=height;
      }
      const geom=new THREE.BufferGeometry();geom.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
      const ridge=mesh(exterior,geom,new THREE.MeshBasicMaterial({color:tint,side:THREE.DoubleSide,fog:false}));
      ridge.name='Mountain ridge in rain';ridge.castShadow=ridge.receiveShadow=false;
    }
    // Uneven drooping branch whorls share one crown mesh across the whole treeline.
    const needles:number[]=[];
    for(let tier=0;tier<8;tier++) {
      const y=.16+tier*.102, radius=.225*(1-y);
      for(let j=0;j<11;j++) {
        const a=j*tau/11+tier*.81, r=radius*(.78+.4*weather());
        needles.push(0,y+.16,0, r*Math.sin(a-.32),y+.018,r*Math.cos(a-.32),
          r*1.23*Math.sin(a),y-.072*weather(),r*1.23*Math.cos(a),
          0,y+.16,0,r*1.23*Math.sin(a),y-.04,r*1.23*Math.cos(a),r*Math.sin(a+.32),y+.01,r*Math.cos(a+.32));
      }
    }
    const crowns=new THREE.BufferGeometry(); crowns.setAttribute('position',new THREE.Float32BufferAttribute(needles,3));
    const pine=new THREE.MeshBasicMaterial({color:0x3d5254,side:THREE.DoubleSide});
    const forest=new THREE.InstancedMesh(crowns,pine,128), trunks=new THREE.InstancedMesh(disc,ground,128);
    const tree=new THREE.Object3D(),shade=new THREE.Color();
    for(let i=0;i<128;i++) {
      const x=28+weather()*12,z=(weather()-.5)*32,h=2+weather()*4.9;
      tree.position.set(x,grade-.08,z);tree.rotation.set(0,weather()*tau,(weather()-.5)*.09);
      tree.scale.set(h,h,h);tree.updateMatrix();forest.setMatrixAt(i,tree.matrix);
      forest.setColorAt(i,shade.setScalar(.58+.42*weather()));
      tree.position.y+=h*.44;tree.scale.set(.041*h,h*.88,.041*h);tree.updateMatrix();trunks.setMatrixAt(i,tree.matrix);
    }
    exterior.add(forest,trunks);
    const drops:number[]=[],tails:number[]=[];
    for(let i=0;i<880;i++) {
      const x=20.78+weather()*13, y=weather()*6, z=(weather()-.5)*12;
      drops.push(x,y,z,x,y,z); tails.push(0,1);
    }
    const rg=new THREE.BufferGeometry();
    rg.setAttribute('position',new THREE.Float32BufferAttribute(drops,3));rg.setAttribute('tail',new THREE.Float32BufferAttribute(tails,1));
    const water=new THREE.ShaderMaterial({uniforms:{time:{value:0},level:{value:0}},transparent:true,depthWrite:false,
      vertexShader:`attribute float tail;uniform float time;varying float strength;
        void main(){float seed=fract(position.y*17.1);float y=mod(position.y-time*(4.8+2.*seed),6.);
          vec3 p=position;p.y=clamp((p.x-19.98)/.32+.5,0.,14.)*.13+y+tail*(.08+seed*.12);
          p.z+=(y+tail*.12)*.11+.12*sin(time+position.x);p.x+=tail*.027;
          strength=(.42+.58*seed)*(.25+.75*tail)*smoothstep(0.,.22,y)*(1.-smoothstep(5.6,6.,y));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
      fragmentShader:`uniform float level;varying float strength;void main(){gl_FragColor=vec4(.69,.78,.80,strength*level*.49);}`});
    const rain=new THREE.LineSegments(rg,water);rain.name='Wind-driven rain';rain.renderOrder=3;rain.raycast=()=>{};
    rain.frustumCulled=false;exterior.add(rain);
    const fog=mistVolume(exterior,'Dawn air crossing sill',[16.2,.01,-1.26],[30.6,4.95,1.26],false);
    const dawn=new THREE.DirectionalLight(0x9cb8c9,0);
    dawn.name='Mountain dawn through EXIT-00';dawn.position.set(32,4.05,1.05);dawn.target.position.set(10.2,.025,.20);
    dawn.castShadow=true;Object.assign(dawn.shadow.camera,{left:-6,right:6,top:5,bottom:-5,near:.2,far:39});
    dawn.shadow.camera.updateProjectionMatrix();dawn.shadow.mapSize.set(1024,512);dawn.shadow.bias=-.00019;dawn.shadow.normalBias=.014;
    dawn.shadow.autoUpdate=false;dawn.shadow.needsUpdate=true;
    exterior.add(dawn,dawn.target);
    let opening=0, weatherTime=0, playable=false;
    function showSurface() {
      const wasVisible = exterior.visible;
      exterior.visible=!playable && opening>0;
      dawn.intensity=opening*3.6;
      dawn.visible=exterior.visible && dawn.intensity>0.001;
      if (exterior.visible && !wasVisible) dawn.shadow.needsUpdate=true;
      water.uniforms.level.value=opening; fog(opening,weatherTime);
    }
    return {stairs,exterior, open(p:number) { opening=p; showSurface(); },
    setExteriorPlayable(value:boolean) {
      playable=value;
      for (const stop of oldStops) stop.active=!value;
      showSurface();
    },update(dt:number) {
      if (!exterior.visible) return;
      weatherTime+=dt; water.uniforms.time.value=weatherTime;fog(opening,weatherTime);
    },reset() {weatherTime=0;water.uniforms.time.value=0;}};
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
    const needle=gauge(leaf,.54,1.38,.211,.102,'bar');
    for(const x of [-.79,.79]) box(leaf,steel,x,.68,.218,.15,.164,.13);
    for(const side of [-1,1]) box(root,steel,18.84,.68,side*1.23,.14,.18,.09);
    const pilot=indicator(leaf,.55,1.09,.207,0x98b67a);
    rod(leaf,steel,[0,1.14,.16],[0,1.14,.23],.146);
    rod(leaf,alloy,[0,1.14,.21],[0,1.14,.34],.073);
    box(leaf,brass,0,1.14,.36,.042,.042,.12);
    const wheel=buildArtifactModel('wheel');
    wheel.name='Mounted cast-iron wheel'; wheel.scale.setScalar(1.85);
    wheel.position.set(0,1.14,.382); leaf.add(wheel); wheel.visible=false;
    const stop=collider(19.0,0,.27,2.4,'exit_door');
    const placeLeaf=hingedColliders(leaf,-1.195,1.195,-.091,.224,'Surface gate leaf');
    const surface=buildSurface();
    const shutter=group(root,'Inner airlock shutter',18.76,2.42,0);
    // A punched sight slot at eye height stays open after the steel hits the stops.
    box(shutter,steel,0,.659,0,.09,1.318,2.42);
    box(shutter,olive,0,2.045,0,.094,.61,2.42);
    box(shutter,steel,0,1.529,-.55,.09,.422,1.32);
    box(shutter,steel,0,1.529,1.11,.09,.422,.20);
    for(const y of [.24,.77,1.30,1.76,2.24]) box(shutter,alloy,.056,y,0,.026,.032,2.40);
    shutter.visible=false;
    const vapour=mistVolume(root,'White vapour under vestibule vents',[18.83,.015,-1.31],[20.22,2.90,1.31],true);
    return {wheel,pilot,leaf,...surface, trap(frame:EndingFrame|null) {
      const travel=frame?.shutter??0;
      shutter.visible=travel>0;shutter.position.y=(1-travel)*2.42;
      vapour(frame?.mist??0,frame?.seconds??0);
    },crank(progress:number) {
      const p=clamp(progress,0,1);
      wheel.rotation.z=p*Math.PI*3.2;
      dogs.forEach((bolt,i)=>{bolt.position.x=(i?1:-1)*(.99-.39*smoothstep(p,.04,1));});
      needle.rotation.z=1.26-2.46*p+.035*Math.sin(p*tau*6);
    },set(progress:number) {
      const p=Number.isFinite(progress)?clamp(progress,0,1):0, angle=halfPi*p;
      surface.open(p);
      hinge.rotation.y=angle;
      stop.active=angle===0;
      placeLeaf(!stop.active);
    }};
  }

  function buildPower() {
    const room=group(root,'PWR-03 · 配电与旧泵房');
    const work=group(room,'Caged sump worklight',8.06,2.20,9.065,Math.PI);
    cushion(work,steel,0,0,0,.23,.36,.078,.025);
    const amber=matte(0xb78850,.72); amber.emissive.setHex(0xffb662);
    oval(work,amber,0,0,.043,.083,.139,.069);
    for (const x of [-.063,0,.063])
      cable(work,steel,[[x,-.15,.04],[x,-.105,.109],[x,0,.128],[x,.105,.109],[x,.15,.04]],.006);
    for (const y of [-.072,.072])
      cable(work,steel,[[-.106,y,.038],[-.075,y,.106],[0,y,.126],[.075,y,.106],[.106,y,.038]],.0055);
    const workLight=new THREE.PointLight(0xffb768,4.2,5.6,2);
    workLight.name='Sump worklight spill'; workLight.position.z=.19; work.add(workLight);
    // Local Z measures the stand-off from the interior face of the concrete.
    const manifold=group(room,'Sump discharge manifold',9.49,1.70,9.2-.08,Math.PI);
    const pipeRadius=.043, bend=.11, standOff=.17, endX=.98, socketX=endX+bend;
    const quarterTurn=new THREE.TorusGeometry(bend,pipeRadius,16,20,halfPi);
    const riser=pipe(manifold,[-1.28,-1.50,standOff],[-1.28,.29-bend,standOff],pipeRadius);
    riser.name='Sump discharge riser';
    rod(manifold,alloy,[-1.28,-1.528,standOff],[-1.28,-1.473,standOff],.052);
    mesh(manifold,quarterTurn,steel,-1.28+bend,.29-bend,standOff).rotation.y=Math.PI;
    pipe(manifold,[-1.28+bend,.29,standOff],[endX,.29,standOff],pipeRadius).name='Horizontal discharge pipe';
    const elbow=mesh(manifold,quarterTurn,steel,endX,.29,standOff-bend);
    elbow.name='Discharge wall elbow'; elbow.rotation.x=halfPi;
    rod(manifold,alloy,[endX-.032,.29,standOff],[endX,.29,standOff],.053);
    rod(manifold,steel,[socketX,.29,0],[socketX,.29,standOff-bend],pipeRadius).name='Discharge wall nipple';
    rod(manifold,steel,[socketX,.29,0],[socketX,.29,.023],.095).name='Discharge mounting flange';
    const bolt=new THREE.CylinderGeometry(.012,.012,.013,6).rotateX(halfPi);
    for(let i=0;i<4;i++) {
      const a=(i+.5)*halfPi;
      mesh(manifold,bolt,alloy,socketX+.073*Math.cos(a),.29+.073*Math.sin(a),.0295);
    }
    rod(manifold,brass,[.67,.29,standOff],[.67,.49,standOff+.051],.020);
    gauge(manifold,.67,.56,standOff+.077,.105,'MPa');
    sign(manifold,'P-03','检修先卸压','PUMP DISCHARGE',-.40,-.004,.012,0,.82,'#ba7645');
    const skid=grounded(room,'Diesel generator skid',6.62,6.66,halfPi,2.83,1.24);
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
    const cradle=grounded(room,'Diesel day tank',10.45,3.84,0,1.94,.94);
    const tank=hidingSpot(cradle,'hide_pwr_tank','泵房油罐暗角','desk',[9.81,.60,4.79],[9.08,1.65,5.11]);
    for(const x of [-.57,.57]) {
      box(tank,steel,x,.19,0,.16,.38,.77);
      box(tank,rubber,x,.026,0,.24,.052,.83);
    }
    rod(tank,olive,[-.77,.72,0],[.77,.72,0],.45);
    for(const side of [-1,1]) {
      oval(tank,olive,side*.77,.72,0,.18,.45,.45);
      ring(tank,alloy,side*.57,.72,0,.450,.017).rotation.y=halfPi;
    }
    rod(tank,brass,[.48,1.14,0],[.48,1.25,0],.053);
    rod(tank,rubber,[.48,1.24,0],[.48,1.27,0],.071);
    sign(tank,'DF / 03','柴油日用罐','DAY TANK',0,.73,.465,0,.54);
    collider(10.45,3.84,1.89,.91,'Fuel tank');
    const tag=group(room,'Bolted operating sign',5.12,1.52,4.45,halfPi);
    box(tag,ivory,0,0,0,.32,.41,.028);
    item(tag,'DOC-PUMP-LOG',0,0,.018,0); bolts(tag,.295,.374,.014);
    const panel=register(group(room,'Distribution cabinet',11.76,1.43,4.97,-halfPi),
      {id:'breaker_panel',kind:'breaker_panel',label:'老柴油机四区分路配电柜',roomId:'PWR-03'});
    box(panel,olive,0,0,0,1.64,1.34,.25);
    box(panel,steel,0,-.007,.136,1.56,1.26,.035);
    sign(panel,'GEN / 04','四路分控配电箱','DIESEL DISTRIBUTION',0,.45,.161,0,1.10);
    bolts(panel,1.46,1.16,.155);
    const overloadLamp=indicator(panel,.657,.45,.169,0xf2ac48);
    sign(panel,'!','过载','',.655,.35,.162,0,.18);
    const switches=POWER_ZONE_LIST.map((zone,i)=>{
      const x=-.54+i*.36;
      const lever=toggle(panel,x,-.097,.166,1.03,rubber);
      const green=indicator(panel,x-.039,.215,.168,0x65c184,.015);
      const red=indicator(panel,x+.039,.215,.168,0xc4533b,.015);
      green.name='Breaker closed LED'; red.name='Breaker open LED';
      sign(panel,zone.code,zone.name,'',x,-.405,.161,0,.32);
      return {id:zone.id,lever,green,red};
    });
    collider(11.76,4.97,.32,1.65,'Distribution cabinet');
    const sump=group(room,'Flooded sump',9.5,0,7.525);
    const apron=slab.clone(), curb=concrete.clone();
    apron.name='Damp sump apron'; apron.color.setHex(0x797967); apron.roughness=.81;
    curb.name='Recessed concrete curb'; curb.color.setHex(0x68695d); curb.roughness=.94;
    for(const side of [-1,1]) {
      masonry(apron,side*1.21,-.011,0,.30,.032,2.26,2,sump);
      masonry(apron,0,-.011,side*.994,2.12,.032,.272,2,sump);
      masonry(curb,side*1.062,-.291,0,.10,.64,1.81,1.4,sump);
      masonry(curb,0,-.291,side*.899,2.024,.64,.092,1.4,sump);
    }
    const water=matte(0x242e2c,.11,.32);
    box(sump,water,0,-.47,0,2.01,.017,1.67);
    for(const x of [-1.007,1.007]) box(sump,steel,x,.010,0,.035,.032,1.72);
    for(const z of [-.845,.845]) box(sump,steel,0,.010,z,1.98,.032,.035);
    // The discharge enters through a fixed sidewall gland, below the moving bars.
    const hoseStart=sump.worldToLocal(riser.localToWorld(new THREE.Vector3(0,-.5,0)));
    cable(sump,rubber,[hoseStart.toArray(),[hoseStart.x,.136,hoseStart.z],[1.25,.055,.85],[1.25,.048,.49],
      [1.25,.048,-.35],[1.25,.029,-.46],[1.25,-.12,-.46],[1.14,-.29,-.46],[.95,-.29,-.46]],.037).name='Sump return hose';
    rod(sump,steel,[1.25,.005,-.46],[1.25,.021,-.46],.075);
    rod(sump,steel,[.995,-.29,-.46],[1.025,-.29,-.46],.063);
    const lid=register(group(sump,'Sump grate hinge',0,.037,.83),{id:'pump_grate',kind:'document',
      roomId:'PWR-03',label:'抬起泵坑格栅',targetId:'ITEM-ZHOU-REMAINS'});
    for(let i=0;i<20;i++) box(lid,steel,-.945+i*.1,0,-.81,.039,.046,1.62);
    for(const z of [-1.61,-.83,0]) box(lid,alloy,0,0,z,2.00,.047,.040);
    cable(lid,alloy,[[-.16,.02,-1.54],[-.16,.085,-1.54],[.16,.085,-1.54],[.16,.02,-1.54]],.015);
    for(const x of [-.72,.72]) rod(sump,brass,[x-.07,.037,.83],[x+.07,.037,.83],.036);
    let lifted=false, lift=0;
    function moveGrate(dt:number) {
      lift=clamp(lift+(lifted?1:-1)*dt/0.82,0,1);
      lid.rotation.x=1.14*smoothstep(lift,0,1);
    }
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
    return {room,sump,switches,motor,overloadLamp,moveGrate,workLamp(level:number) {
      workLight.intensity=4.2*level; amber.emissiveIntensity=1.3*level;
    },setGrate(opened:boolean,immediate=false) {
      lifted=opened;
      (lid.userData.interactable as InteractableDef).label=opened?'察看格栅下的遗物':'抬起泵坑格栅';
      if(immediate) {lift=opened?1:0; moveGrate(0);}
    }};
  }

  function buildDorm() {
    const room=group(root,'DOR-04 · 值班宿舍与医务角');
    const sconce=group(room,'Infirmary emergency strip',12.13,2.14,5.16,halfPi);
    cushion(sconce,olive,0,0,0,.68,.14,.08,.017);
    const diffuser=matte(0xc5c7a4,.84); diffuser.emissive.setHex(0xc7d79e);
    cushion(sconce,diffuser,0,-.012,.051,.56,.076,.063,.021);
    for(const x of [-.28,-.16,.16,.28]) box(sconce,steel,x,-.008,.079,.012,.10,.012);
    const emergency=spot(sconce,'Infirmary strip spill',new THREE.SpotLight(0xc8d6a1,4.6,7.2,1.16,.81,2),
      [0,-.049,.13],[-.61,-.91,2.71]);
    floorWear(room,15.89,5.93,2.56,2.89,.21);
    floorWear(room,13.96,6.91,2.67,1.83,-.72);
    floorWear(room,16.58,8.21,1.24,1.39,-.12);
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
      const bed=grounded(room,'Steel double bunk '+(bedIndex+1),18.06,z,0,1.17,2.17);
      const under=bedIndex===0 ? hidingSpot(bed,'hide_dorm_bunk','宿舍铁架床底','bunk',
        [18.04,.42,4.39],[16.83,1.65,4.48]) : bed;
      for(const x of [-.55,.55]) for(const dz of [-1.05,1.05]) {
        rod(bed,olive,[x,.025,dz],[x,2.03,dz],.035);
        box(bed,rubber,x,.019,dz,.088,.038,.088);
        floorContact(bed,.34,.30,x,dz);
      }
      for(const h of [bedIndex===0?.62:.47,1.48]) {
        const deck=h<1 ? under : bed;
        box(deck,rubber,0,h-.047,0,1.13,.084,2.12);
        box(deck,ticking,0,h+.045,0,1.09,.12,2.04);
        oval(deck,ivory,.016,h+.147,-.757,.423,.090,.205).rotation.y=.055;
        const sheet=new THREE.PlaneGeometry(1,1,22,29);
        const vertices=sheet.attributes.position;
        for(let i=0;i<vertices.count;i++) {
          const u=vertices.getX(i)+.5,v=vertices.getY(i)+.5;
          const x=-.65+u*1.26, dz=-.47+v*1.47;
          const fold=.016*Math.sin(u*20+v*5)+.008*Math.cos(33*v-6*u);
          const hem=.14*Math.max(0,1-u/.085)**1.3+.07*Math.max(0,(u-.93)/.07);
          vertices.setXYZ(i,x+.012*Math.sin(14*v),h+.129+fold-hem,dz+.036*Math.sin(9*u+v*2));
        }
        sheet.computeVertexNormals(); mesh(deck,sheet,blanket);
        for(const x of [-.56,.56]) rod(deck,olive,[x,h,-1.07],[x,h,1.07],.028);
      }
      for(const dz of [.73,1.04]) rod(bed,alloy,[-.58,.049,dz],[-.58,1.79,dz],.021);
      for(let i=0;i<5;i++) rod(bed,alloy,[-.58,.22+i*.29,.73],[-.58,.22+i*.29,1.04],.016);
      rod(bed,olive,[-.55,1.81,-1.05],[-.55,1.81,.32],.023);
      if (bedIndex===0) {
        for(const dz of [-1.05,1.05]) collider(18.06,z+dz,1.15,.065,'Bunk end frame');
        collider(18.62,z,.066,2.10,'Bunk wall rail');
        collider(17.48,z+.885,.05,.36,'Bunk ladder');
      } else collider(18.06,z,1.18,2.16,'Bunk');
    }
    item(room,'ITEM-HARDHAT',17.50,.013,4.46,-halfPi,.57);
    const dining=bench(room,'Ration table',14.35,6.68,1.86,1.10,.78,wood);
    for(const dx of [-1.21,1.21]) for(const dz of [-.43,.43]) {
      const stool=grounded(dining,'Welded dining stool',dx,dz,0,.32,.32);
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
    sign(room,'03','三号铺 · 周海','电工班　夜班值守',18.895,1.98,5.77,-halfPi,.78);
    const med=grounded(room,'Medical corner',12.35,4.68,halfPi,1.82,.54);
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
    const restYaw=Math.PI-1.29;
    const hinge=group(room,'Dorm steel door hinge',13.10,0,2.36,restYaw);
    cushion(hinge,olive,-.67,1.15,0,1.34,2.28,.046,.014);
    for (const y of [.23,1.78]) box(hinge,steel,-.67,y,.029,1.27,.064,.018);
    for (const y of [.36,1.82]) rod(hinge,alloy,[0,y,0],[0,y+.14,0],.023);
    for (const side of [-1,1]) {
      box(hinge,steel,-1.19,1.05,side*.029,.070,.21,.018);
      rod(hinge,brass,[-1.19,1.10,side*.066],[-1.063,1.10,side*.066],.015);
    }
    return {...locker, infirmaryLight(blackout:boolean) {
      emergency.intensity=blackout ? .85 : 4.6;
      diffuser.emissiveIntensity=blackout ? .27 : 1.05;
    }, rattle(remaining: number) {
      const age=HORROR_TIMING.dormRattleSec-remaining;
      const envelope=remaining>0 ? Math.min(1,remaining*5) : 0;
      const kick=Math.exp(-7*(age%.46));
      hinge.rotation.y=restYaw+envelope*(.083+.11*kick)*Math.sin(age*42);
      hinge.rotation.z=envelope*.008*kick*Math.sin(age*64);
    }};
  }

  function buildArchive() {
    const room=group(root,'ARC-05 · 监控与磁带档案室');
    const drawerFront=new RoundedBoxGeometry(.566,.35,.024,1,.007);
    function filing(x:number,z:number,yaw:number,count:number) {
      const row=group(room,'Olive file drawers',x,0,z,yaw);
      for(let i=0;i<count;i++) {
        const cx=(i-(count-1)/2)*.64;
        floorContact(row,.88,.86,cx);
        box(row,rubber,cx,.045,-.028,.55,.09,.49);
        box(row,cabinetPaint,cx,.844,0,.62,1.50,.59);
        cushion(row,cabinetPaint,cx,1.61,0,.636,.049,.611,.013);
        for(let j=0;j<4;j++) {
          const y=.22+j*.389;
          mesh(row,drawerFront,cabinetSteel,cx,y,.301);
          box(row,ivory,cx,y+.059,.316,.118,.048,.007);
          for (const dx of [-.079,.079]) rod(row,cabinetTrim,[cx+dx,y-.047,.312],[cx+dx,y-.047,.351],.010);
          rod(row,cabinetTrim,[cx-.079,y-.047,.351],[cx+.079,y-.047,.351],.012);
        }
      }
      collider(x,z,.62,count*.64,'Filing cabinets');
    }
    filing(5.45,-7.30,halfPi,3); filing(11.55,-4.12,-halfPi,3);
    const shelf=grounded(room,'Open accession shelves',5.43,-4.87,halfPi,1.34,.49);
    for(const x of [-.64,.64]) for(const z of [-.22,.22]) box(shelf,olive,x,.93,z,.036,1.86,.036);
    for(const y of [.16,.71,1.24,1.85]) box(shelf,olive,0,y,0,1.34,.040,.49);
    for(let i=0;i<6;i++) box(shelf,i%2?fabric:wood,-.52+i*.084,.91,-.052,.075,.36,.27);
    item(shelf,'TAPE-2001',.21,1.270,.132,-halfPi,.11);
    collider(5.43,-4.87,.50,1.34,'Accession shelf');
    const empty=grounded(room,'Empty personnel locker',5.62,-3.19,halfPi,1.25,.97);
    const shell=hidingSpot(empty,'hide_arc_cabinet','档案室空铁皮柜','locker',
      [5.62,1.50,-3.19],[6.78,1.65,-3.12]);
    const paint=createBrushedMetalPBR(0x58624b);
    box(shell,paint,0,1.02,-.46,1.25,2.04,.041);
    for(const side of [-1,1]) {
      box(shell,paint,side*.609,1.02,0,.032,2.04,.97);
      collider(5.62,-3.19-side*.609,.97,.032,'Empty locker side');
    }
    collider(5.16,-3.19,.041,1.25,'Empty locker back');
    box(shell,rubber,0,.033,-.033,1.17,.064,.86);
    box(shell,paint,0,.082,0,1.24,.040,.97);
    cushion(shell,paint,0,2.04,0,1.27,.056,.99,.013);
    // The rolled steel skin is physically cut away between the blades at eye level.
    const leaf=group(shell,'Ajar louvered locker door',.602,0,.477,1.10);
    box(leaf,paint,-.592,.624,0,1.184,1.18,.031);
    box(leaf,paint,-.592,1.901,0,1.184,.243,.031);
    for(const x of [-1.15,-.034]) box(leaf,paint,x,1.498,0,.068,.57,.031);
    for(let i=0; i<12; i++) {
      box(leaf,paint,-1.07+i*.088,1.498,0,.041,.567,.034).rotation.y=-.50;
    }
    rod(leaf,brass,[-1.09,.83,.052],[-1.09,.98,.052],.014);
    sign(leaf,'B / 12','备用','PERSONNEL',-.58,1.05,.019,0,.31);

    const manila=matte(0xb39058,.95), lining=matte(0xc3a673,.94);
    const form=new THREE.MeshStandardMaterial({roughness:.92,side:THREE.DoubleSide,map:painted(256,320,g=>{
      g.fillStyle='#cfcbab'; g.fillRect(0,0,256,320);
      g.fillStyle='#575c50'; g.font='bold 16px serif'; g.fillText('档案移交清单',18,35);
      g.fillRect(18,46,216,2); g.font='11px monospace'; g.fillText('SUB-07   2001 / 11',18,65);
      for(let i=0;i<12;i++) g.fillRect(19,85+i*16,214,1);
      for(const x of [19,52,168,232]) g.fillRect(x,85,1,177);
    })});
    for(const [x,z,a] of [[6.23,-5.95,-.48],[8.94,-5.86,.32]]) {
      const folder=group(room,'Fallen accession folder',x,.006,z,a);
      stampDecal(floorStamps,room,x,.0025,z,.52,.38,-halfPi,a);
      stampDecal(floorStamps,room,x+.13,.0025,z+.09,.53,.39,-halfPi,a-.2);
      box(folder,manila,0,0,0,.35,.005,.27);
      box(folder,manila,-.092,0,-.143,.14,.005,.036);
      box(folder,lining,-.139,.011,.043,.33,.005,.27).rotation.z=-.045;
      for(let i=0; i<3; i++) {
        const page=plane(folder,form,.077+i*.083,.024-i*.006,.037+i*.052,.202,.278);
        page.rotation.set(-halfPi,-.18+i*.35,0,'YXZ');
      }
    }
    const desk=bench(room,'Archive worktable',7.95,-7.87,3.00,1.12,.88,wood);
    const board=group(room,'Wall-mounted tape index',7.86,1.94,-8.871);
    cushion(board,wood,0,0,0,1.02,.67,.036,.008);
    const index=painted(640,384,g=>{
      g.fillStyle='#b8ae8c'; g.fillRect(0,0,640,384);
      g.fillStyle='#776647'; g.fillRect(12,0,5,384);
      g.fillStyle='#38382d'; g.font='bold 29px serif'; g.fillText('监听带索引　/　夜班交接',35,58);
      g.font='17px monospace'; g.fillText('ARC-05    2001 — 2004',35,87);
      const rows=['卷号　　　　机位　　　　　　时段','01-1114　　 隔离观察窗　　　23:00–24:00',
        '02-0316　　 柴油泵房　　　　01:00–02:00','04-0911　　 北阁监看　　　　22:00–23:00'];
      g.font='21px sans-serif';
      rows.forEach((row,i)=>{g.fillStyle='#777361';g.fillRect(32,114+i*48,574,1);
        g.fillStyle='#32362d';g.fillText(row,36,147+i*48,559);});
      const age=seededRandom(5114);
      for(let i=0;i<100;i++) {
        g.fillStyle='#684b2b20';g.fillRect(age()*640,344+age()*40,1+age()*12,1+age()*4);
      }
      g.strokeStyle='#914f356e';g.lineWidth=2;g.strokeRect(497,309,99,39);
      g.fillStyle='#814a37';g.font='19px serif';g.fillText('已　核',513,335);
    });
    print(board,index,0,0,.021,.984,.627);
    cushion(board,steel,0,.297,.028,.22,.039,.021,.005);
    for(const x of [-.47,.47]) rod(board,steel,[x,.279,.017],[x,.279,.028],.012);
    box(desk,olive,.25,.515,.075,1.1,.034,.62);
    const tape=item(desk,'TAPE-WANG',.415,.553,.358,-.53,-.11);
    // The tape leans on a torn strip under the front lip, its label facing the aisle.
    box(desk,fabric,.418,.562,.318,.119,.037,.008).rotation.z=.14;
    tape.scale.setScalar(1.12);
    item(desk,'DOC-EXP-LOG',.89,.905,.213,-halfPi,-.11);
    for (const [x,z,yaw] of [[.04,-.10,-.17],[.12,-.04,.12]]) {
      const slip=plane(desk,form,x,.882+(z+.10)*.024,z,.19,.25);
      slip.rotation.set(-halfPi,yaw,0,'YXZ');
    }
    const deck=register(group(desk,'Cassette transport',-.66,.882,.016),
      {id:'tape_deck',kind:'tape_deck',roomId:'ARC-05',label:'磁带放音分析机',requiresZone:'ZONE_DORM_ARC'});
    box(deck,rubber,0,.033,0,1.05,.066,.55);
    box(deck,olive,0,.33,-.02,1.11,.56,.42);
    const fascia=group(deck,'Transport fascia',0,.334,.202); fascia.rotation.x=-.14;
    box(fascia,alloy,0,0,0,1.067,.519,.04);
    box(fascia,black,-.125,.028,.031,.62,.285,.022);
    const reelFace=new THREE.Shape().absarc(0,0,.114,0,tau,false);
    for (let i=0;i<3;i++) {
      const a=i*tau/3;
      reelFace.holes.push(new THREE.Path().absarc(.067*Math.cos(a),.067*Math.sin(a),.028,0,tau,true));
    }
    const flange=new THREE.ExtrudeGeometry(reelFace,{depth:.009,curveSegments:20,
      bevelEnabled:true,bevelThickness:.0015,bevelSize:.0015,bevelSegments:1});
    for(const [i,x] of [-.282,.033].entries()) {
      const hub=group(fascia,'Cassette reel',x,.035,.053);
      hub.rotation.z=i*.72;
      rod(hub,steel,[0,0,-.007],[0,0,.002],.114);
      rod(hub,leather,[0,0,.002],[0,0,.034],i ? .070 : .099);
      mesh(hub,flange,alloy,0,0,.035).name='Perforated reel flange';
      ring(hub,steel,0,0,.047,.034,.004);
      rod(hub,alloy,[0,0,.043],[0,0,.060],.021).name='Spindle retaining bolt';
      box(hub,black,0,0,.061,.026,.003,.002).rotation.z=.39;
    }
    gauge(fascia,.327,.092,.032,.075,'VU');
    const ledX=.328, ledY=-.064;
    rod(fascia,matte(0x15181a,.90,.18),[ledX,ledY,.019],[ledX,ledY,.036],.058).name='Transport indicator bezel';
    // Keep the dyed signal glass saturated in the white torch hotspot.
    const deckPower=new THREE.MeshPhysicalMaterial({roughness:.43,specularIntensity:.10,toneMapped:false});
    deckPower.name='Transport power LED';
    oval(fascia,deckPower,ledX,ledY,.037,.030,.030,.017).name='Transport indicator lens';
    const deckHalo=matte(0x252927,.68); deckHalo.toneMapped=false;
    ring(fascia,deckHalo,ledX,ledY,.038,.038,.0048).name='Transport indicator halo';
    for(let i=0;i<6;i++) box(fascia,i===1?enamel:rubber,-.39+i*.133,-.167,.058,.099,.047,.056);
    const lamp=group(desk,'Archive desk lamp',.66,.88,.35);
    rod(lamp,olive,[0,0,0],[0,.037,0],.124);
    cable(lamp,brass,[[0,.032,0],[.015,.27,0],[.014,.46,.03],[-.05,.54,.12],[-.11,.53,.15]],.014);
    const shade=group(lamp,'Green banker shade',-.11,.46,.15,-.32);
    const greenGlass=matte(0x34563b,.40,.12);
    greenGlass.emissive.setHex(0x3c6237);
    const arch=new THREE.CylinderGeometry(.098,.098,.35,32,1,false,0,Math.PI).rotateZ(halfPi);
    mesh(shade,arch,greenGlass);
    const liner=matte(0xbbb59c,.83);
    liner.side=THREE.BackSide;
    const reflector=new THREE.CylinderGeometry(.094,.094,.343,32,1,true,0,Math.PI).rotateZ(halfPi);
    mesh(shade,reflector,liner);
    for(const x of [-.177,.177]) oval(shade,brass,x,.033,0,.011,.015,.015);
    const bulb=matte(0xcaaf84,.70); bulb.emissive.setHex(0xffcc87);
    oval(shade,bulb,0,.009,0,.093,.021,.021).name='Archive lamp bulb';
    const taskLight=spot(lamp,'Archive task light',new THREE.SpotLight(0xffc180,0,2.75,1.24,.76,2),
      [-.11,.431,.17],[-.36,.035,-.01]);
    taskLight.castShadow=true;
    taskLight.shadow.mapSize.set(256,256); taskLight.shadow.camera.near=.045;
    taskLight.shadow.bias=-.00028; taskLight.shadow.normalBias=.005;
    taskLight.shadow.autoUpdate=false; taskLight.shadow.needsUpdate=true;
    const cabinet=wardrobe(room,'archive_cabinet','ARC-05','带锁监控物证柜',11.51,-7.15,-halfPi,1.28,1.95,.63);
    item(cabinet.casing,'DOC-PHOTO',.11,.959,.152,-.81,.065,false);
    box(cabinet.casing,leather,.11,.928,.096,.12,.068,.042);
    return {cabinet,power(benchOn:boolean, deckOn:boolean) {
      // The task lamp shares the watch circuit. The transport has its own breaker.
      taskLight.intensity=benchOn?3.2:0; bulb.emissiveIntensity=benchOn?1.84:0;
      greenGlass.emissiveIntensity=benchOn ? .32 : 0;
      deckPower.emissive.setHex(deckOn?0x18c373:0xf39b32);
      deckPower.color.copy(deckPower.emissive).multiplyScalar(.10);
      deckPower.emissiveIntensity=deckOn ? 1.55 : benchOn ? 1.25 : 0;
      deckHalo.emissive.copy(deckPower.emissive); deckHalo.emissiveIntensity=.42*deckPower.emissiveIntensity;
    }};
  }

  function buildShenViewport(room:Parent) {
    const port=group(room,'Barred inspection viewport',15.50,1.585,-5.825,-halfPi);
    // Local -Z runs east into the chamber. Only the short lip belongs to the grille.
    const lining=new THREE.MeshPhysicalMaterial({color:0x080a09,roughness:.99,metalness:0,
      specularIntensity:0,envMapIntensity:0});
    const cavity=group(port,'Charcoal-lined inspection chamber');
    box(cavity,lining,0,-.32,-2.65,1.64,2.76,.08).name='Inspection chamber back wall';
    for(const x of [-.80,.80]) box(cavity,lining,x,-.32,-1.36,.06,2.76,2.62);
    for(const y of [-1.68,1.04]) box(cavity,lining,0,y,-1.36,1.64,.06,2.62);
    cavity.traverse(part=>{part.receiveShadow=false;});
    const collar=matte(0x302d26,.96,.16);
    softenTorchHighlight(collar,.18);
    for(const x of [-.454,.454]) box(port,collar,x,0,0,.039,.455,.22);
    for(const y of [-.220,.220]) box(port,collar,0,y,0,.935,.033,.22);
    const bars=group(port,'Welded grille');
    const recess=-.07;
    bars.position.z=recess;
    const oiledIron=new THREE.MeshPhysicalMaterial({color:0x1d201d,roughness:.96,metalness:.12,specularIntensity:.08});
    softenTorchHighlight(oiledIron,.17);
    for(let i=0;i<6;i++) rod(bars,oiledIron,[-.36+i*.144,-.212,.089],[-.36+i*.144,.212,.089],.0205);
    const figure=group(port,'Occupant of the maintenance recess');
    figure.position.z=recess;
    const shen=buildHuman('Shen Lan behind the grille',true,figure,'grille');
    shen.actor.visible=true;shen.actor.scale.set(.92,.99,.95);
    // Her sightline falls between the two middle bars when approached head-on.
    shen.actor.position.set(.012,-1.51,-.415);
    for(const arm of shen.arms) arm.hand.visible=false;
    const reachBar=armReach(shen,1), reachSlot=armReach(shen,0);
    const palmGrain=painted(256,256,g=>{
      g.fillStyle='#948070'; g.fillRect(0,0,256,256);
      g.globalAlpha=.66; g.drawImage(hideMap.image,0,0,256,256);
    });
    const skin=new THREE.MeshPhysicalMaterial({color:0x51473f,map:palmGrain,roughness:.95,specularIntensity:.06});
    const nails=matte(0x50443e,.94);
    softenTorchHighlight(skin,.26);
    softenTorchHighlight(nails,.21);
    softenTorchHighlight(shen.finishes[0],.36);
    const hand=group(figure,'Right hand on the grille',.216,-.054,.089);
    const palm=oval(hand,skin,-.032,-.008,-.061,.040,.053,.022);
    palm.name='Gripping palm'; palm.rotation.z=-.21;
    const fingerJoints:THREE.Group[]=[];
    for(let i=0;i<4;i++) {
      const y=.022-i*.016, r=.0068-i*.00045;
      const joint=group(hand,'Proximal finger joint',-.017,y,-.0315);
      const knuckle=group(joint,'Middle finger joint',.039,0,.0015);
      const tip=group(knuckle,'Distal finger joint',.0095,-.0015,.024);
      cable(joint,skin,[[-.007,0,-.020],[0,0,0],[.018,.0008,.0003],[.039,0,.0015]],r);
      oval(knuckle,skin,0,0,0,r,r*.91,r);
      cable(knuckle,skin,[[0,0,0],[.006,-.0006,.008],[.0095,-.0015,.024]],r*.95);
      oval(tip,skin,0,0,0,r*.94,r*.84,r*.94);
      const endX=-.017+.002*Math.abs(i-1), endZ=.033-i*.001;
      cable(tip,skin,[[0,0,0],[0,-.001,.014],[-.005,-.002,.025],[endX,-.003,endZ]],r*.86);
      oval(tip,skin,endX,-.003,endZ,r*1.16,r*.78,r*.86).rotation.y=.48;
      oval(tip,nails,endX+.001,-.003,endZ+.0035,r*.98,r*.59,.0013).rotation.y=.48;
      fingerJoints.push(knuckle,tip);
    }
    const thumbTip:XYZ=[-.032,.021,.021];
    cable(hand,skin,[[-.051,-.040,-.068],[-.049,-.013,-.047],[-.037,.008,.006],thumbTip],.0103);
    oval(hand,skin,...thumbTip,.0103,.0103,.0103);
    const cuff=group(hand,'Mended work-jacket cuff',-.049,-.031,-.110);
    const sleeve=cushion(cuff,shen.finishes[0],0,0,0,.096,.082,.086,.020);sleeve.rotation.z=-.22;
    const horn=new THREE.MeshPhysicalMaterial({color:0x282722,roughness:.98,specularIntensity:0});
    softenTorchHighlight(horn,.052);
    oval(cuff,horn,-.025,.010,.041,.010,.010,.003).name='Dark cuff button';
    oval(cuff,black,.013,.019,.043,.009,.007,.0018);
    cable(cuff,fabric,[[.009,.018,.045],[.016,.022,.052],[.022,.012,.047],[.019,.003,.050]],.0016);
    const tray=group(port,'Transfer slot sill',-.288,-.193,.005+recess);
    box(tray,alloy,0,-.004,0,.123,.011,.25);
    const cassette=group(tray,'Cassette case with a paper spine',0,.013,-.34);
    box(cassette,rubber,0,0,0,.099,.016,.073);
    box(cassette,ivory,0,.001,.037,.097,.009,.002);
    box(cassette,leather,-.034,.009,.020,.023,.002,.022);
    const passingHand=group(figure,'Left hand under the cassette',-.29,-.163,-.44);
    oval(passingHand,skin,0,0,-.018,.033,.018,.052);
    for(let i=0;i<4;i++) oval(passingHand,skin,-.022+i*.014,-.005,.027,.0065,.008,.027-i*.002);
    const complexion=new Set<THREE.MeshPhysicalMaterial>(), eyeFinishes=new Set<THREE.MeshStandardMaterial>();
    shen.head.traverse(node=>{
      if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
      if (node.parent?.name === 'Recessed eye') eyeFinishes.add(node.material);
      else if (node.material instanceof THREE.MeshPhysicalMaterial && node.material.name !== 'Shen hair') complexion.add(node.material);
    });
    for (const material of complexion) {
      material.color.multiplyScalar(.67);
      material.roughness = .96;
      material.specularIntensity = .08;
      softenTorchHighlight(material, .30);
    }
    for (const material of eyeFinishes) softenTorchHighlight(material, .095);
    for(const part of [shen.head,hand,passingHand]) part.traverse(node=>{node.castShadow=node.receiveShadow=false;});
    // The whole cone points deeper into the recess, including its outermost ray.
    const rim=spot(port,'Grille side light',new THREE.SpotLight(0x91a8ad,.28,.98,.31,.78,2),
      [-.35,.29,-.108],[.018,.062,-.294]);
    const cool=new THREE.Color(0x91a8ad),warm=new THREE.Color(0xd2ac77);
    const wrist=new THREE.Vector3();
    let state:ShenViewportState={activeDialogueId:null,bulkheadChoice:'none',shenTrust:0};
    let mode=shenReaction(state),age=0,breathClock=0,settled=false;
    let handBack=0,grip=.79;
    function update(player:THREE.Vector3,dt:number) {
      const reaction=shenReaction(state);
      // Give the silent withdrawal time to finish if the player puts the handset down early.
      const holding=mode==='confronted' && age<2.75 && state.bulkheadChoice==='none' && !settled;
      if(reaction!==mode && !holding) {mode=reaction;age=0;}
      age=settled?8:age+dt;breathClock+=dt;
      const pose=sampleShenViewport(state,player,age,breathClock,mode);
      // On returning to the bar, keep the fingers extended until the wrist
      // has cleared the steel. This also handles interrupting a confrontation.
      const returning=!settled && pose.handBack<handBack;
      handBack=returning?damp(handBack,pose.handBack,4.8,dt):pose.handBack;
      const desiredGrip=returning?pose.grip*(1-smoothstep(handBack,.0001,.003)):pose.grip;
      grip=settled || desiredGrip<grip?desiredGrip:damp(grip,desiredGrip,12,dt);
      const damping=settled?1:1-Math.exp(-dt*9);
      settled=false;
      shen.actor.position.z=THREE.MathUtils.lerp(shen.actor.position.z,pose.bodyZ,damping);
      shen.body.position.y=pose.breath;
      if(mode!=='confronted') {
        shen.head.rotation.set(damp(shen.head.rotation.x,.035+pose.pitch+pose.nod,7,dt),
          damp(shen.head.rotation.y,pose.yaw,6,dt),-.034+.055*pose.withdraw,'YXZ');
      }
      bars.position.z=recess+pose.rattle;
      const squeeze=1-.11*grip;
      hand.scale.set(squeeze,1,squeeze);
      hand.position.set(.216,-.054+.082*pose.raise-.105*Math.max(pose.withdraw,handBack),.089+pose.rattle-.51*handBack);
      for(const [i,joint] of fingerJoints.entries()) joint.rotation.y=(1-grip)*(i%2?1.10:1.48);
      reachBar(hand.localToWorld(wrist.set(-.049,-.031,-.124)));
      cassette.visible=mode==='release';cassette.position.z=-.34+.487*pose.cassette;
      const leave=mode==='release'?smoothstep(age,2.45,3.42):1;
      passingHand.position.set(-.288,-.167-.16*leave,cassette.position.z-.097-.25*leave-.32*pose.withdraw);
      reachSlot(passingHand.localToWorld(wrist.set(0,-.012,-.053)));
      rim.color.lerpColors(cool,warm,pose.relief);
      rim.intensity=(.34+.85*pose.near+.24*pose.relief)*(1-.93*pose.withdraw);
    }
    return {update,set(value:ShenViewportState){state=value;},restore(){settled=true;},
      setPresent(present:boolean){figure.visible=present;},
      reset(){age=breathClock=handBack=0;grip=.79;mode='idle';settled=false;shen.head.rotation.set(.035,0,-.034);
        shen.actor.position.z=-.415;bars.position.z=recess;cassette.visible=false;}};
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

    const viewport=buildShenViewport(room);
    const phone=register(group(room,'Wall handset',15.33,1.42,-4.83,-halfPi),
      {id:'intercom_shen',kind:'intercom_shen',label:'暗道内线听筒（沈岚）',roomId:'DUCT-07'});
    const slate = alloy.clone();
    slate.color.setHex(0x53616a); slate.roughness = .82; slate.metalness = .38;
    const receiver = matte(0x364047, .88, .16);
    box(phone,slate,0,0,0,.41,.59,.14); bolts(phone,.33,.50,.073);
    cable(phone,receiver,[[-.118,.135,.089],[-.072,.18,.161],[.01,.139,.183],[.09,-.064,.183],[.076,-.15,.161]],.034);
    oval(phone,receiver,-.087,.153,.12,.069,.058,.057);oval(phone,receiver,.074,-.135,.136,.065,.060,.055);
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
      const bar=group(controls,'Interlock retaining bolt',x,-.23,.34);
      rod(bar,alloy,[-.12,0,0],[.12,0,0],.022);
      for(const dx of [-.13,.13]) box(controls,steel,x+dx,-.23,.217,.056,.075,.25);
      return {needle,lever,bar,x,travel:0};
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
      if (side === -1) {
        const release=group(skin,'Inside emergency release',.35,1.09,.08);
        const lever=toggle(release,0,0,0,.86,brass);
        const gripBand=matte(0xa4ae96,.74,.12);
        gripBand.emissive.setHex(0x92ad91); gripBand.emissiveIntensity=.085;
        rod(lever,gripBand,[-.055,.045,.17],[.055,.045,.17],.0297).name='Release grip band';
        const pilot=indicator(release,0,.104,.022,0x84c995,.018);
        pilot.name='Battery release indicator'; pilot.emissiveIntensity=1.15;
        spot(release,'Release indicator spill',new THREE.SpotLight(0x94cca0,.036,.38,1.04,.77,2),
          [0,.104,.052],[.012,-.039,0]);
        const legend=sign(skin,'EXIT','室内机械解锁','EMERGENCY RELEASE',.08,1.35,.09,0,.57);
        legend.emissiveMap=legend.map; legend.emissive.setHex(0xafc7a5); legend.emissiveIntensity=.075;
      }
    }
    // The motor housing can still be targeted after the plate enters its pocket.
    box(door,steel,0,2.43,.079,1.47,.17,.18);
    const lamp=indicator(door,.59,2.43,.18,0xdb7444);
    const stop=collider(5,-10,.17,1.60,'door_iso');
    let position=0, released=false;
    function releaseFromInside(x: number, z: number) {
      if (!(x < 5 && z < -4)) return false;
      released = true;
      return true;
    }
    // An occupant straddling the sill must clear the leaf plus their 35 cm radius.
    function inSill(x: number, z: number) {
      return Math.abs(x - 5) < .085 + .35 && Math.abs(z + 10) <= .8;
    }
    function updateDoor(powered:boolean,dt:number,player?: XYZ) {
      const atSill = player && inSill(player[0], player[2]);
      if (powered || (player && player[0] >= 5 && !atSill)) released = false;
      const clearingSill = position > 0 && atSill;
      const open = powered || released || clearingSill;
      position=clamp(position+(open?1:-1)*1.35*dt,0,1);
      const distance=1.70*smoothstep(position,0,1);
      leaf.position.x=-distance;
      stop.minZ=open ? Math.min(-9.2,-10.8+distance) : -10.8; stop.maxZ=-9.2;
      stop.active=!open || distance<1.60;
      leaf.visible=distance<1.67;
      lamp.emissive.setHex(powered?0x72c68e:0xc76637); lamp.emissiveIntensity=1.1;
    }
    function restoreDoor(powered: boolean, pos?: XYZ) {
      released = !!pos && !powered && ((pos[0] < 5 && pos[2] < -4) || inSill(pos[0], pos[2]));
      updateDoor(powered, 1);
    }
    return {stash,locks,updateDoor,releaseFromInside,restoreDoor,viewport};
  }

  function buildIsolation() {
    const room=group(root,'ISO-06 · 感官剥夺隔离室');
    const foam=createAcousticFoamPBR(); foam.color.setHex(0xb5c0c4); foam.roughness=.86;
    // Diffuse ceiling bounce on the four wedge faces. The bases share a dark,
    // occluded seam while the upward-facing facet (second UV quarter) sees the lintel.
    foam.flatShading=true;
    foam.lightMap=painted(32,16,g=>{
      for (const [i,tip] of ['#acbcc2','#dee5e6','#9baab0','#75828a'].entries()) {
        const bounce=g.createLinearGradient(0,0,0,16);
        bounce.addColorStop(0,tip); bounce.addColorStop(1,'#657379');
        g.fillStyle=bounce; g.fillRect(i*8,0,8,16);
      }
    });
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
    // Skim the window cheeks and adjoining side walls from the ceiling returns.
    const slot=matte(0x8e9b9c,.83); slot.emissive.setHex(0xb2c3c7);
    const wallLights=[-1,1].map(side=>{
      const unit=group(room,'Recessed wall washer',side*3.28,3.55,-5.06);
      box(unit,steel,0,0,0,.31,.10,.15);
      box(unit,slot,0,-.052,0,.21,.012,.047);
      return spot(unit,'Window flank grazing light',new THREE.SpotLight(0xb6c8ce,0,4.9,.94,.67,2),
        [0,-.067,0],[side*1.36,-1.69,.32]);
    });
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
    const tally=group(room,'Tally scratches beside release',4.744,1.38,-8.67,-halfPi);
    const scuffed=steel.clone(); scuffed.color.setHex(0x8b9189); scuffed.metalness=.38;
    box(tally,scuffed,0,0,-.072,.56,.31,.165);
    const cuts=painted(320,176,g=>{
      const r=seededRandom(601);
      for(let set=0;set<3;set++) for(let mark=0;mark<5;mark++) {
        const x=16+set*99+mark%4*17+r()*6,y=32+r()*23;
        const dx=mark===4?61:3-r()*9,dy=mark===4?-30:52+r()*34;
        const startY=mark===4?y+57:y;
        for (const [offset,color,width] of [[0,'#312d29',4.0],[2.1,'#cfc4a8',2.8]] as const) {
          g.beginPath();g.moveTo(x+offset,startY);
          g.lineTo(x+offset+dx*.43-2,startY+dy*.42);g.lineTo(x+offset+dx,startY+dy);
          g.strokeStyle=color;g.lineWidth=width*(mark===4?1.14:1);g.stroke();
        }
      }
    });
    plane(tally,new THREE.MeshStandardMaterial({map:cuts,transparent:true,depthWrite:false,roughness:.72}),
      0,0,.012,.548,.30).name='Incised tally strokes';
    const pilot=group(room,'Inside release pilot',4.72,1.95,-8.41,-halfPi);
    box(pilot,steel,0,0,-.066,.21,.10,.213);
    const frosted=matte(0xa4ada1,.90);frosted.emissive.setHex(0xb8c9b0);
    box(pilot,frosted,0,-.035,.050,.151,.036,.026);
    const grazing=spot(pilot,'Inside release grazing light',new THREE.SpotLight(0xb8cab6,0,3.1,.92,.62,2),
      [-.02,-.064,.15],[-.70,-.88,-.15]);
    const chair=grounded(room,'Bolted restraint chair',.02,-7.51,.19,1.18,1.29);
    const putty=steel.clone();
    putty.name='Chipped putty enamel'; putty.color.setHex(0x98948b);
    putty.roughness=.79; putty.metalness=.14;
    softenTorchHighlight(putty,.48);
    const padHide=leather.clone(); padHide.roughness=.89; softenTorchHighlight(padHide,.19);
    const harness=leather.clone(); harness.color.setHex(0x604537); harness.roughness=.86;
    softenTorchHighlight(harness,.095);
    const buckleSteel=alloy.clone(); buckleSteel.color.setHex(0x96968b); buckleSteel.roughness=.79;
    softenTorchHighlight(buckleSteel,.57);
    box(chair,steel,0,.034,0,1.18,.071,1.29);
    for(const x of [-.48,.48]) for(const z of [-.52,.52]) {
      rod(chair,alloy,[x,.069,z],[x,.093,z],.052);
      mesh(chair,new THREE.CylinderGeometry(.029,.031,.025,6),steel,x,.10,z);
    }
    for(const x of [-.29,.29]) for(const z of [-.28,.28]) {
      rod(chair,steel,[x*1.19,.073,z*1.19],[x,.66,z],.046);
      box(chair,alloy,x*1.16,.105,z*1.16,.14,.055,.14);
    }
    cushion(chair,putty,0,.626,.01,.74,.115,.71,.015);
    const pad=cushion(chair,padHide,0,.713,.028,.666,.112,.62,.043);pad.rotation.x=-.055;
    cable(chair,leather,[[-.306,.717,-.20],[-.316,.713,.22],[-.289,.710,.313],
      [0,.709,.332],[.29,.71,.313],[.316,.714,.22],[.306,.717,-.20]],.006);
    const back=group(chair,'Restraining backrest',0,.66,-.278); back.rotation.x=-.105;
    for(const x of [-.295,.295]) rod(back,buckleSteel,[x,-.16,0],[x,1.01,0],.033);
    cushion(back,putty,0,.53,0,.63,.96,.093,.014).name='Enamel back shell';
    cushion(back,padHide,0,.52,.068,.614,.915,.107,.042);
    for (const side of [-1,1]) for (const y of [.10,.95])
      rod(back,buckleSteel,[side*.273,y,-.047],[side*.273,y,-.053],.013);
    for(const side of [-1,1]) {
      cable(back,padHide,[[side*.277,.102,.108],[side*.290,.19,.115],
        [side*.290,.826,.115],[side*.270,.94,.105]],.0055);
      rod(back,buckleSteel,[side*.086,.91,.032],[side*.086,1.067,.032],.015);
    }
    cushion(back,padHide,0,1.062,.052,.354,.196,.125,.056);
    for(const y of [.32,.72]) {
      const strap=group(back,'Chest restraint strap',0,y,0);
      cushion(strap,harness,0,0,.135,.643,.078,.020,.007);
      // Both ends wrap around the shell and are riveted on the reverse.
      cushion(strap,harness,0,0,-.054,.638,.078,.015,.005);
      for(const side of [-1,1]) {
        box(strap,harness,side*.316,0,.043,.015,.078,.201);
        oval(strap,buckleSteel,side*.257,0,-.064,.008,.008,.003);
        rod(strap,buckleSteel,[.174,side*.043,.155],[.269,side*.043,.155],.006);
        rod(strap,buckleSteel,[.221+side*.047,-.042,.155],[.221+side*.047,.042,.155],.006);
      }
      rod(back,buckleSteel,[.210,y,.161],[.266,y,.161],.004);
      for(const x of [-.25,-.20,-.15]) oval(back,black,x,y,.147,.006,.004,.002);
    }
    for(const side of [-1,1]) {
      const x=side*.424;
      rod(chair,steel,[side*.32,.36,.18],[x,.98,.14],.032);
      cushion(chair,putty,x,.985,.046,.152,.057,.573,.013).name='Riveted armrest';
      cushion(chair,padHide,x,1.014,.046,.134,.052,.51,.018);
      for(const z of [-.19,.28]) oval(chair,buckleSteel,x,1.040,z,.012,.004,.012);
      for(const z of [.165,-.066]) {
        const cuff=group(chair,'Bloodstained leather wrist cuff',x,1.039,z);
        const band=mesh(cuff,new THREE.CylinderGeometry(.074,.074,.065,24,1,true),harness,0,.030,0);
        band.rotation.x=halfPi;band.scale.z=.73;
        const clasp=group(cuff,'Wrist buckle',side*.058,.061,0);
        clasp.rotation.z=-side*.41;
        for(const edge of [-1,1]) {
          rod(clasp,buckleSteel,[edge*.016,0,-.038],[edge*.016,0,.038],.004);
          rod(clasp,buckleSteel,[-.016,0,edge*.037],[.016,0,edge*.037],.004);
        }
        rod(clasp,buckleSteel,[-.016,.002,0],[.018,.003,.002],.0028);
      }
      rod(chair,alloy,[side*.27,.55,.29],[side*.25,.21,.51],.026);
    }
    box(chair,steel,0,.194,.45,.63,.044,.23);
    const scratch=item(chair,'DOC-SCRATCH',-.064,.395,.339,-.21,0);
    box(chair,steel,-.064,.386,.321,.284,.185,.024).rotation.x=scratch.rotation.x;
    item(chair,'ITEM-WHEEL-MAIN',.228,.101,-.516,-halfPi,.15);
    collider(.02,-7.51,1.21,1.32,'Restraint chair base');
    return {releaseLight(blackout:boolean) {
      grazing.intensity=blackout ? 1.6 : 3.65; frosted.emissiveIntensity=blackout ? .39 : .88;
      for (const light of wallLights) light.intensity=blackout ? 2.3 : 7.2;
      slot.emissiveIntensity=blackout ? .16 : .42;
      foam.lightMapIntensity=blackout ? 6.8 : 10;
    }};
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
  function dressShenHead(head:Parent, recessed:boolean) {
    const pores=painted(160,160,g=>{
      const r=seededRandom(4097),img=g.createImageData(160,160);
      for(let i=0;i<img.data.length;i+=4) {
        const s=(r()+r()-1)*10;
        img.data[i]=193+s;img.data[i+1]=185+s;img.data[i+2]=175+s;img.data[i+3]=255;
      }
      g.putImageData(img,0,0);
    });
    const skin=new THREE.MeshPhysicalMaterial({color:0x786b60,map:pores,bumpMap:pores,bumpScale:.00012,
      roughness:.92,specularIntensity:.16});
    const lip=matte(0x54413a,.93), crease=matte(recessed?0x493c34:0x392e29,.96);
    const hair=new THREE.MeshPhysicalMaterial({name:'Shen hair',color:0x111214,roughness:.98,metalness:0,specularIntensity:0});
    softenTorchHighlight(hair,.024);
    const strands=painted(192,192,g=>{
      const random=seededRandom(714);
      g.fillStyle='#988f82';g.fillRect(0,0,192,192);
      for(let i=0;i<310;i++) {
        const x=random()*216-12;
        g.beginPath();g.moveTo(x,0);g.quadraticCurveTo(x-10,106,x+4,192);
        g.strokeStyle=i%4?'#39332d65':'#c8beb35c';g.lineWidth=.4+random();g.stroke();
      }
    });
    hair.map=hair.bumpMap=strands;hair.bumpScale=.00026;
    const eyeMap=painted(128,48,g=>{
      g.fillStyle='#938779';
      if (recessed) {
        const sclera=g.createLinearGradient(0,0,128,0);
        sclera.addColorStop(0,'#6c5e55'); sclera.addColorStop(.27,'#877e73');
        sclera.addColorStop(.73,'#877e73'); sclera.addColorStop(1,'#716258');
        g.fillStyle=sclera;
      }
      g.fillRect(0,0,128,48);
      const iris=g.createRadialGradient(64,23,0,64,23,20);
      iris.addColorStop(0,'#171614');iris.addColorStop(.39,'#201d19');
      iris.addColorStop(.47,'#544639');iris.addColorStop(.83,'#483b30');iris.addColorStop(1,'#302e27');
      g.fillStyle=iris;g.beginPath();g.arc(64,23,20,0,tau);g.fill();
      const lid=g.createLinearGradient(0,0,0,48);
      lid.addColorStop(0,'#271d16af');lid.addColorStop(.48,'#32292118');lid.addColorStop(1,'#614d411a');
      g.fillStyle=lid;g.fillRect(0,0,128,48);
    });
    const cornea=new THREE.MeshPhysicalMaterial({map:eyeMap,color:0xb1a9a0,roughness:recessed ? .55 : .49,
      specularIntensity:recessed ? .22 : .28,clearcoat:.11,clearcoatRoughness:.42});
    const gauss=(u:number,v:number)=>Math.exp(-u*u-v*v);
    const widthAt=(y:number)=>.063+.029*smoothstep(y,-.082,.013)+.007*smoothstep(y,.093,.17);
    const mouthY=(x:number)=>-.028-.0032*(x/.024)**2-.0011*gauss(x/.006,0)+.0011*Math.sin(x*88);
    function depth(x:number,y:number,nz:number) {
      const ax=Math.abs(x), jaw=smoothstep(y,-.088,.009), crown=smoothstep(y,.093,.17);
      const surface=.010+.031*(1-jaw)-.014*crown+nz*(.079+.009*jaw+.008*crown);
      const fold=mouthY(x), lipMask=Math.exp(-((x/.023)**4));
      // The bridge, alae, philtrum and lips share the cheek surface all the way to the chin.
      const relief=.013*gauss((ax-.034)/.028,(y-.082)/.012)-.021*gauss((ax-.034)/.024,(y-.061)/.014)
        +.015*gauss((ax-.052)/.029,(y-.027)/.023)-.007*gauss((ax-.064)/.022,(y+.009)/.023)
        +.022*gauss(x/.014,(y-.047)/.039)+.030*gauss(x/.0165,(y-.013)/.014)
        +.013*gauss((ax-.013)/.009,(y-.007)/.008)-.004*gauss(x/.004,(y+.011)/.01)
        +.012*gauss(x/.033,(y+.026)/.024)+.006*gauss(x/.029,(y+.069)/.015)
        +lipMask*(.004*gauss(0,(y-fold-.0038)/.0041)+.0048*gauss(0,(y-fold+.0048)/.0045));
      return surface+Math.max(0,nz)*relief;
    }
    function faceZ(x:number,y:number) {
      return depth(x,y,Math.sqrt(Math.max(0,1-(x/widthAt(y))**2-((y-.049)/.141)**2)));
    }
    const skull=new THREE.SphereGeometry(1,112,96), vertices=skull.attributes.position;
    const colors:number[]=[];
    for(let i=0;i<vertices.count;i++) {
      const nx=vertices.getX(i), ny=vertices.getY(i), nz=vertices.getZ(i);
      const y=.049+.141*ny, x=nx*widthAt(y), ax=Math.abs(x), front=Math.max(0,nz);
      vertices.setXYZ(i,x,y,depth(x,y,nz));
      const orbit=gauss((ax-.034)/.024,(y-.057)/.014);
      const brow=gauss((ax-.035)/.021,(y-.081-.004*Math.sin((ax-.021)*78))/.0035);
      const ala=gauss((ax-.012)/.0048,(y-.003)/.0036);
      const lips=Math.exp(-((x/.023)**4)-((y-mouthY(x))/.0067)**2)*front;
      const noseSide=gauss((ax-.015)/.009,(y-.036)/.028), cheekHollow=gauss((ax-.061)/.020,(y+.002)/.019);
      const side=recessed ? .48+.54*smoothstep(-x+.22*(y-.04),-.046,.052) : .67+.24*smoothstep(-x,-.07,.07);
      const recess=(recessed ? .56 : .53)*orbit + (recessed ? .28 : .13)*cheekHollow;
      const stain=side*(1-front*(recess+.63*brow+.50*ala+.10*noseSide));
      colors.push(stain*(1-.12*lips),stain*(.99-.38*lips),stain*(.97-.32*lips));
    }
    skull.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    skull.computeVertexNormals();
    const complexion=skin.clone();complexion.vertexColors=true;
    mesh(head,skull,complexion);
    mesh(head,coatGeometry([[-.135,.045,.041,-.002],[-.103,.044,.040,.003],
      [-.075,.049,.043,.006],[-.048,.053,.044,.010]],0),skin);
    for(const side of [-1,1]) {
      oval(head,skin,side*.085,.033,-.002,.014,.029,.016);
      oval(head,lip,side*.096,.035,.001,.004,.016,.009);
      const cx=side*.034, cy=.061, cz=faceZ(cx,cy), eye=group(head,'Recessed eye',cx,cy,cz);
      const sclera=new THREE.PlaneGeometry(1,1,22,8), pos=sclera.attributes.position, uv=sclera.attributes.uv;
      const upper:XYZ[]=[],lower:XYZ[]=[];
      for(let i=0;i<pos.count;i++) {
        const t=uv.getX(i)*2-1, v=uv.getY(i), aperture=1-t*t, x=t*.0165;
        const y=side*t*.0017+aperture*(v*.0094-.0041);
        const z=faceZ(cx+x,cy+y)-cz+.00065+.0038*aperture*Math.sin(v*Math.PI);
        pos.setXYZ(i,x,y,z);
        if(v===1) upper.push([x,y,z]); else if(v===0) lower.push([x,y,z]);
      }
      sclera.computeVertexNormals();mesh(eye,sclera,cornea);
      cable(eye,crease,upper,recessed ? .00074 : .00085);cable(eye,lip,lower,.00065);
    }
    const vermilion=new THREE.PlaneGeometry(1,1,32,10), mouth=vermilion.attributes.position;
    const lipTone:number[]=[];
    for(let i=0;i<mouth.count;i++) {
      const t=vermilion.attributes.uv.getX(i)*2-1,v=vermilion.attributes.uv.getY(i)*2-1;
      const x=.023*t, taper=1-t*t, upper=.0043+.0023*gauss((Math.abs(t)-.28)/.22,0);
      const y=mouthY(x)+taper*v*(v>0?upper:.0061);
      mouth.setXYZ(i,x,y,faceZ(x,y)+.00042+.0014*taper*Math.sin(Math.abs(v)*Math.PI));
      const edge=Math.abs(v)**2, seam=taper*gauss(v/.17,0);
      lipTone.push(.62+.14*edge-.28*seam,.40+.29*edge-.22*seam,.39+.26*edge-.22*seam);
    }
    vermilion.setAttribute('color',new THREE.Float32BufferAttribute(lipTone,3));
    vermilion.computeVertexNormals();mesh(head,vermilion,complexion);
    // A swept, close-to-the-skull hairline leaves the brow and both ears exposed.
    const scalp=new THREE.PlaneGeometry(1,1,80,32), pos=scalp.attributes.position,uv=scalp.attributes.uv;
    for(let i=0;i<pos.count;i++) {
      const a=tau*uv.getX(i), front=(1+Math.cos(a))*.5;
      const end=2.44-1.37*front**1.44+front*(.105*Math.sin(a*2+.5)+.031*Math.sin(9*a));
      const b=.002+uv.getY(i)*end, swept=a+.13*Math.sin(b*1.4), strand=1+.012*Math.sin(a*19+b*2.1);
      pos.setXYZ(i,.100*strand*Math.sin(swept)*Math.sin(b),.057+.142*Math.cos(b),-.007+.112*Math.cos(swept)*Math.sin(b));
    }
    scalp.computeVertexNormals();hair.side=THREE.DoubleSide;mesh(head,scalp,hair);
    oval(head,hair,.014,.002,-.106,.063,.055,.049);
    for(const s of [-1,1]) for(let i=0;i<3;i++) {
      const offset=i*.004;
      cable(head,hair,[[s*(.070+offset),.136,.056-offset],[s*.086,.092,.041-offset],
        [s*(.092-offset),.048,.029-offset],[s*(.084-offset),.015-i*.007,.024]],.0033-i*.00055);
    }
  }

  function buildHuman(name:string,patrol:boolean,parent:Parent=root,shen?:'grille'|'steps') {
    const actor=group(parent,name);
    const body=group(actor,'Body weight');
    const coat=shen ? new THREE.MeshPhysicalMaterial({color:0x303732,roughness:.96,specularIntensity:.12})
      : matte(patrol?0x343a33:0x252c29,.85);
    const folds=shen?matte(0x383e35,.92):matte(0x42483c,.88);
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
    const head=group(torso,'Bowed head',-.012,shen ? .636 : .620,.076);
    head.rotation.x=.13;
    if (shen) {
      mesh(torso,coatGeometry([[.51,.124,.10,.05],[.55,.088,.074,.058],[.572,.066,.054,.060]],.023),folds);
      for(const side of [-1,1]) {
        const lapel=cushion(torso,coat,side*.067,.520,.151,.089,.113,.019,.009);
        lapel.rotation.z=-side*.54;
        cable(torso,folds,[[side*.109,.551,.145],[side*.056,.474,.169],[side*.029,.511,.172]],.003);
      }
      dressShenHead(head,shen==='grille');
    } else {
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
    }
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
      const ankle=group(knee,'Boot at the ankle',side*.012,-.397,-.018);
      oval(ankle,boots,0,-.002,.064,.077,.055,.137);
      cushion(ankle,dark,0,-.046,.059,.150,.033,.240,.014);
      return {hip,knee,ankle};
    });
    actor.visible=false;
    return {actor,body,torso,head,arms,legs,finishes};
  }

  // Solve the actual rig's two sleeve lengths. The wrist can stay against a fixed
  // steel bar (or the recorder) while the body moves behind it.
  function armReach(person:ReturnType<typeof buildHuman>, index:number) {
    const {upper,lower,hand}=person.arms[index], side=index?1:-1;
    const upperRest=lower.position.clone().normalize(), lowerRest=hand.position.clone().normalize();
    const a=lower.position.length(), b=hand.position.length();
    const target=new THREE.Vector3(),axis=new THREE.Vector3(),elbow=new THREE.Vector3(),bend=new THREE.Vector3();
    const inverse=new THREE.Quaternion();
    return (worldPoint:THREE.Vector3)=>{
      upper.parent!.worldToLocal(target.copy(worldPoint)).sub(upper.position);
      const length=clamp(target.length(),Math.abs(a-b)+.001,a+b-.0001);
      axis.copy(target).normalize();target.copy(axis).multiplyScalar(length);
      bend.set(side*.38,-1,-.18).addScaledVector(axis,-bend.dot(axis)).normalize();
      const projection=(length*length+a*a-b*b)/(2*length);
      elbow.copy(axis).multiplyScalar(projection).addScaledVector(bend,Math.sqrt(Math.max(0,a*a-projection*projection)));
      upper.quaternion.setFromUnitVectors(upperRest,bend.copy(elbow).normalize());
      inverse.copy(upper.quaternion).invert();
      lower.quaternion.setFromUnitVectors(lowerRest,target.sub(elbow).applyQuaternion(inverse).normalize());
    };
  }

  function dustBeam(parent: Parent, angle: number, length: number, density: number,
    tint=0xffb15d, name='Amber light in dust') {
    const air=new THREE.ShaderMaterial({
      uniforms:{tint:{value:new THREE.Color(tint)}, span:{value:length},
        slope:{value:Math.tan(angle)}, density:{value:density}},
      vertexShader:`
        varying vec3 sampleEnd, eye;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.);
          sampleEnd = position;
          eye = position - mv.xyz * mat3(modelViewMatrix);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader:`
        uniform vec3 tint;
        uniform float span, slope, density;
        varying vec3 sampleEnd, eye;
        void main() {
          vec3 delta = eye - sampleEnd, ray = normalize(delta);
          float travel = min(length(delta), span * 1.22);
          if (abs(ray.z) > .001) travel = min(travel, ((ray.z > 0. ? span : 0.) - sampleEnd.z) / ray.z);
          travel = clamp(travel, 0., 2. * slope * span / max(length(ray.xy), .001));
          float scatter = 0.;
          for (int i=0; i<12; i++) {
            vec3 p = sampleEnd + ray * ((float(i) + .5) * travel / 12.);
            float radius = length(p.xy) / max(.045, slope * p.z);
            float falloff = (1. - smoothstep(.24, 1., radius)) * (1. - smoothstep(.40, 1., p.z / span));
            scatter += falloff / (1. + .09 * p.z * p.z);
          }
          gl_FragColor = vec4(tint, min(.76, density * scatter * travel / 12.));
          #include <colorspace_fragment>
        }`,
      transparent:true, blending:THREE.AdditiveBlending, depthWrite:false, side:THREE.BackSide,
    });
    const geo=new THREE.ConeGeometry(Math.tan(angle)*length,length,40);
    geo.translate(0,-length/2,0).rotateX(-halfPi);
    const cone=mesh(parent,geo,air,0,0,.11);
    cone.name=name; cone.raycast=()=>{}; cone.castShadow=cone.receiveShadow=false;
    return air.uniforms.density;
  }

  function buildLanternPass() {
    const pass=group(root,'East corridor lantern pass');
    const silhouette=group(pass,'Passing worker');
    const coat=matte(0x252a27,.98);
    mesh(silhouette,coatGeometry([[.60,.19,.14,0],[.75,.23,.16,0],[1.23,.18,.14,.02],
      [1.43,.25,.15,.05],[1.50,.11,.095,.08]],.042),coat);
    oval(silhouette,coat,0,1.59,.083,.102,.145,.106);
    for(const side of [-1,1]) {
      rod(silhouette,coat,[side*.092,.71,0],[side*.13,.075,side*.045],.077);
      rod(silhouette,coat,[side*.20,1.38,.04],[side*.25,.93,.10],.066);
    }
    const lamp=group(pass,'Distant amber lantern',-.21,.81,.18);
    // Keep the filament recessed in the moving lantern. Viewed from behind,
    // the player sees the hood instead of a detached, self-lit bead.
    const lens=matte(0x896239,.78); lens.emissive.setHex(0xffbd72);
    box(lamp,coat,0,0,0,.133,.14,.095);
    ring(lamp,steel,0,0,.057,.046,.010);
    rod(lamp,lens,[0,0,.048],[0,0,.053],.041);
    const hood=lathe(lamp,coat,[[.047,.041],[.055,.044],[.058,.101],[.052,.101],[.043,.050]]);
    hood.rotation.x=halfPi;
    cable(lamp,coat,[[-.048,.07,0],[-.043,.132,0],[.043,.132,0],[.048,.07,0]],.008);
    const light=new THREE.SpotLight(0xffad55,0,15,.29,.65,1.65);
    light.target.position.set(0,0,8); lamp.add(light,light.target);
    const dust=dustBeam(lamp,light.angle,8.8,.21);
    pass.visible=false;
    return (remaining: number) => {
      pass.visible=remaining>0;
      if (!pass.visible) return;
      const t=clamp(1-remaining/HORROR_TIMING.corridorLanternSec,0,1);
      const gain=smoothstep(t,0,.10)*(1-smoothstep(t,.73,1));
      pass.position.set(16.4+1.8*t,0,-1.54+3.1*smoothstep(t,.04,.95));
      silhouette.visible=lamp.visible=gain>.015;
      silhouette.rotation.set(.035,.45+.34*t,.035*Math.sin(13*t));
      lamp.rotation.set(.13+.10*t,-1.53+.97*smoothstep(t,.03,.91),0,'YXZ');
      lens.emissiveIntensity=.86*gain;
      light.intensity=43*gain; dust.value=.23*gain;
    };
  }

  function buildNorthLoft() {
    const loft = group(root, 'North loft service hatch', LOFT_X, 3.0, LOFT_Z);
    stampDecal(floorStamps, root, LOFT_X, .0025, LOFT_Z - .14, 1.08, 1.08, -halfPi);
    const shaftWall = matte(0x131715, .96);
    box(loft, shaftWall, 0, 1.05, -.52, 1.14, 2.10, .10);
    box(loft, shaftWall, 0, 1.05, .52, 1.14, 2.10, .10);
    box(loft, shaftWall, -.52, 1.05, 0, .10, 2.10, .94);
    box(loft, shaftWall, .52, 1.05, 0, .10, 2.10, .94);
    for (const sz of [-.50, .50]) box(loft, steel, 0, -.026, sz, 1.08, .056, .068);
    for (const sx of [-.50, .50]) box(loft, steel, sx, -.026, 0, .068, .056, .94);
    for (const sx of [-.50, .50]) for (const sz of [-.50, .50]) {
      rod(loft, alloy, [sx, -.058, sz], [sx, .004, sz], .014);
    }
    // Worn luminous paint sits in the underside of the stationary frame.
    const marker=matte(0x929477,.94);
    marker.emissive.setHex(0x96a580);marker.emissiveIntensity=.26;
    for(const side of [-1,1]) for(const end of [-1,1]) {
      box(loft,marker,side*.391,-.054,end*.493,.145,.004,.018);
      box(loft,marker,side*.493,-.054,end*.391,.018,.004,.145);
    }
    const legend=createSignageTexture('N-LOFT', '北阁检修口', 'MAINTENANCE', '#ac925b');
    const stencil = plane(loft, new THREE.MeshStandardMaterial({
      map:legend,emissiveMap:legend,emissive:0xc3c9a1,emissiveIntensity:.19,
      roughness: .86, metalness: .08,
    }), .72, -.006, 0, .80, .25);
    stencil.rotation.set(halfPi, 0, -halfPi);
    // Fixed upper shaft rungs bolted to the north inner shaft wall.
    for (const sx of [-.21, .21]) rod(loft, steel, [sx, .02, -.41], [sx, 1.98, -.41], .016);
    for (let i = 0; i < 6; i++) rod(loft, alloy, [-.21, .20 + i * .31, -.41], [.21, .20 + i * .31, -.41], .014);
    // Two-section telescoping iron service ladder nested cleanly inside the shaft when shut.
    const ladderUpper = group(loft, 'Upper telescoping loft ladder', 0, 1.56, -.41);
    for (const sx of [-.215, .215]) {
      rod(ladderUpper, steel, [sx, 0, 0], [sx, -1.52, 0], .017);
      box(ladderUpper, alloy, sx, -1.46, 0, .056, .085, .054);
    }
    for (let i = 0; i < 5; i++) rod(ladderUpper, alloy, [-.215, -.18 - i * .30, 0], [.215, -.18 - i * .30, 0], .014);
    const ladderLower = group(loft, 'Lower telescoping loft ladder', 0, 1.56, -.41);
    for (const sx of [-.182, .182]) {
      rod(ladderLower, steel, [sx, 0, 0], [sx, -1.52, 0], .015);
      box(ladderLower, rubber, sx, -1.52, 0, .052, .042, .060);
    }
    for (let i = 0; i < 5; i++) rod(ladderLower, alloy, [-.182, -.18 - i * .30, 0], [.182, -.18 - i * .30, 0], .013);
    // Hinged heavy steel floor trapdoor opening upward into the North Loft.
    const trapdoor = group(loft, 'Loft trapdoor hinge', 0, .012, .45);
    box(trapdoor, olive, 0, 0, -.45, .90, .036, .90);
    for (const dz of [-.22, -.68]) box(trapdoor, steel, 0, -.024, dz, .82, .022, .055);
    for (const sx of [-.34, .34]) rod(trapdoor, alloy, [sx, -.004, -.018], [sx, -.004, .018], .024);
    ring(trapdoor, brass, 0, -.042, -.76, .042, .009).rotation.x = halfPi;
    // Bolted underside inspection plate: stays on the trapdoor normally, drops onto the floor on SEAL_BOTH breach.
    const buildCoverPlate = (parent: Parent, name: string, y: number, z: number) => {
      const plate = group(parent, name, 0, y, z);
      box(plate, steel, 0, 0, 0, .68, .024, .52);
      for (const dz of [-.15, 0, .15]) box(plate, rubber, 0, -.013, dz, .54, .008, .026);
      for (const sx of [-.29, .29]) for (const sz of [-.21, .21]) {
        rod(plate, alloy, [sx, -.018, sz], [sx, .014, sz], .011);
      }
      return plate;
    };
    const intactCover = buildCoverPlate(trapdoor, 'Intact service cover plate', -.034, -.45);
    const fallenCover = buildCoverPlate(loft, 'Fallen service cover plate', -.034, 0);
    fallenCover.visible = false;
    const spill = new THREE.PointLight(0xffb15c, 0, 4.8, 1.8);
    spill.position.set(0, .72, -.06);
    loft.add(spill);
    let serviceTravel=0;
    return {
      trapdoor,
      service(open: boolean, dt: number) { serviceTravel=damp(serviceTravel,Number(open),12,dt); },
      set(open: number, drop: number, glow: number, breached: boolean, breachT: number) {
        open=Math.max(open,serviceTravel);
        drop=Math.max(drop,serviceTravel);
        trapdoor.rotation.x = 1.46 * clamp(open, 0, 1.08);
        const upperP = smoothstep(drop, 0, .65), lowerP = smoothstep(drop, .20, 1);
        ladderUpper.position.y = THREE.MathUtils.lerp(1.56, .06, upperP);
        ladderLower.position.y = THREE.MathUtils.lerp(1.56, -1.40, lowerP);
        spill.intensity = glow;
        intactCover.visible = !breached;
        fallenCover.visible = breached;
        if (breached) {
          const fall = clamp(breachT / .72, 0, 1);
          const settle = clamp((breachT - .72) / .28, 0, 1);
          const bounce = Math.sin(settle * Math.PI) * (1 - settle) * .12;
          fallenCover.position.set(
            .56 * smoothstep(breachT, 0, .92),
            THREE.MathUtils.lerp(-.034, -2.976, fall * fall) + bounce,
            -.52 * smoothstep(breachT, 0, .92),
          );
          fallenCover.rotation.set(
            .52 * (1 - smoothstep(breachT, .45, 1)) + .04 * (1 - settle),
            .46 * smoothstep(breachT, 0, .95),
            -.68 * (1 - smoothstep(breachT, .45, 1)),
          );
        }
      },
    };
  }

  function buildActors(loft: ReturnType<typeof buildNorthLoft>) {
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
    const spot=new THREE.SpotLight(0xffb567,46,23,WORK_LAMP_HALF_ANGLE,.48,1.62);
    spot.name='Stalker work-lamp'; spot.castShadow=true;spot.shadow.mapSize.set(512,512);
    spot.shadow.camera.near=.12; spot.shadow.bias=-.00024; spot.shadow.normalBias=.014;
    spot.position.z=.113;spot.target.position.set(0,0,12);
    beam.add(spot,spot.target);
    const spill=new THREE.PointLight(0xf6b170,1.32,2.4,2);
    spill.position.set(-.04,.092,.094);beam.add(spill);
    const beamDensity = dustBeam(beam,spot.angle,12,.19);
    const towardsLens=armReach(man,1), lensPoint=new THREE.Vector3();
    const destination=new THREE.Vector3(), localAim=new THREE.Vector3(), lampAim=new THREE.Vector3();
    function turn(part: Parent, aim: THREE.Vector3 | null, pitch: number, yaw: number,
      height: number, limit: number, dt: number) {
      if (aim) {
        part.parent!.worldToLocal(localAim.set(aim.x,height,aim.z)).sub(part.position);
        yaw=clamp(Math.atan2(localAim.x,localAim.z),-limit,limit);
        pitch=clamp(-Math.atan2(localAim.y,Math.hypot(localAim.x,localAim.z)),-.66,.68);
      }
      part.rotation.order='YXZ';
      part.rotation.y=damp(part.rotation.y,yaw,9,dt);
      part.rotation.x=damp(part.rotation.x,pitch,9,dt);
    }
    type StalkerMotion = 'hidden' | 'descending' | 'floor' | 'returning' | 'ascending' | 'closing';
    const LADDER_Z = LOFT_Z - .14;
    const SHAFT_TOP_Y = 2.95;
    const DESCENT_SEC = 1.0;
    const ASCENT_SEC = 1.05;
    const PRE_WARN_SEC = 2.4;
    let stride = 0, walking = 0;
    let motion: StalkerMotion = 'hidden';
    let climbT = 0, hatchOpen = 0, ladderDrop = 0, loftGlow = 0;
    let breached = false, breachT = 0, preWarned = false;
    let ascendStartX = LOFT_X, ascendStartZ = LADDER_Z;
    const loftCues: ('open' | 'breach' | 'close')[] = [];
    const lerpAngle = (from: number, to: number, t: number) =>
      from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t;
    function poseClimb(phase: number, blend: number, dt: number) {
      const a = Math.sin(phase) * blend, b = Math.cos(phase) * blend;
      man.body.position.set(.024 * b, -.02 * blend, .02 * Math.abs(a));
      man.torso.rotation.set(.09 * blend + .141 * (1 - blend), -.06 * a, .04 * b);
      man.head.rotation.order = 'YXZ';
      man.head.rotation.set(-.22 * blend + .14 * (1 - blend), .04 * b, -.03 * b);
      man.legs.forEach(({ hip, knee }, i) => {
        const v = i ? a : -a;
        hip.rotation.x = (-0.52 - 0.34 * v) * blend;
        knee.rotation.x = (0.72 + 0.42 * Math.max(0, v)) * blend;
      });
      man.arms[0].upper.rotation.set((-1.15 - 0.36 * a) * blend - .22 * (1 - blend), 0, 0);
      man.arms[0].lower.rotation.x = (-0.42 - 0.25 * Math.max(0, -a)) * blend;
      man.arms[1].upper.rotation.set((-1.10 + 0.36 * a) * blend + .09 * (1 - blend), 0, 0);
      man.arms[1].lower.rotation.x = (-0.38 - 0.25 * Math.max(0, a)) * blend - .15 * (1 - blend);
      bar.rotation.z = -.12;
      turn(beam, null, .62 * blend + .12 * (1 - blend), .08 * b, .91, 1.50, dt);
    }
    function poseWalk(distance: number, dt: number, time: number, phaseName: HorrorState['stalker']['phase'], aim: THREE.Vector3 | null) {
      walking = damp(walking, clamp(distance / Math.max(.001, dt) / 1.55, 0, 1), 9, dt);
      stride = (stride + distance * 4.25) % tau;
      const step = Math.sin(stride) * walking, sway = Math.cos(stride) * walking;
      man.body.position.set(.049 * sway, -.019 + .049 * Math.abs(step), .032 * step);
      man.torso.rotation.set(.141 + .035 * Math.abs(step), -.103 * step, .074 * sway);
      man.head.rotation.z = -.043 - .044 * sway;
      turn(man.head, aim, .14 + .035 * step, .16 * Math.sin(time * 1.3), 1.37, 1.16, dt);
      man.legs.forEach(({ hip, knee }, i) => {
        const v = i ? step : -step;
        hip.rotation.x = .025 - .43 * v; knee.rotation.x = .07 + .49 * Math.max(0, v);
      });
      man.arms[0].upper.rotation.set(-.22 + .17 * step, 0, 0);
      man.arms[0].lower.rotation.x = 0;
      man.arms[1].upper.rotation.set(.09 - .52 * step, .09 * sway, .055 + .073 * sway);
      man.arms[1].lower.rotation.x = phaseName === 'banging_door' ? -.72 - .53 * Math.cos(time * 5.8) : -.15 - .18 * Math.max(0, step);
      bar.rotation.z = -.10 - .16 * sway;
      turn(beam, aim, .12 + .065 * Math.cos(time * 2.12), .36 * Math.sin(time * 1.8), .91, 1.50, dt);
    }
    function reset() {
      motion = 'hidden';
      climbT = hatchOpen = ladderDrop = loftGlow = breachT = stride = walking = 0;
      breached = preWarned = false;
      loftCues.length = 0;
      man.actor.visible = false;
      bar.visible=true;man.body.position.set(0,0,0);man.torso.rotation.set(0,0,0);
      for(const arm of man.arms) {arm.upper.rotation.set(0,0,0);arm.lower.rotation.set(0,0,0);}
      for(const leg of man.legs) leg.ankle.rotation.x=0;
      beam.rotation.set(0,0,0);window.actor.visible=false;
      loft.set(0, 0, 0, false, 0);
    }
    return {
      reset,
      ending(frame:EndingFrame) {
        window.actor.visible=false;
        const pose=frame.chen;
        man.actor.visible=!!pose;
        if(!pose) return;
        const {stride,crouch,reach}=pose;
        man.actor.position.set(pose.x,0,pose.z);man.actor.rotation.y=pose.yaw;
        // Lower the pelvis by the folded leg lengths so the soles stay planted.
        const thigh=-1.37*crouch-.14*reach,knee=2.31*crouch+.21*reach;
        const shin=thigh+knee;
        const drop=.378*(1-Math.cos(thigh))-.016*Math.sin(thigh)+.397*(1-Math.cos(shin))+.018*Math.sin(shin);
        man.body.position.set(.021*stride,-.0115-drop+.016*Math.abs(stride),-.085*crouch);
        man.torso.rotation.set(.09+.72*crouch+.53*reach,-.18*reach,.055*reach);
        man.head.rotation.set(.04+.19*crouch-.18*reach,.04*Math.sin(frame.seconds*1.4),-.06,'YXZ');
        for(const [i,leg] of man.legs.entries()) {
          const step=i?stride:-stride;
          leg.hip.rotation.x=thigh-.45*step;leg.knee.rotation.x=knee+.48*Math.max(0,step);
          leg.ankle.rotation.x=-shin;
        }
        man.arms[0].upper.rotation.set(-.08-.35*crouch+.12*stride,0,-.19*crouch);
        man.arms[0].lower.rotation.set(-.12-.24*crouch,0,0);
        man.arms[1].upper.rotation.set(.10-.28*stride-.45*crouch,0,.04);
        man.arms[1].lower.rotation.set(-.13-.30*crouch,0,0);
        bar.visible=false;
        if(reach>0) {
          // Reach from the posed wrist rather than snapping the glove onto the lens.
          const camera=frame.camera;
          man.arms[1].hand.getWorldPosition(lensPoint);
          const ahead=.10*Math.cos(camera.pitch);
          localAim.set(camera.x-ahead*Math.sin(camera.yaw),camera.y+.10*Math.sin(camera.pitch),camera.z-ahead*Math.cos(camera.yaw));
          towardsLens(lensPoint.lerp(localAim,reach));
        }
        beam.rotation.set(-.17-.84*crouch,.28+.31*crouch,.04);
        spot.intensity=17+7*crouch;spill.intensity=1.7+1.4*crouch;beamDensity.value=.074;
      },
      consumeLoftAudioCues() { return loftCues.splice(0, loftCues.length); },
      update(h: HorrorState, dt: number, time: number) {
        const alpha = clamp(h.windowFigureAlpha, 0, 1), silhouette = window.actor;
        if (alpha > 0 && !silhouette.visible) silhouette.position.z = -6.16;
        silhouette.visible = alpha > .001;
        if (silhouette.visible) {
          silhouette.position.z = damp(silhouette.position.z, h.windowFigureClose ? -4.38 : -6.16, 9, dt);
          window.head.rotation.z = -.063 + .009 * Math.sin(time * 1.1);
          for (const finish of window.finishes) finish.opacity = alpha;
        }
        const s = h.stalker, actor = man.actor;
        if (breached && breachT < 1) breachT = Math.min(1, breachT + dt / .48);
        if (h.injuries >= 2) {
          actor.visible = false;
          loft.set(hatchOpen, ladderDrop, 0, breached, breachT);
          return;
        }
        if (s.active) {
          preWarned = false;
          const restoredMidPatrol = (motion === 'hidden' || motion === 'closing') && s.patrolTimerSec >= DESCENT_SEC && !actor.visible;
          if (choice === 'SEAL_BOTH' && !breached) {
            breached = true;
            breachT = restoredMidPatrol ? 1 : 0;
            if (!restoredMidPatrol) loftCues.push('breach');
          }
          if (motion === 'hidden' || motion === 'closing') {
            if (restoredMidPatrol) {
              // Restored mid-patrol save: open loft immediately and place actor seamlessly.
              motion = 'floor';
              hatchOpen = ladderDrop = 1;
              actor.position.fromArray(s.position);
              actor.rotation.y = s.yaw;
              actor.visible = true;
              stride = walking = 0;
            } else {
              if (hatchOpen < .25 && !(choice === 'SEAL_BOTH' && breached)) loftCues.push('open');
              motion = 'descending';
              climbT = 0;
              actor.position.set(LOFT_X, SHAFT_TOP_Y, LADDER_Z);
              actor.rotation.y = Math.PI;
              actor.visible = true;
              stride = walking = 0;
            }
          } else if (motion === 'returning') {
            motion = 'floor';
          } else if (motion === 'ascending' && s.phase !== 'retreating') {
            motion = 'descending';
            climbT = clamp(1 - climbT, 0, 1);
          }
        }
        if (motion === 'hidden') {
          const imminent = !s.active && h.act3Survived
            && (choice === 'none' || (choice === 'SEAL_BOTH' && h.escapeAlarmActive === true))
            && s.nextWaveSec !== undefined && s.nextWaveSec > 0 && s.nextWaveSec <= PRE_WARN_SEC;
          if (imminent) {
            const pre = clamp((PRE_WARN_SEC - s.nextWaveSec!) / PRE_WARN_SEC, 0, 1);
            if (!preWarned) { preWarned = true; loftCues.push('open'); }
            if (pre < .34) {
              hatchOpen = .07 + .065 * Math.abs(Math.sin(time * 36));
              ladderDrop = damp(ladderDrop, 0, 10, dt);
              loftGlow = .85 * (pre / .34);
            } else {
              const openP = smoothstep(pre, .34, .92);
              hatchOpen = Math.max(hatchOpen, openP);
              ladderDrop = smoothstep(pre, .44, 1);
              loftGlow = 1.95 * openP;
            }
          } else {
            preWarned = false;
            hatchOpen = damp(hatchOpen, 0, 8, dt);
            ladderDrop = damp(ladderDrop, 0, 8, dt);
            loftGlow = damp(loftGlow, 0, 8, dt);
          }
          actor.visible = false;
          walking = 0;
        } else if (motion === 'descending') {
          hatchOpen = Math.min(1, hatchOpen + dt * 5.2);
          ladderDrop = Math.min(1, ladderDrop + dt * 3.9);
          climbT = Math.min(1, climbT + dt / DESCENT_SEC);
          const climbP = smoothstep(climbT, .08, .82);
          const stepOff = smoothstep(climbT, .76, 1);
          actor.visible = true;
          actor.position.set(
            THREE.MathUtils.lerp(LOFT_X, s.position[0], stepOff),
            SHAFT_TOP_Y * (1 - climbP),
            THREE.MathUtils.lerp(LADDER_Z, s.position[2], stepOff),
          );
          actor.rotation.y = lerpAngle(Math.PI, s.yaw, smoothstep(climbT, .74, 1));
          poseClimb(climbT * 11.5, 1 - stepOff, dt);
          loftGlow = 2.1 * (1 - climbP * .6);
          if (!s.active) {
            motion = 'ascending';
            ascendStartX = actor.position.x; ascendStartZ = actor.position.z;
            climbT = clamp(1 - climbT, 0, 1);
          } else if (climbT >= 1) {
            motion = 'floor';
          }
        } else if (motion === 'floor') {
          hatchOpen = Math.min(1, hatchOpen + dt * 4);
          ladderDrop = Math.min(1, ladderDrop + dt * 4);
          loftGlow = damp(loftGlow, .42, 4, dt);
          if (!s.active) {
            if (Math.hypot(actor.position.x - LOFT_X, actor.position.z - LADDER_Z) > .32) {
              motion = 'returning';
            } else {
              motion = 'ascending';
              ascendStartX = actor.position.x; ascendStartZ = actor.position.z;
              climbT = 0;
            }
          } else if (choice !== 'SEAL_BOTH' && s.phase === 'retreating' && s.doorBangTimerSec === 0
            && h.blackoutRemainingSec > 0 && h.blackoutRemainingSec < .95
            && Math.hypot(actor.position.x - LOFT_X, actor.position.z) < .52) {
            motion = 'ascending';
            ascendStartX = actor.position.x; ascendStartZ = actor.position.z;
            climbT = 0;
          } else {
            destination.fromArray(s.position);
            actor.visible = true;
            const beforeX = actor.position.x, beforeZ = actor.position.z;
            actor.position.copy(destination);
            const da = s.yaw - actor.rotation.y;
            actor.rotation.y += Math.atan2(Math.sin(da), Math.cos(da)) * (1 - Math.exp(-10 * dt));
            const distance = Math.hypot(actor.position.x - beforeX, actor.position.z - beforeZ);
            let aim: THREE.Vector3 | null = null;
            if (getInvestigationRoom(s) || s.phase === 'hunting') {
              aim = lampAim.set(destination.x + 4 * Math.sin(s.yaw), 0, destination.z + 4 * Math.cos(s.yaw));
            } else if (s.peekingRoom) {
              const [x,z] = doorways[s.peekingRoom];
              aim = lampAim.set(x, 0, z);
            }
            poseWalk(distance, dt, time, s.phase, aim);
          }
        } else if (motion === 'returning') {
          hatchOpen = Math.min(1, hatchOpen + dt * 4);
          ladderDrop = Math.min(1, ladderDrop + dt * 4);
          loftGlow = damp(loftGlow, .65, 4, dt);
          // A valve choice can recall him mid-search. Retrace the same doorway
          // and corridor waypoints before touching the north ladder.
          const [tx,tz] = nextPatrolWaypoint(actor.position.x,actor.position.z,LOFT_X,LADDER_Z);
          const dx = tx - actor.position.x, dz = tz - actor.position.z;
          const rem = Math.hypot(dx, dz);
          const travel = Math.min(rem, 3.85 * dt);
          const beforeX = actor.position.x, beforeZ = actor.position.z;
          if (rem > 1e-4) {
            actor.position.x += (dx / rem) * travel;
            actor.position.z += (dz / rem) * travel;
            const goalYaw = Math.atan2(dx, dz);
            actor.rotation.y = lerpAngle(actor.rotation.y, goalYaw, 1 - Math.exp(-12 * dt));
          }
          actor.position.y = damp(actor.position.y, 0, 14, dt);
          const distance = Math.hypot(actor.position.x - beforeX, actor.position.z - beforeZ);
          poseWalk(distance, dt, time, 'retreating', null);
          if (Math.hypot(actor.position.x - LOFT_X, actor.position.z - LADDER_Z) <= .14) {
            motion = 'ascending';
            ascendStartX = actor.position.x; ascendStartZ = actor.position.z;
            climbT = 0;
          }
        } else if (motion === 'ascending') {
          hatchOpen = Math.min(1, hatchOpen + dt * 4);
          ladderDrop = Math.min(1, ladderDrop + dt * 4);
          climbT = Math.min(1, climbT + dt / ASCENT_SEC);
          const stepOn = smoothstep(climbT, 0, .20);
          const climbP = smoothstep(climbT, .16, 1);
          actor.position.set(
            THREE.MathUtils.lerp(ascendStartX, LOFT_X, stepOn),
            SHAFT_TOP_Y * climbP,
            THREE.MathUtils.lerp(ascendStartZ, LADDER_Z, stepOn),
          );
          actor.rotation.y = lerpAngle(actor.rotation.y, Math.PI, 1 - Math.exp(-12 * dt));
          poseClimb(-climbT * 11.5, smoothstep(climbT, .04, .24), dt);
          loftGlow = 1.85 * Math.sin(climbP * Math.PI);
          actor.visible = climbP < .99;
          if (climbT >= 1 && !s.active) {
            actor.visible = false;
            motion = 'closing';
            loftCues.push('close');
          }
        } else if (motion === 'closing') {
          actor.visible = false;
          walking = 0;
          ladderDrop = Math.max(0, ladderDrop - dt * 2.5);
          if (ladderDrop < .25) hatchOpen = Math.max(0, hatchOpen - dt * 3.8);
          loftGlow = damp(loftGlow, 0, 9, dt);
          if (ladderDrop <= .001 && hatchOpen <= .001) {
            ladderDrop = hatchOpen = loftGlow = 0;
            motion = 'hidden';
          }
        }
        const lampFade = actor.visible ? clamp(1 - smoothstep(actor.position.y, 2.25, SHAFT_TOP_Y), .12, 1) * clamp(hatchOpen * 2 + .2, 0, 1) : 0;
        spot.intensity = 46 * lampFade;
        spill.intensity = 1.32 * lampFade;
        beamDensity.value = .19 * lampFade;
        loft.set(hatchOpen, ladderDrop, loftGlow, breached, breachT);
      },
    };
  }

  function buildLights(pumpBay: ReturnType<typeof buildPower>) {
    const rig=group(root,'Station practical lighting');
    const ambient=new THREE.HemisphereLight(0xc1d3d6,0x756b5b,.56);rig.add(ambient);
    const fixtures:{lamp:THREE.SpotLight; diffuser:THREE.MeshStandardMaterial; haze:{value:number}|undefined; intensity:number;
      feed:PowerZoneId | undefined; pilot:number; phase:number; level:number; room:RoomId}[]=[];
    function fixture(x:number,h:number,z:number,target:XYZ,intensity:number,tint:number,feed?:PowerZoneId,
      yaw=0,pilot=0,chair=false) {
      const unit=group(rig,chair?'Chair examination light':'Porcelain fluorescent fixture',x,h-.045,z,yaw);
      const diffuser=matte(0xc8c9b9,.33);diffuser.emissive.setHex(tint);
      let haze: {value:number} | undefined;
      if(chair) {
        const casing=steel.clone(); casing.color.setHex(0x8e9086); casing.side=THREE.DoubleSide;
        lathe(unit,casing,[[.153,.062],[.162,.034],[.162,-.139],[.227,-.207],[.235,-.269],
          [.231,-.285],[.190,-.285],[.181,-.267],[.139,-.180]]).name='Recessed examination housing';
        ring(unit,alloy,0,-.283,0,.211,.009).rotation.x=halfPi;
        rod(unit,diffuser,[0,-.180,0],[0,-.189,0],.142);
        for(const x of [-.202,.202]) rod(unit,steel,[x,-.281,0],[x,-.292,0],.009);
        const spill=group(unit,'Examination reflector spill',0,-.285,0);
        const aim=new THREE.Vector3(target[0]-x,target[1]-(h-.33),target[2]-z);
        spill.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),aim.normalize());
        haze=dustBeam(spill,.48,1.32,0,0xb5c7cd,'Dust beneath examination bezel');
      } else {
        box(unit,steel,0,-.031,0,1.47,.074,.284);
        box(unit,ivory,0,-.077,0,1.39,.028,.248);
        for(const dz of [-.065,.065]) {
          rod(unit,diffuser,[-.63,-.12,dz],[.63,-.12,dz],.024);
          for(const x of [-.65,.65]) box(unit,rubber,x,-.116,dz,.038,.069,.068);
        }
      }
      const lamp = new THREE.SpotLight(tint, intensity, chair ? 5.3 : 9.2, chair ? .57 : 1.12, chair ? .74 : .70, 2);
      lamp.position.set(x, h - (chair ? .33 : .21), z);
      lamp.target.position.set(...target);
      lamp.castShadow=chair;
      if(chair) {
        lamp.name='Examination downlight';
        lamp.shadow.mapSize.set(512,512);lamp.shadow.bias=-.00022;lamp.shadow.normalBias=.012;
        lamp.shadow.autoUpdate=false;lamp.shadow.needsUpdate=true;
      }
      rig.add(lamp,lamp.target);
      const room = getRoomAt(x, z) as RoomId;
      const f={lamp,diffuser,haze,intensity,feed,pilot,phase:fixtures.length*1.73,level:0,room};
      fixtures.push(f);
      return f;
    }
    fixture(-1.82,3.2,-.11,[-1.72,.55,-2.47],61,0xe3e4ce,'ZONE_CORRIDOR');
    fixture(8.05,3,.02,[8.68,.15,-.18],41,0xe1e5d8,'ZONE_CORRIDOR');
    fixture(15.73,3,-.16,[15.16,.34,-.04],42,0xc5d8dc,'ZONE_CORRIDOR');
    const pump=fixture(8.57,3.2,5.33,[8.82,.35,6.79],65,0xd4dfd7);
    pump.lamp.name='Pump room fluorescent';
    fixture(15.86,3.2,5.56,[15.99,.51,6.53],57,0xe8d6b2,'ZONE_DORM_ARC');
    fixture(8.35,3.2,-5.87,[8.28,.56,-7.36],52,0xd8dfcb,'ZONE_DORM_ARC');
    fixture(13.77,2.6,-6.89,[13.72,.35,-6.62],26,0xbfcec8,'ZONE_ISO',halfPi);
    fixture(8.48,2.6,-10.01,[8.21,.64,-10.48],21,0xd7c4a1,'ZONE_ISO');
    // A battery pilot in the examination head leaves the empty chair legible through the glass.
    fixture(.33,3.58,-6.70,[.02,.67,-7.56],52,0xd8ecff,'ZONE_ISO',0,.14,true);
    const rearStrip=fixture(-1.05,3.51,-9.64,[.06,1.11,-7.84],36,0xa1b4ba,'ZONE_ISO',0,.43);
    rearStrip.lamp.name='Isolation chair side fluorescent';
    rearStrip.lamp.angle=.68; rearStrip.lamp.distance=4.7;
    const emergencies:{lamp:THREE.PointLight; lens:THREE.MeshStandardMaterial; rotor?:THREE.Group; phase:number; escape:boolean; room:RoomId}[]=[];
    for(const [x,y,z,yaw,escape,spin] of [[5.11,2.38,1.68,halfPi,1,0],[16.70,2.26,-2.075,0,1,1],
      [8.81,2.18,-9.105,Math.PI,1,0],[14.20,2.22,-10.885,0,1,1],[-2.47,2.37,-10.80,0,0,0]]) {
      const sconce=group(rig,'Caged emergency bulkhead',x,y,z,yaw);
      const red=matte(0x7f1823,.29); red.emissive.setHex(0xff1234);
      box(sconce,steel,0,0,0,.30,.218,.068);
      oval(sconce,red,0,0,.048,.123,.080,.059);
      for(const dx of [-.082,-.032,.018,.068]) rod(sconce,alloy,[dx,-.075,.097],[dx,.075,.097],.005);
      const lamp=new THREE.PointLight(0xff2637,1.1,5.4,2);lamp.position.z=.16;sconce.add(lamp);
      let rotor: THREE.Group | undefined;
      if (spin) {
        rotor=group(sconce,'Rotating alarm reflector',0,0,.145);
        const sweep=new THREE.SpotLight(0xff1230,33,9,.39,.68,1.65);
        sweep.target.position.set(0,-.30,1);
        rotor.add(sweep,sweep.target); rotor.visible=false;
      }
      emergencies.push({lamp,lens:red,rotor,escape:!!escape,phase:emergencies.length*.81,room:getRoomAt(x,z) as RoomId});
    }
    // The fluorescent is also the source of the pump room's baked bounce. Drop
    // only that bay's indirect term, leaving the handheld light and doorway spill.
    const pumpBounce={value:1};
    const finishes=new Set<THREE.MeshStandardMaterial>([concrete,slab]);
    pumpBay.room.traverse(obj=>{
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) finishes.add(obj.material);
    });
    for (const material of finishes) {
      const compile=material.onBeforeCompile, key=material.customProgramCacheKey();
      material.customProgramCacheKey=()=>key+' / pump room bounce';
      material.onBeforeCompile=(shader,renderer)=>{
        compile.call(material,shader,renderer);
        shader.uniforms.pumpBounce=pumpBounce;
        shader.fragmentShader='uniform float pumpBounce;\n'+shader.fragmentShader.replace('#include <lights_fragment_end>',`
          #include <lights_fragment_end>
          if (pumpBounce < 1.) {
            vec2 pos = (cameraPosition - vViewPosition * mat3(viewMatrix)).xz;
            vec2 room = smoothstep(vec2(4.91,2.11), vec2(5.10,2.36), pos) *
              (1. - smoothstep(vec2(11.91,9.10), vec2(12.09,9.29), pos));
            float gain = mix(1., pumpBounce, room.x * room.y);
            reflectedLight.indirectDiffuse *= gain;
            reflectedLight.indirectSpecular *= gain;
          }`);
      };
    }
    let pumpGain=1, alarm=false, emergencyPulse=.075, onBattery=false;
    function practical(f: typeof pump, level: number) {
      f.lamp.intensity=f.intensity*level;
      f.diffuser.emissiveIntensity=2.25*level;
      if (f.haze) f.haze.value=.035*Math.sqrt(level);
      if (f===pump) pumpBay.workLamp(level);
    }
    function beacons(t: number) {
      for (const {lamp,lens,rotor,phase,escape} of emergencies) {
        const active=escape && alarm, angle=t*5.2+phase;
        const pulse=active ? .07+.93*((1+Math.sin(angle))*.5)**4 : emergencyPulse;
        lamp.intensity=(active?19:onBattery?6.1:2.4)*pulse;
        lens.emissiveIntensity=.32+pulse*(active?6.3:2.9);
        if (rotor) {rotor.visible=active; rotor.rotation.y=angle;}
      }
    }
    function power(zones: Record<PowerZoneId,boolean>, blackout: boolean, overload: boolean, t: number) {
      ambient.intensity=blackout ? .075 : .53;
      onBattery=blackout;
      const flashAge=(t%1.54)/.24;
      emergencyPulse=blackout ? .16+.84*Math.exp(-flashAge*flashAge) : .075;
      beacons(t);
      for (const f of fixtures) {
        const on = !blackout && (!f.feed || zones[f.feed]);
        const cycle = (t + f.phase) % (overload ? 1.45 : 7.13);
        const bounce = (cycle > .09 && cycle < .123) || (cycle > .16 && cycle < .19);
        const mains = bounce ? (overload ? .23 : .65) : 1;
        f.level=on ? mains : blackout ? 0 : f.pilot;
        practical(f,f.level*(f===pump?pumpGain:1));
      }
    }
    return {power, horror(h: HorrorState, time: number, ending: EndingFrame|null) {
      const remaining=h.pumpBlackoutSec ?? 0, age=HORROR_TIMING.pumpBlackoutSec-remaining;
      const arc=age<.09 || (age>.17 && age<.24) || (age>.37 && age<.41);
      pumpGain=remaining>0 ? (arc?1.55:0) : 1;
      pumpBounce.value=pumpGain===0 ? .025 : 1;
      practical(pump,pump.level*pumpGain);
      alarm=ending ? ending.alarm>.03 : h.escapeAlarmActive===true;
      beacons(time);
    }};
  }

  buildProfile.push({ label: '共用材质 · PBR 贴图与几何原型', ms: performance.now() - prologueStart });
  const observationWindow=stage('CR-01 · 观察窗与玻璃', buildWindow);
  const control=stage('CR-01 · 值班总控室', buildControl);
  const corridor=stage('COR-02 · 中央主廊', buildCorridor);
  const exit=stage('EXIT-00 · 地表台阶与出口', buildExit);
  const power=stage('PWR-03 · 配电与旧泵房', buildPower);
  const dorm=stage('DOR-04 · 宿舍与医务角', buildDorm);
  const archive=stage('ARC-05 · 监控档案室', buildArchive);
  const duct=stage('DUCT-07 · 检修暗室', buildDuct);
  const isolation=stage('ISO-06 · 隔离室', buildIsolation);
  const northLoft=stage('LOFT-08 · 北阁夹层', buildNorthLoft);
  const actors=stage('人物 · 橱窗人影与巡灯者', () => buildActors(northLoft));
  const lanternPass=stage('提灯经过', buildLanternPass);
  const lights=stage('灯光总装', () => buildLights(power));
  const loft=stage('LOFT-08 · loftWorldBuilder 接入', () => buildLoftWorld(root,register,{concrete,wood,steel}));
  const runner=stage('地表台阶上的沈岚', () => buildHuman('Shen Lan on the surface steps',true,exit.exterior,'steps'));
  runner.actor.scale.set(.92,.99,.95);
  const rainFinishes=new Set<THREE.MeshStandardMaterial>();
  runner.actor.traverse(o=>{
    if(o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
      o.material.alphaHash=true;rainFinishes.add(o.material);
    }
  });
  const stationFog=scene.fog instanceof THREE.FogExp2 ? scene.fog : null;
  const nightColor=stationFog?.color.clone(),nightDensity=stationFog?.density??0;
  const morningColor=new THREE.Color(0x99afb6);
  const invalidatePick=stage('收尾 · 贴花烘焙/合批/阴影裁剪/拾取遮挡', () => {
    bakeContactDecals();
    batchHardware(root);
    mergeStaticMeshes(root);
    pruneSmallShadows(root);
    root.updateWorldMatrix(true,true);
    return installPickOcclusion(root);
  });
  const roomGroups: Partial<Record<RoomId | 'LOFT-08', THREE.Object3D>> = {
    'CR-01': root.getObjectByName('CR-01 · 值班总控室'),
    'COR-02': root.getObjectByName('COR-02 · 中央主廊'),
    'PWR-03': root.getObjectByName('PWR-03 · 配电与旧泵房'),
    'DOR-04': root.getObjectByName('DOR-04 · 值班宿舍与医务角'),
    'ARC-05': root.getObjectByName('ARC-05 · 监控与磁带档案室'),
    'ISO-06': root.getObjectByName('ISO-06 · 感官剥夺隔离室'),
    'DUCT-07': root.getObjectByName('DUCT-07 · 地下检修暗室与双闸枢纽'),
    'LOFT-08': root.getObjectByName('LOFT-08 · 北阁监控夹层'),
  };
  const groundRooms: RoomId[] = ['CR-01','COR-02','PWR-03','DOR-04','ARC-05','ISO-06','DUCT-07'];
  const undergroundPointSpotLights: THREE.Light[] = [];
  root.traverse(node => {
    if (node instanceof THREE.SpotLight || node instanceof THREE.PointLight) {
      let inLoft = false;
      for (let p: THREE.Object3D | null = node; p; p = p.parent) {
        if (p === roomGroups['LOFT-08']) { inLoft = true; break; }
      }
      if (!inLoft) undergroundPointSpotLights.push(node);
    }
  });
  let undergroundLightsMuted = false;
  function setUndergroundLightsActive(active: boolean) {
    if (undergroundLightsMuted === !active) return;
    undergroundLightsMuted = !active;
    for (const l of undergroundPointSpotLights) l.visible = active;
  }
  // Collect light-free mesh branches per ground room so toggling room visibility
  // skips draw calls and raycasts without EVER changing active light count (0 shader recompiles!).
  const DYNAMIC_VIS_RE = /occupant|viewport|condensation|ripple|note|stalker|lantern|actor|runner|rain|vapour|mist/i;
  const roomMeshNodes: Partial<Record<RoomId, THREE.Object3D[]>> = {};
  for (const id of groundRooms) {
    const grp = roomGroups[id];
    if (!grp) continue;
    const nodes: THREE.Object3D[] = [];
    const gatherMeshOnly = (node: THREE.Object3D) => {
      for (const child of node.children) {
        if (child.userData.interactable || DYNAMIC_VIS_RE.test(child.name)) continue;
        if (!hasLightDescendant(child)) nodes.push(child);
        else if (child instanceof THREE.Group) gatherMeshOnly(child);
      }
    };
    gatherMeshOnly(grp);
    roomMeshNodes[id] = nodes;
  }
  const ROOM_PVS: Record<RoomId | 'LOFT-08', readonly RoomId[]> = {
    'CR-01': ['CR-01','ISO-06','COR-02'],
    'ISO-06': ['ISO-06','CR-01','COR-02','DUCT-07'],
    'PWR-03': ['PWR-03','COR-02','ARC-05','DOR-04'],
    'DOR-04': ['DOR-04','COR-02','DUCT-07','PWR-03'],
    'ARC-05': ['ARC-05','COR-02','PWR-03','CR-01'],
    'DUCT-07': ['DUCT-07','COR-02','DOR-04','ISO-06'],
    'COR-02': groundRooms,
    'LOFT-08': ['COR-02'],
  };
  let loftServiceOpen = false, exteriorMode = false;
  let activeMask: Set<RoomId> | null = null, activeLoftVis = true;
  function applyRoomCulling(mask: Set<RoomId> | null, showLoft: boolean) {
    activeMask = mask; activeLoftVis = showLoft;
    for (const id of groundRooms) {
      const show = !mask || mask.has(id);
      const nodes = roomMeshNodes[id];
      if (nodes) for (const node of nodes) node.visible = show;
    }
    if (roomGroups['LOFT-08']) roomGroups['LOFT-08'].visible = showLoft;
  }
  function withRoomVisible(camRoom: RoomId, fn: () => void) {
    const prevMask = activeMask, prevLoft = activeLoftVis;
    const camSet = new Set<RoomId>(ROOM_PVS[camRoom]);
    applyRoomCulling(camSet, prevLoft);
    try { fn(); } finally { applyRoomCulling(prevMask, prevLoft); }
  }
  function withAllGroundRoomsVisible(fn: () => void) {
    const prevMask = activeMask, prevLoft = activeLoftVis;
    applyRoomCulling(null, prevLoft);
    try { fn(); } finally { applyRoomCulling(prevMask, prevLoft); }
  }
  // The controller can mount its torch before or after the bunker is built.
  let handheld: THREE.SpotLight | undefined, originalPenumbra=0;
  function fitHandheld({child}: {child: Parent}) {
    const axis=child.getObjectByName('Optical axis at lens');
    const beam=axis?.children.find(part => part instanceof THREE.SpotLight && part.castShadow);
    if (!(beam instanceof THREE.SpotLight)) return;
    handheld=beam; originalPenumbra=beam.penumbra; beam.penumbra=.44;
    scene.removeEventListener('childadded',fitHandheld);
  }
  scene.addEventListener('childadded',fitHandheld);
  fitHandheld({child:scene});
  let clock=0, choice:BulkheadChoice='none';
  let endingFrame:EndingFrame|null=null;
  const sightline=new THREE.Ray(), coverHit=new THREE.Vector3();
  const obstacle = new THREE.Box3(), occlusionRay = new THREE.Ray(), obstacleHit = new THREE.Vector3();
  function sightBlocked(from:XYZ,to:XYZ): boolean {
    // The same floor footprints that stop boots also shelter a crouched witness.
    occlusionRay.origin.set(from[0], 0, from[2]);
    occlusionRay.direction.set(to[0]-from[0], 0, to[2]-from[2]);
    const lengthSq = occlusionRay.direction.lengthSq();
    if (!lengthSq) return false;
    occlusionRay.direction.normalize();
    return colliders.some(box => {
      if (!box.active) return false;
      obstacle.min.set(box.minX, -1, box.minZ);
      obstacle.max.set(box.maxX, 1, box.maxZ);
      return occlusionRay.intersectBox(obstacle, obstacleHit) !== null
        && occlusionRay.origin.distanceToSquared(obstacleHit) < lengthSq;
    });
  }
  let patrolling=false, disposed=false;

  // Historical fields have their own actors, hinges and lighting.
  function buildRecordings() {
    const reel=new THREE.Scene();
    reel.background=new THREE.Color(0x232a26);
    reel.environment=environment; reel.environmentIntensity=.5;
    const bounce=new THREE.HemisphereLight(0xe5e7d9,0x70766c,1.3);
    reel.add(bounce);
    const lamp=new THREE.DirectionalLight(0xffedcb,2.7);
    lamp.position.set(-3,6,-2); reel.add(lamp);
    reel.add(shell.clone());
    const camera=new THREE.PerspectiveCamera(51,4/3,.06,32);
    camera.userData.securityCamera=true;

    const pit=power.sump.clone();
    pit.getObjectByName('Collapsed pump-room workwear')!.removeFromParent();
    const effects=pit.getObjectByName('ITEM-ZHOU-REMAINS')!;
    const inhaler=effects.getObjectByName('Zhou Hai’s blue inhaler')!.clone();
    effects.removeFromParent(); pit.add(inhaler);
    pit.getObjectByName('pump_grate')!.rotation.x=.018;
    reel.add(pit);

    const pane=observationWindow.clone();
    reel.add(pane);
    box(pane,rubber,0,0,.09,6.39,1.59,.025);
    const cuff=group(pane,'Recorded sleeve',0,-.27,-.17);
    mesh(cuff,coatGeometry([[-.32,.086,.065,0],[-.25,.087,.067,0],[-.23,.080,.062,0],
      [.11,.103,.082,.016],[.29,.124,.100,.012],[.60,.14,.109,.02]],.059),fabric);
    oval(cuff,leather,0,-.37,0,.067,.11,.056);
    for(const y of [-.24,-.15]) rod(cuff,brass,[.015,y,-.061],[.015,y,-.071],.015);
    cable(cuff,ivory,[[.011,-.056,-.069],[.02,-.049,-.087],[.01,-.078,-.077]],.0024);

    const hall=group(reel,'Recorded main passage');
    const gate=group(hall,'Recorded surface hinge',19.06,0,-1.22);
    const leaf=exit.leaf.clone();
    leaf.getObjectByName('Mounted cast-iron wheel')!.visible=false;
    gate.add(leaf); hall.add(exit.stairs.clone());
    const keeper=group(leaf,'Keeper at the far jamb',.98,1.41,.22);
    rod(keeper,alloy,[-.23,0,0],[.23,0,0],.034);
    const hatch=group(hall,'Recorded loft',LOFT_X,3,LOFT_Z);
    const cover=northLoft.trapdoor.clone();
    cover.getObjectByName('Intact service cover plate')!.visible=true;
    hatch.add(cover);
    const recess=box(hatch,black,0,.48,0,1,.05,1);
    recess.receiveShadow=false;
    const worker=buildHuman('Recorded worker',true,hall), escort=buildHuman('Recorded escort',true,hall);
    worker.finishes[0].color.setHex(0x858882);
    const hat=items.get('ITEM-HARDHAT')!.object.clone();
    hat.rotation.set(-halfPi,0,0); hat.position.set(0,.122,.015); hat.scale.setScalar(1.21);
    worker.head.add(hat);
    batchHardware(cuff);
    let lastImage: CctvClip['image'] | undefined;
    function pose(image:CctvClip['image'],t:number) {
      if(image!==lastImage) {
        lastImage=image;
        pit.visible=image==='inhaler'; pane.visible=image==='cuff'; hall.visible=!pit.visible && !pane.visible;
        const [eye,aim,fov]:[XYZ,XYZ,number]=image==='inhaler'
          ? [CCTV_CHANNELS[3].eye,[9.48,.02,6.66],8]
          : image==='cuff' ? [CCTV_CHANNELS[2].eye,[.54,1.56,-4.17],8]
          : image==='hardhat' ? [CCTV_CHANNELS[0].eye,[9.5,1.65,-1.23],54]
          : [[14.67,2.38,1.58],[18.73,1.15,0],49];
        camera.position.set(...eye); camera.lookAt(...aim);
        camera.fov=fov; camera.updateProjectionMatrix();
      }
      if(image==='inhaler') {
        const roll=smoothstep(t,0,2.78);
        inhaler.position.set(-.48+.51*roll,.016+.006*Math.abs(Math.sin(roll*15)),-.99+.12*roll);
        inhaler.rotation.set(-halfPi,roll*5.8,-.26);
        lamp.intensity=t>3 ? .06 : 2.7;
        bounce.intensity=t>3 ? .045 : 1.3;
        return;
      }
      lamp.intensity=2.7; bounce.intensity=1.3;
      if(image==='cuff') {
        cuff.position.x=-.36+1.68*smoothstep(t,.18,3.78);
        cuff.rotation.z=-.82+.15*Math.sin(t*1.6);
        return;
      }
      const escorted=image==='hardhat';
      const walk=smoothstep(t,.05,escorted?2.85:2.5);
      hat.visible=escorted; worker.actor.visible=true; escort.actor.visible=escorted;
      worker.actor.rotation.y=escorted?Math.PI:-halfPi;
      escort.actor.rotation.y=Math.PI;
      if(escorted) {
        worker.actor.position.set(14.14,0,.61-4.15*walk);
        escort.actor.position.set(13.81,0,.02-4.16*walk);
      } else worker.actor.position.set(19.75-3.9*walk,0,.43+.22*walk);
      for(const person of [worker,escort]) for(const [i,leg] of person.legs.entries()) {
        const stride=Math.sin(walk*19+i*Math.PI);
        leg.hip.rotation.x=.38*stride; leg.knee.rotation.x=Math.max(0,-stride)*.42;
        person.arms[i].upper.rotation.x=-.24*stride;
      }
      cover.rotation.x=1.29*(1-smoothstep(t,2.9,3.75));
      gate.rotation.y=escorted?0:1.4*(1-smoothstep(t,1.95,2.93));
      keeper.position.x=.72+.29*smoothstep(t,3,3.18);
    }
    return {reel,camera,pose};
  }
  let recordings:ReturnType<typeof buildRecordings> | undefined;
  let consoleTarget:THREE.WebGLRenderTarget | undefined;
  const fieldPixels=new Uint8Array(CCTV_WIDTH*CCTV_HEIGHT*4);
  function renderCctvConsoleFrame(renderer:THREE.WebGLRenderer,source:CctvSource,state:MonitorState,screen:CctvScreen) {
    if(disposed) return;
    if(source.mode==='archive' && source.clip.image==='snow') {screen.draw(null,source,state); return;}
    consoleTarget??=new THREE.WebGLRenderTarget(CCTV_WIDTH,CCTV_HEIGHT,{generateMipmaps:false});
    let fieldScene=scene, camera:THREE.PerspectiveCamera;
    if(source.mode==='live') {
      const mount=control.mounts[source.channel];
      camera=mount.camera;
      camera.rotation.y=mount.baseYaw-clampCctvPan(source.pan);
    } else {
      recordings??=buildRecordings();
      recordings.pose(source.clip.image,source.playhead);
      fieldScene=recordings.reel; camera=recordings.camera;
    }
    if (source.mode==='live') {
      withAllGroundRoomsVisible(() => captureCamera(renderer,fieldScene,camera,consoleTarget!,control.bank,true));
    } else {
      captureCamera(renderer,fieldScene,camera,consoleTarget,control.bank,false);
    }
    // The console replaces the main view. Read its small, rate-limited field in this
    // paint so a pending GPU fence can never strand a newly selected input on snow.
    renderer.readRenderTargetPixels(consoleTarget,0,0,CCTV_WIDTH,CCTV_HEIGHT,fieldPixels);
    screen.draw(fieldPixels,source,state);
  }
  function moveInterlocks(dt:number) {
    for(const [i,lock] of duct.locks.entries()) {
      const locked=choice==='SEAL_BOTH' || choice===(i?'SEAL_SHEN':'SEAL_CHEN');
      lock.travel=clamp(lock.travel+(locked?1:-1)*dt*1.45,0,1);
      lock.lever.rotation.x=-.69+1.60*smoothstep(lock.travel,0,.68);
      lock.needle.rotation.z=1.28-2.92*smoothstep(lock.travel,.11,1);
      lock.bar.position.x=lock.x-.16+.16*smoothstep(lock.travel,.69,1);
    }
  }
  function setEndingFrame(frame:EndingFrame|null) {
    if(frame?.ending==='none') frame=null;
    endingFrame=frame;
    exit.set(frame?.door??0);exit.trap(frame);
    duct.viewport.setPresent(!(frame?.ending==='true_dawn_escape' && frame.seconds>=2.6));
    if(frame) actors.ending(frame);else actors.reset();
    const run=frame?.shenRun;
    runner.actor.visible=run!=null;
    if(run!=null) {
      // Start on the hinge side, pass the rain hood, then leave the landing for the trees.
      const x=22.11+7.89*run,z=-.92+.56*smoothstep(run,0,.26)-2.94*smoothstep(run,.50,1);
      const stride=Math.sin(run*34), fade=smoothstep(run,.78,1);
      runner.actor.position.set(x,stairHeight(x)+.035*Math.abs(stride),z);
      runner.actor.rotation.y=halfPi+.64*smoothstep(run,.45,.90);
      runner.torso.rotation.set(.26,-.055*stride,.045*Math.cos(run*34));
      for(const [i,leg] of runner.legs.entries()) {
        const step=i?stride:-stride;
        leg.hip.rotation.x=-.58*step;leg.knee.rotation.x=.12+.70*Math.max(0,step);
        runner.arms[i].upper.rotation.x=.44*step;runner.arms[i].lower.rotation.x=-.71;
      }
      // Distance haze also softens her coat as she passes behind the first trees.
      runner.finishes[0].color.setHex(0x424944).lerp(morningColor,fade*.75);
      for(const finish of rainFinishes) finish.opacity=smoothstep(run,0,.045)*(1-fade);
    }
    if(stationFog && nightColor) {
      const outside=frame?smoothstep(frame.camera.x,19.4,23.35)*frame.door:0;
      stationFog.color.lerpColors(nightColor,morningColor,outside);
      stationFog.density=THREE.MathUtils.lerp(nightDensity,.119,outside);
    }
  }
  function updatePowerVisuals(zones: Record<PowerZoneId,boolean>, blackoutActive: boolean, overloaded: boolean, dt: number,
    player?: XYZ) {
    invalidatePick();
    const elapsed = Math.max(0, dt);
    clock += elapsed;
    exit.update(elapsed);
    lights.power(zones, blackoutActive, overloaded, clock);
    control.power(!blackoutActive && zones.ZONE_CORRIDOR ? 1 : .006);
    const deckOn = zones.ZONE_DORM_ARC && !blackoutActive;
    archive.power(!blackoutActive && (zones.ZONE_CORRIDOR || deckOn), deckOn);
    dorm.infirmaryLight(blackoutActive);
    isolation.releaseLight(blackoutActive);
    for (const {id,lever,red,green} of power.switches) {
      const energized = zones[id] && !blackoutActive;
      lever.rotation.x = damp(lever.rotation.x, zones[id] ? -.81 : .76, 12, elapsed);
      green.emissiveIntensity = energized ? 1.95 : .025;
      red.emissiveIntensity = energized ? .025 : blackoutActive ? .08 : 1.34;
    }
    power.overloadLamp.emissiveIntensity=overloaded && !blackoutActive ? 1.45+1.16*Math.sin(clock*19) : .018;
    power.moveGrate(elapsed);
    power.motor.position.y=.28+(blackoutActive?0:.0022*Math.sin(clock*57));
    power.motor.rotation.z=blackoutActive?0:.0017*Math.sin(clock*49);
    exit.pilot.emissiveIntensity = zones.ZONE_EXIT_VALVE && !blackoutActive ? 1.84 : .035;
    duct.updateDoor(zones.ZONE_ISO && !blackoutActive,elapsed,player);
    dorm.update(elapsed); archive.cabinet.update(elapsed); duct.stash.update(elapsed);
    moveInterlocks(elapsed);
  }
  updatePowerVisuals({ZONE_CORRIDOR:true,ZONE_DORM_ARC:false,ZONE_ISO:false,ZONE_EXIT_VALVE:false},false,false,1);
  exit.set(0); exit.crank(0);
  return {
    colliders,interactables,getRoomAt,sightBlocked,isLookingAtObservationGlass,updatePowerVisuals,renderCctvConsoleFrame,
    buildProfile,
    loftColliders:loft.colliders, setTitleMonitorTime:control.setTitleMonitorTime,
    getCollidersAtElevation(y) { return y>=4.5 ? loft.colliders : colliders; },
    updateLoftState(state,dt,serviceOpen=state.playerInLoft) {
      loftServiceOpen = state.playerInLoft || serviceOpen;
      loft.update(state,dt); northLoft.service(serviceOpen,dt);
      if (loftServiceOpen && roomGroups['LOFT-08']) roomGroups['LOFT-08'].visible = true;
      invalidatePick();
    },
    getHidingSpotPose(id) {return hidingSpots.get(id) ?? null;},
    updateHorrorVisuals(horror,playerPos,playerForward,flashlightMode,dt,nowSec,shiftElapsedSec=nowSec) {
      invalidatePick();
      const room=getRoomAt(playerPos.x,playerPos.z,playerPos.y), elapsed=Math.max(0,dt);
      if (endingFrame) {
        setUndergroundLightsActive(true);
        applyRoomCulling(null, loftServiceOpen);
      } else if (exteriorMode && playerPos.x > 22.8) {
        const deepOut = playerPos.x > 25.2;
        setUndergroundLightsActive(!deepOut);
        applyRoomCulling(deepOut ? new Set<RoomId>() : new Set<RoomId>(['COR-02']), false);
      } else {
        setUndergroundLightsActive(true);
        const key = (room in ROOM_PVS ? room : 'COR-02') as keyof typeof ROOM_PVS;
        const showLoft = room === 'LOFT-08' || (loftServiceOpen && (room === 'COR-02' || playerPos.y > 2.4));
        applyRoomCulling(new Set<RoomId>(ROOM_PVS[key]), showLoft);
      }
      patrolling=horror.stalker.active;
      if(patrolling) {
        sightline.origin.fromArray(horror.stalker.position);
        sightline.origin.y+=1.53;
      }
      beamOrigin.value.copy(playerPos);beamAim.value.copy(playerForward).normalize();
      for(const patch of traces) patch.mesh.visible=flashlightMode==='uv' && room!=='LOFT-08' && patch.rooms.includes(room);
      dorm.rattle(horror.dormRattleSec ?? 0);
      lanternPass(endingFrame?0:horror.corridorLanternSec ?? 0);
      lights.horror(horror,nowSec,endingFrame);
      corridor.update(horror,elapsed,nowSec);
      duct.viewport.update(playerPos,elapsed);
      if(!endingFrame) actors.update(horror,elapsed,nowSec);
      control.update(horror,room==='CR-01',nowSec,shiftElapsedSec,withRoomVisible);
    },
    consumeLoftAudioCues:actors.consumeLoftAudioCues,setEndingFrame,setShenViewportState:duct.viewport.set,
    releaseIsolationDoorFromInside: duct.releaseFromInside,
    resetTransientVisuals(isolationPowered = false, playerPos) {
      control.setTitleMonitorTime(null);
      setEndingFrame(null);exit.reset();duct.viewport.reset();
      duct.restoreDoor(isolationPowered, playerPos);
      for(const mount of control.mounts) mount.camera.rotation.y=mount.baseYaw;
    },
    setDormLockerOpened:dorm.set,setArchiveCabinetOpened:archive.cabinet.set,setSecretStashOpened:duct.stash.set,
    setBulkheadChoice(value,immediate=false) {choice=value; if(immediate) {moveInterlocks(1);duct.viewport.restore();}},
    setExitWheelMounted(mounted) {exit.wheel.visible=mounted;},
    setExitDoorOpenProgress:exit.set,
    setExteriorPlayable(value) { exteriorMode = value; exit.setExteriorPlayable(value); },
    setExitCrankProgress:exit.crank,setPumpGrateOpened:power.setGrate,
    setItemCollected(id,value) {
      if(!items.has(id)) return;
      if(value) collected.add(id); else collected.delete(id);
      syncItem(id);
    },
    isPlayerInHidingSpot(pos,id,crouching) {
      if(getRoomAt(pos.x,pos.z)!==id) return false;
      for (const spot of hidingSpots.values()) {
        const [x,y,z]=spot.insidePos;
        if (spot.roomId===id && Math.abs(pos.x-x)<.29 && Math.abs(pos.z-z)<.29 &&
          (spot.style==='locker' || pos.y<y+.16)) return true;
      }
      if(!crouching) return false;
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
      scene.removeEventListener('childadded',fitHandheld);
      if(handheld) handheld.penumbra=originalPenumbra;
      setEndingFrame(null);
      root.removeFromParent();
      if (scene.environment===environment) {
        scene.environment=priorEnvironment; scene.environmentIntensity=priorIntensity;
      }
      // The cabinet finishes own the shared environment texture in disposeMeshResources below.
      hidingSpots.clear();
      control.dispose();corridor.dispose();consoleTarget?.dispose();
      if(recordings) root.add(recordings.reel);
      root.traverse(o=>{if(o instanceof THREE.SpotLight || o instanceof THREE.PointLight || o instanceof THREE.DirectionalLight) o.dispose();});
      disposeMeshResources(root);root.clear();
      items.clear();collected.clear();interactables.length=colliders.length=loft.colliders.length=traces.length=0;
    },
  };
}
