import * as THREE from 'three';
import { EXPANSION_DOCUMENTS, EXPANSION_ITEMS, EXPANSION_ROOM_BOUNDS, EXPANSION_WAYPOINTS as W } from '../data/expansionData';
import type { LoftState } from '../systems/loftEngine';
import type { InteractableDef } from '../types';
import { buildLoftMonitorRig } from './expansionAssets';
import { expansionGeometry } from './expansionProps';
import { buildEvidenceModel, type ExpansionInspectId } from './inspectViewer';
import { createSignageTexture, seededRandom } from './textures';
import type { ColliderBox } from './worldBuilder';

const bounds = EXPANSION_ROOM_BOUNDS['LOFT-08'];
export const LOFT_FLOOR_Y = bounds.minY;
const [hx, , hz] = W.loft_landing.position;
const halfHatch = .47;
// The player swings off the last rung onto the unobstructed east lip.
export const LOFT_STEP_OFF = hx + halfHatch + .45;
const { group, box, rod, wire } = expansionGeometry;

/** A sheet of unvarnished rotary-cut veneer, with raised grain and boot scuffs. */
function plywoodSurface(wood: THREE.MeshStandardMaterial) {
  const material = wood.clone();
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext('2d')!;
  const rng = seededRandom(80911);
  g.fillStyle = '#a28c6c';
  g.fillRect(0, 0, canvas.width, canvas.height);
  const knots = [[97, 82, 36], [338, 178, 52]];
  for (let row = -8; row < 265; row += .8 + rng()) {
    g.beginPath();
    for (let x = 0; x <= 512; x += 4) {
      let y = row + 1.4 * Math.sin(x * .021 + row * .043);
      for (const [cx, cy, radius] of knots) {
        const d = (row - cy) / 14;
        y += 24 * Math.tanh(d * 4) * Math.exp(-d*d*.41 - ((x-cx)/radius)**2);
      }
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y + rng() * .5);
    }
    g.strokeStyle = rng() < .42 ? '#ede2c532' : '#4c38282b';
    g.lineWidth = .4 + rng() * 1.2;
    g.stroke();
  }
  for (let i = 0; i < 140; i++) {
    const x = rng()*512, y = rng()*256;
    g.strokeStyle = rng() < .5 ? '#e2d7b830' : '#352e261b';
    g.beginPath(); g.moveTo(x,y); g.lineTo(x+7+rng()**2*53,y+(rng()-.5)*9); g.stroke();
  }
  const grain = new THREE.CanvasTexture(canvas);
  grain.colorSpace = THREE.SRGBColorSpace;
  grain.anisotropy = 8;
  material.map = grain;
  material.color.setHex(0xffffff);
  material.roughness = 1;
  material.metalness = 0;
  return material;
}

/** All fittings above the shaft share the deck's local Y origin. Footprints are world X/Z. */
export function buildLoftWorld(parent: THREE.Object3D, register: (o: THREE.Object3D, def: InteractableDef) => void,
  materials: { concrete: THREE.MeshStandardMaterial; wood: THREE.MeshStandardMaterial; steel: THREE.MeshStandardMaterial }) {
  const room = group(parent, 'LOFT-08 · 北阁监控夹层', 0, LOFT_FLOOR_Y, 0);
  const colliders: ColliderBox[] = [];
  const { minX, maxX, minZ, maxZ } = bounds;
  const height = bounds.maxY - bounds.minY;
  const centreX = (minX + maxX) / 2, centreZ = (minZ + maxZ) / 2;
  const width = maxX - minX, depth = maxZ - minZ;
  const concrete = materials.concrete.clone();
  concrete.color.setHex(0xa8a18d);
  const timber = plywoodSurface(materials.wood);
  const iron = materials.steel.clone();
  iron.color.setHex(0x78746a);
  const rubber = new THREE.MeshStandardMaterial({ color: 0x363a35, roughness: .97 });
  const zinc = new THREE.MeshStandardMaterial({ color: 0x969181, roughness: .69, metalness: .45 });
  const hitMaterial = new THREE.MeshBasicMaterial({ visible: false });
  const pickups = new Map<string, THREE.Group>();
  function footprint(id: string, x: number, z: number, w: number, d: number) {
    colliders.push({ id, minX: x-w/2, maxX: x+w/2, minZ: z-d/2, maxZ: z+d/2, active: true,
      minY: bounds.minY, maxY: bounds.maxY });
  }
  function barrier(id: string, x: number, z: number, w: number, d: number) {
    box(room, id, w, height, d, concrete, x, height/2, z);
    footprint(id, x, z, w, d);
  }
  barrier('Loft west wall', minX-.06, centreZ, .12, depth);
  barrier('Loft east wall', maxX+.06, centreZ, .12, depth);
  barrier('Loft north wall', centreX, minZ-.06, width+.24, .12);
  barrier('Loft south wall', centreX, maxZ+.06, width+.24, .12);
  box(room, 'Stained concrete soffit', width, .16, depth, concrete, centreX, height+.08, centreZ);

  const fasteners: THREE.Matrix4[] = [];
  function deck(x0: number, x1: number, z0: number, z1: number) {
    box(room, 'Concrete underdeck', x1-x0, .09, z1-z0, concrete, (x0+x1)/2, -.07, (z0+z1)/2);
    const rows = Math.ceil((z1-z0)/.84), pitch = (z1-z0)/rows;
    for (let i=0; i<rows; i++) {
      const z = z0 + (i+.5)*pitch;
      for (let x=x0; x<x1-.001;) {
        const end = Math.min(x1, x + (i%2 && x===x0 ? 1.13 : 2.24));
        box(room, 'Screwed plywood sheet', end-x-.004, .03, pitch-.004, timber, (x+end)/2, -.015, z);
        for (const sx of [x+.036,end-.036]) for (const sz of [z-.44*pitch,z+.44*pitch])
          fasteners.push(new THREE.Matrix4().makeTranslation(sx, .0004, sz));
        x = end;
      }
    }
  }
  deck(minX,hx-halfHatch,minZ,maxZ);
  deck(hx+halfHatch,maxX,minZ,maxZ);
  deck(hx-halfHatch,hx+halfHatch,minZ,hz-halfHatch);
  deck(hx-halfHatch,hx+halfHatch,hz+halfHatch,maxZ);
  const screws = new THREE.InstancedMesh(new THREE.CylinderGeometry(.006, .006, .0015, 6), iron, fasteners.length);
  screws.name = 'Countersunk plywood screws';
  fasteners.forEach((matrix, i) => screws.setMatrixAt(i, matrix));
  room.add(screws);
  footprint('Loft drop shaft', hx, hz, .94, .94);
  for (const dz of [-.50,.50]) {
    box(room, 'Hatch curb', 1.06, .085, .055, iron, hx, .037, hz+dz);
    for (const dx of [-.49,.49]) rod(room, 'Railing stanchion', [hx+dx,0,hz+dz],[hx+dx,.72,hz+dz],.019,.019,iron);
    for (const y of [.36,.72]) rod(room, 'Hatch guardrail',[hx-.49,y,hz+dz],[hx+.49,y,hz+dz],.019,.019,iron);
    footprint('Loft hatch railing', hx, hz+dz, 1.02, .04);
  }
  for (const dx of [-.50,.50]) box(room,'Iron hatch angle',.058,.032,1.05,iron,hx+dx,.003,hz);
  rod(room,'Hatch end rail',[hx-.49,.72,hz-.5],[hx-.49,.72,hz+.5],.02,.02,iron);
  const flap = group(room, 'Hinged shaft cover', hx, .025, hz+.46);
  const openAngle = Math.PI/2;
  flap.rotation.x = openAngle;
  box(flap,'Steel-faced hatch leaf',.90,.035,.90,iron,0,0,-.45);
  for (const x of [-.29,.29]) {
    box(flap,'Hatch stiffener',.038,.041,.77,zinc,x,-.032,-.45);
    rod(room,'Hinge pin',[hx+x-.054,.025,hz+.46],[hx+x+.054,.025,hz+.46],.022,.022,zinc);
  }

  for (const x of [6.55,8.72,10.92]) {
    for (const y of [2.07,2.33]) box(room,'Roof truss chord',.053,.065,depth,iron,x,y,centreZ);
    for (let i=0; i<10; i++) {
      const z=minZ+i*depth/10;
      rod(room,'Angle web',[x,i%2?2.33:2.07,z],[x,i%2?2.07:2.33,z+depth/10],.014,.014,iron,4);
    }
  }
  for (const [z,r] of [[-3.37,.102],[-3.06,.066],[1.27,.034],[1.16,.023]]) {
    rod(room, 'Lagged service line',[minX,2.01,z],[maxX,2.01,z],r,r,r>.05?rubber:zinc,18);
    for (let x=minX+.26; x<maxX; x+=.62) {
      rod(room,'Pipe binding',[x,2.01,z],[x+.024,2.01,z],r+.005,r+.005,zinc,16);
    }
  }
  const drops = group(room,'Condensation under the pipe',8.22,1.89,-3.36);
  const water = new THREE.MeshStandardMaterial({ color:0x93988a,roughness:.16,metalness:.28 });
  const drop = expansionGeometry.oval(drops,'Condensation bead',.008,.021,.008,water,0,0,0);
  const bulbs = new THREE.MeshStandardMaterial({ color:0xe7bc81, emissive:0xffb766, emissiveIntensity:1.8 });
  for (const [x,z] of [[7.14,-1.91],[10.11,-2.63]]) {
    box(room,'Porcelain batten',.28,.06,.12,rubber,x,2.32,z);
    box(room,'Amber work bulb',.21,.065,.073,bulbs,x,2.24,z);
    for (const dx of [-.12,-.045,.045,.12]) {
      wire(room,'Lamp guard',[[x+dx,2.28,z-.073],[x+dx,2.18,z-.064],[x+dx,2.18,z+.064],[x+dx,2.28,z+.073]],.004,iron);
    }
    const lamp = new THREE.PointLight(0xffc78b, 7.5, 3.65, 2);
    lamp.name='Loft work light'; lamp.position.set(x,2.14,z); room.add(lamp);
  }
  const bounce = new THREE.PointLight(0xe6bb8a, 1.9, 3.20, 2);
  bounce.name = 'Work lamp reflected off plywood';
  bounce.position.set(8.31, 1.58, -.62);
  room.add(bounce);

  function bench(id: string, x: number, z: number, w: number, d: number, top: number) {
    box(room,id,w,.05,d,timber,x,top-.025,z);
    for (const dx of [-w/2+.05,w/2-.05]) for (const dz of [-d/2+.05,d/2-.05])
      box(room,'Bolted bench leg',.043,top-.05,.043,iron,x+dx,(top-.05)/2,z+dz);
    footprint(id,x,z,w,d);
  }
  const [deskX,,deskZ] = W.loft_desk.position;
  bench('Surveillance writing desk',deskX,deskZ,1.68,.79,.83);
  rod(room,'Grease pencil',[deskX-.09,.838,deskZ-.11],[deskX+.04,.838,deskZ-.17],.006,.006,rubber,6);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(.83,.32),new THREE.MeshStandardMaterial({
    map:createSignageTexture('LOFT-08','北阁监看','NORTH RELAY','#b59d75'),roughness:.91 }));
  sign.name='North relay equipment plate';
  sign.rotation.y=-Math.PI/2;
  sign.position.set(maxX-.008,1.52,-1.42);
  room.add(sign);
  const [tinX,,tinZ] = W.biscuit_tin.position;
  bench('Tin shelf',tinX,tinZ,1.17,.60,.56);
  box(room,'Confiscated property tin',.30,.137,.21,zinc,tinX,.629,tinZ);
  const [hookX,,hookZ]=W.dispatch_hook.position;
  bench('Dispatch pigeonhole',hookX,hookZ,1.18,.44,.88);
  box(room,'Dispatch pinboard',1.18,.64,.043,timber,hookX,1.20,hookZ-.196);
  for (const dx of [-.25,.26]) wire(room,'Bent wire hook',[[hookX+dx,1.32,hookZ-.17],
    [hookX+dx,1.27,hookZ-.12],[hookX+dx,1.30,hookZ-.10]],.006,zinc);

  function target(parent: THREE.Object3D, id: string, kind: InteractableDef['kind'], label: string,
    x: number, y: number, z: number, roomId: InteractableDef['roomId']='LOFT-08') {
    const object = group(parent,id,x,y,z);
    register(object,{ id,kind,label,roomId,targetId:id });
    return object;
  }
  function hit(object: THREE.Object3D,w: number,h: number,d: number,x=0,y=0,z=0) {
    const pick=box(object,'Interaction reach',w,h,d,hitMaterial,x,y,z);
    pick.castShadow=pick.receiveShadow=false;
  }
  function pickup(id: ExpansionInspectId, kind: InteractableDef['kind'], label: string,
    x: number, y: number, z: number, flat: boolean) {
    const holder=group(room,id,x,y,z);
    const model=buildEvidenceModel(id);
    model.object.position.sub(model.center);
    holder.add(model.object);
    holder.rotation.set(flat?-Math.PI/2:0,0,flat?-.09:.04,'YXZ');
    if (id === 'ITEM-GATE-KEY') {
      // Either end of this single wire can be picked. Both leave the hook together.
      const key = model.object.getObjectByName('Ward key')!;
      const stub = model.object.getObjectByName('Perforated phone claim stub')!;
      register(key,{id,kind,label,roomId:'LOFT-08',targetId:id});
      register(stub,{id:'ITEM-BLUE-TICKET',kind,label:EXPANSION_ITEMS['ITEM-BLUE-TICKET'].title,
        roomId:'LOFT-08',targetId:'ITEM-BLUE-TICKET'});
      hit(key,.035,.073,.018,0,-.007,.009);
      hit(stub,.102,.054,.009);
    } else {
      register(holder,{id,kind,label,roomId:'LOFT-08',targetId:id});
      hit(holder,model.width+.04,model.height+.03,model.thickness+.009);
    }
    pickups.set(id,holder);
  }
  pickup('DOC-ZHAO-NOTES','document',EXPANSION_DOCUMENTS['DOC-ZHAO-NOTES'].title,tinX,.706,tinZ,true);
  pickup('DOC-GU-DISPATCH','document',EXPANSION_DOCUMENTS['DOC-GU-DISPATCH'].title,hookX-.25,1.20,hookZ-.108,false);
  pickup('ITEM-GATE-KEY','key_item',EXPANSION_ITEMS['ITEM-GATE-KEY'].title,hookX+.26,1.257,hookZ-.105,false);
  pickup('DOC-LOFT-LOG','document',EXPANSION_DOCUMENTS['DOC-LOFT-LOG'].title,deskX-.32,.845,deskZ+.10,true);
  pickup('TAPE-ZHAO','tape','白胶布磁带 · 09.11 赵',deskX+.29,.838,deskZ+.16,true);

  const [rigX,,rigZ]=W.pa_rig.position;
  const rig=buildLoftMonitorRig();
  rig.rotation.y=Math.PI; rig.position.set(rigX,0,rigZ); room.add(rig);
  footprint('North monitor rack and cot',rigX-.30,rigZ,2.02,.62);
  const plug=rig.getObjectByName('Detachable coax plug')!;
  // Keep the original animated socket and lead as the physical target.
  const coax=target(plug,'loft_pa_rig','loft_fitting','拔下广播与监视器同轴线',0,0,-.023);
  hit(coax,.15,.125,.14);
  const screens: THREE.MeshStandardMaterial[]=[];
  rig.traverse(o=>{ if(o instanceof THREE.Mesh && o.name==='Curved phosphor glass') screens.push(o.material); });
  const down=target(room,'loft_hatch_down','loft_fitting','扶住梯沿下到主廊',hx,.22,hz);
  rod(down,'Last iron rung',[-.22,0,-.385],[.22,0,-.385],.018,.018,zinc);
  hit(down,.88,.21,.86);
  // The keeper sits on the cover. The handle is on the open landing side of the guard.
  const bolt=target(room,'loft_bolt','loft_fitting','横过梯口铁栓',hx+.63,.09,hz+.18);
  box(bolt,'Bolt backplate',.35,.027,.13,iron,0,-.035,0);
  for (const dx of [-.09,.09]) box(bolt,'Iron staple',.035,.065,.080,iron,dx,-.003,0);
  box(flap,'Hatch bolt keeper',.063,.068,.078,iron,.417,.045,-.28);
  const slide=group(bolt,'Sliding iron bolt');
  rod(slide,'Bolt barrel',[-.13,0,0],[.15,0,0],.022,.022,zinc);
  rod(slide,'Bolt grip',[.045,0,0],[.045,.105,.029],.016,.016,zinc);
  hit(bolt,.37,.22,.17);
  const lower=target(parent,'loft_hatch_up','loft_fitting','拉动北阁检修梯',hx,1.2,-1.10,'COR-02');
  wire(lower,'Hatch pull cord',[[.25,1.75,-.02],[.25,.87,-.02],[.24,.08,.006]],.004,iron);
  box(lower,'Leather pull tab',.086,.13,.027,rubber,.24,.024,.006);
  hit(lower,.65,.65,.12);
  const release=target(parent,'loft_hatch_release','loft_fitting','拉开检修牌后的止动环',6.91,1.23,-2.075,'COR-02');
  const plate=new THREE.MeshStandardMaterial({ map:createSignageTexture('N-08','检修梯','SERVICE RELEASE','#a89776'),roughness:.87 });
  box(release,'Service release plate',.27,.175,.025,plate,0,.09,.006);
  wire(release,'Ring behind service plate',[[0,.05,.015],[-.041,-.02,.057],[0,-.08,.065],[.041,-.02,.057],[0,.05,.015]],.008,zinc);
  const grille=target(parent,'loft_grille','intercom_chen','隔着检修网叫陈默',6.41,1.26,-2.077,'COR-02');
  box(grille,'Mesh recess',.43,.22,.025,rubber,0,0,0);
  for(let i=-4;i<=4;i++) rod(grille,'Vent bar',[i*.043,-.105,.018],[i*.043,.105,.018],.007,.007,iron);

  let time=0, screenLevel=1;
  return { colliders, update(state: LoftState, dt: number) {
    time+=dt;
    drop.position.y=-1.81*((time/2.2)%1)**3;
    rig.setSabotaged(state.paSabotaged,dt);
    screenLevel=THREE.MathUtils.damp(screenLevel,state.paSabotaged?0:1,13,dt);
    for(const screen of screens) {
      screen.emissiveIntensity=.59*screenLevel;
      screen.color.setScalar(.008+.992*screenLevel);
    }
    flap.rotation.x=THREE.MathUtils.damp(flap.rotation.x, state.boltDropped ? 0 : openAngle, 17, dt);
    const pinTravel=state.boltDropped ? .135 * (1-flap.rotation.x/openAngle) : 0;
    slide.position.x=THREE.MathUtils.damp(slide.position.x,-pinTravel,14,dt);
    const keyTaken=state.collectedLoftItems.includes('ITEM-GATE-KEY') && state.collectedLoftItems.includes('ITEM-BLUE-TICKET');
    for(const [id,object] of pickups) object.visible=id==='TAPE-ZHAO'?state.zhaoTape==='missing'
      : id==='ITEM-GATE-KEY'?!keyTaken:!state.discoveredLoftDocs.some(doc=>doc===id);
  }};
}
