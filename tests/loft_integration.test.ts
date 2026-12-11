import * as THREE from 'three';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloorFpsController, GameApp } from '../src/game/GameApp';
import { SoundEngine } from '../src/audio/soundEngine';
import { EXPANSION_DOCUMENTS, EXPANSION_ROOM_BOUNDS, EXPANSION_TAPES, EXPANSION_WAYPOINTS as W } from '../src/data/expansionData';
import { LOFT_CLIMB_SECONDS } from '../src/graphics/act5Choreography';
import { LOFT_STEP_OFF } from '../src/graphics/loftWorldBuilder';
import { InspectViewer, type ExpansionInspectId } from '../src/graphics/inspectViewer';
import { buildBunkerWorld, type BunkerWorld } from '../src/graphics/worldBuilder';
import { createInitialLoftState, getLoftDialogueContext, type LoftState } from '../src/systems/loftEngine';
import { createInitialAct5State } from '../src/systems/act5Engine';
import { loadGameState, restoreExpansion, SAVE_KEY, saveGameState } from '../src/systems/saveSystem';
import { createInitialGameState, discoverDocument } from '../src/systems/storyEngine';
import type { GameState } from '../src/types';
import { OverlayManager, type OverlayCallbacks } from '../src/ui/overlays';
import { ViewNode } from './helpers/viewNode';

// Node exercises the real scene graph, hit tests, FPS input and inspect animation. Only the GL device is stubbed.
vi.mock('three', async original => {
  const three=await original<typeof import('three')>();
  return {...three,WebGLRenderer:class {
    shadowMap={}; render=vi.fn(); setPixelRatio() {} getPixelRatio() { return 1; }
    domElement=canvas(); setAnimationLoop() {}
    setClearColor() {} setSize() {} dispose() {} forceContextLoss() {}
  },PMREMGenerator:class {
    fromScene() { return new three.WebGLRenderTarget(8,8); } dispose() {}
  }};
});
const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(68,1.5,.06,65);
class PanelNode extends ViewNode {
  override set innerHTML(markup: string) {
    super.innerHTML=markup;
    if (markup.includes('class="js-case-count"')) {
      const span=new ViewNode('span'); span.className='js-case-count'; this.append(span);
    }
  }
  replaceChildren(...children: ViewNode[]) { this.children=children; }
  appendChild(child: ViewNode) { this.append(child); return child; }
  remove() {}
}
class PanelCanvas extends PanelNode {}
const doc=Object.assign(new EventTarget(),{defaultView:new EventTarget(),
  createElement:(tag:string)=>tag==='canvas'?canvas():new PanelNode(tag),
  createElementNS:(_ns:string,tag:string)=>new PanelNode(tag)});
const store=new Map<string,string>();
let world: BunkerWorld, player: FloorFpsController;
function canvas(): HTMLCanvasElement {
  const node=Object.assign(new PanelCanvas('canvas'),{width:300,height:150,clientWidth:600,clientHeight:400,ownerDocument:doc,
    getContext:()=>ink});
  const pixels=(width:number,height:number)=>({width,height,data:new Uint8ClampedArray(width*height*4)});
  const gradient={addColorStop() {}};
  const ink: Record<string,unknown>=new Proxy({canvas:node,createImageData:pixels,
    getImageData:(_x:number,_y:number,w:number,h:number)=>pixels(w,h),createLinearGradient:()=>gradient,createRadialGradient:()=>gradient,
    measureText:(s:string)=>({width:s.length*8})} as Record<string,unknown>,{get:(target,key:string)=>target[key] ?? (()=>{})});
  return node as unknown as HTMLCanvasElement;
}
function actFour(): GameState {
  const s=createInitialGameState();
  s.act=4; s.started=true; s.horror.act3Triggered=s.horror.act3Survived=true;
  s.currentRoom='COR-02'; s.playerPos=[5.85,1.65,-.71]; s.expansion=restoreExpansion();
  return s;
}
beforeAll(()=>{
  vi.stubGlobal('document',doc);
  vi.stubGlobal('window',Object.assign(new EventTarget(),{innerWidth:800,innerHeight:600,devicePixelRatio:1,clearTimeout,setTimeout,location:{search:'?qa=1'}}));
  vi.stubGlobal('HTMLCanvasElement',PanelCanvas);
  vi.stubGlobal('localStorage',{getItem:(k:string)=>store.get(k) ?? null,setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k)});
  vi.stubGlobal('Path2D',class { moveTo() {} lineTo() {} closePath() {} });
  vi.stubGlobal('ResizeObserver',class {observe() {} disconnect() {}});
  vi.stubGlobal('cancelAnimationFrame',()=>{});
  world=buildBunkerWorld(scene);
  player=new FloorFpsController(camera,canvas(),scene,world.colliders);
});
beforeEach(()=>{
  store.clear();
  player.setEnabled(true); player.setViewmodelVisible(true);
  player.setFloorY(0); player.setPose([5.85,1.65,-.71],0,0);
  world.updateLoftState(createInitialLoftState(),6,false);
});
afterAll(()=>{player?.dispose();world?.dispose();vi.unstubAllGlobals();});

describe('north loft geometry and interaction',()=>{
  it('softens the handheld beam edge and preserves the range and intensity of both lamp modes',()=>{
    const emitter=scene.getObjectByName('Optical axis at lens')!;
    const beams=emitter.children.filter(part=>part instanceof THREE.SpotLight) as THREE.SpotLight[];
    const beam=beams.find(part=>part.castShadow)!, fill=beams.find(part=>!part.castShadow)!;
    const previous=player.flashlightMode;
    player.setEnabled(false);
    for(const [mode,reach,angle,peak,spill] of [['white',23,.32,56,5],['uv',15,.22,26,1.2]] as const) {
      player.setFlashlightMode(mode); player.update(0);
      expect(beam.distance).toBe(reach); expect(beam.angle).toBeCloseTo(angle);
      expect(beam.penumbra).toBeGreaterThan(.30); expect(beam.penumbra).toBeLessThan(.55);
      expect(beam.intensity).toBeCloseTo(peak); expect(fill.intensity).toBeCloseTo(spill);
    }
    player.setFlashlightMode(previous); player.update(0);
  });

  it('keeps the stool clear of every bench leg and exposes the lit bulb from the landing', () => {
    const room=scene.getObjectByName('LOFT-08 · 北阁监控夹层')!;
    room.updateWorldMatrix(true,true);
    const bounds=(part: THREE.Object3D)=>new THREE.Box3().setFromObject(part,true);
    const stool=bounds(room.getObjectByName('Folding canvas stool')!);
    const legs=room.getObjectsByProperty('name','Bolted bench leg');
    expect(legs.length).toBeGreaterThanOrEqual(4);
    for (const leg of legs) expect(stool.intersectsBox(bounds(leg))).toBe(false);
    const bulb=room.getObjectByName('Amber bulb') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    const filament=room.getObjectByName('Tungsten filament') as typeof bulb;
    for (const part of [bulb,filament]) {
      expect(part.material.emissive.getHex()).toBe(0xffcf88);
      expect(part.material.emissiveIntensity).toBeGreaterThan(0);
    }
    const [,y,z]=W.loft_landing.position;
    const eye=new THREE.Vector3(LOFT_STEP_OFF,y+1.57,z);
    const toward=bounds(filament).getCenter(new THREE.Vector3()).sub(eye);
    const ray=new THREE.Raycaster(eye,toward.clone().normalize(),0,toward.length());
    expect(ray.intersectObjects([room.getObjectByName('Pressed enamel shade')!,room.getObjectByName('Warm reflector lining')!])).toHaveLength(0);
    const hook=bounds(room.getObjectByName('Key hook on dispatch shelf')!);
    expect(hook.intersectsBox(bounds(room.getObjectByName('Dispatch key rest')!))).toBe(true);
    expect(hook.intersectsBox(bounds(room.getObjectByName('Twisted retaining wire')!))).toBe(true);
    expect(bounds(room.getObjectByName('Dispatch slip spring clip')!).intersectsBox(bounds(room.getObjectByName('Dispatch pinboard')!))).toBe(true);
  });

  it('opens the same square through the shaft and deck, with four solid floor edges and bounded lamp ranges',()=>{
    const [x,y,z]=W.loft_landing.position;
    const loft={...createInitialLoftState(),playerInLoft:true};
    world.updateLoftState(loft,2,true);
    world.updateHorrorVisuals(actFour().horror,new THREE.Vector3(x,1.65,z),new THREE.Vector3(0,1,0),'off',1,1);
    scene.updateMatrixWorld(true);
    const deck=scene.getObjectByName('LOFT-08 · 北阁监控夹层')!;
    const scenery: THREE.Mesh[]=[];
    scene.traverseVisible(o=>{ if(o instanceof THREE.Mesh && !Array.isArray(o.material) && o.material.visible) scenery.push(o); });
    const ray=new THREE.Raycaster(new THREE.Vector3(x,2.3,z),new THREE.Vector3(0,1,0),0,6);
    expect(ray.intersectObjects(scenery,false)[0].point.y).toBeCloseTo(EXPANSION_ROOM_BOUNDS['LOFT-08'].maxY);
    ray.ray.direction.set(0,-1,0);
    for(const [dx,dz] of [[.8,0],[-.62,0],[0,.8],[0,-.8]]) {
      ray.ray.origin.set(x+dx,y+.18,z+dz);
      expect(ray.intersectObject(deck).find(h=>h.object.name==='Screwed plywood sheet')?.point.y).toBeCloseTo(y);
    }
    deck.traverse(o=>{ if(o instanceof THREE.PointLight) expect(o.getWorldPosition(new THREE.Vector3()).y-o.distance).toBeGreaterThan(3.16); });
    expect(world.getRoomAt(x,z,6.75)).toBe('LOFT-08');
    expect(world.getRoomAt(x,z)).toBe('COR-02');
    expect(world.getCollidersAtElevation(1.65)).toBe(world.colliders);
    expect(world.getCollidersAtElevation(4.5)).toBe(world.loftColliders);
    expect(world.loftColliders.length).toBeGreaterThan(8);
    for(const b of world.loftColliders) {
      expect(b.minY).toBe(y); expect(b.maxX).toBeGreaterThan(b.minX); expect(b.maxZ).toBeGreaterThan(b.minZ);
      expect(world.colliders).not.toContain(b);
    }
    expect(world.colliders.every(c=>(c.maxY ?? 3.99)<4)).toBe(true);
  });

  const approaches: [string,number,number][]=[
    ['loft_hatch_up',5.85,-.25],['loft_hatch_release',6.98,-1.43],['loft_grille',6.44,-1.33],
    ['loft_hatch_down',6.84,-.71],['loft_bolt',6.96,-.31],['loft_pa_rig',10.04,-.48],
    ['DOC-ZHAO-NOTES',7.19,.05],['DOC-GU-DISPATCH',8.49,-2.16],['ITEM-GATE-KEY',9.01,-2.16],['ITEM-BLUE-TICKET',9.01,-2.16],
    ['DOC-LOFT-LOG',10.24,-1.59],['TAPE-ZHAO',10.89,-1.59],
  ];
  it.each(approaches)('can aim at and pick %s from walkable space', (id,x,z)=>{
    const target=world.interactables.find(o=>o.userData.interactable.id===id)!;
    const loft=target.userData.interactable.roomId==='LOFT-08', y=loft?6.75:1.65;
    const point=target.getWorldPosition(new THREE.Vector3());
    const dir=point.sub(new THREE.Vector3(x,y,z)).normalize();
    player.setFloorY(loft?5.18:0,loft?1.57:1.65);
    player.setPose([x,y,z],Math.atan2(-dir.x,-dir.z),Math.asin(dir.y));
    player.update(0,world.getCollidersAtElevation(y));
    expect(player.getPose().pos).toEqual([x,y,z]);
    expect(player.getTargetedInteractable(world.interactables)?.def.id).toBe(id);
  });

  it('moves the plug, blackens all three phosphors and slides the rim bolt',()=>{
    const plug=scene.getObjectByName('Detachable coax plug')!, slide=scene.getObjectByName('Sliding iron bolt')!;
    const bounce=scene.getObjectByName('CRT shelf bounce') as THREE.PointLight;
    expect(bounce.intensity).toBeGreaterThan(.1); expect(bounce.intensity).toBeLessThan(.5);
    expect(bounce.color.g).toBeGreaterThan(bounce.color.r);
    const screens: THREE.MeshStandardMaterial[]=[];
    scene.traverse(n=>{if(n instanceof THREE.Mesh && n.name==='Curved phosphor glass') screens.push(n.material);});
    expect(screens).toHaveLength(3);
    const flap=scene.getObjectByName('Hinged shaft cover')!;
    const open=flap.rotation.x, seated=plug.position.clone(), cut={...createInitialLoftState(),paSabotaged:true,boltDropped:true};
    world.updateLoftState(cut,.08);
    expect(plug.position.z).toBeGreaterThan(seated.z); expect(slide.position.x).toBeLessThan(0);
    expect(flap.rotation.x).toBeLessThan(open);
    world.updateLoftState(cut,2);
    expect(bounce.intensity).toBeLessThan(.001);
    expect(flap.rotation.x).toBeCloseTo(0);
    expect(plug.position.y).toBeLessThan(seated.y-.10);
    for(const m of screens) {expect(m.emissiveIntensity).toBeLessThan(.001); expect(m.color.r).toBeLessThan(.01);}
  });
  it('places a feathered contact pad on the boards below every stool foot and writing desk leg', () => {
    const room=scene.getObjectByName('LOFT-08 · 北阁监控夹层')!;
    const ao=room.getObjectByName('Floor contact shadows') as THREE.InstancedMesh;
    const material=ao.material as THREE.MeshBasicMaterial;
    expect(material.alphaMap).toBeTruthy(); expect(material.depthWrite).toBe(false);
    const matrix=new THREE.Matrix4(), centers:THREE.Vector3[]=[];
    for(let i=0;i<ao.count;i++) {
      ao.getMatrixAt(i,matrix); centers.push(new THREE.Vector3().setFromMatrixPosition(matrix));
    }
    const desk=new THREE.Box3().setFromObject(room.getObjectByName('Surveillance writing desk')!,true);
    const legs=room.getObjectsByProperty('name','Bolted bench leg').filter(leg=>{
      const p=leg.getWorldPosition(new THREE.Vector3());
      return p.x>=desk.min.x && p.x<=desk.max.x && p.z>=desk.min.z && p.z<=desk.max.z;
    });
    const feet=room.getObjectsByProperty('name','Stool foot');
    expect([legs.length,feet.length]).toEqual([4,4]);
    for(const foot of [...legs,...feet]) {
      const local=room.worldToLocal(foot.getWorldPosition(new THREE.Vector3()));
      expect(centers.some(p=>p.y>0 && p.y<.003 && Math.hypot(p.x-local.x,p.z-local.z)<.001)).toBe(true);
    }
  });
  it('keeps the recessed face and both hands out of all shadow passes',()=>{
    const head=scene.getObjectByName('Shen Lan behind the grille')!.getObjectByName('Bowed head')!;
    for(const part of [head,scene.getObjectByName('Right hand on the grille')!,scene.getObjectByName('Left hand under the cassette')!])
      part.traverse(n=>{if(n instanceof THREE.Mesh) expect([n.castShadow,n.receiveShadow]).toEqual([false,false]);});
  });
});

function host(state=actFour()) {
  const app: GameApp=Object.create(GameApp.prototype);
  const sound=new SoundEngine();
  const ui={current:'none',toast:vi.fn(),clearRoomCallout() {},updateHud() {},setHasSave() {},refresh() {},show() {}};
  Object.assign(app,{state,world,player,camera,scene,sound,ui,bodycam:{update() {}},renderer:{render() {}},cinematicForward:new THREE.Vector3()});
  return {app,sound,ui};
}
function panels(handlers: Partial<OverlayCallbacks>={}) {
  const root=new PanelNode(), noop=()=>{};
  const callbacks=new Proxy(handlers,{get:(o,key:keyof OverlayCallbacks)=>o[key] ?? noop});
  const ui=new OverlayManager(root as unknown as HTMLElement,callbacks as OverlayCallbacks);
  return {ui,root};
}
it('holds the walking and crouching camera over the chosen floor and restores ground-floor pose',()=>{
  player.setFloorY(5.18,1.57); player.setPose([7.4,6.75,-.8],-Math.PI/2,0);
  const key=(code:string,down:boolean)=>doc.dispatchEvent(Object.assign(new Event(down?'keydown':'keyup',{cancelable:true}),{code}));
  key('KeyW',true);
  for(let i=0;i<40;i++) player.update(.025,world.loftColliders);
  expect(player.getPose().pos[0]).toBeGreaterThan(9); expect(player.getPose().pos[1]).toBeCloseTo(6.75);
  key('KeyW',false); key('KeyC',true);
  for(let i=0;i<70;i++) player.update(.025,world.loftColliders);
  expect(player.getPose().pos[1]).toBeCloseTo(6.15,5);
  expect(camera.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(6.15,1);
  key('KeyC',false);
  for(const floor of [1.82,0]) {
    player.setFloorY(floor); player.setPose([5.85,floor+1.65,-.71],0,0);
    expect(player.update(.05,world.colliders).position.y).toBeCloseTo(floor+1.65,1);
    expect(player.getPose().pos[1]).toBeCloseTo(floor+1.65);
  }
});

it('stops sustained walking at the open shaft, furniture and outer walls',()=>{
  player.setFloorY(5.18,1.57);
  const walk=(x:number,z:number,yaw:number)=>{
    player.setPose([x,6.75,z],yaw,0);
    doc.dispatchEvent(Object.assign(new Event('keydown',{cancelable:true}),{code:'KeyW'}));
    for(let i=0;i<60;i++) player.update(.05,world.loftColliders);
    doc.dispatchEvent(Object.assign(new Event('keyup'),{code:'KeyW'}));
    return player.getPose().pos;
  };
  expect(walk(7.35,-.71,Math.PI/2)[0]).toBeCloseTo(5.85+.47+.35);
  expect(walk(9.2,-.71,-Math.PI/2)[0]).toBeCloseTo(11.6-.35);
  expect(walk(10.6,-1.3,0)[2]).toBeCloseTo(W.loft_desk.position[2]+.79/2+.35);
  expect(walk(8.7,-1.3,Math.PI)[2]).toBeCloseTo(1.6-.35);
});

it('runs both ladder handoffs, the one-shot bolt and the timed slip with pockets intact',()=>{
  const s=actFour(); s.elapsedSec=80; s.horror.blackoutRemainingSec=12;
  Object.assign(s.horror.stalker,{active:true,phase:'patrolling',patrolTimerSec:6});
  const {app,sound}=host(s);
  const foley=vi.spyOn(sound,'playLadderClimb');
  const climb=(direction:'up'|'down')=>{
    app['handleLoftFitting'](direction==='up'?'loft_hatch_up':'loft_hatch_down');
    const anim=app['loftClimb']!;
    expect(anim.direction).toBe(direction);
    const hand=scene.getObjectByName('Xu Ming | flashlight and gray jacket')!;
    expect(hand.visible).toBe(false);
    for(let i=0;i<16;i++) {
      app['renderLoftClimb'](anim,LOFT_CLIMB_SECONDS/16,i/10);
      if(i===7) {expect(camera.position.y).toBeGreaterThan(3); expect(camera.position.y).toBeLessThan(5);}
    }
    expect(app['loftClimb']).toBeNull();
    expect(hand.visible).toBe(true);
  };
  climb('up'); expect(player.getPose().pos[1]).toBeCloseTo(6.75);
  expect(app['state'].currentRoom).toBe('LOFT-08'); expect(app['loft'].loftEscapeUrgencySec).toBe(16);
  app['pickUpLoftEvidence']('ITEM-GATE-KEY');
  const inv=app['loft'].collectedLoftItems;
  expect(inv).toEqual(['ITEM-GATE-KEY','ITEM-BLUE-TICKET']);
  app['handleLoftFitting']('loft_bolt'); app['handleLoftFitting']('loft_bolt');
  expect(app['loft'].loftEscapeUrgencySec).toBe(24);
  app['advanceLoftUrgency'](24);
  expect(app['state'].currentRoom).toBe('COR-02'); expect(player.getPose().pos).toEqual([5.85,1.65,-.71]);
  expect(app['loft'].collectedLoftItems).toEqual(inv);
  expect(loadGameState()?.expansion?.loft?.lastCallout).toBe('loft_slip_out');
  // Another sweep, after this one has finished.
  app['state']={...app['state'],elapsedSec:130}; player.setEnabled(true);
  climb('up'); climb('down');
  expect(player.getPose().pos).toEqual([5.85,1.65,-.71]);
  expect(foley.mock.calls.filter(([,up])=>!up)).toHaveLength(7);
});

const propIds: ExpansionInspectId[]=['DOC-ZHAO-NOTES','DOC-GU-DISPATCH','DOC-LOFT-LOG','TAPE-ZHAO',
  'ITEM-GATE-KEY','ITEM-BLUE-TICKET','DOC-GU-STUB','ITEM-PLAYER-PHONE'];
it.each(propIds)('frames and renders the procedural inspection model for %s',id=>{
  let frame:FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame',(cb:FrameRequestCallback)=>{frame=cb;return 1;});
  const viewer=new InspectViewer(canvas());
  try {
    viewer.start(id);
    expect(viewer.scene.getObjectByName(id)).toBeDefined(); expect(viewer.renderer.render).toHaveBeenCalled();
    viewer.flipToBack();
    const now=performance.now(); for(let i=1;i<=60;i++) frame!(now+i*20);
    expect(viewer.visibleSide).toBe('back');
  } finally {viewer.dispose();}
});

it('keeps the binder sketch redacted until its back is actually illuminated, including a case-board reread downstairs',()=>{
  const state=actFour(); state.expansion!.loft!.discoveredLoftDocs=['DOC-LOFT-LOG'];
  const {app}=host(state);
  const modal=new ViewNode(), ui:OverlayManager=Object.create(OverlayManager.prototype);
  Object.assign(ui,{modalLayer:modal,inspectTarget:'DOC-LOFT-LOG',inspectUvOn:false,lastState:state,
    cb:{onInspectBack:app['handleInspectBack'].bind(app),onInspectUvReveal:app['handleInspectUvReveal'].bind(app),onInspectUvToggle() {}}});
  let frame:FrameRequestCallback, now=performance.now();
  vi.stubGlobal('requestAnimationFrame',(cb:FrameRequestCallback)=>{frame=cb;return 1;});
  const advance=()=>{for(let i=0;i<70;i++) frame!(now+=20);};
  const spec=EXPANSION_DOCUMENTS['DOC-LOFT-LOG'];
  ui['renderInspectModal'](state);
  try {
    const transcript=()=>modal.querySelector('.js-inspect-transcript').text;
    expect(transcript()).not.toContain(spec.backText[0]);
    ui['inspectViewer']!.setUvMode(true); advance();
    expect(app['loft'].logReadUnderUv).toBe(false);
    ui['inspectViewer']!.setUvMode(false); advance();
    modal.querySelectorAll('button').find(b=>b.text==='翻转背面')!.click();
    expect(transcript()).not.toContain(spec.backText[0]); advance();
    expect(transcript()).toContain(spec.backText[0]); expect(transcript()).not.toContain('6720319');
    ui['inspectViewer']!.setUvMode(true); advance();
    expect(app['loft'].logReadUnderUv).toBe(true);
    expect(transcript()).toContain('6720319');
    expect(getLoftDialogueContext(app['loft'],app['state']).evidence).toContain('CLUE-GATE-NUMBER');
  } finally {ui['inspectViewer']?.dispose();}
});

it('decodes Zhao at the archive deck and offers both evidence-gated confrontations and their board link',()=>{
  const s=discoverDocument(actFour(),'DOC-EXP-LOG');
  s.currentRoom='ARC-05'; s.zones.ZONE_DORM_ARC=true;
  Object.assign(s.expansion!.loft!,{zhaoTape:'collected',discoveredLoftDocs:['DOC-ZHAO-NOTES']});
  const {app}=host(s);
  app['handleStartTape']('TAPE-ZHAO',{speed:'slow',reverse:true});
  expect(app['loft'].zhaoTape).toBe('collected');
  app['handleUpdateTapeMode']('TAPE-ZHAO',EXPANSION_TAPES['TAPE-ZHAO'].requiredMode);
  expect(app['loft'].zhaoTape).toBe('decoded');
  expect(app['handleLinkContradiction']('DOC-ZHAO-NOTES','DOC-EXP-LOG').matched).toBe(true);
  for(const [speaker,choice,branch] of [['CHEN','van_bags','ACT4_CHEN_LOFT_BAGS'],['SHEN','zhao_voice','ACT4_SHEN_LOFT_VOICE']]) {
    app['state'].activeDialogueId='ACT4_FINAL_STANDOFF_'+speaker;
    app['handleChooseDialogue']('ask_loft'); app['handleChooseDialogue'](choice);
    expect(app['state'].activeDialogueId).toBe(branch);
    expect(loadGameState()?.activeDialogueId).toBe(branch);
  }
});

it('shows the live upstairs countdown, applies the bolt extension, and clears the HUD at the foot',()=>{
  const s=actFour(); s.currentRoom='LOFT-08';
  Object.assign(s.expansion!.loft!,{playerInLoft:true,loftEscapeUrgencySec:5.4});
  const {app}=host(s), {ui,root}=panels();
  try {
    ui.show('none',s);
    const strip=root.querySelector('.exp-hud');
    expect(strip.hidden).toBe(false); expect(strip.text).toContain('6 秒');
    expect(strip.classList.contains('is-danger')).toBe(true);
    app['handleLoftFitting']('loft_bolt'); app['advanceLoftUrgency'](1);
    ui.updateHud(app['state'],null,false);
    expect(strip.text).toContain('13 秒'); expect(strip.classList.contains('is-danger')).toBe(false);
    app['advanceLoftUrgency'](20); ui.updateHud(app['state'],null,false);
    expect(strip.hidden).toBe(true); expect(root.querySelector('.hud-room').text).toContain('COR-02');
  } finally {ui.dispose();}
});

it('cuts the north return at the live console and silences the PA, preserving local cameras, recordings and grille speech',()=>{
  const s=actFour(); s.expansion!.loft!.playerInLoft=true;
  const {app,sound}=host(s), rip=vi.spyOn(sound,'playPaCoaxRip'), words:string[]=[];
  const {ui,root}=panels({onCctvFrame:(source,state,screen)=>{
    const g=screen.canvas.getContext('2d')!;
    g.fillText=(text)=>{words.push(text);};
    screen.draw(null,source,state);
  }});
  try {
    ui.show('cctv_monitor',s);
    expect(words).toContain('北阁联机监看');
    app['handleLoftFitting']('loft_pa_rig'); app['handleLoftFitting']('loft_pa_rig');
    expect(rip).toHaveBeenCalledTimes(1);
    words.length=0;
    ui.updateCctvMonitor(app['state'],.1,performance.now()/1000+1);
    const tube=root.querySelector('.cctv-bezel').children[0];
    expect(words.at(-1)).toBe('北阁信号已切断'); expect(tube.getAttribute('aria-label')).toContain('北阁信号已切断');
    ui.handleCctvKey('Digit2',true); expect(words.at(-1)).toBe('北阁信号已切断');
    words.length=0;
    root.querySelectorAll('button').find(b=>b.text.includes('ARCHIVE'))!.click();
    expect(tube.getAttribute('aria-label')).toContain('硬盘回放'); expect(words).not.toContain('北阁信号已切断');
    const voice=vi.spyOn(sound,'speakOptionalTts');
    app['state'].activeDialogueId='ACT4_FINAL_STANDOFF_CHEN'; app['maybeTriggerDialogueAudio']();
    expect(voice).not.toHaveBeenCalled();
    app['state'].expansion!.loft!.playerInLoft=false;
    const grille=world.interactables.find(o=>o.userData.interactable.id==='loft_grille')!;
    app['target']={object:grille,def:grille.userData.interactable,distance:.8};
    app['handleInteract'](); expect(app['state'].activeDialogueId).toBe('ACT4_CHEN_LOFT');
    expect(voice).toHaveBeenCalled();
  } finally {ui.dispose();}
});

it('lists recovered loft cards and their contradiction on Tab, with a working 3D reread',()=>{
  const s=discoverDocument(actFour(),'DOC-EXP-LOG');
  Object.assign(s.expansion!.loft!,{discoveredLoftDocs:['DOC-ZHAO-NOTES','DOC-LOFT-LOG'],collectedLoftItems:['ITEM-GATE-KEY','ITEM-BLUE-TICKET']});
  const open=vi.fn(), {ui,root}=panels({onOpenInspect:open});
  try {
    ui.show('case_board',s);
    const notes=root.querySelectorAll('.evidence-card').find(c=>c.text.includes(EXPANSION_DOCUMENTS['DOC-ZHAO-NOTES'].title))!;
    expect(notes.text).toContain('LOFT-08');
    notes.querySelectorAll('button').find(b=>b.text==='3D 重看')!.click();
    expect(open).toHaveBeenCalledWith('DOC-ZHAO-NOTES',true);
    expect(root.querySelectorAll('.contradiction-solved').some(c=>c.text.includes('回程车上装的是谁的东西'))).toBe(true);
    expect(root.text).not.toContain('6720319');
    expect((root.querySelector('textarea') as unknown as HTMLTextAreaElement).placeholder).toBe('记下密码、怀疑对象或话里的漏洞…');
  } finally {ui.dispose();}
});

it('opens the QA loft from the title, steps a real play frame, and inspects a prop without awarding it',()=>{
  vi.stubGlobal('requestAnimationFrame', () => 1);
  const root=new PanelNode(), app=new GameApp(root as unknown as HTMLElement);
  app.completeStartup();
  try {
    const qa=window.__SUB07_DEBUG__!;
    qa.enterLoft!();
    expect(qa.getState()).toMatchObject({started:true,act:4,currentRoom:'LOFT-08',playerPos:[6.77,6.75,-.71]});
    expect(store.has(SAVE_KEY)).toBe(false);
    qa.setLoftState!({paSabotaged:true,loftEscapeUrgencySec:6});
    const env=vi.spyOn(app['sound'],'updateEnvironment');
    app['tick'](app['lastFrameMs']+100);
    expect(qa.getState().expansion!.loft!.loftEscapeUrgencySec).toBeCloseTo(5.9);
    expect(env).toHaveBeenCalledWith(expect.objectContaining({zone:'loft'}));
    qa.openInspectExpansion!('DOC-LOFT-LOG');
    expect(root.querySelector('.inspect-canvas')).toBeDefined();
    expect(qa.getState().expansion!.loft!.discoveredLoftDocs).toEqual([]);
    qa.setLoftState!({playerInLoft:false});
    expect(qa.getState()).toMatchObject({currentRoom:'COR-02',playerPos:[5.85,1.65,-.71],expansion:{loft:{loftEscapeUrgencySec:0}}});
  } finally {app.dispose();}
});

describe('optional v2 expansion payload',()=>{
  it('restores fresh, independent loft and Act 5 states from legacy and partial slots',()=>{
    const legacy=createInitialGameState();
    store.set(SAVE_KEY,JSON.stringify(legacy));
    expect(loadGameState()).toEqual(legacy);
    const a=loadGameState({withExpansion:true})!, b=loadGameState({withExpansion:true})!;
    expect(a.expansion).toEqual({loft:createInitialLoftState(),act5:createInitialAct5State()});
    expect(a.expansion.loft.discoveredLoftDocs).not.toBe(b.expansion.loft.discoveredLoftDocs);
    expect(a.expansion.act5.vanPatrol).not.toBe(b.expansion.act5.vanPatrol);
    expect(saveGameState({...legacy,expansion:{loft:{...createInitialLoftState(),paSabotaged:true}}})).toBe(true);
    expect(loadGameState({withExpansion:true})?.expansion.act5).toEqual(createInitialAct5State());
  });
  it('round-trips both siblings and preserves the last good slot on malformed nested data',()=>{
    const s=actFour(); s.currentRoom='LOFT-08'; s.playerPos=[7.32,6.75,-.8];
    const loft: LoftState={...createInitialLoftState(),playerInLoft:true,hatchUnlocked:true,paSabotaged:true,
      discoveredLoftDocs:['DOC-LOFT-LOG'],logReadUnderUv:true,loftEscapeUrgencySec:9,boltDropped:true};
    const act5=createInitialAct5State(); act5.route='SEAL_CHEN'; act5.playerPos=W.fuel_shed.position;
    act5.vanPatrol.diversion={source:'yard_breaker',ticksLeft:17,origin:W.yard_breaker.position};
    s.expansion={loft,act5}; s.viewedDocumentBacks=['DOC-LOFT-LOG'];
    expect(saveGameState(s)).toBe(true); expect(loadGameState()).toEqual(s);
    expect(saveGameState({...s,expansion:{loft:{...loft,loftEscapeUrgencySec:NaN},act5}})).toBe(false);
    expect(loadGameState({withExpansion:true})).toEqual(s);
  });
});
