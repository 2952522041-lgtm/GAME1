import { EXPANSION_DIALOGUES, type ExpansionEvidenceId } from '../data/expansionData';
import { DIALOGUES } from '../data/storyData';
import { isStatement, STATEMENTS, type StatementId } from '../data/testimonies';
import type { GameState } from '../types';
import { createInitialAct5State } from './act5Engine';
import { getCaseDiscoveries } from './caseFile';

export function recordedStatements(game: GameState): StatementId[] {
  const yard = game.expansion?.act5?.recordings ?? [];
  return [...new Set([...game.seenDialogues.filter(isStatement), ...yard])];
}

export function transcript(id: StatementId) {
  return EXPANSION_DIALOGUES[id] ?? DIALOGUES[id];
}

/** Preserve the lead-in to a slip of the tongue. Never infer a question when several different ones lead here. */
export function recordedPrompt(id: StatementId): string | undefined {
  if (transcript(id).speaker !== 'GU') return;
  const prompts = new Set(Object.values(EXPANSION_DIALOGUES)
    .flatMap(node => node.choices.filter(choice => choice.nextNodeId === id).map(choice => choice.text)));
  if (prompts.size === 1) return [...prompts][0];
}

/** One clip is cued, the others remain on the device. Once an operator hears it the report is final. */
export function cueStatement(game: GameState, id: StatementId | null, proof?: ExpansionEvidenceId): GameState {
  const yard = game.expansion?.act5 ?? createInitialAct5State();
  if (game.ending !== 'none' || yard.ending !== 'none' || yard.policeCall || (yard.priority ?? null) === id) return game;
  if (id && (!recordedStatements(game).includes(id) || STATEMENTS[id].proof !== proof
    || !getCaseDiscoveries(game).evidence.includes(proof))) return game;
  return { ...game, expansion: { ...game.expansion, act5: { ...yard, priority: id } } };
}

// A document and its UV detail (or a tape and its transcript) cannot be competing answers.
const sources: Partial<Record<ExpansionEvidenceId, ExpansionEvidenceId>> = {
  'CLUE-PHOTO-REFLECTION': 'DOC-PHOTO', 'CLUE-CHEN-LEFT-HAND': 'DOC-MEDICAL',
  'CLUE-ZHOU-DEAD': 'ITEM-ZHOU-REMAINS', 'CLUE-SCRATCH-STASH': 'DOC-SCRATCH',
  'CLUE-WANG-TAPE': 'TAPE-WANG', 'CLUE-2001-TAPE': 'TAPE-2001',
  'CLUE-ZHAO-VOICE': 'TAPE-ZHAO', 'CLUE-GATE-NUMBER': 'DOC-LOFT-LOG',
};

/** Present a short lineup of owned exhibits. Never advertise a missing item by its name. */
export function lineup(id: StatementId, owned: readonly ExpansionEvidenceId[]) {
  const proof = STATEMENTS[id].proof;
  if (!owned.includes(proof)) return [];
  const bySource = new Map<ExpansionEvidenceId, ExpansionEvidenceId>();
  for (const item of owned) {
    if (item === 'CLUE-GU-CALL' || item === 'CLUE-110-CALLED') continue;
    const source = sources[item] ?? item;
    if (item === proof || !bySource.has(source)) bySource.set(source, item);
  }
  const choices = [...bySource.values()];
  const at = choices.indexOf(proof);
  const start = Math.max(0, Math.min(choices.length - 4, at - (Object.keys(STATEMENTS).indexOf(id) % 4)));
  return choices.slice(start, start + 4);
}
