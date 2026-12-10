import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { DocumentSpec, TapeSpec } from '../types';
import {
  artifactUvLines, createArtifactTexture, createArtifactUvTexture, createBrushedMetalPBR,
  createPaperPBR, createRustedSteelPBR, createTapeLabelTexture, disposeMeshResources,
  photoArea, remainsRegions, seededRandom, watchCrystalCracks,
} from './textures';

type Evidence = DocumentSpec | TapeSpec | 'wheel';
type Side = 'front' | 'back';
export interface EvidenceModel {
  object: THREE.Group;
  center: THREE.Vector3;
  width: number;
  height: number;
  thickness: number;
  ink: Partial<Record<Side, THREE.MeshStandardMaterial>>;
}

const sides = ['front', 'back'] as const;
const tau = Math.PI * 2;
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;

function solid(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[],
               x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function roundedRect(w: number, h: number, r: number, cx = 0, cy = 0) {
  const x = cx - w / 2, y = cy - h / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  shape.closePath();
  return shape;
}

function bore(x: number, y: number, radius: number) {
  return new THREE.Path().absarc(x, y, radius, 0, tau, false);
}

// All dimensions are metres. The supplied depth includes both bevels.
function molding(shape: THREE.Shape, depth: number, bevel = 0) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel, bevelEnabled: bevel > 0, bevelSize: bevel,
    bevelThickness: bevel, bevelSegments: 3, curveSegments: 10,
  });
  return geometry.translate(0, 0, -depth / 2 + bevel);
}

// ExtrudeGeometry emits the two caps together, back first, with UVs in shape units.
// Give each cap its own print and orient the reverse for reading after a physical flip.
function printCaps(geometry: THREE.ExtrudeGeometry, w: number, h: number) {
  const capCount = geometry.groups[0].count;
  const half = capCount / 2;
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < capCount; i++) {
    uv.setXY(i, .5 + (i < half ? -1 : 1) * position.getX(i) / w, .5 + position.getY(i) / h);
  }
  geometry.clearGroups();
  geometry.addGroup(0, half, 0);
  geometry.addGroup(half, half, 1);
  geometry.addGroup(capCount, position.count - capCount, 2);
  return geometry;
}

function brushed(color: number, roughness = .84) {
  const metal = createBrushedMetalPBR(color);
  // The fixture stock supplies the machining marks. Each fitting has its own alloy colour.
  metal.map?.dispose();
  metal.map = null;
  metal.metalness = .88;
  metal.roughness = roughness;
  metal.bumpScale = .000075;
  return metal;
}

function wire(parent: THREE.Object3D, points: [number, number, number][], radius: number, material: THREE.Material) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  return solid(parent, new THREE.TubeGeometry(curve, points.length * 4, radius, 7, false), material);
}

// A stamped metal or folded fabric profile in the YZ plane, with its stock width along X.
function foldedStrip(parent: THREE.Object3D, yz: number[][], width: number, bevel: number, material: THREE.Material) {
  const profile = new THREE.Shape(yz.map(([y, z]) => new THREE.Vector2(-z, y)));
  return solid(parent, molding(profile, width, bevel).rotateY(Math.PI / 2), material);
}

function canvas2d(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d')!;
}

function canvasMap(g: CanvasRenderingContext2D, color = true) {
  const map = new THREE.CanvasTexture(g.canvas);
  map.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  map.anisotropy = 4;
  return map;
}

function printedSide(spec: DocumentSpec, side: Side, stock: THREE.MeshStandardMaterial, ink: EvidenceModel['ink']) {
  const face = stock.clone();
  face.color.set(0xffffff);
  face.map = createArtifactTexture(spec, side);
  if (artifactUvLines(spec, side).length) {
    face.emissiveMap = createArtifactUvTexture(spec, side);
    face.emissive.set(0xecffff);
    face.emissiveIntensity = 0;
    ink[side] = face;
  }
  return face;
}

function binderClip(parent: THREE.Object3D, halfDepth: number) {
  const brass = brushed(0xae8143), polished = brushed(0xe4c782, .58);
  const lip = halfDepth + .0005, crown = lip + .0034;
  foldedStrip(parent, [
    [-.006, lip], [.003, crown], [.005, crown - .001], [.005, -crown + .001], [.003, -crown],
    [-.006, -lip], [-.006, -lip - .0008], [.003, -crown - .0009], [.006, -crown + .0006],
    [.006, crown - .0006], [.003, crown + .0009], [-.006, lip + .0008],
  ], .026, .00018, brass);
  const hem = new THREE.CylinderGeometry(.00122, .00122, .0264, 14).rotateZ(Math.PI / 2);
  for (const sign of [-1, 1]) {
    solid(parent, hem, brass, 0, -.0057, sign * (lip + .001));
    wire(parent, [
      [-.012, -.0057, sign * (lip + .001)], [-.009, -.005, sign * (lip + .0015)],
      [-.0048, .008, sign * (crown + .0018)], [-.006, .017, sign * (crown + .0025)],
      [-.004, .020, sign * (crown + .003)], [.004, .020, sign * (crown + .003)],
      [.006, .017, sign * (crown + .0025)], [.0048, .008, sign * (crown + .0018)],
      [.009, -.005, sign * (lip + .0015)], [.012, -.0057, sign * (lip + .001)],
    ], .00072, polished);
  }
}

function paperArtifact(object: THREE.Group, spec: DocumentSpec, ink: EvidenceModel['ink']) {
  const note = spec.kind === 'blood_note', letter = spec.kind === 'diary';
  const w = note ? .137 : letter ? .166 : .213, h = w * 4 / 3, d = note ? .00038 : .00032;
  const stock = createPaperPBR();
  stock.bumpScale = .00009;
  const front = printedSide(spec, 'front', stock, ink), back = printedSide(spec, 'back', stock, ink);
  function rise(u: number, v: number) {
    const corner = Math.max(0, (u + v - 1.55) / .45);
    const curl = .0021 * Math.sin(4.6 * u + 1.3 * v) * Math.sin(3.7 * v - .4) + .011 * corner ** 2;
    const fold = Math.exp(-((u - .50 + .022 * v) ** 2) / .00030);
    const cross = Math.exp(-((v - .48 - .013 * u) ** 2) / .00052);
    if (note) return curl + .0051 * fold - .0046 * cross + .006 * Math.abs(u - .53 * v - .19)
      + .0020 * Math.sin(13 * u + 8 * v) * Math.sin(10 * v);
    if (letter) return curl + .0027 * cross - .0018 * fold + .004 * (1 - u) ** 4;
    return curl + .0012 * cross + .004 * ((1 - u) * (1 - v)) ** 3;
  }
  const page = new THREE.BoxGeometry(w, h, d, 44, 64, 1);
  const { position } = page.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i);
    const u = x / w + .5, v = y / h + .5;
    const torn = note ? .0010 * (Math.sin(v * 69) + .63 * Math.sin(v * 105)) :
      spec.kind === 'paper' ? .00066 * Math.max(0, Math.cos(v * 26 * tau)) : 0;
    position.setXYZ(i, x + torn * (1 - u) ** 19, y, position.getZ(i) + rise(u, v));
  }
  page.computeVertexNormals();
  solid(object, page, [stock, stock, stock, stock, front, back]).name = spec.kind;
  if (spec.id === 'DOC-ORDER' || spec.kind === 'medical') {
    const clip = new THREE.Group();
    clip.position.set(-w * .27, h / 2, rise(.23, 1));
    object.add(clip); binderClip(clip, d / 2);
  }
}

function polaroid(object: THREE.Group, spec: DocumentSpec, ink: EvidenceModel['ink']) {
  const w = .088, h = .107, d = .00162, stock = createPaperPBR();
  stock.bumpScale = .000055;
  const { x, y, width, height } = photoArea, wear = canvas2d(384, 468);
  const r = seededRandom(2318);
  // R gates the clearcoat at the emulsion edge, G controls its specular width.
  wear.fillStyle = 'rgb(0,215,0)'; wear.fillRect(0, 0, 384, 468);
  wear.save(); wear.beginPath(); wear.rect(x/2, y/2, photoArea.w/2, photoArea.h/2); wear.clip();
  wear.fillStyle = 'rgb(247,58,0)'; wear.fillRect(0, 0, 384, 468);
  for (let i = 0; i < 410; i++) {
    const px = r()*384, py = r()*468, length = 1 + r()**3 * 35;
    wear.beginPath(); wear.moveTo(px,py); wear.lineTo(px+length,py+length*(r()-.5));
    wear.lineWidth = .35 + r()*.6; wear.strokeStyle = 'rgba(184,148,0,.66)'; wear.stroke();
  }
  wear.restore();
  const surface = canvasMap(wear, false);
  const emulsion = new THREE.MeshPhysicalMaterial({
    roughness: .96, roughnessMap: surface, clearcoat: 1, clearcoatMap: surface,
    clearcoatRoughness: .69, clearcoatRoughnessMap: surface, ior: 1.5,
  });
  const front = printedSide(spec, 'front', emulsion, ink), back = printedSide(spec, 'back', stock, ink);
  emulsion.dispose();
  solid(object, printCaps(molding(roundedRect(w,h,.0009),d,.00013),w,h), [back,front,stock]);
  // A raised paper mask around the slightly recessed glossy positive.
  const mask = roundedRect(w-.00026,h-.00026,.00075);
  mask.holes.push(roundedRect(w*photoArea.w/width,h*photoArea.h/height,.00012,
    w*((x+photoArea.w/2)/width-.5),h*(.5-(y+photoArea.h/2)/height)));
  solid(object, printCaps(molding(mask,.00034,.000065),w,h), [stock,front,stock], 0,0,d/2+.00013);
}

// The slot is cut through the head to a dark floor. Both sit below the lip of the bore.
function countersunkScrews(parent: THREE.Object3D, centers: THREE.Vector2[], faceZ: number, radius: number,
                           metal: THREE.Material, cross: boolean) {
  const head = new THREE.Shape().absarc(0, 0, radius, 0, tau, false);
  if (cross) {
    const arm = .67 * radius, neck = .14 * radius;
    head.holes.push(new THREE.Path([
      [-neck, -arm], [neck, -arm], [neck, -neck], [arm, -neck], [arm, neck], [neck, neck],
      [neck, arm], [-neck, arm], [-neck, neck], [-arm, neck], [-arm, -neck], [-neck, -neck],
    ].map(([x, y]) => new THREE.Vector2(x, y))));
  } else head.holes.push(roundedRect(radius * 1.52, radius * .25, radius * .07));
  const faces = centers.length * 2;
  const heads = new THREE.InstancedMesh(molding(head, radius * .30, radius * .045), metal, faces);
  const floors = new THREE.InstancedMesh(new THREE.CircleGeometry(radius * 1.02, 24),
    new THREE.MeshStandardMaterial({ color: 0x352f28, roughness: .84 }), faces);
  const bolt = new THREE.Object3D();
  let i = 0;
  for (const sign of [1, -1]) {
    for (const p of centers) {
      bolt.rotation.set(0, sign > 0 ? 0 : Math.PI, .39 + i * 1.27);
      bolt.position.set(p.x, p.y, sign * (faceZ - radius * .31));
      bolt.updateMatrix();
      heads.setMatrixAt(i, bolt.matrix);
      bolt.position.z -= sign * radius * .17;
      bolt.updateMatrix();
      floors.setMatrixAt(i++, bolt.matrix);
    }
  }
  heads.castShadow = heads.receiveShadow = floors.receiveShadow = true;
  parent.add(heads, floors);
}

function scratchPlate(object: THREE.Group, spec: DocumentSpec, ink: EvidenceModel['ink']) {
  const w = .245, h = .169, d = .0068, fw = w - .009, fh = h - .009;
  const iron = brushed(0x555952);
  const front = printedSide(spec, 'front', iron, ink), back = printedSide(spec, 'back', iron, ink);
  for (const face of [front, back]) {
    const image = face.map!.image as HTMLCanvasElement;
    const g = canvas2d(image.width, image.height);
    g.drawImage(image, 0, 0);
    const pixels = g.getImageData(0, 0, image.width, image.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const bare = smoothstep(pixels.data[i + 1], 85, 165);
      pixels.data[i] = 151 - bare * 70;
      pixels.data[i + 1] = 213 - bare * 142;
      pixels.data[i + 2] = 32 + bare * 212;
    }
    g.putImageData(pixels, 0, 0);
    const cuts = canvasMap(g, false);
    face.bumpMap = face.roughnessMap = face.metalnessMap = cuts;
    face.bumpScale = .00032;
    face.metalness = face.roughness = 1;
  }
  // Bare iron shows through the rolled lip and the four recessed fastener holes.
  const rim = roundedRect(w - .0024, h - .0024, .0056);
  rim.holes.push(roundedRect(fw + .0022, fh + .0022, .0039));
  solid(object, molding(rim, d, .00125), iron);
  const face = roundedRect(fw, fh, .003);
  const centers = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const p = new THREE.Vector2(x * fw * (.5 - 41 / 1024), y * fh * (.5 - 40 / 704));
    centers.push(p);
    face.holes.push(bore(p.x, p.y, .0039));
  }
  solid(object, printCaps(molding(face, d, .00074), fw, fh), [back, front, iron]);
  countersunkScrews(object, centers, d / 2, .00302, brushed(0x989b91, .75), false);
}

function tapeLabel(tape: TapeSpec, side: Side) {
  const label = createPaperPBR();
  label.map?.dispose();
  label.map = createTapeLabelTexture(tape, side);
  label.bumpScale = .00006;
  return label;
}

function tapeReel(parent: THREE.Object3D, x: number, y: number, radius: number,
                  windingMaterial: THREE.Material, hubMaterial: THREE.Material) {
  const inner = .00715, z = .0020, rings = 18;
  // The ridges on the two edges of the winding catch grazing light through the acrylic.
  const profile = [new THREE.Vector2(inner, -z)];
  for (let i = 1; i <= rings; i++) {
    const r = lerp(inner, radius, i / rings);
    profile.push(new THREE.Vector2(r, -z - .000065 * (i % 2)));
  }
  for (let i = rings; i >= 0; i--) {
    const r = lerp(inner, radius, i / rings);
    profile.push(new THREE.Vector2(r, z + .000065 * (i % 2)));
  }
  const winding = new THREE.LatheGeometry(profile, 64).rotateX(Math.PI / 2);
  const colors = [];
  for (let i = 0; i < winding.attributes.position.count; i++) {
    const layer = Math.round((profile[i % profile.length].x - inner) * rings / (radius - inner));
    const value = .72 + .19 * Math.cos(layer * Math.PI) + .08 * Math.sin(layer * 1.71);
    colors.push(value, value, value);
  }
  winding.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  solid(parent, winding, windingMaterial, x, y);

  // Six inward-facing drive dogs form one continuous, hollow reel hub.
  const hub = new THREE.Shape().absarc(0, 0, .00755, 0, tau, false);
  const teeth = new THREE.Path();
  for (let i = 0; i < 6; i++) {
    for (const [phase, r] of [[0, .0049], [.17, .0049], [.24, .0037], [.51, .0037], [.59, .0049], [.83, .0049]]) {
      const angle = tau * (i + phase) / 6;
      const tx = Math.cos(angle) * r, ty = Math.sin(angle) * r;
      if (i === 0 && phase === 0) teeth.moveTo(tx, ty);
      else teeth.lineTo(tx, ty);
    }
  }
  teeth.closePath();
  hub.holes.push(teeth);
  solid(parent, molding(hub, .0098, .00020), hubMaterial, x, y);
}

function tapeRibbon(parent: THREE.Object3D, leftRadius: number, rightRadius: number, material: THREE.Material) {
  const path = new THREE.Path();
  path.moveTo(-.021 - leftRadius, .001);
  path.lineTo(-.0402, -.0168);
  path.quadraticCurveTo(-.0420, -.022, -.038, -.0245);
  path.lineTo(-.029, -.0291);
  path.quadraticCurveTo(-.027, -.0301, -.024, -.0301);
  path.lineTo(.024, -.0301);
  path.quadraticCurveTo(.027, -.0301, .029, -.0291);
  path.lineTo(.038, -.0245);
  path.quadraticCurveTo(.0420, -.022, .0402, -.0168);
  path.lineTo(.021 + rightRadius, .001);
  const points = path.getPoints(9), vertices = [], indices = [];
  for (let i = 0; i < points.length; i++) {
    const { x, y } = points[i];
    vertices.push(x, y, -.00191, x, y, .00191);
    const j = i * 2;
    if (i > 0) indices.push(j - 2, j - 1, j, j - 1, j + 1, j);
  }
  const ribbon = new THREE.BufferGeometry();
  ribbon.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  ribbon.setIndex(indices);
  ribbon.computeVertexNormals();
  solid(parent, ribbon, material);
}

function moldedPlastic(color: number) {
  const size = 128, pixels = new Uint8Array(size * size * 4), random = seededRandom(238);
  for (let i = 0; i < pixels.length; i += 4) {
    const grain = random();
    pixels[i] = 90 + grain * 78;
    pixels[i + 1] = 133 + grain * 82;
    pixels[i + 3] = 255;
  }
  const grain = new THREE.DataTexture(pixels, size, size);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.repeat.set(3, 2);
  grain.magFilter = THREE.LinearFilter;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.generateMipmaps = grain.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ color, roughness: .81, roughnessMap: grain, bumpMap: grain, bumpScale: .00008 });
}

function cassette(object: THREE.Group, tape: TapeSpec) {
  const w = .103, h = .065, d = .012, skin = .00155, axleY = .001;
  const fieldTape = tape.id === 'TAPE-WANG';
  const shell = moldedPlastic(fieldTape ? 0x48443e : 0x3e4946);
  const seam = new THREE.MeshStandardMaterial({ color: 0x292e2b, roughness: .68 });
  const hubs = new THREE.MeshStandardMaterial({ color: 0xc5ba99, roughness: .31 });
  const ferric = new THREE.MeshStandardMaterial({ color: 0x513125, metalness: .32, roughness: .40, side: THREE.DoubleSide });
  const winding = ferric.clone();
  winding.vertexColors = true;
  const steel = brushed(0xb5b5a8, .78);
  const centers = [];
  for (const x of [-.0455, .0455]) for (const y of [-.0266, .0266]) centers.push(new THREE.Vector2(x, y));

  const lid = roundedRect(w - .0011, h - .0011, .0032);
  lid.holes.push(roundedRect(.073, .0238, .008, 0, axleY));
  for (const p of centers) lid.holes.push(bore(p.x, p.y, .00235));
  const shoe = new THREE.Shape();
  shoe.moveTo(-.0357, -.0313);
  shoe.lineTo(.0357, -.0313);
  shoe.lineTo(.0294, -.017);
  shoe.lineTo(-.0294, -.017);
  shoe.closePath();
  const guideHoles = [bore(-.024, -.0248, .0024), bore(.024, -.0248, .0024),
    roundedRect(.012, .0032, .0008, 0, -.0288)];
  lid.holes.push(...guideHoles);
  shoe.holes.push(...guideHoles);
  const faceShell = printCaps(molding(lid, skin, .00042), w, h);
  const headGuard = printCaps(molding(shoe, .00125, .00032), w, h);

  // A U-shaped middle wall leaves the head and pinch-roller bays open at the bottom edge.
  const left = -w / 2 + .0005, right = -left, top = h / 2 - .0005, bottom = -top;
  const wall = new THREE.Shape();
  wall.moveTo(-.035, bottom);
  wall.lineTo(left + .003, bottom);
  wall.quadraticCurveTo(left, bottom, left, bottom + .003);
  wall.lineTo(left, top - .003);
  wall.quadraticCurveTo(left, top, left + .003, top);
  wall.lineTo(right - .003, top);
  wall.quadraticCurveTo(right, top, right, top - .003);
  wall.lineTo(right, bottom + .003);
  wall.quadraticCurveTo(right, bottom, right - .003, bottom);
  wall.lineTo(.035, bottom);
  wall.lineTo(.035, bottom + .0022);
  wall.lineTo(right - .0022, bottom + .0022);
  wall.lineTo(right - .0022, top - .0022);
  wall.lineTo(left + .0022, top - .0022);
  wall.lineTo(left + .0022, bottom + .0022);
  wall.lineTo(-.035, bottom + .0022);
  wall.closePath();
  const middle = d - 2 * skin;
  const halfWall = molding(wall, middle / 2 - .00014, .00013);
  for (const sign of [-1, 1]) solid(object, halfWall, shell, 0, 0, sign * (middle / 4 + .00007));
  solid(object, molding(wall, .00040), seam);
  const bridge = new THREE.BoxGeometry(.0043, .0031, middle);
  for (const x of [-.026, -.011, .011, .026]) solid(object, bridge, shell, x, -.0307);
  solid(object, new THREE.BoxGeometry(.017, .00042, .0030), brushed(0xb19750), 0, -.0276);
  solid(object, new THREE.BoxGeometry(.009, .0018, .0040),
    new THREE.MeshStandardMaterial({ color: 0x65523e, roughness: .98 }), 0, -.029);

  const leftRadius = fieldTape ? .0104 : .0156, rightRadius = fieldTape ? .0156 : .0104;
  tapeReel(object, -.021, axleY, leftRadius, winding, hubs);
  tapeReel(object, .021, axleY, rightRadius, winding, hubs);
  tapeRibbon(object, leftRadius, rightRadius, ferric);
  const roller = new THREE.CylinderGeometry(.0029, .0029, .0075, 20).rotateX(Math.PI / 2);
  for (const x of [-.0379, .0379]) solid(object, roller, hubs, x, -.0205);

  const window = roundedRect(.0728, .0236, .0079, 0, axleY);
  for (const x of [-.021, .021]) window.holes.push(bore(x, axleY, .00705));
  const pane = molding(window, .00062, .00012);
  const surround = roundedRect(.0754, .0262, .0089, 0, axleY);
  surround.holes.push(roundedRect(.0725, .0234, .0078, 0, axleY));
  const beading = molding(surround, .00050, .00015);
  const acrylic = new THREE.MeshPhysicalMaterial({
    color: 0x879e95, metalness: .08, roughness: .24, clearcoat: 1, clearcoatRoughness: .13,
    transparent: true, opacity: .23, depthWrite: false,
  });
  const labelW = .080, labelH = .0143;
  const sticker = printCaps(molding(roundedRect(labelW, labelH, .0008), .00028, .00006), labelW, labelH);
  const ticks: THREE.Shape[] = [];
  for (let i = -4; i <= 4; i++) {
    const length = i % 2 ? .0011 : .0019;
    ticks.push(roundedRect(.00031, length, .00013, i * .0023, -.008 + length / 2));
  }
  const gauge = new THREE.ShapeGeometry(ticks, 3);
  const gaugeInk = new THREE.MeshStandardMaterial({ color: 0xa39c83, roughness: .7 });
  const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(.00065, .011, .00045), shell, 20);
  const rib = new THREE.Object3D();
  let index = 0;
  for (const side of sides) {
    const face = new THREE.Group();
    if (side === 'back') face.rotation.y = Math.PI;
    object.add(face);
    solid(face, faceShell, shell, 0, 0, (d - skin) / 2);
    solid(face, headGuard, shell, 0, 0, d / 2 + .00055);
    solid(face, beading, seam, 0, 0, d / 2);
    const glass = solid(face, pane, acrylic, 0, 0, d / 2 - .00072);
    glass.castShadow = false;
    solid(face, gauge, gaugeInk, 0, 0, d / 2 - .00037).castShadow = false;
    solid(face, sticker, tapeLabel(tape, side), 0, .0218, d / 2 + .00013);
    for (const sign of [-1, 1]) for (let i = 0; i < 5; i++) {
      rib.position.set(sign * (.040 + .0016 * i), -.001, (side === 'front' ? 1 : -1) * (d / 2 + .00012));
      rib.updateMatrix();
      ribs.setMatrixAt(index++, rib.matrix);
    }
  }
  ribs.castShadow = ribs.receiveShadow = true;
  object.add(ribs);
  countersunkScrews(object, centers, d / 2, .00172, steel, true);
}

// The ledger's boards overhang the page block. The spine and sewn headbands
// remain visible edge-on, where a print wrapped around a box would fall apart.
function boundLedger(object: THREE.Group, spec: DocumentSpec, ink: EvidenceModel['ink']) {
  const w=.193, h=.258, d=.036;
  const stock=createPaperPBR(), edge=canvas2d(512,192), r=seededRandom(407);
  edge.fillStyle='#beae8b'; edge.fillRect(0,0,512,192);
  for (let y=0; y<192; y+=1+r()*2.4) {
    edge.fillStyle=r()<.54?'#e1d0ab':'#92836b'; edge.fillRect(0,y,512,.55+r()*1.05);
  }
  stock.map?.dispose(); stock.map=canvasMap(edge); stock.bumpScale=.00012;
  const block=new THREE.BoxGeometry(w-.008,h-.008,d-.006,1,1,1);
  const {normal,position,uv}=block.attributes;
  for (let i=0; i<position.count; i++) if (Math.abs(normal.getZ(i))<.5) {
    const along=Math.abs(normal.getX(i))>.5?position.getY(i)/h:position.getX(i)/w;
    uv.setXY(i,along+.5,position.getZ(i)/(d-.006)+.5);
  }
  solid(object,block,stock,.001);
  const cloth=moldedPlastic(0x653b35); cloth.roughness=.99;
  const front=printedSide(spec,'front',cloth,ink), back=printedSide(spec,'back',cloth,ink);
  const board=printCaps(molding(roundedRect(w,h,.0021),.0035,.00055),w,h);
  solid(object,board,[cloth,front,cloth],0,0,d/2-.0015);
  solid(object,board,[back,cloth,cloth],0,0,-d/2+.0015);
  const spine=solid(object,new THREE.CylinderGeometry(1,1,h+.0006,38),cloth,-w/2+.0024);
  spine.scale.set(.0085,1,d*.515);
  const thread=new THREE.MeshStandardMaterial({color:0xab9673,roughness:.99});
  for (const sign of [-1,1]) {
    wire(object,[[-w/2+.002, sign*(h/2-.0031),-.013],[-w/2-.001,sign*(h/2-.0031),0],
      [-w/2+.002,sign*(h/2-.0031),.013]],.00115,thread);
  }
}

// A parametrized sheet carries continuous UVs even at a dent or a rolled edge.
function surfaceGrid(columns:number, rows:number, point:(u:number,v:number)=>THREE.Vector3) {
  const g=new THREE.PlaneGeometry(1,1,columns,rows), {position,uv}=g.attributes;
  for (let i=0; i<position.count; i++) {
    const p=point(uv.getX(i),uv.getY(i));
    position.setXYZ(i,p.x,p.y,p.z);
  }
  g.computeVertexNormals();
  return g;
}

function helmetPoint(u:number,v:number) {
  const a=(u-.5)*tau, theta=(1-v)*Math.PI/2, radial=Math.sin(theta);
  const x=.112*radial*Math.sin(a), y=-.135*radial*Math.cos(a);
  const rib=(.006*Math.exp(-(((Math.abs(x)-.026)/.0062)**2))+.003*Math.exp(-((x/.015)**2))) *
    Math.sin(v*Math.PI*.5)*(1-(y/.15)**4);
  const dent=.007*Math.exp(-(((u-.65)/.038)**2+((v-.53)/.086)**2));
  return new THREE.Vector3(x*(1-dent*3),y*(1-dent*3),.126*Math.cos(theta)+rib-dent);
}

function hardHat(hat: THREE.Group,spec:DocumentSpec,ink:EvidenceModel['ink']) {
  // Local +Z is the crown. The opening faces the reverse inspection light.
  const amber=moldedPlastic(0xc49537), shell=printedSide(spec,'front',amber,ink);
  shell.roughness=.78;
  solid(hat,surfaceGrid(96,44,helmetPoint),shell).name='Impact-dented HDPE crown';
  const inside=moldedPlastic(0x947638); inside.side=THREE.BackSide;
  const cavity=surfaceGrid(80,36,(u,v)=>helmetPoint(u,v).multiply(new THREE.Vector3(.975,.978,.974)));
  solid(hat,cavity,inside);
  const section=[[0,.0011],[.18,.0015],[.89,-.0017],[1,-.0025],[.98,-.0043],[.84,-.0048],[0,-.0024]];
  amber.side=THREE.DoubleSide;
  solid(hat,surfaceGrid(96,section.length-1,(u,v)=>{
    const a=(u-.5)*tau, front=Math.max(0,Math.cos(a));
    const [out,z]=section[Math.round(v*(section.length-1))];
    const overhang=.009+.037*front**3;
    return new THREE.Vector3((.108+overhang*out)*Math.sin(a),-(.132+overhang*out)*Math.cos(a),z-.007*out*front**2);
  }),amber).name='Rolled brim and peak';

  const split=new THREE.MeshStandardMaterial({color:0x422e20,roughness:.95,side:THREE.DoubleSide});
  const exposed=new THREE.MeshStandardMaterial({color:0xd2b071,roughness:.9,side:THREE.DoubleSide});
  for (const path of [
    [[.644,.62],[.648,.565],[.638,.524],[.652,.485],[.649,.439],[.670,.382],[.673,.314],[.686,.261]],
    [[.652,.485],[.669,.489],[.682,.466],[.694,.463]],
  ]) {
    // Joined strips follow the shell. A thin lifted lip catches the rim light.
    for (const [j,material] of [split,exposed].entries()) {
      const crack=surfaceGrid(1,(path.length-1)*5,(u,v)=>{
        const t=v*(path.length-1), idx=Math.min(path.length-2,Math.floor(t)), f=t-idx;
        const pu=lerp(path[idx][0],path[idx+1][0],f)+(u-.5)*(j?.00086:.0027)+(j?.00155:0);
        const pv=lerp(path[idx][1],path[idx+1][1],f);
        const p=helmetPoint(pu,pv);
        return p.addScaledVector(new THREE.Vector3(p.x/.112**2,p.y/.135**2,p.z/.126**2).normalize(),.00036+j*.0001);
      });
      solid(hat,crack,material).castShadow=false;
    }
  }
  const web=moldedPlastic(0x514a3b); web.side=THREE.DoubleSide; web.roughness=1;
  const band=solid(hat,new THREE.CylinderGeometry(1,1,.019,72,1,true).rotateX(Math.PI/2),web,0,0,.011);
  band.scale.set(.104,.126,1);
  for (const a of [-.93,.15,1.15]) {
    const strap=surfaceGrid(2,32,(u,v)=>{
      const t=2*v-1, across=(u-.5)*.015;
      return new THREE.Vector3(.101*t*Math.cos(a)-across*Math.sin(a),.122*t*Math.sin(a)+across*Math.cos(a),
        .012+.068*(1-t*t)+.0017*Math.sin(v*17));
    });
    solid(hat,strap,web).name='Cotton suspension web';
  }
  const liner=printedSide(spec,'back',web,ink); liner.side=THREE.FrontSide;
  const nape=surfaceGrid(32,8,(u,v)=>{
    const x=(.5-u)*.155;
    return new THREE.Vector3(x,.086+(v-.5)*.050-.031*(x/.0775)**2,.014+.009*(v-.5)+.004*(x/.0775)**2);
  });
  solid(hat,nape,liner).name='Chalked inner sweatband';
  const rivet=new THREE.SphereGeometry(.0031,12,8), metal=brushed(0x928b73);
  for (const sign of [-1,1]) solid(hat,rivet,metal,sign*.073,.058,.016).scale.z=.45;
}

function atlasRegion(geometry:THREE.BufferGeometry, part:keyof typeof remainsRegions) {
  const [x,y,w,h]=remainsRegions[part], uv=geometry.attributes.uv;
  for (let i=0; i<uv.count; i++) uv.setXY(i,(x+w*uv.getX(i))/1024,1-(y+h*(1-uv.getY(i)))/768);
  return geometry;
}

function lunchbox(parent:THREE.Group,atlas:THREE.Texture) {
  const box=new THREE.Group(); box.name='Engraved lunchbox'; box.position.set(-.057,.044,.007);
  box.rotation.z=.071; parent.add(box);
  const w=.157,h=.095,corner=.016,steel=brushed(0xa5a79a,.82), bead=brushed(0xc7c7b4,.68);
  solid(box,molding(roundedRect(w-.005,h-.005,corner),.039,.0041),steel,0,0,.020);
  const seam=new THREE.MeshStandardMaterial({color:0x504a3b,roughness:.90});
  solid(box,molding(roundedRect(w+.0008,h+.0008,corner),.0032,.00075),seam,0,0,.0391);
  solid(box,molding(roundedRect(w,h,corner),.005,.00145),bead,0,0,.0409);
  const lid=surfaceGrid(62,42,(u,v)=>{
    const y=(v-.5)*h, dy=Math.max(0,Math.abs(y)-h/2+corner);
    const half=w/2-corner+Math.sqrt(Math.max(0,corner**2-dy**2)), x=(2*u-1)*half;
    const edge=Math.min(half-Math.abs(x),h/2-Math.abs(y));
    const pressed=.0017*Math.exp(-(((edge-.005)/.0017)**2));
    const along=(x-.047)*.84+(y-.022)*.54, across=(y-.022)*.84-(x-.047)*.54;
    const dent=.0039*Math.exp(-((along/.022)**2+((across+.0015*Math.sin(along*190))/.0068)**2));
    return new THREE.Vector3(x,y,.046+pressed-dent+.0009*Math.sin(u*5.2)*Math.sin(v*4.3));
  });
  const engraving=steel.clone(); engraving.color.set(0xffffff); engraving.map=atlas; engraving.metalness=.73;
  solid(box,atlasRegion(lid,'lid'),engraving);
  for (const sign of [-1,1]) {
    const x=sign*(w*.5+.0006);
    wire(box,[[x,-.012,.038],[x+sign*.002,-.012,.028],[x+sign*.002,.012,.028],[x,.012,.038]],.0011,bead);
  }
}

function inhaler(parent:THREE.Group,atlas:THREE.Texture) {
  const inhaler=new THREE.Group(); inhaler.name='Zhou Hai’s blue inhaler';
  inhaler.position.set(-.093,-.055,.018); inhaler.rotation.z=-.24; parent.add(inhaler);
  const blue=moldedPlastic(0x68889a), cap=moldedPlastic(0x405e72), aluminium=brushed(0xb7b6aa,.66);
  const body=new THREE.Shape();
  body.moveTo(-.011,.023); body.quadraticCurveTo(.001,.026,.013,.023);
  body.lineTo(.013,-.016); body.quadraticCurveTo(.013,-.025,.003,-.025);
  body.lineTo(-.027,-.027); body.lineTo(-.028,-.014); body.lineTo(-.012,-.010); body.closePath();
  solid(inhaler,molding(body,.022,.0020),blue);
  solid(inhaler,new THREE.CylinderGeometry(.0098,.0098,.023,32),aluminium,.001,.025);
  solid(inhaler,new THREE.CylinderGeometry(.0104,.0104,.0015,32),aluminium,.001,.0366);
  const mouth=solid(inhaler,molding(roundedRect(.013,.015,.002),.023,.0015),cap,-.026,-.020);
  mouth.rotation.z=.095;
  const rib=new THREE.BoxGeometry(.010,.00065,.0010);
  for (let i=0; i<5; i++) solid(inhaler,rib,cap,-.026,-.024+i*.002,.0115);
  const label=new THREE.MeshStandardMaterial({map:atlas,roughness:.73});
  solid(inhaler,atlasRegion(new THREE.PlaneGeometry(.0218,.009),'inhaler'),label,.0007,.003,.0113);
}

function wristwatch(parent:THREE.Group,atlas:THREE.Texture) {
  const watch=new THREE.Group(); watch.name='Cracked wristwatch · 23:12';
  watch.position.set(.095,.044,.010); watch.rotation.z=-.16; parent.add(watch);
  const leather=moldedPlastic(0x4b3830), nickel=brushed(0xb4b2a2,.72);
  const tail=roundedRect(.0148,.044,.0033);
  for (let i=0; i<5; i++) tail.holes.push(bore(0,-.014+i*.0054,.001));
  solid(watch,molding(tail,.0028,.00045),leather,0,-.035,.0005);
  solid(watch,molding(roundedRect(.0148,.033,.0024),.0029,.0005),leather,0,.032,.0005);
  const buckle=roundedRect(.019,.012,.0023);
  buckle.holes.push(roundedRect(.014,.007,.0013));
  solid(watch,molding(buckle,.0026,.00065),nickel,0,.051,.0016);
  for (const x of [-.008,.008]) for (const y of [-.018,.018]) {
    solid(watch,molding(roundedRect(.0035,.009,.0013),.0046,.0005),nickel,x,y,.003);
  }
  solid(watch,new THREE.CylinderGeometry(.0197,.0191,.0063,64).rotateX(Math.PI/2),nickel,0,0,.004);
  solid(watch,new THREE.TorusGeometry(.0182,.00145,12,64),nickel,0,0,.0072);
  solid(watch,new THREE.CylinderGeometry(.0021,.0021,.0035,16).rotateZ(Math.PI/2),nickel,.020,0,.0042);
  const dial=new THREE.MeshStandardMaterial({map:atlas,roughness:.85});
  solid(watch,atlasRegion(new THREE.CircleGeometry(.0176,64),'watch'),dial,0,0,.0074);
  const glass=new THREE.MeshPhysicalMaterial({color:0xc8d0cb,roughness:.12,clearcoat:1,clearcoatRoughness:.10,
    transparent:true,opacity:.16,depthWrite:false});
  const crystal=solid(watch,new THREE.SphereGeometry(.0178,48,20,0,tau,0,Math.PI/2).rotateX(Math.PI/2),glass,0,0,.0076);
  crystal.scale.z=.10; crystal.castShadow=false;
  const splits: number[]=[];
  for (const path of watchCrystalCracks) for (let i=1; i<path.length; i++) {
    for (const [px,py] of [path[i-1],path[i]]) {
      const x=px*.0176/155, y=-py*.0176/155;
      const dome=Math.sqrt(Math.max(0,1-(x*x+y*y)/(.0178**2)));
      splits.push(x,y,.00763+.00178*dome);
    }
  }
  const fracture=new THREE.BufferGeometry();
  fracture.setAttribute('position',new THREE.Float32BufferAttribute(splits,3));
  const glints=new THREE.LineSegments(fracture,new THREE.LineBasicMaterial({
    color:0xc7c2ad,transparent:true,opacity:.38,depthWrite:false,
  }));
  glints.renderOrder=1;
  watch.add(glints);
}

function personalEffects(object:THREE.Group,spec:DocumentSpec,ink:EvidenceModel['ink']) {
  const steel=brushed(0x545850), paper=createPaperPBR();
  const front=printedSide(spec,'front',paper,ink), back=printedSide(spec,'back',steel,ink);
  const w=.316,h=.235;
  const tray=molding(roundedRect(w,h,.014),.006,.0018);
  solid(object,printCaps(tray,w,h),[back,steel,steel]).name='Pump room evidence tray';
  const lip=roundedRect(w,h,.014); lip.holes.push(roundedRect(w-.010,h-.010,.011));
  solid(object,molding(lip,.012,.0017),steel,0,0,.006);
  lunchbox(object,front.map!); inhaler(object,front.map!); wristwatch(object,front.map!);
  const label=solid(object,atlasRegion(new THREE.PlaneGeometry(.165,.043),'tag'),front,.046,-.077,.0049);
  label.rotation.z=-.023; label.castShadow=false;
  // The unprinted reverse of the tag is also its slightly raised paper edge.
  const tag=solid(object,molding(roundedRect(.165,.043,.0007),.00062,.00008),paper,.046,-.077,.00453);
  tag.rotation.z=label.rotation.z;
}

function valveWheel(object:THREE.Group) {
  const iron=createRustedSteelPBR(); iron.color.setHex(0xb29b8b); iron.bumpScale=.00072;
  const polished=brushed(0x99988b,.76);
  const ring=new THREE.TorusGeometry(.139,.014,18,96), pos=ring.attributes.position;
  for (let i=0; i<pos.count; i++) {
    const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),a=Math.atan2(y,x);
    const grip=.0019*Math.cos(a*10)*Math.max(0,-z/.014);
    pos.setXYZ(i,x+grip*Math.cos(a),y+grip*Math.sin(a),z*1.12+.008);
  }
  ring.computeVertexNormals(); solid(object,ring,iron).name='Scalloped cast rim';
  const spoke=new THREE.Shape();
  spoke.moveTo(.019,-.016); spoke.bezierCurveTo(.065,-.007,.091,-.017,.131,-.019);
  spoke.quadraticCurveTo(.136,-.015,.138,-.005);
  spoke.bezierCurveTo(.093,-.007,.062,.009,.019,.017); spoke.closePath();
  const spokeGeometry=molding(spoke,.015,.0031), p=spokeGeometry.attributes.position;
  for (let i=0; i<p.count; i++) p.setZ(i,p.getZ(i)-.013+.022*(p.getX(i)/.139)**1.5);
  spokeGeometry.computeVertexNormals();
  for (let i=0; i<5; i++) solid(object,spokeGeometry,iron).rotation.z=i*tau/5+.23;
  const boss=new THREE.Shape().absarc(0,0,.033,0,tau,false);
  boss.holes.push(roundedRect(.0238,.0238,.0015));
  solid(object,molding(boss,.047,.0032),iron,0,0,-.0125);
  const collar=new THREE.Shape().absarc(0,0,.0235,0,tau,false);
  collar.holes.push(roundedRect(.0239,.0239,.0015));
  solid(object,molding(collar,.0029,.00065),polished,0,0,.0118).name='Square spindle socket';
}

// Opaque props cast the silhouette of their geometry. The shared shadow pass can
// otherwise re-upload a disposed print when it switches to instanced fasteners.
const opaquePropShadow: THREE.Object3D['onBeforeShadow'] = (_renderer, _scene, _camera, _light, _geometry, depth) => {
  if (depth.alphaTest === 0 && (depth instanceof THREE.MeshDepthMaterial || depth instanceof THREE.MeshDistanceMaterial)) {
    depth.map = null;
  }
};

/** A metre-scale prop with its inspection face along +Z and independently addressable UV ink. */
export function buildArtifactModel(spec: Evidence) {
  const object = new THREE.Group(), ink: EvidenceModel['ink'] = {};
  if (spec === 'wheel') {
    object.name = 'Hydraulic valve wheel';
    valveWheel(object);
  } else {
    object.name = spec.id;
    if (!('frontText' in spec)) cassette(object, spec);
    else switch (spec.kind) {
      case 'paper': case 'blood_note': case 'diary': case 'medical': paperArtifact(object, spec, ink); break;
      case 'polaroid': polaroid(object, spec, ink); break;
      case 'ledger': boundLedger(object, spec, ink); break;
      case 'hardhat': hardHat(object, spec, ink); break;
      case 'remains': personalEffects(object, spec, ink); break;
      case 'scratch_plate': scratchPlate(object, spec, ink); break;
    }
  }
  object.traverse(part => {
    if (part instanceof THREE.Mesh && part.castShadow) part.onBeforeShadow = opaquePropShadow;
  });
  return Object.assign(object, { ink });
}

// The world placement API also supplies the measured extents used to frame inspection.
export function buildEvidenceModel(spec: Evidence): EvidenceModel {
  const object = buildArtifactModel(spec);
  const bounds = new THREE.Box3().setFromObject(object, true), size = bounds.getSize(new THREE.Vector3());
  return { object, center: bounds.getCenter(new THREE.Vector3()), width: size.x, height: size.y, thickness: size.z, ink: object.ink };
}

const beamAngle = .50;
const warmKey = new THREE.Color(0xffe6c5), uvKey = new THREE.Color(0x6c3bff);
const coldRim = new THREE.Color(0xaacddd), uvRim = new THREE.Color(0x9278ff);
const sky = new THREE.Color(0xc0ceca), uvSky = new THREE.Color(0x3a1d99);

function beamDust() {
  const positions = [], phases = [], random = seededRandom(36507);
  for (let i = 0; i < 100; i++) {
    const z = .38 + 1.74 * Math.cbrt(random());
    const r = z * Math.tan(beamAngle) * .92 * Math.sqrt(random()), a = tau * random();
    positions.push(r * Math.cos(a), r * Math.sin(a), z);
    phases.push(random());
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, uvMix: { value: 0 }, pixelRatio: { value: 1 }, spread: { value: Math.tan(beamAngle) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute float phase;
      uniform float time, pixelRatio, spread;
      varying float brightness;
      void main() {
        float a = phase * 6.28318;
        vec3 p = position;
        p.xy += .046 * vec2(sin(time * (.11 + phase * .12) + a), cos(time * .16 + 2.0 * a));
        p.z += .024 * sin(time * .13 + a);
        float falloff = 1.0 - smoothstep(.57, 1.0, length(p.xy) / (p.z * spread));
        brightness = (.24 + .76 * phase) * falloff;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float scale = length(modelMatrix[0].xyz);
        gl_PointSize = pixelRatio * clamp(.8 + (1.0 + phase) * scale / max(.1 * scale, -mv.z), 1.0, 3.1);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uvMix;
      varying float brightness;
      void main() {
        float r = length(gl_PointCoord * 2.0 - 1.0);
        float alpha = (1.0 - smoothstep(.10, 1.0, r)) * brightness * mix(.15, .43, uvMix);
        gl_FragColor = vec4(mix(vec3(.82, .71, .52), vec3(.39, .49, 1.0), uvMix), alpha);
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.renderOrder = 2;
  return points;
}

export class InspectViewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(33, 1, .005, 4);
  onUvRevealed?: (side: Side) => void;

  private readonly pivot = new THREE.Group();
  private readonly key = new THREE.SpotLight(0xffe6c5, 1, 0, beamAngle, .64, 2);
  private readonly rim = new THREE.DirectionalLight(0xaacddd, 1.05);
  private readonly fill = new THREE.HemisphereLight(0xc0ceca, 0x484039, .70);
  private readonly backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: 0x1a2324, roughness: .96 }));
  private readonly dust = beamDust();
  private readonly reflections: THREE.WebGLRenderTarget;
  private readonly normal = new THREE.Vector3();
  private readonly toLamp = new THREE.Vector3();
  private readonly revealed = new Set<Side>();
  private readonly target = new THREE.Vector2();
  private readonly velocity = new THREE.Vector2();
  private readonly pointerAt = new THREE.Vector2();
  private turn?: { fromYaw: number; fromPitch: number; yaw: number; pitch: number; elapsed: number; duration: number };
  private model?: EvidenceModel;
  private yaw = 0;
  private pitch = 0;
  private facePitch = 0;
  private pointer: number | null = null;
  private pointerTime = 0;
  private zoom = 1;
  private smoothZoom = 1;
  private fit = .6;
  private span = .28;
  private radius = .18;
  private uv = false;
  private glow = 0;
  private running = false;
  private frame = 0;
  private last = 0;
  private readonly abort = new AbortController();
  private readonly observer: ResizeObserver;
  private readonly priorTouch: string;

  constructor(readonly canvas: HTMLCanvasElement, onUvRevealed?: (side: Side) => void) {
    this.onUvRevealed = onUvRevealed;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x101615, 1);

    // Fixed workshop reflections give the PVC and brass something to reflect between light hits.
    const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(this.renderer);
    this.reflections = pmrem.fromScene(room, .015, .1, 100, { size: 64 });
    this.scene.environment = this.reflections.texture;
    pmrem.dispose();
    disposeMeshResources(room);

    this.backdrop.receiveShadow = true;
    this.scene.add(this.pivot, this.backdrop, this.key, this.key.target, this.rim, this.fill, this.dust);
    this.camera.position.z = this.fit;
    this.rim.position.set(.7, .48, -.62);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -.00016;
    this.key.shadow.radius = 3;
    this.dust.material.uniforms.pixelRatio.value = this.renderer.getPixelRatio();
    this.placeLights();
    this.priorTouch = canvas.style.touchAction;
    canvas.style.touchAction = 'none';
    const opts = { signal: this.abort.signal };
    canvas.addEventListener('pointerdown', this.down, opts);
    canvas.addEventListener('pointermove', this.move, opts);
    canvas.addEventListener('pointerup', this.up, opts);
    canvas.addEventListener('pointercancel', this.up, opts);
    canvas.addEventListener('lostpointercapture', this.up, opts);
    canvas.addEventListener('wheel', this.wheel, { ...opts, passive: false });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  private placeLights() {
    this.key.position.set(-.54, .60, 1.50).multiplyScalar(this.span);
    this.key.target.position.set(-.055, .035, 0).multiplyScalar(this.span);
    this.toLamp.copy(this.key.position).normalize();
    this.key.distance = this.span * 4.4;
    this.key.shadow.camera.near = this.span * .18;
    this.key.shadow.camera.far = this.key.distance;
    this.key.shadow.camera.updateProjectionMatrix();
    this.key.shadow.normalBias = this.span * .00030;
    this.backdrop.position.z = -this.radius - this.span * .17;
    this.backdrop.scale.setScalar(this.span * 80);
    this.dust.position.copy(this.key.position);
    this.dust.scale.setScalar(this.span);
    this.dust.lookAt(this.key.target.position);
  }

  setItem(spec: Evidence) {
    const next = buildEvidenceModel(spec);
    if (this.model) {
      this.pivot.remove(this.model.object);
      disposeMeshResources(this.model.object);
    }
    this.releasePointer();
    this.turn = undefined;
    this.velocity.set(0, 0);
    this.model = next;
    next.object.position.sub(next.center);
    this.pivot.add(next.object);
    this.revealed.clear();
    const document = spec !== 'wheel' && 'frontText' in spec ? spec : undefined;
    this.facePitch = document?.kind === 'hardhat' ? -.92 : 0;
    this.pitch = this.facePitch || (document ? -.11 : -.25);
    this.yaw = document?.kind === 'hardhat' ? .34 : .235;
    this.target.set(this.yaw, this.pitch);
    this.pivot.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.uv = false;
    this.glow = 0;
    this.zoom = this.smoothZoom = 1;
    this.span = Math.max(next.width, next.height);
    this.radius = .5 * Math.hypot(next.width, next.height, next.thickness);
    this.placeLights();
    this.resize();
  }

  setUvMode(enabled: boolean) { this.uv = enabled; }

  flip(side?: Side) {
    const destination = side === 'back' ? Math.PI : 0;
    if (side && this.turn && Math.cos(this.turn.yaw - destination) > .99999999) return;
    const yaw = side
      ? this.yaw + Math.atan2(Math.sin(destination - this.yaw), Math.cos(destination - this.yaw))
      : (this.turn?.yaw ?? this.yaw) + Math.PI;
    this.releasePointer();
    this.velocity.set(0, 0);
    const pitch = Math.cos(yaw) > 0 ? this.facePitch : 0;
    this.target.set(yaw, pitch);
    this.turn = {
      fromYaw: this.yaw, fromPitch: this.pitch, yaw, pitch, elapsed: 0,
      duration: clamp(.23 + Math.abs(yaw - this.yaw) * .135, .25, .84),
    };
  }

  flipToBack() { this.flip('back'); }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth || this.canvas.getBoundingClientRect().width);
    const h = Math.max(1, this.canvas.clientHeight || this.canvas.getBoundingClientRect().height);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.model) {
      const extent = Math.max(this.model.height, this.model.width / this.camera.aspect);
      this.fit = .605 * extent / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + this.model.thickness / 2;
    }
    this.camera.far = Math.max(4, this.fit * 1.8 + this.span * 3);
    this.camera.updateProjectionMatrix();
  }

  private releasePointer() {
    const id = this.pointer;
    this.pointer = null;
    if (id !== null && this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
  }

  private down = (event: PointerEvent) => {
    if (event.button !== 0 || this.pointer !== null) return;
    this.turn = undefined;
    this.velocity.set(0, 0);
    this.target.set(this.yaw, this.pitch);
    this.pointer = event.pointerId;
    this.pointerAt.set(event.clientX, event.clientY);
    this.pointerTime = event.timeStamp;
    this.canvas.setPointerCapture(event.pointerId);
  };

  private move = (event: PointerEvent) => {
    if (event.pointerId !== this.pointer) return;
    const dt = clamp((event.timeStamp - this.pointerTime) / 1000, 1 / 240, .12);
    const gain = 4.1 / Math.max(220, Math.min(this.canvas.clientWidth, this.canvas.clientHeight));
    const yawStep = (event.clientX - this.pointerAt.x) * gain;
    const pitchStep = (event.clientY - this.pointerAt.y) * gain;
    this.target.x += yawStep;
    this.target.y = clamp(this.target.y + pitchStep, -1.48, 1.48);
    this.velocity.x = damp(this.velocity.x, clamp(yawStep / dt, -9, 9), 34, dt);
    this.velocity.y = damp(this.velocity.y, clamp(pitchStep / dt, -7, 7), 34, dt);
    this.pointerAt.set(event.clientX, event.clientY);
    this.pointerTime = event.timeStamp;
  };

  private up = (event: PointerEvent) => {
    if (event.pointerId !== this.pointer) return;
    const idle = Math.max(0, (event.timeStamp - this.pointerTime) / 1000);
    this.velocity.multiplyScalar(event.type === 'pointerup' && idle < .13 ? Math.exp(-idle * 16) : 0);
    this.releasePointer();
  };

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.canvas.clientHeight : 1;
    this.zoom = clamp(this.zoom * Math.exp(.0015 * event.deltaY * unit), .46, 1.8);
  };

  private rotate(dt: number) {
    if (this.turn) {
      const turn = this.turn;
      turn.elapsed += dt;
      const t = smoothstep(turn.elapsed / turn.duration, 0, 1);
      this.yaw = lerp(turn.fromYaw, turn.yaw, t);
      this.pitch = lerp(turn.fromPitch, turn.pitch, t);
      if (turn.elapsed >= turn.duration) this.turn = undefined;
    } else {
      if (this.pointer === null) {
        // Exact integral of angular velocity under exponential drag, independent of refresh rate.
        const drag = Math.exp(-5.4 * dt);
        this.target.addScaledVector(this.velocity, (1 - drag) / 5.4);
        this.velocity.multiplyScalar(drag);
        this.target.y = clamp(this.target.y, -1.48, 1.48);
      }
      this.yaw = damp(this.yaw, this.target.x, 24, dt);
      this.pitch = damp(this.pitch, this.target.y, 24, dt);
    }
    this.pivot.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  private illuminate(dt: number) {
    this.glow = damp(this.glow, this.uv ? 1 : 0, 7.5, dt);
    const g = this.glow;
    this.key.color.copy(warmKey).lerp(uvKey, g);
    this.key.intensity = this.span ** 2 * lerp(7.5, 6.8, g);
    this.rim.color.copy(coldRim).lerp(uvRim, g);
    this.rim.intensity = lerp(1.18, .68, g);
    this.fill.color.copy(sky).lerp(uvSky, g);
    this.fill.intensity = lerp(.46, .17, g);
    this.scene.environmentIntensity = lerp(.32, .044, g);
    this.dust.material.uniforms.uvMix.value = g;
    this.dust.material.uniforms.time.value += dt;

    if (!this.model) return;
    this.normal.set(0, 0, 1).applyQuaternion(this.pivot.quaternion);
    for (const side of sides) {
      const ink = this.model.ink[side];
      if (!ink) continue;
      const sign = side === 'front' ? 1 : -1;
      const facing = this.normal.z * sign, incidence = this.normal.dot(this.toLamp) * sign;
      const light = this.uv ? g * smoothstep(facing, .04, .56) * smoothstep(incidence, .02, .62) : 0;
      ink.emissiveIntensity = 2.35 * light;
      if (this.uv && light > .42 && this.onUvRevealed && !this.revealed.has(side)) {
        this.revealed.add(side);
        this.onUvRevealed(side);
      }
    }
  }

  start(spec?: Evidence) {
    if (spec) this.setItem(spec);
    if (this.running) return;
    this.running = true;
    this.resize();
    this.last = performance.now();
    this.tick(this.last);
  }

  private tick = (now: number) => {
    if (!this.running) return;
    const dt = clamp((now - this.last) / 1000, 0, .10);
    this.last = now;
    this.rotate(dt);
    this.smoothZoom = damp(this.smoothZoom, this.zoom, 13, dt);
    this.camera.position.z = Math.max(this.radius + this.camera.near * 2, this.fit * this.smoothZoom);
    this.illuminate(dt);
    if (!this.running) return;
    this.renderer.render(this.scene, this.camera);
    if (this.running) this.frame = requestAnimationFrame(this.tick);
  };

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
    this.releasePointer();
    this.velocity.set(0, 0);
  }

  dispose() {
    this.stop();
    this.observer.disconnect();
    this.abort.abort();
    this.canvas.style.touchAction = this.priorTouch;
    this.key.shadow.dispose();
    this.scene.environment = null;
    this.reflections.dispose();
    disposeMeshResources(this.scene);
    this.pivot.clear();
    this.model = undefined;
    this.scene.clear();
    this.renderer.dispose();
  }
}
