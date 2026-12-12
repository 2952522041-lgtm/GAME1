import * as THREE from 'three';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameApp } from '../src/game/GameApp';
import { EXPANSION_DOCUMENTS, EXPANSION_HINTS, EXPANSION_WAYPOINTS as W, type ExpansionWaypointId } from '../src/data/expansionData';
import { ACT5_ENDING_DURATIONS, crossedAct5Cues, sampleAct5Ending, type Act5EndingType } from '../src/graphics/act5Choreography';
import { getAct5EndingScene } from '../src/systems/act5Engine';
import { CASE_ARCHIVE_KEY, loadCaseArchive } from '../src/systems/dossierArchive';
import { loadGameState, restoreExpansion, SAVE_KEY, saveGameState } from '../src/systems/saveSystem';
import { attemptExitEscape, chooseBulkheadSeal, collectKeyItem, createInitialGameState, discoverDocument,
  mountExitWheel, tryOpenSecretStash, tryUnlockArchiveCabinet, triggerAct3Blackout } from '../src/systems/storyEngine';
import type { BulkheadChoice, GameState } from '../src/types';
import { ViewNode } from './helpers/viewNode';

// Use the actual application, including RAF dispatch, both worlds, DOM panels, canvas inspector,
// movement, raycasts and V2 storage. Only browser devices and the drawing surfaces are stand-ins.
vi.mock('three', async original => {
  const three = await original<typeof import('three')>();
  return { ...three, WebGLRenderer: class {
    domElement = canvas(); shadowMap = {}; render() {} setSize() {} setClearColor() {}
    setPixelRatio() {} getPixelRatio() { return 1; } setAnimationLoop() {} forceContextLoss() {} dispose() {}
  }, PMREMGenerator: class { fromScene() { return new three.WebGLRenderTarget(8,8); } dispose() {} } };
});
class Element extends ViewNode {
  disabled = false;
  parentElement?: Element;
  override append(...nodes: Element[]) {
    for (const node of nodes) node.parentElement = this;
    super.append(...nodes);
  }
  appendChild(node: Element) { this.append(node); return node; }
  replaceChildren(...nodes: Element[]) { this.children = []; this.textContent = ''; this.append(...nodes); }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(node => node !== this); }
  override set innerHTML(html: string) {
    super.innerHTML = html;
    if (html.includes('class="js-case-count"')) {
      const count = new Element('span'); count.className = 'js-case-count'; this.append(count);
    }
  }
  override click() { if (!this.disabled) super.click(); }
}
class Canvas extends Element {}
const doc = Object.assign(new EventTarget(), { defaultView: new EventTarget(),
  createElement: (tag: string) => tag === 'canvas' ? canvas() : new Element(tag),
  createElementNS: (_ns: string, tag: string) => new Element(tag) });
function canvas(): HTMLCanvasElement {
  const node = Object.assign(new Canvas('canvas'), { ownerDocument: doc, width: 300, height: 150, clientWidth: 420, clientHeight: 280,
    getContext: () => ink });
  const pixels = (w: number, h: number) => ({ width:w, height:h, data:new Uint8ClampedArray(w*h*4) });
  const gradient = { addColorStop() {} };
  const ink: Record<string,unknown> = new Proxy({ canvas:node, createImageData:pixels,
    getImageData: (_x:number,_y:number,w:number,h:number) => pixels(w,h),
    createLinearGradient: () => gradient, createRadialGradient: () => gradient, measureText: (s:string) => ({width:s.length*8}),
  } as Record<string,unknown>, { get: (obj,k:string) => obj[k] ?? (() => {}) });
  return node as unknown as HTMLCanvasElement;
}
const store = new Map<string,string>();
let app: GameApp, root: Element;
const qa = () => window.__SUB07_DEBUG__!;
const state = () => qa().getState();
const outside = () => state().expansion!.act5!;
const frame = (seconds = .05) => app['tick'](app['lastFrameMs'] + seconds*1000);
const playFrames = (count: number) => { for (let i=0; i<count; i++) frame(); };
function key(code: string, down = true) {
  for (const target of [doc, window]) target.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup',
    {cancelable:true}), {code, repeat:false}));
}
function press(code: string) { key(code); key(code,false); }
function button(label: string, parent: ViewNode = root) {
  const hit = parent.querySelectorAll('button').find(n => n.text === label);
  expect(hit, label).toBeDefined();
  return hit!;
}
function clickText(fragment: string, parent: ViewNode = root) {
  const matches = parent.querySelectorAll('button').filter(n => n.text.includes(fragment));
  expect(matches.length, fragment).toBe(1);
  matches[0].click();
}
function continueFromTitle() {
  app['ui'].setHasSave(true);
  app['ui'].show('title', app['state']);
  button('继续上次调查').click();
}
function exitSave(route: Exclude<BulkheadChoice,'none'>, ledger = false): GameState {
  const initial = createInitialGameState();
  let game: GameState = { ...initial, started:true, act:4, currentRoom:'COR-02', playerPos:[18.02,1.65,0],
    playerYaw:-Math.PI/2, playerPitch:-.46, expansion:restoreExpansion(),
    zones:{...initial.zones,ZONE_EXIT_VALVE:true}, horror:{...initial.horror,act3Triggered:true,act3Survived:true} };
  if (route==='SEAL_BOTH' || ledger) {
    game = discoverDocument(game,'ITEM-ZHOU-REMAINS');
    game = tryOpenSecretStash(discoverDocument(game,'DOC-SCRATCH'));
  }
  game = chooseBulkheadSeal(mountExitWheel(collectKeyItem(game,'ITEM-WHEEL-MAIN')), route);
  return { ...game, activeDialogueId:null };
}
function crank(game: GameState) {
  expect(saveGameState(game)).toBe(true);
  continueFromTitle();
  frame();
  expect(app['target']?.def.kind).toBe('exit_door');
  key('KeyE');
  for (let i=0; i<37 && !app['endingSeq'] && !app['act5'].active; i++) frame(.1);
  key('KeyE',false);
}
function interact(site: ExpansionWaypointId, id: string, aim: THREE.Vector3, crouch = false) {
  const [x,,z] = W[site].position, floor = app['act5World']!.getGroundHeight(x,z);
  const eye: [number,number,number] = [x,floor + (crouch ? 1.05 : 1.65),z];
  const dir = aim.clone().sub(new THREE.Vector3(...eye)).normalize();
  qa().teleport!(eye,Math.atan2(-dir.x,-dir.z),Math.asin(dir.y));
  if (crouch) key('KeyC');
  frame(.016);
  expect(app['target']?.def.id, id).toBe(id);
  press('KeyE');
  if (crouch) key('KeyC',false);
}
const cabinet = () => interact('gate_cabinet','act5_gate_cabinet',new THREE.Vector3(40.50,3.18,1.55));
const gatePhone = () => interact('gate_phone','act5_gate_phone', new THREE.Vector3(36.9,2.81,-4.02));
const junction = () => interact('gate_junction','act5_gate_junction', new THREE.Vector3(34.92,2.83,-3.65));
const barrier = () => interact('road_barrier','act5_barrier', new THREE.Vector3(34.90,2.79,8.45));
function unlock(code: string) {
  const pad = root.querySelector('.exp-cab-pad');
  for (const digit of code) button(digit,pad).click();
  button('开锁',pad).click();
}
function pickCabinetProp(id: 'DOC-GU-STUB'|'ITEM-PLAYER-PHONE') {
  const meshName = id==='DOC-GU-STUB' ? 'Signed top copy' : 'Recessed olive LCD';
  const prop = app['act5World']!.interactables.find(o=>o.userData.interactable.id===id)!;
  interact('gate_cabinet',id,prop.getObjectByName(meshName)!.getWorldPosition(new THREE.Vector3()),true);
  expect(app['ui']['inspectViewer']?.scene.getObjectByName(id)).toBeDefined();
}
beforeAll(() => {
  vi.stubGlobal('document',doc);
  vi.stubGlobal('window',Object.assign(new EventTarget(), {innerWidth:800,innerHeight:600,devicePixelRatio:1,
    clearTimeout,setTimeout,location:{search:'?qa=1'},matchMedia:()=>({matches:true})}));
  vi.stubGlobal('localStorage',{ getItem:(k:string)=>store.get(k)??null, setItem:(k:string,v:string)=>store.set(k,v),
    removeItem:(k:string)=>store.delete(k) });
  vi.stubGlobal('HTMLCanvasElement',Canvas);
  vi.stubGlobal('Path2D',class { moveTo() {} lineTo() {} closePath() {} });
  vi.stubGlobal('ResizeObserver',class {observe() {} disconnect() {}});
  vi.stubGlobal('requestAnimationFrame',()=>1);
  vi.stubGlobal('cancelAnimationFrame',()=>{});
});
beforeEach(() => { store.clear(); root = new Element(); app = new GameApp(root as unknown as HTMLElement); app.completeStartup(); });
afterEach(() => { app.dispose(); vi.restoreAllMocks(); });
afterAll(() => vi.unstubAllGlobals());

describe('the EXIT-00 handoff', () => {
  it.each(['SEAL_CHEN','SEAL_BOTH'] as const)('cranks %s into a traversable yard and retains a valid V2 checkpoint', route => {
    // 02c: an underground investigation must not build the courtyard at startup.
    expect(app['act5World']).toBeNull();
    expect(app['act5WorldBuilds']).toBe(0);
    const horn = vi.spyOn(app['sound'],'playVanHornSignal');
    crank(exitSave(route));
    const yard = app['act5World']!;
    expect(app['act5WorldBuilds']).toBe(1);
    const bunker = app['world'];
    expect(state()).toMatchObject({ending:'none',horror:{escapeAlarmActive:false,stalker:{active:false}}, expansion:{act5:{active:true,route}}});
    expect(app['endingSeq']).toBeNull();
    expect(yard.root.visible).toBe(true);
    expect(app['scene'].getObjectByName('Rain at the mountain shaft')!.visible).toBe(false);
    expect(app['scene'].getObjectByName('Surface blast gate hinge')!.rotation.y).toBeCloseTo(Math.PI/2);
    for (const id of ['exit_door','Surface landing','Exit retaining wall'])
      expect(bunker.colliders.filter(box=>box.id===id).every(box=>!box.active)).toBe(true);
    expect(yard.colliders.every(box=>box.active)).toBe(true);
    expect(root.text).toContain('第五幕 · 井口雨夜');
    expect(root.text).toContain('走出井口。');
    expect(horn).toHaveBeenCalledTimes(1);
    expect(loadGameState()).toMatchObject({ version:2, ending:'none',expansion:{act5:{active:true,route}} });
    expect(loadCaseArchive().unlockedEndings).toEqual([route === 'SEAL_CHEN' ? 'true_dawn_escape' : 'secret_seal_both']);
  });
  it('retains both underground lenses and their original debriefs', () => {
    crank(exitSave('SEAL_SHEN'));
    expect(state().ending).toBe('bad_freed_killer');
    expect(app['endingSeq']?.ending).toBe('bad_freed_killer');
    expect(app['act5World']!.root.visible).toBe(false);
    frame(9); expect(app['ui'].current).toBe('ending');
    const dead = exitSave('SEAL_BOTH');
    dead.ending='bad_killed_underground'; dead.horror.injuries=2; dead.horror.escapeAlarmActive=false;
    expect(saveGameState(dead)).toBe(true);
    const underground = vi.spyOn(app['world'],'setEndingFrame');
    continueFromTitle();
    expect(underground.mock.calls.some(([f])=>f?.ending==='bad_killed_underground')).toBe(true);
    expect(app['act5World']!.root.visible).toBe(false);
    expect(loadCaseArchive().unlockedEndings).toEqual(['bad_freed_killer', 'bad_killed_underground']);
  });
  it('walks across the sill, all risers and the old landing stop, then restores a crouched tin-floor save', () => {
    crank(exitSave('SEAL_BOTH'));
    const footsteps = vi.spyOn(app['sound'],'playSurfaceFootstep'), concrete = vi.spyOn(app['sound'],'playFootstep');
    const rain = vi.spyOn(app['sound'],'updateEnvironment');
    qa().teleport!([18.02,1.65,-.70],-Math.PI/2,0);
    key('KeyW');
    const risers: number[] = [];
    for (let i=0; i<260 && app['player'].getPose().pos[0]<36; i++) {
      frame();
      const [x,y,z] = app['player'].getPose().pos;
      expect(y).toBeCloseTo(1.65+app['act5World']!.getGroundHeight(x,z),6);
      if (y>1.65 && y<3.47) risers.push(y);
    }
    key('KeyW',false);
    expect(risers.length).toBeGreaterThan(9);
    expect(risers).toEqual([...risers].sort((a,b)=>a-b));
    expect(state().currentRoom).toBe('GATE-09');
    expect(concrete.mock.calls.some(([surface,,floor])=>surface==='concrete' && floor!>0 && floor!<1.82)).toBe(true);
    expect(footsteps).toHaveBeenCalledWith('gravel',false);
    expect(footsteps).toHaveBeenCalledWith('tin',false);
    key('KeyC'); playFrames(28);
    expect(app['player'].getPose().pos[1]).toBeCloseTo(2.87,5);
    expect(app['persist']()).toBe(true);
    const saved = loadGameState()!;
    expect(saved.currentRoom).toBe('GATE-09');
    key('KeyC',false);
    continueFromTitle();
    expect(app['player'].getPose().pos).toEqual(saved.playerPos);
    expect(app['act5World']!.root.visible).toBe(true);
    expect(rain).toHaveBeenLastCalledWith(expect.objectContaining({zone:'guardhouse',vanRunning:true}));
    expect(app['world'].colliders.find(c=>c.id==='exit_door')!.active).toBe(false);
    qa().teleport!([25.6,3.47,-2.7],-Math.PI/2);
    key('KeyC'); key('KeyW'); playFrames(24); key('KeyW',false); key('KeyC',false);
    expect(footsteps).toHaveBeenCalledWith('mud',true);
    app['startNewInvestigation']();
    expect(app['player'].getPose().pos[1]).toBe(1.65);
    expect(app['act5World']!.root.visible).toBe(false);
    expect(app['world'].colliders.find(c=>c.id==='Surface landing')!.active).toBe(true);
    // 02c: repeated escapes inside one instance reuse the single courtyard build.
    expect(app['act5WorldBuilds']).toBe(1);
    qa().enterAct5!();
    expect(app['act5WorldBuilds']).toBe(1);
    expect(app['act5World']!.root.visible).toBe(true);
  });
  it('opens a pre-expansion V2 survival save at the crank', () => {
    const game = attemptExitEscape(exitSave('SEAL_CHEN'));
    delete game.expansion;
    expect(saveGameState(game)).toBe(true);
    continueFromTitle();
    expect(outside()).toMatchObject({active:true,route:'SEAL_CHEN',shenOutcome:'waiting'});
    expect(state().ending).toBe('none');
    expect(app['ui'].current).toBe('none');
  });
  it('resumes an active courtyard diversion when a legacy outer envelope still contains the underground ending', () => {
    const old = attemptExitEscape(exitSave('SEAL_BOTH'));
    const checkpoint = old.expansion!.act5!;
    Object.assign(checkpoint, { active: true, route: 'SEAL_BOTH', playerPos: W.yard_breaker.position, yardBreakerOff: true });
    checkpoint.vanPatrol.diversion = { source: 'yard_breaker', ticksLeft: 47, origin: W.driver_van.position };
    expect(saveGameState(old)).toBe(true);
    continueFromTitle();
    expect(app['ui'].current).toBe('none');
    expect(outside().vanPatrol).toEqual(checkpoint.vanPatrol);
    const [x, floor, z] = W.yard_breaker.position;
    expect(app['player'].getPose().pos).toEqual([x, floor + 1.65, z]);
    expect(loadGameState()?.ending).toBe('none');
  });
  it('restores the feet, telephone records and lamp circuit from a route-only Wave 6A snapshot', () => {
    const game = exitSave('SEAL_BOTH');
    const { active: _active, ...legacy } = game.expansion!.act5!;
    store.set(SAVE_KEY,JSON.stringify({ ...game, expansion:{ ...game.expansion, act5: {
      ...legacy, route:'SEAL_BOTH', playerPos:W.gate_phone.position, yardBreakerOff:true, gateLineConnected:true,
      guCallSource:'gate_phone', policeCall:'gate_phone' } } }));
    continueFromTitle();
    expect(app['ui'].current).toBe('none');
    expect(outside()).toMatchObject({active:true,policeCall:'gate_phone',evidence:expect.arrayContaining(['CLUE-GU-CALL','CLUE-110-CALLED'])});
    expect(state()).toMatchObject({currentRoom:'GATE-09',ending:'none',horror:{escapeAlarmActive:false}});
    expect(app['player'].getPose().pos[1]).toBeCloseTo(3.47);
    expect(app['act5World']!.root.getObjectByName('Sodium porch light')!.visible).toBe(false);
    expect(app['persist']()).toBe(true);
  });
});

describe('yard, evidence and phone circuits', () => {
  it('offers the awning dialogue by physical aim, pauses the patrol, and sends Shen and the driver to their marks', () => {
    qa().enterAct5!();
    const eye = new THREE.Vector3(23.2,3.47,-.5);
    const dir = new THREE.Vector3(23.22,3.26,-1.98).sub(eye).normalize();
    qa().teleport!(eye.toArray(),Math.atan2(-dir.x,-dir.z),Math.asin(dir.y));
    frame();
    expect(app['target']?.def.id).toBe('act5_shen_rain');
    press('KeyE');
    expect(root.querySelector('.dialogue-dock').text).toContain('沈岚');
    const patrol = outside().vanPatrol;
    key('KeyW'); playFrames(6); key('KeyW',false);
    expect(outside().vanPatrol).toEqual(patrol);
    expect(eye.distanceTo(new THREE.Vector3(...app['player'].getPose().pos))).toBeLessThan(1e-8);
    const clang = vi.spyOn(app['sound'],'playWrenchDrumClang');
    press('Digit1');
    clickText('松林那条路'); clickText('给她让开手');
    expect(outside().shenOutcome).toBe('distracted_driver');
    expect(clang).toHaveBeenCalledWith(W.fuel_drums.position);
    frame();
    expect(app['act5World']!.interactables.some(o=>o.name==='act5_shen_rain')).toBe(false);
    const breaker = vi.spyOn(app['sound'],'playYardBreakerTrip');
    interact('yard_breaker','act5_yard_breaker',new THREE.Vector3(27.25,2.75,6.46));
    frame();
    expect(outside().vanPatrol.diversion?.source).toBe('yard_breaker');
    expect(app['act5World']!.root.getObjectByName('Sodium porch light')!.visible).toBe(false);
    expect(breaker).toHaveBeenCalledTimes(1);
    interact('fuel_drums','act5_fuel_drums',new THREE.Vector3(28.57,2.35,4.20),true);
    expect(root.text).toContain('桶沿挡住了手电');
    interact('fuel_drums','act5_fuel_drums',new THREE.Vector3(28.57,2.35,4.20));
    expect(outside().vanPatrol.diversion?.source).toBe('fuel_drums');
    expect(clang).toHaveBeenCalledTimes(2);
  });
  it('accepts the loft key and the spare traded for ledger proof on separate runs', () => {
    const game = exitSave('SEAL_CHEN',true);
    game.expansion!.loft!.collectedLoftItems.push('ITEM-GATE-KEY');
    crank(game);
    qa().teleport!([24.85,3.47,-.45]);
    frame(); clickText('给她让路');
    cabinet(); button('使用三号柜黄铜钥匙开锁').click();
    expect(outside().gateCabinetUnlocked).toBe(true);
    expect(app['ui']['inspectViewer']?.scene.getObjectByName('DOC-GU-STUB')).toBeDefined();
    crank(exitSave('SEAL_CHEN',true));
    qa().teleport!([24.85,3.47,-.45]); frame();
    clickText('翻到她按手印'); clickText('把钥匙留下');
    expect(outside()).toMatchObject({shenOutcome:'traded_key',evidence:expect.arrayContaining(['ITEM-GATE-KEY'])});
    press('Tab');
    const keyCard = root.querySelectorAll('.evidence-card').find(card=>card.text.includes('山口值班亭三号铁柜钥匙'));
    expect(keyCard?.text).toContain('SUR-08 · 实物');
    // 06b: the dossier closes with Esc; a second Tab would walk its controls instead.
    press('Escape');
    cabinet(); button('使用三号柜黄铜钥匙开锁').click();
    expect(loadGameState()?.expansion?.act5?.gateCabinetUnlocked).toBe(true);
  });
  it('turns off the actual lamp as well as the checkpoint when the blackout response says to hide', () => {
    const cut = triggerAct3Blackout({ ...createInitialGameState(), started: true, flashlightMode: 'white' });
    expect(saveGameState(cut)).toBe(true);
    continueFromTitle();
    press('Digit1');
    expect(app['player'].flashlightMode).toBe('off');
    expect(loadGameState()).toMatchObject({ flashlightMode: 'off', activeDialogueId: null });
  });

  it('matches a spoken name to the photograph and files an emergency recording without the ledger', () => {
    const game = discoverDocument(tryUnlockArchiveCabinet(exitSave('SEAL_CHEN'), '0419'), 'DOC-PHOTO');
    crank(game);
    qa().teleport!([24.85,3.47,-.45]); frame();
    clickText('把那张相片'); clickText('把钥匙留下');
    junction(); gatePhone(); button('接听').click();
    clickText('三年前的夜班'); clickText('04号上椅子'); clickText('小梅。');
    continueFromTitle();
    clickText('怎么找到山口'); button('挂断').click();
    press('Tab'); clickText('记录仪摘录');
    expect(root.querySelector('.rec-quote').text).toContain('蓝线');
    clickText('王磊', root.querySelector('.rec-options'));
    expect(root.querySelector('.rec-feedback').text).toContain('对不上');
    clickText('拍立得', root.querySelector('.rec-options'));
    expect(loadGameState()?.expansion?.act5?.priority).toBe('ACT5_GU_POSTER');
    button('撤下这段').click();
    expect(outside().priority).toBeNull();
    clickText('拍立得', root.querySelector('.rec-options'));
    press('Escape'); continueFromTitle();
    gatePhone(); button('拨打 110 报警').click();
    expect(root.querySelector('.exp-lcd').text).toContain('右脚鞋尖');
    button('收起').click(); press('Tab');
    expect(root.querySelectorAll('.rec-option')).toHaveLength(0);
    press('Escape'); barrier();
    expect(outside().ending).toBe('act5_full_reckoning');
    frame(12);
    expect(root.querySelector('.ending-story').text).toContain('罗冬梅');
    expect(root.querySelector('.ending-story').text).not.toContain('总账');
    expect(loadCaseArchive().runs.at(-1)?.reported).toBe('ACT5_GU_POSTER');
    root.querySelector('.js-archive-gallery').click();
    expect(root.querySelector('.ag-pages').text).toContain('罗冬梅');
  });

  it('uses 0919, inspects both real props, resumes Gu’s evidence branches and reports from the ridge', () => {
    const game = exitSave('SEAL_CHEN',true);
    game.expansion!.loft!.discoveredLoftDocs.push('DOC-GU-DISPATCH');
    crank(game);
    qa().teleport!([24.85,3.47,-.45]); frame(); clickText('给她让路');
    barrier();
    expect(outside().ending).toBe('none');
    expect(root.text).toContain('路口铁栅锁着');
    cabinet(); unlock('1111');
    expect(root.text).toContain('拨轮没咬合'); expect(outside().gateCabinetUnlocked).toBe(false);
    unlock('0919'); press('Escape'); playFrames(20);
    const yard = app['act5World']!;
    expect(yard.root.getObjectByName('Compartment 3 hinge')!.rotation.y).toBeCloseTo(-1.92,2);
    expect(yard.root.getObjectByName('Compartment 2 hinge')!.rotation.y).toBe(0);
    pickCabinetProp('DOC-GU-STUB'); press('Escape');
    const ring = vi.spyOn(app['sound'],'playFeaturePhoneRing');
    pickCabinetProp('ITEM-PLAYER-PHONE');
    expect(ring).toHaveBeenCalledOnce(); expect(root.text).toContain('[P]');
    const transcript = root.querySelector('.js-inspect-transcript').text;
    for (const detail of ['许明 / 灰夹克', '信号', '[P]']) expect(transcript).toContain(detail);
    expect(root.querySelectorAll('.js-uv-btn')).toHaveLength(0);
    press('KeyU'); expect(app['ui']['inspectUvOn']).toBe(false);
    press('KeyP'); expect(root.text).toContain('来电：顾先生');
    const patrol = outside().vanPatrol;
    playFrames(8); expect(outside().vanPatrol).toEqual(patrol);
    button('接听').click(); clickText('山口交接'); clickText('十九号前后停车十分钟');
    expect(outside().activeDialogueId).toBe('ACT5_GU_EARLY');
    continueFromTitle(); expect(app['ui'].current).toBe('feature_phone');
    expect(root.text).toContain('十四号的班'); clickText('我还有一件');
    clickText('山口交接'); clickText('底联上三个字'); expect(root.text).toContain('底联不出柜');
    clickText('我还有一件'); clickText('你要我留下什么'); clickText('钱退给你');
    press('KeyP'); expect(root.text).toContain('搜寻网络'); button('收起').click();
    qa().teleport!([8,6.75,-1]); frame(); press('KeyP');
    expect(state().currentRoom).toBe('LOFT-08');
    expect(root.querySelector('.exp-lcd').text).toContain('搜寻网络'); button('收起').click();
    interact('ridge_signal','act5_ridge_signal',new THREE.Vector3(32.07,2.76,-8.60));
    const tone = vi.spyOn(app['sound'],'playFeaturePhoneKey'), connect=vi.spyOn(app['sound'],'playEmergency110Connect');
    for (const digit of '110') button(digit,root.querySelector('.exp-phone-pad')).click();
    button('拨打 110 报警').click();
    expect(tone.mock.calls.flat()).toEqual(['1','1','0']); expect(connect).toHaveBeenCalledOnce();
    expect(outside().policeCall).toBe('ridge_signal'); expect(root.text).toContain('110 · 已接通');
    button('收起').click(); press('Tab');
    for (const label of [EXPANSION_DOCUMENTS['DOC-GU-STUB'].title,'许明被扣的手机','顾承安的来电','110 接警记录'])
      expect(root.querySelectorAll('.evidence-card').some(card=>card.text.includes(label))).toBe(true);
    const dispatch = root.querySelectorAll('.evidence-card').find(card=>card.text.includes('110 接警记录'));
    expect(dispatch?.text).toContain('SUR-08 · 接警');
    clickText('展开三级温和提示');
    const hint=EXPANSION_HINTS.find(h=>h.id==='outside-line')!;
    button('解锁第 1 级提示',root.querySelectorAll('.hint-card').find(card=>card.text.includes(hint.title))).click();
    expect(root.text).toContain(hint.tier1);
    expect(loadGameState()?.hintLevelsUnlocked[hint.id]).toBe(1);
    press('Escape'); barrier(); expect(outside().ending).toBe('act5_full_reckoning');
    expect(app['endingSeq']?.ending).toBe('act5_full_reckoning');
    frame(8); expect(root.querySelector('.ending-stats').text).toContain('松脊手机');
    expect(loadCaseArchive().runs.at(-1)).toMatchObject({ endingId: 'act5_full_reckoning', act5Reached: true,
      evidenceIds: expect.arrayContaining(['DOC-GU-STUB', 'ITEM-PLAYER-PHONE', 'DOC-LEDGER']) });
  });
  it('repairs the landline, declines Gu and reaches the witness ending without a handset or a loft raid', () => {
    qa().enterAct5!(); qa().teleport!([24.85,3.47,-.45]); frame(); clickText('给她让路');
    gatePhone(); expect(root.text).toContain('外线已断');
    expect((button('拨打 110 报警') as Element).disabled).toBe(true); press('Escape');
    junction(); gatePhone(); button('接听').click(); button('挂断').click();
    gatePhone(); button('拨打 110 报警').click(); button('收起').click();
    expect(outside()).toMatchObject({gateLineConnected:true,guCallSource:'gate_phone',policeCall:'gate_phone'});
    barrier(); expect(outside().ending).toBe('act5_dawn_witness');
    frame(7); expect(root.querySelector('.ending-title').text).toBe('破晓证人');
    expect(loadCaseArchive().unlockedEndings).toContain('act5_dawn_witness');
    expect(outside().evidence).not.toContain('ITEM-PLAYER-PHONE');
  });
  it('plays the van ending immediately when the player accepts the money', () => {
    qa().openFeaturePhone!(); button('接听').click(); clickText('你要我留下什么');
    expect(root.querySelector('.exp-lcd').text).not.toContain('钱退给你');
    clickText('说收到');
    expect(outside()).toMatchObject({ending:'act5_hushed_disappearance',hushCause:'money'});
    expect(app['endingSeq']?.ending).toBe('act5_hushed_disappearance');
    frame(6.5); expect(root.querySelector('.ending-story').text).toContain('许明说了声收到');
    continueFromTitle(); expect(root.querySelector('.ending-title').text).toBe('山路湿滑');
  });
  it('lets the double-seal witness wait at the locked barrier for the dawn patrol', () => {
    crank(exitSave('SEAL_BOTH'));
    barrier(); frame(7.5);
    expect(outside()).toMatchObject({ending:'act5_full_reckoning',gateCabinetUnlocked:false,policeCall:null});
    expect(root.querySelector('.ending-story').text).toContain('巡山的人照例下来查锁');
    expect(root.querySelector('.ending-story').text).toContain('三格柜还锁着');
  });
  it('warns before a capture, moves the controller to the ditch, and starts the van ending on a second grab', () => {
    qa().enterAct5!('SEAL_BOTH');
    const hit = vi.spyOn(app['sound'],'playHorrorEvent'), boots=vi.spyOn(app['sound'],'playDriverFootstep');
    const expose = () => {
      qa().teleport!([31.1,3.47,5.85],Math.atan2(-2.4,-.65));
      app['player'].setFlashlightMode('white');
    };
    expose(); playFrames(40);
    expect(root.querySelector('.exp-hud').text).toContain('伏低隐蔽');
    for (let i=0; i<64 && !outside().vanPatrol.catches; i++) frame(.1);
    expect(outside().vanPatrol.catches).toBe(1);
    expect(app['fieldHorror'].injuries).toBe(1);
    expect(app['player'].getPose().pos[0]).toBe(W.drainage_ditch.position[0]);
    expect(boots).toHaveBeenCalled();
    expect(loadGameState()?.expansion?.act5?.vanPatrol.catches).toBe(1);
    // Wait in cover for the next pass by the van.
    for (let i=0; i<310 && outside().vanPatrol.loopTick!==0; i++) frame(.1);
    expect(outside().vanPatrol.loopTick).toBe(0);
    expose();
    for (let i=0; i<70 && !app['endingSeq']; i++) frame(.1);
    expect(outside()).toMatchObject({ending:'act5_hushed_disappearance',hushCause:'caught',vanPatrol:{catches:2}});
    expect(hit.mock.calls.filter(([e])=>e.type==='stalker_grab_hit')).toHaveLength(2);
    frame(6.5); expect(root.querySelector('.ending-story').text).toContain('攥住了夹克');
  });
});

describe('QA entry points and the outdoor debrief', () => {
  it('opens the gallery from title and debrief, previews live evidence, and clears only confirmed receipts', () => {
    const game = exitSave('SEAL_BOTH');
    expect(saveGameState(game)).toBe(true);
    button('案卷归档 (0 / 7)').click();
    expect(app['ui'].current).toBe('archive_gallery');
    clickText('案发时间轴');
    expect(root.querySelector('.ag-pages').text).toContain('周海的腕表停走');
    expect(store.has(CASE_ARCHIVE_KEY)).toBe(false);
    press('Escape'); expect(app['ui'].current).toBe('title');
    qa().openArchiveGallery!();
    clickText('关闭'); expect(app['ui'].current).toBe('title');

    crank(game); barrier(); frame(8);
    expect(loadCaseArchive().unlockedEndings).toEqual(['secret_seal_both', 'act5_full_reckoning']);
    continueFromTitle();
    expect(loadCaseArchive().totalRuns).toBe(2);
    const checkpoint = store.get(SAVE_KEY);
    button('案卷归档 (2 / 7)').click();
    expect(root.querySelectorAll('.ag-filed')).toHaveLength(2);
    button('清空档案记录').click();
    expect(loadCaseArchive().totalRuns).toBe(2);
    button('取消').click(); press('Escape');
    expect(app['ui'].current).toBe('ending');
    button('案卷归档 (2 / 7)').click();
    button('清空档案记录').click(); button('确认清空').click();
    expect(store.has(CASE_ARCHIVE_KEY)).toBe(false);
    expect(store.get(SAVE_KEY)).toBe(checkpoint);
    clickText('关闭'); expect(app['ui'].current).toBe('ending');
    expect(button('案卷归档 (0 / 7)')).toBeDefined();
  });

  it('keeps a newer title slot byte-for-byte when checking Continue, opening the gallery or handling a stale Continue click', () => {
    app.dispose();
    const raw = '  ' + JSON.stringify({ version: 3, campaign: { shift: 7 } }, null, 2) + '\n';
    store.set(SAVE_KEY, raw);
    root = new Element();
    app = new GameApp(root as unknown as HTMLElement);
    app.completeStartup();
    expect(root.querySelectorAll('button').some(b => b.text.includes('继续'))).toBe(false);
    button('案卷归档 (0 / 7)').click(); press('Escape');
    app['continueSavedInvestigation']();
    expect(app['ui'].current).toBe('title');
    expect(store.get(SAVE_KEY)).toBe(raw);
  });

  it('starts the bodycam at 04:12 at the sill and resumes its active-play seconds inside the tin guardhouse', () => {
    crank({ ...exitSave('SEAL_BOTH'), elapsedSec: 3500 });
    frame();
    const clock = () => app['ui']['hudClock'].textContent;
    expect(clock()).toBe('2004-11-15 04:12:00');
    qa().teleport!([30.25, 3.47, -4.7]); playFrames(30);
    expect(clock()).toBe('2004-11-15 04:12:01');
    expect(root.querySelector('.exp-hud').text).toContain('暴雨掩护中');
    qa().teleport!([37.6, 3.47, -2.8]); frame();
    expect(state().currentRoom).toBe('GATE-09');
    expect(root.querySelector('.exp-hud').text).not.toContain('暴雨掩护中');
    expect(app['persist']()).toBe(true);
    const elapsed = outside().elapsedSec;
    press('Escape'); playFrames(35);
    expect(outside().elapsedSec).toBe(elapsed);
    continueFromTitle(); expect(clock()).toBe('2004-11-15 04:12:01');
    playFrames(20); expect(clock()).toBe('2004-11-15 04:12:02');
  });

  it('operates the unpowered ISO-06 release with E on its inner face, walks out, and finds the outer face locked again', () => {
    qa().startNew!();
    const door = app['world'].colliders.find(b => b.id === 'door_iso')!;
    qa().teleport!([5.8, 1.65, -10], Math.PI / 2); frame();
    expect(app['target']?.def.id).toBe('door_iso');
    press('KeyE'); playFrames(16); expect(door.active).toBe(true);
    qa().teleport!([4.42, 1.65, -10], -Math.PI / 2); frame();
    expect(app['target']?.def.id).toBe('door_iso');
    expect(root.text).toContain('机械解锁柄');
    press('KeyE'); playFrames(16); expect(door.active).toBe(false);
    key('KeyW'); playFrames(16); key('KeyW', false);
    expect(app['player'].getPose().pos[0]).toBeGreaterThan(5.44);
    expect(door.active).toBe(true);
    key('KeyS'); playFrames(26); key('KeyS', false);
    expect(app['player'].getPose().pos[0]).toBeGreaterThanOrEqual(5.4349);
    expect(state().zones.ZONE_ISO).toBe(false);
  });

  it('transcribes each illuminated face of the loft binder and records the gate sketch on the reverse', () => {
    qa().enterLoft!(); qa().setLoftState!({ discoveredLoftDocs: ['DOC-LOFT-LOG'] });
    let callback: FrameRequestCallback, now = performance.now();
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(cb => { callback = cb; return 1; });
    const develop = () => { for (let i = 0; i < 70; i++) callback(now += 20); };
    qa().openInspectExpansion!('DOC-LOFT-LOG');
    press('KeyU'); develop();
    const transcript = () => root.querySelector('.js-inspect-transcript').text;
    expect(transcript()).toContain('赵　王　许');
    expect(transcript()).not.toContain('请翻至背面照射紫外灯');
    expect(transcript()).not.toContain('6720319');
    expect(state().expansion?.loft?.logReadUnderUv).toBe(false);
    button('翻转背面').click(); develop();
    expect(transcript()).toContain('6720319');
    expect(state().expansion?.loft?.logReadUnderUv).toBe(true);
  });

  it.each(['SEAL_CHEN','SEAL_BOTH'] as const)('enters %s from the title facing into the courtyard', route => {
    expect(app['ui'].current).toBe('title');
    qa().enterAct5!(route);
    expect(app['ui'].current).toBe('none');
    expect(state()).toMatchObject({started:true,ending:'none',currentRoom:'SUR-08',expansion:{act5:{route,active:true}}});
    expect(app['player'].getPose().pos[1]).toBeCloseTo(3.47);
    expect(app['camera'].getWorldDirection(new THREE.Vector3()).x).toBeGreaterThan(.8);
    expect(store.has(SAVE_KEY)).toBe(false);
    expect(app['persist']()).toBe(true);
  });
  it('opens a usable cabinet directly from the title', () => {
    qa().openGateCabinet!();
    expect(app['ui'].current).toBe('gate_cabinet');
    expect(state().currentRoom).toBe('GATE-09');
    unlock('0919');
    expect(outside().gateCabinetUnlocked).toBe(true);
  });
  it.each([['incoming_gu','来电：顾先生'],['signal_search','搜寻网络'],['dial_110','紧急呼叫']] as const)
  ('opens the %s device from the title', (mode,label) => {
    qa().openFeaturePhone!(mode);
    expect(app['ui'].current).toBe('feature_phone'); expect(root.querySelector('.exp-lcd').text).toContain(label);
    if (mode==='dial_110') expect((button('拨打 110 报警') as Element).disabled).toBe(false);
  });
  it.each(Object.keys(ACT5_ENDING_DURATIONS) as Act5EndingType[])('plays every shot and sound edge of %s once', ending => {
    qa().enterAct5!();  // the yard exists only after an activation (02c)
    const yard = vi.spyOn(app['act5World']!,'applyEndingFrame'), lens=vi.spyOn(app['bodycam'],'update');
    const sound = app['sound'];
    const siren=vi.spyOn(sound,'playDawnSirens'), pickup=vi.spyOn(sound,'playEmergency110Connect'),
      shutdown=vi.spyOn(sound,'playBodycamPowerOff'), slam=vi.spyOn(sound,'playAirlockTrapSlam'), rev=vi.spyOn(sound,'playVanEngineRev');
    const lamps=vi.spyOn(sound,'playFlashlightClick'), step=vi.spyOn(sound,'playEndingBoot');
    qa().playAct5Ending!(ending,.3);
    const preview=sampleAct5Ending(ending,.3);
    expect(yard.mock.lastCall![0]).toEqual(preview);
    expect(app['camera'].getWorldPosition(new THREE.Vector3()).toArray()).toEqual([preview.camera.x,preview.camera.y,preview.camera.z]);
    expect(app['camera'].rotation.y).toBe(preview.camera.yaw); expect(app['camera'].fov).toBe(preview.fov);
    press('Space'); expect(app['endingSeq']).not.toBeNull();
    for (const seconds of [.41,1.39,1.18,1.9,.42,2.5]) frame(seconds);
    expect(app['ui'].current).toBe('ending');
    expect(loadCaseArchive().unlockedEndings).toContain(ending);
    const sounds = { siren_rise:siren.mock.invocationCallOrder.filter((_,i)=>siren.mock.calls[i][0]>0),
      van_headlights_kill:lamps.mock.invocationCallOrder, bodycam_off:shutdown.mock.invocationCallOrder,
      phone_110_connect:pickup.mock.invocationCallOrder, shen_vanish:step.mock.invocationCallOrder,
      van_door_slam:slam.mock.invocationCallOrder, engine_rev:rev.mock.invocationCallOrder };
    const heard = Object.entries(sounds).flatMap(([cue,orders])=>orders.map(order=>({cue,order}))).sort((a,b)=>a.order-b.order);
    expect(heard.map(hit=>hit.cue)).toEqual(crossedAct5Cues(ending,.3,ACT5_ENDING_DURATIONS[ending]));
    expect(siren).toHaveBeenCalledTimes(Number(ending!=='act5_hushed_disappearance'));
    expect(shutdown).toHaveBeenCalledTimes(Number(ending==='act5_full_reckoning'));
    expect(pickup).toHaveBeenCalledTimes(Number(ending==='act5_dawn_witness'));
    expect(rev).toHaveBeenCalledTimes(Number(ending==='act5_hushed_disappearance'));
    expect(slam).toHaveBeenCalledTimes(Number(ending==='act5_hushed_disappearance'));
    expect(lens.mock.lastCall![1]).toEqual(sampleAct5Ending(ending,ACT5_ENDING_DURATIONS[ending]));
    const story=getAct5EndingScene(outside())!;
    for (const line of [story.title,...story.lines]) expect(root.querySelector('.ending-story').text).toContain(line);
    expect(root.querySelector('.ending-stats').text).toContain('LOFT-08'); expect(root.querySelector('.ending-stats').text).toContain('GATE-09');
    expect(store.has(SAVE_KEY)).toBe(false);
  });
  it('04b stops presenting the field while a document is under the loupe and restores it on exit', () => {
    qa().startNew!();
    const renders = vi.spyOn(app['renderer'], 'render');
    playFrames(4);
    const before = renders.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    // Field entry: open the work order straight from the desk.
    qa().openOverlay!('inspect', 'DOC-ORDER');
    playFrames(8);
    // The covered main scene keeps its last frame; only the loupe itself draws.
    expect(renders.mock.calls.length).toBe(before);
    expect(app['ui']['inspectViewer']?.['running']).toBe(true);
    press('Escape');
    playFrames(3);
    expect(renders.mock.calls.length).toBeGreaterThan(before);
    // A second inspection freezes presentation again; each exit resumes it.
    qa().openOverlay!('inspect', 'DOC-ORDER');
    playFrames(3);
    expect(app['ui'].current).toBe('inspect');
    const frozen = renders.mock.calls.length;
    press('Escape');
    expect(app['ui'].current).toBe('none');
    playFrames(2);
    expect(renders.mock.calls.length).toBeGreaterThan(frozen);
  });

  it('R1b restores a SUR-08 checkpoint in a fresh instance after the saving instance is destroyed', () => {
    // Instance A reaches the courtyard and files a surface checkpoint.
    crank(exitSave('SEAL_CHEN'));
    qa().teleport!([25.6, 3.47, -2.7], -Math.PI / 2);
    frame();
    expect(app['persist']()).toBe(true);
    const saved = loadGameState()!;
    expect(saved.currentRoom).toBe('SUR-08');
    app.dispose();
    // Instance B boots from the title with only the slot surviving (a page refresh).
    root = new Element();
    app = new GameApp(root as unknown as HTMLElement);
    app.completeStartup();
    expect(app['act5WorldBuilds']).toBe(0);
    button('继续上次调查').click();
    expect(app['act5WorldBuilds']).toBe(1);
    expect(app['ui'].current).toBe('none');
    expect(state().currentRoom).toBe('SUR-08');
    expect(app['player'].getPose().pos).toEqual(saved.playerPos);
    // The restored investigator can walk and use a nearby yard fixture.
    key('KeyW'); playFrames(12); key('KeyW', false);
    expect(app['player'].getPose().pos[0]).toBeGreaterThan(saved.playerPos[0] + .1);
    interact('yard_breaker', 'act5_yard_breaker', new THREE.Vector3(27.25, 2.75, 6.46));
    expect(outside().yardBreakerOff).toBe(true);
    // Re-reading the same slot inside this instance keeps the single courtyard build.
    expect(app['persist']()).toBe(true);
    continueFromTitle();
    expect(app['act5WorldBuilds']).toBe(1);
    expect(app['ui'].current).toBe('none');
    expect(app['player'].getPose().pos[1]).toBeCloseTo(3.47, 5);
  });

  it.each(['Space','click'])('skips with %s after 1.5 seconds without playing future cues', input => {
    const pressSkip = () => input==='Space' ? press('Space')
      : app['renderer'].domElement.dispatchEvent(Object.assign(new Event('mousedown'),{button:0}));
    const off=vi.spyOn(app['sound'],'playBodycamPowerOff');
    qa().playAct5Ending!('act5_full_reckoning',1.49);
    pressSkip(); expect(app['endingSeq']).not.toBeNull();
    frame(.02); pressSkip();
    expect(off).not.toHaveBeenCalled();
    expect(app['ui'].current).toBe('ending');
    button('重新开始夜班清场').click();
    expect(state()).toMatchObject({act:1,ending:'none',expansion:{act5:{active:false,ending:'none'}}});
    expect(app['camera'].fov).toBe(68); expect(app['renderer'].toneMappingExposure).toBe(1.02);
  });
});
