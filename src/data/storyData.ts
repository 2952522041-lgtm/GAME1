import type {
  CharacterDossier, ContradictionSpec, DialogueChoice, DialogueNode, DocumentId, DocumentSpec,
  EndingType, EvidenceId, GameState, HidingSpotId, HintTier, PowerZoneId, PowerZoneSpec, RoomId, StoryAct, TapeId, TapeSpec,
} from '../types';

export const STORY_CONSTANTS = {
  dormLockerCode: '1114', archiveCabinetCode: '0419', maxSafeZones: 2,
  trueCulprit: 'CHEN', accompliceSurvivor: 'SHEN',
} as const;

export const BUNKER_RESUME_POINTS: Record<RoomId, [number, number, number]> = {
  'CR-01': [0, 1.65, 2.2], 'COR-02': [12.8, 1.65, 0], 'PWR-03': [10.9, 1.65, 5.3],
  'DOR-04': [16.5, 1.65, 7.55], 'ARC-05': [8.2, 1.65, -6.45],
  'ISO-06': [1.2, 1.65, -8.45], 'DUCT-07': [13.2, 1.65, -7.28],
};

export const HIDING_SPOT_ROOMS = {
  hide_cr_desk: 'CR-01', hide_pwr_tank: 'PWR-03', hide_dorm_bunk: 'DOR-04', hide_arc_cabinet: 'ARC-05',
} as const satisfies Record<HidingSpotId, RoomId>;

export const POWER_ZONES: Record<PowerZoneId, PowerZoneSpec> = {
  ZONE_CORRIDOR: { id: 'ZONE_CORRIDOR', code: '一', name: '总控与主廊', description: '值班桌上三台监视器，和一路照到出口的顶灯。', defaultOn: true },
  ZONE_DORM_ARC: { id: 'ZONE_DORM_ARC', code: '二', name: '宿舍与档案室', description: '医务角的灯和档案桌上的磁带机共用这一路。', defaultOn: false },
  ZONE_ISO: { id: 'ZONE_ISO', code: '三', name: '隔离室与检修道', description: '暗道的灯亮起来，隔离室的门锁才肯松开。', defaultOn: false },
  ZONE_EXIT_VALVE: { id: 'ZONE_EXIT_VALVE', code: '四', name: '地表主闸', description: '给出口的门栓和液压泵送电，还得有人亲手转动手轮。', defaultOn: false },
};
export const POWER_ZONE_LIST = Object.values(POWER_ZONES);

export const CHARACTER_DOSSIERS: CharacterDossier[] = [
  { id: 'CHEN', name: '广播值班人', role: '主廊广播', claimedStatus: '值班桌上亮着通话灯。', knownTraits: '按键旁留着一小块搁拇指的亮皮。', portraitHint: '喇叭口蒙着纱布，人还没露面。' },
  { id: 'SHEN', name: '焊门后的人', role: '东南门内', claimedStatus: '焊门跟地面之间还留着一条缝。', knownTraits: '铁管沿着踢脚线穿过墙去。', portraitHint: '站在门外，只看得见里面一条窄窄的地面。' },
  { id: 'ZHOU', name: '泵房电工', role: '旧班人员', claimedStatus: '交班卡上还缺接班人的签字。', knownTraits: '卡片上的挂绳用旧鞋带接过一截。', portraitHint: '工种那一格是油印的，照片那一格空着。' },
  { id: 'LIN', name: '旧班负责人', role: '待核姓名', claimedStatus: '旧值班簿的封皮还在。', knownTraits: '点名那一页只剩装订孔。', portraitHint: '纸上留着四个相角，底下的纸色浅些。' },
  { id: 'WANG', name: '上一班工人', role: '待核班次', claimedStatus: '上一班的回执还折在派工单背面。', knownTraits: '纸角磨起了毛边。', portraitHint: '回执折起来，刚好遮住签名栏。' },
  { id: 'PLAYER', name: '许明', role: '十一月夜班清场工', claimedStatus: '独自下井，天亮交钥匙领一万五。', knownTraits: '灰夹克刚挂上门钉，喇叭里就有人叫他小心。', portraitHint: '胸前的记录仪是雇主发的，夹子下面露着一小截旧线头。' },
];

interface StoryDocument extends DocumentSpec {
  backUnlocksEvidence?: EvidenceId[];
}

export const DOCUMENTS: Record<DocumentId, StoryDocument> = {
  'DOC-ORDER': {
    id: 'DOC-ORDER', title: '许明的夜班派工单', subtitle: '清源托管 · 2004年11月14日', roomId: 'CR-01', kind: 'paper',
    frontText: [
      '许明，夜班清场一人。天亮交钥匙，领一万五。',
      '顾先生收走手机，又把“灰夹克”描重了一遍。',
    ],
    backText: ['王磊 10/19，赵建国 09/11。两张回执都没人签。'],
    summary: '顾先生的派工单上，许明排第三。', unlocksEvidence: ['DOC-ORDER'],
  },
  'DOC-SLOT-NOTE': {
    id: 'DOC-SLOT-NOTE', title: '焊门底下的纸条', subtitle: '药袋内衬，折了四折', roomId: 'COR-02', kind: 'blood_note',
    frontText: [
      '别念出声。喇叭里的陈默正看着你的鞋。',
      '周海三年前就死在泵房格栅下。去看饭盒。',
      '他叫你封我的门时，别拉闸。沈岚。',
    ],
    backText: ['管子响三下，是我。别让他听见你回敲。'],
    summary: '沈岚叫你去格栅下认饭盒。', unlocksEvidence: ['DOC-SLOT-NOTE'],
  },
  'DOC-PUMP-LOG': {
    id: 'DOC-PUMP-LOG', title: '旧泵房柴油机交班卡', subtitle: '油污搪瓷卡 · 挂绳用旧鞋带接过', roomId: 'PWR-03', kind: 'paper',
    frontText: [
      '老柴油机气缸磨损严重，入冬带不动大负荷。',
      '夜班巡检少开几路灯，负荷太重机子会憋死跳闸。',
      '分线：一主廊、二宿档、三隔离、四地表主闸。',
    ],
    backText: ['周海留字：陈默，抽烟上楼去，我吸入器见底了。'],
    summary: '老柴油机带不动大负荷。挂绳掩着背面的一行字。', unlocksEvidence: ['DOC-PUMP-LOG'],
  },
  'ITEM-ZHOU-REMAINS': {
    id: 'ITEM-ZHOU-REMAINS', title: '格栅下周海的遗物', subtitle: '一直没人来领的饭盒', roomId: 'PWR-03', kind: 'remains',
    frontText: [
      '格栅卡着一截臂骨，袖口还拴着吸入器。',
      '饭盒刻着“周海”。三年前的药条黏在盒底。',
      '掀格栅时，腕骨跟着抬了起来。表停在 23:12。',
    ],
    backText: ['盒底刻着一个歪歪扭扭的“爸”。'],
    summary: '周海死在泵房，腕表停在 23:12。', unlocksEvidence: ['ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD'],
  },
  'ITEM-HARDHAT': {
    id: 'ITEM-HARDHAT', title: '床底的黄色安全帽', subtitle: '宏达机电外包 · 王磊 · 编号 0419', roomId: 'DOR-04', kind: 'hardhat',
    frontText: [
      '床底黄帽裂进帽衬，干血把下巴带粘死了。',
      '帽签印着王磊 10/19。上个月，这里还进过人。',
    ],
    backText: ['孩子画的车蹭花了，帽衬里还粘着荧光粉笔灰。'],
    uvBackText: ['档案柜 0419。我的带子粘在档案桌底。'],
    summary: '王磊十月下来过，帽衬里留有荧光字迹。', unlocksEvidence: ['ITEM-HARDHAT'],
  },
  'DOC-MEDICAL': {
    id: 'DOC-MEDICAL', title: '职工体检与急诊簿', subtitle: '医务角 · 2000至2001年', roomId: 'DOR-04', kind: 'medical',
    frontText: [
      '周海，右手签字。重度哮喘，严禁接触烟尘。',
      '陈默，抽烟成瘾，久咳。右手虎口烫坏，改用左手。',
      '夹着后勤便签：“老周，衣柜新挂锁初始码 1114，记得改。”',
    ],
    backText: ['护士把一截烟头粘在陈默的复诊栏里。'],
    uvBackText: ['门栓上的血掌印吻合陈默的左手。'],
    summary: '周海怕烟，陈默用左手；夹页留着衣柜新锁初始码。', unlocksEvidence: ['DOC-MEDICAL'], uvUnlocksEvidence: ['CLUE-CHEN-LEFT-HAND'],
  },
  'DOC-LETTER': {
    id: 'DOC-LETTER', title: '没寄出去的家书', subtitle: '周海的柜子 · 信纸里面夹着一页日记', roomId: 'DOR-04', kind: 'diary',
    frontText: [
      '秀珍，十一月十四日说好回家换被，别等我。',
      '“白纸”拿活人试镇静剂，沈岚替04号姑娘摘下眼镜，才动手捆人。',
      '林博士要停手，陈默却问顾先生，夜班的也算吗？',
    ],
    backText: ['要是他们说瓦斯泄漏，你就把这封信拿出来。'],
    summary: '周海亲眼见过沈岚把活人绑上隔离椅。', unlocksEvidence: ['DOC-LETTER'],
  },
  'DOC-EXP-LOG': {
    id: 'DOC-EXP-LOG', title: '“白纸”续期观察记录', subtitle: '陈默手记 · 2004年9月至11月补页', roomId: 'ARC-05', kind: 'ledger',
    frontText: [
      '九月，赵建国照广播封闸找手轮，死在椅上。',
      '十月，王磊吸入白雾，活了四十一小时。饭钱照扣。',
      '2004.11.14 23:00，顾先生送到灰夹克一名，已落锁。',
    ],
    backText: ['灰夹克那栏的死因留白，格子已经画好了。'],
    summary: '陈默写完前两人的死期，又记下了你的衣着。', unlocksEvidence: ['DOC-EXP-LOG'],
  },
  'DOC-PHOTO': {
    id: 'DOC-PHOTO', title: '走廊抓拍的拍立得', subtitle: '2001年11月14日 · 23:18', roomId: 'ARC-05', kind: 'polaroid',
    frontText: [
      '走廊是空的。观察窗里，04号被拖掉了一只鞋。',
      '一截看守袖口压住她的脖子，铜扣少了一颗。',
    ],
    backText: ['放大玻璃倒影，按住04号扣紧皮带的人是沈岚。'],
    uvFrontText: ['玻璃照出了胸牌上的“沈岚”，就在04号脸边。'],
    summary: '空走廊的玻璃里映着半张人脸。04号掉了一只鞋。', unlocksEvidence: ['DOC-PHOTO'],
    backUnlocksEvidence: ['CLUE-PHOTO-REFLECTION'], uvUnlocksEvidence: ['CLUE-PHOTO-REFLECTION'],
  },
  'DOC-SCRATCH': {
    id: 'DOC-SCRATCH', title: '隔离椅底的刻痕拓片', subtitle: '从门内侧一直摸到椅底', roomId: 'ISO-06', kind: 'scratch_plate',
    frontText: [
      '椅背后挂着主手轮。椅底的字是仰着拿钉子刻的。',
      '沈岚袖口有04号的血，她求我烧掉旧相片。',
      'DUCT-07 北墙松动水泥板后面，我藏了账本和备轮。',
    ],
    backText: ['王磊，10.20。最后一笔刻到了椅脚底下。'],
    summary: '王磊临死前刻字：DUCT-07 北端松动水泥板后藏着账本与备轮。', unlocksEvidence: ['DOC-SCRATCH', 'CLUE-SCRATCH-STASH'],
  },
  'DOC-LEDGER': {
    id: 'DOC-LEDGER', title: '全员收款凭条与受试者去向总账', subtitle: '清源托管 · 白纸计划 · 暗道夹墙内', roomId: 'DUCT-07', kind: 'ledger',
    frontText: [
      '顾承安拨款。陈默每收一人，领一笔“白纸”津贴。',
      '沈岚连领十四个月封口费，每张都有她的手印。',
      '最后一页，她的名字从领款栏挪进了灭口栏。',
    ],
    backText: ['第一张汇款单上，她写着“给妈过冬”。'],
    summary: '顾承安出钱，陈默观察，沈岚签收封口费。', unlocksEvidence: ['DOC-LEDGER'],
  },
};

export const TAPES: Record<TapeId, TapeSpec> = {
  'TAPE-WANG': {
    id: 'TAPE-WANG', label: '档案桌底 · 王磊的口袋录音', roomId: 'ARC-05', durationSec: 41, speakerMood: 'terrified',
    normalTranscript: '“十九……我叫……”鞋底一响，那口气咽了回去。',
    hintText: '顺着慢放，让他喘完这口气。',
    requiredMode: { speed: 'slow', reverse: false },
    decodedTranscript: '我是王磊，十月十九下井，那个“周海”是陈默！他哄我封了沈岚的门，去椅背拿手轮，门一锁就喷白雾。顾先生每月骗一个外包工来给他试药，快跑！',
    unlocksEvidence: 'CLUE-WANG-TAPE',
  },
  'TAPE-2001': {
    id: 'TAPE-2001', label: '值班室 · 2001年11月14日夜班', roomId: 'ARC-05', durationSec: 32, speakerMood: 'cold',
    normalTranscript: '撬棍倒着擦过地面，哭声缩回喉咙。',
    hintText: '保持原速，从带尾往回听。',
    requiredMode: { speed: 'normal', reverse: true },
    decodedTranscript: '林博士喊：“陈默，你反锁泵房，周海的药还在他兜里！”沈岚抢过灭口单：“怎么连我的名字都有？”撬棍砸下去，林博士的眼镜在地上弹了两下。',
    unlocksEvidence: 'CLUE-2001-TAPE',
  },
};

interface StoryContradiction extends ContradictionSpec {
  alternateEvidenceB?: EvidenceId;
}

export const CONTRADICTIONS: StoryContradiction[] = [
  { id: 'dead-zhou', title: '是谁在替死人交班', evidenceA: 'ITEM-ZHOU-REMAINS', evidenceB: 'DOC-SLOT-NOTE', alternateEvidenceB: 'DOC-LETTER', exposesCharacter: 'CHEN',
    conclusion: '表停在 23:12。周海的骨头还在格栅下，今晚替他应声的是陈默。' },
  { id: 'left-hand-smoker', title: '拿烟的手，插门的手', evidenceA: 'DOC-MEDICAL', evidenceB: 'DOC-EXP-LOG', alternateEvidenceB: 'CLUE-CHEN-LEFT-HAND', exposesCharacter: 'CHEN',
    conclusion: '周海怕烟，用右手。广播里那阵烟咳，倒和改用左手的陈默对得上。' },
  { id: 'monthly-bait', title: '上个月还有人进来', evidenceA: 'ITEM-HARDHAT', evidenceB: 'CLUE-WANG-TAPE', exposesCharacter: 'SPONSOR',
    conclusion: '帽签上的日子和王磊报的一样。他十月十九下井。顾先生十一月又找上了我。' },
  { id: 'fresh-blood-trap', title: '派工簿上第三个人', evidenceA: 'CLUE-BLOOD-TRAIL-UV', evidenceB: 'DOC-ORDER', exposesCharacter: 'CHEN',
    conclusion: '派工单说来清点资产。主廊擦过两道血，拖痕拐进了隔离室。' },
  { id: 'shen-blood-hands', title: '替谁扣上最后一道带子', evidenceA: 'CLUE-PHOTO-REFLECTION', evidenceB: 'DOC-LEDGER', exposesCharacter: 'SHEN',
    conclusion: '沈岚按过04号，又领了十四个月封口费。灭口单上有她，她才敲门。' },
];

type CaseFacts = Pick<GameState, 'discoveredEvidence' | 'solvedContradictions'>;
export const CORE_TRUTHS: {
  id: string;
  title: string;
  summary: string;
  isUnlocked: (state: CaseFacts) => boolean;
  /** After the first discovery, withhold the full conclusion until no question remains. */
  openQuestion: (state: CaseFacts) => string | null;
}[] = [
  {
    id: 'chen_fake', title: '假“周海”', summary: '周海三年前就死在泵房格栅下，喇叭里是右手烫伤的陈默。',
    openQuestion: s => {
      if (!s.discoveredEvidence.includes('CLUE-ZHOU-DEAD') && !s.solvedContradictions.includes('dead-zhou')) {
        return '职工簿上，周海用右手，陈默改用左手。谁在替谁交班？';
      }
      return s.discoveredEvidence.includes('DOC-MEDICAL') ? null : '饭盒上刻着周海的名字。喇叭里那个人用哪只手签字？';
    },
    isUnlocked: s => s.discoveredEvidence.includes('CLUE-ZHOU-DEAD')
      || s.solvedContradictions.includes('dead-zhou') || s.solvedContradictions.includes('left-hand-smoker'),
  },
  {
    id: 'monthly_trap', title: '月度诱杀', summary: '顾先生每月骗一名外包工下井，给陈默当“白纸”活体受试者。',
    openQuestion: s => s.discoveredEvidence.includes('CLUE-WANG-TAPE') ? null : '清场工的派工单还在开。上一班的人去了哪儿？',
    isUnlocked: s => s.discoveredEvidence.includes('CLUE-WANG-TAPE')
      || s.solvedContradictions.includes('monthly-bait') || s.solvedContradictions.includes('fresh-blood-trap'),
  },
  {
    id: 'shen_guilt', title: '看守的手印', summary: '拍立得与总账证明沈岚连领 14 个月封口费，亲手按住过 04 号。',
    openQuestion: s => {
      if (!s.discoveredEvidence.includes('DOC-LEDGER')) return '玻璃倒影里，沈岚正给04号扣皮带。她为什么肯帮我？';
      return s.discoveredEvidence.includes('CLUE-PHOTO-REFLECTION') ? null : '总账里有沈岚的十四个手印。她在站里做过什么？';
    },
    isUnlocked: s => s.discoveredEvidence.includes('CLUE-PHOTO-REFLECTION') || s.discoveredEvidence.includes('DOC-LEDGER'),
  },
];

export interface StoryDialogueChoice extends DialogueChoice {
  requiresAnyEvidence?: EvidenceId[];
  requiresContradiction?: string;
  requiresSeenDialogue?: string;
  minChenTrust?: number;
  maxChenTrust?: number;
  minShenTrust?: number;
  maxShenTrust?: number;
}
interface StoryDialogueNode extends DialogueNode {
  act: StoryAct;
  choices: StoryDialogueChoice[];
  triggersBlackout?: boolean;
}

const releaseMic: StoryDialogueChoice[] = [{ id: 'end', text: '松开通话键。' }];
export const ORDER_BACK_READING_ID = 'ACT2_ORDER_BACK';
const askAboutRide: StoryDialogueChoice = {
  id: 'ask_ride', text: '周师傅，回去能搭送饭的车吗？', minChenTrust: 5, nextNodeId: 'ACT2_CHEN_VAN',
};
function chen(act: StoryAct, id: string, lines: string[], choices = releaseMic): StoryDialogueNode {
  return { id, act, speaker: 'CHEN', speakerLabel: act < 3 ? '“周海”' : '陈默', channel: 'pa_intercom', lines, choices };
}
function shen(act: StoryAct, id: string, lines: string[], choices = releaseMic): StoryDialogueNode {
  return { id, act, speaker: 'SHEN', speakerLabel: '沈岚', channel: act === 1 ? 'slot_whisper' : 'duct_handset', lines, choices };
}

const dialogueNodes: StoryDialogueNode[] = [
  chen(1, 'ACT1_CHEN_INTRO', [
    '许师傅，把记录仪扶正。灰夹克挂破了吧？',
    '我叫周海。你退那两步，我都看着呢。',
  ], [
    { id: 'cooperate', text: '周师傅，从哪儿查？', chenTrustDelta: 5, nextNodeId: 'ACT1_CHEN_WELCOME' },
    { id: 'demand', text: '谁锁的门？', chenTrustDelta: -8, nextNodeId: 'ACT1_CHEN_LOCK' },
    { id: 'silence', text: '等他先说。', nextNodeId: 'ACT1_CHEN_WATCH' },
  ]),
  chen(1, 'ACT1_CHEN_WELCOME', ['上一个也叫我周师傅。东南焊门要是响，别应。'], [
    { id: 'last_key', text: '上一个把钥匙交在哪儿？', nextNodeId: 'ACT1_CHEN_KEY' },
    ...releaseMic,
  ]),
  chen(1, 'ACT1_CHEN_KEY', ['桌角那个搪瓷缸。你也把钥匙放进去，我听一声。']),
  chen(1, 'ACT1_CHEN_LOCK', [
    '沈岚打坏了我的右手，我拿左手插的栓。',
    '小许，你又回头看什么？',
  ]),
  chen(1, 'ACT1_CHEN_WATCH', ['不说话？那我就写，二十三点到岗，无异议。']),
  shen(1, 'ACT1_SHEN_SLOT', [
    '别念出声。泵房格栅底下有个饭盒。',
    '自己看上头的名字，再决定听谁的。',
  ], [
    { id: 'knock_back', text: '回敲三下。', shenTrustDelta: 6, unlocksEvidence: 'DOC-SLOT-NOTE', nextNodeId: 'ACT1_SHEN_ANSWER' },
    { id: 'take_note', text: '踩住纸条，收好。', unlocksEvidence: 'DOC-SLOT-NOTE' },
  ]),
  shen(1, 'ACT1_SHEN_ANSWER', ['第一个也回敲了三下。第二个只敲了两下。'], [
    { id: 'cover_slot', text: '用鞋跟挡一挡，等她收回手。', shenTrustDelta: 3, nextNodeId: 'ACT1_SHEN_SLEEVE' },
    { id: 'end', text: '离开门缝。' },
  ]),
  shen(1, 'ACT1_SHEN_SLEEVE', ['好了。往边上让一点，我袖口挂在焊缝上了。'], [{ id: 'end', text: '等布松了再挪脚。' }]),
  chen(2, 'ACT2_CHEN_PUMP_CALL', [
    '把格栅盖好，小许。',
    '我用左手插着门栓，等你呢。',
  ], [
    { id: 'play_dumb', text: '底下全是烂布。', chenTrustDelta: 10, nextNodeId: 'ACT2_CHEN_RELIEVED' },
    { id: 'test_asthma', text: '哮喘药还在吗？', chenTrustDelta: -15, nextNodeId: 'ACT2_CHEN_EXCUSE' },
    { id: 'accuse', text: '周海在我脚下。陈默，开门。', chenTrustDelta: -40, angerBurst: true, nextNodeId: 'ACT2_CHEN_THREAT' },
    askAboutRide,
  ]),
  chen(2, 'ACT2_CHEN_VAN', ['每月十九号前后，山腰那辆面包车停十分钟。', '你怎么问起回去的车了？'], [
    { id: 'wait_for_me', text: '十分钟，够等一个人上井吗？', nextNodeId: 'ACT2_CHEN_DRIVER' },
    { id: 'zhao_receipt', text: '九月那张回执空着。赵师傅也没搭上车？', requiresEvidence: 'DOC-ORDER', requiresSeenDialogue: ORDER_BACK_READING_ID, nextNodeId: 'ACT2_CHEN_ZHAO' },
    ...releaseMic,
  ]),
  chen(2, 'ACT2_CHEN_DRIVER', ['饭盒一放下，司机就看表。顾先生坐他旁边。']),
  chen(2, 'ACT2_CHEN_RELIEVED', ['烂布就留在底下。我替你填返程那一栏。'], [
    { id: 'turn_order', text: '把派工单翻过来。', requiresEvidence: 'DOC-ORDER', nextNodeId: ORDER_BACK_READING_ID },
    askAboutRide,
    ...releaseMic,
  ]),
  { id: ORDER_BACK_READING_ID, act: 2, speaker: 'SYSTEM', speakerLabel: '派工单背面', channel: 'narration',
    lines: DOCUMENTS['DOC-ORDER'].backText, choices: [
    { id: 'zhao', text: '赵师傅那张，怎么没人来领？', nextNodeId: 'ACT2_CHEN_ZHAO' },
    askAboutRide,
    ...releaseMic,
  ] },
  chen(2, 'ACT2_CHEN_ZHAO', ['他那串车钥匙还压在窗台上。钥匙圈上有个指甲刀。']),
  chen(2, 'ACT2_CHEN_EXCUSE', [
    '井下潮，哮喘早好了。',
    '她还在纸上写了我什么？',
  ], [
    { id: 'medical_signature', text: '领哮喘药的字，是右手签的。', requiresEvidence: 'DOC-MEDICAL', nextNodeId: 'ACT2_CHEN_CHART' },
    ...releaseMic,
  ]),
  chen(2, 'ACT2_CHEN_CHART', ['护士替我签的。那本簿子薄，背页都印上了。'], [
    { id: 'pump_writing', text: '交班卡上那个“海”字，也是护士写的？', requiresEvidence: 'DOC-PUMP-LOG', nextNodeId: 'ACT2_CHEN_WRITING' },
    ...releaseMic,
  ]),
  chen(2, 'ACT2_CHEN_WRITING', ['卡是我替他挂的，字是他自己写的。', '喂，小许？格栅盖好了没有？']),
  chen(2, 'ACT2_CHEN_THREAT', ['饭盒会说话？举高点，让我也听听。'], [
    { id: 'show_hand', text: '门栓上是你的左手血印。', requiresEvidence: 'CLUE-CHEN-LEFT-HAND', triggersBlackout: true, angerBurst: true, nextNodeId: 'ACT3_CHEN_UNMASKED' },
    { id: 'read_lunchbox', text: '盒底那个字，你念。', requiresEvidence: 'ITEM-ZHOU-REMAINS', maxChenTrust: -20, nextNodeId: 'ACT2_CHEN_LUNCHBOX' },
    { id: 'end', text: '扣上格栅，放开通话键。' },
  ]),
  chen(2, 'ACT2_CHEN_LUNCHBOX', ['拇指挪开。那个“爸”字，你压了一半。']),
  { ...chen(3, 'ACT3_CHEN_UNMASKED', [
    '省得我再学他咳了。',
    '小许，熄灯吧。我亲自来接你。',
  ], [{ id: 'hide', text: '熄灯，找地方藏。' }]), triggersBlackout: true },
  shen(3, 'ACT3_SHEN_HANDSET', [
    '我敲管子才把他引开。他还会回来，别在主廊跑。',
    '许明，你还在吗？',
  ], [
    { id: 'trust', text: '我在。怎么开门？', shenTrustDelta: 12, nextNodeId: 'ACT3_SHEN_HELP' },
    { id: 'ask_2001', text: '那晚你为什么没开门？', shenTrustDelta: -5, nextNodeId: 'ACT3_SHEN_MEMORY' },
    { id: 'confront', text: '椅子上那个姑娘，你还记得吗？', requiresAnyEvidence: ['CLUE-PHOTO-REFLECTION', 'DOC-LEDGER'], shenTrustDelta: -30, angerBurst: true, nextNodeId: 'ACT3_SHEN_ICE' },
  ]),
  shen(3, 'ACT3_SHEN_HELP', ['封北阁，我就能开门。主手轮在隔离椅背后。'], [
    { id: 'hear_him_stop', text: '我跑的时候，他怎么就不走了？', minShenTrust: 6, nextNodeId: 'ACT3_SHEN_FOOTSTEPS' },
    ...releaseMic,
  ]),
  shen(3, 'ACT3_SHEN_FOOTSTEPS', ['他停下来听你鞋底。没声了，他才挨扇门往里照。', '要是东头的管子响了，等他的灯跟过去。'], [
    { id: 'wang_mark', text: '王磊躲到哪儿了？', nextNodeId: 'ACT3_SHEN_NAIL' },
    ...releaseMic,
  ]),
  shen(3, 'ACT3_SHEN_NAIL', ['他留的字在椅底。手顺着椅脚往里摸，站着看不见。']),
  shen(3, 'ACT3_SHEN_MEMORY', [
    '周海一直喊秀珍。我两只手都占着。',
    '一只手拿勺子。另一只……',
  ], [
    { id: 'letter', text: '周海写给秀珍，说你还替姑娘摘了眼镜。', requiresEvidence: 'DOC-LETTER', nextNodeId: 'ACT3_SHEN_LENSES' },
    { id: 'lin_glasses', text: '旧带子里响了两下。林博士的眼镜呢？', requiresEvidence: 'CLUE-2001-TAPE', nextNodeId: 'ACT3_SHEN_GLASSES' },
    { id: 'three_years', text: '这道门，你等了三年？', nextNodeId: 'ACT3_SHEN_THREE_WINTERS' },
    ...releaseMic,
  ]),
  shen(3, 'ACT3_SHEN_LENSES', ['眼镜叠好搁在窗台上。我怕她一挣，碎片扎进我手心。']),
  shen(3, 'ACT3_SHEN_GLASSES', ['扫起来只剩半边。镜腿上缠的黑线，挂在簸箕边上。']),
  shen(3, 'ACT3_SHEN_THREE_WINTERS', ['头一年我还把被子叠好，怕来接的时候手慢。', '后来送饭的口又焊过一回。刚够推个饭盒。']),
  shen(3, 'ACT3_SHEN_ICE', ['她叫小梅。鞋是我捡的，带子也是我扣的。'], [
    { id: 'mei_surname', text: '我要记名字。她姓什么？', maxShenTrust: -20, nextNodeId: 'ACT3_SHEN_REGISTER' },
    ...releaseMic,
  ]),
  shen(3, 'ACT3_SHEN_REGISTER', ['我只听人叫过她小梅。签领鞋袜那页，我填的是零四。']),
  chen(4, 'ACT4_FINAL_STANDOFF_CHEN', [
    '封她那道闸，小许。',
    '你领手机的半张票，还在我手里。',
  ], [
    { id: 'terms', text: '封她的门，你就放我走？', nextNodeId: 'ACT4_CHEN_BARGAIN' },
    { id: 'dead_zhou', text: '周海的表，为什么停在 23:12？', requiresContradiction: 'dead-zhou', chenTrustDelta: -10, nextNodeId: 'ACT4_CHEN_WATCH' },
    { id: 'left_hand', text: '代签时，你用哪只手？', requiresContradiction: 'left-hand-smoker', nextNodeId: 'ACT4_CHEN_SIGNATURE' },
    { id: 'monthly', text: '下个月顾先生送谁？', requiresContradiction: 'monthly-bait', angerBurst: true, nextNodeId: 'ACT4_CHEN_MONTHLY' },
    { id: 'third_name', text: '派工单前两个人呢？', requiresContradiction: 'fresh-blood-trap', nextNodeId: 'ACT4_CHEN_ORDER' },
  ]),
  chen(4, 'ACT4_CHEN_BARGAIN', ['你只用拉一道闸。你跟她沾亲吗？'], [
    { id: 'yellow_hat', text: '床底下那顶黄帽子，你也叫他戴着去拉闸？', requiresEvidence: 'ITEM-HARDHAT', nextNodeId: 'ACT4_CHEN_HAT' },
    { id: 'meal_money', text: '你记了王磊四十一小时。饭钱扣几顿？', requiresEvidence: 'DOC-EXP-LOG', nextNodeId: 'ACT4_CHEN_MEALS' },
    ...releaseMic,
  ]),
  chen(4, 'ACT4_CHEN_HAT', ['他摘帽子总用两只手，怕把里头画的小车蹭掉。'], [
    { id: 'wang_tape', text: '带子里，他最后叫的是谁？', requiresEvidence: 'CLUE-WANG-TAPE', nextNodeId: 'ACT4_CHEN_TAPE_END' },
    ...releaseMic,
  ]),
  chen(4, 'ACT4_CHEN_TAPE_END', ['放到头也没用。他最后动了动嘴，隔着玻璃我没听见。']),
  chen(4, 'ACT4_CHEN_MEALS', ['碗一摆就得记钱。第三顿，盖子都没揭。']),
  chen(4, 'ACT4_CHEN_WATCH', ['表是他敲格栅敲碎的。最后那几下，我听着呢。'], [
    { id: 'last_knock', text: '隔着格栅，也听得清？', nextNodeId: 'ACT4_CHEN_LAST_KNOCK' },
    ...releaseMic,
  ]),
  chen(4, 'ACT4_CHEN_LAST_KNOCK', ['前头是表扣碰铁。后来他拿手掌拍，我得贴着门才听得见。']),
  chen(4, 'ACT4_CHEN_SIGNATURE', ['右手压纸角，左手签周海。你也要一张？'], [
    { id: 'wrong_name', text: '签错过自己的名字吗？', nextNodeId: 'ACT4_CHEN_ERASURE' },
    ...releaseMic,
  ]),
  chen(4, 'ACT4_CHEN_ERASURE', ['拿刀片刮过一次。把那页对着灯举，薄的地方是个陈字。']),
  chen(4, 'ACT4_CHEN_MONTHLY', ['录着呢？带给顾承安。山口铁柜第三格有他的底联。'], [
    { id: 'your_copy', text: '你自己那一联呢？', nextNodeId: 'ACT4_CHEN_CARBON' },
    ...releaseMic,
  ]),
  chen(4, 'ACT4_CHEN_CARBON', ['垫过烟缸。有个焦印，不碍着认名字。']),
  chen(4, 'ACT4_CHEN_ORDER', ['赵师傅有辆车，王师傅有个儿子。你给谁留话？'], [
    { id: 'write_home', text: '我留的号码，你记在哪儿？', nextNodeId: 'ACT4_CHEN_NUMBER' },
    ...releaseMic,
  ]),
  chen(4, 'ACT4_CHEN_NUMBER', ['你念慢点。前两个人的号码还在，下面有个空行。']),
  shen(4, 'ACT4_FINAL_STANDOFF_SHEN', ['把听筒拿近点。我给你的头一张纸，哪句骗了你？'], [
    { id: 'promise', text: '封了北阁，你带我出去？', nextNodeId: 'ACT4_SHEN_PROMISE' },
    { id: 'purge', text: '看到自己的名字才怕了？', requiresEvidence: 'CLUE-2001-TAPE', nextNodeId: 'ACT4_SHEN_LIST' },
    { id: 'paid_guard', text: '十四张收据，你签了几张？', requiresContradiction: 'shen-blood-hands', shenTrustDelta: -25, angerBurst: true, nextNodeId: 'ACT4_SHEN_RECEIPT' },
  ]),
  shen(4, 'ACT4_SHEN_PROMISE', ['算数。出了井口往雨里走，别回头找我。'], [
    { id: 'one_shoe', text: '相片里少了一只鞋。你见过另一只？', requiresEvidence: 'DOC-PHOTO', nextNodeId: 'ACT4_SHEN_SHOE' },
    { id: 'burn_photo', text: '椅底刻着，你叫王磊烧什么？', requiresEvidence: 'DOC-SCRATCH', nextNodeId: 'ACT4_SHEN_ASH' },
    { id: 'gu_promise', text: '你按下头一个手印时，顾承安怎么说的？', requiresEvidence: 'DOC-LEDGER', nextNodeId: 'ACT4_SHEN_REMITTANCE' },
    ...releaseMic,
  ]),
  shen(4, 'ACT4_SHEN_SHOE', ['白布的，脚尖拿蓝线补过。扫地的时候我绕着它走。']),
  shen(4, 'ACT4_SHEN_ASH', ['那张相片。他拿的是半截粉笔，我当他在摸火柴。']),
  shen(4, 'ACT4_SHEN_REMITTANCE', ['他说钱给我妈捎去，开春就接我回家。'], [
    { id: 'did_it_arrive', text: '你妈回过信吗？', nextNodeId: 'ACT4_SHEN_THUMB' },
    ...releaseMic,
  ]),
  shen(4, 'ACT4_SHEN_THUMB', ['信一封没来。印泥倒换过两盒。']),
  shen(4, 'ACT4_SHEN_LIST', ['前头那些名字都是我念的。念到自己，我才喊。']),
  shen(4, 'ACT4_SHEN_RECEIPT', ['十四张都是我签的。别跟小梅她妈提那双鞋。'], [
    { id: 'keep_receipts', text: '那我带哪一张给她？', maxShenTrust: -20, nextNodeId: 'ACT4_SHEN_FOURTEENTH' },
    ...releaseMic,
  ]),
  shen(4, 'ACT4_SHEN_FOURTEENTH', ['随你。最后一张的指印浅，我在裤缝上擦过手。']),
  chen(4, 'ACT4_SEALED_SHEN', [
    '勺柄都夹弯了，她推不开。',
    '听见泵响就往前走，我给你留了门。',
  ]),
  shen(4, 'ACT4_SEALED_CHEN', [
    '北阁锁死了，快走。',
    '拿上小窗里那盒带子，王磊的声音我也录了。',
  ]),
  { id: 'ACT4_SEALED_BOTH', act: 4, speaker: 'SYSTEM', speakerLabel: '许明的记录仪', channel: 'narration', lines: [
    '陈默隔门喊：“顾承安给的十四张收条，你都留着？”',
    '“我签看押，你签观察。”她话音刚落，头顶的检修板响了。',
  ], choices: [{ id: 'end', text: '走向地表主闸。' }] },
];

export const DIALOGUES: Record<string, StoryDialogueNode> = Object.fromEntries(dialogueNodes.map(node => [node.id, node]));

interface EvidenceCard { id: EvidenceId; title: string; category: string; roomId: RoomId; detail: string }
function documentCard(id: DocumentId): EvidenceCard {
  const doc = DOCUMENTS[id];
  return { id, title: doc.title, category: id.startsWith('ITEM-') ? '实物' : '书证', roomId: doc.roomId, detail: doc.summary };
}
function tapeCard(id: TapeId): EvidenceCard {
  return { id, title: TAPES[id].label, category: '录音', roomId: TAPES[id].roomId, detail: TAPES[id].normalTranscript };
}
function clue(id: EvidenceId, title: string, roomId: RoomId, detail: string): EvidenceCard {
  return { id, title, category: '检验', roomId, detail };
}
export const EVIDENCE_CATALOG: Record<EvidenceId, EvidenceCard> = {
  'DOC-ORDER': documentCard('DOC-ORDER'), 'DOC-SLOT-NOTE': documentCard('DOC-SLOT-NOTE'),
  'DOC-PUMP-LOG': documentCard('DOC-PUMP-LOG'), 'ITEM-ZHOU-REMAINS': documentCard('ITEM-ZHOU-REMAINS'),
  'ITEM-HARDHAT': documentCard('ITEM-HARDHAT'), 'DOC-MEDICAL': documentCard('DOC-MEDICAL'),
  'DOC-LETTER': documentCard('DOC-LETTER'), 'DOC-EXP-LOG': documentCard('DOC-EXP-LOG'),
  'DOC-PHOTO': documentCard('DOC-PHOTO'), 'DOC-SCRATCH': documentCard('DOC-SCRATCH'), 'DOC-LEDGER': documentCard('DOC-LEDGER'),
  'TAPE-WANG': tapeCard('TAPE-WANG'), 'TAPE-2001': tapeCard('TAPE-2001'),
  'CLUE-BLOOD-TRAIL-UV': clue('CLUE-BLOOD-TRAIL-UV', '擦到门前就停的血印', 'COR-02', '两道血印拐进隔离室。门槛上那块还湿着。'),
  'CLUE-ZHOU-DEAD': clue('CLUE-ZHOU-DEAD', '周海没有离开格栅', 'PWR-03', DOCUMENTS['ITEM-ZHOU-REMAINS'].summary),
  'CLUE-WANG-TAPE': clue('CLUE-WANG-TAPE', '王磊亲口叫出了陈默的名字', 'ARC-05', TAPES['TAPE-WANG'].decodedTranscript),
  'CLUE-2001-TAPE': clue('CLUE-2001-TAPE', '被倒录的最后一次交班', 'ARC-05', TAPES['TAPE-2001'].decodedTranscript),
  'CLUE-PHOTO-REFLECTION': clue('CLUE-PHOTO-REFLECTION', '玻璃里给04号扣皮带的人', 'ARC-05', DOCUMENTS['DOC-PHOTO'].backText[0]),
  'CLUE-CHEN-LEFT-HAND': clue('CLUE-CHEN-LEFT-HAND', '门栓上的左手血印', 'DOR-04', '门栓上是陈默的左掌，周海一直用右手签名。'),
  'CLUE-SCRATCH-STASH': clue('CLUE-SCRATCH-STASH', '王磊够到过的松板', 'ISO-06', DOCUMENTS['DOC-SCRATCH'].summary),
};

export const HINT_TIERS: HintTier[] = [
  { id: 'lockdown', act: 1, title: '门响之后', tier1: '先看看值班桌上派给谁的活。', tier2: '把派工单翻过来，纸背还有两行名字。', tier3: '走进主廊，听完三下敲击，到焊门脚边拾那张纸。' },
  { id: 'two_workers', act: 2, title: '谁在替周海说话', tier1: '字条说周海有个舍不得扔的饭盒。', tier2: '揭开泵房格栅，再去宿舍翻职工体检簿。领药的人亲手签过字。', tier3: '体检簿夹页上写着衣柜码 1114。柜里有家书和钥匙。再拿紫灯照体检簿背页，到话筒前问那个左手印。' },
  { id: 'blackout', act: 3, title: '灯灭以前，灯灭以后', tier1: '黄帽衬里有人用粉笔给下一个工人留了话。', tier2: '档案桌下藏着王磊的带子。给档案室送电，顺着把它慢放。旧值班带要用原速倒放。', tier3: '听到撬棍就熄灯，别跑。蹲进侧室，避开门口那一条亮地。等他敲完门走回北阁。' },
  { id: 'bulkheads', act: 4, title: '一人把着一道门',
    tier1: '检修道里还有一部听筒。主廊顶上，那截梯子跟着脚步晃。',
    tier2: '给隔离室送电，椅背后挂着主手轮。提灯人巡过梯脚时，他下来的梯子还垂着。',
    tier3: '趁梯子垂着上北阁，或等脚步回去，拉开主廊检修牌后的环再上。回到井下，选闸落锁，给地表主闸送电，把手轮装回出口。' },
  { id: 'both_signatures', act: 4, title: '谁领过另一份钱',
    tier1: '相片的窗玻璃能映出人。北阁桌上也有人拿薄纸垫着写过字。',
    tier2: '用钥匙或帽衬里的 0419 开档案柜。相片翻面，隔离椅摸椅底。活页夹背页上有个亭顶的压痕。',
    tier3: '沿椅底刻痕到暗道北端，推松板取总账和备轮。拿齐指认两人的物证，可落双闸。用紫灯照活页夹背面，亭内的电话、柜子和松脊都标在图上。' },
];

export const ENDING_SCENES: Record<Exclude<EndingType, 'none'>, { title: string; lines: string[] }> = {
  true_dawn_escape: { title: '破晓逃生', lines: ['手轮在最后半圈忽然轻了。EXIT-00 外面下着冷雨，第一滴落进许明嘴里，有一点泥腥气。', '他把王磊的带子塞进夹克最里面。身后，沈岚赤脚踩过水沟，穿进林子。等他回过头，树枝还在往下滴水。'] },
  bad_freed_killer: { title: '放虎归山 · 下一张白纸', lines: ['出口开了一道，恰好够一个人进夹廊。背后的门先锁住了。陈默亲自从另一边把灰夹克的领子理好，隔着门退了一步。', '白色镇静雾漫过领手机的蓝票。许明听见井口接通了电话。陈默说：“顾先生，这个月这一张可以撕了。”'] },
  secret_seal_both: { title: '全员清算', lines: ['两道闸都落了锁。许明摇开 EXIT-00，独自跨进晨雨，这才敢按停胸前的记录仪。', '井下带出来的物证都在夹克里。要是能打通电话，他还有一个名字要报：顾承安。'] },
  bad_killed_underground: { title: '第七具无名尸', lines: ['第二次，许明没能从那只手底下钻出去。记录仪从夹克上扯落，镜头正对着自己刚才藏过的那扇门。', '陈默蹲下来把镜头扶正。片尾只录到他的膝盖，还有一句平平常常的交班话：“灰夹克一件，口袋里半张蓝票。”'] },
};
