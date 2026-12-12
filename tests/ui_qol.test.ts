import * as THREE from 'three';
import { createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameApp, FloorFpsController } from '../src/game/GameApp';
import { sampleAct5Ending } from '../src/graphics/act5Choreography';
import { BODYCAM_EXPOSURE } from '../src/graphics/bodycamPost';
import { createInitialAct5State } from '../src/systems/act5Engine';
import { loadCaseArchive, recordRunOutcome, saveCaseArchive } from '../src/systems/dossierArchive';
import { SAVE_KEY, loadGameState } from '../src/systems/saveSystem';
import { createInitialGameState, discoverDocument } from '../src/systems/storyEngine';
import { DEFAULT_USER_SETTINGS, type GameState } from '../src/types';
import { OverlayManager, type OverlayCallbacks } from '../src/ui/overlays';
import { ViewNode } from './helpers/viewNode';

const SETTINGS_KEY = 'station_sub07_v2_settings';

// Keep the real cameras, rooms, overlay callbacks, keyboard handling and V2 storage.
vi.mock('three', async original => {
  const three = await original<typeof import('three')>();
  return { ...three, WebGLRenderer: class {
    domElement = new Canvas('canvas');
    shadowMap = {};
    setSize() {} setClearColor() {} setPixelRatio() {} getPixelRatio() { return 1; }
    setAnimationLoop() {} render() {} dispose() {}
  }, PMREMGenerator: class {
    fromScene() { return new three.WebGLRenderTarget(8, 8); }
    dispose() {}
  } };
});

class Element extends ViewNode {
  value = '';
  title = '';
  min = '';
  max = '';
  step = '';
  parentElement?: Element;
  get ownerDocument() { return document; }
  override append(...nodes: Element[]) {
    for (const node of nodes) node.remove();
    super.append(...nodes);
    for (const node of nodes) node.parentElement = this;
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
  focus() { focused = this; }
}
class Canvas extends Element {
  width = 300;
  height = 150;
  clientWidth = 640;
  clientHeight = 360;
  private ink: Record<string, unknown>;
  constructor(tag: string) {
    super(tag);
    const pixels = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
    const gradient = () => ({ addColorStop() {} });
    this.ink = new Proxy<Record<string, unknown>>({ canvas: this, createImageData: pixels,
      getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w, h),
      createLinearGradient: gradient, createRadialGradient: gradient, measureText: (s: string) => ({ width: s.length * 8 }),
    }, { get: (methods, key: string) => methods[key] ?? (() => {}) });
  }
  getContext() { return this.ink; }
}

const entries = new Map<string, string>();
let focused: Element | null;
const mounted: { dispose(): void }[] = [];
beforeEach(() => {
  entries.clear();
  focused = null;
  const win = Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 720, location: { search: '?qa' },
    clearTimeout, setTimeout, matchMedia: () => ({ matches: true }) });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { defaultView: win,
    createElement: (tag: string) => tag === 'canvas' ? new Canvas(tag) : new Element(tag),
    createElementNS: (_ns: string, tag: string) => new Element(tag) }));
  vi.stubGlobal('localStorage', { getItem: (k: string) => entries.get(k) ?? null,
    setItem: (k: string, v: string) => entries.set(k, v), removeItem: (k: string) => entries.delete(k) });
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} closePath() {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  for (const view of mounted.splice(0)) view.dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function game() {
  const root = new Element(), app = new GameApp(root as unknown as HTMLElement);
  app.completeStartup();
  mounted.push(app);
  return { root, app };
}
function panel(callbacks: Partial<OverlayCallbacks> = {}) {
  const root = new Element(), ui = new OverlayManager(root as unknown as HTMLElement, callbacks as OverlayCallbacks);
  mounted.push(ui);
  return { root, ui };
}
function button(root: ViewNode, name: string) {
  const key = root.querySelectorAll('button').find(node => node.text === name || node.getAttribute('aria-label') === name);
  expect(key, name).toBeDefined();
  return key!;
}
function press(code: string) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { code, repeat: false });
  window.dispatchEvent(event);
  return event;
}
function pause(root: ViewNode) {
  button(root, '开始夜班清场').click();
  press('Escape');
}
function range(root: ViewNode, label: string) {
  const row = root.querySelectorAll('.setting-row').find(node => node.querySelector('label')?.text === label)!;
  const input = row.querySelector('input') as Element, output = row.querySelector('output');
  return { row, input, output, set(value: number) { input.value = String(value); input.dispatchEvent(new Event('input')); } };
}

describe('preferences and the pause menu', () => {
  it('bounds the title drift around the watch-office pose and settles exactly on the first reduced-motion frame', () => {
    const { app } = game(), camera = app['camera'];
    const rest = new THREE.PerspectiveCamera();
    rest.rotation.order = 'YXZ';
    rest.position.set(-.6, 1.58, 2.35); rest.lookAt(.1, 1.48, -5.2);
    const travel = new THREE.Box3(), turn = new THREE.Box2();
    const shift = new THREE.Vector3(), angles = new THREE.Vector2();
    for (let seconds = 0; seconds <= 30; seconds += .5) {
      app['tick'](seconds * 1000);
      travel.expandByPoint(shift.subVectors(camera.position, rest.position));
      turn.expandByPoint(angles.set(camera.rotation.x - rest.rotation.x, camera.rotation.y - rest.rotation.y));
      expect(shift.z).toBe(0);
      expect(camera.rotation.z).toBe(rest.rotation.z);
    }
    for (const axis of ['x', 'y'] as const) {
      expect(travel.min[axis]).to.be.within(-.014001, -.005);
      expect(travel.max[axis]).to.be.within(.005, .014001);
      expect(turn.min[axis]).to.be.within(-.007001, -.002);
      expect(turn.max[axis]).to.be.within(.002, .007001);
    }
    app['applySettings']({ reduceMotion: true });
    for (const ms of [30016, 30200, 31900, 45500]) {
      app['tick'](ms);
      expect(camera.position.toArray()).toEqual(rest.position.toArray());
      expect(camera.quaternion.toArray()).toEqual(rest.quaternion.toArray());
    }
  });

  it('rolls the idle voltage band only on the desk CRTs and starts a new shift at the saved spawn pose', () => {
    const { app, root } = game(), camera = app['camera'];
    const bank = app['scene'].getObjectByName('cctv_desk')!;
    const bands: { value: number }[] = [];
    bank.traverse(part => {
      if (!(part instanceof THREE.Mesh) || !part.name.endsWith(' phosphor')) return;
      const shader = { uniforms: {}, fragmentShader: THREE.ShaderLib.basic.fragmentShader } as Parameters<THREE.Material['onBeforeCompile']>[0];
      part.material.onBeforeCompile(shader, app['renderer']);
      bands.push(shader.uniforms.titleBandY);
    });
    expect(bands).toHaveLength(3);
    const levels = () => bands.map(band => band.value);
    app['tick'](2800);
    const first = levels();
    app['tick'](3400);
    levels().forEach((y, i) => expect(y).to.be.within(first[i] + .01, 1));
    app['applySettings']({ reduceMotion: true });
    app['tick'](3500);
    levels().forEach(y => expect(y).toBeLessThan(-.15));
    app['applySettings']({ reduceMotion: false });
    app['tick'](3600);
    expect(levels()[0]).toBeGreaterThan(0);
    button(root, '开始夜班清场').click();
    const spawn = createInitialGameState();
    expect(camera.getWorldPosition(new THREE.Vector3()).toArray()).toEqual(spawn.playerPos);
    expect(camera.rotation.toArray()).toEqual([spawn.playerPitch, spawn.playerYaw, 0, 'YXZ']);
    expect(loadGameState()).toMatchObject({ playerPos: spawn.playerPos, playerYaw: spawn.playerYaw, playerPitch: spawn.playerPitch });
    levels().forEach(y => expect(y).toBeLessThan(-.15));
  });

  it('migrates a legacy settings slot independently of the V2 save and falls back on invalid values', () => {
    const legacy = { sensitivity: 0.0031, volume: 0.36, muted: true, ttsEnabled: true };
    entries.set(SETTINGS_KEY, JSON.stringify(legacy));
    const read = () => GameApp.prototype['loadSettings']();
    expect(read()).toEqual({ ...legacy, brightness: 1, reduceMotion: false, largeSubtitles: false });
    for (const raw of ['{', 'null', '["muted"]', '{"brightness":"bright","reduceMotion":"false"}']) {
      entries.set(SETTINGS_KEY, raw);
      expect(read()).toEqual(DEFAULT_USER_SETTINGS);
    }
    for (const [value, expected] of [[2, 1.35], [0, 0.8], [1.234, 1.25]]) {
      entries.set(SETTINGS_KEY, JSON.stringify({ brightness: value }));
      expect(read().brightness).toBe(expected);
    }
    expect(entries.has(SAVE_KEY)).toBe(false);
  });

  it('updates current-state badges and slider readouts in place, applies comfort live and persists only preferences', () => {
    const { root, app } = game();
    pause(root);
    const rawSave = entries.get(SAVE_KEY)!;
    const audio = button(root, '音频输出'), tts = button(root, '对讲机朗读');
    const motion = button(root, '减弱镜头晃动'), subtitles = button(root, '大号高对比字幕');
    const volume = range(root, '主音量'), sensitivity = range(root, '视角灵敏度'), brightness = range(root, '画面亮度');
    expect(root.querySelector('section').getAttribute('role')).toBe('dialog');
    expect(focused).toBe(button(root, '继续调查'));
    expect(press('Tab').defaultPrevented).toBe(false);
    expect([sensitivity.output.text, volume.output.text, brightness.output.text]).toEqual(['100%', '78%', '1.00×']);
    expect([brightness.input.min, brightness.input.max, brightness.input.step]).toEqual(['0.8', '1.35', '0.05']);
    expect(audio.text).toBe('声音已开');
    for (const badge of [tts, motion, subtitles]) expect(badge.text).toBe('已关闭');
    audio.click();
    expect(audio.text).toBe('已静音');
    expect(audio.getAttribute('aria-pressed')).toBe('false');
    expect(volume.row.classList.contains('is-muted')).toBe(true);
    volume.set(0.42);
    audio.click();
    expect(audio.text).toBe('声音已开');
    expect(volume.row.classList.contains('is-muted')).toBe(false);
    sensitivity.set(0.0033);
    brightness.set(1.25);
    tts.click(); motion.click(); subtitles.click();
    expect([tts.text, motion.text, subtitles.text]).toEqual(['已开启', '已开启', '已开启']);
    expect(app['player'].reduceMotion).toBe(true);
    expect(app['player'].sensitivity).toBe(0.0033);
    expect(root.querySelector('.ui-root').classList.contains('sub07-large-subtitles')).toBe(true);
    subtitles.click();
    expect(root.querySelector('.ui-root').classList.contains('sub07-large-subtitles')).toBe(false);
    subtitles.click();
    expect([sensitivity.output.text, volume.output.text, brightness.output.text]).toEqual(['150%', '42%', '1.25×']);
    expect(brightness.input.getAttribute('aria-valuetext')).toBe('1.25×');
    expect(range(root, '主音量').input).toBe(volume.input);
    const exposure = BODYCAM_EXPOSURE * 1.25;
    const frame = () => app['tick'](app['lastFrameMs'] + 1000 / 60);
    frame();
    expect(app['renderer'].toneMappingExposure).toBeGreaterThan(BODYCAM_EXPOSURE);
    expect(app['renderer'].toneMappingExposure).toBeLessThan(exposure);
    for (let i = 0; i < 60; i++) frame();
    expect(app['renderer'].toneMappingExposure).toBe(exposure);
    expect(entries.get(SAVE_KEY)).toBe(rawSave);
    expect([...entries.keys()].sort()).toEqual([SAVE_KEY, SETTINGS_KEY].sort());
    const restored = game();
    expect(restored.app['settings']).toEqual({ sensitivity: 0.0033, volume: 0.42, brightness: 1.25, muted: false,
      reduceMotion: true, largeSubtitles: true, ttsEnabled: true });
    expect(restored.app['player'].reduceMotion).toBe(true);
    expect(restored.root.querySelector('.ui-root').classList.contains('sub07-large-subtitles')).toBe(true);
    expect(restored.app['renderer'].toneMappingExposure).toBe(exposure);
    const ending = 'act5_dawn_witness';
    for (const sec of [0.2, 2.4]) {
      window.__SUB07_DEBUG__!.playAct5Ending!(ending, sec);
      expect(restored.app['renderer'].toneMappingExposure).toBeCloseTo(exposure * (0.52 + sampleAct5Ending(ending, sec).exposure), 10);
    }
  });

  it('keeps a failed write paused, then saves the current pose and evidence on return and continues the same run', () => {
    const { app, root } = game();
    pause(root);
    const checkpoint = entries.get(SAVE_KEY)!;
    const pos: [number, number, number] = [-0.6, 1.65, 1.4];
    app['player'].setPose(pos, 0.4, -0.15);
    app['state'] = discoverDocument(app['state'], 'DOC-ORDER');
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    const back = button(root, '返回标题');
    back.click();
    expect(app['ui'].current).toBe('pause');
    expect(entries.get(SAVE_KEY)).toBe(checkpoint);
    expect(root.querySelector('.toast-stack').text).toContain('存档失败');
    const erase = vi.spyOn(localStorage, 'removeItem');
    back.click();
    expect(app['ui'].current).toBe('title');
    expect(root.querySelector('.toast-stack').children).toHaveLength(0);
    expect(loadGameState()).toMatchObject({ version: 2, started: true, playerPos: pos,
      playerYaw: 0.4, playerPitch: -0.15, discoveredEvidence: ['DOC-ORDER'] });
    expect(erase).not.toHaveBeenCalled();
    app['tick'](app['lastFrameMs'] + 2400);
    button(root, '继续上次调查').click();
    expect(app['ui'].current).toBe('none');
    expect(app['player'].getPose()).toEqual({ pos, yaw: 0.4, pitch: -0.15 });
    expect(app['camera'].getWorldPosition(new THREE.Vector3()).toArray()).toEqual(pos);
    expect(app['camera'].rotation.toArray()).toEqual([-.15, .4, 0, 'YXZ']);
    expect(app['state'].discoveredEvidence).toContain('DOC-ORDER');
  });

  it('remembers an evidence-free duct visit after reload and conceals it again when an earlier V2 slot is restored', () => {
    const { root, app } = game();
    button(root, '开始夜班清场').click();
    const earlier = entries.get(SAVE_KEY)!;
    const qa = window.__SUB07_DEBUG__!;
    qa.teleport!([13.2, 1.65, -7.28]);
    app['tick'](app['lastFrameMs'] + 20);
    qa.teleport!([-0.6, 1.65, 1.4]);
    press('Escape');
    button(root, '返回标题').click();
    expect(loadGameState()).toMatchObject({ currentRoom: 'CR-01', bulkheadChoice: 'none', discoveredEvidence: [] });
    const resumed = game();
    button(resumed.root, '继续上次调查').click();
    const board = () => window.__SUB07_DEBUG__!.openOverlay!('case_board');
    const chips = () => resumed.root.querySelector('.room-progress-grid').text;
    board();
    expect(chips()).toContain('DUCT-07 0/1');
    entries.set(SAVE_KEY, earlier);
    window.__SUB07_DEBUG__!.openOverlay!('title');
    button(resumed.root, '继续上次调查').click();
    board();
    expect(chips()).toContain('??? 0/1');
  });

  it('02b paints the title with a loading state first and opens the entries exactly once the world is ready', () => {
    const root = new Element(), app = new GameApp(root as unknown as HTMLElement);
    mounted.push(app);
    const entry = () => root.querySelector('.title-actions')!.querySelectorAll('button')[0] as Element & { disabled?: boolean };
    // Phase 1: the title is up, the loading status is visible and the shift entries are inert.
    expect(root.querySelector('.title-loading')?.text).toContain('正在准备封存站场景');
    expect(entry().text).toBe('开始夜班清场');
    expect(entry().disabled).toBe(true);
    entry().click();
    entry().click();
    expect(app['ui'].current).toBe('title');
    expect(entries.has(SAVE_KEY)).toBe(false);
    // Phase 2: the status clears, the entry opens and one click starts the investigation.
    app.completeStartup();
    expect(root.querySelector('.title-loading')).toBeUndefined();
    expect(entry().disabled).toBe(false);
    entry().click();
    expect(app['ui'].current).toBe('none');
    expect(loadGameState()?.started).toBe(true);
    // 02c: an underground start never builds the Act 5 courtyard.
    expect(app['act5World']).toBeNull();
    expect(app['act5WorldBuilds']).toBe(0);
  });

  it('06a hands the keyboard to the dossier: Tab walks in and around, the memo keeps Tab live, Esc exits', () => {
    const { root, app } = game();
    button(root, '开始夜班清场').click();
    const tabPress = (shift = false) => {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Tab', repeat: false, shiftKey: shift });
      window.dispatchEvent(event);
      return event;
    };
    // Exploring: Tab opens the dossier and lands focus on its first control.
    expect(tabPress().defaultPrevented).toBe(true);
    expect(app['ui'].current).toBe('case_board');
    expect(focused?.text).toBe('合上卷宗 (Esc)');
    // Shift+Tab wraps around the end of the control list…
    tabPress(true);
    expect(focused?.text).toContain('三级温和提示');
    // …and Tab wraps back to the start.
    tabPress();
    expect(focused?.text).toBe('合上卷宗 (Esc)');
    tabPress();
    expect(focused?.text).toBe('物证与谎言拆穿台');
    tabPress();
    expect(focused?.text).toBe('人物档案与携带物品');
    // Walk forward into the memo textarea, skipping disabled controls such as the compare button.
    let guard = 0;
    while ((focused?.tagName ?? '') !== 'textarea' && guard++ < 12) tabPress();
    expect(focused?.tagName).toBe('textarea');
    expect(app['ui']['caseTab']).toBe('evidence');
    // Tab inside the memo moves focus instead of inserting a tab character.
    const memo = focused as Element & { value: string };
    memo.value = '怀疑对象：自称周海的人';
    const inMemo = tabPress();
    expect(inMemo.defaultPrevented).toBe(true);
    expect(focused?.tagName).not.toBe('textarea');
    // Shift+Tab walks back into the memo; another one leaves it again.
    tabPress(true);
    expect(focused?.tagName).toBe('textarea');
    tabPress(true);
    expect(focused?.tagName).not.toBe('textarea');
    // Esc closes the dossier and hands input back to the field.
    press('Escape');
    expect(app['ui'].current).toBe('none');
    // A fresh Tab reopens it with focus inside again.
    tabPress();
    expect(app['ui'].current).toBe('case_board');
    expect(focused?.text).toBe('合上卷宗 (Esc)');
    press('Escape');
  });

  it('01a ranks Continue first with the primary style whenever a slot exists and keeps a first run one-click', () => {
    const { root, app } = game();
    const order = () => root.querySelector('.title-actions')!.querySelectorAll('button');
    expect(order().map(b => b.text)).toEqual(['开始夜班清场', '案卷归档 (0 / 7)']);
    expect(order()[0].classList.contains('btn-primary')).toBe(true);
    expect(root.querySelector('.title-loading')).toBeUndefined();
    // A fresh storage area starts the shift in a single click with no warning.
    button(root, '开始夜班清场').click();
    expect(app['ui'].current).toBe('none');
    expect(app['ui'].confirmPending).toBe(false);
    press('Escape');
    button(root, '返回标题').click();
    // With a slot present, Continue leads the panel and owns the primary style.
    const saved = order();
    expect(saved.map(b => b.text)).toEqual(['继续上次调查', '开始夜班清场', '案卷归档 (0 / 7)']);
    expect(saved[0].classList.contains('btn-primary')).toBe(true);
    expect(saved[1].classList.contains('btn-primary')).toBe(false);
    expect(root.querySelector('.title-loading')).toBeUndefined();
  });

  it('protects a newer slot even when this client cannot offer Continue', () => {
    const raw = JSON.stringify({ version: 3, notes: 'newer run' });
    entries.set(SAVE_KEY, raw);
    const { root, app } = game();
    expect(root.text).not.toContain('继续上次调查');
    button(root, '开始夜班清场').click();
    expect(app['ui'].confirmPending).toBe(true);
    press('Escape');
    expect(entries.get(SAVE_KEY)).toBe(raw);
    button(root, '开始夜班清场').click();
    button(root, '确认覆盖并重开').click();
    expect(loadGameState()).toMatchObject({ version: 2, started: true });
  });

  it('01b shares one overwrite warning between the title and the pause menu, with Cancel focused', () => {
    const { root, app } = game();
    button(root, '开始夜班清场').click();
    const checkpoint = entries.get(SAVE_KEY)!;
    press('Escape');
    button(root, '重开本夜班').click();
    expect(app['ui'].current).toBe('pause');
    expect(app['ui'].confirmPending).toBe(true);
    expect(focused!.text).toBe('取消 (Esc)');
    // Esc or the Cancel button both return to the pause menu with the slot intact.
    press('Escape');
    expect(app['ui'].confirmPending).toBe(false);
    expect(app['ui'].current).toBe('pause');
    expect(entries.get(SAVE_KEY)).toBe(checkpoint);
    button(root, '重开本夜班').click();
    button(root, '取消 (Esc)').click();
    expect(app['ui'].current).toBe('pause');
    expect(app['ui'].confirmPending).toBe(false);
    // The same dialog guards a new night started from the title.
    button(root, '返回标题').click();
    const stored = entries.get(SAVE_KEY)!;
    button(root, '开始夜班清场').click();
    expect(app['ui'].current).toBe('title');
    expect(focused!.text).toBe('取消 (Esc)');
    press('Escape');
    expect(app['ui'].current).toBe('title');
    expect(entries.get(SAVE_KEY)).toBe(stored);
    expect(app['ui'].confirmPending).toBe(false);
  });

  it('R2b re-checks the slot at click time so a checkpoint filed by another page is never overwritten silently', () => {
    // Page A opens the title while storage is empty; page B shares the same store.
    const a = game();
    expect(button(a.root, '开始夜班清场')).toBeDefined();
    const b = game();
    button(b.root, '开始夜班清场').click();
    b.app['state'] = { ...b.app['state'], notes: '来自 B' };
    expect(b.app['persist']()).toBe(true);
    const filed = entries.get(SAVE_KEY)!;
    // A never refreshed: its stale title must still ask before replacing B's slot.
    button(a.root, '开始夜班清场').click();
    expect(a.app['ui'].current).toBe('title');
    expect(a.app['ui'].confirmPending).toBe(true);
    // Esc keeps A on the title and B's checkpoint byte-for-byte intact.
    press('Escape');
    expect(a.app['ui'].confirmPending).toBe(false);
    expect(a.app['ui'].current).toBe('title');
    expect(entries.get(SAVE_KEY)).toBe(filed);
    expect(loadGameState()?.notes).toBe('来自 B');
    // Only an explicit confirmation writes the new night shift.
    button(a.root, '开始夜班清场').click();
    button(a.root, '确认覆盖并重开').click();
    expect(a.app['ui'].current).toBe('none');
    expect(loadGameState()).toMatchObject({ started: true, act: 1, notes: '' });
    // B's page stays open with its own investigation untouched throughout.
    expect(b.app['state'].notes).toBe('来自 B');
  });

  it('01c writes the replacement checkpoint before switching and keeps the old slot readable when the store fails', () => {
    const { root, app } = game();
    button(root, '开始夜班清场').click();
    app['state'] = discoverDocument(app['state'], 'DOC-ORDER');
    press('Escape');
    button(root, '立即存档').click();
    const checkpoint = entries.get(SAVE_KEY)!;
    expect(loadGameState()?.discoveredDocuments).toContain('DOC-ORDER');
    // A filed cross-run dossier must survive every restart attempt untouched.
    const filed = recordRunOutcome(loadCaseArchive(), { endingId: 'true_dawn_escape', elapsedSec: 123,
      evidenceIds: [], contradictions: [], loftVisited: false, act5Reached: false });
    expect(saveCaseArchive(filed)).toBe(true);
    // A rejected write leaves the player paused, the old slot readable and the failure surfaced.
    const failing = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    button(root, '重开本夜班').click();
    button(root, '确认覆盖并重开').click();
    expect(app['ui'].current).toBe('pause');
    expect(root.querySelector('.toast-stack').text).toContain('写入失败');
    expect(entries.get(SAVE_KEY)).toBe(checkpoint);
    expect(loadGameState()?.discoveredDocuments).toContain('DOC-ORDER');
    expect(loadCaseArchive().unlockedEndings).toContain('true_dawn_escape');
    failing.mockRestore();
    // Once the store recovers the retry switches to the fresh night and the archive survives.
    button(root, '重开本夜班').click();
    button(root, '确认覆盖并重开').click();
    expect(app['ui'].current).toBe('none');
    expect(loadGameState()).toMatchObject({ started: true, act: 1, ending: 'none' });
    expect(loadGameState()?.discoveredDocuments).toEqual([]);
    expect(loadCaseArchive().unlockedEndings).toContain('true_dawn_escape');
    press('Escape');
    button(root, '返回标题').click();
    button(root, '继续上次调查').click();
    expect(app['ui'].current).toBe('none');
    expect(app['state'].discoveredDocuments).toEqual([]);
    expect(app['state'].discoveredEvidence).toEqual([]);
  });

  it('R3a/R3b lets a first night run in memory when the store is blocked and saves it once storage recovers', () => {
    const { root, app } = game();
    const failing = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    // One click enters the control room even though the fresh checkpoint cannot be written.
    button(root, '开始夜班清场').click();
    expect(app['ui'].current).toBe('none');
    expect(app['state'].currentRoom).toBe('CR-01');
    expect(root.querySelector('.toast-stack').text).toContain('尚未保存');
    expect(entries.has(SAVE_KEY)).toBe(false);
    // The investigator can move and open the dossier while the save is pending.
    window.__SUB07_DEBUG__!.teleport!([-0.6, 1.65, 2.35], Math.PI);
    document.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
    for (let i = 0; i < 30; i++) app['tick'](app['lastFrameMs'] + 16);
    document.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW' }));
    expect(app['player'].getPose().pos[2]).toBeGreaterThan(2.45);
    press('Tab');
    expect(app['ui'].current).toBe('case_board');
    const memo = root.querySelector('.notes-area') as Element & { value: string };
    memo.value = '存储恢复前的备忘';
    memo.dispatchEvent(new Event('input'));
    expect(app['state'].notes).toBe('存储恢复前的备忘');
    press('Escape');
    // Storage recovers; a manual save files the memo and re-enables Continue after a refresh.
    failing.mockRestore();
    press('Escape');
    button(root, '立即存档').click();
    expect(root.querySelector('.toast-stack').text).toContain('已保存');
    expect(loadGameState()?.notes).toBe('存储恢复前的备忘');
    const resumed = game();
    button(resumed.root, '继续上次调查').click();
    expect(resumed.app['ui'].current).toBe('none');
    expect(resumed.app['state'].notes).toBe('存储恢复前的备忘');
  });

  it('preserves a memory-only investigation until a confirmed restart can write its checkpoint', () => {
    const { root, app } = game();
    const blocked = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    button(root, '开始夜班清场').click();
    press('Tab');
    const memo = root.querySelector('.notes-area') as Element & { value: string };
    memo.value = '未存档的调查笔记';
    memo.dispatchEvent(new Event('input'));
    press('Escape');
    press('Escape');
    const investigation = structuredClone(app['state']);
    expect(investigation.notes).toBe(memo.value);
    expect(entries.has(SAVE_KEY)).toBe(false);

    button(root, '重开本夜班').click();
    expect(app['ui'].confirmPending).toBe(true);
    press('Escape');
    expect(app['ui'].current).toBe('pause');
    expect(app['state']).toEqual(investigation);

    button(root, '重开本夜班').click();
    button(root, '确认覆盖并重开').click();
    expect(root.querySelector('.toast-stack').text).toContain('写入失败');
    expect(app['ui'].current).toBe('pause');
    expect(app['state']).toEqual(investigation);
    expect(entries.has(SAVE_KEY)).toBe(false);

    blocked.mockRestore();
    button(root, '重开本夜班').click();
    button(root, '确认覆盖并重开').click();
    expect(app['ui'].current).toBe('none');
    expect(app['state'].notes).toBe('');
    expect(loadGameState()).toMatchObject({ started: true, act: 1, notes: '' });
  });

  it('R4a/R4b traps Tab inside the overwrite warning and returns focus to the trigger on cancel', () => {
    const { root, app } = game();
    button(root, '开始夜班清场').click();
    press('Escape');
    button(root, '返回标题').click();
    const stored = entries.get(SAVE_KEY)!;
    const tab = (shift = false) => {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Tab', repeat: false, shiftKey: shift });
      window.dispatchEvent(event);
      return event;
    };
    // Title entry: a full forward and backward circle stays on the two warning buttons.
    const start = button(root, '开始夜班清场');
    start.click();
    expect(app['ui'].confirmPending).toBe(true);
    expect(focused!.text).toBe('取消 (Esc)');
    expect(tab().defaultPrevented).toBe(true);
    expect(focused!.text).toBe('确认覆盖并重开');
    tab(); expect(focused!.text).toBe('取消 (Esc)');
    tab(true); expect(focused!.text).toBe('确认覆盖并重开');
    tab(true); expect(focused!.text).toBe('取消 (Esc)');
    // Esc closes only the warning; focus returns to the title trigger and the slot is intact.
    press('Escape');
    expect(app['ui'].confirmPending).toBe(false);
    expect(app['ui'].current).toBe('title');
    expect(focused).toBe(start);
    expect(entries.get(SAVE_KEY)).toBe(stored);
    // Pause entry: the Cancel button restores focus to 重开本夜班.
    button(root, '继续上次调查').click();
    press('Escape');
    const reset = button(root, '重开本夜班');
    reset.click();
    expect(focused!.text).toBe('取消 (Esc)');
    tab(); expect(focused!.text).toBe('确认覆盖并重开');
    button(root, '取消 (Esc)').click();
    expect(app['ui'].current).toBe('pause');
    expect(app['ui'].confirmPending).toBe(false);
    expect(focused).toBe(reset);
    expect(entries.get(SAVE_KEY)).toBe(stored);
  });
});

it.each([0, 1])('smoothly attenuates walking bob and sway at injury level %i without changing the stride or floor pose', injured => {
  const rig = () => {
    const camera = new THREE.PerspectiveCamera();
    const controller = new FloorFpsController(camera, new Element() as unknown as HTMLElement, new THREE.Scene(), []);
    controller.setFloorY(5);
    controller.setPose([1, 6.65, 0], 0.4, -0.12);
    mounted.push(controller);
    return { camera, controller };
  };
  const normal = rig(), reduced = rig();
  for (const code of ['KeyW', 'KeyD']) document.dispatchEvent(Object.assign(new Event('keydown'), { code }));
  const step = () => {
    const a = normal.controller.update(1 / 60, [], 78, injured), b = reduced.controller.update(1 / 60, [], 78, injured);
    expect(b.stepped).toBe(a.stepped);
    expect(reduced.controller.getPose()).toEqual(normal.controller.getPose());
    expect(b.position.toArray()).toEqual(reduced.camera.getWorldPosition(new THREE.Vector3()).toArray());
  };
  for (let i = 0; i < 30; i++) step();
  reduced.controller.reduceMotion = true;
  step();
  const rollRatio = () => reduced.camera.rotation.z / normal.camera.rotation.z;
  expect(rollRatio()).toBeGreaterThan(0.25);
  expect(rollRatio()).toBeLessThan(1);
  for (let i = 0; i < 80; i++) step();
  for (let i = 0; i < 60; i++) {
    step();
    const { pos, yaw, pitch } = normal.controller.getPose();
    const delta = (camera: THREE.PerspectiveCamera) => [
      ...camera.getWorldPosition(new THREE.Vector3()).sub(new THREE.Vector3(...pos)).toArray(),
      camera.rotation.x - pitch, camera.rotation.y - yaw, camera.rotation.z,
    ];
    delta(reduced.camera).forEach((v, axis) => expect(v).toBeCloseTo(delta(normal.camera)[axis] * 0.25, 9));
  }
  reduced.controller.reduceMotion = false;
  for (let i = 0; i < 80; i++) step();
  expect(rollRatio()).toBeCloseTo(1, 9);
});

describe('field overlays', () => {
  it('puts the live telemetry on dark plates and tracks degrees on the selected camera only', () => {
    const state = createInitialGameState();
    const field = new Uint8Array(480 * 360 * 4).fill(255);
    const sample = (g: CanvasRenderingContext2D) => [22, 336].map(y => g.getImageData(15, y, 1, 1).data[1]);
    let before: number[] = [];
    const { root, ui } = panel({ onCctvSwitch() {}, onCctvServo() {}, onCloseOverlay() {},
      onCctvFrame(source, monitor, screen) {
        screen.draw(field, source, monitor);
        before = sample(screen.canvas.getContext('2d')!);
      } });
    vi.stubGlobal('document', { createElement: (tag: string) => tag === 'canvas'
      ? Object.assign(createCanvas(1, 1), { setAttribute() {}, remove() {} }) : new Element(tag) });
    ui.show('cctv_monitor', state);
    const canvas = root.querySelector('.cctv-bezel').children[0] as unknown as HTMLCanvasElement;
    const context = canvas.getContext('2d')!;
    sample(context).forEach((value, i) => expect(before[i] - value).toBeGreaterThan(35));
    const recordingInk = () => {
      const { data, width } = context.getImageData(canvas.width - 80, 12, 70, 22);
      const dot: number[] = [], letters: number[] = [];
      for (let i = 0; i < data.length; i += 4) {
        const x = (i / 4) % width;
        const [r, g, b] = data.subarray(i, i + 3);
        if (r > 180 && r > 2 * g && r > 1.5 * b) dot.push(x);
        if (r > 210 && g > 220 && b > 205) letters.push(x);
      }
      return { dot, letters };
    };
    const { dot, letters } = recordingInk();
    expect(dot.length).toBeGreaterThan(30);
    expect(letters.length).toBeGreaterThan(10);
    expect(Math.max(...dot)).toBeLessThan(Math.min(...letters));
    const angle = root.querySelector('.cctv-pan-angle'), [live, archive] = root.querySelector('.cctv-modes').children;
    expect(angle.text).toBe('PAN +00°');
    const now = performance.now() / 1000;
    ui.updateCctvMonitor({ ...state, elapsedSec: .75 }, 0, now + .75);
    expect(recordingInk().dot).toEqual(dot);
    ui.handleCctvKey('KeyD', true);
    ui.updateCctvMonitor(state, 1, now + 1);
    expect(angle.text).toBe('PAN +18°');
    ui.handleCctvKey('Digit2', true);
    expect(angle.text).toBe('PAN +00°');
    ui.handleCctvKey('KeyA', true);
    ui.updateCctvMonitor(state, 1, now + 2);
    expect(angle.text).toBe('PAN −18°');
    archive.click();
    expect(recordingInk().dot).toHaveLength(0);
    expect(angle.hidden).toBe(true);
    expect(archive.getAttribute('aria-pressed')).toBe('true');
    live.click();
    ui.handleCctvKey('Digit1', true);
    expect(angle.hidden).toBe(false);
    expect(angle.text).toBe('PAN +18°');
    expect(live.getAttribute('aria-pressed')).toBe('true');
  });

  it('uses short room labels in every expansion stat row and retains the room-specific counts', () => {
    const { root, ui } = panel(), state = createInitialGameState();
    state.expansion = { act5: { ...createInitialAct5State(), active: true, ending: 'act5_dawn_witness',
      policeCall: 'ridge_signal', evidence: ['CLUE-110-CALLED', 'DOC-GU-STUB'] } };
    ui.show('ending', state);
    const stats = root.querySelector('.ending-stats'), labels = stats.querySelectorAll('dt').map(n => n.text);
    expect(labels.slice(6, 9)).toEqual(['LOFT-08 夹层线索', 'SUR-08 院落线索', 'GATE-09 值班亭线索']);
    expect(stats.querySelectorAll('dd')[7].text).toBe('1 / 1');
    expect(stats.text).not.toMatch(/山口铁皮值班亭|跨进门槛|雨声到了头顶/);
  });

  it('conceals the duct in chips, tooltips and missing-evidence hints, and remembers a visit until a new run', () => {
    const { root, ui } = panel(), state: GameState = { ...createInitialGameState(), started: true };
    const chip = () => root.querySelectorAll('.room-chip').at(-1) as Element;
    ui.show('case_board', state);
    expect(chip().text).toBe('??? 0/1');
    expect(chip().title).not.toContain('DUCT-07');
    expect(root.querySelector('.case-comparisons').text).not.toContain('DUCT-07');
    ui.show('none', { ...state, currentRoom: 'DUCT-07' });
    ui.show('case_board', state);
    expect(chip().text).toBe('DUCT-07 0/1');
    ui.resetFieldNotes();
    ui.show('case_board', state);
    expect(chip().text).toBe('??? 0/1');
    for (const patch of [{ act: 4 }, { bulkheadChoice: 'SEAL_CHEN' }, { zones: { ...state.zones, ZONE_ISO: true } },
      { discoveredEvidence: ['CLUE-SCRATCH-STASH'] }, { seenDialogues: ['ACT3_SHEN_HANDSET'] }] satisfies Partial<GameState>[]) {
      ui.resetFieldNotes();
      ui.show('case_board', { ...state, ...patch });
      expect(chip().text).toBe('DUCT-07 0/1');
    }
    ui.resetFieldNotes();
    ui.show('case_board', { ...state, discoveredEvidence: ['DOC-LEDGER'] });
    expect(chip().text).toBe('✓ DUCT-07 1/1');
  });

  it('evicts the oldest toast and its timers while allowing a repeated live toast to refresh', () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    const { root, ui } = panel(), stack = root.querySelector('.toast-stack');
    ui.toast('一'); ui.toast('二');
    vi.advanceTimersByTime(2000);
    ui.toast('三');
    expect(stack.children.map(n => n.text)).toEqual(['二', '三']);
    ui.toast('二', 'green');
    vi.advanceTimersByTime(3000);
    expect(stack.children.map(n => n.text)).toEqual(['三', '二']);
    expect(stack.children[1].classList.contains('tone-green')).toBe(true);
    ui.toast('四');
    expect(stack.children.map(n => n.text)).toEqual(['二', '四']);
    vi.advanceTimersByTime(4600);
    expect(stack.children).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
