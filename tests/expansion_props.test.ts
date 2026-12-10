import * as THREE from 'three';
import { createCanvas, Path2D } from '@napi-rs/canvas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { disposeMeshResources } from '../src/graphics/textures';
import { InspectViewer, type EvidenceModel } from '../src/graphics/inspectViewer';
import { buildLoftWorld, LOFT_FLOOR_Y, LOFT_STEP_OFF } from '../src/graphics/loftWorldBuilder';
import { EXPANSION_WAYPOINTS as W } from '../src/data/expansionData';
import {
  createBlueTicketTexture, createExpansionDetailTexture, createExpansionDocTexture, createExpansionFinish,
  createFeaturePhoneLcdTexture, createGateSignageTexture, createLicensePlateTexture,
  type ExpansionDetail, type ExpansionDocId, type ExpansionDocSide, type FeaturePhoneMode,
} from '../src/graphics/expansionTextures';
import { buildExpansionInspectProp, buildFeaturePhoneProp, buildGuStubLedgerProp, EXPANSION_PROP_IDS } from '../src/graphics/expansionProps';
import {
  buildGuardhouseCabinet, buildLoftMonitorRig, buildMountainPine, buildPickupVan, buildSurfaceDriver, buildYardBreakerBox,
} from '../src/graphics/expansionAssets';

vi.mock('three',async original=>{
  const three=await original<typeof import('three')>();
  return {...three, WebGLRenderer: class {
    shadowMap = {};
    setPixelRatio() {} getPixelRatio() { return 1; }
    setClearColor() {} setSize() {} render() {} dispose() {} forceContextLoss() {}
  }, PMREMGenerator: class {
    fromScene() { return new three.WebGLRenderTarget(8,8); } dispose() {}
  }};
});

class RecordingCanvas {
  width = 300;
  height = 150;
  context = new RecordingInk(this);
  getContext(kind: string) { return kind === '2d' ? this.context : null; }
}

class RecordingInk {
  constructor(readonly canvas: RecordingCanvas) {}
  text: string[] = [];
  fills: string[] = [];
  clockPixels: number[][] = [];
  fillStyle = '';
  fillText(word: string) { this.text.push(word); }
  fillRect(x: number, y: number, w: number, h: number) {
    if (this.fills.length < 2) this.fills.push(this.fillStyle);
    if (this.canvas.width === 96) this.clockPixels.push([x,y,w,h]);
  }
  getImageData(_x: number, _y: number, w: number, h: number) {
    const data = new Uint8ClampedArray(w*h*4);
    for (const [x,y,dx,dy] of this.clockPixels) {
      for (let v=y; v<y+dy; v++) for (let u=x; u<x+dx; u++) data[(v*w+u)*4+3] = 255;
    }
    return { data, width:w, height:h };
  }
  createRadialGradient() { return { addColorStop() {} }; }
  save() {} restore() {} translate() {} rotate() {} transform() {}
  beginPath() {} closePath() {} moveTo() {} lineTo() {} bezierCurveTo() {} stroke() {} fill() {} ellipse() {} strokeRect() {}
}

function canvasDocument() {
  const canvases: RecordingCanvas[] = [];
  vi.stubGlobal('document',{ createElement(tag: string) {
    expect(tag).toBe('canvas');
    const canvas = new RecordingCanvas(); canvases.push(canvas); return canvas;
  } });
  return canvases;
}
afterEach(() => vi.unstubAllGlobals());

const modes: FeaturePhoneMode[] = ['no_service','incoming_gu','dialing_110','off'];
const docs: ExpansionDocId[] = ['DOC-ZHAO-NOTES','DOC-GU-DISPATCH','DOC-LOFT-LOG','DOC-GU-STUB'];
const faces: ExpansionDocSide[] = ['front','back','uvFront','uvBack'];
const details: ExpansionDetail[] = ['keypad','battery','cloth-tape','key-bow','binder','locker','amplifier','crt-shaft','crt-road','crt-booth','hood-face','pine-needles'];
const generators: [string, () => THREE.Texture][] = [
  ...modes.map((m): [string, () => THREE.Texture] => [m, () => createFeaturePhoneLcdTexture(m)]),
  ...docs.flatMap(d => faces.map((s): [string, () => THREE.Texture] => [d+'/'+s, () => createExpansionDocTexture(d,s)])),
  ['enamel',createGateSignageTexture],['registration',createLicensePlateTexture],['claim ticket',createBlueTicketTexture],
  ...details.map((d): [string, () => THREE.Texture] => [d, () => createExpansionDetailTexture(d)]),
];

describe.each(['node','canvas'] as const)('procedural sources in %s',env => {
  it.each(generators)('%s owns a handle to one cached, bounded print',(name,generate) => {
    const canvases = env === 'canvas' ? canvasDocument() : [];
    if (env === 'node') vi.stubGlobal('document',undefined);
    const a=generate(), created=canvases.length, b=generate();
    expect(a.name.length,name).toBeGreaterThan(0);
    expect(a).toBeInstanceOf(env === 'canvas' ? THREE.CanvasTexture : THREE.DataTexture);
    expect(a).not.toBe(b); expect(a.source).toBe(b.source);
    expect(canvases.length).toBe(created);
    expect(a.colorSpace).toBe(name==='pine-needles'?THREE.NoColorSpace:THREE.SRGBColorSpace);
    const image=a.image as {width:number;height:number};
    for(const {width,height} of [image,...canvases]) {
      expect(Math.min(width,height)).toBeGreaterThan(0); expect(Math.max(width,height)).toBeLessThanOrEqual(1024);
    }
    if (env === 'canvas') expect(Math.min(image.width,image.height)).toBeGreaterThan(32);
    a.repeat.set(.5,.5); expect(b.repeat.toArray()).toEqual([1,1]);
    const release=vi.fn(); b.addEventListener('dispose',release);
    a.dispose(); expect(release).not.toHaveBeenCalled();
    const c=generate(); expect(c.source).toBe(b.source); c.dispose(); b.dispose();
  });

  it.each(['paint','alloy','rubber','vinyl','cloth','paper','bark'] as const)('%s registers PBR channels without sharing GPU handles', stock => {
    if(env==='canvas') canvasDocument(); else vi.stubGlobal('document',undefined);
    const a=createExpansionFinish(stock,0xffffff,.42), b=createExpansionFinish(stock,0x666666);
    expect(a.clearcoat).toBe(.42); expect(a.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(a.roughnessMap).toBe(a.bumpMap); expect(a.metalnessMap).toBe(a.bumpMap);
    expect(a.bumpMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(a.map!.source).toBe(b.map!.source); expect(a.bumpMap!.source).toBe(b.bumpMap!.source);
    expect(a.map).not.toBe(b.map); expect(a.bumpMap).not.toBe(b.bumpMap);
    const image = a.bumpMap!.image as {width:number;height:number;data:Uint8Array};
    expect(image.width).toBeLessThanOrEqual(1024); expect(image.height).toBeLessThanOrEqual(1024);
    expect(image.data.length).toBe(4*image.width*image.height);
    expect(new Set(image.data.filter((_v,i)=>i%4===0)).size).toBeGreaterThan(16);
    disposeMeshResources(new THREE.Mesh(new THREE.BoxGeometry(),[a,b]));
  });
});

it('repaints after moving from headless to a DOM and tolerates unavailable 2D contexts',() => {
  vi.stubGlobal('document',undefined);
  const a=createBlueTicketTexture(); canvasDocument(); const b=createBlueTicketTexture();
  expect(a.source).not.toBe(b.source);
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>null})});
  const c=createBlueTicketTexture(); expect(c).toBeInstanceOf(THREE.DataTexture);
  [a,b,c].forEach(t=>t.dispose());
});

it('draws the Chinese GSM states, individual clock cells and the inert unpowered matrix',() => {
  const sheets=canvasDocument();
  for(const [i, mode] of modes.entries()) {
    const tex=createFeaturePhoneLcdTexture(mode);
    const mask=sheets.at(-1)!;
    expect(mask.width).toBe(96); expect(tex.magFilter).toBe(THREE.NearestFilter);
    if(mode==='off') {
      expect(mask.context.text).toEqual([]); expect(mask.context.clockPixels).toHaveLength(0);
    } else {
      expect(mask.context.text).toContain(['无服务','来电: 顾先生','呼叫 110...'][i]);
      if(mode!=='no_service') expect(mask.context.text).toContain('微弱信号');
      const clock=mask.context.clockPixels.filter(([x,y])=>x>=35 && x<60 && y>=4 && y<=8);
      const rows=Array.from({length:5},(_,y)=>Array.from({length:5},(_,digit)=>
        Array.from({length:3},(_,x)=>clock.some(([cx,cy])=>cx===35+digit*5+x && cy===4+y)?'#':'.').join('')).join(' '));
      expect(rows).toEqual(['### #.# ... .#. ###','#.# #.# .#. ##. ..#','#.# ### ... .#. ###','#.# ..# .#. .#. #..','### ..# ... ### ###']);
    }
    tex.dispose();
  }
});

it('keeps the dispatch combination and the mountain sketch on their UV plates',() => {
  canvasDocument();
  function ink(tex:THREE.Texture) {
    const g=(tex.image as unknown as RecordingCanvas).context;
    tex.dispose(); return g;
  }
  const rows = (id:ExpansionDocId,side:ExpansionDocSide) => ink(createExpansionDocTexture(id,side)).text;
  expect(rows('DOC-ZHAO-NOTES','front')).toEqual(expect.arrayContaining(['宏远货运','赵建国','三短一长']));
  expect(rows('DOC-GU-STUB','back')).toEqual(expect.arrayContaining(['赵建国','王磊','许明','顾承安','业务专用章']));
  expect(rows('DOC-GU-DISPATCH','back')).toContain('三号柜');
  expect(rows('DOC-GU-DISPATCH','front')).not.toContain('0919');
  expect(rows('DOC-GU-DISPATCH','back')).not.toContain('0919');
  const uv=ink(createExpansionDocTexture('DOC-GU-DISPATCH','uvBack'));
  expect(uv.fills[0]).toBe('#000'); expect(uv.text).toContain('0919');
  expect(rows('DOC-LOFT-LOG','uvBack')).toContain('山口值班亭 · 三号铁柜');
  expect(ink(createLicensePlateTexture()).text).toContain('青C·40917');
  expect(ink(createGateSignageTexture()).text).toEqual(expect.arrayContaining(['山口值班亭','GATE-09','清源林场管理处','高压配电箱 · 防雨']));
  expect(ink(createBlueTicketTexture()).text).toEqual(expect.arrayContaining(['存根联','04-1114','凭票领机']));
});

function checkGeometry(root:THREE.Object3D) {
  const bounds=new THREE.Box3().setFromObject(root,true);
  expect([...bounds.min.toArray(),...bounds.max.toArray()].every(Number.isFinite)).toBe(true);
  const size=bounds.getSize(new THREE.Vector3());
  expect(Math.min(...size.toArray())).toBeGreaterThan(0); expect(bounds.min.y).toBeCloseTo(0,5);
  let triangles=0, count=0;
  root.traverse(p=>{
    if(!(p instanceof THREE.Mesh)) return;
    count++;
    const geo:THREE.BufferGeometry=p.geometry, pos=geo.attributes.position;
    expect(pos.count).toBeGreaterThan(0); expect(geo.attributes.normal.count).toBe(pos.count);
    for(const attr of [...Object.values(geo.attributes),...Object.values(geo.morphAttributes).flat()]) {
      expect(attr!.array.every(Number.isFinite)).toBe(true);
    }
    if(geo.index) expect(geo.index.array.every(i=>i>=0 && i<pos.count)).toBe(true);
    triangles+=(geo.index?.count??pos.count)/3*(p instanceof THREE.InstancedMesh?p.count:1);
  });
  expect(count).toBeGreaterThan(0); expect(triangles).toBeGreaterThan(0); expect(triangles).toBeLessThan(40000);
  return {bounds,size};
}

function watchResources(root:THREE.Object3D) {
  const fixtures: (THREE.PointLight|THREE.SpotLight)[]=[];
  const owned=new Set<THREE.BufferGeometry|THREE.Material|THREE.Texture>();
  root.traverse(p=>{
    if(p instanceof THREE.PointLight || p instanceof THREE.SpotLight) fixtures.push(p);
    if(!(p instanceof THREE.Mesh)) return;
    owned.add(p.geometry);
    for(const m of Array.isArray(p.material)?p.material:[p.material]){
      owned.add(m);
      for(const value of Object.values(m)) if(value instanceof THREE.Texture) owned.add(value);
    }
  });
  const releases=Array.from(owned,resource=>{
    const released=vi.fn(); resource.addEventListener('dispose',released); return released;
  });
  const shadows=fixtures.map(light=>vi.spyOn(light.shadow,'dispose'));
  return ()=>[...releases,...shadows].forEach(release=>expect(release).toHaveBeenCalledTimes(1));
}

function finitePose(root:THREE.Object3D) {
  root.updateMatrixWorld(true);
  root.traverse(p=>expect(p.matrixWorld.elements.every(Number.isFinite)).toBe(true));
  const b=new THREE.Box3().setFromObject(root,true);
  expect([...b.min.toArray(),...b.max.toArray()].every(Number.isFinite)).toBe(true);
}

describe('standalone inspect evidence',()=>{
  it('picks out the antenna and binder spine from behind the upper left, with a dimmer indigo edge in UV',()=>{
    vi.stubGlobal('window',{devicePixelRatio:1});
    vi.stubGlobal('ResizeObserver',class { observe(){} disconnect(){} });
    vi.stubGlobal('cancelAnimationFrame',()=>{});
    let tick: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame',(f:FrameRequestCallback)=>{tick=f; return 1;});
    const canvas=Object.assign(new EventTarget(),{style:{},clientWidth:600,clientHeight:480});
    const viewer=new InspectViewer(canvas as unknown as HTMLCanvasElement);
    try {
      viewer.start('ITEM-PLAYER-PHONE');
      const rim=viewer.scene.getObjectByName('Slate studio backlight') as THREE.DirectionalLight;
      expect(rim).toBeInstanceOf(THREE.DirectionalLight);
      expect(rim.position.x).toBeLessThan(0); expect(rim.position.y).toBeGreaterThan(0); expect(rim.position.z).toBeLessThan(0);
      expect(rim.intensity).toBeGreaterThanOrEqual(.35); expect(rim.intensity).toBeLessThanOrEqual(.5);
      const white=rim.intensity, slate=rim.color.clone();
      viewer.setItem('DOC-LOFT-LOG'); viewer.setUvMode(true);
      const now=performance.now();
      for(let i=1;i<=14;i++) tick!(now+i*100);
      expect(rim.intensity).toBeGreaterThan(.2); expect(rim.intensity).toBeLessThan(white);
      expect(rim.color.g).toBeLessThan(slate.g); expect(rim.color.b).toBeGreaterThan(rim.color.g*2);
    } finally {viewer.dispose();}
  });
  it.each(EXPANSION_PROP_IDS)('%s supplies metre-scale inspection bounds and releases each resource once',id=>{
    const prop=buildExpansionInspectProp(id), model:EvidenceModel=prop;
    const {bounds,size}=checkGeometry(model.object);
    expect(size.toArray()).toEqual([model.width,model.height,model.thickness]);
    expect(model.center).toEqual(bounds.getCenter(new THREE.Vector3()));
    expect(size.x).toBeGreaterThan(.035); expect(Math.max(size.x,size.y)).toBeLessThan(.30); expect(size.z).toBeLessThan(.035);
    if(id.startsWith('DOC-')) for(const side of ['front','back'] as const) {
      const ink=prop.ink[side]!;
      expect(ink.map!.name).toBe(id+'/'+side); expect(ink.emissiveMap).toBeInstanceOf(THREE.Texture);
      expect(ink.emissiveIntensity).toBe(0); expect(ink.emissiveMap!.source).not.toBe(ink.map!.source);
    }
    const scene=new THREE.Scene(); scene.add(prop);
    const released=watchResources(prop);
    prop.dispose(); prop.dispose(); expect(scene.children).toHaveLength(0); released();
  });

  it('changes the handset image in place and releases each replaced sampler independently',()=>{
    const a=buildFeaturePhoneProp(), b=buildFeaturePhoneProp();
    const screen=(p:typeof a)=>(p.getObjectByName('Recessed olive LCD') as THREE.Mesh<THREE.PlaneGeometry,THREE.MeshPhysicalMaterial>).material;
    const original=screen(a).map!, removed=vi.spyOn(original,'dispose');
    const other=vi.spyOn(screen(b).map!,'dispose');
    expect(screen(b).map!.source).toBe(original.source);
    for(const key of ['send','end',...'123456789*0#']) expect(a.getObjectByName('Key '+key)).toBeTruthy();
    a.setScreenMode('no_service'); expect(removed).not.toHaveBeenCalled();
    for(const mode of ['incoming_gu','dialing_110','off','no_service'] as const) {
      a.setScreenMode(mode);
      expect(screen(a).map).toBe(screen(a).emissiveMap); expect(screen(a).map!.name).toContain(mode);
      expect(screen(a).emissiveIntensity===0).toBe(mode==='off');
    }
    expect(removed).toHaveBeenCalledOnce();
    a.dispose(); expect(other).not.toHaveBeenCalled(); b.dispose(); expect(other).toHaveBeenCalledOnce();
  });

  it('turns the receipt leaf about its stapled edge and closes to its inspection pose',()=>{
    const book=buildGuStubLedgerProp(), leaf=book.getObjectByName('Receipt leaf hinge')!, pivot=leaf.position.clone();
    book.setOpen(true,0); expect(leaf.rotation.y).toBe(0);
    book.setOpen(true,1/60); expect(leaf.rotation.y).toBeLessThan(0); expect(leaf.rotation.y).toBeGreaterThan(-.5);
    for(let i=0;i<100;i++) book.setOpen(true,1/60);
    expect(leaf.rotation.y).toBeLessThan(-2.7); expect(leaf.position).toEqual(pivot); finitePose(book);
    book.setOpen(false,3); expect(leaf.rotation.y).toBeCloseTo(0,6); book.dispose();
  });
});

const worldBuilders=[
  ['van',buildPickupVan],['driver',buildSurfaceDriver],['pine',()=>buildMountainPine(7,5.5)],
  ['cabinet',buildGuardhouseCabinet],['breaker',buildYardBreakerBox],['monitor rack',buildLoftMonitorRig],
] as const;

describe('world assets',()=>{
  it.each(worldBuilders)('%s is grounded, within budget and independently disposable',(_name,build)=>{
    const a=build(),b=build();
    checkGeometry(a);
    const releaseA=watchResources(a), releaseB=watchResources(b);
    a.dispose(); a.dispose(); releaseA(); finitePose(b); b.dispose(); releaseB();
  });

  it('sweeps both blades and drives both halogen projectors and mist volumes from the dimmer',()=>{
    const van=buildPickupVan(), {size}=checkGeometry(van);
    expect(size.z).toBeCloseTo(4.40,2); expect(size.y).toBeCloseTo(1.92,2); expect(Math.abs(size.x-1.72)).toBeLessThan(.06);
    expect(van.getObjectsByProperty('name','Radial tyre')).toHaveLength(4);
    const wipers=van.getObjectsByProperty('name','Wiper spindle'), lights:THREE.SpotLight[]=[], volumes:THREE.ShaderMaterial[]=[];
    van.traverse(p=>{
      if(p instanceof THREE.SpotLight) lights.push(p);
      if(p instanceof THREE.Mesh && p.material instanceof THREE.ShaderMaterial) volumes.push(p.material);
    });
    expect(wipers).toHaveLength(2); expect(lights).toHaveLength(2); expect(volumes).toHaveLength(2);
    const rest=wipers.map(p=>p.rotation.z);
    for(let i=0;i<48;i++) van.update(1/60,i/60,.5);
    wipers.forEach((p,i)=>expect(Math.abs(p.rotation.z-rest[i])).toBeGreaterThan(.9));
    expect(lights[0].intensity).toBeGreaterThan(0); const dim=lights[0].intensity;
    van.update(1/30,1,1);
    lights.forEach(l=>{
      expect(l.intensity).toBeCloseTo(dim*2); expect(l.target.parent).toBe(l.parent); expect(l.target.position.z).toBeGreaterThan(l.position.z);
    });
    const lens=(van.getObjectByName('Halogen lens') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>).material;
    const halo=(van.getObjectByName('Halogen lens bloom') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshBasicMaterial>).material;
    expect(lens.emissiveIntensity).toBeGreaterThan(4); expect(lens.emissive.r).toBeGreaterThan(lens.emissive.b);
    expect(halo.blending).toBe(THREE.AdditiveBlending); expect(halo.opacity).toBeGreaterThan(.5);
    volumes.forEach(m=>{
      expect(m.uniforms.gain.value).toBeGreaterThan(.4); expect(m.uniforms.reach.value).toBeGreaterThan(12);
      expect(m.transparent).toBe(true); expect(m.depthWrite).toBe(false);
    });
    van.update(1/30,1.1,0); lights.forEach(l=>expect(l.intensity).toBe(0));
    volumes.forEach(m=>expect(m.uniforms.gain.value).toBe(0));
    expect(lens.emissiveIntensity).toBe(0); expect(halo.opacity).toBe(0);
    finitePose(van); van.dispose();
  });

  it('plants alternate boots and raises the lantern toward its target when alerted',()=>{
    const driver=buildSurfaceDriver(), {size}=checkGeometry(driver);
    expect(size.y).toBeCloseTo(1.78,2);
    const boots=driver.getObjectsByProperty('name','Rubber boot'), lamp=driver.getObjectByName('Industrial searchlight') as THREE.SpotLight;
    expect(boots).toHaveLength(2); expect(lamp).toBeInstanceOf(THREE.SpotLight);
    const start=lamp.getWorldPosition(new THREE.Vector3()), origin=new THREE.Vector3(3,.7,-1);
    let raised=0, crossed=false;
    for(let i=0;i<120;i++) {
      driver.update({position:origin,yaw:.65,walking:true,alert:false,dt:1/60,time:i/60});
      expect(Math.min(...boots.map(p=>p.position.y))).toBeCloseTo(0,6);
      raised=Math.max(raised,boots[0].position.y); crossed ||= boots[1].position.z-boots[0].position.z>.13;
    }
    expect(raised).toBeGreaterThan(.045); expect(crossed).toBe(true);
    expect(driver.position).toEqual(origin); expect(driver.rotation.y).toBe(.65);
    const idlePower=lamp.intensity;
    for(let i=0;i<120;i++) driver.update({position:[0,0,0],yaw:0,walking:false,alert:true,dt:1/60,time:2+i/60});
    expect(lamp.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(start.y+.12);
    expect(lamp.intensity).toBeGreaterThan(idlePower); finitePose(driver); driver.dispose();
  });

  it('grows repeatable, seed-specific pine boughs and sways above a fixed root',()=>{
    const a=buildMountainPine(17,4.2), b=buildMountainPine(17,4.2), c=buildMountainPine(18,4.2);
    const tips=(p:typeof a)=>(p.getObjectByName('Needle sprays') as THREE.Mesh).geometry.attributes.position;
    const sample=(p:typeof a)=>Array.from(tips(p).array.slice(0,36));
    expect(sample(a)).toEqual(sample(b)); expect(sample(a)).not.toEqual(sample(c));
    const whorl=a.getObjectByName('Branch whorl 3')!, root=a.getObjectByName('Tapered bark bole')!;
    a.update(.2); const rotation=whorl.rotation.z;
    for(let i=0;i<31;i++) a.update(1+i/60);
    expect(whorl.rotation.z).not.toBe(rotation); expect(Math.abs(whorl.rotation.z)).toBeLessThan(.04);
    expect(root.rotation.z).toBe(0); expect(checkGeometry(a).size.y).toBeCloseTo(4.2,4);
    finitePose(a); a.dispose(); b.dispose(); c.dispose();
  });

  it('keeps the lowest wet sprays above the soil across tree sizes and wind phases',()=>{
    for(const [seed,height] of [[0,2.4],[20,5.7],[74,9.2],[133,12.5]]) {
      const pine=buildMountainPine(seed,height);
      for(const t of [.1,1.3,2.8,4.3]) {
        pine.update(t);
        const bounds=new THREE.Box3().setFromObject(pine,true);
        expect(bounds.min.y).toBeCloseTo(0,5); expect(bounds.max.y).toBeCloseTo(height,4);
      }
      pine.dispose();
    }
  });

  it('swings compartment three clear of the document and phone shelves',()=>{
    const cabinet=buildGuardhouseCabinet(), hinge=cabinet.getObjectByName('Compartment 3 hinge')!;
    const ray=new THREE.Raycaster(new THREE.Vector3(0,.39,1),new THREE.Vector3(0,0,-1));
    const hits=()=>{ cabinet.updateMatrixWorld(true); return ray.intersectObject(hinge,true).length; };
    expect(hits()).toBeGreaterThan(0); cabinet.setThirdDoorOpen(true,0); expect(hinge.rotation.y).toBe(0);
    cabinet.setThirdDoorOpen(true,1/60); expect(hinge.rotation.y).toBeGreaterThan(-.3);
    for(let i=0;i<120;i++) cabinet.setThirdDoorOpen(true,1/60);
    expect(hits()).toBe(0); expect(cabinet.getObjectByName('Compartment 2 hinge')!.rotation.y).toBe(0);
    for(const [id,slot] of Object.entries(cabinet.slots)) { expect(slot.name).toBe(id); expect(slot.position.y).toBeLessThan(.58); }
    cabinet.setThirdDoorOpen(false,3); expect(hits()).toBeGreaterThan(0); finitePose(cabinet); cabinet.dispose();
  });

  it('lowers the knife lever and extinguishes the pilot, then restores both',()=>{
    const box=buildYardBreakerBox(), lever=box.getObjectByName('Knife lever pivot')!;
    const pilot=(box.getObjectByName('Wet pilot glass') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>).material;
    const on=pilot.emissiveIntensity, closed=lever.rotation.x;
    box.setPowered(false,1/60); expect(lever.rotation.x).toBeGreaterThan(closed); expect(lever.rotation.x).toBeLessThan(.5);
    for(let i=0;i<120;i++) box.setPowered(false,1/60);
    expect(lever.rotation.x).toBeGreaterThan(2.4); expect(pilot.emissiveIntensity).toBeLessThan(.001);
    box.setPowered(true,3); expect(lever.rotation.x).toBeCloseTo(closed,5); expect(pilot.emissiveIntensity).toBeCloseTo(on,5);
    finitePose(box); box.dispose();
  });

  it('withdraws the plug before it drops, keeps the coax tether attached, and reseats it',()=>{
    const rig=buildLoftMonitorRig(), plug=rig.getObjectByName('Detachable coax plug')!;
    const lead=rig.getObjectByName('Flexible coax lead') as THREE.Mesh<THREE.TubeGeometry>;
    const start=plug.position.clone(), socket=rig.getObjectByName('Recessed coax socket')!;
    const fixed=socket.position.clone();
    expect(rig.getObjectsByProperty('name','Curved phosphor glass')).toHaveLength(3);
    rig.setSabotaged(true,1/60); expect(plug.position.z).toBeGreaterThan(start.z); expect(plug.position.y).toBe(start.y);
    for(let i=0;i<100;i++) {
      rig.setSabotaged(true,1/60);
      const tip=new THREE.Vector3(), point=new THREE.Vector3();
      for(let j=0;j<6;j++) tip.add(lead.getVertexPosition(j,point));
      expect(tip.multiplyScalar(1/6).distanceTo(plug.position)).toBeLessThan(.00001);
    }
    expect(socket.position).toEqual(fixed); expect(plug.position.y).toBeLessThan(start.y-.1); expect(plug.rotation.x).toBeGreaterThan(1);
    rig.setSabotaged(false,3); expect(plug.position.distanceTo(start)).toBeLessThan(.00001);
    finitePose(rig); rig.dispose();
  });

  it('grounds every loft support, lights the binder and tin, and presents three unobstructed screens from the landing',()=>{
    vi.stubGlobal('document',{createElement:()=>createCanvas(1,1)}); vi.stubGlobal('Path2D',Path2D);
    const scene=new THREE.Scene(), stock=new THREE.MeshStandardMaterial();
    buildLoftWorld(scene,()=>{},{wood:stock,steel:stock,concrete:stock});
    try {
      scene.updateMatrixWorld(true);
      const node=(name:string)=>scene.getObjectByName(name)!;
      const position=(o:THREE.Object3D)=>o.getWorldPosition(new THREE.Vector3());
      const contacts=node('Floor contact shadows') as THREE.InstancedMesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>;
      const supports=['Bolted bench leg','Steel foot','Cot foot','Stool foot'].flatMap(name=>scene.getObjectsByProperty('name',name));
      expect(contacts.count).toBe(24); expect(contacts.count).toBe(supports.length);
      const centres=Array.from({length:contacts.count},(_,i)=>{
        const m=new THREE.Matrix4(); contacts.getMatrixAt(i,m);
        return contacts.localToWorld(new THREE.Vector3().setFromMatrixPosition(m));
      });
      for (const part of supports) {
        const foot=position(part);
        expect(centres.some(p=>Math.hypot(p.x-foot.x,p.z-foot.z)<.002 && Math.abs(p.y-LOFT_FLOOR_Y)<.004)).toBe(true);
      }
      const ao=contacts.material.alphaMap!.image as HTMLCanvasElement;
      const mask=ao.getContext('2d')!.getImageData(0,0,64,64).data;
      const shade=(x:number)=>mask[(32*64+x)*4+1];
      expect(shade(32)).toBeGreaterThan(shade(48)); expect(shade(48)).toBeGreaterThan(shade(62));

      const desk=node('Surveillance writing desk'), lamp=node('Reading lamp') as THREE.SpotLight;
      const deskTop=new THREE.Box3().setFromObject(desk).max.y;
      expect(lamp).toBeInstanceOf(THREE.SpotLight); expect(position(node('Cast lamp foot')).y).toBeCloseTo(deskTop+.015);
      const socket=position(lamp), axis=position(lamp.target).sub(socket).normalize();
      const reflector=socket.clone().sub(position(node('Lamp reflector'))).normalize();
      expect(reflector.dot(axis)).toBeCloseTo(1);
      for (const name of ['DOC-LOFT-LOG','Biscuit tin of confiscated phones']) {
        const to=position(node(name)).sub(socket);
        expect(to.length()).toBeLessThan(lamp.distance); expect(axis.dot(to.normalize())).toBeGreaterThan(Math.cos(lamp.angle));
      }
      for (const name of ['Dented enamel mug','Overflowing tin ashtray']) expect(position(node(name)).y).toBeCloseTo(deskTop);
      expect(node('Folding canvas stool').rotation.y).toBeGreaterThan(.1);
      const cable=new THREE.Box3().setFromObject(node('Coiled floor coax'),true);
      expect(cable.max.z-cable.min.z).toBeGreaterThan(1); expect(cable.min.y).toBeCloseTo(LOFT_FLOOR_Y,2);

      const eye=new THREE.Vector3(LOFT_STEP_OFF,LOFT_FLOOR_Y+1.57,W.loft_landing.position[2]);
      const scenery:THREE.Mesh[]=[];
      scene.traverse(o=>{if(o instanceof THREE.Mesh && o.material.visible) scenery.push(o);});
      const screens=scene.getObjectsByProperty('name','Curved phosphor glass');
      expect(screens).toHaveLength(3);
      for(const screen of screens) {
        const toward=eye.clone().sub(position(screen)).normalize();
        expect(screen.getWorldDirection(new THREE.Vector3()).dot(toward)).toBeGreaterThan(.9);
        expect(new THREE.Raycaster(eye,toward.negate()).intersectObjects(scenery,false)[0].object).toBe(screen);
      }
      for (const name of ['Railing stanchion','Hatch guardrail','Hatch end rail']) {
        for(const part of scene.getObjectsByProperty('name',name))
          expect(new THREE.Box3().setFromObject(part).max.x).toBeLessThan(eye.x-.47);
      }
    } finally {disposeMeshResources(scene); stock.dispose();}
  });
});
