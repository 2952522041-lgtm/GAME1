import {
  CHARACTER_DOSSIERS,
  CONTRADICTIONS,
  CORE_TRUTHS,
  DIALOGUES,
  DOCUMENTS,
  EVIDENCE_CATALOG,
  HINT_TIERS,
  POWER_ZONE_LIST,
  TAPES,
} from '../data/storyData';
import { ACT5_CALL_CLUES, EXPANSION_CONTRADICTIONS, EXPANSION_DIALOGUES, EXPANSION_DOCUMENTS, EXPANSION_HINTS, EXPANSION_ITEMS, EXPANSION_ROOMS,
  EXPANSION_TAPES, getExpansionDialogueChoices, type ExpansionDocumentId, type ExpansionEvidenceId } from '../data/expansionData';
import { InspectViewer, isExpansionInspectId, type ExpansionInspectId } from '../graphics/inspectViewer';
import { canEnterLoft, createInitialLoftState, getLoftConfrontation, getLoftDialogueContext, getLoftSurveillance } from '../systems/loftEngine';
import { createExpansionHudController, renderFeaturePhonePanel, renderGateCabinetPanel,
  type FeaturePhonePanelProps, type ExpansionHudController } from './expansionOverlays';
import { getAct5DialogueChoices, getAct5EndingScene, getCaseDiscoveries, isInsideGuardhouse, type PolicePhone } from '../systems/act5Engine';
import { ALL_ENDINGS_CATALOG, clearCaseArchive, loadCaseArchive } from '../systems/dossierArchive';
import { renderArchiveGalleryPanel } from './archiveGallery';
import { CctvScreen, type CctvSource, type MonitorState } from '../graphics/cctvScreen';
import { CCTV_CHANNELS, CCTV_INPUTS, clampCctvPan, getCctvArchiveClip, stationClock, type CctvIndex } from '../systems/cctv';
import { HELD_BREATH_DB } from '../systems/horrorDirector';
import { getDynamicCharacterDossier, getEndingSceneForState, getTrustProfile, type ReactiveRoomCallout } from '../systems/trustEffects';
import {
  canSealBoth,
  getActiveZoneCount,
  getAvailableDialogueChoices,
  isDocumentBackKnown,
  isPowerOverloaded,
  isZonePowered,
  OVERLOAD_TRIP_SEC,
} from '../systems/storyEngine';
import type {
  ArtifactSide,
  BulkheadChoice,
  DeckTapeId,
  InspectDocumentId,
  GameState,
  InteractableDef,
  OverlayType,
  PowerZoneId,
  PlayableRoomId,
  StoryAct,
  TapePlaybackMode,
  UserSettings,
} from '../types';
import { DEFAULT_USER_SETTINGS, SETTING_RANGES } from '../types';
export type { UserSettings } from '../types';

export type InspectTarget = InspectDocumentId | DeckTapeId | ExpansionInspectId | 'wheel';
export type PhoneMode = FeaturePhonePanelProps['mode'];
export interface PhoneView { mode: PhoneMode; source: PolicePhone }
const inspectDocs = { ...DOCUMENTS, ...EXPANSION_DOCUMENTS };
function hasInspectInk(target: InspectTarget | null): boolean {
  if (!target || !Object.hasOwn(inspectDocs, target)) return false;
  const doc = inspectDocs[target as InspectDocumentId];
  return Boolean(doc.uvFrontText?.length || doc.uvBackText?.length);
}
export const DECK_TAPES = { ...TAPES, ...EXPANSION_TAPES };
const untouchedLoft = createInitialLoftState();
export function loftHatchStatus(state: GameState): string {
  const loft=state.expansion?.loft ?? untouchedLoft;
  if (canEnterLoft(loft,state)) return '梯节已落稳，可以上去。';
  if (state.bulkheadChoice==='SEAL_SHEN') return '梯口已从上面封死。';
  if (state.act!==4 || state.horror.blackoutActive) return '铁板从上面扣着。梯节收在井里。';
  if (state.horror.stalker.active && state.bulkheadChoice==='none') return '贴近梯脚，等提灯走开、梯节落稳。';
  return loft.hatchUnlocked ? '拉环已经松开。走近梯脚。' : '止动销卡住了。东侧检修牌后有个拉环。';
}
function ownsTape(state: GameState, id: DeckTapeId) {
  return id === 'TAPE-ZHAO' ? (state.expansion?.loft ?? untouchedLoft).zhaoTape !== 'missing' : state.collectedTapes.includes(id);
}
function decodedTape(state: GameState, id: DeckTapeId) {
  return id === 'TAPE-ZHAO' ? state.expansion?.loft?.zhaoTape === 'decoded' : state.decodedTapes.includes(id);
}
function loftFileOpen(state: GameState) {
  const l=state.expansion?.loft;
  return !!l && (l.playerInLoft || l.paSabotaged || l.discoveredLoftDocs.length>0 || l.collectedLoftItems.length>0 || l.zhaoTape!=='missing');
}
function docCard(id: ExpansionDocumentId) {
  const { roomId,title,summary }=EXPANSION_DOCUMENTS[id];
  return { id,roomId,title,category:'文书',detail:summary };
}
function itemCard(id: keyof typeof EXPANSION_ITEMS) {
  return { id,roomId:id==='ITEM-PLAYER-PHONE'?'GATE-09' as const:'LOFT-08' as const,category:'实物',...EXPANSION_ITEMS[id] };
}
const zhao=EXPANSION_TAPES['TAPE-ZHAO'];
const CASE_CARDS = {
  ...EVIDENCE_CATALOG,
  ...ACT5_CALL_CLUES,
  'DOC-ZHAO-NOTES':docCard('DOC-ZHAO-NOTES'), 'DOC-GU-DISPATCH':docCard('DOC-GU-DISPATCH'), 'DOC-LOFT-LOG':docCard('DOC-LOFT-LOG'),
  'DOC-GU-STUB':docCard('DOC-GU-STUB'), 'ITEM-PLAYER-PHONE':itemCard('ITEM-PLAYER-PHONE'),
  'ITEM-GATE-KEY':itemCard('ITEM-GATE-KEY'), 'ITEM-BLUE-TICKET':itemCard('ITEM-BLUE-TICKET'),
  'TAPE-ZHAO':{ id:zhao.id,roomId:zhao.roomId,title:'09.11 赵 · 白胶布磁带',category:'磁带',detail:zhao.normalTranscript },
  'CLUE-ZHAO-VOICE':{ id:'CLUE-ZHAO-VOICE',roomId:'LOFT-08',title:'赵师傅留下的原声',category:'听辨',detail:zhao.decodedTranscript },
  'CLUE-GATE-NUMBER':{ id:'CLUE-GATE-NUMBER',roomId:'LOFT-08',title:'山口值班亭的电话与平面图',category:'紫外显影',
    detail:EXPANSION_DOCUMENTS['DOC-LOFT-LOG'].uvBackText![0] },
} as const;
const loftCardCount=Object.values(CASE_CARDS).filter(c=>c.roomId==='LOFT-08').length;
const fiveActCardCount=Object.keys(CASE_CARDS).length;
function evidenceRoom(state: GameState, id: ExpansionEvidenceId): PlayableRoomId {
  const act5 = state.expansion?.act5;
  if (id === 'CLUE-110-CALLED' && act5?.policeCall === 'ridge_signal') return 'SUR-08';
  if (id === 'ITEM-GATE-KEY' && act5?.shenOutcome === 'traded_key'
    && !state.expansion?.loft?.collectedLoftItems.includes(id)) return 'SUR-08';
  return CASE_CARDS[id].roomId;
}
type CaseLink = Omit<typeof CONTRADICTIONS[number],'evidenceA'|'evidenceB'> & { evidenceA: ExpansionEvidenceId; evidenceB: ExpansionEvidenceId };
const allLinks: CaseLink[]=[...CONTRADICTIONS,...EXPANSION_CONTRADICTIONS];
const baseRooms: PlayableRoomId[]=['CR-01','COR-02','PWR-03','DOR-04','ARC-05','ISO-06','DUCT-07'];
function dockDialogue(state: GameState) {
  const id = state.expansion?.act5?.activeDialogueId;
  return id && EXPANSION_DIALOGUES[id]?.channel === 'face_to_face' ? id : state.activeDialogueId;
}
function dialogueChoices(state: GameState) {
  if (state.expansion?.act5?.activeDialogueId) return getAct5DialogueChoices(state.expansion.act5);
  const id=state.activeDialogueId, loft=state.expansion?.loft ?? untouchedLoft;
  if (id && EXPANSION_DIALOGUES[id]) return getExpansionDialogueChoices(id,getLoftDialogueContext(loft,state));
  const choices=getAvailableDialogueChoices(state);
  if (id==='ACT4_FINAL_STANDOFF_CHEN' || id==='ACT4_FINAL_STANDOFF_SHEN') {
    const branch=getLoftConfrontation(loft,state,id==='ACT4_FINAL_STANDOFF_CHEN'?'CHEN':'SHEN');
    if (branch && !loft.playerInLoft) return [...choices,{ id:'ask_loft',text:'说说北阁留下的东西。',nextNodeId:branch }];
  }
  return choices;
}
export type ToastTone = 'default' | 'amber' | 'crimson' | 'uv' | 'green';

export interface OverlayCallbacks {
  onStartNew: () => void;
  onContinue: () => void;
  onResume: () => void;
  onReturnTitle: () => void;
  onSave: () => void;
  onReset: () => void;
  onCloseOverlay: () => void;
  onOpenCaseBoard: () => void;
  onOpenArchiveGallery: () => void;
  onOpenInspect: (target: InspectTarget, returnToBoard?: boolean) => void;
  onInspectBack: (docId: InspectDocumentId) => GameState;
  onInspectUvReveal: (docId: InspectDocumentId, side: ArtifactSide) => GameState;
  onInspectUvToggle: (enabled: boolean) => void;
  onToggleZone: (zoneId: PowerZoneId) => void;
  onCctvFrame: (source: CctvSource, state: MonitorState, screen: CctvScreen) => void;
  onCctvSwitch: () => void;
  onCctvServo: (active: boolean) => void;
  onStartTape: (tapeId: DeckTapeId, mode: TapePlaybackMode) => void;
  onUpdateTapeMode: (tapeId: DeckTapeId, mode: TapePlaybackMode) => void;
  onStopTape: () => void;
  getTapeWave: (out: Uint8Array) => void;
  onUnlockDormLocker: (code: string) => boolean;
  onUnlockArchiveCabinet: (code?: string) => boolean;
  onUnlockGateCabinet: (code?: string) => boolean;
  onAnswerGu: () => void;
  onDial110: (source: PolicePhone) => void;
  onPhoneKey: (digit: string) => void;
  onChooseBulkhead: (choice: BulkheadChoice) => void;
  onChooseDialogue: (choiceId: string) => void;
  onLinkContradiction: (a: ExpansionEvidenceId, b: ExpansionEvidenceId) => { matched: boolean; alreadySolved?: boolean; title?: string };
  onUnlockHint: (hintId: string) => void;
  onNotesChange: (notes: string) => void;
  onSettingsChange: (patch: Partial<UserSettings>) => void;
  onGraphicsQualityChange?: (quality: 'low' | 'medium' | 'high') => void;
  /** R2a: read the slot again at click time — another tab may have filed one since the title painted. */
  hasSaveNow?: () => boolean;
}

const ROOM_TITLES: Record<PlayableRoomId, string> = {
  'SUR-08': 'SUR-08 · '+EXPANSION_ROOMS['SUR-08'].name,
  'LOFT-08': 'LOFT-08 · '+EXPANSION_ROOMS['LOFT-08'].name,
  'GATE-09': 'GATE-09 · '+EXPANSION_ROOMS['GATE-09'].name,
  'CR-01': 'CR-01 · 值班总控室',
  'COR-02': 'COR-02 · 中央主廊',
  'PWR-03': 'PWR-03 · 配电与旧泵房',
  'DOR-04': 'DOR-04 · 值班宿舍与医务角',
  'ARC-05': 'ARC-05 · 监控与档案室',
  'ISO-06': 'ISO-06 · 感官剥夺隔离室',
  'DUCT-07': 'DUCT-07 · 地下检修暗室',
};

const ACT_META: Record<StoryAct | 5, { kicker: string; title: string }> = {
  1: { kicker: 'ACT I · 23:02', title: '第一幕 · 反锁与偷窥' },
  2: { kicker: 'ACT II · 23:18', title: '第二幕 · 不该存在的尸骨与血痕' },
  3: { kicker: 'ACT III · 23:39', title: '第三幕 · 断电惊魂' },
  4: { kicker: 'ACT IV · 00:08', title: '第四幕 · 双闸罗生门' },
  5: { kicker: 'ACT V · 04:12', title: '第五幕 · 井口雨夜' },
};

const ENDING_META = {
  act5_full_reckoning: { kicker: 'CAM-04 // 山口物证移交', badge: '五幕调查 · 铁证收网', tone: 'is-secret' },
  act5_dawn_witness: { kicker: 'CAM-04 // 山口证人笔录', badge: '五幕调查 · 破晓证人', tone: '' },
  act5_hushed_disappearance: { kicker: 'CAM-04 // 山路事故簿', badge: '五幕调查 · 记录中断', tone: 'is-bad' },
  true_dawn_escape: { kicker: '卷宗 01 // 出井记录', badge: '真结局 · 破晓逃生', tone: '' },
  bad_freed_killer: { kicker: '卷宗 02 // 夹廊交班记录', badge: '坏结局 · 下一张白纸', tone: 'is-bad' },
  secret_seal_both: { kicker: '卷宗 03 // 双闸落锁记录', badge: '隐藏终极结局 · 全员清算', tone: 'is-secret' },
  bad_killed_underground: { kicker: '卷宗 04 // 井下末段影像', badge: '死亡结局 · 第七具无名尸', tone: 'is-bad' },
};

const TOTAL_EVIDENCE = Object.keys(EVIDENCE_CATALOG).length;
const LOCKED_TRUTH_TITLES: Record<string, string> = {
  chen_fake: '核心疑点 I · 广播里的“周海”',
  monthly_trap: '核心疑点 II · 夜班外包记录',
  shen_guilt: '核心疑点 III · 观察窗后的看守',
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface ToastEntry {
  text: string;
  node: HTMLDivElement;
  fadeTimer: number;
  removeTimer: number;
}

class CctvMonitor {
  readonly root = el('div', 'modal-backdrop cctv-backdrop');
  private readonly screen = new CctvScreen();
  private readonly caption = el('figcaption', 'cctv-caption');
  private readonly selector = el('div', 'cctv-selector');
  private readonly panKeys = el('div', 'cctv-pan');
  private readonly panAngle = el('output', 'cctv-pan-angle', 'PAN +00°');
  private readonly live = el('button', 'cctv-key', '实时信号 LIVE');
  private readonly archive = el('button', 'cctv-key', '硬盘回放 ARCHIVE');
  private readonly held = new Map<string, number>();
  private targetPan = 0;
  private moving = false;
  private mode: 'live' | 'archive' = 'live';
  private channel: CctvIndex = 0;
  private recording: CctvIndex = 3;
  private playhead = 0;
  private lastField = -1;
  private clip;

  constructor(private readonly cb: OverlayCallbacks, private state: GameState,
    private readonly pans: number[]) {
    this.clip = getCctvArchiveClip(this.recording, state.discoveredEvidence);
    this.targetPan = pans[this.channel];
    const face = el('section', 'cctv-console');
    face.setAttribute('role', 'dialog');
    face.setAttribute('aria-modal', 'true');
    face.setAttribute('aria-label', '七号站闭路监视台');
    const head = el('header', 'cctv-head');
    const close = el('button', 'cctv-leave', '离台 [Esc]');
    close.addEventListener('click', cb.onCloseOverlay);
    head.append(el('span', 'cctv-plate', 'CR-01'), el('h2', '', '七号站闭路监视台'), close);
    const tube = el('figure', 'cctv-tube');
    const bezel = el('div', 'cctv-bezel');
    this.screen.canvas.setAttribute('role', 'img');
    this.panAngle.setAttribute('aria-label', '镜头水平偏角');
    this.panAngle.setAttribute('aria-live', 'off');
    bezel.append(this.screen.canvas, this.panAngle);
    this.caption.setAttribute('aria-live', 'polite');
    tube.append(bezel, this.caption);
    const controls = el('div', 'cctv-controls');
    const modes = el('div', 'cctv-modes');
    modes.append(this.live, this.archive);
    this.live.addEventListener('click', () => this.select('live', this.channel));
    this.archive.addEventListener('click', () => this.select('archive', this.recording));
    for (const index of CCTV_INPUTS) {
      const key = el('button', 'cctv-channel');
      key.append(el('kbd', '', String(index + 1)), el('span', 'cctv-channel-name'), el('small'));
      key.addEventListener('click', () => this.select(this.mode, index));
      this.selector.append(key);
    }
    for (const dir of [-1, 1]) {
      const key = el('button', 'cctv-key', dir < 0 ? '◀ 左转 [A]' : '右转 [D] ▶');
      key.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        key.setPointerCapture(e.pointerId);
        this.pressPan(String(e.pointerId), dir);
      });
      key.addEventListener('lostpointercapture', e => this.held.delete(String(e.pointerId)));
      key.addEventListener('click', e => { if (e.detail === 0) this.nudge(dir); });
      this.panKeys.append(key);
    }
    controls.append(modes, this.selector, this.panKeys);
    face.append(head, tube, controls);
    this.root.append(face);
    this.labelControls();
  }

  get watchingGlass(): boolean { return this.mode === 'live' && this.channel === 2; }

  private labelControls(): void {
    const live = this.mode === 'live';
    this.live.setAttribute('aria-pressed', String(live));
    this.archive.setAttribute('aria-pressed', String(!live));
    this.panKeys.hidden = !live;
    this.panAngle.hidden = !live;
    this.caption.hidden = live;
    this.caption.textContent = live ? '' : this.clip.caption;
    for (const i of CCTV_INPUTS) {
      const key = this.selector.children[i] as HTMLButtonElement;
      const clip = getCctvArchiveClip(i, this.state.discoveredEvidence);
      key.children[1].textContent = live ? CCTV_CHANNELS[i].title : clip.stamp;
      key.children[2].textContent = CCTV_CHANNELS[live ? i : clip.channel].code;
      key.setAttribute('aria-pressed', String(i === (live ? this.channel : this.recording)));
    }
    const station = CCTV_CHANNELS[live ? this.channel : this.clip.channel];
    const northLive = getLoftSurveillance(this.state.expansion?.loft ?? untouchedLoft).northMonitorLive;
    const status = live ? (northLive ? '实时信号' : '北阁信号已切断') : '硬盘回放';
    this.screen.canvas.setAttribute('aria-label', station.code + ' · ' + station.title + ' · ' + status);
  }

  private select(mode: 'live' | 'archive', index: CctvIndex): void {
    if (this.mode === mode && index === (mode === 'live' ? this.channel : this.recording)) return;
    this.stopPan();
    this.mode = mode;
    if (mode === 'live') this.channel = index;
    else { this.recording = index; this.clip = getCctvArchiveClip(index, this.state.discoveredEvidence); }
    this.targetPan = this.pans[this.channel];
    this.playhead = 0; this.lastField = -1;
    this.cb.onCctvSwitch();
    this.labelControls();
    this.update(this.state, 0, performance.now() / 1000);
  }

  private nudge(dir: number): void { this.targetPan = clampCctvPan(this.targetPan + dir * .045); }
  private pressPan(key: string, dir: number): void {
    if (this.mode !== 'live' || this.held.has(key)) return;
    this.held.set(key, dir);
    this.nudge(dir);
  }
  stopPan(): void {
    this.held.clear();
    this.targetPan = this.pans[this.channel];
    if (this.moving) this.cb.onCctvServo(false);
    this.moving = false;
  }
  key(code: string, down: boolean): boolean {
    const digit = /^(?:Digit|Numpad)([1-4])$/.exec(code);
    if (digit) {
      if (down) this.select(this.mode, CCTV_INPUTS[Number(digit[1]) - 1]);
      return true;
    }
    const dir = code === 'KeyA' || code === 'ArrowLeft' ? -1 : code === 'KeyD' || code === 'ArrowRight' ? 1 : 0;
    if (!dir) return false;
    if (down) this.pressPan(code, dir); else this.held.delete(code);
    return true;
  }
  update(state: GameState, dt: number, now: number): void {
    const oldCut = this.state.expansion?.loft?.paSabotaged;
    this.state = state;
    if (oldCut !== state.expansion?.loft?.paSabotaged) {
      this.labelControls();
      this.lastField = -1;
    }
    let dir = 0;
    for (const value of this.held.values()) dir += value;
    this.targetPan = clampCctvPan(this.targetPan + Math.sign(dir) * dt * .47);
    const pan = this.pans[this.channel], gap = this.targetPan - pan;
    const moving = Math.abs(gap) > .001;
    this.pans[this.channel] = moving ? pan + gap * (1 - Math.exp(-dt * 18)) : this.targetPan;
    if (moving !== this.moving) { this.moving = moving; this.cb.onCctvServo(moving); }
    this.playhead = (this.playhead + dt) % 4.25;
    const field = Math.floor(now * (this.mode === 'live' ? 18 : 12));
    if (field === this.lastField) return;
    this.lastField = field;
    const source: CctvSource = this.mode === 'live' ? { mode: 'live', channel: this.channel, pan: this.pans[this.channel] }
      : { mode: 'archive', clip: this.clip, playhead: this.playhead };
    this.cb.onCctvFrame(source, state, this.screen);
    if (source.mode === 'live') {
      const degrees = Math.round(source.pan * 180 / Math.PI);
      const angle = 'PAN ' + (degrees < 0 ? '−' : '+') + String(Math.abs(degrees)).padStart(2, '0') + '°';
      if (this.panAngle.textContent !== angle) this.panAngle.textContent = angle;
      this.drawLiveTelemetry(state);
    }
  }

  private drawLiveTelemetry(state: GameState): void {
    const canvas = this.screen.canvas, g = canvas.getContext('2d')!;
    const width = canvas.width, bottom = canvas.height - 30;
    g.save();
    g.font = 'bold 14px "Courier New", "Noto Sans Mono CJK SC", "Microsoft YaHei", monospace';
    g.textBaseline = 'top';
    const badge = (text: string, x: number, y: number, align: 'left' | 'right', kind: 'live' | 'cut' | 'recording' = 'live') => {
      const markerWidth = kind === 'recording' ? 16 : 0;
      const w = markerWidth + g.measureText(text).width;
      const left = align === 'right' ? x - w : x;
      g.shadowBlur = 0;
      g.fillStyle = kind === 'live' ? 'rgba(8, 17, 12, .76)' : '#17201b';
      g.beginPath();
      g.roundRect(left - 5, y - 3, w + 10, 22, 5);
      g.fill();
      if (kind === 'recording') {
        g.fillStyle = '#ff5264';
        g.beginPath();
        g.arc(left + 4.5, y + 8, 4.5, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#e2eddf';
      g.shadowColor = '#07100b';
      g.shadowBlur = 2;
      g.textAlign = 'left';
      g.fillText(text, left + markerWidth, y);
    };
    const station = CCTV_CHANNELS[this.channel];
    badge(station.code + ' · ' + station.title + ' // LIVE', 18, 15, 'left');
    badge('REC', width - 18, 15, 'right', 'recording');
    badge(stationClock(state.elapsedSec), 18, bottom, 'left');
    const cut = !getLoftSurveillance(state.expansion?.loft ?? untouchedLoft).northMonitorLive;
    if (cut || (state.bulkheadChoice !== 'SEAL_CHEN' && state.bulkheadChoice !== 'SEAL_BOTH')) {
      badge(cut ? '北阁信号已切断' : '北阁联机监看', width - 18, bottom, 'right', cut ? 'cut' : 'live');
    }
    g.restore();
  }
  dispose(): void { this.stopPan(); }
}

export class OverlayManager {
  private readonly root: HTMLDivElement;
  private readonly hudLayer: HTMLDivElement;
  private readonly expansionHud: ExpansionHudController;
  private readonly actBanner: HTMLDivElement;
  private readonly actKicker: HTMLDivElement;
  private readonly actTitle: HTMLDivElement;
  private readonly toastStack: HTMLDivElement;
  private readonly dialogueMount: HTMLDivElement;
  private readonly modalLayer: HTMLDivElement;
  private readonly hideFrame: HTMLDivElement;
  private readonly hidePill: HTMLDivElement;
  private readonly hideLocation = el('span', 'hide-location');
  private readonly lungGauge = el('div', 'lung-gauge');
  private readonly lungFill = el('span', 'lung-fill');
  private readonly lungStatus = el('span', 'lung-status');
  private readonly roomCallout = el('div', 'room-callout');
  private readonly calloutSource = el('span', 'callout-source');
  private readonly calloutText = el('span', 'callout-text');
  private calloutTimer = 0;
  private readonly crankWrap: HTMLDivElement;
  private readonly crankFg: SVGCircleElement;
  private readonly crankLabel: HTMLDivElement;

  private readonly hudRoom: HTMLDivElement;
  private readonly hudClock: HTMLDivElement;
  private readonly hudActPill: HTMLDivElement;
  private readonly hudLampLabel: HTMLSpanElement;
  private readonly hudBatFill: HTMLDivElement;
  private readonly hudBatPct: HTMLSpanElement;
  private readonly hudStatusBadges: HTMLDivElement;
  private readonly hudMicLabel: HTMLSpanElement;
  private readonly hudMicBars: HTMLDivElement;
  private readonly hudCaseCount: HTMLSpanElement;
  private readonly reticleWrap: HTMLDivElement;
  private readonly promptTitle: HTMLDivElement;
  private readonly promptSub: HTMLDivElement;

  private readonly cb: OverlayCallbacks;
  private readonly toasts: ToastEntry[] = [];
  private activeOverlay: OverlayType = 'title';
  private lastState: GameState | null = null;
  private lastSettings: UserSettings = { ...DEFAULT_USER_SETTINGS };
  private graphicsQuality: 'low' | 'medium' | 'high' = 'medium';
  private ductVisited = false;
  private syncPauseControls?: () => void;
  private hasSave = false;
  // GameApp flips this once the world is built; a bare OverlayManager keeps true so
  // standalone panel tests render usable controls.
  private startupReady = true;
  private overwriteAction: (() => void) | null = null;
  // R4: the warning owns the keyboard while open, and hands focus back to its trigger on cancel.
  private overwriteButtons: [HTMLButtonElement, HTMLButtonElement] | null = null;
  private overwriteFocusIndex = 0;
  private overwriteReturnFocus: HTMLElement | null = null;

  private inspectTarget: InspectTarget | null = null;
  private inspectReturnBoard = false;
  private inspectUvOn = false;
  private inspectBackRevealed = false;
  private inspectViewer: InspectViewer | null = null;
  private cctv: CctvMonitor | null = null;
  private readonly cctvPans = [0, 0, 0, 0];

  private selectedTape: DeckTapeId | null = null;
  private tapeMode: TapePlaybackMode = { speed: 'normal', reverse: false };
  private tapePlaying = false;
  private tapeWaveCanvas: HTMLCanvasElement | null = null;
  private readonly tapeWaveBuf = new Uint8Array(256);

  private keypadCode = '';
  private phoneView: PhoneView = { mode: 'signal_search', source: 'ridge_signal' };
  private caseTab: 'evidence' | 'dossier' = 'evidence';
  private pickA: ExpansionEvidenceId | null = null;
  private pickB: ExpansionEvidenceId | null = null;
  private hintsExpanded = false;
  private boardFocusIndex = 0;

  private renderedDialogueKey = '';
  private statusBadgeKey = '';
  private renderedModalKey = '';
  private readonly caseScroll = new Map<string, { body: number; panes: number[] }>();
  private actBannerTimer = 0;

  constructor(container: HTMLElement, cb: OverlayCallbacks) {
    this.cb = cb;
    this.root = el('div', 'ui-root');

    this.hudLayer = el('div', 'hud-layer is-hidden');
    this.expansionHud=createExpansionHudController(this.hudLayer);

    const tl = el('div', 'hud-corner hud-tl');
    const recRow = el('div', 'rec-row');
    recRow.append(el('span', 'rec-dot'), el('span', '', 'REC ● CAM-04 // SUB-07'));
    this.hudRoom = el('div', 'hud-room', ROOM_TITLES['CR-01']);
    this.hudClock = el('div', 'hud-meta', stationClock(0));
    this.hudActPill = el('div', 'hud-act-pill', ACT_META[1].title);
    tl.append(recRow, this.hudRoom, this.hudClock, this.hudActPill);

    const tr = el('div', 'hud-corner hud-tr');
    const batRow = el('div', 'hud-battery-row');
    this.hudLampLabel = el('span', '', '[F] 照明关闭');
    const bar = el('div', 'hud-bar');
    this.hudBatFill = el('div', 'hud-bar-fill');
    bar.append(this.hudBatFill);
    this.hudBatPct = el('span', '', '100%');
    batRow.append(this.hudLampLabel, bar, this.hudBatPct);
    this.hudStatusBadges = el('div', 'hud-meta');
    this.hudStatusBadges.style.display = 'flex';
    this.hudStatusBadges.style.flexDirection = 'column';
    this.hudStatusBadges.style.alignItems = 'flex-end';
    this.hudStatusBadges.style.gap = '4px';
    tr.append(batRow, this.hudStatusBadges);

    const bl = el('div', 'hud-corner hud-bl');
    const micRow = el('div', 'hud-mic-row');
    this.hudMicBars = el('div', 'hud-mic-bars');
    for (let i = 0; i < 6; i++) this.hudMicBars.append(el('span'));
    this.hudMicLabel = el('span', '', '收音 22 dB');
    micRow.append(this.hudMicBars, this.hudMicLabel);
    bl.append(micRow);

    const br = el('div', 'hud-corner hud-br');
    const sc = el('div', 'hud-shortcuts');
    sc.innerHTML = `<kbd>Tab</kbd> 卷宗 (<span class="js-case-count">0/${TOTAL_EVIDENCE}</span>) · <kbd>F</kbd> 白光 · <kbd>U</kbd> 紫外 · <kbd>C</kbd> 蹲伏 · <kbd>Esc</kbd> 合上面板/暂停`;
    this.hudCaseCount = sc.querySelector('.js-case-count') as HTMLSpanElement;
    br.append(sc);

    this.reticleWrap = el('div', 'reticle-wrap');
    const prompt = el('div', 'interact-prompt');
    this.promptTitle = el('div', 'interact-prompt-title');
    this.promptSub = el('div', 'interact-prompt-sub');
    prompt.append(this.promptTitle, this.promptSub);
    this.reticleWrap.append(el('div', 'reticle-dot'), prompt);

    this.roomCallout.setAttribute('role', 'status');
    this.roomCallout.setAttribute('aria-live', 'polite');
    this.roomCallout.setAttribute('aria-atomic', 'true');
    this.roomCallout.append(el('i', 'callout-mic'), this.calloutSource, this.calloutText);
    this.hudLayer.append(tl, tr, bl, br, this.reticleWrap, this.roomCallout);

    this.actBanner = el('div', 'act-banner');
    this.actKicker = el('div', 'act-banner-kicker');
    this.actTitle = el('div', 'act-banner-title');
    this.actBanner.append(this.actKicker, this.actTitle, el('div', 'act-banner-rule'));

    this.toastStack = el('div', 'toast-stack');
    this.toastStack.setAttribute('role', 'status');
    this.toastStack.setAttribute('aria-relevant', 'additions text');
    this.dialogueMount = el('div');
    this.modalLayer = el('div', 'modal-layer');

    this.hideFrame = el('div', 'hide-frame');
    this.hidePill = el('div', 'hide-pill');
    const track = el('span', 'lung-track');
    track.setAttribute('role', 'meter');
    track.setAttribute('aria-label', '剩余气息');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.append(this.lungFill);
    this.lungGauge.append(this.lungStatus, track);
    this.hidePill.append(this.hideLocation, el('span', 'hide-controls', '[鼠标] 轻微探视 · [按住 空格] 屏息 · [E / Esc] 离开藏身处'), this.lungGauge);
    this.hideFrame.append(this.hidePill);

    this.crankWrap = el('div', 'crank-ring-wrap');
    const svgNs = 'http://www.w3.org/2000/svg';
    const crankSvg = document.createElementNS(svgNs, 'svg');
    crankSvg.setAttribute('class', 'crank-ring-svg');
    crankSvg.setAttribute('viewBox', '0 0 78 78');
    const crankBg = document.createElementNS(svgNs, 'circle');
    crankBg.setAttribute('class', 'crank-ring-bg');
    crankBg.setAttribute('cx', '39');
    crankBg.setAttribute('cy', '39');
    crankBg.setAttribute('r', '32');
    this.crankFg = document.createElementNS(svgNs, 'circle');
    this.crankFg.setAttribute('class', 'crank-ring-fg');
    this.crankFg.setAttribute('cx', '39');
    this.crankFg.setAttribute('cy', '39');
    this.crankFg.setAttribute('r', '32');
    this.crankFg.setAttribute('stroke-dasharray', '201.06');
    this.crankFg.setAttribute('stroke-dashoffset', '201.06');
    crankSvg.append(crankBg, this.crankFg);
    this.crankLabel = el('div', 'crank-ring-label', '按住 [E] 强行摇开气密主闸');
    this.crankWrap.append(crankSvg, this.crankLabel);

    this.root.append(this.hideFrame, this.hudLayer, this.crankWrap, this.actBanner, this.toastStack, this.dialogueMount, this.modalLayer);
    container.append(this.root);
  }

  get current(): OverlayType {
    return this.activeOverlay;
  }

  hideForEnding(): void { this.root.hidden = true; }

  setHasSave(hasSave: boolean): void {
    this.hasSave = hasSave;
  }

  /** While false the title still paints, but shift entry waits for the world to finish building. */
  setStartupReady(ready: boolean): void {
    if (this.startupReady === ready) return;
    this.startupReady = ready;
    if (this.activeOverlay === 'title' && ready && this.lastState) {
      this.renderedModalKey = '';
      this.renderModal(this.lastState);
    }
  }

  setGraphicsQuality(quality: 'low' | 'medium' | 'high'): void {
    this.graphicsQuality = quality;
    if (this.activeOverlay === 'pause') this.syncPauseControls?.();
  }

  setSettings(settings: UserSettings): void {
    this.lastSettings = { ...settings };
    this.root.classList.toggle('sub07-large-subtitles', settings.largeSubtitles);
    this.syncPauseControls?.();
  }

  setHidingOverlay(style: 'locker' | 'bunk' | 'desk' | null, dangerNear: boolean, label?: string,
    reserve = 1, holding = false, gasping = false): void {
    if (!style) {
      this.hideFrame.className = 'hide-frame';
      return;
    }
    this.hideFrame.className = `hide-frame is-active style-${style}`;
    this.hidePill.className = `hide-pill${dangerNear ? ' is-near' : ''}`;
    this.hideLocation.textContent = dangerNear ? `${label ?? '暗处'} · 外面有动静` : label ?? '暗处';
    this.lungGauge.hidden = !(dangerNear || holding || gasping || reserve < 0.99);
    this.lungGauge.classList.toggle('is-low', reserve <= 0.28);
    this.lungStatus.textContent = gasping ? '急吸' : holding ? (reserve <= 0.28 ? '快松手' : '屏息') : '呼吸';
    const percent = Math.round(100 * reserve);
    this.lungFill.style.transform = `scaleX(${reserve})`;
    this.lungFill.parentElement!.setAttribute('aria-valuenow', String(percent));
  }

  clearRoomCallout(): void {
    window.clearTimeout(this.calloutTimer);
    this.roomCallout.classList.remove('is-live');
  }

  showRoomCallout(line: ReactiveRoomCallout): void {
    window.clearTimeout(this.calloutTimer);
    const whisper = line.channel === 'slot_whisper';
    this.roomCallout.classList.toggle('is-whisper', whisper);
    this.calloutSource.textContent = `${whisper ? '通风管' : '站内广播'} / ${line.speakerLabel}`;
    this.calloutText.textContent = line.text;
    this.roomCallout.classList.add('is-live');
    this.calloutTimer = window.setTimeout(() => this.clearRoomCallout(), 5500);
  }

  get hasVisitedDuct(): boolean { return this.ductVisited; }

  resetFieldNotes(ductVisited = false): void {
    this.clearRoomCallout();
    this.ductVisited = ductVisited;
    this.caseScroll.clear();
    this.renderedModalKey = '';
    this.caseTab = 'evidence';
    this.pickA = this.pickB = null;
  }

  setCrankProgress(progress: number | null): void {
    if (progress === null || progress <= 0.005) {
      this.crankWrap.classList.remove('is-active');
      this.crankFg.setAttribute('stroke-dashoffset', '201.06');
      return;
    }
    const clamped = Math.max(0, Math.min(1, progress));
    this.crankWrap.classList.add('is-active');
    this.crankFg.setAttribute('stroke-dashoffset', (201.06 * (1 - clamped)).toFixed(2));
    this.crankLabel.textContent = `强行摇开主闸手轮 ${Math.round(clamped * 100)}%（按住 [E] 不要松手）`;
  }

  showActBanner(act: StoryAct | 5): void {
    const meta = ACT_META[act];
    this.actKicker.textContent = meta.kicker;
    this.actTitle.textContent = meta.title;
    this.actBanner.classList.add('is-visible');
    window.clearTimeout(this.actBannerTimer);
    this.actBannerTimer = window.setTimeout(() => {
      this.actBanner.classList.remove('is-visible');
    }, 4200);
  }

  toast(text: string, tone: ToastTone = 'default'): void {
    const index = this.toasts.findIndex(t => t.text === text);
    if (index >= 0) {
      const existing = this.toasts[index];
      window.clearTimeout(existing.fadeTimer);
      window.clearTimeout(existing.removeTimer);
      existing.node.className = `toast-item tone-${tone}`;
      if (index !== this.toasts.length - 1) {
        this.toasts.splice(index, 1);
        this.toasts.push(existing);
        this.toastStack.append(existing.node);
      }
      this.scheduleToastRemoval(existing);
      return;
    }
    const limit = this.renderedDialogueKey ? 1 : 2;
    this.trimToasts(limit - 1);
    const node = el('div', `toast-item tone-${tone}`, text);
    this.toastStack.append(node);
    const entry: ToastEntry = { text, node, fadeTimer: 0, removeTimer: 0 };
    this.toasts.push(entry);
    this.scheduleToastRemoval(entry);
  }

  private scheduleToastRemoval(entry: ToastEntry): void {
    entry.fadeTimer = window.setTimeout(() => {
      entry.node.classList.add('is-fading');
    }, 4100);
    entry.removeTimer = window.setTimeout(() => {
      entry.node.remove();
      const idx = this.toasts.indexOf(entry);
      if (idx >= 0) this.toasts.splice(idx, 1);
    }, 4600);
  }

  show(
    overlay: OverlayType,
    state: GameState,
    opts?: { inspectTarget?: InspectTarget; returnToBoard?: boolean; liftingGrate?: boolean; phone?: PhoneView },
  ): void {
    const returningFromArchive = this.activeOverlay === 'archive_gallery' && (overlay === 'ending' || overlay === 'title');
    this.root.hidden = false;
    this.cleanupTransientModal();
    this.activeOverlay = overlay;
    if (overlay === 'title') {
      window.clearTimeout(this.actBannerTimer);
      this.actBanner.classList.remove('is-visible');
      this.trimToasts(0);
    }
    if (overlay !== 'none') this.clearRoomCallout();
    this.lastState = state;
    if (opts?.phone) this.phoneView = opts.phone;
    if (overlay === 'case_board') {
      // 06a: opening the dossier from the field hands the keyboard to its own controls.
      this.boardFocusIndex = 0;
    }
    if (overlay === 'inspect' && opts?.inspectTarget) {
      this.inspectTarget = opts.inspectTarget;
      this.inspectReturnBoard = Boolean(opts.returnToBoard);
      this.inspectUvOn = state.flashlightMode === 'uv' && hasInspectInk(this.inspectTarget);
    }
    if (overlay === 'dorm_locker' || overlay === 'archive_cabinet') {
      this.keypadCode = '';
    }
    if (overlay === 'tape_deck') {
      if (!this.selectedTape || !ownsTape(state,this.selectedTape)) {
        this.selectedTape = state.collectedTapes[0] ?? (ownsTape(state,'TAPE-ZHAO')?'TAPE-ZHAO':null);
      }
      this.tapePlaying = false;
      this.tapeMode = { speed: 'normal', reverse: false };
    }
    this.renderModal(state);
    if (opts?.liftingGrate) this.modalLayer.firstElementChild?.classList.add('grate-inspection');
    this.updateHud(state, null, false);
    if (overlay === 'case_board') this.focusBoardEntry();
    if (returningFromArchive) this.modalLayer.querySelector<HTMLButtonElement>('.js-archive-gallery')?.focus?.();
  }

  /** Focusable dossier controls in DOM order: the close button, tabs, cards' buttons, the memo. */
  private boardControls(): HTMLElement[] {
    const controls = [...this.modalLayer.querySelectorAll('button, textarea, input')] as HTMLElement[];
    return controls.filter(node => !node.hidden && !(node as HTMLButtonElement).disabled);
  }

  /** Hand the keyboard to the dossier: the first control owns focus right after opening. */
  private focusBoardEntry(): void {
    const controls = this.boardControls();
    if (!controls.length) return;
    this.boardFocusIndex = 0;
    controls[0].focus?.({ preventScroll: true });
  }

  /** 06a: Tab/Shift+Tab walk the dossier controls, wrapping around at both ends. */
  moveBoardFocus(backwards: boolean): void {
    const controls = this.boardControls();
    if (!controls.length) return;
    const active = 'activeElement' in document ? (document.activeElement as HTMLElement | null) : null;
    let index = active ? controls.indexOf(active) : -1;
    if (index < 0) index = Math.min(this.boardFocusIndex, controls.length - 1);
    index = (index + (backwards ? -1 : 1) + controls.length) % controls.length;
    this.boardFocusIndex = index;
    controls[index].focus?.({ preventScroll: true });
  }

  refresh(state: GameState): void {
    this.lastState = state;
    if (this.activeOverlay !== 'none') {
      if (this.activeOverlay === 'inspect') {
        this.updateInspectTranscript(state);
      } else {
        this.renderModal(state);
      }
    }
    this.renderDialogueDock(state);
  }

  toggleInspectUv(): void {
    if (this.activeOverlay !== 'inspect' || !this.inspectViewer || !hasInspectInk(this.inspectTarget)) return;
    this.inspectUvOn = !this.inspectUvOn;
    this.inspectViewer.setUvMode(this.inspectUvOn);
    this.cb.onInspectUvToggle(this.inspectUvOn);
    const btn = this.modalLayer.querySelector('.js-uv-btn');
    if (btn) {
      btn.classList.toggle('is-on', this.inspectUvOn);
      btn.setAttribute('aria-pressed', String(this.inspectUvOn));
      btn.textContent = this.inspectUvOn ? '紫外灯 365nm：已开启 (U)' : '切换 365nm 紫外灯 (U)';
    }
    if (this.lastState) this.updateInspectTranscript(this.lastState);
  }

  handleDialogueHotkeys(code: string, state: GameState): boolean {
    if (!dockDialogue(state) || this.activeOverlay !== 'none') return false;
    const match = code.match(/^Digit([1-9])$/);
    if (!match) return false;
    const index = Number(match[1]) - 1;
    const choices = dialogueChoices(state);
    const chosen = choices[index];
    if (!chosen) return false;
    this.cb.onChooseDialogue(chosen.id);
    return true;
  }

  get watchingCctvGlass(): boolean { return this.cctv?.watchingGlass ?? false; }
  handleCctvKey(code: string, down: boolean): boolean { return this.cctv?.key(code, down) ?? false; }
  stopCctvPan(): void { this.cctv?.stopPan(); }
  resetCctvMounts(): void { this.cctvPans.fill(0); }
  updateCctvMonitor(state: GameState, dt: number, now: number): void { this.cctv?.update(state, dt, now); }

  updateHud(
    state: GameState,
    target: InteractableDef | null,
    isCrouching: boolean,
    opts?: { hidingLabel?: string | null; canCrankExit?: boolean; holdingBreath?: boolean; inHeadlights?: boolean },
  ): void {
    this.lastState = state;
    const showHud = this.activeOverlay === 'none' && state.started && state.ending === 'none';
    if (state.started && (state.currentRoom === 'DUCT-07' || state.zones.ZONE_ISO)) this.ductVisited = true;
    this.hudLayer.classList.toggle('is-hidden', !showHud);
    const dialogue = showHud && !!dockDialogue(state);
    this.hudLayer.classList.toggle('has-dialogue', dialogue);
    this.hideFrame.classList.toggle('with-dialogue', dialogue);
    this.hideFrame.hidden = !showHud;
    this.renderDialogueDock(state);

    if (this.tapeWaveCanvas && this.activeOverlay === 'tape_deck') {
      this.drawTapeWave();
    }
    if (!showHud) return;

    const setText = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };
    setText(this.hudRoom, ROOM_TITLES[state.currentRoom] ?? state.currentRoom);
    const act5 = state.expansion?.act5;
    const indoors = act5?.active && state.currentRoom === 'GATE-09' && isInsideGuardhouse(state.playerPos);
    if (indoors) this.expansionHud.clear();
    else this.expansionHud.update({ roomId:state.currentRoom, loft:state.expansion?.loft, act5, inHeadlights:opts?.inHeadlights });
    setText(this.hudClock, act5?.active ? stationClock(act5.elapsedSec ?? 0, true) : stationClock(state.elapsedSec));
    setText(this.hudActPill, ACT_META[act5?.active ? 5 : state.act].title);

    const lampText =
      state.flashlightMode === 'white'
        ? '[F] 白光手电'
        : state.flashlightMode === 'uv'
          ? '[U] 365nm 紫外'
          : '[F] 照明关闭';
    setText(this.hudLampLabel, lampText);
    const pct = Math.round(state.battery);
    setText(this.hudBatPct, `${pct}%`);
    const batW = `${pct}%`;
    if (this.hudBatFill.style.width !== batW) this.hudBatFill.style.width = batW;
    const batCls = state.flashlightMode === 'uv' ? 'hud-bar-fill is-uv' : pct <= 18 ? 'hud-bar-fill is-low' : 'hud-bar-fill';
    if (this.hudBatFill.className !== batCls) this.hudBatFill.className = batCls;

    const badges: [string, string][] = [];
    if (indoors && !act5.activeDialogueId && !act5.policeCall && act5.evidence.includes('ITEM-PLAYER-PHONE')) {
      badges.push(['stealth', act5.gateLineConnected ? '线路已接通 · 使用亭内电话' : '信号微弱 · 检查亭外接线盒']);
    }
    if (state.horror.escapeAlarmActive) {
      badges.push(['danger', '撤离警报 · 冲向东头 EXIT-00！']);
    }
    if (state.horror.blackoutActive) {
      badges.push(['danger', `全站断电 · ${state.horror.stalker.alertReason || '有人进了走廊'}`]);
    } else if (state.horror.stalker.active) {
      badges.push(['danger', state.horror.stalker.alertReason || '主廊亮起一盏手提灯']);
    } else if (isPowerOverloaded(state.zones)) {
      badges.push(['danger', '柴油机剧烈过载 · 电压骤降！']);
    }
    if (opts?.hidingLabel) {
      badges.push(['stealth', `掩体潜伏 · ${opts.holdingBreath ? '屏息' : '熄灯'}`]);
    } else if (isCrouching && state.flashlightMode === 'off') {
      badges.push(['stealth', '蹲伏熄灯 · 低暴露']);
    }
    if (state.horror.injuries > 0 || act5?.vanPatrol.catches) {
      badges.push(['warn', '记录仪镜片裂损 · 已负伤']);
    }
    const badgeKey = badges.join('|');
    if (badgeKey !== this.statusBadgeKey) {
      this.statusBadgeKey = badgeKey;
      this.hudStatusBadges.replaceChildren(...badges.map(([tone, label]) => el('span', `hud-status-badge is-${tone}`, label)));
    }

    const db = opts?.holdingBreath ? HELD_BREATH_DB : Math.round(state.horror.noiseDb);
    setText(this.hudMicLabel, `收音 ${db} dB`);
    this.hudMicBars.classList.toggle('is-loud', db >= 65);
    const level = Math.max(0, Math.min(1, (db - 20) / 72));
    const bars = this.hudMicBars.children;
    for (let i = 0; i < bars.length; i++) {
      const h = `${Math.max(2, Math.round(2 + 12 * Math.max(0, level * 1.15 - i * 0.12)))}px`;
      const bar = bars[i] as HTMLElement;
      if (bar.style.height !== h) bar.style.height = h;
    }

    const loft=state.expansion?.loft;
    const extra=loft ? loft.discoveredLoftDocs.length+loft.collectedLoftItems.length+Number(loft.zhaoTape!=='missing')
      +Number(loft.zhaoTape==='decoded')+Number(loft.logReadUnderUv) : 0;
    setText(this.hudCaseCount, act5?.active ? `${act5.evidence.length}/${fiveActCardCount}`
      : `${state.discoveredEvidence.length+extra}/${TOTAL_EVIDENCE+(loftFileOpen(state)?loftCardCount:0)}`);

    if (opts?.hidingLabel) {
      this.reticleWrap.classList.remove('is-active');
    } else if (target) {
      this.reticleWrap.classList.add('is-active');
      if (target.kind === 'exit_door' && opts?.canCrankExit) {
        setText(this.promptTitle, '[按住 E] 强行摇开地表气密主闸');
        setText(this.promptSub, '持续按住 E 转动铸铁手轮（约 3.5 秒）');
        if (this.promptSub.style.display !== 'block') this.promptSub.style.display = 'block';
      } else {
        setText(this.promptTitle, `[E] ${target.label}`);
        const sub = target.id==='loft_hatch_up' ? loftHatchStatus(state)
          : target.requiresZone && !isZonePowered(state, target.requiresZone)
            ? target.id === 'door_iso' && state.playerPos[0] < 5 && state.playerPos[2] < -4
              ? '拉下室内机械解锁柄' : '未通电 · 需先去配电井合闸'
            : target.sublabel ?? '';
        setText(this.promptSub, sub);
        const disp = sub ? 'block' : 'none';
        if (this.promptSub.style.display !== disp) this.promptSub.style.display = disp;
      }
    } else {
      this.reticleWrap.classList.remove('is-active');
    }
  }

  private renderDialogueDock(state: GameState): void {
    const id = dockDialogue(state);
    const canShow =
      state.started &&
      state.ending === 'none' &&
      id !== null &&
      this.activeOverlay === 'none';
    if (!canShow || !id) {
      if (this.renderedDialogueKey !== '') {
        this.renderedDialogueKey = '';
        this.dialogueMount.innerHTML = '';
        this.toastStack.classList.remove('with-dialogue');
      }
      return;
    }

    const node = Object.hasOwn(EXPANSION_DIALOGUES,id) ? EXPANSION_DIALOGUES[id] : DIALOGUES[id];
    if (!node) return;
    const choices = dialogueChoices(state);
    const key = `${node.id}:${choices.map((c) => c.id).join(',')}`;
    if (this.renderedDialogueKey === key) return;
    if (!this.renderedDialogueKey) {
      this.trimToasts(1);
      this.toastStack.classList.add('with-dialogue');
    }
    this.clearRoomCallout();
    this.renderedDialogueKey = key;

    this.dialogueMount.innerHTML = '';
    const dock = el('section', `dialogue-dock chan-${node.channel}`);
    dock.setAttribute('aria-label', node.speakerLabel + '的对话');

    const head = el('div', 'dialogue-head');
    const chanName =
      node.channel === 'pa_intercom'
        ? 'PA 站内广播'
        : node.channel === 'duct_handset'
          ? '暗道内线听筒'
          : node.channel === 'slot_whisper'
            ? '焊门门缝'
            : node.channel==='face_to_face' ? '井口雨棚' : node.channel==='through_grille' ? '北阁检修网' : '现场记录';
    const speaker = el('div', 'dialogue-speaker');
    const wave = el('span', 'dialogue-wave');
    wave.innerHTML = '<i></i><i></i><i></i><i></i>';
    speaker.append(wave, el('span', '', `${chanName} // ${node.speakerLabel}`));
    head.append(speaker, el('span', 'hud-meta', '按数字键或点击回应'));

    const lines = el('div', 'dialogue-lines');
    for (const line of node.lines) {
      lines.append(el('p', '', line));
    }

    const choiceList = el('div', 'dialogue-choices');
    choices.forEach((choice, idx) => {
      const isConfront = Boolean(
        choice.requiresEvidence || choice.requiresAnyEvidence || choice.requiresContradiction || ('angerBurst' in choice && choice.angerBurst),
      );
      const btn = el('button', `dialogue-choice-btn${isConfront ? ' is-confront' : ''}`);
      btn.type = 'button';
      const prefix = isConfront ? `[${idx + 1}] 【当面质问】` : `[${idx + 1}]`;
      btn.append(el('span', 'dialogue-choice-key', prefix), el('span', '', choice.text));
      btn.addEventListener('click', () => this.cb.onChooseDialogue(choice.id));
      choiceList.append(btn);
    });

    dock.append(head, lines, choiceList);
    this.dialogueMount.append(dock);
  }

  private cleanupTransientModal(): void {
    this.syncPauseControls = undefined;
    this.overwriteAction = null;
    this.overwriteButtons = null;
    this.overwriteReturnFocus = null;
    this.cctv?.dispose();
    this.cctv = null;
    if (this.inspectViewer) {
      this.inspectViewer.dispose();
      this.inspectViewer = null;
      this.cb.onInspectUvToggle(false);
    }
    if (this.tapePlaying) {
      this.tapePlaying = false;
      this.cb.onStopTape();
    }
    this.tapeWaveCanvas = null;
  }

  private renderModal(state: GameState): void {
    const open = this.activeOverlay !== 'none';
    const nextKey = open
      ? this.activeOverlay === 'case_board'
        ? `case_board:${this.caseTab}`
        : this.activeOverlay
      : '';
    const sameView = open && nextKey === this.renderedModalKey;
    const leavingCase = this.renderedModalKey.startsWith('case_board:');
    let scroll;
    if (sameView || leavingCase) {
      scroll = { body: this.modalLayer.querySelector<HTMLElement>('.modal-body')?.scrollTop ?? 0,
        panes: Array.from(this.modalLayer.querySelectorAll<HTMLElement>('.case-pane'), pane => pane.scrollTop) };
      if (leavingCase) this.caseScroll.set(this.renderedModalKey, scroll);
    }

    this.modalLayer.innerHTML = '';
    this.modalLayer.classList.toggle('is-open', open);
    this.renderedModalKey = nextKey;
    if (!open) return;

    switch (this.activeOverlay) {
      case 'title':
        this.renderTitleScreen();
        break;
      case 'archive_gallery':
        renderArchiveGalleryPanel(this.modalLayer, {
          archive: loadCaseArchive(), liveEvidence: getCaseDiscoveries(state).evidence,
          onClose: this.cb.onCloseOverlay, onClear: clearCaseArchive,
        });
        break;
      case 'pause':
        this.renderPauseModal();
        break;
      case 'inspect':
        this.renderInspectModal(state);
        break;
      case 'cctv_monitor':
        this.cctv ??= new CctvMonitor(this.cb, state, this.cctvPans);
        this.modalLayer.append(this.cctv.root);
        this.cctv.update(state, 0, performance.now() / 1000);
        this.cctv.root.querySelector<HTMLButtonElement>('.cctv-key[aria-pressed="true"]')?.focus({preventScroll:true});
        break;
      case 'breaker':
        this.renderBreakerModal(state);
        break;
      case 'tape_deck':
        this.renderTapeDeckModal(state);
        break;
      case 'dorm_locker':
      case 'archive_cabinet':
        this.renderKeypadModal(state, this.activeOverlay);
        break;
      case 'bulkhead_control':
        this.renderBulkheadModal(state);
        break;
      case 'gate_cabinet':
        if (state.expansion?.act5) renderGateCabinetPanel(this.modalLayer, {
          state: state.expansion.act5, onUnlock: this.cb.onUnlockGateCabinet, onClose: this.cb.onCloseOverlay,
        });
        break;
      case 'feature_phone': {
        const act5 = state.expansion?.act5;
        if (!act5) break;
        const { mode, source } = this.phoneView;
        const common = { state: act5, onKey: this.cb.onPhoneKey, onClose: this.cb.onCloseOverlay };
        renderFeaturePhonePanel(this.modalLayer, mode === 'incoming_gu' ? {
          ...common, mode, ringing: act5.activeDialogueId === 'ACT5_GU_CALL' && !act5.evidence.includes('CLUE-GU-CALL'),
          onAnswer: this.cb.onAnswerGu, onHangUp: () => this.cb.onChooseDialogue('hang_up'), onChoice: this.cb.onChooseDialogue,
        } : mode === 'dial_110' ? { ...common, mode, source, onDial110: this.cb.onDial110 } : { ...common, mode });
        break;
      }
      case 'case_board':
        this.renderCaseBoardModal(state);
        break;
      case 'ending':
        this.renderEndingScreen(state);
        break;
    }

    const restore = this.caseScroll.get(nextKey) ?? (sameView ? scroll : undefined);
    if (restore) {
      const nextBody = this.modalLayer.querySelector<HTMLElement>('.modal-body');
      if (nextBody) nextBody.scrollTop = restore.body;
      const nextPanes = this.modalLayer.querySelectorAll<HTMLElement>('.case-pane');
      restore.panes.forEach((top, i) => {
        if (nextPanes[i] && top > 0) nextPanes[i].scrollTop = top;
      });
    }
  }

  private archiveButton(): HTMLButtonElement {
    const count = loadCaseArchive().unlockedEndings.length;
    const button = el('button', 'btn js-archive-gallery', `案卷归档 (${count} / ${ALL_ENDINGS_CATALOG.length})`);
    button.type = 'button';
    button.addEventListener('click', () => this.cb.onOpenArchiveGallery());
    return button;
  }

  get confirmPending(): boolean {
    return this.overwriteAction !== null;
  }

  /** One shared overwrite warning for the title and the pause menu. Esc or 取消 keeps the current screen. */
  requestOverwriteConfirm(summary: string, action: () => void, trigger?: HTMLElement): void {
    this.cancelOverwriteConfirm(false);
    const backdrop = el('div', 'modal-backdrop overwrite-backdrop');
    const shell = el('section', 'modal-shell is-narrow overwrite-dialog');
    shell.setAttribute('role', 'alertdialog');
    shell.setAttribute('aria-modal', 'true');
    shell.setAttribute('aria-labelledby', 'sub07-overwrite-title');
    shell.setAttribute('aria-describedby', 'sub07-overwrite-note');
    const header = el('div', 'modal-header');
    const tg = el('div', 'modal-title-group');
    const title = el('h2', 'modal-title', '覆盖存档确认');
    title.id = 'sub07-overwrite-title';
    tg.append(el('span', 'modal-kicker', 'CAM-04 // SAVE OVERWRITE'), title);
    header.append(tg);
    const body = el('div', 'modal-body');
    const note = el('p', 'overwrite-summary', summary);
    note.id = 'sub07-overwrite-note';
    body.append(note);
    const footer = el('footer', 'pause-actions');
    const confirmBtn = el('button', 'btn btn-danger', '确认覆盖并重开');
    confirmBtn.type = 'button';
    const cancelBtn = el('button', 'btn', '取消 (Esc)');
    cancelBtn.type = 'button';
    confirmBtn.addEventListener('click', () => {
      const run = this.overwriteAction;
      this.cancelOverwriteConfirm(false);
      run?.();
    });
    cancelBtn.addEventListener('click', () => this.cancelOverwriteConfirm());
    this.overwriteAction = action;
    this.overwriteButtons = [cancelBtn, confirmBtn];
    this.overwriteFocusIndex = 0;
    this.overwriteReturnFocus = trigger
      ?? ('activeElement' in document ? (document.activeElement as HTMLElement | null) : null);
    footer.append(confirmBtn, cancelBtn);
    shell.append(header, body, footer);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);
    cancelBtn.focus?.({ preventScroll: true });
  }

  /** Removes the pending warning. Returns true when a dialog was open, so Esc can stay on the current screen. */
  cancelOverwriteConfirm(restoreFocus = true): boolean {
    const action = this.overwriteAction;
    if (!action) return false;
    this.overwriteAction = null;
    this.overwriteButtons = null;
    const trigger = this.overwriteReturnFocus;
    this.overwriteReturnFocus = null;
    this.modalLayer.querySelectorAll('.overwrite-backdrop').forEach(node => node.remove());
    // R4b: cancelling hands focus back to the control that opened the warning.
    if (restoreFocus) trigger?.focus?.({ preventScroll: true });
    return true;
  }

  /** R4a: Tab/Shift+Tab cycle between the two warning buttons instead of escaping to the page. */
  moveOverwriteFocus(backwards: boolean): void {
    const buttons = this.overwriteButtons;
    if (!buttons) return;
    const active = 'activeElement' in document ? (document.activeElement as HTMLElement | null) : null;
    let index = active ? buttons.indexOf(active as HTMLButtonElement) : -1;
    if (index < 0) index = Math.min(this.overwriteFocusIndex, buttons.length - 1);
    index = (index + (backwards ? -1 : 1) + buttons.length) % buttons.length;
    this.overwriteFocusIndex = index;
    buttons[index].focus?.({ preventScroll: true });
  }

  /** Ask before a stored investigation is replaced. First-time runs with no slot start in one click. */
  private beginNewShift(summary: string, action: () => void, trigger: HTMLElement): void {
    // The shift entries stay inert until the world has finished building behind the loading title.
    if (!this.startupReady) return;
    // R2a: decide from the slot readable right now, not from the one seen when this screen painted.
    const hasSave = this.cb.hasSaveNow?.() ?? this.hasSave;
    if (!hasSave) {
      action();
      return;
    }
    this.requestOverwriteConfirm(summary, action, trigger);
  }

  private renderTitleScreen(): void {
    const screen = el('div', 'title-screen');
    const left = el('div', 'title-left');
    left.append(
      el('div', 'title-stamp', '● CAM-04 // 2004-11-14 23:02 // 地下二层封存站'),
      el('h1', 'title-main', '七号封存站：夜班清场'),
      el('div', 'title-sub', 'SUB-07 · NIGHT CLEARANCE'),
      el(
        'p',
        'title-premise',
        '一万五千元现金急单：夜班下井清点资产、关停老旧机组、天亮前交钥匙。没有手机信号，也没有人接班。当你跨进总控室的那一刻，唯一的出口气密闸在你身后砸死了——而头顶的广播喇叭里，传来了活人的咳嗽声。',
      ),
    );
    const actions = el('div', 'title-actions');
    const startBtn = el('button', `btn${this.hasSave ? '' : ' btn-primary'}`, '开始夜班清场');
    startBtn.type = 'button';
    startBtn.disabled = !this.startupReady;
    startBtn.addEventListener('click', () =>
      this.beginNewShift('存档里还留着上一轮调查的进度。开始新的夜班会把它整个覆盖，该操作无法撤销。', () => this.cb.onStartNew(), startBtn));
    if (this.hasSave) {
      // A returning investigator should land on their own case first, not on a destructive restart.
      const contBtn = el('button', 'btn btn-primary', '继续上次调查');
      contBtn.type = 'button';
      contBtn.disabled = !this.startupReady;
      contBtn.addEventListener('click', () => {
        if (!this.startupReady) return;
        this.cb.onContinue();
      });
      actions.append(contBtn, startBtn);
    } else {
      actions.append(startBtn);
    }
    actions.append(this.archiveButton());
    if (!this.startupReady) {
      const loading = el('div', 'title-loading', '正在准备封存站场景…');
      loading.setAttribute('role', 'status');
      left.append(loading);
    }
    left.append(actions);

    const right = el('aside', 'title-right');
    right.append(el('div', 'title-controls-head', '记录仪与现场操作'));
    const grid = el('div', 'title-controls-grid');
    const items = [
      ['WASD', '移动（Shift 疾跑 / C 静音蹲伏）'],
      ['鼠标 / 拖拽', '转动视角（支持指针锁定或左键拖拽）'],
      ['F / U', '白光手电 / 365nm 紫外检漏灯'],
      ['E', '检视实物、躲入掩体、按住摇闸、', '操作设备'],
      ['空格', '在藏身处按住屏息，松开换气'],
      ['Tab', '打开卷宗并把焦点移入其中；再按 Tab / Shift+Tab', '在卷宗控件间移动'],
      ['P', '取出或收起自己的手机（取回后）'],
      ['1 - 5', '对讲机对话分支快速回应'],
      ['Esc', '合上卷宗或关闭面板；探索时打开暂停与音量设置'],
    ];
    for (const [k, v, finalAction] of items) {
      const detail = el('span', '', v);
      if (finalAction) detail.append(el('span', 'keep-phrase', finalAction));
      grid.append(el('kbd', '', k), detail);
    }
    right.append(grid, el('div', 'title-audio-tip', '建议佩戴耳机游玩。所有空间音效、管道敲击、呼吸与磁带均实时合成。'));

    screen.append(left, right);
    this.modalLayer.append(screen);
  }

  private renderInspectModal(state: GameState): void {
    if (!this.inspectTarget) return;
    const target=this.inspectTarget;
    const isWheel = target === 'wheel';
    const doc = Object.hasOwn(inspectDocs,target) ? inspectDocs[target as InspectDocumentId] : null;
    const tape = Object.hasOwn(DECK_TAPES,target) ? DECK_TAPES[target as DeckTapeId] : null;
    const item = Object.hasOwn(EXPANSION_ITEMS,target) ? EXPANSION_ITEMS[target as keyof typeof EXPANSION_ITEMS] : null;
    this.inspectBackRevealed = !!doc && (isExpansionInspectId(doc.id) ? state.viewedDocumentBacks.includes(doc.id) : isDocumentBackKnown(state, doc.id));
    const revealBack = () => {
      if (this.inspectBackRevealed || (!doc && target !== 'ITEM-PLAYER-PHONE')) return;
      this.inspectBackRevealed = true;
      if (doc) this.lastState = this.cb.onInspectBack(doc.id);
    };

    const backdrop = el('div', 'modal-backdrop');
    const shell = el('div', 'modal-shell');
    const header = el('div', 'modal-header');
    const titleGroup = el('div', 'modal-title-group');
    titleGroup.append(
      el('span', 'modal-kicker', isWheel || item ? 'KEY ITEM // 随身物品' : tape ? 'AUDIO TAPE // 磁带物证' : `EVIDENCE // ${target}`),
      el('h2', 'modal-title', doc?.title ?? tape?.label ?? item?.title ?? '地表气密主闸液压手轮'),
    );
    const closeBtn = el('button', 'btn btn-ghost', this.inspectReturnBoard ? '返回卷宗 (Esc)' : '收起物证 (Esc)');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      if (this.inspectReturnBoard) this.cb.onOpenCaseBoard();
      else this.cb.onCloseOverlay();
    });
    header.append(titleGroup, closeBtn);

    const body = el('div', 'modal-body');
    const grid = el('div', 'inspect-grid');

    const stageWrap = el('div', 'inspect-stage-wrap');
    const canvas = el('canvas', 'inspect-canvas');
    stageWrap.append(canvas);

    const bar = el('div', 'inspect-stage-bar');
    const leftBtns = el('div');
    leftBtns.style.display = 'flex';
    leftBtns.style.gap = '8px';
    const flipBtn = el('button', 'btn', '翻转背面');
    flipBtn.type = 'button';
    flipBtn.addEventListener('click', () => {
      const side = this.inspectViewer?.visibleSide === 'front' ? 'back' : 'front';
      this.inspectViewer?.flip(side);
      if (side === 'back' && !isExpansionInspectId(target)) revealBack();
      this.updateInspectTranscript(this.lastState ?? state);
    });
    leftBtns.append(flipBtn);
    if (hasInspectInk(target)) {
      const uvBtn = el('button', `btn btn-uv js-uv-btn${this.inspectUvOn ? ' is-on' : ''}`,
        this.inspectUvOn ? '紫外灯 365nm：已开启 (U)' : '切换 365nm 紫外灯 (U)');
      uvBtn.type = 'button';
      uvBtn.setAttribute('aria-pressed', String(this.inspectUvOn));
      uvBtn.addEventListener('click', () => this.toggleInspectUv());
      leftBtns.append(uvBtn);
    }
    bar.append(leftBtns, el('span', 'hud-meta', '拖动 360° 旋转 · 滚轮缩放'));
    stageWrap.append(bar);

    const transcript = el('div', 'inspect-transcript js-inspect-transcript');
    grid.append(stageWrap, transcript);
    body.append(grid);
    shell.append(header, body);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);

    this.updateInspectTranscript(state);

    this.inspectViewer = new InspectViewer(canvas, side => {
      if (doc) this.lastState = this.cb.onInspectUvReveal(doc.id, side);
      this.updateInspectTranscript(this.lastState ?? state);
    });
    this.inspectViewer.onSideViewed = side => {
      flipBtn.textContent = side === 'front' ? '翻转背面' : '翻回正面';
      if (side === 'back') revealBack();
      this.updateInspectTranscript(this.lastState ?? state);
    };
    if (isWheel || isExpansionInspectId(target)) this.inspectViewer.setItem(target);
    else if (target==='TAPE-2001' || target==='TAPE-WANG') this.inspectViewer.setItem(TAPES[target]);
    else this.inspectViewer.setItem(DOCUMENTS[target]);
    this.inspectViewer.setUvMode(this.inspectUvOn);
    this.inspectViewer.start();
  }

  private updateInspectTranscript(state: GameState): void {
    const host = this.modalLayer.querySelector('.js-inspect-transcript');
    if (!host || !this.inspectTarget) return;
    const wasRedacted = !!host.querySelector('.back-redacted');
    host.innerHTML = '';
    const redaction = () => el('p', 'back-redacted', '尚未翻看背面。点击「翻转背面」或拖动模型细查。');

    if (this.inspectTarget === 'wheel') {
      const sec = el('div', 'doc-section');
      sec.append(
        el('div', 'doc-section-label', '机械部件说明'),
        el('p', '', '沉重的铸铁辐条液压手轮，边缘磨得发亮，轴套内还沾着新鲜机油。'),
        el('p', '', '将其安装回东头地表气密主闸 EXIT-00 的空轴上，并在配电井接通【第四路 · 地表主闸】电源即可手动启闸。'),
      );
      host.append(sec);
      return;
    }

    if (this.inspectTarget in EXPANSION_ITEMS) {
      const item=EXPANSION_ITEMS[this.inspectTarget as keyof typeof EXPANSION_ITEMS];
      const sec=el('div','doc-section');
      const phone = this.inspectTarget === 'ITEM-PLAYER-PHONE';
      sec.append(el('div','doc-section-label',item.title),el('p','',phone ? '卡和电池都裹在手绢里。装好后，窗沿上勉强有一格。' : item.detail));
      host.append(sec);
      if (phone) {
        const back = el('div', 'doc-section');
        const inscription = el('p', '', '磨花的后盖贴着白胶布，上面写着“许明 / 灰夹克”。');
        inscription.hidden = !this.inspectBackRevealed;
        back.append(el('div', 'doc-section-label', inscription.hidden ? '背面细节' : '电池后盖'), inscription);
        if (inscription.hidden) back.append(redaction());
        else if (wasRedacted) back.classList.add('back-newly-read');
        const signal = el('div', 'doc-section');
        signal.append(el('div', 'doc-section-label', '信号与拨号'), el('p', '', '亭里信号断续。带到西北松脊的界桩旁，可以拨通 110。'),
          el('p', '', '收起物证后，按 [P] 取出手机。'));
        host.append(back, signal);
      }
      return;
    }
    if (this.inspectTarget in DECK_TAPES) {
      const tape = DECK_TAPES[this.inspectTarget as DeckTapeId];
      const decoded = decodedTape(state,tape.id);
      const sec = el('div', 'doc-section');
      sec.append(
        el('div', 'doc-section-label', '磁带标注'),
        el('p', '', tape.normalTranscript),
        el('p', '', `听辨提示：${tape.hintText}`),
      );
      host.append(sec);
      if (decoded) {
        const dec = el('div', 'doc-section is-uv');
        dec.append(el('div', 'doc-section-label', '已还原的录音原话'), el('p', '', tape.decodedTranscript));
        host.append(dec);
      }
      return;
    }

    const doc = inspectDocs[this.inspectTarget as InspectDocumentId];
    const frontSec = el('div', 'doc-section');
    frontSec.append(el('div', 'doc-section-label', `正面记录 · ${doc.subtitle}`));
    for (const line of doc.frontText) frontSec.append(el('p', '', line));
    host.append(frontSec);

    if (doc.backText.length) {
      const back = el('div', 'doc-section');
      back.append(el('div', 'doc-section-label', '背面细节'));
      if (this.inspectBackRevealed) {
        if (wasRedacted) back.classList.add('back-newly-read');
        for (const line of doc.backText) back.append(el('p', '', line));
      } else back.append(redaction());
      host.append(back);
    }

    const hasUv = Boolean(doc.uvFrontText?.length || doc.uvBackText?.length);
    if (hasUv) {
      const side = this.inspectViewer?.visibleSide ?? 'front';
      const visibleInk = side === 'front' ? doc.uvFrontText : doc.uvBackText;
      const recorded = isExpansionInspectId(doc.id) ? doc.id==='DOC-LOFT-LOG' && state.expansion?.loft?.logReadUnderUv
        : state.uvScannedDocuments.includes(doc.id);
      const exposed = (face: ArtifactSide) => recorded || this.inspectViewer?.hasUvExposure(face);
      const uvSec = el('div', `doc-section${this.inspectUvOn ? ' is-uv' : ''}`);
      uvSec.append(el('div', 'doc-section-label', '紫外显影区 · 365nm ' + (this.inspectUvOn ? '已开启' : '已关闭')));
      if (this.inspectUvOn && !visibleInk?.length) {
        uvSec.append(el('p', '', side === 'front' ? '请翻至背面照射紫外灯。' : '请翻至正面照射紫外灯。'));
      } else if (this.inspectUvOn) {
        const lines = exposed(side) ? visibleInk! : ['正在照射。将灯斑对准字迹。'];
        for (const line of lines) uvSec.append(el('p', '', line));
      } else {
        const notes = [...(exposed('front') ? doc.uvFrontText ?? [] : []), ...(exposed('back') ? doc.uvBackText ?? [] : [])];
        if (notes.length) uvSec.append(el('p', '', '显影记录'), ...notes.map(line => el('p', '', line)));
        else uvSec.append(el('p', '', '开启紫外灯，检查物证两面。'));
      }
      host.append(uvSec);
    }

    if (doc.horrorNote) {
      host.append(el('div', 'doc-horror-note', doc.horrorNote));
    }
  }

  private renderBreakerModal(state: GameState): void {
    const backdrop = el('div', 'modal-backdrop');
    const shell = el('div', 'modal-shell is-medium');
    const header = el('div', 'modal-header');
    const tg = el('div', 'modal-title-group');
    tg.append(el('span', 'modal-kicker', 'PWR-03 // 老柴油机四区分路配电柜'), el('h2', 'modal-title', '站内区域供电分配'));
    const close = el('button', 'btn btn-ghost', '关闭 (Esc)');
    close.type = 'button';
    close.addEventListener('click', () => this.cb.onCloseOverlay());
    header.append(tg, close);

    const body = el('div', 'modal-body');
    const activeCount = getActiveZoneCount(state.zones);
    const overloaded = isPowerOverloaded(state.zones);

    const loadBar = el('div', 'breaker-load-bar');
    const loadInfo = el('div');
    const loadText = state.horror.blackoutActive
      ? '全站主断路器已被北阁强制拉断，无法操作。'
      : overloaded
        ? `过载计时在配电柜内暂停。离开面板后继续计时，累计 ${OVERLOAD_TRIP_SEC} 秒就会跳闸（剩余 ${Math.ceil(OVERLOAD_TRIP_SEC - state.horror.overloadTimerSec)} 秒）。`
        : activeCount === 0
          ? '机组空转待机，各区分路均已断开。'
          : activeCount === 1
            ? '机组运行平稳，电压表指针处于绿区。'
            : '机组负荷偏重，缸体震动明显，已接近承载上限。';
    loadInfo.append(
      el('div', '', loadText),
      el('div', 'hud-meta', '四路按区供电。老柴油机气缸磨损严重，入冬带不动大负荷。'),
    );
    const pips = el('div', 'breaker-pips');
    for (let i = 0; i < 4; i++) {
      const cls = i < activeCount ? (overloaded ? 'breaker-pip is-over' : 'breaker-pip is-safe') : 'breaker-pip';
      pips.append(el('div', cls));
    }
    loadBar.append(loadInfo, pips);

    const grid = el('div', 'breaker-grid');
    for (const zone of POWER_ZONE_LIST) {
      const on = state.zones[zone.id] && !state.horror.blackoutActive;
      const card = el('button', `breaker-card${on ? ' is-on' : ''}`);
      card.type = 'button';
      card.disabled = state.horror.blackoutActive;
      const top = el('div', 'breaker-card-top');
      top.append(el('span', 'breaker-code', `第${zone.code}路`), el('span', 'breaker-switch', on ? '已合闸 ON' : '已断开 OFF'));
      card.append(top, el('div', 'breaker-name', zone.name), el('div', 'breaker-desc', zone.description));
      card.addEventListener('click', () => this.cb.onToggleZone(zone.id));
      grid.append(card);
    }

    body.append(loadBar, grid);
    shell.append(header, body);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);
  }

  private renderTapeDeckModal(state: GameState): void {
    const powered = isZonePowered(state, 'ZONE_DORM_ARC');
    const backdrop = el('div', 'modal-backdrop');
    const shell = el('div', 'modal-shell is-medium');
    const header = el('div', 'modal-header');
    const tg = el('div', 'modal-title-group');
    tg.append(el('span', 'modal-kicker', 'ARC-05 // 双速磁带放音分析机'), el('h2', 'modal-title', '站内磁带听辨台'));
    const close = el('button', 'btn btn-ghost', '关闭 (Esc)');
    close.type = 'button';
    close.addEventListener('click', () => this.cb.onCloseOverlay());
    header.append(tg, close);

    const body = el('div', 'modal-body');
    if (!powered) {
      body.append(
        el('div', 'doc-horror-note', '磁带机指示灯全暗。请先前往 PWR-03 旧泵房配电柜，合上【第二路 · 宿舍与档案室】电源。'),
      );
      shell.append(header, body);
      backdrop.append(shell);
      this.modalLayer.append(backdrop);
      return;
    }

    const grid = el('div', 'tape-deck-grid');
    const list = el('div', 'tape-slot-list');
    const allTapes: DeckTapeId[] = ['TAPE-WANG', 'TAPE-2001', 'TAPE-ZHAO'];
    for (const id of allTapes) {
      const owned = ownsTape(state,id);
      const decoded = decodedTape(state,id);
      const spec = DECK_TAPES[id];
      const slot = el(
        'button',
        `tape-slot${this.selectedTape === id ? ' is-selected' : ''}${!owned ? ' is-empty' : ''}`,
      );
      slot.type = 'button';
      slot.disabled = !owned;
      slot.append(
        el('div', 'breaker-code', owned ? (decoded ? '已还原原声' : '已拾取 · 待听辨') : '空带槽 · 未找到'),
        el('div', '', owned ? id==='TAPE-ZHAO'?'09.11 赵 · '+spec.label:spec.label : '尚未找到该磁带'),
      );
      slot.addEventListener('click', () => {
        if (this.tapePlaying) {
          this.tapePlaying = false;
          this.cb.onStopTape();
        }
        this.selectedTape = id;
        this.tapeMode = { speed: 'normal', reverse: false };
        this.renderModal(state);
      });
      list.append(slot);
    }

    const deck = el('div');
    this.tapeWaveCanvas = el('canvas', 'tape-wave-canvas');
    this.tapeWaveCanvas.width = 520;
    this.tapeWaveCanvas.height = 112;
    deck.append(this.tapeWaveCanvas);

    const spec = this.selectedTape ? DECK_TAPES[this.selectedTape] : null;
    const controls = el('div', 'tape-controls');

    const playBtn = el('button', `btn ${this.tapePlaying ? 'btn-danger' : 'btn-primary'}`, this.tapePlaying ? '停止放音' : '开始放音');
    playBtn.type = 'button';
    playBtn.disabled = !spec;
    playBtn.addEventListener('click', () => {
      if (!spec) return;
      if (this.tapePlaying) {
        this.tapePlaying = false;
        this.cb.onStopTape();
      } else {
        this.tapePlaying = true;
        this.cb.onStartTape(spec.id, this.tapeMode);
      }
      this.renderModal(this.lastState ?? state);
    });

    const slowBtn = el(
      'button',
      `btn${this.tapeMode.speed === 'slow' ? ' btn-primary' : ''}`,
      this.tapeMode.speed === 'slow' ? '0.5x 慢放：开' : '0.5x 慢放：关',
    );
    slowBtn.type = 'button';
    slowBtn.disabled = !spec;
    slowBtn.addEventListener('click', () => {
      if (!spec) return;
      this.tapeMode = { ...this.tapeMode, speed: this.tapeMode.speed === 'slow' ? 'normal' : 'slow' };
      if (this.tapePlaying) this.cb.onUpdateTapeMode(spec.id, this.tapeMode);
      this.renderModal(this.lastState ?? state);
    });

    const revBtn = el(
      'button',
      `btn${this.tapeMode.reverse ? ' btn-primary' : ''}`,
      this.tapeMode.reverse ? '倒放：开' : '倒放：关',
    );
    revBtn.type = 'button';
    revBtn.disabled = !spec;
    revBtn.addEventListener('click', () => {
      if (!spec) return;
      this.tapeMode = { ...this.tapeMode, reverse: !this.tapeMode.reverse };
      if (this.tapePlaying) this.cb.onUpdateTapeMode(spec.id, this.tapeMode);
      this.renderModal(this.lastState ?? state);
    });

    controls.append(playBtn, slowBtn, revBtn);
    deck.append(controls);

    const matched = spec && spec.requiredMode.speed === this.tapeMode.speed && spec.requiredMode.reverse === this.tapeMode.reverse;
    const decodedAlready = Boolean(spec && decodedTape(state,spec.id));
    const showDecoded = Boolean(spec && ((this.tapePlaying && matched) || decodedAlready));

    const box = el('div', `tape-transcript-box${showDecoded ? ' is-decoded' : ''}`);
    if (!spec) {
      box.textContent = '先找到录音带，再放入卡座听辨。';
    } else if (showDecoded) {
      box.append(
        el('div', 'doc-section-label', '人声已清晰还原'),
        el('p', '', spec.decodedTranscript),
      );
    } else {
      box.append(
        el('div', 'doc-section-label', this.tapePlaying ? '当前听辨记录（杂音/语速异常）' : '带盒注记'),
        el('p', '', spec.normalTranscript),
        el('p', 'hud-meta', `提示：${spec.hintText}`),
      );
    }
    deck.append(box);

    grid.append(list, deck);
    body.append(grid);
    shell.append(header, body);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);
    this.drawTapeWave();
  }

  private drawTapeWave(): void {
    const c = this.tapeWaveCanvas;
    if (!c) return;
    const g = c.getContext('2d');
    if (!g) return;
    const w = c.width;
    const h = c.height;
    g.fillStyle = '#060908';
    g.fillRect(0, 0, w, h);

    g.strokeStyle = 'rgba(255,255,255,0.06)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, h / 2);
    g.lineTo(w, h / 2);
    g.stroke();

    this.cb.getTapeWave(this.tapeWaveBuf);
    g.strokeStyle = this.tapePlaying ? '#d88f3b' : '#4a5550';
    g.lineWidth = 1.6;
    g.beginPath();
    for (let i = 0; i < this.tapeWaveBuf.length; i++) {
      const x = (i / (this.tapeWaveBuf.length - 1)) * w;
      const v = (this.tapeWaveBuf[i] - 128) / 128;
      const y = h / 2 + v * (h * 0.42);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }

  private renderKeypadModal(state: GameState, kind: 'dorm_locker' | 'archive_cabinet'): void {
    const isDorm = kind === 'dorm_locker';
    const hasKey = !isDorm && state.keyItems.includes('ITEM-ARC-KEY');
    const backdrop = el('div', 'modal-backdrop');
    const shell = el('div', 'modal-shell is-narrow');
    const header = el('div', 'modal-header');
    const tg = el('div', 'modal-title-group');
    tg.append(
      el('span', 'modal-kicker', isDorm ? 'DOR-04 // 四位机械拨轮锁' : 'ARC-05 // 档案物证铁柜'),
      el('h2', 'modal-title', isDorm ? '周海的个人铁皮衣柜' : '监控物证铁柜'),
    );
    const close = el('button', 'btn btn-ghost', '离开 (Esc)');
    close.type = 'button';
    close.addEventListener('click', () => this.cb.onCloseOverlay());
    header.append(tg, close);

    const body = el('div', 'modal-body');
    if (hasKey) {
      const keyBtn = el('button', 'btn btn-primary', '直接用衣柜里拿到的「档案室物证柜钥匙」开锁');
      keyBtn.type = 'button';
      keyBtn.style.width = '100%';
      keyBtn.style.marginBottom = '14px';
      keyBtn.addEventListener('click', () => {
        if (this.cb.onUnlockArchiveCabinet()) this.cb.onCloseOverlay();
      });
      body.append(keyBtn);
    }

    const hint = el(
      'p',
      'hud-meta',
      isDorm
        ? '四位机械拨轮挂锁。宿舍医务角或留班记录里或许留着后勤换锁的便签。'
        : hasKey
          ? '可点击上方按钮用钥匙直接开锁，或在下方输入正确的四位机械密码。'
          : '铁皮物证柜，支持钥匙直开或四位机械密码。',
    );
    hint.style.marginTop = '0';

    const disp = el('div', 'keypad-display', this.keypadCode.padEnd(4, '·'));
    const grid = el('div', 'keypad-grid');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '清除', '0', '开锁'];
    for (const k of keys) {
      const btn = el('button', 'keypad-btn', k);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        if (k === '清除') {
          this.keypadCode = '';
          this.renderModal(this.lastState ?? state);
        } else if (k === '开锁') {
          const ok = isDorm
            ? this.cb.onUnlockDormLocker(this.keypadCode)
            : this.cb.onUnlockArchiveCabinet(this.keypadCode);
          if (ok) this.cb.onCloseOverlay();
          else {
            this.keypadCode = '';
            this.renderModal(this.lastState ?? state);
          }
        } else if (this.keypadCode.length < 4) {
          this.keypadCode += k;
          this.renderModal(this.lastState ?? state);
        }
      });
      grid.append(btn);
    }

    body.append(hint, disp, grid);
    shell.append(header, body);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);
  }

  private renderBulkheadModal(state: GameState): void {
    const backdrop = el('div', 'modal-backdrop');
    const shell = el('div', 'modal-shell is-medium');
    const header = el('div', 'modal-header');
    const tg = el('div', 'modal-title-group');
    tg.append(el('span', 'modal-kicker', 'DUCT-07 // 不可逆防爆隔断总阀'), el('h2', 'modal-title', '双侧防爆隔断抉择'));
    const close = el('button', 'btn btn-ghost', '离开 (Esc)');
    close.type = 'button';
    close.addEventListener('click', () => this.cb.onCloseOverlay());
    header.append(tg, close);

    const body = el('div', 'modal-body');
    if (state.act < 4) {
      body.append(
        el(
          'div',
          'doc-horror-note',
          '防爆总阀仍在机械锁止状态。你需要先弄清两人的真实身份、撑过断电危机进入第四幕，才能最终落闸。',
        ),
      );
      shell.append(header, body);
      backdrop.append(shell);
      this.modalLayer.append(backdrop);
      return;
    }

    const already = state.bulkheadChoice !== 'none';
    const allowBoth = canSealBoth(state);
    body.append(
      el(
        'p',
        'hud-meta',
        already
          ? '隔断总阀已不可逆落下。请确保安装好液压手轮并给【第四路 · 地表主闸】通电，然后前往 EXIT-00 撤离。'
          : '两道防爆铁闸一旦合死，在里面的人就再也出不来。根据你亲眼看到的证物做出抉择：',
      ),
    );

    const grid = el('div', 'bulkhead-grid');

    const optShen = el('div', `bulkhead-card${state.bulkheadChoice === 'SEAL_SHEN' ? ' is-chosen' : ''}`);
    optShen.append(
      el('div', 'breaker-code', '选择 A · 顺从北阁广播'),
      el('div', 'breaker-name', '永久封死东南暗道（锁死沈岚）'),
      el('div', 'breaker-desc', '照喇叭里那个自称“周海”的男人说的做，把暗道里的沈岚彻底封死在里面，换取他替你放开主闸。'),
    );
    const btnShen = el('button', 'btn btn-danger', state.bulkheadChoice === 'SEAL_SHEN' ? '已落下东南闸' : '拉下东南闸');
    btnShen.type = 'button';
    btnShen.disabled = already;
    btnShen.addEventListener('click', () => {
      this.cb.onChooseBulkhead('SEAL_SHEN');
      this.cb.onCloseOverlay();
    });
    optShen.append(btnShen);

    const optChen = el('div', `bulkhead-card${state.bulkheadChoice === 'SEAL_CHEN' ? ' is-chosen' : ''}`);
    optChen.append(
      el('div', 'breaker-code', '选择 B · 信任暗道沈岚'),
      el('div', 'breaker-name', '永久封死北侧夹层（锁死陈默）'),
      el('div', 'breaker-desc', '把冒充周海的真凶陈默彻底封死在北阁里，放暗道里的沈岚出来接应你打开地表气密主闸。'),
    );
    const btnChen = el('button', 'btn btn-primary', state.bulkheadChoice === 'SEAL_CHEN' ? '已落下北阁闸' : '拉下北阁闸');
    btnChen.type = 'button';
    btnChen.disabled = already;
    btnChen.addEventListener('click', () => {
      this.cb.onChooseBulkhead('SEAL_CHEN');
      this.cb.onCloseOverlay();
    });
    optChen.append(btnChen);

    const optBoth = el('div', `bulkhead-card is-secret${state.bulkheadChoice === 'SEAL_BOTH' ? ' is-chosen' : ''}`);
    optBoth.append(
      el('div', 'breaker-code', '选择 C · 隐藏终极路线'),
      el('div', 'breaker-name', '双侧同时反锁（两人都别出来）'),
      el(
        'div',
        'breaker-desc',
        allowBoth
          ? ['陈默的话已经露了破绽。',
            state.discoveredEvidence.includes('CLUE-PHOTO-REFLECTION') ? '相片倒影里，是沈岚在给04号扣皮带。' : '',
            state.discoveredDocuments.includes('DOC-LEDGER') ? '总账记着她领过的十四个月封口费。' : '',
            state.expansion?.act5?.evidence.includes('DOC-GU-STUB') ? '派工底联上还有顾承安的签名。' : '',
            '拉下双闸，把手里的物证带出井口。'].join('')
          : '【需掌握双方罪证才可决断】你还缺能同时钉死陈默与沈岚两人的关键实证（留意档案柜里的拍立得背面与暗道松板后的总账）。',
      ),
    );
    const btnBoth = el(
      'button',
      'btn btn-danger',
      state.bulkheadChoice === 'SEAL_BOTH' ? '已双侧封死' : allowBoth ? '同时拉下双侧总闸' : '证据不足',
    );
    btnBoth.type = 'button';
    btnBoth.disabled = already || !allowBoth;
    btnBoth.addEventListener('click', () => {
      this.cb.onChooseBulkhead('SEAL_BOTH');
      this.cb.onCloseOverlay();
    });
    optBoth.append(btnBoth);

    grid.append(optShen, optChen, optBoth);
    body.append(grid);
    shell.append(header, body);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);
  }

  private renderCaseBoardModal(state: GameState): void {
    const loft=state.expansion?.loft ?? untouchedLoft;
    const context=getCaseDiscoveries(state);
    const act5=state.expansion?.act5;
    const found=context.evidence;
    const ductKnown = this.ductVisited || state.currentRoom === 'DUCT-07' || state.zones.ZONE_ISO || state.act === 4
      || state.bulkheadChoice !== 'none' || state.secretStashOpened || state.seenDialogues.includes('ACT3_SHEN_HANDSET')
      || found.includes('CLUE-SCRATCH-STASH') || found.some(id => evidenceRoom(state, id) === 'DUCT-07');
    const roomLabel = (id: PlayableRoomId) => id === 'DUCT-07' && !ductKnown ? '???' : id;
    const rooms: PlayableRoomId[]=[...baseRooms];
    const expanded=!!act5?.active || loftFileOpen(state);
    if (expanded) rooms.push('LOFT-08');
    if (found.some(id => evidenceRoom(state,id) === 'SUR-08')) rooms.push('SUR-08');
    if (act5?.active || found.includes('DOC-GU-STUB')) rooms.push('GATE-09');
    const allCards=Object.values(CASE_CARDS).filter(c=>rooms.includes(evidenceRoom(state,c.id)));
    const total=allCards.length, solvedIds=context.solvedContradictions;
    const links: CaseLink[]=expanded ? allLinks : CONTRADICTIONS;
    const backdrop = el('div', 'modal-backdrop');
    const shell = el('div', this.caseTab === 'evidence' ? 'modal-shell case-evidence' : 'modal-shell');
    const header = el('div', 'modal-header');
    const tg = el('div', 'modal-title-group');
    tg.append(
      el('span', 'modal-kicker', `${ACT_META[act5?.active ? 5 : state.act].title} // 物证 ${found.length}/${total} · 戳穿谎言 ${solvedIds.length}/${links.length}`),
      el('h2', 'modal-title', '许明的随身案件卷宗'),
    );
    const close = el('button', 'btn btn-ghost', '合上卷宗 (Esc)');
    close.type = 'button';
    close.addEventListener('click', () => this.cb.onCloseOverlay());
    header.append(tg, close);

    const tabs = el('div', 'case-tabs');
    const t1 = el('button', `case-tab${this.caseTab === 'evidence' ? ' is-active' : ''}`, '物证与谎言拆穿台');
    t1.type = 'button';
    t1.addEventListener('click', () => {
      this.caseTab = 'evidence';
      this.renderModal(state);
    });
    const t2 = el('button', `case-tab${this.caseTab === 'dossier' ? ' is-active' : ''}`, '人物档案与携带物品');
    t2.type = 'button';
    t2.addEventListener('click', () => {
      this.caseTab = 'dossier';
      this.renderModal(state);
    });
    tabs.append(t1, t2);

    const body = el('div', 'modal-body');

    if (this.caseTab === 'dossier') {
      const itemsBar = el('div', 'doc-section');
      itemsBar.style.marginBottom = '14px';
      const invNames: string[] = [];
      if (state.keyItems.includes('ITEM-ARC-KEY')) invNames.push('档案室物证柜钥匙');
      if (state.keyItems.includes('ITEM-WHEEL-MAIN')) invNames.push('主液压手轮（隔离室）');
      if (state.keyItems.includes('ITEM-WHEEL-BACKUP')) invNames.push('备用液压手轮（王磊暗格）');
      if (state.wheelMountedOnExit) invNames.push('【手轮已安装至 EXIT-00】');
      for (const [id, item] of Object.entries(EXPANSION_ITEMS)) {
        if (found.includes(id as ExpansionEvidenceId)) invNames.push(item.title);
      }
      itemsBar.append(
        el('div', 'doc-section-label', '随身携带关键物品'),
        el('p', '', invNames.length ? invNames.join(' · ') : '目前仅有随身记录仪、双光手电（白光 / 365nm 紫外）与工具包。'),
      );

      const grid = el('div', 'dossier-grid');
      const profile = getTrustProfile(state);
      for (const char of CHARACTER_DOSSIERS) {
        const person = getDynamicCharacterDossier(state, char.id);
        const card = el('article', 'dossier-card');
        const head = el('div', 'dossier-head');
        head.append(el('h4', '', person.name), el('span', 'dossier-role', person.role));
        card.append(head, el('p', 'dossier-status', person.claimedStatus));
        const remark = char.id === 'CHEN' ? profile.chenRemark : char.id === 'SHEN' ? profile.shenRemark : null;
        if (person.knownTraits !== remark) card.append(el('p', 'evidence-card-desc', person.knownTraits));
        card.append(el('p', 'dossier-detail', person.portraitHint));
        if (remark) {
          const stance = el('aside', 'dossier-stance');
          stance.append(el('span', '', char.id === 'CHEN' ? profile.chenLabel : profile.shenLabel), el('p', '', remark));
          card.append(stance);
        }
        grid.append(card);
      }
      body.append(itemsBar, grid);
    } else {
      const truthStrip = el('div', 'truth-strip');
      for (const truth of CORE_TRUTHS) {
        const done = truth.isUnlocked(state);
        const pill = el('div', `truth-pill${done ? ' is-done' : ''}`);
        pill.append(
          el('div', 'truth-pill-title', done ? `✓ 已查明 · ${truth.title}` : LOCKED_TRUTH_TITLES[truth.id] ?? '待查疑点'),
          el('div', 'truth-pill-desc', done ? truth.summary : '未查明 · 待补证物与录音。'),
        );
        truthStrip.append(pill);
      }

      const cols = el('div', 'case-3col');

      const left = el('div', 'case-pane');
      left.append(el('div', 'case-pane-title', `已收集物证 (${found.length}/${total})`));

      // Room-by-room completion tracker for full-collection clarity (zero spoilers)
      const roomGrid = el('div', 'room-progress-grid');
      for (const rId of rooms) {
        const roomCards = allCards.filter(c => evidenceRoom(state,c.id) === rId);
        const foundCount = roomCards.filter((c) => found.includes(c.id)).length;
        const done = foundCount >= roomCards.length;
        const label = roomLabel(rId);
        const chip = el('span', `room-chip${done ? ' is-complete' : ' is-missing'}`, `${done ? '✓ ' : ''}${label} ${foundCount}/${roomCards.length}`);
        chip.title = `${label === '???' ? '未知区域' : ROOM_TITLES[rId]}：已收集 ${foundCount}/${roomCards.length} 条物证`;
        roomGrid.append(chip);
      }
      left.append(roomGrid);

      const usedInSolved = new Set<ExpansionEvidenceId>();
      for (const c of links) {
        if (!solvedIds.includes(c.id)) continue;
        usedInSolved.add(c.evidenceA);
        usedInSolved.add(c.evidenceB);
        if (c.alternateEvidenceB) usedInSolved.add(c.alternateEvidenceB);
      }

      if (found.length === 0) {
        left.append(el('p', 'hud-meta', '尚未收集物证。先环顾总控室桌面与走廊地面，按 E 检视可疑物品。'));
      }
      for (const id of found) {
        const entry = CASE_CARDS[id];
        if (!entry) continue;
        const isA = this.pickA === id;
        const isB = this.pickB === id;
        const card = el('div', `evidence-card${isA ? ' is-picked-a' : isB ? ' is-picked-b' : ''}`);
        const head = el('div', 'evidence-card-head');
        const tags = el('div');
        tags.style.display = 'flex';
        tags.style.gap = '4px';
        tags.style.flexShrink = '0';
        if (usedInSolved.has(id)) {
          tags.append(el('span', 'evidence-tag is-used', '已印证'));
        }
        tags.append(el('span', 'evidence-tag', `${evidenceRoom(state,id)} · ${entry.category}`));
        head.append(el('span', '', entry.title), tags);
        const detail = id === 'DOC-LOFT-LOG' && !loft.logReadUnderUv ? EXPANSION_DOCUMENTS[id].frontText[0] : entry.detail;
        card.append(head, el('div', 'evidence-card-desc', detail));

        const row = el('div');
        row.style.display = 'flex';
        row.style.gap = '6px';
        row.style.marginTop = '8px';

        const togglePick = () => {
          if (this.pickA === id) this.pickA = null;
          else if (this.pickB === id) this.pickB = null;
          else if (!this.pickA) this.pickA = id;
          else if (!this.pickB) this.pickB = id;
          else {
            this.pickA = this.pickB;
            this.pickB = id;
          }
          this.renderModal(this.lastState ?? state);
        };

        card.addEventListener('click', (e) => {
          if ((e.target as HTMLElement | null)?.closest('button')) return;
          togglePick();
        });

        const selBtn = el('button', 'btn btn-ghost', isA ? '已选入槽位 A' : isB ? '已选入槽位 B' : '选入比对');
        selBtn.type = 'button';
        selBtn.style.padding = '4px 9px';
        selBtn.style.fontSize = '11.5px';
        selBtn.addEventListener('click', togglePick);
        row.append(selBtn);

        if (id in DOCUMENTS || id in TAPES || isExpansionInspectId(id)) {
          const inspectBtn = el('button', 'btn btn-ghost', '3D 重看');
          inspectBtn.type = 'button';
          inspectBtn.style.padding = '4px 9px';
          inspectBtn.style.fontSize = '11.5px';
          inspectBtn.addEventListener('click', () => this.cb.onOpenInspect(id as InspectTarget, true));
          row.append(inspectBtn);
        }
        card.append(row);
        left.append(card);
      }

      const center = el('div', 'case-pane case-comparisons');
      const instructions = el('div', 'hud-meta', '成对证物会自动归档。选取两条线索可');
      instructions.append(el('span', 'keep-phrase', '手动核对。'));
      center.append(
        el('div', 'case-pane-title', `「戳穿谎言」核心破绽 (${solvedIds.length}/${links.length})`),
        instructions,
      );
      const linker = el('div', 'linker-box');
      const slotA = el('div', 'linker-slot');
      slotA.append(el('strong', '', '线索 A'), el('span', '', this.pickA ? CASE_CARDS[this.pickA].title : '点击任意物证卡片选入'));
      const slotB = el('div', 'linker-slot');
      slotB.append(el('strong', '', '线索 B'), el('span', '', this.pickB ? CASE_CARDS[this.pickB].title : '再选另一条矛盾物证'));
      linker.append(slotA, slotB);

      const linkActions = el('div');
      linkActions.style.display = 'flex';
      linkActions.style.gap = '8px';
      const compareBtn = el('button', 'btn btn-primary case-compare', '交叉比对，戳穿破绽');
      compareBtn.type = 'button';
      compareBtn.disabled = !(this.pickA && this.pickB && this.pickA !== this.pickB);
      compareBtn.addEventListener('click', () => {
        if (!this.pickA || !this.pickB) return;
        const res = this.cb.onLinkContradiction(this.pickA, this.pickB);
        if (res.matched) {
          this.pickA = null;
          this.pickB = null;
        }
        this.renderModal(this.lastState ?? state);
      });
      const clearBtn = el('button', 'btn btn-ghost', '清空');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', () => {
        this.pickA = null;
        this.pickB = null;
        this.renderModal(state);
      });
      linkActions.append(compareBtn, clearBtn);
      center.append(linker, linkActions);

      for (const [index, c] of links.entries()) {
        const solved = solvedIds.includes(c.id);
        const hasA = found.includes(c.evidenceA);
        const bCandidates: ExpansionEvidenceId[] = [c.evidenceB, ...(c.alternateEvidenceB ? [c.alternateEvidenceB] : [])];
        const ownedB = bCandidates.find((id) => found.includes(id));
        if (solved) {
          const box = el('div', 'contradiction-solved');
          const proofB = ownedB ?? c.evidenceB;
          box.append(
            el('h4', '', `✓ ${c.title}`),
            el('p', '', c.conclusion),
            el('div', 'contradiction-proof', `关联佐证：${CASE_CARDS[c.evidenceA].title} × ${CASE_CARDS[proofB].title}`),
          );
          center.append(box);
        } else {
          const box = el('div', 'contradiction-pending');
          const ownedCount = Number(hasA) + Number(Boolean(ownedB));
          const missingRooms = new Set<string>();
          if (!hasA) missingRooms.add(roomLabel(CASE_CARDS[c.evidenceA].roomId));
          if (!ownedB) {
            for (const bid of bCandidates) missingRooms.add(roomLabel(CASE_CARDS[bid].roomId));
          }
          const ownedTitle = hasA
            ? CASE_CARDS[c.evidenceA].title
            : ownedB
              ? CASE_CARDS[ownedB].title
              : null;
          box.append(el('h4', '', '待核验疑点 ' + String(index + 1).padStart(2, '0')));
          if (ownedCount === 2) {
            box.append(el('p', '', '两条关联物证均已收齐，点击左侧卡片选入槽位即可戳穿。'));
          } else {
            box.append(
              el(
                'p',
                '',
                ownedTitle
                  ? `已掌握 1/2 条线索：已持有「${ownedTitle}」，还缺另 1 条对照物证。`
                  : '线索 0/2 · 比对站内记录与实物。',
              ),
              el('div', 'contradiction-missing', `缺失线索所在区域：${[...missingRooms].join(' / ')}`),
            );
          }
          center.append(box);
        }
      }

      const right = el('div', 'case-pane');
      right.append(el('div', 'case-pane-title', '随身备忘录'));
      const notes = el('textarea', 'notes-area');
      notes.setAttribute('aria-label', '随身备忘录');
      notes.placeholder = '记下密码、怀疑对象或话里的漏洞…';
      notes.value = state.notes;
      notes.addEventListener('input', () => this.cb.onNotesChange(notes.value));
      right.append(notes);

      const hintToggle = el(
        'button',
        'btn btn-ghost',
        this.hintsExpanded ? '收起三级温和提示 ▲' : '卡关了？展开三级温和提示 ▼',
      );
      hintToggle.type = 'button';
      hintToggle.addEventListener('click', () => {
        this.hintsExpanded = !this.hintsExpanded;
        this.renderModal(state);
      });
      right.append(hintToggle);

      if (this.hintsExpanded) {
        const hints = act5?.active ? EXPANSION_HINTS.filter(hint => hint.act === 5) : HINT_TIERS;
        for (const h of hints) {
          const level = state.hintLevelsUnlocked[h.id] ?? 0;
          const card = el('div', 'hint-card');
          card.append(el('div', 'breaker-code', `第 ${h.act} 幕 · ${h.title}`));
          if (level >= 1) card.append(el('p', '', `提示一：${h.tier1}`));
          if (level >= 2) card.append(el('p', '', `提示二：${h.tier2}`));
          if (level >= 3) card.append(el('p', '', `提示三：${h.tier3}`));
          if (level < 3) {
            const unlockBtn = el('button', 'btn btn-ghost', `解锁第 ${level + 1} 级提示`);
            unlockBtn.type = 'button';
            unlockBtn.style.padding = '4px 10px';
            unlockBtn.style.fontSize = '11.5px';
            unlockBtn.addEventListener('click', () => {
              this.cb.onUnlockHint(h.id);
            });
            card.append(unlockBtn);
          }
          right.append(card);
        }
      }

      cols.append(left, center, right);
      body.append(truthStrip, cols);
    }

    shell.append(header, tabs, body);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);
  }

  private renderPauseModal(): void {
    const backdrop = el('div', 'modal-backdrop');
    const shell = el('section', 'modal-shell is-narrow');
    shell.setAttribute('role', 'dialog');
    shell.setAttribute('aria-modal', 'true');
    shell.setAttribute('aria-labelledby', 'sub07-pause-title');
    const header = el('div', 'modal-header');
    const tg = el('div', 'modal-title-group');
    const title = el('h2', 'modal-title', '调查已暂停');
    title.id = 'sub07-pause-title';
    tg.append(el('span', 'modal-kicker', 'CAM-04 // RECORDING PAUSED'), title);
    header.append(tg);

    const body = el('div', 'modal-body pause-settings');
    const updates: (() => void)[] = [];
    const change = (patch: Partial<UserSettings>) => {
      this.setSettings({ ...this.lastSettings, ...patch });
      this.cb.onSettingsChange(patch);
    };
    const slider = (key: keyof typeof SETTING_RANGES, label: string, format: (value: number) => string) => {
      const row = el('div', 'setting-row');
      const name = el('label', '', label);
      const input = el('input');
      input.type = 'range';
      input.id = name.htmlFor = 'sub07-' + key;
      const { min, max, step } = SETTING_RANGES[key];
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      const readout = el('output', 'setting-value');
      readout.setAttribute('for', input.id);
      readout.setAttribute('aria-hidden', 'true');
      updates.push(() => {
        const value = this.lastSettings[key];
        input.value = String(value);
        readout.textContent = format(value);
        input.setAttribute('aria-valuetext', readout.textContent);
        if (key === 'volume') row.classList.toggle('is-muted', this.lastSettings.muted);
      });
      input.addEventListener('input', () => change({ [key]: Number(input.value) }));
      row.append(name, input, readout);
      body.append(row);
      return input;
    };

    const toggle = (key: 'muted' | 'ttsEnabled' | 'reduceMotion' | 'largeSubtitles', label: string) => {
      const row = el('div', 'setting-row');
      const badge = el('button', 'btn setting-badge');
      badge.type = 'button';
      badge.setAttribute('aria-label', label);
      updates.push(() => {
        const enabled = key === 'muted' ? !this.lastSettings.muted : this.lastSettings[key];
        badge.setAttribute('aria-pressed', String(enabled));
        badge.textContent = key === 'muted' ? (enabled ? '声音已开' : '已静音') : (enabled ? '已开启' : '已关闭');
      });
      badge.addEventListener('click', () => change({ [key]: !this.lastSettings[key] }));
      row.append(el('span', '', label), badge);
      body.append(row);
    };

    const first = slider('sensitivity', '视角灵敏度', v => Math.round(100 * v / DEFAULT_USER_SETTINGS.sensitivity) + '%');
    slider('volume', '主音量', v => Math.round(100 * v) + '%');
    toggle('muted', '音频输出');
    toggle('ttsEnabled', '对讲机朗读');
    toggle('reduceMotion', '减弱镜头晃动');
    slider('brightness', '画面亮度', v => v.toFixed(2) + '×');
    toggle('largeSubtitles', '大号高对比字幕');
    {
      const row = el('div', 'setting-row');
      const badge = el('button', 'btn setting-badge');
      badge.type = 'button';
      badge.setAttribute('aria-label', '画质模式');
      const labels: Record<'low' | 'medium' | 'high', string> = { low: '流畅优先', medium: '均衡（推荐）', high: '高画质' };
      const order: ('low' | 'medium' | 'high')[] = ['low', 'medium', 'high'];
      updates.push(() => {
        badge.textContent = labels[this.graphicsQuality];
        badge.setAttribute('aria-pressed', String(this.graphicsQuality !== 'low'));
      });
      badge.addEventListener('click', () => {
        const next = order[(order.indexOf(this.graphicsQuality) + 1) % order.length];
        this.graphicsQuality = next;
        this.syncPauseControls?.();
        this.cb.onGraphicsQualityChange?.(next);
      });
      row.append(el('span', '', '画质模式'), badge);
      body.append(row);
    }
    this.syncPauseControls = () => updates.forEach(update => update());
    this.syncPauseControls();

    const footer = el('footer', 'pause-actions');
    const primary = el('div', 'pause-primary-actions');
    const action = (label: string, cls: string, press: () => void) => {
      const button = el('button', cls, label);
      button.type = 'button';
      button.addEventListener('click', press);
      return button;
    };
    const resume = action('继续调查', 'btn btn-primary', this.cb.onResume);
    primary.append(resume, action('立即存档', 'btn', this.cb.onSave), action('返回标题', 'btn', this.cb.onReturnTitle));
    const reset = action('重开本夜班', 'btn btn-danger', () =>
      this.requestOverwriteConfirm('重开后将从头开始，当前夜班的调查进度会被替换。', () => this.cb.onReset(), reset));
    footer.append(primary, reset);
    shell.append(header, body, footer);
    backdrop.append(shell);
    this.modalLayer.append(backdrop);
    shell.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      if (e.shiftKey && e.target === first) { e.preventDefault(); reset.focus(); }
      if (!e.shiftKey && e.target === reset) { e.preventDefault(); first.focus(); }
    });
    resume.focus?.({ preventScroll: true });
  }

  private renderEndingScreen(state: GameState): void {
    const act5 = state.expansion?.act5;
    const outdoor = act5?.active && act5.ending !== 'none' ? act5 : null;
    const ending = outdoor?.ending ?? state.ending;
    if (ending === 'none') return;
    const scene = outdoor ? getAct5EndingScene(outdoor) : getEndingSceneForState(state);
    if (!scene) return;
    const meta = ENDING_META[ending];
    const screen = el('div', 'ending-screen');
    if (ending === 'act5_full_reckoning' || ending === 'act5_dawn_witness') screen.classList.add('is-dawn');
    const card = el('div', `ending-card ${meta.tone}`);

    const left = el('div', 'ending-story');
    left.append(
      el('div', 'ending-kicker', meta.kicker),
      el('h1', 'ending-title', scene.title),
    );
    for (const line of scene.lines) {
      left.append(el('p', 'coda' in scene && line === scene.coda ? 'ending-coda' : '', line));
    }

    const right = el('div', 'ending-stats');
    const top = el('div');
    top.append(el('div', 'ending-kicker', meta.badge));
    const dl = el('dl');
    const choiceText =
      state.bulkheadChoice === 'SEAL_BOTH'
        ? '双侧永久反锁'
        : state.bulkheadChoice === 'SEAL_CHEN'
          ? '封死北阁（陈默）'
          : state.bulkheadChoice === 'SEAL_SHEN'
            ? '封死暗道（沈岚）'
            : '未落闸';
    const rows: [string, string][] = [
      ['夜班耗时', formatDuration(state.elapsedSec)],
      ['收集物证', outdoor ? `${outdoor.evidence.length} / ${fiveActCardCount}` : `${state.discoveredEvidence.length} / ${TOTAL_EVIDENCE}`],
      ['戳穿谎言', outdoor ? `${outdoor.solvedContradictions.length} / ${allLinks.length}` : `${state.solvedContradictions.length} / ${CONTRADICTIONS.length}`],
      ['最终隔断抉择', choiceText],
      [outdoor ? '井下负伤' : '负伤次数', `${state.horror.injuries} 次`],
      ['峰值惊悸度', `${Math.round(state.horror.peakDread)} / 100`],
    ];
    if (outdoor) {
      for (const [room, label] of [['LOFT-08', '夹层线索'], ['SUR-08', '院落线索'], ['GATE-09', '值班亭线索']] as const) {
        const cards = Object.values(CASE_CARDS).filter(card => evidenceRoom(state,card.id) === room);
        if (!cards.length) continue;
        rows.push([room + ' ' + label, cards.filter(card => outdoor.evidence.includes(card.id)).length+' / '+cards.length]);
      }
      rows.push(['院落遇袭', outdoor.vanPatrol.catches+' 次'],
        ['110 接警', outdoor.policeCall === 'gate_phone' ? '值班亭外线' : outdoor.policeCall ? '松脊手机' : '未拨通']);
    }
    for (const [k, v] of rows) dl.append(el('dt', '', k), el('dd', '', v));
    top.append(dl);

    const replayBtn = el('button', 'btn btn-primary', '重新开始夜班清场');
    replayBtn.type = 'button';
    replayBtn.addEventListener('click', () => this.cb.onStartNew());
    const actions = el('div', 'ending-actions');
    actions.append(replayBtn, this.archiveButton());
    right.append(top, actions);

    card.append(left, right);
    screen.append(card);
    this.modalLayer.append(screen);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      screen.animate([{opacity:0},{opacity:1}], {duration:480,easing:'ease-out'});
    }
  }

  private trimToasts(limit: number): void {
    while (this.toasts.length > limit) {
      const oldest = this.toasts.shift()!;
      window.clearTimeout(oldest.fadeTimer);
      window.clearTimeout(oldest.removeTimer);
      oldest.node.remove();
    }
  }

  dispose(): void {
    this.expansionHud.dispose();
    this.cleanupTransientModal();
    window.clearTimeout(this.actBannerTimer);
    this.clearRoomCallout();
    this.trimToasts(0);
    this.root.remove();
  }
}
