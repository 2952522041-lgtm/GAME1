import {
  CONTRADICTIONS, DIALOGUES, DOCUMENTS, HINT_TIERS, POWER_ZONES, STORY_CONSTANTS, TAPES,
  type StoryDialogueChoice,
} from '../data/storyData';
import type {
  BulkheadChoice, DocumentId, EvidenceId, GameState, KeyItemId, PowerZoneId, StoryAct,
  TapeId, TapePlaybackMode,
} from '../types';

export const SAVE_VERSION = 2;
export const OVERLOAD_TRIP_SEC = 5;
export const BLACKOUT_DURATION_SEC = 28;

export function createInitialGameState(): GameState {
  return {
    version: SAVE_VERSION, started: false, elapsedSec: 0, act: 1, currentRoom: 'CR-01',
    playerPos: [0, 1.65, 2.2], playerYaw: 0, playerPitch: 0, flashlightMode: 'off', battery: 100,
    zones: {
      ZONE_CORRIDOR: POWER_ZONES.ZONE_CORRIDOR.defaultOn, ZONE_DORM_ARC: POWER_ZONES.ZONE_DORM_ARC.defaultOn,
      ZONE_ISO: POWER_ZONES.ZONE_ISO.defaultOn, ZONE_EXIT_VALVE: POWER_ZONES.ZONE_EXIT_VALVE.defaultOn,
    },
    discoveredDocuments: [], uvScannedDocuments: [], collectedTapes: [], decodedTapes: [], keyItems: [],
    discoveredEvidence: [], solvedContradictions: [], dormLockerUnlocked: false, archiveCabinetUnlocked: false,
    secretStashOpened: false, wheelMountedOnExit: false, bulkheadChoice: 'none', chenTrust: 0, shenTrust: 0,
    seenDialogues: [], activeDialogueId: null, hintLevelsUnlocked: {}, ending: 'none', notes: '',
    horror: {
      dread: 0, noiseDb: 20, peakDread: 0, blackoutActive: false, blackoutRemainingSec: 0,
      overloadTimerSec: 0, windowFigureAlpha: 0, windowFigureClose: false, cmosGlitch: 0,
      injuries: 0, heartbeatIntensity: 0, slotNoteSlid: false, bloodTrailDiscovered: false,
      act3Triggered: false, act3Survived: false,
      stalker: {
        active: false, phase: 'dormant', position: [5.8, 0, 0], yaw: Math.PI / 2,
        patrolTimerSec: 0, detection: 0, alertReason: '', doorBangTimerSec: 0,
      },
    },
  };
}

function add<T>(items: T[], ...newItems: T[]): T[] {
  const missing = newItems.filter(item => !items.includes(item));
  return missing.length ? [...items, ...missing] : items;
}

export function getActiveZoneCount(zones: GameState['zones']): number {
  return Object.values(zones).filter(Boolean).length;
}
export function isPowerOverloaded(zones: GameState['zones']): boolean {
  return getActiveZoneCount(zones) > STORY_CONSTANTS.maxSafeZones;
}
export function isZonePowered(state: GameState, zoneId: PowerZoneId): boolean {
  return !state.horror.blackoutActive && state.zones[zoneId];
}
export function togglePowerZone(state: GameState, zoneId: PowerZoneId): GameState {
  if (state.ending !== 'none' || state.horror.blackoutActive) return state;
  const zones = { ...state.zones, [zoneId]: !state.zones[zoneId] };
  const horror = !isPowerOverloaded(zones) && state.horror.overloadTimerSec > 0
    ? { ...state.horror, overloadTimerSec: 0 } : state.horror;
  return { ...state, zones, horror };
}

export function advanceStoryAct(state: GameState): GameState {
  if (state.ending !== 'none') return state;
  let milestone: StoryAct = 1;
  if (state.horror.act3Survived) milestone = 4;
  else if (state.horror.act3Triggered) milestone = 3;
  else if (state.discoveredEvidence.includes('DOC-SLOT-NOTE') || state.discoveredEvidence.includes('CLUE-ZHOU-DEAD')) milestone = 2;
  return milestone > state.act ? { ...state, act: milestone } : state;
}

function enterNode(state: GameState, id: string): GameState {
  return { ...state, activeDialogueId: id, seenDialogues: add(state.seenDialogues, id) };
}

export function discoverDocument(state: GameState, docId: DocumentId): GameState {
  if (state.ending !== 'none' || state.discoveredDocuments.includes(docId)) return state;
  if ((docId === 'DOC-LETTER' && !state.dormLockerUnlocked) || (docId === 'DOC-PHOTO' && !state.archiveCabinetUnlocked)
    || (docId === 'DOC-LEDGER' && !state.secretStashOpened)) return state;
  const next = advanceStoryAct({
    ...state, discoveredDocuments: add(state.discoveredDocuments, docId),
    discoveredEvidence: add(state.discoveredEvidence, ...DOCUMENTS[docId].unlocksEvidence),
  });
  if (docId === 'ITEM-ZHOU-REMAINS' && !next.horror.act3Triggered) return startDialogue(next, 'ACT2_CHEN_PUMP_CALL');
  if (docId === 'DOC-SLOT-NOTE' && next.activeDialogueId === null && !next.seenDialogues.includes('ACT1_SHEN_SLOT')) {
    return startDialogue(next, 'ACT1_SHEN_SLOT');
  }
  return next;
}

export function inspectDocumentBack(state: GameState, docId: DocumentId): GameState {
  if (state.ending !== 'none' || !state.discoveredDocuments.includes(docId)) return state;
  const evidence = add(state.discoveredEvidence, ...DOCUMENTS[docId].backUnlocksEvidence ?? []);
  return evidence === state.discoveredEvidence ? state : { ...state, discoveredEvidence: evidence };
}
export function uvScanDocument(state: GameState, docId: DocumentId): GameState {
  if (state.ending !== 'none' || !state.discoveredDocuments.includes(docId) || state.uvScannedDocuments.includes(docId)) return state;
  return {
    ...state, uvScannedDocuments: add(state.uvScannedDocuments, docId),
    discoveredEvidence: add(state.discoveredEvidence, ...DOCUMENTS[docId].uvUnlocksEvidence ?? []),
  };
}
export function discoverBloodTrail(state: GameState): GameState {
  if (state.ending !== 'none' || state.horror.bloodTrailDiscovered) return state;
  return {
    ...state, discoveredEvidence: add(state.discoveredEvidence, 'CLUE-BLOOD-TRAIL-UV'),
    horror: { ...state.horror, bloodTrailDiscovered: true },
  };
}

export function collectTape(state: GameState, tapeId: TapeId): GameState {
  if (state.ending !== 'none' || state.collectedTapes.includes(tapeId)) return state;
  return { ...state, collectedTapes: add(state.collectedTapes, tapeId), discoveredEvidence: add(state.discoveredEvidence, tapeId) };
}
export function evaluateTapePlayback(tapeId: TapeId, mode: TapePlaybackMode): boolean {
  const required = TAPES[tapeId].requiredMode;
  return mode.speed === required.speed && mode.reverse === required.reverse;
}
export function applyTapeDecode(state: GameState, tapeId: TapeId, mode: TapePlaybackMode): GameState {
  if (state.ending !== 'none' || !isZonePowered(state, 'ZONE_DORM_ARC') || !state.collectedTapes.includes(tapeId)
    || state.decodedTapes.includes(tapeId) || !evaluateTapePlayback(tapeId, mode)) return state;
  const next = {
    ...state, decodedTapes: add(state.decodedTapes, tapeId),
    discoveredEvidence: add(state.discoveredEvidence, TAPES[tapeId].unlocksEvidence),
  };
  return tapeId === 'TAPE-WANG' ? triggerAct3Blackout(next) : next;
}

export function collectKeyItem(state: GameState, itemId: KeyItemId): GameState {
  if (state.ending !== 'none' || state.keyItems.includes(itemId)) return state;
  if ((itemId === 'ITEM-ARC-KEY' && !state.dormLockerUnlocked) || (itemId === 'ITEM-WHEEL-BACKUP' && !state.secretStashOpened)) return state;
  return { ...state, keyItems: add(state.keyItems, itemId) };
}
export function tryUnlockDormLocker(state: GameState, code: string): GameState {
  if (state.ending !== 'none' || state.dormLockerUnlocked || code !== STORY_CONSTANTS.dormLockerCode) return state;
  return collectKeyItem({ ...state, dormLockerUnlocked: true }, 'ITEM-ARC-KEY');
}
export function tryUnlockArchiveCabinet(state: GameState, code?: string): GameState {
  if (state.ending !== 'none' || state.archiveCabinetUnlocked) return state;
  return code === STORY_CONSTANTS.archiveCabinetCode || state.keyItems.includes('ITEM-ARC-KEY')
    ? { ...state, archiveCabinetUnlocked: true } : state;
}
export function tryOpenSecretStash(state: GameState): GameState {
  if (state.ending !== 'none' || state.secretStashOpened || !state.discoveredEvidence.includes('CLUE-SCRATCH-STASH')) return state;
  const opened = discoverDocument({ ...state, secretStashOpened: true }, 'DOC-LEDGER');
  return collectKeyItem(opened, 'ITEM-WHEEL-BACKUP');
}

export function tryLinkContradiction(state: GameState, evA: EvidenceId, evB: EvidenceId): GameState {
  if (state.ending !== 'none' || !state.discoveredEvidence.includes(evA) || !state.discoveredEvidence.includes(evB)) return state;
  const link = CONTRADICTIONS.find(({ evidenceA, evidenceB, alternateEvidenceB }) =>
    (evA === evidenceA && (evB === evidenceB || evB === alternateEvidenceB))
    || (evB === evidenceA && (evA === evidenceB || evA === alternateEvidenceB)));
  if (!link || state.solvedContradictions.includes(link.id)) return state;
  return { ...state, solvedContradictions: add(state.solvedContradictions, link.id) };
}

/** Commit the dialogue, cut and patrol in one saveable transition. The director emits the first footfall on its next tick. */
export function triggerAct3Blackout(state: GameState): GameState {
  if (state.ending !== 'none' || state.horror.act3Triggered) return state;
  const dread = Math.min(100, state.horror.dread + 32);
  return enterNode(advanceStoryAct({
    ...state, zones: { ZONE_CORRIDOR: false, ZONE_DORM_ARC: false, ZONE_ISO: false, ZONE_EXIT_VALVE: false },
    horror: {
      ...state.horror, dread, peakDread: Math.max(state.horror.peakDread, dread), cmosGlitch: 1,
      act3Triggered: true, blackoutActive: true, blackoutRemainingSec: BLACKOUT_DURATION_SEC, overloadTimerSec: 0,
      stalker: { active: true, phase: 'approaching', position: [5.8, 0, 0], yaw: Math.PI / 2,
        patrolTimerSec: 0, doorBangTimerSec: 0, detection: 0, alertReason: '北阁的检修梯响了。' },
    },
  }), 'ACT3_CHEN_UNMASKED');
}

function canUnmaskChen(state: GameState): boolean {
  return state.discoveredEvidence.includes('CLUE-WANG-TAPE')
    || (state.discoveredEvidence.includes('CLUE-ZHOU-DEAD') && state.discoveredEvidence.includes('CLUE-CHEN-LEFT-HAND'));
}
export function startDialogue(state: GameState, nodeId: string): GameState {
  if (state.ending !== 'none' || !Object.hasOwn(DIALOGUES, nodeId) || state.activeDialogueId === nodeId) return state;
  const node = DIALOGUES[nodeId];
  if (node.triggersBlackout) return canUnmaskChen(state) ? triggerAct3Blackout(state) : state;
  if (node.act > state.act || (node.act < 3 && state.horror.act3Triggered)) return state;
  if ((node.speaker === 'SHEN' && node.act >= 3) && !state.horror.act3Survived) return state;
  if (nodeId === 'ACT2_CHEN_PUMP_CALL' && !state.discoveredEvidence.includes('CLUE-ZHOU-DEAD')) return state;
  if (nodeId === 'ACT1_SHEN_SLOT' && !state.horror.slotNoteSlid && !state.discoveredDocuments.includes('DOC-SLOT-NOTE')) return state;
  return enterNode(state, nodeId);
}

export function getAvailableDialogueChoices(state: GameState): StoryDialogueChoice[] {
  if (state.ending !== 'none' || !state.activeDialogueId) return [];
  return DIALOGUES[state.activeDialogueId].choices.filter(choice =>
    (!choice.requiresEvidence || state.discoveredEvidence.includes(choice.requiresEvidence))
    && (!choice.requiresAnyEvidence || choice.requiresAnyEvidence.some(id => state.discoveredEvidence.includes(id)))
    && (!choice.requiresContradiction || state.solvedContradictions.includes(choice.requiresContradiction))
    && (!choice.triggersBlackout || canUnmaskChen(state)));
}
export function chooseDialogueOption(state: GameState, choiceId: string): {
  state: GameState; triggeredBlackout: boolean; angerBurst: boolean;
} {
  const choice = getAvailableDialogueChoices(state).find(option => option.id === choiceId);
  if (!choice) return { state, triggeredBlackout: false, angerBurst: false };
  const trust = (prior: number, delta = 0) => Math.max(-100, Math.min(100, prior + delta));
  let next: GameState = {
    ...state, activeDialogueId: null,
    chenTrust: trust(state.chenTrust, choice.chenTrustDelta), shenTrust: trust(state.shenTrust, choice.shenTrustDelta),
  };
  if (choice.unlocksEvidence) {
    if (Object.hasOwn(DOCUMENTS, choice.unlocksEvidence)) next = discoverDocument(next, choice.unlocksEvidence as DocumentId);
    else next = { ...next, discoveredEvidence: add(next.discoveredEvidence, choice.unlocksEvidence) };
  }
  if (choice.triggersBlackout) next = triggerAct3Blackout(next);
  else if (choice.nextNodeId) next = enterNode(next, choice.nextNodeId);
  return { state: next, triggeredBlackout: !state.horror.act3Triggered && next.horror.act3Triggered, angerBurst: choice.angerBurst === true };
}

export function canSealBoth(state: GameState): boolean {
  const evidence = state.discoveredEvidence;
  return (evidence.includes('CLUE-ZHOU-DEAD') || evidence.includes('CLUE-WANG-TAPE'))
    && (evidence.includes('CLUE-PHOTO-REFLECTION') || evidence.includes('DOC-LEDGER'));
}
export function chooseBulkheadSeal(state: GameState, choice: BulkheadChoice): GameState {
  if (state.ending !== 'none' || state.act !== 4 || state.bulkheadChoice !== 'none' || choice === 'none') return state;
  if (choice === 'SEAL_BOTH' && !canSealBoth(state)) return state;
  const response = { SEAL_SHEN: 'ACT4_SEALED_SHEN', SEAL_CHEN: 'ACT4_SEALED_CHEN', SEAL_BOTH: 'ACT4_SEALED_BOTH' };
  return enterNode({ ...state, bulkheadChoice: choice }, response[choice]);
}
export function mountExitWheel(state: GameState): GameState {
  if (state.ending !== 'none' || state.wheelMountedOnExit
    || !(state.keyItems.includes('ITEM-WHEEL-MAIN') || state.keyItems.includes('ITEM-WHEEL-BACKUP'))) return state;
  return { ...state, wheelMountedOnExit: true };
}
export function attemptExitEscape(state: GameState): GameState {
  if (state.ending !== 'none' || !state.wheelMountedOnExit || !isZonePowered(state, 'ZONE_EXIT_VALVE') || state.bulkheadChoice === 'none') return state;
  const endings = { SEAL_SHEN: 'bad_freed_killer', SEAL_CHEN: 'true_dawn_escape', SEAL_BOTH: 'secret_seal_both' } as const;
  // On the evidence-only route Shen passes her copy through the hatch.
  const leaving = state.bulkheadChoice === 'SEAL_CHEN' ? collectTape(state, 'TAPE-WANG') : state;
  return { ...leaving, activeDialogueId: null, ending: endings[state.bulkheadChoice] };
}
export function unlockNextHintTier(state: GameState, hintId: string): GameState {
  if (state.ending !== 'none' || !HINT_TIERS.some(hint => hint.id === hintId)) return state;
  const tier = state.hintLevelsUnlocked[hintId] ?? 0;
  return tier < 3 ? { ...state, hintLevelsUnlocked: { ...state.hintLevelsUnlocked, [hintId]: tier + 1 } } : state;
}
