import { CONTRADICTIONS, CORE_TRUTHS, EVIDENCE_CATALOG } from '../data/storyData';
import { ACT5_CALL_CLUES, EXPANSION_CONTRADICTIONS, EXPANSION_DOCUMENTS, EXPANSION_ITEMS, EXPANSION_TAPES,
  type ExpansionDocumentId, type ExpansionEvidenceId } from '../data/expansionData';
import type { GameState, PlayableRoomId } from '../types';
import { createInitialLoftState, getLoftDialogueContext } from './loftEngine';
import { matchesEvidencePair, tryLinkContradiction } from './storyEngine';

function docCard(id: ExpansionDocumentId) {
  const { roomId, title, summary } = EXPANSION_DOCUMENTS[id];
  return { id, roomId, title, category: '文书', detail: summary };
}

function itemCard(id: keyof typeof EXPANSION_ITEMS) {
  const roomId: PlayableRoomId = id === 'ITEM-PLAYER-PHONE' ? 'GATE-09' : 'LOFT-08';
  return { id, roomId, category: '实物', ...EXPANSION_ITEMS[id] };
}

const zhao = EXPANSION_TAPES['TAPE-ZHAO'];
export const CASE_CARDS = {
  ...EVIDENCE_CATALOG,
  ...ACT5_CALL_CLUES,
  'DOC-ZHAO-NOTES': docCard('DOC-ZHAO-NOTES'),
  'DOC-GU-DISPATCH': docCard('DOC-GU-DISPATCH'),
  'DOC-LOFT-LOG': docCard('DOC-LOFT-LOG'),
  'DOC-GU-STUB': docCard('DOC-GU-STUB'),
  'ITEM-PLAYER-PHONE': itemCard('ITEM-PLAYER-PHONE'),
  'ITEM-GATE-KEY': itemCard('ITEM-GATE-KEY'),
  'ITEM-BLUE-TICKET': itemCard('ITEM-BLUE-TICKET'),
  'TAPE-ZHAO': { id: zhao.id, roomId: zhao.roomId, title: '09.11 赵 · 白胶布磁带', category: '磁带', detail: zhao.normalTranscript },
  'CLUE-ZHAO-VOICE': { id: 'CLUE-ZHAO-VOICE', roomId: 'LOFT-08', title: '赵师傅留下的原声', category: '听辨', detail: zhao.decodedTranscript },
  'CLUE-GATE-NUMBER': { id: 'CLUE-GATE-NUMBER', roomId: 'LOFT-08', title: '山口值班亭的电话与平面图', category: '紫外显影',
    detail: EXPANSION_DOCUMENTS['DOC-LOFT-LOG'].uvBackText![0] },
} as const satisfies Record<ExpansionEvidenceId, { id: string; title: string; category: string; roomId: PlayableRoomId; detail: string }>;

export const loftCardCount = Object.values(CASE_CARDS).filter(c => c.roomId === 'LOFT-08').length;
export const fiveActCardCount = Object.keys(CASE_CARDS).length;

export function evidenceRoom(state: GameState, id: ExpansionEvidenceId): PlayableRoomId {
  const act5 = state.expansion?.act5;
  if (id === 'CLUE-110-CALLED' && act5?.policeCall === 'ridge_signal') return 'SUR-08';
  if (id === 'ITEM-GATE-KEY' && act5?.shenOutcome === 'traded_key'
    && !state.expansion?.loft?.collectedLoftItems.includes(id)) return 'SUR-08';
  return CASE_CARDS[id].roomId;
}

export type CaseLink = Omit<typeof CONTRADICTIONS[number], 'evidenceA' | 'evidenceB'> & {
  evidenceA: ExpansionEvidenceId;
  evidenceB: ExpansionEvidenceId;
};
export const allLinks: CaseLink[] = [...CONTRADICTIONS, ...EXPANSION_CONTRADICTIONS];
export const baseRooms: PlayableRoomId[] = ['CR-01', 'COR-02', 'PWR-03', 'DOR-04', 'ARC-05', 'ISO-06', 'DUCT-07'];

export function getCaseDiscoveries(game: GameState) {
  const context = getLoftDialogueContext(game.expansion?.loft ?? createInitialLoftState(), game);
  const yard = game.expansion?.act5;
  return {
    evidence: [...new Set([...context.evidence, ...(yard?.evidence ?? [])])],
    solvedContradictions: [...new Set([...context.solvedContradictions, ...(yard?.solvedContradictions ?? [])])],
  };
}

/** Both the evidence board and the recorder use the same run-local inventory, including return visits. */
export function compareEvidence(state: GameState, a: ExpansionEvidenceId, b: ExpansionEvidenceId) {
  const facts = getCaseDiscoveries(state);
  const link = allLinks.find(c => matchesEvidencePair(c, a, b));
  if (!link || !facts.evidence.includes(a) || !facts.evidence.includes(b)) return { state, matched: false };
  const alreadySolved = facts.solvedContradictions.includes(link.id);
  const core = (id: ExpansionEvidenceId): id is keyof typeof EVIDENCE_CATALOG => Object.hasOwn(EVIDENCE_CATALOG, id);
  const next = !alreadySolved && core(a) && core(b) ? tryLinkContradiction(state, a, b) : state;
  return { state: next, matched: alreadySolved || next !== state, alreadySolved, title: link.title };
}

export function describeTruth(truth: typeof CORE_TRUTHS[number], state: GameState) {
  if (!truth.isUnlocked(state)) return { confirmed: false, text: '未查明 · 待补证物与录音。' };
  const pending = truth.openQuestion(state);
  return { confirmed: pending === null, text: pending ?? truth.summary };
}
