import * as THREE from 'three';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { EXPANSION_CONTRADICTIONS, EXPANSION_ENDING_DETAILS, EXPANSION_WAYPOINTS as W, getExpansionRoomAt, type ExpansionPoint, type ExpansionWaypointId } from '../src/data/expansionData';
import { CONTRADICTIONS } from '../src/data/storyData';
import { GameApp, HidingBreath } from '../src/game/GameApp';
import { buildAct5World, type Act5World } from '../src/graphics/act5WorldBuilder';
import { LOFT_FLOOR_Y, LOFT_STEP_OFF } from '../src/graphics/loftWorldBuilder';
import { buildBunkerWorld, type BunkerWorld, type ColliderBox } from '../src/graphics/worldBuilder';
import * as yard from '../src/systems/act5Engine';
import { cctvInterruption } from '../src/systems/cctv';
import { loadCaseArchive } from '../src/systems/dossierArchive';
import { getInvestigationRoom, stepHorrorDirector, type HorrorDirectorInput } from '../src/systems/horrorDirector';
import * as loft from '../src/systems/loftEngine';
import { hasSavedGame, loadGameState, restoreExpansion, SAVE_KEY, saveGameState } from '../src/systems/saveSystem';
import * as story from '../src/systems/storyEngine';
import { getEndingSceneForState, getTrustProfile } from '../src/systems/trustEffects';
import type { BulkheadChoice, GameState, PowerZoneId, RoomId } from '../src/types';
import { OverlayManager } from '../src/ui/overlays';
import { ViewNode } from './helpers/viewNode';

type Point = GameState['playerPos'];
type Seal = Exclude<BulkheadChoice, 'none'>;
const slots = new Map<string, string>();
beforeAll(() => vi.stubGlobal('localStorage', {
  getItem: (key: string) => slots.get(key) ?? null,
  setItem: (key: string, value: string) => slots.set(key, value),
  removeItem: (key: string) => slots.delete(key),
}));
beforeEach(() => slots.clear());
afterAll(() => vi.unstubAllGlobals());

function fresh(): GameState {
  return { ...story.createInitialGameState(), started: true, expansion: restoreExpansion() };
}
function reload(game: GameState) {
  expect(saveGameState(game)).toBe(true);
  const saved = loadGameState({ withExpansion: true });
  expect(saved).toEqual(game);
  return saved!;
}
const archiveHide: HorrorDirectorInput = {
  roomId: 'ARC-05', playerPos: [5.62, 1.50, -3.19], playerForward: [1, 0, 0],
  isMoving: false, isSprinting: false, isCrouching: true, inHidingSpot: true,
  flashlightMode: 'off', lookingAtObservationGlass: false,
};
function tick(game: GameState, seconds: number, input = archiveHide) {
  return stepHorrorDirector(game, input, seconds).state;
}
const stations: Record<RoomId, Point> = {
  'CR-01': [0, 1.65, 2.2], 'COR-02': [12.8, 1.65, 0], 'PWR-03': [10.9, 1.65, 5.3],
  'DOR-04': [16.5, 1.65, 7.55], 'ARC-05': [8.2, 1.65, -6.45],
  'ISO-06': [1.2, 1.65, -8.45], 'DUCT-07': [13.2, 1.65, -7.28],
};
function visit(game: GameState, roomId: RoomId, playerPos = stations[roomId]) {
  return tick(game, .125, { ...archiveHide, roomId, playerPos, inHidingSpot: false, isMoving: true });
}
function reply(game: GameState, id: string) {
  expect(story.getAvailableDialogueChoices(game).map(choice => choice.id), game.activeDialogueId ?? 'no dialogue').toContain(id);
  return story.chooseDialogueOption(game, id).state;
}
function power(game: GameState, zone: PowerZoneId, on: boolean) {
  return game.zones[zone] === on ? game : story.togglePowerZone(game, zone);
}
function playWang(game = fresh()) {
  game = power(visit(game, 'PWR-03'), 'ZONE_DORM_ARC', true);
  game = story.collectTape(visit(game, 'ARC-05'), 'TAPE-WANG');
  return story.applyTapeDecode(game, 'TAPE-WANG', { speed: 'slow', reverse: false });
}
function silentActFour() {
  let game = visit(fresh(), 'COR-02'); // The PA rings automatically. Leave every reply unanswered.
  game = story.tryUnlockArchiveCabinet(visit(game, 'ARC-05'), '0419');
  game = story.inspectDocumentBack(story.discoverDocument(game, 'DOC-PHOTO'), 'DOC-PHOTO');
  return tick(playWang(game), story.BLACKOUT_DURATION_SEC);
}
function fetchWheel(game: GameState) {
  game = power(visit(game, 'PWR-03'), 'ZONE_ISO', true);
  game = story.collectKeyItem(visit(game, 'ISO-06'), 'ITEM-WHEEL-MAIN');
  // Leave ISO before switching its only door off at the pump-room panel.
  game = power(visit(game, 'PWR-03'), 'ZONE_ISO', false);
  game = power(game, 'ZONE_EXIT_VALVE', true);
  return story.mountExitWheel(visit(game, 'COR-02', [18.3, 1.65, 0]));
}
function seal(game: GameState, choice: Seal) {
  const next = story.chooseBulkheadSeal(visit(game, 'DUCT-07'), choice);
  expect(next.bulkheadChoice).toBe(choice);
  return next;
}
function hatch(game: GameState, site: 'hatch_foot' | 'hatch_release') {
  const [x, , z] = W[site].position;
  return visit(game, 'COR-02', [x, 1.65, z]);
}
function withLoft(game: GameState, state: loft.LoftState): GameState {
  return { ...game, expansion: { ...game.expansion, loft: state } };
}
function upstairs(game: GameState, l: loft.LoftState): GameState {
  expect(l.playerInLoft).toBe(true);
  return { ...withLoft(game, l), currentRoom: 'LOFT-08', playerPos: [LOFT_STEP_OFF, LOFT_FLOOR_Y + 1.57, W.loft_landing.position[2]] };
}
function timedRaid() {
  const game = hatch(tick(silentActFour(), story.HORROR_TIMING.firstPatrolDelaySec + 3), 'hatch_foot');
  const l = loft.enterLoft(loft.createInitialLoftState(), game);
  expect(l.loftEscapeUrgencySec).toBeGreaterThan(loft.LOFT_TIMING.warningSec);
  return upstairs(game, loft.collectLoftItem(l, 'ITEM-GATE-KEY'));
}
function slideTime(game: GameState, seconds: number) {
  const l = loft.stepLoftUrgency(game.expansion!.loft!, seconds);
  const next = tick(game, seconds, { ...archiveHide, roomId: 'COR-02', playerPos: game.playerPos, sightBlocked: () => true });
  if (l.playerInLoft) return upstairs(next, l);
  return withLoft({ ...next, playerPos: [W.hatch_foot.position[0], 1.65, W.hatch_foot.position[2]] }, l);
}

// Exercise the real held-E crank, encounter clock, and save callback. Only audiovisual outputs are stubbed.
function crank(game: GameState) {
  const app: GameApp = Object.create(GameApp.prototype);
  const exit: Point = [18.3, 1.65, 0];
  const beginEndingSequence = vi.fn();
  Object.assign(app, {
    state: visit(game, 'COR-02', exit), target: { def: { kind: 'exit_door' } }, exitCrankProgress: 0, eHeld: true,
    world: { setExitCrankProgress() {}, colliders: [] },
    // 02c: the courtyard is normally built lazily here; this suite stubs all visuals,
    // so a stand-in yard keeps the crank's lazy-ensure path without scene access.
    act5World: { setVisible() {}, colliders: [] },
    syncWorldFromState() {}, lungs: new HidingBreath(),
    sound: { playWheelCrankTick() {}, playWheelCrankRelease() {}, playBlastDoorOpen() {}, playVanHornSignal() {} },
    ui: { current: 'none', setCrankProgress() {}, setHasSave() {}, clearRoomCallout() {}, showActBanner() {}, toast() {} }, beginEndingSequence,
    player: { getPose: () => ({ pos: exit, yaw: -Math.PI / 2, pitch: 0 }), flashlightMode: 'off', battery: game.battery },
  });
  for (let frame = 0; frame < 36 && app['state'].ending === 'none' && !app['act5'].active; frame++) {
    app['state'] = tick(app['state'], .1, { ...archiveHide, roomId: 'COR-02', playerPos: exit, inHidingSpot: false, isCrouching: false });
    app['updateExitCrank'](.1);
  }
  expect(app['act5'].active || app['state'].ending !== 'none').toBe(true);
  expect(loadGameState()).toEqual(app['state']);
  return { game: app['state'], beginEndingSequence };
}

function surface(game: GameState) {
  return game.expansion!.act5!;
}
function outsideInput(site: ExpansionWaypointId, extra: Partial<yard.Act5StealthInput> = {}): yard.Act5StealthInput {
  return { playerPos: W[site].position, playerForward: [0, 0, -1], isSprinting: false, flashlightMode: 'off', ...extra };
}
function go(s: yard.Act5State, site: ExpansionWaypointId, seconds = .25) {
  return yard.stepAct5Stealth(s, outsideInput(site), seconds);
}
function talk(s: yard.Act5State, choice: string) {
  expect(yard.getAct5DialogueChoices(s).map(option => option.id), s.activeDialogueId ?? 'no conversation').toContain(choice);
  return s.guCallSource ? yard.resolveGuPhoneChoice(s, choice) : yard.resolveShenRainChoice(s, choice);
}
function resumeYard(game: GameState, act5: yard.Act5State) {
  const [x, floor, z] = act5.playerPos;
  return reload({ ...game, currentRoom: getExpansionRoomAt(act5.playerPos) ?? game.currentRoom,
    playerPos: [x, floor + 1.65, z], expansion: { ...game.expansion, act5 } }).expansion.act5;
}
function leaveUnderground(choice: Seal) {
  return crank(seal(fetchWheel(silentActFour()), choice)).game;
}

describe('out-of-order entries and unbriefed escape routes', () => {
  it.each(['COR-02', 'PWR-03', 'DOR-04', 'ARC-05'] as const)('can visit %s before reading the work order', room => {
    let game = visit(fresh(), 'COR-02');
    expect(game.activeDialogueId).toBe('ACT1_CHEN_INTRO');
    game = visit(game, room);
    if (room === 'COR-02') game = story.discoverDocument(game, 'DOC-SLOT-NOTE');
    if (room === 'PWR-03') game = story.discoverDocument(game, 'ITEM-ZHOU-REMAINS');
    if (room === 'DOR-04') game = story.discoverDocument(story.tryUnlockDormLocker(game, '1114'), 'DOC-LETTER');
    if (room === 'ARC-05') game = story.discoverDocument(story.tryUnlockArchiveCabinet(game, '0419'), 'DOC-PHOTO');
    expect(game.currentRoom).toBe(room);
    expect(game.act).toBe(room === 'PWR-03' || room === 'COR-02' ? 2 : 1);
    const blackout = playWang(reload(game));
    expect(blackout.act).toBe(3);
    const survived = tick(blackout, 28);
    expect(survived).toMatchObject({ act: 4, ending: 'none', horror: { injuries: 0 } });
    expect(survived.discoveredDocuments).not.toContain('DOC-ORDER');
    expect(survived.hintLevelsUnlocked).toEqual({});
  });

  it.each(['cabinet first', 'locker first'])('keeps memorized codes, both contents and one key across reloads (%s)', order => {
    let game = fresh();
    if (order === 'cabinet first') {
      game = story.tryUnlockArchiveCabinet(visit(game, 'ARC-05'), '0419');
      expect(game.keyItems).toEqual([]);
      expect(game.archiveCabinetUnlocked).toBe(true);
    }
    game = reload(story.tryUnlockDormLocker(visit(game, 'DOR-04'), '1114'));
    game = story.discoverDocument(game, 'DOC-LETTER');
    game = reload(story.tryUnlockArchiveCabinet(visit(game, 'ARC-05'), '0419'));
    game = story.inspectDocumentBack(story.discoverDocument(game, 'DOC-PHOTO'), 'DOC-PHOTO');
    expect(story.tryUnlockArchiveCabinet(game)).toBe(game);
    expect(story.tryUnlockDormLocker(game, '1114')).toBe(game);
    expect(game.keyItems).toEqual(['ITEM-ARC-KEY']);
    expect(game.discoveredDocuments).toEqual(['DOC-LETTER', 'DOC-PHOTO']);
    expect(story.canSealBoth(tick(playWang(game), 28))).toBe(true);
  });

  it.each([['dorm_locker', '1114'], ['archive_cabinet', '0419']] as const)(
    'enters the memorized %s code through its actual keypad after a wrong submission', (kind, code) => {
      const previous = globalThis.document;
      vi.stubGlobal('document', { createElement: (tag: string) => new ViewNode(tag) });
      onTestFinished(() => { vi.stubGlobal('document', previous); });
      const modal = new ViewNode(), close = vi.fn();
      const ui: OverlayManager = Object.create(OverlayManager.prototype);
      const app: GameApp = Object.create(GameApp.prototype);
      const g = visit(fresh(), kind === 'dorm_locker' ? 'DOR-04' : 'ARC-05');
      Object.assign(app, { state: g, syncWorldFromState() {}, sound: { playKeypadBeep() {}, playDoorUnlock() {} },
        ui: { toast() {}, setHasSave() {} }, player: { getPose: () => ({ pos: g.playerPos, yaw: 0, pitch: 0 }), flashlightMode: 'off', battery: g.battery } });
      Object.assign(ui, { activeOverlay: kind, keypadCode: '', modalLayer: modal, renderedModalKey: '', caseScroll: new Map(),
        cb: { onCloseOverlay: close, onUnlockDormLocker: (digits: string) => app['handleUnlockDormLocker'](digits),
          onUnlockArchiveCabinet: (digits: string) => app['handleUnlockArchiveCabinet'](digits) } });
      ui['renderModal'](g);
      const press = (key: string) => modal.querySelectorAll('.keypad-btn').find(button => button.text === key)!.click();
      for (const key of ['9', '清除', '1', '开锁']) press(key);
      expect(modal.querySelector('.keypad-display').text).toBe('····');
      expect(close).toHaveBeenCalledTimes(0);
      for (const key of code) press(key);
      expect(modal.querySelector('.keypad-display').text).toBe(code);
      press('开锁');
      expect(close).toHaveBeenCalledOnce();
      const saved = loadGameState()!;
      expect(saved.discoveredDocuments).toEqual([]);
      expect(kind === 'dorm_locker' ? saved.dormLockerUnlocked : saved.archiveCabinetUnlocked).toBe(true);
    });

  it.each([
    ['SEAL_SHEN', 'bad_freed_killer'], ['SEAL_CHEN', 'true_dawn_escape'], ['SEAL_BOTH', 'secret_seal_both'],
  ] as const)('honours %s with zero PA replies, no shift tape and no briefing', (choice, ending) => {
    const game = leaveUnderground(choice);
    if (choice === 'SEAL_SHEN') {
      expect(game.ending).toBe(ending);
      expect(getEndingSceneForState(game)?.coda).toBeTruthy();
    } else {
      expect(game.ending).toBe('none');
      expect(loadCaseArchive().unlockedEndings).toContain(ending);
    }
    expect(game.chenTrust).toBe(0);
    expect(game.collectedTapes).toEqual(['TAPE-WANG']);
    expect(game.seenDialogues.filter(id => id.startsWith('ACT1_CHEN') || id.startsWith('ACT2_CHEN'))).toEqual(['ACT1_CHEN_INTRO']);
    expect(game.discoveredDocuments).not.toContain('DOC-ORDER');
    expect(surface(game).route).toBe(choice === 'SEAL_SHEN' ? null : choice);
  });
});

describe('mid-encounter save slots', () => {
  it('resumes at half blackout with the same remaining events and exactly one return of power', () => {
    const mid = tick(playWang(), 14);
    expect(mid.horror.blackoutRemainingSec).toBe(14);
    expect(cctvInterruption(mid)).toBe('blackout');
    const reference = stepHorrorDirector(mid, archiveHide, 14);
    const resumed = stepHorrorDirector(reload(mid), archiveHide, 14);
    expect(resumed).toEqual(reference);
    expect(resumed.events.filter(e => e.type.startsWith('blackout')).map(e => e.type)).toEqual(['blackout_end']);
    expect(resumed.state.act).toBe(4);
    expect(cctvInterruption(resumed.state)).toBeNull();
  });

  it.each(['approach', 'sweep', 'back_out'] as const)('reconstructs an archive investigation during %s', phase => {
    let mid = tick(playWang(), .125, { ...archiveHide, isSprinting: true, isMoving: true, inHidingSpot: false });
    for (let n = 0; n < 160 && mid.horror.stalker.investigationPhase !== phase; n++) mid = tick(mid, .125);
    expect(mid.horror.stalker.investigationPhase).toBe(phase);
    mid = tick(mid, .25);
    expect(mid.horror.stalker.investigationPhase).toBe(phase);
    const saved = reload(mid);
    expect(getInvestigationRoom(saved.horror.stalker)).toBe(phase === 'back_out' ? null : 'ARC-05');
    const actual = stepHorrorDirector(saved, archiveHide, .125);
    expect(actual.state.horror.stalker.investigationPhase).toBe(phase);
    expect(actual).toEqual(stepHorrorDirector(mid, archiveHide, .125));
    const rest = mid.horror.blackoutRemainingSec - .125;
    expect(stepHorrorDirector(actual.state, archiveHide, rest)).toEqual(stepHorrorDirector(tick(mid, .125), archiveHide, rest));
    expect(tick(actual.state, rest).act).toBe(4);
  });

  it.each([false, true])('restores a borrowed ladder with bolt dropped = %s, then spends the remaining time once', bolted => {
    let game = slideTime(timedRaid(), 1.375);
    const before = game.expansion!.loft!;
    if (bolted) game = withLoft(game, loft.dropLoftBolt(before));
    const loaded = reload(game), l = loaded.expansion.loft;
    expect(l.loftEscapeUrgencySec - before.loftEscapeUrgencySec).toBe(bolted ? loft.LOFT_TIMING.boltDelaySec : 0);
    expect(l.boltDropped).toBe(bolted);
    if (bolted) expect(loft.dropLoftBolt(l)).toBe(l);
    const warning = slideTime(loaded, l.loftEscapeUrgencySec - 6.5);
    expect(warning.expansion!.loft!.lastCallout).toBe('loft_warning');
    const down = slideTime(reload(warning), 6.5);
    expect(down.currentRoom).toBe('COR-02');
    expect(down.expansion!.loft).toMatchObject({ playerInLoft: false, boltDropped: false, loftEscapeUrgencySec: 0,
      collectedLoftItems: ['ITEM-GATE-KEY'], lastCallout: 'loft_slip_out' });
    expect(loft.stepLoftUrgency(reload(down).expansion.loft, 10)).toEqual(down.expansion!.loft);
  });

  it('saves just before the final pursuit, again inside it, and never grants another nine seconds', () => {
    const game = seal(fetchWheel(silentActFour()), 'SEAL_BOTH');
    const armed = reload(tick(game, 8.875));
    expect(armed.horror.stalker).toMatchObject({ active: false, nextWaveSec: .125 });
    const start = stepHorrorDirector(armed, archiveHide, .125);
    expect(start.state.horror.stalker.active).toBe(true);
    const mid = tick(start.state, 11.375), continued = stepHorrorDirector(reload(mid), archiveHide, 20);
    expect(continued).toEqual(stepHorrorDirector(mid, archiveHide, 20));
    expect(continued.state.horror.stalker).toMatchObject({ active: true, patrolTimerSec: 31.375 });
    expect(continued.events.some(e => e.type === 'alarm_siren')).toBe(true);
    expect(crank(continued.state).game.expansion?.act5).toMatchObject({ active: true, route: 'SEAL_BOTH' });
    expect(loadCaseArchive().unlockedEndings).toContain('secret_seal_both');
  });
});

describe('courtyard checkpoints under pressure', () => {
  for (const shen of ['waiting', 'fled'] as const) {
    for (const cabinet of ['locked', 'unlocked'] as const) {
      it.each(['distracted', 'alerted'] as const)(`resumes a %s driver, ${cabinet} drawer and ${shen} Shen`, driver => {
        const game = leaveUnderground('SEAL_CHEN');
        let s = surface(game);
        if (shen === 'fled') s = talk(go(s, 'shaft_awning'), 'let_pass');
        else {
          // Walk around the trigger circle on the south side of the landing.
          for (const position of [[22.8, 1.82, .87], [24, 1.82, 1.1], [26.5, 1.82, 1.1]] as const) {
            s = yard.stepAct5Stealth(s, { ...outsideInput('exit_sill'), playerPos: position }, .25);
          }
        }
        if (cabinet === 'unlocked') s = yard.unlockGateCabinet(go(s, 'gate_cabinet'), '0919');
        const splash = outsideInput('yard_puddle', { isSprinting: true });
        if (driver === 'distracted') {
          s = yard.triggerYardDistraction(go(s, 'yard_breaker'));
          s = yard.stepAct5Stealth(s, splash, 1.125);
          expect(s.vanPatrol.diversion).toMatchObject({ source: 'yard_breaker', ticksLeft: 60 });
        } else {
          for (let n = 0; n < 120 && s.vanPatrol.detection < 50; n++) s = yard.stepAct5Stealth(s, splash, .25);
          s = yard.stepAct5Stealth(s, splash, .125);
          expect(s.lastCallout).toBe('driver_alert');
          expect(s.vanPatrol.detection).toBeGreaterThanOrEqual(50);
          expect(s.vanPatrol.diversion).toBeNull();
        }
        expect(s).toMatchObject({ shenOutcome: shen, gateCabinetUnlocked: cabinet === 'unlocked', activeDialogueId: null,
          vanPatrol: { remainderSec: .125, catches: 0 } });
        const saved = resumeYard(game, s);
        expect(yard.getVanPatrolPose(saved)).toEqual(yard.getVanPatrolPose(s));
        const next = yard.stepAct5Stealth(saved, splash, 1.875);
        expect(next).toEqual(yard.stepAct5Stealth(s, splash, 1.875));
        const atDrawer = go(next, 'gate_cabinet');
        expect(yard.unlockGateCabinet(atDrawer, '0419')).toBe(atDrawer);
        const mobile = yard.collectPlayerPhone(yard.unlockGateCabinet(atDrawer, '0919'));
        const hungUp = talk(resumeYard(game, mobile), 'hang_up');
        const reported = yard.callAct5Police(go(hungUp, 'ridge_signal'), 'ridge_signal');
        expect(yard.attemptAct5Escape(go(reported, 'road_barrier')).ending).toBe('act5_dawn_witness');
      });
    }
  }

  it('preserves a first catch, its grace and the second-catch ending on separate reloads', () => {
    const game = leaveUnderground('SEAL_BOTH');
    const splash = outsideInput('yard_puddle', { isSprinting: true });
    const caught = yard.stepAct5Stealth(surface(game), splash, 4);
    expect(caught).toMatchObject({ playerPos: W.drainage_ditch.position, ending: 'none', vanPatrol: { catches: 1 } });
    expect(caught.vanPatrol.graceTicks).toBeGreaterThan(0);
    let s = resumeYard(game, caught);
    const grace = s.vanPatrol.graceTicks / 4;
    s = yard.stepAct5Stealth(s, splash, grace);
    expect(s.vanPatrol).toMatchObject({ catches: 1, detection: 0, graceTicks: 0 });
    for (let n = 0; n < 150 && s.ending === 'none'; n++) s = yard.stepAct5Stealth(s, splash, .25);
    expect(s).toMatchObject({ ending: 'act5_hushed_disappearance', hushCause: 'caught', vanPatrol: { catches: 2 } });
    const ended = resumeYard(game, s);
    expect(yard.stepAct5Stealth(ended, splash, 10)).toBe(ended);
    expect(yard.getAct5EndingScene(ended)?.lines[0]).toContain('第二次');
  });
});

describe('corrupt, partial and older localStorage payloads', () => {
  const corruptions: [string, (game: GameState) => unknown][] = [
    ['NaN coordinate serialized as null', s => ({ ...s, playerPos: [0, NaN, 2.2] })],
    ['truncated position', s => ({ ...s, playerPos: [0, 1.65] })],
    ['unknown room', s => ({ ...s, currentRoom: 'COR-22' })],
    ['loft room without a climb', s => ({ ...s, currentRoom: 'LOFT-08' })],
    ['future version', s => ({ ...s, version: s.version + 1 })],
    ['negative battery', s => ({ ...s, battery: -1 })],
    ['battery above 100', s => ({ ...s, battery: 100.01 })],
    ['trust above maximum', s => ({ ...s, chenTrust: 101 })],
    ['trust below minimum', s => ({ ...s, shenTrust: -101 })],
    ['dread above peak', s => ({ ...s, horror: { ...s.horror, dread: 100, peakDread: 99 } })],
    ['negative dread', s => ({ ...s, horror: { ...s.horror, dread: -1 } })],
    ['missing patrol', s => ({ ...s, horror: { ...s.horror, stalker: undefined } })],
    ['partial loft', s => ({ ...s, expansion: { loft: { playerInLoft: true } } })],
    ['truncated courtyard clock', s => ({ ...s, expansion: { act5: { ...yard.createInitialAct5State(), vanPatrol: {} } } })],
  ];
  it.each(corruptions)('rejects %s and leaves an in-memory investigation usable', (_label, corrupt) => {
    const running = story.tryUnlockDormLocker(fresh(), '1114');
    slots.set(SAVE_KEY, JSON.stringify(corrupt(running)));
    expect(loadGameState({ withExpansion: true })).toBeNull();
    const recovered = reload(story.discoverDocument(running, 'DOC-LETTER'));
    expect(recovered.discoveredDocuments).toEqual(['DOC-LETTER']);
    expect(recovered.keyItems).toEqual(['ITEM-ARC-KEY']);
  });
  it.each(['{"version":2,', '{"playerPos":[NaN,0,0]}', 'null', '[]'])('handles raw damaged JSON %s', raw => {
    slots.set(SAVE_KEY, raw);
    expect(loadGameState()).toBeNull();
    expect(reload(fresh()).act).toBe(1);
  });
  it('rejects a syntactically valid number that overflows on parse', () => {
    slots.set(SAVE_KEY, JSON.stringify(fresh()).replace('"playerPos":[0,1.65,2.2]', '"playerPos":[1e400,1.65,2.2]'));
    expect(loadGameState()).toBeNull();
  });
  it('hydrates missing expansion siblings on an older half-spent blackout and can finish it', () => {
    const mid = tick(playWang(), 11.125);
    slots.set(SAVE_KEY, JSON.stringify({ ...mid, expansion: undefined, viewedDocumentBacks: undefined }));
    const old = loadGameState()!;
    expect(old.expansion).toBeUndefined();
    const loaded = loadGameState({ withExpansion: true })!;
    expect(loaded.expansion).toEqual(restoreExpansion());
    expect(loaded.viewedDocumentBacks).toEqual([]);
    expect(reload(tick(loaded, 16.875)).horror.act3Survived).toBe(true);
  });
  it('reloads the last valid sub-tick of the final van leg and crosses the loop seam exactly once', () => {
    const g = leaveUnderground('SEAL_BOTH');
    const s = go(surface(g), 'pine_shadow', 29.875);
    expect(s.vanPatrol).toMatchObject({ loopTick: 119, remainderSec: .125 });
    const restored = resumeYard(g, s);
    const last = yard.getVanPatrolPose(restored);
    const next = go(restored, 'pine_shadow', .125);
    expect(next.vanPatrol).toMatchObject({ loopTick: 0, remainderSec: 0 });
    const first = yard.getVanPatrolPose(next);
    expect(last.position.every(Number.isFinite)).toBe(true);
    expect(Math.hypot(last.position[0] - first.position[0], last.position[2] - first.position[2])).toBeLessThan(.2);
  });
  it.each([[120, 0], [119, .25]])('can safely render or reject a stored van clock at (%s, %s)', (loopTick, remainderSec) => {
    const g = leaveUnderground('SEAL_BOTH'), s = surface(g);
    slots.set(SAVE_KEY, JSON.stringify({ ...g, expansion: { ...g.expansion, act5: { ...s, vanPatrol: { ...s.vanPatrol, loopTick, remainderSec } } } }));
    expect(loadGameState({ withExpansion: true })).toBeNull();
  });
  it.each([[120, 0], [119, .25], [-1, .125], [12.5, 0], [NaN, Infinity], [119, .24999999999999997]])(
    'draws and advances an in-memory patrol clock at (%s, %s) without indexing past the last leg', (loopTick, remainderSec) => {
      const s = surface(leaveUnderground('SEAL_BOTH'));
      const input = { ...s, vanPatrol: { ...s.vanPatrol, loopTick, remainderSec } };
      for (const result of [input, go(input, 'pine_shadow', .125)]) {
        const pose = yard.getVanPatrolPose(result);
        expect([...pose.position, pose.beamYaw, pose.headlightYaw].every(Number.isFinite)).toBe(true);
      }
      const next = go(input, 'pine_shadow', .25).vanPatrol;
      expect(yard.isValidPatrolClock(next.loopTick, next.remainderSec)).toBe(true);
  });
  it('retains a new valid slot when another tab replaces a torn slot during recovery', () => {
    const good = JSON.stringify(story.tryUnlockDormLocker(fresh(), '1114'));
    slots.set(SAVE_KEY, good);
    vi.spyOn(localStorage, 'getItem').mockReturnValueOnce('{"version":');
    try {
      expect(loadGameState()).toBeNull();
      expect(localStorage.getItem(SAVE_KEY)).toBe(good);
      expect(loadGameState()?.dormLockerUnlocked).toBe(true);
    } finally {
      vi.restoreAllMocks();
    }
  });
  it('leaves a newer-version slot intact when the title checks whether Continue is available', () => {
    const g = fresh(), raw = JSON.stringify({ ...g, version: g.version + 1 });
    slots.set(SAVE_KEY, raw);
    expect(hasSavedGame()).toBe(false);
    expect(localStorage.getItem(SAVE_KEY)).toBe(raw);
  });
});

describe('simultaneous breaker trips, patrol boundaries and breath', () => {
  for (const edge of ['start', 'end'] as const) {
    it.each([3, 4])(`trips %i zones on the exact patrol ${edge} frame`, count => {
      let s = tick(silentActFour(), story.HORROR_TIMING.firstPatrolDelaySec + (edge === 'end' ? 18 : 0) - 5);
      s = story.togglePowerZone(story.togglePowerZone(s, 'ZONE_DORM_ARC'), 'ZONE_ISO');
      if (count === 4) s = story.togglePowerZone(s, 'ZONE_EXIT_VALVE');
      expect(story.getActiveZoneCount(s.zones)).toBe(count);
      const last = reload(tick(s, 4.875));
      expect(last.horror).toMatchObject({ overloadTimerSec: 4.875, stalker: { active: edge === 'end' } });
      const trip = stepHorrorDirector(last, archiveHide, .125);
      expect(trip.events.filter(e => e.type === 'blackout_start').map(e => e.roomId)).toEqual(['PWR-03']);
      expect(trip.state.zones).toEqual({ ZONE_CORRIDOR: true, ZONE_DORM_ARC: false, ZONE_ISO: false, ZONE_EXIT_VALVE: false });
      expect(trip.state.horror).toMatchObject({ blackoutActive: false, overloadTimerSec: 0, stalker: { active: edge === 'start' } });
      expect(getInvestigationRoom(trip.state.horror.stalker)).toBe(edge === 'start' ? 'PWR-03' : null);
      const rest = stepHorrorDirector(reload(trip.state), archiveHide, 1);
      expect(rest.events.some(e => e.type === 'blackout_start')).toBe(false);
    });
  }
  it('ignores all breaker inputs throughout the scripted outage and accepts the first post-cut input', () => {
    let s = playWang();
    const zones = Object.keys(s.zones) as PowerZoneId[];
    for (let n = 0; n < 112; n++) {
      for (const z of zones) expect(story.togglePowerZone(s, z)).toBe(s);
      expect(story.getActiveZoneCount(s.zones)).toBe(0);
      s = tick(s, .25);
      if (n === 55) s = reload(s);
    }
    expect(s.act).toBe(4);
    expect(story.togglePowerZone(s, 'ZONE_EXIT_VALVE').zones.ZONE_EXIT_VALVE).toBe(true);
  });

  it('spends a full breath during a same-room lamp sweep and can leave cover in mid-gasp', () => {
    const tank: HorrorDirectorInput = { ...archiveHide, roomId: 'PWR-03', playerPos: [9.81, .6, 4.79] };
    // The shift clock selects the pump room on this quiet round. Begin holding three seconds before it starts.
    let s = tick(playWang(tick(fresh(), 81)), 28 + 21, tank);
    const lungs = new HidingBreath();
    const cues = [];
    for (let frame = 0; frame < 60; frame++) {
      cues.push(lungs.step(true, .125));
      s = tick(s, .125, { ...tank, holdingBreath: lungs.holding, breathGasp: lungs.gaspSec > 0 });
    }
    expect(cues.filter(Boolean)).toEqual(['hold', 'gasp']);
    expect(s.horror.stalker).toMatchObject({ investigateRoom: 'PWR-03', investigationPhase: 'sweep' });
    expect(s.horror.noiseDb).toBe(64);
    expect(s.horror.stalker.detection).toBeGreaterThan(0);
    const player = { setEnabled: vi.fn(), setPose: vi.fn() };
    const app: GameApp = Object.create(GameApp.prototype);
    const exit: Point = [9.08, 1.65, 5.11];
    Object.assign(app, { state: s, hidingSpot: { exitPos: exit, insideYaw: 0 }, lungs, player, breathKeyDown: true,
      sound: { playHideExit() {} }, ui: { current: 'none', setHidingOverlay() {} } });
    app['exitHidingSpot']();
    expect(player.setPose).toHaveBeenCalledWith(exit, 0, 0);
    expect(player.setEnabled).toHaveBeenCalledWith(true);
    expect(lungs.gaspSec).toBeCloseTo(.6);
    const atExit = { ...tank, playerPos: exit, sightBlocked: () => true, breathGasp: true };
    const stillHidden = tick(s, .125, atExit);
    const previousSuspicion = s.horror.stalker.detection;
    s = tick(s, .125, { ...atExit, inHidingSpot: false, isCrouching: false });
    expect(s.horror.noiseDb).toBe(64);
    expect(s.horror.stalker.detection).toBe(stillHidden.horror.stalker.detection);
    expect(s.horror.stalker.detection).toBeGreaterThan(previousSuspicion);
    expect(s.horror.injuries).toBe(0);
    expect(lungs.step(false, .6)).toBeNull();
    expect(lungs.gaspSec).toBe(0);
    expect(reload(s).playerPos).toEqual(exit);
  });
});

describe('frame clocks under load', () => {
  function clocks() {
    const game = tick(playWang(), 2.125);
    const l = timedRaid().expansion!.loft!;
    const s = yard.triggerYardDistraction(go(surface(leaveUnderground('SEAL_BOTH')), 'yard_breaker'));
    expect(s.vanPatrol.diversion?.ticksLeft).toBeGreaterThan(0);
    return { game, l, s };
  }
  it.each([0, -1, NaN, Infinity])('keeps all three active simulations unchanged for dt=%s', dt => {
    const { game, l, s } = clocks();
    const frame = stepHorrorDirector(game, archiveHide, dt);
    expect(frame.state).toBe(game);
    expect(frame.events).toEqual([]);
    expect(loft.stepLoftUrgency(l, dt)).toBe(l);
    expect(yard.stepAct5Stealth(s, outsideInput('yard_puddle'), dt)).toBe(s);
  });
  it('accounts for a microsecond without dropping time or inventing a patrol beat', () => {
    const { game, l, s } = clocks();
    const dt = .000001, h = stepHorrorDirector(game, archiveHide, dt);
    expect(h.state.elapsedSec - game.elapsedSec).toBeCloseTo(dt, 10);
    expect(h.events).toEqual([]);
    expect(l.loftEscapeUrgencySec - loft.stepLoftUrgency(l, dt).loftEscapeUrgencySec).toBeCloseTo(dt, 10);
    const p = yard.stepAct5Stealth(s, outsideInput('yard_puddle'), dt).vanPatrol;
    expect(p).toEqual({ ...s.vanPatrol, remainderSec: dt });
  });
  it('spends a ten-second frame identically to eighty eighth-seconds in all three crises', () => {
    const { game, l, s } = clocks();
    const input = outsideInput('yard_puddle', { isSprinting: true });
    const whole = stepHorrorDirector(game, archiveHide, 10);
    let h = game, upstairsState = l, outside = s;
    const events = [];
    for (let n = 0; n < 80; n++) {
      const part = stepHorrorDirector(h, archiveHide, .125);
      h = part.state; events.push(...part.events);
      upstairsState = loft.stepLoftUrgency(upstairsState, .125);
      outside = yard.stepAct5Stealth(outside, input, .125);
    }
    expect(whole).toEqual({ state: h, events });
    expect(loft.stepLoftUrgency(l, 10)).toEqual(upstairsState);
    expect(yard.stepAct5Stealth(s, input, 10)).toEqual(outside);
    expect(outside.vanPatrol.diversion?.ticksLeft).toBe(24);
  });
});

type Foot = readonly [x: number, z: number];
const feet = ([x, , z]: ExpansionPoint): Foot => [x, z];
const radius = .35;

// Exact swept-disc clearance on each grid edge. On short off-grid connectors the enclosing
// rectangle is conservative at corners. Neither check can jump across a thin wall.
function obstacle(boxes: readonly ColliderBox[], [x, z]: Foot, [tx, tz]: Foot) {
  const west = Math.min(x, tx), east = Math.max(x, tx), north = Math.min(z, tz), south = Math.max(z, tz);
  return boxes.find(b => {
    if (!b.active) return false;
    const dx = Math.max(b.minX - east, west - b.maxX, 0), dz = Math.max(b.minZ - south, north - b.maxZ, 0);
    return dx * dx + dz * dz < (radius - 1e-9) ** 2;
  });
}

function survey(boxes: ColliderBox[], [minX, minZ]: Foot, [maxX, maxZ]: Foot, inside = (_x: number, _z: number) => true) {
  const fixed = boxes.filter(b => b.active).map(b => ({ ...b }));
  const width = Math.round((maxX - minX) * 10) + 1, height = Math.round((maxZ - minZ) * 10) + 1;
  const edges = new Uint8Array(width * height), offsets = [1, width, -1, -width];
  const point = (i: number): Foot => [minX + (i % width) / 10, minZ + Math.floor(i / width) / 10];
  for (let i = 0; i < edges.length; i++) {
    const p = point(i);
    if (!inside(...p)) continue;
    for (const dir of [0, 1]) {
      const j = i + offsets[dir];
      if (j >= edges.length || (dir === 0 && j % width === 0)) continue;
      const q = point(j);
      if (inside(...q) && !obstacle(fixed, p, q)) {
        edges[i] |= 1 << dir;
        edges[j] |= 1 << (dir + 2);
      }
    }
  }
  function anchor(p: Foot) {
    const x = (p[0] - minX) * 10, z = (p[1] - minZ) * 10;
    if (x < 0 || x > width - 1 || z < 0 || z > height - 1 || !inside(...p)) return undefined;
    const ids = [Math.floor(z), Math.ceil(z)].flatMap(row => [row * width + Math.floor(x), row * width + Math.ceil(x)]);
    return ids.find(i => edges[i] !== 0 && !obstacle(fixed, p, point(i)));
  }
  return function path(from: Foot, to: Foot): Foot[] | null {
    const start = anchor(from), target = anchor(to);
    if (start === undefined || target === undefined) return null;
    const prev = new Int32Array(edges.length).fill(-1), queue = [start];
    prev[start] = start;
    for (let head = 0; head < queue.length && prev[target] < 0; head++) {
      const i = queue[head];
      for (const [dir, offset] of offsets.entries()) {
        const j = i + offset;
        if (edges[i] & (1 << dir) && prev[j] === -1) {
          queue.push(j);
          prev[j] = i;
        }
      }
    }
    if (prev[target] < 0) return null;
    const route = [to];
    for (let i = target; i !== start; i = prev[i]) route.push(point(i));
    route.push(point(start), from);
    return route.reverse();
  };
}

// Procedural scene construction needs a 2D canvas. All meshes, transforms and colliders are real.
function drawingSurface() {
  const ignore = () => {};
  const gradient = { addColorStop: ignore };
  const pixels = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(4 * width * height) });
  const canvas = { width: 300, height: 150, getContext: (): object => ink };
  const methods: Record<string, unknown> = {
    canvas, createImageData: pixels, getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w, h),
    measureText: (s: string) => ({ width: 8 * s.length }), createPattern: () => gradient,
    createLinearGradient: () => gradient, createRadialGradient: () => gradient,
  };
  const ink = new Proxy(methods, { get: (obj, key: string) => obj[key] ?? ignore });
  return canvas;
}

describe('campaigns across the actual floor plans', () => {
  let bunker: BunkerWorld, exterior: Act5World;
  let isoOpen: ReturnType<typeof survey>, isoClosed: typeof isoOpen, deck: typeof isoOpen, yardFloor: typeof isoOpen;
  const landing: Foot = [LOFT_STEP_OFF, W.loft_landing.position[2]];
  const start: Foot = [0, 2.2];
  const ordinary = story.createInitialGameState().zones;
  const isoPower = { ...ordinary, ZONE_ISO: true };
  function surveyBunker() {
    return survey(bunker.colliders, [-5, -11], [19, 9.2], (x, z) => (x >= 5 || z <= 4) && (x <= 15.5 || z >= -2.2));
  }
  beforeAll(() => {
    exterior = buildAct5World(new THREE.Scene());
    exterior.setVisible(true);
    yardFloor = survey(exterior.colliders, [19, -10], [41, 10], (x, z) => getExpansionRoomAt([x, 1.82, z]) !== null);
    vi.stubGlobal('document', { createElement: drawingSurface });
    vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} closePath() {} });
    bunker = buildBunkerWorld(new THREE.Scene());
    isoClosed = surveyBunker();
    bunker.updatePowerVisuals(isoPower, false, false, 1);
    isoOpen = surveyBunker();
    deck = survey(bunker.getCollidersAtElevation(6.75), [5.1, -3.8], [11.6, 1.6]);
  });
  afterAll(() => { bunker?.dispose(); exterior?.dispose(); });
  beforeEach(() => {
    exterior.setVisible(true);
    bunker.resetTransientVisuals();
    bunker.setDormLockerOpened(false);
    bunker.setArchiveCabinetOpened(false);
    bunker.setExitDoorOpenProgress(0);
    bunker.updatePowerVisuals(ordinary, false, false, 1);
  });

  function walk(game: GameState, to: Foot) {
    const route = (story.isZonePowered(game, 'ZONE_ISO') ? isoOpen : isoClosed)(feet(game.playerPos), to);
    if (!route) throw Error(`No bunker route from ${feet(game.playerPos)} to ${to}`);
    bunker.updatePowerVisuals(game.zones, game.horror.blackoutActive, false, 1);
    for (let i = 1; i < route.length; i++) {
      const [x, z] = route[i], [px, pz] = route[i - 1], length = Math.hypot(x - px, z - pz);
      if (!length) continue;
      const pos = new THREE.Vector3(x, 1.05, z), roomId = bunker.getRoomAt(x, z);
      game = tick(game, length / 1.12, { ...archiveHide, roomId, playerPos: pos, playerForward: [(x-px)/length, 0, (z-pz)/length],
        isMoving: true, inHidingSpot: bunker.isPlayerInHidingSpot(pos, roomId, true), sightBlocked: bunker.sightBlocked });
      if (game.ending !== 'none') throw Error('Campaign ended on the walk to ' + to);
    }
    return game;
  }
  function walkOutside(s: yard.Act5State, site: ExpansionWaypointId) {
    if (s.playerPos[0] < W.exit_sill.position[0]) {
      bunker.setExteriorPlayable(true);
      bunker.setExitDoorOpenProgress(1);
      expect(obstacle([...bunker.colliders, ...exterior.colliders], feet(s.playerPos), feet(W.exit_sill.position))).toBeUndefined();
      s = go(s, 'exit_sill');
    }
    const route = yardFloor(feet(s.playerPos), feet(W[site].position));
    if (!route) throw Error('No courtyard route to ' + site);
    for (let i = 1; i < route.length; i++) {
      const [x, z] = route[i], [px, pz] = route[i-1], length = Math.hypot(x-px, z-pz);
      if (!length) continue;
      s = yard.stepAct5Stealth(s, { ...outsideInput(site), playerPos: [x, exterior.getGroundHeight(x,z), z],
        playerForward: [(x-px)/length, 0, (z-pz)/length] }, length / 2.45);
      if (s.activeDialogueId) break;
    }
    return s;
  }
  function startCutAtDeck(game: GameState) {
    game = power(walk(game, feet(stations['PWR-03'])), 'ZONE_DORM_ARC', true);
    game = story.collectTape(walk(game, feet(stations['ARC-05'])), 'TAPE-WANG');
    game = story.applyTapeDecode(game, 'TAPE-WANG', { speed: 'slow', reverse: false });
    expect(game.act).toBe(3);
    return game;
  }
  function getToActFour(game: GameState) {
    game = startCutAtDeck(game);
    const spot = bunker.getHidingSpotPose('hide_arc_cabinet')!;
    game = walk(game, feet(spot.exitPos));
    const left = game.horror.blackoutRemainingSec;
    game = tick(game, left, { ...archiveHide, playerPos: spot.insidePos });
    expect(game).toMatchObject({ act: 4, horror: { injuries: 0, act3Survived: true } });
    return tick(game, .125, { ...archiveHide, playerPos: spot.exitPos, inHidingSpot: false });
  }
  function powerExit(game: GameState, takeLedger: boolean) {
    game = power(walk(game, feet(stations['PWR-03'])), 'ZONE_ISO', true);
    game = walk(game, feet(stations['ISO-06']));
    if (takeLedger) {
      game = story.discoverDocument(game, 'DOC-SCRATCH');
      game = story.tryOpenSecretStash(walk(game, [8.3, -10]));
      expect(game.keyItems).toContain('ITEM-WHEEL-BACKUP');
    } else game = story.collectKeyItem(game, 'ITEM-WHEEL-MAIN');
    game = power(walk(game, feet(stations['PWR-03'])), 'ZONE_ISO', false);
    game = power(game, 'ZONE_EXIT_VALVE', true);
    return story.mountExitWheel(walk(game, [18.3, 0]));
  }
  function serviceLoft(game: GameState) {
    game = walk(game, feet(W.hatch_release.position));
    const released = loft.releaseLoftHatch(game.expansion!.loft!, game);
    game = walk(game, feet(W.hatch_foot.position));
    // A live sweep can temporarily hold the ladder even with the service ring released.
    for (let n = 0; n < 180 && !loft.canEnterLoft(released, game); n++) {
      game = tick(game, .125, { ...archiveHide, roomId: 'COR-02', playerPos: game.playerPos, inHidingSpot: false });
    }
    return upstairs(game, loft.enterLoft(released, game));
  }
  function walkDeck(game: GameState, to: Foot) {
    const path = deck(feet(game.playerPos), to);
    if (!path) throw Error('No loft aisle to ' + to);
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i], [px, pz] = path[i - 1];
      const length = Math.hypot(x - px, z - pz);
      if (!length) continue;
      game = slideTime(game, length / 2.45);
      expect(game.currentRoom).toBe('LOFT-08');
      game = { ...game, playerPos: [x, LOFT_FLOOR_Y + 1.57, z] };
    }
    return game;
  }
  function leaveLoft(game: GameState, l: loft.LoftState) {
    return withLoft({ ...game, currentRoom: 'COR-02', playerPos: [W.hatch_foot.position[0], 1.65, W.hatch_foot.position[2]] }, loft.exitLoft(l));
  }

  // Retain GameApp's real save, Continue, cinematic and overlay routing. Substitute the I/O devices.
  function mountedHost() {
    const app: GameApp = Object.create(GameApp.prototype);
    const camera = new THREE.PerspectiveCamera();
    const player = { setPose: vi.fn((p: Point) => camera.position.set(...p)), setEnabled: vi.fn(), setFloorY() {},
      getPose: () => ({ pos: camera.position.toArray(), yaw: 0, pitch: 0 }), flashlightMode: 'off', battery: 100,
      setFlashlightMode() {}, setViewmodelVisible() {}, requestPointerLock: async () => {} };
    const ui = { current: 'title', show(layer: string) { this.current = layer; }, hideForEnding() {},
      clearRoomCallout() {}, resetFieldNotes() {}, resetCctvMounts() {}, setHidingOverlay() {}, setCrankProgress() {}, setHasSave() {}, toast() {}, showActBanner() {} };
    Object.assign(app, { world: bunker, act5World: exterior, heardCalloutIds: new Set(), camera, player, ui,
      hideFromPos: new THREE.Vector3(), lungs: new HidingBreath(), cinematicForward: new THREE.Vector3(),
      cinematicUp: new THREE.Vector3(), sound: { unlock: async () => {}, restoreLoftAudio() {}, setCinematicMix() {}, updateListener() {},
        playWheelCrankTick() {}, playWheelCrankRelease() {}, playBlastDoorOpen() {}, playVanHornSignal() {}, updateEnvironment() {},
        playDoorLocked() {}, playDoorUnlock() {}, playHideExit() {} },
      renderer: { render() {} }, bodycam: { update() {} } });
    return { app, ui, player };
  }
  function continueHost() {
    const host = mountedHost();
    host.app['continueSavedInvestigation']();
    return host;
  }

  it('restores a living blackout at the saved pose and gives control back', () => {
    const saved = reload(tick(playWang(), 13.75));
    const { app, player, ui } = continueHost();
    expect(app['state'].horror).toEqual(saved.horror);
    expect(ui.current).toBe('none');
    expect(player.setPose).toHaveBeenCalledWith(saved.playerPos, saved.playerYaw, saved.playerPitch);
    expect(player.setEnabled).toHaveBeenLastCalledWith(true);
  });
  it('restores a completed obedient run into the underground debrief', () => {
    leaveUnderground('SEAL_SHEN');
    const { ui, player } = continueHost();
    expect(ui.current).toBe('ending');
    expect(player.setEnabled).toHaveBeenLastCalledWith(false);
  });
  it('can resume a hidden pump-room sweep with the same search clock and a collision-free way out', () => {
    const spot = bunker.getHidingSpotPose('hide_pwr_tank')!;
    const input = { ...archiveHide, roomId: spot.roomId, playerPos: spot.insidePos };
    let g = tick(playWang(tick(fresh(), 81)), 28 + 21, input);
    const host = mountedHost(), lungs = new HidingBreath();
    for (let i = 0; i < 60; i++) {
      lungs.step(true, .125);
      g = tick(g, .125, { ...input, holdingBreath: lungs.holding, breathGasp: lungs.gaspSec > 0 });
    }
    expect(g.horror.stalker.investigationPhase).toBe('sweep');
    expect(lungs.gaspSec).toBeGreaterThan(0);
    Object.assign(host.app, { state: g, lungs, hidingSpot: spot });
    host.player.setPose(spot.insidePos);
    expect(host.app['persist']()).toBe(true);
    const restored = continueHost();
    expect(restored.app['state'].horror.stalker).toEqual(g.horror.stalker);
    expect(restored.app['hidingSpot']).toBe(spot);
    expect(restored.app['lungs'].reserve).toBe(lungs.reserve);
    expect(restored.app['lungs'].gaspSec).toBe(lungs.gaspSec);
    restored.app['exitHidingSpot']();
    const exit = restored.player.setPose.mock.lastCall![0];
    expect(obstacle(bunker.colliders, feet(exit), feet(exit))).toBeUndefined();
    expect(isoClosed(feet(exit), start)).not.toBeNull();
    const old = loadGameState()!;
    delete old.hidingSpotId; delete old.breathReserve; delete old.breathGaspSec;
    slots.set(SAVE_KEY, JSON.stringify(old));
    const legacy = continueHost();
    expect(legacy.app['hidingSpot']).toBeNull();
    expect(legacy.app['lungs']).toMatchObject({ reserve: 1, gaspSec: 0 });
    expect(legacy.player.getPose().pos).toEqual(spot.exitPos);
  });
  it.each(['SEAL_CHEN', 'SEAL_BOTH'] as const)('hands the live crank and Continue to the courtyard on %s', choice => {
    const live = mountedHost();
    const pos: Point = [18.3, 1.65, 0];
    live.ui.current = 'none';
    live.player.setPose(pos);
    Object.assign(live.app, { state: visit(seal(fetchWheel(silentActFour()), choice), 'COR-02', pos),
      target: { def: { kind: 'exit_door' } }, eHeld: true, exitCrankProgress: 0 });
    for (let frame = 0; frame < 35; frame++) live.app['updateExitCrank'](.1);
    if (live.app['endingSeq']) live.app['renderEnding'](0, 0, true);
    expect.soft(live.ui.current, 'after the live crank cinematic').toBe('none');
    expect.soft(live.app['state'].expansion?.act5?.route, 'after the live crank cinematic').toBe(choice);
    const exit = loadGameState()!;
    let s = surface(exit);
    if (choice === 'SEAL_CHEN') s = talk(go(s, 'shaft_awning'), 'let_pass');
    s = yard.triggerYardDistraction(go(s, 'yard_breaker'));
    resumeYard(exit, s);
    const { ui, player, app } = continueHost();
    expect(app['state'].expansion?.act5).toEqual(s);
    expect(ui.current).toBe('none');
    expect(player.setEnabled).toHaveBeenLastCalledWith(true);
  });
  it('relocates a finite off-map CR-01 checkpoint onto reachable floor', () => {
    const g = fresh();
    slots.set(SAVE_KEY, JSON.stringify({ ...g, playerPos: [90, 1.65, 90] }));
    expect(loadGameState({ withExpansion: true })?.playerPos).toEqual(stations['CR-01']);
    const { player } = continueHost();
    const p = player.setPose.mock.lastCall![0];
    expect(isoClosed(start, feet(p))).not.toBeNull();
  });
  it.each([
    ['CR-01', [5, 1.65, 0]], ['CR-01', [5.04, 1.65, 0]], ['COR-02', [5.04, 1.65, 0]], ['PWR-03', [7.8, 1.05, 2.2]],
    ['DOR-04', [14, 1.65, 2.2]], ['ARC-05', [7.8, 1.65, -2.2]], ['DUCT-07', [14, 1.65, -2.2]],
    ['ISO-06', [5, 1.65, -10]],
  ] as [RoomId, Point][])('preserves the legal %s doorway on Continue', (currentRoom, playerPos) => {
    const g = { ...fresh(), zones: isoPower, currentRoom, playerPos };
    slots.set(SAVE_KEY, JSON.stringify(g));
    expect(continueHost().player.getPose().pos).toEqual(playerPos);
  });
  it('recovers a bunker save whose declared room is far from its otherwise walkable coordinates', () => {
    slots.set(SAVE_KEY, JSON.stringify({ ...fresh(), currentRoom: 'ISO-06', playerPos: stations['PWR-03'] }));
    const pos = continueHost().player.getPose().pos;
    expect(bunker.getRoomAt(...feet(pos))).toBe('ISO-06');
  });
  it.each(Object.keys(stations) as RoomId[])('places an impossible %s pose at a clear, reachable anchor', currentRoom => {
    slots.set(SAVE_KEY, JSON.stringify({ ...fresh(), currentRoom, playerPos: [90, 90, 90], zones: isoPower }));
    const pose = continueHost().player.getPose().pos;
    expect(bunker.getRoomAt(...feet(pose))).toBe(currentRoom);
    expect(isoOpen(feet(pose), start)).not.toBeNull();
  });

  it.each([
    ['fuel drums', 0, 24, [28.55, 1.82, 3.2], false],
    ['drainage ditch', 29, 24, [26.8, 1.82, -1.5], false],
    ['pine shadow', 56, 8, [31.05, 1.82, -3.8], true],
  ] as [string, number, number, Point, boolean][])('matches the world cover at the %s in a stationary beam encounter',
    (_site, loopTick, lightTick, pos, standingCover) => {
      const s = surface(leaveUnderground('SEAL_BOTH'));
      const encounter = { ...s, vanPatrol: { ...s.vanPatrol, loopTick, lightTick } };
      const eye = yard.getVanPatrolPose(encounter).position;
      const input = { ...outsideInput('fuel_drums'), playerPos: pos, isMoving: false, flashlightMode: 'white' as const,
        playerForward: [eye[0]-pos[0], eye[1]-pos[1], eye[2]-pos[2]] as Point };
      expect(yard.stepAct5Stealth(encounter, { ...input, inCover: false }, .25).vanPatrol.detection).toBeGreaterThan(0);
      for (const isCrouching of [false, true]) {
        const inCover = exterior.isInOutdoorCover(pos[0], pos[2], isCrouching);
        expect(inCover).toBe(isCrouching || standingCover);
        const observed = { ...input, isCrouching };
        const inferred = yard.stepAct5Stealth(encounter, observed, .25);
        expect(inferred.vanPatrol.detection).toBe(inCover ? 0 : 7);
        expect(yard.stepAct5Stealth(encounter, { ...observed, inCover }, .25)).toEqual(inferred);
        if (!isCrouching && !standingCover) {
          expect(yard.stepAct5Stealth(encounter, { ...observed, inCover: true }, .25).vanPatrol.detection).toBe(7);
        }
      }
    });

  it.each(['COR-02', 'PWR-03', 'DOR-04', 'ARC-05'] as const)(
    'walks the unbriefed route to %s and survives the subsequent blackout without a PA reply', room => {
      let g = walk(fresh(), feet(stations[room]));
      expect(g).toMatchObject({ currentRoom: room, act: 1, chenTrust: 0, discoveredDocuments: [] });
      if (room === 'DOR-04') g = story.tryUnlockDormLocker(g, '1114');
      if (room === 'ARC-05') g = story.tryUnlockArchiveCabinet(g, '0419');
      if (room === 'PWR-03') g = power(g, 'ZONE_DORM_ARC', true);
      g = getToActFour(reload(g));
      expect(g).toMatchObject({ act: 4, ending: 'none', decodedTapes: ['TAPE-WANG'], hintLevelsUnlocked: {}, chenTrust: 0 });
      expect(g.discoveredDocuments).not.toContain('DOC-ORDER');
    });

  it('A · deceives Chen, raids his sealed loft, uses Shen’s wrench and the brass key, and reports from the ridge', () => {
    let g = walk(fresh(), [7, 0]);
    g = reply(reply(g, 'cooperate'), 'end');
    g = walk(g, [15.6, -1.6]);
    g = reply(reply(reply(g, 'knock_back'), 'cover_slot'), 'end');
    g = story.discoverDocument(walk(g, [9.5, 6.05]), 'ITEM-ZHOU-REMAINS');
    g = reply(reply(g, 'play_dumb'), 'end');
    expect(getTrustProfile(g)).toMatchObject({ chenStance: 'complacent', shenStance: 'allied' });
    g = powerExit(getToActFour(g), false);
    g = story.chooseBulkheadSeal(walk(g, feet(stations['DUCT-07'])), 'SEAL_CHEN');
    g = serviceLoft(g);
    g = walkDeck(g, [8.49, -2.16]);
    let l = loft.discoverLoftDocument(g.expansion!.loft!, 'DOC-GU-DISPATCH');
    g = walkDeck(withLoft(g, l), [9.01, -2.16]);
    l = g.expansion!.loft!;
    l = loft.collectLoftItem(loft.collectLoftItem(l, 'ITEM-GATE-KEY'), 'ITEM-BLUE-TICKET');
    g = walkDeck(withLoft(g, l), [10.04, -.48]);
    const restored = reload(withLoft(g, loft.sabotageLoftPa(g.expansion!.loft!)));
    expect(loft.getLoftSurveillance(restored.expansion.loft)).toEqual({ chenPaLive: false, northMonitorLive: false });
    g = walkDeck(restored, landing);
    g = leaveLoft(g, g.expansion!.loft!);
    const exit = crank(walk(g, [18.3, 0])).game;
    let s = walkOutside(surface(exit), 'shaft_awning');
    s = talk(talk(s, 'under_awning'), 'throw_wrench');
    expect(s.vanPatrol.diversion).toMatchObject({ source: 'shen_wrench', ticksLeft: 96 });
    s = yard.unlockGateCabinet(walkOutside(resumeYard(exit, s), 'gate_cabinet'));
    expect(s.evidence).toContain('DOC-GU-STUB');
    expect(s.evidence).not.toContain('DOC-LEDGER');
    s = yard.collectPlayerPhone(s);
    expect(s.guCallSource).toBe('player_phone');
    s = talk(s, 'hang_up');
    s = yard.callAct5Police(walkOutside(s, 'ridge_signal'), 'ridge_signal');
    s = yard.attemptAct5Escape(walkOutside(resumeYard(exit, s), 'road_barrier'));
    expect(s).toMatchObject({ ending: 'act5_dawn_witness', shenOutcome: 'distracted_driver', policeCall: 'ridge_signal' });
    expect(yard.getAct5EndingScene(s)?.lines.length).toBeGreaterThan(1);
  });

  it('B · earns all six deductions, confronts both keepers, survives the chase and confronts Gu with his signed stub', () => {
    let g = story.discoverDocument(walk(fresh(), [-1.6, -1.6]), 'DOC-ORDER');
    g = reply(reply(walk(g, [7, 0]), 'demand'), 'end');
    g = reply(walk(g, [15.6, -1.6]), 'take_note');
    g = story.discoverBloodTrail(walk(g, [14, -3.6]));
    g = story.discoverDocument(walk(g, [9.5, 6.05]), 'ITEM-ZHOU-REMAINS');
    g = reply(reply(g, 'accuse'), 'end');
    g = story.discoverDocument(walk(g, [13.25, 4.7]), 'DOC-MEDICAL');
    g = story.discoverDocument(walk(g, [16.83, 4.48]), 'ITEM-HARDHAT');
    g = story.discoverDocument(walk(g, feet(stations['ARC-05'])), 'DOC-EXP-LOG');
    g = story.tryUnlockArchiveCabinet(walk(g, [10, -7.15]), '0419');
    g = story.inspectDocumentBack(story.discoverDocument(g, 'DOC-PHOTO'), 'DOC-PHOTO');
    g = getToActFour(g);
    g = reply(reply(walk(g, [14.5, -4.9]), 'confront'), 'end');
    expect(getTrustProfile(g)).toMatchObject({ chenStance: 'guarded', shenStance: 'hostile' });
    g = powerExit(g, true);
    expect([...g.solvedContradictions].sort()).toEqual(CONTRADICTIONS.map(c => c.id).sort());
    expect(g.solvedContradictions).toHaveLength(5);
    g = walkDeck(serviceLoft(g), [7.19, .05]);
    const l = loft.discoverLoftDocument(g.expansion!.loft!, 'DOC-ZHAO-NOTES');
    g = walkDeck(withLoft(g, l), landing);
    g = leaveLoft(g, g.expansion!.loft!);
    const all = [...CONTRADICTIONS, ...EXPANSION_CONTRADICTIONS].map(c => c.id).sort();
    expect([...loft.getLoftDialogueContext(l, g).solvedContradictions].sort()).toEqual(all);
    g = story.chooseBulkheadSeal(walk(g, feet(stations['DUCT-07'])), 'SEAL_BOTH');
    g = walk(g, [18.3, 0]);
    expect(g.horror.stalker.active).toBe(true);
    const exit = crank(reload(g)).game;
    expect(loadCaseArchive().unlockedEndings).toContain('secret_seal_both');
    let s = surface(exit);
    expect(s).toMatchObject({ shenOutcome: 'absent', shenStance: 'hostile' });
    expect([...s.solvedContradictions].sort()).toEqual(all);
    s = yard.triggerYardDistraction(walkOutside(s, 'yard_breaker'));
    expect(s.vanPatrol.diversion?.source).toBe('yard_breaker');
    s = walkOutside(s, 'gate_cabinet');
    expect(yard.unlockGateCabinet(s)).toBe(s);
    s = yard.unlockGateCabinet(s, '0919');
    s = yard.reconnectGateLine(walkOutside(s, 'gate_junction'));
    s = yard.answerGatePhone(walkOutside(s, 'gate_phone'));
    s = talk(talk(s, 'gate'), 'stub');
    expect(s.activeDialogueId).toBe('ACT5_GU_SIGNATURE');
    s = talk(talk(talk(s, 'ask_more'), 'gate'), 'horn');
    s = yard.callAct5Police(talk(s, 'hang_up'), 'gate_phone');
    s = yard.attemptAct5Escape(walkOutside(resumeYard(exit, s), 'road_barrier'));
    expect(s).toMatchObject({ ending: 'act5_full_reckoning', policeCall: 'gate_phone', guCallSource: 'gate_phone' });
    expect(s.evidence).toEqual(expect.arrayContaining(['DOC-GU-STUB', 'DOC-LEDGER']));
  });

  it('C · follows Chen’s instructions and reaches only the underground airlock ending', () => {
    let g = walk(fresh(), [7, 0]);
    g = reply(reply(g, 'cooperate'), 'end');
    g = story.discoverDocument(walk(g, [9.5, 6.05]), 'ITEM-ZHOU-REMAINS');
    g = reply(reply(g, 'play_dumb'), 'end');
    g = powerExit(getToActFour(g), false);
    g = story.chooseBulkheadSeal(walk(g, feet(stations['DUCT-07'])), 'SEAL_SHEN');
    const { game, beginEndingSequence } = crank(walk(g, [18.3, 0]));
    expect(beginEndingSequence).toHaveBeenCalledExactlyOnceWith('bad_freed_killer');
    expect(reload(game).ending).toBe('bad_freed_killer');
    expect(surface(game)).toEqual(yard.createInitialAct5State());
    expect(getEndingSceneForState(game)?.coda).toContain('小许');
  });

  it('D · leaves the briefing unanswered, skips the cabinet and accepts Gu’s money on the repaired landline', () => {
    let g = powerExit(getToActFour(fresh()), false);
    g = story.chooseBulkheadSeal(walk(g, feet(stations['DUCT-07'])), 'SEAL_CHEN');
    const exit = crank(walk(g, [18.3, 0])).game;
    let s = talk(walkOutside(surface(exit), 'shaft_awning'), 'let_pass');
    s = yard.reconnectGateLine(walkOutside(s, 'gate_junction'));
    s = yard.answerGatePhone(walkOutside(s, 'gate_phone'));
    s = talk(s, 'terms');
    const resumed = resumeYard(exit, s);
    expect(resumed.activeDialogueId).toBe('ACT5_GU_TERMS');
    s = talk(resumed, 'take_money');
    expect(s).toMatchObject({ ending: 'act5_hushed_disappearance', hushCause: 'money', policeCall: null, gateCabinetUnlocked: false });
    expect(yard.callAct5Police(s, 'gate_phone')).toBe(s);
    expect(yard.getAct5EndingScene(resumeYard(exit, s))?.lines[0]).toContain('收到');
  });

  it('can walk straight to the forestry gate on the silent double seal and accounts for who actually opened the drawer', () => {
    const exit = leaveUnderground('SEAL_BOTH');
    expect(exit.collectedTapes).toEqual(['TAPE-WANG']);
    expect(exit.chenTrust).toBe(0);
    const s = yard.attemptAct5Escape(walkOutside(surface(exit), 'road_barrier'));
    expect(s).toMatchObject({ ending: 'act5_full_reckoning', activeDialogueId: null, guCallSource: null, policeCall: null, gateCabinetUnlocked: false });
    expect(s.evidence).not.toContain('DOC-GU-STUB');
    expect(yard.getAct5EndingScene(s)?.lines).toEqual(expect.arrayContaining([EXPANSION_ENDING_DETAILS.dawnRound, EXPANSION_ENDING_DETAILS.policeDrawer]));
  });

  it.each([3, 4])('E · suffers two distinct grabs in Act %i and cannot resume the chase or enter the yard', act => {
    let g = act === 3 ? startCutAtDeck(fresh()) : getToActFour(fresh());
    g = walk(g, [6.7, 0]);
    if (act === 4) g = tick(g, g.horror.stalker.nextWaveSec!, { ...archiveHide, roomId: 'COR-02', playerPos: g.playerPos, inHidingSpot: false });
    expect(g.horror.injuries).toBe(0);
    const exposed: HorrorDirectorInput = { ...archiveHide, roomId: 'COR-02', playerPos: [6.7, 1.65, 0],
      isSprinting: true, isMoving: true, isCrouching: false, inHidingSpot: false, flashlightMode: 'white' };
    const hits: number[] = [];
    for (let n = 0; n < 224 && g.ending === 'none'; n++) {
      const frame = stepHorrorDirector(g, exposed, .125);
      g = frame.state;
      for (const e of frame.events.filter(e => e.type === 'stalker_grab_hit')) {
        hits.push(e.timestampMs);
        if (hits.length === 1) g = reload(g);
      }
    }
    expect(hits).toHaveLength(2);
    expect(hits[1] - hits[0]).toBeGreaterThan(2500);
    expect(reload(g)).toMatchObject({ act, ending: 'bad_killed_underground', horror: { injuries: 2, stalker: { active: false } } });
    expect(stepHorrorDirector(g, exposed, 10)).toEqual({ state: g, events: [] });
    expect(surface(g).route).toBeNull();
  });

  describe('35 cm player clearance through doors, refuges and evidence cabinets', () => {
    it.each(Object.keys(stations) as RoomId[])('connects the control desk to a usable station in %s', room => {
      const p = feet(stations[room]);
      expect(bunker.getRoomAt(...p)).toBe(room);
      expect(isoOpen(start, p)).not.toBeNull();
      if (room !== 'ISO-06') expect(isoClosed(start, p)).not.toBeNull();
    });

    const doors: [string, Foot, 'x' | 'z'][] = [
      ['CR-01 / COR-02', [5, 0], 'x'], ['COR-02 / PWR-03', [7.8, 2.2], 'z'],
      ['COR-02 / DOR-04', [14, 2.2], 'z'], ['COR-02 / ARC-05', [7.8, -2.2], 'z'],
      ['COR-02 / DUCT-07', [14, -2.2], 'z'], ['duct elbow', [12, -10], 'x'],
      ['DUCT-07 / ISO-06', [5, -10], 'x'], ['EXIT-00 sill', [19, 0], 'x'],
      ['SUR-08 / GATE-09', [35, -1], 'x'], ['SUR-08 fuel shed aisle', [28.21, 5.94], 'z'],
    ];
    it.each(doors)('crosses %s on the centre line and 30 cm to either side', (name, [x, z], axis) => {
      const boxes = name.startsWith('SUR-08') ? exterior.colliders : bunker.colliders;
      if (name === 'EXIT-00 sill') {
        expect(obstacle(boxes, [x - .5, z], [x + .5, z])).toBeDefined();
        bunker.setExitDoorOpenProgress(1);
      }
      if (name === 'DUCT-07 / ISO-06') {
        expect(obstacle(boxes, [x - .5, z], [x + .5, z])?.id).toBe('door_iso');
        bunker.updatePowerVisuals(isoPower, false, false, 1);
      }
      for (const offset of [-.3, 0, .3]) {
        const a: Foot = axis === 'x' ? [x - .5, z + offset] : [x + offset, z - .5];
        const b: Foot = axis === 'x' ? [x + .5, z + offset] : [x + offset, z + .5];
        expect(obstacle(boxes, a, b), 'crossing at offset ' + offset).toBeUndefined();
      }
    });

    const hides = ['hide_arc_cabinet', 'hide_cr_desk', 'hide_dorm_bunk', 'hide_pwr_tank'];
    it.each(hides)('can return from the real exitPos of %s with the lockers shut or open', id => {
      const registered = bunker.interactables.filter(o => o.userData.interactable?.kind === 'hide_spot');
      expect(registered.map(o => o.userData.interactable.id).sort()).toEqual(hides);
      const spot = bunker.getHidingSpotPose(id)!;
      const p = feet(spot.exitPos);
      expect(bunker.getRoomAt(...p)).toBe(spot.roomId);
      for (const opened of [false, true]) {
        bunker.setDormLockerOpened(opened); bunker.setArchiveCabinetOpened(opened);
        bunker.updatePowerVisuals(opened ? isoPower : ordinary, false, false, 1);
        expect(obstacle(bunker.getCollidersAtElevation(spot.exitPos[1]), p, p)).toBeUndefined();
        expect((opened ? isoOpen : isoClosed)(p, start)).not.toBeNull();
      }
    });

    function bounds(leaf: THREE.Object3D): ColliderBox {
      leaf.updateWorldMatrix(true, true);
      const b = new THREE.Box3().setFromObject(leaf, true);
      return { minX: b.min.x, maxX: b.max.x, minZ: b.min.z, maxZ: b.max.z, id: leaf.name, active: true };
    }
    const cabinets = [
      { id: 'dorm_locker', read: 'DOC-LETTER', stand: [16.5, 7.55], retreat: [16.5, 6.95] },
      { id: 'archive_cabinet', read: 'DOC-PHOTO', stand: [10, -7.15], retreat: [10, -6.4] },
    ] as const;
    it.each(cabinets)('can pick the contents of $id and back out through its full hinge swing', ({ id, read, stand, retreat }) => {
      const hinges = bunker.interactables.filter(o => o.userData.interactable.id === id);
      expect(hinges).toHaveLength(2);
      expect(isoClosed(start, stand)).not.toBeNull();
      expect(isoClosed(retreat, start)).not.toBeNull();
      const reserve = bunker.colliders.find(b => b.id === id + ' door swing')!;
      expect(reserve.active).toBe(true);
      for (const opened of [true, false]) {
        if (id === 'dorm_locker') bunker.setDormLockerOpened(opened);
        else bunker.setArchiveCabinetOpened(opened);
        for (let step = 0; step < 16; step++) {
          bunker.updatePowerVisuals(ordinary, false, false, 1 / 24);
          expect(obstacle([...bunker.colliders, ...hinges.map(bounds)], stand, retreat)).toBeUndefined();
          for (const leaf of hinges.map(bounds)) {
            expect(leaf.minX).toBeGreaterThanOrEqual(reserve.minX);
            expect(leaf.maxX).toBeLessThanOrEqual(reserve.maxX);
            expect(leaf.minZ).toBeGreaterThanOrEqual(reserve.minZ);
            expect(leaf.maxZ).toBeLessThanOrEqual(reserve.maxZ);
          }
        }
        expect(Math.abs(hinges[0].rotation.y)).toBeCloseTo(opened ? 2.05 : 0);
        expect(bunker.interactables.some(o => o.userData.interactable.id === read)).toBe(opened);
      }
    });
    it('can lift the GATE-09 carbon and phone while compartment three swings, then retreat west', () => {
      const stand = feet(W.gate_cabinet.position), retreat: Foot = [38.85, stand[1]];
      const pivot = exterior.root.getObjectByName('Compartment 3 hinge')!;
      let s = go(surface(leaveUnderground('SEAL_BOTH')), 'gate_cabinet');
      exterior.update(s, [...s.playerPos], 1, 0);
      expect(Math.abs(pivot.rotation.y)).toBeLessThan(.01);
      s = yard.unlockGateCabinet(s, '0919');
      for (let frame = 1; frame <= 24; frame++) {
        exterior.update(s, [...s.playerPos], 1 / 30, frame / 30);
        expect(obstacle([...exterior.colliders, bounds(pivot)], stand, retreat)).toBeUndefined();
      }
      expect(Math.abs(pivot.rotation.y)).toBeGreaterThan(1.88);
      expect(yard.collectPlayerPhone(s).evidence).toEqual(expect.arrayContaining(['DOC-GU-STUB', 'ITEM-PLAYER-PHONE']));
      expect(yardFloor(retreat, feet(W.exit_sill.position))).not.toBeNull();
    });

    it('keeps the steel centres of moving cabinet doors out of a legal hinge-side stance', () => {
      const s = go(surface(leaveUnderground('SEAL_BOTH')), 'gate_cabinet');
      const unlocked = yard.unlockGateCabinet(s, '0919');
      exterior.update(s, [...s.playerPos], 1, 0);
      const near: [string, Foot, THREE.Object3D[], ColliderBox[]][] = [];
      for (const [id, stand] of [['dorm_locker', [16.97, 8.05]], ['archive_cabinet', [10.74, -6.55]]] as const) {
        const skins = bunker.interactables.filter(o => o.userData.interactable.id === id).map(o => o.getObjectByName('Rolled steel skin')!);
        expect(skins).toHaveLength(2);
        if (isoClosed(start, stand)) near.push([id, stand, skins, bunker.colliders]);
        else expect(obstacle(bunker.colliders, stand, stand)?.id).toBe(id + ' door swing');
      }
      const gateStand: Foot = [40.04, 1.25];
      // Wave 7B owns this single close-stance case. Its pickup and retreat run unconditionally above.
      if (yardFloor(feet(W.exit_sill.position), gateStand)) {
        near.push(['gate_cabinet', gateStand, [exterior.root.getObjectByName('Pressed door 3')!], exterior.colliders]);
      }
      bunker.setDormLockerOpened(true); bunker.setArchiveCabinetOpened(true);
      const minDistance = new Map<string, number>();
      for (let i = 0; i < 30; i++) {
        bunker.updatePowerVisuals(ordinary, false, false, 1 / 30);
        exterior.update(unlocked, [gateStand[0], s.playerPos[1], gateStand[1]], 1 / 30, i / 30);
        for (const [id, stand, skins, colliders] of near) {
          if (obstacle(colliders, stand, stand)) continue;
          for (const skin of skins) {
            const p = skin.getWorldPosition(new THREE.Vector3());
            const clearance = Math.hypot(p.x - stand[0], p.z - stand[1]);
            minDistance.set(id, Math.min(minDistance.get(id) ?? Infinity, clearance));
          }
        }
      }
      for (const [id] of near) expect.soft(minDistance.get(id) ?? Infinity, id).toBeGreaterThanOrEqual(radius);
    });

    it.each([false, true])('connects the loft step-off to every work surface with the bolt dropped = %s', bolted => {
      const l = timedRaid().expansion!.loft!;
      bunker.updateLoftState(bolted ? loft.dropLoftBolt(l) : l, 1);
      const boxes = bunker.getCollidersAtElevation(LOFT_FLOOR_Y + 1.57);
      const shaft = feet(W.loft_landing.position);
      expect(obstacle(boxes, shaft, shaft)).toBeDefined();
      expect(obstacle(boxes, landing, landing)).toBeUndefined();
      const objects: [string, Foot][] = [
        ['hatch', [6.84, -.71]], ['bolt', [6.96, -.31]], ['PA', [10.04, -.48]],
        ['notes', [7.19, .05]], ['dispatch', [8.49, -2.16]], ['key', [9.01, -2.16]],
        ['log', [10.24, -1.59]], ['tape', [10.89, -1.59]],
      ];
      const route = survey(boxes, [5.1, -3.8], [11.6, 1.6]);
      for (const [id, stand] of objects) {
        expect(bunker.getRoomAt(...stand, LOFT_FLOOR_Y + 1.57), id).toBe('LOFT-08');
        expect(route(stand, landing), id).not.toBeNull();
      }
    });
    it.each(['SUR-08', 'GATE-09'])('connects every %s interaction anchor to the exit sill at the actual terrain elevation', room => {
      const sites = Object.values(W).filter(site => site.roomId === room);
      expect(sites.length).toBeGreaterThan(0);
      for (const { label, position } of sites) {
        const p = feet(position), height = exterior.getGroundHeight(...p);
        expect(getExpansionRoomAt([p[0], height, p[1]]), label).toBe(room);
        expect(Math.abs(height - position[1]), label).toBeLessThanOrEqual(1);
        expect(yardFloor(feet(W.exit_sill.position), p), label).not.toBeNull();
      }
    });

    function accuseFromIso() {
      let g = story.discoverDocument(walk(fresh(), [13.25, 4.7]), 'DOC-MEDICAL');
      g = story.uvScanDocument(g, 'DOC-MEDICAL', 'back');
      g = power(walk(g, feet(stations['PWR-03'])), 'ZONE_ISO', true);
      g = reply(story.discoverDocument(walk(g, [9.5, 6.05]), 'ITEM-ZHOU-REMAINS'), 'accuse');
      g = walk(g, feet(stations['ISO-06']));
      expect(g).toMatchObject({ currentRoom: 'ISO-06', activeDialogueId: 'ACT2_CHEN_THREAT' });
      return g;
    }
    function recoverFromCut(g: GameState) {
      const dock: OverlayManager = Object.create(OverlayManager.prototype);
      Object.assign(dock, { activeOverlay: 'none', cb: { onChooseDialogue: (id: string) => { g = reply(g, id); } } });
      const index = story.getAvailableDialogueChoices(g).findIndex(c => c.id === 'show_hand');
      expect(dock.handleDialogueHotkeys('Digit' + (index + 1), g)).toBe(true);
      expect(g.horror.blackoutActive).toBe(true);
      const roomId = bunker.getRoomAt(...feet(g.playerPos));
      g = reload(tick(g, 28, { ...archiveHide, roomId, playerPos: g.playerPos, inHidingSpot: false }));
      expect(g).toMatchObject({ act: 4, horror: { injuries: 0 }, ending: 'none' });
      const { player, ui } = continueHost();
      expect(ui.current).toBe('none');
      bunker.updatePowerVisuals(g.zones, g.horror.blackoutActive, false, 1);
      return surveyBunker()(feet(player.setPose.mock.lastCall![0]), feet(stations['PWR-03']));
    }
    it('can reopen isolation after answering Chen from the duct side of the threshold', () => {
      const outside = walk(accuseFromIso(), [6.2, -10]);
      expect(recoverFromCut(outside)).not.toBeNull();
    });
    it('has a path to the breaker after accusing Chen inside ISO-06 and continuing the save', () => {
      expect(recoverFromCut(accuseFromIso())).not.toBeNull();
    });
  });
});
