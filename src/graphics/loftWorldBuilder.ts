import * as THREE from 'three';
import { EXPANSION_DOCUMENTS, EXPANSION_ITEMS, EXPANSION_ROOM_BOUNDS, EXPANSION_WAYPOINTS as W } from '../data/expansionData';
import type { LoftState } from '../systems/loftEngine';
import type { InteractableDef } from '../types';
import { buildLoftDeskFittings, buildLoftMonitorRig } from './expansionAssets';
import { createExpansionFinish } from './expansionTextures';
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
  g.fillStyle = '#86745d';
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
  for (let i = 0; i < 58; i++) {
    g.save(); g.translate(rng()*512, rng()*256);
    g.scale(16 + rng()**2*74, 6 + rng()*19);
    const grime = g.createRadialGradient(0,0,0, 0,0,1);
    grime.addColorStop(0, '#3b30274a'); grime.addColorStop(.58, '#4c403122'); grime.addColorStop(1, '#493b3000');
    g.fillStyle = grime; g.fillRect(-1,-1,2,2); g.restore();
  }
  const grain = new THREE.CanvasTexture(canvas);
  grain.colorSpace = THREE.SRGBColorSpace;
  grain.anisotropy = 8;
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  material.map = grain;
  material.color.setHex(0xc9c4b9);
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
  const contacts: THREE.Matrix4[] = [];
  function contact(x: number, z: number, width = .38, depth = .32) {
    contacts.push(new THREE.Matrix4().makeScale(width, 1, depth).setPosition(x, .0008, z));
  }
  // Lay grain in metres on the upper face; short offcuts keep the same grain size.
  const cut = seededRandom(8014);
  function plywood(name: string, w: number, h: number, d: number, x: number, y: number, z: number) {
    const board = box(room, name, w, h, d, timber, x, y, z);
    const { normal, position, uv } = board.geometry.attributes, u = cut(), v = cut();
    for (let i = 0; i < uv.count; i++) if (normal.getY(i) > .99) {
      uv.setXY(i, position.getX(i)/1.42 + u, position.getZ(i)/.72 + v);
    }
  }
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
        plywood('Screwed plywood sheet', end-x-.004, .03, pitch-.004, (x+end)/2, -.015, z);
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
    for (const dx of [-.49,.31]) rod(room, 'Railing stanchion', [hx+dx,0,hz+dz],[hx+dx,.72,hz+dz],.019,.019,iron);
    for (const y of [.36,.72]) rod(room, 'Hatch guardrail',[hx-.49,y,hz+dz],[hx+.31,y,hz+dz],.019,.019,iron);
    footprint('Loft hatch railing', hx, hz+dz, 1.02, .04);
  }
  for (const dx of [-.50,.50]) box(room,'Iron hatch angle',.058,.032,1.05,iron,hx+dx,.003,hz);
  rod(room,'Hatch end rail',[hx-.49,.72,hz-.5],[hx-.49,.72,hz+.5],.02,.02,iron);
  const flap = group(room, 'Hinged shaft cover', hx, .025, hz+.46);
  const openAngle = Math.PI/2;
  flap.rotation.x = openAngle;
  const hatchSteel = createExpansionFinish('paint',0x494b40,.18);
  box(flap,'Steel-faced hatch leaf',.90,.035,.90,hatchSteel,0,0,-.45);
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
    plywood(id,w,.05,d,x,top-.025,z);
    for (const dx of [-w/2+.05,w/2-.05]) for (const dz of [-d/2+.05,d/2-.05]) {
      box(room,'Bolted bench leg',.043,top-.05,.043,iron,x+dx,(top-.05)/2,z+dz);
      contact(x+dx,z+dz);
    }
    footprint(id,x,z,w,d);
  }
  const [deskX,,deskZ] = W.loft_desk.position;
  bench('Surveillance writing desk',deskX,deskZ,1.68,.79,.83);
  const fittings = buildLoftDeskFittings(); fittings.position.set(deskX,.83,deskZ); room.add(fittings);
  const stool = group(room,'Folding canvas stool',deskX-1.06,0,deskZ+.90);
  stool.rotation.y = .29;
  const canvasSeat = createExpansionFinish('cloth',0x747055);
  const seat = new THREE.PlaneGeometry(.34,.32,12,8).rotateX(-Math.PI/2);
  const fabric = seat.attributes.position;
  for (let i=0; i<fabric.count; i++) {
    fabric.setY(i,-.021*(1-(fabric.getX(i)/.17)**2) * (.9+.1*Math.cos(fabric.getZ(i)*54)));
  }
  seat.computeVertexNormals(); canvasSeat.side = THREE.DoubleSide;
  expansionGeometry.mesh(stool,'Sagging canvas seat',seat,canvasSeat,0,.43,0);
  for (const z of [-.15,.15]) {
    for (const side of [-1,1]) {
      rod(stool,'Folding stool brace',[side*.17,.015,z],[-side*.17,.43,z],.009,.009,iron);
      box(stool,'Stool foot',.04,.025,.045,rubber,side*.17,.0125,z);
    }
    rod(stool,'Stool hinge rivet',[0,.222,z-.015],[0,.222,z+.015],.015,.015,zinc);
  }
  for (const x of [-.17,.17]) rod(stool,'Canvas seat rail',[x,.428,-.17],[x,.428,.17],.011,.011,iron);
  footprint('Folding stool',stool.position.x,stool.position.z,.44,.42);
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
  const boardFace = hookZ - .196 + .043 / 2;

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
    return holder;
  }
  pickup('DOC-ZHAO-NOTES','document',EXPANSION_DOCUMENTS['DOC-ZHAO-NOTES'].title,tinX,.706,tinZ,true);
  pickup('DOC-GU-DISPATCH','document',EXPANSION_DOCUMENTS['DOC-GU-DISPATCH'].title,hookX-.25,1.045,boardFace+.004,false);
  box(room,'Dispatch slip spring clip',.065,.023,.014,iron,hookX-.25,1.109,boardFace+.005,.003);
  const restX=hookX+.26, restZ=hookZ+.045;
  box(room,'Dispatch key rest',.18,.010,.12,iron,restX,.885,restZ,.004);
  const keys = pickup('ITEM-GATE-KEY','key_item',EXPANSION_ITEMS['ITEM-GATE-KEY'].title,restX,.897,restZ,true);
  keys.updateWorldMatrix(true,true);
  const loop = new THREE.Box3().setFromObject(keys.getObjectByName('Twisted retaining wire')!,true);
  const peg = room.worldToLocal(loop.getCenter(new THREE.Vector3()));
  wire(room,'Key hook on dispatch shelf',[[peg.x-.027,.886,peg.z],[peg.x-.024,peg.y+.011,peg.z],
    [peg.x-.007,peg.y+.012,peg.z],[peg.x,peg.y,peg.z],[peg.x+.003,peg.y-.004,peg.z]],.0028,zinc);
  pickup('DOC-LOFT-LOG','document',EXPANSION_DOCUMENTS['DOC-LOFT-LOG'].title,deskX-.32,.845,deskZ+.10,true);
  pickup('TAPE-ZHAO','tape','白胶布磁带 · 09.11 赵',deskX+.29,.838,deskZ+.16,true);

  const [rigX,,rigZ]=W.pa_rig.position;
  const rig=buildLoftMonitorRig();
  rig.rotation.y=-2.04; rig.position.set(rigX+.24,0,rigZ+.07); room.add(rig);
  const phosphorBounce=new THREE.PointLight(0xa3c4a5,.24,1.17,2);
  phosphorBounce.name='CRT shelf bounce';
  phosphorBounce.position.set(-.30,1.17,.29); rig.add(phosphorBounce);
  const cot = rig.getObjectByName('Folded canvas camp cot')!;
  room.add(cot); cot.position.set(bounds.maxX-.25,.032,1.02); cot.rotation.y=-Math.PI/2;
  footprint('North monitor rack',rig.position.x,rig.position.z,1.12,1.40);
  footprint('Folded camp cot',cot.position.x,cot.position.z,.27,.68);
  const footPosition = new THREE.Vector3();
  for (const [object, name] of [[rig,'Steel foot'],[cot,'Cot foot'],[stool,'Stool foot']] as const) {
    for (const foot of object.getObjectsByProperty('name',name)) {
      room.worldToLocal(foot.getWorldPosition(footPosition));
      contact(footPosition.x,footPosition.z, object===stool ? .26 : .30, object===stool ? .22 : .26);
    }
  }
  const aoCanvas = document.createElement('canvas'); aoCanvas.width = aoCanvas.height = 64;
  const ink = aoCanvas.getContext('2d')!, shade = ink.createRadialGradient(32,32,0,32,32,31);
  shade.addColorStop(0,'white'); shade.addColorStop(.16,'#eeeeee'); shade.addColorStop(.36,'#909090');
  shade.addColorStop(.69,'#393939'); shade.addColorStop(1,'black');
  ink.fillStyle = shade; ink.fillRect(0,0,64,64);
  const shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({color:0x18150f, alphaMap:new THREE.CanvasTexture(aoCanvas), transparent:true,
      opacity:.77, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-1}), contacts.length);
  shadows.name = 'Floor contact shadows'; shadows.raycast=()=>{};
  contacts.forEach((m,i)=>shadows.setMatrixAt(i,m)); room.add(shadows);

  const coaxStock = createExpansionFinish('rubber',0x292a27);
  const coil: [number,number,number][] = [[rig.position.x+.16,.18,rig.position.z-.15],[10.98,.024,.13]];
  for (let i=0; i<=70; i++) {
    const angle = i*2*Math.PI/23;
    coil.push([10.98+.25*Math.cos(angle)-i*.0016, .012+i*.00017, -.18+.18*Math.sin(angle)]);
  }
  coil.push([10.67,.016,-.45],[10.88,.014,-.77],[11.30,.014,-.96],[11.55,.035,-1.25]);
  wire(room,'Coiled floor coax',coil,.009,coaxStock);
  box(room,'Floor conduit gland',.078,.087,.15,iron,11.555,.045,-1.25,.012);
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
    phosphorBounce.intensity=.24*screenLevel;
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
