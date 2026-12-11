import { createCanvas, Path2D, type Canvas } from '@napi-rs/canvas';
import * as THREE from 'three';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOCUMENTS } from '../src/data/storyData';
import { BODYCAM_EXPOSURE } from '../src/graphics/bodycamPost';
import { createArtifactTexture } from '../src/graphics/textures';
import { buildBunkerWorld, type BunkerWorld } from '../src/graphics/worldBuilder';
import { createInitialGameState, HORROR_TIMING } from '../src/systems/storyEngine';

const state = createInitialGameState();
const scene = new THREE.Scene();
let world: BunkerWorld;
type PrintRun = { text: string; ink: unknown; x: number; y: number; width: number };
const runs = new WeakMap<Canvas, PrintRun[]>();

beforeAll(() => {
  vi.stubGlobal('Path2D', Path2D);
  vi.stubGlobal('document', { createElement() {
    const canvas = createCanvas(1, 1), g = canvas.getContext('2d');
    const lines: PrintRun[] = [];
    runs.set(canvas, lines);
    const paint = g.fillText.bind(g);
    g.fillText = (text, x, y, width) => {
      lines.push({text, ink:g.fillStyle, x, y, width:g.measureText(text).width});
      paint(text, x, y, width);
    };
    return canvas;
  } });
  world = buildBunkerWorld(scene);
});
beforeEach(() => {
  world.setShenViewportState({activeDialogueId:null, bulkheadChoice:'none', shenTrust:0});
  world.updatePowerVisuals(state.zones, false, false, .5);
});
afterAll(() => { world?.dispose(); vi.unstubAllGlobals(); });

function named(name: string, root: THREE.Object3D = scene) {
  const part = root.getObjectByName(name);
  expect(part, name).toBeDefined();
  return part!;
}
const position = (object: THREE.Object3D) => object.getWorldPosition(new THREE.Vector3());
const finish = (part: THREE.Object3D) => (part as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>).material;

function reaches(light: THREE.SpotLight, point: THREE.Vector3) {
  const source = position(light), toPoint = point.clone().sub(source);
  const direction = position(light.target).sub(source).normalize();
  return toPoint.length() < light.distance && toPoint.normalize().dot(direction) > Math.cos(light.angle);
}

// Three's spotlight falloff at a real surface, including grazing incidence and the penumbra.
function incident(light: THREE.SpotLight, point: THREE.Vector3, normal: THREE.Vector3) {
  const from=position(light), toPoint=point.clone().sub(from), distance=toPoint.length();
  const cosine=toPoint.normalize().dot(position(light.target).sub(from).normalize());
  const cone=THREE.MathUtils.smoothstep(cosine,Math.cos(light.angle),Math.cos(light.angle*(1-light.penumbra)));
  const falloff=Math.max(0,1-(distance/light.distance)**4)**2 / Math.max(.01,distance**light.decay);
  return light.intensity*cone*falloff*Math.max(0,-normal.dot(toPoint));
}

describe('the occupied DUCT-07 grille', () => {
  it('keeps the entire raking cone beyond the concrete, including the outermost ray', () => {
    const port = named('Barred inspection viewport');
    const rim = named('Grille side light', port) as THREE.SpotLight;
    const visitor = new THREE.Vector3(14.1,1.65,-5.82);
    world.updateHorrorVisuals(state.horror, visitor, new THREE.Vector3(1,0,0), 'white', 1, 1);
    const lights: THREE.Light[] = [];
    port.traverse(o => { if (o instanceof THREE.Light) lights.push(o); });
    expect(lights).toEqual([rim]);
    expect(rim).toBeInstanceOf(THREE.SpotLight);
    const origin = port.worldToLocal(position(rim));
    const axis = port.worldToLocal(position(rim.target)).sub(origin).normalize();
    // Port-local +Z points out through the sill. Its concrete return is 8 cm deep.
    expect(origin.z).toBeLessThan(-.08);
    const mostOutward = axis.z*Math.cos(rim.angle) + Math.hypot(axis.x,axis.y)*Math.sin(rim.angle);
    expect(mostOutward).toBeLessThan(0);
    expect(Math.abs(axis.x)).toBeGreaterThan(.6);
    expect(axis.y).toBeLessThan(-.35);
    expect(rim.intensity).toBeGreaterThan(0);
    const head = named('Bowed head', named('Shen Lan behind the grille'));
    expect(reaches(rim, head.localToWorld(new THREE.Vector3(-.035,.064,.078)))).toBe(true);
    const locks: THREE.MeshPhysicalMaterial[] = [];
    head.traverse(o => { if (o instanceof THREE.Mesh && o.material.name==='Shen hair') locks.push(o.material); });
    expect(locks.length).toBeGreaterThan(0);
    for (const hair of new Set(locks)) {
      expect(hair.color.getHex()).toBe(0x111214);
      expect(hair.roughness).toBeGreaterThanOrEqual(.95);
      expect(hair).toMatchObject({metalness:0, specularIntensity:0});
      expect(hair.emissive.getHex()).toBe(0);
    }
  });

  it('keeps the gripping palm behind the fifth bar during the grip, rattle and withdrawal', () => {
    const palm = named('Gripping palm') as THREE.Mesh;
    const bars = named('Welded grille');
    const visitor = new THREE.Vector3(14.74,1.65,-5.825);
    for (const bulkheadChoice of ['none','SEAL_SHEN'] as const) {
      world.setShenViewportState({activeDialogueId:null,bulkheadChoice,shenTrust:0});
      for (let i=0;i<40;i++) {
        world.updateHorrorVisuals(state.horror,visitor,new THREE.Vector3(1,0,0),'white',.09,i*.09);
        palm.updateWorldMatrix(true,false); bars.updateWorldMatrix(true,false);
        const intoGrille = bars.matrixWorld.clone().invert().multiply(palm.matrixWorld);
        palm.geometry.computeBoundingBox();
        const bounds = palm.geometry.boundingBox!.clone().applyMatrix4(intoGrille);
        expect(bounds.max.z).toBeLessThan(.089-.0205-.005);
      }
    }
    const button = finish(named('Dark cuff button')) as THREE.MeshPhysicalMaterial;
    expect(button.specularIntensity).toBe(0);
    expect(button.roughness).toBeGreaterThan(.9);
  });
});

describe('practical fixtures and their props', () => {
  it('ties the console spill to its screens and the distant lantern to its passing worker', () => {
    const consoleLight = named('Console phosphor spill') as THREE.PointLight;
    expect(consoleLight.intensity).toBeGreaterThan(0);
    expect(consoleLight.intensity).toBeLessThan(1);
    expect(position(consoleLight).distanceTo(position(named('Video switcher')))).toBeLessThan(consoleLight.distance);
    world.updatePowerVisuals({...state.zones,ZONE_CORRIDOR:false},false,false,.1);
    expect(consoleLight.intensity).toBe(0);
    const pass = named('East corridor lantern pass'), worker = named('Passing worker',pass);
    const lantern = named('Distant amber lantern',pass);
    const beam = lantern.children.find(part => part instanceof THREE.SpotLight) as THREE.SpotLight;
    const duration = HORROR_TIMING.corridorLanternSec;
    const update = (remaining:number) => world.updateHorrorVisuals({...state.horror,corridorLanternSec:remaining},
      new THREE.Vector3(8,1.65,0),new THREE.Vector3(1,0,0),'off',.016,duration-remaining);
    update(duration);
    expect([worker.visible,lantern.visible,beam.intensity]).toEqual([false,false,0]);
    update(duration/2);
    expect([worker.visible,lantern.visible]).toEqual([true,true]);
    expect(beam.intensity).toBeGreaterThan(0);
    expect(position(beam.target).sub(position(beam)).normalize().x).toBeLessThan(-.65);
    update(0);
    expect(pass.visible).toBe(false);
  });

  it('keeps the archive worktop lit on the watch circuit and powers the transport from its own breaker', () => {
    const task = named('Archive task light') as THREE.SpotLight;
    const bulb = finish(named('Archive lamp bulb'));
    const transport = named('tape_deck'), reels = transport.getObjectsByProperty('name','Cassette reel');
    expect(task.intensity).toBeGreaterThan(0);
    expect(task.intensity).toBeLessThan(5);
    expect(task.castShadow).toBe(true);
    expect(task.color.r).toBeGreaterThan(task.color.g); expect(task.color.g).toBeGreaterThan(task.color.b);
    expect(bulb.emissiveIntensity).toBeGreaterThan(0);
    expect(reaches(task,position(named('DOC-EXP-LOG')))).toBe(true);
    expect(incident(task,position(named('DOC-EXP-LOG')),new THREE.Vector3(0,1,0))).toBeGreaterThan(.3);
    expect(reels).toHaveLength(2);
    for (const reel of reels) {
      const flange = named('Perforated reel flange',reel) as THREE.Mesh<THREE.ExtrudeGeometry>;
      expect(reaches(task,position(flange))).toBe(true);
      const faceNormal=new THREE.Vector3(0,0,1).transformDirection(flange.matrixWorld);
      expect(incident(task,position(flange),faceNormal)).toBeGreaterThan(.045);
      expect(flange.geometry).toBeInstanceOf(THREE.ExtrudeGeometry);
      expect((flange.geometry.parameters.shapes as THREE.Shape).holes).toHaveLength(3);
      expect(flange.geometry.parameters.options.depth).toBeGreaterThan(.005);
      expect(finish(named('Spindle retaining bolt',reel)).metalness).toBeGreaterThan(.5);
    }
    const fascia = named('Transport fascia',transport);
    const led = fascia.children.filter(o=>o instanceof THREE.Mesh).map(finish).find(m=>m.name==='Transport power LED')!;
    const lens=fascia.children.find(o=>o instanceof THREE.Mesh && o.material===led)!;
    const halo=named('Transport indicator halo',fascia) as THREE.Mesh<THREE.TorusGeometry,THREE.MeshStandardMaterial>;
    const camera=new THREE.PerspectiveCamera(68,1280/720,.06,65);
    camera.position.set(8.5,1.65,-3.5); camera.rotation.set(-.08,.1,0,'YXZ'); camera.updateMatrixWorld();
    const lensEdge=(x:number)=>lens.localToWorld(new THREE.Vector3(x,0,0)).project(camera).x;
    expect((lensEdge(1)-lensEdge(-1))*640).toBeGreaterThan(4);
    expect(halo.geometry.parameters.radius).toBeGreaterThan(lens.scale.x);
    expect(halo.material.emissive.equals(led.emissive)).toBe(true);
    expect(halo.material.emissiveIntensity).toBeGreaterThan(.2);
    expect(led.emissive.r).toBeGreaterThan(led.emissive.g);
    world.updatePowerVisuals({...state.zones,ZONE_DORM_ARC:true},false,false,.2);
    expect(led.emissive.g).toBeGreaterThan(led.emissive.r);
    expect(halo.material.emissive.equals(led.emissive)).toBe(true);
    expect(halo.material.emissiveIntensity).toBeGreaterThan(.45);
    expect(halo.material.emissiveIntensity).toBeLessThan(led.emissiveIntensity);
    world.updatePowerVisuals({...state.zones,ZONE_DORM_ARC:true},true,false,.2);
    expect([halo.material.emissiveIntensity,led.emissiveIntensity,task.intensity]).toEqual([0,0,0]);
    world.updatePowerVisuals(state.zones,true,false,.2);
    expect([task.intensity,bulb.emissiveIntensity,led.emissiveIntensity]).toEqual([0,0,0]);
  });

  it('resolves the domed lens, halo and dark bezel against the brushed fascia from the 720p flashlight mark', () => {
    const fascia = named('Transport fascia');
    const lens = named('Transport indicator lens', fascia) as THREE.Mesh<THREE.SphereGeometry, THREE.MeshPhysicalMaterial>;
    const bezel = named('Transport indicator bezel', fascia);
    const halo = named('Transport indicator halo', fascia) as THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
    const camera = new THREE.PerspectiveCamera(68, 1280 / 720, .06, 65);
    camera.position.set(8.5, 1.65, -3.5); camera.lookAt(position(lens)); camera.updateMatrixWorld();
    fascia.updateWorldMatrix(true, true);
    const surface = (x: number) => fascia.localToWorld(lens.position.clone().add(new THREE.Vector3(x, 0, 0)));
    const hit = (x: number) => new THREE.Raycaster(camera.position, surface(x).sub(camera.position).normalize())
      .intersectObject(fascia, true)[0].object;
    const pixels = (a: number, b: number) => (surface(b).project(camera).x - surface(a).project(camera).x) * 640;
    const { radius, tube } = halo.geometry.parameters;
    expect(pixels(-lens.scale.x, lens.scale.x)).toBeGreaterThan(7);
    expect(pixels(radius + tube, bezel.scale.x)).toBeGreaterThan(1.5);
    expect(hit(0)).toBe(lens);
    expect(hit(radius)).toBe(halo);
    expect(hit((radius + tube + bezel.scale.x) / 2)).toBe(bezel);
    const collar = finish(bezel), alloy = finish(hit(bezel.scale.x + .012));
    expect(collar.color.getHex()).toBe(0x15181a);
    expect(collar.roughness).toBeGreaterThanOrEqual(.90);
    expect(alloy.color.g).toBeGreaterThan(10 * collar.color.g);
    expect(lens.material.specularIntensity).toBeLessThan(.3);
    for (const powered of [false, true]) {
      world.updatePowerVisuals({ ...state.zones, ZONE_DORM_ARC: powered }, false, false, .1);
      const glow = lens.material.emissive.clone().multiplyScalar(lens.material.emissiveIntensity);
      expect(powered ? glow.g / glow.r : glow.r / glow.g).toBeGreaterThan(2);
      expect(Math.max(glow.r, glow.g)).toBeGreaterThan(.75);
      expect(halo.material.emissive.equals(lens.material.emissive)).toBe(true);
      expect(halo.material.emissiveIntensity).toBeGreaterThan(.5);
    }
  });

  it('gives the generator, infirmary and escape jamb finite low-key light and respects the pump trip', () => {
    const work = named('Sump worklight spill') as THREE.PointLight;
    const strip = named('Infirmary strip spill') as THREE.SpotLight;
    const grazing = named('Inside release grazing light') as THREE.SpotLight;
    for (const lamp of [work,strip,grazing]) {
      expect(lamp.intensity).toBeGreaterThan(0); expect(lamp.intensity).toBeLessThan(6);
      expect(lamp.distance).toBeGreaterThan(0); expect(lamp.distance).toBeLessThan(8);
    }
    expect(reaches(strip,position(named('Enamel ration bowl 5')))).toBe(true);
    expect(reaches(grazing,position(named('Tally scratches beside release')))).toBe(true);
    expect(reaches(grazing,position(named('EXIT enamel plate',named('door_iso'))))).toBe(true);
    const status = new Set<THREE.MeshStandardMaterial>();
    named('breaker_panel').traverse(o=>{ if(o instanceof THREE.Mesh && /^Breaker .* LED$/.test(o.material.name)) status.add(o.material); });
    for (const color of ['Breaker open LED','Breaker closed LED'])
      expect([...status].some(m=>m.name===color && m.emissiveIntensity>1)).toBe(true);
    const eye = new THREE.Vector3(8.4,1.65,3.6), ahead = new THREE.Vector3(0,0,1);
    world.updateHorrorVisuals({...state.horror,pumpBlackoutSec:1},eye,ahead,'off',.1,1);
    expect(work.intensity).toBe(0);
    world.updateHorrorVisuals(state.horror,eye,ahead,'off',.1,2);
    expect(work.intensity).toBeGreaterThan(0);
  });

  it('keeps the pit open through the apron, with the fixed hose beneath or outside the hinged bars', () => {
    const sump = named('Flooded sump');
    const masonry = sump.children.filter(o=>o instanceof THREE.Mesh && ['Damp sump apron','Recessed concrete curb'].includes(o.material.name));
    expect(masonry).toHaveLength(8);
    const ray = new THREE.Raycaster(sump.localToWorld(new THREE.Vector3(0,.5,0)),new THREE.Vector3(0,-1,0));
    sump.updateWorldMatrix(true,true);
    expect(ray.intersectObjects(masonry,false)).toHaveLength(0);
    const hose = named('Sump return hose',sump) as THREE.Mesh;
    const vertices = hose.geometry.attributes.position, point = new THREE.Vector3();
    for(let i=0;i<vertices.count;i++) {
      point.fromBufferAttribute(vertices,i);
      if (Math.abs(point.x)<=1.01) expect(point.y).toBeLessThan(-.18);
    }
    const grate = named('pump_grate',sump);
    world.setPumpGrateOpened(true,true); expect(grate.rotation.x).toBeGreaterThan(1);
    world.setPumpGrateOpened(false,true); expect(grate.rotation.x).toBe(0);
  });

  it('joins the gauge run tangentially to a quarter bend and seats its flange on the back wall', () => {
    const manifold=named('Sump discharge manifold');
    const run=named('Horizontal discharge pipe',manifold), nipple=named('Discharge wall nipple',manifold);
    const elbow=named('Discharge wall elbow',manifold) as THREE.Mesh<THREE.TorusGeometry>;
    const flange=named('Discharge mounting flange',manifold);
    const {radius,tube,arc}=elbow.geometry.parameters;
    const end=(rod:THREE.Object3D,y:number)=>rod.localToWorld(new THREE.Vector3(0,y,0));
    const hose=named('Sump return hose') as THREE.Mesh<THREE.TubeGeometry>;
    const hoseTip=hose.localToWorld(hose.geometry.parameters.path.getPoint(0));
    expect(hoseTip.distanceTo(end(named('Sump discharge riser',manifold),-.5))).toBeLessThan(.001);
    const inlet=elbow.localToWorld(new THREE.Vector3(0,radius,0)), outlet=elbow.localToWorld(new THREE.Vector3(radius,0,0));
    expect(arc).toBeCloseTo(Math.PI/2);
    expect(inlet.distanceTo(end(run,.5))).toBeLessThan(.001);
    expect(outlet.distanceTo(end(nipple,.5))).toBeLessThan(.001);
    expect(tube).toBeCloseTo(run.scale.x); expect(tube).toBeCloseTo(nipple.scale.x);
    const along=end(run,.5).sub(end(run,-.5)).normalize();
    const intoWall=end(nipple,-.5).sub(outlet).normalize();
    expect(along.dot(new THREE.Vector3(1,0,0).transformDirection(elbow.matrixWorld))).toBeCloseTo(1);
    expect(intoWall.dot(new THREE.Vector3(0,-1,0).transformDirection(elbow.matrixWorld))).toBeCloseTo(1);
    expect(flange.scale.x).toBeGreaterThan(1.8*tube);
    const concrete=named('Cast concrete shell'); concrete.updateWorldMatrix(true,true);
    const hit=new THREE.Raycaster(outlet,intoWall,0,.3).intersectObject(concrete)[0];
    expect(hit).toBeDefined();
    expect(end(flange,-.5).distanceTo(hit.point)).toBeLessThan(.001);
    expect(end(nipple,-.5).distanceTo(hit.point)).toBeLessThan(.001);
  });

  it('rakes both window flanks, the side returns, and the scored release jamb on mains and battery', () => {
    const washers=scene.getObjectsByProperty('name','Window flank grazing light') as THREE.SpotLight[];
    expect(washers).toHaveLength(2);
    const foam=finish(named('Stained acoustic wedges'));
    expect(foam.color.g).toBeGreaterThan(.45); expect(foam.color.b).toBeGreaterThan(foam.color.r);
    expect(foam.roughness).toBeGreaterThan(.75); expect(foam.roughness).toBeLessThan(.95);
    expect(foam.normalMap).toBeTruthy(); expect(foam.roughnessMap).toBeTruthy();
    const bounce=foam.lightMap!.image as Canvas;
    const reflected=(u:number,v:number)=>{
      const [r,g,b]=bounce.getContext('2d').getImageData(Math.floor(u*bounce.width),Math.floor(v*bounce.height),1,1).data;
      return new THREE.Color().setRGB(r/255,g/255,b/255,THREE.SRGBColorSpace).g;
    };
    const upperTip=reflected(.375,.10), underside=reflected(.875,.10), valley=reflected(.375,.95);
    expect(upperTip).toBeGreaterThan(underside*2); expect(upperTip).toBeGreaterThan(valley*3);
    const strokes=named('Incised tally strokes'), cut=finish(strokes);
    const canvas=cut.map!.image as Canvas;
    const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    // Each set of five cuts has both an exposed edge and a darker groove after printing.
    for(let set=0;set<3;set++) {
      let bright=0,dark=0;
      for(let y=0;y<canvas.height;y++) for(let x=10+99*set;x<103+99*set;x++) {
        const i=4*(y*canvas.width+x);
        if(data[i+3]<170) continue;
        if(data[i]>180) bright++; else if(data[i]<80) dark++;
      }
      expect(bright).toBeGreaterThan(350); expect(dark).toBeGreaterThan(350);
    }
    const graze=named('Inside release grazing light') as THREE.SpotLight;
    const release=named('Inside emergency release',named('door_iso')), lever=named('Throw lever',release);
    const glow=named('Release indicator spill',release) as THREE.SpotLight;
    const lens=release.children.find(o=>o instanceof THREE.Mesh && o.material.name==='Battery release indicator')!;
    const enamel=named('Enamel back shell');
    for(const blackout of [false,true]) {
      world.updatePowerVisuals(state.zones,blackout,false,.1);
      expect(foam.lightMapIntensity*upperTip).toBeGreaterThan(2);
      for(const lamp of washers) {
        const side=Math.sign(position(lamp).x);
        expect(incident(lamp,new THREE.Vector3(side*4.14,1.65,-4.2),new THREE.Vector3(0,0,-1))).toBeGreaterThan(.06);
        expect(incident(lamp,new THREE.Vector3(side*4.8,1.65,-5.78),new THREE.Vector3(-side,0,0))).toBeGreaterThan(.12);
        expect(reaches(lamp,position(enamel))).toBe(false);
      }
      const inward=new THREE.Vector3(-1,0,0);
      expect(incident(graze,position(strokes),inward)).toBeGreaterThan(.6);
      for(const x of [-.36,.36])
        expect(incident(graze,strokes.localToWorld(new THREE.Vector3(x,0,0)),inward)).toBeGreaterThan(.4);
      expect(incident(graze,position(lever),inward)).toBeGreaterThan(.12);
      expect(position(lens).distanceTo(position(lever))).toBeLessThan(.15);
      expect(finish(lens).emissive.g).toBeGreaterThan(finish(lens).emissive.r);
      expect(finish(lens).emissiveIntensity).toBeGreaterThan(.6);
      expect(reaches(glow,position(lever))).toBe(true); expect(glow.intensity).toBeGreaterThan(0);
      expect(glow.distance).toBeLessThan(.5);
      const band=finish(named('Release grip band',lever));
      expect(band.emissive.g*band.emissiveIntensity).toBeGreaterThan(.02);
    }
  });

  it('keeps the ISO glazing clear of projected shadows and bounds the enamel highlights', () => {
    const glazing = named('Double-glazed observation window');
    const panes = glazing.children.filter(o=>o instanceof THREE.Mesh && o.material.name==='Observation glass');
    expect(panes).toHaveLength(2);
    for (const pane of panes) {
      expect(finish(pane).transparent).toBe(true);
      expect([pane.castShadow,pane.receiveShadow]).toEqual([false,false]);
    }
    const chair = named('Bolted restraint chair'), shell = named('Enamel back shell',chair), enamel = finish(shell);
    expect(enamel.color.getHex()).toBe(0x98948b);
    expect(enamel.roughness).toBeGreaterThanOrEqual(.76);
    expect(enamel.map).toBeTruthy();
    const backFinishes=new Set([enamel]);
    named('Restraining backrest',chair).traverse(o=>{
      if (o instanceof THREE.Mesh && finish(o).metalness>.3) backFinishes.add(finish(o));
    });
    for(const material of backFinishes) {
      const shader={uniforms:{},fragmentShader:THREE.ShaderLib.standard.fragmentShader} as Parameters<typeof material.onBeforeCompile>[0];
      material.onBeforeCompile(shader,{} as THREE.WebGLRenderer);
      expect(shader.fragmentShader).toContain('outgoingLight /=');
      // Under increasing white irradiance the highlight approaches this shoulder.
      // Apply the renderer's neutral-axis ACES fit, then its sRGB output transfer.
      const v=shader.uniforms.highlightShoulder.value*BODYCAM_EXPOSURE/.6;
      const mapped=(v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081);
      expect(new THREE.Color().setScalar(mapped).getHex() & 255).toBeLessThanOrEqual(215);
    }
    expect(chair.getObjectsByProperty('name','Chest restraint strap')).toHaveLength(2);
    expect(chair.getObjectsByProperty('name','Wrist buckle')).toHaveLength(4);
    expect(chair.getObjectsByProperty('name','Riveted armrest').map(finish)).toEqual([enamel,enamel]);
    const down = named('Examination downlight') as THREE.SpotLight;
    expect(named('Recessed examination housing')).toBeInstanceOf(THREE.Mesh);
    expect(reaches(down,chair.localToWorld(new THREE.Vector3(0,.72,0)))).toBe(true);
    const side = named('Isolation chair side fluorescent') as THREE.SpotLight;
    const back = shell.localToWorld(new THREE.Vector3(0,.08,-.048));
    expect(reaches(side,back)).toBe(true);
    const normal = new THREE.Vector3(0,0,-1).transformDirection(shell.matrixWorld);
    const incident = position(side).sub(back), distance = incident.length();
    const lux = side.intensity * normal.dot(incident.normalize()) / distance**2;
    expect(lux).toBeGreaterThan(.7); expect(lux).toBeLessThan(2.5);
    world.updatePowerVisuals(state.zones,true,false,.1);
    expect([side.intensity,down.intensity]).toEqual([0,0]);
  });
});

it('prints both sides of DOC-ORDER in carbon ink with complete clauses and no two-character tails', () => {
  const spec = DOCUMENTS['DOC-ORDER'];
  for (const side of ['front','back'] as const) {
    const plate = createArtifactTexture(spec,side), canvas = plate.image as unknown as Canvas;
    expect(Math.max(canvas.width,canvas.height)).toBeLessThanOrEqual(1024);
    const printed = runs.get(canvas)!;
    const headers = ['七号封存站　机电巡检组',spec.subtitle,'登记号'];
    for (const header of headers) expect(printed.find(run=>run.text.startsWith(header))?.ink).toBe('#1a1816');
    const body = printed.filter(run=>run.x===62 && run.y>282 && run.y<canvas.height*.61);
    const lines = side==='front' ? spec.frontText : spec.backText;
    expect(body.map(r=>r.text).join('')).toBe(lines.join(''));
    for (const row of body) {
      expect(row.ink).toBe('#1a1816');
      expect(row.text.replace(/[\s\p{P}]/gu,'').length).toBeGreaterThan(2);
      expect(row.text).not.toMatch(/^[。，！？；：、”’）]/u);
      expect(row.x+row.width).toBeLessThan(canvas.width-40);
      // Sample the final, grained bitmap as well as the draw calls.
      const pixels = canvas.getContext('2d').getImageData(row.x,row.y-30,Math.ceil(row.width),30).data;
      let dark=0, paper=0;
      for(let i=0;i<pixels.length;i+=4) {
        if(pixels[i]<44 && pixels[i+1]<42 && pixels[i+2]<40) dark++;
        if(pixels[i+1]>145) paper++;
      }
      expect(dark).toBeGreaterThan(row.text.length*3);
      expect(paper).toBeGreaterThan(dark);
    }
    plate.dispose();
  }
});

const originals: Record<string, string[]> = {
  concrete_floor: [
    'f542f64ac26483b7351d1a7098d2dbcb71e7625c8063acc957a97e4d3d3ae0a2',
    '4d666ce1a8f12e7b7995b7e8365b4b91b018e294fdbde5c79fb4e27a92b346d2',
    'f47266a57bce0024ae3ab3721a1eb5370d70aa878547aa18cc19748926cb6da2',
  ],
  concrete_wall: [
    '6670daa919b360f79a3fce403579138a1003e9fb3cc9e90e5cff9d98154a765d',
    'b31c73320688e070dbc9915831986454cded37ecc4876aaa5f15d0c6052d7660',
    'bcfad0881bd302c46bdb1eab11976dd302e71555213a7d64b8199c631b0ff9ce',
  ],
  industrial_tile: [
    '5a4959f345b4f8cc4ad66c6959da9aa06d2d11f4cac7e8523b9698d39d8ecb8a',
    '1f235f2ec386ed330cf0a327615a2451346bdc3175dcf19b51592e04c275483f',
    'b2f72e5bf7f281eb67968cad7ba0f63f9b42620ba2c109768bfb72b0fedbb899',
  ],
  wood_desk: [
    'b72805e6cff238d17e4b709414c36c5f09b0331c670aae0b1644dc7793f17b2a',
    '88af0dda4474cf2704ca0b5981edb406d924df3a3cf7348259d2741f36a96353',
    '630edbae5346fd3ec532b34e5512bd9e319ac9e1ad90f55a7e43e20f245ecaf6',
  ],
};
const photos = import.meta.glob<string>('../src/assets/textures/*.jpg', {eager:true, import:'default', query:'?inline'});
it('bundles the original twelve photographic albedo, normal and roughness maps byte for byte', async () => {
  expect(Object.keys(photos)).toHaveLength(12);
  for (const [surface,hashes] of Object.entries(originals)) {
    for (const [i,channel] of ['albedo','normal','rough'].entries()) {
      const name=surface+'_'+channel+'.jpg', url=photos['../src/assets/textures/'+name];
      expect(url).toMatch(/^data:image\/jpeg;base64,/);
      const digest=await crypto.subtle.digest('SHA-256',await (await fetch(url)).arrayBuffer());
      expect(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join(''),name).toBe(hashes[i]);
    }
  }
});
