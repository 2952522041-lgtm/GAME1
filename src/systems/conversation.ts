import { EXPANSION_DIALOGUES, getExpansionDialogueChoices } from '../data/expansionData';
import type { GameState } from '../types';
import { chooseAct5DialogueOption, getAct5DialogueChoices } from './act5Engine';
import { createInitialLoftState, getLoftConfrontation, getLoftDialogueContext } from './loftEngine';
import { chooseDialogueOption, getAvailableDialogueChoices } from './storyEngine';

const emptyLoft = createInitialLoftState();

/** The caller on the phone has its own display. A face-to-face conversation uses the same dock as the radio. */
export function dockDialogue(game: GameState) {
  const yard = game.expansion?.act5;
  if (!yard?.active) return game.activeDialogueId;
  const id = yard.activeDialogueId;
  return id && EXPANSION_DIALOGUES[id]?.channel === 'face_to_face' ? id : null;
}

export function dialogueChoices(game: GameState) {
  const yard = game.expansion?.act5;
  if (yard?.active) return getAct5DialogueChoices(yard);
  const id = game.activeDialogueId;
  const loft = game.expansion?.loft ?? emptyLoft;
  if (id && EXPANSION_DIALOGUES[id]) return getExpansionDialogueChoices(id, getLoftDialogueContext(loft, game));
  const choices = getAvailableDialogueChoices(game);
  if (!loft.playerInLoft && (id === 'ACT4_FINAL_STANDOFF_CHEN' || id === 'ACT4_FINAL_STANDOFF_SHEN')) {
    const branch = getLoftConfrontation(loft, game, id === 'ACT4_FINAL_STANDOFF_CHEN' ? 'CHEN' : 'SHEN');
    if (branch) return [...choices, { id: 'ask_loft', text: '说说北阁留下的东西。', nextNodeId: branch }];
  }
  return choices;
}

function enterLoftReply(game: GameState, id: string | null): GameState {
  const seen = game.seenDialogues;
  return { ...game, activeDialogueId: id, seenDialogues: id && !seen.includes(id) ? [...seen, id] : seen };
}

export function speakThroughGrille(game: GameState) {
  const loft = game.expansion?.loft;
  const id = loft && !loft.playerInLoft && getLoftConfrontation(loft, game, 'CHEN');
  return id ? enterLoftReply(game, id) : game;
}

/** Keyboard, pointer and phone choices all pass through the same transition. No sound or UI side effects. */
export function resolveConversation(game: GameState, choiceId: string) {
  const yard = game.expansion?.act5;
  const response = (state: GameState) => ({ state, angerBurst: false, triggeredBlackout: false });
  if (yard?.active) {
    const act5 = chooseAct5DialogueOption(yard, choiceId);
    return response(act5 === yard ? game : { ...game, expansion: { ...game.expansion, act5 } });
  }
  const id = game.activeDialogueId;
  if (choiceId === 'ask_loft' || (id && EXPANSION_DIALOGUES[id])) {
    const choice = dialogueChoices(game).find(c => c.id === choiceId);
    return response(choice ? enterLoftReply(game, choice.nextNodeId ?? null) : game);
  }
  return chooseDialogueOption(game, choiceId);
}
