import { CHARACTER_DOSSIERS, CONTRADICTIONS, ENDING_SCENES, ORDER_BACK_READING_ID } from '../data/storyData';
import { EXPANSION_CALLOUTS, EXPANSION_WAYPOINTS } from '../data/expansionData';
import type { CharacterDossier, CharacterId, EvidenceId, GameState, RoomId } from '../types';
import { HORROR_TIMING } from './storyEngine';

export type ChenStance = 'guarded' | 'wary' | 'complacent';
export type ShenStance = 'hostile' | 'cautious' | 'allied';

const chenNotes = {
  guarded: { label: '点全名', remark: '他掐了烟，隔着话筒叫了一声许明。' },
  wary: { label: '等回话', remark: '他叫一声许师傅，停下来听你手里在动什么。' },
  complacent: { label: '替你填单', remark: '他替小许填好了交班栏，只空着签字的地方。' },
};
const shenNotes = {
  hostile: { label: '收了手', remark: '她把袖口缩了回去，勺柄搁在门后不再响。' },
  cautious: { label: '隔着门', remark: '纸条递到门缝边，她的指头还压着一角。' },
  allied: { label: '留着门缝', remark: '她拿勺柄抵住门缝，等你先把手抽走。' },
};

export function getTrustProfile(state: Pick<GameState, 'chenTrust' | 'shenTrust'>) {
  const chenStance: ChenStance = state.chenTrust <= -20 ? 'guarded' : state.chenTrust >= 8 ? 'complacent' : 'wary';
  const shenStance: ShenStance = state.shenTrust <= -20 ? 'hostile' : state.shenTrust >= 8 ? 'allied' : 'cautious';
  return {
    chenStance, chenLabel: chenNotes[chenStance].label, chenRemark: chenNotes[chenStance].remark,
    shenStance, shenLabel: shenNotes[shenStance].label, shenRemark: shenNotes[shenStance].remark,
  };
}

/** Scale rising ambient dread and initial detection gain. The two bonuses are seconds of ordinary Act 4 waiting. */
export function getTrustGameplayModifiers(state: GameState) {
  const { chenStance, shenStance } = getTrustProfile(state);
  const ordinary = state.ending === 'none' && state.bulkheadChoice === 'none';
  const complacent = ordinary && chenStance === 'complacent';
  const guarded = ordinary && chenStance === 'guarded';
  return {
    ambientDreadMultiplier: complacent && state.act < 3 ? 0.9 : 1,
    firstPatrolDelayBonusSec: complacent ? 5 : 0,
    patrolCooldownBonusSec: complacent ? 4 : guarded ? -3 : 0,
    detectionMultiplier: guarded && state.horror.stalker.phase !== 'hunting' ? 1.12 : 1,
    pipeDistractionEnabled: shenStance === 'allied' && state.act >= 3 && state.ending === 'none'
      && state.bulkheadChoice !== 'SEAL_SHEN' && state.bulkheadChoice !== 'SEAL_BOTH',
  };
}

/**
 * V2 stores at most 26 seconds in nextWaveSec. Seed it with the original 24/26 and multiply
 * the director's waiting rate by this value for both the time-to-boundary and countdown.
 * A completed lit wave leaves its 18-second age in the dormant stalker until the next wave.
 */
export function getTrustPatrolClockRate(state: GameState): number {
  const stalker = state.horror.stalker;
  if (state.act !== 4 || stalker.active || state.bulkheadChoice !== 'none' || state.ending !== 'none') return 1;
  const mods = getTrustGameplayModifiers(state);
  const afterLitWave = Math.abs(stalker.patrolTimerSec - HORROR_TIMING.patrolDurationSec) < 0.000001;
  const base = afterLitWave ? HORROR_TIMING.patrolCooldownSec : HORROR_TIMING.firstPatrolDelaySec;
  const bonus = afterLitWave ? mods.patrolCooldownBonusSec : mods.firstPatrolDelayBonusSec;
  return base / (base + bonus);
}

export interface ShenPipeDistraction {
  waveStartMs: number;
  targetRoomId: 'DUCT-07';
  targetPosition: [number, number, number];
  durationSec: number;
  detectionAfter: number;
}

/**
 * Sample after elapsedSec and patrolTimerSec advance together. On delivery, remember waveStartMs
 * and steer toward the corridor lip of the duct for durationSec before resuming detection.
 */
export function getShenPipeDistraction(state: GameState, lastHelpedWaveMs: number | null = null): ShenPipeDistraction | null {
  const stalker = state.horror.stalker;
  if (!getTrustGameplayModifiers(state).pipeDistractionEnabled || !stalker.active || stalker.phase === 'retreating') return null;
  const waveStartMs = Math.round((state.elapsedSec - stalker.patrolTimerSec) * 1000);
  if (lastHelpedWaveMs === waveStartMs) return null;
  const [x, , z] = state.playerPos;
  if (stalker.detection < 45 && Math.hypot(x - stalker.position[0], z - stalker.position[2]) > 3) return null;
  return {
    waveStartMs, targetRoomId: 'DUCT-07', targetPosition: [14, 0, -2.1],
    durationSec: 3, detectionAfter: Math.max(0, stalker.detection - 35),
  };
}

export function canTriggerShenPipeDistraction(state: GameState, lastHelpedWaveMs: number | null = null): boolean {
  return getShenPipeDistraction(state, lastHelpedWaveMs) !== null;
}

export interface ReactiveRoomCallout {
  id: 'dorm-bowls' | 'archive-deck' | 'archive-old-tape' | 'isolation-chair' | 'corridor-wheel'
    | 'desk-ticket' | 'pump-grate' | 'corridor-slot' | 'duct-handset' | 'loft-return' | 'loft-return-cut'
    | 'dorm-letter' | 'archive-log';
  speaker: 'CHEN' | 'SHEN';
  speakerLabel: string;
  channel: 'pa_intercom' | 'slot_whisper';
  text: string;
}

/** Supply the IDs already delivered this run. All variations of one occasion share one ID. */
export function getReactiveRoomCallout(state: GameState, roomId: RoomId, heardIds: readonly string[] = []): ReactiveRoomCallout | null {
  if (state.ending !== 'none' || state.activeDialogueId || state.horror.blackoutActive || state.act === 3) return null;
  const { chenStance, shenStance } = getTrustProfile(state);
  const found = state.discoveredEvidence;
  const seal = state.bulkheadChoice;
  const loft = state.expansion?.loft;
  const atMic = !loft?.paSabotaged && !state.horror.stalker.active && (seal === 'none' || seal === 'SEAL_SHEN');
  function line(id: ReactiveRoomCallout['id'], speaker: ReactiveRoomCallout['speaker'], text: string,
    channel: ReactiveRoomCallout['channel'] = speaker === 'SHEN' ? 'slot_whisper' : 'pa_intercom'): ReactiveRoomCallout | null {
    if (heardIds.includes(id)) return null;
    return { id, speaker, text, channel, speakerLabel: speaker === 'SHEN' ? '沈岚' : state.act < 3 ? '“周海”' : '陈默' };
  }
  switch (roomId) {
    case 'CR-01':
      if (!atMic || !state.seenDialogues.includes('ACT1_CHEN_INTRO')) return null;
      return line('desk-ticket', 'CHEN', chenStance === 'guarded'
        ? '许明，桌上的蓝票还在吧？把手挪开。' : '小许，半张蓝票折好。纸边一毛，门卫就得拿胶水拼。');
    case 'PWR-03':
      if (!atMic) return null;
      return line('pump-grate', 'CHEN', found.includes('CLUE-ZHOU-DEAD')
        ? '饭盒搁平。你站直了，盒盖还在响。' : '脚底那块铁格栅得踩边上。上一个把中间踩弯了。');
    case 'DOR-04':
      if (atMic && state.act === 4 && found.includes('DOC-LETTER')) {
        return line('dorm-letter', 'CHEN', '柜里那封信叠好了吗？锁鼻上还挂着他的一根线。');
      }
      if (state.act > 2 || !atMic) return null;
      return line('dorm-bowls', 'CHEN', chenStance === 'guarded'
        ? '许明，站在门口就数得清。别拉衣柜。' : '四个铺，五只碗。缺口那只也搁着吧。');
    case 'ARC-05':
      if (atMic && state.act === 4 && found.includes('DOC-EXP-LOG')) {
        return line('archive-log', 'CHEN', '灰夹克那一行，墨干了。现在翻，不沾手。');
      }
      if (state.act > 2 || !atMic) return null;
      if (heardIds.includes('archive-deck') && found.includes('CLUE-2001-TAPE')) {
        return line('archive-old-tape', 'CHEN', '听见东西掉了就够了。带子倒回去。');
      }
      if (chenStance === 'guarded') return line('archive-deck', 'CHEN', '别往桌底下看。灰夹克，站直了。');
      if (found.includes('ITEM-HARDHAT')) return line('archive-deck', 'CHEN', '帽衬的粉笔灰先拍干净，再碰带子。');
      return line('archive-deck', 'CHEN', chenStance === 'complacent'
        ? '小许，替我把磁带机盖上。那块布在手边。' : '档案室没多少值钱东西，别翻坏了磁带机。');
    case 'ISO-06':
      if (state.act !== 4 || seal === 'SEAL_BOTH') return null;
      if (atMic && (seal === 'SEAL_SHEN' || (chenStance === 'guarded' && shenStance !== 'allied'))) {
        return line('isolation-chair', 'CHEN', '椅子背后。你弯腰我也看得见，别去摸椅脚。');
      }
      if (seal === 'SEAL_SHEN') return null;
      if (shenStance === 'hostile') return line('isolation-chair', 'SHEN', '听管子也没用。你手够得着，自己拿。');
      if (found.includes('DOC-LEDGER')) return line('isolation-chair', 'SHEN', '你怀里那本别贴着墙。墙上返潮。');
      return line('isolation-chair', 'SHEN', shenStance === 'allied'
        ? '轮子下面垫一下袖子，别让它磕着椅背。' : '进来就把门扶住。它回弹那一下，北阁听得见。');
    case 'DUCT-07':
      if (state.act !== 4 || seal === 'SEAL_BOTH' || seal === 'SEAL_SHEN') return null;
      return line('duct-handset', 'SHEN', found.includes('DOC-SCRATCH')
        ? '松板抬起来再挪。王磊拖过一次，墙根还有白印。' : '听完扶着听筒挂。铁钩碰墙，他在上头也听得见。');
    case 'COR-02': {
      const [x, , z] = EXPANSION_WAYPOINTS.hatch_foot.position;
      if ((state.loftVisited || loft?.paSabotaged) && !loft?.playerInLoft && Math.hypot(state.playerPos[0] - x, state.playerPos[2] - z) <= 1.15) {
        // The vent beside the ladder still carries a voice when Chen has lost the PA.
        if (loft?.paSabotaged) return line('loft-return-cut', 'CHEN', EXPANSION_CALLOUTS.loft_descent_cut, 'slot_whisper');
        if (atMic) return line('loft-return', 'CHEN', '梯子收好，小许。最下面一级还在敲墙。');
      }
      if (atMic && state.act < 3 && state.seenDialogues.includes('ACT1_CHEN_INTRO')) {
        return line('corridor-slot', 'CHEN', '走这边。焊门底下那道缝，刚够卡住一只鞋尖。');
      }
      if (!atMic || seal !== 'none' || state.wheelMountedOnExit
        || !state.keyItems.some(id => id === 'ITEM-WHEEL-MAIN' || id === 'ITEM-WHEEL-BACKUP')) return null;
      return line('corridor-wheel', 'CHEN', chenStance === 'complacent' ? '小许，沉就换只手。我给你看着门。'
        : chenStance === 'guarded' ? '手轮举高点。我只看得见你半边袖子。' : '轮子拿到了？先别往门上装。');
    }
    default:
      return null;
  }
}

export interface TrustEndingScene {
  title: string;
  /** Includes the coda as its last paragraph, ready for the ending overlay. */
  lines: string[];
  coda: string;
}

export function getEndingSceneForState(state: GameState): TrustEndingScene | null {
  const ending = state.ending;
  if (ending === 'none') return null;
  const base = ENDING_SCENES[ending];
  const { chenStance, shenStance } = getTrustProfile(state);
  const lines = [...base.lines];
  let coda: string;
  switch (ending) {
    case 'true_dawn_escape':
      if (shenStance === 'allied') {
        lines[1] = '沈岚把王磊的带盒裹进撕下来的袖口，塞进他手里。她赤脚跨过水沟，在林子边停了停。';
        coda = '“到了干处再拆。”雨棚底下，许明摸到铜扣脱落后剩的两根线。';
      } else if (shenStance === 'hostile') {
        lines[1] = '王磊的带盒硌着肋骨。沈岚侧身从他旁边过去，没往他脸上看。';
        coda = '到了水沟那头，她才说了一句：“账上有我的名字，你照着念。”';
      } else {
        coda = '山下的商店刚卸门板。许明借了电话，把带盒搁在电话簿上。';
      }
      break;
    case 'bad_freed_killer':
      if (chenStance === 'complacent') {
        lines[1] = '雾漫过鞋尖。陈默轻轻拍了下小窗，叫他把半张蓝票收好，别让汗洇了字。';
        coda = '“小许，歇着吧。回执我替你签。”窗外咔哒一声，笔帽扣上了。';
      } else if (chenStance === 'guarded') {
        lines[1] = '陈默用鞋尖把门下露出的衣角推进去，伸手拧紧小窗。白雾贴住玻璃。';
        coda = '北阁的电话只响了一声。“顾先生，收到了。”他撕下蓝票，夹进簿子。';
      } else {
        coda = '第二天的交班纸压在话机底下。领手机那一格已经划了斜线。';
      }
      break;
    case 'secret_seal_both':
      if (state.discoveredDocuments.includes('DOC-LEDGER')) {
        lines.push('暗道里取出的总账还贴在胸口。沈岚的手印，一共十四张收条，许明把页角折好。');
      } else if (CONTRADICTIONS.every(link => state.solvedContradictions.includes(link.id))) {
        lines.push('问到十四张收条，许明只把井下听来的顾承安的名字写进待查栏，钱数留待找到总账再核。');
      } else {
        lines.push('问到钱是怎么付的，许明把能认出的声音又放了一遍，笔录上留着几行空白。');
      }
      if (state.expansion?.act5?.evidence.includes('DOC-GU-STUB'))
        lines.push('许明翻开随身那张派工底联，指给接警员看经手栏里顾承安的签字。');
      coda = shenStance === 'allied' ? '抄到沈岚，许明多说了一句：“门后敲管子的也是她。”接警员把这句写在她名字下面。'
        : chenStance === 'complacent' ? '问话的人倒回带子。“这个小许是谁？”许明把笔拿过来，签了全名。'
          : '接警员问是谁送他下井。许明在笔录上写下顾承安的名字。';
      break;
    case 'bad_killed_underground':
      lines[0] = state.bulkheadChoice === 'SEAL_BOTH'
        ? '两道闸还锁着，头顶的检修板落在脚边。警铃盖过了第二下脚步，许明没摸到出口的轮轴。'
        : state.act === 3 ? '顶灯从熄下去就没再亮。提灯第二次停住，灰夹克从门边滑到了地上。'
          : '主廊的顶灯已经亮了。提灯又走回这扇门，门槛上留下灰夹克的一截拉链。';
      lines[1] = '记录仪跌在许明手边。陈默蹲下去，镜头里只剩他的膝盖。';
      coda = chenStance === 'complacent' ? '“小许，票放哪边了？”他照旧等了一会儿，自己去摸夹克的里袋。'
        : chenStance === 'guarded' ? '他先取带子，再翻衣袋。交班簿上只添了四个字，随身无物。'
          : '陈默把镜头扶正：“灰夹克一件，口袋里半张蓝票。”';
      break;
  }
  return { title: base.title, lines: [...lines, coda], coda };
}

export function getDynamicCharacterDossier(state: GameState, charId: CharacterId): CharacterDossier {
  const dossier = { ...CHARACTER_DOSSIERS.find(person => person.id === charId)! };
  const profile = getTrustProfile(state);
  const found = state.discoveredEvidence, solved = state.solvedContradictions;
  const hasAny = (...ids: EvidenceId[]) => ids.some(id => found.includes(id));
  const seen = state.seenDialogues;
  const orderBack = seen.includes(ORDER_BACK_READING_ID) || state.viewedDocumentBacks.includes('DOC-ORDER');
  switch (charId) {
    case 'CHEN':
      if (seen.includes('ACT1_CHEN_INTRO')) {
        dossier.name = '“周海”';
        dossier.claimedStatus = '广播里的人自称周海，隔着墙叫得出灰夹克。';
      }
      if (found.includes('DOC-SLOT-NOTE')) dossier.claimedStatus = '纸条称广播里的人叫陈默，落款是沈岚。';
      if (state.horror.act3Triggered || found.includes('CLUE-WANG-TAPE')
        || solved.includes('dead-zhou') || solved.includes('left-hand-smoker')) {
        dossier.name = '陈默';
        dossier.role = '北阁广播值班人';
        dossier.claimedStatus = state.horror.act3Triggered ? '灯灭前他收起假咳，沿检修梯下了楼。' : '喇叭里替周海应声的是陈默。';
        if (found.includes('DOC-EXP-LOG')) dossier.role = '隔离室观察员';
      }
      if (solved.includes('dead-zhou')) dossier.claimedStatus = '周海还在格栅下，北阁替他交班的是陈默。';
      if (found.includes('CLUE-CHEN-LEFT-HAND')) dossier.portraitHint = '烟压在簿子左边，门栓上也留下了左掌。';
      if (state.expansion?.loft?.paSabotaged) dossier.claimedStatus = '北阁的两只插头都已拔下，陈默的声音只传到铁网边。';
      if (state.chenTrust !== 0 || seen.includes('ACT1_CHEN_INTRO')) dossier.knownTraits = profile.chenRemark;
      break;
    case 'SHEN': {
      const tiedBelts = hasAny('DOC-LETTER', 'CLUE-PHOTO-REFLECTION') || solved.includes('shen-blood-hands');
      if (found.includes('DOC-SLOT-NOTE') || seen.includes('ACT1_SHEN_SLOT') || seen.includes('ACT3_SHEN_HANDSET')) {
        dossier.name = '沈岚';
        dossier.claimedStatus = '门内的人说，听见管子响三下就去看饭盒。';
        dossier.portraitHint = '她按住纸角，手背上垂着少一颗铜扣的袖口。';
      }
      if (tiedBelts || found.includes('DOC-LEDGER')) {
        dossier.name = '沈岚';
        dossier.role = tiedBelts ? '夜班看守' : '旧班领款人';
      }
      if (solved.includes('shen-blood-hands')) dossier.claimedStatus = '替04号扣皮带的那只手，在十四张凭条上按过印。';
      else if (found.includes('DOC-LEDGER')) dossier.claimedStatus = '一张凭条按一个手印，她领了十四个月。';
      else if (found.includes('CLUE-PHOTO-REFLECTION')) dossier.claimedStatus = '窗玻璃里，她的胸牌贴在04号脸边。';
      else if (found.includes('DOC-LETTER')) dossier.claimedStatus = '周海信里记下了她捆人时替姑娘摘眼镜的事。';
      if (state.shenTrust !== 0 || seen.includes('ACT1_SHEN_SLOT')) dossier.knownTraits = profile.shenRemark;
      break;
    }
    case 'ZHOU':
      if (hasAny('DOC-SLOT-NOTE', 'DOC-PUMP-LOG', 'DOC-MEDICAL', 'DOC-LETTER', 'ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD')) {
        dossier.name = '周海';
        dossier.role = '泵房老电工';
      }
      if (found.includes('DOC-SLOT-NOTE')) dossier.claimedStatus = '纸条请人去泵房认一只刻了周海名字的饭盒。';
      if (found.includes('DOC-PUMP-LOG')) dossier.claimedStatus = state.viewedDocumentBacks.includes('DOC-PUMP-LOG')
        ? '他在交班卡背面叫抽烟的人上楼去。' : '交班卡背面露出一行字，挂绳挡住了落款。';
      if (found.includes('DOC-MEDICAL')) dossier.knownTraits = '领哮喘药的一栏，他一向用右手签字。';
      if (hasAny('ITEM-ZHOU-REMAINS', 'CLUE-ZHOU-DEAD')) {
        dossier.claimedStatus = '格栅下的表停在 23:12，吸入器还系在袖口。';
        dossier.portraitHint = '许明抬起格栅时，那截戴表的腕骨也跟着抬起来。';
      }
      if (found.includes('DOC-LETTER')) dossier.knownTraits = '他把回家换被的日子写给秀珍，信留在柜里。';
      break;
    case 'LIN':
      if (found.includes('TAPE-2001')) dossier.claimedStatus = '旧带盒的标签写着二〇〇一年十一月十四日夜班。';
      if (hasAny('DOC-LETTER', 'CLUE-2001-TAPE') || seen.includes('ACT3_SHEN_GLASSES')) {
        dossier.name = '林博士';
        dossier.role = '旧班人员';
      }
      if (found.includes('DOC-LETTER')) dossier.knownTraits = '周海在家书里记了一句，林博士要停手。';
      if (found.includes('CLUE-2001-TAPE')) dossier.claimedStatus = '旧带里他喊的是周海的药，随后眼镜落了地。';
      if (seen.includes('ACT3_SHEN_GLASSES')) dossier.portraitHint = '沈岚扫过那半副眼镜，簸箕上挂着镜腿的黑线。';
      break;
    case 'WANG':
      if (orderBack || hasAny('ITEM-HARDHAT', 'TAPE-WANG', 'CLUE-WANG-TAPE', 'DOC-EXP-LOG', 'DOC-SCRATCH') || solved.includes('monthly-bait')) {
        dossier.name = '王磊';
        dossier.role = '前班外包工';
      }
      if (orderBack) dossier.claimedStatus = '派工单背面写着王磊 10/19，返程栏空白。';
      if (found.includes('ITEM-HARDHAT')) dossier.claimedStatus = '十月十九的帽签还在，下巴带让干血粘住了。';
      if (found.includes('CLUE-WANG-TAPE')) dossier.claimedStatus = '带子放慢后能听清，他说自己照广播封了门。';
      if (found.includes('DOC-EXP-LOG')) dossier.knownTraits = '观察簿记了四十一小时，饭钱照扣。';
      if (solved.includes('monthly-bait')) dossier.claimedStatus = '帽签和带子对上了日子，下一张派工单已经姓许。';
      if (found.includes('DOC-SCRATCH')) dossier.knownTraits = '钉子划过椅底，最后一笔一直拖到椅脚。';
      break;
    case 'PLAYER':
      if (found.includes('DOC-ORDER')) dossier.claimedStatus = '顾先生扣下手机，在派工单上描重了灰夹克三个字。';
      if (orderBack) dossier.claimedStatus = '回执翻过来，许明前头还排着王磊和赵建国。';
      if (found.includes('DOC-EXP-LOG')) dossier.claimedStatus = '十一月十四日二十三点，观察簿上添了灰夹克一件。';
      if (solved.includes('fresh-blood-trap')) dossier.knownTraits = '夹克口袋里的派工单上，他的名字排在第三。';
      if (state.expansion?.loft?.collectedLoftItems.includes('ITEM-BLUE-TICKET')) {
        dossier.portraitHint = '夹克里半张蓝票拼上另一半，骑缝的红泥印章才全。';
      }
      if (state.expansion?.act5?.evidence.includes('DOC-GU-STUB')) dossier.claimedStatus = '山口底联的收人栏写着许明，经手栏签着顾承安。';
      break;
  }
  return dossier;
}
