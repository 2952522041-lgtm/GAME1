import type {
  ContradictionSpec, DialogueNode, DocumentSpec, EvidenceId, HintTier, RoomId, TapeSpec,
} from '../types';
import { MEI_WITNESSES, type StatementId } from './testimonies';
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
// The room caption stays visible when the player crosses a threshold, even with the PA cut.
const roomArrivals = {
  loft_arrival: '梯板一响，铁网抖了一下。',
  yard_arrival: '雨水顺着灰夹克的领口往里淌。',
  gate_arrival: '跨进门槛，雨声到了头顶。',
} as const;
export const EXPANSION_ROOMS = {
  'LOFT-08': { name: `北阁监控夹层 · ${roomArrivals.loft_arrival}`, detail: '铁网那头支着行军床。半包烟压在枕角，烟盒已经睡扁了。' },
  'SUR-08': { name: `井口雨夜院落 · ${roomArrivals.yard_arrival}`, detail: '碎石陷进烂泥。车灯扫过排水沟，雨衣底下伸出一只手，提了提网门的锁。' },
  'GATE-09': { name: `山口铁皮值班亭 · ${roomArrivals.gate_arrival}`, detail: '百叶窗漏雨。三格柜的漆都起了泡，听筒底下还留着一块干的桌面。' },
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
      '十一月十四日，灰夹克比前两个沉得住气。胸口的 CAM-04 歪了，叫他扶过一次。',
      '页边批着一行小字：广播拔线、屏灭，仍填“在岗”。'],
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
    speakerMood: 'terrified', normalTranscript: '车钥匙在桌板上跳。喇叭三短一长，后面那句话挤在一起。',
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
  ...roomArrivals,
  handset_latch: '沈岚停了一下。“梯子卡住就往上托。检修牌背后那个环，往外拉。”',
  loft_open: '提灯拐过弯，最下头那级梯子还在晃。',
  loft_warning: '撬棍拐了个弯，又在梯脚那块铁皮上响了。',
  loft_bolt: '短栓横过去，铁板只让撬棍顶起半指宽。',
  loft_slip_out: '铁板一抬，许明滑到了梯下，先按了按夹克里袋。',
  loft_sabotage: '屏上只剩一个白点。陈默在楼下喊，头顶的喇叭没出声。',
  loft_sabotage_grille: '两根线落地。陈默在铁网那头说：“那根白的，给我插回去。”',
  loft_descent_cut: '“小许？”梯边的通风口送来一声。廊东头的喇叭没跟着响。',
  driver_loop: '雨衣先到油棚，再到亭门。手电照过门把手，才转回车头。',
  driver_alert: '手电贴着水面扫过来，还没照到脸。排水沟在脚边。',
  first_catch: '司机攥住灰夹克，布缝开了。许明从他手底下滚进水沟，内袋的扣子还在。',
  breaker_off: '棚柱上的闸一落，亭前的黄灯灭了。雨衣提着手电往油棚走。',
  wrench_thrown: '沈岚把扳手扔在柴油桶上。司机转过身。等桶沿不响了，松枝底下已经没人。',
  shen_key: '她把备用铜钥匙放进许明手心。雨水漫过光脚印，到了松树下就没了。',
  shen_left: '沈岚收回手，侧身跨过沟。许明听见松枝刮了一下铁网。',
  phone_cut: '摇柄转足两圈。墙外那截断线还搭在盒盖上。',
  phone_rings: '铜夹一咬住断头，铁皮墙那边的铃就响了。',
  ridge_call: '界桩旁，听筒里的人把“七号站山口”复述了一遍，叫他留在网门里面。',
  gate_call: '接警员听完地址，让他把摇柄搁下，到网门里等车灯。',
  barrier_locked: '铁链绕了两匝。车和人都还在网门里面。',
};
export type ExpansionCalloutId = keyof typeof EXPANSION_CALLOUTS;

export const EXPANSION_HINTS: (Omit<HintTier, 'act'> & { act: 4 | 5 })[] = [
  { id: 'loft-hatch', act: 4, title: '楼板底下', tier1: '提灯人下来了，头顶留着一截梯子。',
    tier2: '他巡过梯脚时，踩住垂下来的那一级。检修牌背后另有拉环。',
    tier3: '人回去后，拉环松锁，再从梯脚上去。桌上活页夹翻到背面，用紫灯照铅笔压出的亭顶。' },
  { id: 'three-slots', act: 5, title: '留底的一联', tier1: '窗下三格铁柜，只有第三格的把手磨得见铁。',
    tier2: '车班表钉在柜外。赵建国 09/11，王磊 10/19。数轮下面刻着“赵的月，王的日”。',
    tier3: '从左拨 0919，或用纸签写着叁的铜钥匙。拉开第三格，底联下面是许明的手机。' },
  { id: 'rain-cover', act: 5, title: '灯往哪边照', tier1: '司机提灯走，雨把走路声盖过去了。',
    tier2: '别跑过车辙的水，白光也别往手电上迎。沟里、桶后和松枝底下都遮得住人。',
    tier3: '在油棚柱上拉灯闸，司机会回头看。沈岚愿意帮忙时，让她把扳手掷到桶上。' },
  { id: 'outside-line', act: 5, title: '把地址说完', tier1: '电话线穿出铁皮墙。窗外的松脊比亭顶高一截。',
    tier2: '墙外接线盒里有根线脱了铜夹。若用三号柜里的手机，得带到松脊界桩旁。',
    tier3: '夹回断线，亭里接完来电，挂断再拨 110。也可拿回手机，到界桩旁拨 110。报七号站山口，在网门里等。两闸都落了，天亮也有人来查锁。' },
];

export interface ExpansionDialogueContext {
  recordings?: readonly StatementId[];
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
  requiresMeiName?: boolean;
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
const rainQuestions: ExpansionDialogueChoice[] = [
  { id: 'ask_zhao', text: '九月十一，赵建国在井下喊。你也听见了？',
    requiresAnyEvidence: ['DOC-ZHAO-NOTES', 'CLUE-ZHAO-VOICE'], nextNodeId: 'ACT5_SHEN_ZHAO' },
  { id: 'ask_letter', text: '周海给秀珍的信里，怎么写着你替姑娘摘眼镜？',
    requiresEvidence: 'DOC-LETTER', nextNodeId: 'ACT5_SHEN_LETTER' },
  { id: 'ask_glasses', text: '林博士的眼镜响了两下。你站在哪儿？',
    requiresEvidence: 'CLUE-2001-TAPE', nextNodeId: 'ACT5_SHEN_GLASSES' },
];
const rainAccount: ExpansionDialogueChoice[] = [
  { id: 'keep_word', text: '井下答应我的，还算数吗？', requiresShenStance: 'allied', nextNodeId: 'ACT5_SHEN_WORD' },
  { id: 'offer_mercy', text: '我去亭里。松林那头留给你。', requiresShenStance: 'cautious', nextNodeId: 'ACT5_SHEN_MERCY' },
  { id: 'on_record', text: '这句话，让我录全。', requiresShenStance: 'hostile', nextNodeId: 'ACT5_SHEN_ON_RECORD' },
  leaveShen,
];
const askTerms: ExpansionDialogueChoice = { id: 'terms', text: '你要我留下什么？', nextNodeId: 'ACT5_GU_TERMS' };
const pressCarbon: ExpansionDialogueChoice = { id: 'press_carbon', text: '纸放平了。“安”字透到下一张。你要哪张？',
  requiresEvidence: 'DOC-GU-STUB', nextNodeId: 'ACT5_GU_CARBON_COPY' };
const pressReceipts: ExpansionDialogueChoice = { id: 'press_receipts', text: '沈岚签了十四张。末页为什么换了栏？',
  requiresEvidence: 'DOC-LEDGER', nextNodeId: 'ACT5_GU_LAST_RECEIPT' };
const pressHorn: ExpansionDialogueChoice = { id: 'press_horn', text: '白胶布带子里，喇叭三短一长。谁定的？',
  requiresAnyEvidence: ['TAPE-ZHAO', 'CLUE-ZHAO-VOICE'], nextNodeId: 'ACT5_GU_HORN' };
const pressWang: ExpansionDialogueChoice = { id: 'press_wang', text: '王磊照话封了门。后头那一截带子，放给你听？',
  requiresEvidence: 'CLUE-WANG-TAPE', nextNodeId: 'ACT5_GU_WANG_RECORDING' };
const pressPa: ExpansionDialogueChoice = { id: 'press_pa', text: '北阁活页夹上，拔了广播线也要填“在岗”？',
  requiresEvidence: 'DOC-LOFT-LOG', nextNodeId: 'ACT5_GU_PA' };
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
    { id: 'sticky_latch', text: '梯子要是又卡住呢？', nextNodeId: 'ACT4_LOFT_LATCH' },
    loftEnd,
  ]),
  loftTalk('ACT4_SHEN_LOFT_VOICE', 'SHEN', ['我听他报了两遍车牌。第二遍报得慢，以为有人拿笔了。'], [loftEnd]),
  loftTalk('ACT4_SHEN_LOFT_KEY', 'SHEN', ['见过。送我下来以前，门卫攥着它给我开过一次柜。柜门内侧有面小镜子。'], [loftEnd]),

  rainTalk('ACT5_SHEN_RAIN_MEET', ['沈岚光着脚站在雨棚边上。许明停下，她也停下。',
    '王磊的带盒顶着许明的里袋。她拧了拧少一颗铜扣的袖口。'], [
    { id: 'under_awning', text: '把棚底下的干处让给她。', requiresShenStance: 'allied', nextNodeId: 'ACT5_SHEN_ALLIED' },
    { id: 'wait', text: '隔一级台阶，等她开口。', requiresShenStance: 'cautious', nextNodeId: 'ACT5_SHEN_CAUTIOUS' },
    { id: 'hold_still', text: '站住，把手从夹克里抽出来。', requiresShenStance: 'hostile', nextNodeId: 'ACT5_SHEN_HOSTILE' },
    ...showShenProof, ...rainQuestions, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_ALLIED', ['她扶着棚柱缓了一口气。“我答应带你出来。还剩这段泥路，等桶响。”',
    '扳手从右手换到左手。她又往雨里站了一点，给许明空出个肩膀的位置。'], [
    { id: 'throw_wrench', text: '等他的灯转过去。', effect: 'shen_wrench' }, ...showShenProof, ...rainQuestions, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_CAUTIOUS', ['井下说好的路，我领到这儿。你跟我隔开点，别叫司机数出两个人。'], [
    { id: 'offer_mercy', text: '松林那条路留给你。我去打电话。', nextNodeId: 'ACT5_SHEN_MERCY' }, ...showShenProof, ...rainQuestions, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_MERCY', ['她把扳手在袖口上擦了一下。“我替你叫他过来。你等桶响再走。”'], [
    { id: 'throw_wrench', text: '蹲下来，给她让开手。', effect: 'shen_wrench' }, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_HOSTILE', ['她盯着松林边上那条缝。许明挪一步，她的脚跟就往沟沿退一寸。',
    '“站那儿问。你胸口那盏红灯，我在井下看了够久了。”'], [...showShenProof, ...rainQuestions, leaveShen]),
  rainTalk('ACT5_SHEN_ZHAO', ['听见了。他把车牌喊了两遍。第二遍，一个字一个字往外喊。'], [
    { id: 'answer_zhao', text: '你敲过管子叫我躲。那天敲了吗？', nextNodeId: 'ACT5_SHEN_SPOON' }, ...rainAccount,
  ]),
  rainTalk('ACT5_SHEN_SPOON', ['勺子就在我手里。我捏着它，等他把最后一个数喊完。', '她把扳手放低了。“没敲。”'], rainAccount),
  rainTalk('ACT5_SHEN_LETTER', ['镜片上有个拇指印。我拿袖口擦了，搁在窗台上。周海隔着窗看得见。'], [
    { id: 'free_hand', text: '眼镜放好了，空下来的手呢？', nextNodeId: 'ACT5_SHEN_BUCKLE' }, ...rainAccount,
  ]),
  rainTalk('ACT5_SHEN_BUCKLE', ['“扣带子。”她把攥着袖口的手松开。“你给秀珍念信，这三个字也念。”'], rainAccount),
  rainTalk('ACT5_SHEN_GLASSES', ['门边。半边镜框滑到我脚下，黑线还缠在镜腿上。'], [
    { id: 'pick_up', text: '你弯腰的时候，先捡的什么？', nextNodeId: 'ACT5_SHEN_LIST_IN_RAIN' }, ...rainAccount,
  ]),
  rainTalk('ACT5_SHEN_LIST_IN_RAIN', ['那张名单。我用脚踩住了，先找自己的姓。眼镜是后来才扫的。'], rainAccount),
  rainTalk('ACT5_SHEN_WORD', ['算数。把你那半张蓝票收好。', '她靠着柱子歇到车灯拐弯，才抬起扳手。“走的时候我叫你。”'], [
    { id: 'throw_wrench', text: '蹲在她身后，等桶响。', effect: 'shen_wrench' }, ...showShenProof, leaveShen,
  ]),
  rainTalk('ACT5_SHEN_ON_RECORD', ['她看着松林，拿手背挡了挡镜头。“声音你带走。我往哪边走，少录一段。”'],
    [...showShenProof, leaveShen]),
  rainTalk('ACT5_SHEN_PHOTO', ['小梅的鞋尖是蓝线补的。扣带子的时候，她一直低头找那只鞋。',
    '“我有亭里三格柜的备用钥匙。”她把手摊开。“让我过沟。”'], shenDeal),
  rainTalk('ACT5_SHEN_LEDGER', ['十四张。我妈住的老屋漏雨，第一张我还写了个地址。后头十三张只按手印。',
    '她把铜钥匙捏在两个指头间。“让我进林子，这把归你。”'], shenDeal),

  guCall('ACT5_GU_CALL', ['许师傅，一万五已经进卡了，何必替死人翻旧账？雨天山路滑，记录仪交门卫吧。',
    '那头，顾承安叫人把车里的暖风调小。许明换了只手，袖管里的冷水流到掌心。'], [
    { id: 'workers', text: '前两班的人，谁给他们结的工钱？', nextNodeId: 'ACT5_GU_WORKERS' },
    { id: 'old_shift', text: '三年前的夜班也归清源管？', nextNodeId: 'ACT5_GU_OLD_SHIFT' },
    { id: 'gate', text: '山口交接，谁签的字？', nextNodeId: 'ACT5_GU_GATE' },
    askTerms, hangUp,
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
  guCall('ACT5_GU_SON', ['王师傅那栏写着有个孩子。家里人带户口簿来，我就给办。'], [askMore, pressWang, hangUp]),
  guCall('ACT5_GU_CAR', ['车还在山下。家里来领，请先把停车费结清。'], [askMore, pressHorn, hangUp]),
  guCall('ACT5_GU_VOICE', ['“让他把车停……”那头顿住了。“许师傅，原带别倒了。”'], [askMore, pressHorn, hangUp]),
  guCall('ACT5_GU_OLD_SHIFT', ['二〇〇一年十一月十四日。你接的是清场活，旧交班簿也要点数。'], [
    { id: 'zhou', text: '周海的饭盒谁来领？', requiresAnyEvidence: ['ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD', 'DOC-SLOT-NOTE'], nextNodeId: 'ACT5_GU_ZHOU' },
    { id: 'hand', text: '周海和陈默，哪个是用左手写字的？', requiresAnyEvidence: ['DOC-PUMP-LOG', 'DOC-MEDICAL', 'CLUE-CHEN-LEFT-HAND'], nextNodeId: 'ACT5_GU_HAND' },
    { id: 'old_tape', text: '最后一次点名也留了带子。', requiresAnyEvidence: ['TAPE-2001', 'CLUE-2001-TAPE'], nextNodeId: 'ACT5_GU_LIN' },
    { id: 'mei', text: '04号上椅子时，谁在她身边？', requiresAnyEvidence: ['DOC-LETTER', 'DOC-PHOTO', 'CLUE-PHOTO-REFLECTION'], nextNodeId: 'ACT5_GU_MEI' },
    { id: 'ledger', text: '总账上沈岚领的十四笔，从谁手里过？', requiresEvidence: 'DOC-LEDGER', nextNodeId: 'ACT5_GU_PAY' }, askMore, hangUp,
  ]),
  guCall('ACT5_GU_ZHOU', ['周海的表停在 23:12。饭盒先寄存。他本人那一栏，请家属空着。']),
  guCall('ACT5_GU_HAND', ['我认底联上的章。换只手，章还是那个章。']),
  guCall('ACT5_GU_LIN', ['林博士的眼镜报过损。报损单上没有撬棍这一项。']),
  guCall('ACT5_GU_MEI', ['看守当班。零四的东西家里已经领了，签领簿上有字。'], [
    { id: 'say_mei', text: '小梅。她妈签的字，你看见了？', requiresMeiName: true, nextNodeId: 'ACT5_GU_MOTHER' },
    askMore, hangUp,
  ]),
  guCall('ACT5_GU_MOTHER', ['“她妈不识字。大拇指蘸的印泥，按在自愿离站那一栏。”',
    '车里有人喊了一声顾总。暖风停了。'], [
    { id: 'find_gate', text: '你们只写零四。她妈怎么找到山口的？', nextNodeId: 'ACT5_GU_POSTER' },
    askMore, hangUp,
  ]),
  guCall('ACT5_GU_POSTER', ['她把寻人启事贴到亭子窗上。说右脚鞋尖是蓝线补的。我还叫门卫拿水泡了半天才刮下来。',
    '“许师傅，刚才那段，您倒回去，替我抹了。”'], [askMore, askTerms, hangUp]),
  guCall('ACT5_GU_PAY', ['十四张都有手印。许师傅，您手湿，别去抹那个红印。'], [askMore, pressReceipts, hangUp]),
  guCall('ACT5_GU_GATE', ['铁柜是清源的。东西是寄存的。你看柜门上那张纸。'], [
    { id: 'horn', text: '山口三短一长。你接的是封袋，送的是人。', requiresContradiction: 'gate-exchange', nextNodeId: 'ACT5_GU_BAGS' },
    { id: 'dispatch', text: '十九号前后停车十分钟。这个月怎么提前了？', requiresEvidence: 'DOC-GU-DISPATCH', nextNodeId: 'ACT5_GU_EARLY' },
    { id: 'number', text: '6720319。这个亭的号也在陈默的夹子里。', requiresEvidence: 'CLUE-GATE-NUMBER', nextNodeId: 'ACT5_GU_NUMBER' },
    { id: 'key', text: '门卫的钥匙怎么有两把？', requiresEvidence: 'ITEM-GATE-KEY', nextNodeId: 'ACT5_GU_KEY' },
    { id: 'halves', text: '两半蓝票，章正好拼全。', requiresEvidence: 'ITEM-BLUE-TICKET', nextNodeId: 'ACT5_GU_TICKET' },
    { id: 'phone', text: '这是你从我手里拿走的手机。', requiresEvidence: 'ITEM-PLAYER-PHONE', nextNodeId: 'ACT5_GU_TICKET' },
    { id: 'stub', text: '顾承安。底联上三个字，是你亲手签的。', requiresEvidence: 'DOC-GU-STUB', nextNodeId: 'ACT5_GU_SIGNATURE' },
    pressPa, askMore, hangUp,
  ]),
  guCall('ACT5_GU_BAGS', ['听筒边响了一声笔帽。“袋子封好送来，门卫按斤过秤。我没拆过。”']),
  guCall('ACT5_GU_EARLY', ['十四号的班，派工单也是十四号开的。你看日期，一天都不差。']),
  guCall('ACT5_GU_NUMBER', ['你拨这个号，下一个夜班也会有人接。']),
  guCall('ACT5_GU_KEY', ['配钥匙才两块。你问门卫要票根。']),
  guCall('ACT5_GU_TICKET', ['领回来就把票放进柜里。那一格得留给下一班。']),
  guCall('ACT5_GU_SIGNATURE', ['“底联不出柜。”这是他头一句没带称呼的话。“许师傅，把纸放平。”'], [askMore, pressCarbon, hangUp]),
  guCall('ACT5_GU_CARBON_COPY', ['两张都要。', '听筒里传来纸页合上的声音。“原先只开一联。后来门卫说，光认章不保险。”'],
    [pressReceipts, pressHorn, pressWang, pressPa, askTerms, hangUp]),
  guCall('ACT5_GU_LAST_RECEIPT', ['领款的人也能填到下一栏。', '他清了清嗓子。“请别在电话里念那一栏的抬头。”'], [pressHorn, pressWang, pressPa, askTerms, hangUp]),
  guCall('ACT5_GU_HORN', ['“长的那声落了，才许开门。”他停了停。“我说的是交接封袋的规矩。”'], [pressWang, pressPa, askTerms, hangUp]),
  guCall('ACT5_GU_WANG_RECORDING', ['他说到白雾了？', '暖风还响着。隔了一会儿，顾承安才开口。“请把带子拨回他报姓名的地方。”'], [pressPa, askTerms, hangUp]),
  guCall('ACT5_GU_PA', ['广播和监视屏都断了，也照填。', '“原来有一栏叫本人应答。我让印单子的人把那四个字去了。”'], [askTerms, hangUp]),
  guCall('ACT5_GU_TERMS', ['说一声收到，司机只拿记录仪。您不用冒雨写收条。', '他等着。笔帽已经拔下来了。'], [
    { id: 'refuse_with_records', text: '总账、北阁交接条，还有你签的底联，我都带着。钱退给你。',
      requiresAllEvidence: ['DOC-LEDGER', 'DOC-GU-DISPATCH', 'DOC-GU-STUB'], effect: 'gu_refuse' },
    { id: 'take_money', text: '说收到。把记录仪卸下来。', effect: 'gu_hush' }, hangUp,
  ]),
];
export const EXPANSION_DIALOGUES: Record<string, ExpansionDialogueNode> = Object.fromEntries(expansionNodes.map(n => [n.id, n]));

export function getExpansionDialogueChoices(nodeId: string | null, context: ExpansionDialogueContext): ExpansionDialogueChoice[] {
  if (!nodeId || !Object.hasOwn(EXPANSION_DIALOGUES, nodeId)) return [];
  return EXPANSION_DIALOGUES[nodeId].choices.filter(choice =>
    (!choice.requiresMeiName || context.recordings?.some(id => MEI_WITNESSES.includes(id)))
    && (!choice.requiresShenStance || choice.requiresShenStance === context.shenStance)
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
