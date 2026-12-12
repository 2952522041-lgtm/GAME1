import type { ExpansionEvidenceId } from './expansionData';

/** The key is the spoken node. A clip always quotes that node, never a paraphrase of a later discovery. */
interface Statement {
  title: string;
  proof: ExpansionEvidenceId;
  question: string;
  match: string;
  dispatch: string;
  coda: string;
  implicatesGu?: boolean;
}

export const STATEMENTS = {
  ACT1_CHEN_INTRO: {
    title: '他看得见我', proof: 'DOC-ORDER', question: '谁在下井前特意记下了我的衣着？',
    match: '派工单上描重的三个字，广播里的人一开口就认出来了。',
    dispatch: '你穿灰夹克，对吗？我叫他们先认衣服，再核对姓名。',
    coda: '有人把一件干外套递进车里。许明脱下灰夹克，头一回看清后背上那道口子。',
  },
  ACT2_CHEN_PUMP_CALL: {
    title: '插栓的手', proof: 'DOC-MEDICAL', question: '谁换过惯用手？找一份他得亲笔签名的记录。',
    match: '周海一直用右手签字。改用左手的人，病历上写着陈默。',
    dispatch: '两个人的病历分开收。别让值班的人替他签字。',
    coda: '取笔录的人把笔摆在正中间。隔着车窗，许明看见陈默伸出了左手。',
  },
  ACT3_SHEN_ICE: {
    title: '她叫小梅', proof: 'CLUE-PHOTO-REFLECTION', question: '她说是自己扣的带子。哪一处倒影能认出这只手？',
    match: '玻璃里的胸牌和听筒里的声音对上了。04号有了一个小名。',
    dispatch: '小梅，梅花的梅。姓先空着。我去找那年的报失记录。',
    coda: '民警翻回第一页，在“04”旁边加了一行小字。小梅，姓氏待核。许明也在那一行签了名。',
  },
  ACT3_SHEN_REGISTER: {
    title: '鞋袜签领页', proof: 'DOC-PHOTO', question: '哪张照片拍到了她登记过的那只鞋？',
    match: '签领页只写了编号。相纸上的姑娘掉了一只鞋，沈岚记得她的小名。',
    dispatch: '鞋袜那一页别拆。要找的是填零四的那本簿子。',
    coda: '第二天，签领簿从椅垫底下抽了出来。零四那行，“双”字划掉，改成了“只”。',
  },
  ACT4_SHEN_RECEIPT: {
    title: '十四张手印', proof: 'DOC-LEDGER', question: '她说十四张都签了。哪份原件能逐张点清？',
    match: '那十四笔钱有她自己的手印。最后一页，她换了栏。',
    dispatch: '十四张，收款人沈岚。末页也一起带上。',
    coda: '许明拿橡皮筋把十四张凭条捆好。民警当着他的面拆开，一张一张数进袋里。',
  },
  ACT4_CHEN_LAST_KNOCK: {
    title: '最后几声', proof: 'ITEM-ZHOU-REMAINS', question: '他说先听见表扣。哪件东西替我记下了时刻？',
    match: '表停在 23:12。陈默离那扇门近到听得清手掌拍铁的声音。',
    dispatch: '泵房格栅，十一点十二分。让下井的人把表留在原位。',
    coda: '秀珍听到表扣那两下，把录音按停了。“他进门怕吵醒孩子，也这么敲。”',
  },
  ACT4_CHEN_LOFT_BAGS: {
    title: '封袋过秤', proof: 'DOC-GU-STUB', question: '陈默说纸的右下角印了个斤字。谁签的那张纸？',
    match: '陈默在井下封袋，顾承安在山口签收。纸上连斤两都给留了格。',
    dispatch: '把门卫留在亭里，叫他指认哪台秤。',
    coda: '亭里那杆秤连砣一起搬上车。门卫追出去两步，说上头还有他的指印。',
  },
  ACT5_SHEN_PHOTO: {
    title: '蓝线补的鞋', proof: 'DOC-PHOTO', question: '哪件物证上，能看见她低头找的东西？',
    match: '沈岚认得照片里的人。她管04号叫小梅。',
    dispatch: '小梅，鞋尖用蓝线补过。让家里人再说一遍补在哪只脚上。',
    coda: '民警把相片装进纸袋，在封口写下“小梅”。写到鞋的颜色，许明摇头。“蓝的是线。”',
  },
  ACT5_SHEN_SPOON: {
    title: '没敲的那一下', proof: 'CLUE-ZHAO-VOICE', question: '她听见赵师傅喊。哪盘带子里还能听见他求着打电话？',
    match: '沈岚听得到那个人，也够得着管子。那晚她没有敲。',
    dispatch: '赵建国。车牌可以慢慢查，先给他家里回个电话。',
    coda: '电话那头问车找着了没有。民警说找着了。隔了好一阵，那头才问人。',
  },
  ACT5_SHEN_BUCKLE: {
    title: '空下来的手', proof: 'DOC-LETTER', question: '她让许明念给秀珍听。谁在窗外看见她摘眼镜？',
    match: '周海写下了窗里那双手做的事。沈岚亲口把最后三个字补齐了。',
    dispatch: '信封上有地址吗？留好原信，别把夹页抽出来。',
    coda: '信念到摘眼镜那里，许明停了停，把沈岚交代的三个字也念给了秀珍。',
  },
  ACT5_GU_WANG_RECORDING: {
    title: '我没提过白雾', proof: 'CLUE-WANG-TAPE', question: '顾承安抢先说出了什么？找出王磊亲口讲的那一段。',
    match: '我只提过带子。还没放给他听，他就知道王磊说过白雾。',
    dispatch: '两段分开留。我要听清是谁先提的白雾。',
    coda: '两盘带子分开装袋。记录员在顾承安那一袋上补了六个字，“此时尚未播放”。',
    implicatesGu: true,
  },
  ACT5_GU_PA: {
    title: '删掉的四个字', proof: 'DOC-LOFT-LOG', question: '断线以后还算在岗。谁在监视桌边记下了这条规矩？',
    match: '陈默在页边记下的规矩，是顾承安亲口叫人改印的。',
    dispatch: '旧版交班表，找还印着“本人应答”的那一批。',
    coda: '印刷厂的老师傅翻出一张旧样。许明指着“本人应答”四个字，问能不能给自己留一张。',
    implicatesGu: true,
  },
  ACT5_GU_POSTER: {
    title: '亭窗上的寻人启事', proof: 'DOC-PHOTO', question: '顾承安认得寻人启事上的鞋。哪件东西能让家属辨认？',
    match: '沈岚叫她小梅。顾承安见过她母亲，还记得那只鞋。把照片和他的原话一起交出去。',
    dispatch: '小梅，右脚鞋尖有蓝线。查三年前贴在山口的寻人启事。',
    coda: '派出所送来一张寻人启事的留底。右脚鞋尖，蓝线补过。许明照着照片底下的字，把“04”改成了“罗冬梅”。',
    implicatesGu: true,
  },
} as const satisfies Record<string, Statement>;

export type StatementId = keyof typeof STATEMENTS;
export function isStatement(id: unknown): id is StatementId {
  return typeof id === 'string' && Object.hasOwn(STATEMENTS, id);
}

export const MEI_WITNESSES: readonly StatementId[] = [
  'ACT3_SHEN_ICE', 'ACT3_SHEN_REGISTER', 'ACT4_SHEN_RECEIPT', 'ACT5_SHEN_PHOTO',
];
