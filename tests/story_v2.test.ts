import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  CHARACTER_DOSSIERS, CONTRADICTIONS, CORE_TRUTHS, DIALOGUES, DOCUMENTS, ENDING_SCENES, EVIDENCE_CATALOG,
  HINT_TIERS, POWER_ZONE_LIST, POWER_ZONES, STORY_CONSTANTS, TAPES,
} from '../src/data/storyData';
import type { BulkheadChoice, EvidenceId, GameState, HorrorEvent, RoomId, TapePlaybackMode } from '../src/types';
import {
  advanceStoryAct, applyTapeDecode, attemptExitEscape, canSealBoth, chooseBulkheadSeal, chooseDialogueOption,
  collectKeyItem, collectTape, createInitialGameState, discoverBloodTrail, discoverDocument, evaluateTapePlayback,
  getActiveZoneCount, getAvailableDialogueChoices, inspectDocumentBack, isDocumentBackKnown, isPowerOverloaded, isZonePowered,
  mountExitWheel, startDialogue, togglePowerZone, tryLinkContradiction, tryOpenSecretStash,
  tryUnlockArchiveCabinet, tryUnlockDormLocker, unlockNextHintTier, uvScanDocument,
} from '../src/systems/storyEngine';
import { stepHorrorDirector, triggerAct3Blackout, type HorrorDirectorInput } from '../src/systems/horrorDirector';
import { clearGameState, hasSavedGame, loadGameState, SAVE_KEY, saveGameState } from '../src/systems/saveSystem';

const evidenceIds = [
  'DOC-ORDER', 'DOC-SLOT-NOTE', 'DOC-PUMP-LOG', 'ITEM-ZHOU-REMAINS', 'ITEM-HARDHAT', 'DOC-MEDICAL',
  'DOC-LETTER', 'DOC-EXP-LOG', 'DOC-PHOTO', 'DOC-SCRATCH', 'DOC-LEDGER', 'TAPE-WANG', 'TAPE-2001',
  'CLUE-BLOOD-TRAIL-UV', 'CLUE-ZHOU-DEAD', 'CLUE-WANG-TAPE', 'CLUE-2001-TAPE', 'CLUE-PHOTO-REFLECTION',
  'CLUE-CHEN-LEFT-HAND', 'CLUE-SCRATCH-STASH',
] as const satisfies readonly EvidenceId[];
const positions: Record<RoomId, [number, number, number]> = {
  'CR-01': [0, 1.65, 2.2], 'COR-02': [12, 1.65, 0], 'PWR-03': [8, 1.65, 5], 'DOR-04': [15, 1.65, 6],
  'ARC-05': [8, 1.65, -5], 'ISO-06': [1, 1.65, -7], 'DUCT-07': [14, 1.65, -6],
};
function input(room: RoomId, changes: Partial<HorrorDirectorInput> = {}): HorrorDirectorInput {
  return { roomId: room, playerPos: positions[room], playerForward: [0, 0, -1], flashlightMode: 'off',
    isMoving: false, isCrouching: false, isSprinting: false, lookingAtObservationGlass: false, inHidingSpot: false, ...changes };
}
function walk(s: GameState, room: RoomId): GameState {
  return stepHorrorDirector(s, input(room, { isMoving: true }), 0.1).state;
}
function reply(s: GameState, id: string): GameState {
  expect(getAvailableDialogueChoices(s).some(choice => choice.id === id)).toBe(true);
  return chooseDialogueOption(s, id).state;
}
function hearIntro(): GameState {
  const work = discoverDocument({ ...createInitialGameState(), started: true }, 'DOC-ORDER');
  return walk(work, 'CR-01');
}
function hearShen(): GameState {
  return walk(reply(reply(hearIntro(), 'cooperate'), 'end'), 'COR-02');
}
function openActTwo(): GameState {
  const note = reply(hearShen(), 'take_note');
  return discoverBloodTrail(stepHorrorDirector(note, input('COR-02', { flashlightMode: 'uv' }), 0.1).state);
}
function findRemains(s: GameState): GameState {
  return discoverDocument(discoverDocument(walk(s, 'PWR-03'), 'DOC-PUMP-LOG'), 'ITEM-ZHOU-REMAINS');
}
function findMedicalProof(s: GameState): GameState {
  const dorm = walk(s, 'DOR-04');
  return uvScanDocument(discoverDocument(dorm, 'DOC-MEDICAL'), 'DOC-MEDICAL');
}
const slow: TapePlaybackMode = { speed: 'slow', reverse: false };
const reverse: TapePlaybackMode = { speed: 'normal', reverse: true };
function playWang(s: GameState): GameState {
  const archive = walk(isZonePowered(s, 'ZONE_DORM_ARC') ? s : togglePowerZone(s, 'ZONE_DORM_ARC'), 'ARC-05');
  return applyTapeDecode(collectTape(archive, 'TAPE-WANG'), 'TAPE-WANG', slow);
}
function hide(s: GameState): GameState {
  return stepHorrorDirector(reply(s, 'hide'), input('ARC-05', { isCrouching: true, inHidingSpot: true }), 28).state;
}
function openActFour(): GameState {
  return hide(playWang(openActTwo()));
}
function gatherCase(): GameState {
  let s = findRemains(openActTwo());
  s = findMedicalProof(reply(reply(s, 'play_dumb'), 'end'));
  s = uvScanDocument(discoverDocument(s, 'ITEM-HARDHAT'), 'ITEM-HARDHAT');
  s = discoverDocument(tryUnlockDormLocker(s, '1114'), 'DOC-LETTER');
  s = walk(togglePowerZone(s, 'ZONE_DORM_ARC'), 'ARC-05');
  s = inspectDocumentBack(discoverDocument(tryUnlockArchiveCabinet(s), 'DOC-PHOTO'), 'DOC-PHOTO');
  s = discoverDocument(s, 'DOC-EXP-LOG');
  s = applyTapeDecode(collectTape(s, 'TAPE-2001'), 'TAPE-2001', reverse);
  s = hide(playWang(s));
  s = walk(togglePowerZone(s, 'ZONE_ISO'), 'ISO-06');
  s = discoverDocument(s, 'DOC-SCRATCH');
  return tryOpenSecretStash(walk(s, 'DUCT-07'));
}
function getMainWheel(s: GameState): GameState {
  const powered = isZonePowered(s, 'ZONE_ISO') ? s : togglePowerZone(s, 'ZONE_ISO');
  return collectKeyItem(walk(powered, 'ISO-06'), 'ITEM-WHEEL-MAIN');
}
function leave(s: GameState): GameState {
  if (s.zones.ZONE_ISO) s = togglePowerZone(walk(s, 'PWR-03'), 'ZONE_ISO');
  s = togglePowerZone(s, 'ZONE_EXIT_VALVE');
  return attemptExitEscape(mountExitWheel(walk(s, 'COR-02')));
}

describe('the records brought out of Sub-07', () => {
  it('locks the V2 identities, codes, zones and distinct Chinese dossiers to the brief', () => {
    expect(STORY_CONSTANTS).toEqual({ dormLockerCode: '1114', archiveCabinetCode: '0419', maxSafeZones: 2, trueCulprit: 'CHEN', accompliceSurvivor: 'SHEN' });
    expect(POWER_ZONE_LIST).toEqual(Object.values(POWER_ZONES));
    expect(POWER_ZONE_LIST.filter(z => z.defaultOn).map(z => z.id)).toEqual(['ZONE_CORRIDOR']);
    expect(CHARACTER_DOSSIERS.map(person => person.id)).toEqual(['CHEN', 'SHEN', 'ZHOU', 'LIN', 'WANG', 'PLAYER']);
    expect(new Set(CHARACTER_DOSSIERS.map(person => person.portraitHint)).size).toBe(6);
    expect(HINT_TIERS.map(h => h.act)).toEqual([1, 2, 3, 4, 4]);
  });

  it('fits each surface and spoken exchange in a glance, keeping the actionable clues on the objects', () => {
    for (const doc of Object.values(DOCUMENTS)) {
      expect([2, 3]).toContain(doc.frontText.length);
      expect(doc.backText).toHaveLength(1);
      for (const side of [doc.uvFrontText, doc.uvBackText]) if (side) expect(side).toHaveLength(1);
      for (const line of [...doc.frontText, ...doc.backText, ...doc.uvFrontText ?? [], ...doc.uvBackText ?? []]) {
        expect(line).toMatch(/^[^\r\n]{1,38}$/u);
      }
    }
    for (const tape of Object.values(TAPES)) {
      expect(tape.normalTranscript).toMatch(/^[^\r\n]{1,38}$/u);
      expect([2, 3]).toContain(tape.decodedTranscript.match(/[。！？]/gu)?.length);
      expect(tape.decodedTranscript.length).toBeLessThanOrEqual(80);
    }
    for (const node of Object.values(DIALOGUES)) {
      expect([1, 2]).toContain(node.lines.length);
      for (const line of node.lines) expect(line).toMatch(/^[^\r\n]{1,38}$/u);
    }
    for (const person of CHARACTER_DOSSIERS) {
      for (const field of [person.knownTraits, person.claimedStatus]) expect(field).toMatch(/^[^。！？\n]{1,32}[。！？]$/u);
    }
    expect(DOCUMENTS['DOC-ORDER'].backText[0]).toContain('王磊 10/19');
    expect(DOCUMENTS['DOC-PUMP-LOG'].frontText.join('')).toMatch(/负荷.*跳闸/);
    expect(DOCUMENTS['ITEM-HARDHAT'].uvBackText?.join('')).toContain('0419');
    expect(DOCUMENTS['DOC-MEDICAL'].frontText.join('')).toMatch(/挂锁.*1114/);
    expect(DOCUMENTS['ITEM-ZHOU-REMAINS'].frontText.join('')).toContain('23:12');
    expect(DOCUMENTS['DOC-EXP-LOG'].frontText.at(-1)).toContain('2004.11.14 23:00');
    expect(DOCUMENTS['DOC-MEDICAL'].frontText.join('')).toMatch(/陈默.*抽烟.*左手/);
    expect(DOCUMENTS['DOC-PHOTO'].subtitle).toContain('23:18');
    expect(DOCUMENTS['DOC-PHOTO'].backText[0]).toMatch(/04号.*沈岚/);
    expect(DOCUMENTS['DOC-SCRATCH'].frontText.join('')).toMatch(/DUCT-07.*松动水泥板/);
    expect(DOCUMENTS['DOC-LEDGER'].frontText.join('')).toMatch(/顾承安.*十四个月/);
  });

  it('reveals each core truth from any one of its named clues or deductions', () => {
    const unlocked = (discoveredEvidence: EvidenceId[] = [], solvedContradictions: string[] = []) =>
      CORE_TRUTHS.filter(t => t.isUnlocked({ discoveredEvidence, solvedContradictions })).map(t => t.id);
    expect(CORE_TRUTHS.map(t => [t.id, t.title, t.summary])).toEqual([
      ['chen_fake', '假“周海”', '周海三年前就死在泵房格栅下，喇叭里是右手烫伤的陈默。'],
      ['monthly_trap', '月度诱杀', '顾先生每月骗一名外包工下井，给陈默当“白纸”活体受试者。'],
      ['shen_guilt', '沈岚黑历史', '拍立得与总账证明沈岚连领 14 个月封口费，亲手按住过 04 号。'],
    ]);
    expect(unlocked(['DOC-PHOTO', 'TAPE-WANG'])).toEqual([]);
    expect(unlocked(['CLUE-ZHOU-DEAD'])).toEqual(['chen_fake']);
    for (const id of ['dead-zhou', 'left-hand-smoker']) expect(unlocked([], [id])).toEqual(['chen_fake']);
    expect(unlocked(['CLUE-WANG-TAPE'])).toEqual(['monthly_trap']);
    for (const id of ['monthly-bait', 'fresh-blood-trap']) expect(unlocked([], [id])).toEqual(['monthly_trap']);
    for (const id of ['CLUE-PHOTO-REFLECTION', 'DOC-LEDGER'] as const) expect(unlocked([id])).toEqual(['shen_guilt']);
  });

  it('keeps engineering units, filters, calculations and supernatural explanations out of player-facing text', () => {
    const copy = JSON.stringify([DOCUMENTS, TAPES, CONTRADICTIONS, DIALOGUES, HINT_TIERS, CHARACTER_DOSSIERS, EVIDENCE_CATALOG, POWER_ZONES, ENDING_SCENES]);
    expect(copy).not.toMatch(/(?:[km]?hz\b|\brms\b|\d\s*k?w\b|\bkw\b|\d\s*dB\b|band[ -]?pass|phase\s*(?:angle|degree)|赫兹|均方根|带通|滤波|相位|频率|千瓦|分贝|超自然|冤魂|闹鬼|附身)/iu);
  });

  it('collects every member of the evidence union through play, including the two physical cassettes', () => {
    expectTypeOf<(typeof evidenceIds)[number]>().toEqualTypeOf<EvidenceId>();
    expect(Object.keys(EVIDENCE_CATALOG).sort()).toEqual([...evidenceIds].sort());
    expect(Object.values(EVIDENCE_CATALOG).map(card => card.id).sort()).toEqual([...evidenceIds].sort());
    const recovered = gatherCase();
    expect([...recovered.discoveredEvidence].sort()).toEqual([...evidenceIds].sort());
    expect(recovered.discoveredDocuments).toHaveLength(11);
    expect(recovered.decodedTapes).toHaveLength(2);
    expect(recovered.horror.bloodTrailDiscovered).toBe(true);
  });
});

describe('physical evidence, locks and the tape deck', () => {
  it('inspecting a locked item or guessing a partial code cannot grant its contents', () => {
    const s = createInitialGameState();
    for (const id of ['DOC-PHOTO', 'DOC-LEDGER', 'DOC-LETTER'] as const) {
      expect(discoverDocument(s, id)).toBe(s);
      expect(inspectDocumentBack(s, id)).toBe(s);
      expect(uvScanDocument(s, id)).toBe(s);
    }
    expect(tryOpenSecretStash(s)).toBe(s);
    expect(collectKeyItem(s, 'ITEM-ARC-KEY')).toBe(s);
    expect(collectKeyItem(s, 'ITEM-WHEEL-BACKUP')).toBe(s);
    expect(tryUnlockDormLocker(s, '11/14')).toBe(s);
    expect(tryUnlockArchiveCabinet(s, '419')).toBe(s);
    expect(tryUnlockArchiveCabinet(s)).toBe(s);
    const locker = tryUnlockDormLocker(s, '1114');
    expect(locker.keyItems).toEqual(['ITEM-ARC-KEY']);
    expect(tryUnlockDormLocker(locker, '1114')).toBe(locker);
    expect(discoverDocument(locker, 'DOC-LETTER').discoveredDocuments).toEqual(['DOC-LETTER']);
    expect(tryUnlockArchiveCabinet(locker, '9999')).toBe(locker);
    expect(tryUnlockArchiveCabinet(locker, '')).toBe(locker);
    expect(tryUnlockArchiveCabinet(locker).archiveCabinetUnlocked).toBe(true);
    expect(tryUnlockArchiveCabinet(s, '0419').archiveCabinetUnlocked).toBe(true);
    const stash = tryOpenSecretStash(discoverDocument(s, 'DOC-SCRATCH'));
    expect(stash.keyItems).toEqual(['ITEM-WHEEL-BACKUP']);
    expect(stash.discoveredEvidence).toContain('DOC-LEDGER');
    expect(tryOpenSecretStash(stash)).toBe(stash);
  });

  it('awards reflection on flipping or UV, the hand only on the medical UV scan, and the code on the hat', () => {
    const photo = discoverDocument(tryUnlockArchiveCabinet(createInitialGameState(), '0419'), 'DOC-PHOTO');
    expect(photo.discoveredEvidence).toEqual(['DOC-PHOTO']);
    const flipped = inspectDocumentBack(photo, 'DOC-PHOTO'), scanned = uvScanDocument(photo, 'DOC-PHOTO');
    expect(flipped.discoveredEvidence).toEqual(['DOC-PHOTO', 'CLUE-PHOTO-REFLECTION']);
    expect(scanned.discoveredEvidence).toEqual(flipped.discoveredEvidence);
    expect(flipped.uvScannedDocuments).toEqual([]);
    expect(uvScanDocument(scanned, 'DOC-PHOTO')).toBe(scanned);
    const hat = uvScanDocument(discoverDocument(photo, 'ITEM-HARDHAT'), 'ITEM-HARDHAT');
    const chart = discoverDocument(hat, 'DOC-MEDICAL');
    expect(chart.discoveredEvidence).not.toContain('CLUE-CHEN-LEFT-HAND');
    expect(uvScanDocument(chart, 'DOC-MEDICAL').discoveredEvidence).toContain('CLUE-CHEN-LEFT-HAND');
    const trail = discoverBloodTrail(chart);
    expect(discoverBloodTrail(trail)).toBe(trail);
  });

  for (const id of ['TAPE-2001', 'TAPE-WANG'] as const) {
    it(`requires a collected ${id}, a powered deck, the correct speed AND the correct direction`, () => {
      const empty = createInitialGameState(), collected = collectTape(empty, id);
      const correct = id === 'TAPE-2001' ? reverse : slow;
      expect(applyTapeDecode(collected, id, correct)).toBe(collected);
      expect(collectTape(collected, id)).toBe(collected);
      const powerOnly = togglePowerZone(empty, 'ZONE_DORM_ARC');
      expect(applyTapeDecode(powerOnly, id, correct)).toBe(powerOnly);
      const ready = collectTape(powerOnly, id);
      for (const speed of ['normal', 'slow'] as const) for (const backwards of [false, true]) {
        const mode = { speed, reverse: backwards }, match = speed === correct.speed && backwards === correct.reverse;
        expect(evaluateTapePlayback(id, mode)).toBe(match);
        const result = applyTapeDecode(ready, id, mode);
        if (!match) { expect(result).toBe(ready); continue; }
        expect(result.decodedTapes).toEqual([id]);
        expect(result.discoveredEvidence).toContain(id === 'TAPE-2001' ? 'CLUE-2001-TAPE' : 'CLUE-WANG-TAPE');
        expect(result.horror.blackoutActive).toBe(id === 'TAPE-WANG');
        expect(applyTapeDecode(result, id, mode)).toBe(result);
      }
    });
  }

  it('keeps hints optional, raises the selected stage one line at a time and stops at three', () => {
    let s = createInitialGameState();
    expect(unlockNextHintTier(s, 'constructor')).toBe(s);
    for (const hint of HINT_TIERS) {
      for (let n = 1; n <= 3; n++) {
        s = unlockNextHintTier(s, hint.id);
        expect(s.hintLevelsUnlocked[hint.id]).toBe(n);
      }
      expect(unlockNextHintTier(s, hint.id)).toBe(s);
    }
    expect(s.act).toBe(1);
    expect(s.discoveredEvidence).toEqual([]);
  });
});

const pairs = [
  ['dead-zhou', 'ITEM-ZHOU-REMAINS', 'DOC-SLOT-NOTE'], ['dead-zhou', 'ITEM-ZHOU-REMAINS', 'DOC-LETTER'],
  ['left-hand-smoker', 'DOC-MEDICAL', 'DOC-EXP-LOG'], ['left-hand-smoker', 'DOC-MEDICAL', 'CLUE-CHEN-LEFT-HAND'],
  ['monthly-bait', 'ITEM-HARDHAT', 'CLUE-WANG-TAPE'], ['fresh-blood-trap', 'CLUE-BLOOD-TRAIL-UV', 'DOC-ORDER'],
  ['shen-blood-hands', 'CLUE-PHOTO-REFLECTION', 'DOC-LEDGER'],
] as const;
describe('cross-examination on the case board', () => {
  it.each(pairs)('accepts %s with %s and %s in either slot, exactly once', (id, a, b) => {
    const all = { ...gatherCase(), solvedContradictions: [] }, empty = createInitialGameState();
    expect(tryLinkContradiction(empty, a, b)).toBe(empty);
    for (const [first, second] of [[a, b], [b, a]] as const) {
      const linked = tryLinkContradiction(all, first, second);
      expect(linked.solvedContradictions).toEqual([id]);
      expect(tryLinkContradiction(linked, second, first)).toBe(linked);
    }
    expect(tryLinkContradiction(all, a, a)).toBe(all);
  });
  it('solves the five cases in every one of the 120 investigation orders', () => {
    const all = { ...gatherCase(), solvedContradictions: [] };
    expect(tryLinkContradiction(all, 'DOC-ORDER', 'DOC-LEDGER')).toBe(all);
    let orders = 0;
    function visit(s: GameState, remaining: typeof CONTRADICTIONS) {
      if (!remaining.length) { expect(new Set(s.solvedContradictions).size).toBe(5); orders++; return; }
      for (const link of remaining) visit(tryLinkContradiction(s, link.evidenceB, link.evidenceA), remaining.filter(item => item !== link));
    }
    visit(all, CONTRADICTIONS);
    expect(orders).toBe(120);
    expect(CONTRADICTIONS.map(c => c.exposesCharacter)).toEqual(['CHEN', 'CHEN', 'SPONSOR', 'CHEN', 'SHEN']);
  });

  it('deduces matches when the second item arrives by pickup, flip, UV, testimony or decode', () => {
    const empty = createInitialGameState();
    const remains = discoverDocument(empty, 'ITEM-ZHOU-REMAINS');
    expect(remains.solvedContradictions).toEqual([]);
    const letter = discoverDocument(tryUnlockDormLocker(remains, '1114'), 'DOC-LETTER');
    expect(letter.solvedContradictions).toEqual(['dead-zhou']);
    const atSlot = walk(reply(reply(remains, 'play_dumb'), 'end'), 'COR-02');
    expect(reply(atSlot, 'take_note').solvedContradictions).toEqual(['dead-zhou']);

    const chart = discoverDocument(empty, 'DOC-MEDICAL');
    expect(chart.solvedContradictions).toEqual([]);
    expect(uvScanDocument(chart, 'DOC-MEDICAL').solvedContradictions).toEqual(['left-hand-smoker']);
    expect(discoverDocument(discoverDocument(empty, 'DOC-EXP-LOG'), 'DOC-MEDICAL').solvedContradictions).toEqual(['left-hand-smoker']);
    const trail = discoverBloodTrail(empty), order = discoverDocument(empty, 'DOC-ORDER');
    expect(discoverDocument(trail, 'DOC-ORDER').solvedContradictions).toEqual(['fresh-blood-trap']);
    expect(discoverBloodTrail(order).solvedContradictions).toEqual(['fresh-blood-trap']);

    const hat = discoverDocument(empty, 'ITEM-HARDHAT');
    expect(playWang(hat).solvedContradictions).toEqual(['monthly-bait']);
    expect(discoverDocument(playWang(empty), 'ITEM-HARDHAT').solvedContradictions).toEqual(['monthly-bait']);
    const stash = tryOpenSecretStash(discoverDocument(empty, 'DOC-SCRATCH'));
    const photo = discoverDocument(tryUnlockArchiveCabinet(stash, '0419'), 'DOC-PHOTO');
    expect(photo.solvedContradictions).toEqual([]);
    for (const inspect of [inspectDocumentBack, uvScanDocument]) {
      const seen = inspect(photo, 'DOC-PHOTO');
      expect(seen.solvedContradictions).toEqual(['shen-blood-hands']);
      expect(tryLinkContradiction(seen, 'DOC-LEDGER', 'CLUE-PHOTO-REFLECTION')).toBe(seen);
    }
    expect([...gatherCase().solvedContradictions].sort()).toEqual(CONTRADICTIONS.map(c => c.id).sort());
  });
});

describe('generator and scripted cues', () => {
  it('counts all sixteen switch configurations and never overloads on two', () => {
    for (let mask = 0; mask < 16; mask++) {
      let s = createInitialGameState();
      let count = 0;
      POWER_ZONE_LIST.forEach((zone, index) => {
        const on = Boolean(mask & (1 << index));
        if (s.zones[zone.id] !== on) s = togglePowerZone(s, zone.id);
        expect(isZonePowered(s, zone.id)).toBe(on);
        if (on) count++;
      });
      expect(getActiveZoneCount(s.zones)).toBe(count);
      expect(isPowerOverloaded(s.zones)).toBe(count > 2);
    }
  });

  it('trips once after five continuous seconds, adds 25 dread, and leaves the corridor switch as set', () => {
    for (const corridorOn of [true, false]) {
      let s = togglePowerZone(togglePowerZone(createInitialGameState(), 'ZONE_DORM_ARC'), 'ZONE_ISO');
      if (!corridorOn) s = togglePowerZone(togglePowerZone(s, 'ZONE_CORRIDOR'), 'ZONE_EXIT_VALVE');
      const before = stepHorrorDirector(s, input('PWR-03'), 4.999);
      expect(before.events).toEqual([]);
      expect(before.state.horror.overloadTimerSec).toBeCloseTo(4.999);
      const off = togglePowerZone(before.state, 'ZONE_ISO');
      expect(off.horror.overloadTimerSec).toBe(0);
      const retried = stepHorrorDirector(togglePowerZone(off, 'ZONE_ISO'), input('PWR-03'), 0.001);
      expect(retried.state.horror.overloadTimerSec).toBeCloseTo(0.001);
      const baseline = stepHorrorDirector(off, input('PWR-03'), 0.001).state;
      const trip = stepHorrorDirector(before.state, input('PWR-03'), 0.001);
      expect(trip.events.map(e => [e.type, e.timestampMs])).toEqual([['blackout_start', 5000]]);
      expect(trip.state.zones).toEqual({ ZONE_CORRIDOR: corridorOn, ZONE_DORM_ARC: false, ZONE_ISO: false, ZONE_EXIT_VALVE: false });
      expect(trip.state.horror.dread - baseline.horror.dread).toBeCloseTo(25);
      expect(trip.state.horror.overloadTimerSec).toBe(0);
      expect(trip.state.horror.stalker.active).toBe(false);
      expect(stepHorrorDirector(trip.state, input('PWR-03'), 6).events.some(e => e.type === 'blackout_start')).toBe(false);
    }
  });

  it('counts continuously when four live switches become three, including at small frame intervals', () => {
    let s = createInitialGameState();
    for (const zone of POWER_ZONE_LIST.filter(zone => !zone.defaultOn)) s = togglePowerZone(s, zone.id);
    s = stepHorrorDirector(s, input('PWR-03'), 4).state;
    s = togglePowerZone(s, 'ZONE_EXIT_VALVE');
    const events: HorrorEvent[] = [];
    for (let i = 0; i < 60; i++) {
      const tick = stepHorrorDirector(s, input('PWR-03'), 1 / 60);
      s = tick.state; events.push(...tick.events);
    }
    expect(events.filter(e => e.type === 'blackout_start').map(e => e.timestampMs)).toEqual([5000]);
  });

  it('puts the face at the glass on the slam and sweeps the far corridor once on entry', () => {
    const arrival = stepHorrorDirector(createInitialGameState(), input('COR-02'), 0.1);
    expect(arrival.events.map(e => e.type)).toEqual(['exit_slam', 'glass_figure_loom', 'distant_lantern_pass', 'pipe_triple_knock', 'slot_note_slide']);
    expect(arrival.events.find(e => e.type === 'distant_lantern_pass')?.position).toEqual([16.8, 1.4, 0]);
    expect(arrival.state.horror).toMatchObject({ windowFigureAlpha: 1, windowFigureClose: true, corridorFlashDone: true, corridorLanternSec: 2.8 });
    expect(arrival.state.activeDialogueId).toBe('ACT1_CHEN_INTRO');
    const afterPa = reply(reply(arrival.state, 'silence'), 'end');
    const note = stepHorrorDirector(afterPa, input('COR-02'), 0.1);
    expect(note.events).toEqual([]);
    expect(note.state.activeDialogueId).toBe('ACT1_SHEN_SLOT');
    const act2 = reply(note.state, 'take_note');
    expect(act2.act).toBe(2);
    const revisit = stepHorrorDirector(walk(act2, 'CR-01'), input('COR-02'), 0.1);
    expect(revisit.events).toEqual([]);
    expect(revisit.state.activeDialogueId).toBeNull();
    expect(stepHorrorDirector(revisit.state, input('COR-02'), 3).state.horror.corridorLanternSec).toBe(0);
    const order = discoverDocument(createInitialGameState(), 'DOC-ORDER');
    const atDesk = stepHorrorDirector(order, input('CR-01'), 0.1);
    expect(atDesk.events.map(e => e.type)).toEqual(['exit_slam', 'glass_figure_loom']);
    expect(atDesk.state.horror.corridorFlashDone).toBe(false);
    expect(stepHorrorDirector(atDesk.state, input('COR-02'), 0.1).events.map(e => e.type)).toContain('distant_lantern_pass');
    const lateOrder = discoverDocument(stepHorrorDirector(createInitialGameState(), input('CR-01'), 2.95).state, 'DOC-ORDER');
    const overlap = stepHorrorDirector(lateOrder, input('CR-01', { lookingAtObservationGlass: true }), 0.05);
    expect(overlap.events.filter(e => e.type === 'glass_figure_loom')).toHaveLength(1);
    expect(overlap.events.some(e => e.type === 'exit_slam')).toBe(true);
  });

  it.each([
    ['ITEM-ZHOU-REMAINS', 'PWR-03', 'pumpScareDone', 'pumpBlackoutSec', 2.6, 22, 'pump_bulb_pop', 'intercom_cough'],
    ['ITEM-HARDHAT', 'DOR-04', 'dormScareDone', 'dormRattleSec', 2.4, 18, 'dorm_door_rattle', 'stalker_footsteps'],
  ] as const)('arms %s on pickup and plays the two spatial sounds once', (id, room, done, timer, seconds, dread, cue, follow) => {
    const before = walk(openActTwo(), room);
    const armed = discoverDocument(freeze(before), id);
    expect(armed.horror[done]).toBe(true);
    expect(armed.horror[timer]).toBe(seconds);
    expect(armed.horror.dread).toBeCloseTo(before.horror.dread + dread);
    const tense = { ...before, horror: { ...before.horror, dread: 96, peakDread: 98 } };
    expect(discoverDocument(tense, id).horror).toMatchObject({ dread: 100, peakDread: 100 });
    const motion = input(room, { playerForward: [1, 0, 0] });
    const first = stepHorrorDirector(armed, motion, 0.1);
    expect(first.events.map(e => [e.type, e.roomId])).toEqual([[cue, room], [follow, room]]);
    for (const event of first.events) {
      const [x, , z] = event.position!;
      if (room === 'PWR-03') {
        expect(x).toBeLessThan(positions[room][0]);
        expect(x).toBeGreaterThan(positions[room][0] - 1.5);
        expect(z).toBe(positions[room][2]);
      } else {
        expect(x).toBe(14);
        expect(z).toBeGreaterThan(1.8); expect(z).toBeLessThan(2.2);
      }
    }
    expect(first.state.horror[timer]).toBeCloseTo(seconds - 0.1);
    expect(discoverDocument(first.state, id)).toBe(first.state);
    const last = stepHorrorDirector(first.state, motion, seconds - 0.1);
    expect(last.events).toEqual([]);
    expect(last.state.horror[timer]).toBe(0);
    expect(last.state.horror[done]).toBe(true);
    expect(last.state.zones).toEqual(before.zones);
  });

  it('locates the human figure, monitor flicker, smoker and knocking in the station', () => {
    let s = createInitialGameState();
    const events: HorrorEvent[] = [];
    let maxAlpha = 0, maxGlitch = 0;
    for (let sec = 0; sec < 26; sec++) {
      const tick = stepHorrorDirector(s, input('CR-01', { lookingAtObservationGlass: true }), 1);
      s = tick.state; events.push(...tick.events);
      maxAlpha = Math.max(maxAlpha, s.horror.windowFigureAlpha); maxGlitch = Math.max(maxGlitch, s.horror.cmosGlitch);
    }
    expect(events.map(e => [e.type, e.roomId])).toEqual([
      ['glass_figure_loom', 'ISO-06'], ['cctv_figure_flash', 'CR-01'], ['intercom_cough', 'CR-01'], ['pipe_triple_knock', 'DUCT-07'],
    ]);
    expect(maxAlpha).toBe(1); expect(maxGlitch).toBeGreaterThan(0);
    expect(s.horror.windowFigureClose).toBe(false);
    expect(s.horror.heartbeatIntensity).toBeGreaterThan(0);
  });
});

describe('the intercom and wall handset', () => {
  it('preserves the three pump reactions, named proof gate and immediate blackout', () => {
    const pump = findRemains(openActTwo());
    expect(pump.activeDialogueId).toBe('ACT2_CHEN_PUMP_CALL');
    for (const [id, delta, next, angry] of [
      ['play_dumb', 10, 'ACT2_CHEN_RELIEVED', false], ['test_asthma', -15, 'ACT2_CHEN_EXCUSE', false],
      ['accuse', -40, 'ACT2_CHEN_THREAT', true],
    ] as const) {
      const r = chooseDialogueOption(pump, id);
      expect(r.state.chenTrust).toBe(pump.chenTrust + delta);
      expect(r.state.activeDialogueId).toBe(next);
      expect(r.angerBurst).toBe(angry); expect(r.triggeredBlackout).toBe(false);
    }
    const accusation = reply(pump, 'accuse');
    expect(chooseDialogueOption(accusation, 'show_hand').state).toBe(accusation);
    expect(startDialogue(pump, 'ACT3_CHEN_UNMASKED')).toBe(pump);
    const chartOnly = findMedicalProof(openActTwo());
    expect(startDialogue(chartOnly, 'ACT3_CHEN_UNMASKED')).toBe(chartOnly);
    const withProof = findMedicalProof(accusation);
    const cut = chooseDialogueOption(withProof, 'show_hand');
    expect(cut.angerBurst && cut.triggeredBlackout).toBe(true);
    expect(cut.state.activeDialogueId).toBe('ACT3_CHEN_UNMASKED');
    expect(cut.state.horror.blackoutRemainingSec).toBe(28);
    expect(getActiveZoneCount(cut.state.zones)).toBe(0);
    expect(chooseDialogueOption(cut.state, 'show_hand').state).toBe(cut.state);
    expect(triggerAct3Blackout(cut.state)).toBe(cut.state);
    expect(startDialogue(withProof, 'ACT3_CHEN_UNMASKED')).toEqual(cut.state);
  });

  it('offers the photograph OR the ledger at the handset and unlocks the final accusations as proof arrives', () => {
    const plain = walk(openActFour(), 'DUCT-07');
    expect(plain.activeDialogueId).toBe('ACT3_SHEN_HANDSET');
    expect(getAvailableDialogueChoices(plain).map(c => c.id)).toEqual(['trust', 'ask_2001']);
    const photo = inspectDocumentBack(discoverDocument(tryUnlockArchiveCabinet(plain, '0419'), 'DOC-PHOTO'), 'DOC-PHOTO');
    const ledger = tryOpenSecretStash(discoverDocument(plain, 'DOC-SCRATCH'));
    for (const s of [photo, ledger]) {
      const r = chooseDialogueOption(s, 'confront');
      expect(r.angerBurst).toBe(true);
      expect(r.state.shenTrust).toBe(s.shenTrust - 30);
      expect(r.state.activeDialogueId).toBe('ACT3_SHEN_ICE');
    }
    const final = startDialogue(plain, 'ACT4_FINAL_STANDOFF_CHEN');
    expect(getAvailableDialogueChoices(final).map(c => c.id)).toEqual(['terms', 'third_name']);
    const shen = startDialogue(photo, 'ACT4_FINAL_STANDOFF_SHEN');
    expect(chooseDialogueOption(shen, 'paid_guard').state).toBe(shen);
    const all = gatherCase();
    expect(getAvailableDialogueChoices(startDialogue(all, 'ACT4_FINAL_STANDOFF_CHEN')).map(c => c.id))
      .toEqual(['terms', 'dead_zhou', 'left_hand', 'monthly', 'third_name']);
    expect(getAvailableDialogueChoices(startDialogue(all, 'ACT4_FINAL_STANDOFF_SHEN')).map(c => c.id))
      .toEqual(['promise', 'purge', 'paid_guard']);
  });

  it('visits every written node and executes every individual choice from a legitimate scene', () => {
    const visited = new Set<string>(), taken = new Set<string>();
    function explore(s: GameState) {
      if (!s.activeDialogueId || visited.has(s.activeDialogueId)) return;
      const id = s.activeDialogueId;
      visited.add(id);
      expect(s.seenDialogues).toContain(id);
      for (const choice of getAvailableDialogueChoices(s)) {
        taken.add(id + '/' + choice.id);
        const r = chooseDialogueOption(s, choice.id);
        expect(r.state.activeDialogueId).toBe(choice.nextNodeId ?? null);
        expect(r.state.chenTrust).toBe(Math.min(100, Math.max(-100, s.chenTrust + (choice.chenTrustDelta ?? 0))));
        expect(r.state.shenTrust).toBe(Math.min(100, Math.max(-100, s.shenTrust + (choice.shenTrustDelta ?? 0))));
        expect(r.angerBurst).toBe(choice.angerBurst ?? false);
        if (choice.unlocksEvidence) expect(r.state.discoveredEvidence).toContain(choice.unlocksEvidence);
        explore(r.state);
      }
    }
    const all = gatherCase();
    for (const root of [hearIntro(), hearShen(), findMedicalProof(findRemains(openActTwo())), all,
      startDialogue(all, 'ACT4_FINAL_STANDOFF_CHEN'), startDialogue(all, 'ACT4_FINAL_STANDOFF_SHEN'),
      ...(['SEAL_CHEN', 'SEAL_SHEN', 'SEAL_BOTH'] as const).map(c => chooseBulkheadSeal(all, c))]) explore(root);
    expect([...visited].sort()).toEqual(Object.keys(DIALOGUES).sort());
    expect([...taken].sort()).toEqual(Object.values(DIALOGUES).flatMap(node => node.choices.map(c => node.id + '/' + c.id)).sort());
  });

  it('rejects unknown choices, respects act gates and clamps trust on repeated calls', () => {
    const initial = createInitialGameState();
    expect(chooseDialogueOption(initial, 'accuse')).toEqual({ state: initial, triggeredBlackout: false, angerBurst: false });
    for (const id of ['missing', '__proto__', 'ACT4_FINAL_STANDOFF_CHEN', 'ACT3_SHEN_HANDSET']) expect(startDialogue(initial, id)).toBe(initial);
    const cut = playWang(openActTwo());
    expect(startDialogue(cut, 'ACT3_SHEN_HANDSET')).toBe(cut);
    const pump = findRemains(openActTwo());
    let s = pump;
    for (let i = 0; i < 15; i++) s = reply(startDialogue(s, 'ACT2_CHEN_PUMP_CALL'), 'play_dumb');
    expect(s.chenTrust).toBe(100);
    for (let i = 0; i < 8; i++) s = reply(startDialogue(s, 'ACT2_CHEN_PUMP_CALL'), 'accuse');
    expect(s.chenTrust).toBe(-100);
    expect(new Set(s.seenDialogues).size).toBe(s.seenDialogues.length);
  });
});

describe('the living patrol', () => {
  const concealed = { isCrouching: true, inHidingSpot: true } as const;
  it.each(['ARC-05', 'DOR-04', 'PWR-03', 'CR-01', 'COR-02'] as const)('allows a clean 28-second escape behind cover in %s', room => {
    const start = playWang(openActTwo());
    expect(togglePowerZone(start, 'ZONE_CORRIDOR')).toBe(start);
    const sample = input(room, concealed);
    const first = stepHorrorDirector(start, sample, 27.99);
    expect(first.state.horror.blackoutActive).toBe(true);
    expect(first.state.horror.blackoutRemainingSec).toBeCloseTo(0.01);
    expect(first.state.horror.stalker.detection).toBe(0);
    expect(first.state.act).toBe(3);
    const last = stepHorrorDirector(first.state, sample, 0.01);
    expect(last.events.map(e => e.type)).toContain('blackout_end');
    expect(last.state.act).toBe(4);
    expect(last.state.horror.act3Survived).toBe(true);
    expect(last.state.horror.injuries).toBe(0);
    expect(last.state.horror.stalker.active).toBe(false);
    expect(last.state.zones).toEqual(createInitialGameState().zones);
    for (const type of ['door_pounding', 'crowbar_scrape', 'glass_figure_loom', 'stalker_footsteps']) expect(first.events.some(e => e.type === type)).toBe(true);
    expect(first.events.filter(e => e.type === 'blackout_start')).toHaveLength(1);
    expect(triggerAct3Blackout(last.state)).toBe(last.state);
  });

  it('moves a sweeping lamp west and east and emits spatial footsteps with independent positions', () => {
    let s = triggerAct3Blackout(createInitialGameState());
    const turns = new Set<number>(), xs: number[] = [];
    const footsteps: HorrorEvent[] = [];
    for (let i = 0; i < 200; i++) {
      const tick = stepHorrorDirector(s, input('ARC-05', concealed), 0.1);
      s = tick.state;
      const [x, y, z] = s.horror.stalker.position;
      expect(x).toBeGreaterThanOrEqual(5.8); expect(x).toBeLessThanOrEqual(17.5); expect([y, z]).toEqual([0, 0]);
      xs.push(x); turns.add(Math.round(s.horror.stalker.yaw * 10));
      footsteps.push(...tick.events.filter(e => e.type === 'stalker_footsteps'));
    }
    expect(Math.max(...xs)).toBeGreaterThan(17.3); expect(Math.min(...xs)).toBeLessThan(6.1);
    expect(turns.size).toBeGreaterThan(10);
    expect(new Set(footsteps.map(e => e.position?.[0])).size).toBeGreaterThan(3);
    expect(new Set(footsteps.map(e => e.id)).size).toBe(footsteps.length);
  });

  it('starts an 18-second lit patrol at 24 seconds, stops at doorways, then returns after 26 seconds', () => {
    const start = togglePowerZone(openActFour(), 'ZONE_DORM_ARC');
    const cover = input('DOR-04', { inHidingSpot: true });
    expect(start.horror.stalker.nextWaveSec).toBe(24);
    const quiet = stepHorrorDirector(start, cover, 23.99).state;
    expect(quiet.horror.stalker.active).toBe(false);
    expect(quiet.horror.stalker.nextWaveSec).toBeCloseTo(0.01);
    const arrival = stepHorrorDirector(quiet, cover, 0.01);
    expect(arrival.state.horror).toMatchObject({ blackoutActive: false, blackoutRemainingSec: 18, stalker: { active: true, phase: 'patrolling' } });
    expect(arrival.events.map(e => e.type)).toContain('crowbar_scrape');
    let s = arrival.state;
    const peeks = new Set<RoomId>(), steps = new Set<number>(), peeksAtRest = new Set<RoomId>();
    const events: HorrorEvent[] = [];
    for (let i = 0; i < 144; i++) {
      const prev = s.horror.stalker;
      const tick = stepHorrorDirector(s, cover, 0.125);
      s = tick.state;
      const chen = s.horror.stalker;
      if (chen.peekingRoom) {
        peeks.add(chen.peekingRoom);
        if (chen.peekingRoom === prev.peekingRoom && chen.position[0] === prev.position[0]) peeksAtRest.add(chen.peekingRoom);
        expect(Math.cos(chen.yaw) * (chen.peekingRoom === 'DOR-04' || chen.peekingRoom === 'PWR-03' ? 1 : -1)).toBeGreaterThan(0.9);
      }
      events.push(...tick.events);
      for (const e of tick.events) if (e.type === 'stalker_footsteps') steps.add(e.position![0]);
      expect(s.horror.blackoutActive).toBe(false);
      expect(s.zones).toEqual(start.zones);
    }
    expect(peeks).toEqual(new Set(['ARC-05', 'DOR-04', 'DUCT-07', 'PWR-03']));
    expect(peeksAtRest).toEqual(peeks);
    expect(steps.size).toBeGreaterThan(2);
    expect(events.filter(e => e.type === 'crowbar_scrape').length).toBeGreaterThanOrEqual(peeks.size);
    expect(events.some(e => e.type === 'blackout_start' || e.type === 'blackout_end')).toBe(false);
    expect(s.horror).toMatchObject({ injuries: 0, blackoutRemainingSec: 0, stalker: { active: false, peekingRoom: null, nextWaveSec: 26 } });
    const sprint = input('ARC-05', { isMoving: true, isSprinting: true });
    expect(stepHorrorDirector(s, sprint, 12.99).state.horror.stalker.nextWaveSec).toBeCloseTo(0.02);
    expect(stepHorrorDirector(s, sprint, 13).state.horror.blackoutRemainingSec).toBe(18);
    const multiple = stepHorrorDirector(start, cover, 24 + 18 + 26 + 3).state;
    expect(multiple.horror.blackoutRemainingSec).toBeCloseTo(15);
    expect(multiple.horror.stalker.peekingRoom).toBe('ARC-05');
  });

  it('lets a dark hiding spot break sight unless Chen was already hunting within 4.2 metres', () => {
    const start = stepHorrorDirector(openActFour(), input('ARC-05'), 24).state;
    const hidden = input('COR-02', { playerPos: [7.8, 1.65, 0.1], isMoving: true, isSprinting: true, inHidingSpot: true });
    const swept = stepHorrorDirector(start, hidden, 18);
    expect(swept.state.horror).toMatchObject({ injuries: 0, stalker: { active: false, detection: 0 } });
    expect(swept.events.some(e => e.type === 'stalker_grab_hit')).toBe(false);
    const lit = stepHorrorDirector(start, input('COR-02', { playerPos: [15, 1.65, 0], flashlightMode: 'white' }), 1.25).state;
    expect(lit.horror.stalker.phase).toBe('hunting');
    const x = lit.horror.stalker.position[0];
    const hideAt = (distance: number) => input('COR-02', { playerPos: [x + distance, 1.65, 0], ...concealed });
    expect(stepHorrorDirector(lit, hideAt(4.21), 0.1).state.horror.stalker.phase).toBe('patrolling');
    expect(stepHorrorDirector(lit, hideAt(4.19), 1.4).state.horror.injuries).toBe(1);
    const runner = stepHorrorDirector(start, input('COR-02', { isMoving: true, isSprinting: true }), 1.2);
    expect(runner.state.horror.stalker.phase).toBe('hunting');
  });

  it('runs the generator trip independently while Chen patrols under power', () => {
    let s = stepHorrorDirector(openActFour(), input('ARC-05'), 24).state;
    s = togglePowerZone(togglePowerZone(s, 'ZONE_DORM_ARC'), 'ZONE_ISO');
    const trip = stepHorrorDirector(s, input('ARC-05', concealed), 5);
    expect(trip.events.filter(e => e.type === 'blackout_start').map(e => e.roomId)).toEqual(['PWR-03']);
    expect(trip.state.horror).toMatchObject({ blackoutActive: false, blackoutRemainingSec: 13, stalker: { active: true } });
    const retreat = stepHorrorDirector(trip.state, input('ARC-05', concealed), 13).state;
    expect(retreat.zones).toEqual(trip.state.zones);
    expect(retreat.horror.stalker.nextWaveSec).toBe(26);
  });

  it('follows a visible light through the dorm opening and loses it behind the adjacent wall', () => {
    const peek = stepHorrorDirector(openActFour(), input('DOR-04', { inHidingSpot: true }), 24 + 6.25).state;
    expect(peek.horror.stalker.peekingRoom).toBe('DOR-04');
    const creeping = input('DOR-04', { playerPos: [14, 1.65, 3.4], isCrouching: true, isMoving: true });
    expect(stepHorrorDirector(peek, creeping, 1.7).state.horror.stalker.phase).toBe('hunting');
    expect(stepHorrorDirector(peek, { ...creeping, inHidingSpot: true }, 1.7).state.horror.stalker.detection).toBe(0);
    const lit = input('DOR-04', { playerPos: [14, 1.65, 3.4], flashlightMode: 'white' });
    const acquired = stepHorrorDirector(peek, lit, 1.2).state;
    expect(acquired.horror.stalker.phase).toBe('hunting');
    expect(stepHorrorDirector(acquired, lit, 0.2).state.horror.stalker.phase).toBe('hunting');
    const wall = input('DOR-04', { playerPos: [16.8, 1.65, 3.4], flashlightMode: 'white' });
    expect(stepHorrorDirector(acquired, wall, 0.1).state.horror.stalker.phase).toBe('patrolling');
    memoryStorage();
    const caught = stepHorrorDirector(playWang(openActTwo()), lit, 150).state;
    expect(caught.act).toBe(4); expect(caught.ending).toBe('bad_killed_underground');
    expect(saveGameState(caught)).toBe(true);
  });

  it('acquires a runner in a doorway but cannot see through the adjacent wall or a dark crouched side room', () => {
    const cut = playWang(openActTwo());
    for (const [position, crouching, detection] of [
      [[7.8, 1.65, -2.6], false, true], [[10.8, 1.65, -2.6], false, false], [[7.8, 1.65, -2.6], true, false],
    ] as const) {
      const tick = stepHorrorDirector(cut, input('ARC-05', { playerPos: position, isSprinting: !crouching, isCrouching: crouching }), 1.15);
      expect(tick.state.horror.stalker.detection >= 55).toBe(detection);
      expect(tick.state.horror.stalker.phase === 'hunting').toBe(detection);
    }
    const distant = stepHorrorDirector(cut, input('COR-02', { playerPos: [18.5, 1.65, 0], flashlightMode: 'white' }), 1.2);
    expect(distant.state.horror.stalker.phase).toBe('hunting');
    expect(distant.state.horror.injuries).toBe(0);
    const standing = stepHorrorDirector(cut, input('COR-02'), 1.8);
    expect(standing.state.horror.stalker.phase).toBe('hunting');
  });

  it('makes the first grab survivable, kicks the player away and cannot deal a second hit during the stumble', () => {
    let s = playWang(openActTwo());
    const lamp = input('COR-02', { flashlightMode: 'white' });
    for (let n = 0; n < 120 && !s.horror.injuries; n++) s = stepHorrorDirector(s, lamp, 0.1).state;
    expect(s.horror.injuries).toBe(1);
    expect(s.playerPos).not.toEqual(lamp.playerPos);
    const stunned = stepHorrorDirector(s, lamp, 0.35).state;
    expect(stunned.playerPos).toEqual(s.playerPos); expect(stunned.horror.injuries).toBe(1);
    const escape = stepHorrorDirector(stunned, input('PWR-03', concealed), 28);
    expect(escape.state.act).toBe(4);
    expect(escape.state.horror.injuries).toBe(1);
    expect(escape.state.ending).toBe('none');
  });
});

function confrontWithChart(): GameState {
  const pump = findMedicalProof(findRemains(openActTwo()));
  return reply(reply(pump, 'accuse'), 'show_hand');
}

describe('the two bulkheads and four complete endings', () => {
  it.each(['SEAL_CHEN', 'SEAL_SHEN', 'SEAL_BOTH'] as const)('sounds the alarm from the instant of %s across long frames and reloads', choice => {
    memoryStorage();
    const cover = input('ARC-05', { inHidingSpot: true });
    const patrol = stepHorrorDirector(gatherCase(), cover, 25).state;
    expect(patrol.horror.stalker.active).toBe(true);
    const sealed = chooseBulkheadSeal(patrol, choice);
    expect(sealed.horror).toMatchObject({ escapeAlarmActive: true, blackoutActive: false, stalker: { active: false } });
    const offset = Math.round(sealed.elapsedSec * 1000);
    const times = (events: HorrorEvent[], type: HorrorEvent['type']) => events.filter(e => e.type === type).map(e => e.timestampMs - offset);
    const long = stepHorrorDirector(sealed, cover, 22.1);
    expect(times(long.events, 'alarm_siren')).toEqual([4200, 8400, 12600, 16800, 21000]);
    expect(times(long.events, 'door_pounding')).toEqual([5500, 11000, 16500, 22000]);
    const before = stepHorrorDirector(sealed, cover, 4.19);
    expect(times(before.events, 'alarm_siren')).toEqual([]);
    expect(saveGameState(before.state)).toBe(true);
    const rest = stepHorrorDirector(loadGameState()!, cover, 22.1 - 4.19);
    expect(times(rest.events, 'alarm_siren')).toEqual(times(long.events, 'alarm_siren'));
    expect(times(rest.events, 'door_pounding')).toEqual(times(long.events, 'door_pounding'));
    expect(long.state.horror.stalker.active).toBe(choice === 'SEAL_BOTH');
  });

  it('gives nine seconds after sealing both, then pursues until the wheel turns or the second grab lands', () => {
    memoryStorage();
    const sealed = chooseBulkheadSeal(gatherCase(), 'SEAL_BOTH');
    expect(sealed.horror.stalker.nextWaveSec).toBe(9);
    const sprint = input('DUCT-07', { isMoving: true, isSprinting: true });
    const safe = stepHorrorDirector(sealed, sprint, 8.99).state;
    expect(safe.horror.stalker.active).toBe(false);
    const breach = stepHorrorDirector(safe, sprint, 0.01);
    expect(breach.state.horror.stalker).toMatchObject({ active: true, phase: 'patrolling', nextWaveSec: 0 });
    expect(breach.events.find(e => e.type === 'crowbar_scrape')?.roomId).toBe('COR-02');
    const lingering = stepHorrorDirector(breach.state, input('ARC-05', { inHidingSpot: true }), 33).state;
    expect(lingering.horror.stalker.active).toBe(true);
    expect(saveGameState(lingering)).toBe(true);
    const chase = stepHorrorDirector(loadGameState()!, input('COR-02', { playerPos: [18.5, 1.65, 0], flashlightMode: 'white' }), 1.25).state;
    expect(chase.horror.stalker.phase).toBe('hunting');
    const escaped = leave(chase);
    expect(escaped.ending).toBe('secret_seal_both');
    expect(escaped.horror.stalker.active).toBe(false);
    expect(saveGameState(escaped)).toBe(true);
    const caught = stepHorrorDirector(chase, input('COR-02', { flashlightMode: 'white' }), 25).state;
    expect(caught.act).toBe(4); expect(caught.ending).toBe('bad_killed_underground');
    expect(saveGameState(caught)).toBe(true); expect(loadGameState()).toEqual(caught);
  });

  it('accepts either Chen proof together with either Shen proof, and neither side alone', () => {
    const wheelOnly = hide(triggerAct3Blackout(createInitialGameState()));
    expect(chooseBulkheadSeal(wheelOnly, 'SEAL_BOTH')).toBe(wheelOnly);
    for (const chen of [hide(confrontWithChart()), openActFour()]) {
      expect(canSealBoth(chen)).toBe(false);
      expect(chooseBulkheadSeal(chen, 'SEAL_BOTH')).toBe(chen);
      for (const shen of [
        (s: GameState) => inspectDocumentBack(discoverDocument(tryUnlockArchiveCabinet(s, '0419'), 'DOC-PHOTO'), 'DOC-PHOTO'),
        (s: GameState) => tryOpenSecretStash(discoverDocument(s, 'DOC-SCRATCH')),
      ]) {
        const onlyShen = shen(wheelOnly);
        expect(chooseBulkheadSeal(onlyShen, 'SEAL_BOTH')).toBe(onlyShen);
        const both = shen(chen);
        expect(canSealBoth(both)).toBe(true);
        expect(chooseBulkheadSeal(both, 'SEAL_BOTH').bulkheadChoice).toBe('SEAL_BOTH');
      }
    }
    const early = openActTwo();
    expect(chooseBulkheadSeal(early, 'SEAL_SHEN')).toBe(early);
  });

  it('requires a mounted wheel, exit power and a committed seal independently, and the locks hold', () => {
    const s = openActFour();
    expect(mountExitWheel(s)).toBe(s);
    expect(chooseBulkheadSeal(s, 'none')).toBe(s);
    const sealed = chooseBulkheadSeal(s, 'SEAL_CHEN');
    expect(chooseBulkheadSeal(sealed, 'SEAL_SHEN')).toBe(sealed);
    expect(chooseBulkheadSeal(sealed, 'none')).toBe(sealed);
    const dark = mountExitWheel(getMainWheel(sealed));
    const noWheel = togglePowerZone(sealed, 'ZONE_EXIT_VALVE');
    const noSeal = togglePowerZone(mountExitWheel(getMainWheel(s)), 'ZONE_EXIT_VALVE');
    for (const blocked of [dark, noWheel, noSeal]) expect(attemptExitEscape(blocked)).toBe(blocked);
    const carried = collectKeyItem(noWheel, 'ITEM-WHEEL-MAIN');
    expect(attemptExitEscape(carried)).toBe(carried);
    expect(mountExitWheel(dark)).toBe(dark);
  });

  it('escapes into the dawn with Wang’s voice after proving Chen’s identity without his cassette', () => {
    const cut = confrontWithChart();
    expect(cut.act).toBe(3); expect(cut.decodedTapes).toEqual([]);
    let s = hide(cut);
    expect(s.act).toBe(4);
    s = walk(getMainWheel(s), 'DUCT-07');
    s = reply(reply(s, 'trust'), 'end');
    s = reply(reply(startDialogue(s, 'ACT4_FINAL_STANDOFF_SHEN'), 'promise'), 'end');
    s = chooseBulkheadSeal(s, 'SEAL_CHEN');
    expect(s.activeDialogueId).toBe('ACT4_SEALED_CHEN');
    expect(s.collectedTapes).toEqual([]);
    const escaped = leave(s);
    expect(escaped.ending).toBe('true_dawn_escape');
    expect(escaped.collectedTapes).toContain('TAPE-WANG');
    expect(escaped.decodedTapes).toEqual([]);
    expect(ENDING_SCENES.true_dawn_escape.lines.join('')).toMatch(/冷雨.*王磊.*沈岚/);
    expect(attemptExitEscape(escaped)).toBe(escaped);
  });

  it('frees Chen by sealing the woman and only discovers the betrayal inside the exit airlock', () => {
    let s = openActTwo();
    s = reply(reply(findRemains(s), 'test_asthma'), 'end');
    s = walk(getMainWheel(hide(playWang(s))), 'DUCT-07');
    s = reply(reply(startDialogue(s, 'ACT4_FINAL_STANDOFF_CHEN'), 'terms'), 'end');
    s = chooseBulkheadSeal(s, 'SEAL_SHEN');
    expect(s.activeDialogueId).toBe('ACT4_SEALED_SHEN');
    expect(s.ending).toBe('none');
    const trapped = leave(s);
    expect(trapped.ending).toBe('bad_freed_killer');
    expect(ENDING_SCENES.bad_freed_killer.lines.join('')).toMatch(/陈默.*镇静雾/);
    expect(togglePowerZone(trapped, 'ZONE_ISO')).toBe(trapped);
  });

  it('takes the ledger and backup wheel from Wang’s panel and carries both killers’ evidence out alone', () => {
    let s = gatherCase();
    expect(s.keyItems).toContain('ITEM-WHEEL-BACKUP');
    expect(s.keyItems).not.toContain('ITEM-WHEEL-MAIN');
    s = reply(reply(s, 'confront'), 'end');
    s = reply(reply(startDialogue(s, 'ACT4_FINAL_STANDOFF_CHEN'), 'monthly'), 'end');
    s = reply(reply(startDialogue(s, 'ACT4_FINAL_STANDOFF_SHEN'), 'paid_guard'), 'end');
    s = chooseBulkheadSeal(s, 'SEAL_BOTH');
    expect(s.activeDialogueId).toBe('ACT4_SEALED_BOTH');
    const escaped = leave(reply(s, 'end'));
    expect(escaped.ending).toBe('secret_seal_both');
    expect(escaped.solvedContradictions).toHaveLength(5);
    expect(escaped.discoveredEvidence).toContain('DOC-LEDGER');
    expect(ENDING_SCENES.secret_seal_both.lines.join('')).toMatch(/顾承安/);
    expect(chooseBulkheadSeal(escaped, 'SEAL_CHEN')).toBe(escaped);
  });

  it('catches the lit, standing player twice before the end of the patrol and stops the game on the second grab', () => {
    let s = reply(playWang(openActTwo()), 'hide');
    const lamp = input('COR-02', { flashlightMode: 'white' });
    const hits: HorrorEvent[] = [], injuries: number[] = [];
    let hunted = false;
    for (let frame = 0; frame < 28 * 30 && s.ending === 'none'; frame++) {
      const tick = stepHorrorDirector(s, lamp, 1 / 30);
      s = tick.state;
      hunted ||= s.horror.stalker.phase === 'hunting';
      for (const e of tick.events.filter(e => e.type === 'stalker_grab_hit')) { hits.push(e); injuries.push(s.horror.injuries); }
    }
    expect(hunted).toBe(true);
    expect(injuries).toEqual([1, 2]);
    expect(hits[1].timestampMs - hits[0].timestampMs).toBeGreaterThan(2000);
    expect(s.ending).toBe('bad_killed_underground');
    expect(s.act).toBe(3); expect(s.horror.act3Survived).toBe(false);
    expect(stepHorrorDirector(s, lamp, 66)).toEqual({ state: s, events: [] });
    expect(discoverDocument(s, 'DOC-MEDICAL')).toBe(s);
    expect(attemptExitEscape(s)).toBe(s);
  });
});

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  const store: Storage = {
    get length() { return data.size; },
    key: n => [...data.keys()][n] ?? null, clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); }, removeItem: key => { data.delete(key); },
  };
  vi.stubGlobal('localStorage', store);
  return store;
}
function replaceField(s: GameState, path: string, replacement: unknown): string {
  const draft = JSON.parse(JSON.stringify(s));
  const parts = path.split('.');
  let parent = draft;
  for (const part of parts.slice(0, -1)) parent = parent[part];
  parent[parts[parts.length - 1]] = replacement;
  return JSON.stringify(draft);
}
afterEach(() => vi.unstubAllGlobals());

describe('durable V2 saves', () => {
  it('remembers an ordinary flipped item and recovers prior evidence from a V2 slot without flip history', () => {
    const store=memoryStorage();
    let state=discoverDocument(createInitialGameState(),'ITEM-ZHOU-REMAINS');
    state=inspectDocumentBack(state,'ITEM-ZHOU-REMAINS');
    expect(saveGameState(state)).toBe(true);
    expect(loadGameState()!.viewedDocumentBacks).toEqual(['ITEM-ZHOU-REMAINS']);
    state=discoverDocument(tryUnlockArchiveCabinet(state,'0419'),'DOC-PHOTO');
    const legacy=JSON.parse(JSON.stringify(inspectDocumentBack(state,'DOC-PHOTO')));
    delete legacy.viewedDocumentBacks;
    store.setItem(SAVE_KEY,JSON.stringify(legacy));
    const restored=loadGameState()!;
    expect(restored.viewedDocumentBacks).toEqual([]);
    expect(isDocumentBackKnown(restored,'DOC-PHOTO')).toBe(true);
    expect(isDocumentBackKnown(restored,'ITEM-ZHOU-REMAINS')).toBe(false);
    expect(uvScanDocument(restored,'DOC-PHOTO','back')).toBe(restored);
  });
  it('loads original V2 slots, deduces existing proof, and starts the right remaining encounter', () => {
    const store = memoryStorage();
    const cover = input('DOR-04', { inHidingSpot: true });
    for (const choice of ['none', 'SEAL_BOTH'] as const) {
      const old = chooseBulkheadSeal(gatherCase(), choice);
      old.solvedContradictions = ['monthly-bait'];
      for (const key of ['pumpScareDone', 'dormScareDone', 'corridorFlashDone', 'pumpBlackoutSec', 'dormRattleSec', 'corridorLanternSec', 'escapeAlarmActive'] as const) {
        delete old.horror[key];
      }
      delete old.horror.stalker.nextWaveSec;
      delete old.horror.stalker.peekingRoom;
      old.horror.stalker.patrolTimerSec = 28;
      store.setItem(SAVE_KEY, JSON.stringify(old));
      const loaded = loadGameState()!;
      expect(loaded.solvedContradictions).toHaveLength(5);
      expect(loaded.horror).toMatchObject({
        pumpScareDone: true, dormScareDone: true, corridorFlashDone: true, pumpBlackoutSec: 0, dormRattleSec: 0,
        escapeAlarmActive: choice === 'SEAL_BOTH', stalker: { peekingRoom: null, nextWaveSec: choice === 'none' ? 24 : 9 },
      });
      const tick = stepHorrorDirector(loaded, cover, choice === 'none' ? 24 : 9);
      expect(tick.state.horror.stalker.active).toBe(true);
      expect(tick.events.some(e => e.type === 'pump_bulb_pop' || e.type === 'dorm_door_rattle')).toBe(false);
      expect(saveGameState(tick.state)).toBe(true);
    }
  });

  it('resumes armed room scares once, half-spent timers silently, and an in-progress doorway peek in place', () => {
    memoryStorage();
    const armed = discoverDocument(findRemains(openActTwo()), 'ITEM-HARDHAT');
    const dorm = input('DOR-04');
    expect(saveGameState(armed)).toBe(true);
    const tick = stepHorrorDirector(loadGameState()!, dorm, 0.4);
    expect(tick.events.map(e => e.type)).toEqual(['pump_bulb_pop', 'intercom_cough', 'dorm_door_rattle', 'stalker_footsteps']);
    expect(saveGameState(tick.state)).toBe(true);
    const after = stepHorrorDirector(loadGameState()!, dorm, 2.2);
    expect(after.events).toEqual([]);
    expect(after.state.horror).toMatchObject({ pumpBlackoutSec: 0, dormRattleSec: 0 });
    const peek = stepHorrorDirector(openActFour(), input('ARC-05', { inHidingSpot: true }), 26).state;
    expect(peek.horror.stalker.peekingRoom).toBe('ARC-05');
    expect(saveGameState(peek)).toBe(true);
    const resumed = loadGameState()!;
    expect(resumed).toEqual(peek);
    expect(stepHorrorDirector(resumed, dorm, 19)).toEqual(stepHorrorDirector(peek, dorm, 19));
  });

  it('round-trips all four acts, clues, margins, mid-sentence choices and the patrol clock', () => {
    const store = memoryStorage();
    expect(SAVE_KEY).toBe('station_sub07_v2_save'); expect(hasSavedGame()).toBe(false);
    const cut = playWang(openActTwo());
    const banging = stepHorrorDirector(cut, input('ARC-05', { isCrouching: true }), 7.25).state;
    expect(banging.horror.stalker.phase).toBe('banging_door');
    const liveHunt = stepHorrorDirector(cut, input('COR-02', { flashlightMode: 'white' }), 1.3).state;
    expect(liveHunt.horror.stalker.phase).toBe('hunting');
    const snapshots = [hearIntro(), findRemains(openActTwo()), cut, banging, liveHunt, gatherCase()];
    expect(new Set(snapshots.map(s => s.act))).toEqual(new Set([1, 2, 3, 4]));
    for (const s of snapshots) {
      const before = unlockNextHintTier({ ...s, notes: '顾的签名在背页。\n不要把门边三声敲击忘了。' }, 'two_workers');
      expect(saveGameState(before)).toBe(true);
      expect(hasSavedGame()).toBe(true);
      const loaded = loadGameState();
      expect(loaded).toEqual(before); expect(loaded).not.toBe(before);
      const motion = input('PWR-03', { isCrouching: true });
      expect(stepHorrorDirector(loaded!, motion, 9.36)).toEqual(stepHorrorDirector(before, motion, 9.36));
    }
    store.setItem('station_sub07_save_v1', 'separate slot');
    expect(clearGameState()).toBe(true);
    expect(loadGameState()).toBeNull();
    expect(store.getItem('station_sub07_save_v1')).toBe('separate slot');
  });

  it('restores just before the overload trip, during first-hit recovery, and after each ending', () => {
    memoryStorage();
    const switches = togglePowerZone(togglePowerZone(createInitialGameState(), 'ZONE_DORM_ARC'), 'ZONE_ISO');
    const almost = stepHorrorDirector(switches, input('PWR-03'), 4.999).state;
    expect(saveGameState(almost)).toBe(true);
    expect(stepHorrorDirector(loadGameState()!, input('PWR-03'), 0.001).events[0].type).toBe('blackout_start');
    const lamp = input('COR-02', { flashlightMode: 'white' });
    let injured = playWang(openActTwo());
    for (let step = 0; step < 280 && !injured.horror.injuries; step++) injured = stepHorrorDirector(injured, lamp, 0.1).state;
    expect(injured.horror.injuries).toBe(1);
    expect(saveGameState(injured)).toBe(true);
    const dead = stepHorrorDirector(loadGameState()!, lamp, 28).state;
    expect(dead).toEqual(stepHorrorDirector(injured, lamp, 28).state);
    const prepared = gatherCase();
    const choices: BulkheadChoice[] = ['SEAL_CHEN', 'SEAL_SHEN', 'SEAL_BOTH'];
    const endings = [dead, ...choices.map(c => leave(chooseBulkheadSeal(prepared, c)))];
    expect(new Set(endings.map(s => s.ending)).size).toBe(4);
    for (const ended of endings) { expect(saveGameState(ended)).toBe(true); expect(loadGameState()).toEqual(ended); }
  });

  it('rejects malformed JSON, non-records, incomplete schemas, forged clues and impossible nested state', () => {
    const store = memoryStorage();
    const normal = createInitialGameState();
    const badFields: [string, unknown][] = [
      ['version', 1], ['act', 5], ['started', 1], ['currentRoom', 'ARC-04'], ['playerPos', [0, 1]], ['playerPitch', null],
      ['zones.ZONE_ISO', 1], ['zones.extra', false], ['discoveredDocuments', ['DOC-ORDER', 'DOC-ORDER']],
      ['uvScannedDocuments', ['DOC-MEDICAL']], ['decodedTapes', ['TAPE-WANG']], ['discoveredEvidence', ['CLUE-PHOTO-REFLECTION']],
      ['solvedContradictions', ['monthly-bait']], ['solvedContradictions', ['invisible-ghost']], ['keyItems', ['ITEM-WHEEL-BACKUP']],
      ['activeDialogueId', 'ACT1_CHEN_INTRO'], ['seenDialogues', ['constructor']], ['hintLevelsUnlocked.lockdown', 4],
      ['hintLevelsUnlocked.forged', 1], ['chenTrust', -101], ['shenTrust', 101], ['battery', 120], ['notes', {}],
      ['horror.noiseDb', 19], ['horror.heartbeatIntensity', 1.01], ['horror.dread', 42], ['horror.injuries', 2],
      ['horror.blackoutRemainingSec', 29], ['horror.stalker.detection', -1], ['horror.stalker.phase', 'teleporting'],
      ['horror.stalker.position', [1, 2, null]], ['horror.overloadTimerSec', 5], ['horror.act3Survived', true],
      ['horror.pumpScareDone', 'yes'], ['horror.dormScareDone', 1], ['horror.corridorFlashDone', null],
      ['horror.pumpBlackoutSec', -1], ['horror.pumpBlackoutSec', 2.6], ['horror.dormRattleSec', 2.41], ['horror.corridorLanternSec', 2.81],
      ['horror.escapeAlarmActive', true], ['horror.stalker.nextWaveSec', 26.01], ['horror.stalker.nextWaveSec', -1],
      ['horror.stalker.peekingRoom', 'EXIT-00'], ['horror.stalker.peekingRoom', 'ARC-05'], ['horror.unknownTimer', 0],
      ['horror.bloodTrailDiscovered', true], ['wheelMountedOnExit', true], ['bulkheadChoice', 'SEAL_BOTH'], ['ending', 'secret_seal_both'],
    ];
    const broken = ['{', '{}', '[]', 'null', '"bad"', ...badFields.map(([path, v]) => replaceField(normal, path, v))];
    for (const raw of broken) {
      store.setItem(SAVE_KEY, raw);
      expect(loadGameState()).toBeNull();
      expect(store.getItem(SAVE_KEY)).toBeNull();
    }
    expect(saveGameState(normal)).toBe(true);
    expect(saveGameState({ ...normal, battery: Infinity })).toBe(false);
    expect(saveGameState({ ...normal, activeDialogueId: NaN } as unknown as GameState)).toBe(false);
    expect(saveGameState({ ...normal, activeDialogueId: undefined } as unknown as GameState)).toBe(false);
    expect(loadGameState()).toEqual(normal);
  });

  it('preserves the previous slot on a quota error and tolerates unavailable storage', () => {
    const store = memoryStorage(), old = hearIntro();
    expect(saveGameState(old)).toBe(true);
    store.setItem = () => { throw new Error('quota'); };
    expect(saveGameState(openActTwo())).toBe(false);
    expect(loadGameState()).toEqual(old);
    vi.stubGlobal('localStorage', undefined);
    expect(saveGameState(old)).toBe(false); expect(hasSavedGame()).toBe(false);
    expect(loadGameState()).toBeNull(); expect(clearGameState()).toBe(false);
  });
});

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function randomStream(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
describe('deterministic simulation', () => {
  it('owns every mutable initial field and treats invalid or zero time as no elapsed game time', () => {
    const old = freeze(createInitialGameState()), fresh = createInitialGameState();
    expect(fresh).toEqual(old);
    fresh.horror.stalker.position[0] = 15; fresh.zones.ZONE_ISO = true; fresh.seenDialogues.push('a');
    expect(old).toEqual(createInitialGameState());
    for (const dt of [0, -1, NaN, Infinity]) expect(stepHorrorDirector(old, input('COR-02'), dt)).toEqual({ state: old, events: [] });
    expect(stepHorrorDirector(old, input('COR-02', { playerPos: [NaN, 0, 0] }), 1).state).toBe(old);
    expect(advanceStoryAct(old)).toBe(old);
    expect(stepHorrorDirector(freeze(triggerAct3Blackout(old)), freeze(input('ARC-05')), 28).state.act).toBe(4);
  });

  it('replays 5,000 seeded steps with frozen inputs, intermittent save/reload, injuries, trips and safe retreats', () => {
    memoryStorage();
    const rng = randomStream(0x07041114), rooms = Object.keys(positions) as RoomId[];
    let uninterrupted = createInitialGameState(), resumed = createInitialGameState();
    let age = 0, episode = 0, comparisons = 0, loads = 0, escapes = 0, captures = 0, trips = 0;
    const acts = new Set<number>(), types = new Set<string>();
    for (let step = 0; step < 5000; step++) {
      if (age >= 178 || uninterrupted.ending !== 'none') {
        uninterrupted = createInitialGameState(); resumed = createInitialGameState(); age = 0; episode++;
      }
      const zone = POWER_ZONE_LIST[Math.floor(rng() * POWER_ZONE_LIST.length)].id;
      function action(s: GameState): GameState {
        if (age === 10) return discoverDocument(s, 'DOC-SLOT-NOTE');
        if (age === 16 || age === 17) return togglePowerZone(s, age === 16 ? 'ZONE_DORM_ARC' : 'ZONE_ISO');
        if (age === 48) {
          const powered = s.zones.ZONE_DORM_ARC ? s : togglePowerZone(s, 'ZONE_DORM_ARC');
          return applyTapeDecode(collectTape(powered, 'TAPE-WANG'), 'TAPE-WANG', slow);
        }
        if (age > 48 && age % 11 === 0) return togglePowerZone(s, zone);
        return s;
      }
      uninterrupted = action(freeze(uninterrupted)); resumed = action(resumed);
      let room = rooms[Math.floor(rng() * rooms.length)];
      const deliberateHunt = uninterrupted.horror.blackoutActive && episode % 4 === 0;
      if (deliberateHunt) room = 'COR-02';
      const lamp = ['white', 'uv', 'off'] as const;
      const [x, y, z] = positions[room];
      const motion = freeze(input(room, {
        playerPos: [x + rng() - 0.5, y, z + rng() - 0.5], playerForward: [Math.sin(age), 0, Math.cos(age)],
        isMoving: rng() < 0.65, isSprinting: rng() < 0.27, isCrouching: !deliberateHunt && rng() < 0.45,
        flashlightMode: deliberateHunt ? 'white' : lamp[Math.floor(rng() * 3)], lookingAtObservationGlass: rng() < 0.4,
        inHidingSpot: !deliberateHunt && rng() < 0.32,
      }));
      const dt = 0.04 + rng() * 0.64;
      const a = stepHorrorDirector(freeze(uninterrupted), motion, dt), b = stepHorrorDirector(resumed, motion, dt);
      expect(b).toEqual(a);
      uninterrupted = a.state; resumed = b.state;
      const h = a.state.horror;
      expect(h.peakDread).toBeGreaterThanOrEqual(h.dread);
      for (const value of [h.cmosGlitch, h.windowFigureAlpha, h.heartbeatIntensity, h.stalker.detection / 100, h.dread / 100]) {
        expect(value >= 0 && value <= 1).toBe(true);
      }
      if (h.blackoutActive) expect(getActiveZoneCount(a.state.zones)).toBe(0);
      acts.add(a.state.act);
      for (const e of a.events) {
        types.add(e.type);
        expect(Number.isSafeInteger(e.timestampMs) && e.timestampMs >= 0 && e.intensity >= 0 && e.intensity <= 1).toBe(true);
        if (e.type === 'blackout_end') escapes++;
        if (e.type === 'blackout_start' && e.roomId === 'PWR-03') trips++;
      }
      if (a.state.ending === 'bad_killed_underground') captures++;
      if (step % 59 === 0) {
        expect(saveGameState(resumed)).toBe(true);
        const saved = loadGameState(); expect(saved).toEqual(uninterrupted);
        resumed = saved!; loads++;
      }
      age++; comparisons++;
    }
    expect(comparisons).toBe(5000);
    expect(acts).toEqual(new Set([1, 2, 3, 4]));
    expect(loads).toBeGreaterThan(80);
    expect(Math.min(escapes, captures, trips)).toBeGreaterThan(0);
    expect(types).toContain('door_pounding'); expect(types).toContain('stalker_grab_hit');
  }, 15000);
});
