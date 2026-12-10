import {
  EXPANSION_CONTRADICTIONS, EXPANSION_DOCUMENTS, EXPANSION_ENDINGS, EXPANSION_ITEMS, EXPANSION_TAPES,
  type Act5Ending, type ExpansionEvidenceId,
} from '../data/expansionData';
import { CONTRADICTIONS, ENDING_SCENES, EVIDENCE_CATALOG } from '../data/storyData';
import type { EndingType } from '../types';

export const CASE_ARCHIVE_KEY = 'sub07_case_archive_v1';
export type ArchiveEndingId = Exclude<EndingType, 'none'> | Act5Ending;

export interface EndingDossier {
  readonly id: ArchiveEndingId;
  readonly order: number;
  readonly tier: 'underground' | 'surface';
  readonly title: string;
  readonly lockedTitle: string;
  readonly lockedHint: string;
  readonly badge: string;
  readonly summary: string;
}

const scenes = { ...ENDING_SCENES, ...EXPANSION_ENDINGS };
const indexCards = [
  {
    id: 'true_dawn_escape', tier: 'underground', badge: '地下线 · 生还',
    lockedHint: '落闸前，再听一次管子里的回声。',
    summary: '许明把王磊的带子揣进灰夹克，摇开主闸。等他回头，沈岚已经赤脚越过水沟，进了林子。',
  },
  {
    id: 'bad_freed_killer', tier: 'underground', badge: '地下线 · 失陷',
    lockedHint: '广播里交代的最后一道手续，谁来签收？',
    summary: '夹廊只放进一个人。陈默替许明理好灰夹克的衣领，等白雾漫过蓝票，才向井口报了这个月的数。',
  },
  {
    id: 'secret_seal_both', tier: 'underground', badge: '地下线 · 双闸反锁',
    lockedHint: '把两份说法都留在纸上，再作决定。',
    summary: '两道闸分别落锁。许明独自走进晨雨，把派工底联、井下物证和两个人的声音交上报案桌。',
  },
  {
    id: 'bad_killed_underground', tier: 'underground', badge: '地下线 · 遇害',
    lockedHint: '灯灭以后，听清门外那串脚步。',
    summary: '许明第二次被抓住时，记录仪从夹克上跌落。最后一段交班录音里，陈默只报了衣服和口袋里的蓝票。',
  },
  {
    id: 'act5_full_reckoning', tier: 'surface', badge: '第五幕 · 隐藏真结局',
    lockedHint: '在井口之外还有未结清的账。',
    summary: '山口的雨停了。接警员在引擎盖上压平派工底联，把顾承安、陈默和沈岚的名字逐一写进物证登记簿。',
  },
  {
    id: 'act5_dawn_witness', tier: 'surface', badge: '第五幕 · 生还证人',
    lockedHint: '带在身上的东西，天亮还要交给人看。',
    summary: '网门外有人叫出许明的全名。王磊的带盒在他里袋捂了一夜，还干着。许明在笔录上留下自己的电话号码。',
  },
  {
    id: 'act5_hushed_disappearance', tier: 'surface', badge: '第五幕 · 灭口/妥协',
    lockedHint: '夜班过去，留心是谁替你填回执。',
    summary: '面包车的滑门合上了。次日的事故簿把原因记作雨天路滑，许明的领物栏里由别人画了一个圈。',
  },
] as const;

export const ALL_ENDINGS_CATALOG: readonly EndingDossier[] = indexCards.map((card, i) => ({
  ...card, order: i + 1, title: scenes[card.id].title, lockedTitle: '未归档卷宗 · 结局 ' + String(i + 1).padStart(2, '0'),
}));

export interface ArchiveRunOutcome {
  readonly endingId: ArchiveEndingId;
  readonly elapsedSec: number;
  readonly evidenceIds: readonly ExpansionEvidenceId[];
  readonly contradictions: readonly string[];
  readonly loftVisited: boolean;
  readonly act5Reached: boolean;
}

export interface CaseArchive {
  readonly version: 1;
  readonly runs: readonly ArchiveRunOutcome[];
  readonly unlockedEndings: readonly ArchiveEndingId[];
  readonly discoveredEvidence: readonly ExpansionEvidenceId[];
  readonly solvedContradictions: readonly string[];
  readonly loftVisited: boolean;
  readonly act5Reached: boolean;
  readonly fastestClearSec: number | null;
  readonly totalRuns: number;
}

export interface ForensicTimelineEvent {
  readonly id: string;
  readonly timestamp: string;
  readonly title: string;
  readonly summary: string;
  readonly documentedBy: (evidence: ReadonlySet<ExpansionEvidenceId>, archive: CaseArchive) => boolean;
}

export const FORENSIC_TIMELINE: readonly ForensicTimelineEvent[] = [
  {
    id: 'unsent-letter', timestamp: '2000–2001', title: '衣柜里没寄出的家书',
    summary: '周海把“白纸”用活人试镇静剂的事写给秀珍。信纸末尾，他嘱咐她，若有人说是瓦斯泄漏，就把这封信拿出来。',
    documentedBy: evidence => evidence.has('DOC-LETTER'),
  },
  {
    id: 'pump-watch', timestamp: '2001-11-14 23:12', title: '周海的腕表停走',
    summary: '旧泵房格栅下，吸入器还拴在袖口。饭盒上刻着周海的名字，腕表指针停在十一点十二分。',
    documentedBy: (evidence, archive) => evidence.has('ITEM-ZHOU-REMAINS') || evidence.has('CLUE-ZHOU-DEAD')
      || archive.solvedContradictions.includes('dead-zhou'),
  },
  {
    id: 'last-night-shift', timestamp: '2001-11-14 23:18', title: '观察窗倒影与同夜录音',
    summary: '拍立得映出沈岚给04号小梅扣紧皮带。同夜的值班带里，林博士质问陈默为什么反锁泵房，随后是撬棍声和眼镜落地的两声轻响。',
    documentedBy: evidence => evidence.has('CLUE-PHOTO-REFLECTION') && evidence.has('CLUE-2001-TAPE'),
  },
  {
    id: 'september-receipt', timestamp: '2004-09-11', title: '赵建国交车',
    summary: '赵建国把车留在山口，只求打个电话，让家里知道车停在哪儿。',
    documentedBy: evidence => evidence.has('DOC-ZHAO-NOTES') || evidence.has('CLUE-ZHAO-VOICE'),
  },
  {
    id: 'october-shift', timestamp: '2004-10-19', title: '王磊下井',
    summary: '十月十九日下井的外包工名叫王磊。这个日期既写在黄帽的帽签上，也留在了他自己的口述里。',
    documentedBy: evidence => evidence.has('ITEM-HARDHAT') || evidence.has('CLUE-WANG-TAPE'),
  },
  {
    id: 'chair-rubbing', timestamp: '2004-10-20', title: '隔离椅底的落款',
    summary: '王磊用钉子把字刻到椅脚底下，末行指向检修道北端的一块松板。拓片背面留着他的名字和日期。',
    documentedBy: evidence => evidence.has('DOC-SCRATCH') || evidence.has('CLUE-SCRATCH-STASH'),
  },
  {
    id: 'night-clearance', timestamp: '2004-11-14 23:00', title: '许明独自到站',
    summary: '夜班派工单上只填了许明一个人。灰夹克跨进主闸，身后的门栓从外面插上了。',
    documentedBy: (evidence, archive) => evidence.has('DOC-ORDER') || evidence.has('DOC-EXP-LOG')
      || evidence.has('DOC-GU-STUB') || archive.unlockedEndings.length > 0,
  },
  {
    id: 'monitor-desk', timestamp: '2004-11-15 04:12', title: '北阁监控夹层',
    summary: '北阁桌上的监视器还亮着。一格画面朝向井口，一格收进山路上的车灯，屏角的数字走到 04:12。',
    documentedBy: (evidence, archive) => archive.loftVisited || evidence.has('DOC-LOFT-LOG')
      || evidence.has('DOC-ZHAO-NOTES') || evidence.has('DOC-GU-DISPATCH') || evidence.has('TAPE-ZHAO'),
  },
  {
    id: 'gate-counterfoil', timestamp: '2004-11-15 04:xx', title: '山口交接底联',
    summary: '山口值班亭留着同一本接人、收袋的底账。经手栏签着顾承安，最后一笔蓝墨水扎透了复写纸。',
    documentedBy: (evidence, archive) => evidence.has('DOC-GU-STUB') || archive.unlockedEndings.includes('act5_full_reckoning'),
  },
];

export function isTimelineEventUnlocked(event: ForensicTimelineEvent, archive: CaseArchive,
  liveEvidence: readonly ExpansionEvidenceId[] = []): boolean {
  return event.documentedBy(new Set([...archive.discoveredEvidence, ...liveEvidence]), archive);
}

export function getArchiveProgress(archive: CaseArchive, liveEvidence: readonly ExpansionEvidenceId[] = []) {
  const totalEndings = ALL_ENDINGS_CATALOG.length;
  const totalTimeline = FORENSIC_TIMELINE.length;
  const unlockedEndings = archive.unlockedEndings.length;
  const unlockedTimeline = FORENSIC_TIMELINE.filter(event => isTimelineEventUnlocked(event, archive, liveEvidence)).length;
  const completionPercent = Math.round(100 * (unlockedEndings + unlockedTimeline) / (totalEndings + totalTimeline));
  return { unlockedEndings, totalEndings, unlockedTimeline, totalTimeline, completionPercent };
}

const evidenceIds = new Set<string>([
  ...Object.keys(EVIDENCE_CATALOG), ...Object.keys(EXPANSION_DOCUMENTS), ...Object.keys(EXPANSION_ITEMS),
  ...Object.keys(EXPANSION_TAPES), EXPANSION_TAPES['TAPE-ZHAO'].unlocksEvidence, 'CLUE-GATE-NUMBER',
]);
const contradictionIds = new Set([...CONTRADICTIONS, ...EXPANSION_CONTRADICTIONS].map(link => link.id));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOutcome(value: unknown): ArchiveRunOutcome | null {
  if (!isRecord(value)) return null;
  const dossier = ALL_ENDINGS_CATALOG.find(card => card.id === value.endingId);
  const { elapsedSec, evidenceIds: evidence, contradictions, loftVisited, act5Reached } = value;
  if (!dossier || typeof elapsedSec !== 'number' || !Number.isFinite(elapsedSec) || elapsedSec < 0
    || !Array.isArray(evidence) || !evidence.every((id): id is ExpansionEvidenceId => evidenceIds.has(id))
    || !Array.isArray(contradictions) || !contradictions.every((id): id is string => contradictionIds.has(id))
    || typeof loftVisited !== 'boolean' || typeof act5Reached !== 'boolean') return null;

  return {
    endingId: dossier.id, elapsedSec, evidenceIds: [...new Set(evidence)].sort(),
    contradictions: [...new Set(contradictions)].sort(), loftVisited, act5Reached: act5Reached || dossier.tier === 'surface',
  };
}

// Receipts are the persisted facts. Rebuilding their index also keeps damaged counters out of the gallery.
function indexRuns(runs: readonly ArchiveRunOutcome[]): CaseArchive {
  const endings = new Set<ArchiveEndingId>();
  const evidence = new Set<ExpansionEvidenceId>();
  const contradictions = new Set<string>();
  let fastestClearSec: number | null = null;
  let loftVisited = false;
  let act5Reached = false;
  for (const run of runs) {
    endings.add(run.endingId);
    for (const id of run.evidenceIds) evidence.add(id);
    for (const id of run.contradictions) contradictions.add(id);
    fastestClearSec = fastestClearSec === null ? run.elapsedSec : Math.min(fastestClearSec, run.elapsedSec);
    loftVisited ||= run.loftVisited;
    act5Reached ||= run.act5Reached;
  }
  return {
    version: 1, runs, totalRuns: runs.length, fastestClearSec, loftVisited, act5Reached,
    unlockedEndings: ALL_ENDINGS_CATALOG.map(card => card.id).filter(id => endings.has(id)),
    discoveredEvidence: [...evidence].sort(), solvedContradictions: [...contradictions].sort(),
  };
}

export function createEmptyArchive(): CaseArchive {
  return indexRuns([]);
}

/** With no run ID in the game save, identical terminal receipts count once, even after a reload. */
export function recordRunOutcome(archive: CaseArchive, outcome: ArchiveRunOutcome): CaseArchive {
  const receipt = readOutcome(outcome);
  if (!receipt) return archive;
  const key = JSON.stringify(receipt);
  if (archive.runs.some(run => JSON.stringify(run) === key)) return archive;
  return indexRuns([...archive.runs, receipt]);
}

export type ArchiveStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function loadCaseArchive(storage?: ArchiveStorage): CaseArchive {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(CASE_ARCHIVE_KEY);
    if (raw !== null) {
      const data: unknown = JSON.parse(raw);
      if (isRecord(data) && data.version === 1 && Array.isArray(data.runs)) {
        const receipts = new Map<string, ArchiveRunOutcome>();
        for (const candidate of data.runs) {
          const receipt = readOutcome(candidate);
          if (receipt) receipts.set(JSON.stringify(receipt), receipt);
        }
        return indexRuns([...receipts.values()]);
      }
    }
  } catch { /* An unreadable slot or a disabled browser store leaves the index empty. */ }
  return createEmptyArchive();
}

export function saveCaseArchive(archive: CaseArchive, storage?: ArchiveStorage): boolean {
  try {
    if (archive.version !== 1 || !Array.isArray(archive.runs)) return false;
    const runs = archive.runs.map(readOutcome);
    if (runs.includes(null)) return false;
    (storage ?? globalThis.localStorage).setItem(CASE_ARCHIVE_KEY, JSON.stringify({ version: 1, runs }));
    return true;
  } catch { return false; }
}

export function clearCaseArchive(storage?: ArchiveStorage): boolean {
  try {
    (storage ?? globalThis.localStorage).removeItem(CASE_ARCHIVE_KEY);
    return true;
  } catch { return false; }
}
