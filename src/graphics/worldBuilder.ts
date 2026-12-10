import * as THREE from 'three';
import { CIRCUIT_LIST, DOCUMENTS, TAPES } from '../data/truthTable';
import type { CircuitId, DocumentId, InteractableDef, OscilloscopeState, RoomId, TapeId, ThreatState } from '../types';
import { buildEvidenceModel } from './inspectViewer';
import {
  createAcousticFoamPBR, createBrushedMetalPBR, createConcreteFloorPBR, createConcretePBR,
  createCondensationAnomalyTexture, createCrtScreenTexture, createDocumentTexture, createGratePBR,
  createIndustrialTilePBR, createObservationGlassPBR, createPaperPBR, createRustedSteelPBR, createSignageTexture,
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

function paintedMap(w: number, h: number, paint: (ink: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  paint(canvas.getContext('2d')!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function curvedScreen(width: number, height: number, crown: number) {
  const geometry = new THREE.PlaneGeometry(width, height, 16, 10);
  const vertices = geometry.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const u = 2 * vertices.getX(i) / width, v = 2 * vertices.getY(i) / height;
    vertices.setZ(i, crown * (1 - u*u) * (1 - v*v));
  }
  geometry.computeVertexNormals();
  return geometry;
}

const securityViews = [
  { id: 'COR-02', eye: [5.46, 2.52, -1.84], aim: new THREE.Vector3(13.85, 1.03, .20) },
  { id: 'PWR-03', eye: [12.51, 2.75, 3.57], aim: new THREE.Vector3(7.72, 1.19, 7.43) },
] as const;

function renderSample(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
                      target: THREE.WebGLRenderTarget, cubeFace = 0) {
  const previous = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  const shadows = renderer.shadowMap.autoUpdate, dirty = renderer.shadowMap.needsUpdate, xr = renderer.xr.enabled;
  try {
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(target,cubeFace);
    if (!renderer.autoClear) renderer.clear();
    renderer.render(scene,camera);
  } finally {
    renderer.setRenderTarget(previous,face,mip);
    renderer.shadowMap.autoUpdate = shadows; renderer.shadowMap.needsUpdate = dirty;
    renderer.xr.enabled = xr;
  }
}

// The tube remembers the renderer that last drew its face. Capture between game
// frames, so a camera can never recursively render its own monitor.
function installSecurityFeed(scene: THREE.Scene, screen: THREE.Mesh, glass: THREE.MeshStandardMaterial) {
  const width = 192, height = 144;
  const texture = paintedMap(width, height, g => {
    g.fillStyle = '#171717'; g.fillRect(0, 0, width, height);
  });
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  glass.emissiveMap = texture;
  const ink = (texture.image as HTMLCanvasElement).getContext('2d')!;
  const image = ink.createImageData(width, height);
  const pixels = new Uint8Array(width * height * 4);
  const target = new THREE.WebGLRenderTarget(width, height, { colorSpace: THREE.SRGBColorSpace });
  const camera = new THREE.PerspectiveCamera(60, width / height, .12, 15);
  let seenBy: THREE.WebGLRenderer | undefined;
  let nextSample = 0, pending = false, disposed = false;
  screen.onAfterRender = (renderer, _scene, viewer) => {
    if (viewer !== camera) seenBy = renderer;
  };
  function expose(id: string, time: number, interference: number) {
    const field = Math.floor(time * 3);
    const rollingLine = (field * 17) % height;
    const sag = Math.sin(field * 2.31) > .79 ? 1 - interference * .19 : 1;
    for (let y = 0; y < height; y++) {
      const gain = sag * (y % 3 === 0 ? .82 : 1) * (1 - .12 * Math.abs(2*y/height - 1));
      const tear = Math.abs(y - rollingLine) < 3 ? Math.round(interference * 5) : 0;
      for (let x = 0; x < width; x++) {
        const src = ((height-1-y)*width + Math.min(x+tear,width-1))*4;
        const dst = (y*width+x)*4;
        const luma = .24*pixels[src] + .65*pixels[src+1] + .11*pixels[src+2];
        const grain = ((x*13 ^ y*7 ^ field*5) & 7) - 3;
        const value = 13 + gain * luma * 1.16 + grain;
        image.data[dst] = image.data[dst+1] = image.data[dst+2] = value;
        image.data[dst+3] = 255;
      }
    }
    ink.putImageData(image, 0, 0);
    ink.font = 'bold 11px monospace';
    ink.fillStyle = '#ddd'; ink.shadowColor = '#111'; ink.shadowBlur = 2;
    ink.fillText(id + '  /  SEQ', 7, 15);
    const clock = (23*3600 + 14*60 + Math.floor(time)) % 86400;
    const stamp = [Math.floor(clock/3600), Math.floor(clock/60)%60, clock%60]
      .map(v => String(v).padStart(2,'0')).join(':');
    ink.fillText(stamp, width-61, height-8);
    ink.shadowBlur = 0;
    texture.needsUpdate = true;
  }
  return {
    update(time: number, threat: ThreatState, inControlRoom: boolean) {
      const renderer = seenBy;
      seenBy = undefined;
      if (!renderer || !inControlRoom || !glass.emissiveIntensity || pending || time < nextSample) return;
      nextSample = time + 1/3;
      const feed = securityViews[Math.floor(time/5) % securityViews.length];
      camera.position.fromArray(feed.eye); camera.lookAt(feed.aim);
      renderSample(renderer,scene,camera,target);
      pending = true;
      const interference = Math.min(1, threat.level/100 + threat.cmosGlitch*.3);
      void renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, pixels).then(() => {
        if (!disposed) expose(feed.id, time, interference);
      }).catch(() => { nextSample = time + 1; }).finally(() => { pending = false; });
    },
    dispose() { disposed = true; seenBy = undefined; target.dispose(); },
  };
}

// A floor-height reflection of the actual pipes, lights and exit. Spread a bake
// over six visible frames, then reuse it until the lighting or blast door changes.
function installPuddleProbe(scene: THREE.Scene, pool: THREE.Mesh, water: THREE.MeshPhysicalMaterial) {
  const target = new THREE.WebGLCubeRenderTarget(128, { generateMipmaps:false });
  const probe = new THREE.CubeCamera(.06,16,target);
  probe.coordinateSystem = THREE.WebGLCoordinateSystem;
  probe.updateCoordinateSystem();
  let seenBy: THREE.WebGLRenderer | undefined;
  let face = 0, nextFace = 0;
  pool.onAfterRender = renderer => { seenBy = renderer; };
  return {
    invalidate(readyAt = 0) { face = 0; nextFace = readyAt; },
    update(time: number, inCorridor: boolean) {
      const renderer = seenBy;
      seenBy = undefined;
      if (!renderer || !inCorridor || face >= 6 || time < nextFace) return;
      if (face === 0) {
        pool.getWorldPosition(probe.position); probe.position.y += .055;
        probe.updateMatrixWorld(true);
      }
      nextFace = time + .09;
      pool.visible = false;
      try {
        renderSample(renderer,scene,probe.children[face] as THREE.PerspectiveCamera,target,face);
      } finally {
        pool.visible = true;
      }
      if (++face === 6) {
        if (water.envMap === target.texture) target.texture.needsPMREMUpdate = true;
        else { water.envMap = target.texture; water.needsUpdate = true; }
      }
    },
    dispose() { seenBy = undefined; target.dispose(); },
  };
}

// Keep animation pivots and pick targets intact. Repeated hardware within a bay
// (keys, bolts, radiator fins, tray rungs) shares one draw call per finish.
function batchHardware(parent: Parent, fixedFrames: ReadonlySet<Parent>) {
  const batches = new Map<string, {part: THREE.Mesh; matrix: THREE.Matrix4}[]>();
  const inverse = parent.matrixWorld.clone().invert();
  function collect(child: THREE.Object3D) {
    if (child instanceof THREE.Group) {
      if (fixedFrames.has(child)) child.children.forEach(collect);
      else batchHardware(child, fixedFrames);
      return;
    }
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh || child.name ||
        Array.isArray(child.material) || child.material.transparent || child.children.length) return;
    const matrix = new THREE.Matrix4().multiplyMatrices(inverse,child.matrixWorld);
    const cell = [Math.round(matrix.elements[12]/5), Math.round(matrix.elements[14]/5)];
    const key = [child.geometry.uuid, child.material.uuid, child.castShadow, child.receiveShadow, ...cell].join('/');
    const batch = batches.get(key);
    const member = {part:child, matrix};
    if (batch) batch.push(member); else batches.set(key, [member]);
  }
  parent.children.forEach(collect);
  for (const members of batches.values()) {
    if (members.length < 2) continue;
    const first = members[0].part;
    const instances = new THREE.InstancedMesh(first.geometry, first.material, members.length);
    instances.castShadow = first.castShadow;
    instances.receiveShadow = first.receiveShadow;
    members.forEach(({part,matrix}, index) => {
      instances.setMatrixAt(index, matrix);
      part.removeFromParent();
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
  const enamel = new THREE.MeshStandardMaterial({ color: 0x90372a, metalness: .34, roughness: .33 });
  const kraft = createPaperPBR();
  kraft.color.set(0xae8967);
  const insulation = createConcretePBR();
  insulation.color.set(0xb2b2a0);
  insulation.bumpScale = .004;
  const cube = new THREE.BoxGeometry(), round = new THREE.CylinderGeometry(1, 1, 1, 20);
  const sphere = new THREE.SphereGeometry(1, 20, 14), face = new THREE.PlaneGeometry();
  const rivet = new THREE.SphereGeometry(1,10,6), pin = new THREE.CylinderGeometry(1,1,1,12);
  const axisY = new THREE.Vector3(0, 1, 0);
  const tau = Math.PI * 2;
  const random = seededRandom(7001);
  const ringGeometries = new Map<string, THREE.TorusGeometry>();
  const fixedFrames = new Set<Parent>();
  function fixedFrame(p: Parent, name: string, x=0, y=0, z=0) {
    const frame=group(p,name,x,y,z);
    fixedFrames.add(frame);
    return frame;
  }

  function box(p: Parent, m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
    const part = mesh(p, cube, m, x, y, z);
    part.scale.set(w, h, d);
    return part;
  }
  function ellipsoid(p: Parent, m: THREE.Material, x: number, y: number, z: number, rx: number, ry: number, rz: number) {
    const part = mesh(p, Math.max(rx,ry,rz)<=.05 ? rivet : sphere, m, x, y, z);
    part.scale.set(rx, ry, rz);
    return part;
  }
  function rod(p: Parent, m: THREE.Material, a: XYZ, b: XYZ, radius: number) {
    const delta = new THREE.Vector3(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
    const part = mesh(p, radius<=.045 ? pin : round, m, (a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2);
    part.scale.set(radius, delta.length(), radius);
    part.quaternion.setFromUnitVectors(axisY, delta.normalize());
    return part;
  }
  function torus(p: Parent, m: THREE.Material, x: number, y: number, z: number, radius: number, tube: number) {
    const key = radius + '/' + tube;
    let geo = ringGeometries.get(key);
    if (!geo) {
      geo = new THREE.TorusGeometry(radius, tube, 6, radius > .3 ? 72 : 32);
      ringGeometries.set(key, geo);
    }
    return mesh(p, geo, m, x, y, z);
  }
  function cable(p: Parent, m: THREE.Material, points: XYZ[], radius: number, segments = points.length*4) {
    const path = new THREE.CatmullRomCurve3(points.map(v => new THREE.Vector3(...v)));
    return mesh(p, new THREE.TubeGeometry(path, segments, radius, 6, false), m);
  }
  function turned(profile: [number, number][], sides = 24) {
    return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), sides);
  }
  function printSurface(p: Parent, tex: THREE.Texture, x: number, y: number, z: number, w: number, h: number) {
    const part = mesh(p, face, new THREE.MeshStandardMaterial({ map: tex, roughness: .74 }), x, y, z);
    part.scale.set(w, h, 1);
    part.castShadow = false;
    return part;
  }
  function stockLabelMap(title: string, line: string) {
    return paintedMap(256, 80, g => {
      g.fillStyle = '#c0b69b'; g.fillRect(0,0,256,80);
      g.fillStyle = '#433e33'; g.font = 'bold 26px monospace'; g.fillText(title,9,31,237);
      g.fillRect(9,40,237,2); g.font = '19px monospace'; g.fillText(line,9,66,237);
    });
  }
  function stockLabel(p: Parent, title: string, line: string, x: number, y: number, z: number, w: number, h: number) {
    return printSurface(p,stockLabelMap(title,line),x,y,z,w,h);
  }
  const paint = paintedMap(256, 64, g => {
    g.fillStyle = '#aba05b'; g.fillRect(0,0,256,64);
    g.fillStyle = '#323530';
    for (let x = -128; x < 256; x += 128) {
      g.beginPath(); g.moveTo(x,0); g.lineTo(x+64,0); g.lineTo(x+112,64); g.lineTo(x+48,64); g.fill();
    }
    const wear = seededRandom(71);
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 1200; i++) g.fillRect(wear()*256,wear()*64,1+wear()**3*14,1+wear()*2);
  });
  paint.wrapS = THREE.RepeatWrapping;
  const hazardPaint = new THREE.MeshStandardMaterial({ map:paint, roughness:.88, alphaTest:.44 });
  function floorStripe(p: Parent, x: number, z: number, length: number, width: number, yaw = 0) {
    const geo = new THREE.PlaneGeometry(length, width);
    const uv = geo.attributes.uv;
    for (let i=0; i<uv.count; i++) uv.setX(i,uv.getX(i)*length/(4*width));
    const strip = mesh(p, geo, hazardPaint, x,.003,z);
    strip.rotation.set(-Math.PI/2,yaw,0,'YXZ');
    strip.castShadow = false;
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
    mesh(p,curvedScreen(.66,.385,.021),screen,offset,.36,.276);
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

  const leads = group(root,'BNC patch leads');
  box(leads,steel,2.53,.87,-3.872,.35,.115,.046);
  for (let ch=0; ch<2; ch++) {
    const x=.63+ch*.13, jack=2.44+ch*.16;
    // Bayonet shells meet the original front-panel sockets. The service loops
    // lie on the desk, rising one cable diameter on each turn.
    rod(leads,alloy,[x,.92,-3.105],[x,.92,-3.057],.023);
    rod(leads,ch ? copper : rubber,[x,.92,-3.06],[x,.92,-3.019],.017);
    const points: XYZ[] = [[x,.92,-3.025],[x+.024,.877,-2.966],[x+.23,.833,-2.86-ch*.034],[1.5,.832,-2.85-ch*.061]];
    for (let i=0;i<=20;i++) {
      const a=i*tau/12;
      points.push([1.88+ch*.34+.185*Math.sin(a),.831+i*.0015,-3.22-ch*.19+.213*Math.cos(a)]);
    }
    points.push([2.2+ch*.17,.838,-3.68],[jack,.853,-3.77],[jack,.876,-3.812]);
    cable(leads,rubber,points,.008,85);
    rod(leads,brass,[jack,.876,-3.856],[jack,.876,-3.83],.028);
    rod(leads,alloy,[jack,.876,-3.84],[jack,.876,-3.808],.019);
  }
  const mug = group(root,'Glazed stoneware coffee mug',-.97,.822,-3.25);
  const coffee = new THREE.MeshStandardMaterial({color:0x3a2519,roughness:.19});
  mesh(mug,turned([[.035,0],[.046,.006],[.050,.091],[.053,.103],[.051,.107],
    [.046,.106],[.044,.096],[.040,.017],[0,.017]]),ceramic);
  cable(mug,ceramic,[[-.045,.086,0],[-.077,.082,0],[-.082,.054,0],[-.072,.031,0],[-.046,.029,0]],.008);
  rod(mug,coffee,[0,.061,0],[0,.063,0],.0435);
  torus(mug,coffee,0,.078,0,.0444,.0014).rotation.x=Math.PI/2;
  const stain = mesh(mug,new THREE.TorusGeometry(.043,.0022,4,32,5.33),coffee,.11,.001, .037);
  stain.rotation.x=-Math.PI/2; stain.scale.y=.92;
  const clipboard = group(root,'Shift clipboard',-2.51,.824,-3.27);
  clipboard.rotation.y=-.24;
  box(clipboard,kraft,0,.005,0,.235,.010,.324);
  const check = stockLabel(clipboard,'WATCH LOG','AIR / TEMP / HUM',0,.012,-.076,.20,.104);
  check.rotation.x=-Math.PI/2;
  box(clipboard,ceramic,0,.009,.043,.20,.005,.15);
  for (let i=0;i<6;i++) box(clipboard,kraft,0,.012,.001+i*.020,.166,.001,.002);
  box(clipboard,alloy,0,.018,-.138,.104,.014,.044);
  rod(clipboard,rubber,[.156,.008,-.089],[.183,.008,.047],.006);
  rod(clipboard,brass,[.183,.008,.047],[.186,.007,.061],.0034);

  const monitor = group(root,'Wall-mounted CCTV monitor',3.80,1.87,-3.59);
  box(root,steel,3.80,1.76,-3.868,.29,.36,.045);
  rod(root,alloy,[3.8,1.65,-3.85],[3.8,1.65,-3.59],.045);
  monitor.rotation.set(.075,-.30,0,'YXZ');
  box(monitor,olive,0,0,-.03,.94,.72,.41);
  box(monitor,steel,0,.009,.186,1.00,.77,.091);
  box(monitor,rubber,-.018,.034,.237,.852,.637,.045);
  const cctvGlass = new THREE.MeshStandardMaterial({color:0x17201e,emissive:0xf2f4f2,roughness:.22,metalness:.14});
  const cctvFace = mesh(monitor,curvedScreen(.80,.59,.03),cctvGlass,-.018,.034,.262);
  cctvFace.name='Security CRT glass'; cctvFace.castShadow=false;
  const security = installSecurityFeed(scene,cctvFace,cctvGlass);
  for (let i=0;i<12;i++) box(monitor,rubber,-.345+i*.063,.364,-.032,.019,.008,.221);
  stockLabel(monitor,'CCTV / 2 CH','AUTO SEQUENCE',-.242,-.319,.234,.241,.066);
  for (const x of [.283,.381]) controlKnob(monitor,x,-.321,.228,.027);

  const weave = paintedMap(64,32,g => {
    g.fillStyle='#343932'; g.fillRect(0,0,64,32);
    for (const side of [-1,1]) for (let x=-64;x<128;x+=16) {
      g.strokeStyle=side>0?'#63665b':'#484d48'; g.lineWidth=4;
      g.beginPath(); g.moveTo(x,0); g.lineTo(x+side*32,32); g.stroke();
    }
  });
  weave.wrapS=weave.wrapT=THREE.RepeatWrapping; weave.repeat.set(54,2);
  const braid = new THREE.MeshStandardMaterial({map:weave,bumpMap:weave,bumpScale:.0008,metalness:.21,roughness:.63});
  const trunk = group(root,'Braided console cable loom',-3.36,0,0);
  for (let i=0;i<4;i++) {
    const offset=(i-1.5)*.051;
    cable(trunk,braid,[[1.08+offset,.35,-3.46],[.96+offset,.047,-3.22],[.29+offset,.03,-2.66],
      [offset,.029,-1.46],[offset,.03,.43],[-.18+offset,.029,1.34],[-.82,.033,1.97+offset],[-1.11,.27,2.21+offset]],.023,44);
  }
  const rampSection = new THREE.Shape();
  rampSection.moveTo(-.34,0); rampSection.lineTo(-.166,.078); rampSection.lineTo(.166,.078);
  rampSection.lineTo(.34,0); rampSection.closePath();
  const rampShell = new THREE.ExtrudeGeometry(rampSection,{depth:.49,bevelEnabled:false});
  for (const z of [-1.18,.22]) {
    mesh(trunk,rampShell,rubber,0,.002,z-.245);
    box(trunk,olive,0,.082,z,.225,.012,.473);
    for (let i=0;i<7;i++) box(trunk,rubber,0,.090,z-.19+i*.063,.182,.006,.011);
  }

  const vent = group(root,'Ceiling exhaust louver',2.05,3.19,1.66);
  box(vent,rubber,0,-.023,0,.98,.046,.90);
  for (const side of [-1,1]) {
    box(vent,steel,side*.477,-.092,0,.054,.14,.93);
    box(vent,alloy,0,-.092,side*.444,.91,.14,.042);
  }
  const fan = group(vent,'Exhaust impeller',0,-.091,0);
  const blade = new THREE.Shape();
  blade.moveTo(.044,-.03); blade.quadraticCurveTo(.18,-.065,.355,-.015);
  blade.quadraticCurveTo(.395,.06,.306,.136); blade.quadraticCurveTo(.18,.045,.044,.038); blade.closePath();
  const airfoil = new THREE.ExtrudeGeometry(blade,{depth:.009,bevelEnabled:false,curveSegments:6});
  airfoil.rotateX(-Math.PI/2+.16);
  for (let i=0;i<6;i++) mesh(fan,airfoil,olive).rotation.y=i*tau/6;
  rod(fan,alloy,[0,-.035,0],[0,.03,0],.074);
  for (let i=0;i<8;i++) box(vent,alloy,0,-.164,-.366+i*.104,.91,.018,.032).rotation.x=-.44;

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
  function gauge(p: Parent, x: number, y: number, z: number, r: number, unit: string, maximum: number,
                 workingRange?: [number, number]) {
    const dial = group(p, unit + ' gauge', x, y, z);
    rod(dial, alloy, [0,0,-.04], [0,0,0], r*1.10);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#c2bda4'; g.fillRect(0, 0, 256, 256);
    g.translate(128,128); g.strokeStyle = g.fillStyle = '#33392e';
    g.textBaseline='middle'; g.textAlign='center'; g.font='17px monospace';
    if (workingRange) {
      g.beginPath(); g.strokeStyle='#596c4a'; g.lineWidth=8;
      const angle=(v:number)=>(v/maximum-.5)*Math.PI*1.42-Math.PI/2;
      g.arc(0,0,98,angle(workingRange[0]),angle(workingRange[1])); g.stroke(); g.strokeStyle='#33392e';
    }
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

  const bottle = group(root,'Wall-mounted dry powder extinguisher',11.78,.49,1.92);
  bottle.rotation.y=Math.PI;
  box(bottle,steel,0,.36,-.14,.22,.58,.047);
  const tank = turned([[.073,.007],[.106,.015],[.116,.046],[.116,.472],[.112,.514],
    [.091,.548],[.042,.57],[.031,.59]],28);
  mesh(bottle,tank,enamel);
  torus(bottle,rubber,0,.055,0,.115,.007).rotation.x=Math.PI/2;
  torus(bottle,alloy,0,.19,0,.117,.008).rotation.x=Math.PI/2;
  mesh(bottle,new THREE.CylinderGeometry(.117,.117,.143,18,1,true,-.72,1.44),
    new THREE.MeshStandardMaterial({map:stockLabelMap('ABC / 4 kg','DRY POWDER'),roughness:.65}),0,.35,0).castShadow=false;
  rod(bottle,brass,[0,.568,0],[0,.658,0],.038);
  rod(bottle,brass,[0,.614,.022],[.032,.63,.094],.017);
  gauge(bottle,.034,.636,.099,.042,'bar',24,[8,16]).rotation.z=.11;
  for (const y of [.659,.704])
    box(bottle,enamel,-.05,y,0,.19,.020,.035).rotation.z=y>.69 ? -.12 : .09;
  torus(bottle,brass,.067,.655,.04,.023,.003);
  cable(bottle,rubber,[[.034,.635,-.017],[.13,.611,-.033],[.152,.49,-.034],
    [.145,.32,-.026],[.138,.207,.017]],.013);
  rod(bottle,rubber,[.138,.217,.016],[.138,.131,.047],.022);
  floorStripe(root,16.48,0,2.28,.085,Math.PI/2);
  for (const side of [-1,1]) floorStripe(root,16.10,side*1.18,.84,.055);

  const transformer = group(root, 'Oil-cooled step-down transformer', 7.56,0,7.48);
  box(transformer, concrete, 0,.12,0,3.18,.24,1.88);
  box(transformer, olive, 0,.97,0,2.69,1.46,1.25);
  box(transformer, steel, 0,1.73,0,2.82,.12,1.40);
  for (const side of [-1,1]) for (let i=0; i<24; i++)
    box(transformer, olive, -1.27+i*.11,.97,side*.716,.034,1.25,.27);
  for (const side of [-1,1]) {
    floorStripe(transformer,0,side*1.034,3.53,.073);
    floorStripe(transformer,side*1.73,0,1.99,.073,Math.PI/2);
  }
  const skirts: [number,number][]=[[.083,0],[.091,.030]];
  for (let i=0;i<5;i++) {
    const y=.035+i*.084, r=.155-i*.009;
    skirts.push([.074,y],[r,y+.008],[r+.003,y+.019],[.085,y+.047],[.071,y+.058]);
  }
  skirts.push([.069,.492],[.051,.511]);
  const bushing=turned(skirts);
  for (const x of [-.89,0,.89]) {
    mesh(transformer,bushing,ceramic,x,1.77,0);
    rod(transformer,alloy,[x,1.784,0],[x,1.813,0],.122);
    rod(transformer,brass,[x,2.269,0],[x,2.299,0],.065);
    rod(transformer, copper, [x,2.28,0], [x,2.46,0], .046);
    rod(transformer, copper, [x,2.43,0], [x,2.43,1.38], .035);
  }
  sign(transformer,'T-03','降压变压器','OIL IMMERSED / 630 kVA',0,1.15,-.87,Math.PI,.95);
  for (const z of [-.39,.37]) {
    box(transformer,copper,1.392,.95,z,.014,1.45,.062);
    box(transformer,copper,1.437,.236,z,.104,.018,.062);
    box(transformer,copper,1.382,1.68,z,.052,.103,.084);
    rod(transformer,brass,[1.394,1.681,z],[1.422,1.681,z],.024);
    rod(transformer,alloy,[1.47,.245,z],[1.47,.267,z],.026);
  }
  collider(7.56,7.48,3.18,1.88,'transformer');
  for (let i=0; i<3; i++) {
    const x=5.33+i*.21;
    rod(root, i===0?copper:steel, [x,.29,8.78], [x,2.75,8.78], .078);
    rod(root, steel, [x,2.75,8.78], [x,2.75,4.32], .078);
    wheel(root, x,1.24,8.62,.10).rotation.y=Math.PI;
  }
  const manifold = group(root,'Coolant supply and return manifold',5.33,0,4.98);
  manifold.rotation.y=Math.PI/2;
  rod(manifold,copper,[-.53,1.27,.018],[.66,1.27,.018],.064);
  const pressureNeedles: THREE.Group[]=[];
  for (const x of [-.33,.27]) {
    box(manifold,steel,x,1.32,-.188,.123,.69,.036);
    rod(manifold,alloy,[x,1.28,-.183],[x,1.28,.032],.043);
    rod(manifold,brass,[x,1.30,.018],[x,1.63,.018],.034);
    rod(manifold,alloy,[x,1.63,.013],[x,1.63,.098],.056);
    pressureNeedles.push(gauge(manifold,x,1.63,.137,.125,'bar',12,[3,8]));
    wheel(manifold,x,1.269,.222,.088);
  }
  rod(manifold,steel,[.66,1.27,.018],[.66,2.75,.018],.058);
  rod(manifold,copper,[-.53,.044,.018],[-.53,1.27,.018],.045);
  slabBox(grate, 7.55,.017,6.08,2.88,.034,.64,1.36);
  for (const z of [5.75,6.41]) box(root, alloy, 7.55,.024,z,2.92,.034,.034);
  evidence('ITEM-BADGE', 8.30,.032,5.71,-Math.PI/2,-.24);
  const powerBench = bench(11.26,8.45,2.45,.92);
  evidence('DOC-03', 11.28,.827,8.37,-Math.PI/2,Math.PI+.13);
  const fuseRack = group(powerBench,'Spare cartridge fuses',-.77,.821,.14);
  fuseRack.rotation.y=Math.PI-.12;
  box(fuseRack,olive,0,.025,0,.50,.05,.21);
  for (const side of [-1,1]) box(fuseRack,alloy,side*.228,.104,0,.025,.156,.20);
  box(fuseRack,steel,0,.176,0,.48,.029,.096);
  const fuseGlass=new THREE.MeshStandardMaterial({color:0xc2d5ce,metalness:.16,roughness:.13,
    transparent:true,opacity:.27,depthWrite:false});
  for (let i=0;i<5;i++) {
    const x=(i-2)*.081;
    rod(fuseRack,alloy,[x,.054,0],[x,.087,0],.025);
    rod(fuseRack,alloy,[x,.218,0],[x,.247,0],.025);
    rod(fuseRack,fuseGlass,[x,.085,0],[x,.22,0],.024).castShadow=false;
    rod(fuseRack,copper,[x-.008,.085,0],[x+.008,.22,0],.0038);
  }
  stockLabel(fuseRack,'HRC / SPARES','250 V',0,.050,.107,.211,.059);
  const wrench = new THREE.Shape();
  wrench.moveTo(-.027,-.133); wrench.quadraticCurveTo(-.023,-.171,.011,-.157);
  wrench.quadraticCurveTo(.034,-.147,.015,-.112); wrench.lineTo(.015,.081);
  wrench.lineTo(.047,.112); wrench.lineTo(.039,.15); wrench.lineTo(.021,.161);
  wrench.lineTo(.021,.128); wrench.lineTo(-.006,.116); wrench.lineTo(-.026,.134);
  wrench.lineTo(-.022,.164); wrench.quadraticCurveTo(-.065,.14,-.044,.10);
  wrench.lineTo(-.014,.077); wrench.lineTo(-.012,-.105); wrench.closePath();
  const eye = new THREE.Path(); eye.absarc(-.003,-.134,.013,0,tau,true); wrench.holes.push(eye);
  const oiled = new THREE.MeshStandardMaterial({color:0x696a58,metalness:.88,roughness:.22,roughnessMap:alloy.roughnessMap});
  const tool=mesh(powerBench,new THREE.ExtrudeGeometry(wrench,{depth:.007,bevelSize:.0017,
    bevelThickness:.0017,bevelSegments:1,curveSegments:8}),oiled,.71,.826,-.073);
  tool.rotation.set(-Math.PI/2,-.65,0,'YXZ');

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
  const canister = turned([[0,0],[.184,0],[.192,.006],[.19,.015],[.19,.056],
    [.196,.060],[.196,.070],[.184,.074],[.171,.065],[.13,.065],[.127,.069],[0,.069]],32);
  const shelfMarks = ['ALIGNMENT','ROOM TONE','LEADER'];
  for (const [bank,z] of [-4.35,-6.24,-8.18].entries()) {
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
    for (let i=0;i<(bank===1?3:2);i++) {
      const carton=fixedFrame(cabinet,'Reel transit carton',-.285+i*.021,1.64+i*.133,-.07+i*.036);
      carton.rotation.y=-.08+.065*i+.035*bank;
      box(carton,kraft,0,.065,0,.53,.13,.48);
      box(carton,kraft,0,.116,0,.54,.03,.49);
      box(carton,olive,-.14,.133,0,.038,.004,.487);
      if(i===0) stockLabel(carton,shelfMarks[bank],'7 IN / 19 cm/s',.056,.071,.242,.239,.073);
    }
    for(let i=0;i<=bank%2;i++) mesh(cabinet,canister,alloy,.33,1.64+i*.074,-.24);
    const tin=group(cabinet,'Labeled magnetic tape canister',.30,1.837,.113);
    tin.rotation.x=-.12;
    mesh(tin,canister,olive,0,0,-.036).rotation.x=Math.PI/2;
    stockLabel(tin,'1/4 IN  /  '+String(bank+1).padStart(2,'0'),shelfMarks[bank],0,0,.038,.237,.080);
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
  const lamp=group(root,'Archive task lamp',8.80,2.29,-8.86);
  box(lamp,steel,0,0,0,.179,.253,.054);
  for(const side of [-1,1]) {
    const x=side*.034;
    rod(lamp,olive,[x,-.023,.024],[x+.30,.16,.56],.018);
    rod(lamp,alloy,[x+.30,.16,.56],[x-.36,.081,1.21],.015);
  }
  for(const [x,y,z] of [[0,-.023,.034],[.30,.16,.56],[-.36,.081,1.21]]) {
    rod(lamp,brass,[x-.061,y,z],[x+.061,y,z],.047);
  }
  cable(lamp,rubber,[[0,.007,.034],[.13,.024,.33],[.3,.128,.56],[-.06,.065,.90],[-.36,.08,1.21]],.009);
  cable(lamp,steel,[[-.36,.081,1.21],[-.46,.091,1.34],[-.55,.028,1.51],[-.55,-.10,1.52]],.023);
  const shade=group(lamp,'Spun tungsten reflector',-.55,-.106,1.52);
  const reelFocus=new THREE.Vector3(8.18,1.32,-7.89);
  shade.quaternion.setFromUnitVectors(new THREE.Vector3(0,-1,0),
    reelFocus.clone().sub(lamp.position).sub(shade.position).normalize());
  mesh(shade,turned([[.159,-.132],[.163,-.126],[.15,-.098],[.092,-.036],[.046,.013],[.036,.04]]),olive);
  mesh(shade,turned([[.034,.026],[.087,-.043],[.145,-.103],[.157,-.13]]),ceramic);
  const lampBulb=new THREE.MeshStandardMaterial({color:0xd3caba,emissive:0xffcc8b,roughness:.28});
  ellipsoid(shade,lampBulb,0,-.066,0,.044,.057,.044);

  const scuffs=paintedMap(256,512,g=>{
    const grit=seededRandom(1404);
    for(let i=0;i<11;i++) {
      const t=i/10;
      g.save(); g.translate(47+159*t+(i%2?12:-12),485-456*t);
      g.rotate(.23+.28*Math.sin(t*4)+(i%2?.18:-.12));
      for(let j=0;j<95;j++){
        const y=grit()*30-15, x=(grit()-.5)*(13-.016*y*y);
        g.fillStyle=j%4?'#403d3219':'#b7ac8d26';
        g.fillRect(x,y,.5+grit()*2,2+grit()**2*10);
      }
      g.restore();
    }
    // A trolley turned here. Dust has collected along the outside of the two arcs.
    for(let i=0;i<35;i++) {
      const offset=grit()*5+(i%2)*38;
      g.beginPath(); g.moveTo(101+offset,265+grit()*10);
      g.bezierCurveTo(109+offset,197,179+offset,148,173+offset,60+grit()*19);
      g.lineWidth=.3+grit()*.9; g.strokeStyle=i%3?'#4e4a3c0c':'#cfbea418'; g.stroke();
    }
  });
  const trail=mesh(root,face,new THREE.MeshStandardMaterial({map:scuffs,roughness:.95,
    transparent:true,depthWrite:false}),9.53,.004,-5.53);
  trail.name='Dust scuffs towards evidence bench';
  trail.rotation.x=-Math.PI/2; trail.scale.set(2.64,3.91,1); trail.castShadow=false;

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
    const mount=fixedFrame(ring,'Resonator shoe',x,.09,z);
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
  const boom=group(root,'Suspended condenser microphone',0,0,ringZ);
  box(boom,steel,-.72,3.485,-.31,.24,.13,.20);
  rod(boom,brass,[-.72,2.61,-.392],[-.72,2.61,-.226],.076);
  rod(boom,steel,[-1.03,2.719,-.447],[-.72,2.60,-.31],.025);
  ellipsoid(boom,rubber,-1.0,2.707,-.43,.087,.067,.079);
  cable(boom,rubber,[[-.78,3.40,-.34],[-.79,2.68,-.35],[-.65,2.56,-.32],
    [-.31,2.41,-.15],[.055,2.48,.04],[.03,2.34,.025]],.009);
  for (const y of [2.13,2.235]) {
    torus(boom,alloy,.03,y,.025,.078,.006).rotation.x=Math.PI/2;
    for(let i=0;i<4;i++) {
      const a=i*tau/4;
      rod(boom,rubber,[.03+.076*Math.cos(a),y,.025+.076*Math.sin(a)],
        [.03+.037*Math.cos(a+.6),y-.038,.025+.037*Math.sin(a+.6)],.004);
    }
  }
  rod(boom,alloy,[-.09,2.36,-.024],[-.048,2.13,.025],.009);
  rod(boom,olive,[.03,2.086,.025],[.03,2.252,.025],.041);
  for(let i=0;i<6;i++) torus(boom,rubber,.03,2.006+i*.015,.025,.052,.0032).rotation.x=Math.PI/2;

  const guideLens = new THREE.MeshStandardMaterial({color:0x592626,emissive:0xb92a32,roughness:.35});
  const guides=group(root,'Subgrate alignment guides',0,0,ringZ);
  for (let i=0;i<4;i++) {
    const rail=fixedFrame(guides,'Recessed guide rail');
    rail.rotation.y=.14+i*tau/4;
    box(rail,steel,0,-.159,2.04,.092,.046,1.36);
    for(let j=0;j<4;j++) box(rail,guideLens,0,-.133,1.53+j*.332,.022,.009,.254);
  }
  const vapor = paintedMap(128,48,g=>{
    const noise=seededRandom(507);
    for(let i=0;i<38;i++) {
      const x=22+noise()*84, y=24+(noise()-.5)*13;
      g.save(); g.translate(x,y); g.scale(10+noise()*14,3+noise()*8);
      const plume=g.createRadialGradient(0,0,0,0,0,1);
      plume.addColorStop(0,'#e1e9e23a'); plume.addColorStop(1,'#a9b8b500');
      g.fillStyle=plume; g.fillRect(-1,-1,2,2); g.restore();
    }
  });
  const haze = new THREE.MeshBasicMaterial({map:vapor,color:0xa6b8b4,transparent:true,
    depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true});
  const mist = new THREE.InstancedMesh(face,haze,16);
  mist.name='Acoustic mist'; mist.position.z=ringZ; mist.visible=false;
  mist.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mist.boundingSphere=new THREE.Sphere(new THREE.Vector3(),2.65);
  root.add(mist);
  const drift=seededRandom(534);
  const wisps=Array.from({length:mist.count},(_,i)=>({
    angle:i*tau/mist.count,radius:.99+drift()*.63,height:.084+drift()*.09,
    speed:(i%2?1:-1)*(.032+drift()*.025),width:.7+drift()*.49,
  }));
  function driftMist(level:number, time:number) {
    mist.visible=level>40;
    if(!mist.visible) return;
    haze.opacity=.055+.19*THREE.MathUtils.smoothstep(level,40,90);
    wisps.forEach((w,i)=>{
      const a=w.angle+time*w.speed, r=w.radius+.085*Math.sin(time*.36+i);
      placement.position.set(r*Math.sin(a),w.height+.025*Math.sin(time*.52+i),r*Math.cos(a));
      placement.rotation.set(-.57+.12*Math.sin(a),a,0,'YXZ');
      placement.scale.set(w.width,.22,1); placement.updateMatrix();
      mist.setMatrixAt(i,placement.matrix);
    });
    mist.instanceMatrix.needsUpdate=true;
  }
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
  const cameraLens=new THREE.MeshPhysicalMaterial({color:0x22292b,roughness:.09,metalness:.19,clearcoat:1});
  for(const feed of securityViews) {
    const [x,y,z]=feed.eye;
    const head=group(root,feed.id+' surveillance camera',x,y,z);
    head.lookAt(feed.aim);
    box(head,olive,0,.009,-.161,.157,.139,.255);
    box(head,steel,0,.088,-.102,.185,.014,.318);
    rod(head,rubber,[0,0,-.054],[0,0,-.007],.049);
    rod(head,cameraLens,[0,0,-.010],[0,0,-.003],.032);
    const boss=head.localToWorld(new THREE.Vector3(0,.088,-.18));
    rod(root,alloy,[boss.x,boss.y,boss.z],[boss.x,feed.id==='COR-02'?2.98:3.18,boss.z],.025);
  }
  const leakX=10.20, leakZ=.20;
  // Branch off the insulated main. The open union, drop and impact share a plumb line.
  pipeRun([leakX,2.65,1.13],[leakX,2.65,leakZ],.042,copper);
  rod(root,copper,[leakX,2.65,leakZ],[leakX,2.38,leakZ],.028);
  rod(root,brass,[leakX,2.415,leakZ],[leakX,2.445,leakZ],.057);
  for(const x of [11.86,15.67]) {
    const valve=group(root,'Pressure relief takeoff',x,2.49,1.69);
    valve.rotation.y=Math.PI;
    rod(valve,steel,[0,.26,0],[0,-.17,0],.046);
    rod(valve,brass,[0,-.119,-.064],[0,-.119,.19],.066);
    wheel(valve,0,-.119,.34,.148);
  }
  for(const x of [5.9,9.35,12.75,16.13]) {
    for(let i=0;i<3;i++) {
      const z=1.13+i*.29;
      torus(root,steel,x,2.65+i*.06,z,.081+i*.015,.009).rotation.y=Math.PI/2;
      for(const side of [-1,1]) {
        const foot=z+side*(.081+i*.015);
        rod(root,alloy,[x,2.49,foot],[x,2.65+i*.06,foot],.009);
      }
    }
  }

  // A blurred rectangular strip in a dark reflection field supplies the broad
  // specular highlight of the ceiling fixture even when the flashlight is off.
  const envCanvas=document.createElement('canvas'); envCanvas.width=256;envCanvas.height=128;
  const env=envCanvas.getContext('2d')!;
  const bounce=env.createLinearGradient(0,0,0,128);
  bounce.addColorStop(0,'#67777c'); bounce.addColorStop(.46,'#424c4c');
  bounce.addColorStop(.67,'#373833'); bounce.addColorStop(1,'#282928');
  env.fillStyle=bounce;env.fillRect(0,0,256,128);
  for (const [x,y,w,h,color] of [[24,36,72,7,'#d5dbca'],[163,49,35,4,'#b9c9d1'],[113,67,18,21,'#695547']] as const) {
    env.fillStyle=color;env.fillRect(x,y,w,h);
  }
  const reflection=new THREE.CanvasTexture(envCanvas);
  reflection.colorSpace=THREE.SRGBColorSpace; reflection.mapping=THREE.EquirectangularReflectionMapping;
  for(const metal of [alloy,brass,copper,steel,olive,grate,glass,ceramic,enamel,fuseGlass,oiled,cctvGlass,cameraLens]) {
    metal.envMap=reflection; metal.envMapIntensity=.43;
  }
  for (const masonry of [concrete,slab,tile]) { masonry.envMap=reflection; masonry.envMapIntensity=.17; }
  const wet=new THREE.MeshPhysicalMaterial({map:slab.map,color:0xa5afa6,roughness:.16,metalness:.12,
    bumpMap:slab.bumpMap,bumpScale:.0013,clearcoat:1,ior:1.333,
    clearcoatRoughness:.035,envMap:reflection,envMapIntensity:1.15});
  const outline=new THREE.Shape();
  for(let i=0;i<=60;i++) {
    const a=tau*i/60, variation=1+.10*Math.sin(3*a)+.065*Math.cos(7*a+.4)+.035*Math.sin(11*a);
    const x=Math.cos(a)*1.07*variation, y=Math.sin(a)*.45*variation;
    if(i===0) outline.moveTo(x,y); else outline.lineTo(x,y);
  }
  // Continue the slab's aggregate and formwork through the shallow water.
  // Matching the floor's metric UVs also keeps the damp meniscus registered.
  function wetFootprint(sx:number, sy:number) {
    const geo=new THREE.ShapeGeometry(outline).scale(sx,sy,1);
    const pos=geo.attributes.position, uv=geo.attributes.uv;
    for(let i=0;i<pos.count;i++) uv.setXY(i,(leakX+pos.getX(i)-5)/3,(2.2-leakZ+pos.getY(i))/3);
    return geo;
  }
  const dampConcrete=slab.clone();
  dampConcrete.color.set(0xc5c8c0); dampConcrete.roughness=.63;
  const damp=mesh(root,wetFootprint(1.065,1.09),dampConcrete,leakX,.002,leakZ);
  damp.rotation.x=-Math.PI/2; damp.castShadow=false;
  const pool=mesh(root,wetFootprint(1,1),wet,leakX,.004,leakZ);
  pool.name='Corridor condensation pool';
  pool.rotation.x=-Math.PI/2;pool.castShadow=false;
  const puddleProbe=installPuddleProbe(scene,pool,wet);
  const water=new THREE.MeshPhysicalMaterial({color:0x9eafa8,metalness:.23,roughness:.07,
    clearcoat:1,envMap:reflection,envMapIntensity:1.1,transparent:true,opacity:.77,depthWrite:false});
  const drip=ellipsoid(root,water,leakX,2.38,leakZ,.010,.017,.010);
  drip.name='Falling condensation'; drip.castShadow=false;
  const rippleGeometry=new THREE.TorusGeometry(1,.017,5,48);
  const ripples=[0,.14].map(delay=>{
    const crest=water.clone();
    const wave=mesh(root,rippleGeometry,crest,leakX,.008,leakZ);
    wave.name='Water ripple'; wave.rotation.x=-Math.PI/2; wave.castShadow=wave.visible=false;
    return {wave,crest,delay};
  });
  function updateLeak(time:number) {
    const phase=time%2.17, age=phase-.35, flight=Math.sqrt(2*(2.365-.014)/9.81);
    drip.visible=age<flight;
    if(drip.visible) {
      const t=Math.max(0,age), size=.35+.65*Math.min(1,phase/.35);
      drip.position.y=2.365-4.905*t*t;
      drip.scale.set(.010*size,(.014+t*.024)*size,.010*size);
    }
    for(const {wave,crest,delay} of ripples) {
      const t=age-flight-delay;
      wave.visible=t>=0 && t<.86;
      if(!wave.visible) continue;
      const radius=.025+.39*t;
      wave.scale.set(radius,radius,.17);
      crest.opacity=(.62-delay)*(1-t/.86)**1.4;
    }
  }

  const ambient=new THREE.HemisphereLight(0xbacfd9,0x726a58,.53);
  root.add(ambient);
  type Fixture = { feed?: CircuitId; lamp: THREE.SpotLight; diffuser: THREE.MeshStandardMaterial;
    intensity: number; energized: boolean; age: number; delay: number; output: number };
  const fixtures: Fixture[]=[];
  function fluorescent(x:number, height:number, z:number, intensity:number, target:XYZ, feed?:CircuitId,
                       shadows=false, yaw=0, tint=0xdde8dc) {
    const housing=group(root,'Fluorescent luminaire',x,height-.055,z);
    housing.rotation.y=yaw;
    box(housing,steel,0,-.043,0,1.61,.086,.32);
    box(housing,ceramic,0,-.096,0,1.49,.03,.267);
    const diffuser=new THREE.MeshStandardMaterial({color:0xbcc1ad,emissive:tint,roughness:.32});
    for(const dz of [-.078,.078]) {
      rod(housing,diffuser,[-.70,-.129,dz],[.70,-.129,dz],.031);
      for(const dx of [-.728,.728]) box(housing,rubber,dx,-.126,dz,.059,.085,.083);
    }
    const lamp=new THREE.SpotLight(tint,intensity,12,1.19,.61,2);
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
    fixtures.push({feed,lamp,diffuser,intensity,energized:false,age:1,delay:.037*(fixtures.length%3),output:0});
  }
  fluorescent(-.68,3.2,-.34,53,[0,.55,-2.7],'CTRL_CORE',true);
  fluorescent(8.25,3,-.18,32,[8,0,-.08],'CORRIDOR_LIGHT');
  fluorescent(14.4,3,-.1,29,[15.6,.4,.08],'CORRIDOR_LIGHT',false,0,0xc3d4d7);
  fluorescent(9.88,3.2,5.99,51,[8.72,.35,6.82],undefined,true,0,0xd1e2ec);
  fluorescent(8.54,3.2,-6.20,34,[8.83,.48,-7.60],'ARCHIVE_DECK',true,0,0xe1ddc5);
  fluorescent(13.16,3.2,-7.60,28,[12.85,0,-7.24],'CHAMBER_LOCK',false,Math.PI/2);
  fluorescent(-2.65,3.30,-8.88,32,[.15,.42,-8.0],'CHAMBER_LOCK',true,0,0xc1d6e0);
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
  const taskLight=new THREE.SpotLight(0xffc186,0,2.45,.51,.64,2);
  taskLight.position.y=-.136; shade.add(taskLight);
  taskLight.target.position.copy(reelFocus); root.add(taskLight.target);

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

  root.updateWorldMatrix(true,true);
  batchHardware(root,fixedFrames);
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
  let time=0, slide=0, deadTube=false, flicker=1, terminalOn=true, exitLightStage=0;
  let lastScopeTime=-Infinity, scopeOn=true;
  const lastScope={frequencyHz:NaN,phaseDeg:NaN,harmonicRatio:NaN,mode:'',residualPercent:NaN};
  const scopeContext=(scopeTex.image as HTMLCanvasElement).getContext('2d')!;
  const terminalContext=(terminalTex.image as HTMLCanvasElement).getContext('2d')!;
  const initialFeeds=Object.fromEntries(CIRCUIT_LIST.map(s=>[s.id,s.defaultOn])) as Record<CircuitId,boolean>;
  function strike(t:number) {
    if(t<.06) return .04;
    if(t<.12) return .67;
    if(t<.20) return .07;
    if(t<.29) return .91;
    if(t<.35) return .37;
    return .70+.30*THREE.MathUtils.smoothstep(t,.35,.75);
  }
  function lightFixtures() {
    for(const f of fixtures) {
      let value = f.output;
      if(f.feed==='CORRIDOR_LIGHT') value *= deadTube && f===fixtures[1] ? 0 : flicker;
      f.lamp.intensity=f.intensity*value;
      f.diffuser.emissiveIntensity=value*2.4;
    }
  }
  let pressureTime=0;
  function updatePowerVisuals(circuits:Circuits,totalKw:number,dt:number) {
    const step=Math.max(0,dt);
    for(const f of fixtures) {
      const on=!f.feed || circuits[f.feed];
      if(f.feed==='CORRIDOR_LIGHT' && f.energized!==on) puddleProbe.invalidate(time+.8);
      f.age=on && !f.energized ? step : Math.min(1,f.age+step);
      f.energized=on;
      f.output=on ? strike(f.age-f.delay) : 0;
    }
    lightFixtures();
    if(circuits.CTRL_CORE) fan.rotation.y=(fan.rotation.y+step*1.05)%tau;
    cctvGlass.emissiveIntensity=circuits.CTRL_CORE ? .98 : 0;
    switches.forEach(({id,toggle,led})=>{
      const on=circuits[id];
      toggle.rotation.x=THREE.MathUtils.damp(toggle.rotation.x,on?-.61:.69,13,step);
      led.emissiveIntensity=on?2.6:.018;
    });
    const needleAngle=(.5-THREE.MathUtils.clamp(totalKw/36,0,1))*Math.PI*1.42;
    loadNeedle.rotation.z=THREE.MathUtils.damp(loadNeedle.rotation.z,needleAngle,11,step);
    pressureTime+=step;
    pressureNeedles.forEach((needle,i)=>{
      const bar=2.1+i*.85+Math.min(8,totalKw*.22);
      const vibration=totalKw>16 ? .042*Math.sin(pressureTime*38+i)+.019*Math.sin(pressureTime*61+i*2) : 0;
      needle.rotation.z=(.5-bar/12)*Math.PI*1.42+vibration;
    });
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
    taskLight.intensity=archive?5.8:0;lampBulb.emissiveIntensity=archive?2.1:0;
    ampLed.emissiveIntensity=circuits.CHAMBER_AMP?1.6:0;
    guideLens.emissiveIntensity=circuits.CHAMBER_AMP ? .91 : .34;
    hydroLed.emissiveIntensity=circuits.AIRLOCK_HYDRO?1.3:.015;
    if(terminalOn!==circuits.CTRL_CORE) {
      terminalOn=circuits.CTRL_CORE;
      drawCrtFrame(terminalContext,terminalOn?'terminal':'off','AUDIT BUS  /  READY');
      terminalTex.needsUpdate=true;
      terminalScreen.emissiveIntensity=terminalOn?.95:0;
    }
  }
  updatePowerVisuals(initialFeeds,CIRCUIT_LIST.reduce((n,s)=>n+(s.defaultOn?s.kw:0),0),2);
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
      const room=getRoomAt(position.x,position.z), inControlRoom=room==='CR-01';
      figure.visible=threat.silhouetteAlpha>.01 && inControlRoom;
      shadowSkin.opacity=THREE.MathUtils.clamp(threat.silhouetteAlpha,0,1)*.64;
      film.visible=threat.glassCondensationVisible;
      breathFilm.opacity=.50+.10*Math.sin(time*.52);
      glazing.position.z=-4+(threat.level>=75?.0018*Math.sin(time*41):0);
      if(deadTube!==threat.corridorLightDead) puddleProbe.invalidate();
      deadTube=threat.corridorLightDead;
      flicker=threat.level>=25 && Math.sin(time*23)*Math.cos(time*3.71)>.84?.25:1;
      lightFixtures();
      const alarm=threat.level>=75?1+.65*Math.sin(time*4.8):1;
      emergencyLens.emissiveIntensity=.93*alarm;
      for(const glow of emergencyLights) glow.intensity=3.6*alarm;
      updateLeak(time);
      driftMist(threat.level,time);
      dust.position.set(.078*Math.sin(time*.23),.073*Math.sin(time*.39),.10*Math.cos(time*.28));
      security.update(time,threat,inControlRoom);
      puddleProbe.update(time,room==='COR-02');
    },
    setEvidenceBoxOpened(opened) {
      if (evidenceOpen===opened) return;
      evidenceOpen=opened;lid.rotation.x=opened?-1.91:0;
      refreshShadows('ARC-04');
      syncItem('TAPE-C');syncItem('DOC-05');
    },
    setExitDoorOpenProgress(progress) {
      const t=THREE.MathUtils.clamp(progress,0,1);
      const stage=Math.floor(t*2);
      if(stage!==exitLightStage) { exitLightStage=stage; puddleProbe.invalidate(); }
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
      security.dispose();
      puddleProbe.dispose();
      for(const f of fixtures) f.lamp.shadow.dispose();
      disposeMeshResources(root);root.clear();interactables.length=colliders.length=0;items.clear();
    },
  };
}
