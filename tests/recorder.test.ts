import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXPANSION_WAYPOINTS as W, type ExpansionEvidenceId } from '../src/data/expansionData';
import { CORE_TRUTHS } from '../src/data/storyData';
import { isStatement, MEI_WITNESSES, STATEMENTS, type StatementId } from '../src/data/testimonies';
import {
  attemptAct5Escape, chooseAct5DialogueOption, createInitialAct5State, getAct5DialogueChoices, getAct5EndingScene,
  reportedClip, type Act5State,
} from '../src/systems/act5Engine';
import { CASE_CARDS, describeTruth } from '../src/systems/caseFile';
import { cueStatement, lineup, recordedPrompt, recordedStatements, transcript } from '../src/systems/recorder';
import { loadGameState, saveGameState } from '../src/systems/saveSystem';
import { createInitialGameState, discoverDocument, startDialogue } from '../src/systems/storyEngine';
import type { EvidenceId } from '../src/types';

const allEvidence = Object.keys(CASE_CARDS) as ExpansionEvidenceId[];
const clips = Object.keys(STATEMENTS).filter(isStatement);
function atBarrier(id: StatementId): Act5State {
  return { ...createInitialAct5State(), route: 'SEAL_CHEN', active: true, playerPos: [...W.road_barrier.position],
    policeCall: 'gate_phone', guCallSource: 'gate_phone', gateLineConnected: true, recordings: [id], priority: id,
    evidence: ['CLUE-GU-CALL', 'CLUE-110-CALLED', STATEMENTS[id].proof] };
}

describe('CAM-04 and the emergency line', () => {
  it.each(clips)('ties %s to the original speaker, a unique owned exhibit and an individual coda', id => {
    const clip = STATEMENTS[id];
    expect(transcript(id)).toMatchObject({ id, lines: expect.any(Array) });
    expect(CASE_CARDS[clip.proof]).toBeDefined();
    const options = lineup(id, allEvidence);
    expect(options).toHaveLength(4);
    expect(options.filter(item => item === clip.proof)).toHaveLength(1);
    expect(lineup(id, allEvidence.filter(item => item !== clip.proof))).toEqual([]);
    const yard = atBarrier(id);
    const ended = attemptAct5Escape(yard);
    expect(reportedClip(yard)).toBeUndefined();
    expect(reportedClip(ended)).toBe(id);
    expect(getAct5EndingScene(ended)?.lines).toContain(clip.coda);
    const implicated = ['ACT5_GU_WANG_RECORDING', 'ACT5_GU_PA', 'ACT5_GU_POSTER'].includes(id);
    expect(ended.ending).toBe(implicated ? 'act5_full_reckoning' : 'act5_dawn_witness');
  });

  it('plays the actual question before Gu mentions the mist', () => {
    const id = 'ACT5_GU_WANG_RECORDING';
    expect(recordedPrompt(id)).toContain('放给你听');
    expect(recordedPrompt(id)).not.toContain('白雾');
    expect(transcript(id).lines[0]).toContain('白雾');
    expect(recordedPrompt('ACT1_CHEN_INTRO')).toBeUndefined();
  });

  it('does not ask the player to choose between an original and its own detail', () => {
    const photo: ExpansionEvidenceId[] = ['DOC-PHOTO', 'CLUE-PHOTO-REFLECTION'];
    expect(lineup('ACT3_SHEN_ICE', photo)).toEqual(['CLUE-PHOTO-REFLECTION']);
    expect(lineup('ACT5_GU_POSTER', photo)).toEqual(['DOC-PHOTO']);
    expect(lineup('ACT5_GU_WANG_RECORDING', ['TAPE-WANG', 'CLUE-WANG-TAPE'])).toEqual(['CLUE-WANG-TAPE']);
  });

  it('requires Shen to have actually named the girl, even with the photo and ledger', () => {
    const gu = { ...atBarrier('ACT5_GU_PA'), activeDialogueId: 'ACT5_GU_MEI', policeCall: null, priority: null,
      evidence: allEvidence };
    expect(getAct5DialogueChoices(gu).map(c => c.id)).not.toContain('say_mei');
    expect(chooseAct5DialogueOption(gu, 'say_mei')).toBe(gu);
    for (const witness of MEI_WITNESSES) {
      expect(transcript(witness).lines.join('')).toContain('小梅');
      const heard = { ...gu, recordings: [witness] };
      expect(chooseAct5DialogueOption(heard, 'say_mei').activeDialogueId).toBe('ACT5_GU_MOTHER');
    }
  });

  it('keeps a selected clip local until reported, and never promotes a missing clip or proof', () => {
    const yard = atBarrier('ACT5_GU_PA');
    expect(attemptAct5Escape({ ...yard, policeCall: null }).ending).toBe('none');
    expect(attemptAct5Escape({ ...yard, priority: null }).ending).toBe('act5_dawn_witness');
    expect(attemptAct5Escape({ ...yard, recordings: [] }).ending).toBe('act5_dawn_witness');
    expect(attemptAct5Escape({ ...yard, evidence: [] }).ending).toBe('act5_dawn_witness');
    const game = { ...createInitialGameState(), expansion: { act5: yard } };
    expect(cueStatement(game, null)).toBe(game);
    const lost = { ...yard, ending: 'act5_hushed_disappearance' as const, hushCause: 'caught' as const };
    expect(reportedClip({ ...lost, policeCall: null })).toBeUndefined();
    expect(reportedClip(lost)).toBe('ACT5_GU_PA');
    expect(getAct5EndingScene(lost)?.lines).not.toContain(STATEMENTS.ACT5_GU_PA.coda);
    const dawn = attemptAct5Escape({ ...yard, route: 'SEAL_BOTH', policeCall: null });
    expect(reportedClip(dawn)).toBe('ACT5_GU_PA');
  });
});

describe('case file and V2 continuity', () => {
  afterEach(() => vi.unstubAllGlobals());
  function slot() {
    let raw: string | null = null;
    vi.stubGlobal('localStorage', { getItem: () => raw, setItem: (_: string, value: string) => { raw = value; },
      removeItem: () => { raw = null; } });
  }

  it('checks both the heard line and the proof before saving a selection underground', () => {
    slot();
    const id = 'ACT1_CHEN_INTRO';
    const start = createInitialGameState();
    const heard = startDialogue(start, id);
    const proof = discoverDocument(start, 'DOC-ORDER');
    expect(cueStatement(heard, id, 'DOC-ORDER')).toBe(heard);
    expect(cueStatement(proof, id, 'DOC-ORDER')).toBe(proof);
    const both = discoverDocument(heard, 'DOC-ORDER');
    const cued = cueStatement(both, id, 'DOC-ORDER');
    expect(saveGameState(cued)).toBe(true);
    expect(saveGameState({ ...heard, expansion: cued.expansion })).toBe(false);
    expect(saveGameState({ ...proof, expansion: cued.expansion })).toBe(false);
    expect(loadGameState()?.expansion?.act5?.priority).toBe(id);
    expect(recordedStatements(cued)).toEqual([id]);
    expect(cueStatement(cued, null).expansion?.act5?.priority).toBeNull();
  });

  it('does not reopen an underground radio dialogue when returning from the yard', () => {
    const game = { ...createInitialGameState(), act: 4 as const, bulkheadChoice: 'SEAL_CHEN' as const };
    expect(startDialogue(game, 'ACT4_FINAL_STANDOFF_CHEN')).toBe(game);
    const outside = { ...game, expansion: { act5: atBarrier('ACT5_GU_PA') } };
    expect(startDialogue(outside, 'ACT4_FINAL_STANDOFF_SHEN')).toBe(outside);
  });

  it('recovers only documented replies from legacy V2, clearing the stale radio on the surface', () => {
    slot();
    const old = startDialogue(createInitialGameState(), 'ACT1_CHEN_INTRO');
    const yard = createInitialAct5State();
    delete yard.recordings;
    delete yard.priority;
    yard.route = 'SEAL_CHEN';
    yard.active = true;
    yard.shenOutcome = 'waiting';
    yard.activeDialogueId = 'ACT5_SHEN_PHOTO';
    expect(saveGameState({ ...old, currentRoom: 'SUR-08', expansion: { act5: yard } })).toBe(true);
    const restored = loadGameState({ withExpansion: true })!;
    expect(restored.activeDialogueId).toBeNull();
    expect(restored.expansion.act5.activeDialogueId).toBe('ACT5_SHEN_PHOTO');
    expect(recordedStatements(restored)).toEqual(['ACT1_CHEN_INTRO', 'ACT5_SHEN_PHOTO']);
    expect(saveGameState(restored)).toBe(true);
    restored.expansion.act5.recordings?.push('ACT5_GU_POSTER');
    expect(saveGameState(restored)).toBe(false);
  });

  it('does not disclose the second source when only one document is present', () => {
    function entry(id: string, ...discoveredEvidence: EvidenceId[]) {
      return describeTruth(CORE_TRUTHS.find(t => t.id === id)!, { ...createInitialGameState(), discoveredEvidence });
    }
    expect(entry('shen_guilt', 'DOC-PHOTO').text).not.toContain('沈岚');
    expect(entry('shen_guilt', 'CLUE-PHOTO-REFLECTION').text).not.toMatch(/收款|手印|十四|14/);
    expect(entry('shen_guilt', 'DOC-LEDGER').text).not.toMatch(/04|扣皮带/);
    expect(entry('shen_guilt', 'DOC-LEDGER', 'CLUE-PHOTO-REFLECTION').confirmed).toBe(true);
    expect(entry('chen_fake', 'CLUE-ZHOU-DEAD').text).not.toMatch(/烫伤|陈默/);
    expect(entry('chen_fake', 'CLUE-ZHOU-DEAD', 'DOC-MEDICAL').confirmed).toBe(true);
  });
});
