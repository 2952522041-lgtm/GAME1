import {
  CONTRADICTIONS, DIALOGUES, DOCUMENTS, HINT_TIERS, ORDER_BACK_READING_ID, POWER_ZONES, STORY_CONSTANTS, TAPES,
  type StoryDialogueChoice,
} from '../data/storyData';
import { EXPANSION_HINTS } from '../data/expansionData';
import type {
  ArtifactSide, BulkheadChoice, DocumentId, EvidenceId, GameState, KeyItemId, PowerZoneId, StalkerState, StoryAct,
  TapeId, TapePlaybackMode,
} from '../types';

export const SAVE_VERSION = 2;
export const OVERLOAD_TRIP_SEC = 5;
export const BLACKOUT_DURATION_SEC = 28;
export const HORROR_TIMING = {
  pumpBlackoutSec: 2.6, dormRattleSec: 2.4, corridorLanternSec: 2.8,
  firstPatrolDelaySec: 24, patrolDurationSec: 18, patrolCooldownSec: 26, finalChaseDelaySec: 9,
} as const;

function restingStalker(): StalkerState {
  return {
    active: false, phase: 'dormant', position: [5.8, 0, 0], yaw: Math.PI / 2,
    patrolTimerSec: 0, detection: 0, alertReason: '', doorBangTimerSec: 0, nextWaveSec: 0, peekingRoom: null,
  };
}

export function createInitialGameState(): GameState {
  return {
    version: SAVE_VERSION, started: false, elapsedSec: 0, act: 1, currentRoom: 'CR-01',
    playerPos: [0, 1.65, 2.2], playerYaw: 0, playerPitch: 0, flashlightMode: 'off', battery: 100,
    hidingSpotId: null, breathReserve: 1, breathGaspSec: 0, loftVisited: false,
    zones: {
      ZONE_CORRIDOR: POWER_ZONES.ZONE_CORRIDOR.defaultOn, ZONE_DORM_ARC: POWER_ZONES.ZONE_DORM_ARC.defaultOn,
      ZONE_ISO: POWER_ZONES.ZONE_ISO.defaultOn, ZONE_EXIT_VALVE: POWER_ZONES.ZONE_EXIT_VALVE.defaultOn,
    },
    discoveredDocuments: [], viewedDocumentBacks: [], uvScannedDocuments: [], collectedTapes: [], decodedTapes: [], keyItems: [],
    discoveredEvidence: [], solvedContradictions: [], dormLockerUnlocked: false, archiveCabinetUnlocked: false,
    secretStashOpened: false, wheelMountedOnExit: false, bulkheadChoice: 'none', chenTrust: 0, shenTrust: 0,
    seenDialogues: [], activeDialogueId: null, hintLevelsUnlocked: {}, ending: 'none', notes: '',
    horror: {
      dread: 0, noiseDb: 20, peakDread: 0, blackoutActive: false, blackoutRemainingSec: 0,
      overloadTimerSec: 0, windowFigureAlpha: 0, windowFigureClose: false, cmosGlitch: 0,
      injuries: 0, heartbeatIntensity: 0, slotNoteSlid: false, bloodTrailDiscovered: false,
      act3Triggered: false, act3Survived: false,
      pumpScareDone: false, dormScareDone: false, corridorFlashDone: false, escapeAlarmActive: false,
      pumpBlackoutSec: 0, dormRattleSec: 0, corridorLanternSec: 0, stalker: restingStalker(),
    },
  };
}

function add<T>(items: T[], ...newItems: T[]): T[] {
  const missing = newItems.filter(item => !items.includes(item));
  return missing.length ? [...items, ...missing] : items;
}

export function resolveDiscoveredContradictions(state: GameState): GameState {
  const found = state.discoveredEvidence;
  const matches = CONTRADICTIONS.filter(link => found.includes(link.evidenceA)
    && (found.includes(link.evidenceB) || (link.alternateEvidenceB && found.includes(link.alternateEvidenceB))));
  const solved = add(state.solvedContradictions, ...matches.map(link => link.id));
  return solved === state.solvedContradictions ? state : { ...state, solvedContradictions: solved };
}

function withEvidence(state: GameState, ...ids: EvidenceId[]): GameState {
  const found = add(state.discoveredEvidence, ...ids);
  return found === state.discoveredEvidence ? state : resolveDiscoveredContradictions({ ...state, discoveredEvidence: found });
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
  let horror = state.horror;
  if (docId === 'ITEM-ZHOU-REMAINS' || docId === 'ITEM-HARDHAT') {
    const pump = docId === 'ITEM-ZHOU-REMAINS';
    const dread = Math.min(100, horror.dread + (pump ? 22 : 18));
    horror = {
      ...horror, dread, peakDread: Math.max(horror.peakDread, dread),
      ...(pump ? { pumpScareDone: true, pumpBlackoutSec: HORROR_TIMING.pumpBlackoutSec }
        : { dormScareDone: true, dormRattleSec: HORROR_TIMING.dormRattleSec }),
    };
  }
  const next = advanceStoryAct(withEvidence({ ...state, horror, discoveredDocuments: add(state.discoveredDocuments, docId) },
    ...DOCUMENTS[docId].unlocksEvidence));
  if (docId === 'ITEM-ZHOU-REMAINS' && !next.horror.act3Triggered) return startDialogue(next, 'ACT2_CHEN_PUMP_CALL');
  if (docId === 'DOC-SLOT-NOTE' && next.activeDialogueId === null && !next.seenDialogues.includes('ACT1_SHEN_SLOT')) {
    return startDialogue(next, 'ACT1_SHEN_SLOT');
  }
  return next;
}

export function inspectDocumentBack(state: GameState, docId: DocumentId): GameState {
  if (state.ending !== 'none' || !state.discoveredDocuments.includes(docId)) return state;
  const backs = add(state.viewedDocumentBacks, docId);
  const next = withEvidence(backs === state.viewedDocumentBacks ? state : { ...state, viewedDocumentBacks: backs },
    ...DOCUMENTS[docId].backUnlocksEvidence ?? []);
  // The inspector shows the same passage as turning the sheet over during a call.
  if (docId === 'DOC-ORDER' && !state.seenDialogues.includes(ORDER_BACK_READING_ID)) {
    return { ...next, seenDialogues: [...next.seenDialogues, ORDER_BACK_READING_ID] };
  }
  return next;
}
export function isDocumentBackKnown(state: GameState, docId: DocumentId): boolean {
  const doc = DOCUMENTS[docId];
  return state.viewedDocumentBacks.includes(docId)
    || !!doc.backUnlocksEvidence?.some(id => state.discoveredEvidence.includes(id))
    || (docId === 'DOC-ORDER' && state.seenDialogues.includes(ORDER_BACK_READING_ID))
    || (!!doc.uvBackText?.length && !doc.uvFrontText?.length && state.uvScannedDocuments.includes(docId));
}

export function uvScanDocument(state: GameState, docId: DocumentId, side?: ArtifactSide): GameState {
  if (state.ending !== 'none' || !state.discoveredDocuments.includes(docId) || state.uvScannedDocuments.includes(docId)) return state;
  const doc = DOCUMENTS[docId];
  if (!(side !== 'back' && doc.uvFrontText?.length) && !(side !== 'front' && doc.uvBackText?.length)) return state;
  return withEvidence({ ...state, uvScannedDocuments: add(state.uvScannedDocuments, docId) },
    ...doc.uvUnlocksEvidence ?? []);
}
export function discoverBloodTrail(state: GameState): GameState {
  if (state.ending !== 'none' || state.horror.bloodTrailDiscovered) return state;
  return withEvidence({ ...state, horror: { ...state.horror, bloodTrailDiscovered: true } }, 'CLUE-BLOOD-TRAIL-UV');
}

export function collectTape(state: GameState, tapeId: TapeId): GameState {
  if (state.ending !== 'none' || state.collectedTapes.includes(tapeId)) return state;
  return withEvidence({ ...state, collectedTapes: add(state.collectedTapes, tapeId) }, tapeId);
}
export function evaluateTapePlayback(tapeId: TapeId, mode: TapePlaybackMode): boolean {
  const required = TAPES[tapeId].requiredMode;
  return mode.speed === required.speed && mode.reverse === required.reverse;
}
export function applyTapeDecode(state: GameState, tapeId: TapeId, mode: TapePlaybackMode): GameState {
  if (state.ending !== 'none' || !isZonePowered(state, 'ZONE_DORM_ARC') || !state.collectedTapes.includes(tapeId)
    || state.decodedTapes.includes(tapeId) || !evaluateTapePlayback(tapeId, mode)) return state;
  const next = withEvidence({ ...state, decodedTapes: add(state.decodedTapes, tapeId) }, TAPES[tapeId].unlocksEvidence);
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
  const ok = code !== undefined
    ? code === STORY_CONSTANTS.archiveCabinetCode
    : state.keyItems.includes('ITEM-ARC-KEY');
  return ok ? { ...state, archiveCabinetUnlocked: true } : state;
}
export function tryOpenSecretStash(state: GameState): GameState {
  if (state.ending !== 'none' || state.secretStashOpened || !state.discoveredEvidence.includes('CLUE-SCRATCH-STASH')) return state;
  const opened = discoverDocument({ ...state, secretStashOpened: true }, 'DOC-LEDGER');
  return collectKeyItem(opened, 'ITEM-WHEEL-BACKUP');
}

export function matchesEvidencePair<T extends string>(
  link: { evidenceA: T; evidenceB: T; alternateEvidenceB?: T }, a: T, b: T,
) {
  const other = link.evidenceA === a ? b : link.evidenceA === b ? a : null;
  return other === link.evidenceB || other === link.alternateEvidenceB;
}

export function tryLinkContradiction(state: GameState, evA: EvidenceId, evB: EvidenceId): GameState {
  if (state.ending !== 'none' || !state.discoveredEvidence.includes(evA) || !state.discoveredEvidence.includes(evB)) return state;
  const link = CONTRADICTIONS.find(c => matchesEvidencePair(c, evA, evB));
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
      stalker: { ...restingStalker(), active: true, phase: 'approaching', alertReason: '北阁的检修梯响了。' },
    },
  }), 'ACT3_CHEN_UNMASKED');
}

function canUnmaskChen(state: GameState): boolean {
  return state.discoveredEvidence.includes('CLUE-WANG-TAPE')
    || (state.discoveredEvidence.includes('CLUE-ZHOU-DEAD') && state.discoveredEvidence.includes('CLUE-CHEN-LEFT-HAND'));
}
export function startDialogue(state: GameState, nodeId: string): GameState {
  if (state.ending !== 'none' || state.bulkheadChoice !== 'none' || state.expansion?.act5?.active
    || !Object.hasOwn(DIALOGUES, nodeId) || state.activeDialogueId === nodeId) return state;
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
    && (!choice.requiresSeenDialogue || state.seenDialogues.includes(choice.requiresSeenDialogue))
    && state.chenTrust >= (choice.minChenTrust ?? -100) && state.chenTrust <= (choice.maxChenTrust ?? 100)
    && state.shenTrust >= (choice.minShenTrust ?? -100) && state.shenTrust <= (choice.maxShenTrust ?? 100)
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
  if (state.activeDialogueId === 'ACT3_CHEN_UNMASKED' && choice.id === 'hide') next.flashlightMode = 'off';
  if (choice.unlocksEvidence) {
    if (Object.hasOwn(DOCUMENTS, choice.unlocksEvidence)) next = discoverDocument(next, choice.unlocksEvidence as DocumentId);
    else next = withEvidence(next, choice.unlocksEvidence);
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
  const stalker = restingStalker();
  if (choice === 'SEAL_BOTH') stalker.nextWaveSec = HORROR_TIMING.finalChaseDelaySec;
  return enterNode({
    ...state, bulkheadChoice: choice, horror: { ...state.horror, escapeAlarmActive: true, blackoutRemainingSec: 0, stalker },
  }, response[choice]);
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
  return {
    ...leaving, activeDialogueId: null, ending: endings[state.bulkheadChoice],
    horror: { ...leaving.horror, escapeAlarmActive: false, blackoutRemainingSec: 0, stalker: restingStalker() },
  };
}
export function unlockNextHintTier(state: GameState, hintId: string): GameState {
  const known = HINT_TIERS.some(hint => hint.id === hintId) || (state.expansion?.act5?.active
    && EXPANSION_HINTS.some(hint => hint.act === 5 && hint.id === hintId));
  if (state.ending !== 'none' || !known) return state;
  const tier = state.hintLevelsUnlocked[hintId] ?? 0;
  return tier < 3 ? { ...state, hintLevelsUnlocked: { ...state.hintLevelsUnlocked, [hintId]: tier + 1 } } : state;
}
