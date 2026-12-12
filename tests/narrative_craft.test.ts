import { STATEMENTS } from '../src/data/testimonies';
import { describe, expect, it } from 'vitest';
import {
  CHARACTER_DOSSIERS, CONTRADICTIONS, CORE_TRUTHS, DIALOGUES, DOCUMENTS, ENDING_SCENES, EVIDENCE_CATALOG,
  HINT_TIERS, ORDER_BACK_READING_ID, POWER_ZONES, STORY_CONSTANTS, TAPES,
} from '../src/data/storyData';
import {
  ACT5_CALL_CLUES, ACT5_TITLE, EXPANSION_CALLOUTS, EXPANSION_CONTRADICTIONS, EXPANSION_DIALOGUES, EXPANSION_DIALOGUE_HOOKS,
  EXPANSION_DOCUMENTS, EXPANSION_ENDING_DETAILS, EXPANSION_ENDINGS, EXPANSION_HINTS, EXPANSION_ITEMS, EXPANSION_ROOMS,
  EXPANSION_TAPES, EXPANSION_WAYPOINTS as W, GATE_CABINET_CARD, GATE_CABINET_CODE, getExpansionDialogueChoices,
  type ExpansionDialogueContext, type ExpansionDialogueNode, type ExpansionEvidenceId,
} from '../src/data/expansionData';
import {
  applyTapeDecode, chooseBulkheadSeal, chooseDialogueOption, collectKeyItem, collectTape, createInitialGameState, discoverDocument,
  getAvailableDialogueChoices, inspectDocumentBack, mountExitWheel, togglePowerZone, tryOpenSecretStash, unlockNextHintTier,
} from '../src/systems/storyEngine';
import {
  acceptGuCall, answerGatePhone, callAct5Police, chooseAct5DialogueOption, collectPlayerPhone, createInitialAct5State,
  enterAct5FromExit, getAct5DialogueChoices, reconnectGateLine, startShenRainDialogue, unlockGateCabinet, type Act5State,
} from '../src/systems/act5Engine';
import {
  collectLoftTape, createInitialLoftState, discoverLoftDocument, enterLoft, exitLoft, releaseLoftHatch, sabotageLoftPa,
} from '../src/systems/loftEngine';
import {
  ALL_ENDINGS_CATALOG, FORENSIC_TIMELINE, createEmptyArchive, isTimelineEventUnlocked, recordRunOutcome, type CaseArchive,
} from '../src/systems/dossierArchive';
import { getDynamicCharacterDossier, getEndingSceneForState, getReactiveRoomCallout, getTrustProfile } from '../src/systems/trustEffects';
import type { CharacterId, EvidenceId, GameState, RoomId } from '../src/types';
import { renderArchiveGalleryPanel } from '../src/ui/archiveGallery';
import { ViewNode } from './helpers/viewNode';

const baseRoots = ['ACT1_CHEN_INTRO', 'ACT1_SHEN_SLOT', 'ACT2_CHEN_PUMP_CALL', 'ACT3_CHEN_UNMASKED', 'ACT3_SHEN_HANDSET',
  'ACT4_FINAL_STANDOFF_CHEN', 'ACT4_FINAL_STANDOFF_SHEN', 'ACT4_SEALED_CHEN', 'ACT4_SEALED_SHEN', 'ACT4_SEALED_BOTH'];
const expansionRoots = [...Object.values(EXPANSION_DIALOGUE_HOOKS), 'ACT5_SHEN_RAIN_MEET', 'ACT5_GU_CALL'];
const baseProof = Object.values(EVIDENCE_CATALOG).map(card => card.id);
const allProof: ExpansionEvidenceId[] = [...new Set<ExpansionEvidenceId>([
  ...baseProof, ...Object.values(EXPANSION_DOCUMENTS).flatMap(doc => [...doc.unlocksEvidence, ...doc.uvUnlocksEvidence ?? []]),
  ...Object.keys(EXPANSION_ITEMS) as (keyof typeof EXPANSION_ITEMS)[], 'TAPE-ZHAO', EXPANSION_TAPES['TAPE-ZHAO'].unlocksEvidence,
  ...Object.values(ACT5_CALL_CLUES).map(card => card.id),
])];
const allLinks = [...CONTRADICTIONS, ...EXPANSION_CONTRADICTIONS].map(link => link.id);
type NarrativeNode = (typeof DIALOGUES)[string] | ExpansionDialogueNode;
const stances = ['hostile', 'cautious', 'allied'] as const;

describe('dialogue entry points, gates and exits', () => {
  for (const [name, nodes, roots, proof, links] of [
    ['bunker', DIALOGUES, baseRoots, baseProof, CONTRADICTIONS.map(link => link.id)],
    ['loft and yard', EXPANSION_DIALOGUES, expansionRoots, allProof, allLinks],
  ] as const) {
    it('reaches every ' + name + ' node and terminates every forward branch', () => {
      const table: Record<string, NarrativeNode> = nodes;
      const finished = new Set<string>();
      const visiting = new Set<string>();
      function walk(id: string) {
        if (finished.has(id)) return;
        expect(visiting.has(id), 'Cycle on ' + [...visiting, id].join(' → ')).toBe(false);
        visiting.add(id);
        const node = table[id];
        expect(node?.id, id).toBe(id);
        expect(node.choices.length, id).toBeGreaterThan(0);
        expect(new Set(node.choices.map(c => c.id)).size, id).toBe(node.choices.length);
        if (node.autoAdvanceNextId) walk(node.autoAdvanceNextId);
        for (const c of node.choices) {
          const where = id + '/' + c.id;
          for (const gate of [c.requiresAnyEvidence, 'requiresAllEvidence' in c ? c.requiresAllEvidence : undefined]) {
            if (gate) {
              expect(gate.length, where).toBeGreaterThan(0);
              for (const item of gate) expect(proof, where).toContain(item);
            }
          }
          if (c.requiresEvidence) expect(proof, where).toContain(c.requiresEvidence);
          if (c.requiresContradiction) expect(links, where).toContain(c.requiresContradiction);
          if ('unlocksEvidence' in c && c.unlocksEvidence) expect(baseProof, where).toContain(c.unlocksEvidence);
          if ('requiresSeenDialogue' in c && c.requiresSeenDialogue) expect(Object.hasOwn(DIALOGUES, c.requiresSeenDialogue), where).toBe(true);
          if ('requiresShenStance' in c && c.requiresShenStance) expect(stances, where).toContain(c.requiresShenStance);
          if (c.id === 'ask_more') {
            // This explicit handset key starts a new question on the same call. Hanging up is always its sibling.
            expect([node.speaker, c.nextNodeId], where).toEqual(['GU', 'ACT5_GU_CALL']);
            expect(node.choices, where).toContainEqual({ id: 'hang_up', text: '挂断。', effect: 'gu_refuse' });
          } else if (c.nextNodeId) {
            expect('effect' in c && c.effect, where).toBeFalsy();
            walk(c.nextNodeId);
          } else if (node.act === 5) {
            expect('effect' in c && c.effect, where).toMatch(node.speaker === 'GU' ? /^gu_(?:hush|refuse)$/ : /^shen_(?:wrench|key|leave)$/);
          }
        }
        visiting.delete(id);
        finished.add(id);
      }
      roots.forEach(walk);
      expect(finished).toEqual(new Set(Object.keys(table)));
    });
  }

  it('can actually display every gate at a legal trust score and with its named proof', () => {
    const state = createInitialGameState();
    for (const node of Object.values(DIALOGUES)) {
      const seen = new Set<string>();
      for (const chenTrust of [-100, 0, 100]) for (const shenTrust of [-100, 0, 100]) {
        const game = { ...state, act: node.act, activeDialogueId: node.id, chenTrust, shenTrust,
          discoveredEvidence: baseProof, solvedContradictions: allLinks, seenDialogues: [ORDER_BACK_READING_ID] };
        const withoutProof = getAvailableDialogueChoices({ ...game, discoveredEvidence: [], solvedContradictions: [], seenDialogues: [] });
        for (const c of getAvailableDialogueChoices(game)) {
          seen.add(c.id);
          if (c.requiresEvidence || c.requiresAnyEvidence || c.requiresContradiction || c.requiresSeenDialogue) {
            expect(withoutProof, node.id).not.toContain(c);
          }
        }
        expect(withoutProof.length, node.id).toBeGreaterThan(0);
      }
      expect(seen, node.id).toEqual(new Set(node.choices.map(c => c.id)));
    }
    for (const node of Object.values(EXPANSION_DIALOGUES)) {
      const visible = new Set<string>();
      for (const shenStance of stances) {
        const context: ExpansionDialogueContext = { recordings: ['ACT5_SHEN_PHOTO'], shenStance, evidence: allProof, solvedContradictions: allLinks };
        for (const c of getExpansionDialogueChoices(node.id, context)) {
          visible.add(c.id);
          if (c.requiresMeiName) {
            expect(getExpansionDialogueChoices(node.id, { ...context, recordings: [] })).not.toContain(c);
          }
          if (c.requiresContradiction) {
            expect(getExpansionDialogueChoices(node.id, { ...context, solvedContradictions: [] })).not.toContain(c);
          }
          if (c.requiresEvidence || c.requiresAnyEvidence || c.requiresAllEvidence) {
            expect(getExpansionDialogueChoices(node.id, { ...context, evidence: [] })).not.toContain(c);
          }
          for (const item of c.requiresAllEvidence ?? []) {
            expect(getExpansionDialogueChoices(node.id, { ...context, evidence: allProof.filter(id => id !== item) })).not.toContain(c);
          }
        }
      }
      expect(visible, node.id).toEqual(new Set(node.choices.map(c => c.id)));
    }
  });

  it('walks the available choices from each occasion, including the trust change made by the previous answer', () => {
    const baseSeen = new Set<string>(), expansionSeen = new Set<string>();
    function followBase(game: GameState, path: string[]) {
      const id = game.activeDialogueId;
      if (!id) return;
      expect(path, id).not.toContain(id);
      baseSeen.add(id);
      const choices = getAvailableDialogueChoices(game);
      expect(choices.length, id).toBeGreaterThan(0);
      for (const c of choices) followBase(chooseDialogueOption(game, c.id).state, [...path, id]);
    }
    for (const id of baseRoots) for (const trust of [-100, 0, 100]) {
      followBase({ ...createInitialGameState(), act: DIALOGUES[id].act, activeDialogueId: id,
        discoveredEvidence: baseProof, solvedContradictions: allLinks, seenDialogues: [ORDER_BACK_READING_ID, id],
        chenTrust: trust, shenTrust: trust }, []);
    }
    for (const shenStance of stances) for (const evidence of [[], allProof]) {
      const context: ExpansionDialogueContext = { shenStance, evidence, solvedContradictions: evidence.length ? allLinks : [],
        recordings: evidence.length ? ['ACT3_SHEN_ICE'] : [] };
      const seen = new Set<string>();
      function followExpansion(id: string) {
        if (seen.has(id)) return;
        seen.add(id);
        expansionSeen.add(id);
        const forward = getExpansionDialogueChoices(id, context).filter(c => c.id !== 'ask_more');
        expect(forward.length, id).toBeGreaterThan(0);
        for (const c of forward) if (c.nextNodeId) followExpansion(c.nextNodeId);
      }
      expansionRoots.forEach(followExpansion);
    }
    expect(baseSeen).toEqual(new Set(Object.keys(DIALOGUES)));
    expect(expansionSeen).toEqual(new Set(Object.keys(EXPANSION_DIALOGUES)));
  });
});

function surface(proof: ExpansionEvidenceId[] = [], trust = 0): Act5State {
  return { ...createInitialAct5State(), active: true, route: 'SEAL_CHEN', shenOutcome: 'waiting', evidence: proof,
    shenStance: getTrustProfile({ chenTrust: 0, shenTrust: trust }).shenStance, playerPos: W.shaft_awning.position };
}
function say(s: Act5State, choiceId: string) {
  expect(getAct5DialogueChoices(s).map(c => c.id), s.activeDialogueId ?? 'disconnected').toContain(choiceId);
  return chooseAct5DialogueOption(s, choiceId);
}
function gateCall(s: Act5State) {
  const wired = reconnectGateLine({ ...s, playerPos: W.gate_junction.position });
  return acceptGuCall(answerGatePhone({ ...wired, playerPos: W.gate_phone.position }));
}

describe('testimony under the awning', () => {
  it.each([
    ['DOC-ZHAO-NOTES', 'ask_zhao', 'answer_zhao', 'ACT5_SHEN_SPOON', '没敲'],
    ['CLUE-ZHAO-VOICE', 'ask_zhao', 'answer_zhao', 'ACT5_SHEN_SPOON', '没敲'],
    ['DOC-LETTER', 'ask_letter', 'free_hand', 'ACT5_SHEN_BUCKLE', '秀珍'],
    ['CLUE-2001-TAPE', 'ask_glasses', 'pick_up', 'ACT5_SHEN_LIST_IN_RAIN', '名单'],
  ] as const)('%s admits its question and a second, recorded answer', (proof, ask, followUp, target, phrase) => {
    const unexamined = startShenRainDialogue(surface(['TAPE-2001', 'TAPE-ZHAO', 'DOC-PHOTO']));
    expect(chooseAct5DialogueOption(unexamined, ask)).toBe(unexamined);
    for (const [trust, approach, lastQuestion, answer] of [
      [8, 'under_awning', 'keep_word', 'ACT5_SHEN_WORD'],
      [7, 'wait', 'offer_mercy', 'ACT5_SHEN_MERCY'],
      [-19, 'wait', 'offer_mercy', 'ACT5_SHEN_MERCY'],
      [-20, 'hold_still', 'on_record', 'ACT5_SHEN_ON_RECORD'],
    ] as const) {
      const meeting = startShenRainDialogue(surface([proof], trust));
      const testimony = say(say(say(meeting, approach), ask), followUp);
      expect(testimony.activeDialogueId).toBe(target);
      expect(EXPANSION_DIALOGUES[target].lines.join('')).toContain(phrase);
      const closing = say(testimony, lastQuestion);
      expect(closing.activeDialogueId).toBe(answer);
      expect(say(closing, 'let_pass')).toMatchObject({ activeDialogueId: null, shenOutcome: 'fled' });
      if (trust === -20) {
        expect(chooseAct5DialogueOption(closing, 'throw_wrench')).toBe(closing);
        expect(chooseAct5DialogueOption(closing, 'take_key')).toBe(closing);
      } else {
        expect(say(closing, 'throw_wrench')).toMatchObject({ activeDialogueId: null, shenOutcome: 'distracted_driver' });
      }
    }
  });

  it('can still trade the key after a hostile recorded statement, on showing a separate exhibit', () => {
    const meeting = startShenRainDialogue(surface(['DOC-PHOTO', 'DOC-LETTER'], -20));
    const result = ['ask_letter', 'free_hand', 'on_record', 'show_photo', 'take_key'].reduce(say, meeting);
    expect(result).toMatchObject({ activeDialogueId: null, shenOutcome: 'traded_key' });
    expect(unlockGateCabinet({ ...result, playerPos: W.gate_cabinet.position }).gateCabinetUnlocked).toBe(true);
  });
});

describe('the fixer on either end of the wire', () => {
  it.each([
    ['DOC-GU-STUB', 'gate', 'stub', 'press_carbon', 'ACT5_GU_CARBON_COPY'],
    ['DOC-LEDGER', 'old_shift', 'ledger', 'press_receipts', 'ACT5_GU_LAST_RECEIPT'],
    ['TAPE-ZHAO', 'workers', 'cassette', 'press_horn', 'ACT5_GU_HORN'],
    ['CLUE-ZHAO-VOICE', 'workers', 'voice', 'press_horn', 'ACT5_GU_HORN'],
    ['CLUE-WANG-TAPE', 'workers', 'wang', 'press_wang', 'ACT5_GU_WANG_RECORDING'],
  ] as const)('accepts %s by itself and leaves the repaired line available to 110', (proof, topic, exhibit, press, target) => {
    const question = say(gateCall(surface([proof])), topic);
    const reply = say(question, exhibit);
    const bare = { ...reply, evidence: [] };
    expect(chooseAct5DialogueOption(bare, press)).toBe(bare);
    const admission = say(reply, press);
    expect(admission.activeDialogueId).toBe(target);
    const free = say(admission, 'hang_up');
    expect(callAct5Police(free, 'gate_phone')).toMatchObject({ activeDialogueId: null, policeCall: 'gate_phone' });
    expect(say(say(admission, 'terms'), 'take_money')).toMatchObject({ ending: 'act5_hushed_disappearance', hushCause: 'money' });
  });

  it('distinguishes a cassette label, a decoded voice and the written instruction about unplugging the PA', () => {
    const phone = gateCall(surface(['TAPE-WANG', 'TAPE-ZHAO', 'DOC-GU-DISPATCH']));
    const workers = say(phone, 'workers'), son = say(workers, 'wang'), gate = say(phone, 'gate');
    expect(chooseAct5DialogueOption(workers, 'voice')).toBe(workers);
    expect(chooseAct5DialogueOption(son, 'press_wang')).toBe(son);
    expect(chooseAct5DialogueOption(gate, 'press_pa')).toBe(gate);
    const log = gateCall(surface(['DOC-LOFT-LOG']));
    const admission = say(say(log, 'gate'), 'press_pa');
    expect(admission.activeDialogueId).toBe('ACT5_GU_PA');
    expect(callAct5Police(say(admission, 'hang_up'), 'gate_phone').policeCall).toBe('gate_phone');
  });

  it('carries the actual exhibits out of the bunker and presses all five on a single forward path', () => {
    const initial = createInitialGameState();
    let game: GameState = { ...initial, act: 4, currentRoom: 'COR-02', playerPos: [...W.hatch_release.position],
      horror: { ...initial.horror, act3Triggered: true, act3Survived: true } };
    game = tryOpenSecretStash(discoverDocument(game, 'DOC-SCRATCH'));
    game = collectTape(togglePowerZone(game, 'ZONE_DORM_ARC'), 'TAPE-WANG');
    game = applyTapeDecode(game, 'TAPE-WANG', { speed: 'slow', reverse: false });
    let loft = releaseLoftHatch(createInitialLoftState(), game);
    loft = enterLoft(loft, { ...game, playerPos: [...W.hatch_foot.position] });
    loft = discoverLoftDocument(discoverLoftDocument(loft, 'DOC-LOFT-LOG'), 'DOC-GU-DISPATCH');
    loft = exitLoft(collectLoftTape(sabotageLoftPa(loft)));
    game = chooseBulkheadSeal(game, 'SEAL_BOTH');
    game = togglePowerZone(mountExitWheel(collectKeyItem(game, 'ITEM-WHEEL-MAIN')), 'ZONE_EXIT_VALVE');
    const yard = enterAct5FromExit(createInitialAct5State(), game, loft);
    const open = unlockGateCabinet({ ...yard, playerPos: W.gate_cabinet.position }, GATE_CABINET_CODE);
    const call = acceptGuCall(collectPlayerPhone(open));
    const terms = ['gate', 'stub', 'press_carbon', 'press_receipts', 'press_horn', 'press_wang', 'press_pa', 'terms'].reduce(say, call);
    expect(terms.guCallSource).toBe('player_phone');
    const refusal = say(terms, 'refuse_with_records');
    expect(callAct5Police({ ...refusal, playerPos: W.ridge_signal.position }, 'ridge_signal').policeCall).toBe('ridge_signal');
    expect(say(terms, 'take_money')).toMatchObject({ activeDialogueId: null, ending: 'act5_hushed_disappearance' });
  });
});

function evidenceState(evidence: EvidenceId[], act: GameState['act'] = 2): GameState {
  return { ...createInitialGameState(), act, discoveredEvidence: evidence };
}
function checkCopy(value: unknown, source: string) {
  if (typeof value === 'string') {
    expect(value.trim(), source).not.toBe('');
    expect(value, source).not.toMatch(/[\r\n]|(?<![a-z])(?:[km]?Hz|kW|RMS)(?![a-z])|相位|示波器|赫兹|千瓦|均方根|带通|滤波|冤魂|附身/iu);
    for (const year of value.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/gu) ?? []) expect(['2000', '2001', '2004'], source).toContain(year);
  } else if (value && typeof value === 'object') {
    for (const [field, entry] of Object.entries(value)) checkCopy(entry, source + '.' + field);
  }
}

describe('field notes in the order Xu can learn them', () => {
  it.each([
    ['CHEN', 'DOC-SLOT-NOTE', '纸条称', 'CLUE-WANG-TAPE', '喇叭里替周海应声', '观察员'],
    ['SHEN', 'DOC-SLOT-NOTE', '管子', 'CLUE-PHOTO-REFLECTION', '胸牌', '十四'],
    ['ZHOU', 'DOC-PUMP-LOG', '交班卡背面', 'ITEM-ZHOU-REMAINS', '23:12', '秀珍'],
    ['LIN', 'TAPE-2001', '标签', 'CLUE-2001-TAPE', '眼镜落了地', '簸箕'],
    ['WANG', 'ITEM-HARDHAT', '下巴带', 'CLUE-WANG-TAPE', '照广播封了门', '四十一'],
    ['PLAYER', 'DOC-ORDER', '扣下手机', 'DOC-EXP-LOG', '灰夹克一件', '顾承安'],
  ] satisfies [CharacterId, EvidenceId, string, EvidenceId, string, string][])(
    '%s gets a preliminary note, then a sourced identification', (id, first, observation, second, finding, stillUnknown) => {
      const unseen = getDynamicCharacterDossier(evidenceState([], 1), id);
      expect(getDynamicCharacterDossier(evidenceState([], 4), id)).toEqual(unseen);
      expect(JSON.stringify(unseen)).not.toMatch(/陈默|沈岚|王磊|秀珍|顾承安|白纸|04号|23:12|灭口/);
      const partial = getDynamicCharacterDossier(evidenceState([first]), id);
      expect(partial.claimedStatus).toContain(observation);
      expect(JSON.stringify(partial)).not.toContain(finding);
      const confirmed = getDynamicCharacterDossier(evidenceState([first, second], 4), id);
      expect(confirmed.claimedStatus).toContain(finding);
      expect(JSON.stringify(confirmed)).not.toContain(stillUnknown);
      checkCopy([unseen, partial, confirmed], id);
    });

  it('keeps the covered side of the dispatch slip, the unexamined photograph and the two pairs of glasses distinct', () => {
    const dispatch = discoverDocument(createInitialGameState(), 'DOC-ORDER');
    expect(getDynamicCharacterDossier(dispatch, 'PLAYER').claimedStatus).not.toMatch(/王磊|赵建国/);
    expect(getDynamicCharacterDossier(inspectDocumentBack(dispatch, 'DOC-ORDER'), 'PLAYER').claimedStatus).toMatch(/王磊.*赵建国/);
    expect(getDynamicCharacterDossier(evidenceState(['DOC-PHOTO']), 'SHEN').claimedStatus).not.toMatch(/04号|胸牌|手印/);
    const letter = evidenceState(['DOC-LETTER'], 4);
    expect(getDynamicCharacterDossier(letter, 'SHEN').claimedStatus).toContain('姑娘摘眼镜');
    expect(getDynamicCharacterDossier(letter, 'LIN').claimedStatus).not.toContain('眼镜');
    const tape = evidenceState(['CLUE-2001-TAPE'], 4);
    expect(getDynamicCharacterDossier(tape, 'LIN').claimedStatus).toContain('眼镜');
    expect(getDynamicCharacterDossier(tape, 'SHEN').claimedStatus).not.toMatch(/十四|姑娘|04号/);
  });

  it('gives each bunker room a distinct one-line occasion and spends its ID only once', () => {
    const early = { ...evidenceState([]), seenDialogues: ['ACT1_CHEN_INTRO'] };
    const late = evidenceState([], 4);
    const heard: string[] = [], words = new Set<string>();
    for (const [room, game] of [
      ['CR-01', early], ['COR-02', early], ['PWR-03', early], ['DOR-04', early], ['ARC-05', early],
      ['DUCT-07', late], ['ISO-06', late],
    ] satisfies [RoomId, GameState][]) {
      const callout = getReactiveRoomCallout(game, room, heard)!;
      expect(callout, room).toBeTruthy();
      checkCopy(callout.text, room);
      expect(words.has(callout.text)).toBe(false);
      heard.push(callout.id);
      words.add(callout.text);
      expect(getReactiveRoomCallout(game, room, heard)).toBeNull();
    }
  });

  it('lets the voice carry through the hatch after a real cut, then keeps the disconnected PA quiet', () => {
    const game: GameState = { ...evidenceState([], 4), currentRoom: 'COR-02', playerPos: [...W.hatch_release.position] };
    const released = releaseLoftHatch(createInitialLoftState(), game);
    const feet: GameState = { ...game, loftVisited: true, playerPos: [...W.hatch_foot.position] };
    const upstairs = enterLoft(released, feet);
    const uncut = { ...feet, expansion: { loft: exitLoft(upstairs) } };
    expect(getReactiveRoomCallout(uncut, 'COR-02')?.channel).toBe('pa_intercom');
    const downstairs = { ...feet, expansion: { loft: exitLoft(sabotageLoftPa(upstairs)) } };
    expect(getReactiveRoomCallout(downstairs, 'COR-02')).toMatchObject({
      id: 'loft-return-cut', channel: 'slot_whisper', text: EXPANSION_CALLOUTS.loft_descent_cut,
    });
    expect(getReactiveRoomCallout(downstairs, 'COR-02', ['loft-return-cut'])).toBeNull();
    expect(getReactiveRoomCallout(downstairs, 'PWR-03')).toBeNull();
    expect(getReactiveRoomCallout({ ...downstairs, playerPos: [15, 1.65, 0] }, 'COR-02')).toBeNull();
  });

  it('puts the three threshold observations on the room captions used during play', () => {
    for (const [room, occasion] of [
      ['LOFT-08', 'loft_arrival'], ['SUR-08', 'yard_arrival'], ['GATE-09', 'gate_arrival'],
    ] as const) expect(EXPANSION_ROOMS[room].name).toContain(EXPANSION_CALLOUTS[occasion]);
    expect(new Set(Object.values(EXPANSION_CALLOUTS)).size).toBe(Object.keys(EXPANSION_CALLOUTS).length);
  });
});

describe('papers, dates and successive hints', () => {
  it('keeps every authored line printable and free of stray engineering units', () => {
    checkCopy({ STATEMENTS, DOCUMENTS, TAPES, DIALOGUES, EVIDENCE_CATALOG, CHARACTER_DOSSIERS, HINT_TIERS, POWER_ZONES,
      CORE_TRUTHS, CONTRADICTIONS, ENDING_SCENES, EXPANSION_DOCUMENTS, EXPANSION_TAPES, EXPANSION_ITEMS, ACT5_CALL_CLUES,
      EXPANSION_DIALOGUES, EXPANSION_CONTRADICTIONS, EXPANSION_HINTS, EXPANSION_CALLOUTS, EXPANSION_ROOMS, waypoints: W,
      EXPANSION_ENDINGS, EXPANSION_ENDING_DETAILS, ACT5_TITLE, GATE_CABINET_CARD, ALL_ENDINGS_CATALOG, FORENSIC_TIMELINE }, 'case');
    for (const node of [...Object.values(DIALOGUES), ...Object.values(EXPANSION_DIALOGUES)]) {
      expect(node.lines.length, node.id).toBeGreaterThan(0);
    }
    for (const ending of Object.keys(ENDING_SCENES) as (keyof typeof ENDING_SCENES)[]) {
      for (const trust of [-20, 0, 8]) {
        checkCopy(getEndingSceneForState({ ...evidenceState(baseProof, 4), ending, chenTrust: trust, shenTrust: trust }), ending);
      }
    }
  });

  it('keeps the watch and photograph six minutes apart and distinguishes the November arrival from the counterfoil recovery', () => {
    const chronology = Object.fromEntries(FORENSIC_TIMELINE.map(event => [event.id, event.timestamp]));
    expect(chronology).toEqual({
      'unsent-letter': '2000–2001', 'pump-watch': '2001-11-14 23:12', 'last-night-shift': '2001-11-14 23:18',
      'september-receipt': '2004-09-11', 'october-shift': '2004-10-19', 'chair-rubbing': '2004-10-20',
      'night-clearance': '2004-11-14 23:00', 'monitor-desk': '2004-11-15 04:12', 'gate-counterfoil': '2004-11-15 04:xx',
    });
    expect(DOCUMENTS['ITEM-ZHOU-REMAINS'].summary).toContain('23:12');
    expect(DOCUMENTS['DOC-PHOTO'].subtitle).toMatch(/2001年11月14日.*23:18/);
    expect(TAPES['TAPE-2001'].label).toContain('2001年11月14日');
    expect(DOCUMENTS['DOC-ORDER'].subtitle).toContain('2004年11月14日');
    expect(EXPANSION_DOCUMENTS['DOC-GU-STUB'].frontText[0]).toContain('2004年11月14日夜，二十三点整');
    expect(ALL_ENDINGS_CATALOG.find(e => e.id === 'secret_seal_both')?.summary).not.toMatch(/底联|铁柜|报警|接警/);
    expect(ALL_ENDINGS_CATALOG.find(e => e.id === 'act5_hushed_disappearance')?.summary).not.toMatch(/收钱|已汇|第二次/);
  });

  it('assigns each lock its own numbers and points to a source on the accessible side of the door', () => {
    expect([STORY_CONSTANTS.dormLockerCode, STORY_CONSTANTS.archiveCabinetCode, GATE_CABINET_CODE]).toEqual(['1114', '0419', '0919']);
    expect(DOCUMENTS['DOC-MEDICAL'].frontText.join('')).toContain('1114');
    expect(DOCUMENTS['ITEM-HARDHAT'].uvBackText?.join('')).toContain('0419');
    for (const paper of [DOCUMENTS['DOC-ORDER'].backText, EXPANSION_DOCUMENTS['DOC-GU-DISPATCH'].backText, GATE_CABINET_CARD]) {
      expect(paper.join('')).toMatch(/赵建国 09\/11/);
      expect(paper.join('')).toMatch(/王磊 10\/19/);
    }
    const cabinet = EXPANSION_HINTS.find(h => h.id === 'three-slots')!;
    expect(cabinet.tier1 + cabinet.tier2).not.toContain('0919');
    expect(cabinet.tier2).toMatch(/柜外.*赵的月，王的日/);
    expect(cabinet.tier3).toMatch(/0919.*铜钥匙.*手机/);
  });

  it('puts the patrol ladder and UV tracing in the underground hint deck the player can actually open', () => {
    const hatch = HINT_TIERS.find(h => h.id === 'bulkheads')!, sketch = HINT_TIERS.find(h => h.id === 'both_signatures')!;
    expect(hatch.tier1).toContain('梯子');
    expect(hatch.tier2).toMatch(/巡过梯脚.*垂着/);
    expect(hatch.tier3).toMatch(/趁梯子垂着.*检修牌后的环/);
    expect(sketch.tier2).toMatch(/活页夹.*压痕/);
    expect(sketch.tier3).toMatch(/紫灯.*活页夹背面.*电话.*松脊/);
    const blueprint = EXPANSION_DOCUMENTS['DOC-LOFT-LOG'];
    expect(blueprint.backText.join('')).not.toContain('6720319');
    expect(blueprint.uvBackText?.join('')).toMatch(/6720319.*电话.*铁柜.*小方盒.*松脊/);
    const phone = EXPANSION_HINTS.find(h => h.id === 'outside-line')!;
    expect(phone.tier1).not.toContain('110');
    expect(phone.tier2).toMatch(/接线盒.*三号柜.*界桩/);
    expect(phone.tier3).toMatch(/挂断再拨 110.*手机.*界桩旁拨 110.*网门里/);
    for (const hint of [hatch, sketch, ...EXPANSION_HINTS.filter(h => h.act === 5)]) {
      let game: GameState = { ...evidenceState([], 4), expansion: hint.act === 5 ? { act5: surface() } : undefined };
      for (const tier of [1, 2, 3]) {
        game = unlockNextHintTier(game, hint.id);
        expect(game.hintLevelsUnlocked[hint.id]).toBe(tier);
      }
      expect(unlockNextHintTier(game, hint.id)).toBe(game);
    }
  });
});

const sealedWords = /陈默|沈岚|0\s*4\s*号|零四|小梅|顾承安|北阁|LOFT-08|山口|白纸|双闸|灭口|23:12|0919|0419/u;
class GalleryNode extends ViewNode {
  id = '';
  title = '';
  private emittedAttributes = new Map<string, string>();
  override setAttribute(key: string, value: string) {
    super.setAttribute(key, value);
    this.emittedAttributes.set(key, value);
  }
  get printed(): string {
    return [this.id, this.title, this.className, this.textContent, ...this.emittedAttributes.values(),
      ...this.children.map(child => (child as GalleryNode).printed)].join(' ');
  }
}
function gallery(archive: CaseArchive, liveEvidence: ExpansionEvidenceId[] = []) {
  const host = Object.assign(new GalleryNode('main'), { ownerDocument: { createElement: (tag: string) => new GalleryNode(tag) } });
  renderArchiveGalleryPanel(host as unknown as HTMLElement, { archive, liveEvidence, onClose() {} });
  return host;
}
describe('redactions on the printed folder', () => {
  it.each(ALL_ENDINGS_CATALOG)('opens only the filed cover when $id is the sole receipt', card => {
    const archive = recordRunOutcome(createEmptyArchive(), { endingId: card.id, elapsedSec: 90, evidenceIds: [],
      contradictions: [], loftVisited: false, act5Reached: card.tier === 'surface' });
    const rows = gallery(archive).querySelectorAll('.ag-card') as GalleryNode[];
    expect(rows).toHaveLength(7);
    ALL_ENDINGS_CATALOG.forEach((other, i) => {
      const row = rows[i];
      if (other.id === card.id) expect(row.text).toContain(card.summary);
      else {
        expect(row.querySelector('h3').text).toBe(other.lockedTitle);
        expect(row.querySelector('p').text).toBe(other.lockedHint);
        expect(row.printed).not.toMatch(sealedWords);
        for (const field of [other.id, other.title, other.summary, other.badge]) expect(row.printed).not.toContain(field);
      }
    });
  });

  it('redacts text, timestamps and attributes in every missing row beside individually documented events', () => {
    const empty = createEmptyArchive();
    const cases: ExpansionEvidenceId[][] = [[], ...allProof.map(id => [id]), ['DOC-PHOTO', 'TAPE-2001'],
      ['CLUE-PHOTO-REFLECTION', 'CLUE-2001-TAPE']];
    const everOpen = new Set<string>(), everLocked = new Set<string>();
    for (const evidence of cases) {
      const host = gallery(empty, evidence);
      host.querySelectorAll('button').find(b => b.text.includes('案发时间轴'))!.click();
      const rows = host.querySelectorAll('.ag-event') as GalleryNode[];
      expect(rows).toHaveLength(9);
      FORENSIC_TIMELINE.forEach((event, i) => {
        const row = rows[i];
        if (isTimelineEventUnlocked(event, empty, evidence)) {
          everOpen.add(event.id);
          expect(row.text).toContain(event.summary);
        } else {
          everLocked.add(event.id);
          expect(row.text).toBe('[ 卷宗缺页 · 待物证补全 ]');
          expect(row.printed).not.toMatch(sealedWords);
          for (const field of [event.id, event.timestamp, event.title, event.summary]) expect(row.printed).not.toContain(field);
        }
      });
    }
    expect(everOpen.size).toBe(9);
    expect(everLocked).toEqual(everOpen);
  });
});
