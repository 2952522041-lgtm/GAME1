import { isStatement, STATEMENTS, type StatementId } from '../data/testimonies';
import { ACT5_CALL_CLUES, EXPANSION_ENDINGS, type Act5Ending, type ExpansionEvidenceId } from '../data/expansionData';
import { ENDING_SCENES } from '../data/storyData';
import { allLinks, CASE_CARDS } from './caseFile';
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
    summary: '地表主闸由内侧开启。小窗递出的王磊录音带一盒，许明收入灰夹克里袋。跨过门槛时，记录仪收进了雨声。',
  },
  {
    id: 'bad_freed_killer', tier: 'underground', badge: '地下线 · 失陷',
    lockedHint: '广播里交代的最后一道手续，谁来签收？',
    summary: '夹廊内侧先落锁。镜头近处是许明的半张蓝票，白雾从票角漫上来。井口电话接通后，陈默报了这个月的数。',
  },
  {
    id: 'secret_seal_both', tier: 'underground', badge: '地下线 · 双闸反锁',
    lockedHint: '把两份说法都留在纸上，再作决定。',
    summary: '两道闸先后落锁。许明的记录仪收进门后两个人的应答。到出口只听见一双鞋上台阶，所携物证随人出井。',
  },
  {
    id: 'bad_killed_underground', tier: 'underground', badge: '地下线 · 遇害',
    lockedHint: '灯灭以后，听清门外那串脚步。',
    summary: '第二次被攥住时，记录仪脱离许明的衣襟。末段画面贴近地面，陈默蹲下来扶正镜头。从这里往后，带上再没有许明的声音。',
  },
  {
    id: 'act5_full_reckoning', tier: 'surface', badge: '第五幕 · 隐藏真结局',
    lockedHint: '在井口之外还有未结清的账。',
    summary: '山口三号柜的派工底联已入卷。民警在车前盖上压住吸墨纸，照经手栏抄下顾承安的全名。陈默、沈岚另列两行。',
  },
  {
    id: 'act5_dawn_witness', tier: 'surface', badge: '第五幕 · 生还证人',
    lockedHint: '带在身上的东西，天亮还要交给人看。',
    summary: '许明在网门内等到接警的人。灰夹克已经湿透，里袋那盒王磊的带子还干着。笔录末行的联系电话由许明本人填写。',
  },
  {
    id: 'act5_hushed_disappearance', tier: 'surface', badge: '第五幕 · 灭口/妥协',
    lockedHint: '夜班过去，留心是谁替你填回执。',
    summary: '面包车在雨中关上滑门。次日山路事故簿记“雨天路滑”。许明名下的领物栏只有一个圈，代领人未署名。',
  },
] as const;

export const ALL_ENDINGS_CATALOG: readonly EndingDossier[] = indexCards.map((card, i) => ({
  ...card, order: i + 1, title: scenes[card.id].title, lockedTitle: '未归档卷宗 · 结局 ' + String(i + 1).padStart(2, '0'),
}));

export interface ArchiveRunOutcome {
  readonly endingId: ArchiveEndingId;
  readonly reported?: StatementId;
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
    id: 'unsent-letter', timestamp: '2000–2001', title: '未寄家书一封',
    summary: '周海写给秀珍，十一月十四日换被不用等他。信里记了拿活人试镇静剂的事。若站里报瓦斯泄漏，他要她拿出这封信。信还在衣柜里。',
    documentedBy: evidence => evidence.has('DOC-LETTER'),
  },
  {
    id: 'pump-watch', timestamp: '2001-11-14 23:12', title: '周海的腕表停走',
    summary: '泵房格栅下见一截腕骨，腕表停在 23:12。袖口系着吸入器。旁边的饭盒刻有“周海”，盒底另刻一个“爸”字。',
    documentedBy: (evidence, archive) => evidence.has('ITEM-ZHOU-REMAINS') || evidence.has('CLUE-ZHOU-DEAD')
      || archive.solvedContradictions.includes('dead-zhou'),
  },
  {
    id: 'last-night-shift', timestamp: '2001-11-14 23:18', title: '观察窗留影与当夜值班带',
    summary: '相纸标时 23:18。观察窗映出沈岚的胸牌，她正给04号扣皮带。同夜值班带里，林博士喊周海的药还在兜里。撬棍响过，眼镜落地弹了两下。',
    documentedBy: evidence => evidence.has('CLUE-PHOTO-REFLECTION') && evidence.has('CLUE-2001-TAPE'),
  },
  {
    id: 'september-receipt', timestamp: '2004-09-11', title: '九月的收车记录',
    summary: '赵建国把车交在山口。三短一长的喇叭响过，他向陈师傅借电话，只想告诉家里车停在哪儿。',
    documentedBy: evidence => evidence.has('DOC-ZHAO-NOTES') || evidence.has('CLUE-ZHAO-VOICE'),
  },
  {
    id: 'october-shift', timestamp: '2004-10-19', title: '十月夜班到岗',
    summary: '到岗人王磊，外包工，下井日期核作 10/19。返程那一格没有日子可填，仍留空。',
    documentedBy: evidence => evidence.has('ITEM-HARDHAT') || evidence.has('CLUE-WANG-TAPE'),
  },
  {
    id: 'chair-rubbing', timestamp: '2004-10-20', title: '椅底刻字拓片',
    summary: '隔离椅底取拓一张。刻字指向检修道北墙的松板，落款“王磊，10.20”。末笔过了椅底，刻在椅脚上。',
    documentedBy: evidence => evidence.has('DOC-SCRATCH') || evidence.has('CLUE-SCRATCH-STASH'),
  },
  {
    id: 'night-clearance', timestamp: '2004-11-14 23:00', title: '十一月夜班到岗',
    summary: '2004年11月14日夜班清场一人，姓名许明，衣着灰夹克。进门时手机已由派工人收走，身上只留半张蓝票。',
    documentedBy: (evidence, archive) => evidence.has('DOC-ORDER') || evidence.has('DOC-EXP-LOG')
      || evidence.has('DOC-GU-STUB') || archive.unlockedEndings.length > 0,
  },
  {
    id: 'monitor-desk', timestamp: '2004-11-15 04:12', title: '北阁监视桌',
    summary: '留影标时 04:12。北阁监视桌左侧放着烟缸，活页夹末页洇着茶圈。铁网后支着一张行军床，烟盒压在枕角。',
    documentedBy: (evidence, archive) => archive.loftVisited || evidence.has('DOC-LOFT-LOG')
      || evidence.has('DOC-ZHAO-NOTES') || evidence.has('DOC-GU-DISPATCH') || evidence.has('TAPE-ZHAO'),
  },
  {
    id: 'gate-counterfoil', timestamp: '2004-11-15 04:xx', title: '三号柜派工底联',
    summary: '山口值班亭第三格存底联一张，经手人顾承安。接人、收袋记在同一本簿上。签名末笔穿过复写纸，底下的吸墨纸也留了一个“安”字。',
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

// Telephone status belongs to the live checkpoint. A verified exhibit can accompany a terminal receipt.
export const isArchiveEvidence = (id: string) => Object.hasOwn(CASE_CARDS, id) && !Object.hasOwn(ACT5_CALL_CLUES, id);
const contradictionIds = new Set(allLinks.map(link => link.id));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOutcome(value: unknown): ArchiveRunOutcome | null {
  if (!isRecord(value)) return null;
  const dossier = ALL_ENDINGS_CATALOG.find(card => card.id === value.endingId);
  const { elapsedSec, evidenceIds: evidence, contradictions, loftVisited, act5Reached } = value;
  if (!dossier || typeof elapsedSec !== 'number' || !Number.isFinite(elapsedSec) || elapsedSec < 0
    || !Array.isArray(evidence) || !evidence.every((id): id is ExpansionEvidenceId => typeof id === 'string' && isArchiveEvidence(id))
    || !Array.isArray(contradictions) || !contradictions.every((id): id is string => contradictionIds.has(id))
    || typeof loftVisited !== 'boolean' || typeof act5Reached !== 'boolean') return null;

  return {
    ...(dossier.tier === 'surface' && isStatement(value.reported) && evidence.includes(STATEMENTS[value.reported].proof)
      ? { reported: value.reported } : {}),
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
