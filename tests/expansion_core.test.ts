import { describe, expect, it } from 'vitest';
import {
  ACT5_TITLE, EXPANSION_CALLOUTS, EXPANSION_CONTRADICTIONS, EXPANSION_DIALOGUES, EXPANSION_DIALOGUE_HOOKS,
  EXPANSION_DOCUMENTS, EXPANSION_ENDINGS, EXPANSION_HINTS, EXPANSION_ITEMS, EXPANSION_ROOMS, EXPANSION_ROOM_BOUNDS as bounds,
  EXPANSION_TAPES, EXPANSION_WAYPOINTS as W, GATE_CABINET_CARD, GATE_CABINET_CODE, getExpansionContradictions,
  getExpansionDialogueChoices, getExpansionRoomAt, type ExpansionDialogueContext, type ExpansionEvidenceId,
  type ExpansionWaypointId, type RoomBounds3D,
} from '../src/data/expansionData';
import { CONTRADICTIONS, DIALOGUES, DOCUMENTS, EVIDENCE_CATALOG, STORY_CONSTANTS } from '../src/data/storyData';
import { EXIT_STAIRS } from '../src/graphics/endingChoreography';
import bunkerSource from '../src/graphics/worldBuilder.ts?raw';
import {
  ACT5_PATROL, answerGatePhone, attemptAct5Escape, callAct5Police, collectPlayerPhone, createInitialAct5State,
  enterAct5FromExit, getAct5Cover, getAct5DialogueChoices, getAct5EndingScene, getVanPatrolPose,
  reconnectGateLine, resolveGuPhoneChoice, resolveShenRainChoice, stepAct5Stealth, triggerYardDistraction, unlockGateCabinet,
  type Act5Route, type Act5State, type Act5StealthInput, type ExpansionProgress, type PolicePhone,
} from '../src/systems/act5Engine';
import {
  LOFT_TIMING, canEnterLoft, collectLoftItem, collectLoftTape, createInitialLoftState, discoverLoftDocument,
  dropLoftBolt, enterLoft, exitLoft, getLoftConfrontation, getLoftDialogueContext, getLoftSurveillance,
  playLoftTape, readLoftLogUnderUv, releaseLoftHatch, sabotageLoftPa, stepLoftUrgency, type LoftState,
} from '../src/systems/loftEngine';
import {
  HORROR_TIMING, applyTapeDecode, attemptExitEscape, chooseBulkheadSeal, chooseDialogueOption, collectKeyItem, collectTape,
  createInitialGameState, discoverDocument, inspectDocumentBack, mountExitWheel, togglePowerZone, tryOpenSecretStash,
  tryUnlockArchiveCabinet,
} from '../src/systems/storyEngine';
import { stepHorrorDirector } from '../src/systems/horrorDirector';
import { getTrustProfile } from '../src/systems/trustEffects';
import type { BulkheadChoice, GameState } from '../src/types';

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) freeze(part);
  }
  return value;
}
function saved<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
function corridor(game: GameState, site: 'hatch_foot' | 'hatch_release' = 'hatch_foot'): GameState {
  const [x, , z] = W[site].position;
  return { ...game, currentRoom: 'COR-02', playerPos: [x, 1.65, z] };
}
function actFour(): GameState {
  const initial = createInitialGameState();
  return corridor({ ...initial, started: true, act: 4, elapsedSec: 100,
    horror: { ...initial.horror, act3Triggered: true, act3Survived: true } });
}
function sweep(age = 6, start = 100): GameState {
  const game = actFour();
  return { ...game, elapsedSec: start + age, horror: { ...game.horror, blackoutRemainingSec: HORROR_TIMING.patrolDurationSec - age,
    stalker: { ...game.horror.stalker, active: true, phase: 'patrolling', patrolTimerSec: age } } };
}
function raid(game = sweep()): LoftState {
  let loft = enterLoft(createInitialLoftState(), game);
  for (const id of ['DOC-ZHAO-NOTES', 'DOC-GU-DISPATCH', 'DOC-LOFT-LOG'] as const) loft = discoverLoftDocument(loft, id);
  loft = collectLoftItem(collectLoftItem(loft, 'ITEM-GATE-KEY'), 'ITEM-BLUE-TICKET');
  loft = playLoftTape(collectLoftTape(readLoftLogUnderUv(loft)), { speed: 'slow', reverse: false });
  return exitLoft(sabotageLoftPa(loft));
}
interface RunOptions { trust?: number; photo?: boolean; ledger?: boolean; loft?: LoftState }
function crankReady(route: BulkheadChoice, options: RunOptions = {}, base = actFour()): GameState {
  let s = { ...base, shenTrust: options.trust ?? 0 };
  if (route === 'SEAL_BOTH') s = discoverDocument(s, 'ITEM-ZHOU-REMAINS');
  if (options.photo || route === 'SEAL_BOTH') {
    s = inspectDocumentBack(discoverDocument(tryUnlockArchiveCabinet(s, STORY_CONSTANTS.archiveCabinetCode), 'DOC-PHOTO'), 'DOC-PHOTO');
  }
  if (options.ledger) s = tryOpenSecretStash(discoverDocument(s, 'DOC-SCRATCH'));
  s = chooseBulkheadSeal(s, route);
  return togglePowerZone(mountExitWheel(collectKeyItem(s, 'ITEM-WHEEL-MAIN')), 'ZONE_EXIT_VALVE');
}
function outside(route: Act5Route = 'SEAL_CHEN', options: RunOptions = {}): Act5State {
  return enterAct5FromExit(createInitialAct5State(), crankReady(route, options), options.loft);
}
function observation(site: ExpansionWaypointId, changes: Partial<Act5StealthInput> = {}): Act5StealthInput {
  return { playerPos: W[site].position, playerForward: [0, 0, -1], isSprinting: false, flashlightMode: 'off', ...changes };
}
function walk(s: Act5State, site: ExpansionWaypointId, seconds = 0.25): Act5State {
  return stepAct5Stealth(s, observation(site), seconds);
}
function speak(s: Act5State, id: string): Act5State {
  expect(getAct5DialogueChoices(s).map(c => c.id)).toContain(id);
  return s.guCallSource && s.activeDialogueId?.startsWith('ACT5_GU_') ? resolveGuPhoneChoice(s, id) : resolveShenRainChoice(s, id);
}
function meet(s: Act5State): Act5State { return walk(s, 'shaft_awning'); }
function leaveAwning(s: Act5State): Act5State {
  const atTop = meet(s);
  return atTop.shenOutcome === 'waiting' ? speak(atTop, 'let_pass') : atTop;
}
function openByCode(s: Act5State): Act5State { return unlockGateCabinet(walk(s, 'gate_cabinet'), GATE_CABINET_CODE); }
function phoneReport(s: Act5State, phone: PolicePhone): Act5State {
  if (phone === 'ridge_signal') {
    s = collectPlayerPhone(openByCode(s));
  } else {
    s = reconnectGateLine(walk(s, 'gate_junction'));
    s = answerGatePhone(walk(s, 'gate_phone'));
  }
  if (s.activeDialogueId) s = speak(s, 'hang_up');
  return callAct5Police(walk(s, phone), phone);
}
function road(s: Act5State): Act5State { return attemptAct5Escape(walk(s, 'road_barrier')); }

describe('room volumes and world mounts', () => {
  it('fits the real eight bunker bays, including both arms of DUCT-07, without sharing any volume', () => {
    // The builder's bays are private. Read its actual geometry without constructing a WebGL scene.
    const table = bunkerSource.match(/const bays: Bay\[\] = \[([\s\S]*?)\n\];/)![1];
    const bays = Array.from(table.matchAll(/\['([A-Z]+-\d+)', ([^\]]+)\]/g), ([, id, fields]) => {
      const [minX, maxX, minZ, maxZ, ceiling] = fields.split(',').map(Number);
      const minY = id === 'ISO-06' ? -1.06 : id === 'PWR-03' ? -0.63 : 0;
      return { id, minX, maxX, minZ, maxZ, minY, maxY: ceiling + 0.16 };
    });
    expect(bays.map(b => b.id).sort()).toEqual(['ARC-05', 'COR-02', 'CR-01', 'DOR-04', 'DUCT-07', 'DUCT-07', 'ISO-06', 'PWR-03']);
    function overlaps(a: RoomBounds3D, b: RoomBounds3D): boolean {
      return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY && a.minZ < b.maxZ && b.minZ < a.maxZ;
    }
    const additions = Object.values(bounds);
    for (const [i, room] of additions.entries()) {
      for (const existing of [...bays, ...additions.slice(i + 1)]) expect(overlaps(room, existing)).toBe(false);
    }
  });
  it('fixes the playable spans, hatch axis and height of the original surface landing', () => {
    expect(bounds).toEqual({
      'LOFT-08': { minX: 5.1, maxX: 11.6, minY: 5.18, maxY: 7.58, minZ: -3.8, maxZ: 1.6 },
      'SUR-08': { minX: 19, maxX: 35, minY: 0, maxY: 9, minZ: -10, maxZ: 10 },
      'GATE-09': { minX: 35, maxX: 41, minY: 1.82, maxY: 5.1, minZ: -4.5, maxZ: 2.5 },
    });
    expect(W.hatch_foot.position).toEqual([5.85, 0, -0.71]);
    expect(W.loft_landing.position).toEqual([5.85, 5.18, -0.71]);
    expect(W.exit_sill.position).toEqual([19.06, 0, 0]);
    expect(W.shaft_awning.position[1]).toBeCloseTo(EXIT_STAIRS.count * EXIT_STAIRS.riser, 10);
    expect(W.shaft_awning.position[0]).toBeGreaterThan(EXIT_STAIRS.foot + EXIT_STAIRS.count * EXIT_STAIRS.tread);
    expect(W.driver_van.position).toEqual([33.5, 1.82, 6.5]);
  });
  it.each([
    [[18.999, 1.65, 0], null], [[19, 1.65, 0], 'SUR-08'], [[34.999, 2, 0], 'SUR-08'],
    [[35, 2, 0], 'GATE-09'], [[35, 0, 0], null], [[35, 2, 2.5], null], [[41, 2, 0], null],
    [[5.85, 1.65, -0.71], null], [[5.85, 5.18, -0.71], 'LOFT-08'], [[5.85, 7.58, -0.71], null],
  ] as const)('assigns the seam at %j to %s', (point, id) => {
    expect(getExpansionRoomAt(point)).toBe(id);
  });
  it('puts every named interaction, landmark and cover anchor in its assigned room', () => {
    for (const anchor of Object.values(W)) {
      expect(anchor.label.trim()).not.toBe('');
      expect(getExpansionRoomAt(anchor.position)).toBe(anchor.roomId === 'COR-02' ? null : anchor.roomId);
    }
    for (const prop of [...Object.values(EXPANSION_DOCUMENTS), ...Object.values(EXPANSION_TAPES)]) {
      expect(W[prop.waypoint].roomId).toBe(prop.roomId);
    }
    expect(new Set(Object.values(W).map(w => w.position.join(','))).size).toBe(Object.keys(W).length);
    expect(Object.keys(EXPANSION_ROOMS).sort()).toEqual(Object.keys(bounds).sort());
  });
});

describe('climbing the north service ladder', () => {
  it.each([1, 2, 3] as const)('keeps the hatch closed in Act %i even with the handset and patrol', act => {
    const game = { ...sweep(), act, seenDialogues: ['ACT3_SHEN_HANDSET'] };
    const loft = createInitialLoftState();
    expect(enterLoft(loft, game)).toBe(loft);
    expect(releaseLoftHatch(loft, corridor(game, 'hatch_release'))).toBe(loft);
  });
  it('requires the actual ladder foot, a living run and a clear ladder', () => {
    const l = createInitialLoftState(), g = sweep();
    expect(canEnterLoft(l, g)).toBe(true);
    expect(canEnterLoft(l, actFour())).toBe(false);
    expect(canEnterLoft(l, { ...g, currentRoom: 'ARC-05' })).toBe(false);
    expect(canEnterLoft(l, { ...g, playerPos: [18.5, 1.65, 0] })).toBe(false);
    expect(canEnterLoft(l, { ...g, ending: 'bad_killed_underground' })).toBe(false);
    expect(canEnterLoft(l, { ...g, bulkheadChoice: 'SEAL_SHEN' })).toBe(false);
    for (const phase of ['approaching', 'hunting', 'banging_door', 'retreating', 'dormant'] as const) {
      expect(canEnterLoft(l, { ...g, horror: { ...g.horror, stalker: { ...g.horror.stalker, phase } } })).toBe(false);
    }
    expect(canEnterLoft(l, sweep(0))).toBe(false);
    expect(canEnterLoft(l, sweep(17))).toBe(false);
  });
  it('borrows a patrol window, spends one bolt and leaves voluntarily with its evidence', () => {
    const game = freeze(sweep()), fresh = freeze(createInitialLoftState());
    let loft = enterLoft(fresh, game);
    expect(loft).toMatchObject({ playerInLoft: true, hatchUnlocked: false, lastCallout: 'loft_open' });
    expect(loft.loftEscapeUrgencySec).toBe(HORROR_TIMING.patrolDurationSec - 6 + LOFT_TIMING.returnWalkSec);
    expect(enterLoft(loft, game)).toBe(loft);
    loft = discoverLoftDocument(loft, 'DOC-ZHAO-NOTES');
    loft = stepLoftUrgency(loft, loft.loftEscapeUrgencySec - LOFT_TIMING.warningSec);
    expect(loft.lastCallout).toBe('loft_warning');
    loft = dropLoftBolt(loft);
    expect(loft.loftEscapeUrgencySec).toBe(LOFT_TIMING.warningSec + LOFT_TIMING.boltDelaySec);
    expect(dropLoftBolt(loft)).toBe(loft);
    loft = exitLoft(loft);
    expect(loft).toMatchObject({ playerInLoft: false, boltDropped: false, loftEscapeUrgencySec: 0, discoveredLoftDocs: ['DOC-ZHAO-NOTES'] });
    expect(exitLoft(loft)).toBe(loft);
    expect(canEnterLoft(loft, game)).toBe(false);
    expect(canEnterLoft(loft, sweep(6, 144))).toBe(true);
    expect(fresh).toEqual(createInitialLoftState());
  });
  it('telegraphs a late entry immediately and never traps a player who misses the last rung', () => {
    const game = sweep(16);
    const l = collectLoftItem(enterLoft(createInitialLoftState(), game), 'ITEM-GATE-KEY');
    expect(l.lastCallout).toBe('loft_warning');
    const after = stepLoftUrgency(l, 50);
    expect(after).toMatchObject({ playerInLoft: false, loftEscapeUrgencySec: 0, lastCallout: 'loft_slip_out', collectedLoftItems: ['ITEM-GATE-KEY'] });
    expect(stepLoftUrgency(stepLoftUrgency(l, 2.5), 47.5)).toEqual(after);
    expect(stepLoftUrgency(after, 1)).toBe(after);
  });
  it.each([0, -1, NaN, Infinity])('ignores invalid or paused loft time %s', dt => {
    const l = enterLoft(createInitialLoftState(), sweep());
    expect(stepLoftUrgency(l, dt)).toBe(l);
  });
  it('makes the handset instruction a permanent way up during a quiet interval', () => {
    const game = { ...actFour(), seenDialogues: ['ACT3_SHEN_HANDSET'] }, fresh = createInitialLoftState();
    const l = enterLoft(fresh, game);
    expect(l).toMatchObject({ hatchUnlocked: true, playerInLoft: true, loftEscapeUrgencySec: 0 });
    expect(stepLoftUrgency(l, 300)).toBe(l);
    expect(dropLoftBolt(l)).toBe(l);
    expect(canEnterLoft(exitLoft(l), actFour())).toBe(true);
    expect(releaseLoftHatch(fresh, game).hatchUnlocked).toBe(true);
  });
  it.each(['none', 'SEAL_CHEN', 'SEAL_BOTH'] as const)('opens the service side of %s from its wall fitting', seal => {
    const g = freeze({ ...actFour(), bulkheadChoice: seal }), initial = createInitialLoftState();
    expect(releaseLoftHatch(initial, g)).toBe(initial);
    expect(canEnterLoft(initial, g)).toBe(false);
    const l = releaseLoftHatch(initial, corridor(g, 'hatch_release'));
    expect(enterLoft(l, g)).toMatchObject({ playerInLoft: true, hatchUnlocked: true, loftEscapeUrgencySec: 0 });
    expect(g.bulkheadChoice).toBe(seal);
    expect(releaseLoftHatch(l, corridor(g, 'hatch_release'))).toBe(l);
  });
  it('gates physical objects to the loft and awards every item and document just once', () => {
    const l = createInitialLoftState();
    expect(sabotageLoftPa(l)).toBe(l);
    expect(collectLoftTape(l)).toBe(l);
    expect(collectLoftItem(l, 'ITEM-BLUE-TICKET')).toBe(l);
    expect(discoverLoftDocument(l, 'DOC-GU-DISPATCH')).toBe(l);
    let inside = enterLoft(l, sweep());
    expect(readLoftLogUnderUv(inside)).toBe(inside);
    for (const id of ['DOC-ZHAO-NOTES', 'DOC-LOFT-LOG', 'DOC-GU-DISPATCH'] as const) {
      inside = discoverLoftDocument(inside, id);
      expect(discoverLoftDocument(inside, id)).toBe(inside);
    }
    for (const id of ['ITEM-GATE-KEY', 'ITEM-BLUE-TICKET'] as const) {
      inside = collectLoftItem(inside, id);
      expect(collectLoftItem(inside, id)).toBe(inside);
    }
    inside = readLoftLogUnderUv(inside);
    expect(readLoftLogUnderUv(inside)).toBe(inside);
    expect(getLoftDialogueContext(inside, actFour()).evidence).toContain('CLUE-GATE-NUMBER');
  });
  it('decodes only the documented tape mode, including after both monitor leads are pulled', () => {
    const inside = enterLoft(createInitialLoftState(), sweep());
    const mode = EXPANSION_TAPES['TAPE-ZHAO'].requiredMode;
    expect(playLoftTape(inside, mode)).toBe(inside);
    const taped = collectLoftTape(sabotageLoftPa(inside));
    expect(taped.lastCallout).toBe('loft_sabotage');
    expect(collectLoftTape(taped)).toBe(taped);
    expect(sabotageLoftPa(taped)).toBe(taped);
    for (const wrong of [{ speed: 'normal', reverse: false }, { speed: 'normal', reverse: true }, { speed: 'slow', reverse: true }] as const) {
      expect(playLoftTape(taped, wrong)).toBe(taped);
    }
    const decoded = playLoftTape(taped, mode);
    expect(playLoftTape(decoded, mode)).toBe(decoded);
    const restored = saved(exitLoft(decoded));
    expect(getLoftSurveillance(restored)).toEqual({ chenPaLive: false, northMonitorLive: false });
    expect(getLoftDialogueContext(restored, actFour()).evidence).toEqual(expect.arrayContaining(['TAPE-ZHAO', 'CLUE-ZHAO-VOICE']));
    expect(getLoftSurveillance(inside)).toEqual({ chenPaLive: true, northMonitorLive: true });
  });
  it('links the two sources in either discovery order and opens the two confrontation hooks', () => {
    const noLoft = createInitialLoftState(), noLog = actFour(), withLog = discoverDocument(noLog, 'DOC-EXP-LOG');
    const loft = raid();
    for (const context of [getLoftDialogueContext(noLoft, withLog), getLoftDialogueContext(loft, noLog)]) {
      expect(context.solvedContradictions).not.toContain('gate-exchange');
    }
    const withBoth = getLoftDialogueContext(loft, withLog);
    expect(withBoth.solvedContradictions).toContain('gate-exchange');
    expect(getExpansionContradictions(['DOC-EXP-LOG', 'DOC-ZHAO-NOTES'])).toEqual(EXPANSION_CONTRADICTIONS);
    expect(getLoftConfrontation(noLoft, noLog, 'CHEN')).toBeNull();
    const chen = getLoftConfrontation(loft, withLog, 'CHEN');
    const shen = getLoftConfrontation(loft, withLog, 'SHEN');
    expect(getExpansionDialogueChoices(chen, withBoth).map(c => c.id)).toContain('van_bags');
    expect(getExpansionDialogueChoices(shen, withBoth).map(c => c.id)).toContain('zhao_voice');
    expect(EXPANSION_DIALOGUES[chen!].channel).toBe('through_grille');
    expect(withLog.solvedContradictions).not.toContain('gate-exchange');
  });
});

describe('the crank handoff and the two phone circuits', () => {
  it.each(['SEAL_CHEN', 'SEAL_BOTH'] as const)('accepts a live crank and its completed V2 save once for %s', route => {
    const g = freeze(crankReady(route)), after = freeze(attemptExitEscape(g)), initial = freeze(createInitialAct5State());
    const fromCrank = enterAct5FromExit(initial, g), fromSave = enterAct5FromExit(initial, after);
    expect(fromCrank).toEqual(fromSave);
    expect(fromCrank).toMatchObject({ route, playerPos: W.exit_sill.position, ending: 'none', shenOutcome: route === 'SEAL_CHEN' ? 'waiting' : 'absent' });
    expect(enterAct5FromExit(fromCrank, after)).toBe(fromCrank);
    expect(g).toMatchObject({ version: 2, act: 4, ending: 'none' });
    if (route === 'SEAL_CHEN') expect(fromCrank.evidence).toContain('TAPE-WANG');
    else expect(fromCrank.evidence).not.toContain('TAPE-WANG');
  });
  it.each(['none', 'SEAL_SHEN'] as const)('preserves the base result for %s', route => {
    const g = crankReady(route), blank = createInitialAct5State();
    expect(enterAct5FromExit(blank, g)).toBe(blank);
    const final = attemptExitEscape(g);
    expect(final.ending).toBe(route === 'none' ? 'none' : 'bad_freed_killer');
    expect(enterAct5FromExit(blank, final)).toBe(blank);
  });
  it.each(['SEAL_CHEN', 'SEAL_BOTH'] as const)('rejects underground death even with a ready wheel on %s', route => {
    const g = crankReady(route), blank = createInitialAct5State();
    expect(enterAct5FromExit(blank, { ...g, ending: 'bad_killed_underground' })).toBe(blank);
    expect(enterAct5FromExit(blank, { ...g, ending: 'bad_freed_killer' })).toBe(blank);
  });
  it('requires the mounted wheel, power, Act 4, and a matching successful result', () => {
    const g = crankReady('SEAL_CHEN'), blank = createInitialAct5State();
    for (const blocked of [
      { ...g, wheelMountedOnExit: false }, togglePowerZone(g, 'ZONE_EXIT_VALVE'), { ...g, act: 3 as const },
      { ...g, horror: { ...g.horror, blackoutActive: true } }, { ...g, ending: 'secret_seal_both' as const },
    ]) expect(enterAct5FromExit(blank, blocked)).toBe(blank);
    expect(enterAct5FromExit(blank, g, enterLoft(createInitialLoftState(), sweep()))).toBe(blank);
    expect(walk(blank, 'gate_cabinet')).toBe(blank);
    expect(attemptAct5Escape(blank)).toBe(blank);
  });
  it('hands off from the real tape, blackout, patrol director, seal and wheel sequence', () => {
    let g = discoverDocument({ ...createInitialGameState(), started: true }, 'DOC-SLOT-NOTE');
    g = applyTapeDecode(collectTape(togglePowerZone(g, 'ZONE_DORM_ARC'), 'TAPE-WANG'), 'TAPE-WANG', { speed: 'slow', reverse: false });
    g = chooseDialogueOption(g, 'hide').state;
    g = stepHorrorDirector(g, { playerPos: [8, 1.05, -6], playerForward: [0, 0, -1], roomId: 'ARC-05', isMoving: false,
      isSprinting: false, isCrouching: true, inHidingSpot: true, flashlightMode: 'off', lookingAtObservationGlass: false }, 28).state;
    expect(g).toMatchObject({ act: 4, ending: 'none' });
    g = crankReady('SEAL_CHEN', {}, corridor(g));
    const result = road(phoneReport(leaveAwning(enterAct5FromExit(createInitialAct5State(), attemptExitEscape(g))), 'ridge_signal'));
    expect(result.ending).toBe('act5_dawn_witness');
    expect(result.evidence).toContain('CLUE-WANG-TAPE');
  });
  it('imports loose items, decoded clues, work orders and the combined contradiction into an independent inventory', () => {
    const loft = freeze(raid()), g = freeze(discoverDocument(crankReady('SEAL_CHEN', { ledger: true }), 'DOC-EXP-LOG'));
    const s = enterAct5FromExit(createInitialAct5State(), g, loft);
    expect(s.evidence).toEqual(expect.arrayContaining(['TAPE-WANG', 'DOC-LEDGER', 'DOC-EXP-LOG', 'DOC-ZHAO-NOTES', 'DOC-LOFT-LOG',
      'DOC-GU-DISPATCH', 'ITEM-GATE-KEY', 'ITEM-BLUE-TICKET', 'TAPE-ZHAO', 'CLUE-ZHAO-VOICE', 'CLUE-GATE-NUMBER']));
    expect(new Set(s.evidence).size).toBe(s.evidence.length);
    expect(s.solvedContradictions).toContain('gate-exchange');
    expect(s.evidence).not.toBe(g.discoveredEvidence);
    expect(s.solvedContradictions).not.toBe(g.solvedContradictions);
    expect(s.evidence).not.toContain('ITEM-PLAYER-PHONE');
  });
  it('admits no cabinet interaction through the wall, at the wrong desk or with a bunker code', () => {
    const atExit = outside('SEAL_BOTH'), s = walk(atExit, 'gate_cabinet');
    expect(unlockGateCabinet(atExit, GATE_CABINET_CODE)).toBe(atExit);
    expect(collectPlayerPhone(s)).toBe(s);
    for (const invalid of [undefined, '', '919', '0911', '0919 ', STORY_CONSTANTS.dormLockerCode, STORY_CONSTANTS.archiveCabinetCode]) {
      expect(unlockGateCabinet(s, invalid)).toBe(s);
    }
    const atPhone = walk(s, 'gate_phone');
    expect(unlockGateCabinet(atPhone, GATE_CABINET_CODE)).toBe(atPhone);
  });
  it('accepts the loft key with no code, and keeps the carbon and the powered phone separate', () => {
    const s = walk(outside('SEAL_BOTH', { loft: raid() }), 'gate_cabinet');
    const open = unlockGateCabinet(s);
    expect(open.evidence).toContain('DOC-GU-STUB');
    expect(open.evidence).not.toContain('ITEM-PLAYER-PHONE');
    expect(open.activeDialogueId).toBeNull();
    expect(unlockGateCabinet(open)).toBe(open);
    const ringing = collectPlayerPhone(open);
    expect(ringing).toMatchObject({ guCallSource: 'player_phone', activeDialogueId: 'ACT5_GU_CALL' });
    expect(collectPlayerPhone(ringing)).toBe(ringing);
    const hungUp = speak(ringing, 'hang_up');
    expect(collectPlayerPhone(hungUp)).toBe(hungUp);
    expect(hungUp.evidence.filter(id => id === 'ITEM-PLAYER-PHONE')).toHaveLength(1);
  });
  it('has a complete surface-only deduction on the outside of the drawer', () => {
    for (const clue of [GATE_CABINET_CARD.join(''), EXPANSION_DOCUMENTS['DOC-GU-DISPATCH'].backText.join('')]) {
      const zhao = clue.match(/赵建国 (\d\d)\/\d\d/), wang = clue.match(/王磊 \d\d\/(\d\d)/);
      expect(zhao![1] + wang![1]).toBe(GATE_CABINET_CODE);
    }
    expect(GATE_CABINET_CARD.join('')).toContain('赵的月，王的日');
    expect(openByCode(outside('SEAL_BOTH')).gateCabinetUnlocked).toBe(true);
  });
  it('reconnects the outside pair, answers Gu on the wall phone, then reaches 110 from that handset', () => {
    const atPhone = walk(outside('SEAL_BOTH'), 'gate_phone');
    expect(reconnectGateLine(atPhone)).toBe(atPhone);
    expect(answerGatePhone(atPhone)).toMatchObject({ guCallSource: null, lastCallout: 'phone_cut' });
    expect(callAct5Police(atPhone, 'gate_phone')).toBe(atPhone);
    const fixed = reconnectGateLine(walk(atPhone, 'gate_junction'));
    expect(fixed.lastCallout).toBe('phone_rings');
    expect(reconnectGateLine(fixed)).toBe(fixed);
    const back = walk(fixed, 'gate_phone');
    expect(callAct5Police(back, 'gate_phone')).toBe(back);
    const call = answerGatePhone(back);
    expect(call).toMatchObject({ activeDialogueId: 'ACT5_GU_CALL', guCallSource: 'gate_phone' });
    expect(callAct5Police(call, 'gate_phone')).toBe(call);
    const reported = callAct5Police(speak(call, 'hang_up'), 'gate_phone');
    expect(reported).toMatchObject({ policeCall: 'gate_phone', lastCallout: 'gate_call' });
    expect(callAct5Police(reported, 'gate_phone')).toBe(reported);
    const mobile = collectPlayerPhone(openByCode(reported));
    expect(mobile).toMatchObject({ guCallSource: 'gate_phone', activeDialogueId: null, policeCall: 'gate_phone' });
  });
  it('places the mobile emergency call at the ridge and does not ring Gu twice in reverse order', () => {
    const empty = walk(outside('SEAL_BOTH'), 'ridge_signal');
    expect(callAct5Police(empty, 'ridge_signal')).toBe(empty);
    const s = speak(collectPlayerPhone(openByCode(empty)), 'hang_up');
    expect(callAct5Police(s, 'ridge_signal')).toBe(s);
    const line = reconnectGateLine(walk(s, 'gate_junction'));
    expect(line.lastCallout).not.toBe('phone_rings');
    const wall = walk(line, 'gate_phone');
    expect(answerGatePhone(wall)).toBe(wall);
    const reported = callAct5Police(walk(wall, 'ridge_signal'), 'ridge_signal');
    expect(reported).toMatchObject({ policeCall: 'ridge_signal', lastCallout: 'ridge_call' });
  });
});

describe('under the shaft awning and on Gu’s line', () => {
  it.each([
    [-100, 'hostile', 'hold_still'], [-20, 'hostile', 'hold_still'], [-19, 'cautious', 'wait'], [7, 'cautious', 'wait'],
    [8, 'allied', 'under_awning'], [100, 'allied', 'under_awning'],
  ] as const)('respects the V2 trust boundary at %i', (trust, stance, answer) => {
    const entry = outside('SEAL_CHEN', { trust });
    expect(entry.shenOutcome).toBe('waiting');
    expect(entry.shenStance).toBe(getTrustProfile({ chenTrust: 0, shenTrust: trust }).shenStance);
    const meeting = meet(entry);
    expect(meeting).toMatchObject({ activeDialogueId: 'ACT5_SHEN_RAIN_MEET', shenStance: stance, playerPos: W.shaft_awning.position });
    expect(getAct5DialogueChoices(meeting).map(c => c.id)).toEqual([answer, 'let_pass']);
    const next = speak(meeting, answer);
    expect(next.activeDialogueId).toBe('ACT5_SHEN_' + stance.toUpperCase());
    expect(walk(next, 'gate_cabinet', 600)).toBe(next);
    expect(resolveGuPhoneChoice(next, 'hang_up')).toBe(next);
  });
  it('catches a long stride across the awning and lets Shen leave only once', () => {
    // Cross the stair landing along its centre even if the controller sends a single long step.
    const crossing = stepAct5Stealth(outside(), observation('shaft_awning', { playerPos: [27, 1.82, -0.45] }), 2);
    expect(crossing.activeDialogueId).toBe('ACT5_SHEN_RAIN_MEET');
    const gone = speak(crossing, 'let_pass');
    expect(meet(gone).activeDialogueId).toBeNull();
    expect(resolveShenRainChoice(gone, 'let_pass')).toBe(gone);
  });
  it('keeps the awning empty on SEAL_BOTH even with maximum trust and all evidence', () => {
    const s = meet(outside('SEAL_BOTH', { photo: true, ledger: true, loft: raid(), trust: 100 }));
    expect(s).toMatchObject({ shenOutcome: 'absent', activeDialogueId: null });
    expect(resolveShenRainChoice(s, 'throw_wrench')).toBe(s);
    expect(getAct5DialogueChoices(s)).toEqual([]);
  });
  it.each([
    [false, false, []], [false, true, ['show_ledger']], [true, false, ['show_photo']], [true, true, ['show_photo', 'show_ledger']],
  ] as const)('offers exactly the evidence actually found (photo %s, ledger %s)', (photo, ledger, choices) => {
    const s = meet(outside('SEAL_CHEN', { photo, ledger, trust: -60 }));
    const visible = getAct5DialogueChoices(s).filter(c => c.id.startsWith('show_')).map(c => c.id);
    expect(visible).toEqual(choices);
    expect(resolveShenRainChoice(s, 'take_key')).toBe(s);
    expect(resolveShenRainChoice(s, 'throw_wrench')).toBe(s);
  });
  it.each(['show_photo', 'show_ledger'])('allows a deal or a refusal after %s, even if Shen is hostile', proof => {
    const s = meet(outside('SEAL_CHEN', { photo: proof === 'show_photo', ledger: proof === 'show_ledger', trust: -60 }));
    const challenged = speak(speak(s, 'hold_still'), proof);
    const deal = speak(challenged, 'take_key'), refusal = speak(challenged, 'no_deal');
    expect(deal.shenOutcome).toBe('traded_key');
    expect(unlockGateCabinet(walk(deal, 'gate_cabinet')).gateCabinetUnlocked).toBe(true);
    expect(refusal.shenOutcome).toBe('fled');
    expect(refusal.evidence).not.toContain('ITEM-GATE-KEY');
    expect(openByCode(refusal).gateCabinetUnlocked).toBe(true);
    expect(deal.vanPatrol.diversion).toBeNull();
  });
  it.each([[10, ['under_awning', 'throw_wrench']], [0, ['wait', 'offer_mercy', 'throw_wrench']]] as const)(
    'earns an actual diversion at trust %i and spends it only once', (trust, path) => {
      const lured = path.reduce(speak, meet(outside('SEAL_CHEN', { trust })));
      expect(lured).toMatchObject({ shenOutcome: 'distracted_driver', activeDialogueId: null, lastCallout: 'wrench_thrown',
        vanPatrol: { diversion: { source: 'shen_wrench', ticksLeft: ACT5_PATROL.distractionTicks.shen_wrench } } });
      expect(resolveShenRainChoice(lured, 'throw_wrench')).toBe(lured);
      expect(getVanPatrolPose(walk(lured, 'yard_puddle', 6)).position).toEqual(W.fuel_drums.position);
      const raided = openByCode(lured);
      expect(raided).toMatchObject({ gateCabinetUnlocked: true, vanPatrol: { detection: 0, catches: 0 } });
    });
  it('lets Gu answer every carried line of proof through the same live call', () => {
    const g = discoverDocument(crankReady('SEAL_CHEN', { ledger: true }), 'DOC-EXP-LOG');
    let call = collectPlayerPhone(openByCode(leaveAwning(enterAct5FromExit(createInitialAct5State(), g, raid()))));
    for (const [subject, proof, response] of [
      ['workers', 'wang', 'SON'], ['workers', 'voice', 'VOICE'], ['old_shift', 'ledger', 'PAY'], ['gate', 'horn', 'BAGS'],
      ['gate', 'number', 'NUMBER'], ['gate', 'key', 'KEY'], ['gate', 'halves', 'TICKET'], ['gate', 'stub', 'SIGNATURE'],
    ]) {
      call = speak(speak(call, subject), proof);
      expect(call.activeDialogueId).toBe('ACT5_GU_' + response);
      call = speak(saved(call), 'ask_more');
    }
    expect(speak(call, 'hang_up').ending).toBe('none');
  });
  it('guards unearned Gu replies and never interprets asking the price as taking the money', () => {
    const call = answerGatePhone(walk(reconnectGateLine(walk(leaveAwning(outside()), 'gate_junction')), 'gate_phone'));
    const atGate = speak(call, 'gate');
    for (const id of ['horn', 'stub', 'number', 'take_money', 'take_key']) expect(resolveGuPhoneChoice(atGate, id)).toBe(atGate);
    const terms = speak(speak(atGate, 'ask_more'), 'terms');
    expect(terms.ending).toBe('none');
    expect(speak(terms, 'hang_up').ending).toBe('none');
    expect(speak(terms, 'take_money')).toMatchObject({ ending: 'act5_hushed_disappearance', hushCause: 'money' });
  });
});

describe('the driver in the rain', () => {
  const splash = observation('yard_puddle', { isSprinting: true });
  const facingDriver = observation('yard_puddle', {
    playerPos: [31.1, 1.82, 5.85], playerForward: [2.4, 0, 0.65], flashlightMode: 'white',
  });
  it('walks the entire van, shed, porch loop with sweeping headlights independent of the actor', () => {
    const s = outside('SEAL_BOTH');
    const pose = (seconds: number) => getVanPatrolPose(seconds ? walk(s, 'drainage_ditch', seconds) : s);
    expect(pose(0)).toMatchObject({ position: W.driver_van.position, destination: 'fuel_shed', headlightPosition: W.driver_van.position, porchLit: true });
    expect(pose(10)).toMatchObject({ position: W.fuel_shed.position, destination: 'gate_porch' });
    expect(pose(20)).toMatchObject({ position: W.gate_porch.position, destination: 'driver_van' });
    expect(pose(30).position).toEqual(W.driver_van.position);
    expect(pose(5).position).not.toEqual(pose(0).position);
    expect(pose(4).headlightYaw).not.toBe(pose(0).headlightYaw);
    for (let t = 0; t < 30; t += 0.25) {
      expect(['SUR-08', 'GATE-09']).toContain(getExpansionRoomAt(pose(t).position));
      expect(Number.isFinite(pose(t).beamYaw)).toBe(true);
    }
  });
  it.each(['drainage_ditch', 'pine_shadow', 'fuel_drums'] as const)('makes %s reliable cover at every phase', site => {
    const s = outside('SEAL_BOTH');
    expect(getAct5Cover(W[site].position)).toBe(site);
    const sheltered = stepAct5Stealth(s, observation(site, { isSprinting: true, flashlightMode: 'white' }), 121.25);
    expect(sheltered.vanPatrol).toMatchObject({ catches: 0, detection: 0 });
  });
  it('masks walking, dry gravel running and UV light, and occludes the interior of the guardhouse', () => {
    const s = outside('SEAL_BOTH');
    for (const input of [observation('yard_puddle'), observation('driver_van', { isSprinting: true }),
      { ...facingDriver, flashlightMode: 'uv' as const }, observation('gate_cabinet', { flashlightMode: 'white' })]) {
      expect(stepAct5Stealth(s, input, 60).vanPatrol).toMatchObject({ catches: 0, detection: 0 });
    }
  });
  it('requires both the driver’s beam and the direction of Xu’s white light', () => {
    const s = outside('SEAL_BOTH'), exposed = stepAct5Stealth(s, facingDriver, 2);
    expect(exposed.vanPatrol.detection).toBeGreaterThanOrEqual(ACT5_PATROL.warnAt);
    expect(exposed.lastCallout).toBe('driver_alert');
    for (const input of [{ ...facingDriver, playerForward: [-2.4, 0, -0.65] as const },
      { ...facingDriver, playerForward: [0.01, 1, 0.002] as const },
      { ...facingDriver, playerPos: [33.5, 1.82, 7.5] as const, playerForward: [0, 0, -1] as const }]) {
      expect(stepAct5Stealth(s, input, 2).vanPatrol.detection).toBe(0);
    }
    expect(walk(exposed, 'pine_shadow', 2).vanPatrol.detection).toBe(0);
  });
  it('gives a visible warning and time to stop splashing before the first grab', () => {
    const first = stepAct5Stealth(outside('SEAL_BOTH'), splash, 2);
    expect(first).toMatchObject({ lastCallout: 'driver_alert', vanPatrol: { detection: 56, catches: 0 } });
    const safe = walk(first, 'yard_puddle', 2);
    expect(safe.vanPatrol).toMatchObject({ detection: 0, catches: 0 });
  });
  it('walks to the pulled fuse, extinguishes the porch and resumes at the interrupted point', () => {
    const s = outside('SEAL_BOTH');
    expect(triggerYardDistraction(s)).toBe(s);
    const atSwitch = walk(s, 'yard_breaker', 6), start = getVanPatrolPose(atSwitch).position;
    const dark = triggerYardDistraction(freeze(atSwitch));
    expect(getVanPatrolPose(dark)).toMatchObject({ position: start, destination: 'yard_breaker', porchLit: false });
    expect(triggerYardDistraction(dark)).toBe(dark);
    const checking = stepAct5Stealth(dark, splash, 7);
    expect(getVanPatrolPose(checking).position).toEqual(W.yard_breaker.position);
    expect(checking.vanPatrol.detection).toBe(0);
    const resumed = stepAct5Stealth(checking, splash, ACT5_PATROL.distractionTicks.yard_breaker * ACT5_PATROL.tickSec - 7);
    expect(resumed.vanPatrol.diversion).toBeNull();
    expect(getVanPatrolPose(resumed)).toMatchObject({ position: start, porchLit: false });
    expect(stepAct5Stealth(resumed, splash, 2).vanPatrol.detection).toBeGreaterThan(0);
  });
  it('can throw the breaker during the wrench diversion without moving the driver between samples', () => {
    const help = speak(speak(meet(outside('SEAL_CHEN', { trust: 8 })), 'under_awning'), 'throw_wrench');
    const atSwitch = walk(help, 'yard_breaker', 4.125);
    const interrupted = triggerYardDistraction(atSwitch);
    expect(interrupted.yardBreakerOff).toBe(true);
    expect(getVanPatrolPose(interrupted)).toMatchObject({ position: getVanPatrolPose(atSwitch).position, destination: 'yard_breaker' });
    expect(getVanPatrolPose(walk(interrupted, 'pine_shadow', 7)).position).toEqual(W.yard_breaker.position);
    expect(triggerYardDistraction(interrupted)).toBe(interrupted);
  });
  it('keeps the actual driver position if Shen throws after he has already gone to inspect the fuse', () => {
    const early = triggerYardDistraction(walk(outside('SEAL_CHEN', { trust: 8 }), 'yard_breaker', 4.125));
    const returning = walk(early, 'yard_breaker', 12);
    const agreed = speak(meet(returning), 'under_awning'), helped = speak(agreed, 'throw_wrench');
    expect(getVanPatrolPose(helped)).toMatchObject({ position: getVanPatrolPose(agreed).position, destination: 'fuel_drums', porchLit: false });
    expect(getVanPatrolPose(walk(helped, 'pine_shadow', 7)).position).toEqual(W.fuel_drums.position);
  });
  it('applies recovery once, preserves the evidence and catches a second exposure only after grace', () => {
    const prepared = openByCode(outside('SEAL_BOTH', { loft: raid() }));
    const slipped = stepAct5Stealth(prepared, splash, 3.75);
    expect(slipped).toMatchObject({ playerPos: W.drainage_ditch.position, ending: 'none', lastCallout: 'first_catch',
      vanPatrol: { detection: 0, catches: 1, graceTicks: ACT5_PATROL.graceTicks } });
    expect(slipped.evidence).toEqual(prepared.evidence);
    const protectedRun = stepAct5Stealth(slipped, splash, 8);
    expect(protectedRun.vanPatrol).toMatchObject({ detection: 0, catches: 1, graceTicks: 0 });
    const caught = stepAct5Stealth(protectedRun, splash, 3.75);
    expect(caught).toMatchObject({ ending: 'act5_hushed_disappearance', hushCause: 'caught', vanPatrol: { catches: 2 } });
    expect(getAct5EndingScene(caught)?.lines.join('')).toContain('第二次');
    expect(road(phoneReport(slipped, 'gate_phone')).ending).toBe('act5_full_reckoning');
  });
  it('never double-grabs on one suspended frame and restores the retreat to the ditch', () => {
    const s = outside('SEAL_BOTH'), long = stepAct5Stealth(s, splash, 120);
    const recovered = stepAct5Stealth(s, splash, 3.75);
    expect(walk(saved(recovered), 'drainage_ditch', 116.25)).toEqual(long);
    expect(long).toMatchObject({ ending: 'none', playerPos: W.drainage_ditch.position, vanPatrol: { catches: 1 } });
  });
  it('keeps fractional beats and active diversions over pause, save and irregular frame boundaries', () => {
    const s = triggerYardDistraction(walk(outside('SEAL_BOTH'), 'yard_breaker', 0.125));
    const total = 18.375, one = stepAct5Stealth(freeze(s), splash, total);
    let divided = s;
    for (const dt of [0.125, 0.0625, 6.1875, 0.25, 9.125, 2.625]) divided = stepAct5Stealth(saved(divided), freeze(splash), dt);
    expect(divided).toEqual(one);
    expect(s.vanPatrol.diversion?.ticksLeft).toBe(64);
    expect(getVanPatrolPose(saved(one))).toEqual(getVanPatrolPose(one));
  });
  it('moves the rendered lamp and boots smoothly between fixed detection beats', () => {
    const s = walk(outside('SEAL_BOTH'), 'drainage_ditch', 5);
    const half = walk(s, 'drainage_ditch', 0.125), end = walk(s, 'drainage_ditch', 0.25);
    expect(half.vanPatrol.loopTick).toBe(s.vanPatrol.loopTick);
    const startPose = getVanPatrolPose(s), halfway = getVanPatrolPose(half), endPose = getVanPatrolPose(end);
    for (const axis of [0, 1, 2] as const) expect(halfway.position[axis]).toBeCloseTo((startPose.position[axis] + endPose.position[axis]) / 2);
    expect(halfway.headlightYaw).not.toBe(startPose.headlightYaw);
  });
  it('can fast-forward a held white light through repeating beam phases without changing the result', () => {
    const s = outside('SEAL_BOTH'), sky = { ...facingDriver, playerForward: [0, 1, 0] as const };
    const huge = stepAct5Stealth(s, sky, 240 * 1_000_000 + 19.375);
    expect(huge).toEqual(stepAct5Stealth(s, sky, 19.375));
  });
  it.each([0, -2, NaN, Infinity])('uses only positive finite play time (%s)', seconds => {
    const s = outside('SEAL_BOTH');
    expect(stepAct5Stealth(s, splash, seconds)).toBe(s);
  });
  it('does not accept a nonfinite observation or a bunker position while on the mountain', () => {
    const s = outside('SEAL_BOTH');
    for (const input of [observation('loft_landing'), { ...splash, playerPos: [NaN, 1, 3] as const },
      { ...splash, playerForward: [0, Infinity, 0] as const }]) expect(stepAct5Stealth(s, input, 1)).toBe(s);
  });
});

describe('the paper trail and the conversation graph', () => {
  const allEvidence: ExpansionEvidenceId[] = [
    ...Object.values(EVIDENCE_CATALOG).map(e => e.id), ...Object.values(EXPANSION_DOCUMENTS).map(d => d.id),
    'ITEM-BLUE-TICKET', 'ITEM-GATE-KEY', 'ITEM-PLAYER-PHONE', 'TAPE-ZHAO', 'CLUE-ZHAO-VOICE', 'CLUE-GATE-NUMBER',
  ];
  const links = [...CONTRADICTIONS, ...EXPANSION_CONTRADICTIONS].map(c => c.id);
  const full: ExpansionDialogueContext = { evidence: allEvidence, shenStance: 'allied', solvedContradictions: links };
  it('anchors every new dialogue to an existing hook, the awning, or Gu’s call', () => {
    for (const id of Object.keys(EXPANSION_DIALOGUE_HOOKS)) expect(DIALOGUES[id]).toBeDefined();
    const seen = new Set<string>();
    const queue: string[] = [...Object.values(EXPANSION_DIALOGUE_HOOKS), 'ACT5_SHEN_RAIN_MEET', 'ACT5_GU_CALL'];
    while (queue.length) {
      const id = queue.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = EXPANSION_DIALOGUES[id];
      expect(node?.id).toBe(id);
      expect(DIALOGUES[id]).toBeUndefined();
      expect(node.lines.every(line => line.trim().length > 0)).toBe(true);
      expect(node.choices.length).toBeGreaterThan(0);
      expect(new Set(node.choices.map(c => c.id)).size).toBe(node.choices.length);
      for (const choice of node.choices) {
        expect(choice.text.trim()).not.toBe('');
        if (choice.requiresEvidence) expect(allEvidence).toContain(choice.requiresEvidence);
        if (choice.requiresAnyEvidence) {
          expect(choice.requiresAnyEvidence.length).toBeGreaterThan(0);
          for (const clue of choice.requiresAnyEvidence) expect(allEvidence).toContain(clue);
        }
        if (choice.requiresContradiction) expect(links).toContain(choice.requiresContradiction);
        if (choice.requiresShenStance) expect(['allied', 'cautious', 'hostile']).toContain(choice.requiresShenStance);
        if (choice.nextNodeId) {
          expect(choice.effect).toBeUndefined();
          expect(EXPANSION_DIALOGUES[choice.nextNodeId]?.act).toBe(node.act);
          queue.push(choice.nextNodeId);
        } else if (node.act === 5) {
          expect(choice.effect?.startsWith(node.speaker === 'GU' ? 'gu_' : 'shen_')).toBe(true);
        }
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(EXPANSION_DIALOGUES).sort());
  });
  it('can always close every reachable conversation with empty or complete pockets at every trust level', () => {
    for (const shenStance of ['hostile', 'cautious', 'allied'] as const) {
      for (const context of [{ evidence: [], solvedContradictions: [], shenStance }, { ...full, shenStance }]) {
        // Reverse reachability from nonlethal terminal choices also checks the intentional "ask more" loops.
        const canLeave = new Set<string>();
        let count: number;
        do {
          count = canLeave.size;
          for (const node of Object.values(EXPANSION_DIALOGUES)) {
            const choices = getExpansionDialogueChoices(node.id, context);
            if (choices.some(c => c.nextNodeId ? canLeave.has(c.nextNodeId) : c.effect !== 'gu_hush')) canLeave.add(node.id);
          }
        } while (canLeave.size !== count);
        expect(canLeave.size).toBe(Object.keys(EXPANSION_DIALOGUES).length);
      }
    }
    expect(getExpansionDialogueChoices(null, full)).toEqual([]);
    expect(getExpansionDialogueChoices('missing', full)).toEqual([]);
  });
  it('gives every underground and loft evidence ID a usable confrontation on Gu’s line', () => {
    const cited = new Set<ExpansionEvidenceId>();
    for (const node of Object.values(EXPANSION_DIALOGUES).filter(n => n.speaker === 'GU')) {
      for (const c of getExpansionDialogueChoices(node.id, full)) {
        if (c.requiresEvidence) cited.add(c.requiresEvidence);
        for (const id of c.requiresAnyEvidence ?? []) cited.add(id);
        if (c.requiresEvidence || c.requiresAnyEvidence || c.requiresContradiction) {
          const empty = getExpansionDialogueChoices(node.id, { ...full, evidence: [], solvedContradictions: [] });
          expect(empty.some(choice => choice.id === c.id)).toBe(false);
        }
      }
    }
    expect([...cited].sort()).toEqual([...allEvidence].sort());
  });
  it('keeps names, dates, objects and route instructions consistent with the original records', () => {
    const notes = EXPANSION_DOCUMENTS['DOC-ZHAO-NOTES'], dispatch = EXPANSION_DOCUMENTS['DOC-GU-DISPATCH'];
    const carbon = EXPANSION_DOCUMENTS['DOC-GU-STUB'];
    expect(ACT5_TITLE).toBe('井口雨夜 · 山口值班亭');
    expect(DOCUMENTS['DOC-EXP-LOG'].frontText.join('')).toContain('2004.11.14 23:00');
    expect(carbon.frontText[0]).toContain('2004年11月14日夜，二十三点整');
    expect(carbon.frontText.join('')).toContain('顾承安');
    expect(notes.frontText.join('')).toMatch(/三短一长.*封好的袋子/);
    expect(dispatch.frontText.join('')).toMatch(/十九号前后.*十分钟.*十四日夜十一点顾先生亲自送人/);
    expect(EXPANSION_DOCUMENTS['DOC-LOFT-LOG'].frontText.join('')).toContain('CAM-04');
    expect(EXPANSION_DOCUMENTS['DOC-LOFT-LOG'].uvBackText?.join('')).toMatch(/6720319.*电话.*铁柜.*松脊/);
    expect(DIALOGUES.ACT4_CHEN_MONTHLY.lines.join('')).toContain('山口铁柜第三格有他的底联');
    expect(EXPANSION_ITEMS['ITEM-PLAYER-PHONE'].waypoint).toBe('gate_cabinet');
    expect(Object.keys(EXPANSION_ITEMS).sort()).toEqual(['ITEM-BLUE-TICKET', 'ITEM-GATE-KEY', 'ITEM-PLAYER-PHONE']);
    expect(EXPANSION_DIALOGUES.ACT5_SHEN_RAIN_MEET.lines.join('')).toMatch(/光着脚.*王磊.*铜扣/);
    expect(EXPANSION_DIALOGUES.ACT5_SHEN_PHOTO.lines.join('')).toContain('小梅的鞋尖');
    expect(EXPANSION_DIALOGUES.ACT5_SHEN_LEDGER.lines.join('')).toContain('十四张');
    expect(EXPANSION_DIALOGUES.ACT5_GU_ZHOU.lines.join('')).toContain('23:12');
    expect(EXPANSION_DIALOGUES.ACT5_GU_LIN.lines.join('')).toMatch(/林博士的眼镜.*撬棍/);
    expect(EXPANSION_DIALOGUES.ACT5_GU_CALL.lines[0]).toContain('雨天山路滑');
    for (const hint of EXPANSION_HINTS) expect([hint.tier1, hint.tier2, hint.tier3].every(t => t.length > 0)).toBe(true);
    for (const line of Object.values(EXPANSION_CALLOUTS)) expect(line.trim().length).toBeGreaterThan(0);
  });
});

describe('police at the locked barrier', () => {
  it('requires a report and a return to the net gate when Shen’s door is open', () => {
    const s = leaveAwning(outside('SEAL_CHEN'));
    expect(attemptAct5Escape(s)).toBe(s);
    const locked = road(s);
    expect(locked).toMatchObject({ ending: 'none', lastCallout: 'barrier_locked' });
    const reported = phoneReport(locked, 'gate_phone');
    expect(attemptAct5Escape(reported)).toBe(reported);
    expect(road(reported).ending).toBe('act5_dawn_witness');
  });
  it('can flag down the dawn patrol after sealing both, even with no working phone or loft evidence', () => {
    const alone = outside('SEAL_BOTH');
    expect(attemptAct5Escape(alone)).toBe(alone);
    const full = road(alone);
    expect(full).toMatchObject({ ending: 'act5_full_reckoning', policeCall: null, gateLineConnected: false, gateCabinetUnlocked: false });
    expect(getAct5EndingScene(full)?.lines.join('')).toMatch(/巡山的人.*报了山口的位置.*警笛.*物证登记簿/);
  });
  it.each(['ridge_signal', 'gate_phone'] as const)('can secure all three names with an original stub and ledger via %s', phone => {
    const s = openByCode(leaveAwning(outside('SEAL_CHEN', { ledger: true })));
    const result = road(phoneReport(s, phone)), scene = getAct5EndingScene(result)!;
    expect(result).toMatchObject({ ending: 'act5_full_reckoning', shenOutcome: 'fled', policeCall: phone });
    expect(scene).toMatchObject({ title: '雨停之后 · 铁证收网' });
    expect(scene.lines.join('')).toMatch(/警笛.*物证登记簿.*顾承安、陈默、沈岚.*十四个手印/);
  });
  it('distinguishes either incomplete paper trail from the complete one even after the report', () => {
    const ledgerOnly = road(phoneReport(leaveAwning(outside('SEAL_CHEN', { ledger: true })), 'gate_phone'));
    const stubOnly = road(phoneReport(leaveAwning(outside()), 'ridge_signal'));
    for (const witness of [ledgerOnly, stubOnly]) {
      expect(witness.ending).toBe('act5_dawn_witness');
      expect(witness.evidence).toContain('TAPE-WANG');
      expect(getAct5EndingScene(witness)?.lines.join('')).toContain('光脚印');
    }
  });
  it('lets officers recover an unopened drawer after both seals and a landline report', () => {
    const result = road(phoneReport(outside('SEAL_BOTH'), 'gate_phone'));
    expect(result).toMatchObject({ ending: 'act5_full_reckoning', gateCabinetUnlocked: false, shenOutcome: 'absent' });
    expect(result.evidence).not.toContain('DOC-GU-STUB');
    expect(getAct5EndingScene(result)?.lines.join('')).toMatch(/民警让司机交出钥匙.*两道闸/);
  });
  it.each(['SEAL_CHEN', 'SEAL_BOTH'] as const)('keeps every trust, loft, proof and police-phone combination solvable on %s', route => {
    for (const trust of [-20, 0, 8]) for (const loft of [undefined, raid()]) {
      for (const ledger of [false, true]) for (const photo of [false, true]) for (const phone of ['ridge_signal', 'gate_phone'] as const) {
        const s = leaveAwning(outside(route, { trust, loft, ledger, photo }));
        const reported = phoneReport(saved(s), phone);
        expect(reported.policeCall).toBe(phone);
        const full = route === 'SEAL_BOTH' || (ledger && phone === 'ridge_signal');
        const result = road(reported);
        expect(result.ending).toBe(full ? 'act5_full_reckoning' : 'act5_dawn_witness');
        expect(result.vanPatrol.catches).toBe(0);
      }
    }
  });
  it('makes all three finales absorbing across replayed interactions and JSON save/load', () => {
    const lone = outside('SEAL_BOTH'), witness = leaveAwning(outside());
    const hush = speak(speak(collectPlayerPhone(openByCode(lone)), 'terms'), 'take_money');
    const finales = [hush, road(phoneReport(lone, 'gate_phone')), road(phoneReport(witness, 'ridge_signal'))];
    expect(finales.map(f => f.ending).sort()).toEqual(Object.keys(EXPANSION_ENDINGS).sort());
    for (const finale of finales) {
      const s = freeze(saved(finale));
      for (const next of [
        enterAct5FromExit(s, crankReady('SEAL_CHEN')), attemptAct5Escape(s), resolveGuPhoneChoice(s, 'hang_up'),
        resolveShenRainChoice(s, 'take_key'), triggerYardDistraction(s), collectPlayerPhone(s), reconnectGateLine(s),
        answerGatePhone(s), callAct5Police(s, 'gate_phone'), unlockGateCabinet(s, GATE_CABINET_CODE), walk(s, 'driver_van', 200),
      ]) expect(next).toBe(s);
      expect(getAct5DialogueChoices(s)).toEqual([]);
      expect(getAct5EndingScene(s)).toEqual(getAct5EndingScene(finale));
    }
    expect(getAct5EndingScene(witness)).toBeNull();
  });
  it('can save either optional extension or resume an evidence-gated call and a borrowed ladder independently', () => {
    const empty: ExpansionProgress = {};
    expect(saved(empty)).toEqual({});
    const game = freeze(crankReady('SEAL_CHEN', { ledger: true }));
    const snapshot = saved({ version: 3, game, expansion: {
      loft: stepLoftUrgency(enterLoft(createInitialLoftState(), sweep()), 1.25),
      act5: speak(meet(enterAct5FromExit(createInitialAct5State(), game)), 'show_ledger'),
    } satisfies ExpansionProgress });
    expect(snapshot.game).toEqual(game);
    expect(snapshot.game.version).toBe(2);
    expect(speak(snapshot.expansion.act5, 'take_key').shenOutcome).toBe('traded_key');
    expect(stepLoftUrgency(snapshot.expansion.loft, 1).loftEscapeUrgencySec).toBe(snapshot.expansion.loft.loftEscapeUrgencySec - 1);
  });
});
