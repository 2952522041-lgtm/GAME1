import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXPANSION_CALLOUTS, EXPANSION_DOCUMENTS, EXPANSION_ROOMS, EXPANSION_WAYPOINTS as W,
  getExpansionRoomAt, type ExpansionWaypointId,
} from '../src/data/expansionData';
import { BUNKER_RESUME_POINTS, CONTRADICTIONS, CORE_TRUTHS, DOCUMENTS, EVIDENCE_CATALOG } from '../src/data/storyData';
import { GameApp } from '../src/game/GameApp';
import { LOFT_CLIMB_SECONDS } from '../src/graphics/act5Choreography';
import { isOnBunkerFloor } from '../src/graphics/worldBuilder';
import * as yard from '../src/systems/act5Engine';
import { ALL_ENDINGS_CATALOG, FORENSIC_TIMELINE, loadCaseArchive, type ArchiveEndingId } from '../src/systems/dossierArchive';
import { stepHorrorDirector, type HorrorDirectorInput } from '../src/systems/horrorDirector';
import * as loft from '../src/systems/loftEngine';
import { loadGameState, restoreExpansion, saveGameState } from '../src/systems/saveSystem';
import * as story from '../src/systems/storyEngine';
import { getEndingSceneForState, getReactiveRoomCallout } from '../src/systems/trustEffects';
import type { BulkheadChoice, EvidenceId, GameState, RoomId } from '../src/types';
import { ViewNode } from './helpers/viewNode';

// Render the real overlays and run the normal Continue/ending handlers, with inert browser devices.
vi.mock('three', async original => {
  const three = await original<typeof import('three')>();
  return { ...three, WebGLRenderer: class {
    domElement = new Canvas('canvas');
    shadowMap = {};
    setSize() {} setClearColor() {} setPixelRatio() {} getPixelRatio() { return 1; }
    setAnimationLoop() {} render() {} dispose() {} forceContextLoss() {}
  }, PMREMGenerator: class {
    fromScene() { return new three.WebGLRenderTarget(8, 8); }
    dispose() {}
  } };
});

class Element extends ViewNode {
  title = '';
  parentElement?: Element;
  get ownerDocument() { return document; }
  override append(...nodes: Element[]) {
    for (const node of nodes) {
      node.remove();
      node.parentElement = this;
      super.append(node);
    }
  }
  appendChild(node: Element) { this.append(node); return node; }
  replaceChildren(...nodes: Element[]) { this.innerHTML = ''; this.append(...nodes); }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(node => node !== this);
    this.parentElement = undefined;
  }
  override set innerHTML(html: string) {
    super.innerHTML = html;
    if (html.includes('class="js-case-count"')) {
      const count = new Element('span');
      count.className = 'js-case-count';
      this.append(count);
    }
  }
  focus() {}
}

class Canvas extends Element {
  width = 300;
  height = 150;
  clientWidth = 640;
  clientHeight = 360;
  private pixels(width: number, height: number) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
  private context = new Proxy<Record<string, unknown>>({
    canvas: this, createImageData: this.pixels,
    getImageData: (_x: number, _y: number, w: number, h: number) => this.pixels(w, h),
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    measureText: (s: string) => ({ width: s.length * 8 }),
  }, { get: (methods, key: string) => methods[key] ?? (() => {}) });
  getContext() { return this.context; }
}

const root = new Element('main');
const slots = new Map<string, string>();
let app: GameApp;
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const win = Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 720, location: { search: '' },
    setTimeout, clearTimeout, matchMedia: () => ({ matches: true }) });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { defaultView: win,
    createElement: (tag: string) => tag === 'canvas' ? new Canvas(tag) : new Element(tag),
    createElementNS: (_ns: string, tag: string) => new Element(tag) }));
  vi.stubGlobal('localStorage', { getItem: (key: string) => slots.get(key) ?? null,
    setItem: (key: string, value: string) => slots.set(key, value), removeItem: (key: string) => slots.delete(key) });
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} closePath() {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  app = new GameApp(root as unknown as HTMLElement);
  app.completeStartup();
});
beforeEach(() => {
  slots.clear();
  app['openOverlay']('title');
  app['ui'].resetFieldNotes();
});
afterAll(() => {
  app?.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function button(text: string) {
  const match = root.querySelectorAll('button').find(node => node.text === text);
  expect(match, text).toBeDefined();
  return match!;
}
function fresh(): GameState {
  return { ...story.createInitialGameState(), started: true, expansion: restoreExpansion() };
}
function checkpoint(game: GameState) {
  expect(saveGameState(game)).toBe(true);
  const saved = loadGameState({ withExpansion: true });
  expect(saved).toEqual(game);
  return saved!;
}
function resume(game: GameState) {
  checkpoint(game);
  app['openOverlay']('title');
  button('继续上次调查').click();
  return app['state'];
}
function visit(game: GameState, roomId: RoomId, seconds = .125, input: Partial<HorrorDirectorInput> = {}) {
  return stepHorrorDirector(game, { roomId, playerPos: BUNKER_RESUME_POINTS[roomId], playerForward: [0, 0, -1],
    isMoving: false, isSprinting: false, isCrouching: false, inHidingSpot: false, lookingAtObservationGlass: false,
    flashlightMode: 'off', ...input }, seconds).state;
}
function reply(game: GameState, id: string) {
  expect(story.getAvailableDialogueChoices(game).map(choice => choice.id), game.activeDialogueId ?? 'no dialogue').toContain(id);
  return story.chooseDialogueOption(game, id).state;
}
function finishBriefing() {
  const desk = visit(story.discoverDocument(fresh(), 'DOC-ORDER'), 'CR-01');
  return reply(reply(desk, 'cooperate'), 'end');
}

function reachBlackout() {
  let game = visit(finishBriefing(), 'COR-02');
  game = reply(game, 'take_note');
  expect(game.act).toBe(2);
  game = story.discoverBloodTrail(visit(game, 'COR-02', .125, { flashlightMode: 'uv' }));
  game = story.discoverDocument(visit(game, 'PWR-03'), 'DOC-PUMP-LOG');
  game = reply(reply(story.discoverDocument(game, 'ITEM-ZHOU-REMAINS'), 'play_dumb'), 'end');
  game = story.togglePowerZone(game, 'ZONE_DORM_ARC');
  game = story.discoverDocument(visit(game, 'DOR-04'), 'DOC-MEDICAL');
  game = story.uvScanDocument(game, 'DOC-MEDICAL', 'back');
  game = story.uvScanDocument(story.discoverDocument(game, 'ITEM-HARDHAT'), 'ITEM-HARDHAT', 'back');
  expect(story.discoverDocument(story.tryUnlockDormLocker(game, '0419'), 'DOC-LETTER')).toBe(game);
  game = story.discoverDocument(story.tryUnlockDormLocker(game, '1114'), 'DOC-LETTER');
  game = visit(game, 'ARC-05');
  expect(story.discoverDocument(game, 'DOC-PHOTO')).toBe(game);
  game = story.discoverDocument(story.tryUnlockArchiveCabinet(game), 'DOC-PHOTO');
  game = story.discoverDocument(game, 'DOC-EXP-LOG');
  game = story.applyTapeDecode(story.collectTape(game, 'TAPE-2001'), 'TAPE-2001', { speed: 'normal', reverse: true });
  game = story.collectTape(game, 'TAPE-WANG');
  expect(story.applyTapeDecode(game, 'TAPE-WANG', { speed: 'normal', reverse: false })).toBe(game);
  game = story.applyTapeDecode(game, 'TAPE-WANG', { speed: 'slow', reverse: false });
  expect(game).toMatchObject({ act: 3, activeDialogueId: 'ACT3_CHEN_UNMASKED', horror: { blackoutActive: true } });
  expect(story.getActiveZoneCount(game.zones)).toBe(0);
  return reply(game, 'hide');
}
function restorePower(cut: GameState) {
  const hiding = { inHidingSpot: true, isCrouching: true };
  const halfway = checkpoint(visit(cut, 'ARC-05', story.BLACKOUT_DURATION_SEC / 2, hiding));
  expect(halfway.act).toBe(3);
  expect(story.togglePowerZone(halfway, 'ZONE_EXIT_VALVE')).toBe(halfway);
  expect(story.chooseBulkheadSeal(halfway, 'SEAL_CHEN')).toBe(halfway);
  const hatch = visit(halfway, 'COR-02', .125, { playerPos: W.hatch_release.position });
  expect(loft.releaseLoftHatch(halfway.expansion.loft, hatch)).toBe(halfway.expansion.loft);
  const lit = visit(halfway, 'ARC-05', halfway.horror.blackoutRemainingSec, hiding);
  expect(lit).toMatchObject({ act: 4, zones: { ZONE_CORRIDOR: true, ZONE_EXIT_VALVE: false },
    horror: { blackoutActive: false, act3Survived: true } });
  return lit;
}

function raidLoft(game: GameState) {
  const [fx, , fz] = W.hatch_foot.position, [rx, , rz] = W.hatch_release.position;
  const foot = visit(game, 'COR-02', .125, { playerPos: [fx, 1.65, fz] });
  expect(loft.canEnterLoft(foot.expansion!.loft!, foot)).toBe(false);
  resume(visit(foot, 'COR-02', .125, { playerPos: [rx, 1.65, rz] }));
  app['handleLoftFitting']('loft_hatch_release');
  resume(visit(app['state'], 'COR-02', .125, { playerPos: foot.playerPos }));
  app['handleLoftFitting']('loft_hatch_up');
  app['tick'](app['lastFrameMs'] + LOFT_CLIMB_SECONDS * 1000 + 1);
  const landing = loadGameState({ withExpansion: true })!;
  expect(landing).toMatchObject({ currentRoom: 'LOFT-08', loftVisited: true, expansion: { loft: { playerInLoft: true } } });
  let inventory = landing.expansion.loft;
  for (const id of ['DOC-LOFT-LOG', 'DOC-ZHAO-NOTES', 'DOC-GU-DISPATCH'] as const) {
    inventory = loft.discoverLoftDocument(inventory, id);
  }
  inventory = loft.collectLoftItem(loft.collectLoftItem(inventory, 'ITEM-GATE-KEY'), 'ITEM-BLUE-TICKET');
  inventory = loft.readLoftLogUnderUv(inventory);
  inventory = loft.playLoftTape(loft.collectLoftTape(inventory), { speed: 'slow', reverse: false });
  const saved = checkpoint({ ...landing, expansion: { ...landing.expansion, loft: loft.sabotageLoftPa(inventory) } });
  expect(loft.getLoftSurveillance(saved.expansion.loft)).toEqual({ chenPaLive: false, northMonitorLive: false });
  const facts = yard.getCaseDiscoveries(saved);
  expect(facts.evidence).toEqual(expect.arrayContaining(['CLUE-GATE-NUMBER', 'CLUE-ZHAO-VOICE']));
  expect(facts.solvedContradictions).toContain('gate-exchange');
  resume(saved);
  app['handleLoftFitting']('loft_hatch_down');
  app['tick'](app['lastFrameMs'] + LOFT_CLIMB_SECONDS * 1000 + 1);
  expect(app['state'].currentRoom).toBe('COR-02');
  return app['state'];
}

function readyAtCrank(game: GameState, seal: Exclude<BulkheadChoice, 'none'>, ledger = false) {
  expect(story.chooseBulkheadSeal(game, 'SEAL_BOTH')).toBe(game);
  expect(story.tryOpenSecretStash(game)).toBe(game);
  let state = story.inspectDocumentBack(visit(game, 'ARC-05'), 'DOC-PHOTO');
  state = story.togglePowerZone(visit(state, 'PWR-03'), 'ZONE_ISO');
  state = story.collectKeyItem(visit(state, 'ISO-06'), 'ITEM-WHEEL-MAIN');
  if (ledger) state = story.discoverDocument(state, 'DOC-SCRATCH');
  state = visit(state, 'DUCT-07');
  if (ledger) {
    state = story.tryOpenSecretStash(state);
    expect(new Set(state.discoveredEvidence)).toEqual(new Set(Object.keys(EVIDENCE_CATALOG)));
    expect(state.solvedContradictions).toHaveLength(CONTRADICTIONS.length);
  }
  state = story.chooseBulkheadSeal(state, seal);
  expect(state.bulkheadChoice).toBe(seal);
  expect(story.attemptExitEscape(story.mountExitWheel(state)).ending).toBe('none');
  state = reply(state, 'end');
  state = story.togglePowerZone(visit(state, 'PWR-03'), 'ZONE_ISO');
  state = story.togglePowerZone(state, 'ZONE_EXIT_VALVE');
  state = visit(state, 'COR-02', .125, { playerPos: [18.02, 1.65, 0] });
  expect(story.attemptExitEscape(state)).toBe(state);
  return { ...story.mountExitWheel(state), playerYaw: -Math.PI / 2, playerPitch: -.46 };
}

function walkYard(surface: yard.Act5State, site: ExpansionWaypointId) {
  return yard.stepAct5Stealth(surface, { playerPos: W[site].position, playerForward: [1, 0, 0], isMoving: true,
    isCrouching: true, isSprinting: false, flashlightMode: 'off' }, .25);
}
function surfaceCheckpoint(game: GameState, act5: yard.Act5State) {
  const [x, floor, z] = act5.playerPos;
  const room = getExpansionRoomAt(act5.playerPos);
  if (room !== 'GATE-09' && room !== 'SUR-08') throw new Error('Surface checkpoint outside the yard');
  return checkpoint({ ...game, currentRoom: room, playerPos: [x, floor + 1.65, z], expansion: { ...game.expansion, act5 } });
}
function goOutside(ready: GameState) {
  resume(ready);
  app['tick'](app['lastFrameMs'] + 16);
  expect(app['target']?.def.kind).toBe('exit_door');
  window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyE', repeat: false }));
  for (let frame = 0; frame < 36 && !app['act5'].active; frame++) app['updateExitCrank'](.1);
  window.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyE' }));
  const game = app['state'];
  const surface = game.expansion!.act5!;
  expect(game.ending).toBe('none');
  expect(surface).toMatchObject({ active: true, route: ready.bulkheadChoice, ending: 'none' });
  expect(loadCaseArchive().unlockedEndings).toContain(ready.bulkheadChoice === 'SEAL_CHEN' ? 'true_dawn_escape' : 'secret_seal_both');
  const atAwning = walkYard(walkYard(surface, 'exit_sill'), 'shaft_awning');
  const outside = surface.route === 'SEAL_CHEN' ? yard.chooseAct5DialogueOption(atAwning, 'let_pass') : atAwning;
  expect(outside.activeDialogueId).toBeNull();
  return surfaceCheckpoint(game, outside);
}

function documentary(text: string) {
  expect(text).toMatch(/\p{Script=Han}/u);
  // The records quote the stencilled exit and camera numbers verbatim.
  expect(text.replace(/\b(?:EXIT-00|CAM-04)\b/g, ''), text).not.toMatch(/[a-z_]|状态机|调试|着色器|渲染管线|占位符|赫兹|均方根|带通|分贝/i);
}
function verifyFiled(game: GameState, expected: ArchiveEndingId) {
  const act5 = game.expansion?.act5;
  const id = act5?.active ? act5.ending : game.ending;
  expect(id).toBe(expected);
  const scene = act5?.active ? yard.getAct5EndingScene(act5) : getEndingSceneForState(game);
  expect(scene!.lines.length).toBeGreaterThanOrEqual(2);
  const dossier = ALL_ENDINGS_CATALOG.find(card => card.id === expected)!;
  expect(dossier.title).toBe(scene!.title);
  resume(game);
  // A resumed survival receipt starts Act V. Its original underground debrief is still printable.
  if (expected === 'true_dawn_escape' || expected === 'secret_seal_both') app['ui'].show('ending', game);
  const debrief = root.querySelector('.ending-story');
  expect(debrief.querySelector('.ending-title').text).toBe(dossier.title);
  expect(debrief.querySelectorAll('p').map(p => p.text)).toEqual(scene!.lines);
  for (const label of root.querySelectorAll('.ending-kicker')) documentary(label.text);
  for (const line of scene!.lines) documentary(line);
  root.querySelector('.js-archive-gallery').click();
  const filed = root.querySelectorAll('.ag-filed').filter(card => card.querySelector('h3').text === dossier.title);
  expect(filed).toHaveLength(1);
  expect(filed[0].text).toContain(dossier.summary);
  const archive = loadCaseArchive();
  expect(archive.runs.filter(run => run.endingId === expected)).toHaveLength(1);
  resume(game);
  expect(loadCaseArchive()).toEqual(archive);
}

const undergroundRoutes = [
  ['SEAL_CHEN', 'true_dawn_escape'], ['SEAL_SHEN', 'bad_freed_killer'], ['SEAL_BOTH', 'secret_seal_both'],
] as const;
const endings: ArchiveEndingId[] = [...undergroundRoutes.map(([, ending]) => ending), 'bad_killed_underground',
  'act5_full_reckoning', 'act5_dawn_witness', 'act5_hushed_disappearance'];

describe('seven ending receipts from a fresh investigation', () => {
  it('registers exactly one distinct Chinese dossier, title and outcome for each playable ending', () => {
    expect(ALL_ENDINGS_CATALOG).toHaveLength(7);
    expect(new Set(ALL_ENDINGS_CATALOG.map(card => card.id))).toEqual(new Set(endings));
    for (const field of ['order', 'title', 'summary'] as const) {
      expect(new Set(ALL_ENDINGS_CATALOG.map(card => card[field])).size).toBe(7);
    }
    for (const card of ALL_ENDINGS_CATALOG) {
      expect(card.tier).toBe(card.id.startsWith('act5_') ? 'surface' : 'underground');
      for (const text of [card.title, card.summary, card.badge, card.lockedTitle, card.lockedHint]) documentary(text);
    }
  });

  it.each(undergroundRoutes)('files the %s airlock decision as %s', (seal, expected) => {
    const exit = story.attemptExitEscape(readyAtCrank(restorePower(reachBlackout()), seal));
    verifyFiled(exit, expected);
    expect(app['state'].expansion?.act5?.active).toBe(seal !== 'SEAL_SHEN');
  });

  it('files the second underground grab and cannot carry a casualty into Act V', () => {
    const lamp = { flashlightMode: 'white' } as const;
    let game = reachBlackout();
    for (let i = 0; i < 280 && !game.horror.injuries; i++) game = visit(game, 'COR-02', .1, lamp);
    expect(game.horror.injuries).toBe(1);
    game = visit(checkpoint(game), 'COR-02', story.BLACKOUT_DURATION_SEC, lamp);
    expect(game.horror.injuries).toBe(2);
    verifyFiled(game, 'bad_killed_underground');
    expect(app['state'].expansion?.act5?.active).toBe(false);
  });

  it.each([
    ['hang_up', 'act5_dawn_witness'], ['take_money', 'act5_hushed_disappearance'],
  ] as const)('resolves the repaired guardhouse line after %surface', (choice, expected) => {
    const game = goOutside(readyAtCrank(restorePower(reachBlackout()), 'SEAL_CHEN'));
    let surface = walkYard(game.expansion.act5, 'road_barrier');
    expect(yard.attemptAct5Escape(surface)).toMatchObject({ ending: 'none', lastCallout: 'barrier_locked' });
    surface = walkYard(surface, 'gate_phone');
    expect(yard.answerGatePhone(surface).lastCallout).toBe('phone_cut');
    expect(yard.callAct5Police(surface, 'gate_phone')).toBe(surface);
    surface = yard.reconnectGateLine(walkYard(surface, 'gate_junction'));
    surface = yard.acceptGuCall(yard.answerGatePhone(walkYard(surface, 'gate_phone')));
    const ringing = surfaceCheckpoint(game, surface);
    expect(resume(ringing).expansion!.act5!.activeDialogueId).toBe('ACT5_GU_CALL');
    expect(app['ui'].current).toBe('feature_phone');
    surface = yard.chooseAct5DialogueOption(app['state'].expansion!.act5!, 'terms');
    surface = yard.chooseAct5DialogueOption(surface, choice);
    if (choice === 'hang_up') {
      surface = yard.callAct5Police(surface, 'gate_phone');
      expect(surface.policeCall).toBe('gate_phone');
      expect(surface.evidence).toContain('CLUE-110-CALLED');
      surface = yard.attemptAct5Escape(walkYard(surface, 'road_barrier'));
    } else {
      expect(surface.hushCause).toBe('money');
      expect(surface.policeCall).toBeNull();
    }
    expect(surface.evidence).not.toContain('ITEM-PLAYER-PHONE');
    verifyFiled(surfaceCheckpoint(game, surface), expected);
    expect(loadCaseArchive().loftVisited).toBe(false);
  });

  it('carries the loft evidence through the brass-key drawer and the ridge 110 call to full reckoning', () => {
    const deep = raidLoft(restorePower(reachBlackout()));
    const game = goOutside(readyAtCrank(deep, 'SEAL_CHEN', true));
    let surface = walkYard(game.expansion.act5, 'ridge_signal');
    expect(yard.callAct5Police(surface, 'ridge_signal')).toBe(surface);
    surface = walkYard(surface, 'gate_cabinet');
    expect(yard.collectPlayerPhone(surface)).toBe(surface);
    expect(yard.unlockGateCabinet(surface, '1114')).toBe(surface);
    surface = yard.unlockGateCabinet(surface);
    expect(surface.evidence).toContain('DOC-GU-STUB');
    surface = yard.acceptGuCall(yard.collectPlayerPhone(surface));
    surface = yard.chooseAct5DialogueOption(surface, 'terms');
    expect(yard.getAct5DialogueChoices(surface).map(c => c.id)).toContain('refuse_with_records');
    surface = yard.chooseAct5DialogueOption(surface, 'refuse_with_records');
    expect(yard.callAct5Police(surface, 'ridge_signal')).toBe(surface);
    surface = yard.callAct5Police(walkYard(surface, 'ridge_signal'), 'ridge_signal');
    expect(surface.policeCall).toBe('ridge_signal');
    const report = surfaceCheckpoint(game, surface);
    app['ui'].show('case_board', report);
    const cards = root.querySelectorAll('.evidence-card');
    for (const [title, room] of [['110 接警记录', 'SUR-08'], [EXPANSION_DOCUMENTS['DOC-GU-STUB'].title, 'GATE-09'],
      [EXPANSION_DOCUMENTS['DOC-LOFT-LOG'].title, 'LOFT-08']] as const) {
      expect(cards.find(card => card.text.includes(title))?.querySelectorAll('.evidence-tag').map(tag => tag.text).join()).toContain(room);
    }
    surface = yard.attemptAct5Escape(walkYard(report.expansion.act5, 'road_barrier'));
    verifyFiled(surfaceCheckpoint(game, surface), 'act5_full_reckoning');
    const archive = loadCaseArchive();
    expect(archive).toMatchObject({ loftVisited: true, act5Reached: true, totalRuns: 2 });
    expect(archive.discoveredEvidence).toEqual(expect.arrayContaining(['DOC-GU-STUB', 'DOC-LOFT-LOG', 'CLUE-GATE-NUMBER']));
    expect(archive.solvedContradictions).toHaveLength(6);
    expect(archive.discoveredEvidence).not.toContain('CLUE-110-CALLED');
    expect(loadGameState()!.expansion!.act5!.evidence).toContain('CLUE-110-CALLED');
  });

  it('lets a double-seal survivor wait for the dawn patrol without a phone or loft visit', () => {
    const game = goOutside(readyAtCrank(restorePower(reachBlackout()), 'SEAL_BOTH'));
    const surface = yard.attemptAct5Escape(walkYard(game.expansion.act5, 'road_barrier'));
    expect(surface).toMatchObject({ ending: 'act5_full_reckoning', policeCall: null, gateCabinetUnlocked: false });
    expect(yard.getAct5EndingScene(surface)!.lines.join('')).toContain('巡山');
    verifyFiled(surfaceCheckpoint(game, surface), 'act5_full_reckoning');
  });

  it('fills one persistent archive to 7/7 across separate nights and both branches of a resumed call', () => {
    const cut = reachBlackout(), lit = restorePower(cut);
    resume(visit(cut, 'COR-02', story.BLACKOUT_DURATION_SEC, { flashlightMode: 'white' }));
    resume(story.attemptExitEscape(readyAtCrank(lit, 'SEAL_SHEN')));

    const single = goOutside(readyAtCrank(lit, 'SEAL_CHEN'));
    const cabinet = walkYard(single.expansion.act5, 'gate_cabinet');
    expect(yard.unlockGateCabinet(cabinet)).toBe(cabinet);
    const phone = yard.collectPlayerPhone(yard.unlockGateCabinet(cabinet, '0919'));
    const call = surfaceCheckpoint(single, yard.acceptGuCall(phone));
    const terms = yard.chooseAct5DialogueOption(call.expansion.act5, 'terms');
    resume(surfaceCheckpoint(call, yard.chooseAct5DialogueOption(terms, 'take_money')));
    const refusal = yard.chooseAct5DialogueOption(resume(call).expansion!.act5!, 'hang_up');
    const dispatch = yard.callAct5Police(walkYard(refusal, 'ridge_signal'), 'ridge_signal');
    resume(surfaceCheckpoint(call, yard.attemptAct5Escape(walkYard(dispatch, 'road_barrier'))));

    const both = goOutside(readyAtCrank(raidLoft(lit), 'SEAL_BOTH', true));
    resume(surfaceCheckpoint(both, yard.attemptAct5Escape(walkYard(both.expansion.act5, 'road_barrier'))));
    const all = loadCaseArchive();
    expect(all.totalRuns).toBe(7);
    expect(new Set(all.unlockedEndings)).toEqual(new Set(endings));
    root.querySelector('.js-archive-gallery').click();
    expect(button('结局卷宗 (7 / 7)').getAttribute('aria-selected')).toBe('true');
    expect(root.querySelectorAll('.ag-filed')).toHaveLength(7);
    expect(root.querySelector('.ag-rate').text).toContain('100%');
    button('案发时间轴 (2001–2004)').click();
    expect(root.querySelectorAll('.ag-documented')).toHaveLength(FORENSIC_TIMELINE.length);
  });
});

const bunkerEvidence: Record<RoomId, EvidenceId[]> = {
  'CR-01': ['DOC-ORDER'], 'COR-02': ['DOC-SLOT-NOTE', 'CLUE-BLOOD-TRAIL-UV'],
  'PWR-03': ['DOC-PUMP-LOG', 'ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD'],
  'DOR-04': ['ITEM-HARDHAT', 'DOC-MEDICAL', 'DOC-LETTER', 'CLUE-CHEN-LEFT-HAND'],
  'ARC-05': ['DOC-EXP-LOG', 'DOC-PHOTO', 'TAPE-WANG', 'TAPE-2001', 'CLUE-WANG-TAPE', 'CLUE-2001-TAPE', 'CLUE-PHOTO-REFLECTION'],
  'ISO-06': ['DOC-SCRATCH', 'CLUE-SCRATCH-STASH'], 'DUCT-07': ['DOC-LEDGER'],
};

describe('the ten playable locations', () => {
  it('places all twenty underground clues and each room’s voice on the corresponding playable floor', () => {
    const early = finishBriefing(), late = restorePower(reachBlackout());
    expect(Object.keys(EVIDENCE_CATALOG)).toHaveLength(20);
    expect(Object.keys(BUNKER_RESUME_POINTS).sort()).toEqual(Object.keys(bunkerEvidence).sort());
    const calloutIds = new Set<string>();
    for (const room of Object.keys(bunkerEvidence) as RoomId[]) {
      const point = BUNKER_RESUME_POINTS[room], [x, y, z] = point;
      expect(point.every(Number.isFinite)).toBe(true);
      expect(isOnBunkerFloor(point, room)).toBe(true);
      expect(app['world'].getRoomAt(x, z, y)).toBe(room);
      const ids = Object.values(EVIDENCE_CATALOG).filter(card => card.roomId === room).map(card => card.id);
      expect(new Set(ids)).toEqual(new Set(bunkerEvidence[room]));
      const state = room === 'ISO-06' || room === 'DUCT-07' ? late : early;
      const cue = getReactiveRoomCallout(state, room)!;
      documentary(cue.text);
      expect(cue.speakerLabel).toMatch(/\p{Script=Han}/u);
      expect(getReactiveRoomCallout(state, room, [cue.id])).toBeNull();
      calloutIds.add(cue.id);
    }
    expect(calloutIds.size).toBe(7);
  });

  it('connects the ladder and exit stairs to labelled arrivals, evidence sites and the tin guardhouse floor', () => {
    const exterior = app['act5World']!;
    const arrivals = { 'LOFT-08': 'loft_arrival', 'SUR-08': 'yard_arrival', 'GATE-09': 'gate_arrival' } as const;
    expect(Object.keys(EXPANSION_ROOMS).sort()).toEqual(Object.keys(arrivals).sort());
    for (const room of Object.keys(arrivals) as (keyof typeof arrivals)[]) {
      expect(EXPANSION_ROOMS[room].name).toContain(EXPANSION_CALLOUTS[arrivals[room]]);
      documentary(EXPANSION_CALLOUTS[arrivals[room]]);
    }
    for (const { position, roomId, label } of Object.values(W)) {
      const [x, y, z] = position;
      expect(position.every(Number.isFinite)).toBe(true);
      expect(getExpansionRoomAt(position) ?? app['world'].getRoomAt(x, z, y)).toBe(roomId);
      documentary(label);
    }
    for (const doc of Object.values(EXPANSION_DOCUMENTS)) expect(W[doc.waypoint].roomId).toBe(doc.roomId);
    const [hx, hy, hz] = W.hatch_foot.position;
    const [lx, ly, lz] = W.loft_landing.position;
    expect([lx, lz]).toEqual([hx, hz]);
    expect(ly).toBeGreaterThan(hy);
    const [sill, base] = W.exit_sill.position, [landing, top] = W.shaft_awning.position;
    expect(exterior.getGroundHeight(sill, 0)).toBe(base);
    const heights: number[] = [];
    for (let x = sill; x <= landing; x += .2) heights.push(exterior.getGroundHeight(x, 0));
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect(new Set(heights.filter(h => h > base && h < top)).size).toBeGreaterThan(10);
    expect(exterior.getGroundHeight(landing, 0)).toBe(top);
    const [px, py, pz] = W.gate_phone.position;
    expect(exterior.getGroundHeight(px, pz)).toBe(py);
    expect(exterior.getOutdoorSurface(px, pz)).toBe('tin');
    expect(yard.isInsideGuardhouse(W.gate_phone.position)).toBe(true);
  });
});

// Read the same strings a player can see, hover over, or hear from an accessible label.
function presented(node: ViewNode): string {
  if (node.hidden || node.tagName === 'style') return '';
  return [node.textContent, (node as Element).title, node.getAttribute('aria-label'), node.getAttribute('title'),
    ...node.children.map(presented)].join(' ');
}
function checkSealed(node: ViewNode) {
  const copy = presented(node);
  expect(copy).not.toMatch(/陈默|顾承安|封口费|活体受试者|白纸计划|DUCT-07|LOFT-08|GATE-09|SUR-08/);
  const sealed = [...CORE_TRUTHS.flatMap(truth => [truth.title, truth.summary]),
    ...CONTRADICTIONS.flatMap(pair => [pair.title, pair.conclusion]),
    ...ALL_ENDINGS_CATALOG.flatMap(card => [card.id, card.title, card.badge, card.summary]),
    ...FORENSIC_TIMELINE.flatMap(event => [event.title, event.summary]),
    ...Object.values(DOCUMENTS).flatMap(doc => doc.backText)];
  for (const secret of sealed) expect(copy).not.toContain(secret);
}

describe('disclosure at the beginning of the night', () => {
  it('seals both case-board tabs, the room tooltips, the archive covers and the entire timeline at 0%', () => {
    const ui = app['ui'], game = fresh();
    ui.show('case_board', game);
    expect(root.querySelector('.modal-kicker').text).toContain('物证 0/20');
    expect(root.querySelectorAll('.room-chip').map(chip => chip.text)).toContain('??? 0/1');
    expect(root.querySelectorAll('.evidence-card')).toHaveLength(0);
    checkSealed(root.querySelector('.modal-shell'));
    button('卡关了？展开三级温和提示 ▼').click();
    checkSealed(root.querySelector('.modal-shell'));
    button('收起三级温和提示 ▲').click();
    button('人物档案与携带物品').click();
    expect(root.querySelectorAll('.dossier-card')).toHaveLength(6);
    checkSealed(root.querySelector('.modal-shell'));
    ui.show('archive_gallery', game);
    expect(button('结局卷宗 (0 / 7)').getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('.ag-rate').text).toContain('0%');
    expect(root.querySelectorAll('.ag-card')).toHaveLength(7);
    expect(root.querySelectorAll('.ag-filed')).toHaveLength(0);
    checkSealed(root.querySelector('.ag-folder'));
    button('案发时间轴 (2001–2004)').click();
    expect(root.querySelectorAll('.ag-missing')).toHaveLength(FORENSIC_TIMELINE.length);
    checkSealed(root.querySelector('.ag-folder'));
  });

  it('withholds every unflipped document back and UV reverse inscription, then remembers an actual flip', () => {
    const game = fresh(), ui = app['ui'];
    for (const doc of [...Object.values(DOCUMENTS), ...Object.values(EXPANSION_DOCUMENTS)]) {
      ui.show('inspect', game, { inspectTarget: doc.id });
      const transcript = root.querySelector('.js-inspect-transcript');
      expect(transcript.text, doc.id).toContain(doc.frontText[0]);
      expect(transcript.querySelector('.back-redacted'), doc.id).toBeDefined();
      for (const line of [...doc.backText, ...doc.uvBackText ?? []]) expect(presented(transcript), doc.id).not.toContain(line);
    }
    ui.show('inspect', game, { inspectTarget: 'ITEM-PLAYER-PHONE' });
    expect(presented(root.querySelector('.js-inspect-transcript'))).not.toContain('许明 / 灰夹克');
    const order = resume(story.discoverDocument(game, 'DOC-ORDER'));
    ui.show('inspect', order, { inspectTarget: 'DOC-ORDER' });
    expect(presented(root.querySelector('.js-inspect-transcript'))).not.toContain(DOCUMENTS['DOC-ORDER'].backText[0]);
    button('翻转背面').click();
    expect(root.querySelector('.js-inspect-transcript').text).toContain(DOCUMENTS['DOC-ORDER'].backText[0]);
    const saved = loadGameState()!;
    expect(saved.viewedDocumentBacks).toContain('DOC-ORDER');
    ui.show('inspect', resume(saved), { inspectTarget: 'DOC-ORDER' });
    expect(root.querySelector('.js-inspect-transcript').text).toContain(DOCUMENTS['DOC-ORDER'].backText[0]);
  });

  it('immediately keeps only the newest toast with an open PA dock and restores two slots on dismissal', () => {
    const ui = app['ui'], game = fresh(), stack = root.querySelector('.toast-stack');
    const messages = () => stack.children.map(child => child.text);
    ui.show('none', game);
    ui.toast('甲'); ui.toast('乙'); ui.toast('丙');
    expect(messages()).toEqual(['乙', '丙']);
    const call = story.startDialogue(game, 'ACT1_CHEN_INTRO');
    ui.refresh(call);
    expect(root.querySelector('.dialogue-dock').classList.contains('chan-pa_intercom')).toBe(true);
    expect(messages()).toEqual(['丙']);
    expect(stack.classList.contains('with-dialogue')).toBe(true);
    vi.advanceTimersByTime(2000);
    ui.toast('丁'); ui.toast('丁', 'green');
    expect(messages()).toEqual(['丁']);
    vi.advanceTimersByTime(2600);
    expect(messages()).toEqual(['丁']);
    expect(stack.children[0].classList.contains('tone-green')).toBe(true);
    ui.updateHud(reply(reply(call, 'cooperate'), 'end'), null, false);
    expect(root.querySelectorAll('.dialogue-dock')).toHaveLength(0);
    expect(stack.classList.contains('with-dialogue')).toBe(false);
    ui.toast('戊'); ui.toast('己');
    expect(messages()).toEqual(['戊', '己']);
    vi.advanceTimersByTime(4600);
    expect(messages()).toEqual([]);
  });

  it('trims pause notifications on the frame that restores the courtyard conversation', () => {
    const ui = app['ui'], stack = root.querySelector('.toast-stack');
    const game = resume(story.attemptExitEscape(readyAtCrank(restorePower(reachBlackout()), 'SEAL_CHEN')));
    const meeting = surfaceCheckpoint(game, walkYard(game.expansion!.act5!, 'shaft_awning'));
    expect(meeting.expansion.act5.activeDialogueId).toBe('ACT5_SHEN_RAIN_MEET');
    ui.show('pause', meeting);
    ui.toast('进度已写入'); ui.toast('设置已保存');
    expect(stack.children.map(child => child.text)).toEqual(['进度已写入', '设置已保存']);
    ui.show('none', meeting);
    expect(root.querySelector('.dialogue-dock').classList.contains('chan-face_to_face')).toBe(true);
    expect(stack.children.map(child => child.text)).toEqual(['设置已保存']);
    expect(stack.classList.contains('with-dialogue')).toBe(true);
  });
});
