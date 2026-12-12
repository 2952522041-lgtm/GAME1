import '../src/styles.css';
import './night.css';
import { EXPANSION_DIALOGUES, EXPANSION_WAYPOINTS as W } from '../src/data/expansionData';
import { isStatement, STATEMENTS } from '../src/data/testimonies';
import {
  acceptGuCall, answerGatePhone, attemptAct5Escape, callAct5Police, createInitialAct5State,
  getAct5EndingScene, reconnectGateLine, startShenRainDialogue, type Act5State,
} from '../src/systems/act5Engine';
import { dialogueChoices, resolveConversation } from '../src/systems/conversation';
import { cueStatement, recordedStatements } from '../src/systems/recorder';
import { createInitialGameState } from '../src/systems/storyEngine';
import { renderRecorderPanel } from '../src/ui/recorderPanel';
import { drawPass, setupSound } from './rain';

const scene = document.querySelector<HTMLElement>('#scene')!;
const sound = setupSound(document.querySelector<HTMLButtonElement>('#audio')!);
drawPass(document.querySelector<HTMLCanvasElement>('#hills')!);

// A self-contained scene. The excerpt skips walking, never touches a save or unlocks a gallery entry.
let game = createInitialGameState();
const yard = () => game.expansion!.act5!;
function move(act5: Act5State) {
  game = { ...game, expansion: { act5 } };
}
function restart() {
  game = { ...createInitialGameState(), act: 4, started: true, currentRoom: 'SUR-08',
    seenDialogues: ['ACT1_CHEN_INTRO', 'ACT2_CHEN_PUMP_CALL'] };
  move(startShenRainDialogue({ ...createInitialAct5State(), active: true, route: 'SEAL_CHEN',
    shenOutcome: 'waiting', playerPos: W.shaft_awning.position,
    recordings: ['ACT1_CHEN_INTRO', 'ACT2_CHEN_PUMP_CALL'],
    evidence: ['DOC-ORDER', 'ITEM-ZHOU-REMAINS', 'DOC-MEDICAL', 'DOC-PHOTO', 'TAPE-WANG', 'CLUE-WANG-TAPE'] }));
  conversation();
}

function page(kind: string, label: string, title: string, ...lines: string[]) {
  scene.className = kind;
  scene.replaceChildren();
  const stage = document.createElement('div');
  stage.className = 'directions';
  stage.textContent = label;
  const heading = document.createElement('h1');
  heading.textContent = title;
  scene.append(stage, heading);
  for (const line of lines) {
    const p = document.createElement('p');
    p.textContent = line;
    scene.append(p);
  }
  scene.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function action(label: string, next: () => void) {
  const b = document.createElement('button');
  b.className = 'line';
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', () => { sound.tick(); next(); });
  scene.append(b);
}

function conversation() {
  const id = yard().activeDialogueId!;
  const reply = EXPANSION_DIALOGUES[id];
  const intro = id === 'ACT5_SHEN_RAIN_MEET';
  const location = reply.speaker === 'GU' ? '山口值班亭　 /　外线' : '井口雨棚　 /　面谈';
  page(intro ? 'start' : 'talk', location + (isStatement(id) ? '　 ·　已摘录' : ''),
    intro ? '山口来电' : reply.speakerLabel,
    ...(intro ? ['你是清场工许明。你从井下带出一张照片。玻璃倒影里，04 号掉了一只鞋。'] : []),
    ...reply.lines);
  for (const choice of dialogueChoices(game)) {
    action(choice.text, () => {
      game = resolveConversation(game, choice.id).state;
      if (yard().ending !== 'none') finish();
      else if (yard().activeDialogueId) conversation();
      else if (yard().guCallSource) review();
      else ring();
    });
  }
}

function ring() {
  const cable = reconnectGateLine({ ...yard(), playerPos: W.gate_junction.position });
  move(answerGatePhone({ ...cable, playerPos: W.gate_phone.position }));
  page('talk', '山口值班亭　 /　外线', '电话响了',
    yard().shenOutcome === 'traded_key' ? '沈岚把钥匙按进他手心。爬出水沟，许明才松开拳头。'
      : yard().shenOutcome === 'distracted_driver' ? '油桶咣地响了一声。车灯扫过去，许明贴着车尾摸进亭里。'
      : '沈岚的脚印一直通到沟边。许明顺着沟走，钻进值班亭。',
    '刚接好外线，铃声就响了。派你来清场的顾承安还在山口。');
  sound.ring();
  action('接听，按下记录仪。', () => { move(acceptGuCall(yard())); conversation(); });
  action('挂断。', () => { game = resolveConversation(game, 'hang_up').state; review(); });
}

function review() {
  page('review', '山口值班亭　 /　报警前', '把哪句话交出去？');
  renderRecorderPanel(scene, { game, clips: recordedStatements(game), evidence: yard().evidence,
    onCue: (id, proof) => {
      sound.tick();
      game = cueStatement(game, id, proof);
      return game;
    },
  });
  action('拨通 110', () => {
    move(callAct5Police(yard(), 'gate_phone'));
    const clip = yard().priority;
    page('talk', '110　 /　已接通', '接警员', clip ? STATEMENTS[clip].dispatch : '地址记下了。把摇柄搁下。',
      '七号站山口。你留在网门里面。');
    action('走到网门，等车灯。', () => {
      move(attemptAct5Escape({ ...yard(), playerPos: W.road_barrier.position }));
      finish();
    });
  });
}

function finish() {
  const end = getAct5EndingScene(yard())!;
  page('outcome', '七号封存站　 /　选段结束', end.title, ...end.lines);
  action('回到雨棚，换个问法。', restart);
}
document.querySelector('#reset')!.addEventListener('click', restart);
document.addEventListener('keydown', e => {
  if (!scene.classList.contains('review') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
    scene.querySelectorAll<HTMLButtonElement>('.line')[Number(e.key) - 1]?.click();
  }
});
restart();
