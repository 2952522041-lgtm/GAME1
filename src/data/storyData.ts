import type {
  CharacterDossier, ContradictionSpec, DialogueChoice, DialogueNode, DocumentId, DocumentSpec,
  EndingType, EvidenceId, HintTier, PowerZoneId, PowerZoneSpec, RoomId, StoryAct, TapeId, TapeSpec,
} from '../types';

export const STORY_CONSTANTS = {
  dormLockerCode: '1114', archiveCabinetCode: '0419', maxSafeZones: 2,
  trueCulprit: 'CHEN', accompliceSurvivor: 'SHEN',
} as const;

export const POWER_ZONES: Record<PowerZoneId, PowerZoneSpec> = {
  ZONE_CORRIDOR: { id: 'ZONE_CORRIDOR', code: '一', name: '总控与主廊', description: '值班桌上三台监视器，和一路照到出口的顶灯。', defaultOn: true },
  ZONE_DORM_ARC: { id: 'ZONE_DORM_ARC', code: '二', name: '宿舍与档案室', description: '医务角的灯和档案桌上的磁带机共用这一路。', defaultOn: false },
  ZONE_ISO: { id: 'ZONE_ISO', code: '三', name: '隔离室与检修道', description: '暗道的灯亮起来，隔离室的门锁才肯松开。', defaultOn: false },
  ZONE_EXIT_VALVE: { id: 'ZONE_EXIT_VALVE', code: '四', name: '地表主闸', description: '给出口的门栓和液压泵送电，还得有人亲手转动手轮。', defaultOn: false },
};
export const POWER_ZONE_LIST = Object.values(POWER_ZONES);

export const CHARACTER_DOSSIERS: CharacterDossier[] = [
  { id: 'CHEN', name: '陈默', role: '隔离室观察员', claimedStatus: '北边喇叭里的男人自称老电工周海。', knownTraits: '每次咳嗽都把话筒拿开一点，再接着叫你“小许”。他等人答应才往下说，仿佛往后的事都是你自己选的。', portraitHint: '衬衣左胸袋垂着烟丝，右手蜷在桌沿下。' },
  { id: 'SHEN', name: '沈岚', role: '夜班看守', claimedStatus: '被关在东南翼，求你从另一头放她出去。', knownTraits: '她认得每一扇门从里面关上的声音。说到别人，她记得衣服颜色。说到自己当班的那一夜，她只肯报时刻。', portraitHint: '一只手掌托着纸条，袖口少了一颗铜扣。' },
  { id: 'ZHOU', name: '周海', role: '泵房老电工', claimedStatus: '封站通知上写着“自行离岗”，妻子一直没能领到他的东西。', knownTraits: '饭盒盖刻名字，吸入器拴根鞋带，右手写完日记总要抹一抹钢笔尖。他怕喘不上气，更怕在家书里提起这件事。', portraitHint: '工装口袋留着一圈小药瓶磨出来的白边。' },
  { id: 'LIN', name: '林博士', role: '白纸计划站内负责人', claimedStatus: '最后一次点名时，有人替他应了“到”。', knownTraits: '他批准椅子钉进地板，也在最后一晚找来钳子要拆。他把受试者的真名抄在一张饭票背面，拿着它去找陈默。', portraitHint: '白大褂领口歪着，眼镜腿缠了两圈黑线。' },
  { id: 'WANG', name: '王磊', role: '十月来的外包工', claimedStatus: '宏达的出工簿只记了出发，没有收工签字。', knownTraits: '他用粉笔给儿子画过小汽车，到地下也揣着半截。知道自己可能出不去以后，他把最后一点用在了帽衬上。', portraitHint: '证件照没对准，人往下蹲了一点，好让安全帽也入镜。' },
  { id: 'PLAYER', name: '许明', role: '十一月夜班清场工', claimedStatus: '独自下井，约好天亮交钥匙，领一万五千元现金。', knownTraits: '他在工钱那一栏折了个角。来时灰夹克挂上门钉，他舍不得扯出洞，退回去解了半天。有人从头看到尾。', portraitHint: '胸前的记录仪是雇主发的，夹子下面露着一小截旧线头。' },
];

interface StoryDocument extends DocumentSpec {
  backUnlocksEvidence?: EvidenceId[];
}

export const DOCUMENTS: Record<DocumentId, StoryDocument> = {
  'DOC-ORDER': {
    id: 'DOC-ORDER', title: '许明的夜班派工单', subtitle: '清源托管 · 2004年11月14日', roomId: 'CR-01', kind: 'paper',
    frontText: [
      '许明师傅亲收。七号封存站，夜班清场一人。点清站内的东西，断好电，天亮以前原门出来。',
      '急单，一万五千元现金。钱已用报纸包好，交钥匙时当面点。报纸上那个油圈透到了第二层。',
      '严禁带手机。山口收发室给你存着，领条在外套口袋，出来凭半张蓝票换。',
      '胸前那台记录仪要一直戴好。工装颜色请写清。许明填了个“灰”字，边上的人又描了一遍。',
      '有一栏问谁会来接班。许明横着划了一道，收单人用拇指按住那一栏，等墨干了才松手。',
      '派工人签在右下角，清源托管·顾。该留给工人带走的那一联，也钉在这块板上。',
    ],
    backText: ['有人用铅笔侧锋在背面轻轻蹭过。前两张撕掉了，名字还凹在这里：“王磊 10/19”、“赵建国 09/11”。', '三个人填的是同一种工。三处“接回签字”底下，纸都平得像没碰过笔。'],
    summary: '顾先生用同一本派工单，连续叫来三个没有人来接的工人。', unlocksEvidence: ['DOC-ORDER'],
  },
  'DOC-SLOT-NOTE': {
    id: 'DOC-SLOT-NOTE', title: '焊门底下的纸条', subtitle: '药袋内衬，折了四折', roomId: 'COR-02', kind: 'blood_note',
    frontText: [
      '先把纸从门缝里抽走。喇叭上头那只眼睛看得见你的鞋，看不见鞋尖底下。',
      '别信喇叭里那个人！真正的周海三年前就死在旧泵房格栅底下。我替他老婆洗过那个饭盒，我认得。',
      '喇叭里的是陈默。他在骗你锁死我这边。你拨下闸，他就会告诉你，手轮在椅子后头。',
      '前两个外包工就是这么死的。九月那个还问我，井口存车要不要另交钱。我没能回答他。',
      '我叫沈岚。听见三下，是我拿饭勺敲管子。你不必回话，把脚往门边挪一点，让我知道你看见了。',
      '沈字末尾拖出一道红印。折纸的那一刻，写字的人还没来得及把血擦掉。',
    ],
    backText: ['纸背本来印着“饭后服”。有人把“后”字描成了一扇小门，门朝泵房开。', '最里面一折只挤得下四个字：“先看饭盒。”'],
    summary: '沈岚指认冒名的人，叫许明亲自去泵房辨认周海。', unlocksEvidence: ['DOC-SLOT-NOTE'],
  },
  'DOC-PUMP-LOG': {
    id: 'DOC-PUMP-LOG', title: '老柴油机的交班牌', subtitle: '搪瓷牌，挂绳用旧鞋带接过', roomId: 'PWR-03', kind: 'paper',
    frontText: [
      '机组老化，最多同时合 2 路总闸！合 3 路五秒后必跳全黑！牌子上“必”字被人补过三回。',
      '一号那排灯照主廊和总控。要去宿舍找药、去档案听带子，就留二号。',
      '三号管隔离室门和检修道的灯。进门前先喊一声，里头没窗，里面的人看不见你伸手。',
      '四号管地表主闸。泵响了门也不会自己开，还得把手轮安上，自己转。',
      '换地方先落下一路。跳了闸，主廊那盏值夜灯还能自己亮，其余的要从头合。',
      '值班员周海把“先数一遍”写得特别大。下头一个小学孩子照着描了个歪歪扭扭的“二”。',
    ],
    backText: ['2001年冬，周海记：“陈默老在总控抽劣质烟，呛得我哮喘犯了。下回换班，谁帮我跟他说说。”', '旁边贴过一张禁烟的纸，被人撕了，只剩一只捏着香烟的指头。'],
    summary: '数亮着的闸，最多两路。背面是周海忍了一冬天的抱怨。', unlocksEvidence: ['DOC-PUMP-LOG'],
  },
  'ITEM-ZHOU-REMAINS': {
    id: 'ITEM-ZHOU-REMAINS', title: '格栅下周海的遗物', subtitle: '一直没人来领的饭盒', roomId: 'PWR-03', kind: 'remains',
    frontText: [
      '格栅翘起来，角落里先露出一只劳保鞋。鞋带还系着，工装裤管瘪瘪地搭在一截腿骨上。',
      '瘪掉的哮喘吸入器拴在上衣口袋。鞋带绷到头了，瓶嘴离领口还差一个拳头。',
      '不锈钢饭盒上刻着“周海”。海字最后一点刻穿了，里头拿一小块锡皮补着。',
      '袖口露出一只机械表，表镜碎裂，分针压在裂缝底下。两根指针停死在 23:12。',
      '表带、袖口和格栅上结着同一片干涸暗褐血块。抬格栅时，袖子也跟着抬了一下。',
      '衬在饭盒盖里的领药条落款是二〇〇一年十一月十四日。三年前的夜班，周海从来没有交出去。',
    ],
    backText: ['饭盒反面有个小孩子刻的“爸”。歪了的第一刀舍不得磨掉，成了字旁边一撇。', '喇叭里那个请你小心脚下的人，一声也没问你踩到了什么。'],
    summary: '具名遗物、药条与遗骸都在原处。周海死于三年前，表停在 23:12。', unlocksEvidence: ['ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD'],
  },
  'ITEM-HARDHAT': {
    id: 'ITEM-HARDHAT', title: '床底的黄色安全帽', subtitle: '宏达机电外包 · 王磊 · 编号 0419', roomId: 'DOR-04', kind: 'hardhat',
    frontText: [
      '下铺底下的黄帽扣在地上，边上积的灰很薄。有人把一粒没吃完的花生搁在帽顶。',
      '帽檐挨过一下重的，裂口朝里翻起。血从这儿往下淌过，把系带粘成了硬绳。',
      '白布条从左耳缝到右耳，印着“宏达机电外包 · 王磊 · 编号 0419”。',
      '十月十九日的入站戳盖在布边上。工牌底下压着一张儿童半票，回程那一栏空着。',
      '四个床位挤着一张桌，桌上五只吃剩的碗。最边上那只底下压着十月的新罐头皮。',
      '周海的铺位牌写着“柜锁用回家那天的月和日”。他床头的挂历停在十一月，十四日被红笔圈穿了。',
      '帽衬里有半截白粉笔的印子。拿普通灯照，只看得出有人在里面写过很长一句话。',
    ],
    backText: ['布条背面缝着孩子描的小汽车，两枚车轮全是方的。', '帽衬留着一片指头抹开的粉。换紫外灯照，字会从粉里浮起来。'],
    uvBackText: ['王磊用荧光粉笔留下的原话：“10.19 档案柜 0419 我藏了一盘带子在档案桌底！”'],
    summary: '上个月入站的工人留下了开裂的帽子，帽衬里藏着柜号和磁带去处。', unlocksEvidence: ['ITEM-HARDHAT'],
  },
  'DOC-MEDICAL': {
    id: 'DOC-MEDICAL', title: '职工体检与急诊簿', subtitle: '医务角 · 2000至2001年', roomId: 'DOR-04', kind: 'medical',
    frontText: [
      '周海，重度支气管哮喘，禁烟，避免二手烟。本人把“请别在屋里抽”写在了领药签字栏。',
      '右利手，双手无外伤。护士让他用惯用手签名，周字落下去，一横很稳。',
      '陈默，烟瘾重，慢性咳嗽。候诊时又去门背后点烟，护士把烟头粘在了这页上。',
      '二〇〇〇年急诊。右手虎口电弧深灼伤，伤口愈合后握不拢笔，只能左手执笔操作。',
      '复查时叫他写“同意”。字往左倒，末笔微微打颤。他另起一行，第二回还是一样。',
      '背页贴着当夜血迹检验的薄纸。纸上浮着一道水痕，普通灯底下只剩护士签的姓。',
    ],
    backText: ['夹缝里还有护士交班的小条：“药瓶放周师傅右手边。陈先生的烟灰缸我扔了。”', '折起的检验纸透出了旧标记，得换紫外灯才能分清两行。'],
    uvBackText: ['标记下的血迹检验补记仍能辨读：“门栓上带血的左掌印，与陈默来包扎时留下的左手样印相符。”', '护士又写了一行：“别把这只手登记到周海名下，他是用右手签字的。”'],
    summary: '周海有哮喘，用右手。陈默有烟咳，右手旧伤让他只能用左手写字。', unlocksEvidence: ['DOC-MEDICAL'], uvUnlocksEvidence: ['CLUE-CHEN-LEFT-HAND'],
  },
  'DOC-LETTER': {
    id: 'DOC-LETTER', title: '没寄出去的家书', subtitle: '周海的柜子 · 信纸里面夹着一页日记', roomId: 'DOR-04', kind: 'diary',
    frontText: [
      '秀珍，十一月十四日。床头日历上我用红笔圈了今天，铺位小牌也写着“十一月十四，回家换被”。',
      '我偷偷翻了林博士的档案。外头挂牌说是声学站，我看见的那本名册上，有我们的食堂小妹。',
      '他们叫这个“白纸计划”。拿活人做感官剥夺，把人关在黑里，不准交谈，记下每个人还能忍多久的镇静剂。',
      '沈岚白天还在帮他们捆人。那姑娘求她替自己把眼镜摘了，怕压碎。她倒真给摘了，搁在窗台上。',
      '今晚林博士说要停手，陈默却接了外面姓顾的电话。我听到他问：“连上夜班的也算？”',
      '如果明天我没回家，别信他们说的瓦斯泄漏。我下去时是清醒的，饭也吃了，还记得你说要换被。',
    ],
    backText: ['信封写了妻子的名字，邮票用一小团米饭粘着。日记背面有个“14”，下面是他孩子练写的一长排“爸”。', '柜门里贴过和铺位一样的日历。有人撕去月份，只留下被红笔圈住的一天。'],
    summary: '周海在清场前夜留下白纸计划、沈岚捆人及顾先生来电的见证。', unlocksEvidence: ['DOC-LETTER'],
  },
  'DOC-EXP-LOG': {
    id: 'DOC-EXP-LOG', title: '“白纸”续期观察记录', subtitle: '陈默手记 · 2004年9月至11月补页', roomId: 'ARC-05', kind: 'ledger',
    frontText: [
      '封面只题“九月至十月”。陈默两个字向左歪，末笔打了个小颤。下面的数字也这样，一行一行排得很齐。',
      '九月十一，赵建国，应“周师傅”广播，封东南闸。告以手轮在椅背。入隔离室，门闭，白雾起。随身一把车钥匙，挂牌入袋。',
      '赵问了三次自行车会不会被偷。椅上存活四十一小时。停息后，车钥匙仍存原袋。顾先生回话，下月照旧。',
      '十月十九，王磊，证号 0419。叫过喇叭里一声师傅，依言封闸。进椅后找手轮。落锁，白雾起。漏记一只口袋，内有小带机。',
      '十月二十，放饭时曾钻进检修口，已带回原椅。问要纸笔，未给。自初次入椅至断气共 41 小时。饭钱照扣两日。',
      '两页之间夹着两张收条，姓顾的人只在“收到记录”后面画圈。最后一页的墨汁还粘在隔页上。',
      '2004.11.14 23:00，顾先生新送来一名清场技工（灰夹克），已落锁。',
    ],
    backText: ['左边页角积着一圈刮手的墨。写字的人把手挪开太慢，掌根次次从刚写过的名字上蹭过去。', '灰夹克那一行底下，死因、时数和随身物品三栏早已画好。'],
    summary: '陈默记录两名工人入椅至死亡的时数，下一页写着许明到站的衣着与时刻。', unlocksEvidence: ['DOC-EXP-LOG'],
  },
  'DOC-PHOTO': {
    id: 'DOC-PHOTO', title: '走廊抓拍的拍立得', subtitle: '2001年11月14日 · 23:18', roomId: 'ARC-05', kind: 'polaroid',
    frontText: [
      '这是一张对着值班监视器拍下来的相片。白边上沾了半枚黑手印，画面里是隔离室外的空走廊。',
      '右下角还读得出 2001.11.14 23:18。走廊尽头的搪瓷杯倒了，有水一路流到门边。',
      '观察窗最亮的地方盖着一块油光。偏一下相纸，里面慢慢分出两件重叠的衣服。',
      '前面那件是病号服，领口别着一个“04”。穿衣服的女人张着嘴哭，一只脚光着，脚尖在地上拖。',
      '另一件是看守制服。那只手兜住她的腋窝往后拽，袖口缺颗扣子，肘下压着椅背。',
      '白边往后折过一个小角。拍照的人把辨认脸孔的注记写在了背面，正落在那块玻璃后头。',
    ],
    backText: ['照片背面铅笔批注：“看玻璃。拖回04号、亲手扣死两道束缚带的，是当班看守沈岚。”', '下边还有小得几乎看不见的一句：“她弯腰替她拾了鞋，把鞋摆到椅子底下。”'],
    uvFrontText: ['观察窗的反光里，沈岚转过脸，胸牌挨着04号哭歪的嘴。另一只手正把皮带扣到底。'],
    summary: '空走廊留下了窗玻璃里的目击者。翻过相纸或细照反光就能辨出看守。', unlocksEvidence: ['DOC-PHOTO'],
    backUnlocksEvidence: ['CLUE-PHOTO-REFLECTION'], uvUnlocksEvidence: ['CLUE-PHOTO-REFLECTION'],
  },
  'DOC-SCRATCH': {
    id: 'DOC-SCRATCH', title: '隔离椅底的刻痕拓片', subtitle: '从门内侧一直摸到椅底', roomId: 'ISO-06', kind: 'scratch_plate',
    frontText: [
      '门内侧那一排漆全翻了起来，越往下越密。到膝盖高的地方，只剩指甲宽的短划。',
      '椅子用螺钉钉进地板。伸手摸底面，有几个向外凸的字，刻字的人当时是仰着脸的。',
      '“别只信沈岚——她袖口沾着04号的血！她给我看过那张相片，求我烧掉。”',
      '“我趁送饭钻进去过。检修暗道 DUCT-07 最北头，手摸到松动水泥板就对了。”',
      '“板后面藏着备用液压手轮，还有她不敢让人看的全员收款总账。你要是够得着，就替我带出去。”',
      '“王磊 10.20”。十字划了两遍，第二遍偏出去了。椅背后面碰得到一只冰凉的主手轮。',
    ],
    backText: ['把拓纸对光，几个圆点原来是纸被铁刺顶穿的地方。王磊的名字正好写在一只旧手印里。', '最后一排字比上一排更靠近椅脚：“我儿子知道车轮是圆的。他会画了。”'],
    summary: '王磊在椅底指明暗道北端的松板，后面藏着另一个手轮与总账。', unlocksEvidence: ['DOC-SCRATCH', 'CLUE-SCRATCH-STASH'],
  },
  'DOC-LEDGER': {
    id: 'DOC-LEDGER', title: '全员收款凭条与受试者去向总账', subtitle: '清源托管 · 白纸计划 · 暗道夹墙内', roomId: 'DUCT-07', kind: 'ledger',
    frontText: [
      '面粉袋裹着硬皮账本。第一张是清源的拨款条，“白纸计划”，顾承安签全名，承字最后一捺又粗又黑。',
      '陈默，续期实验津贴，每月实领。每笔钱对着一个人的入椅日期，最后那格填的是把东西寄往哪里。',
      '沈岚，看押与处决封口费。连着十四个月，每次都有她亲手签的“收讫”。她把十四个讫字写得一模一样。',
      '04号那行原本有姓名。有人拿尺压着划掉，可纸下面的收据还印得出一个“梅”字。',
      '十一月十四日，另列“当班人员一并结清”。沈岚的名字第一次从领钱那栏移到了去向那栏。',
      '尾袋夹着顾承安签过的回执。问及家属时一律答复“自行离站”。每张回执都有两联，家属那联一张没撕。',
    ],
    backText: ['封底贴着一张汇款单，附言是沈岚工工整整写的“给妈过冬”。钱数和第一个月的封口费分毫不差。', '夹墙很湿。有人隔一阵就给这本账换一次面粉袋，外面套着三层，最里层还干着。'],
    summary: '顾承安签款、陈默领实验津贴、沈岚连领十四个月封口费，三个人的字都在。', unlocksEvidence: ['DOC-LEDGER'],
  },
};

export const TAPES: Record<TapeId, TapeSpec> = {
  'TAPE-WANG': {
    id: 'TAPE-WANG', label: '档案桌底 · 王磊的口袋录音', roomId: 'ARC-05', durationSec: 41, speakerMood: 'terrified',
    normalTranscript: '有人跑得上气不接下气，话全挤在牙缝里。“十九……我叫……椅子……”有只手碰到了话筒。鞋底一响，他连喘气都咽了回去。',
    hintText: '字头在前，喘息在后，方向没错。让他慢一半说完这句话。',
    requiredMode: { speed: 'slow', reverse: false },
    decodedTranscript: '2004年10月19号……我下井的日子。我是外包工王磊。喇叭里装好人的老头不是周海，他叫陈默！他让我锁死沈岚的暗道，说手轮在隔离室椅背后面。我一进去门就锁了，通风口开始喷白雾。他隔着玻璃看表。今天二十号，趁他们送饭我才爬出来，躲在这张桌子底下。我手抖得粘不住胶布。顾先生每个月骗一个没亲没故的外包工下来给他续实验。我听见他问下一个穿什么衣服。快逃，别信他！……他看见我留在门边的鞋了。',
    unlocksEvidence: 'CLUE-WANG-TAPE',
  },
  'TAPE-2001': {
    id: 'TAPE-2001', label: '值班室 · 2001年11月14日夜班', roomId: 'ARC-05', durationSec: 32, speakerMood: 'cold',
    normalTranscript: '交班报时一遍遍重来。到带尾，椅脚的摩擦声先断后响，人的尾音齐齐往回收。塑料壳上有人把一支铅笔箭头画向了开头。',
    hintText: '值班钟每下还是隔那么久。用原来的速度，从带尾往回听。',
    requiredMode: { speed: 'normal', reverse: true },
    decodedTranscript: '林博士说：“陈默，周海喊你开泵房门的时候，你就在门外。为什么反锁？他的药还在兜里！你把他害死了。”纸在抖。沈岚忽然喊：“那张单上有我的名字！上面连我们也要灭口！”陈默轻声问：“林老师，您手里那张纸，能给我吗？”撬棍重重撞下去，眼镜掉在水泥地上弹了两下。有东西沉沉地拖过门槛。报时钟还差一下，没人等它敲完。',
    unlocksEvidence: 'CLUE-2001-TAPE',
  },
};

interface StoryContradiction extends ContradictionSpec {
  alternateEvidenceB?: EvidenceId;
}

export const CONTRADICTIONS: StoryContradiction[] = [
  { id: 'dead-zhou', title: '是谁在替死人交班', evidenceA: 'ITEM-ZHOU-REMAINS', evidenceB: 'DOC-SLOT-NOTE', alternateEvidenceB: 'DOC-LETTER', exposesCharacter: 'CHEN',
    conclusion: '刻名的饭盒、哮喘药、停在 23:12 的表，都跟周海的骨头留在三年前的格栅底下。今晚叫许明小心脚下的人，借走了他的名字。' },
  { id: 'left-hand-smoker', title: '拿烟的手，插门的手', evidenceA: 'DOC-MEDICAL', evidenceB: 'DOC-EXP-LOG', alternateEvidenceB: 'CLUE-CHEN-LEFT-HAND', exposesCharacter: 'CHEN',
    conclusion: '周海碰烟就喘，右手签名。广播里的男人一面咳烟嗽，一面说自己用左手插门栓。急诊簿上只有陈默烫坏了右手，左手写字末笔发颤，和观察簿上的字一样。' },
  { id: 'monthly-bait', title: '上个月还有人进来', evidenceA: 'ITEM-HARDHAT', evidenceB: 'CLUE-WANG-TAPE', exposesCharacter: 'SPONSOR',
    conclusion: '封站告示已经贴了三年，染血工帽上的入站戳却是上个月。王磊认出了陈默，也听到顾先生答应下个月再送一个工人。门只对来交班的人开。' },
  { id: 'fresh-blood-trap', title: '派工簿上第三个人', evidenceA: 'CLUE-BLOOD-TRAIL-UV', evidenceB: 'DOC-ORDER', exposesCharacter: 'CHEN',
    conclusion: '主廊刚擦过的拖血印拐进了隔离室。派工单背面压着赵建国和王磊的名字，正面还留着许明自己的指印。这条路是给第三个“清场工”预备的。' },
  { id: 'shen-blood-hands', title: '替谁扣上最后一道带子', evidenceA: 'CLUE-PHOTO-REFLECTION', evidenceB: 'DOC-LEDGER', exposesCharacter: 'SHEN',
    conclusion: '窗上倒映着沈岚把哭喊的04号按回椅子。账上是她连领十四个月看押与处决封口费的签字。直到自己的名字也进了灭口单，她才开始敲门求救。' },
];

export interface StoryDialogueChoice extends DialogueChoice {
  requiresAnyEvidence?: EvidenceId[];
  requiresContradiction?: string;
}
interface StoryDialogueNode extends DialogueNode {
  act: StoryAct;
  choices: StoryDialogueChoice[];
  triggersBlackout?: boolean;
}

const releaseMic: StoryDialogueChoice[] = [{ id: 'end', text: '松开通话键。' }];
function chen(act: StoryAct, id: string, lines: string[], choices = releaseMic): StoryDialogueNode {
  return { id, act, speaker: 'CHEN', speakerLabel: act < 3 ? '“周海”' : '陈默', channel: 'pa_intercom', lines, choices };
}
function shen(act: StoryAct, id: string, lines: string[], choices = releaseMic): StoryDialogueNode {
  return { id, act, speaker: 'SHEN', speakerLabel: '沈岚', channel: act === 1 ? 'slot_whisper' : 'duct_handset', lines, choices };
}

const dialogueNodes: StoryDialogueNode[] = [
  chen(1, 'ACT1_CHEN_INTRO', [
    '门在你背后砸上了。喇叭里有人等那阵回声停干净，才轻轻清了清嗓子。',
    '“许师傅，灰夹克挂破没有？你刚才退那两步，我还怕你摔着。胸前那台记录仪歪了，劳驾扶正一下。”',
    '“我姓周，周海，在这儿管电。你只管按我说的走。顾先生可舍不得叫你误了天亮。”',
  ], [
    { id: 'cooperate', text: '周师傅好。该从哪儿查起？', chenTrustDelta: 5, nextNodeId: 'ACT1_CHEN_WELCOME' },
    { id: 'demand', text: '先告诉我，谁从外面锁的门？', chenTrustDelta: -8, nextNodeId: 'ACT1_CHEN_LOCK' },
    { id: 'silence', text: '把手从记录仪上放下来，等他先说。', nextNodeId: 'ACT1_CHEN_WATCH' },
  ]),
  chen(1, 'ACT1_CHEN_WELCOME', ['“真客气。上回那个也管我叫师傅。”他顿了一下，“我是说，上回交班。东南焊门后有个看守叫沈岚，她害过人。听见敲门，先别应。”']),
  chen(1, 'ACT1_CHEN_LOCK', ['“我在北边，右胳膊挨过沈岚一棍，只能用左手插门栓，哪够得着你的门？”', '你还没问下一句，他就接上了：“是，我一直看着。一个人走夜路，有人看着还不好？”']),
  chen(1, 'ACT1_CHEN_WATCH', ['有那么一会儿，你只能听到他含着烟吸气。', '“那我替你记一笔。二十三点整，到岗，无异议。许师傅，你要改口就趁我笔还没搁下。”']),
  shen(1, 'ACT1_SHEN_SLOT', [
    '管子上响了三下。第三下轻，是勺柄碰完管壁之后被人攥住了。一小角折好的纸从焊门下慢慢挤出来。',
    '女人隔着门缝贴地说：“别念出声。格栅底下有个饭盒。你自己翻过来看名字，再决定听谁的。”',
  ], [
    { id: 'knock_back', text: '把纸收好，轻轻回敲三下。', shenTrustDelta: 6, unlocksEvidence: 'DOC-SLOT-NOTE', nextNodeId: 'ACT1_SHEN_ANSWER' },
    { id: 'take_note', text: '踩住纸边，等摄像头转过去再收进口袋。', unlocksEvidence: 'DOC-SLOT-NOTE' },
  ]),
  shen(1, 'ACT1_SHEN_ANSWER', ['门后的人笑出了半口气，马上用手捂住了。“头一个也回过我。第二个没来得及。你的鞋我记住了。”'], [{ id: 'end', text: '离开门缝。' }]),
  chen(2, 'ACT2_CHEN_PUMP_CALL', [
    '格栅还在滴水。头顶喇叭亮了，声音甜得像家里有人留了晚饭。',
    '“许师傅，柴油机还转着吧？拿完东西把格栅盖好。我用左手插着门栓等你呢。”话筒离远了一下，传来熟烟客才有的闷咳。',
  ], [
    { id: 'play_dumb', text: '转着呢，周师傅。底下全是烂布。', chenTrustDelta: 10, nextNodeId: 'ACT2_CHEN_RELIEVED' },
    { id: 'test_asthma', text: '您的哮喘药还在吗？右手好些了吗？', chenTrustDelta: -15, nextNodeId: 'ACT2_CHEN_EXCUSE' },
    { id: 'accuse', text: '我摸到了周海的饭盒。陈默，把门打开。', chenTrustDelta: -40, angerBurst: true, nextNodeId: 'ACT2_CHEN_THREAT' },
  ]),
  chen(2, 'ACT2_CHEN_RELIEVED', ['“好孩子。烂布就让它待在那儿。我替你把返程那一栏填上。”笔帽啪地扣紧，你没听见写字的声音。']),
  chen(2, 'ACT2_CHEN_EXCUSE', ['安静了很久，久到你听见一截烟灰落在纸上。', '“井下潮，老毛病早好了。右手是叫沈岚打的。许师傅，她在门底下还给你写了什么？”']),
  chen(2, 'ACT2_CHEN_THREAT', ['“陈默。”他在喇叭那头把自己的名字念了一遍，“饭盒会说话？你把它拿高点，让我也听听。”', '摄像头低下去，对准了你握住格栅的手。再开口时，他已经不叫你师傅了。'], [
    { id: 'show_hand', text: '周海在我脚边。门栓上的左手血印属于你，陈默。', requiresEvidence: 'CLUE-CHEN-LEFT-HAND', triggersBlackout: true, angerBurst: true, nextNodeId: 'ACT3_CHEN_UNMASKED' },
    { id: 'end', text: '扣上格栅，放开通话键。' },
  ]),
  { ...chen(3, 'ACT3_CHEN_UNMASKED', [
    '“行，省得我再学他咳。”陈默笑了一声，嘴唇几乎贴着喇叭，“可惜了，本来想让你体面点睡过去的。”',
    '灯一排排灭尽。最后一点光里，观察窗上贴过来半张脸，一只袖口擦着玻璃离开。',
    '头顶的检修踏板往下一沉。一盏手提灯慢慢扫过主廊，后面跟着撬棍磕地的声音。他亲自下来了。',
  ], [{ id: 'hide', text: '放下话筒，熄灯找地方蹲下。' }]), triggersBlackout: true },
  shen(3, 'ACT3_SHEN_HANDSET', [
    '暗道墙上的旧听筒还温着。“刚才撬门的是他。我拿勺子敲了另一头，听见没有？”沈岚喘了两口，这回没敲第三下。',
    '“北边闸落下我就能提开这边的小门。许明，你先跟我说一声，你还在。”',
  ], [
    { id: 'trust', text: '我在。告诉我怎么放你出来。', shenTrustDelta: 12, nextNodeId: 'ACT3_SHEN_HELP' },
    { id: 'ask_2001', text: '三年前那天，你为什么没给周海开门？', shenTrustDelta: -5, nextNodeId: 'ACT3_SHEN_MEMORY' },
    { id: 'confront', text: '我找到了你当看守时留下的东西。说说04号。', requiresAnyEvidence: ['CLUE-PHOTO-REFLECTION', 'DOC-LEDGER'], shenTrustDelta: -30, angerBurst: true, nextNodeId: 'ACT3_SHEN_ICE' },
  ]),
  shen(3, 'ACT3_SHEN_HELP', ['“北阁的闸柄上扎了块布，你摸得到。椅背后面有一只主手轮。扳的时候别用伤手。”她不知道你哪只手受了伤，这是她以前用惯的口气。']),
  shen(3, 'ACT3_SHEN_MEMORY', ['“我听见他叫他老婆的名字了。”她说，“我那时两只手都占着。”', '“一只手拿饭勺。另一只……”听筒里一声轻响，她把勺子搁下了。']),
  shen(3, 'ACT3_SHEN_ICE', ['“她有名字。”沈岚突然不喘了，“你在这儿待了几个钟头，就只会叫她04号了。”', '“小梅的鞋是我捡的。带子也是我扣的。你要我再签一回字，得先让我出去。”']),
  chen(4, 'ACT4_FINAL_STANDOFF_CHEN', [
    '两支闸柄并排立着。喇叭里传来一只搪瓷杯放在木桌上的声音。陈默回到了北阁。',
    '“要走就封她那边。小许，我这里有你那张领手机的半票。我叫山口的人给你留着呢。”',
  ], [
    { id: 'terms', text: '东南闸落下以后，你拿什么保证开门？', nextNodeId: 'ACT4_CHEN_BARGAIN' },
    { id: 'dead_zhou', text: '周海的表停在十一点十二分。你替死人值了三年班。', requiresContradiction: 'dead-zhou', chenTrustDelta: -10, nextNodeId: 'ACT4_CHEN_WATCH' },
    { id: 'left_hand', text: '你代他签字时，那只烫过的右手搁在哪儿？', requiresContradiction: 'left-hand-smoker', nextNodeId: 'ACT4_CHEN_SIGNATURE' },
    { id: 'monthly', text: '王磊报了入站日期。下个月顾先生还打算送谁？', requiresContradiction: 'monthly-bait', angerBurst: true, nextNodeId: 'ACT4_CHEN_MONTHLY' },
    { id: 'third_name', text: '把派工单翻过来。我前头两个人的血还在地上。', requiresContradiction: 'fresh-blood-trap', nextNodeId: 'ACT4_CHEN_ORDER' },
  ]),
  chen(4, 'ACT4_CHEN_BARGAIN', ['“两头各下一道门，你能只开一边。她和你又不沾亲。”他轻轻摇那半张领条，薄纸拍话筒的声音很响。']),
  chen(4, 'ACT4_CHEN_WATCH', ['“我当时听着呢。那表是他拿来敲格栅敲碎的。”他停了停，“敲到最后，总共也没差几分钟。”']),
  chen(4, 'ACT4_CHEN_SIGNATURE', ['“搁在纸上，给纸压个角。”这句话他答得太快了。话说完，北阁里响起撕纸声。']),
  chen(4, 'ACT4_CHEN_MONTHLY', ['“你录着没有？”这是他今晚头一回问。“录着就把我的也捎给顾承安。山口铁柜第三格，装钱的报纸，他给谁都舍不得换一张。”']),
  chen(4, 'ACT4_CHEN_ORDER', ['“赵师傅有辆车，王师傅有个儿子。”他像在点一排熟客的菜，“你还没说，要我给谁留个口信。”']),
  shen(4, 'ACT4_FINAL_STANDOFF_SHEN', [
    '沈岚从小窗里伸出手指，指甲上有刚蹭落的墙灰。“我给你的第一张纸，上头哪句话骗过你？”',
    '她那只手摊得很平，一道旧勒痕从食指根一直斜到掌心。“把听筒拿近些，让我听见你。”',
  ], [
    { id: 'promise', text: '你答应过，封了北阁就带我出去。还算数吗？', nextNodeId: 'ACT4_SHEN_PROMISE' },
    { id: 'purge', text: '录音带上，你看到自己名字才喊了那一声。', requiresEvidence: 'CLUE-2001-TAPE', nextNodeId: 'ACT4_SHEN_LIST' },
    { id: 'paid_guard', text: '照片里你扣着皮带。十四个月的收据，哪张是别人签的？', requiresContradiction: 'shen-blood-hands', shenTrustDelta: -25, angerBurst: true, nextNodeId: 'ACT4_SHEN_RECEIPT' },
  ]),
  shen(4, 'ACT4_SHEN_PROMISE', ['“能。出了井口，往有雨的地方走。别回头找我。”她把一只鞋推到小窗下面，又把鞋带系紧。']),
  shen(4, 'ACT4_SHEN_LIST', ['“前面那些名字我念过。我真以为念完就能领钱回家。”她的指头缩进小窗，“轮到我，才知道每个字有多长。”']),
  shen(4, 'ACT4_SHEN_RECEIPT', ['“都是我签的。”指甲刮了一下窗沿，“小梅那张是最后一张。要是见到她妈，别说那双鞋摆得多整齐。”', '隔着一道门，她开始一颗一颗解制服上的铜扣。']),
  chen(4, 'ACT4_SEALED_SHEN', ['东南闸落下。沈岚的饭勺夹在门底，柄子弯了。', '“好，我这就替你放出口。”陈默那声“好”带着真心的喜悦。“听见泵响就一直往前，别回头。”']),
  shen(4, 'ACT4_SEALED_CHEN', ['北阁的闸闷闷地坐实了。沈岚亲手提开自己那头的小门，替你顶住回弹的门板。', '“走。王磊说话的时候我在隔壁也录了一份。你手里要是没那盒，小窗里的这盒带走。”']),
  { id: 'ACT4_SEALED_BOTH', act: 4, speaker: 'SYSTEM', speakerLabel: '许明的记录仪', channel: 'narration', lines: [
    '两道闸先后合死。一边是撬棍砸门，另一边是一只拳头。两个人都停了一下，听对方有没有出去。',
    '“顾承安给你十四张收条，你一张都没烧？”陈默喊。沈岚的声音从另一道门里传来：“我签看押，你签观察，凭什么只烧我的？”',
    '胸前记录仪的红灯还亮着。许明把它扶正。井口的领条和收据要一起带走，地面上还有个人等着收工。',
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
  'CLUE-BLOOD-TRAIL-UV': clue('CLUE-BLOOD-TRAIL-UV', '擦到门前就停的血印', 'COR-02', '紫外灯下有两道并行的拖痕，一路拐进隔离室。门槛上还有一小块湿血，抹布在这里翻过面。'),
  'CLUE-ZHOU-DEAD': clue('CLUE-ZHOU-DEAD', '周海没有离开格栅', 'PWR-03', DOCUMENTS['ITEM-ZHOU-REMAINS'].summary),
  'CLUE-WANG-TAPE': clue('CLUE-WANG-TAPE', '王磊亲口叫出了陈默的名字', 'ARC-05', TAPES['TAPE-WANG'].decodedTranscript),
  'CLUE-2001-TAPE': clue('CLUE-2001-TAPE', '被倒录的最后一次交班', 'ARC-05', TAPES['TAPE-2001'].decodedTranscript),
  'CLUE-PHOTO-REFLECTION': clue('CLUE-PHOTO-REFLECTION', '玻璃里给04号扣皮带的人', 'ARC-05', DOCUMENTS['DOC-PHOTO'].backText[0]),
  'CLUE-CHEN-LEFT-HAND': clue('CLUE-CHEN-LEFT-HAND', '门栓上的左手血印', 'DOR-04', '急诊簿背页认出了陈默的左掌。在周海签领药名的地方，用的一直是右手。'),
  'CLUE-SCRATCH-STASH': clue('CLUE-SCRATCH-STASH', '王磊够到过的松板', 'ISO-06', DOCUMENTS['DOC-SCRATCH'].summary),
};

export const HINT_TIERS: HintTier[] = [
  { id: 'lockdown', act: 1, title: '门响之后', tier1: '先看看值班桌上派给谁的活。', tier2: '把派工单翻过来，纸背还记得前两个人的名字。', tier3: '走进主廊，听完三下敲击，到焊门脚边拾那张纸。' },
  { id: 'two_workers', act: 2, title: '谁在替周海说话', tier1: '字条说周海有个舍不得扔的饭盒。', tier2: '揭开泵房格栅，再去宿舍看医务簿和铺位日历。闸最多留两路。', tier3: '铺位与日历上的十一月十四日就是柜号 1114。柜里有家书和钥匙。用紫外灯照医务簿背页，再去广播前追问左手血印。' },
  { id: 'blackout', act: 3, title: '灯灭以前，灯灭以后', tier1: '黄帽衬里有人用粉笔给下一个工人留了话。', tier2: '档案桌下藏着王磊的带子。给档案室送电，顺着把它慢放。旧值班带要用原速倒放。', tier3: '听到撬棍就熄灯，别跑。蹲进侧室，避开门口那一条亮地。等他敲完门走回北阁。' },
  { id: 'bulkheads', act: 4, title: '一人把着一道门', tier1: '检修道墙上还有一部不经广播的听筒。', tier2: '合上隔离室那路闸，去椅背后取主手轮。听完两边的话，再落下你选的闸。', tier3: '给地表主闸送电，把手轮装回出口。封北阁，沈岚会替你提起她那道小门。' },
  { id: 'both_signatures', act: 4, title: '谁领过另一份钱', tier1: '相片中的走廊是空的，玻璃里却有人。', tier2: '用钥匙或帽衬里的 0419 开档案柜。翻过相片，再到隔离椅下面摸一遍。', tier3: '沿刻痕去暗道最北端，推开松板，取总账和备用手轮。手里各有一份能指认两人的证据，就能把两道闸一起落下。' },
];

export const ENDING_SCENES: Record<Exclude<EndingType, 'none'>, { title: string; lines: string[] }> = {
  true_dawn_escape: { title: '破晓逃生', lines: ['手轮在最后半圈忽然轻了。EXIT-00 外面下着冷雨，第一滴落进许明嘴里，有一点泥腥气。', '他把王磊的带子塞进夹克最里面。身后，沈岚赤脚踩过水沟，穿进林子。等他回过头，树枝还在往下滴水。'] },
  bad_freed_killer: { title: '放虎归山 · 下一张白纸', lines: ['出口开了一道，恰好够一个人进夹廊。背后的门先锁住了。陈默亲自从另一边把灰夹克的领子理好，隔着门退了一步。', '白色镇静雾漫过领手机的蓝票。许明听见井口接通了电话。陈默说：“顾先生，这个月这一张可以撕了。”'] },
  secret_seal_both: { title: '全员清算', lines: ['两道门里的撞击声一轻一重，直到许明亲手摇开 EXIT-00。他一个人跨进晨雨，把胸前的带子按停。', '山口铁柜里，派工单的底联上印着顾承安的全名。许明把底联、站里的物证和录下两个人声音的带子摊在报案桌上。接警员拿来三个物证袋，他留在那儿，把每个名字都说完。'] },
  bad_killed_underground: { title: '第七具无名尸', lines: ['第二次，许明没能从那只手底下钻出去。记录仪从夹克上扯落，镜头正对着自己刚才藏过的那扇门。', '陈默蹲下来把镜头扶正。片尾只录到他的膝盖，还有一句平平常常的交班话：“灰夹克一件，口袋里半张蓝票。”'] },
};
