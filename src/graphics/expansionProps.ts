import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { EvidenceModel } from './inspectViewer';
import { disposeMeshResources } from './textures';
import {
  createBlueTicketTexture, createExpansionDetailTexture, createExpansionDocTexture, createExpansionFinish,
  createFeaturePhoneLcdTexture, type ExpansionDocId, type FeaturePhoneMode,
} from './expansionTextures';

export const EXPANSION_PROP_IDS = [
  'ITEM-PLAYER-PHONE', 'DOC-GU-STUB', 'TAPE-ZHAO', 'ITEM-BLUE-TICKET', 'DOC-LOFT-LOG', 'DOC-ZHAO-NOTES',
] as const;
export type ExpansionPropId = typeof EXPANSION_PROP_IDS[number];
type Ink = EvidenceModel['ink'];
type Finish = THREE.Material | THREE.Material[];
type XYZ = [number, number, number];
const tau = Math.PI * 2;

/** Shared root for free-standing assets. The object accessor also satisfies EvidenceModel. */
export class ExpansionGroup extends THREE.Group {
  private released = false;
  get object() { return this; }
  get disposed() { return this.released; }
  dispose() {
    if (this.released) return;
    this.released = true;
    this.removeFromParent();
    this.traverse(p => {
      if (p instanceof THREE.SpotLight || p instanceof THREE.PointLight) p.dispose();
    });
    disposeMeshResources(this);
  }
}

function group(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0) {
  const part = new THREE.Group();
  part.name = name; part.position.set(x, y, z);
  parent.add(part);
  return part;
}

function mesh<M extends Finish>(parent: THREE.Object3D, name: string, geometry: THREE.BufferGeometry, material: M, x = 0, y = 0, z = 0) {
  const part = new THREE.Mesh(geometry, material);
  part.name = name; part.position.set(x, y, z);
  part.castShadow = part.receiveShadow = true;
  parent.add(part);
  return part;
}

function box(parent: THREE.Object3D, name: string, w: number, h: number, d: number, mat: Finish,
             x = 0, y = 0, z = 0, radius = 0) {
  const geo = radius ? new RoundedBoxGeometry(w, h, d, 1, radius) : new THREE.BoxGeometry(w, h, d);
  return mesh(parent, name, geo, mat, x, y, z);
}

function oval(parent: THREE.Object3D, name: string, rx: number, ry: number, rz: number, mat: Finish,
              x = 0, y = 0, z = 0) {
  const part = mesh(parent, name, new THREE.SphereGeometry(1, 16, 10), mat, x, y, z);
  part.scale.set(rx, ry, rz);
  return part;
}

function rod(parent: THREE.Object3D, name: string, from: XYZ, to: XYZ, bottom: number, top: number, mat: Finish, sides = 10) {
  const a = new THREE.Vector3(...from), direction = new THREE.Vector3(...to).sub(a);
  const part = mesh(parent, name, new THREE.CylinderGeometry(top, bottom, direction.length(), sides), mat);
  part.position.copy(a).addScaledVector(direction, .5);
  part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  return part;
}

function cableGeometry(points: XYZ[], radius: number, segments = points.length * 3) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), segments, radius, 6, false);
}

function wire(parent: THREE.Object3D, name: string, points: XYZ[], radius: number, mat: Finish) {
  return mesh(parent, name, cableGeometry(points, radius), mat);
}

function rounded(w: number, h: number, r: number, cx = 0, cy = 0) {
  const x = cx - w / 2, y = cy - h / 2, s = new THREE.Shape();
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); s.closePath();
  return s;
}

function outline(points: number[][]) {
  return new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
}

function hole(x: number, y: number, r: number) {
  return new THREE.Path().absarc(x, y, r, 0, tau, false);
}

function extrude(s: THREE.Shape, depth: number, bevel = 0) {
  const geom = new THREE.ExtrudeGeometry(s, {
    depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 2, curveSegments: 5,
  }).translate(0, 0, -depth / 2 + bevel);
  geom.computeBoundingBox();
  const bounds = geom.boundingBox!, size = bounds.getSize(new THREE.Vector3());
  const { position, normal, uv } = geom.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = (position.getX(i) - bounds.min.x) / size.x, y = (position.getY(i) - bounds.min.y) / size.y;
    if (Math.abs(normal.getZ(i)) > .7) uv.setXY(i, normal.getZ(i) < 0 ? 1 - x : x, y);
    else uv.setXY(i, Math.abs(normal.getX(i)) > .7 ? y : x, .5 + position.getZ(i) / depth);
  }
  return geom;
}

function imprint(map: THREE.Texture, base?: THREE.MeshStandardMaterial) {
  const material = base?.clone() ?? new THREE.MeshStandardMaterial({ roughness: .85 });
  material.map = map;
  material.color.set(0xffffff);
  material.name = map.name;
  return material;
}

function plaque(parent: THREE.Object3D, name: string, w: number, h: number, mat: THREE.Material, x: number, y: number, z: number) {
  const p = mesh(parent, name, new THREE.PlaneGeometry(w, h), mat, x, y, z);
  p.castShadow = false;
  return p;
}

// Shared metre-scale workshop geometry for the world actors in the companion module.
export const expansionGeometry = { group, mesh, box, oval, rod, wire, cableGeometry, rounded, outline, hole, extrude, imprint, plaque };

function torus(parent: THREE.Object3D, name: string, r: number, gauge: number, mat: Finish, x: number, y: number, z: number) {
  return mesh(parent, name, new THREE.TorusGeometry(r, gauge, 7, 36), mat, x, y, z);
}

function faceScrew(parent: THREE.Object3D, x: number, y: number, z: number, radius: number, steel: THREE.Material, slot: THREE.Material) {
  rod(parent, 'Countersunk head', [x, y, z - radius * .2], [x, y, z], radius, radius * .88, steel, 12);
  box(parent, 'Slotted drive', radius * 1.26, radius * .21, radius * .06, slot, x, y, z + radius * .02).rotation.z = .41;
}

function evidence(id: ExpansionPropId) {
  const root = new ExpansionGroup();
  root.name = id;
  const body = group(root, 'Inspection faces');
  const ink: Ink = {};
  function frame() {
    const bounds = new THREE.Box3().setFromObject(body, true);
    body.position.y -= bounds.min.y;
    bounds.setFromObject(root, true);
    const { x: width, y: height, z: thickness } = bounds.getSize(new THREE.Vector3());
    return Object.assign(root, { ink, center: bounds.getCenter(new THREE.Vector3()), width, height, thickness }) satisfies EvidenceModel;
  }
  return { body, ink, frame };
}

function docFace(id: ExpansionDocId, side: 'front' | 'back', ink: Ink, base: THREE.MeshStandardMaterial) {
  const face = imprint(createExpansionDocTexture(id, side), base);
  face.emissive.set(0xe9fff1); face.emissiveIntensity = 0;
  face.emissiveMap = createExpansionDocTexture(id, side === 'front' ? 'uvFront' : 'uvBack');
  ink[side] = face;
  return face;
}

function leaf(parent: THREE.Object3D, name: string, w: number, h: number, stock: THREE.MeshStandardMaterial,
              front: THREE.Material, back: THREE.Material, z: number, fold: number) {
  const geo = new THREE.BoxGeometry(w, h, .00038, 26, 18, 1), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), u = x / w + .5, v = y / h + .5;
    const crease = Math.exp(-(((u - .50 - .013 * v) / .046) ** 2));
    const corner = Math.max(0, (u + v - 1.62) / .38);
    p.setZ(i, p.getZ(i) + fold * (.55 * crease + .16 * Math.sin(v * 5 - u * 2) + corner * corner));
  }
  geo.computeVertexNormals();
  return mesh(parent, name, geo, [stock, stock, stock, stock, front, back], 0, 0, z);
}

export function buildFeaturePhoneProp(mode: FeaturePhoneMode = 'no_service') {
  const { body, frame } = evidence('ITEM-PLAYER-PHONE');
  const shell = createExpansionFinish('vinyl', 0x434c52), silver = createExpansionFinish('paint', 0xaaaead);
  const rubber = createExpansionFinish('rubber', 0x333a3a), seam = createExpansionFinish('rubber', 0x202827);
  const steel = createExpansionFinish('alloy', 0x9d9c8e), stock = createExpansionFinish('paper', 0xc4bea3);
  const casing = rounded(.044, .103, .008);
  mesh(body, 'Injection-moulded rear shell', extrude(casing, .0176, .0025), shell, 0, 0, -.001);
  mesh(body, 'Graphite parting line', extrude(rounded(.0448, .104, .008), .0025, .0006), seam, 0, 0, .0057);
  const fascia = rounded(.044, .102, .008);
  fascia.holes.push(rounded(.034, .0223, .002, 0, .018));
  mesh(body, 'Chamfered silver fascia', extrude(fascia, .0038, .0009), silver, 0, 0, .0083);
  mesh(body, 'Keypad surround', extrude(rounded(.0407, .0525, .008), .0028, .0006), shell, 0, -.024, .0096);
  const seal = rounded(.0368, .025, .0031);
  seal.holes.push(rounded(.0332, .0193, .0012));
  mesh(body, 'Raised lens gasket', extrude(seal, .0026, .00035), seam, 0, .018, .0095);
  const glass = new THREE.MeshPhysicalMaterial({ roughness: .45, clearcoat: .65, clearcoatRoughness: .27 });
  glass.emissive.set(0xcbd9ac);
  let current = mode;
  function screen(next: FeaturePhoneMode) {
    glass.map?.dispose();
    current = next;
    glass.map = glass.emissiveMap = createFeaturePhoneLcdTexture(next);
    glass.emissiveIntensity = next === 'off' ? 0 : .32;
    glass.needsUpdate = true;
  }
  screen(mode);
  plaque(body, 'Recessed olive LCD', .0338, .020, glass, 0, .018, .0091);
  for (let i = 0; i < 3; i++) {
    mesh(body, 'Earpiece slot', extrude(rounded(.0098 - Math.abs(i - 1) * .0012, .00115, .00055), .0003), seam, 0, .037 + i * .0021, .01046);
  }
  const legend = imprint(createExpansionDetailTexture('keypad'), rubber);
  const ids = ['send', 'scroll', 'end', ...'123456789*0#'];
  for (let i = 0; i < ids.length; i++) {
    const col = i % 3, row = Math.floor(i / 3), x = (col - 1) * .0125, y = -.0017 - .0100 * row - Math.abs(col - 1) * .001;
    const cap = group(body, 'Key ' + ids[i], x, y, .01075);
    cap.rotation.z = (1 - col) * .092;
    mesh(cap, 'Moulded rubber cap', extrude(rounded(.01035, row ? .0058 : .0064, .00245), .0021, .00048), rubber);
    const key = plaque(cap, 'Pad-printed ' + ids[i], .0087, .00435, legend, 0, 0, .00110);
    const uv = key.geometry.attributes.uv;
    for (let j = 0; j < uv.count; j++) uv.setXY(j, (col + uv.getX(j)) / 3, 1 - (row + 1 - uv.getY(j)) / 5);
  }
  rod(body, 'Worn antenna boot', [.0148, .046, -.002], [.0148, .061, -.002], .0037, .0031, rubber);
  oval(body, 'Antenna tip', .00315, .0027, .00315, shell, .0148, .061, -.002);
  for (let i = 0; i < 3; i++) {
    torus(body, 'Antenna collar', .00355, .00041, seam, .0148, .050 + i * .0021, -.002).rotation.x = Math.PI / 2;
  }
  wire(body, 'Hairline fracture', [[.021, .038, .01025], [.018, .035, .01032], [.019, .0335, .01035],
    [.0161, .0299, .01035], [.0166, .0285, .0107]], .00018, seam);
  wire(body, 'Bezel fracture branch', [[.019, .0335, .01036], [.0165, .0328, .01036], [.0154, .0314, .01036]], .00013, seam);
  mesh(body, 'Battery-cover seam', extrude(rounded(.039, .076, .0053), .0016, .00045), seam, 0, -.009, -.0101);
  mesh(body, 'Removable battery door', extrude(rounded(.0378, .0746, .0053), .0022, .00055), shell, 0, -.009, -.0107);
  for (let i = 0; i < 4; i++) box(body, 'Thumb grip', .014 - i * .001, .00055, .00048, rubber, 0, -.033 - i * .002, -.012);
  const label = group(body, 'Taped ownership slip', .0004, -.0015, -.01205);
  label.rotation.set(0, Math.PI, -.085);
  box(label, 'Label fibre', .0315, .0115, .00045, stock);
  plaque(label, '许明 / 灰夹克', .031, .0107, imprint(createExpansionDetailTexture('battery'), stock), 0, 0, .00024);
  const tape = new THREE.MeshPhysicalMaterial({ color: 0xc3ad79, transparent: true, opacity: .34, roughness: .64, depthWrite: false });
  for (const x of [-.0146, .0145]) box(label, 'Old adhesive tape', .004, .014, .00022, tape, x, 0, .00037).rotation.z = x * 5;
  const rear = group(body, 'Rear fastener', -.0155, .043, -.0101); rear.rotation.y = Math.PI;
  faceScrew(rear, 0, 0, 0, .00135, steel, seam);
  const model = frame();
  return Object.assign(model, { setScreenMode(next: FeaturePhoneMode) { if (!model.disposed && next !== current) screen(next); } });
}

export function buildGuStubLedgerProp() {
  const { body, ink, frame } = evidence('DOC-GU-STUB');
  const board = createExpansionFinish('paper', 0x95866b), white = createExpansionFinish('paper', 0xe0d6bd);
  const pink = createExpansionFinish('paper', 0xcba5a1), ochre = createExpansionFinish('paper', 0xccbe8e);
  const ferric = createExpansionFinish('paint', 0x8b6448);
  const w = .215, h = .146;
  const back = docFace('DOC-GU-STUB', 'back', ink, board);
  box(body, 'Pressboard backing', .223, .151, .0025, [board, board, board, board, board, back], 0, 0, -.004);
  for (let i = 0; i < 8; i++) box(body, 'Carbon set ' + (i + 1), w - (i % 3) * .0018, h - (i % 2) * .0014,
    .00075, [ochre, pink, white][i % 3], .0013 * Math.sin(i), -.00048 * i, -.0023 + i * .00075);
  const copy = imprint(createExpansionDocTexture('DOC-GU-STUB', 'front'), pink); copy.color.setHex(0xd5abaa);
  leaf(body, 'Pink duplicate', w - .003, h - .002, pink, copy, pink, .0039, .0009);
  const hinge = group(body, 'Receipt leaf hinge', -w / 2 + .009, 0, .0052);
  const page = leaf(hinge, 'Signed top copy', w - .011, h, white, docFace('DOC-GU-STUB', 'front', ink, white), ochre, 0, .0016);
  page.position.x = (w - .011) / 2;
  box(body, 'Gummed spine cloth', .012, h + .001, .0089, board, -w / 2 + .0017, 0, .0003, .0007);
  for (const y of [-.043, .043]) wire(body, 'Oxidised staple', [[-.110, y - .006, .0038], [-.110, y - .006, .0063],
    [-.105, y - .005, .0065], [-.105, y + .006, .0064], [-.110, y + .006, .0061], [-.110, y + .006, .0038]], .00065, ferric);
  return Object.assign(frame(), {
    setOpen(open: boolean, dt = 1 / 60) { hinge.rotation.y = THREE.MathUtils.damp(hinge.rotation.y, open ? -2.78 : 0, 8, Math.max(0, dt)); },
  });
}

export function buildZhaoCassetteProp() {
  const { body, frame } = evidence('TAPE-ZHAO');
  const shell = createExpansionFinish('vinyl', 0x494842), edge = createExpansionFinish('rubber', 0x292c29);
  const hub = createExpansionFinish('vinyl', 0xbcb9a4), oxide = createExpansionFinish('vinyl', 0x5c4538);
  const steel = createExpansionFinish('alloy', 0xa9aaa1), gauze = createExpansionFinish('cloth', 0xd2cab3);
  const frameShape = rounded(.099, .062, .0034);
  frameShape.holes.push(rounded(.068, .024, .009, 0, .004));
  for (const x of [-.021, .021]) frameShape.holes.push(hole(x, -.0245, .0022));
  mesh(body, 'ABS cassette shell', extrude(frameShape, .0114, .00062), shell);
  const liner = rounded(.083,.041,.006,0,.003);
  liner.holes.push(hole(-.021,.004,.0156),hole(.021,.004,.0110));
  mesh(body, 'Graphite slip sheet', extrude(liner,.00031), edge);
  // Separate spools behind an actual opening. The exposed oxide packs have different diameters.
  for (const [x, radius] of [[-.021, .0154], [.021, .0107]]) {
    const pack = new THREE.Shape().absarc(0, 0, radius, 0, tau, false);
    pack.holes.push(hole(0, 0, .0066));
    mesh(body, 'Wound magnetic tape', extrude(pack, .006), oxide, x, .004);
    for (const z of [-.00325, .00325]) {
      for (let r = .0084; r < radius; r += .00165) torus(body, 'Oxide winding edge', r, .00014, edge, x, .004, z);
      const spool = new THREE.Shape().absarc(0, 0, .00775, 0, tau, false);
      spool.holes.push(hole(0, 0, .0047));
      mesh(body, 'Reel flange', extrude(spool, .0013), hub, x, .004, z);
      for (let i = 0; i < 6; i++) {
        const a = tau * i / 6;
        box(body, 'Drive lug', .0017, .0020, .0011, hub, x + .00465 * Math.sin(a), .004 + .00465 * Math.cos(a), z).rotation.z = -a;
      }
    }
  }
  const window = new THREE.MeshPhysicalMaterial({ color: 0x8e9889, transparent: true, opacity: .22, roughness: .39, depthWrite: false });
  for (const sign of [-1, 1]) {
    const pane = rounded(.069, .025, .0085);
    for (const x of [-.021, .021]) pane.holes.push(hole(x, 0, .0077));
    mesh(body, 'Smoked sight window', extrude(pane, .00045), window, 0, .004, .00495 * sign);
    const foot = outline([[-.033, -.030], [.033, -.030], [.029, -.020], [-.029, -.020]]);
    for (const x of [-.021, .021]) foot.holes.push(hole(x, -.0245, .0022));
    mesh(body, 'Head guide', extrude(foot, .0015, .00018), shell, 0, 0, .006 * sign);
  }
  for (const x of [-.044, .044]) for (const y of [-.025, .025]) faceScrew(body, x, y, .00595, .00205, steel, edge);
  box(body,'Oxide ribbon at head opening',.067,.0004,.0038,oxide,0,-.03155,0);
  box(body,'Central felt pressure pad',.008,.00075,.0041,hub,0,-.03128,0);
  const band = group(body, 'Hand-wrapped medical tape', -.001, .018, 0); band.rotation.z = -.18;
  const label = imprint(createExpansionDetailTexture('cloth-tape'), gauze);
  for (const sign of [-1, 1]) {
    const ribbon = new THREE.BoxGeometry(.098,.0133,.00058,52,3,1), p = ribbon.attributes.position;
    for(let i=0;i<p.count;i++) {
      const x=p.getX(i), y=p.getY(i), edgeWear=(y/.00665)**2;
      p.setY(i,y+edgeWear*(.00036*Math.sin(3400*x+sign)+.00019*Math.cos(1930*x)));
    }
    ribbon.computeVertexNormals();
    mesh(band,'Woven tape · 09.11 赵',ribbon,[gauze,gauze,gauze,gauze,label,label],0,0,sign*.00623);
  }
  for (const x of [-.049, .049]) box(band, 'Cloth return', .0008, .0132, .0129, gauze, x, 0, 0, .00029);
  return frame();
}

export function buildGateKeyTicketProp() {
  const { body, frame } = evidence('ITEM-BLUE-TICKET');
  const brass = createExpansionFinish('alloy', 0xb69a60), wireStock = createExpansionFinish('alloy', 0x97978a);
  const paper = createExpansionFinish('paper', 0xaabcc0);
  const ticket = group(body, 'Perforated phone claim stub', .014, .007, 0); ticket.rotation.z = -.12;
  const w = .093, h = .047, s = new THREE.Shape();
  s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, h / 2); s.lineTo(-w / 2, h / 2);
  for (let i = 0; i < 13; i++) {
    const y = h / 2 - i * .0036;
    s.lineTo(-w / 2, y - .0006); s.quadraticCurveTo(-w / 2 + .0028, y - .0017, -w / 2 + .0003, y - .0027);
  }
  s.closePath(); s.holes.push(hole(-.036, .013, .00235));
  const claim = imprint(createBlueTicketTexture(), paper);
  const card = extrude(s, .00058);
  const caps = card.groups[0].count, half = caps / 2;
  card.clearGroups(); card.addGroup(0, half, 0); card.addGroup(half, half, 1); card.addGroup(caps, card.attributes.position.count - caps, 0);
  mesh(ticket, 'Torn blue counterfoil', card, [paper, claim]);
  const key = group(body, 'Ward key', -.025, -.004, .004);
  key.rotation.z = -.39;
  const bow = rounded(.022, .020, .006, 0, .012);
  bow.holes.push(hole(0, .017, .00315));
  mesh(key, 'Pierced brass bow', extrude(bow, .0029, .00047), brass);
  const blade = outline([[-.0038,.007],[.0037,.007],[.0037,-.021],[.0059,-.023],[.0059,-.026],[.0023,-.026],
    [.0023,-.029],[.0053,-.031],[.0053,-.033],[.0015,-.036],[-.0038,-.034]]);
  mesh(key, 'Cut blade', extrude(blade, .00255, .00022), brass);
  box(key, 'Blade flute', .0010, .027, .0003, wireStock, -.0018, -.011, .00137);
  plaque(key, '三号柜', .016, .0064, imprint(createExpansionDetailTexture('key-bow'), brass), 0, .0087, .00149);
  const eye = new THREE.Vector3(-.036, .013, 0).applyEuler(ticket.rotation).add(ticket.position);
  const bore = new THREE.Vector3(0, .017, 0).applyEuler(key.rotation).add(key.position);
  // The wire actually crosses each bored plane, returning on the other side.
  wire(body, 'Twisted retaining wire', [[eye.x, eye.y, -.003], [eye.x, eye.y, .002], [eye.x - .001, eye.y + .009, .008],
    [bore.x, bore.y + .009, .009], [bore.x, bore.y, bore.z + .001], [bore.x, bore.y, -.002],
    [bore.x - .002, bore.y + .007, -.006], [eye.x - .001, eye.y + .006, -.005], [eye.x, eye.y - .001, -.002]], .00054, wireStock);
  return frame();
}

export function buildLoftBinderProp() {
  const { body, ink, frame } = evidence('DOC-LOFT-LOG');
  const vinyl = createExpansionFinish('vinyl', 0x737769), paper = createExpansionFinish('paper', 0xc9c7b1);
  const steel = createExpansionFinish('alloy', 0xb2b4a6), char = createExpansionFinish('rubber', 0x463c30);
  box(body, 'Vinyl back board', .182, .234, .0031, vinyl, 0, 0, -.0095, .0012);
  for (let i = 0; i < 8; i++) box(body, 'Notebook signatures', .164 - i % 2 * .0013, .218 - i % 3 * .001,
    .0015, paper, .004, Math.sin(i) * .001, -.0071 + i * .00152);
  const cover = rounded(.179, .230, .003);
  cover.holes.push(hole(.069, -.091, .0035));
  mesh(body, 'Cigarette-pitted vinyl board', extrude(cover, .0035, .0007), vinyl, 0, 0, .0067);
  oval(body, 'Carbonised dimple', .00355, .00345, .00068, char, .069, -.091, .0074);
  torus(body, 'Melted burn lip', .0036, .00057, char, .069, -.091, .00832);
  box(body, 'Cloth spine', .014, .234, .023, vinyl, -.086, 0, -.001, .0023);
  plaque(body, 'Archive spine label', .109, .028, imprint(createExpansionDetailTexture('binder'), paper), .008, .091, .00852);
  const front = docFace('DOC-LOFT-LOG', 'front', ink, paper), back = docFace('DOC-LOFT-LOG', 'back', ink, paper);
  plaque(body, '监看簿 · duty entries', .115, .1533, front, .009, -.0105, .00856);
  const reverse = plaque(body, 'Rear pastedown', .151, .2013, back, .005, 0, -.01111); reverse.rotation.y = Math.PI;
  for (const y of [-.073, 0, .073]) {
    const ring = torus(body, 'Nickel binder ring', .0137, .0013, steel, -.081, y, .0017);
    ring.rotation.x = Math.PI / 2 - .16;
    box(body, 'Ring shoe', .014, .006, .0012, steel, -.079, y, .00835, .0005);
  }
  return frame();
}

export function buildZhaoNotesProp() {
  const { body, ink, frame } = evidence('DOC-ZHAO-NOTES');
  const tin = createExpansionFinish('alloy', 0x9d9c8b), paper = createExpansionFinish('paper', 0xc3cebf);
  const rim = rounded(.170, .117, .009); rim.holes.push(rounded(.157, .104, .0056));
  const metal = extrude(rim, .0068, .0008), p = metal.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const dent = Math.exp(-(((y - .024) / .016) ** 2)) * Math.max(0, x / .086) ** 5;
    p.setXYZ(i, x - .0035 * dent, y, p.getZ(i) - dent * .0019);
  }
  metal.computeVertexNormals();
  mesh(body, 'Dented rolled tin lid edge', metal, tin, 0, 0, -.002);
  const page = leaf(body, 'Folded freight receipt', .163, .111, paper, docFace('DOC-ZHAO-NOTES', 'front', ink, paper),
    docFace('DOC-ZHAO-NOTES', 'back', ink, paper), -.0006, .0063);
  page.rotation.z = -.012;
  return frame();
}

export function buildExpansionInspectProp(id: ExpansionPropId) {
  switch (id) {
    case 'ITEM-PLAYER-PHONE': return buildFeaturePhoneProp();
    case 'DOC-GU-STUB': return buildGuStubLedgerProp();
    case 'TAPE-ZHAO': return buildZhaoCassetteProp();
    case 'ITEM-BLUE-TICKET': return buildGateKeyTicketProp();
    case 'DOC-LOFT-LOG': return buildLoftBinderProp();
    case 'DOC-ZHAO-NOTES': return buildZhaoNotesProp();
  }
}
