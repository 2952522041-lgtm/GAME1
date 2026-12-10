import * as THREE from 'three';
import type { DocumentSpec, TapeSpec } from '../types';
import { createBrushedMetalPBR, createDocumentTexture, createPaperPBR, createUvOverlayTexture, disposeMeshResources } from './textures';

type Evidence = DocumentSpec | TapeSpec;
type Side = 'front' | 'back';
export interface EvidenceModel {
  object: THREE.Group;
  width: number;
  height: number;
  thickness: number;
  ink: Partial<Record<Side, THREE.MeshStandardMaterial>>;
}

function solid(parent:THREE.Object3D, geometry:THREE.BufferGeometry, material:THREE.Material | THREE.Material[], x=0,y=0,z=0) {
  const mesh=new THREE.Mesh(geometry,material);
  mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);
  return mesh;
}
function roundedPath(path:THREE.Path | THREE.Shape,x:number,y:number,w:number,h:number,r:number) {
  path.moveTo(x+r,y);path.lineTo(x+w-r,y);path.quadraticCurveTo(x+w,y,x+w,y+r);
  path.lineTo(x+w,y+h-r);path.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  path.lineTo(x+r,y+h);path.quadraticCurveTo(x,y+h,x,y+h-r);
  path.lineTo(x,y+r);path.quadraticCurveTo(x,y,x+r,y);path.closePath();
}
function plastic(color:number) {
  const m=createBrushedMetalPBR(color);m.metalness=.06;m.roughness=1;m.bumpScale=.00015;return m;
}
function cassette(tape:TapeSpec):EvidenceModel {
  const object=new THREE.Group(), w=.103,h=.065,d=.012;
  const shell=plastic(0x57574f), axle=plastic(0xd7ceab), ferrite=plastic(0x52352a),metal=createBrushedMetalPBR(0xbcb6a2);
  const shape=new THREE.Shape();roundedPath(shape,-w/2,-h/2,w,h,.0034);
  const port=new THREE.Path();roundedPath(port,-.032,-.010,.064,.020,.006);shape.holes.push(port);
  const geometry=new THREE.ExtrudeGeometry(shape,{depth:d-.0014,bevelEnabled:true,bevelSize:.0007,bevelThickness:.0007,bevelSegments:2,curveSegments:8});
  geometry.translate(0,0,-d/2+.0007);solid(object,geometry,shell);
  const wheel=(inner:number,outer:number,depth:number,mat:THREE.Material,x:number,z:number)=>{
    const shape=new THREE.Shape();shape.absarc(0,0,outer,0,Math.PI*2,false);
    const hole=new THREE.Path();hole.absarc(0,0,inner,0,Math.PI*2,true);shape.holes.push(hole);
    const g=new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:20});solid(object,g,mat,x,0,z);
  };
  for(const [x,r] of [[-.021,.0117],[.021,.0096]]) {
    wheel(.006,r,.0065,ferrite,x,-.00325);
    wheel(.0039,.0074,.0085,axle,x,-.00425);
    for(let i=0;i<6;i++){
      const a=i*Math.PI/3,geo=new THREE.BoxGeometry(.0016,.002,.0076);
      solid(object,geo,axle,x+Math.cos(a)*.00395,Math.sin(a)*.00395).rotation.z=a;
    }
  }
  const lid=solid(object,new THREE.BoxGeometry(.015,.013,.001),plastic(0x686654));lid.position.z=-.004;
  for(const side of [1,-1]){
    const face=new THREE.Group();face.rotation.y=side===1?0:Math.PI;object.add(face);
    const c=document.createElement('canvas');c.width=768;c.height=158;const g=c.getContext('2d')!;
    g.fillStyle='#c6bda2';g.fillRect(0,0,768,158);g.fillStyle=side===1?'#89513b':'#46615a';g.fillRect(0,116,768,12);
    g.fillStyle='#2e352e';g.font='bold 47px monospace';g.fillText(tape.id+'   /   '+(side===1?'A':'B'),21,55);
    g.font='28px sans-serif';g.fillText(tape.label,21,99,727);
    const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=4;
    const label=createPaperPBR();label.map!.dispose();label.map=tex;
    solid(face,new THREE.BoxGeometry(.089,.016,.00028),label,0,.0208,d/2);
    // The raised trapezoidal head guard, screw slots and tape guides cast their own shadows.
    const guard=new THREE.Shape();guard.moveTo(-.034,-.031);guard.lineTo(.034,-.031);guard.lineTo(.029,-.017);guard.lineTo(-.029,-.017);guard.closePath();
    solid(face,new THREE.ExtrudeGeometry(guard,{depth:.0009,bevelEnabled:false}),shell,0,0,d/2);
    for(const x of [-.045,.045])for(const y of [-.026,.026]){
      const screw=solid(face,new THREE.CylinderGeometry(.00175,.00175,.0007,10),metal,x,y,d/2+.0003);
      screw.rotation.x=Math.PI/2;
      solid(face,new THREE.BoxGeometry(.0024,.00038,.00015),ferrite,x,y,d/2+.00072).rotation.z=.55;
    }
    for(const x of [-.023,.023]) {
      const guide=solid(face,new THREE.TorusGeometry(.0022,.00055,6,12),axle,x,-.025,d/2+.001);guide.rotation.z=.1;
    }
  }
  object.name=tape.id;return {object,width:w,height:h,thickness:d+.003,ink:{}};
}

export function buildEvidenceModel(spec:Evidence):EvidenceModel {
  if(!('frontText' in spec))return cassette(spec);
  const object=new THREE.Group(),{kind}=spec;
  const [w,h,d]=kind==='badge'?[.092,.058,.0015]:kind==='metal_plate'?[.245,.169,.005]:
    kind==='blueprint'||kind==='strip_chart'?[.32,.224,.0012]:[.218,.292,spec.id==='DOC-01'?.012:.00135];
  const metal=kind==='metal_plate',paper=!metal&&kind!=='badge';
  const edge=metal?createBrushedMetalPBR(0xb8a276):paper?createPaperPBR():plastic(0xc8cbb7);
  edge.bumpScale=metal?.0003:.00015;
  const faces:THREE.Material[]=[edge,edge,edge,edge];
  const ink:EvidenceModel['ink']={};
  for(const side of ['front','back'] as const) {
    const f=edge.clone(), options={id:spec.id,kind,side,title:spec.title,subtitle:spec.subtitle};
    f.map=createDocumentTexture(side==='front'?spec.frontText:spec.backText,options);
    if(metal)f.metalness=.62;
    const lines=side==='front'?spec.uvFrontText:spec.uvBackText;
    if(lines?.length) {
      f.emissiveMap=createUvOverlayTexture(lines,options);f.emissive.set(0xffffff);f.emissiveIntensity=0;ink[side]=f;
    }
    faces.push(f);
  }
  const geometry=new THREE.BoxGeometry(w,h,d,32,28,1),p=geometry.attributes.position;
  for(let i=0;i<p.count;i++) {
    let x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    if(paper){
      const u=x/w+.5,v=y/h+.5;
      z+=.0012*Math.sin(u*3.8+.24)*Math.sin(v*3.2)+.0062*(u*v)**5+.002*((1-u)*(1-v))**4;
    }else{
      const r=kind==='badge'?.0038:.0026, dx=Math.max(0,Math.abs(x)-w/2+r),dy=Math.max(0,Math.abs(y)-h/2+r);
      const l=Math.hypot(dx,dy);
      if(l>r){x-=Math.sign(x)*dx*(1-r/l);y-=Math.sign(y)*dy*(1-r/l);}
    }
    p.setXYZ(i,x,y,z);
  }
  geometry.computeVertexNormals();solid(object,geometry,faces);
  if(spec.id==='DOC-01'){
    const binding=plastic(0x4c5047);
    solid(object,new THREE.BoxGeometry(.014,h+.003,d+.0014),binding,-w/2+.003);
    solid(object,new THREE.BoxGeometry(w+.004,h+.004,.0015),binding,0,0,-d*.56);
    // Expose the reverse sheet on the outside of the binder cover.
    solid(object,new THREE.PlaneGeometry(w-.005,h-.004),faces[5],.001,0,-d*.56-.00086).rotation.y=Math.PI;
  }
  if(metal){
    for(const x of [-w*.46,w*.46])for(const y of [-h*.44,h*.44]){
      const pin=solid(object,new THREE.CylinderGeometry(.00175,.0021,.0012,10),edge,x,y,d/2);pin.rotation.x=Math.PI/2;
    }
  }
  object.name=spec.id;return {object,width:w,height:h,thickness:d,ink};
}

export class InspectViewer {
  readonly renderer:THREE.WebGLRenderer;
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(33,1,.005,4);
  onUvRevealed?: (side:Side)=>void;
  private readonly pivot=new THREE.Group();
  private readonly key=new THREE.SpotLight(0xffebcb,1.5,.95,Math.PI/5,.72,2);
  private readonly rim=new THREE.DirectionalLight(0xc1d4df,1.15);
  private readonly fill=new THREE.HemisphereLight(0xe1e3cf,0x454035,1.25);
  private model?:EvidenceModel;
  private yaw=0;private pitch=0;private goalYaw=0;private goalPitch=0;
  private zoom=1;private smoothZoom=1;private fit=.6;
  private finger:number|null=null;private lastX=0;private lastY=0;
  private uv=false;private glow=0;private revealed=new Set<Side>();
  private running=false;private frame=0;private last=0;
  private readonly abort=new AbortController();
  private readonly observer:ResizeObserver;
  private readonly priorTouch:string;
  private readonly warm=new THREE.Color(0xffecd3);private readonly violet=new THREE.Color(0x8252ff);
  private readonly viewNormal=new THREE.Vector3();

  constructor(readonly canvas:HTMLCanvasElement,onUvRevealed?:(side:Side)=>void) {
    this.onUvRevealed=onUvRevealed;
    this.renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'low-power'});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.renderer.toneMapping=THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x0e1414,1);
    this.camera.position.z=.6;this.scene.add(this.pivot,this.key,this.key.target,this.rim,this.fill);
    this.key.position.set(-.185,.21,.32);this.key.castShadow=true;this.key.shadow.mapSize.set(512,512);
    this.key.shadow.camera.near=.025;this.key.shadow.camera.far=1;this.key.shadow.bias=-.00015;
    this.rim.position.set(.4,.25,-.32);
    this.priorTouch=canvas.style.touchAction;canvas.style.touchAction='none';
    const opts={signal:this.abort.signal};
    canvas.addEventListener('pointerdown',this.down,opts);canvas.addEventListener('pointermove',this.move,opts);
    canvas.addEventListener('pointerup',this.up,opts);canvas.addEventListener('pointercancel',this.up,opts);
    canvas.addEventListener('lostpointercapture',this.up,opts);canvas.addEventListener('wheel',this.wheel,{...opts,passive:false});
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(canvas);this.resize();
  }
  setItem(spec:Evidence) {
    if(this.model){this.pivot.remove(this.model.object);disposeMeshResources(this.model.object);}
    this.model=buildEvidenceModel(spec);this.pivot.add(this.model.object);this.revealed.clear();
    this.goalPitch=this.pitch=-.035;this.goalYaw=this.yaw=-.055;
    this.pivot.rotation.set(this.pitch,this.yaw,0,'YXZ');
    this.uv=false;this.glow=0;this.zoom=this.smoothZoom=1;this.resize();
  }
  setUvMode(enabled:boolean){this.uv=enabled;}
  flip(side?:Side) {
    if(!side){this.goalYaw+=Math.PI;this.goalPitch=0;return;}
    const angle=side==='back'?Math.PI:0;
    this.goalYaw+=Math.atan2(Math.sin(angle-this.goalYaw),Math.cos(angle-this.goalYaw));this.goalPitch=0;
  }
  flipToBack(){this.flip('back');}
  resize() {
    const w=Math.max(1,this.canvas.clientWidth||this.canvas.getBoundingClientRect().width||1);
    const h=Math.max(1,this.canvas.clientHeight||this.canvas.getBoundingClientRect().height||1);
    this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
    if(this.model)this.fit=Math.max(this.model.height,this.model.width/this.camera.aspect)*.65/Math.tan(THREE.MathUtils.degToRad(this.camera.fov*.5));
  }
  private down=(e:PointerEvent)=>{
    if(e.button!==0||this.finger!==null)return;
    this.finger=e.pointerId;this.lastX=e.clientX;this.lastY=e.clientY;this.canvas.setPointerCapture(e.pointerId);
  };
  private move=(e:PointerEvent)=>{
    if(e.pointerId!==this.finger)return;
    this.goalYaw+=(e.clientX-this.lastX)*.012;this.goalPitch+=(e.clientY-this.lastY)*.012;
    this.lastX=e.clientX;this.lastY=e.clientY;
  };
  private up=(e:PointerEvent)=>{if(e.pointerId===this.finger)this.finger=null;};
  private wheel=(e:WheelEvent)=>{e.preventDefault();this.zoom=THREE.MathUtils.clamp(this.zoom*Math.exp(.0015*e.deltaY),.46,1.8);};
  start(spec?:Evidence) {
    if(spec)this.setItem(spec);
    if(this.running)return;this.running=true;this.resize();this.last=performance.now();this.tick(this.last);
  }
  private tick=(now:number)=>{
    if(!this.running)return;
    const dt=Math.min(.1,(now-this.last)/1000),ease=1-Math.exp(-dt*13);this.last=now;
    this.yaw+=(this.goalYaw-this.yaw)*ease;this.pitch+=(this.goalPitch-this.pitch)*ease;
    this.smoothZoom+=(this.zoom-this.smoothZoom)*ease;
    this.pivot.rotation.set(this.pitch,this.yaw,0,'YXZ');this.camera.position.z=this.fit*this.smoothZoom;
    this.glow+=((this.uv?1:0)-this.glow)*(1-Math.exp(-dt*8));
    this.key.color.copy(this.warm).lerp(this.violet,this.glow);
    this.key.intensity=1.18-this.glow*.68;this.fill.intensity=1.16-this.glow*.97;this.rim.intensity=.95-this.glow*.7;
    this.viewNormal.set(0,0,1).applyQuaternion(this.pivot.quaternion);
    if(this.model)for(const side of ['front','back'] as const){
      const mat=this.model.ink[side];if(!mat)continue;
      const facing=(side==='front'?1:-1)*this.viewNormal.z;
      mat.emissiveIntensity=this.glow*2.3*THREE.MathUtils.smoothstep(facing,0,.6);
      if(this.uv&&this.glow>.35&&facing>.52&&!this.revealed.has(side)){
        this.revealed.add(side);this.onUvRevealed?.(side);
      }
    }
    this.renderer.render(this.scene,this.camera);
    if(this.running)this.frame=requestAnimationFrame(this.tick);
  };
  stop(){this.running=false;cancelAnimationFrame(this.frame);this.finger=null;}
  dispose(){
    this.stop();this.observer.disconnect();this.abort.abort();this.canvas.style.touchAction=this.priorTouch;
    this.key.shadow.dispose();disposeMeshResources(this.scene);this.renderer.dispose();this.scene.clear();
  }
}
