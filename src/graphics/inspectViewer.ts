import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { DocumentSpec, TapeSpec } from '../types';
import {
  createBrushedMetalPBR, createDocumentTexture, createPaperPBR, createUvOverlayTexture,
  disposeMeshResources, seededRandom,
} from './textures';

type Evidence = DocumentSpec | TapeSpec;
type Side = 'front' | 'back';
export interface EvidenceModel {
  object: THREE.Group;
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

function printedFaces(spec: DocumentSpec, stock: THREE.MeshStandardMaterial, ink: EvidenceModel['ink']) {
  return sides.map(side => {
    const options = { id: spec.id, kind: spec.kind, side, title: spec.title, subtitle: spec.subtitle };
    const face = stock.clone();
    face.color.set(0xffffff);
    face.map = createDocumentTexture(side === 'front' ? spec.frontText : spec.backText, options);
    const lines = side === 'front' ? spec.uvFrontText : spec.uvBackText;
    if (lines?.length) {
      face.emissiveMap = createUvOverlayTexture(lines, options);
      face.emissive.set(0x97ffff);
      face.emissiveIntensity = 0;
      ink[side] = face;
    }
    return face;
  });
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
  const book = spec.id === 'DOC-01', chart = spec.kind === 'strip_chart', plan = spec.kind === 'blueprint';
  const w = chart || plan ? .320 : .218, h = chart || plan ? .224 : .292, d = book ? .0108 : .00042;
  const stock = createPaperPBR();
  stock.bumpScale = .00012;
  const [front, back] = printedFaces(spec, stock, ink);

  function rise(u: number, v: number) {
    const cockle = .0024 * Math.sin(4.6 * u + 1.3 * v) * Math.sin(3.7 * v - .4);
    const corner = Math.max(0, (u + v - 1.60) / .40);
    if (book) return u * (cockle * .55 + .004 * corner ** 2);
    if (chart) return cockle + .019 * (1 - u) ** 4 + .011 * u ** 5 * (.6 + .4 * v);
    if (plan) {
      const fold = Math.exp(-((u - .50) ** 2) / .00065) - .55 * Math.exp(-((v - .49) ** 2) / .0012);
      return cockle + .0031 * fold + .011 * corner ** 2 + .005 * (1 - u) ** 3;
    }
    return cockle + .012 * corner ** 2 + .0055 * ((1 - u) * (1 - v)) ** 3;
  }

  const sheet = new THREE.BoxGeometry(w, h, d, 44, 36, 1);
  const { position, normal, uv } = sheet.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const u = x / w + .5, v = y / h + .5;
    if (Math.abs(normal.getZ(i)) < .5) uv.setXY(i, Math.abs(normal.getX(i)) > .5 ? v : u, z / d + .5);
    position.setZ(i, z + rise(u, v));
  }
  sheet.computeVertexNormals();
  if (book) {
    const edge = canvas2d(256, 96), random = seededRandom(4711);
    edge.fillStyle = '#bdac87';
    edge.fillRect(0, 0, 256, 96);
    for (let y = 1; y < 96; y += 2 + Math.floor(random() * 3)) {
      edge.fillStyle = random() < .45 ? '#d9c9a5' : '#8b8068';
      edge.fillRect(0, y, 256, 1);
    }
    stock.map?.dispose();
    stock.map = canvasMap(edge);
    const binding = new THREE.MeshStandardMaterial({ color: 0x394741, roughness: .87 });
    solid(object, molding(roundedRect(.007, h + .001, .0011), d + .001, .00045), binding, -w / 2 + .001);
    const clip = new THREE.Group();
    clip.position.set(-.048, h / 2, rise(.5 - .048 / w, 1));
    object.add(clip);
    binderClip(clip, d / 2);
  }
  solid(object, sheet, [stock, stock, stock, stock, front, back]);

  if (spec.id === 'DOC-04') {
    const brass = brushed(0xad853e, .68), x = -w / 2 + .008;
    for (const y of [.112, .133]) {
      const staple = new THREE.Group();
      staple.position.set(x, y, rise(x / w + .5, y / h + .5));
      staple.rotation.z = -.64;
      object.add(staple);
      // The two clinched legs are visible independently on the reverse.
      wire(staple, [
        [-.0012, .0001, -.0007], [-.0054, 0, -.00075], [-.0057, 0, .00025],
        [-.0051, 0, .00078], [.0051, 0, .00078], [.0057, 0, .00025],
        [.0054, 0, -.00075], [.0013, -.00025, -.0007],
      ], .00043, brass);
    }
  }
}

// Scratches change the height and specular lobe of the laminate as it turns in the beam.
function laminateWear() {
  const g = canvas2d(768, 480), random = seededRandom(114);
  g.fillStyle = 'rgb(144,73,0)';
  g.fillRect(0, 0, 768, 480);
  g.lineCap = 'round';
  for (let i = 0; i < 460; i++) {
    const x = random() * 768, y = random() * 480, length = 1 + random() ** 3 * 56;
    const angle = -.46 + (random() - .5) * 1.7;
    g.strokeStyle = i % 5 ? 'rgba(93,160,0,.58)' : 'rgba(58,217,0,.85)';
    g.lineWidth = .45 + random() * .9;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + length * .55, y + length * angle * .38, x + length, y + length * angle);
    g.stroke();
  }
  const { width, height } = g.canvas;
  const heightMap = g.getImageData(0, 0, width, height).data;
  const normals = canvas2d(width, height), normalMap = normals.createImageData(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = 4 * (y * width + x);
    const right = x + 1 < width ? i + 4 : i;
    const below = y + 1 < height ? i + 4 * width : i;
    normalMap.data[i] = 128 + heightMap[i] - heightMap[right];
    normalMap.data[i + 1] = 128 + heightMap[below] - heightMap[i];
    normalMap.data[i + 2] = normalMap.data[i + 3] = 255;
  }
  normals.putImageData(normalMap, 0, 0);
  return { wear: canvasMap(g, false), normal: canvasMap(normals, false) };
}

function badgeArtifact(object: THREE.Group, spec: DocumentSpec, ink: EvidenceModel['ink']) {
  const w = .092, h = .058, slotY = .0253;
  const { wear, normal } = laminateWear();
  const pvc = new THREE.MeshPhysicalMaterial({
    color: 0xc6c7ad, roughness: .82, roughnessMap: wear, bumpMap: wear, bumpScale: .000075,
    clearcoat: .94, clearcoatRoughness: .66, clearcoatRoughnessMap: wear,
    clearcoatNormalMap: normal, clearcoatNormalScale: new THREE.Vector2(.40, .40), ior: 1.49,
  });
  const [front, back] = printedFaces(spec, pvc, ink);
  // The magnetic oxide sits under the clear overlay, in the reserved band above the footer.
  const original = back.map!;
  const image = original.image as HTMLCanvasElement;
  const g = canvas2d(image.width, image.height), { width, height } = g.canvas;
  g.drawImage(image, 0, 0);
  const top = Math.round(height * .80), band = Math.round(height * .101);
  const stripe = g.createLinearGradient(0, top, 0, top + band);
  stripe.addColorStop(0, '#51463e');
  stripe.addColorStop(.1, '#302b2b');
  stripe.addColorStop(.72, '#29272a');
  stripe.addColorStop(1, '#433735');
  g.globalCompositeOperation = 'darken';
  g.fillStyle = stripe;
  g.fillRect(0, top, width, band);
  g.globalCompositeOperation = 'source-over';
  const random = seededRandom(492);
  for (let i = 0; i < 105; i++) {
    g.fillStyle = '#c0a58328';
    g.fillRect(random() * width, top + random() * band, 3 + random() ** 2 * 70, .7);
  }
  original.dispose();
  back.map = canvasMap(g);
  const card = roundedRect(w, h, .0037);
  card.holes.push(roundedRect(.014, .0031, .0015, 0, slotY));
  solid(object, printCaps(molding(card, .0016, .00030), w, h), [back, front, pvc]);

  const clip = new THREE.Group();
  clip.position.set(0, slotY, 0);
  clip.rotation.set(0, -.31, -.18);
  object.add(clip);
  const strap = new THREE.MeshStandardMaterial({ color: 0x424038, roughness: .85 });
  foldedStrip(clip, [
    [.009, .0021], [.0003, .00155], [-.0006, 0], [.0003, -.00155], [.011, -.0022],
    [.012, 0], [.0106, .0022], [.0103, .0015], [.0112, 0], [.0105, -.0015],
    [.0007, -.001], [.0001, 0], [.0007, .001], [.009, .0015],
  ], .005, .00007, strap);
  const nickel = brushed(0xb5bab0, .69), spring = brushed(0x716345, .74);
  const jaw = [[.006, .0032], [.012, .0013], [.017, .0027], [.025, .0018], [.026, .0011]];
  for (let i = 0; i < 5; i++) jaw.push([.025 - i * .0014, .00035], [.0245 - i * .0014, .00125]);
  jaw.push([.016, .0019], [.012, .00055], [.006, .0024]);
  foldedStrip(clip, jaw.map(([y, z]) => [y, -z]), .0074, .00013, nickel);
  for (const x of [-.0031, .0031]) {
    foldedStrip(clip, jaw, .00145, .00013, nickel).position.x = x;
  }
  const lever = roundedRect(.0078, .0137, .0015);
  lever.holes.push(roundedRect(.0036, .0064, .0014, 0, .0008));
  solid(clip, molding(lever, .00064, .00013), nickel, 0, .0189, .00248).rotation.x = -.065;
  const rivet = new THREE.SphereGeometry(.00115, 16, 10);
  solid(clip, rivet, nickel, 0, .0075, .0024).scale.z = .48;
  const pin = new THREE.CylinderGeometry(.00145, .00145, .0104, 20).rotateZ(Math.PI / 2);
  solid(clip, pin, nickel, 0, .012, 0);
  const coil: [number, number, number][] = [];
  for (let i = 0; i <= 40; i++) {
    const a = i * tau / 10;
    coil.push([-.0048 + i * .00012, .012 + .00165 * Math.cos(a), .00165 * Math.sin(a)]);
  }
  wire(clip, coil, .00027, spring);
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

function brassPlate(object: THREE.Group, spec: DocumentSpec, ink: EvidenceModel['ink']) {
  const w = .245, h = .169, d = .0068, fw = w - .009, fh = h - .009;
  const brass = brushed(0xc5a065);
  const [front, back] = printedFaces(spec, brass, ink);
  // Two meeting chamfers leave a continuous incised V around the printed brass on both faces.
  const rim = roundedRect(w - .0024, h - .0024, .0056);
  rim.holes.push(roundedRect(fw + .0022, fh + .0022, .0039));
  solid(object, molding(rim, d, .00125), brass);
  const face = roundedRect(fw, fh, .003);
  const centers = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const p = new THREE.Vector2(x * fw * (.5 - 41 / 1024), y * fh * (.5 - 40 / 704));
    centers.push(p);
    face.holes.push(bore(p.x, p.y, .0039));
  }
  solid(object, printCaps(molding(face, d, .00074), fw, fh), [back, front, brass]);
  countersunkScrews(object, centers, d / 2, .00302, brushed(0xa29573, .75), false);
}

function tapeLabel(tape: TapeSpec, side: Side, accent: string) {
  const g = canvas2d(896, 160), random = seededRandom(tape.id.charCodeAt(5));
  g.fillStyle = '#cfc4a6';
  g.fillRect(0, 0, 896, 160);
  for (let i = 0; i < 1600; i++) {
    g.fillStyle = i % 3 ? '#69584017' : '#fff6d82e';
    g.fillRect(random() * 896, random() * 160, 1 + random() * 3, 1);
  }
  g.fillStyle = accent;
  g.fillRect(0, 137, 896, 8);
  g.fillRect(16, 16, 82, 105);
  g.fillStyle = '#e9dfc6';
  g.font = 'bold 79px monospace';
  g.fillText(side === 'front' ? 'A' : 'B', 34, 99);
  g.fillStyle = '#333830';
  g.font = 'bold 35px monospace';
  g.fillText('SUB-07   /   ' + tape.id, 119, 54);
  g.fillStyle = '#726f59';
  g.fillRect(120, 64, 748, 2);
  g.fillStyle = '#343831';
  g.font = '37px "Noto Sans CJK SC", sans-serif';
  g.fillText(tape.label, 118, 112, 749);
  const label = createPaperPBR();
  label.map?.dispose();
  label.map = canvasMap(g);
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
  const variant = tape.id === 'TAPE-A' ? 0 : tape.id === 'TAPE-B' ? 1 : 2;
  const shell = moldedPlastic([0x444b45, 0x4d4b46, 0x3e464d][variant]);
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

  const leftRadius = [.0156, .0134, .0104][variant], rightRadius = [.0104, .0131, .0156][variant];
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
    solid(face, sticker, tapeLabel(tape, side, ['#80513e', '#51685c', '#556878'][variant]), 0, .0218, d / 2 + .00013);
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

export function buildEvidenceModel(spec: Evidence): EvidenceModel {
  const object = new THREE.Group(), ink: EvidenceModel['ink'] = {};
  object.name = spec.id;
  if (!('frontText' in spec)) cassette(object, spec);
  else if (spec.kind === 'badge') badgeArtifact(object, spec, ink);
  else if (spec.kind === 'metal_plate') brassPlate(object, spec, ink);
  else paperArtifact(object, spec, ink);
  const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
  return { object, width: size.x, height: size.y, thickness: size.z, ink };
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
  private turn?: { fromYaw: number; fromPitch: number; yaw: number; elapsed: number; duration: number };
  private model?: EvidenceModel;
  private yaw = 0;
  private pitch = 0;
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
    const center = new THREE.Box3().setFromObject(next.object).getCenter(new THREE.Vector3());
    next.object.position.sub(center);
    this.pivot.add(next.object);
    this.revealed.clear();
    this.pitch = 'frontText' in spec ? -.11 : -.25;
    this.yaw = .235;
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
    this.target.set(yaw, 0);
    this.turn = {
      fromYaw: this.yaw, fromPitch: this.pitch, yaw, elapsed: 0,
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
      this.pitch = lerp(turn.fromPitch, 0, t);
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
      const light = g * smoothstep(facing, .04, .56) * smoothstep(incidence, .02, .62);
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
