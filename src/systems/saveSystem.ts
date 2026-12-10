import { CONTRADICTIONS, DIALOGUES, DOCUMENTS, EVIDENCE_CATALOG, HINT_TIERS, TAPES } from '../data/storyData';
import type { EvidenceId, GameState, KeyItemId, RoomId } from '../types';
import {
  BLACKOUT_DURATION_SEC, canSealBoth, createInitialGameState, getActiveZoneCount, isPowerOverloaded,
  OVERLOAD_TRIP_SEC, SAVE_VERSION,
} from './storyEngine';

export const SAVE_KEY = 'station_sub07_v2_save';
const template = createInitialGameState();
const rooms = ['CR-01', 'COR-02', 'PWR-03', 'DOR-04', 'ARC-05', 'ISO-06', 'DUCT-07'] satisfies RoomId[];
const keys = ['ITEM-ARC-KEY', 'ITEM-WHEEL-MAIN', 'ITEM-WHEEL-BACKUP'] satisfies KeyItemId[];
const documents = Object.keys(DOCUMENTS), tapes = Object.keys(TAPES), evidence = Object.keys(EVIDENCE_CATALOG);
const conversations = Object.keys(DIALOGUES), contradictions = CONTRADICTIONS.map(link => link.id);
const hintIds = HINT_TIERS.map(hint => hint.id);
type Fields = Record<string, unknown>;

function record(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function shape(value: unknown, pattern: object): value is Fields {
  if (!record(value)) return false;
  const fields = Object.keys(pattern);
  return Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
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
function validStalker(s: unknown): boolean {
  return shape(s, template.horror.stalker) && typeof s.active === 'boolean'
    && member(s.phase, ['dormant', 'approaching', 'patrolling', 'hunting', 'banging_door', 'retreating'])
    && point(s.position) && numberIn(s.yaw) && numberIn(s.patrolTimerSec, 0, BLACKOUT_DURATION_SEC)
    && numberIn(s.detection, 0, 100) && typeof s.alertReason === 'string' && numberIn(s.doorBangTimerSec, 0);
}
function validHorror(h: unknown): boolean {
  return shape(h, template.horror)
    && flags(h, 'blackoutActive', 'windowFigureClose', 'slotNoteSlid', 'bloodTrailDiscovered', 'act3Triggered', 'act3Survived')
    && numberIn(h.dread, 0, 100) && numberIn(h.peakDread, h.dread, 100) && numberIn(h.noiseDb, 20, 95)
    && numberIn(h.blackoutRemainingSec, 0, BLACKOUT_DURATION_SEC) && numberIn(h.overloadTimerSec, 0, OVERLOAD_TRIP_SEC)
    && h.overloadTimerSec < OVERLOAD_TRIP_SEC && numberIn(h.windowFigureAlpha, 0, 1)
    && numberIn(h.cmosGlitch, 0, 1) && integer(h.injuries, 0, 2) && numberIn(h.heartbeatIntensity, 0, 1) && validStalker(h.stalker);
}
function validSchema(v: unknown): v is GameState {
  return shape(v, template) && v.version === SAVE_VERSION
    && flags(v, 'started', 'dormLockerUnlocked', 'archiveCabinetUnlocked', 'secretStashOpened', 'wheelMountedOnExit')
    && numberIn(v.elapsedSec, 0, Number.MAX_SAFE_INTEGER / 1000) && integer(v.act, 1, 4) && member(v.currentRoom, rooms)
    && point(v.playerPos) && numberIn(v.playerYaw) && numberIn(v.playerPitch) && numberIn(v.battery, 0, 100)
    && member(v.flashlightMode, ['off', 'white', 'uv']) && shape(v.zones, template.zones) && flags(v.zones, ...Object.keys(template.zones))
    && ids(v.discoveredDocuments, documents) && ids(v.uvScannedDocuments, v.discoveredDocuments)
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
  if (h.blackoutActive !== h.stalker.active || h.stalker.active === (h.stalker.phase === 'dormant')
    || h.blackoutActive !== (s.act === 3 && s.ending === 'none') || h.blackoutActive !== (h.blackoutRemainingSec > 0)
    || (h.blackoutActive && (getActiveZoneCount(s.zones) !== 0 || Math.abs(h.stalker.patrolTimerSec + h.blackoutRemainingSec - BLACKOUT_DURATION_SEC) > 0.000001))
    || (h.overloadTimerSec > 0 && !isPowerOverloaded(s.zones))) return false;
  if ((s.ending === 'bad_killed_underground') !== (h.injuries === 2) || (s.ending !== 'none' && s.activeDialogueId !== null)) return false;
  if (s.ending === 'none') return true;
  if (s.ending === 'bad_killed_underground') return s.act === 3;
  const requiredSeal = { true_dawn_escape: 'SEAL_CHEN', bad_freed_killer: 'SEAL_SHEN', secret_seal_both: 'SEAL_BOTH' } as const;
  return s.wheelMountedOnExit && s.zones.ZONE_EXIT_VALVE && s.bulkheadChoice === requiredSeal[s.ending];
}
function validState(value: unknown): value is GameState {
  return validSchema(value) && evidenceMatchesInventory(value) && validMilestones(value);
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

export function loadGameState(): GameState | null {
  try {
    const store = globalThis.localStorage;
    const raw = store.getItem(SAVE_KEY);
    if (raw === null) return null;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { /* An interrupted or malformed slot is recoverable. */ }
    if (validState(value)) return value;
    if (store.getItem(SAVE_KEY) === raw) store.removeItem(SAVE_KEY);
  } catch { /* Storage can be disabled by the browser. */ }
  return null;
}
export function hasSavedGame(): boolean {
  return loadGameState() !== null;
}
export function clearGameState(): boolean {
  try {
    globalThis.localStorage.removeItem(SAVE_KEY);
    return true;
  } catch {
    return false;
  }
}
