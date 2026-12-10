import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DOCUMENTS, TAPES } from '../src/data/storyData';
import { buildArtifactModel, buildEvidenceModel, InspectViewer } from '../src/graphics/inspectViewer';
import { GameApp } from '../src/game/GameApp';
import { createInitialGameState, discoverDocument, inspectDocumentBack, uvScanDocument } from '../src/systems/storyEngine';
import type { ArtifactSide, DocumentId } from '../src/types';
import { OverlayManager } from '../src/ui/overlays';
import { ViewNode } from './helpers/viewNode';
import {
  artifactUvLines, createArtifactReliefTexture, createArtifactTexture, createArtifactUvTexture,
  createBloodDragPBR, createConcretePBR, createConcreteFloorPBR, createIndustrialTilePBR,
  createWoodDeskPBR, createSignageTexture, createTapeSpineTexture,
  createUvBloodLuminolMaterial, disposeMeshResources, photoArea,
} from '../src/graphics/textures';

// Keep Three's real materials, meshes, instancing, camera and matrix maths.
// Replace only the two entry points that need a GPU in the Node test runner.
vi.mock('three', async importOriginal => {
  const three = await importOriginal<typeof import('three')>();
  return {
    ...three,
    WebGLRenderer: class {
      shadowMap = {};
      setPixelRatio() {} getPixelRatio() { return 1; }
      setClearColor() {} setSize() {} render() {}
      dispose = vi.fn();
      forceContextLoss = vi.fn();
    },
    PMREMGenerator: class {
      fromScene() { return new three.WebGLRenderTarget(16,16); }
      dispose() {}
    },
  };
});

class TestCanvas extends ViewNode {
  width = 300;
  height = 150;
  clientWidth = 600;
  clientHeight = 480;
  style = {touchAction:'auto'};
  captures = new Set<number>();
  context = new RecordingContext(this);
  getContext(kind: string) { if (kind==='2d') return this.context; }
  getBoundingClientRect() { return {left:0,top:0,width:this.clientWidth,height:this.clientHeight}; }
  hasPointerCapture(id: number) { return this.captures.has(id); }
  setPointerCapture(id: number) { this.captures.add(id); }
  releasePointerCapture(id: number) { this.captures.delete(id); }
}

// Record text in final canvas coordinates so the UV badge can be checked
// against the emulsion window. Pixel buffers also exercise the PBR bakers.
class RecordingContext {
  constructor(readonly canvas: TestCanvas) {}
  text: {word: string; x: number; y: number}[] = [];
  font='12px sans-serif';
  fillStyle: unknown;
  fullFill: unknown;
  private matrix=new THREE.Matrix3();
  private stack: {matrix: THREE.Matrix3; font: string; fill: unknown}[]=[];
  private pixels?: ImageData;
  save() { this.stack.push({matrix:this.matrix.clone(),font:this.font,fill:this.fillStyle}); }
  restore() {
    const state=this.stack.pop()!;
    this.matrix=state.matrix; this.font=state.font; this.fillStyle=state.fill;
  }
  transform(a:number,b:number,c:number,d:number,x:number,y:number) {
    this.matrix.multiply(new THREE.Matrix3().set(a,c,x,b,d,y,0,0,1));
  }
  setTransform(a:number,b:number,c:number,d:number,x:number,y:number) { this.matrix.set(a,c,x,b,d,y,0,0,1); }
  translate(x:number,y:number) { this.transform(1,0,0,1,x,y); }
  scale(x:number,y:number) { this.transform(x,0,0,y,0,0); }
  rotate(a:number) { this.transform(Math.cos(a),Math.sin(a),-Math.sin(a),Math.cos(a),0,0); }
  fillText(word:string,x:number,y:number) {
    const p=new THREE.Vector3(x,y,1).applyMatrix3(this.matrix);
    this.text.push({word,x:p.x,y:p.y});
  }
  measureText(word:string) {
    const size=Number(this.font.match(/([\d.]+)px/)?.[1]??12);
    return {width:Array.from(word).reduce((sum,c)=>sum+size*(c.charCodeAt(0)<128?.56:1),0)};
  }
  fillRect(x:number,y:number,w:number,h:number) {
    if (x===0 && y===0 && w===this.canvas.width && h===this.canvas.height) this.fullFill=this.fillStyle;
  }
  createImageData(width:number,height:number) {
    return {width,height,data:new Uint8ClampedArray(width*height*4)} as ImageData;
  }
  getImageData(_x:number,_y:number,w:number,h:number) { return this.pixels??this.createImageData(w,h); }
  putImageData(image:ImageData) { this.pixels=image; }
  createLinearGradient() { return {addColorStop() {}}; }
  createRadialGradient() { return {addColorStop() {}}; }
  createPattern() { return {}; }
  beginPath() {} closePath() {} moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {}
  ellipse() {} arc() {} rect() {} roundRect() {} clip() {} stroke() {} fill() {}
  strokeText() {} strokeRect() {} setLineDash() {} drawImage() {}
}

beforeAll(()=>{
  vi.stubGlobal('document',Object.assign(new EventTarget(), {
    createElement:(kind:string)=>kind==='canvas' ? new TestCanvas(kind) : new ViewNode(kind),
  }));
  vi.stubGlobal('window',{devicePixelRatio:1});
  vi.stubGlobal('CanvasRenderingContext2D',RecordingContext);
  vi.stubGlobal('Path2D',class { moveTo() {} lineTo() {} closePath() {} });
  vi.stubGlobal('ResizeObserver',class { observe() {} disconnect() {} });
});
afterAll(()=>vi.unstubAllGlobals());

function resources(root:THREE.Object3D) {
  const meshes:THREE.Mesh[]=[];
  const geometry=new Set<THREE.BufferGeometry>(), materials=new Set<THREE.Material>(), textures=new Set<THREE.Texture>();
  root.traverse(object=>{
    if (!(object instanceof THREE.Mesh)) return;
    meshes.push(object); geometry.add(object.geometry);
    for (const m of Array.isArray(object.material)?object.material:[object.material]) {
      materials.add(m);
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) textures.add(value);
    }
  });
  return {meshes,geometry,materials,textures};
}

const evidence = {...DOCUMENTS,...TAPES,wheel:'wheel' as const};
const faces = ['front','back'] as const;
function imageSize(t:THREE.Texture) {
  const {width,height}=t.image as {width:number;height:number};
  return [width,height];
}
describe('metre-scale inspection evidence',()=>{
  it.each(Object.entries(evidence))('%s has finite printable geometry and independently disposable resources',(id,spec)=>{
    const model=buildEvidenceModel(spec), {meshes,geometry,materials,textures}=resources(model.object);
    const box=new THREE.Box3().setFromObject(model.object,true);
    expect([box.min,box.max,model.center].every(v=>v.toArray().every(Number.isFinite))).toBe(true);
    expect(box.getSize(new THREE.Vector3()).toArray()).toEqual([model.width,model.height,model.thickness]);
    expect(box.getCenter(new THREE.Vector3())).toEqual(model.center);
    expect([model.width,model.height,model.thickness].every(n=>n>0 && n<.5)).toBe(true);
    expect(meshes.length).toBeGreaterThan(0);
    let triangles=0;
    for (const mesh of meshes) {
      const g=mesh.geometry;
      expect(Object.values(g.attributes).every(a=>a.array.every(Number.isFinite))).toBe(true);
      expect(g.attributes.position.count).toBeGreaterThan(0);
      expect(g.attributes.normal.count).toBe(g.attributes.position.count);
      if (g.index) expect(g.index.array.every(i=>i>=0 && i<g.attributes.position.count)).toBe(true);
      const instanced=mesh instanceof THREE.InstancedMesh;
      if (instanced) expect(mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true);
      triangles+=(g.index?.count??g.attributes.position.count)/3*(instanced?mesh.count:1);
    }
    expect(triangles).toBeLessThan(50000);
    expect(meshes.reduce((n,m)=>n+(Array.isArray(m.material)?m.geometry.groups.length:1),0)).toBeLessThan(64);
    expect([...materials].every(m=>m instanceof THREE.MeshStandardMaterial)).toBe(true);
    expect(textures.size).toBeGreaterThan(0);
    for (const t of textures) {
      expect(imageSize(t).every(n=>Number.isInteger(n) && n>0 && n<=1024)).toBe(true);
    }
    for (const side of faces) {
      const face=[...materials].find(m=>m.name===id+' '+side) as THREE.MeshStandardMaterial | undefined;
      if (spec!=='wheel') {
        expect(face?.map?.colorSpace).toBe(THREE.SRGBColorSpace);
        expect(face?.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace);
      }
      const hasInk=spec!=='wheel' && 'frontText' in spec && artifactUvLines(spec,side).length>0;
      expect(Boolean(model.ink[side])).toBe(hasInk);
      if (hasInk) {
        expect(model.ink[side]).toBe(face);
        expect(face!.emissiveMap?.source).not.toBe(face!.map!.source);
        expect(imageSize(face!.emissiveMap!)).toEqual(imageSize(face!.map!));
        expect(face!.emissiveIntensity).toBe(0);
      } else expect(face?.emissiveMap??null).toBeNull();
    }
    const instances=meshes.filter(m=>m instanceof THREE.InstancedMesh);
    const releases=[...geometry,...materials,...textures,...instances].map(obj=>vi.spyOn(obj,'dispose'));
    disposeMeshResources(model.object);
    expect(releases.every(release=>release.mock.calls.length===1)).toBe(true);
  });

  it('keeps both film emulsions registered to the badge and the paper mask matte',()=>{
    const spec=DOCUMENTS['DOC-PHOTO'], model=buildArtifactModel(spec), front=model.ink.front as THREE.MeshPhysicalMaterial;
    expect(front.isMeshPhysicalMaterial).toBe(true);
    expect(front.clearcoat).toBe(.9);
    expect(front.clearcoatRoughnessMap).toBe(front.roughnessMap);
    const mask=model.getObjectByName('Instant-film paper mask') as THREE.Mesh<THREE.BufferGeometry,THREE.Material[]>;
    expect(mask.material[1]).not.toBeInstanceOf(THREE.MeshPhysicalMaterial);
    model.updateMatrixWorld(true);
    const ray=new THREE.Raycaster(new THREE.Vector3(0,0,.15),new THREE.Vector3(0,0,-1));
    const windowHit=ray.intersectObject(model)[0];
    const layers=(windowHit.object as THREE.Mesh<THREE.BufferGeometry,THREE.Material[]>).material;
    expect(layers[windowHit.face!.materialIndex].uuid).toBe(front.uuid);
    const uv=front.emissiveMap!.image as TestCanvas, {x,y,w,h}=photoArea;
    expect(uv.context.fullFill).toBe('#000');
    expect(uv.context.text).toHaveLength(1);
    expect(uv.context.text[0]).toMatchObject({word:'沈岚'});
    expect(uv.context.text[0].x).toBeGreaterThan(x+.70*w);
    expect(uv.context.text[0].x).toBeLessThan(x+w);
    expect(uv.context.text[0].y).toBeGreaterThan(y+.30*h);
    expect(uv.context.text[0].y).toBeLessThan(y+.65*h);
    const unused=createArtifactUvTexture(spec,'back');
    expect((unused.image as unknown as TestCanvas).context.text).toHaveLength(0);
    unused.dispose(); disposeMeshResources(model);
  });

  it('places physical hands at 23:12 below the broken crystal and exposes the underside engraving',()=>{
    const root=buildArtifactModel(DOCUMENTS['ITEM-ZHOU-REMAINS']);
    const hour=root.getObjectByName('Hour hand')!, minute=root.getObjectByName('Minute hand')!;
    expect(hour.rotation.z).toBeCloseTo(-2*Math.PI*(11+12/60)/12);
    expect(minute.rotation.z).toBeCloseTo(-2*Math.PI*12/60);
    expect(hour.position.z).toBeLessThan(minute.position.z);
    const base=root.getObjectByName('Engraved lunchbox underside') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial[]>;
    expect(base.material[0].name).toBe('ITEM-ZHOU-REMAINS back');
    expect((base.material[0].map!.image as TestCanvas).context.text.some(t=>t.word==='爸')).toBe(true);
    root.updateMatrixWorld(true);
    const point=base.localToWorld(new THREE.Vector3(0,0,-.1));
    const hit=new THREE.Raycaster(point,new THREE.Vector3(0,0,1)).intersectObject(root)[0];
    expect(hit.object.name).toBe(base.name);
    const tin=root.getObjectByName('Engraved lunchbox')!;
    const direction=new THREE.Vector3(0,0,-1).transformDirection(tin.matrixWorld);
    for(const x of [.038,.047,.056]) for(const y of [.017,.022,.027]) {
      const above=tin.localToWorld(new THREE.Vector3(x,y,.1));
      expect(new THREE.Raycaster(above,direction).intersectObject(tin)[0].object.name).toBe('Pressed lunchbox lid');
    }
    disposeMeshResources(root);
  });

  it('bends the medicine-bag lining and retains separate printed faces on the folded stock',()=>{
    const root=buildArtifactModel(DOCUMENTS['DOC-SLOT-NOTE']);
    const sheet=root.getObjectByName('blood_note') as THREE.Mesh<THREE.BoxGeometry,THREE.MeshStandardMaterial[]>;
    const g=sheet.geometry, cap=g.groups[4], zs=[];
    for (let i=cap.start;i<cap.start+cap.count;i++) zs.push(g.attributes.position.getZ(g.index!.getX(i)));
    expect(Math.max(...zs)-Math.min(...zs)).toBeGreaterThan(.009);
    expect(g.parameters.depth).toBeGreaterThan(.0001);
    expect(sheet.material[4].roughnessMap!.source).not.toBe(sheet.material[5].roughnessMap!.source);
    disposeMeshResources(root);
  });

  it.each(Object.values(TAPES))('retains asymmetric magnetic reels, both open drive hubs and a spine label on $id',tape=>{
    const root=buildArtifactModel(tape), {meshes,materials}=resources(root);
    const windings=meshes.filter(m=>m.name==='Ferric tape winding').sort((a,b)=>a.position.x-b.position.x);
    const radii=windings.map(m=>{
      m.geometry.computeBoundingBox(); return m.geometry.boundingBox!.max.x;
    });
    expect(radii).toHaveLength(2);
    expect(Math.abs(radii[0]-radii[1])).toBeGreaterThan(.004);
    expect(radii[0]<radii[1]).toBe(tape.id==='TAPE-WANG');
    expect(meshes.filter(m=>m.name==='Six-tooth reel hub')).toHaveLength(2);
    expect(meshes.some(m=>m instanceof THREE.InstancedMesh && m.count===8)).toBe(true);
    expect([...materials].some(m=>m.name===tape.id+' spine')).toBe(true);
    const axle=new THREE.Raycaster(new THREE.Vector3(-.021,.001,.08),new THREE.Vector3(0,0,-1));
    root.updateMatrixWorld(true);
    expect(axle.intersectObject(root)).toHaveLength(0);
    disposeMeshResources(root);
  });

  it('leaves a through socket inside the retaining nut and exposes metal at the rim wear',()=>{
    const root=buildArtifactModel('wheel');
    root.updateMatrixWorld(true);
    const axle=new THREE.Raycaster(new THREE.Vector3(0,0,.1),new THREE.Vector3(0,0,-1));
    expect(axle.intersectObject(root)).toHaveLength(0);
    axle.ray.origin.x=.018;
    expect(axle.intersectObject(root)[0].object.name).toBe('Keyed hex retaining nut');
    const rim=root.getObjectByName('Scalloped cast rim') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>;
    const packed=rim.material.metalnessMap as THREE.DataTexture;
    const bytes=packed.image.data as Uint8Array;
    expect(bytes.some((v,i)=>i%4===2 && v>230)).toBe(true);
    expect(bytes.some((v,i)=>i%4===2 && v<20)).toBe(true);
    disposeMeshResources(root);
  });
});

describe('procedural surface ownership',()=>{
  it('shares cached print sources but gives the world and inspector their own handles and lights',()=>{
    const spec=DOCUMENTS['ITEM-HARDHAT'], world=buildArtifactModel(spec), inspect=buildEvidenceModel(spec);
    const live=world.ink.back!, removable=inspect.ink.back!;
    expect(live.map).not.toBe(removable.map);
    expect(live.map!.source).toBe(removable.map!.source);
    expect(live.emissiveMap!.source).toBe(removable.emissiveMap!.source);
    removable.emissiveIntensity=3; removable.map!.offset.x=.2;
    const released=vi.spyOn(live.emissiveMap!,'dispose');
    disposeMeshResources(inspect.object);
    expect(released).not.toHaveBeenCalled();
    expect(live.emissiveIntensity).toBe(0); expect(live.map!.offset.x).toBe(0);
    disposeMeshResources(world); expect(released).toHaveBeenCalledOnce();
  });

  it('evicts old cache entries and keeps active leases usable',()=>{
    const spec=TAPES['TAPE-WANG'], held=createTapeSpineTexture(spec);
    const shared=createTapeSpineTexture(spec);
    expect(shared.source).toBe(held.source); shared.dispose();
    for (let i=0; i<65; i++) createTapeSpineTexture({...spec,label:'值班 '+i}).dispose();
    const rebuilt=createTapeSpineTexture(spec);
    expect(rebuilt.source).not.toBe(held.source);
    expect(held.image.width).toBe(rebuilt.image.width);
    rebuilt.dispose(); held.dispose();
  });

  it('keys ledger reverse prints by the entries on the pasted-in record',()=>{
    const spec=DOCUMENTS['DOC-LEDGER'], initial=createArtifactTexture(spec,'back');
    const amended=createArtifactTexture({...spec,frontText:['复核签收']},'back');
    expect(initial.source).not.toBe(amended.source);
    const note=DOCUMENTS['DOC-SLOT-NOTE'], a=createArtifactReliefTexture(note,'front'), b=createArtifactReliefTexture(note,'back');
    expect(a.source).not.toBe(b.source); expect(a.colorSpace).toBe(THREE.NoColorSpace);
    [initial,amended,a,b].forEach(t=>t.dispose());
  });

  it('packs relief in linear channels, with independently owned colour and UV decal textures',()=>{
    const wall=createConcretePBR(), blood=createBloodDragPBR(), uv=createUvBloodLuminolMaterial();
    expect(wall.map).toBeInstanceOf(THREE.Texture);
    expect(wall.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(wall.normalMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(wall.roughnessMap!.repeat.y).toBe(wall.map!.repeat.y);
    expect(blood.bumpMap).toBe(blood.roughnessMap);
    expect(blood.map!.source).not.toBe(uv.map!.source); expect(uv.opacity).toBe(0);
    const sign=createSignageTexture('PWR-03','旧泵房','Pump room','#ac925b');
    expect((sign.image as unknown as TestCanvas).context.text.map(t=>t.word)).toEqual(['PWR-03','旧泵房','PUMP ROOM']);
    sign.dispose(); disposeMeshResources(new THREE.Mesh(new THREE.BoxGeometry(),[wall,blood,uv]));
  });

  it('creates the floor, tile and desk PBR maps with tiled normals and linear roughness',()=>{
    const finishes=[createConcreteFloorPBR(),createIndustrialTilePBR(),createWoodDeskPBR()];
    for (const m of finishes) {
      expect(m.map!.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(m.normalMap!.colorSpace).toBe(THREE.NoColorSpace);
      expect(m.roughnessMap!.colorSpace).toBe(THREE.NoColorSpace);
      for (const map of [m.map!,m.normalMap!,m.roughnessMap!]) {
        expect(map.wrapS).toBe(THREE.RepeatWrapping);
        expect(map.wrapT).toBe(THREE.RepeatWrapping);
      }
    }
    disposeMeshResources(new THREE.Mesh(new THREE.BoxGeometry(),finishes));
  });

  it('releases shared uniform textures once and leaves render-target attachments to their owner',()=>{
    const grain=new THREE.Texture(), target=new THREE.WebGLRenderTarget(8,8);
    const m=new THREE.ShaderMaterial({uniforms:{grain:{value:grain},layers:{value:[grain,target.texture]}}});
    const release=vi.spyOn(grain,'dispose'), attachment=vi.spyOn(target.texture,'dispose');
    disposeMeshResources(new THREE.Mesh(new THREE.PlaneGeometry(),m));
    expect(release).toHaveBeenCalledOnce(); expect(attachment).not.toHaveBeenCalled();
    target.dispose();
  });
});

function event(canvas:TestCanvas,type:string,fields:Record<string,number|string>) {
  canvas.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),fields));
}

it('keeps the transcript in step with the physical faces, flip button, UV button and U key', () => {
  let frame: FrameRequestCallback | undefined, now = performance.now();
  vi.stubGlobal('requestAnimationFrame', (fn:FrameRequestCallback) => { frame=fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame=undefined; });
  const keys=Object.assign(new EventTarget(),{devicePixelRatio:1});
  vi.stubGlobal('window',keys);
  const advance=() => { for(let i=0;i<80;i++) frame!(now+=1000/60); };
  let state={...createInitialGameState(),archiveCabinetUnlocked:true};
  const modal=new ViewNode(), ui:OverlayManager=Object.create(OverlayManager.prototype);
  Object.assign(ui,{modalLayer:modal,activeOverlay:'inspect',cb:{
    onInspectBack:(id:DocumentId) => state=inspectDocumentBack(state,id),
    onInspectUvReveal:(id:DocumentId,side:ArtifactSide) => state=uvScanDocument(state,id,side),
    onInspectUvToggle() {},
  }});
  const app:GameApp=Object.create(GameApp.prototype), listeners=new AbortController();
  Object.assign(app,{ui,state,renderer:{domElement:new EventTarget()},listeners});
  app['bindEvents']();
  const pressU=(repeat=false) => keys.dispatchEvent(Object.assign(new Event('keydown',{cancelable:true}),{code:'KeyU',repeat}));
  const open=(id:DocumentId) => {
    ui['cleanupTransientModal'](); modal.innerHTML='';
    state=discoverDocument(state,id);
    Object.assign(ui,{inspectTarget:id,inspectUvOn:false,lastState:state});
    ui['renderInspectModal'](state);
  };
  const transcript=() => modal.querySelector('.js-inspect-transcript').text;
  try {
    const remains=DOCUMENTS['ITEM-ZHOU-REMAINS'], photo=DOCUMENTS['DOC-PHOTO'], hat=DOCUMENTS['ITEM-HARDHAT'];
    open(remains.id);
    expect(transcript()).toContain('尚未翻看背面'); expect(transcript()).not.toContain(remains.backText[0]);
    const canvas=modal.querySelector('.inspect-canvas') as TestCanvas;
    event(canvas,'pointerdown',{button:0,pointerId:1,clientX:70,clientY:220});
    event(canvas,'pointermove',{pointerId:1,clientX:410,clientY:220}); advance();
    expect(transcript()).toContain(remains.backText[0]);
    open(remains.id); expect(transcript()).toContain(remains.backText[0]);

    open(hat.id);
    modal.querySelector('.js-uv-btn').click();
    expect(transcript()).toContain('365nm 已开启'); expect(transcript()).toContain('请翻至背面照射紫外灯');
    advance(); expect(state.uvScannedDocuments).toEqual([]); expect(transcript()).not.toContain(hat.uvBackText![0]);
    modal.querySelectorAll('button').find(b=>b.text==='翻转背面')!.click();
    expect(transcript()).toContain(hat.backText[0]); advance();
    expect(transcript()).toContain(hat.uvBackText![0]); expect(state.uvScannedDocuments).toContain(hat.id);
    pressU(); expect(transcript()).toContain('365nm 已关闭'); expect(transcript()).toContain(hat.uvBackText![0]);

    open(photo.id);
    expect(transcript()).not.toContain(photo.backText[0]);
    pressU(); pressU(true);
    expect(modal.querySelector('.js-uv-btn').getAttribute('aria-pressed')).toBe('true');
    expect(transcript()).toContain('365nm 已开启'); expect(transcript()).toContain('正在照射');
    advance(); expect(transcript()).toContain(photo.uvFrontText![0]);
    expect(transcript()).not.toContain(photo.backText[0]);
    open(photo.id); expect(transcript()).toContain(photo.backText[0]);
  } finally { listeners.abort(); ui['cleanupTransientModal'](); }
});

it('keeps the phone inscription hidden until its back faces the player', () => {
  let frame: FrameRequestCallback, now=performance.now();
  vi.stubGlobal('requestAnimationFrame',(callback: FrameRequestCallback)=>{frame=callback; return 1;});
  vi.stubGlobal('cancelAnimationFrame',()=>{});
  const state=createInitialGameState(), modal=new ViewNode(), ui:OverlayManager=Object.create(OverlayManager.prototype);
  Object.assign(ui,{modalLayer:modal,inspectTarget:'ITEM-PLAYER-PHONE',inspectUvOn:false,lastState:state,cb:{onInspectUvToggle() {}}});
  ui['renderInspectModal'](state);
  try {
    const transcript=modal.querySelector('.js-inspect-transcript');
    const visibleCopy=()=>transcript.querySelectorAll('p').filter(p=>!p.hidden).map(p=>p.text).join('');
    expect(transcript.querySelectorAll('.doc-section')).toHaveLength(3);
    expect(transcript.text).not.toContain('电池后盖');
    expect(visibleCopy()).toContain('尚未翻看背面');
    expect(visibleCopy()).not.toContain('许明 / 灰夹克');
    expect(visibleCopy()).toContain('[P]');
    modal.querySelectorAll('button').find(b=>b.text==='翻转背面')!.click();
    expect(visibleCopy()).not.toContain('许明 / 灰夹克');
    for(let i=0;i<60;i++) frame!(now+=1000/60);
    expect(ui['inspectViewer']!.visibleSide).toBe('back');
    expect(transcript.text).toContain('电池后盖');
    expect(visibleCopy()).toContain('许明 / 灰夹克');
    expect(visibleCopy()).not.toContain('尚未翻看背面');
  } finally { ui['cleanupTransientModal'](); }
});

it.each(['DOC-ORDER','DOC-EXP-LOG'] as const)('brings %s closer with its binding and corners in frame', id => {
  const canvas=new TestCanvas(), viewer=new InspectViewer(canvas as unknown as HTMLCanvasElement);
  let frame:FrameRequestCallback, now=performance.now();
  vi.stubGlobal('requestAnimationFrame',(fn:FrameRequestCallback)=>{ frame=fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame',()=>{});
  try {
    viewer.start(DOCUMENTS[id]);
    const model=viewer['model']!, point=new THREE.Vector3();
    for (const [w,h] of [[572,400],[320,540]]) {
      canvas.clientWidth=w; canvas.clientHeight=h; viewer.resize(); frame!(now+=16);
      viewer.scene.updateMatrixWorld(true); viewer.camera.updateMatrixWorld(true);
      const extent=Math.max(model.height,model.width/viewer.camera.aspect);
      const formerDistance=.605*extent/Math.tan(THREE.MathUtils.degToRad(16.5))+model.thickness/2;
      const ratio=viewer.camera.position.z/formerDistance;
      expect(ratio).toBeGreaterThanOrEqual(.78); expect(ratio).toBeLessThanOrEqual(.82);
      const screen=new THREE.Box2(), xy=new THREE.Vector2();
      model.object.traverse(part=>{
        if (!(part instanceof THREE.Mesh)) return;
        const vertices=part.geometry.attributes.position;
        for (let i=0;i<vertices.count;i++) {
          point.fromBufferAttribute(vertices,i).applyMatrix4(part.matrixWorld).project(viewer.camera);
          screen.expandByPoint(xy.set(point.x,point.y));
        }
      });
      expect(Math.max(-screen.min.x,screen.max.x,-screen.min.y,screen.max.y)).toBeLessThan(1);
      expect(Math.max(screen.max.x-screen.min.x,screen.max.y-screen.min.y)).toBeGreaterThan(1.77);
    }
  } finally { viewer.dispose(); }
});

it('rakes violet light across the binder spine in UV and restores the ordinary studio on item change', () => {
  const viewer=new InspectViewer(new TestCanvas() as unknown as HTMLCanvasElement);
  let frame:FrameRequestCallback, now=performance.now();
  vi.stubGlobal('requestAnimationFrame',(fn:FrameRequestCallback)=>{frame=fn;return 1;});
  vi.stubGlobal('cancelAnimationFrame',()=>{});
  try {
    viewer.start('DOC-LOFT-LOG');
    const edge=viewer['rim'], spine=viewer['leftRim'], white=edge.intensity;
    expect(viewer.scene.getObjectsByProperty('name','Nickel binder ring')).toHaveLength(3);
    viewer.setUvMode(true);
    for(let i=0;i<100;i++) frame!(now+=16);
    expect(edge.intensity).toBeGreaterThan(white);
    expect(edge.position.z).toBeGreaterThan(0); expect(spine.position.z).toBeLessThan(0);
    expect(spine.color.b).toBeGreaterThan(spine.color.r); expect(spine.color.r).toBeGreaterThan(spine.color.g);
    const board=viewer.scene.getObjectByName('Cigarette-pitted vinyl board')!;
    board.updateWorldMatrix(true,false);
    const toRim=edge.getWorldPosition(new THREE.Vector3()).sub(edge.target.getWorldPosition(new THREE.Vector3())).normalize();
    const foreEdge=new THREE.Vector3(1,0,0).transformDirection(board.matrixWorld);
    const face=new THREE.Vector3(0,0,1).transformDirection(board.matrixWorld);
    const edgeLight=edge.intensity*foreEdge.dot(toRim);
    expect(edgeLight).toBeGreaterThan(1.5);
    expect(edgeLight).toBeGreaterThan(1.9*edge.intensity*face.dot(toRim));
    expect(edge.color.b).toBeGreaterThan(edge.color.r); expect(edge.color.r).toBeGreaterThan(edge.color.g);
    viewer.setUvMode(false);
    for(let i=0;i<100;i++) frame!(now+=16);
    expect(edge.intensity).toBeCloseTo(white); expect(edge.position.z).toBeCloseTo(-.62);
    viewer.setUvMode(true);
    for(let i=0;i<100;i++) frame!(now+=16);
    viewer.setItem('ITEM-PLAYER-PHONE'); frame!(now+=16);
    expect(edge.intensity).toBeCloseTo(white); expect(viewer.camera.fov).toBe(33);
    expect(edge.position.z).toBeCloseTo(-.62); expect(spine.position.z).toBeCloseTo(-.42);
  } finally { viewer.dispose(); }
});

it('rakes, fades the UV exposure on the visible face, pinches within the frustum and releases the studio',()=>{
  const canvas=new TestCanvas(), reveal=vi.fn();
  let frame:FrameRequestCallback | undefined, clock=performance.now();
  vi.stubGlobal('requestAnimationFrame',(fn:FrameRequestCallback)=>{ frame=fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame',()=>{ frame=undefined; });
  const advance=(n:number)=>{ for (let i=0;i<n;i++) frame!(clock+=1000/60); };
  const viewer=new InspectViewer(canvas as unknown as HTMLCanvasElement,reveal);
  viewer.start(DOCUMENTS['ITEM-HARDHAT']); advance(2);
  const hat=viewer.scene.getObjectByName('ITEM-HARDHAT') as ReturnType<typeof buildArtifactModel>;
  const key=viewer.scene.children.find(obj=>obj instanceof THREE.SpotLight) as THREE.SpotLight;
  const initial=key.position.clone();
  event(canvas,'pointermove',{pointerId:1,clientX:540,clientY:60}); advance(24);
  expect(initial.distanceTo(key.position)).toBeGreaterThan(.01);
  viewer.setUvMode(true); advance(50);
  const wash=viewer['backdrop'].material, rim=viewer['rim'];
  expect(wash.emissiveIntensity).toBeGreaterThan(.98);
  expect(wash.emissive.b).toBeGreaterThan(wash.emissive.r);
  expect(rim.intensity).toBeGreaterThan(1); expect(rim.color.b).toBeGreaterThan(rim.color.r);
  expect(reveal).not.toHaveBeenCalled();
  viewer.flipToBack(); advance(90);
  expect(reveal.mock.calls).toEqual([['back']]);
  const on=hat.ink.back!.emissiveIntensity;
  expect(on).toBeGreaterThan(1);
  viewer.setUvMode(false); advance(1);
  expect(hat.ink.back!.emissiveIntensity).toBeLessThan(on);
  expect(hat.ink.back!.emissiveIntensity).toBeGreaterThan(.1);
  advance(80); expect(hat.ink.back!.emissiveIntensity).toBeLessThan(.001);
  expect(wash.emissiveIntensity).toBeLessThan(.001);
  const before=viewer.camera.position.z;
  for (const [id,x] of [[1,260],[2,330]]) event(canvas,'pointerdown',{button:0,pointerId:id,clientX:x,clientY:240});
  event(canvas,'pointermove',{pointerId:2,clientX:820,clientY:240}); advance(80);
  const closest=viewer.camera.position.z;
  expect(closest).toBeLessThan(before);
  expect(closest-new THREE.Box3().setFromObject(hat,true).max.z).toBeGreaterThan(viewer.camera.near);
  event(canvas,'wheel',{deltaMode:0,deltaY:-10000}); advance(80);
  expect(viewer.camera.position.z).toBeCloseTo(closest,5);
  event(canvas,'pointercancel',{pointerId:2});
  event(canvas,'pointermove',{pointerId:1,clientX:260,clientY:240});
  const oldMap=vi.spyOn(hat.ink.back!.map!,'dispose');
  viewer.setItem('wheel'); expect(oldMap).toHaveBeenCalledOnce();
  expect(canvas.captures.size).toBe(0);
  viewer.dispose(); viewer.dispose();
  expect(frame).toBeUndefined(); expect(canvas.style.touchAction).toBe('auto');
  expect(viewer.renderer.dispose).toHaveBeenCalledOnce();
  expect(viewer.renderer.forceContextLoss).toHaveBeenCalledOnce();
  event(canvas,'pointerdown',{button:0,pointerId:3,clientX:12,clientY:12});
  expect(canvas.captures.size).toBe(0);
});

it('can close from the front-side UV reveal callback during a render tick',()=>{
  let frame:FrameRequestCallback | undefined, time=performance.now();
  vi.stubGlobal('requestAnimationFrame',(fn:FrameRequestCallback)=>{ frame=fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame',()=>{ frame=undefined; });
  const canvas=new TestCanvas(), viewer=new InspectViewer(canvas as unknown as HTMLCanvasElement);
  const reveal=vi.fn(()=>viewer.dispose());
  viewer.onUvRevealed=reveal;
  viewer.start(DOCUMENTS['DOC-PHOTO']); viewer.setUvMode(true);
  for (let i=0;i<60 && frame;i++) frame(time+=1000/60);
  expect(reveal.mock.calls).toEqual([['front']]);
  expect(frame).toBeUndefined();
});
