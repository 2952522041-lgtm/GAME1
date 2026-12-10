import type {
  ContradictionSpec, DialogueNode, DocumentSpec, EvidenceId, HintTier, RoomId, TapeSpec,
} from '../types';
import type { ShenStance } from '../systems/trustEffects';

export type ExpansionRoomId = 'LOFT-08' | 'SUR-08' | 'GATE-09';
export type ExpansionPoint = readonly [number, number, number];
export type LoftDocumentId = 'DOC-ZHAO-NOTES' | 'DOC-GU-DISPATCH' | 'DOC-LOFT-LOG';
export type LoftItemId = 'ITEM-GATE-KEY' | 'ITEM-BLUE-TICKET';
export type ExpansionDocumentId = LoftDocumentId | 'DOC-GU-STUB';
export type ExpansionEvidenceId = EvidenceId | ExpansionDocumentId | LoftItemId | 'ITEM-PLAYER-PHONE'
  | 'TAPE-ZHAO' | 'CLUE-ZHAO-VOICE' | 'CLUE-GATE-NUMBER' | keyof typeof ACT5_CALL_CLUES;
export const ACT5_CALL_CLUES = {
  'CLUE-GU-CALL': { id: 'CLUE-GU-CALL', roomId: 'GATE-09', category: '通话', title: '顾承安的来电',
    detail: '顾承安知道许明的名字。他要许明把胸前的记录仪交给门卫。' },
  'CLUE-110-CALLED': { id: 'CLUE-110-CALLED', roomId: 'GATE-09', category: '接警', title: '110 接警记录',
    detail: '接警员复述了七号站山口的位置，叫许明在网门里面等。' },
} as const;
export type Act5Ending = 'act5_full_reckoning' | 'act5_dawn_witness' | 'act5_hushed_disappearance';

export const ACT5_TITLE = '井口雨夜 · 山口值班亭';
export const EXPANSION_ROOMS = {
  'LOFT-08': { name: '北阁监控夹层', detail: '检修梯从桌脚上来。铁网把行军床隔在另一头，枕边搁着半包烟。' },
  'SUR-08': { name: '井口雨夜院落', detail: '水泥台阶尽头是碎石和烂泥。车灯扫过排水沟，一个没见过的司机披着雨衣，下车查网门上的锁。' },
  'GATE-09': { name: '山口铁皮值班亭', detail: '铁皮生了穿眼的锈。檐下黄灯跳了两下，百叶窗上的水把三格铁柜打湿了一角。' },
} as const;

export interface RoomBounds3D {
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
}

// Walk volumes use [min, max) on each axis. The shaft between the two ladder stops is a climb.
export const EXPANSION_ROOM_BOUNDS = {
  'LOFT-08': { minX: 5.1, maxX: 11.6, minY: 5.18, maxY: 7.58, minZ: -3.8, maxZ: 1.6 },
  'SUR-08': { minX: 19, maxX: 35, minY: 0, maxY: 9, minZ: -10, maxZ: 10 },
  'GATE-09': { minX: 35, maxX: 41, minY: 1.82, maxY: 5.1, minZ: -4.5, maxZ: 2.5 },
} as const satisfies Record<ExpansionRoomId, RoomBounds3D>;

export function getExpansionRoomAt([x, y, z]: ExpansionPoint): ExpansionRoomId | null {
  for (const id of ['LOFT-08', 'SUR-08', 'GATE-09'] as const) {
    const b = EXPANSION_ROOM_BOUNDS[id];
    if (x >= b.minX && x < b.maxX && y >= b.minY && y < b.maxY && z >= b.minZ && z < b.maxZ) return id;
  }
  return null;
}

// Positions are world-space foot/interaction anchors. EXIT-00's fourteen .13 m risers reach 1.82 m.
function waypoint(roomId: ExpansionRoomId | RoomId, position: ExpansionPoint, label: string) {
  return { roomId, position, label };
}
export const EXPANSION_WAYPOINTS = {
  hatch_foot: waypoint('COR-02', [5.85, 0, -0.71], '伸缩梯下'),
  hatch_release: waypoint('COR-02', [7.45, 0, -1.65], '检修牌后的拉环'),
  loft_landing: waypoint('LOFT-08', [5.85, 5.18, -0.71], '北阁梯口'),
  biscuit_tin: waypoint('LOFT-08', [7.15, 5.18, 0.85], '饼干筒'),
  dispatch_hook: waypoint('LOFT-08', [8.75, 5.18, -2.85], '交班纸和钥匙钩'),
  loft_desk: waypoint('LOFT-08', [10.6, 5.18, -2.55], '活页夹和小录音机'),
  pa_rig: waypoint('LOFT-08', [10.55, 5.18, 0.55], '广播总闸与监视线束'),
  exit_sill: waypoint('SUR-08', [19.06, 0, 0], '地表主闸门槛'),
  shaft_awning: waypoint('SUR-08', [24.85, 1.82, -0.45], '井口雨棚'),
  drainage_ditch: waypoint('SUR-08', [26.8, 1.38, -2.7], '排水沟'),
  pine_shadow: waypoint('SUR-08', [30.25, 1.82, -4.7], '松枝底下'),
  fuel_drums: waypoint('SUR-08', [28.55, 1.82, 3.2], '两只柴油桶后面'),
  fuel_shed: waypoint('SUR-08', [28.6, 1.82, 5.15], '油棚门口'),
  yard_breaker: waypoint('SUR-08', [27.25, 1.82, 5.9], '棚柱上的灯闸'),
  yard_puddle: waypoint('SUR-08', [32.25, 1.82, 4.8], '车辙里的积水'),
  driver_van: waypoint('SUR-08', [33.5, 1.82, 6.5], '顾先生的面包车'),
  perimeter_fence: waypoint('SUR-08', [31.8, 1.82, 9.2], '生锈的铁丝网'),
  road_barrier: waypoint('SUR-08', [34.55, 1.82, 8.45], '山路网门上的挂链'),
  ridge_signal: waypoint('SUR-08', [32.45, 2.75, -7.85], '松脊界桩'),
  gate_junction: waypoint('SUR-08', [34.4, 1.82, -3.65], '亭外断线的接线盒'),
  gate_porch: waypoint('GATE-09', [35, 1.82, 0.6], '黄灯底下的门廊'),
  porch_lamp: waypoint('GATE-09', [35.25, 1.82, 1.65], '时明时暗的钠灯'),
  shack_blinds: waypoint('GATE-09', [38.2, 1.82, 2.15], '淌水的百叶窗'),
  gate_phone: waypoint('GATE-09', [36.9, 1.82, -3.25], '桌边挂着的手摇电话'),
  gate_cabinet: waypoint('GATE-09', [39.55, 1.82, 1.55], '窗台下的三格铁柜'),
};
export type ExpansionWaypointId = keyof typeof EXPANSION_WAYPOINTS;

type ExpansionDocument = Omit<DocumentSpec, 'id' | 'roomId' | 'unlocksEvidence' | 'uvUnlocksEvidence'> & {
  id: ExpansionDocumentId; roomId: ExpansionRoomId; waypoint: ExpansionWaypointId;
  unlocksEvidence: ExpansionEvidenceId[]; uvUnlocksEvidence?: ExpansionEvidenceId[];
};
export const EXPANSION_DOCUMENTS: Record<ExpansionDocumentId, ExpansionDocument> = {
  'DOC-ZHAO-NOTES': {
    id: 'DOC-ZHAO-NOTES', title: '赵建国的收车单与手机备忘', subtitle: '饼干筒底 · 折痕上有铁锈',
    roomId: 'LOFT-08', waypoint: 'biscuit_tin', kind: 'paper',
    frontText: ['诺基亚和摩托罗拉都卸了电池，一部贴赵，一部贴王。第三部只剩个空壳，卡座里夹着许明的半张蓝票。',
      '收车单，九月十一日。赵建国写：陈师傅，我把车押在这儿，你让我打个电话。',
      '单背是他从手机备忘里抄下来的：山口三短一长，铁柜前换人。封好的袋子跟车走。'],
    backText: ['“来车按喇叭的时候，顾先生叫我把钥匙拔了。”纸角有个小豁口，跟车钥匙圈上的指甲刀一样宽。'],
    uvFrontText: ['井口等车。'], uvBackText: ['三短一长。'],
    summary: '赵建国在山口交了车。那辆来接封袋的面包车，又把他送进了井口。', unlocksEvidence: ['DOC-ZHAO-NOTES'],
  },
  'DOC-GU-DISPATCH': {
    id: 'DOC-GU-DISPATCH', title: '清源托管夜班交接条', subtitle: '山口值班亭 · 三号柜钥匙标签',
    roomId: 'LOFT-08', waypoint: 'dispatch_hook', kind: 'paper',
    frontText: ['十九号前后，山口停车十分钟。三短一长，门卫提袋，上车点数。',
      '十一月提前。十四日夜十一点顾先生亲自送人，司机守网门，等领回灰夹克的东西。',
      '铁柜第三格，前两轮拨赵师傅收车的月份，后两轮拨王师傅下井的日子。不满两位，前头添零。'],
    backText: ['钥匙另挂一把。纸签背面：赵建国 09/11，王磊 10/19。', '许明的手机、卡和电池放亭里。空壳留井下压领机票。'],
    uvFrontText: ['山口值班亭　叁。'], uvBackText: ['纸签上显出四个数：0919。'],
    summary: '三格柜有钥匙，也有四个数轮。顾先生把十一月这趟车提早了五天。', unlocksEvidence: ['DOC-GU-DISPATCH'],
  },
  'DOC-LOFT-LOG': {
    id: 'DOC-LOFT-LOG', title: '监视桌上的活页夹', subtitle: '烟缸在左手边 · 末页洇着一圈茶',
    roomId: 'LOFT-08', waypoint: 'loft_desk', kind: 'diary',
    frontText: ['赵师傅坐进椅子还在说车，王师傅问儿子的粉笔放哪儿了。',
      '十一月十四日，灰夹克比前两个沉得住气。胸口的 CAM-04 歪了，叫他扶过一次。'],
    backText: ['末页垫过复写纸。斜着照，看得见铅笔划过的亭子尖顶。'],
    uvFrontText: ['紫灯下显出三个人的姓：赵　王　许。'],
    uvBackText: ['紫灯底下有行粉笔字：值班亭 6720319。方框是西门，进门左手挂电话，右手窗下是铁柜。',
      '一道线从电话穿墙出去，头上画了只小方盒。松脊的界桩旁边写着“手机在这里打”。'],
    summary: '陈默给三个人各留了一栏。平面图上，铁柜正对着山路那扇窗。', unlocksEvidence: ['DOC-LOFT-LOG'],
    uvUnlocksEvidence: ['CLUE-GATE-NUMBER'],
  },
  'DOC-GU-STUB': {
    id: 'DOC-GU-STUB', title: '顾承安亲签的派工底联', subtitle: '山口铁柜第三格 · 清源托管留底',
    roomId: 'GATE-09', waypoint: 'gate_cabinet', kind: 'ledger',
    frontText: ['2004年11月14日夜，二十三点整。许明一人，随身手机一部，领机蓝票半张。',
      '收袋的格子压着旧字：九月赵建国，十月王磊。两个人的返程栏都空着。',
      '右下角印着袋重，按斤填。经手人用蓝墨水签了顾承安。最后一笔扎透了复写纸。'],
    backText: ['底下那张吸墨纸也留下了“安”字。许明捏着纸边，把两张一起揭了起来。'],
    uvFrontText: ['留存第三联。'], uvBackText: ['顾承安　／　三号柜。'],
    summary: '顾承安在山口接人和收袋用的是同一本簿子。第三个名字是许明。', unlocksEvidence: ['DOC-GU-STUB'],
  },
};

export const EXPANSION_ITEMS = {
  'ITEM-GATE-KEY': { title: '山口值班亭三号铁柜钥匙', waypoint: 'dispatch_hook', detail: '细铜钥匙，齿边锉过。纸签只写一个叁。' },
  'ITEM-BLUE-TICKET': { title: '另一半蓝色领机存根', waypoint: 'biscuit_tin', detail: '跟夹克里那一半拼起来，骑缝章上正好是“清源托管”。' },
  'ITEM-PLAYER-PHONE': { title: '许明被扣的手机', waypoint: 'gate_cabinet', detail: '卡和电池都裹在手绢里。合上后盖，窗沿上勉强有一格。' },
} as const satisfies Record<LoftItemId | 'ITEM-PLAYER-PHONE', { title: string; waypoint: ExpansionWaypointId; detail: string }>;

type ZhaoTape = Omit<TapeSpec, 'id' | 'roomId' | 'unlocksEvidence'> & {
  id: 'TAPE-ZHAO'; roomId: 'LOFT-08'; waypoint: 'loft_desk'; unlocksEvidence: 'CLUE-ZHAO-VOICE';
};
export const EXPANSION_TAPES: Record<'TAPE-ZHAO', ZhaoTape> = {
  'TAPE-ZHAO': {
    id: 'TAPE-ZHAO', label: '白胶布上的九月十一日', roomId: 'LOFT-08', waypoint: 'loft_desk', durationSec: 26,
    speakerMood: 'terrified', normalTranscript: '车钥匙在桌板上跳了几下。后面那句话挤在一起。',
    hintText: '胶布上有个“慢”字。带头的铅笔箭头朝右。', requiredMode: { speed: 'slow', reverse: false },
    decodedTranscript: '陈师傅，车归你。你让我跟家里说车停哪儿了。顾先生在山口接我的，三短一长。你听见了吧。',
    unlocksEvidence: 'CLUE-ZHAO-VOICE',
  },
};

type ExpansionContradiction = Omit<ContradictionSpec, 'evidenceA' | 'evidenceB'> & {
  evidenceA: ExpansionEvidenceId; evidenceB: ExpansionEvidenceId;
};
export const EXPANSION_CONTRADICTIONS: ExpansionContradiction[] = [
  { id: 'gate-exchange', title: '回程车上装的是谁的东西', evidenceA: 'DOC-ZHAO-NOTES', evidenceB: 'DOC-EXP-LOG',
    exposesCharacter: 'SPONSOR', conclusion: '赵建国记下了山口收封袋的喇叭声。陈默的观察簿记着下井的人。顾承安在值班亭交人，回程只带走袋子。' },
];
export function getExpansionContradictions(evidence: readonly ExpansionEvidenceId[]) {
  return EXPANSION_CONTRADICTIONS.filter(link => evidence.includes(link.evidenceA) && evidence.includes(link.evidenceB));
}

export const GATE_CABINET_CODE = '0919';
// This card is tied OUTSIDE the locked compartment. Both dates survive a run that skipped the loft.
export const GATE_CABINET_CARD = [
  '铁柜门上钉着一张车班表：赵建国 09/11 收车，王磊 10/19 下井。',
  '四个数轮底下刻着：赵的月，王的日。每样占两格，不足添零。',
];
export const EXPANSION_CALLOUTS = {
  handset_latch: '沈岚停了一下。“梯子卡住就往上托。检修牌背后那个环，往外拉。”',
  loft_open: '提灯已经过了梯脚。最下面一节还垂着。',
  loft_warning: '撬棍换了个方向刮地。他往梯子这头走了。',
  loft_bolt: '许明横过短栓。撬棍顶上来，还得挪一次手。',
  loft_slip_out: '铁板刚抬起一条缝，许明顺梯滑了下去。夹克口袋还扣着。',
  loft_sabotage: '两只插头都攥在手里，监视屏上的主廊缩成一个白点。楼板底下陈默骂了一声：“许明！把线给我插回去！”',
  loft_sabotage_grille: '广播线和监视线一齐垂到地上。隔着铁网，陈默骂了一声：“把线给我插回去！”',
  yard_arrival: '最后一级水泥台阶没入烂泥。铁丝网上挂着松针，网门的链子在车灯里泛白。',
  driver_loop: '雨衣先到油棚，再到亭门。手电照过门把手，才转回车头。',
  driver_alert: '手电贴着水面扫过来，还没照到脸。排水沟在脚边。',
  first_catch: '司机攥住灰夹克，布缝开了。许明从他手底下滚进水沟，内袋的扣子还在。',
  breaker_off: '棚柱上的闸一落，亭前的黄灯灭了。雨衣提着手电往油棚走。',
  wrench_thrown: '沈岚把扳手扔在柴油桶上。司机转过身。等桶沿不响了，松枝底下已经没人。',
  shen_key: '她把备用铜钥匙放进许明手心。雨水漫过光脚印，到了松树下就没了。',
  shen_left: '沈岚收回手，侧身跨过沟。许明听见松枝刮了一下铁网。',
  phone_cut: '摇柄转了两圈。墙外的断线搭在盒盖上，只有雨声。',
  phone_rings: '许明把断头接回原来的铜夹。亭里的电话响了。',
  ridge_call: '界桩旁，听筒里的人把“七号站山口”复述了一遍，叫他留在网门里面。',
  gate_call: '接警员听完地址，让他把摇柄搁下，到网门里等车灯。',
  barrier_locked: '铁链绕了两匝。车和人都还在网门里面。',
};
export type ExpansionCalloutId = keyof typeof EXPANSION_CALLOUTS;

export const EXPANSION_HINTS: (Omit<HintTier, 'act'> & { act: 4 | 5 })[] = [
  { id: 'loft-hatch', act: 4, title: '楼板底下', tier1: '手提灯走远了，梯脚还在轻轻晃。',
    tier2: '沈岚认得那块卡住的铁板。梯子东边，检修牌没有拧紧。', tier3: '在主廊拉检修牌后的环，再到梯下托开铁板。北闸封的是铁网另一头的门。脚步回来，可以横一次短栓，也可以马上下梯。' },
  { id: 'three-slots', act: 5, title: '留底的一联', tier1: '陈默说过，底联在山口铁柜第三格。',
    tier2: '柜外的车班表钉了两行。前头读赵师傅收车的月，后头读王师傅下井的日。', tier3: '拨 0919，或用挂着叁字的铜钥匙。柜里那部手机配得上你手里的领机票。' },
  { id: 'rain-cover', act: 5, title: '灯往哪边照', tier1: '司机提灯走，雨把走路声盖过去了。',
    tier2: '别跑过车辙的水，白光也别往手电上迎。沟里、桶后和松枝底下都遮得住人。',
    tier3: '在油棚柱上拉灯闸，司机会回头看。沈岚愿意帮忙时，让她把扳手掷到桶上。' },
  { id: 'outside-line', act: 5, title: '把地址说完', tier1: '亭内的手摇电话，线从铁皮墙上穿出去了。',
    tier2: '把墙外接线盒里的断头夹回去，接过来电就能要外线。自己的手机得带到松脊上。',
    tier3: '用亭里的电话或界桩旁的手机报 110。说完地址，到网门内等车。两道闸都落了，也可以守在门里，等天亮巡山的人来查锁。' },
];

export interface ExpansionDialogueContext {
  evidence: readonly ExpansionEvidenceId[];
  solvedContradictions: readonly string[];
  shenStance: ShenStance;
}
export interface ExpansionDialogueChoice {
  id: string;
  text: string;
  nextNodeId?: string;
  requiresEvidence?: ExpansionEvidenceId;
  requiresAnyEvidence?: ExpansionEvidenceId[];
  requiresAllEvidence?: ExpansionEvidenceId[];
  requiresContradiction?: string;
  requiresShenStance?: ShenStance;
  effect?: 'shen_wrench' | 'shen_key' | 'shen_leave' | 'gu_hush' | 'gu_refuse';
}
export interface ExpansionDialogueNode extends Omit<DialogueNode, 'speaker' | 'channel' | 'choices'> {
  act: 4 | 5;
  speaker: 'CHEN' | 'SHEN' | 'GU' | 'SYSTEM';
  channel: 'through_grille' | 'duct_handset' | 'face_to_face' | 'telephone';
  choices: ExpansionDialogueChoice[];
}
const leaveGrille: ExpansionDialogueChoice = { id: 'leave', text: '松开铁网。' };
function loftTalk(id: string, speaker: 'CHEN' | 'SHEN', lines: string[], choices = [leaveGrille]): ExpansionDialogueNode {
  return { act: 4, id, speaker, speakerLabel: speaker === 'CHEN' ? '陈默' : '沈岚',
    channel: speaker === 'CHEN' ? 'through_grille' : 'duct_handset', lines, choices };
}
function rainTalk(id: string, lines: string[], choices: ExpansionDialogueChoice[]): ExpansionDialogueNode {
  return { act: 5, id, speaker: 'SHEN', speakerLabel: '沈岚', channel: 'face_to_face', lines, choices };
}
const hangUp: ExpansionDialogueChoice = { id: 'hang_up', text: '挂断。', effect: 'gu_refuse' };
const askMore: ExpansionDialogueChoice = { id: 'ask_more', text: '先别挂。我还有一件。', nextNodeId: 'ACT5_GU_CALL' };
function guCall(id: string, lines: string[], choices = [askMore, hangUp]): ExpansionDialogueNode {
  return { act: 5, id, speaker: 'GU', speakerLabel: '顾承安', channel: 'telephone', lines, choices };
}
const leaveShen: ExpansionDialogueChoice = { id: 'let_pass', text: '侧身给她让路。', effect: 'shen_leave' };
const showShenProof: ExpansionDialogueChoice[] = [
  { id: 'show_photo', text: '把那张相片托在干处。', requiresEvidence: 'DOC-PHOTO', nextNodeId: 'ACT5_SHEN_PHOTO' },
  { id: 'show_ledger', text: '翻到她按手印的那一页。', requiresEvidence: 'DOC-LEDGER', nextNodeId: 'ACT5_SHEN_LEDGER' },
];
const shenDeal: ExpansionDialogueChoice[] = [
  { id: 'take_key', text: '把钥匙留下。我让你走。', effect: 'shen_key' },
  { id: 'no_deal', text: '把纸收好。钥匙你拿着。', effect: 'shen_leave' },
];
const loftEnd: ExpansionDialogueChoice = { id: 'end', text: '放下听筒。' };

// Attach these optional follow-ups to the named V2 occasions when wiring the conversation UI.
export const EXPANSION_DIALOGUE_HOOKS = {
  ACT3_SHEN_HANDSET: 'ACT4_LOFT_LATCH',
  ACT4_FINAL_STANDOFF_CHEN: 'ACT4_CHEN_LOFT',
  ACT4_FINAL_STANDOFF_SHEN: 'ACT4_SHEN_LOFT',
} as const;

const expansionNodes: ExpansionDialogueNode[] = [
  loftTalk('ACT4_LOFT_LATCH', 'SHEN', [EXPANSION_CALLOUTS.handset_latch], [loftEnd]),
  loftTalk('ACT4_CHEN_LOFT', 'CHEN', ['检修网那头，陈默夹烟的左手搭在铁丝上。“小许，筒盖别盖反了，齿口划手。”'], [
    { id: 'zhao_car', text: '赵师傅把车押给了你？', requiresEvidence: 'DOC-ZHAO-NOTES', nextNodeId: 'ACT4_CHEN_LOFT_CAR' },
    { id: 'van_bags', text: '换班的人下井。回去的袋子是谁封的？', requiresContradiction: 'gate-exchange', nextNodeId: 'ACT4_CHEN_LOFT_BAGS' },
    { id: 'ticket', text: '两半蓝票都在我手里了。', requiresEvidence: 'ITEM-BLUE-TICKET', nextNodeId: 'ACT4_CHEN_LOFT_TICKET' },
    leaveGrille,
  ]),
  loftTalk('ACT4_CHEN_LOFT_CAR', 'CHEN', ['他把车钥匙推过来，怕我不信，又说油箱才加满。']),
  loftTalk('ACT4_CHEN_LOFT_BAGS', 'CHEN', ['我只管封。到了亭里还得过一次秤。你翻顾承安的底联，右下角有个斤字。']),
  loftTalk('ACT4_CHEN_LOFT_TICKET', 'CHEN', ['拼好了就收起来。你把那道毛边扯掉，门卫不认。']),
  loftTalk('ACT4_SHEN_LOFT', 'SHEN', ['北阁梯脚一着地，我在门里就听得见。你从上头带下来什么了？'], [
    { id: 'zhao_voice', text: '赵师傅说，要跟家里讲车停在哪儿。', requiresEvidence: 'CLUE-ZHAO-VOICE', nextNodeId: 'ACT4_SHEN_LOFT_VOICE' },
    { id: 'key_hook', text: '山口这把钥匙，你见过？', requiresAnyEvidence: ['DOC-GU-DISPATCH', 'ITEM-GATE-KEY'], nextNodeId: 'ACT4_SHEN_LOFT_KEY' },
    loftEnd,
  ]),
  loftTalk('ACT4_SHEN_LOFT_VOICE', 'SHEN', ['我听他报了两遍车牌。第二遍报得慢，以为有人拿笔了。'], [loftEnd]),
  loftTalk('ACT4_SHEN_LOFT_KEY', 'SHEN', ['见过。送我下来以前，门卫攥着它给我开过一次柜。柜门内侧有面小镜子。'], [loftEnd]),

  rainTalk('ACT5_SHEN_RAIN_MEET', ['雨棚只挡得住半个人。沈岚光着脚，冷雨从脚踝往鞋印里流。',
    '她攥着王磊那盒带子，拇指按住盒缝。丢了铜扣的那截袖子一直盖到手背。'], [
    { id: 'under_awning', text: '把棚底下的干处让给她。', requiresShenStance: 'allied', nextNodeId: 'ACT5_SHEN_ALLIED' },
    { id: 'wait', text: '隔一级台阶，等她开口。', requiresShenStance: 'cautious', nextNodeId: 'ACT5_SHEN_CAUTIOUS' },
    { id: 'hold_still', text: '站住，把手从夹克里抽出来。', requiresShenStance: 'hostile', nextNodeId: 'ACT5_SHEN_HOSTILE' },
    ...showShenProof, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_ALLIED', ['带子你那份收好。我扔扳手，他听见桶响就会过去。',
    '一会儿别照松树底下。我光着脚，走不快。'], [
    { id: 'throw_wrench', text: '等他的灯转过去。', effect: 'shen_wrench' }, ...showShenProof, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_CAUTIOUS', ['井下说好的路，我领到这儿。你跟我隔开点，别叫司机数出两个人。'], [
    { id: 'offer_mercy', text: '松林那条路留给你。我去打电话。', nextNodeId: 'ACT5_SHEN_MERCY' }, ...showShenProof, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_MERCY', ['她把扳手在袖口上擦了一下。“我替你叫他过来。你等桶响再走。”'], [
    { id: 'throw_wrench', text: '蹲下来，给她让开手。', effect: 'shen_wrench' }, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_HOSTILE', ['别再把记录仪对着我了。你要念我的名字，到了电话边再念。'], [...showShenProof, leaveShen]),
  rainTalk('ACT5_SHEN_PHOTO', ['小梅的鞋尖是蓝线补的。扣带子的时候，她一直低头找那只鞋。',
    '“我有亭里三格柜的备用钥匙。”她把手摊开。“让我过沟。”'], shenDeal),
  rainTalk('ACT5_SHEN_LEDGER', ['十四张。我妈住的老屋漏雨，第一张我还写了个地址。后头十三张只按手印。',
    '她把铜钥匙捏在两个指头间。“让我进林子，这把归你。”'], shenDeal),

  guCall('ACT5_GU_CALL', ['许师傅，账已经打到你卡上了。把记录仪留给门卫，雨天山路滑。'], [
    { id: 'workers', text: '前两班的人，谁给他们结的工钱？', nextNodeId: 'ACT5_GU_WORKERS' },
    { id: 'old_shift', text: '三年前的夜班也归清源管？', nextNodeId: 'ACT5_GU_OLD_SHIFT' },
    { id: 'gate', text: '山口交接，谁签的字？', nextNodeId: 'ACT5_GU_GATE' },
    { id: 'terms', text: '你要我留下什么？', nextNodeId: 'ACT5_GU_TERMS' }, hangUp,
  ]),
  guCall('ACT5_GU_WORKERS', ['一个月一张单。名字你报，我手边有笔。'], [
    { id: 'order', text: '十四号晚十一点，你送来的灰夹克。', requiresAnyEvidence: ['DOC-ORDER', 'DOC-EXP-LOG'], nextNodeId: 'ACT5_GU_JACKET' },
    { id: 'blood', text: '走廊的血擦到椅子那头才停。', requiresEvidence: 'CLUE-BLOOD-TRAIL-UV', nextNodeId: 'ACT5_GU_JACKET' },
    { id: 'hat', text: '黄帽子，0419。家里还有人等王磊。', requiresEvidence: 'ITEM-HARDHAT', nextNodeId: 'ACT5_GU_SON' },
    { id: 'wang', text: '王磊留了一盒带子。', requiresAnyEvidence: ['TAPE-WANG', 'CLUE-WANG-TAPE'], nextNodeId: 'ACT5_GU_SON' },
    { id: 'scratch', text: '椅子下面也有王磊的名字。', requiresAnyEvidence: ['DOC-SCRATCH', 'CLUE-SCRATCH-STASH'], nextNodeId: 'ACT5_GU_SON' },
    { id: 'zhao', text: '赵师傅那辆车，车钥匙还在井里。', requiresAnyEvidence: ['DOC-ZHAO-NOTES', 'DOC-LOFT-LOG'], nextNodeId: 'ACT5_GU_CAR' },
    { id: 'cassette', text: '九月十一，白胶布上写得很清楚。', requiresEvidence: 'TAPE-ZHAO', nextNodeId: 'ACT5_GU_CAR' },
    { id: 'voice', text: '听听赵师傅怎么求的。', requiresEvidence: 'CLUE-ZHAO-VOICE', nextNodeId: 'ACT5_GU_VOICE' }, askMore, hangUp,
  ]),
  guCall('ACT5_GU_JACKET', ['他只跟我要一个穿旧衣服的人。灰夹克是你自己穿来的。']),
  guCall('ACT5_GU_SON', ['王磊那栏有个孩子的名字。我们给未成年人汇款，需要监护人签收。']),
  guCall('ACT5_GU_CAR', ['那辆车停在山下停车场。三个月的停车费，家属领的时候要一起结。']),
  guCall('ACT5_GU_VOICE', ['先关掉。电话里录得不清楚，你把原带搁桌上。']),
  guCall('ACT5_GU_OLD_SHIFT', ['二〇〇一年十一月十四日。你接的是清场活，旧交班簿也要点数。'], [
    { id: 'zhou', text: '周海的饭盒谁来领？', requiresAnyEvidence: ['ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD', 'DOC-SLOT-NOTE'], nextNodeId: 'ACT5_GU_ZHOU' },
    { id: 'hand', text: '周海和陈默，哪个是用左手写字的？', requiresAnyEvidence: ['DOC-PUMP-LOG', 'DOC-MEDICAL', 'CLUE-CHEN-LEFT-HAND'], nextNodeId: 'ACT5_GU_HAND' },
    { id: 'old_tape', text: '最后一次点名也留了带子。', requiresAnyEvidence: ['TAPE-2001', 'CLUE-2001-TAPE'], nextNodeId: 'ACT5_GU_LIN' },
    { id: 'mei', text: '04号上椅子时，谁在她身边？', requiresAnyEvidence: ['DOC-LETTER', 'DOC-PHOTO', 'CLUE-PHOTO-REFLECTION'], nextNodeId: 'ACT5_GU_MEI' },
    { id: 'ledger', text: '总账上沈岚领的十四笔，从谁手里过？', requiresEvidence: 'DOC-LEDGER', nextNodeId: 'ACT5_GU_PAY' }, askMore, hangUp,
  ]),
  guCall('ACT5_GU_ZHOU', ['周海的表停在 23:12，那是泵房的事。秀珍来领过饭盒，手续少一个人签字。']),
  guCall('ACT5_GU_HAND', ['我认底联上的章。换只手，章还是那个章。']),
  guCall('ACT5_GU_LIN', ['林博士的眼镜报过损。报损单上没有撬棍这一项。']),
  guCall('ACT5_GU_MEI', ['我手里只有零四。你说的这个名字，没有地方填。']),
  guCall('ACT5_GU_PAY', ['每张凭条都有她自己的手印。你翻到末页，末页也有她。']),
  guCall('ACT5_GU_GATE', ['铁柜是清源的。东西是寄存的。你看柜门上那张纸。'], [
    { id: 'horn', text: '山口三短一长。你接的是封袋，送的是人。', requiresContradiction: 'gate-exchange', nextNodeId: 'ACT5_GU_BAGS' },
    { id: 'dispatch', text: '十九号前后停车十分钟。这个月怎么提前了？', requiresEvidence: 'DOC-GU-DISPATCH', nextNodeId: 'ACT5_GU_EARLY' },
    { id: 'number', text: '6720319。这个亭的号也在陈默的夹子里。', requiresEvidence: 'CLUE-GATE-NUMBER', nextNodeId: 'ACT5_GU_NUMBER' },
    { id: 'key', text: '门卫的钥匙怎么有两把？', requiresEvidence: 'ITEM-GATE-KEY', nextNodeId: 'ACT5_GU_KEY' },
    { id: 'halves', text: '两半蓝票，章正好拼全。', requiresEvidence: 'ITEM-BLUE-TICKET', nextNodeId: 'ACT5_GU_TICKET' },
    { id: 'phone', text: '这是你从我手里拿走的手机。', requiresEvidence: 'ITEM-PLAYER-PHONE', nextNodeId: 'ACT5_GU_TICKET' },
    { id: 'stub', text: '顾承安。底联上三个字，是你亲手签的。', requiresEvidence: 'DOC-GU-STUB', nextNodeId: 'ACT5_GU_SIGNATURE' }, askMore, hangUp,
  ]),
  guCall('ACT5_GU_BAGS', ['听筒边响了一声笔帽。“袋子封好送来，门卫按斤过秤。我没拆过。”']),
  guCall('ACT5_GU_EARLY', ['十四号的班，派工单也是十四号开的。你看日期，一天都不差。']),
  guCall('ACT5_GU_NUMBER', ['你拨这个号，下一个夜班也会有人接。']),
  guCall('ACT5_GU_KEY', ['配钥匙才两块。你问门卫要票根。']),
  guCall('ACT5_GU_TICKET', ['领回来就把票放进柜里。那一格得留给下一班。']),
  guCall('ACT5_GU_SIGNATURE', ['他停了一下。“底联不出柜。许师傅，你先把纸放平。”']),
  guCall('ACT5_GU_TERMS', ['一万五，数目跟派工单上一样。你说一声收到，司机就来替你拿记录仪。'], [
    { id: 'refuse_with_records', text: '总账、北阁交接条，还有你签的底联，我都带着。钱退给你。',
      requiresAllEvidence: ['DOC-LEDGER', 'DOC-GU-DISPATCH', 'DOC-GU-STUB'], effect: 'gu_refuse' },
    { id: 'take_money', text: '说收到。把记录仪卸下来。', effect: 'gu_hush' }, hangUp,
  ]),
];
export const EXPANSION_DIALOGUES: Record<string, ExpansionDialogueNode> = Object.fromEntries(expansionNodes.map(n => [n.id, n]));

export function getExpansionDialogueChoices(nodeId: string | null, context: ExpansionDialogueContext): ExpansionDialogueChoice[] {
  if (!nodeId || !Object.hasOwn(EXPANSION_DIALOGUES, nodeId)) return [];
  return EXPANSION_DIALOGUES[nodeId].choices.filter(choice =>
    (!choice.requiresShenStance || choice.requiresShenStance === context.shenStance)
    && (!choice.requiresEvidence || context.evidence.includes(choice.requiresEvidence))
    && (!choice.requiresAnyEvidence || choice.requiresAnyEvidence.some(id => context.evidence.includes(id)))
    && (!choice.requiresAllEvidence || choice.requiresAllEvidence.every(id => context.evidence.includes(id)))
    && (!choice.requiresContradiction || context.solvedContradictions.includes(choice.requiresContradiction)));
}

export const EXPANSION_ENDINGS: Record<Act5Ending, { title: string; lines: string[] }> = {
  act5_full_reckoning: { title: '雨停之后 · 铁证收网', lines: [
    '第一声警笛传上山腰的时候，天已经亮了。司机倒了一把车，车尾碰到网门。铁链在湿地上拖出了半个圈。',
    '山口铁柜的底联摊在引擎盖上。接警员压住那张吸墨纸，在物证登记簿里逐个写下顾承安、陈默、沈岚。',
  ] },
  act5_dawn_witness: { title: '破晓证人', lines: [
    '网门外有人叫他的全名。许明这才敢把手伸出灰夹克。王磊的带盒在里袋捂了一夜，还是干的。',
    '民警沿水沟找到一串光脚印。到了松树底下，雨水把最后一只脚跟填平了。许明在笔录上留了自己的电话号码。',
  ] },
  act5_hushed_disappearance: { title: '山路湿滑', lines: [
    '雨衣从外头拉上面包车的滑门。车灯贴着铁网转了一下，亭里的百叶窗垂了下来。',
    '隔天的山路事故簿多了一行。原因填的是雨天路滑。领物栏里，有人替许明画了个圈。',
  ] },
};
export const EXPANSION_ENDING_DETAILS = {
  dawnRound: '许明挨着门柱等到天亮。巡山的人照例下来查锁，他隔着铁网递过记录仪。那人回车上拿了对讲机，报了山口的位置。',
  policeDrawer: '三格柜还锁着。民警让司机交出钥匙，隔着手套取出那张有签字的纸。',
  both: '两道闸的钥匙分开装袋。下井的人各领一把，领过就签名。',
  ledger: '总账里的十四个手印逐一编了号。问到沈岚的去处，许明在笔录背面画出了那条水沟。',
  money: '许明说了声收到。司机先接走记录仪，又伸手替他托了一下车门。',
  caught: '第二次，那只手攥住了夹克里面的衬衫。许明的鞋在车辙里留了一只。',
};
