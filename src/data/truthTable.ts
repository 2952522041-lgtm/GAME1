import type {
  CircuitId, CircuitSpec, ContradictionSpec, DocumentId, DocumentSpec, EvidenceId,
  HintTier, RoomId, StaffProfile, TapeId, TapeSpec,
} from '../types';

// These records are also handed to the inspection and terminal interfaces.
function freezeCatalog<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object' && !Object.isFrozen(child)) freezeCatalog(child);
  }
  return Object.freeze(value);
}

export const TRUTH_CONSTANTS = Object.freeze({
  culprit: 'CHEN-02',
  trueTimestamp: '23:17',
  anchorCircuit: 'CHAMBER_AMP',
  evidenceBoxCode: '4927',
  targetFreqHz: 42.5,
  anomalyPhaseDeg: 60,
  cancelPhaseDeg: 240,
  constructivePhaseDeg: 60,
  targetHarmonicRatio: 1.5,
  safeBudgetKw: 18.0,
  warnBudgetKw: 18.0,
  overloadBudgetKw: 20.0,
} as const);

export const CIRCUITS = freezeCatalog<Record<CircuitId, CircuitSpec>>({
  CTRL_CORE: {
    id: 'CTRL_CORE', code: 'C-01', name: '总控终端与示波器', kw: 5.0, defaultOn: true,
    description: '总控室审计机、双踪示波器及反相合成器的基准电源。',
  },
  CORRIDOR_LIGHT: {
    id: 'CORRIDOR_LIGHT', code: 'C-02', name: '主廊照明与气密传感器', kw: 3.5, defaultOn: true,
    description: '主廊日光灯组及门框压差指示。分闸后仅保留蓄光疏散标记。',
  },
  ARCHIVE_DECK: {
    id: 'ARCHIVE_DECK', code: 'C-03', name: '档案室磁带分析仪与照明', kw: 4.5, defaultOn: false,
    description: '档案室磁带机、分析滤波器与检验台灯共用此路。',
  },
  CHAMBER_LOCK: {
    id: 'CHAMBER_LOCK', code: 'C-04', name: '静音舱气密门锁与内照明', kw: 5.5, defaultOn: false,
    description: '为观察廊内门电磁锁与舱内检修灯供电。合闸后可通行。',
  },
  CHAMBER_AMP: {
    id: 'CHAMBER_AMP', code: 'C-05', name: '静音舱共振功放回路', kw: 7.5, defaultOn: false,
    description: '接换能椅下的环形发射阵列。面板额定值为连续负载。',
  },
  AIRLOCK_HYDRO: {
    id: 'AIRLOCK_HYDRO', code: 'C-06', name: '地表撤离主闸液压系统', kw: 6.0, defaultOn: false,
    description: 'EXIT-00 油泵与均压阀。压力就绪后须在门旁手动启闸。',
  },
});

export const CIRCUIT_LIST = Object.freeze(Object.values(CIRCUITS));

export const STAFF_PROFILES = freezeCatalog<StaffProfile[]>([
  {
    id: 'LIN-01', name: '林致远', role: '首席声学研究员', clearance: '甲级 · 试验签发',
    bio: '负责回授相位标定。每次空椅试验均在原纸上签两个字母，以便剔除自己的呼吸声。十一月十四日的签字留在冷却井交接联上。',
  },
  {
    id: 'CHEN-02', name: '陈默', role: '信号与磁带工程师', clearance: '乙级 · 录音与维护终端',
    bio: '管理副轨录音与检修作业牌。按例在每卷带首报工号、带速和空椅状态。第九卷带尾又报了一次空椅，声音离话筒近了许多。',
  },
  {
    id: 'ZHOU-03', name: '周海', role: '配电与冷却技师', clearance: '乙级 · 配电隔离',
    bio: '保管纸带记录仪的铅封钳。交班先验墨囊，再验冷却压力。他在峰值下压了一枚指甲印，怕换班的人把那一笔当成漏墨。',
  },
  {
    id: 'SHEN-04', name: '沈岚', role: '夜间安保值班员', clearance: '丙级 · 门岗与物证封存',
    bio: '负责双人隔离挂牌和磁带封存。巡更本按实到人数落笔。末页“应答”栏有五道短划，签退栏只有四个姓名。',
  },
]);

export const DOCUMENTS = freezeCatalog<Record<DocumentId, DocumentSpec>>({
  'DOC-01': {
    id: 'DOC-01', roomId: 'CR-01', kind: 'paper', title: '冷却井隔离值班簿',
    subtitle: '总控留存联 · 二〇〇一年十一月十四日夜班 · 第 47 页',
    frontText: [
      '23:05　回水压低。林致远、周海进 PWR-03 查漏。沈岚在唯一出入口外挂机械隔离锁，钥匙由门岗保管。',
      '23:09　周从传话孔报：林的工牌掉进变压器地沟，压在格栅下面。带电，交下班停机取。沈记。',
      '23:14　井内报数：进水十七度，回水十九度。林报，周复诵。门外验锁，铅丝未动。',
      '23:25　回水稳。沈开锁，林、周同出。实到二人，实出二人。手签：林致远／周海／沈岚。',
    ],
    backText: [
      '白联随班送总控装订，蓝联留门岗。两联骑缝印“七站值更”。本页时刻按站内母钟报时填写。',
      '林在签退线下补了一句：格栅底下那张还在，取时不要把字擦掉。',
    ],
    summary: '隔离锁从 23:05 至 23:25 由沈岚保管。23:14 林、周均在井内应答，林的工牌此前已掉进格栅。',
    unlocksEvidence: ['DOC-01'],
  },
  'DOC-02': {
    id: 'DOC-02', roomId: 'COR-02', kind: 'paper', title: '检修柜钥匙借用通知',
    subtitle: '设备科便笺 11-14 乙 · 主廊读卡器旁张贴',
    frontText: [
      '林工：检修柜钥匙先借你。档案室灰色物证箱已换四位号码，照你工牌背面的紫外编号，从左往右拨。',
      '我用检漏荧光笔写的，日光灯底下看不见。把工牌翻过来，用三六五纳米检验灯照穿绳孔下方。周海，十四日中班。',
    ],
    backText: [
      '库管收条：机械拨轮不接门禁线。箱内封存副轨校验带和换能器接线蓝图各一件。取出后在封皮上记时。',
    ],
    summary: '周海借钥匙时把物证箱的新号码写在林致远工牌背面。须翻面，用 365 nm 紫外光读四位数。',
    unlocksEvidence: ['DOC-02'],
  },
  'DOC-03': {
    id: 'DOC-03', roomId: 'PWR-03', kind: 'strip_chart', title: '双笔功率记录纸带',
    subtitle: '配电井工作台 · 仪号 W-17 · 铅封 061 完整',
    frontText: [
      '2001.11.14　上笔：C-05／CHAMBER_AMP 电压、电流变送器乘积，满幅 25 kW。下笔：母钟每秒一短划，整分一长划。',
      '23:14 长划　上笔平，7.5 kW。23:16 末划　仍平。23:17 长划前沿　上笔陡升至 22.4 kW，随后回落。峰尖有周海指甲压痕。',
      '纸宽六十毫米，走纸每秒二毫米。峰宽不足一格；这是瞬态，未到母线过载脱扣的六秒延时。',
    ],
    backText: [
      '周海／沈岚封存：连续纸无接头，两笔同轴走纸。仪表只接测量线和硬线秒脉冲，未引终端数据线。',
    ],
    uvBackText: ['荧光校验记号　23:00 对母钟，时差小于半格。上笔端子实追至 C-05，增益复核 1.00。周海。'],
    summary: '独立纸带把 C-05 的 22.4 kW 瞬态钉在 23:17 长划上。23:14 同路平稳，纸带与门禁终端无数据连接。',
    unlocksEvidence: ['DOC-03'],
  },
  'DOC-04': {
    id: 'DOC-04', roomId: 'ARC-04', kind: 'paper', title: '第九号试验现场封存单',
    subtitle: '保卫科内件 · 2001.11.15 凌晨 · 沈岚手填',
    frontText: [
      '乙卷转自档案台双道监听原带。左道接检修席话筒，右道接静音舱门封压合双音及母钟整分报时。门封双音仅在压条到位时响。',
      '转录时原机误用倍速放音，匣机仍按常速录入，故乙卷语速加倍。请半速正放并接监听带通，分开电机噪声与人声。',
      '带首陈默照例报“信号席，陈零二”。中段说话之前，也有他用指节敲话筒的两声。留带首供比听。',
    ],
    backText: [
      '门禁清单与维护流水分存。总控打印清单只出表层；核对补录，须翻 ACCESS_LOG 末尾的事务流水。',
      '次日零时盘点，观察椅束带仍扣在最短一档。封存人未解开。',
    ],
    summary: '乙卷把检修席话筒、实舱门封和母钟录在同一盘上。带首有陈默工号，可同中段人声比听。',
    unlocksEvidence: ['DOC-04'],
  },
  'DOC-05': {
    id: 'DOC-05', roomId: 'ARC-04', kind: 'blueprint', title: '环形换能器接线蓝图',
    subtitle: '图号 S07-H/5 · 1998 初绘，2001 校改 · 物证箱存底',
    frontText: [
      '图签：C-05／CHAMBER_AMP → 椅下铜环。额定载频 42.5 Hz。基音、上分音分路驱动，末级共用极性换向。',
      'A 通道取样点在铜环回授端。检修席“零度”刻盘以送出端为准，回授相位以舱内实测铭牌为准。',
      '消音步骤（校改）：A、B 两道单独有效值调等。B 通道频率、分音比各对准 A，将两支路同时反极性，即在实测相位上加 180°。同相则叠加。',
    ],
    backText: [
      '验收附注：达到反相锁定，储能保持器即接管两路基准。断开 C-05 后保持九十秒，足供 C-06 油泵启闸。',
      '红铅笔改过一字：“载荷”原写“受试人”。图纸其余尺寸照旧。',
    ],
    summary: 'C-05 直驱铜环。以 42.5 Hz 和实测分音比合成两路，在铜环回授相位上加 180° 可抵消。储能延时 90 秒。',
    unlocksEvidence: ['DOC-05'],
  },
  'DOC-06': {
    id: 'DOC-06', roomId: 'ANE-05', kind: 'metal_plate', title: '铜环回授标定铭牌',
    subtitle: '舱内换能椅 · 黄铜翻检牌 · 设备序号 H-05',
    frontText: [
      '七号站仪表室　一九九八年制　H-05　实测端 A',
      '2001.11.13 复验。正面基频钢印 42.5 Hz。分音与相位刻在荧光清漆下，翻牌验两面，测点以环内为准。',
    ],
    backText: ['验收铳印：林／周。下沿有一行很浅的划痕，末笔划出铜面。'],
    uvFrontText: ['清漆下细刻　实测分音／基音 = 3:2　基准载频 42.5 Hz。'],
    uvBackText: [
      '同批细刻　送出端 0°　环内 A 通道 +60°。测量时椅上无人。',
      '最后一行用针刮成：“我已把话筒拔了。请把下一声也记作空椅。”',
    ],
    summary: 'H-05 是铜环本体的回授标定牌，基频钢印仍清楚。正反两面的荧光刻线须合读。',
    unlocksEvidence: ['DOC-06'], uvUnlocksEvidence: ['CLUE-PLATE-UV'],
  },
  'ITEM-BADGE': {
    id: 'ITEM-BADGE', roomId: 'PWR-03', kind: 'badge', title: '格栅下的林致远工牌',
    subtitle: '配电井变压器地沟 · 配发号 01-114',
    frontText: [
      '七号地下监测站　林致远　首席声学研究员　LIN-01。相片覆膜左下有旧折白。',
      '夹簧已脱出。卡沿压着一条同格栅宽的锈印，照片面粘有蓝色冷却液干痕。',
    ],
    backText: ['遗失请交值班岗。穿绳孔下有四个极淡的笔尖凹点。'],
    uvBackText: ['检漏笔荧光字　4927　／周。末笔压在旧锈印下面。'],
    summary: '在值班簿记载的位置取到 LIN-01 原卡。夹簧断裂，背面穿绳孔下可见笔压痕。',
    unlocksEvidence: ['ITEM-BADGE'], uvUnlocksEvidence: ['CLUE-BADGE-UV'],
  },
});

export const TAPES = freezeCatalog<Record<TapeId, TapeSpec>>({
  'TAPE-A': {
    id: 'TAPE-A', label: '甲卷 · 总控空载基准', roomId: 'CR-01', durationSec: 34,
    normalTranscript: '纸签写“原速正放”。通风机的宽带噪声压住短促的报数，尾部有一段连续低音。',
    processedHint: '带盒内侧印着监听带通的接线图。速度和方向均沿用带头箭头。',
    requiredFilter: { reverse: false, halfSpeed: false, bandpass: true },
    decodedTranscript: '“总控复读频率计：四十二点五赫兹。”报数后低音保持。A 通道基频游标在 42.5 Hz 连续八周期重合。',
    carrierHz: 42.5, unlocksEvidence: 'CLUE-TAPE-A-FREQ',
  },
  'TAPE-B': {
    id: 'TAPE-B', label: '乙卷 · 档案检修席双道监听', roomId: 'ARC-04', durationSec: 48,
    normalTranscript: '两声敲击，尖细的急促人声埋在卷盘电机声里。右道末尾有一声长音，表针撞了限位。',
    processedHint: '封存单注明该匣为倍速转录。正向半速，接通监听带通，再比带首和中段的嗓音。',
    requiredFilter: { reverse: false, halfSpeed: true, bandpass: true },
    decodedTranscript: '带首：“信号席，陈零二。”比听注记：陈默／CHEN-02。同一人敲两下：“借林博士的卡刷开测试记录……我复制的是他的卡。补到十四分。相位锁到零度，别让它消掉。”刻盘读数记作 0°。右道先响 ANE-05 气动门封的双音，紧接母钟报 23:17，功放过载声压满整道。',
    carrierHz: 42.5, unlocksEvidence: 'CLUE-TAPE-B-VOICE',
  },
  'TAPE-C': {
    id: 'TAPE-C', label: '丙卷 · 铜环副轨回读', roomId: 'ARC-04', durationSec: 39,
    normalTranscript: '盒签贴在带尾。两条低音持续拍动，读数的人每个字都先收尾再起音。',
    processedHint: '尾引带朝外，副轨反录。按原速倒放，接分析带通，听两支音之间的报数。',
    requiredFilter: { reverse: true, halfSpeed: false, bandpass: true },
    decodedTranscript: '反录校验：“基音 42.5 Hz，上分音 63.75 Hz，三比二，3:2。单断 C-05，环内两支音同时失载；复电同时回来。声锚确认 CHAMBER_AMP。”最后报的是空椅零位。',
    carrierHz: 42.5, harmonicRatio: 1.5, unlocksEvidence: 'CLUE-TAPE-C-HARMONIC',
  },
});

export interface TerminalLogEntry {
  time: string;
  source: string;
  message: string;
  evidenceId?: EvidenceId;
}

export const TERMINAL_LOGS = freezeCatalog<Record<'ACCESS_LOG' | 'VOLT_LOG' | 'ECHO_09_REPORT', TerminalLogEntry[]>>({
  ACCESS_LOG: [
    { time: '23:05:00', source: 'GATE-DESK', message: 'PWR-03 / ISOLATE　门岗手录。隔离锁钥匙未签出。' },
    { time: '23:14:00', source: 'CR-COR', message: 'ROW 0714 / ACCEPT　持证 LIN-01，目的门 ANE-05。显示时间取自通行表。', evidenceId: 'LOG-SWIPE-2314' },
    { time: '23:25:00', source: 'GATE-DESK', message: 'PWR-03 / RELEASE　门岗验封开锁，两人签退。' },
    { time: '23:16:42', source: 'ARC-04', message: '底页 · TXN 0381 / OVERRIDE_MAINT　SERVICE TOKEN=CHEN-02；重写 ROW 0714，卡号 LIN-01，显示时刻回填 23:14。维护流水顺序追加。', evidenceId: 'LOG-OVERRIDE-2316' },
  ],
  VOLT_LOG: [
    { time: '23:14:00', source: 'METER/C-05', message: 'CHAMBER_AMP　7.5 kW；锁存器清。' },
    { time: '23:16:59', source: 'METER/C-05', message: 'CHAMBER_AMP　7.5 kW；收到母钟秒脉冲。' },
    { time: '23:17:00', source: 'METER/C-05', message: 'PEAK LATCH　CHAMBER_AMP　22.4 kW。柜侧峰值寄存器只读镜像，对照 W-17 同秒双笔长划。', evidenceId: 'LOG-VOLT-2317' },
    { time: '23:17:01', source: 'METER/C-05', message: '7.5 kW　瞬态已过，热延时未动作。' },
  ],
  ECHO_09_REPORT: [
    { time: '22:50:00', source: 'ECHO-09/试验单', message: '2001-11-14　空椅复测。送出端清零；环内回授另按 H-05 铜牌验相。' },
    { time: '23:00:00', source: 'CLOCK/对时', message: '纸带秒笔、磁带右道与柜侧峰值锁存器同时验一分长划。误差小于半秒。' },
    { time: '23:26:00', source: 'CR-01/交接', message: '封存通行表、柜侧峰值、磁带原件。撤离复核栏须填责任人、失稳时分及声锚回路。' },
  ],
});

interface EvidenceEntry {
  id: EvidenceId;
  title: string;
  category: '书证' | '实物' | '录音' | '审计' | '检验';
  detail: string;
  roomId: RoomId;
}

function documentEvidence(id: DocumentId): EvidenceEntry {
  const { title, kind, summary, roomId } = DOCUMENTS[id];
  return { id, title, category: kind === 'badge' || kind === 'metal_plate' ? '实物' : '书证', detail: summary, roomId };
}

function tapeEvidence(id: TapeId): EvidenceEntry {
  const { label, normalTranscript, roomId } = TAPES[id];
  return { id, title: label, category: '录音', detail: normalTranscript, roomId };
}

export const EVIDENCE_CATALOG = freezeCatalog<Record<EvidenceId, EvidenceEntry>>({
  'DOC-01': documentEvidence('DOC-01'),
  'DOC-02': documentEvidence('DOC-02'),
  'DOC-03': documentEvidence('DOC-03'),
  'DOC-04': documentEvidence('DOC-04'),
  'DOC-05': documentEvidence('DOC-05'),
  'DOC-06': documentEvidence('DOC-06'),
  'ITEM-BADGE': documentEvidence('ITEM-BADGE'),
  'TAPE-A': tapeEvidence('TAPE-A'),
  'TAPE-B': tapeEvidence('TAPE-B'),
  'TAPE-C': tapeEvidence('TAPE-C'),
  'LOG-SWIPE-2314': { id: 'LOG-SWIPE-2314', title: '通行表第 0714 行', category: '审计', roomId: 'CR-01', detail: '23:14 的 ANE-05 放行归在 LIN-01 名下。这一栏记录的是显示时刻。' },
  'LOG-OVERRIDE-2316': { id: 'LOG-OVERRIDE-2316', title: '维护流水第 0381 笔', category: '审计', roomId: 'CR-01', detail: '23:16，ARC-04 的 CHEN-02 作业牌执行 OVERRIDE_MAINT，回填的正是第 0714 行。' },
  'LOG-VOLT-2317': { id: 'LOG-VOLT-2317', title: '柜侧峰值只读镜像', category: '审计', roomId: 'CR-01', detail: '23:17，CHAMBER_AMP 锁存 22.4 kW。配电井 W-17 原纸可复核此值。' },
  'CLUE-BADGE-UV': { id: 'CLUE-BADGE-UV', title: '工牌背面荧光编号', category: '检验', roomId: 'PWR-03', detail: '穿绳孔下显出周海写的 4927。主廊通知指定用此四位数拨开档案室物证箱。' },
  'CLUE-TAPE-A-FREQ': { id: 'CLUE-TAPE-A-FREQ', title: '甲卷基频游标', category: '检验', roomId: 'CR-01', detail: TAPES['TAPE-A'].decodedTranscript },
  'CLUE-TAPE-B-VOICE': { id: 'CLUE-TAPE-B-VOICE', title: '乙卷检修席人声与门封双音', category: '检验', roomId: 'ARC-04', detail: TAPES['TAPE-B'].decodedTranscript },
  'CLUE-TAPE-C-HARMONIC': { id: 'CLUE-TAPE-C-HARMONIC', title: '丙卷反录分音校验', category: '检验', roomId: 'ARC-04', detail: TAPES['TAPE-C'].decodedTranscript },
  'CLUE-PLATE-UV': { id: 'CLUE-PLATE-UV', title: '铜牌双面荧光刻线', category: '检验', roomId: 'ANE-05', detail: '上分音与基音 3:2，环内实测 +60°。末行针痕要求将拔掉话筒后的下一声仍记作空椅。' },
});

export const CONTRADICTIONS = freezeCatalog<ContradictionSpec[]>([
  {
    id: 'alibi', title: '门锁两侧的同一个人', evidenceA: 'DOC-01', evidenceB: 'LOG-SWIPE-2314',
    conclusion: '23:14 林在封锁的配电井应答，工牌在 23:09 已落进格栅。原卡与本人都无法刷开静音舱门。',
  },
  {
    id: 'forgery', title: '先显示，后补录', evidenceA: 'LOG-OVERRIDE-2316', evidenceB: 'CLUE-TAPE-B-VOICE',
    conclusion: '陈默在档案席说出了复制林卡和回填的分钟；23:16 同席用 CHEN-02 作业牌改写了那一行。补录人与说话人吻合。',
  },
  {
    id: 'breach-time', title: '门封双音后的第一根长划', evidenceA: 'DOC-03', evidenceB: 'CLUE-TAPE-B-VOICE',
    conclusion: '乙卷里实舱落封后紧接整分报时与过载声。独立纸带在同一刻记下 C-05 的 22.4 kW 峰值，失稳时刻为 23:17。',
  },
  {
    id: 'counter-phase', title: '送出端与空椅的相位差', evidenceA: 'DOC-05', evidenceB: 'CLUE-PLATE-UV',
    conclusion: '蓝图载频 42.5 Hz 可用甲卷复核，铭牌分音比 3:2 可用丙卷复核。按环内 60° 再加 180°，两支路同置 240°，使 C-05 声锚抵消。',
  },
]);

export const HINT_TIERS = freezeCatalog<HintTier[]>([
  {
    id: 'power', stage: 'power', title: '配电井的负荷表',
    tier1: '扳闸以前，先看看每只手柄旁边的铭牌。',
    tier2: '把常亮的两路也算进去。总数超过十八，墙里的声音就会变。',
    tier3: '保留总控 5 和廊灯 3.5，接档案机 4.5，合计 13 kW。去静音舱时可把档案机换成门锁 5.5，合计 14 kW。',
  },
  {
    id: 'archive', stage: 'archive', title: '灰箱与三盘带',
    tier1: '门禁卡和机械箱用的是两种凭据。周海在主廊留过便条。',
    tier2: '到配电井格栅下找工牌，翻到背面，用紫外灯照穿绳孔。灰箱的拨轮从左往右读。',
    tier3: '工牌给出 4927。箱内有丙卷和蓝图。档案机合闸后三卷均接带通：甲原速正放，乙半速正放，丙原速倒放。',
  },
  {
    id: 'forensics', stage: 'forensics', title: '谁能动那一分钟',
    tier1: '屏幕上一行的时间，与那行字真正写进去的时间，可以分别查。',
    tier2: '用值班簿核对 23:14 通行表，再将事务流水与乙卷人声并在一起。失稳时分听母钟，去纸带上找同一根长划。',
    tier3: '林和原卡都在配电井。陈默在档案席回填 23:14；门封双音后，C-05 在 23:17 冲到 22.4 kW。协议填 CHEN-02、23:17、CHAMBER_AMP。',
  },
  {
    id: 'oscilloscope', stage: 'oscilloscope', title: '环内回授端',
    tier1: '先分清刻盘上的相位是从哪里量的。蓝图上画了两个测点。',
    tier2: '甲卷给基频；丙卷给分音比；用紫外光读铜牌两面，在环内回授相位上转半圈。',
    tier3: '接通总控和 C-05，调到 42.5 Hz、240°、3:2。两道一起反相时残余接近零；若停在 60°，铜环里的声压反而加倍。',
  },
  {
    id: 'escape', stage: 'escape', title: '九十秒的交接',
    tier1: '图纸背面的验收附注是写给最后离站的人看的。',
    tier2: '协议核验通过后，先把声压消下去。储能表到位就能把功放的负载让给油泵。',
    tier3: '取得消音锁定后分 C-05、合 C-06。九十秒保持期内到主廊东端转 EXIT-00 手轮，核验、消音和液压三项必须同时就绪。',
  },
]);
