import {
  CIRCUITS, CONTRADICTIONS, DOCUMENTS, EVIDENCE_CATALOG, HINT_TIERS, STAFF_PROFILES, TAPES,
} from '../data/truthTable';
import type { GameState } from '../types';
import { CAPACITOR_HOLD_SEC, SAVE_VERSION } from './puzzleEngine';

export const SAVE_KEY = 'station_sub07_save_v1';

type Fields = Record<string, unknown>;
const rooms = ['CR-01', 'COR-02', 'PWR-03', 'ARC-04', 'ANE-ACCESS', 'ANE-05'];
const circuitIds = Object.keys(CIRCUITS);
const documentIds = Object.keys(DOCUMENTS);
const tapeIds = Object.keys(TAPES);
const evidenceIds = Object.keys(EVIDENCE_CATALOG);
const contradictionIds = CONTRADICTIONS.map(link => link.id);
const hintIds = HINT_TIERS.map(hint => hint.id);
const staffIds = STAFF_PROFILES.map(staff => staff.id);

function record(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberIn(value: unknown, min = -Infinity, max = Infinity): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function integerIn(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): boolean {
  return numberIn(value, min, max) && Number.isSafeInteger(value);
}

function member(value: unknown, choices: readonly string[]): value is string {
  return typeof value === 'string' && choices.includes(value);
}

function idList(value: unknown, choices: readonly string[]): value is string[] {
  return Array.isArray(value) && value.length <= choices.length
    && value.every(id => member(id, choices)) && new Set(value).size === value.length;
}

function booleanFields(value: Fields, keys: string[]): boolean {
  return keys.every(key => typeof value[key] === 'boolean');
}

function validScope(value: unknown): boolean {
  return record(value) && numberIn(value.frequencyHz) && value.frequencyHz > 0 && numberIn(value.phaseDeg)
    && numberIn(value.harmonicRatio) && value.harmonicRatio > 0
    && member(value.mode, ['idle', 'cancelled', 'constructive']) && numberIn(value.residualPercent, 0, 200.000001)
    && numberIn(value.capacitorHoldSec, 0, CAPACITOR_HOLD_SEC);
}

function validThreat(value: unknown): boolean {
  return record(value) && numberIn(value.level, 0, 100) && numberIn(value.peakLevel, 0, 100)
    && numberIn(value.noiseDb, 20, 95) && integerIn(value.breachCount, 0)
    && numberIn(value.overloadTimerSec, 0, 6) && numberIn(value.cooldownSec, 0)
    && numberIn(value.silhouetteAlpha, 0, 1) && numberIn(value.cmosGlitch, 0, 1)
    && booleanFields(value, ['chairRotated', 'corridorLightDead', 'glassCondensationVisible']);
}

function validInventory(value: Fields): boolean {
  const { discoveredDocuments, uvScannedDocuments, collectedTapes, decodedTapes } = value;
  return idList(discoveredDocuments, documentIds) && idList(uvScannedDocuments, discoveredDocuments)
    && idList(collectedTapes, tapeIds) && idList(decodedTapes, collectedTapes)
    && idList(value.discoveredEvidence, evidenceIds) && idList(value.solvedContradictions, contradictionIds);
}

function validState(value: unknown): value is GameState {
  if (!record(value) || value.version !== SAVE_VERSION) return false;
  const { circuits, protocolSubmission, hintLevelsUnlocked, playerPos } = value;
  return booleanFields(value, ['started', 'evidenceBoxUnlocked', 'terminalAuditViewed', 'protocolSubmitted', 'protocolVerified'])
    && numberIn(value.elapsedSec, 0, Number.MAX_SAFE_INTEGER / 1000) && member(value.currentRoom, rooms)
    && Array.isArray(playerPos) && playerPos.length === 3 && playerPos.every(coord => numberIn(coord))
    && numberIn(value.playerYaw) && numberIn(value.playerPitch) && numberIn(value.battery, 0, 100)
    && member(value.flashlightMode, ['off', 'white', 'uv'])
    && record(circuits) && Object.keys(circuits).length === circuitIds.length && booleanFields(circuits, circuitIds)
    && validInventory(value) && validScope(value.oscilloscope) && validThreat(value.threat)
    && integerIn(value.protocolAttempts, 0, 2) && record(protocolSubmission)
    && (protocolSubmission.culprit === '' || member(protocolSubmission.culprit, staffIds))
    && typeof protocolSubmission.timestamp === 'string'
    && (protocolSubmission.anchorCircuit === '' || member(protocolSubmission.anchorCircuit, circuitIds))
    && record(hintLevelsUnlocked) && Object.entries(hintLevelsUnlocked).every(([id, tier]) => member(id, hintIds) && integerIn(tier, 0, 3))
    && member(value.ending, ['none', 'true_zero_phase', 'bad_protocol_zero', 'secret_echo_10']) && typeof value.notes === 'string';
}

/** A failed write leaves the previous slot available (including on quota errors). */
export function saveGameState(state: GameState): boolean {
  try {
    const snapshot = JSON.stringify(state);
    if (!validState(JSON.parse(snapshot))) return false;
    globalThis.localStorage.setItem(SAVE_KEY, snapshot);
    return true;
  } catch {
    return false;
  }
}

export function loadGameState(): GameState | null {
  try {
    const raw = globalThis.localStorage.getItem(SAVE_KEY);
    if (raw === null) return null;
    const state: unknown = JSON.parse(raw);
    return validState(state) ? state : null;
  } catch {
    return null;
  }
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
