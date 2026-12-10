import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHARACTER_DOSSIERS, CONTRADICTIONS, DIALOGUES, DOCUMENTS, ENDING_SCENES, EVIDENCE_CATALOG, ORDER_BACK_READING_ID,
} from '../src/data/storyData';
import type { EvidenceId, GameState, RoomId } from '../src/types';
import { stepHorrorDirector, type HorrorDirectorInput } from '../src/systems/horrorDirector';
import { loadGameState, saveGameState } from '../src/systems/saveSystem';
import {
  applyTapeDecode, attemptExitEscape, chooseBulkheadSeal, chooseDialogueOption, collectKeyItem, collectTape, createInitialGameState,
  discoverDocument, getAvailableDialogueChoices, inspectDocumentBack, mountExitWheel, startDialogue, togglePowerZone, tryUnlockArchiveCabinet,
} from '../src/systems/storyEngine';
import {
  canTriggerShenPipeDistraction, getDynamicCharacterDossier, getEndingSceneForState, getReactiveRoomCallout,
  getShenPipeDistraction, getTrustGameplayModifiers, getTrustPatrolClockRate, getTrustProfile,
} from '../src/systems/trustEffects';

function game(changes: Partial<GameState> = {}): GameState {
  return { ...createInitialGameState(), ...changes };
}
function atNode(id: string, changes: Partial<GameState> = {}): GameState {
  return game({ act: DIALOGUES[id].act, activeDialogueId: id, seenDialogues: [id], ...changes });
}
function reply(s: GameState, id: string): GameState {
  const next = chooseDialogueOption(s, id).state;
  expect(next).not.toBe(s);
  return next;
}
function blackout(s = game()): GameState {
  const tape = collectTape(togglePowerZone(s, 'ZONE_DORM_ARC'), 'TAPE-WANG');
  return reply(applyTapeDecode(tape, 'TAPE-WANG', { speed: 'slow', reverse: false }), 'hide');
}
const hiding: HorrorDirectorInput = {
  roomId: 'DOR-04', playerPos: [16, 1.65, 7], playerForward: [0, 0, -1], flashlightMode: 'off',
  isSprinting: false, isMoving: false, isCrouching: true, inHidingSpot: true, lookingAtObservationGlass: false,
};
function stubSaveSlot() {
  const slot = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => slot.get(k) ?? null,
    setItem: (k: string, v: string) => slot.set(k, v),
    removeItem: (k: string) => slot.delete(k),
  });
}
afterEach(() => vi.unstubAllGlobals());

describe('the conversations available from the two radios and the levers', () => {
  it('connects every node to an entry point and a way out, with valid proof and unique local choice IDs', () => {
    const roots = ['ACT1_CHEN_INTRO', 'ACT1_SHEN_SLOT', 'ACT2_CHEN_PUMP_CALL', 'ACT3_CHEN_UNMASKED', 'ACT3_SHEN_HANDSET',
      'ACT4_FINAL_STANDOFF_CHEN', 'ACT4_FINAL_STANDOFF_SHEN', 'ACT4_SEALED_CHEN', 'ACT4_SEALED_SHEN', 'ACT4_SEALED_BOTH'];
    const exits = new Set<string>();
    const reachable = new Set<string>();
    const destinations = new Map<string, string[]>();
    for (const [id, node] of Object.entries(DIALOGUES)) {
      expect(node.id).toBe(id);
      expect(new Set(node.choices.map(c => c.id)).size).toBe(node.choices.length);
      const edges = node.autoAdvanceNextId ? [node.autoAdvanceNextId] : [];
      for (const c of node.choices) {
        if (c.nextNodeId) edges.push(c.nextNodeId);
        else exits.add(id);
        for (const proof of [c.requiresEvidence, c.unlocksEvidence, ...c.requiresAnyEvidence ?? []]) {
          if (proof) expect(Object.hasOwn(EVIDENCE_CATALOG, proof), id).toBe(true);
        }
        if (c.requiresContradiction) expect(CONTRADICTIONS.map(link => link.id), id).toContain(c.requiresContradiction);
        if (c.requiresSeenDialogue) expect(Object.hasOwn(DIALOGUES, c.requiresSeenDialogue), id).toBe(true);
        expect(c.minChenTrust ?? -100).toBeLessThanOrEqual(c.maxChenTrust ?? 100);
        expect(c.minShenTrust ?? -100).toBeLessThanOrEqual(c.maxShenTrust ?? 100);
      }
      for (const edge of edges) expect(Object.hasOwn(DIALOGUES, edge), id).toBe(true);
      destinations.set(id, edges);
    }
    function visit(id: string) {
      if (reachable.has(id)) return;
      reachable.add(id);
      for (const next of destinations.get(id)!) visit(next);
    }
    roots.forEach(visit);
    expect(reachable).toEqual(new Set(Object.keys(DIALOGUES)));
    // Work backwards from hang-ups. A reachable cycle with no exit would be left out.
    let previousSize: number;
    do {
      previousSize = exits.size;
      for (const [id, edges] of destinations) if (edges.some(next => exits.has(next))) exits.add(id);
    } while (exits.size > previousSize);
    expect(exits).toEqual(reachable);
    for (const id of reachable) for (const score of [-100, 0, 100]) {
      expect(getAvailableDialogueChoices(atNode(id, { chenTrust: score, shenTrust: -score })).length, id).toBeGreaterThan(0);
    }
  });

  it.each([
    ['ACT2_CHEN_PUMP_CALL', 'ask_ride', 'chenTrust', 4, 5, 'ACT2_CHEN_VAN'],
    ['ACT2_CHEN_THREAT', 'read_lunchbox', 'chenTrust', -19, -20, 'ACT2_CHEN_LUNCHBOX'],
    ['ACT3_SHEN_HELP', 'hear_him_stop', 'shenTrust', 5, 6, 'ACT3_SHEN_FOOTSTEPS'],
    ['ACT3_SHEN_ICE', 'mei_surname', 'shenTrust', -19, -20, 'ACT3_SHEN_REGISTER'],
  ] as const)('%s admits %s at the inclusive trust boundary only', (id, choice, field, outside, inside, target) => {
    const locked = atNode(id, { [field]: outside, discoveredEvidence: ['ITEM-ZHOU-REMAINS'] });
    expect(getAvailableDialogueChoices(locked).map(c => c.id)).not.toContain(choice);
    expect(chooseDialogueOption(locked, choice).state).toBe(locked);
    expect(reply({ ...locked, [field]: inside }, choice).activeDialogueId).toBe(target);
  });

  it('lets an inspected or spoken reading of the order unlock the same question and survive a V2 reload', () => {
    stubSaveSlot();
    const order = discoverDocument(game(), 'DOC-ORDER');
    const intro = reply(reply(startDialogue(order, 'ACT1_CHEN_INTRO'), 'cooperate'), 'end');
    const pump = discoverDocument(intro, 'ITEM-ZHOU-REMAINS');
    const van = reply(pump, 'ask_ride');
    expect(chooseDialogueOption(van, 'zhao_receipt').state).toBe(van);
    const flipped = inspectDocumentBack(van, 'DOC-ORDER');
    expect(flipped.activeDialogueId).toBe(van.activeDialogueId);
    expect(flipped.discoveredEvidence).toEqual(van.discoveredEvidence);
    expect(inspectDocumentBack(flipped, 'DOC-ORDER')).toBe(flipped);
    expect(saveGameState(flipped)).toBe(true);
    const afterLoad = loadGameState()!;
    expect(afterLoad.version).toBe(2);
    expect(reply(afterLoad, 'zhao_receipt').activeDialogueId).toBe('ACT2_CHEN_ZHAO');
    const reading = reply(reply(pump, 'play_dumb'), 'turn_order');
    expect(reading.activeDialogueId).toBe(ORDER_BACK_READING_ID);
    expect(DIALOGUES[ORDER_BACK_READING_ID].lines).toEqual(DOCUMENTS['DOC-ORDER'].backText);
    expect(reply(reply(reading, 'ask_ride'), 'zhao_receipt').activeDialogueId).toBe('ACT2_CHEN_ZHAO');
    const empty = atNode('ACT2_CHEN_RELIEVED');
    expect(inspectDocumentBack(empty, 'DOC-ORDER')).toBe(empty);
    expect(chooseDialogueOption(empty, 'turn_order').state).toBe(empty);
  });

  it.each([
    ['ACT2_CHEN_EXCUSE', 'medical_signature', 'DOC-MEDICAL', 'ACT2_CHEN_CHART'],
    ['ACT2_CHEN_CHART', 'pump_writing', 'DOC-PUMP-LOG', 'ACT2_CHEN_WRITING'],
    ['ACT3_SHEN_MEMORY', 'letter', 'DOC-LETTER', 'ACT3_SHEN_LENSES'],
    ['ACT3_SHEN_MEMORY', 'lin_glasses', 'CLUE-2001-TAPE', 'ACT3_SHEN_GLASSES'],
    ['ACT4_CHEN_BARGAIN', 'yellow_hat', 'ITEM-HARDHAT', 'ACT4_CHEN_HAT'],
    ['ACT4_CHEN_BARGAIN', 'meal_money', 'DOC-EXP-LOG', 'ACT4_CHEN_MEALS'],
    ['ACT4_CHEN_HAT', 'wang_tape', 'CLUE-WANG-TAPE', 'ACT4_CHEN_TAPE_END'],
    ['ACT4_SHEN_PROMISE', 'one_shoe', 'DOC-PHOTO', 'ACT4_SHEN_SHOE'],
    ['ACT4_SHEN_PROMISE', 'burn_photo', 'DOC-SCRATCH', 'ACT4_SHEN_ASH'],
    ['ACT4_SHEN_PROMISE', 'gu_promise', 'DOC-LEDGER', 'ACT4_SHEN_REMITTANCE'],
  ] as const)('%s opens %s on finding %s', (id, choice, evidence, target) => {
    const closed = atNode(id);
    expect(chooseDialogueOption(closed, choice).state).toBe(closed);
    expect(reply({ ...closed, discoveredEvidence: [evidence] }, choice).activeDialogueId).toBe(target);
  });

  it('lets Xu press each of the five deductions a second time', () => {
    const cases = [
      ['dead-zhou', 'dead_zhou', 'last_knock'], ['left-hand-smoker', 'left_hand', 'wrong_name'],
      ['monthly-bait', 'monthly', 'your_copy'], ['fresh-blood-trap', 'third_name', 'write_home'],
      ['shen-blood-hands', 'paid_guard', 'keep_receipts'],
    ];
    for (const [deduction, choice, followUp] of cases) {
      const s = atNode(deduction === 'shen-blood-hands' ? 'ACT4_FINAL_STANDOFF_SHEN' : 'ACT4_FINAL_STANDOFF_CHEN');
      expect(chooseDialogueOption(s, choice).state).toBe(s);
      const answer = reply({ ...s, solvedContradictions: [deduction] }, choice);
      expect(reply(reply(answer, followUp), 'end').activeDialogueId).toBeNull();
    }
  });
});

describe('what each person will do for the night worker', () => {
  it.each([
    [-100, 'guarded', 'hostile'], [-20, 'guarded', 'hostile'], [-19, 'wary', 'cautious'],
    [0, 'wary', 'cautious'], [7, 'wary', 'cautious'], [8, 'complacent', 'allied'], [100, 'complacent', 'allied'],
  ] as const)('classifies the two independent trust scores at %i', (score, chen, shen) => {
    const profile = getTrustProfile({ chenTrust: score, shenTrust: score });
    expect(profile).toMatchObject({ chenStance: chen, shenStance: shen });
    expect(getTrustProfile({ chenTrust: score, shenTrust: -100 }).shenStance).toBe('hostile');
    expect(getTrustProfile({ chenTrust: 100, shenTrust: score }).chenStance).toBe('complacent');
    for (const note of [profile.chenLabel, profile.shenLabel, profile.chenRemark, profile.shenRemark]) {
      expect(note).toMatch(/[\p{Script=Han}]/u);
      expect(note).not.toMatch(/好感|信任值|[+\d]/u);
    }
  });

  it('slows only pre-blackout ambient dread and only sharpens acquisition on an ordinary patrol', () => {
    const before = game({ act: 2, chenTrust: 8, shenTrust: -20 });
    expect(getTrustGameplayModifiers(before)).toEqual({
      ambientDreadMultiplier: 0.9, firstPatrolDelayBonusSec: 5, patrolCooldownBonusSec: 4,
      detectionMultiplier: 1, pipeDistractionEnabled: false,
    });
    const cut = blackout(before);
    expect(getTrustGameplayModifiers(cut).ambientDreadMultiplier).toBe(1);
    const guarded = { ...cut, chenTrust: -20, shenTrust: 8 };
    expect(getTrustGameplayModifiers(guarded)).toMatchObject({
      ambientDreadMultiplier: 1, detectionMultiplier: 1.12, patrolCooldownBonusSec: -3, pipeDistractionEnabled: true,
    });
    const hunting = { ...guarded.horror.stalker, phase: 'hunting' as const };
    expect(getTrustGameplayModifiers({ ...guarded, horror: { ...guarded.horror, stalker: hunting } }).detectionMultiplier).toBe(1);
    expect(getTrustGameplayModifiers({ ...guarded, bulkheadChoice: 'SEAL_BOTH' })).toEqual({
      ambientDreadMultiplier: 1, firstPatrolDelayBonusSec: 0, patrolCooldownBonusSec: 0,
      detectionMultiplier: 1, pipeDistractionEnabled: false,
    });
  });

  it('represents the longer quiet intervals in the original V2 countdown, including a partially spent save', () => {
    stubSaveSlot();
    const first = stepHorrorDirector(blackout(), hiding, 28).state;
    const recurring = stepHorrorDirector(first, hiding, 24 + 18).state;
    for (const [trust, firstWait, nextWait] of [[8, 29, 30], [7, 24, 26], [-20, 24, 23]]) {
      for (const [waiting, seconds] of [[first, firstWait], [recurring, nextWait]] as const) {
        const s = { ...waiting, chenTrust: trust };
        const initialTimer = s.horror.stalker.nextWaveSec!;
        expect(initialTimer / getTrustPatrolClockRate(s)).toBeCloseTo(seconds);
        const stalker = { ...s.horror.stalker, nextWaveSec: initialTimer / 2 };
        const halfway = { ...s, horror: { ...s.horror, stalker } };
        expect(saveGameState(halfway)).toBe(true);
        const loaded = loadGameState()!;
        expect(loaded.horror.stalker.nextWaveSec! / getTrustPatrolClockRate(loaded)).toBeCloseTo(seconds / 2);
      }
    }
    expect(getTrustPatrolClockRate({ ...first, chenTrust: 100, bulkheadChoice: 'SEAL_BOTH' })).toBe(1);
  });

  it('can earn the first knock before the blackout by answering at the welded door', () => {
    const slot = discoverDocument(game(), 'DOC-SLOT-NOTE');
    const answer = reply(slot, 'knock_back');
    expect(answer.shenTrust).toBe(6);
    const allied = reply(reply(answer, 'cover_slot'), 'end');
    const cut = blackout(allied);
    expect(cut.act).toBe(3);
    expect(getTrustProfile(cut).shenStance).toBe('allied');
    const close = { ...cut, playerPos: [...cut.horror.stalker.position] as GameState['playerPos'] };
    expect(canTriggerShenPipeDistraction(close)).toBe(true);
    expect(canTriggerShenPipeDistraction({ ...close, shenTrust: answer.shenTrust })).toBe(false);
  });

  it('carries the choice about 04号 from the handset to the pipes, dossier and the same dawn exit', () => {
    const intro = startDialogue(discoverDocument(game(), 'DOC-ORDER'), 'ACT1_CHEN_INTRO');
    const slot = discoverDocument(reply(reply(intro, 'cooperate'), 'end'), 'DOC-SLOT-NOTE');
    const ally = reply(reply(reply(slot, 'knock_back'), 'cover_slot'), 'end');
    const pump = discoverDocument(ally, 'ITEM-ZHOU-REMAINS');
    const cut = blackout(reply(reply(pump, 'play_dumb'), 'end'));
    const morning = stepHorrorDirector(cut, hiding, 28).state;
    const photo = discoverDocument(tryUnlockArchiveCabinet(morning, '0419'), 'DOC-PHOTO');
    const handset = startDialogue(inspectDocumentBack(photo, 'DOC-PHOTO'), 'ACT3_SHEN_HANDSET');
    for (const [choice, stance, willHelp, detail] of [['trust', 'allied', true, '铜扣'], ['confront', 'hostile', false, '账上']] as const) {
      const answer = reply(handset, choice);
      expect(getTrustProfile(answer)).toMatchObject({ chenStance: 'complacent', shenStance: stance });
      expect(getTrustGameplayModifiers(answer).pipeDistractionEnabled).toBe(willHelp);
      expect(getDynamicCharacterDossier(answer, 'SHEN').knownTraits).toBe(getTrustProfile(answer).shenRemark);
      const sealed = chooseBulkheadSeal(reply(answer, 'end'), 'SEAL_CHEN');
      const wheel = mountExitWheel(collectKeyItem(sealed, 'ITEM-WHEEL-MAIN'));
      const escaped = attemptExitEscape(togglePowerZone(wheel, 'ZONE_EXIT_VALVE'));
      expect(escaped.ending).toBe('true_dawn_escape');
      expect(getEndingSceneForState(escaped)?.coda).toContain(detail);
    }
  });

  it('knocks at 45 detection or within three metres, draws the lamp to the duct, and does not spend another knock in the same wave', () => {
    stubSaveSlot();
    const cut = blackout(game({ shenTrust: 8 }));
    const stalker = { ...cut.horror.stalker, position: [6, 0, 0] as GameState['playerPos'], detection: 44.9 };
    const far: GameState = { ...cut, playerPos: [9.01, 1.65, 0], horror: { ...cut.horror, stalker } };
    expect(canTriggerShenPipeDistraction(far)).toBe(false);
    expect(getShenPipeDistraction({ ...far, playerPos: [9, 1.65, 0] })?.targetRoomId).toBe('DUCT-07');
    const alert = { ...far, horror: { ...far.horror, stalker: { ...stalker, detection: 45 } } };
    const help = getShenPipeDistraction(alert)!;
    expect(help).toEqual({ waveStartMs: 0, targetRoomId: 'DUCT-07', targetPosition: [14, 0, -2.1], durationSec: 3, detectionAfter: 10 });
    expect(alert.horror.stalker.detection).toBe(45);
    const low = { ...far, playerPos: stalker.position, horror: { ...far.horror, stalker: { ...stalker, detection: 2 } } };
    expect(getShenPipeDistraction(low)?.detectionAfter).toBe(0);
    expect(saveGameState(alert)).toBe(true);
    const reloaded = loadGameState()!;
    expect(canTriggerShenPipeDistraction(reloaded, help.waveStartMs)).toBe(false);
    const later = stepHorrorDirector(reloaded, hiding, 0.37).state;
    expect(canTriggerShenPipeDistraction({ ...later, playerPos: later.horror.stalker.position }, help.waveStartMs)).toBe(false);
    const lit = stepHorrorDirector(later, hiding, (28 - 0.37) + 24).state;
    expect(lit.act).toBe(4);
    const nextHelp = getShenPipeDistraction({ ...lit, playerPos: lit.horror.stalker.position }, help.waveStartMs);
    expect(nextHelp?.waveStartMs).toBe(52000);
  });

  it('keeps the pipes quiet outside a live patrol, on retreat, after the ending, or with Shen sealed or hostile', () => {
    const cut = blackout(game({ shenTrust: 8 }));
    const near = { ...cut, playerPos: cut.horror.stalker.position };
    for (const changes of [{ shenTrust: -20 }, { shenTrust: 7 }, { act: 2 }, { bulkheadChoice: 'SEAL_SHEN' },
      { bulkheadChoice: 'SEAL_BOTH' }, { ending: 'bad_killed_underground' }] as const) {
      expect(getShenPipeDistraction({ ...near, ...changes })).toBeNull();
    }
    for (const changes of [{ active: false }, { phase: 'retreating' }] as const) {
      expect(canTriggerShenPipeDistraction({ ...near, horror: { ...near.horror, stalker: { ...near.horror.stalker, ...changes } } })).toBe(false);
    }
  });
});

describe('voices heard in passing', () => {
  it('uses one ID per occasion even when the speaker, evidence or stance changes', () => {
    const early = game({ act: 2 });
    const dorm = getReactiveRoomCallout(early, 'DOR-04')!;
    expect(dorm).toMatchObject({ speaker: 'CHEN', speakerLabel: '“周海”', channel: 'pa_intercom' });
    expect(dorm.text).toContain('五只碗');
    const guarded = { ...early, chenTrust: -20 };
    expect(getReactiveRoomCallout(guarded, 'DOR-04')?.text).not.toBe(dorm.text);
    expect(getReactiveRoomCallout(guarded, 'DOR-04', [dorm.id])).toBeNull();
    const deck = getReactiveRoomCallout(early, 'ARC-05')!;
    expect(new Set([-20, 0, 8].map(chenTrust => getReactiveRoomCallout({ ...early, chenTrust }, 'ARC-05')?.text)).size).toBe(3);
    const hat = discoverDocument(early, 'ITEM-HARDHAT');
    expect(getReactiveRoomCallout(hat, 'ARC-05')?.text).toContain('粉笔灰');
    expect(getReactiveRoomCallout(hat, 'ARC-05', [deck.id])).toBeNull();
    const tape = collectTape(togglePowerZone(hat, 'ZONE_DORM_ARC'), 'TAPE-2001');
    expect(getReactiveRoomCallout(tape, 'ARC-05', [deck.id])).toBeNull();
    const decoded = applyTapeDecode(tape, 'TAPE-2001', { speed: 'normal', reverse: true });
    const heard = [dorm.id, deck.id];
    const tapeLine = getReactiveRoomCallout(decoded, 'ARC-05', heard)!;
    expect(heard).toEqual([dorm.id, deck.id]);
    expect(getReactiveRoomCallout(decoded, 'ARC-05', [...heard, tapeLine.id])).toBeNull();
    const wheel = game({ act: 4, keyItems: ['ITEM-WHEEL-BACKUP'] });
    const chair = getReactiveRoomCallout(wheel, 'ISO-06')!, wheelLine = getReactiveRoomCallout(wheel, 'COR-02')!;
    expect(new Set([dorm.id, deck.id, tapeLine.id, chair.id, wheelLine.id]).size).toBe(5);
    for (const line of [dorm, deck, tapeLine, chair, wheelLine]) expect(line.text).toMatch(/^[^\r\n]{1,38}$/u);
    expect(decoded.activeDialogueId).toBeNull();
    expect(decoded.seenDialogues).toEqual([]);
  });

  it('allows the voice that can reach the isolation room and leaves a sealed conduit quiet', () => {
    const allied = game({ act: 4, shenTrust: 8 });
    const first = getReactiveRoomCallout(allied, 'ISO-06')!;
    expect(first).toMatchObject({ speaker: 'SHEN', channel: 'slot_whisper' });
    const ledger = { ...allied, discoveredEvidence: ['DOC-LEDGER'] as EvidenceId[] };
    expect(getReactiveRoomCallout(ledger, 'ISO-06')?.text).toContain('那本');
    const hostile = { ...ledger, shenTrust: -20 };
    expect(getReactiveRoomCallout(hostile, 'ISO-06')?.text).toContain('自己拿');
    expect(getReactiveRoomCallout({ ...hostile, chenTrust: -20 }, 'ISO-06')?.speakerLabel).toBe('陈默');
    expect(getReactiveRoomCallout({ ...allied, bulkheadChoice: 'SEAL_CHEN' }, 'ISO-06')?.speaker).toBe('SHEN');
    expect(getReactiveRoomCallout({ ...allied, bulkheadChoice: 'SEAL_SHEN' }, 'ISO-06')?.speaker).toBe('CHEN');
    expect(getReactiveRoomCallout({ ...allied, bulkheadChoice: 'SEAL_SHEN' }, 'ISO-06', [first.id])).toBeNull();
    expect(getReactiveRoomCallout({ ...allied, bulkheadChoice: 'SEAL_BOTH' }, 'ISO-06')).toBeNull();
    expect(getReactiveRoomCallout({ ...allied, act: 2 }, 'ISO-06')).toBeNull();
  });

  it('recognizes either loose wheel, and the PA cannot follow Xu from a live patrol or interrupt a conversation', () => {
    for (const wheel of ['ITEM-WHEEL-MAIN', 'ITEM-WHEEL-BACKUP'] as const) {
      const s = game({ act: 4, keyItems: [wheel] });
      const variants = [-20, 0, 8].map(chenTrust => getReactiveRoomCallout({ ...s, chenTrust }, 'COR-02')!);
      expect(new Set(variants.map(line => line.text)).size).toBe(3);
      expect(new Set(variants.map(line => line.id)).size).toBe(1);
      for (const changes of [{ wheelMountedOnExit: true }, { bulkheadChoice: 'SEAL_CHEN' },
        { bulkheadChoice: 'SEAL_SHEN' }, { bulkheadChoice: 'SEAL_BOTH' }, { activeDialogueId: 'ACT4_CHEN_BARGAIN' },
        { ending: 'true_dawn_escape' }] as const) {
        expect(getReactiveRoomCallout({ ...s, ...changes }, 'COR-02')).toBeNull();
      }
      const onFoot = { ...s.horror, stalker: { ...s.horror.stalker, active: true } };
      expect(getReactiveRoomCallout({ ...s, horror: onFoot }, 'COR-02')).toBeNull();
    }
    expect(getReactiveRoomCallout(game({ keyItems: ['ITEM-ARC-KEY'] }), 'COR-02')).toBeNull();
    const cut = blackout();
    for (const room of ['ARC-05', 'DOR-04', 'COR-02', 'ISO-06', 'CR-01', 'PWR-03', 'DUCT-07'] satisfies RoomId[]) {
      expect(getReactiveRoomCallout(cut, room)).toBeNull();
    }
    for (const room of ['ARC-05', 'DOR-04'] as const) expect(getReactiveRoomCallout(game({ act: 4 }), room)).toBeNull();
  });
});

describe('what gets written down after the shift', () => {
  it('keeps the original scenes and returns a complete readable ending with its coda exactly once', () => {
    expect(getEndingSceneForState(game())).toBeNull();
    const original = structuredClone(ENDING_SCENES);
    for (const ending of Object.keys(ENDING_SCENES) as (keyof typeof ENDING_SCENES)[]) {
      const s = game({ act: 4, ending });
      const scene = getEndingSceneForState(s)!;
      expect(scene.title).toBe(original[ending].title);
      expect(scene.lines.length).toBeGreaterThanOrEqual(3);
      expect(scene.lines.at(-1)).toBe(scene.coda);
      expect(scene.lines.filter(line => line === scene.coda)).toHaveLength(1);
      expect(getEndingSceneForState(s)).toEqual(scene);
      scene.lines.pop();
    }
    expect(ENDING_SCENES).toEqual(original);
  });

  it('lets the two people betray or help Xu in their own voices at the exit', () => {
    const dawn = game({ act: 4, ending: 'true_dawn_escape', bulkheadChoice: 'SEAL_CHEN' });
    const airlock = game({ act: 4, ending: 'bad_freed_killer', bulkheadChoice: 'SEAL_SHEN' });
    const voices = [-20, 0, 8].map(score => ({
      shen: getEndingSceneForState({ ...dawn, shenTrust: score })!,
      chen: getEndingSceneForState({ ...airlock, chenTrust: score })!,
    }));
    expect(new Set(voices.map(v => v.shen.coda)).size).toBe(3);
    expect(new Set(voices.map(v => v.chen.coda)).size).toBe(3);
    expect(voices[0].shen.coda).toContain('账上');
    expect(voices[2].shen.lines.join('')).toMatch(/王磊.*铜扣/);
    expect(voices[0].chen.coda).toContain('顾先生');
    expect(voices[2].chen.coda).toContain('回执我替你签');
  });

  it('distinguishes the voices on a minimal double-seal route from the case with all five corroborations', () => {
    const minimal = game({ act: 4, bulkheadChoice: 'SEAL_BOTH', ending: 'secret_seal_both',
      discoveredEvidence: ['CLUE-ZHOU-DEAD', 'CLUE-PHOTO-REFLECTION'] });
    const partial = getEndingSceneForState(minimal)!;
    expect(partial.lines.join('')).toContain('空白');
    expect(partial.lines.join('')).not.toContain('十四张收条');
    const solved = CONTRADICTIONS.map(link => link.id);
    for (const missing of solved) {
      const four = getEndingSceneForState({ ...minimal, solvedContradictions: solved.filter(id => id !== missing) })!;
      expect(four.lines).toEqual(partial.lines);
    }
    const full = { ...minimal, solvedContradictions: solved };
    expect(getEndingSceneForState(full)?.lines.join('')).toMatch(/十四张收条.*顾承安/);
    expect(getEndingSceneForState({ ...full, shenTrust: 8 })?.coda).toContain('敲管子');
    expect(getEndingSceneForState({ ...full, chenTrust: 8 })?.coda).toContain('小许');
  });

  it('remembers where the second grab fell even though the blackout flag clears on death', () => {
    const dead = game({ act: 3, ending: 'bad_killed_underground' });
    expect(dead.horror.blackoutActive).toBe(false);
    const dark = getEndingSceneForState(dead)!;
    const lit = getEndingSceneForState({ ...dead, act: 4 })!;
    const alarm = getEndingSceneForState({ ...dead, act: 4, bulkheadChoice: 'SEAL_BOTH' })!;
    expect(dark.lines[0]).toContain('没再亮');
    expect(lit.lines[0]).toContain('已经亮了');
    expect(alarm.lines[0]).toContain('两道闸');
    expect(getEndingSceneForState({ ...dead, chenTrust: -20 })?.coda)
      .not.toBe(getEndingSceneForState({ ...dead, chenTrust: 8 })?.coda);
  });

  it('keeps suspicion, physical proof and how a witness treats Xu on separate lines of the file', () => {
    const blank = game();
    const original = structuredClone(CHARACTER_DOSSIERS);
    for (const base of original) expect(getDynamicCharacterDossier(blank, base.id)).toEqual(base);
    const partial = game({ discoveredEvidence: ['DOC-PHOTO'], shenTrust: -20 });
    const shen = getDynamicCharacterDossier(partial, 'SHEN');
    expect(shen.claimedStatus).toBe(original.find(p => p.id === 'SHEN')!.claimedStatus);
    expect(shen.knownTraits).toBe(getTrustProfile(partial).shenRemark);
    const reflection = game({ discoveredEvidence: ['CLUE-PHOTO-REFLECTION'] });
    expect(getDynamicCharacterDossier(reflection, 'SHEN').claimedStatus).toContain('胸牌');
    const dossier = game({
      discoveredEvidence: Object.keys(EVIDENCE_CATALOG) as EvidenceId[], solvedContradictions: CONTRADICTIONS.map(c => c.id),
      seenDialogues: ['ACT3_SHEN_GLASSES'], chenTrust: 8, shenTrust: -20,
    });
    expect(getDynamicCharacterDossier(dossier, 'CHEN')).toMatchObject({ knownTraits: getTrustProfile(dossier).chenRemark });
    expect(getDynamicCharacterDossier(dossier, 'CHEN').portraitHint).toContain('左掌');
    expect(getDynamicCharacterDossier(dossier, 'SHEN').claimedStatus).toContain('十四张');
    expect(getDynamicCharacterDossier(dossier, 'ZHOU').knownTraits).toContain('秀珍');
    expect(getDynamicCharacterDossier(dossier, 'LIN').portraitHint).toContain('簸箕');
    expect(getDynamicCharacterDossier(dossier, 'WANG').knownTraits).toContain('椅底');
    expect(getDynamicCharacterDossier(dossier, 'PLAYER').claimedStatus).toContain('灰夹克');
    for (const { id } of original) {
      const updated = getDynamicCharacterDossier(dossier, id);
      for (const field of [updated.knownTraits, updated.claimedStatus]) expect(field).toMatch(/^[^。！？\n]{1,32}[。！？]$/u);
      updated.role = '';
    }
    expect(CHARACTER_DOSSIERS).toEqual(original);
  });
});
