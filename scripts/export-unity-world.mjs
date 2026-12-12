// Import the original station in metres. Avoid browser-only render targets, GUI and
// playback state. The engine consumes meshes, pivot points and collision data only.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createServer } from 'vite';
import { createCanvas, Path2D } from '@napi-rs/canvas';
import * as THREE from 'three';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, 'Unity/StationSub07/Assets/Sub07/Content/Resources/Station');
// The four Web JPG families have no redistribution record in this repository.
// Bake the project's authored surface functions instead. Some large opaque
// generated surfaces are JPEG-encoded here before storage.
const stocks = new Set(['concrete','floor','wood','tile']);
let bakeStock;
const output = process.argv.filter(arg => ['Bunker', 'Yard', 'Reel', 'Exhibits', 'Grip'].includes(arg));

globalThis.document = { createElement: () => createCanvas(1, 1) };
globalThis.Path2D = Path2D;
globalThis.CanvasRenderingContext2D = createCanvas(1,1).getContext('2d').constructor;

const point = v => ({x:v.x, y:v.y, z:-v.z});
const size = v => ({x:v.x, y:v.y, z:v.z});
const v3 = (...p) => new THREE.Vector3(...p);
const rgb = value => value ? {r:value.r, g:value.g, b:value.b, a:1} : {r:0,g:0,b:0,a:1};
const clamp = n => Math.max(0, Math.min(1, n));
const int = (n, scale) => {
  if (!Number.isFinite(n) || Math.abs(n*scale) > 2147483647) throw new Error('Non-finite world coordinate ' + n);
  return Math.round(n * scale);
};

// Keep each scene's synchronous generator isolated from the editor host and
// earlier exports. Replays create new people after the bunker itself is built.
function seededBuild(seed, build) {
  const random = Math.random;
  Math.random = () => ((seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 4294967296);
  try { return build(); }
  finally { Math.random = random; }
}

function writer(name) {
  const nodes = [], parts = new Map(), materialKeys = new Map(), materials = [];
  const images = new Map(), outputImages = [], maps = [], locations = [], obstacles = [];

  async function encode(tex, usage, family, label) {
    // Source canvas rows run top-to-bottom. Unity and the Web viewer both sample UV (0,0) at bottom-left.
    const source = family ? bakeStock(family)[{ albedo:0, surface:1, normal:2 }[usage]].image : tex.image;
    const scale = Math.min(1, 1024 / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * scale)), h = Math.max(1, Math.round(source.height * scale));
    const canvas = createCanvas(w,h), ctx = canvas.getContext('2d');
    // Canvas.data() is a method. Treating it as a typed array silently creates
    // transparent sign, evidence and metal maps in the desktop build.
    if (ArrayBuffer.isView(source.data)) {
      const raw = createCanvas(source.width,source.height), g = raw.getContext('2d'), data = g.createImageData(source.width,source.height);
      data.data.set(source.data); g.putImageData(data,0,0); ctx.drawImage(raw,0,0,w,h);
    } else ctx.drawImage(source,0,0,w,h);
    if (usage === 'albedo') {
      const {data} = ctx.getImageData(0,0,w,h);
      let minAlpha = 255, maxAlpha = 0;
      for (let i=3;i<data.length;i+=4) {
        minAlpha = Math.min(minAlpha,data[i]);
        maxAlpha = Math.max(maxAlpha,data[i]);
      }
      if (!maxAlpha) throw new Error('Completely transparent station texture: ' + label);
      // Preserve alpha and small markings losslessly. Grain on large, fully
      // opaque prints uses the same photographic transport as walls and tile.
      if (minAlpha === 255 && w*h >= 65536) return canvas.toBuffer('image/jpeg',94);
    }
    if (usage === 'surface') {
      const pic = ctx.getImageData(0,0,w,h);
      for (let i=0; i<pic.data.length; i+=4) {
        // URP metallic/smoothness. Three.js uses G for roughness.
        const smooth = 255 - pic.data[i+1];
        pic.data[i] = 255; pic.data[i+1] = pic.data[i+2] = 0; pic.data[i+3] = smooth;
      }
      ctx.putImageData(pic,0,0);
    }
    return canvas.toBuffer('image/png');
  }

  function texture(tex, usage) {
    if (!tex || tex.isRenderTargetTexture || !tex.image) return -1;
    const family = tex.name?.split(' ')[0];
    const key = stocks.has(family) ? family : null;
    if (!key && (!tex.image.width || tex.image.width === 1 || !tex.image.height)) return -1;
    const source = key || tex.image;
    let indices = images.get(source);
    if (!indices) images.set(source, indices = new Map());
    if (indices.has(usage)) return indices.get(usage);
    const index = maps.length;
    const label = tex.name || (usage+' '+index);
    indices.set(usage, index);
    maps.push({ label, linear:usage !== 'albedo', repeat:tex.wrapS === THREE.RepeatWrapping });
    outputImages.push(() => encode(tex,usage,key,label));
    return index;
  }

  function stock(material) {
    if (materialKeys.has(material)) return materialKeys.get(material);
    const m = material;
    const unlit = Boolean(m.isMeshBasicMaterial);
    const color = m.color || new THREE.Color(0xffffff);
    const light = m.emissive ? m.emissive.clone().multiplyScalar(m.emissiveIntensity ?? 1) : null;
    const descriptor = {
      label:m.name || ('Station '+materials.length), tint:rgb(color), emission:rgb(light),
      metal:m.metalness || 0, rough:m.roughness ?? .85, relief:m.normalScale?.x || 1,
      alpha:m.opacity ?? 1, transparent:!!m.transparent, cutoff:m.alphaTest || 0, unlit,
      side:m.side, albedo:texture(m.map,'albedo'), normal:texture(m.normalMap,'normal'),
      packed:texture(m.roughnessMap,'surface'), emissive:texture(m.emissiveMap,'albedo')
    };
    // Collapse visually identical anonymous exports, including geometry generated per prop.
    const signature = JSON.stringify({...descriptor, label:''});
    if (!materialKeys.has(signature)) {
      materialKeys.set(signature, materials.length);
      materials.push(descriptor);
    }
    const index = materialKeys.get(signature);
    materialKeys.set(material, index);
    return index;
  }

  function node(parent, label, at, extra = {}) {
    const id = nodes.length;
    nodes.push({parent, label, at:point(at), ...extra});
    locations.push(at.clone());
    return id;
  }
  const initial = node(-1,name,v3());
  function collect(o, owner) {
    const g = o.geometry;
    if (!g.attributes.position || !g.attributes.position.count) return;
    if (!g.attributes.normal) g.computeVertexNormals();
    const groups = Array.isArray(o.material) ? g.groups : [{start:0,count:g.index?.count ?? g.attributes.position.count}];
    for (const group of groups) {
      const m = Array.isArray(o.material) ? o.material[group.materialIndex] : o.material;
      if (!m || m.isShaderMaterial || !m.visible || m.opacity < .003 || m.colorWrite === false) continue;
      const mi = stock(m);
      const key = owner+'-'+mi;
      let batch = parts.get(key);
      if (!batch) {
        batch={owner, material:mi, entries:[], count:0, triangles:0};
        parts.set(key,batch);
      }
      const instances = o.isInstancedMesh ? o.count : 1;
      const begin = Math.max(g.drawRange.start,group.start);
      const end = Math.min(g.drawRange.start+g.drawRange.count,group.start+group.count);
      if (end <= begin) continue;
      batch.entries.push({ o, g, m, begin, end, instances });
      batch.count += g.attributes.position.count * instances;
      batch.triangles += Math.floor((end-begin)/3) * instances;
    }
  }

  function pack(batch) {
    const pivot = locations[batch.owner];
    const stride = 30;
    const data = Buffer.allocUnsafe(batch.count*stride + batch.triangles*12);
    const p=v3(), norm=v3(), uv=new THREE.Vector2(), matrix=new THREE.Matrix4(), instance=new THREE.Matrix4();
    const nm=new THREE.Matrix3(), color=new THREE.Color(), sample=new THREE.Color();
    let base=0, offset=0, indexStart=batch.count*stride;
    for(const {o,g,m,begin,end,instances} of batch.entries) {
      const a=g.attributes, idx=g.index;
      if (m.map?.matrixAutoUpdate) m.map.updateMatrix();
      for (let j=0; j<instances; j++) {
        matrix.copy(o.matrixWorld);
        if (o.isInstancedMesh) {
          o.getMatrixAt(j,instance);
          matrix.multiply(instance);
        }
        nm.getNormalMatrix(matrix);
        const flip = matrix.determinant() >= 0;
        color.setRGB(1,1,1);
        if (o.isInstancedMesh && o.instanceColor) o.getColorAt(j,color);
        for (let i=0; i<a.position.count; i++,offset+=stride) {
          p.fromBufferAttribute(a.position,i).applyMatrix4(matrix).sub(pivot);
          norm.fromBufferAttribute(a.normal,i).applyNormalMatrix(nm);
          uv.set(0,0);
          if (a.uv) uv.fromBufferAttribute(a.uv,i);
          if (m.map) uv.applyMatrix3(m.map.matrix);
          if (m.map && !m.map.flipY && m.map.image?.width > 1) uv.y = 1-uv.y;
          sample.copy(color);
          if (a.color && m.vertexColors) sample.multiply(new THREE.Color().fromBufferAttribute(a.color,i));
          data.writeInt32LE(int(p.x,10000),offset);
          data.writeInt32LE(int(p.y,10000),offset+4);
          data.writeInt32LE(int(-p.z,10000),offset+8);
          data.writeInt16LE(int(norm.x,32767),offset+12);
          data.writeInt16LE(int(norm.y,32767),offset+14);
          data.writeInt16LE(int(-norm.z,32767),offset+16);
          data.writeInt32LE(int(uv.x,65536),offset+18);
          data.writeInt32LE(int(uv.y,65536),offset+22);
          data[offset+26]=Math.round(255*clamp(sample.r));
          data[offset+27]=Math.round(255*clamp(sample.g));
          data[offset+28]=Math.round(255*clamp(sample.b));
          data[offset+29]=255;
        }
        const vi = k => base + (idx ? idx.getX(k) : k);
        for(let k=begin; k+2<end; k+=3) {
          data.writeUInt32LE(vi(k),indexStart);
          data.writeUInt32LE(vi(k+(flip?2:1)),indexStart+4);
          data.writeUInt32LE(vi(k+(flip?1:2)),indexStart+8);
          indexStart+=12;
        }
        base+=a.position.count;
      }
    }
    if (base !== batch.count || indexStart !== data.length) throw new Error('Bad mesh buffer');
    return data;
  }
  function walk(o, owner=initial, actor=false, inRoom='') {
    const title = o.name || 'Geometry';
    const id = o.userData.interactable;
    if (/^(Rain at the mountain shaft|East corridor lantern pass|Forged iron crowbar)$/.test(title)) return;
    const room = title.match(/^([A-Z]+-0[1-9]) · /)?.[1];
    const isActor = /^(stalkerGroup|Observation window figure|SUR-08 raincoat driver|Shen Lan behind the grille|Recorded worker|Recorded escort)$/.test(title);
    const limb = actor && /^(Hip|Knee|Boot at the ankle|Bent elbow|Work glove|Sleeved shoulder|Shoulder|Hunched shoulders|Drawn storm hood|Bowed head|Walking leg|Shoulders and coat)$/.test(title);
    const extra = /^(Wrist|Thumb slide switch|Switch thumb|Thumb welt|Lens edge in bezel groove|Inner airlock shutter|Surface blast gate hinge|Sliding van door|Yard-side cargo door|Compartment 3 hinge|Sliding iron bolt|Throw lever|Hinged shaft cover|Loose copper end|Landline receiver|Mounted cast-iron wheel|Amber inspection lamp|.* phosphor|Recorded sleeve|Recorded surface hinge|Recorded loft|Recorded hat|Recorded inhaler|Keeper at the far jamb|Loft trapdoor hinge)$/.test(title);
    const north = room === 'LOFT-08';
    if (!id && !isActor && !o.visible && !north && !extra && !/occupant|viewport|frame|wheel/i.test(title)) return;
    if (id) {
      const bounds = new THREE.Box3().setFromObject(o,true);
      const center = bounds.getCenter(v3()), extent = bounds.getSize(v3());
      const pivot = o.getWorldPosition(v3());
      const hide = o.userData.hide;
      const spec = { id:id.id, kind:id.kind, caption:id.label, room:id.roomId, center:point(center.clone().sub(pivot)), extent:size(extent) };
      if (hide) {
        spec.seat = point(v3(...hide.insidePos));
        spec.look = -hide.insideYaw*180/Math.PI;
      }
      if (bounds.isEmpty()) throw new Error('No interaction geometry for '+id.id);
      owner = node(owner,title,pivot,spec);
    } else if (isActor || limb || extra || room || (o.parent?.parent?.isScene && o.isGroup)) {
      owner = node(owner,title,o.getWorldPosition(v3()),{room:room || '', actor:isActor, limb, fixture:extra});
    }
    if (o.isMesh) collect(o,owner);
    for (const child of o.children) walk(child,owner,actor || isActor || title === 'act5_shen_rain',room||inRoom);
  }

  function obstacle(b, floor) {
    if (b.active === false || b.maxX<=b.minX || b.maxZ<=b.minZ || (name==='Bunker' && b.minX>19)) return;
    obstacles.push({label:b.id || 'Wall', minX:b.minX, maxX:b.maxX, minZ:-b.maxZ, maxZ:-b.minZ, floor});
  }

  return async (scene,w) => {
    const walker = scene.getObjectByName('stalkerGroup');
    if (walker) {
      // At a deep bend the two open trouser cuffs separate. A small matching
      // fabric joint closes the silhouette while retaining the articulated boot.
      for (const joint of walker.getObjectsByProperty('name','Knee')) {
        const fabric=joint.children.find(o=>o.isMesh).material;
        const fold=new THREE.Mesh(new THREE.SphereGeometry(.084,12,10),fabric);
        fold.scale.y=1.1;
        joint.add(fold);
      }
      const airlock = new THREE.MeshStandardMaterial({color:0x354642,roughness:.59,metalness:.6});
      for (const [x,y,z,w,h,d] of [[20.57,1.55,0,.16,3.18,3.22],[19.77,-.06,0,2,.12,3.22],
        [19.77,3.07,0,2,.12,3.22],[19.77,1.55,-1.45,2,3.1,.11],[19.77,1.55,1.45,2,3.1,.11]]) {
        const inner = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),airlock);
        inner.position.set(x,y,z);
        scene.add(inner);
      }
    }
    // Freeze the driver's procedural IK in a neutral pose. Keep animated leg pivots
    // so the runtime can swing the thigh and roll the boot around a bent knee.
    const driver = scene.getObjectByName('SUR-08 raincoat driver');
    if (driver) {
      driver.update({position:[0,0,0],yaw:0,walking:0,alert:0,dt:1,time:0});
      driver.updateMatrixWorld(true);
      for (const x of [-.102,.102]) {
        const pieces = driver.children.filter(o => Math.abs(o.position.x - x) < .001 &&
          /^(Rubber boot|Trouser thigh|Trouser shin|Gathered trouser knee)$/.test(o.name));
        const knee = pieces.find(o => o.name === 'Gathered trouser knee');
        if (pieces.length!==4 || !knee) throw new Error('Surface driver rig has changed');
        const hip = new THREE.Group(), joint = new THREE.Group();
        hip.name='Hip'; joint.name='Knee';
        hip.position.set(x,.861,0); driver.add(hip);
        joint.position.copy(knee.position).sub(hip.position);hip.add(joint);
        for (const piece of pieces) (piece.name==='Trouser thigh' ? hip : joint).attach(piece);
      }
    }
    scene.traverse(o => {
      const target = o.userData.interactable;
      if (target?.kind === 'hide_spot' && w.getHidingSpotPose) o.userData.hide = w.getHidingSpotPose(target.id);
      if (target?.id === 'DOC-SLOT-NOTE') o.position.z = -1.94;
    });
    scene.updateMatrixWorld(true);
    for (const obj of scene.children) walk(obj);
    for (const b of w.colliders) obstacle(b, name==='Yard' ? 1.82 : 0);
    for (const b of w.loftColliders ?? []) obstacle(b,5.18);
    const groups = [...parts.values()].filter(b => b.count && b.triangles);
    const meshes = groups.map(({owner,material,count,triangles}) => ({owner,material,count,triangles}));
    const version = 1;
    const snapshot = { version, nodes, materials, meshes, obstacles, maps };
    const meta = Buffer.from(JSON.stringify(snapshot),'utf8');
    const length = bytes => {const n=Buffer.alloc(4);n.writeUInt32LE(bytes.length);return n};
    const buffers = [length(meta),meta];
    for(const render of outputImages) {
      const tex = await render();
      buffers.push(length(tex),tex);
    }
    for (const batch of groups) buffers.push(pack(batch));
    const packed = gzipSync(Buffer.concat(buffers),{level:6});
    const file = path.join(directory,name+'.sub07world');
    if (process.argv.includes('--check')) {
      if (!packed.equals(await fs.readFile(file))) throw new Error('World differs from disk: '+name);
    } else {
      await fs.mkdir(directory,{recursive:true});
      await fs.writeFile(file,packed);
    }
    const ids = nodes.filter(o=>o.id);
    console.log(name, { targets:ids.length, ids:new Set(ids.map(t=>t.id)).size, pivots:nodes.length, meshes:meshes.length,
      materials:materials.length, textures:maps.length, obstacles:obstacles.length,
      vertices:meshes.reduce((sum,o)=>sum+o.count,0), triangles:meshes.reduce((sum,o)=>sum+o.triangles,0),
      megabytes:(packed.length/1048576).toFixed(2) });
    if (process.argv.includes('--report')) {
      const reports = path.join(root,'Unity/StationSub07/Logs');
      await fs.mkdir(reports,{recursive:true});
      await fs.writeFile(path.join(reports,name+'.json'),JSON.stringify(snapshot,null,2));
    }
  };
}

// With the bunker unloaded, a look back down the stairs still needs the
// outside face of EXIT-00. Its threshold matches the existing solid at x=19.01.
function finishPortal(scene) {
  const stairs = scene.getObjectByName('EXIT-00 exterior stairwell');
  const iron = stairs.getObjectByName('Worn tread nosing').material;
  const concrete = stairs.getObjectByName('Portal bearing wall').material;
  const paint = new THREE.MeshStandardMaterial({color:0x4b544d,roughness:.64,metalness:.48});
  const rubber = new THREE.MeshStandardMaterial({color:0x242622,roughness:.8});
  const glow = new THREE.MeshStandardMaterial({color:0x8b2416,emissive:0xff3514,emissiveIntensity:2});
  const box = (m,x,y,z,dx,dy,dz) => {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(dx,dy,dz),m);
    slab.position.set(x,y,z);
    stairs.add(slab);
    return slab;
  };
  box(concrete,18.82,1.48,0,.31,3.08,4.18);
  box(iron,18.94,1.31,0,.15,2.62,2.67);
  box(rubber,18.99,1.19,0,.085,2.38,2.51);
  for (const side of [-1,1]) {
    box(paint,19.012,1.17,.606*side,.09,2.34,1.19);
    box(iron,19.074,1.16,1.138*side,.045,2.32,.075);
    for (const y of [.18,.55,1.04,1.78,2.20]) box(iron,19.07,y,.56*side,.044,.07,1.06);
    for (const y of [.4,1.91]) box(iron,19.10,y,1.16*side,.085,.185,.18);
    box(iron,19.11,.82,.142*side,.083,.142,.21);
  }
  box(iron,19.11,.82,0,.06,.06,.58);
  box(rubber,19.014,2.5,0,.08,.13,.41);
  box(glow,19.061,2.5,0,.03,.055,.29);
  const panel = createCanvas(512,166);
  const label = panel.getContext('2d');
  label.fillStyle='#202826'; label.fillRect(0,0,512,166);
  label.strokeStyle='#bdb79b';label.lineWidth=3;label.strokeRect(7,7,498,152);
  label.textAlign='center';label.fillStyle='#e1d8b9';
  label.font='bold 58px monospace';label.fillText('EXIT-00',256,76);
  label.font='bold 33px "Microsoft YaHei", sans-serif';label.fillText('气 密 闸   /   单 向 通 行',256,131);
  const plate = new THREE.CanvasTexture(panel);
  plate.colorSpace=THREE.SRGBColorSpace;
  const seal = new THREE.Mesh(new THREE.PlaneGeometry(1.36,.44),new THREE.MeshStandardMaterial({map:plate,roughness:.52}));
  seal.rotation.y = Math.PI/2;
  seal.position.set(19.086,1.41,0);
  stairs.add(seal);
}

function historicalReel(w) {
  const tape = w.exportTape();
  for (const scene of ['inhaler','cuff','hardhat']) tape.pose(scene,0);
  const field = tape.reel;
  field.traverse(o => { delete o.userData.interactable });
  const select = label => {
    const obj = field.getObjectByName(label);
    if (!obj) throw new Error('Missing archival prop: '+label);
    obj.visible = true;
    return obj;
  };
  select('Flooded sump');
  select('Double-glazed observation window');
  select('Zhou Hai’s blue inhaler').name='Recorded inhaler';
  select('ITEM-HARDHAT').name='Recorded hat';
  select('Loft trapdoor hinge').rotation.x=0;
  const hidden = field.getObjectByName('Mounted cast-iron wheel');
  if (hidden) hidden.removeFromParent();
  return field;
}

const server = await createServer({root,configFile:false,appType:'custom',
  // The web replay set is intentionally private. Export it only inside this
  // headless build of the scene generator, without changing the shipped web app.
  plugins:[{name:'sub07-reel', enforce:'pre', transform(code,id) {
    if (id.endsWith('/graphics/textures.ts'))
      return code.replace('"Noto Sans Mono CJK SC", monospace', '"Noto Sans Mono CJK SC", "Microsoft YaHei", monospace')
        .replace("surface === 'fiber' ? 256 : 512", "surface === 'fiber' ? 256 : ['concrete','tile','wood','floor'].includes(surface) ? 768 : 512")
        + '\nexport { mapsFor as bakeStationSurface };';
    if (!id.endsWith('/graphics/worldBuilder.ts')) return;
    const marker='colliders,interactables,getRoomAt,sightBlocked,';
    if (!code.includes(marker)) throw new Error('Station world export surface changed');
    return code.replace(marker,'exportTape: buildRecordings, '+marker);
  }}],
  server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
try {
  ({bakeStationSurface:bakeStock} = await server.ssrLoadModule('/src/graphics/textures.ts'));
  const {buildBunkerWorld} = await server.ssrLoadModule('/src/graphics/worldBuilder.ts');
  const {buildAct5World} = await server.ssrLoadModule('/src/graphics/act5WorldBuilder.ts');
  const {createInitialAct5State} = await server.ssrLoadModule('/src/systems/act5Engine.ts');
  if (!output.length || output.includes('Grip')) {
    const {FlashlightViewmodel} = await server.ssrLoadModule('/src/graphics/flashlightViewmodel.ts');
    const hand = seededBuild(70401, () => new FlashlightViewmodel());
    try {
      const scene = new THREE.Scene();
      scene.add(hand.root);
      hand.root.getObjectByName('Contractor jacket cuff').parent.name = 'Wrist';
      await writer('Grip')(scene,{colliders:[]});
    } finally { hand.dispose() }
  }
  if (!output.length || output.includes('Exhibits')) {
    const {DOCUMENTS,TAPES} = await server.ssrLoadModule('/src/data/storyData.ts');
    const {EXPANSION_DOCUMENTS,EXPANSION_TAPES} = await server.ssrLoadModule('/src/data/expansionData.ts');
    const {buildEvidenceModel} = await server.ssrLoadModule('/src/graphics/inspectViewer.ts');
    const scene = new THREE.Scene();
    seededBuild(112004, () => {
      // Separate neutral poses preserve the original paper curl, binding wire,
      // helmet shell and UV ink when the player rotates an item taken from a shelf.
      for (const source of [...Object.values(DOCUMENTS),...Object.values(TAPES),
        ...Object.keys(EXPANSION_DOCUMENTS),...Object.keys(EXPANSION_TAPES),
        'ITEM-PLAYER-PHONE','ITEM-BLUE-TICKET','wheel']) {
        const {object,center,width,height,thickness} = buildEvidenceModel(source);
        const id=typeof source==='string'?source:source.id;
        const holder=new THREE.Group();
        holder.name=id;
        holder.userData.interactable={id,kind:'exhibit',roomId:'',label:id};
        holder.add(object);
        const scale=1/Math.max(width,height,thickness);
        object.scale.multiplyScalar(scale);
        object.position.sub(center.clone().multiplyScalar(scale));
        scene.add(holder);
      }
    });
    await writer('Exhibits')(scene,{colliders:[]});
  }
  for (const [name,build] of Object.entries({Bunker:buildBunkerWorld,Yard:buildAct5World})) {
    if (output.length && !output.includes(name) && !(name==='Bunker' && output.includes('Reel'))) continue;
    const scene = new THREE.Scene();
    const w = seededBuild(700731, () => build(scene));
    try {
      if (name === 'Yard') {
        w.setVisible(true);
        finishPortal(scene);
        const state = {...createInitialAct5State(),active:true,route:'SEAL_CHEN',shenOutcome:'waiting',gateCabinetUnlocked:true};
        w.update(state,state.playerPos,0,0);
      }
      // The primary writer adjusts live item and actor pivots. Capture the
      // unmodified archive first so a Reel-only export matches the full batch.
      const reel = name==='Bunker' && (!output.length || output.includes('Reel'))
        ? seededBuild(701114, () => historicalReel(w)) : null;
      if (!output.length || output.includes(name)) await writer(name)(scene,w);
      if (reel) await writer('Reel')(reel,{colliders:[]});
    } finally {w.dispose()}
  }
} finally {await server.close()}
