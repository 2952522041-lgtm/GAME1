import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CIRCUITS, CIRCUIT_LIST, CONTRADICTIONS, DOCUMENTS, EVIDENCE_CATALOG, HINT_TIERS,
  STAFF_PROFILES, TAPES, TERMINAL_LOGS, TRUTH_CONSTANTS,
} from '../src/data/truthTable';
import {
  applyTapeDecode, canOpenExitAirlock, canTriggerSecretEnding, collectTape, computeWaveInterference,
  createInitialGameState, discoverDocument, evaluateTapeFilter, getPowerStatus, getTotalPowerKw,
  isCircuitPowered, markTerminalAuditViewed, submitForensicProtocol, tickOscilloscopeCapacitor,
  toggleCircuit, triggerExitAirlock, triggerSecretEnding, tryLinkContradiction, tryUnlockEvidenceBox,
  unlockNextHintTier, updateOscilloscope, uvScanDocument,
} from '../src/systems/puzzleEngine';
import { clearGameState, hasSavedGame, loadGameState, saveGameState } from '../src/systems/saveSystem';
import { stepThreatDirector, type ThreatInput } from '../src/systems/threatDirector';
import type { CircuitId, EvidenceId, ForensicSubmission, GameState, RoomId, TapeFilterState, TapeId } from '../src/types';

const filters: Record<TapeId, TapeFilterState> = {
  'TAPE-A': { reverse: false, halfSpeed: false, bandpass: true },
  'TAPE-B': { reverse: false, halfSpeed: true, bandpass: true },
  'TAPE-C': { reverse: true, halfSpeed: false, bandpass: true },
};
const tapeIds: TapeId[] = ['TAPE-A', 'TAPE-B', 'TAPE-C'];
const protocol: ForensicSubmission = { culprit: 'CHEN-02', timestamp: '23:17', anchorCircuit: 'CHAMBER_AMP' };
const cancellation = { frequencyHz: 42.5, phaseDeg: 240, harmonicRatio: 1.5 };
const reinforcement = { ...cancellation, phaseDeg: 60 };
const saveKey = 'station_sub07_save_v1';
const evidenceIds: EvidenceId[] = [
  'DOC-01', 'DOC-02', 'DOC-03', 'DOC-04', 'DOC-05', 'DOC-06', 'ITEM-BADGE', ...tapeIds,
  'LOG-SWIPE-2314', 'LOG-OVERRIDE-2316', 'LOG-VOLT-2317', 'CLUE-BADGE-UV',
  'CLUE-TAPE-A-FREQ', 'CLUE-TAPE-B-VOICE', 'CLUE-TAPE-C-HARMONIC', 'CLUE-PLATE-UV',
];

function visit(state: GameState, currentRoom: RoomId, x: number, z: number): GameState {
  return { ...state, currentRoom, playerPos: [x, 1.65, z] };
}

function panel(state: GameState, circuit: CircuitId) {
  expect(state.currentRoom).toBe('PWR-03');
  const next = toggleCircuit(state, circuit);
  expect(getTotalPowerKw(next.circuits)).toBeLessThanOrEqual(18);
  return next;
}

function input(overrides: Partial<ThreatInput> = {}): ThreatInput {
  return {
    isMoving: false, isSprinting: false, isCrouching: false, flashlightMode: 'off',
    lookingAtObservationGlass: false, oscilloscopeActiveUncalibrated: false,
    playerPos: [0, 1.65, 2.2], playerForward: [0, 0, -1], ...overrides,
  };
}

function allCircuitsOn() {
  let state = createInitialGameState();
  for (const { id } of CIRCUIT_LIST) if (!state.circuits[id]) state = toggleCircuit(state, id);
  return state;
}

function withThreat(state: GameState, level: number): GameState {
  return { ...state, threat: { ...state.threat, level, peakLevel: level } };
}

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    key: i => [...entries.keys()][i] ?? null,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value); },
    removeItem: key => { entries.delete(key); },
    clear: () => entries.clear(),
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('the station case file', () => {
  it('fixes the solution, independent power feeds and personnel identities', () => {
    expect(TRUTH_CONSTANTS).toEqual({
      culprit: 'CHEN-02', trueTimestamp: '23:17', anchorCircuit: 'CHAMBER_AMP', evidenceBoxCode: '4927',
      targetFreqHz: 42.5, anomalyPhaseDeg: 60, cancelPhaseDeg: 240, constructivePhaseDeg: 60,
      targetHarmonicRatio: 1.5, safeBudgetKw: 18, warnBudgetKw: 18, overloadBudgetKw: 20,
    });
    expect(CIRCUIT_LIST.map(c => [c.code, c.id, c.kw, c.defaultOn])).toEqual([
      ['C-01', 'CTRL_CORE', 5, true], ['C-02', 'CORRIDOR_LIGHT', 3.5, true],
      ['C-03', 'ARCHIVE_DECK', 4.5, false], ['C-04', 'CHAMBER_LOCK', 5.5, false],
      ['C-05', 'CHAMBER_AMP', 7.5, false], ['C-06', 'AIRLOCK_HYDRO', 6, false],
    ]);
    expect(STAFF_PROFILES.map(s => [s.id, s.name])).toEqual([
      ['LIN-01', '林致远'], ['CHEN-02', '陈默'], ['ZHOU-03', '周海'], ['SHEN-04', '沈岚'],
    ]);
    expect(Object.isFrozen(TRUTH_CONSTANTS)).toBe(true);
    expect(Object.isFrozen(CIRCUITS.CHAMBER_AMP)).toBe(true);
    expect(Object.isFrozen(DOCUMENTS['ITEM-BADGE'].uvBackText)).toBe(true);
  });

  it('accounts for every evidence ID and gives each board link a collectable source', () => {
    expect(Object.keys(EVIDENCE_CATALOG).sort()).toEqual([...evidenceIds].sort());
    for (const id of evidenceIds) {
      expect(EVIDENCE_CATALOG[id]).toMatchObject({ id, title: expect.any(String), detail: expect.any(String) });
      expect(EVIDENCE_CATALOG[id].detail.length).toBeGreaterThan(0);
    }
    const pairs = CONTRADICTIONS.map(c => [c.evidenceA, c.evidenceB].sort().join('/'));
    expect(new Set(pairs).size).toBe(4);
    for (const c of CONTRADICTIONS) {
      expect(evidenceIds).toContain(c.evidenceA);
      expect(evidenceIds).toContain(c.evidenceB);
    }
  });

  it('ties the altered row, original strip and time track to distinct physical sources', () => {
    const row = TERMINAL_LOGS.ACCESS_LOG.find(r => r.evidenceId === 'LOG-SWIPE-2314');
    const override = TERMINAL_LOGS.ACCESS_LOG.find(r => r.evidenceId === 'LOG-OVERRIDE-2316');
    const volt = TERMINAL_LOGS.VOLT_LOG.find(r => r.evidenceId === 'LOG-VOLT-2317');
    expect(row).toMatchObject({ time: '23:14:00', message: expect.stringContaining('LIN-01') });
    expect(override).toMatchObject({ time: expect.stringMatching(/^23:16/), source: 'ARC-04', message: expect.stringMatching(/OVERRIDE_MAINT.*CHEN-02.*0714/) });
    expect(volt).toMatchObject({ time: '23:17:00', message: expect.stringMatching(/CHAMBER_AMP.*22\.4/) });
    expect(DOCUMENTS['DOC-03'].frontText.join('')).toMatch(/23:17.*22\.4/);
    expect(TERMINAL_LOGS.ECHO_09_REPORT.some(row => row.message.includes('纸带秒笔'))).toBe(true);
    expect(DOCUMENTS['DOC-02'].frontText.join('')).toMatch(/工牌背面.*紫外/);
    expect(DOCUMENTS['ITEM-BADGE'].frontText.join('') + DOCUMENTS['ITEM-BADGE'].backText.join('')).not.toContain('4927');
    expect(DOCUMENTS['DOC-06'].uvFrontText?.join('')).toContain('3:2');
    expect(DOCUMENTS['DOC-06'].uvBackText?.join('')).toContain('60°');
  });
});

describe('complete shifts', () => {
  it('solves the case, routes power within 18 kW and exits on the stored cancellation', () => {
    let s = { ...createInitialGameState(), started: true };
    s = discoverDocument(s, 'DOC-01');
    s = collectTape(s, 'TAPE-A');
    s = discoverDocument(visit(s, 'COR-02', 8, 0), 'DOC-02');
    s = uvScanDocument(visit(s, 'PWR-03', 9, 6), 'DOC-03');
    s = discoverDocument(s, 'ITEM-BADGE');
    expect(s.discoveredEvidence).not.toContain('CLUE-BADGE-UV');
    s = uvScanDocument(s, 'ITEM-BADGE');
    const code = DOCUMENTS['ITEM-BADGE'].uvBackText!.join('').match(/\d{4}/)![0];
    expect(code).toBe('4927');
    s = panel(s, 'ARCHIVE_DECK');
    expect(getTotalPowerKw(s.circuits)).toBe(13);

    s = discoverDocument(visit(s, 'ARC-04', 8, -5), 'DOC-04');
    s = collectTape(s, 'TAPE-B');
    expect(collectTape(s, 'TAPE-C')).toBe(s);
    expect(discoverDocument(s, 'DOC-05')).toBe(s);
    s = tryUnlockEvidenceBox(s, code);
    s = collectTape(s, 'TAPE-C');
    s = discoverDocument(s, 'DOC-05');
    for (const id of tapeIds) s = applyTapeDecode(s, id, filters[id]);
    expect(s.decodedTapes).toEqual(tapeIds);

    s = panel(visit(s, 'PWR-03', 10, 6), 'ARCHIVE_DECK');
    s = panel(s, 'CHAMBER_LOCK');
    expect(getTotalPowerKw(s.circuits)).toBe(14);
    s = visit(s, 'ANE-ACCESS', 13, -7);
    s = uvScanDocument(visit(s, 'ANE-05', 2.2, -6.4), 'DOC-06');
    s = panel(visit(s, 'PWR-03', 10, 6), 'CHAMBER_LOCK');
    s = panel(s, 'CORRIDOR_LIGHT');
    s = panel(s, 'CHAMBER_AMP');
    expect(getTotalPowerKw(s.circuits)).toBe(12.5);
    s = markTerminalAuditViewed(visit(s, 'CR-01', -1.6, -2.2));
    expect([...s.discoveredEvidence].sort()).toEqual([...evidenceIds].sort());
    for (const link of CONTRADICTIONS) s = tryLinkContradiction(s, link.evidenceB, link.evidenceA);
    expect(s.solvedContradictions).toHaveLength(4);
    s = submitForensicProtocol(s, protocol);
    expect(s).toMatchObject({ protocolSubmitted: true, protocolVerified: true, protocolAttempts: 0 });
    s = updateOscilloscope(visit(s, 'CR-01', 1, -2.2), cancellation);
    expect(s.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 90 });
    expect(s.oscilloscope.residualPercent).toBeLessThan(4);
    s = tickOscilloscopeCapacitor(s, 8);
    s = panel(visit(s, 'PWR-03', 10, 6), 'CHAMBER_AMP');
    s = panel(s, 'AIRLOCK_HYDRO');
    expect(getTotalPowerKw(s.circuits)).toBe(11);
    s = visit(s, 'COR-02', 16, 0);
    s = stepThreatDirector(s, input({ playerPos: s.playerPos, isMoving: true }), 13.5).state;
    s = tickOscilloscopeCapacitor(s, 13.5);
    expect(s.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 76.5 });
    expect(canOpenExitAirlock(s)).toBe(true);
    expect(triggerExitAirlock(s)).toMatchObject({ opened: true, reason: '', state: { ending: 'true_zero_phase' } });
    expect(s.ending).toBe('none');
  });

  it('seals the station on the second failed protocol and preserves that ending', () => {
    const first = submitForensicProtocol(createInitialGameState(), { ...protocol, culprit: 'LIN-01' });
    expect(first).toMatchObject({ protocolAttempts: 1, protocolVerified: false, threat: { level: 25 }, ending: 'none' });
    const second = submitForensicProtocol(first, { ...protocol, timestamp: '23:14' });
    expect(second).toMatchObject({ protocolAttempts: 2, threat: { level: 50, peakLevel: 50 }, ending: 'bad_protocol_zero' });
    expect(submitForensicProtocol(second, protocol)).toBe(second);
    expect(triggerExitAirlock(second).state).toBe(second);
    expect(triggerSecretEnding(second)).toBe(second);
    expect(stepThreatDirector(second, input(), 20)).toEqual({ state: second, events: [] });
  });

  it('enters ECHO-10 only inside the live ring in the unlocked chamber', () => {
    let s = panel(visit(createInitialGameState(), 'PWR-03', 10, 6), 'CORRIDOR_LIGHT');
    s = panel(s, 'CHAMBER_LOCK');
    s = panel(s, 'CHAMBER_AMP');
    expect(getTotalPowerKw(s.circuits)).toBe(18);
    s = updateOscilloscope(visit(s, 'CR-01', 1, -2.2), reinforcement);
    expect(s.oscilloscope).toMatchObject({ mode: 'constructive', capacitorHoldSec: 0 });
    expect(canTriggerSecretEnding(s)).toBe(false);
    expect(canTriggerSecretEnding(visit(s, 'ANE-ACCESS', 0, -7.5))).toBe(false);
    expect(canTriggerSecretEnding(visit(s, 'ANE-05', 3.5, -7.5))).toBe(false);
    expect(canTriggerSecretEnding(visit(s, 'ANE-05', 1.41, -7.58))).toBe(false);
    // Approach along the walkway inside the brass rail, clear of the chair collider.
    s = visit(s, 'ANE-05', 1.34, -7.58);
    expect(canTriggerSecretEnding({ ...s, playerPos: [1.34, 4, -7.58] })).toBe(false);
    expect(canTriggerSecretEnding(toggleCircuit(s, 'CHAMBER_LOCK'))).toBe(false);
    expect(canTriggerSecretEnding(updateOscilloscope(s, cancellation))).toBe(false);
    expect(canTriggerSecretEnding(s)).toBe(true);
    const ending = triggerSecretEnding(s);
    expect(ending.ending).toBe('secret_echo_10');
    expect(triggerSecretEnding(ending)).toBe(ending);
  });
});

describe('power, evidence and protocol transitions', () => {
  it('creates independent, deterministic starts and totals every possible breaker configuration', () => {
    const initial = createInitialGameState();
    const other = createInitialGameState();
    expect(initial).toEqual(other);
    expect(initial.playerPos).toEqual([0, 1.65, 2.2]);
    expect(initial.circuits).not.toBe(other.circuits);
    expect(initial.discoveredEvidence).not.toBe(other.discoveredEvidence);
    expect(getTotalPowerKw(initial.circuits)).toBe(8.5);
    const ratings = [5, 3.5, 4.5, 5.5, 7.5, 6];
    for (let mask = 0; mask < 64; mask++) {
      let state = initial;
      let expected = 0;
      CIRCUIT_LIST.forEach(({ id }, i) => {
        const on = Boolean(mask & (1 << i));
        if (on) expected += ratings[i];
        if (isCircuitPowered(state, id) !== on) state = toggleCircuit(state, id);
        expect(isCircuitPowered(state, id)).toBe(on);
      });
      expect(getTotalPowerKw(state.circuits)).toBe(expected);
      expect(getPowerStatus(state.circuits)).toBe(expected <= 18 ? 'safe' : expected <= 20 ? 'warning' : 'overload');
    }
    expect(initial).toEqual(other);
  });

  it('keeps ordinary inspection, UV findings and locked-box contents distinct', () => {
    const s = createInitialGameState();
    expect(tryUnlockEvidenceBox(s, '7429')).toBe(s);
    expect(uvScanDocument(s, 'DOC-05')).toBe(s);
    const opened = tryUnlockEvidenceBox(s, '4927');
    expect(opened.evidenceBoxUnlocked).toBe(true);
    expect(opened.collectedTapes).toEqual([]);
    expect(opened.discoveredDocuments).toEqual([]);
    expect(tryUnlockEvidenceBox(opened, '4927')).toBe(opened);
    const plate = discoverDocument(s, 'DOC-06');
    expect(plate.discoveredEvidence).toEqual(['DOC-06']);
    expect(discoverDocument(plate, 'DOC-06')).toBe(plate);
    const scanned = uvScanDocument(plate, 'DOC-06');
    expect(scanned.discoveredEvidence).toEqual(['DOC-06', 'CLUE-PLATE-UV']);
    expect(uvScanDocument(scanned, 'DOC-06')).toBe(scanned);
    expect(uvScanDocument(s, 'ITEM-BADGE').discoveredEvidence).toEqual(['ITEM-BADGE', 'CLUE-BADGE-UV']);
    expect(uvScanDocument(s, 'DOC-03').discoveredEvidence).toEqual(['DOC-03']);
    expect(s.discoveredEvidence).toEqual([]);
  });

  it.each(tapeIds)('checks all eight switch positions for %s and awards one decode on a powered deck', id => {
    const s = tryUnlockEvidenceBox(createInitialGameState(), '4927');
    const owned = collectTape(s, id);
    expect(collectTape(owned, id)).toBe(owned);
    expect(applyTapeDecode(owned, id, filters[id])).toBe(owned);
    const emptyDeck = toggleCircuit(s, 'ARCHIVE_DECK');
    expect(applyTapeDecode(emptyDeck, id, filters[id])).toBe(emptyDeck);
    const ready = toggleCircuit(owned, 'ARCHIVE_DECK');
    for (let mask = 0; mask < 8; mask++) {
      const filter = { reverse: Boolean(mask & 1), halfSpeed: Boolean(mask & 2), bandpass: Boolean(mask & 4) };
      const matched = filter.reverse === filters[id].reverse && filter.halfSpeed === filters[id].halfSpeed && filter.bandpass;
      const reading = evaluateTapeFilter(id, filter);
      expect(reading.matched).toBe(matched);
      expect(reading.newlyDecoded).toBe(matched);
      expect(reading.transcript).toBe(matched ? TAPES[id].decodedTranscript : TAPES[id].normalTranscript);
      expect(reading.signalQuality).toBeGreaterThanOrEqual(0);
      expect(reading.signalQuality).toBeLessThanOrEqual(1);
      if (!matched) {
        expect(reading.signalQuality).toBeLessThan(1);
        expect(applyTapeDecode(ready, id, filter)).toBe(ready);
      }
    }
    const decoded = applyTapeDecode(ready, id, filters[id]);
    expect(decoded.decodedTapes).toEqual([id]);
    expect(decoded.discoveredEvidence).toEqual([id, TAPES[id].unlocksEvidence]);
    expect(applyTapeDecode(decoded, id, filters[id])).toBe(decoded);
  });

  it('requires a live audit terminal and two found, matching board entries in either order', () => {
    const s = toggleCircuit(createInitialGameState(), 'CTRL_CORE');
    expect(markTerminalAuditViewed(s)).toBe(s);
    const logs = markTerminalAuditViewed(toggleCircuit(s, 'CTRL_CORE'));
    expect(logs.discoveredEvidence).toEqual(['LOG-SWIPE-2314', 'LOG-OVERRIDE-2316', 'LOG-VOLT-2317']);
    expect(markTerminalAuditViewed(logs)).toBe(logs);
    expect(tryLinkContradiction(logs, 'DOC-01', 'LOG-SWIPE-2314')).toBe(logs);
    expect(tryLinkContradiction(logs, 'LOG-VOLT-2317', 'LOG-SWIPE-2314')).toBe(logs);
    expect(tryLinkContradiction(logs, 'LOG-VOLT-2317', 'LOG-VOLT-2317')).toBe(logs);
    const found = discoverDocument(logs, 'DOC-01');
    const linked = tryLinkContradiction(found, 'LOG-SWIPE-2314', 'DOC-01');
    expect(linked.solvedContradictions).toEqual(tryLinkContradiction(found, 'DOC-01', 'LOG-SWIPE-2314').solvedContradictions);
    expect(linked.solvedContradictions).toHaveLength(1);
    expect(tryLinkContradiction(linked, 'DOC-01', 'LOG-SWIPE-2314')).toBe(linked);
  });

  it.each(['２３：１７', ' 23 : 17 ', '23:17:00', '2317'])('normalizes the incident minute from %s', timestamp => {
    const s = submitForensicProtocol(createInitialGameState(), { ...protocol, timestamp });
    expect(s.protocolSubmission.timestamp).toBe('23:17');
    expect(s.protocolVerified).toBe(true);
    expect(submitForensicProtocol(s, { ...protocol, culprit: '' })).toBe(s);
  });

  it.each<Partial<ForensicSubmission>>([
    { culprit: '' }, { culprit: 'ZHOU-03' }, { timestamp: '23:14' }, { timestamp: '23:17:59' },
    { timestamp: '23:170' }, { timestamp: 'x23:17' }, { anchorCircuit: 'CHAMBER_LOCK' },
  ])('rejects incomplete or inconsistent incident data %o', change => {
    const s = withThreat(createInitialGameState(), 90);
    const wrong = submitForensicProtocol(s, { ...protocol, ...change });
    expect(wrong).toMatchObject({ protocolVerified: false, protocolAttempts: 1, threat: { level: 100, peakLevel: 100 } });
    const corrected = submitForensicProtocol(wrong, protocol);
    expect(corrected).toMatchObject({ protocolVerified: true, protocolAttempts: 1, ending: 'none' });
    expect(s.threat.level).toBe(90);
  });

  it('unlocks the three hints in order and caps each of the five stages independently', () => {
    let s = createInitialGameState();
    expect(unlockNextHintTier(s, '__proto__')).toBe(s);
    expect(HINT_TIERS.map(h => h.stage)).toEqual(['power', 'archive', 'forensics', 'oscilloscope', 'escape']);
    for (const hint of HINT_TIERS) {
      expect(new Set([hint.tier1, hint.tier2, hint.tier3]).size).toBe(3);
      expect(s.hintLevelsUnlocked[hint.id]).toBe(0);
      for (const tier of [1, 2, 3]) {
        s = unlockNextHintTier(s, hint.id);
        expect(s.hintLevelsUnlocked[hint.id]).toBe(tier);
      }
      expect(unlockNextHintTier(s, hint.id)).toBe(s);
    }
  });
});

describe('two-channel interference and the hold circuit', () => {
  it('agrees with analytic equal-frequency RMS across the full phase dial', () => {
    let last = Infinity;
    for (let delta = 0; delta <= 180; delta += 5) {
      const wave = computeWaveInterference(42.5, 60 + delta, 1.5);
      // Two equal-amplitude sinusoids add to 2 A cos(delta/2). Both
      // branches share this phase shift, so this also holds for their sum.
      const analytic = 200 * Math.cos(delta * Math.PI / 360);
      expect(wave.residualPercent).toBeCloseTo(analytic, 6);
      expect(wave.residualPercent).toBeLessThan(last);
      expect(wave.phaseDeltaDeg).toBe(delta);
      last = wave.residualPercent;
    }
    expect(computeWaveInterference(42.5, 60, 1.5)).toMatchObject({ mode: 'constructive', freqErrorHz: 0, harmonicMatch: true });
    expect(computeWaveInterference(42.5, 240, 1.5).mode).toBe('cancelled');
  });

  it('loses cancellation continuously on either side of the carrier and measures the overtone', () => {
    for (const direction of [-1, 1]) {
      let last = -1;
      for (const detune of [0, 0.1, 0.25, 0.5, 0.75, 1.5, 3]) {
        const wave = computeWaveInterference(42.5 + direction * detune, 240, 1.5);
        expect(wave.residualPercent).toBeGreaterThan(last);
        expect(wave.freqErrorHz).toBeCloseTo(detune);
        expect(wave.mode).toBe(detune <= 0.5 ? 'cancelled' : 'idle');
        last = wave.residualPercent;
      }
    }
    for (const ratio of [1, 1.25, 2]) {
      const wrongPartial = computeWaveInterference(42.5, 240, ratio);
      expect(wrongPartial).toMatchObject({ mode: 'idle', harmonicMatch: false });
      expect(wrongPartial.residualPercent).toBeGreaterThan(10);
    }
  });

  it('includes all tolerance corners and requires frequency, phase and the exact 3:2 ratio together', () => {
    for (const f of [42, 42.5, 43]) {
      for (const shift of [-6, 0, 6]) {
        const cancel = computeWaveInterference(f, 240 + shift, 1.5);
        const add = computeWaveInterference(f, 60 + shift, 1.5);
        expect(cancel.mode).toBe('cancelled');
        expect(cancel.residualPercent).toBeLessThanOrEqual(12);
        expect(add.mode).toBe('constructive');
        expect(add.residualPercent).toBeGreaterThanOrEqual(185);
      }
    }
    for (const phase of [60, 240]) {
      expect(computeWaveInterference(41.999, phase, 1.5).mode).toBe('idle');
      expect(computeWaveInterference(43.001, phase, 1.5).mode).toBe('idle');
      expect(computeWaveInterference(42.5, phase - 6.001, 1.5).mode).toBe('idle');
      expect(computeWaveInterference(42.5, phase + 6.001, 1.5).mode).toBe('idle');
      expect(computeWaveInterference(42.5, phase, 1.500001).mode).toBe('idle');
    }
  });

  it('wraps negative and multi-turn angles continuously across 359° and 1°', () => {
    for (const phase of [0, 1, 60, 240, 359]) {
      const base = computeWaveInterference(42.5, phase, 1.5);
      expect(computeWaveInterference(42.5, phase - 720, 1.5)).toEqual(base);
      expect(computeWaveInterference(42.5, phase + 1080, 1.5)).toEqual(base);
    }
    const before = computeWaveInterference(42.5, 359, 1.5);
    const after = computeWaveInterference(42.5, 1, 1.5);
    expect([before.phaseDeltaDeg, after.phaseDeltaDeg]).toEqual([61, 59]);
    expect(Math.abs(before.residualPercent - after.residualPercent)).toBeLessThan(4);
  });

  it('keeps the stored null through a cutoff, expires at 90 seconds, and can reacquire', () => {
    let s = updateOscilloscope(createInitialGameState(), { ...cancellation, phaseDeg: -120 });
    expect(s.oscilloscope).toMatchObject({ mode: 'idle', phaseDeg: 240, capacitorHoldSec: 0 });
    s = toggleCircuit(s, 'CHAMBER_AMP');
    expect(s.oscilloscope.mode).toBe('cancelled');
    s = tickOscilloscopeCapacitor(s, 190);
    expect(s.oscilloscope.capacitorHoldSec).toBe(90);
    s = toggleCircuit(s, 'CHAMBER_AMP');
    s = tickOscilloscopeCapacitor(s, 89.75);
    expect(s.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 0.25 });
    for (const dt of [-1, 0, Infinity, NaN]) expect(tickOscilloscopeCapacitor(s, dt)).toBe(s);
    const expired = tickOscilloscopeCapacitor(s, 0.25);
    expect(expired.oscilloscope).toMatchObject({ mode: 'idle', capacitorHoldSec: 0, residualPercent: 100 });
    expect(tickOscilloscopeCapacitor(s, 900)).toEqual(expired);
    const relocked = toggleCircuit(expired, 'CHAMBER_AMP');
    expect(relocked.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 90 });
    expect(updateOscilloscope(relocked, { phaseDeg: 60 }).oscilloscope).toMatchObject({ mode: 'constructive', capacitorHoldSec: 0 });
    const coreOff = toggleCircuit(relocked, 'CTRL_CORE');
    expect(tickOscilloscopeCapacitor(coreOff, 92).oscilloscope.mode).toBe('idle');
    expect(updateOscilloscope(s, { frequencyHz: NaN, phaseDeg: Infinity, harmonicRatio: 0 }).oscilloscope).toEqual(s.oscilloscope);
  });

  it('reports the missing interlock in Chinese and distinguishes a stored null from a live output', () => {
    let s = createInitialGameState();
    expect(triggerExitAirlock(s)).toMatchObject({ state: s, opened: false, reason: expect.stringContaining('协议') });
    s = submitForensicProtocol(s, protocol);
    expect(triggerExitAirlock(s).reason).toContain('消音');
    s = updateOscilloscope(toggleCircuit(s, 'CHAMBER_AMP'), cancellation);
    expect(triggerExitAirlock(s).reason).toContain('液压');
    s = toggleCircuit(toggleCircuit(s, 'CHAMBER_AMP'), 'AIRLOCK_HYDRO');
    expect(canOpenExitAirlock(s)).toBe(true);
    expect(canOpenExitAirlock({ ...s, oscilloscope: { ...s.oscilloscope, mode: 'idle' } })).toBe(true);
    const late = tickOscilloscopeCapacitor(s, 90);
    expect(triggerExitAirlock(late)).toMatchObject({ state: late, opened: false, reason: expect.stringContaining('消音') });
  });

  it('releases the null on the same frame at 60 Hz as on a single 90-second tick', () => {
    const live = updateOscilloscope(toggleCircuit(createInitialGameState(), 'CHAMBER_AMP'), cancellation);
    const cutoff = toggleCircuit(live, 'CHAMBER_AMP');
    let s = cutoff;
    for (let frame = 1; frame < 90 * 60; frame++) s = tickOscilloscopeCapacitor(s, 1 / 60);
    expect(s.oscilloscope.mode).toBe('cancelled');
    s = tickOscilloscopeCapacitor(s, 1 / 60);
    expect(s).toEqual(tickOscilloscopeCapacitor(cutoff, 90));
  });
});

describe('acoustic threat director', () => {
  it('uses the prescribed per-second movement, darkness, reflection, sweep and load rates', () => {
    const moderate = toggleCircuit(createInitialGameState(), 'ARCHIVE_DECK'); // 13 kW
    const delta = (state: GameState, changes: Partial<ThreatInput>) => {
      const seed = withThreat(state, 30);
      return stepThreatDirector(seed, input({ isMoving: true, flashlightMode: 'white', ...changes }), 1).state.threat.level - 30;
    };
    expect(delta(moderate, {})).toBeCloseTo(0.8);
    expect(delta(moderate, { isSprinting: true })).toBe(4);
    expect(delta(moderate, { isCrouching: true, isSprinting: true })).toBe(-2.5);
    expect(delta(moderate, { isMoving: false, isSprinting: true })).toBe(-2.5);
    expect(delta(moderate, { flashlightMode: 'off' })).toBeCloseTo(0.8 - 2);
    expect(delta(moderate, { lookingAtObservationGlass: true })).toBeCloseTo(0.8 + 3);
    expect(delta(moderate, { lookingAtObservationGlass: true, flashlightMode: 'uv' })).toBeCloseTo(0.8);
    expect(delta(moderate, { oscilloscopeActiveUncalibrated: true })).toBeCloseTo(0.8 + 4);
    const sixteen = toggleCircuit(createInitialGameState(), 'CHAMBER_AMP');
    const twelveHalf = toggleCircuit(sixteen, 'CORRIDOR_LIGHT');
    const eighteen = toggleCircuit(twelveHalf, 'CHAMBER_LOCK');
    const eighteenHalf = toggleCircuit(twelveHalf, 'AIRLOCK_HYDRO');
    expect(delta(twelveHalf, {})).toBeCloseTo(0.8 - 1.5);
    expect(delta(sixteen, {})).toBeCloseTo(0.8);
    expect(delta(eighteen, {})).toBeCloseTo(0.8 + 2.5);
    expect(delta(eighteenHalf, {})).toBeCloseTo(0.8 + 6);
    expect(delta(twelveHalf, { isCrouching: true, flashlightMode: 'off' })).toBe(-6);
  });

  it('meters sources in dB and lets stillness in the dark recover to baseline', () => {
    const black = toggleCircuit(toggleCircuit(createInitialGameState(), 'CTRL_CORE'), 'CORRIDOR_LIGHT');
    const quiet = stepThreatDirector(black, input(), 1).state.threat.noiseDb;
    const movingDb = (isSprinting: boolean, isCrouching: boolean) =>
      stepThreatDirector(black, input({ isMoving: true, isSprinting, isCrouching }), 1).state.threat.noiseDb;
    const crouch = movingDb(false, true);
    const walk = movingDb(false, false);
    const run = movingDb(true, false);
    expect(quiet).toBe(24);
    expect(crouch).toBeGreaterThan(quiet);
    expect(walk).toBeGreaterThan(crouch);
    expect(run).toBeGreaterThan(walk);
    expect(run).toBeLessThanOrEqual(92);
    const cool = stepThreatDirector(withThreat(black, 70), input({ isCrouching: true }), 20).state.threat;
    expect(cool).toMatchObject({ level: 0, peakLevel: 70, cmosGlitch: 0, silhouetteAlpha: 0 });
  });

  it('trips only non-essential feeds after six continuous seconds above 20 kW', () => {
    const s = allCircuitsOn();
    const before = stepThreatDirector(s, input(), 5.99);
    expect(before.state.threat.overloadTimerSec).toBeCloseTo(5.99);
    expect(before.events.some(e => e.type === 'breaker_trip')).toBe(false);
    const trip = stepThreatDirector(before.state, input(), 0.01);
    expect(trip.events.filter(e => e.type === 'breaker_trip')).toMatchObject([{ roomId: 'PWR-03', timestampMs: 6000 }]);
    expect(trip.state.circuits).toEqual(createInitialGameState().circuits);
    expect(trip.state.threat).toMatchObject({ overloadTimerSec: 0, noiseDb: 90 });
    expect(stepThreatDirector(trip.state, input(), 10).events.some(e => e.type === 'breaker_trip')).toBe(false);
    expect(getTotalPowerKw(s.circuits)).toBe(32);
  });

  it('resets the thermal delay even for a brief switch through exactly 20 kW', () => {
    let s = toggleCircuit(allCircuitsOn(), 'ARCHIVE_DECK'); // 27.5
    s = stepThreatDirector(s, input(), 5).state;
    s = toggleCircuit(s, 'CHAMBER_AMP'); // 20
    expect(getTotalPowerKw(s.circuits)).toBe(20);
    expect(s.threat.overloadTimerSec).toBe(0);
    expect(stepThreatDirector(s, input(), 8).events.some(e => e.type === 'breaker_trip')).toBe(false);
    s = toggleCircuit(s, 'CHAMBER_AMP');
    const before = stepThreatDirector(s, input(), 5.5);
    expect(before.state.circuits.CHAMBER_AMP).toBe(true);
    expect(stepThreatDirector(before.state, input(), 0.5).state.circuits.CHAMBER_AMP).toBe(false);
  });

  it('agrees on the trip time and post-trip threat at frame rate and over a long frame', () => {
    const seed = toggleCircuit(allCircuitsOn(), 'CORRIDOR_LIGHT');
    const bulk = stepThreatDirector(seed, input(), 8);
    let state = seed;
    const times: number[] = [];
    for (let frame = 0; frame < 8 * 60; frame++) {
      const next = stepThreatDirector(state, input(), 1 / 60);
      state = next.state;
      times.push(...next.events.filter(e => e.type === 'breaker_trip').map(e => e.timestampMs));
    }
    expect(times).toEqual([6000]);
    expect(state.threat.level).toBeCloseTo(bulk.state.threat.level, 7);
    expect(state.threat.noiseDb).toBeCloseTo(bulk.state.threat.noiseDb, 7);
    expect(state.circuits).toEqual(bulk.state.circuits);
    expect(state.circuits.CORRIDOR_LIGHT).toBe(false);
  });

  it('rotates the CR-01 chair once, only outside the field of view', () => {
    const s = withThreat(createInitialGameState(), 35);
    const facing = input({ playerForward: [0, -0.1, -1] });
    const away = input({ playerForward: [0, 0, 1] });
    expect(stepThreatDirector(s, facing, 0.1).state.threat.chairRotated).toBe(false);
    expect(stepThreatDirector(s, input({ playerForward: [0, 0, 0] }), 0.1).state.threat.chairRotated).toBe(false);
    expect(stepThreatDirector(visit(s, 'ARC-04', 7, -6), away, 0.1).state.threat.chairRotated).toBe(false);
    const turn = stepThreatDirector(s, away, 0.1);
    expect(turn.events.filter(e => e.type === 'chair_rotate')).toMatchObject([{ roomId: 'CR-01' }]);
    expect(turn.state.threat.chairRotated).toBe(true);
    const worldPose = input({ playerPos: { x: 0, y: 1.65, z: 2.2 }, playerForward: { x: 0, y: 0, z: 1 } });
    expect(stepThreatDirector(s, worldPose, 0.1)).toEqual(turn);
    expect(stepThreatDirector(turn.state, away, 0.1).events.some(e => e.type === 'chair_rotate')).toBe(false);
  });

  it('retains a charged null on a protective trip and drops an unbuffered constructive output', () => {
    for (const settings of [cancellation, reinforcement]) {
      const before = updateOscilloscope(allCircuitsOn(), settings);
      const trip = stepThreatDirector(before, input(), 6).state;
      expect(trip.circuits.CHAMBER_AMP).toBe(false);
      if (settings.phaseDeg === 240) {
        expect(trip.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 90 });
        expect(tickOscilloscopeCapacitor(trip, 1).oscilloscope.capacitorHoldSec).toBe(89);
      } else {
        expect(trip.oscilloscope).toMatchObject({ mode: 'idle', capacitorHoldSec: 0 });
      }
    }
  });

  it('stages reproducible, spatial cues at rising levels without mutating the input', () => {
    const seed = toggleCircuit(createInitialGameState(), 'ARCHIVE_DECK');
    const snapshot = structuredClone(seed);
    const rising = input({ isMoving: true, isSprinting: true, flashlightMode: 'white',
      lookingAtObservationGlass: true, oscilloscopeActiveUncalibrated: true });
    const outcome = stepThreatDirector(seed, rising, 8);
    expect(stepThreatDirector(seed, rising, 8)).toEqual(outcome);
    expect(seed).toEqual(snapshot);
    expect(outcome.state.threat.level).toBe(88);
    expect(outcome.state.threat.cmosGlitch).toBeGreaterThan(0);
    expect(outcome.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'pipe_knock' }),
      expect.objectContaining({ type: 'fluorescent_die', roomId: 'COR-02' }),
      expect.objectContaining({ type: 'footsteps_behind', roomId: 'ANE-05' }),
      expect.objectContaining({ type: 'glass_silhouette', roomId: 'ANE-05' }),
      expect.objectContaining({ type: 'breathing_vent' }),
      expect.objectContaining({ type: 'tape_click', roomId: 'ARC-04' }),
    ]));
    const timestamps = outcome.events.map(e => e.timestampMs);
    expect(timestamps).toEqual([...timestamps].sort((a, b) => a - b));
    expect(new Set(outcome.events.map(e => e.id)).size).toBe(outcome.events.length);
    let fine = seed;
    const fineEventIds: string[] = [];
    for (let frame = 0; frame < 8 * 60; frame++) {
      const step = stepThreatDirector(fine, rising, 1 / 60);
      fine = step.state;
      fineEventIds.push(...step.events.map(e => e.id));
    }
    expect(fineEventIds).toEqual(outcome.events.map(e => e.id));
    expect(fine.threat.level).toBeCloseTo(outcome.state.threat.level, 7);
    for (const event of outcome.events) {
      expect(event.intensity).toBeGreaterThanOrEqual(0);
      expect(event.intensity).toBeLessThanOrEqual(1);
    }
    for (const dt of [NaN, Infinity, 0, -1]) expect(stepThreatDirector(seed, rising, dt)).toEqual({ state: seed, events: [] });
  });

  it('shows the glass silhouette only during a short flicker above threshold', () => {
    const seed = withThreat(toggleCircuit(createInitialGameState(), 'ARCHIVE_DECK'), 55);
    const glass = input({ lookingAtObservationGlass: true, flashlightMode: 'white' });
    const before = stepThreatDirector(seed, glass, 0.2);
    const peak = stepThreatDirector(seed, glass, 0.65);
    const after = stepThreatDirector(seed, glass, 1.1);
    expect(before.state.threat.silhouetteAlpha).toBe(0);
    expect(peak.state.threat.silhouetteAlpha).toBeGreaterThan(0);
    expect(peak.state.threat.silhouetteAlpha).toBeLessThan(1);
    expect(peak.events).toContainEqual(expect.objectContaining({ type: 'glass_silhouette', timestampMs: 250 }));
    expect(after.state.threat.silhouetteAlpha).toBe(0);
    expect(peak.state.threat.glassCondensationVisible).toBe(true);
    expect(stepThreatDirector(withThreat(seed, 46), glass, 0.65).state.threat.silhouetteAlpha).toBe(0);
    expect(stepThreatDirector(seed, input(), 0.65).state.threat.silhouetteAlpha).toBe(0);
  });

  it('recovers from a sensory breach at the console with a cooldown and the case file intact', () => {
    let s = discoverDocument(createInitialGameState(), 'DOC-01');
    s = markTerminalAuditViewed(toggleCircuit(s, 'ARCHIVE_DECK'));
    s = withThreat(visit(s, 'ARC-04', 9, -7), 99);
    const loud = input({ isMoving: true, isSprinting: true, flashlightMode: 'white', playerPos: s.playerPos });
    const breach = stepThreatDirector(s, loud, 0.25);
    expect(breach.events.filter(e => e.type === 'sensory_breach')).toMatchObject([{ roomId: 'ARC-04', timestampMs: 250 }]);
    expect(breach.state).toMatchObject({
      currentRoom: 'CR-01', playerPos: [0, 1.65, 2.2], ending: 'none', circuits: { ARCHIVE_DECK: false },
      threat: { level: 38, peakLevel: 100, breachCount: 1, noiseDb: 92, cmosGlitch: 1 },
    });
    expect(breach.state.discoveredEvidence).toEqual(s.discoveredEvidence);
    const rested = stepThreatDirector(breach.state, input(), breach.state.threat.cooldownSec);
    expect(rested.events).toEqual([]);
    expect(rested.state.threat.cooldownSec).toBe(0);
    expect(stepThreatDirector(rested.state, input(), 2).state.threat.level).toBeLessThan(38);
    const terminalSpike = submitForensicProtocol(withThreat(s, 85), { ...protocol, timestamp: '23:14' });
    expect(stepThreatDirector(terminalSpike, input(), 0.1).events[0]?.type).toBe('sensory_breach');
  });
});

describe('version 1 local save slot', () => {
  it('continues a nearly tripped breaker at the original station timestamp after a reload', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const before = stepThreatDirector(allCircuitsOn(), input(), 5.75).state;
    expect(saveGameState(before)).toBe(true);
    const after = stepThreatDirector(loadGameState()!, input(), 0.25);
    expect(after.events.filter(e => e.type === 'breaker_trip')).toMatchObject([{ timestampMs: 6000 }]);
    expect(after.state.threat.overloadTimerSec).toBe(0);
  });

  it('round-trips a mid-evacuation state, including the held null and future director sequence', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    expect(loadGameState()).toBeNull();
    expect(hasSavedGame()).toBe(false);
    let s = tryUnlockEvidenceBox(uvScanDocument(createInitialGameState(), 'ITEM-BADGE'), '4927');
    s = collectTape(toggleCircuit(s, 'ARCHIVE_DECK'), 'TAPE-C');
    s = applyTapeDecode(s, 'TAPE-C', filters['TAPE-C']);
    s = markTerminalAuditViewed(discoverDocument(s, 'DOC-01'));
    s = tryLinkContradiction(s, 'DOC-01', 'LOG-SWIPE-2314');
    s = unlockNextHintTier(submitForensicProtocol(s, protocol), 'escape');
    s = updateOscilloscope(toggleCircuit(s, 'CHAMBER_AMP'), cancellation);
    s = tickOscilloscopeCapacitor(toggleCircuit(s, 'CHAMBER_AMP'), 17.25);
    s = { ...s, started: true, notes: '值更簿复核完毕。', playerPitch: -0.2, playerYaw: 0.8 };
    s = stepThreatDirector(withThreat(s, 55), input({ flashlightMode: 'uv' }), 1.75).state;
    expect(saveGameState(s)).toBe(true);
    expect(storage.key(0)).toBe(saveKey);
    expect(hasSavedGame()).toBe(true);
    const loaded = loadGameState()!;
    expect(loaded).toEqual(s);
    expect(loaded.threat).not.toBe(s.threat);
    expect(tickOscilloscopeCapacitor(loaded, 3)).toEqual(tickOscilloscopeCapacitor(s, 3));
    expect(stepThreatDirector(loaded, input(), 8)).toEqual(stepThreatDirector(s, input(), 8));
    storage.setItem('other-slot', 'retain');
    expect(clearGameState()).toBe(true);
    expect(hasSavedGame()).toBe(false);
    expect(storage.getItem('other-slot')).toBe('retain');
  });

  it('rejects broken JSON, old versions and malformed nested values and can then save afresh', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    const s = createInitialGameState();
    const invalid = [
      undefined, null, [], 0, 'data', {}, { ...s, version: 2 }, { ...s, threat: null },
      { ...s, circuits: { CTRL_CORE: true } }, { ...s, circuits: { ...s.circuits, CHAMBER_AMP: 'off' } },
      { ...s, playerPos: [0, 1] }, { ...s, playerPos: [0, null, 2] }, { ...s, battery: -1 },
      { ...s, currentRoom: 'EXIT-00' }, { ...s, flashlightMode: 'blue' }, { ...s, ending: 'won' },
      { ...s, discoveredEvidence: ['__proto__'] }, { ...s, discoveredEvidence: ['DOC-01', 'DOC-01'] },
      { ...s, decodedTapes: ['TAPE-C'] }, { ...s, uvScannedDocuments: ['ITEM-BADGE'] },
      { ...s, solvedContradictions: [15] }, { ...s, hintLevelsUnlocked: { escape: 4 } },
      { ...s, hintLevelsUnlocked: { ['__proto__']: 2 } }, { ...s, protocolAttempts: 1.5 },
      { ...s, protocolSubmission: { ...s.protocolSubmission, culprit: 'UNKNOWN' } },
      { ...s, protocolSubmission: { ...s.protocolSubmission, anchorCircuit: 'bogus' } },
      { ...s, oscilloscope: { ...s.oscilloscope, mode: 'locked' } },
      { ...s, oscilloscope: { ...s.oscilloscope, capacitorHoldSec: 91 } },
      { ...s, threat: { ...s.threat, level: 101 } }, { ...s, threat: { ...s.threat, cmosGlitch: -0.1 } },
    ];
    for (const value of invalid) {
      storage.setItem(saveKey, JSON.stringify(value) ?? '{broken');
      expect(loadGameState()).toBeNull();
      expect(hasSavedGame()).toBe(false);
    }
    storage.setItem(saveKey, JSON.stringify(s).replace('"elapsedSec":0', '"elapsedSec":1e999'));
    expect(loadGameState()).toBeNull();
    expect(saveGameState(s)).toBe(true);
    expect(loadGameState()).toEqual(s);
  });

  it('preserves the previous slot on a failed validation or quota write', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    const s = createInitialGameState();
    expect(saveGameState(s)).toBe(true);
    expect(saveGameState({ ...s, playerYaw: NaN })).toBe(false);
    const sparse = new Array<EvidenceId>(1);
    expect(saveGameState({ ...s, discoveredEvidence: sparse })).toBe(false);
    expect(loadGameState()).toEqual(s);
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    expect(saveGameState(discoverDocument(s, 'DOC-01'))).toBe(false);
    expect(loadGameState()).toEqual(s);
  });

  it('handles absent storage and denied reads, writes and erases', () => {
    const denied = () => { throw new Error('SecurityError'); };
    for (const storage of [undefined, { getItem: denied, setItem: denied, removeItem: denied }]) {
      vi.stubGlobal('localStorage', storage);
      expect(saveGameState(createInitialGameState())).toBe(false);
      expect(loadGameState()).toBeNull();
      expect(hasSavedGame()).toBe(false);
      expect(clearGameState()).toBe(false);
    }
  });
});
