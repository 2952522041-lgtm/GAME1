import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { ArtifactSide as Side, DocumentSpec, TapeSpec } from '../types';
import { EXPANSION_DOCUMENTS, type ExpansionDocumentId } from '../data/expansionData';
import { buildExpansionInspectProp, EXPANSION_PROP_IDS, type ExpansionPropId } from './expansionProps';
import { createExpansionDocTexture, createExpansionFinish } from './expansionTextures';
import {
  artifactUvLines, createArtifactReliefTexture, createArtifactTexture, createArtifactUvTexture,
  createPaperPBR, createValvePaintPBR, createTapeLabelTexture, createTapeSpineTexture, disposeMeshResources,
  photoArea, photoBadgeUv, remainsRegions, seededRandom, watchCrystalCracks,
} from './textures';

export type ExpansionInspectId = ExpansionPropId | 'DOC-GU-DISPATCH' | 'ITEM-GATE-KEY';
const expansionIds = new Set<string>([...EXPANSION_PROP_IDS, 'DOC-GU-DISPATCH', 'ITEM-GATE-KEY']);
export function isExpansionInspectId(id: string): id is ExpansionInspectId { return expansionIds.has(id); }
type Evidence = DocumentSpec | TapeSpec | 'wheel' | ExpansionInspectId;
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
  geometry.translate(0, 0, -depth / 2 + bevel);
  geometry.computeBoundingBox();
  const bounds=geometry.boundingBox!, size=bounds.getSize(new THREE.Vector3());
  const {position,normal,uv}=geometry.attributes;
  for (let i=0; i<uv.count; i++) {
    if (Math.abs(normal.getZ(i))>.98) {
      uv.setXY(i,(position.getX(i)-bounds.min.x)/size.x,(position.getY(i)-bounds.min.y)/size.y);
    } else {
      const along=Math.abs(normal.getX(i))>.7 ? position.getY(i) : position.getX(i);
      uv.setXY(i,along/Math.max(size.x,size.y),position.getZ(i)/depth+.5);
    }
  }
  return geometry;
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
  const marks=grainMap('metal');
  return new THREE.MeshStandardMaterial({name:'Scored fitting steel',color,metalness:.93,roughness,
    roughnessMap:marks,metalnessMap:marks,bumpMap:marks,bumpScale:.000075});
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

function printedSide<M extends THREE.MeshStandardMaterial>(spec: DocumentSpec, side: Side, stock: M, ink: EvidenceModel['ink']) {
  const face = stock.clone();
  face.name = spec.id+' '+side;
  face.color.set(0xffffff);
  face.map = createArtifactTexture(spec, side);
  face.map.name = face.name+' print';
  if (spec.kind !== 'hardhat') {
    face.roughnessMap = face.bumpMap = createArtifactReliefTexture(spec,side);
    face.roughnessMap.name = face.name+' surface';
    face.roughness = 1;
    if (face.metalnessMap) face.metalnessMap = face.roughnessMap;
  }
  if (artifactUvLines(spec, side).length) {
    face.emissiveMap = createArtifactUvTexture(spec, side);
    face.emissiveMap.name = face.name+' 365 nm';
    face.emissive.set(0xecffff);
    face.emissiveIntensity = 0;
    ink[side] = face;
  }
  return face;
}

function binderClip(parent: THREE.Object3D, halfDepth: number) {
  const steel = brushed(0x575952), polished = brushed(0xbab8a7, .60);
  const lip = halfDepth + .0005, crown = lip + .0034;
  foldedStrip(parent, [
    [-.006, lip], [.003, crown], [.005, crown - .001], [.005, -crown + .001], [.003, -crown],
    [-.006, -lip], [-.006, -lip - .0008], [.003, -crown - .0009], [.006, -crown + .0006],
    [.006, crown - .0006], [.003, crown + .0009], [-.006, lip + .0008],
  ], .026, .00018, steel);
  const hem = new THREE.CylinderGeometry(.00122, .00122, .0264, 14).rotateZ(Math.PI / 2);
  for (const sign of [-1, 1]) {
    solid(parent, hem, steel, 0, -.0057, sign * (lip + .001));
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
  if (spec.id==='DOC-PUMP-LOG') {
    const shape=roundedRect(w,h,.0038), x=-.082, y=h/2-.011;
    shape.holes.push(bore(x,y,.0038));
    const glaze=new THREE.MeshPhysicalMaterial({clearcoat:.49,clearcoatRoughness:.79,bumpScale:.00017});
    const front=printedSide(spec,'front',glaze,ink), back=printedSide(spec,'back',glaze,ink);
    for (const side of [front,back]) {
      side.clearcoatRoughnessMap=side.roughnessMap; side.metalness=1; side.metalnessMap=side.bumpMap;
    }
    glaze.dispose();
    const metal=brushed(0x989078);
    solid(object,printCaps(molding(shape,.0012,.00024),w,h),[back,front,metal]).name='Enamel shift card';
    const eye=new THREE.TorusGeometry(.00395,.00078,8,24);
    for (const sign of [-1,1]) solid(object,eye,metal,x,y,sign*.00075);
    wire(object,[[x,y,.0009],[-.088,h/2+.014,.004],[-.074,h/2+.031,0],
      [-.061,h/2+.020,-.005],[x-.0009,y,-.0015]],.0013,woven(0x4e4638));
    return;
  }
  const stock = createPaperPBR();
  stock.color.setHex(0xbca780); stock.bumpScale = .00012;
  const front = printedSide(spec, 'front', stock, ink), back = printedSide(spec, 'back', stock, ink);
  function rise(u: number, v: number) {
    const corner = Math.max(0, (u + v - 1.55) / .45);
    const curl = .0021 * Math.sin(4.6 * u + 1.3 * v) * Math.sin(3.7 * v - .4) + .011 * corner ** 2;
    const fold = Math.exp(-((u - .50 + .022 * v) ** 2) / .00030);
    const cross = Math.exp(-((v - .48 - .013 * u) ** 2) / .00052);
    if (note) return curl + .0043 * fold - .0041 * cross + .005 * Math.abs(u - .53 * v - .19)
      + .0020 * Math.sin(13 * u + 8 * v) * Math.sin(10 * v);
    if (letter) return curl + .0027 * cross - .0018 * fold + .004 * (1 - u) ** 4;
    return curl + .0012 * cross + .004 * ((1 - u) * (1 - v)) ** 3;
  }
  const page = new THREE.BoxGeometry(w, h, d, 36, 44, 1);
  const { position } = page.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i);
    const u = x / w + .5, v = y / h + .5;
    const torn = note ? .0010 * (Math.sin(v * 69) + .63 * Math.sin(v * 105)) :
      spec.kind === 'paper' ? .00066 * Math.max(0, Math.cos(v * 26 * tau)) : 0;
    // A diagonal hinged corner on the medicine-bag lining folds towards the reader.
    const dogEar = note ? Math.max(0, (u+v-1.84)*w*.5) : 0;
    position.setXYZ(i, x + torn * (1 - u) ** 19 - dogEar*.66, y-dogEar*.50,
      position.getZ(i) + rise(u, v)+dogEar*.88);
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
  const { x, y, width, height } = photoArea;
  const emulsion = new THREE.MeshPhysicalMaterial({
    clearcoat: .9, clearcoatRoughness: .66, ior: 1.5, bumpScale: .000025,
  });
  const front = printedSide(spec, 'front', emulsion, ink);
  front.clearcoatRoughnessMap = front.roughnessMap;
  const back = printedSide(spec, 'back', stock, ink);
  emulsion.dispose();
  solid(object, printCaps(molding(roundedRect(w,h,.0009),d,.00013),w,h), [back,front,stock]);
  // A raised paper mask around the slightly recessed glossy positive.
  const mask = roundedRect(w-.00026,h-.00026,.00075);
  mask.holes.push(roundedRect(w*photoArea.w/width,h*photoArea.h/height,.00012,
    w*((x+photoArea.w/2)/width-.5),h*(.5-(y+photoArea.h/2)/height)));
  const borderStock = stock.clone(); borderStock.map = front.map;
  solid(object, printCaps(molding(mask,.00034,.000065),w,h), [stock,borderStock,stock], 0,0,d/2+.00013).name='Instant-film paper mask';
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
    face.metalnessMap = face.bumpMap;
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
  // A nail skipped at the ends of each stroke. Cut the footprint out of the
  // front cap and meet its two sloping walls below the surface.
  const facets: number[] = [], indices: number[] = [], backs: THREE.Shape[] = [];
  for (let k=0; k<7; k++) {
    const left: THREE.Vector2[] = [], right: THREE.Vector2[] = [];
    for (let j=0; j<=5; j++) {
      const t=j/5, breadth=.00005+.00059*Math.sin(t*Math.PI);
      const x=-.069+k*.0049+.0038*t+.00038*Math.sin(13*t+k);
      const y=.070-.013*t+.0017*Math.sin(k);
      left.push(new THREE.Vector2(x-breadth,y)); right.push(new THREE.Vector2(x+breadth,y));
      const i=facets.length/3;
      facets.push(x-breadth,y,d/2,x,y,d/2-breadth*1.4,x+breadth,y,d/2);
      if (j>0) indices.push(i-3,i,i-2,i,i+1,i-2,i-2,i+1,i-1,i+1,i+2,i-1);
    }
    const outline=left.concat(right.reverse());
    face.holes.push(new THREE.Path(outline));
    backs.push(new THREE.Shape(outline.map(p=>new THREE.Vector2(-p.x,p.y))));
  }
  const cuts=new THREE.BufferGeometry();
  cuts.setAttribute('position',new THREE.Float32BufferAttribute(facets,3)); cuts.setIndex(indices); cuts.computeVertexNormals();
  const cutUV=[];
  for (let i=0; i<facets.length; i+=3) cutUV.push(.5+facets[i]/fw,.5+facets[i+1]/fh);
  cuts.setAttribute('uv',new THREE.Float32BufferAttribute(cutUV,2));
  const bare=brushed(0xb6b6a7,.48);
  solid(object,cuts,bare).name='Incised nail strokes';
  const seals=new THREE.ShapeGeometry(backs);
  const uv=seals.attributes.uv, pos=seals.attributes.position;
  for (let i=0; i<uv.count; i++) uv.setXY(i,.5+pos.getX(i)/fw,.5+pos.getY(i)/fh);
  solid(object,seals.rotateY(Math.PI),back,0,0,-d/2);
  solid(object, printCaps(molding(face, d), fw, fh), [back, front, iron]);
  const sink=new THREE.LatheGeometry([new THREE.Vector2(.00392,.00073),new THREE.Vector2(.0032,0)],24).rotateX(Math.PI/2);
  for (const p of centers) for (const sign of [-1,1]) {
    const bevel=solid(object,sink,bare,p.x,p.y,sign*(d/2-.00073));
    bevel.rotation.y=sign>0?0:Math.PI;
  }
  countersunkScrews(object, centers, d / 2, .00302, brushed(0x989b91, .75), false);
}

function tapeLabel(tape: TapeSpec, side: Side | 'spine') {
  const label = createPaperPBR();
  label.map?.dispose();
  label.map = side==='spine'?createTapeSpineTexture(tape):createTapeLabelTexture(tape,side);
  label.name = tape.id+' '+side;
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
  solid(parent, winding, windingMaterial, x, y).name='Ferric tape winding';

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
  solid(parent, molding(hub, .0098, .00020), hubMaterial, x, y).name='Six-tooth reel hub';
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

type Grain = 'mold' | 'cloth' | 'metal';
const grains = new Map<Grain, THREE.DataTexture>();
function grainMap(kind: Grain) {
  let master=grains.get(kind);
  if (!master) {
    const size=128, pixels=new Uint8Array(size*size*4), r=seededRandom(238);
    const turning=Float32Array.from({length:size},()=>r());
    for (let y=0,i=0; y<size; y++) for (let x=0; x<size; x++,i+=4) {
      const thread=((x>>2)+(y>>2))%2 ? x : y;
      const height=kind==='cloth' ? 124-45*Math.cos(thread*tau/4)+r()*27 : 90+r()*78;
      pixels[i]=height; pixels[i+1]=kind==='cloth' ? 181+height*.31 : 133+r()*82; pixels[i+3]=255;
      if (kind==='metal') {
        const score=turning[y], pit=r()>.987;
        pixels[i]=119+score*32+(pit?-39:r()*11); pixels[i+1]=105+score*68+(pit?64:r()*18);
        pixels[i+2]=pit?98:235+score*19;
      }
    }
    master=new THREE.DataTexture(pixels,size,size);
    master.wrapS=master.wrapT=THREE.RepeatWrapping; master.repeat.set(3,2);
    master.magFilter=THREE.LinearFilter; master.minFilter=THREE.LinearMipmapLinearFilter;
    master.generateMipmaps=master.needsUpdate=true; grains.set(kind,master);
  }
  return master.clone();
}

function moldedPlastic(color: number) {
  const grain=grainMap('mold');
  return new THREE.MeshStandardMaterial({color,roughness:.86,roughnessMap:grain,bumpMap:grain,bumpScale:.00008});
}

function woven(color: number) {
  const weave=grainMap('cloth');
  return new THREE.MeshStandardMaterial({name:'Woven cotton',color,roughness:1,
    roughnessMap:weave,bumpMap:weave,bumpScale:.00020,side:THREE.DoubleSide});
}

function cassette(object: THREE.Group, tape: TapeSpec) {
  const w = .103, h = .065, d = .012, skin = .00155, axleY = .001;
  const fieldTape = tape.id === 'TAPE-WANG';
  const shell = moldedPlastic(fieldTape ? 0x48443e : 0x3e4946);
  const casing = fieldTape ? shell : new THREE.MeshPhysicalMaterial({
    name:'Smoked polystyrene',color:0x78867b,roughness:.68,roughnessMap:shell.roughnessMap,
    bumpMap:shell.bumpMap,bumpScale:.000048,clearcoat:.48,clearcoatRoughness:.24,
    transparent:true,opacity:.52,depthWrite:false,
  });
  const seam = new THREE.MeshStandardMaterial({ color: 0x292e2b, roughness: .68 });
  const hubs = moldedPlastic(0xd4cbb0); hubs.roughness=.64;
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
  solid(object, new THREE.BoxGeometry(.009, .0018, .0040),woven(0x65523e), 0, -.029).name='Felt pressure pad';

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
    transparent: true, opacity: .21, depthWrite: false, clearcoatRoughnessMap: shell.roughnessMap,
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
    solid(face, faceShell, casing, 0, 0, (d - skin) / 2).castShadow=fieldTape;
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
  const spine=solid(object,new THREE.BoxGeometry(.074,.0080,.00024),tapeLabel(tape,'spine'),0,h/2+.00002);
  spine.rotation.x=-Math.PI/2; spine.name='Folded cassette spine label';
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
  const cloth=woven(0x694039);
  const front=printedSide(spec,'front',cloth,ink), back=printedSide(spec,'back',cloth,ink);
  const board=printCaps(molding(roundedRect(w,h,.0021),.0035,.00055),w,h);
  solid(object,board,[cloth,front,cloth],0,0,d/2-.0015);
  solid(object,board,[back,cloth,cloth],0,0,-d/2+.0015);
  const spine=solid(object,new THREE.CylinderGeometry(1,1,h+.0006,38),cloth,-w/2+.0024);
  spine.scale.set(.0085,1,d*.515);
  const thread=woven(0xab9673);
  for (const sign of [-1,1]) {
    wire(object,[[-w/2+.002, sign*(h/2-.0031),-.013],[-w/2-.001,sign*(h/2-.0031),0],
      [-w/2+.002,sign*(h/2-.0031),.013]],.00115,thread);
  }
  for (const y of [-.098,-.051,0,.051,.098]) {
    wire(object,[[-w/2+.004,y-.004,.0181],[-w/2-.004,y-.002,.011],
      [-w/2-.0063,y,0],[-w/2-.004,y+.002,-.011],[-w/2+.004,y+.004,-.0181]],.00064,thread);
  }
  const tail=new THREE.Shape([[-.006,0],[.0055,0],[.0046,-.026],[-.001,-.021],[-.0065,-.025]]
    .map(([x,y])=>new THREE.Vector2(x,y)));
  const bookmark=solid(object,molding(tail,.0007,.00011),woven(0x813f37),w*.19,-h/2+.005,-.004);
  bookmark.rotation.set(.28,0,-.095); bookmark.name='Frayed ribbon bookmark';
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
  // A lifting corner casts a hairline shadow at the edge of the contractor's sticker.
  const decal=surfaceGrid(30,8,(u,v)=>{
    const p=helmetPoint(.5+(u-.5)*410/1536,.38-(1-v)*106/576);
    const lip=.00028+.0016*Math.max(0,5*(u+v-1.79))**2;
    return p.addScaledVector(new THREE.Vector3(p.x/.112**2,p.y/.135**2,p.z/.126**2).normalize(),lip);
  });
  const decalUV=decal.attributes.uv;
  for (let i=0;i<decalUV.count;i++) decalUV.setXY(i,.5+(decalUV.getX(i)-.5)*410/1536,.38-(1-decalUV.getY(i))*106/576);
  const sticker=new THREE.MeshStandardMaterial({map:shell.map,roughness:.89,bumpMap:shell.bumpMap,bumpScale:.00004});
  solid(hat,decal,sticker).name='宏达机电 · 0419';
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
  const web=woven(0x514a3b);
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

  const sling=surfaceGrid(42,4,(u,v)=>{
    const sag=Math.sin(u*Math.PI), twist=(v-.5)*.014;
    return new THREE.Vector3((u-.5)*.199,-.033-.040*sag+twist*(.5+sag*.5),
      .012-.051*sag+twist*Math.cos(u*4.8));
  });
  const cotton=canvas2d(384,48), relief=canvas2d(384,48), r=seededRandom(419);
  const dye=cotton.createImageData(384,48), rough=relief.createImageData(384,48);
  for (let y=0,i=0; y<48; y++) for (let x=0; x<384; x++,i+=4) {
    const fibre=(x%3===0?5:-2)+(y%4===0?7:0), grit=r();
    const crust=smoothstep(Math.sin(x*.042)+.86*Math.cos(x*.095+y*.12)+grit*.44,-.6,.34)*
      smoothstep(x+Math.sin(y*.23)*15,212,256);
    dye.data[i]=lerp(98,67+grit*22,crust)+fibre; dye.data[i+1]=lerp(83,34,crust)+fibre;
    dye.data[i+2]=lerp(63,28,crust)+fibre; dye.data[i+3]=rough.data[i+3]=255;
    rough.data[i]=111+fibre*3+crust*(39+grit*28); rough.data[i+1]=220-crust*(52+grit*69);
  }
  cotton.putImageData(dye,0,0); relief.putImageData(rough,0,0);
  const deposit=canvasMap(relief,false);
  solid(hat,sling,new THREE.MeshStandardMaterial({name:'Blood in the chinstrap weave',map:canvasMap(cotton),
    roughness:1,roughnessMap:deposit,bumpMap:deposit,bumpScale:.00028,side:THREE.DoubleSide})).name='Blood-stiffened chinstrap';
  const buckle=roundedRect(.019,.018,.003); buckle.holes.push(roundedRect(.015,.012,.001));
  solid(hat,molding(buckle,.0025,.0004),metal,-.067,-.054,-.014).rotation.y=.46;
}

function atlasRegion(geometry:THREE.BufferGeometry, part:keyof typeof remainsRegions) {
  const [x,y,w,h]=remainsRegions[part], uv=geometry.attributes.uv;
  for (let i=0; i<uv.count; i++) uv.setXY(i,(x+w*uv.getX(i))/1024,1-(y+h*(1-uv.getY(i)))/768);
  return geometry;
}

function lunchbox(parent:THREE.Group,front:THREE.MeshStandardMaterial,back:THREE.MeshStandardMaterial,steel:THREE.MeshStandardMaterial) {
  const box=new THREE.Group(); box.name='Engraved lunchbox'; box.position.set(-.057,.044,.007);
  box.rotation.z=.071; parent.add(box);
  const w=.157,h=.095,corner=.016,bead=brushed(0xc7c7b4,.68);
  const tin=printCaps(molding(roundedRect(w-.005,h-.005,corner),.039,.0041),w,h);
  back.bumpScale=.00035;
  solid(box,tin,[back,steel,steel],0,0,.020).name='Engraved lunchbox underside';
  const seam=new THREE.MeshStandardMaterial({color:0x504a3b,roughness:.90});
  solid(box,molding(roundedRect(w+.0008,h+.0008,corner),.0032,.00075),seam,0,0,.0391);
  // Roll only the perimeter. A solid cap here breaks through the pressed-in dent.
  const lip=roundedRect(w,h,corner);
  lip.holes.push(roundedRect(w-.007,h-.007,corner-.0035));
  solid(box,molding(lip,.0048,.0008),bead,0,0,.0405);
  const lid=surfaceGrid(62,42,(u,v)=>{
    const y=(v-.5)*h, dy=Math.max(0,Math.abs(y)-h/2+corner);
    const half=w/2-corner+Math.sqrt(Math.max(0,corner**2-dy**2)), x=(2*u-1)*half;
    const edge=Math.min(half-Math.abs(x),h/2-Math.abs(y));
    const pressed=.0017*Math.exp(-(((edge-.005)/.0017)**2));
    const along=(x-.047)*.84+(y-.022)*.54, across=(y-.022)*.84-(x-.047)*.54;
    const dent=.0039*Math.exp(-((along/.022)**2+((across+.0015*Math.sin(along*190))/.0068)**2));
    const shoulder=smoothstep(edge,0,.005);
    return new THREE.Vector3(x,y,.0434+pressed-dent+shoulder*(.0026+.0009*Math.sin(u*5.2)*Math.sin(v*4.3)));
  });
  const engraving=new THREE.MeshPhysicalMaterial({map:front.map,roughness:1,metalness:1,metalnessMap:front.bumpMap,
    roughnessMap:front.bumpMap,bumpMap:front.bumpMap,bumpScale:.00035,clearcoat:.26,clearcoatRoughness:.51});
  solid(box,atlasRegion(lid,'lid'),engraving).name='Pressed lunchbox lid';
  for (const sign of [-1,1]) {
    const x=sign*(w*.5+.0006);
    wire(box,[[x,-.012,.038],[x+sign*.002,-.012,.028],[x+sign*.002,.012,.028],[x,.012,.038]],.0011,bead);
    const latch=solid(box,molding(roundedRect(.015,.012,.0016),.0022,.00065),steel,x,.0005,.029);
    latch.rotation.y=sign*Math.PI/2; latch.rotation.x=-.12;
  }
}

function inhaler(parent:THREE.Group,atlas:THREE.Texture) {
  const inhaler=new THREE.Group(); inhaler.name='Zhou Hai’s blue inhaler';
  inhaler.position.set(-.093,-.055,.018); inhaler.rotation.z=-.24; parent.add(inhaler);
  const blue=moldedPlastic(0x68889a), cap=moldedPlastic(0x405e72), aluminium=brushed(0xb7b6aa,.66);
  const body=new THREE.Shape();
  body.moveTo(-.011,.023); body.quadraticCurveTo(.001,.026,.013,.023);
  body.lineTo(.013,-.016); body.quadraticCurveTo(.013,-.025,.003,-.025);
  body.quadraticCurveTo(-.014,-.023,-.026,-.029); body.quadraticCurveTo(-.031,-.026,-.029,-.016);
  body.quadraticCurveTo(-.011,-.012,-.011,-.006); body.closePath();
  solid(inhaler,molding(body,.022,.0020),blue);
  const jar=[[.001,.011],[.0088,.011],[.0098,.014],[.0098,.035],[.0102,.036],[.0099,.0372],[.006,.0378],[0,.038]];
  solid(inhaler,new THREE.LatheGeometry(jar.map(([r,y])=>new THREE.Vector2(r,y)),36),aluminium,.001);
  const mouth=solid(inhaler,molding(roundedRect(.012,.015,.0044),.023,.0020),cap,-.026,-.020);
  mouth.rotation.z=.095;
  const rib=new THREE.BoxGeometry(.010,.00065,.0010);
  for (let i=0; i<5; i++) solid(inhaler,rib,cap,-.026,-.024+i*.002,.0115);
  const label=new THREE.MeshStandardMaterial({map:atlas,roughness:.70,metalness:.31});
  const sleeve=new THREE.CylinderGeometry(.00991,.00991,.0095,32,1,true,-1.48,2.96);
  solid(inhaler,atlasRegion(sleeve,'inhaler'),label,.001,.0305).name='Canister dosage label';
  wire(inhaler,[[-.028,-.026,-.005],[-.023,-.032,-.008],[-.011,-.031,-.005],[-.006,-.021,-.009]],.0007,cap);
}

function wristwatch(parent:THREE.Group,atlas:THREE.Texture) {
  const watch=new THREE.Group(); watch.name='Cracked wristwatch · 23:12';
  watch.position.set(.095,.044,.010); watch.rotation.z=-.16; parent.add(watch);
  const strap=woven(0x595342), nickel=brushed(0xb4b2a2,.72);
  const tail=roundedRect(.0148,.044,.0033);
  for (let i=0; i<5; i++) tail.holes.push(bore(0,-.014+i*.0054,.001));
  solid(watch,molding(tail,.0028,.00045),strap,0,-.035,.0005);
  solid(watch,molding(roundedRect(.0148,.033,.0024),.0029,.0005),strap,0,.032,.0005);
  for (let i=0; i<7; i++) {
    const x=(i-3)*.0017;
    wire(watch,[[x,-.055,.001],[x+.0006,-.058,.0011],[x+.0009*Math.sin(i*2),-.060-.001*Math.cos(i),.0016]],.00024,strap);
  }
  const buckle=roundedRect(.019,.012,.0023);
  buckle.holes.push(roundedRect(.014,.007,.0013));
  solid(watch,molding(buckle,.0026,.00065),nickel,0,.051,.0016);
  for (const x of [-.008,.008]) for (const y of [-.018,.018]) {
    const lug=solid(watch,molding(roundedRect(.0035,.009,.0013),.0046,.0005),nickel,x,y,.003);
    if (x>0 && y>0) lug.rotation.set(-.39,.16,-.31);
  }
  solid(watch,new THREE.CylinderGeometry(.0197,.0191,.0063,64).rotateX(Math.PI/2),nickel,0,0,.004);
  solid(watch,new THREE.TorusGeometry(.0182,.00145,12,64),nickel,0,0,.0072);
  solid(watch,new THREE.CylinderGeometry(.0021,.0021,.0035,16).rotateZ(Math.PI/2),nickel,.020,0,.0042);
  const dial=new THREE.MeshStandardMaterial({map:atlas,roughness:.85});
  solid(watch,atlasRegion(new THREE.CircleGeometry(.0176,64),'watch'),dial,0,0,.0074);
  const blued=brushed(0x41494a,.56);
  for (const [name,length,width,angle,z] of [
    ['Hour hand',.0091,.00073,-(23%12+12/60)*tau/12,.00775],
    ['Minute hand',.0131,.00043,-12*tau/60,.00807],
  ] as const) {
    const blade=new THREE.Shape([[-width,-.0012],[-width,length*.62],[0,length],[width,length*.62],[width,-.0012]]
      .map(([x,y])=>new THREE.Vector2(x,y)));
    const hand=solid(watch,molding(blade,.00019,.000045),blued,0,0,z);
    hand.name=name; hand.rotation.z=angle;
  }
  solid(watch,new THREE.SphereGeometry(.00084,12,8),nickel,0,0,.0083).scale.z=.39;
  const glass=new THREE.MeshPhysicalMaterial({color:0xc8d0cb,roughness:.12,clearcoat:1,clearcoatRoughness:.10,
    transparent:true,opacity:.16,depthWrite:false});
  const crystal=solid(watch,new THREE.SphereGeometry(.0178,48,20,0,tau,0,Math.PI/2).rotateX(Math.PI/2),glass,0,0,.0076);
  crystal.scale.z=.10; crystal.castShadow=false;
  const splits: number[]=[];
  for (const path of watchCrystalCracks) for (let i=1; i<path.length; i++) {
    const ends=[path[i-1],path[i]];
    const a=ends.map(([px,py])=>{
      const x=px*.0176/155,y=-py*.0176/155;
      return [x,y,.00764+.00178*Math.sqrt(Math.max(0,1-(x*x+y*y)/.0178**2))];
    });
    const offset=new THREE.Vector2(a[0][1]-a[1][1],a[1][0]-a[0][0]).normalize().multiplyScalar(.00012);
    for (const sign of [-1,1]) {
      const b=a.map(([x,y,z])=>[x+sign*offset.x,y+sign*offset.y,z-.00020]);
      splits.push(...a[0],...a[1],...b[0],...b[0],...a[1],...b[1]);
    }
  }
  const fracture=new THREE.BufferGeometry();
  fracture.setAttribute('position',new THREE.Float32BufferAttribute(splits,3));
  fracture.computeVertexNormals();
  solid(watch,fracture,new THREE.MeshStandardMaterial({color:0xbac1b3,roughness:.22,metalness:.48,
    side:THREE.DoubleSide})).castShadow=false;
}

function personalEffects(object:THREE.Group,spec:DocumentSpec,ink:EvidenceModel['ink']) {
  const steel=brushed(0xaaa99c), paper=createPaperPBR();
  const front=printedSide(spec,'front',paper,ink), back=printedSide(spec,'back',steel,ink);
  front.bumpScale=.00009;
  lunchbox(object,front,back,steel); inhaler(object,front.map!); wristwatch(object,front.map!);
  const w=.165,h=.043, card=roundedRect(w,h,.0009);
  card.holes.push(bore(-w/2+.0046,h/2-.0048,.0016));
  const tag=atlasRegion(printCaps(molding(card,.00062,.00008),w,h),'tag');
  const p=tag.attributes.position;
  for (let i=0; i<p.count; i++) p.setZ(i,p.getZ(i)+.0018*(p.getX(i)/w+.5)**2);
  tag.computeVertexNormals();
  tag.computeBoundingBox();
  solid(object,tag,[paper,front,paper],.046,-.077,.00453).rotation.z=-.023;
  wire(object,[[-.034,-.058,.005],[-.045,-.062,.004],[-.068,-.058,.008],[-.085,-.055,.017]],
    .00048,woven(0x8a795c));
}

function valveWheel(object:THREE.Group) {
  const iron=createValvePaintPBR(false), polished=brushed(0x858177,.58);
  const ring=new THREE.TorusGeometry(.139,.014,18,96), pos=ring.attributes.position;
  for (let i=0; i<pos.count; i++) {
    const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),a=Math.atan2(y,x);
    const grip=.0019*Math.cos(a*10)*Math.max(0,-z/.014);
    pos.setXYZ(i,x+grip*Math.cos(a),y+grip*Math.sin(a),z*1.12+.008);
  }
  ring.computeVertexNormals(); solid(object,ring,createValvePaintPBR(true)).name='Scalloped cast rim';
  const spoke=new THREE.Shape();
  spoke.moveTo(.019,-.016); spoke.bezierCurveTo(.065,-.007,.091,-.017,.131,-.019);
  spoke.quadraticCurveTo(.136,-.015,.138,-.005);
  spoke.bezierCurveTo(.093,-.007,.062,.009,.019,.017); spoke.closePath();
  const spokeGeometry=molding(spoke,.015,.0031), p=spokeGeometry.attributes.position;
  for (let i=0; i<p.count; i++) {
    p.setZ(i,p.getZ(i)-.013+.022*(p.getX(i)/.139)**1.5);
  }
  spokeGeometry.computeVertexNormals(); spokeGeometry.computeBoundingBox();
  for (let i=0; i<5; i++) solid(object,spokeGeometry,iron).rotation.z=i*tau/5+.23;
  const boss=new THREE.Shape().absarc(0,0,.033,0,tau,false);
  const keyway=new THREE.Path([[-.012,-.012],[.012,-.012],[.012,-.0038],[.0158,-.0038],
    [.0158,.0038],[.012,.0038],[.012,.012],[-.012,.012]].map(([x,y])=>new THREE.Vector2(x,y)));
  boss.holes.push(keyway);
  solid(object,molding(boss,.047,.0032),iron,0,0,-.0125);
  const collar=new THREE.Shape().absarc(0,0,.0235,0,tau,false);
  collar.holes.push(keyway);
  solid(object,molding(collar,.0029,.00065),polished,0,0,.0118).name='Square spindle socket';
  const nut=new THREE.Shape(Array.from({length:6},(_,i)=>new THREE.Vector2(.0228*Math.cos(i*tau/6),.0228*Math.sin(i*tau/6))));
  nut.holes.push(keyway);
  const grease=brushed(0x555449,.39);
  solid(object,molding(nut,.0084,.00115),grease,0,0,.0168).name='Keyed hex retaining nut';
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
  if (typeof spec === 'string' && spec !== 'wheel' && spec !== 'DOC-GU-DISPATCH') {
    const model = buildExpansionInspectProp(spec === 'ITEM-GATE-KEY' ? 'ITEM-BLUE-TICKET' : spec);
    model.name = spec;
    model.traverse(part => { if (part instanceof THREE.Mesh) part.onBeforeShadow = opaquePropShadow; });
    return model;
  }
  const object = new THREE.Group(), ink: EvidenceModel['ink'] = {};
  if (spec === 'DOC-GU-DISPATCH') {
    object.name = spec;
    const paper = createExpansionFinish('paper', 0xc4bca7);
    for (const side of sides) {
      const material = paper.clone();
      material.map = createExpansionDocTexture(spec, side);
      material.emissive.setHex(0xe9fff1);
      material.emissiveMap = createExpansionDocTexture(spec, side === 'front' ? 'uvFront' : 'uvBack');
      material.emissiveIntensity = 0;
      ink[side] = material;
    }
    const sheet = new THREE.BoxGeometry(.213, .142, .0006, 20, 16);
    const p = sheet.attributes.position;
    for (let i = 0; i < p.count; i++) {
      p.setZ(i, p.getZ(i) + .004 * Math.abs(p.getY(i) / .106) + .0012 * Math.sin(p.getX(i) * 40));
    }
    sheet.computeVertexNormals();
    solid(object, sheet, [paper, paper, paper, paper, ink.front!, ink.back!], 0, .071, 0).name = 'Folded dispatch slip';
  } else if (spec === 'wheel') {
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

const beamAngle = .56, uvAngle = .34;
const warmKey = new THREE.Color(0xffead0), uvKey = new THREE.Color(0x8760df);
const coldRim = new THREE.Color(0xaacddd), uvRim = new THREE.Color(0xb1a3ef);
const binderEdge = new THREE.Color(0xbfa7fa), binderSpine = new THREE.Color(0xb698fa);
const slate = new THREE.Color(0xb3c7dd), indigo = new THREE.Color(0x6466ab);
const sky = new THREE.Color(0xc0ceca), uvSky = new THREE.Color(0x9985cb);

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

/** Draw counter for the evidence loupe, published through the app's perf hook. */
export const inspectViewerStats = { renders: 0 };

export class InspectViewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(33, 1, .005, 4);
  onUvRevealed?: (side: Side) => void;
  onSideViewed?: (side: Side) => void;
  private side: Side = 'front';
  get visibleSide() { return this.side; }
  hasUvExposure(side: Side) { return this.revealed.has(side); }

  private readonly pivot = new THREE.Group();
  private readonly key = new THREE.SpotLight(0xffe6c5, 1, 0, beamAngle, .64, 2);
  private readonly rim = new THREE.DirectionalLight(0xaacddd, 1.05);
  private readonly leftRim = new THREE.DirectionalLight(slate, .46);
  private readonly fill = new THREE.HemisphereLight(0xc0ceca, 0x484039, .70);
  private readonly backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: 0x1a2324, roughness: .96, emissive: 0x393550, emissiveIntensity: 0 }));
  private readonly dust = beamDust();
  private readonly reflections: THREE.WebGLRenderTarget;
  private readonly normal = new THREE.Vector3();
  private readonly toLamp = new THREE.Vector3();
  private readonly revealed = new Set<Side>();
  private readonly target = new THREE.Vector2();
  private readonly velocity = new THREE.Vector2();
  private readonly pointerAt = new THREE.Vector2();
  private readonly aim = new THREE.Vector2();
  private readonly lampMotion = new THREE.Vector2();
  private readonly lampPosition = new THREE.Vector3();
  private readonly uvLamp = { value: new THREE.Vector3() };
  private readonly uvAxis = { value: new THREE.Vector3() };
  private readonly uvAnchor = new THREE.Vector3();
  private readonly litPoint = new THREE.Vector3();
  private turn?: { fromYaw: number; fromPitch: number; yaw: number; pitch: number; elapsed: number; duration: number };
  private model?: EvidenceModel;
  private yaw = 0;
  private pitch = 0;
  private facePitch = 0;
  private readonly pointers = new Map<number,THREE.Vector2>();
  private pinchDistance = 0;
  private pointerTime = 0;
  private zoom = 1;
  private smoothZoom = 1;
  private fit = .6;
  private paperFraming = false;
  private span = .28;
  private radius = .18;
  private uv = false;
  private glow = 0;
  private running = false;
  private disposed = false;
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
    this.backdrop.material.onBeforeCompile = shader => {
      // Frame the wash in camera space so its falloff survives zoom and changes of evidence scale.
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec2 studio = -vViewPosition.xy / vViewPosition.z - vec2(-.08, .06);
        totalEmissiveRadiance *= mix(1., .30, smoothstep(.06, .55, length(studio)));`);
    };
    this.scene.add(this.pivot, this.backdrop, this.key, this.key.target, this.rim, this.leftRim, this.fill, this.dust);
    this.camera.position.z = this.fit;
    this.rim.position.set(.7, .48, -.62);
    this.leftRim.name = 'Slate studio backlight';
    this.leftRim.position.set(-.88, .90, -.42);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(512, 512);
    this.key.shadow.autoUpdate = false;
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
    canvas.addEventListener('pointerleave', () => { if (!this.pointers.size) this.aim.set(0,0); }, opts);
    canvas.addEventListener('wheel', this.wheel, { ...opts, passive: false });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  private placeLights() {
    this.key.distance = this.span * 4.4;
    this.key.shadow.camera.near = this.span * .18;
    this.key.shadow.camera.far = this.key.distance;
    this.key.shadow.camera.updateProjectionMatrix();
    this.key.shadow.normalBias = this.span * .00030;
    this.backdrop.position.z = -this.radius - this.span * .17;
    this.backdrop.scale.setScalar(this.span * 80);
    this.dust.scale.setScalar(this.span);
    this.key.shadow.needsUpdate = true;
  }

  setItem(spec: Evidence) {
    if (this.disposed) return;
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
    this.side = 'front';
    const document = typeof spec === 'string'
      ? EXPANSION_DOCUMENTS[spec as ExpansionDocumentId] : 'frontText' in spec ? spec : undefined;
    this.paperFraming = document?.kind === 'paper' || document?.kind === 'blood_note' ||
      document?.kind === 'diary' || document?.kind === 'medical' || document?.kind === 'ledger';
    // A slightly wider lens keeps the clip and curled corners inside the closer framing.
    this.camera.fov = this.paperFraming ? 37 : 33;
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
    this.uvAnchor.set(0,0,0);
    if (document?.kind==='polaroid') {
      this.uvAnchor.set((photoBadgeUv.u-.5)*next.width,(photoBadgeUv.v-.5)*next.height,.0008);
    }
    if (document?.kind==='medical') this.uvAnchor.set(0,-.23*next.height,0);
    if (document?.kind==='hardhat') this.uvAnchor.set(0,.086,.014);
    // The expansion leaves are framed from their bottom edge. The writing lies at the framed centre.
    if (typeof spec !== 'string' || spec === 'wheel') this.uvAnchor.sub(next.center);
    for (const ink of Object.values(next.ink)) {
      // Attenuate just the emissive ink in the projector cone. Ordinary PBR
      // lighting and reflections still shade the underlying film or fabric.
      ink.onBeforeCompile = shader => {
        shader.uniforms.inspectLamp=this.uvLamp;
        shader.uniforms.inspectAxis=this.uvAxis;
        shader.fragmentShader='uniform vec3 inspectLamp, inspectAxis;\n'+shader.fragmentShader.replace(
          '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            float beamCos = dot(normalize(-vViewPosition - inspectLamp), inspectAxis);
            totalEmissiveRadiance *= smoothstep(${Math.cos(uvAngle)}, ${Math.cos(uvAngle*.59)}, beamCos);`);
      };
    }
    this.lampMotion.set(0,0);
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
    if (this.disposed) return;
    const w = Math.max(1, this.canvas.clientWidth || this.canvas.getBoundingClientRect().width);
    const h = Math.max(1, this.canvas.clientHeight || this.canvas.getBoundingClientRect().height);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.model) {
      const extent = Math.max(this.model.height, this.model.width / this.camera.aspect);
      const halfFrame = this.paperFraming ? .548 : .605;
      this.fit = halfFrame * extent / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + this.model.thickness / 2;
    }
    this.camera.far = Math.max(4, this.fit * 1.8 + this.span * 3);
    this.camera.updateProjectionMatrix();
  }

  private releasePointer() {
    for (const id of this.pointers.keys()) {
      this.pointers.delete(id);
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    }
    this.pinchDistance=0;
    this.aim.set(0,0);
  }

  private down = (event: PointerEvent) => {
    if (event.button !== 0 || this.pointers.size>=2) return;
    this.turn = undefined;
    this.velocity.set(0, 0);
    this.target.set(this.yaw, this.pitch);
    this.pointers.set(event.pointerId,new THREE.Vector2(event.clientX,event.clientY));
    if (this.pointers.size===2) {
      const [a,b]=this.pointers.values(); this.pinchDistance=Math.max(1,a.distanceTo(b));
    }
    this.pointerAt.set(event.clientX, event.clientY);
    this.pointerTime = event.timeStamp;
    this.canvas.setPointerCapture(event.pointerId);
  };

  private move = (event: PointerEvent) => {
    const local=this.pointers.get(event.pointerId), rect=this.canvas.getBoundingClientRect();
    this.aim.set(clamp(2*(event.clientX-rect.left)/Math.max(1,rect.width)-1,-1,1),
      clamp(1-2*(event.clientY-rect.top)/Math.max(1,rect.height),-1,1));
    if (!local) return;
    local.set(event.clientX,event.clientY);
    if (this.pointers.size===2) {
      const [a,b]=this.pointers.values(), distance=Math.max(1,a.distanceTo(b));
      this.zoomBy(this.pinchDistance/distance); this.pinchDistance=distance;
      return;
    }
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
    if (!this.pointers.delete(event.pointerId)) return;
    const idle = Math.max(0, (event.timeStamp - this.pointerTime) / 1000);
    this.velocity.multiplyScalar(event.type === 'pointerup' && idle < .13 ? Math.exp(-idle * 16) : 0);
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    const remaining=this.pointers.values().next().value;
    if (remaining) {
      this.pointerAt.copy(remaining); this.pointerTime=event.timeStamp;
      this.velocity.set(0,0); this.pinchDistance=0;
    } else if (event.pointerType==='touch') this.aim.set(0,0);
  };

  private zoomBy(factor: number) { this.zoom=clamp(this.zoom*factor,.46,1.8); }

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.canvas.clientHeight : 1;
    this.zoomBy(Math.exp(.0015 * event.deltaY * unit));
  };

  private rotate(dt: number) {
    const lastYaw=this.yaw, lastPitch=this.pitch;
    if (this.turn) {
      const turn = this.turn;
      turn.elapsed += dt;
      const t = smoothstep(turn.elapsed / turn.duration, 0, 1);
      this.yaw = lerp(turn.fromYaw, turn.yaw, t);
      this.pitch = lerp(turn.fromPitch, turn.pitch, t);
      if (turn.elapsed >= turn.duration) this.turn = undefined;
    } else {
      if (!this.pointers.size) {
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
    if (Math.abs(lastYaw-this.yaw)+Math.abs(lastPitch-this.pitch)>.00018) this.key.shadow.needsUpdate=true;
    // A small dead band keeps an edge-on sheet from toggling the transcript on each drag sample.
    const facing = Math.cos(this.pitch) * Math.cos(this.yaw);
    if ((this.side === 'front' && facing < -.14) || (this.side === 'back' && facing > .14)) {
      this.side = facing > 0 ? 'front' : 'back';
      this.onSideViewed?.(this.side);
    }
  }

  private illuminate(dt: number) {
    this.glow = damp(this.glow, this.uv ? 1 : 0, 7.5, dt);
    const g = this.glow;
    this.lampMotion.x=damp(this.lampMotion.x,this.aim.x+.34*Math.sin(this.yaw),6.8,dt);
    this.lampMotion.y=damp(this.lampMotion.y,this.aim.y-.31*Math.sin(this.pitch),6.8,dt);
    const x=this.lampMotion.x, y=this.lampMotion.y, angle=lerp(beamAngle,uvAngle,g);
    this.lampPosition.set(lerp(-1.06,-.52,g)+.28*x,.62+.21*y,lerp(1.13,1.46,g)).multiplyScalar(this.span);
    if (this.key.position.distanceToSquared(this.lampPosition)>(this.span*.00025)**2 ||
      Math.abs(this.key.angle-angle)>.0002) this.key.shadow.needsUpdate=true;
    this.key.position.copy(this.lampPosition); this.key.angle=angle;
    this.key.target.position.set(.018+.12*x,.025+.13*y,0).multiplyScalar(this.span);
    this.toLamp.copy(this.key.position).normalize();
    this.dust.position.copy(this.key.position); this.dust.lookAt(this.key.target.position);
    this.dust.material.uniforms.spread.value=Math.tan(angle);
    this.camera.updateMatrixWorld();
    this.uvLamp.value.copy(this.key.position).applyMatrix4(this.camera.matrixWorldInverse);
    this.uvAxis.value.subVectors(this.key.target.position,this.key.position).transformDirection(this.camera.matrixWorldInverse);
    this.key.color.copy(warmKey).lerp(uvKey, g);
    this.key.intensity = this.span ** 2 * lerp(8.0, 4.6, g);
    const binder = this.model?.object.name === 'DOC-LOFT-LOG';
    const binderUv = binder ? g : 0;
    // Skim the rounded vinyl and nickel from opposing sides. Keep the softer
    // upper-left backlight below its white inspection level.
    this.rim.color.copy(coldRim).lerp(binder ? binderEdge : uvRim, g);
    this.rim.intensity = lerp(1.18, binder ? 1.88 : 1.12, g);
    this.rim.position.set(.7, .48-.26*binderUv, -.62+.75*binderUv);
    this.leftRim.color.copy(slate).lerp(binder ? binderSpine : indigo, g);
    this.leftRim.intensity = lerp(.46, binder ? .44 : .41, g);
    this.leftRim.position.set(-.88, .90-.36*binderUv, -.42+.37*binderUv);
    this.fill.color.copy(sky).lerp(uvSky, g);
    this.fill.intensity = lerp(.54, .40, g);
    this.scene.environmentIntensity = lerp(.32, .06, g);
    this.backdrop.material.emissiveIntensity = g;
    this.dust.material.uniforms.uvMix.value = g;
    this.dust.material.uniforms.time.value += dt;

    const model=this.model;
    if (!model) return;
    this.litPoint.copy(this.uvAnchor).applyQuaternion(this.pivot.quaternion)
      .applyMatrix4(this.camera.matrixWorldInverse).sub(this.uvLamp.value).normalize();
    const exposure=smoothstep(this.litPoint.dot(this.uvAxis.value),Math.cos(uvAngle),Math.cos(uvAngle*.59));
    this.normal.set(0, 0, 1).applyQuaternion(this.pivot.quaternion);
    for (const side of sides) {
      const ink = model.ink[side];
      if (!ink) continue;
      const sign = side === 'front' ? 1 : -1;
      const facing = this.normal.z * sign, incidence = this.normal.dot(this.toLamp) * sign;
      const light = g * smoothstep(facing, .04, .56) * smoothstep(incidence, .02, .62);
      ink.emissiveIntensity = 3.1 * light;
      if (this.uv && light*exposure > .42 && this.onUvRevealed && !this.revealed.has(side)) {
        this.revealed.add(side);
        this.onUvRevealed(side);
        if (this.model!==model) return;
      }
    }
  }

  start(spec?: Evidence) {
    if (this.disposed) return;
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
    inspectViewerStats.renders++;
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
    if (this.disposed) return;
    this.disposed = true;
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
    this.onUvRevealed = undefined;
    this.onSideViewed = undefined;
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
