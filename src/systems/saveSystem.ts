import { isStatement, MEI_WITNESSES, STATEMENTS } from '../data/testimonies';
import { allLinks, CASE_CARDS, getCaseDiscoveries } from './caseFile';
import { recordedStatements } from './recorder';
import { BUNKER_RESUME_POINTS, CONTRADICTIONS, DIALOGUES, DOCUMENTS, EVIDENCE_CATALOG, HIDING_SPOT_ROOMS, HINT_TIERS, TAPES } from '../data/storyData';
import { EXPANSION_CALLOUTS, EXPANSION_DIALOGUES, EXPANSION_DOCUMENTS, EXPANSION_ENDINGS,
  EXPANSION_HINTS, EXPANSION_ROOM_BOUNDS, EXPANSION_WAYPOINTS } from '../data/expansionData';
import { isOnBunkerFloor } from '../graphics/worldBuilder';
import { createInitialLoftState, type LoftState } from './loftEngine';
import { ACT5_PATROL, createInitialAct5State, isValidPatrolClock, type ExpansionProgress } from './act5Engine';
import type { EvidenceId, GameState, KeyItemId, RoomId } from '../types';
import {
  BLACKOUT_DURATION_SEC, canSealBoth, createInitialGameState, getActiveZoneCount, isPowerOverloaded,
  HORROR_TIMING, OVERLOAD_TRIP_SEC, resolveDiscoveredContradictions, SAVE_VERSION,
} from './storyEngine';

export const SAVE_KEY = 'station_sub07_v2_save';
const template = { ...createInitialGameState(), expansion: undefined };
export function restoreExpansion(progress?: ExpansionProgress): Required<ExpansionProgress> {
  let act5 = progress?.act5 ?? createInitialAct5State();
  // Standalone Wave 6A saves identified an outdoor run by its route alone.
  if (act5.active === undefined) {
    const evidence = new Set(act5.evidence);
    if (act5.guCallSource && act5.activeDialogueId !== 'ACT5_GU_CALL') evidence.add('CLUE-GU-CALL');
    if (act5.policeCall) evidence.add('CLUE-110-CALLED');
    act5 = { ...act5, active: act5.route !== null, evidence: [...evidence] };
  }
  return { loft: progress?.loft ?? createInitialLoftState(), act5 };
}
const expansionTemplate = restoreExpansion();
const rooms = ['CR-01', 'COR-02', 'PWR-03', 'DOR-04', 'ARC-05', 'ISO-06', 'DUCT-07'] satisfies RoomId[];
const keys = ['ITEM-ARC-KEY', 'ITEM-WHEEL-MAIN', 'ITEM-WHEEL-BACKUP'] satisfies KeyItemId[];
const documents = Object.keys(DOCUMENTS), tapes = Object.keys(TAPES), evidence = Object.keys(EVIDENCE_CATALOG);
const conversations = [...Object.keys(DIALOGUES), ...Object.keys(EXPANSION_DIALOGUES).filter(id => EXPANSION_DIALOGUES[id].act === 4)];
const contradictions = CONTRADICTIONS.map(link => link.id);
const loftDocs = Object.keys(EXPANSION_DOCUMENTS).filter(id => id !== 'DOC-GU-STUB');
const loftItems = ['ITEM-GATE-KEY', 'ITEM-BLUE-TICKET'];
const expansionEvidence = Object.keys(CASE_CARDS);
const expansionLinks = allLinks.map(link => link.id);
const statementIds = Object.keys(STATEMENTS);
const hintIds = [...HINT_TIERS, ...EXPANSION_HINTS].map(hint => hint.id);
const scareFlags = ['pumpScareDone', 'dormScareDone', 'corridorFlashDone', 'escapeAlarmActive'] as const;
const scareTimers = ['pumpBlackoutSec', 'dormRattleSec', 'corridorLanternSec'] as const;
const optionalHorrorFields = [...scareFlags, ...scareTimers];
type Fields = Record<string, unknown>;

function record(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function shape(value: unknown, pattern: object, optional: readonly string[] = []): value is Fields {
  if (!record(value)) return false;
  return Object.keys(value).every(field => Object.hasOwn(pattern, field))
    && Object.keys(pattern).every(field => Object.hasOwn(value, field) || optional.includes(field));
}
function flags(obj: Fields, ...fields: string[]): boolean {
  return fields.every(field => typeof obj[field] === 'boolean');
}
function numberIn(value: unknown, low = -Infinity, high = Infinity): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
}
function integer(value: unknown, low: number, high: number): boolean {
  return numberIn(value, low, high) && Number.isSafeInteger(value);
}
function member(value: unknown, allowed: readonly string[]): value is string {
  return typeof value === 'string' && allowed.includes(value);
}
function ids(value: unknown, allowed: readonly string[]): value is string[] {
  return Array.isArray(value) && value.length <= allowed.length && value.every(id => member(id, allowed))
    && new Set(value).size === value.length;
}
function point(value: unknown): boolean {
  return Array.isArray(value) && value.length === 3 && value.every(n => numberIn(n));
}
function validLoft(s: unknown): s is LoftState {
  return shape(s, expansionTemplate.loft) && flags(s, 'hatchUnlocked', 'playerInLoft', 'paSabotaged', 'logReadUnderUv', 'boltDropped')
    && ids(s.discoveredLoftDocs, loftDocs) && ids(s.collectedLoftItems, loftItems)
    && (!s.logReadUnderUv || s.discoveredLoftDocs.includes('DOC-LOFT-LOG'))
    && member(s.zhaoTape, ['missing', 'collected', 'decoded']) && numberIn(s.loftEscapeUrgencySec, 0)
    && (!s.loftEscapeUrgencySec || s.playerInLoft === true) && (!s.boltDropped || s.loftEscapeUrgencySec > 0)
    && (s.lastPatrolStartMs === null || Number.isSafeInteger(s.lastPatrolStartMs))
    && (s.lastCallout === null || member(s.lastCallout, Object.keys(EXPANSION_CALLOUTS).filter(id => id.startsWith('loft_'))));
}
function validAct5(s: unknown): boolean {
  if (!shape(s, expansionTemplate.act5, ['active', 'elapsedSec', 'recordings', 'priority']) || !shape(s.vanPatrol, expansionTemplate.act5.vanPatrol)) return false;
  const p = s.vanPatrol, d = p.diversion;
  return (s.active === undefined || (typeof s.active === 'boolean' && (!s.active || s.route !== null)))
    && (s.recordings === undefined || ids(s.recordings, statementIds))
    && (s.priority == null || isStatement(s.priority))
    && (s.elapsedSec === undefined || numberIn(s.elapsedSec, 0, Number.MAX_SAFE_INTEGER / 1000))
    && (s.route === null || member(s.route, ['SEAL_CHEN','SEAL_BOTH'])) && point(s.playerPos)
    && ids(s.evidence, expansionEvidence) && ids(s.solvedContradictions, expansionLinks)
    && member(s.shenStance, ['cautious','hostile','allied']) && member(s.shenOutcome, ['absent','waiting','distracted_driver','traded_key','fled'])
    && (s.activeDialogueId === null || (member(s.activeDialogueId, Object.keys(EXPANSION_DIALOGUES)) && EXPANSION_DIALOGUES[s.activeDialogueId].act === 5))
    && (s.guCallSource === null || member(s.guCallSource, ['player_phone','gate_phone']))
    && flags(s, 'yardBreakerOff','gateLineConnected','gateCabinetUnlocked')
    && (s.policeCall === null || member(s.policeCall, ['ridge_signal','gate_phone']))
    && member(s.ending, ['none', ...Object.keys(EXPANSION_ENDINGS)]) && (s.hushCause === null || member(s.hushCause, ['money','caught']))
    && (s.lastCallout === null || member(s.lastCallout, Object.keys(EXPANSION_CALLOUTS)))
    && isValidPatrolClock(p.loopTick, p.remainderSec) && integer(p.lightTick,0,ACT5_PATROL.lightPeriodTicks-1)
    && integer(p.graceTicks,0,ACT5_PATROL.graceTicks)
    && numberIn(p.detection,0,100) && integer(p.catches,0,2)
    && (d === null || (shape(d,{source:null,ticksLeft:0,origin:[]}) && member(d.source,['yard_breaker','shen_wrench','fuel_drums'])
      && integer(d.ticksLeft,0,Number.MAX_SAFE_INTEGER) && point(d.origin)));
}
function validExpansion(s: unknown): s is ExpansionProgress {
  return shape(s, expansionTemplate, ['loft','act5']) && (!Object.hasOwn(s,'loft') || validLoft(s.loft))
    && (!Object.hasOwn(s,'act5') || validAct5(s.act5));
}
function validStalker(s: unknown): boolean {
  return shape(s, template.horror.stalker, ['nextWaveSec', 'peekingRoom']) && typeof s.active === 'boolean'
    && member(s.phase, ['dormant', 'approaching', 'patrolling', 'hunting', 'banging_door', 'retreating'])
    && point(s.position) && numberIn(s.yaw) && numberIn(s.patrolTimerSec, 0, Number.MAX_SAFE_INTEGER / 1000)
    && (!Object.hasOwn(s, 'nextWaveSec') || numberIn(s.nextWaveSec, 0, HORROR_TIMING.patrolCooldownSec))
    && (!Object.hasOwn(s, 'peekingRoom') || s.peekingRoom === null || member(s.peekingRoom, rooms))
    && numberIn(s.detection, 0, 100) && typeof s.alertReason === 'string' && numberIn(s.doorBangTimerSec, 0);
}
function validHorror(h: unknown): boolean {
  return shape(h, template.horror, optionalHorrorFields)
    && scareFlags.every(field => !Object.hasOwn(h, field) || typeof h[field] === 'boolean')
    && scareTimers.every(field => !Object.hasOwn(h, field) || numberIn(h[field], 0, HORROR_TIMING[field]))
    && flags(h, 'blackoutActive', 'windowFigureClose', 'slotNoteSlid', 'bloodTrailDiscovered', 'act3Triggered', 'act3Survived')
    && numberIn(h.dread, 0, 100) && numberIn(h.peakDread, h.dread, 100) && numberIn(h.noiseDb, 20, 95)
    && numberIn(h.blackoutRemainingSec, 0, BLACKOUT_DURATION_SEC) && numberIn(h.overloadTimerSec, 0, OVERLOAD_TRIP_SEC)
    && h.overloadTimerSec < OVERLOAD_TRIP_SEC && numberIn(h.windowFigureAlpha, 0, 1)
    && numberIn(h.cmosGlitch, 0, 1) && integer(h.injuries, 0, 2) && numberIn(h.heartbeatIntensity, 0, 1) && validStalker(h.stalker);
}
function validSchema(v: unknown): v is GameState {
  if (!shape(v, template, ['expansion', 'hidingSpotId', 'breathReserve', 'breathGaspSec', 'loftVisited'])
    || (Object.hasOwn(v, 'expansion') && !validExpansion(v.expansion))) return false;
  const progress = v.expansion as ExpansionProgress | undefined;
  return v.version === SAVE_VERSION
    && flags(v, 'started', 'dormLockerUnlocked', 'archiveCabinetUnlocked', 'secretStashOpened', 'wheelMountedOnExit')
    && numberIn(v.elapsedSec, 0, Number.MAX_SAFE_INTEGER / 1000) && integer(v.act, 1, 4)
    && (member(v.currentRoom, rooms) || (v.currentRoom === 'LOFT-08' && progress?.loft?.playerInLoft === true)
      || (member(v.currentRoom, ['SUR-08','GATE-09']) && !!progress?.act5?.route && !progress.loft?.playerInLoft))
    && point(v.playerPos) && numberIn(v.playerYaw) && numberIn(v.playerPitch) && numberIn(v.battery, 0, 100)
    && (v.hidingSpotId == null || Object.entries(HIDING_SPOT_ROOMS).some(([id, room]) => id === v.hidingSpotId && room === v.currentRoom))
    && (v.breathReserve === undefined || numberIn(v.breathReserve, 0, 1))
    && (v.breathGaspSec === undefined || numberIn(v.breathGaspSec, 0, .6))
    && (v.loftVisited === undefined || typeof v.loftVisited === 'boolean')
    && member(v.flashlightMode, ['off', 'white', 'uv']) && shape(v.zones, template.zones) && flags(v.zones, ...Object.keys(template.zones))
    && ids(v.discoveredDocuments, documents) && ids(v.viewedDocumentBacks, [...v.discoveredDocuments,
      ...(progress?.loft?.discoveredLoftDocs ?? []), ...(progress?.act5?.evidence.filter(id => id === 'DOC-GU-STUB') ?? [])])
    && ids(v.uvScannedDocuments, v.discoveredDocuments)
    && ids(v.collectedTapes, tapes) && ids(v.decodedTapes, v.collectedTapes) && ids(v.keyItems, keys)
    && ids(v.discoveredEvidence, evidence) && ids(v.solvedContradictions, contradictions)
    && member(v.bulkheadChoice, ['none', 'SEAL_SHEN', 'SEAL_CHEN', 'SEAL_BOTH'])
    && integer(v.chenTrust, -100, 100) && integer(v.shenTrust, -100, 100) && ids(v.seenDialogues, conversations)
    && (v.activeDialogueId === null || member(v.activeDialogueId, v.seenDialogues))
    && record(v.hintLevelsUnlocked) && Object.entries(v.hintLevelsUnlocked).every(([id, tier]) => member(id, hintIds) && integer(tier, 0, 3))
    && validHorror(v.horror) && member(v.ending, ['none', 'true_dawn_escape', 'bad_freed_killer', 'secret_seal_both', 'bad_killed_underground'])
    && typeof v.notes === 'string';
}

function evidenceMatchesInventory(s: GameState): boolean {
  const found = new Set<EvidenceId>(s.collectedTapes);
  for (const id of s.discoveredDocuments) {
    const doc = DOCUMENTS[id];
    for (const clue of doc.unlocksEvidence) found.add(clue);
    // Turning over a photograph does not count as scanning it with the lamp.
    for (const clue of doc.backUnlocksEvidence ?? []) if (s.discoveredEvidence.includes(clue)) found.add(clue);
  }
  for (const id of s.uvScannedDocuments) for (const clue of DOCUMENTS[id].uvUnlocksEvidence ?? []) found.add(clue);
  for (const id of s.decodedTapes) found.add(TAPES[id].unlocksEvidence);
  if (s.horror.bloodTrailDiscovered) found.add('CLUE-BLOOD-TRAIL-UV');
  if (found.size !== s.discoveredEvidence.length || !s.discoveredEvidence.every(id => found.has(id))) return false;
  return CONTRADICTIONS.every(link => !s.solvedContradictions.includes(link.id)
    || (found.has(link.evidenceA) && (found.has(link.evidenceB) || (!!link.alternateEvidenceB && found.has(link.alternateEvidenceB)))));
}

function validEncounter(s: GameState): boolean {
  const h = s.horror, stalker = h.stalker;
  const sealed = s.bulkheadChoice !== 'none';
  const yard = s.expansion?.act5;
  const legacyYard = !!yard?.route && yard.active === undefined;
  const pumpRunning = (h.pumpBlackoutSec ?? 0) > 0, dormRunning = (h.dormRattleSec ?? 0) > 0;
  if (((h.pumpScareDone || pumpRunning) && !s.discoveredDocuments.includes('ITEM-ZHOU-REMAINS'))
    || ((h.dormScareDone || dormRunning) && !s.discoveredDocuments.includes('ITEM-HARDHAT'))
    || (pumpRunning && h.pumpScareDone === false) || (dormRunning && h.dormScareDone === false)
    || (h.corridorFlashDone === false && (h.corridorLanternSec ?? 0) > 0)) return false;
  if (stalker.active === (stalker.phase === 'dormant')
    || (!sealed && stalker.patrolTimerSec > BLACKOUT_DURATION_SEC)
    || (!legacyYard && h.escapeAlarmActive !== undefined && h.escapeAlarmActive !== (sealed && s.ending === 'none' && !yard?.active))
    || (stalker.peekingRoom && (!stalker.active || h.blackoutActive || stalker.phase !== 'patrolling'))
    || (h.overloadTimerSec > 0 && !isPowerOverloaded(s.zones))) return false;
  if (h.blackoutActive !== (s.act === 3 && s.ending === 'none')) return false;

  let duration = 0;
  if (h.blackoutActive) {
    if (!stalker.active || getActiveZoneCount(s.zones) !== 0) return false;
    duration = BLACKOUT_DURATION_SEC;
  } else if (stalker.active) {
    if (s.act !== 4 || s.ending !== 'none' || (sealed && s.bulkheadChoice !== 'SEAL_BOTH')) return false;
    if (!sealed) duration = HORROR_TIMING.patrolDurationSec;
  }
  if (duration === 0) return h.blackoutRemainingSec === 0;
  return h.blackoutRemainingSec > 0 && Math.abs(stalker.patrolTimerSec + h.blackoutRemainingSec - duration) <= 0.000001;
}

function validMilestones(s: GameState): boolean {
  const h = s.horror;
  if (s.dormLockerUnlocked !== s.keyItems.includes('ITEM-ARC-KEY')
    || (!s.dormLockerUnlocked && s.discoveredDocuments.includes('DOC-LETTER'))
    || (!s.archiveCabinetUnlocked && s.discoveredDocuments.includes('DOC-PHOTO'))
    || s.secretStashOpened !== s.keyItems.includes('ITEM-WHEEL-BACKUP') || s.secretStashOpened !== s.discoveredDocuments.includes('DOC-LEDGER')
    || (s.secretStashOpened && !s.discoveredEvidence.includes('CLUE-SCRATCH-STASH'))
    || (s.wheelMountedOnExit && !s.keyItems.some(id => id === 'ITEM-WHEEL-MAIN' || id === 'ITEM-WHEEL-BACKUP'))) return false;
  if (h.act3Triggered !== (s.act >= 3) || h.act3Survived !== (s.act === 4)
    || (s.decodedTapes.includes('TAPE-WANG') && !h.act3Triggered)
    || (s.act === 1 && (s.discoveredEvidence.includes('DOC-SLOT-NOTE') || s.discoveredEvidence.includes('CLUE-ZHOU-DEAD')))
    || (s.bulkheadChoice !== 'none' && s.act !== 4) || (s.bulkheadChoice === 'SEAL_BOTH' && !canSealBoth(s))) return false;
  if ((s.ending === 'bad_killed_underground') !== (h.injuries === 2) || (s.ending !== 'none' && s.activeDialogueId !== null)) return false;
  if (s.ending === 'none') return true;
  if (s.ending === 'bad_killed_underground') return s.act >= 3;
  const requiredSeal = { true_dawn_escape: 'SEAL_CHEN', bad_freed_killer: 'SEAL_SHEN', secret_seal_both: 'SEAL_BOTH' } as const;
  return s.wheelMountedOnExit && s.zones.ZONE_EXIT_VALVE && s.bulkheadChoice === requiredSeal[s.ending];
}
function validRecorder(s: GameState): boolean {
  const yard = s.expansion?.act5;
  if (!yard) return true;
  for (const id of yard.recordings ?? []) {
    const node = EXPANSION_DIALOGUES[id];
    if (node?.act !== 5) {
      if (!s.seenDialogues.includes(id)) return false;
    } else if (!yard.route || (node.speaker === 'SHEN' ? yard.route !== 'SEAL_CHEN' : !yard.guCallSource)) return false;
  }
  if ((yard.recordings?.includes('ACT5_GU_POSTER') || yard.activeDialogueId === 'ACT5_GU_MOTHER'
    || yard.activeDialogueId === 'ACT5_GU_POSTER') && !yard.recordings?.some(id => MEI_WITNESSES.includes(id))) return false;
  return !yard.priority || (recordedStatements(s).includes(yard.priority)
    && getCaseDiscoveries(s).evidence.includes(STATEMENTS[yard.priority].proof));
}

function validState(value: unknown): value is GameState {
  return validSchema(value) && evidenceMatchesInventory(value) && validMilestones(value) && validEncounter(value) && validRecorder(value);
}

function restoreV2(s: GameState): GameState {
  const h = s.horror, stalker = h.stalker;
  if (member(s.currentRoom, rooms)) {
    const room = s.currentRoom as RoomId, [x,y,z] = s.playerPos;
    const onExitSill = room === 'COR-02' && s.expansion?.act5?.active && x >= EXPANSION_ROOM_BOUNDS['SUR-08'].minX
      && x <= EXPANSION_WAYPOINTS.exit_sill.position[0] && Math.abs(z) <= 1.2 && y >= 0 && y < 3;
    if (!onExitSill && !isOnBunkerFloor(s.playerPos, room)) s.playerPos = [...BUNKER_RESUME_POINTS[room]];
  }
  h.pumpScareDone ??= s.discoveredDocuments.includes('ITEM-ZHOU-REMAINS');
  h.dormScareDone ??= s.discoveredDocuments.includes('ITEM-HARDHAT');
  h.corridorFlashDone ??= (h.corridorLanternSec ?? 0) > 0 || h.slotNoteSlid || h.act3Triggered || s.currentRoom === 'COR-02';
  h.pumpBlackoutSec ??= 0;
  h.dormRattleSec ??= 0;
  h.corridorLanternSec ??= 0;
  if (h.escapeAlarmActive === undefined) {
    h.escapeAlarmActive = s.bulkheadChoice !== 'none' && s.ending === 'none' && !s.expansion?.act5?.active;
    if (h.escapeAlarmActive && !stalker.active && stalker.nextWaveSec === undefined) stalker.patrolTimerSec = 0;
  }
  stalker.peekingRoom ??= null;
  if (stalker.nextWaveSec === undefined) {
    stalker.nextWaveSec = 0;
    if (h.act3Survived && !stalker.active && s.ending === 'none') {
      if (s.bulkheadChoice === 'none') stalker.nextWaveSec = HORROR_TIMING.firstPatrolDelaySec;
      if (s.bulkheadChoice === 'SEAL_BOTH') stalker.nextWaveSec = Math.max(0, HORROR_TIMING.finalChaseDelaySec - stalker.patrolTimerSec);
    }
  }
  // Older runs could still be on a bunker call after climbing out, freezing the yard clock.
  const yard = s.expansion?.act5;
  if (yard?.route) {
    if (yard.active !== false) s.activeDialogueId = null;
    if (!yard.recordings) {
      const heard = [...s.seenDialogues, yard.activeDialogueId].filter(isStatement);
      if (heard.length) yard.recordings = heard;
    }
  }
  return resolveDiscoveredContradictions(s);
}

export function saveGameState(state: GameState): boolean {
  try {
    // JSON would silently turn a non-finite number in a nullable field into null.
    if (!validState(state)) return false;
    const raw = JSON.stringify(state);
    if (!validState(JSON.parse(raw))) return false;
    globalThis.localStorage.setItem(SAVE_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

// V2-only callers retain their exact payload shape. The playable host requests both expansion defaults.
export function loadGameState(options: { withExpansion: true }): (GameState & { expansion: Required<ExpansionProgress> }) | null;
export function loadGameState(): GameState | null;
export function loadGameState(options?: { withExpansion: true }): GameState | null {
  try {
    const store = globalThis.localStorage;
    const raw = store.getItem(SAVE_KEY);
    if (raw === null) return null;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { /* An interrupted or malformed slot is recoverable. */ }
    if (record(value) && numberIn(value.version) && value.version > SAVE_VERSION) return null;
    // Earlier V2 slots kept only the clue, scan or dialogue associated with a flip.
    if (record(value) && !Object.hasOwn(value, 'viewedDocumentBacks')) value.viewedDocumentBacks = [];
    if (validState(value)) {
      const state = restoreV2(value);
      return options?.withExpansion ? { ...state, expansion: restoreExpansion(state.expansion) } : state;
    }
    if (store.getItem(SAVE_KEY) === raw) store.removeItem(SAVE_KEY);
  } catch { /* Storage can be disabled by the browser. */ }
  return null;
}
export function hasSavedGame(): boolean {
  return loadGameState() !== null;
}
// A newer save is unreadable by this build but still belongs to the player.
export function hasOccupiedSaveSlot(): boolean {
  try { return globalThis.localStorage.getItem(SAVE_KEY) !== null; }
  catch { return false; }
}
export function clearGameState(): boolean {
  try {
    globalThis.localStorage.removeItem(SAVE_KEY);
    return true;
  } catch {
    return false;
  }
}
