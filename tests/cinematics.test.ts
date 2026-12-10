import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { CctvScreen } from '../src/graphics/cctvScreen';
import { CCTV_CHANNELS, CCTV_INPUTS, CCTV_WIDTH, CCTV_HEIGHT, getCctvArchiveClip } from '../src/systems/cctv';
import { ENDING_SECONDS, EXIT_STAIRS, crossedEndingCues, fallSightline, sampleEnding, sampleShenViewport,
  stairHeight, type CameraPose, type CinematicEnding, type ShenViewportState } from '../src/graphics/endingChoreography';
import { buildBunkerWorld, type BunkerWorld } from '../src/graphics/worldBuilder';
import { createInitialGameState } from '../src/systems/storyEngine';

const gate: CameraPose = { x: 17.86, y: 1.63, z: .31, yaw: -1.37, pitch: -.11, roll: .024 };
const doorway: CameraPose = { x: 7.78, y: 1.06, z: -2.64, yaw: 2.68, pitch: .32, roll: -.02 };
const endings = Object.keys(ENDING_SECONDS) as CinematicEnding[];
const escapes = ['true_dawn_escape', 'secret_seal_both'] as const;
const at = (ending: CinematicEnding, seconds: number, origin = gate) =>
  sampleEnding(ending, seconds / ENDING_SECONDS[ending], origin);

describe('the final seconds of CAM-04', () => {
  it.each(endings)('%s starts at the player and has a finite, bounded pose throughout every phase', ending => {
    const origin = ending === 'bad_killed_underground' ? doorway : gate;
    expect(at(ending, 0, origin).camera).toEqual(origin);
    expect(ENDING_SECONDS[ending]).toBeGreaterThanOrEqual(5.5);
    expect(ENDING_SECONDS[ending]).toBeLessThanOrEqual(8);
    for (let step = 0; step <= 120; step++) {
      const frame = sampleEnding(ending, step / 120, origin);
      expect(Object.values(frame.camera).every(Number.isFinite)).toBe(true);
      expect(frame.camera.y).toBeGreaterThanOrEqual(.139);
      expect(frame.camera.y).toBeLessThan(3.47);
      for (const v of [frame.door, frame.shutter, frame.rain, frame.mist, frame.bloom, frame.powerDown, frame.cut]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      if (frame.chen) expect(Object.values(frame.chen).every(Number.isFinite)).toBe(true);
    }
    expect(sampleEnding(ending, -1, origin)).toEqual(sampleEnding(ending, 0, origin));
    expect(sampleEnding(ending, 2, origin)).toEqual(sampleEnding(ending, 1, origin));
    expect(sampleEnding(ending, NaN, origin)).toEqual(sampleEnding(ending, 0, origin));
  });

  it.each(escapes)('%s opens the gate before climbing and follows the height of the wet concrete', ending => {
    const start = at(ending, 0), opening = at(ending, 1.25), outside = at(ending, 4.4), top = at(ending, 6);
    expect([start.door, start.rain]).toEqual([0, 0]);
    expect(opening.door).toBeGreaterThan(0);
    expect(opening.door).toBeLessThan(1);
    expect(opening.rain).toBeLessThan(outside.rain);
    expect(outside.door).toBe(1);
    expect(outside.camera.x).toBeGreaterThan(EXIT_STAIRS.foot);
    expect(outside.camera.y - stairHeight(outside.camera.x)).toBeCloseTo(1.58, 1);
    expect(top.camera.x).toBeGreaterThan(24.45);
    expect(top.camera.y).toBeCloseTo(1.58 + EXIT_STAIRS.count * EXIT_STAIRS.riser);
    expect(top.chen).toBeNull();
    // An oblique crank from either side must still enter the actual jamb opening.
    for (const z of [-1.76, 1.76]) {
      for (let i = 0; i <= 100; i++) {
        const f = sampleEnding(ending, i / 100, { ...gate, x: 18.60, z });
        if (Math.abs(f.camera.x - 19.06) < .12) expect(Math.abs(f.camera.z)).toBeLessThan(1.05);
      }
    }
  });

  it('Shen crosses ahead only between the opening and the exposure adjustment', () => {
    const ending = 'true_dawn_escape';
    expect(at(ending, 2.55).shenRun).toBeNull();
    expect(at(ending, 2.64).shenRun).toBeLessThan(.03);
    expect(at(ending, 3.9).shenRun).toBeCloseTo(.5);
    expect(at(ending, 5.18).shenRun).toBeGreaterThan(.98);
    expect(at(ending, 5.21).shenRun).toBeNull();
    expect(at(ending, 4.95).bloom).toBe(0);
    expect(at(ending, 7).bloom).toBeGreaterThan(.9);
    expect(at(ending, 7).rain).toBe(1);
  });

  it('the solitary escape looks back down the stairs once and shuts down the recorder in the rain', () => {
    const ending = 'secret_seal_both';
    expect(at(ending, .8).alarm).toBe(1);
    expect(-Math.sin(at(ending, 2).camera.yaw)).toBeGreaterThan(.97);
    expect(-Math.sin(at(ending, 3.7).camera.yaw)).toBeLessThan(-.95);
    expect(-Math.sin(at(ending, 5).camera.yaw)).toBeGreaterThan(.97);
    for (const sec of [0, 2, 3.7, 5, 7.5]) expect(at(ending, sec).shenRun).toBeNull();
    expect(at(ending, 5.19).powerDown).toBe(0);
    expect(at(ending, 6.44).powerDown).toBeGreaterThan(.5);
    expect(at(ending, 7.5)).toMatchObject({ rain: 0, powerDown: 1, door: 1, alarm: 0 });
  });

  it('the inner shutter clears the camera before seating and leaves Chen on the far side', () => {
    const ending = 'bad_freed_killer';
    expect(at(ending, 1.42)).toMatchObject({ shutter: 0, mist: 0, chen: null });
    expect(at(ending, 1.60).camera.x).toBeGreaterThan(18.80);
    expect(at(ending, 1.8)).toMatchObject({ door: .22, shutter: 1, rain: 0 });
    const lens = at(ending, 3.8);
    expect(lens.chen!.x).toBeLessThan(18.76);
    expect(-Math.sin(lens.camera.yaw)).toBeLessThan(-.99);
    expect(at(ending, 2.2).chen!.z).toBeLessThan(lens.chen!.z);
    expect(at(ending, 1.87).mist).toBeLessThan(lens.mist);
    expect(lens.mist).toBeLessThan(at(ending, 5.8).mist);
    expect(at(ending, 7)).toMatchObject({ door: .22, shutter: 1, mist: 1, hypoxia: 1, shenRun: null });
    expect(at(ending, 7).camera.y).toBeLessThan(.64);
    expect(at(ending, 7).camera.pitch).toBeLessThan(-1);
  });

  it('drops where the grab happened, bounces, and waits for the gloved hand to level the lens', () => {
    const death = (sec: number) => at('bad_killed_underground', sec, doorway);
    expect(death(.41).camera.roll).toBeGreaterThan(1.8);
    expect(death(.70).camera.y).toBeCloseTo(.14);
    expect(death(.78).camera.y).toBeGreaterThan(.20);
    for (const sec of [1.4, 2, 4.18]) {
      const { camera, chen } = death(sec);
      expect(camera.y).toBeCloseTo(.14);
      expect(camera.roll).toBeCloseTo(.38);
      expect(Math.hypot(camera.x - doorway.x, camera.z - doorway.z)).toBeLessThan(.1);
      const dx = chen!.x - camera.x, dz = chen!.z - camera.z;
      expect((-Math.sin(camera.yaw) * dx - Math.cos(camera.yaw) * dz) / Math.hypot(dx, dz)).toBeCloseTo(1);
    }
    expect(death(2).chen!.crouch).toBe(0);
    expect(death(4.22).chen!.crouch).toBe(1);
    expect(death(4.18).chen!.reach).toBe(0);
    expect(death(5.07).camera.roll).toBeGreaterThan(0);
    expect(death(5.07).camera.roll).toBeLessThan(.38);
    expect(death(5.65).tear).toBeGreaterThan(.85);
    expect(death(6)).toMatchObject({ camera: { roll: 0 }, chen: { reach: 1 }, cut: 1, door: 0, rain: 0 });
  });

  it('chooses a floor sightline away from a wall and honours a cleared obstacle', () => {
    const actor = { x: 9, y: 0, z: doorway.z };
    const wall = { minX: 8.25, maxX: 8.48, minZ: -8, maxZ: 2, active: true };
    const toward = fallSightline(doorway, actor, []);
    expect(-Math.sin(toward)).toBeCloseTo(1);
    expect(-Math.sin(fallSightline(doorway, actor, [wall]))).toBeLessThan(.12);
    expect(fallSightline(doorway, actor, [{ ...wall, active: false }])).toBe(toward);
  });

  it.each(endings)('%s cues fire once across irregular frame boundaries, including time zero', ending => {
    const marks = [-.001, 0, .07, 1.8, 1.8, 3.31, 5.23, 6.04, 7.5];
    const fragmented = marks.slice(1).flatMap((t, i) => crossedEndingCues(ending, marks[i], t));
    expect(fragmented).toEqual(crossedEndingCues(ending, -.001, 7.5));
    expect(crossedEndingCues(ending, 1.8, 1.8)).toEqual([]);
    const signature = { true_dawn_escape: ['hydraulics','step'], secret_seal_both: ['duct','loft','stop'],
      bad_freed_killer: ['slam','hiss','heart','phone'], bad_killed_underground: ['drop','boot','stop'] };
    expect(fragmented).toEqual(expect.arrayContaining(signature[ending]));
  });

  it.each(endings)('clears all staging after %s and can start the same shot again', ending => {
    const origin = Object.freeze({ ...gate }), start = sampleEnding(ending, 0, origin);
    sampleEnding(ending, 1, origin);
    const reset=sampleEnding('none',1,origin);
    expect(reset).toEqual({ ending:'none', seconds:0, camera:gate, door:0, shutter:0, rain:0, mist:0,
      alarm:0, shenRun:null, chen:null, bloom:0, hypoxia:0, tear:0, powerDown:0, cut:0 });
    expect(sampleEnding(ending,0,origin)).toEqual(start);
    expect(reset.camera).not.toBe(origin);
  });
});

const idle: ShenViewportState = { activeDialogueId: null, bulkheadChoice: 'none', shenTrust: 0 };
const visitor = { x: 14.83, y: 1.61, z: -5.79 };
const react = (state: Partial<ShenViewportState>, age = 1) => sampleShenViewport({ ...idle, ...state }, visitor, age, 1.72);
describe('the DUCT-07 inspection grille', () => {
  it('breathes, approaches the rim light and tracks a visitor only on the gallery side', () => {
    const away = sampleShenViewport(idle, {x:7,y:1.58,z:0}, 0, .8), near = react({});
    expect(away).toMatchObject({ mode:'idle', near:0, yaw:0, pitch:0, cassette:0, relief:0 });
    expect(near.near).toBeGreaterThan(.95);
    expect(near.bodyZ).toBeGreaterThan(away.bodyZ);
    expect(near.breath).not.toBe(sampleShenViewport(idle,visitor,1,3).breath);
    expect(sampleShenViewport(idle,{...visitor,x:16},3,1).near).toBe(0);
    expect(react({shenTrust:80}).bodyZ).toBeGreaterThan(react({shenTrust:-80}).bodyZ);
    for (const [y,z,sign] of [[3,-4.75,1],[.4,-6.90,-1]]) {
      const gaze=sampleShenViewport(idle,{x:15.11,y,z},1,1);
      expect(gaze.yaw*sign).toBeGreaterThan(.15);
      expect(Math.abs(gaze.yaw)).toBeLessThanOrEqual(.58);
      expect(Math.abs(gaze.pitch)).toBeLessThanOrEqual(.31);
    }
  });

  it.each(['intercom_shen','ACT3_SHEN_HANDSET','ACT4_FINAL_STANDOFF_SHEN'])('%s tightens the hand and moves the head', id => {
    const speaking=react({activeDialogueId:id});
    expect(speaking.mode).toBe('speaking');
    expect(speaking.grip).toBeGreaterThan(react({}).grip);
    expect(Math.abs(speaking.nod)).toBeGreaterThan(.005);
  });

  it.each(['ACT3_SHEN_ICE','ACT4_SHEN_RECEIPT'])('%s holds still before releasing the bar and retreating', id => {
    const reaction=(t:number)=>react({activeDialogueId:id},t);
    expect(reaction(.30)).toMatchObject({mode:'confronted',breath:0,nod:0,withdraw:0,release:0});
    expect(reaction(.82).release).toBeGreaterThan(reaction(.82).withdraw);
    expect(reaction(3)).toMatchObject({withdraw:1,release:1,grip:0,cassette:0});
    expect(reaction(.3).bodyZ-reaction(3).bodyZ).toBeGreaterThan(.40);
  });

  it('slides the case through, then lowers the hand while the warm rim persists', () => {
    const sealed=(t:number)=>react({bulkheadChoice:'SEAL_CHEN',activeDialogueId:'ACT3_SHEN_ICE'},t);
    expect(sealed(0)).toMatchObject({mode:'release',cassette:0,raise:0});
    expect(sealed(1.6).raise).toBeGreaterThan(.9);
    expect(sealed(1.6).cassette).toBeGreaterThan(0);
    expect(sealed(3.8)).toMatchObject({relief:1,cassette:1,raise:0,withdraw:0,rattle:0});
  });

  it.each(['SEAL_SHEN','SEAL_BOTH'] as const)('%s presses against the bars, rattles them, then withdraws', choice => {
    const pressed=react({bulkheadChoice:choice},.75), gone=react({bulkheadChoice:choice},4);
    expect(pressed.mode).toBe('sealed');
    expect(pressed.press).toBeGreaterThan(.98);
    expect(Math.abs(pressed.rattle)).toBeGreaterThan(.001);
    expect(pressed.bodyZ).toBeLessThan(-.15);
    expect(gone).toMatchObject({withdraw:1,press:0,rattle:0,grip:0,relief:0,cassette:0});
    expect(gone.bodyZ).toBeLessThan(pressed.bodyZ-.5);
    expect(react({})).toEqual(sampleShenViewport(idle,visitor,1,1.72));
  });
});

// Exercise the production mesh hierarchy, hinges and joints without a GPU.
// Canvas drawing is the only stand-in. Three computes the real mesh intersections.
describe('staging in the bunker', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(68,16/9,.06,65);
  const state = createInitialGameState();
  let world:BunkerWorld;
  const named = (n:string) => scene.getObjectByName(n)!;

  beforeAll(() => {
    const nothing = () => {}, path = new Proxy({}, {get:()=>nothing});
    const pixels = (width:number,height:number) => ({width,height,data:new Uint8ClampedArray(width*height*4)});
    vi.stubGlobal('Path2D',class { constructor() { return path; } });
    vi.stubGlobal('document',{createElement:()=>{
      const canvas = {width:300,height:150,getContext:()=>ink};
      const methods:Record<string,unknown> = {canvas,createImageData:pixels,
        getImageData:(_x:number,_y:number,w:number,h:number)=>pixels(w,h),
        measureText:(s:string)=>({width:s.length*9}),createPattern:()=>path,
        createLinearGradient:()=>path,createRadialGradient:()=>path};
      const ink:Record<string,unknown> = new Proxy(methods,{get:(o,k:string)=>o[k]??nothing});
      return canvas;
    }});
    scene.fog=new THREE.FogExp2(0x0a0e10,.048);
    world=buildBunkerWorld(scene);
  });
  beforeEach(() => {
    world.resetTransientVisuals();
    world.setShenViewportState(idle);
  });
  afterAll(() => { world?.dispose();vi.unstubAllGlobals(); });

  function stage(ending:CinematicEnding,seconds:number,entry=gate) {
    const frame=at(ending,seconds,entry),p=frame.camera;
    camera.position.set(p.x,p.y,p.z);camera.rotation.set(p.pitch,p.yaw,p.roll,'YXZ');
    camera.updateMatrixWorld();
    world.setEndingFrame(frame);
    world.updatePowerVisuals(state.zones,false,false,1/30);
    world.updateHorrorVisuals(state.horror,camera.position,camera.getWorldDirection(new THREE.Vector3()),'off',1/30,seconds);
    scene.updateMatrixWorld(true);
  }

  it('reads the selected bunker camera target into the console in the same field and restores the renderer', () => {
    let target:THREE.WebGLRenderTarget|null=null;
    const bank=named('cctv_desk'), original=new THREE.WebGLRenderTarget(2,2);
    target=original;
    const render=vi.fn((_scene:THREE.Scene,_camera:THREE.Camera)=>{
      expect(target).toMatchObject({width:CCTV_WIDTH,height:CCTV_HEIGHT});
      expect(bank.visible).toBe(false);
    });
    const read=vi.fn((_target:THREE.WebGLRenderTarget,_x:number,_y:number,_w:number,_h:number,out:Uint8Array)=>{
      out.set([38,96,187,255]);
    });
    const renderer={xr:{enabled:false},shadowMap:{autoUpdate:true,needsUpdate:false},autoClear:true,
      getRenderTarget:()=>target,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
      setRenderTarget:(t:THREE.WebGLRenderTarget)=>{target=t;},render,readRenderTargetPixels:read};
    const screen={draw:vi.fn()};
    for(const channel of CCTV_INPUTS) {
      const source={mode:'live' as const,channel,pan:.16};
      const mount=named(CCTV_CHANNELS[channel].code), neutral=mount.rotation.y;
      world.renderCctvConsoleFrame(renderer as unknown as THREE.WebGLRenderer,source,state,screen as unknown as CctvScreen);
      expect(render.mock.lastCall).toEqual([scene,mount]); expect(mount.rotation.y).toBeCloseTo(neutral-.16);
      expect(read.mock.lastCall!.slice(1,5)).toEqual([0,0,CCTV_WIDTH,CCTV_HEIGHT]);
      const [field,selected]=screen.draw.mock.lastCall!;
      expect([...field.slice(0,4)]).toEqual([38,96,187,255]); expect(selected).toEqual(source);
      expect(target).toBe(original); expect(bank.visible).toBe(true);
    }
    const play={mode:'archive' as const,clip:getCctvArchiveClip(3,[]),playhead:0};
    world.renderCctvConsoleFrame(renderer as unknown as THREE.WebGLRenderer,play,state,screen as unknown as CctvScreen);
    expect(render.mock.lastCall![0]).not.toBe(scene); expect(screen.draw.mock.lastCall![0]).toBeInstanceOf(Uint8Array);
    original.dispose();
  });

  it('keeps the chamber behind the grille matte, deep and free of hand and face shadow projections', () => {
    const back=named('Inspection chamber back wall') as THREE.Mesh<THREE.BoxGeometry,THREE.MeshPhysicalMaterial>;
    expect(back.position.z).toBeLessThan(-2);
    expect(back.receiveShadow).toBe(false);
    expect(back.material).toMatchObject({roughness:.99,metalness:0,specularIntensity:0});
    const head=named('Shen Lan behind the grille').getObjectByName('Bowed head')!;
    for(const part of [head,named('Right hand on the grille'),named('Left hand under the cassette')]) {
      part.traverse(node=>{if(node instanceof THREE.Mesh) expect(node.castShadow).toBe(false);});
    }
    const bars=named('Welded grille'), visitor=new THREE.Vector3(14.74,1.65,-5.825);
    bars.updateWorldMatrix(true,true);
    const eyes=head.children.filter(part=>part.name==='Recessed eye');
    expect(eyes).toHaveLength(2);
    for(const eye of eyes) {
      const toEye=eye.getWorldPosition(new THREE.Vector3()).sub(visitor);
      const ray=new THREE.Raycaster(visitor,toEye.clone().normalize(),0,toEye.length());
      expect(ray.intersectObject(bars)).toHaveLength(0);
    }
  });

  it('keeps Shen’s charcoal hair matte in the white torch and roughens the concrete below the grille', () => {
    const hair = new Set<THREE.MeshPhysicalMaterial>();
    named('Shen Lan behind the grille').traverse(o => {
      if (o instanceof THREE.Mesh && o.material.name === 'Shen hair') hair.add(o.material);
    });
    expect(hair.size).toBe(1);
    for (const finish of hair) {
      expect(finish.color.getHex()).toBe(0x111214);
      const {r,g,b} = finish.color;
      expect(.2126*r + .7152*g + .0722*b).toBeLessThan(.01);
      expect(finish.roughness).toBeGreaterThanOrEqual(.9);
      expect(finish).toMatchObject({metalness:0,specularIntensity:0});
    }
    scene.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(14.1,1.30,-5.825),new THREE.Vector3(1,0,0));
    const sill = ray.intersectObject(scene).find(hit => hit.object instanceof THREE.Mesh && hit.object.material.name === 'Damp concrete under inspection grille');
    expect(sill?.point.x).toBeCloseTo(15.42);
    expect((sill?.object as THREE.Mesh).material).toMatchObject({roughness:.96,metalness:0});
  });

  it('blocks the exterior at rest, admits real light and moving rain on opening, then reseals', () => {
    const sky=named('Rain at the mountain shaft'),dawn=named('Mountain dawn through EXIT-00') as THREE.DirectionalLight;
    const rain=named('Wind-driven rain') as THREE.LineSegments<THREE.BufferGeometry,THREE.ShaderMaterial>;
    const barrier=world.colliders.find(box=>box.id==='exit_door')!;
    const steel:THREE.Mesh[]=[];
    named('exit_door').traverse(o=>{ if(o instanceof THREE.Mesh) steel.push(o); });
    const puddle=new THREE.Vector3(10.2,.025,.20);
    const daylight=new THREE.Raycaster(puddle,dawn.position.clone().sub(puddle).normalize(),.01,15);
    scene.updateMatrixWorld(true);
    expect([sky.visible,dawn.intensity,barrier.active]).toEqual([false,0,true]);
    expect(daylight.intersectObjects(steel,false).length).toBeGreaterThan(0);
    world.setExitDoorOpenProgress(.4);
    const halfLight=dawn.intensity;
    expect([sky.visible,dawn.isDirectionalLight,dawn.castShadow,barrier.active]).toEqual([true,true,true,false]);
    expect(halfLight).toBeGreaterThan(0);
    const clock=rain.material.uniforms.time.value;
    world.updatePowerVisuals(state.zones,false,false,.125);
    expect(rain.material.uniforms.time.value-clock).toBeCloseTo(.125);
    world.setExitDoorOpenProgress(1);
    scene.updateMatrixWorld(true);
    expect(dawn.intensity).toBeGreaterThan(halfLight);
    expect(daylight.intersectObjects(steel,false)).toHaveLength(0);
    world.resetTransientVisuals();
    expect([sky.visible,dawn.intensity,barrier.active,rain.material.uniforms.time.value]).toEqual([false,0,true,0]);
  });

  it('keeps the gripping fingertips against the steel and clears it before drawing the hand back', () => {
    const port=named('Barred inspection viewport'), hand=named('Right hand on the grille'), bars=named('Welded grille');
    const player=new THREE.Vector3(visitor.x,visitor.y,visitor.z),forward=new THREE.Vector3(1,0,0);
    const point=new THREE.Vector3(),matrix=new THREE.Matrix4(), inverse=new THREE.Matrix4();
    function nearestSurface() {
      hand.updateWorldMatrix(true,true);
      inverse.copy(port.matrixWorld).invert();
      let distance=Infinity;
      hand.traverse(o=>{
        if(!(o instanceof THREE.Mesh)) return;
        matrix.multiplyMatrices(inverse,o.matrixWorld);
        const vertices=o.geometry.attributes.position;
        for(let i=0;i<vertices.count;i++) {
          point.fromBufferAttribute(vertices,i).applyMatrix4(matrix);
          distance=Math.min(distance,Math.hypot(point.x-.216,point.z-.089-bars.position.z));
        }
      });
      return distance;
    }
    for(const [id,choice] of [['ACT3_SHEN_HANDSET','none'],['ACT3_SHEN_ICE','none'],[null,'none'],[null,'SEAL_BOTH']] as const) {
      world.setShenViewportState({...idle,activeDialogueId:id,bulkheadChoice:choice});
      let closest=Infinity;
      for(let i=0;i<82;i++) {
        world.updateHorrorVisuals(state.horror,player,forward,'white',.04,i*.04);
        closest=Math.min(closest,nearestSurface());
      }
      expect(closest).toBeGreaterThanOrEqual(.0205);
      if(id==='ACT3_SHEN_HANDSET') expect(closest).toBeLessThan(.022);
      if(id==='ACT3_SHEN_ICE' || choice==='SEAL_BOTH') expect(hand.position.z).toBeLessThan(-.39);
    }
  });

  it.each([
    ['true_dawn_escape',3.86,'Shen Lan on the surface steps'],
    ['bad_freed_killer',3.72,'stalkerGroup'],
    ['bad_killed_underground',4.25,'stalkerGroup'],
  ] as const)('%s gives the lens an unobstructed view of the person', (ending,time,name) => {
    stage(ending,time);
    const actor=named(name), face=actor.getObjectByName('Bowed head')!.localToWorld(new THREE.Vector3(0,.067,.08));
    const projected=face.clone().project(camera);
    expect(actor.visible).toBe(true);
    expect(Math.max(Math.abs(projected.x),Math.abs(projected.y))).toBeLessThan(1);
    const opaque:THREE.Mesh[]=[];
    scene.traverseVisible(o=>{if(o instanceof THREE.Mesh && !o.material.transparent) opaque.push(o);});
    const toFace=face.sub(camera.position);
    const ray=new THREE.Raycaster(camera.position,toFace.clone().normalize(),camera.near,toFace.length()+.005);
    const first=ray.intersectObjects(opaque,false)[0];
    expect(first).toBeDefined();
    expect(actor.getObjectById(first.object.id)).toBe(first.object);
  });

  it('plants the two boot soles through the crouch and brings the right glove to the optical axis', () => {
    const chen=named('stalkerGroup');
    for(const t of [3.3,4.25,4.96,5.61]) {
      stage('bad_killed_underground',t,doorway);
      const soles=chen.getObjectsByProperty('name','Boot at the ankle');
      expect(soles).toHaveLength(2);
      for(const boot of soles) expect(Math.abs(new THREE.Box3().setFromObject(boot,true).min.y)).toBeLessThan(.005);
    }
    const glove=chen.getObjectsByProperty('name','Work glove')[1].getWorldPosition(new THREE.Vector3());
    expect(glove.distanceTo(camera.position)).toBeCloseTo(.10,2);
    const screen=glove.project(camera);
    expect(Math.hypot(screen.x,screen.y)).toBeLessThan(.08);
  });

  it('removes live actors, shutter, vapour and dawn fog on replay or interruption', () => {
    stage('bad_freed_killer',5.7);
    expect(named('White vapour under vestibule vents').visible).toBe(true);
    expect(named('Inner airlock shutter').visible).toBe(true);
    world.setEndingFrame(null);
    for(const name of ['White vapour under vestibule vents','Inner airlock shutter','stalkerGroup',
      'Shen Lan on the surface steps','Rain at the mountain shaft']) expect(named(name).visible).toBe(false);
    stage('true_dawn_escape',4.4);
    expect((scene.fog as THREE.FogExp2).density).toBeGreaterThan(.048);
    expect(named('Occupant of the maintenance recess').visible).toBe(false);
    world.resetTransientVisuals();
    expect((scene.fog as THREE.FogExp2).density).toBe(.048);
    expect(named('Occupant of the maintenance recess').visible).toBe(true);
  });
});
