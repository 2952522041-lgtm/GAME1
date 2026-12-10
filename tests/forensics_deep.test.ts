/// <reference types="vite/client" />

import { CanvasTexture, MeshPhysicalMaterial, Scene, Texture } from 'three';
import { parseSync } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CIRCUITS, CONTRADICTIONS, DOCUMENTS, EVIDENCE_CATALOG, STAFF_PROFILES, TAPES, TERMINAL_LOGS,
} from '../src/data/truthTable';
import { buildBunkerWorld } from '../src/graphics/worldBuilder';
import {
  applyTapeDecode, canOpenExitAirlock, collectTape, computeWaveInterference, createInitialGameState,
  discoverDocument, evaluateTapeFilter, getPowerStatus, getTotalPowerKw, isCircuitPowered,
  markTerminalAuditViewed, submitForensicProtocol, tickOscilloscopeCapacitor, toggleCircuit,
  triggerExitAirlock, triggerSecretEnding, tryLinkContradiction, tryUnlockEvidenceBox,
  unlockNextHintTier, updateOscilloscope, uvScanDocument,
} from '../src/systems/puzzleEngine';
import { loadGameState, saveGameState } from '../src/systems/saveSystem';
import { stepThreatDirector, type ThreatInput } from '../src/systems/threatDirector';
import type {
  AnomalyEvent, CircuitId, DocumentId, EvidenceId, FlashlightMode, ForensicSubmission, GameState,
  RoomId, TapeFilterState, TapeId,
} from '../src/types';
import typeDeclarations from '../src/types.ts?raw';

const protocol = { culprit: 'CHEN-02', timestamp: '23:17', anchorCircuit: 'CHAMBER_AMP' } as const;
const cancellation = { frequencyHz: 42.5, phaseDeg: 240, harmonicRatio: 1.5 };
const constructive = { ...cancellation, phaseDeg: 60 };
const filters: Record<TapeId, TapeFilterState> = {
  'TAPE-A': { reverse: false, halfSpeed: false, bandpass: true },
  'TAPE-B': { reverse: false, halfSpeed: true, bandpass: true },
  'TAPE-C': { reverse: true, halfSpeed: false, bandpass: true },
};
const positions: Record<RoomId, GameState['playerPos']> = {
  'CR-01': [0, 1.65, 2.2], 'COR-02': [16, 1.65, 0], 'PWR-03': [12, 1.65, 5.5],
  'ARC-04': [9, 1.65, -6], 'ANE-ACCESS': [13, 1.65, -7], 'ANE-05': [1.2, 1.65, -7.58],
};
const rooms = Object.keys(positions) as RoomId[];
const quiet: ThreatInput = {
  isMoving: false, isSprinting: false, isCrouching: false, flashlightMode: 'off',
  lookingAtObservationGlass: false, oscilloscopeActiveUncalibrated: false,
  playerPos: positions['CR-01'], playerForward: [0, 0, -1],
};

// Independent panel nameplates, in kW, from the station design.
const ratings: Record<CircuitId, number> = {
  CTRL_CORE: 5, CORRIDOR_LIGHT: 3.5, ARCHIVE_DECK: 4.5,
  CHAMBER_LOCK: 5.5, CHAMBER_AMP: 7.5, AIRLOCK_HYDRO: 6,
};
const circuits = Object.keys(ratings) as CircuitId[];
const configurations = Array.from({ length: 2 ** circuits.length }, (_, mask) =>
  circuits.filter((_, bit) => (mask & (1 << bit)) !== 0));
const ratedLoad = (feeds: readonly CircuitId[]) => feeds.reduce((kw, id) => kw + ratings[id], 0);

function visit(state: GameState, room: RoomId): GameState {
  return { ...state, currentRoom: room, playerPos: [...positions[room]] };
}

// The panel can reach any target by dropping surplus feeds before adding new ones.
// Only deliberate overload fixtures raise the per-flip limit above the safe budget.
function routePower(state: GameState, feeds: readonly CircuitId[], limitKw = 18): GameState {
  let next = visit(state, 'PWR-03');
  for (const on of [false, true]) {
    for (const id of circuits) {
      if (feeds.includes(id) === on && next.circuits[id] !== on) {
        next = toggleCircuit(next, id);
        expect(getTotalPowerKw(next.circuits), `switch ${id} ${on ? 'on' : 'off'}`).toBeLessThanOrEqual(limitKw);
      }
    }
  }
  expect(circuits.filter(id => next.circuits[id])).toEqual(circuits.filter(id => feeds.includes(id)));
  return next;
}

type Action = (state: GameState) => GameState;

function atDocument(state: GameState, id: DocumentId) {
  const room = DOCUMENTS[id].roomId;
  if (room === 'ANE-05') expect(isCircuitPowered(state, 'CHAMBER_LOCK')).toBe(true);
  return visit(state, room);
}
const inspect = (id: DocumentId): Action => state => discoverDocument(atDocument(state, id), id);
const scan = (id: DocumentId): Action => state =>
  uvScanDocument({ ...atDocument(state, id), flashlightMode: 'uv' }, id);
const pickUp = (id: TapeId): Action => state => collectTape(visit(state, TAPES[id].roomId), id);
const decode = (id: TapeId): Action => state => applyTapeDecode(visit(state, 'ARC-04'), id, filters[id]);
const audit: Action = state => markTerminalAuditViewed(visit(state, 'CR-01'));

// A new member of the EvidenceId union must supply a playable acquisition here.
const acquire = {
  'DOC-01': inspect('DOC-01'), 'DOC-02': inspect('DOC-02'), 'DOC-03': inspect('DOC-03'),
  'DOC-04': inspect('DOC-04'), 'DOC-05': inspect('DOC-05'), 'DOC-06': inspect('DOC-06'),
  'ITEM-BADGE': inspect('ITEM-BADGE'),
  'TAPE-A': pickUp('TAPE-A'), 'TAPE-B': pickUp('TAPE-B'), 'TAPE-C': pickUp('TAPE-C'),
  'CLUE-BADGE-UV': scan('ITEM-BADGE'), 'CLUE-PLATE-UV': scan('DOC-06'),
  'CLUE-TAPE-A-FREQ': decode('TAPE-A'), 'CLUE-TAPE-B-VOICE': decode('TAPE-B'),
  'CLUE-TAPE-C-HARMONIC': decode('TAPE-C'),
  'LOG-SWIPE-2314': audit, 'LOG-OVERRIDE-2316': audit, 'LOG-VOLT-2317': audit,
} satisfies Record<EvidenceId, Action>;
const evidenceIds = Object.keys(acquire) as EvidenceId[];

// Vitest erases TS types. Read the union itself so a newly declared but
// unregistered ID also fails a plain vitest run, even before a project typecheck.
function declaredEvidenceIds(): string[] {
  const parsed = parseSync('types.ts', typeDeclarations);
  expect(parsed.errors).toHaveLength(0);
  const aliases = parsed.program.body.flatMap(node => {
    const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
    return declaration?.type === 'TSTypeAliasDeclaration' ? [declaration] : [];
  });
  function members(name: string): string[] {
    const type = aliases.find(alias => alias.id.name === name)?.typeAnnotation;
    if (!type) throw new Error(`Missing evidence type alias ${name}`);
    const terms = type.type === 'TSUnionType' ? type.types : [type];
    return terms.flatMap(term => {
      if (term.type === 'TSLiteralType' && term.literal.type === 'Literal' && typeof term.literal.value === 'string') {
        return [term.literal.value];
      }
      if (term.type === 'TSTypeReference' && term.typeName.type === 'Identifier') return members(term.typeName.name);
      throw new Error(`Expected a literal ID or an alias in ${name}, got ${term.type}`);
    });
  }
  return members('EvidenceId');
}

const casePairs = {
  alibi: ['DOC-01', 'LOG-SWIPE-2314'],
  forgery: ['LOG-OVERRIDE-2316', 'CLUE-TAPE-B-VOICE'],
  'breach-time': ['DOC-03', 'CLUE-TAPE-B-VOICE'],
  'counter-phase': ['DOC-05', 'CLUE-PLATE-UV'],
} satisfies Record<string, [EvidenceId, EvidenceId]>;

function capture(text: string, pattern: RegExp) {
  const match = pattern.exec(text);
  if (!match?.[1]) throw new Error(`Missing clue ${pattern} in ${text}`);
  return match[1];
}
function openFromBadge(state: GameState) {
  expect(state.discoveredEvidence).toContain('CLUE-BADGE-UV');
  const code = capture(DOCUMENTS['ITEM-BADGE'].uvBackText!.join('\n'), /\b(\d{4})\b/u);
  return tryUnlockEvidenceBox(visit(state, 'ARC-04'), code);
}

function* permutations<T>(items: readonly T[]): Generator<T[]> {
  if (items.length === 0) yield [];
  for (const [i, item] of items.entries()) {
    for (const tail of permutations(items.filter((_, j) => j !== i))) yield [item, ...tail];
  }
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('forensic provenance and order-independent deduction', () => {
  it('earns the entire catalog from an empty file and attributes each award to its action', () => {
    const declared = declaredEvidenceIds().sort();
    expect(Object.keys(EVIDENCE_CATALOG).sort()).toEqual(declared);
    expect([...evidenceIds].sort()).toEqual(declared);
    for (const id of evidenceIds) expect(EVIDENCE_CATALOG[id].id).toBe(id);
    let state = createInitialGameState();
    expect(state.discoveredEvidence).toEqual([]);
    const earn = (id: EvidenceId, awarded: EvidenceId[] = [id]) => {
      const before = [...state.discoveredEvidence];
      state = acquire[id](state);
      expect([...state.discoveredEvidence].sort(), id).toEqual([...before, ...awarded].sort());
      expect(acquire[id](state).discoveredEvidence, `repeat ${id}`).toEqual(state.discoveredEvidence);
    };

    earn('DOC-01');
    earn('TAPE-A');
    earn('LOG-SWIPE-2314', ['LOG-SWIPE-2314', 'LOG-OVERRIDE-2316', 'LOG-VOLT-2317']);
    earn('DOC-02');
    earn('DOC-03');
    earn('ITEM-BADGE');
    earn('CLUE-BADGE-UV');
    earn('DOC-04');
    earn('TAPE-B');
    expect(acquire['TAPE-C'](state).collectedTapes).not.toContain('TAPE-C');
    expect(acquire['DOC-05'](state).discoveredDocuments).not.toContain('DOC-05');
    state = openFromBadge(state);
    earn('DOC-05');
    earn('TAPE-C');
    state = routePower(state, ['CTRL_CORE', 'ARCHIVE_DECK']);
    earn('CLUE-TAPE-A-FREQ');
    earn('CLUE-TAPE-B-VOICE');
    earn('CLUE-TAPE-C-HARMONIC');
    state = routePower(state, ['CTRL_CORE', 'CHAMBER_LOCK']);
    earn('DOC-06');
    earn('CLUE-PLATE-UV');
    expect([...state.discoveredEvidence].sort()).toEqual(declared);

    // On the completed board, exercise every ordered selection, including self-links.
    for (const a of evidenceIds) {
      for (const b of evidenceIds) {
        const match = Object.entries(casePairs).find(([, [left, right]]) =>
          (a === left && b === right) || (a === right && b === left));
        expect(tryLinkContradiction(state, a, b).solvedContradictions, `${a} × ${b}`).toEqual(match ? [match[0]] : []);
      }
    }
  });

  it('resolves every link under all orders of the discoveries that supply its endpoints', () => {
    const pairs = CONTRADICTIONS.map(c => [c.evidenceA, c.evidenceB].sort().join('/'));
    const ids = CONTRADICTIONS.map(c => c.id);
    expect([...ids].sort()).toEqual(Object.keys(casePairs).sort());
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(pairs).size).toBe(pairs.length);
    for (const { evidenceA, evidenceB } of CONTRADICTIONS) {
      expect(evidenceA).not.toEqual(evidenceB);
      for (const id of [evidenceA, evidenceB]) expect(Object.hasOwn(acquire, id)).toBe(true);
    }

    // Audit awards two link endpoints atomically. The tape, box and live door are
    // prerequisites, so all six remaining acquisitions can actually be permuted.
    let ready = openFromBadge(scan('ITEM-BADGE')(inspect('DOC-02')(createInitialGameState())));
    ready = pickUp('TAPE-B')(routePower(ready, ['CTRL_CORE', 'ARCHIVE_DECK', 'CHAMBER_LOCK']));
    const sources: EvidenceId[] = ['DOC-01', 'LOG-SWIPE-2314', 'CLUE-TAPE-B-VOICE', 'DOC-03', 'DOC-05', 'CLUE-PLATE-UV'];
    const endpoints = new Set(CONTRADICTIONS.flatMap(c => [c.evidenceA, c.evidenceB]));
    expect(ready.discoveredEvidence.filter(id => endpoints.has(id))).toEqual([]);
    let orders = 0;
    for (const order of permutations(sources)) {
      let state = ready;
      for (const source of order) {
        state = acquire[source](state);
        for (const { id, evidenceA: a, evidenceB: b } of CONTRADICTIONS) {
          const available = state.discoveredEvidence.includes(a) && state.discoveredEvidence.includes(b);
          const expected = available && !state.solvedContradictions.includes(id)
            ? [...state.solvedContradictions, id] : state.solvedContradictions;
          const forward = tryLinkContradiction(state, a, b);
          expect(forward.solvedContradictions, `${order.join(' → ')} at ${source}, ${id}`).toEqual(expected);
          expect(tryLinkContradiction(state, b, a).solvedContradictions).toEqual(expected);
          state = forward;
        }
      }
      expect([...state.solvedContradictions].sort()).toEqual([...ids].sort());
      orders++;
    }
    expect(orders).toBe(720);

    const found = sources.reduce((state, id) => acquire[id](state), ready);
    for (const order of permutations(CONTRADICTIONS)) {
      const linked = order.reduce((s, c) => tryLinkContradiction(s, c.evidenceB, c.evidenceA), found);
      expect(linked.solvedContradictions).toEqual(order.map(c => c.id));
    }
  });

  it('distinguishes the forged swipe, its later rewrite and the physical surge in the player texts', () => {
    const binder = DOCUMENTS['DOC-01'].frontText.join('\n');
    expect(binder).toMatch(/23:05[^\n]*林致远[^\n]*PWR-03/u);
    expect(binder).toMatch(/23:14[^\n]*林[^\n]*锁/u);
    expect(binder).toMatch(/23:25[^\n]*开锁/u);
    expect(DOCUMENTS['ITEM-BADGE'].frontText.join(' ')).toMatch(/林致远.*LIN-01/u);
    const notice = DOCUMENTS['DOC-02'].frontText.join(' ');
    expect(notice).toMatch(/物证箱.*工牌背面.*紫外/u);
    const badge = DOCUMENTS['ITEM-BADGE'];
    expect([...badge.frontText, ...badge.backText].join(' ')).not.toContain('4927');
    expect(badge.uvBackText?.join(' ')).toMatch(/\b4927\b/u);

    const swipe = TERMINAL_LOGS.ACCESS_LOG.find(row => row.evidenceId === 'LOG-SWIPE-2314')!;
    const override = TERMINAL_LOGS.ACCESS_LOG.find(row => row.evidenceId === 'LOG-OVERRIDE-2316')!;
    const peak = TERMINAL_LOGS.VOLT_LOG.find(row => row.evidenceId === 'LOG-VOLT-2317')!;
    expect(swipe.time).toMatch(/^23:14:/);
    expect(swipe.message).toMatch(/LIN-01.*ANE-05/);
    const rowNumber = capture(swipe.message, /ROW\s+(\d+)/);
    expect(override).toMatchObject({ time: expect.stringMatching(/^23:16:/), source: 'ARC-04' });
    expect(override.message).toContain(`ROW ${rowNumber}`);
    expect(override.message).toMatch(/OVERRIDE_MAINT.*CHEN-02.*LIN-01.*23:14/u);

    const chart = DOCUMENTS['DOC-03'].frontText.join('\n');
    expect(chart).toMatch(/C-05\s*[/／]\s*CHAMBER_AMP/u);
    expect(chart).toMatch(/23:14[^。\n]*7\.5\s*kW/u);
    const timestamp = capture(chart, /(\d{2}:\d{2})[^。\n]*22\.4\s*kW/u);
    expect(timestamp).toBe('23:17');
    expect(peak).toMatchObject({ time: timestamp + ':00', source: expect.stringContaining('C-05') });
    expect(peak.message).toMatch(/CHAMBER_AMP.*22\.4\s*kW/u);

    expect(DOCUMENTS['DOC-04'].frontText.join(' ')).toMatch(/半速正放.*带通.*陈默/u);
    const voice = evaluateTapeFilter('TAPE-B', filters['TAPE-B']).transcript;
    expect(voice).toMatch(/陈默.*CHEN-02.*复制.*卡.*十四分/u);
    expect(voice).toMatch(/ANE-05.*门封.*23:17/u);
    const token = capture(override.message, /SERVICE TOKEN\s*=\s*([A-Z]+-\d+)/);
    const culprit = STAFF_PROFILES.find(person => person.id === token && voice.includes(person.name));
    const meter = capture(peak.source, /\b(C-\d{2})\b/);
    const anchor = Object.values(CIRCUITS).find(feed => feed.code === meter && peak.message.includes(feed.id));
    expect(culprit?.name).toBe('陈默');
    expect(anchor?.code).toBe('C-05');
    const answer: ForensicSubmission = { culprit: culprit!.id, timestamp, anchorCircuit: anchor!.id };
    expect(submitForensicProtocol(createInitialGameState(), answer).protocolVerified).toBe(true);
  });

  it('reconstructs both wave settings from deck readouts, the blueprint and the two UV plate faces', () => {
    expect(TAPES['TAPE-A'].normalTranscript).toContain('原速正放');
    expect(TAPES['TAPE-A'].processedHint).toContain('带通');
    expect(TAPES['TAPE-C'].processedHint).toMatch(/原速倒放.*带通/u);
    const a = evaluateTapeFilter('TAPE-A', filters['TAPE-A']).transcript;
    const c = evaluateTapeFilter('TAPE-C', filters['TAPE-C']).transcript;
    const hz = Number(capture(a, /(\d+\.\d+)\s*Hz/));
    const plate = DOCUMENTS['DOC-06'];
    const blueprint = DOCUMENTS['DOC-05'].frontText.join(' ');
    expect(hz).toBe(42.5);
    for (const source of [c, blueprint, plate.frontText.join(' ')]) expect(source).toContain(`${hz} Hz`);
    expect(blueprint).toMatch(/C-05\s*[/／]\s*CHAMBER_AMP/u);
    expect(c).toMatch(/C-05.*CHAMBER_AMP/u);
    expect(blueprint).toMatch(/同相.*叠加/u);
    expect(DOCUMENTS['DOC-05'].backText.join(' ')).toMatch(/C-05.*(?:九十|90)\s*秒.*C-06/u);
    const halfTurn = Number(capture(blueprint, /加\s*(\d+)°/u));
    const phaseDeg = Number(capture(plate.uvBackText!.join(' '), /A\s*通道\s*\+(\d+)°/u));
    const ratio = capture(plate.uvFrontText!.join(' '), /(\d+:\d+)/);
    const [numerator, denominator] = ratio.split(':').map(Number);
    const harmonicRatio = numerator / denominator;
    expect([phaseDeg, halfTurn, ratio]).toEqual([60, 180, '3:2']);
    expect(c).toContain(ratio);
    expect(c).toContain(`${hz * harmonicRatio} Hz`);
    const live = routePower(createInitialGameState(), ['CTRL_CORE', 'CHAMBER_AMP']);
    for (const [angle, mode] of [[phaseDeg, 'constructive'], [phaseDeg + halfTurn, 'cancelled']] as const) {
      expect(updateOscilloscope(live, { frequencyHz: hz, phaseDeg: angle, harmonicRatio }).oscilloscope.mode).toBe(mode);
    }
  });
});

// Keep the real pick list, colliders and power-driven doors. Only raster painting
// needs a stand-in when building the Three.js scene in Vitest's Node environment.
vi.mock(import('../src/graphics/textures'), async importOriginal => {
  const material = () => new MeshPhysicalMaterial({ map: new Texture() });
  const texture = () => new CanvasTexture(document.createElement('canvas'));
  return {
    ...await importOriginal(),
    createConcretePBR: material, createConcreteFloorPBR: material, createIndustrialTilePBR: material,
    createRustedSteelPBR: material, createAcousticFoamPBR: material, createWoodDeskPBR: material,
    createPaperPBR: material, createBrushedMetalPBR: material, createGratePBR: material,
    createObservationGlassPBR: material, createSignageTexture: texture, createWhiteboardTexture: texture,
    createCrtScreenTexture: texture, createDocumentTexture: texture, createCondensationAnomalyTexture: texture,
    createUvOverlayTexture: texture, drawCrtFrame: () => {},
  };
});

function buildHeadlessWorld() {
  const noop = () => {};
  const gradient = () => ({ addColorStop: noop });
  function blankCanvas() {
    const canvas = { width: 300, height: 150 };
    const pen = new Proxy({
      canvas, createLinearGradient: gradient, createRadialGradient: gradient,
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    }, { get: (target, key) => Reflect.has(target, key) ? Reflect.get(target, key) : noop });
    return Object.assign(canvas, { getContext: () => pen });
  }
  vi.stubGlobal('document', { createElement: blankCanvas });
  return buildBunkerWorld(new Scene());
}

function finishObjectives(state: GameState) {
  let next = routePower(state, ['CTRL_CORE', 'CORRIDOR_LIGHT', 'ARCHIVE_DECK']);
  next = openFromBadge(scan('ITEM-BADGE')(inspect('DOC-02')(next)));
  for (const tape of Object.values(TAPES)) next = decode(tape.id)(pickUp(tape.id)(next));
  expect([...next.decodedTapes].sort()).toEqual(['TAPE-A', 'TAPE-B', 'TAPE-C']);

  next = routePower(next, ['CTRL_CORE', 'CORRIDOR_LIGHT', 'CHAMBER_LOCK']);
  next = scan('DOC-06')(visit(next, 'ANE-ACCESS'));
  expect(next.discoveredEvidence).toContain('CLUE-PLATE-UV');
  next = routePower(next, ['CTRL_CORE', 'CHAMBER_AMP']);
  next = updateOscilloscope(submitForensicProtocol(audit(next), protocol), cancellation);
  expect(next.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 90 });
  expect(canOpenExitAirlock(next)).toBe(false);
  next = routePower(next, ['CTRL_CORE', 'AIRLOCK_HYDRO']);
  next = tickOscilloscopeCapacitor(visit(next, 'COR-02'), 17.5);
  expect(next.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 72.5 });
  expect(triggerExitAirlock(next)).toMatchObject({ opened: true, state: { ending: 'true_zero_phase' } });
}

describe('breaker graph and recovery', () => {
  it('places every physical source in its room and opens both real chamber gates on the lock feed', () => {
    const world = buildHeadlessWorld();
    try {
      const items = () => world.interactables.filter(o => ['document', 'badge', 'tape'].includes(o.userData.interactable.kind));
      const inBox = ['DOC-05', 'TAPE-C'];
      const sources = [...Object.values(DOCUMENTS), ...Object.values(TAPES)];
      expect(items().map(o => o.name).sort()).toEqual(sources.map(s => s.id).filter(id => !inBox.includes(id)).sort());
      world.setEvidenceBoxOpened(openFromBadge(scan('ITEM-BADGE')(createInitialGameState())).evidenceBoxUnlocked);
      expect(items().map(o => o.name).sort()).toEqual(sources.map(s => s.id).sort());
      for (const source of sources) {
        const object = items().find(o => o.name === source.id)!;
        expect(object.visible, source.id).toBe(true);
        expect(object.userData.interactable.targetId).toBe(source.id);
        expect(world.getRoomAt(object.position.x, object.position.z), source.id).toBe(source.roomId);
      }

      const doors = world.interactables.filter(o => ['door_ane_inner', 'door_ane_access'].includes(o.name));
      expect(doors.map(d => d.userData.interactable.roomId).sort()).toEqual(['ANE-ACCESS', 'COR-02']);
      const stops = doors.map(d => {
        expect(d.userData.interactable).toMatchObject({ kind: 'door', requiresCircuit: 'CHAMBER_LOCK' });
        return world.colliders.find(collider => collider.id === d.name)!;
      });
      for (const feeds of configurations) {
        const state = routePower(createInitialGameState(), feeds, 32);
        for (const flipped of circuits) {
          world.updatePowerVisuals(state.circuits, ratedLoad(feeds), 2);
          const next = toggleCircuit(state, flipped);
          world.updatePowerVisuals(next.circuits, getTotalPowerKw(next.circuits), 2);
          const lockOn = flipped === 'CHAMBER_LOCK' ? !feeds.includes(flipped) : feeds.includes('CHAMBER_LOCK');
          for (const stop of stops) expect(stop.active, `[${feeds}] flip ${flipped}`).toBe(!lockOn);
        }
      }
    } finally {
      world.dispose();
    }
  });

  it('checks both directions of every single-breaker edge and the instruments available after the flip', () => {
    const prepared = pickUp('TAPE-B')(submitForensicProtocol(createInitialGameState(), protocol));
    const tuned = updateOscilloscope(visit(routePower(prepared, ['CTRL_CORE']), 'CR-01'), cancellation);
    let edgeCount = 0;
    for (const feeds of configurations) {
      const before = routePower(tuned, feeds, 32);
      const wasLive = feeds.includes('CTRL_CORE') && feeds.includes('CHAMBER_AMP');
      expect(before.oscilloscope.capacitorHoldSec).toBe(wasLive ? 90 : 0);
      for (const flipped of circuits) {
        const after = toggleCircuit(before, flipped);
        const expected = circuits.filter(id => id === flipped ? !feeds.includes(id) : feeds.includes(id));
        const edge = `[${feeds}] flip ${flipped}`;
        expect(circuits.filter(id => isCircuitPowered(after, id)), edge).toEqual(expected);
        const kw = ratedLoad(expected);
        expect(getTotalPowerKw(after.circuits), edge).toBe(kw);
        expect(getPowerStatus(after.circuits), edge).toBe(kw <= 18 ? 'safe' : kw <= 20 ? 'warning' : 'overload');
        expect(decode('TAPE-B')(after).decodedTapes, edge).toEqual(expected.includes('ARCHIVE_DECK') ? ['TAPE-B'] : []);
        const live = expected.includes('CTRL_CORE') && expected.includes('CHAMBER_AMP');
        const held = wasLive || live;
        expect(after.oscilloscope.mode, edge).toBe(held ? 'cancelled' : 'idle');
        const later = tickOscilloscopeCapacitor(after, 1);
        expect(later.oscilloscope.capacitorHoldSec, edge).toBe(live ? 90 : held ? 89 : 0);
        expect(triggerExitAirlock(visit(later, 'COR-02')).opened, edge).toBe(held && expected.includes('AIRLOCK_HYDRO'));
        expect(toggleCircuit(after, flipped).circuits, edge).toEqual(before.circuits);
        edgeCount++;
      }
    }
    expect(edgeCount).toBe(64 * 6);
  });

  it('connects every ordered pair of safe panel states and completes all objectives from each one', () => {
    const safe = configurations.filter(feeds => ratedLoad(feeds) <= 18);
    expect(safe).toHaveLength(40);
    for (const start of safe) {
      const state = routePower(createInitialGameState(), start);
      for (const destination of safe) routePower(state, destination);
      const dwell = stepThreatDirector(state, { ...quiet, playerPos: state.playerPos }, 12);
      expect(dwell.events.some(e => e.type === 'breaker_trip')).toBe(false);
      expect(dwell.state.circuits).toEqual(state.circuits);
      finishObjectives(dwell.state);
    }
    for (const warning of configurations.filter(feeds => ratedLoad(feeds) > 18 && ratedLoad(feeds) <= 20)) {
      const state = routePower(createInitialGameState(), warning, 20);
      finishObjectives(routePower(state, []));
    }
  });

  it('recovers all objectives after a six-second trip from every overload, even from inside a sealed door', () => {
    const seed = inspect('DOC-01')(createInitialGameState());
    const overloads = configurations.filter(feeds => ratedLoad(feeds) > 20);
    expect(overloads).toHaveLength(18);
    for (const feeds of overloads) {
      const hot = routePower(seed, feeds, 32);
      for (const room of rooms) {
        const player = visit(hot, room);
        const input = { ...quiet, playerPos: player.playerPos };
        const warm = stepThreatDirector(player, input, 5.75);
        expect(warm.events.some(e => e.type === 'breaker_trip')).toBe(false);
        expect(warm.state.threat.overloadTimerSec).toBe(5.75);
        const trip = stepThreatDirector(warm.state, input, 0.25);
        expect(trip.events.filter(e => e.type === 'breaker_trip')).toMatchObject([{ roomId: 'PWR-03', timestampMs: 6000 }]);
        let state = trip.state;
        expect(state.threat.overloadTimerSec).toBe(0);
        expect(circuits.filter(id => state.circuits[id])).toEqual(feeds.filter(id => id === 'CTRL_CORE' || id === 'CORRIDOR_LIGHT'));
        expect(getPowerStatus(state.circuits)).toBe('safe');
        if (room === 'ANE-ACCESS' || room === 'ANE-05') {
          // With both doors shut the panel is inaccessible. Even a player with
          // the lamp off can provoke a purge by sprinting inside the chamber.
          const purge = stepThreatDirector(state, { ...input, isMoving: true, isSprinting: true }, 200);
          expect(purge.events.filter(e => e.type === 'sensory_breach')).toMatchObject([{ roomId: room }]);
          state = purge.state;
          expect(state.currentRoom).toBe('CR-01');
        }
        expect(state.discoveredEvidence).toEqual(seed.discoveredEvidence);
        expect(state.ending).toBe('none');
        finishObjectives(state);
      }
    }
  });
});

describe('oscilloscope waveforms and capacitor timing', () => {
  it('finds unique global RMS extrema over the full frequency, phase and harmonic dials', () => {
    const nulls: number[][] = [];
    const doubles: number[][] = [];
    const epsilon = 1e-8;
    let measurements = 0;
    // Equal solo RMS gives the sum a physical range of 0..200%. Its two
    // bounds require opposite or identical waves, respectively.
    for (let hz = 20; hz <= 80; hz += 0.5) {
      for (const ratio of [1, 1.25, 1.5, 2]) {
        const readings: number[] = [];
        for (let phase = 0; phase <= 360; phase++) {
          const wave = computeWaveInterference(hz, phase, ratio);
          const rms = wave.residualPercent;
          const dial = [hz, phase, ratio];
          if (!Number.isFinite(rms) || rms < 0 || rms > 200 + epsilon) {
            throw new Error(`Out-of-range residual ${rms}% at [${dial}]`);
          }
          if (rms <= epsilon) {
            expect(wave.mode).toBe('cancelled');
            nulls.push(dial);
          }
          if (Math.abs(rms - 200) <= epsilon) {
            expect(wave.mode).toBe('constructive');
            doubles.push(dial);
          }
          readings.push(rms);
          measurements++;

          // Reversing B's polarity swaps ||A+B|| and ||A-B||. Their squared
          // RMS values sum to four times the solo energy, even when detuned.
          if (phase >= 180 && Math.abs(rms ** 2 + readings[phase - 180] ** 2 - 40_000) > 1e-6) {
            throw new Error(`Opposite-phase energy mismatch at [${dial}]`);
          }
          if (hz === 42.5 && ratio === 1.5) {
            const analytic = 200 * Math.abs(Math.cos((phase - 60) * Math.PI / 360));
            if (Math.abs(rms - analytic) > epsilon) throw new Error(`Expected ${analytic}% at [${dial}], got ${rms}%`);
          }
          if (wave.mode !== 'idle') {
            const center = wave.mode === 'cancelled' ? 240 : 60;
            if (Math.abs(hz - 42.5) > 0.5 || ratio !== 1.5 || Math.abs(phase - center) > 6) {
              throw new Error(`${wave.mode} outside the tuning tolerance at [${dial}]`);
            }
          }
        }
        expect(readings[360]).toBe(readings[0]);
      }
    }
    expect(measurements).toBe(121 * 361 * 4);
    expect(nulls).toEqual([[42.5, 240, 1.5]]);
    expect(doubles).toEqual([[42.5, 60, 1.5]]);
  }, 15_000);

  it('returns the same reading for negative, multi-turn and canonical phase angles', () => {
    for (const hz of [20, 42, 42.5, 43, 80]) {
      for (const ratio of [1, 1.25, 1.5, 2]) {
        for (let phase = 0; phase <= 360; phase++) {
          const canonical = computeWaveInterference(hz, phase, ratio);
          for (const turns of [-2, 3]) {
            expect(computeWaveInterference(hz, phase + 360 * turns, ratio)).toEqual(canonical);
          }
        }
      }
    }
  });

  it.each([
    { label: '16 ms', frames: [16], cut: 'CHAMBER_AMP' },
    { label: '50 ms', frames: [50], cut: 'CTRL_CORE' },
    { label: '1000 ms', frames: [1000], cut: 'CHAMBER_AMP' },
    { label: 'mixed, stalled and overshooting', frames: [16, 0, -50, 50, 1000, 0, 73], cut: 'CTRL_CORE' },
  ] as const)('maintains the airlock interlock until expiry with $label frames', ({ frames, cut }) => {
    const verified = submitForensicProtocol(createInitialGameState(), protocol);
    const live = updateOscilloscope(routePower(verified, ['CTRL_CORE', 'CHAMBER_AMP']), cancellation);
    expect(tickOscilloscopeCapacitor(live, 180).oscilloscope.capacitorHoldSec).toBe(90);
    const other = cut === 'CTRL_CORE' ? 'CHAMBER_AMP' : 'CTRL_CORE';
    let state = routePower(live, [other, 'AIRLOCK_HYDRO']);
    for (const dt of [0, -1, NaN, -Infinity, Infinity]) {
      expect(tickOscilloscopeCapacitor(state, dt)).toStrictEqual(state);
    }
    // Count integer milliseconds independently of the engine's floating-point seconds.
    let elapsedMs = 0;
    for (let frame = 0; elapsedMs < 90_000; frame++) {
      const ms = frames[frame % frames.length];
      elapsedMs += Math.max(0, ms);
      state = tickOscilloscopeCapacitor(state, ms / 1000);
      const remaining = Math.max(0, 90_000 - elapsedMs);
      expect(state.oscilloscope.capacitorHoldSec, `frame ${frame}`).toBeCloseTo(remaining / 1000, 8);
      expect(state.oscilloscope.mode).toBe(remaining > 0 ? 'cancelled' : 'idle');
      expect(canOpenExitAirlock(state)).toBe(remaining > 0);
    }
    expect(tickOscilloscopeCapacitor(state, 900).oscilloscope).toMatchObject({ capacitorHoldSec: 0, residualPercent: 100 });
    expect(routePower(state, ['CTRL_CORE', 'CHAMBER_AMP']).oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 90 });
  });
});

const eventRooms = {
  pipe_knock: 'player', chair_rotate: 'CR-01', glass_silhouette: 'ANE-05', fluorescent_die: 'COR-02',
  tape_click: 'ARC-04', footsteps_behind: 'ANE-05', breathing_vent: 'player',
  breaker_trip: 'PWR-03', sensory_breach: 'player',
} satisfies Record<AnomalyEvent['type'], RoomId | 'player'>;
const gaits = ['still', 'walk', 'sprint', 'crouch-walk', 'crouch-still'] as const;
const lightModes: FlashlightMode[] = ['off', 'white', 'uv'];

function threatRun(seed: number) {
  let word = seed;
  let state = createInitialGameState();
  // Park–Miller with the 48271 multiplier. The product stays within JS's exact integer range.
  const random = () => (word = word * 48271 % 2147483647) / 2147483647;
  const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)];
  return () => {
    if (random() < 0.2) state = toggleCircuit(state, pick(circuits));
    const room = pick(rooms);
    const sweep = room === 'CR-01' && state.circuits.CTRL_CORE && random() < 0.45;
    const gait = sweep ? 'still' : pick(gaits);
    const crouch = gait === 'crouch-still' || gait === 'crouch-walk';
    const [x, , z] = positions[room];
    const pos: GameState['playerPos'] = [x + random() - 0.5, crouch ? 1.05 : 1.65, z + random() - 0.5];
    const glass = room === 'CR-01' && random() < 0.6;
    const yaw = glass ? 0 : Math.PI * 2 * random();
    const input: ThreatInput = {
      isMoving: gait !== 'still' && gait !== 'crouch-still', isSprinting: gait === 'sprint',
      isCrouching: crouch, flashlightMode: pick(lightModes), lookingAtObservationGlass: glass,
      oscilloscopeActiveUncalibrated: sweep, playerPos: pos, playerForward: [Math.sin(yaw), 0, -Math.cos(yaw)],
    };
    const dt = pick([0, 0.016, 0.05, 0.1, 0.25, 0.5, 1, 2]);
    const startSec = state.elapsedSec;
    const load = getPowerStatus(state.circuits);
    const result = stepThreatDirector({ ...state, currentRoom: room, playerPos: pos }, input, dt);
    state = result.state;
    return { result, input, dt, startSec, load, room, gait };
  };
}

function assertFiniteNumbers(value: unknown, path: string) {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${path} is ${value}`);
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) assertFiniteNumbers(child, `${path}.${key}`);
  }
}

describe('seeded threat director simulation', () => {
  it('enforces bounds, event provenance and exact replay on each of 10,000 steps', () => {
    const seed = 0x5EED07;
    const advance = threatRun(seed);
    const replay = threatRun(seed);
    let peak = 0;
    const eventsSeen = new Set<AnomalyEvent['type']>();
    const roomsSeen = new Set<RoomId>();
    const gaitsSeen = new Set<string>();
    const lightsSeen = new Set<FlashlightMode>();
    const loadsSeen = new Set<string>();
    const glassSeen = new Set<boolean>();
    const sweepsSeen = new Set<boolean>();
    let sawSilhouette = false;

    for (let step = 0; step < 10_000; step++) {
      const { result, input, dt, startSec, load, room, gait } = advance();
      const at = `seed ${seed}, step ${step}, ${room}, dt=${dt}`;
      const { state, events } = result;
      expect(replay().result, at).toStrictEqual(result);
      assertFiniteNumbers(result, at);
      const t = state.threat;
      for (const [field, low, high] of [
        ['level', 0, 100], ['noiseDb', 24, 92], ['cmosGlitch', 0, 1], ['silhouetteAlpha', 0, 1],
        ['peakLevel', Math.max(peak, t.level), 100],
      ] as const) {
        expect(t[field], `${at} ${field}`).toBeGreaterThanOrEqual(low);
        expect(t[field], `${at} ${field}`).toBeLessThanOrEqual(high);
      }
      peak = t.peakLevel;
      expect(state.elapsedSec, at).toBeCloseTo(startSec + dt, 9);
      let previousMs = Math.round(startSec * 1000);
      for (const event of events) {
        expect(Object.hasOwn(eventRooms, event.type), at).toBe(true);
        expect(rooms, at).toContain(event.roomId);
        const origin = eventRooms[event.type];
        expect(event.roomId, at).toBe(origin === 'player' ? room : origin);
        expect(event.id, at).toEqual(expect.any(String));
        expect(event.id.length, at).toBeGreaterThan(0);
        expect(event.intensity, at).toBeGreaterThanOrEqual(0);
        expect(event.intensity, at).toBeLessThanOrEqual(1);
        expect(Number.isSafeInteger(event.timestampMs), at).toBe(true);
        expect(event.timestampMs, at).toBeGreaterThanOrEqual(previousMs);
        expect(event.timestampMs, at).toBeLessThanOrEqual(Math.round(state.elapsedSec * 1000));
        previousMs = event.timestampMs;
        eventsSeen.add(event.type);
      }
      roomsSeen.add(room);
      gaitsSeen.add(gait);
      lightsSeen.add(input.flashlightMode);
      loadsSeen.add(load);
      glassSeen.add(input.lookingAtObservationGlass);
      sweepsSeen.add(input.oscilloscopeActiveUncalibrated);
      sawSilhouette ||= t.silhouetteAlpha > 0;
    }
    expect(eventsSeen).toEqual(new Set(Object.keys(eventRooms)));
    expect(roomsSeen).toEqual(new Set(rooms));
    expect(gaitsSeen).toEqual(new Set(gaits));
    expect(lightsSeen).toEqual(new Set(lightModes));
    expect(loadsSeen).toEqual(new Set(['safe', 'warning', 'overload']));
    expect(glassSeen).toEqual(new Set([false, true]));
    expect(sweepsSeen).toEqual(new Set([false, true]));
    expect(sawSilhouette).toBe(true);
    expect(peak).toBe(100);
  }, 15_000);
});

describe('save slot across the investigation and its three endings', () => {
  it('round-trips all nine named checkpoints and continues each branch from a loaded state', () => {
    const slot = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => slot.get(key) ?? null,
      setItem: (key: string, value: string) => slot.set(key, value),
    });
    const reload = (stage: string, state: GameState) => {
      const expected = structuredClone(state);
      expect(saveGameState(state), stage).toBe(true);
      expect(slot.size, stage).toBe(1);
      const loaded = loadGameState();
      expect(loaded, stage).toStrictEqual(expected);
      expect(loaded, stage).not.toBe(state);
      return loaded!;
    };
    expect(loadGameState()).toBeNull();
    const fresh = reload('fresh start', createInitialGameState());

    let state = visit({ ...fresh, started: true, battery: 87.125, playerYaw: 0.75, playerPitch: -0.25 }, 'PWR-03');
    state = toggleCircuit(state, 'ARCHIVE_DECK');
    state = stepThreatDirector(state, { ...quiet, isMoving: true, isSprinting: true,
      flashlightMode: 'white', playerPos: state.playerPos }, 2.75).state;
    state = unlockNextHintTier(state, 'archive');
    expect(state.threat.level).toBeGreaterThan(0);
    expect(getTotalPowerKw(state.circuits)).toBe(13);
    state = reload('mid-power routing', state);

    state = scan('ITEM-BADGE')(inspect('DOC-02')(state));
    expect(state.discoveredEvidence).toContain('CLUE-BADGE-UV');
    expect(state.evidenceBoxUnlocked).toBe(false);
    state = reload('post-UV badge', state);

    state = openFromBadge(state);
    state = inspect('DOC-05')(decode('TAPE-C')(pickUp('TAPE-C')(state)));
    state = audit(inspect('DOC-01')(state));
    state = tryLinkContradiction(state, 'DOC-01', 'LOG-SWIPE-2314');
    state = { ...state, notes: '工牌已翻检。\nW-17 与录音同秒。' };
    expect(state).toMatchObject({ evidenceBoxUnlocked: true, decodedTapes: ['TAPE-C'], solvedContradictions: ['alibi'] });
    const box = reload('post-evidence-box', state);

    state = updateOscilloscope(visit(routePower(box, ['CTRL_CORE', 'CHAMBER_AMP']), 'CR-01'), cancellation);
    state = routePower(state, ['CTRL_CORE', 'AIRLOCK_HYDRO']);
    state = stepThreatDirector(state, { ...quiet, playerPos: state.playerPos }, 35.625).state;
    state = tickOscilloscopeCapacitor(state, 35.625);
    expect(state.oscilloscope).toMatchObject({ mode: 'cancelled', capacitorHoldSec: 54.375 });
    const held = reload('mid-capacitor hold', state);
    expect(tickOscilloscopeCapacitor(held, 54.375).oscilloscope.mode).toBe('idle');

    state = submitForensicProtocol(visit(held, 'CR-01'), protocol);
    expect(state).toMatchObject({ protocolSubmitted: true, protocolVerified: true, protocolSubmission: protocol, ending: 'none' });
    const verified = reload('verified protocol', state);
    const escape = triggerExitAirlock(visit(verified, 'COR-02'));
    expect(escape.opened).toBe(true);
    expect(escape.state.ending).toBe('true_zero_phase');
    reload('true ending', escape.state);

    const wrong = { ...protocol, timestamp: '23:14' };
    state = submitForensicProtocol(submitForensicProtocol(visit(box, 'CR-01'), wrong), wrong);
    expect(state).toMatchObject({ protocolAttempts: 2, protocolVerified: false, ending: 'bad_protocol_zero' });
    reload('bad ending', state);

    state = routePower(box, ['CTRL_CORE', 'CHAMBER_LOCK', 'CHAMBER_AMP']);
    state = updateOscilloscope(visit(state, 'CR-01'), constructive);
    state = triggerSecretEnding(visit(state, 'ANE-05'));
    expect(state).toMatchObject({ ending: 'secret_echo_10', oscilloscope: { mode: 'constructive' } });
    reload('secret ending', state);
  });
});
