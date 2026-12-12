import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXPANSION_ENDINGS, type ExpansionEvidenceId } from '../src/data/expansionData';
import { ENDING_SCENES } from '../src/data/storyData';
import {
  ALL_ENDINGS_CATALOG, CASE_ARCHIVE_KEY, FORENSIC_TIMELINE, clearCaseArchive, createEmptyArchive,
  getArchiveProgress, isTimelineEventUnlocked, loadCaseArchive, recordRunOutcome, saveCaseArchive,
  type ArchiveRunOutcome, type CaseArchive,
} from '../src/systems/dossierArchive';
import { renderArchiveGalleryPanel, type ArchiveGalleryProps } from '../src/ui/archiveGallery';
import { ViewNode } from './helpers/viewNode';

const endingIds = [
  'true_dawn_escape', 'bad_freed_killer', 'secret_seal_both', 'bad_killed_underground',
  'act5_full_reckoning', 'act5_dawn_witness', 'act5_hushed_disappearance',
] as const;
const sealedWords = ['陈默', '沈岚', '04号', '小梅', '林博士', '顾承安', '北阁', 'LOFT-08', '山口', '白纸', '双闸', '灭口'];
const emptyProgress = { unlockedEndings: 0, totalEndings: 7, unlockedTimeline: 0, totalTimeline: 9, completionPercent: 0 };
const missing = '[ 卷宗缺页 · 待物证补全 ]';

function outcome(patch: Partial<ArchiveRunOutcome> = {}): ArchiveRunOutcome {
  return {
    endingId: 'bad_killed_underground', elapsedSec: 181.75, evidenceIds: [], contradictions: [],
    loftVisited: false, act5Reached: false, ...patch,
  };
}

function memoryStore() {
  const slots = new Map<string, string>();
  return {
    slots,
    getItem: vi.fn((key: string) => slots.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { slots.set(key, value); }),
    removeItem: vi.fn((key: string) => { slots.delete(key); }),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('case index and forensic chronology', () => {
  it('files the seven canonical scenes in order with independently printable sealed labels', () => {
    const scenes = { ...ENDING_SCENES, ...EXPANSION_ENDINGS };
    expect(ALL_ENDINGS_CATALOG.map(card => card.id)).toEqual(endingIds);
    expect(ALL_ENDINGS_CATALOG.map(card => card.badge)).toEqual([
      '地下线 · 生还', '地下线 · 失陷', '地下线 · 双闸反锁', '地下线 · 遇害',
      '第五幕 · 隐藏真结局', '第五幕 · 生还证人', '第五幕 · 灭口/妥协',
    ]);
    expect(new Set(ALL_ENDINGS_CATALOG.map(card => card.lockedHint)).size).toBe(7);
    for (const [i, card] of ALL_ENDINGS_CATALOG.entries()) {
      expect(card.order).toBe(i + 1);
      expect(card.tier).toBe(i < 4 ? 'underground' : 'surface');
      expect(card.title).toBe(scenes[card.id].title);
      expect(card.summary.length).toBeGreaterThan(16);
      expect(card.lockedTitle).toBe('未归档卷宗 · 结局 ' + String(i + 1).padStart(2, '0'));
      expect(card.lockedHint.length).toBeGreaterThan(5);
      for (const secret of [...sealedWords, ...Object.values(scenes).map(scene => scene.title)]) {
        expect(card.lockedTitle + card.lockedHint).not.toContain(secret);
      }
    }
  });

  it('places nine leaves in date order, keeping the last uncertain minute on the record', () => {
    expect(FORENSIC_TIMELINE.map(event => event.timestamp)).toEqual([
      '2000–2001', '2001-11-14 23:12', '2001-11-14 23:18', '2004-09-11', '2004-10-19',
      '2004-10-20', '2004-11-14 23:00', '2004-11-15 04:12', '2004-11-15 04:xx',
    ]);
    expect(new Set(FORENSIC_TIMELINE.map(event => event.id)).size).toBe(9);
    const subjects = ['周海', '周海', '04号', '赵建国', '王磊', '王磊', '许明', '北阁', '顾承安'];
    FORENSIC_TIMELINE.forEach((event, i) => expect(event.title + event.summary).toContain(subjects[i]));
    expect(FORENSIC_TIMELINE[2].summary).toContain('林博士');
    // Neither a reflection nor the shift tape supplies the name heard from Shen.
    expect(FORENSIC_TIMELINE[2].summary).not.toMatch(/小梅|罗冬梅/);
  });

  const sources: { id: string; proof: ExpansionEvidenceId[]; insufficient: ExpansionEvidenceId[] }[] = [
    { id: 'unsent-letter', proof: ['DOC-LETTER'], insufficient: ['DOC-MEDICAL'] },
    { id: 'pump-watch', proof: ['ITEM-ZHOU-REMAINS'], insufficient: ['DOC-PUMP-LOG'] },
    { id: 'last-night-shift', proof: ['CLUE-PHOTO-REFLECTION', 'CLUE-2001-TAPE'], insufficient: ['DOC-PHOTO', 'TAPE-2001'] },
    { id: 'september-receipt', proof: ['CLUE-ZHAO-VOICE'], insufficient: ['TAPE-ZHAO'] },
    { id: 'october-shift', proof: ['ITEM-HARDHAT'], insufficient: ['TAPE-WANG'] },
    { id: 'chair-rubbing', proof: ['DOC-SCRATCH'], insufficient: ['ITEM-HARDHAT'] },
    { id: 'night-clearance', proof: ['DOC-ORDER'], insufficient: [] },
    { id: 'monitor-desk', proof: ['DOC-LOFT-LOG'], insufficient: ['ITEM-GATE-KEY'] },
    { id: 'gate-counterfoil', proof: ['DOC-GU-STUB'], insufficient: ['ITEM-PLAYER-PHONE', 'DOC-LEDGER'] },
  ];
  it.each(sources)('opens $id only with its relevant sources', ({ id, proof, insufficient }) => {
    const event = FORENSIC_TIMELINE.find(entry => entry.id === id)!;
    const archive = createEmptyArchive();
    expect(isTimelineEventUnlocked(event, archive, insufficient)).toBe(false);
    expect(isTimelineEventUnlocked(event, archive, proof)).toBe(true);
    expect(isTimelineEventUnlocked(event, archive, [...proof].reverse())).toBe(true);
    expect(isTimelineEventUnlocked(event, archive)).toBe(false);
    expect(isTimelineEventUnlocked(event, recordRunOutcome(archive, outcome({ evidenceIds: proof })))).toBe(true);
  });

  it('cross-references the examined reflection and decoded tape across runs or with live evidence', () => {
    const event = FORENSIC_TIMELINE[2];
    const photo = outcome({ evidenceIds: ['CLUE-PHOTO-REFLECTION', 'TAPE-2001'] });
    const tape = outcome({ evidenceIds: ['DOC-PHOTO', 'CLUE-2001-TAPE'] });
    const empty = createEmptyArchive();
    for (const [a, b] of [[photo, tape], [tape, photo]]) {
      const first = recordRunOutcome(empty, a);
      expect(isTimelineEventUnlocked(event, first)).toBe(false);
      expect(isTimelineEventUnlocked(event, first, b.evidenceIds)).toBe(true);
      expect(isTimelineEventUnlocked(event, first)).toBe(false);
      const both = recordRunOutcome(first, b);
      expect(isTimelineEventUnlocked(event, both)).toBe(true);
      expect(both.totalRuns).toBe(2);
    }
  });

  it('keeps a loft visit and the signed counterfoil independent of taking a surface route', () => {
    const loft = FORENSIC_TIMELINE[7], gate = FORENSIC_TIMELINE[8];
    const visited = recordRunOutcome(createEmptyArchive(), outcome({ loftVisited: true }));
    expect(isTimelineEventUnlocked(loft, visited)).toBe(true);
    expect(isTimelineEventUnlocked(gate, visited)).toBe(false);
    for (const endingId of endingIds.slice(4)) {
      const surface = recordRunOutcome(createEmptyArchive(), outcome({ endingId, act5Reached: true }));
      expect(isTimelineEventUnlocked(loft, surface)).toBe(false);
      expect(isTimelineEventUnlocked(gate, surface)).toBe(endingId === 'act5_full_reckoning');
      expect(isTimelineEventUnlocked(FORENSIC_TIMELINE[6], surface)).toBe(true);
    }
  });
});

describe('cross-run receipts', () => {
  it('unions discoveries and counts a repeated ending again only for a distinct receipt', () => {
    const empty = createEmptyArchive();
    const first = outcome({
      elapsedSec: 91.45, evidenceIds: ['ITEM-HARDHAT', 'CLUE-WANG-TAPE', 'ITEM-HARDHAT'],
      contradictions: ['monthly-bait', 'monthly-bait'], loftVisited: true,
    });
    const snapshot = structuredClone(first);
    const one = recordRunOutcome(empty, first);
    const retry = outcome({ ...first, evidenceIds: ['CLUE-WANG-TAPE', 'ITEM-HARDHAT'], contradictions: ['monthly-bait'] });
    expect(recordRunOutcome(one, retry)).toBe(one);
    const two = recordRunOutcome(one, outcome({ ...retry, elapsedSec: 80.125 }));
    const three = recordRunOutcome(two, outcome({
      endingId: 'act5_dawn_witness', elapsedSec: 124, act5Reached: true,
      evidenceIds: ['DOC-ZHAO-NOTES', 'DOC-EXP-LOG'], contradictions: ['gate-exchange'],
    }));
    expect(three).toMatchObject({
      totalRuns: 3, fastestClearSec: 80.125, unlockedEndings: ['bad_killed_underground', 'act5_dawn_witness'],
      solvedContradictions: ['gate-exchange', 'monthly-bait'], loftVisited: true, act5Reached: true,
    });
    expect(new Set(three.discoveredEvidence)).toEqual(new Set(['ITEM-HARDHAT', 'CLUE-WANG-TAPE', 'DOC-ZHAO-NOTES', 'DOC-EXP-LOG']));
    expect(recordRunOutcome(three, retry)).toBe(three);
    expect(one).toMatchObject({ totalRuns: 1, fastestClearSec: 91.45, act5Reached: false });
    expect(empty).toEqual(createEmptyArchive());
    expect(first).toEqual(snapshot);
  });

  it('preserves a zero-second finish and ignores invalid clocks and unfinished endings', () => {
    const empty = createEmptyArchive();
    expect(empty.fastestClearSec).toBeNull();
    for (const elapsedSec of [-1, NaN, Infinity, -Infinity]) {
      expect(recordRunOutcome(empty, outcome({ elapsedSec }))).toBe(empty);
    }
    expect(recordRunOutcome(empty, { ...outcome(), endingId: 'none' } as unknown as ArchiveRunOutcome)).toBe(empty);
    const first = recordRunOutcome(empty, outcome({ elapsedSec: 0 }));
    expect(recordRunOutcome(first, outcome()).fastestClearSec).toBe(0);
  });

  it('weighs each of the seven dossiers and nine documented events once', () => {
    const empty = createEmptyArchive();
    expect(getArchiveProgress(empty)).toEqual(emptyProgress);
    const first = recordRunOutcome(empty, outcome({ evidenceIds: ['ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD'] }));
    expect(getArchiveProgress(first)).toEqual({ ...emptyProgress, unlockedEndings: 1, unlockedTimeline: 2, completionPercent: 19 });
    expect(getArchiveProgress(first, ['DOC-LETTER']).completionPercent).toBe(25);
    const full = endingIds.reduce((archive, endingId) => recordRunOutcome(archive, outcome({
      endingId, evidenceIds: ['DOC-LETTER', 'CLUE-ZHOU-DEAD', 'CLUE-PHOTO-REFLECTION', 'CLUE-2001-TAPE',
        'DOC-ZHAO-NOTES', 'ITEM-HARDHAT', 'DOC-SCRATCH'],
    })), empty);
    expect(getArchiveProgress(full)).toEqual({ ...emptyProgress, unlockedEndings: 7, unlockedTimeline: 9, completionPercent: 100 });
  });
});

describe('the independent v1 archive slot', () => {
  it('round-trips through default and injected storage, retries after reload and clears only its own key', () => {
    const store = memoryStore(), other = memoryStore();
    store.slots.set('station_sub07_v2_save', '{"version":2,"notes":"keep this shift"}');
    store.slots.set('settings', 'untouched');
    const original = new Map(store.slots);
    vi.stubGlobal('localStorage', store);
    const run = outcome({ elapsedSec: 350.0625, evidenceIds: ['TAPE-ZHAO', 'DOC-ZHAO-NOTES'], loftVisited: true });
    const archive = recordRunOutcome(createEmptyArchive(), run);
    expect(CASE_ARCHIVE_KEY).toBe('sub07_case_archive_v1');
    expect(saveCaseArchive(archive)).toBe(true);
    expect(loadCaseArchive(other)).toEqual(createEmptyArchive());
    const restored = loadCaseArchive(store);
    expect(restored).toEqual(archive);
    expect(recordRunOutcome(restored, outcome({ ...run, evidenceIds: [...run.evidenceIds].reverse() }))).toBe(restored);
    expect(clearCaseArchive()).toBe(true);
    expect(loadCaseArchive()).toEqual(createEmptyArchive());
    expect(store.slots).toEqual(original);
    expect(store.getItem.mock.calls.every(([key]) => key === CASE_ARCHIVE_KEY)).toBe(true);
    expect(store.setItem.mock.calls.map(([key]) => key)).toEqual([CASE_ARCHIVE_KEY]);
    expect(store.removeItem.mock.calls).toEqual([[CASE_ARCHIVE_KEY]]);
  });

  it('recovers an empty archive from malformed JSON, bad roots and incompatible versions', () => {
    const store = memoryStore();
    for (const raw of ['', '{', 'null', '[]', '42', '{}', '{"version":1,"runs":{}}',
      JSON.stringify({ version: 2, runs: [outcome()] })]) {
      store.slots.set(CASE_ARCHIVE_KEY, raw);
      expect(loadCaseArchive(store)).toEqual(createEmptyArchive());
    }
    expect(store.removeItem).not.toHaveBeenCalled();
  });

  it('preserves intact receipts beside damaged ones and rebuilds counters and unlocks from those receipts', () => {
    const store = memoryStore();
    const good = outcome({ evidenceIds: ['ITEM-HARDHAT', 'DOC-ORDER'] });
    const bad = [
      null, 12, { ...good, endingId: 'constructor' }, { ...good, elapsedSec: null }, { ...good, elapsedSec: -3 },
      { ...good, evidenceIds: 'DOC-GU-STUB' }, { ...good, evidenceIds: ['__proto__'] },
      { ...good, contradictions: [null] }, { ...good, contradictions: ['made-up'] },
      { ...good, loftVisited: 'yes' }, { ...good, act5Reached: 1 },
    ];
    store.slots.set(CASE_ARCHIVE_KEY, JSON.stringify({
      version: 1, runs: [good, ...bad, { ...good, evidenceIds: [...good.evidenceIds].reverse() }],
      totalRuns: 999, fastestClearSec: 0, unlockedEndings: endingIds, discoveredEvidence: ['DOC-GU-STUB'],
    }));
    expect(loadCaseArchive(store)).toEqual(recordRunOutcome(createEmptyArchive(), good));
  });

  it('handles unavailable storage, including a browser that denies access to the localStorage property', () => {
    vi.stubGlobal('localStorage', undefined);
    const empty = createEmptyArchive();
    function checkUnavailable() {
      expect(loadCaseArchive()).toEqual(empty);
      expect(saveCaseArchive(empty)).toBe(false);
      expect(clearCaseArchive()).toBe(false);
    }
    checkUnavailable();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
    checkUnavailable();
    const supplied = memoryStore();
    expect(saveCaseArchive(empty, supplied)).toBe(true);
    expect(loadCaseArchive(supplied)).toEqual(empty);
    expect(clearCaseArchive(supplied)).toBe(true);
  });

  it('leaves the last good write in place after quota failure or an invalid receipt', () => {
    const store = memoryStore();
    const good = recordRunOutcome(createEmptyArchive(), outcome());
    expect(saveCaseArchive(good, store)).toBe(true);
    const previous = store.slots.get(CASE_ARCHIVE_KEY);
    store.setItem.mockImplementationOnce(() => { throw new Error('QuotaExceededError'); });
    expect(saveCaseArchive(createEmptyArchive(), store)).toBe(false);
    expect(saveCaseArchive({ ...good, runs: [outcome({ elapsedSec: NaN })] }, store)).toBe(false);
    expect(store.slots.get(CASE_ARCHIVE_KEY)).toBe(previous);
    store.getItem.mockImplementationOnce(() => { throw new Error('read denied'); });
    expect(loadCaseArchive(store)).toEqual(createEmptyArchive());
    store.removeItem.mockImplementationOnce(() => { throw new Error('remove denied'); });
    expect(clearCaseArchive(store)).toBe(false);
    expect(loadCaseArchive(store)).toEqual(good);
  });
});

// Extend the game's small DOM fixture just enough to observe focus and every emitted attribute.
function mount(archive: CaseArchive = createEmptyArchive(), options: Partial<ArchiveGalleryProps> = {}) {
  class Node extends ViewNode {
    id = '';
    disabled = false;
    values = new Map<string, string>();
    override setAttribute(name: string, value: string) {
      super.setAttribute(name, value);
      this.values.set(name, value);
    }
    focus() { doc.activeElement = this; }
    get markup(): string {
      return [this.id, this.className, this.textContent, ...this.values, ...this.children.map(n => (n as Node).markup)].join(' ');
    }
  }
  const opener = new Node('button');
  const doc = { activeElement: opener, createElement: (tag: string) => new Node(tag) };
  vi.stubGlobal('document', doc);
  const host = new Node('main'), onClose = vi.fn();
  const layer = renderArchiveGalleryPanel(host as unknown as HTMLElement, { archive, onClose, ...options }) as unknown as Node;
  function key(label: string) {
    const match = host.querySelectorAll('button').find(k => k.text.startsWith(label));
    if (!match) throw new Error('Missing archive button ' + label);
    return match as Node;
  }
  return { host, layer, doc, opener, onClose, key };
}

function press(node: ViewNode, key: string, shiftKey = false) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key, shiftKey });
  node.dispatchEvent(event);
  return event;
}

describe('the archive folder', () => {
  it('opens at zero, prints only sealed covers, and conceals all nine dates and their metadata on the other tab', () => {
    const { host, layer, doc, key } = mount();
    const covers = key('结局卷宗 (0 / 7)'), timeline = key('案发时间轴 (2001–2004)');
    expect(doc.activeElement).toBe(covers);
    expect(host.querySelector('section').getAttribute('aria-modal')).toBe('true');
    expect(host.querySelectorAll('h3').map(n => n.text)).toEqual(ALL_ENDINGS_CATALOG.map(card => card.lockedTitle));
    expect(host.querySelectorAll('.ag-stamp').map(n => n.text)).toEqual(Array(7).fill('未归档'));
    expect(host.text).toContain('0%');
    expect(host.text).toContain('累计夜班0 次');
    expect(host.text).toContain('最快结案—');
    const protectedFields = [
      ...sealedWords, ...ALL_ENDINGS_CATALOG.flatMap(card => [card.id, card.title, card.summary, card.badge]),
      ...FORENSIC_TIMELINE.flatMap(event => [event.id, event.title, event.summary, event.timestamp]),
    ];
    for (const secret of protectedFields) expect(layer.markup).not.toContain(secret);
    timeline.click();
    expect(timeline.getAttribute('aria-selected')).toBe('true');
    expect(covers.getAttribute('aria-selected')).toBe('false');
    expect(host.querySelectorAll('.ag-missing').map(n => n.text)).toEqual(Array(9).fill(missing));
    expect(host.querySelectorAll('h3')).toHaveLength(0);
    for (const secret of protectedFields) expect(layer.markup).not.toContain(secret);
    covers.click();
    expect(host.querySelectorAll('.ag-missing')).toHaveLength(0);
    expect(host.querySelectorAll('.ag-card')).toHaveLength(7);
    expect(host.text).not.toContain('清空档案记录');
  });

  it('prints only the filed ending, shows the fastest time, and previews live proof without saving it', () => {
    const archive = recordRunOutcome(createEmptyArchive(), outcome({ evidenceIds: ['CLUE-2001-TAPE'], elapsedSec: 125.9 }));
    const { host, key } = mount(archive, { liveEvidence: ['CLUE-PHOTO-REFLECTION'] });
    const filed = ALL_ENDINGS_CATALOG[3];
    expect(host.querySelectorAll('.ag-filed').map(n => n.text)).toEqual([expect.stringContaining(filed.summary)]);
    expect(host.text).toContain(filed.title);
    expect(host.text).toContain(filed.badge);
    expect(host.text).toContain('已结案');
    for (const card of ALL_ENDINGS_CATALOG.filter(c => c !== filed)) {
      expect(host.text).not.toContain(card.title);
      expect(host.text).not.toContain(card.summary);
    }
    expect(host.text).toContain('最快结案02:05');
    expect(host.text).toContain('累计夜班1 次');
    expect(host.text).toContain('19%');
    key('案发时间轴').click();
    expect(host.querySelectorAll('.ag-date').map(n => n.text)).toEqual(['2001-11-14 23:18', '2004-11-14 23:00']);
    expect(host.querySelectorAll('.ag-missing')).toHaveLength(7);
    expect(host.text).toContain('林博士');
    expect(host.text).not.toContain('北阁');
    expect(host.text).not.toContain('顾承安');
    expect(getArchiveProgress(archive).unlockedTimeline).toBe(1);
  });

  it('withholds the named guard, the loft and the mountain handover when only partial clues are present', () => {
    const archive = recordRunOutcome(createEmptyArchive(), outcome({
      endingId: 'act5_dawn_witness', act5Reached: true,
      evidenceIds: ['DOC-PHOTO', 'TAPE-2001', 'DOC-ORDER', 'ITEM-GATE-KEY'],
    }));
    const { host, layer, key } = mount(archive);
    key('案发时间轴').click();
    expect(host.querySelectorAll('.ag-date').map(n => n.text)).toEqual(['2004-11-14 23:00']);
    for (const secret of sealedWords) expect(layer.markup).not.toContain(secret);
  });

  it('disables clearing an empty archive and wraps keyboard focus to its scroll pane', () => {
    const onClear = vi.fn();
    const { host, key, layer, doc } = mount(createEmptyArchive(), { onClear });
    const reset = key('清空档案记录');
    expect(reset.disabled).toBe(true);
    reset.click();
    expect(host.text).not.toContain('确认清空');
    expect(onClear).not.toHaveBeenCalled();
    key('关闭').focus();
    press(layer, 'Tab', true);
    expect(doc.activeElement).toBe(host.querySelector('.ag-pages'));
    press(layer, 'Tab');
    expect(doc.activeElement).toBe(key('关闭'));
  });

  it('offers confirmation when either the run count or a filed ending survives', () => {
    const recorded = recordRunOutcome(createEmptyArchive(), outcome());
    for (const archive of [{ ...recorded, totalRuns: 0 }, { ...recorded, unlockedEndings: [] }]) {
      const { key } = mount(archive, { onClear: vi.fn() });
      expect(key('清空档案记录').disabled).toBe(false);
      key('清空档案记录').click();
      expect(key('确认清空')).toBeDefined();
    }
  });

  it('requires two clicks to clear, disarms on cancel or a tab change, then redraws from the cleared slot', () => {
    const store = memoryStore();
    const archive = recordRunOutcome(createEmptyArchive(), outcome({ evidenceIds: ['DOC-GU-STUB'] }));
    saveCaseArchive(archive, store);
    const onClear = vi.fn(() => clearCaseArchive(store));
    const { host, key, doc } = mount(loadCaseArchive(store), { onClear });
    key('清空档案记录').click();
    expect(doc.activeElement).toBe(key('取消'));
    expect(loadCaseArchive(store)).toEqual(archive);
    key('取消').click();
    expect(host.text).not.toContain('确认清空');
    key('清空档案记录').click();
    const abandoned = key('确认清空');
    key('案发时间轴').click();
    expect(host.text).not.toContain('确认清空');
    abandoned.click();
    expect(onClear).not.toHaveBeenCalled();
    expect(host.text).toContain('顾承安');
    key('清空档案记录').click();
    const confirm = key('确认清空');
    confirm.click();
    confirm.click();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(key('清空档案记录').disabled).toBe(true);
    expect(doc.activeElement).toBe(host.querySelector('.ag-pages'));
    expect(loadCaseArchive(store)).toEqual(createEmptyArchive());
    expect(host.querySelectorAll('.ag-missing')).toHaveLength(9);
    expect(host.text).not.toContain('顾承安');
    expect(host.text).toContain('0%');
    key('结局卷宗 (0 / 7)').click();
    expect(host.text).toContain('最快结案—');
    expect(host.text).toContain('累计夜班0 次');
    expect(host.querySelectorAll('.ag-filed')).toHaveLength(0);
  });

  it('retains the displayed archive when clearing storage fails and permits a retry', () => {
    const onClear = vi.fn().mockReturnValueOnce(false).mockImplementationOnce(() => { throw new Error('denied'); })
      .mockReturnValueOnce(true);
    const { host, key } = mount(recordRunOutcome(createEmptyArchive(), outcome()), { onClear });
    for (let attempt = 0; attempt < 2; attempt++) {
      key('清空档案记录').click();
      key('确认清空').click();
      expect(host.text).toContain('原记录已保留');
      expect(host.text).toContain('结局卷宗 (1 / 7)');
      expect(host.text).toContain('最快结案03:01');
    }
    key('清空档案记录').click();
    key('确认清空').click();
    expect(host.text).toContain('结局卷宗 (0 / 7)');
  });

  it('supports tab keys, keeps keyboard focus in the dialog and restores it on Escape', () => {
    const onClear = vi.fn();
    const { host, layer, opener, doc, onClose, key } = mount(recordRunOutcome(createEmptyArchive(), outcome()), { onClear });
    expect(press(key('结局卷宗'), 'ArrowRight').defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(key('案发时间轴'));
    press(key('案发时间轴'), 'Home');
    expect(doc.activeElement).toBe(key('结局卷宗'));
    key('关闭').focus();
    expect(press(layer, 'Tab', true).defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(key('清空档案记录'));
    press(layer, 'Tab');
    expect(doc.activeElement).toBe(key('关闭'));
    key('清空档案记录').click();
    expect(press(layer, 'Escape').defaultPrevented).toBe(true);
    expect(host.children).toHaveLength(0);
    expect(doc.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onClear).not.toHaveBeenCalled();
    press(layer, 'Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes on the labelled button without firing an armed wipe', () => {
    const onClear = vi.fn();
    const { host, key, onClose } = mount(recordRunOutcome(createEmptyArchive(), outcome()), { onClear });
    key('清空档案记录').click();
    key('关闭').click();
    expect(onClose).toHaveBeenCalledOnce();
    expect(onClear).not.toHaveBeenCalled();
    expect(host.children).toHaveLength(0);
  });
});
