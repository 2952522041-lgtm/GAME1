import type { ExpansionEvidenceId } from '../data/expansionData';
import { STATEMENTS, type StatementId } from '../data/testimonies';
import { CASE_CARDS } from '../systems/caseFile';
import { lineup, recordedPrompt, transcript } from '../systems/recorder';
import type { GameState } from '../types';

interface RecorderPanel {
  game: GameState;
  clips: StatementId[];
  evidence: ExpansionEvidenceId[];
  onCue: (id: StatementId | null, proof?: ExpansionEvidenceId) => GameState;
  onRead?: (id: StatementId | null) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function button(cls: string, text: string, press: () => void) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', press);
  return b;
}

const channels = {
  pa_intercom: '站内广播', duct_handset: '暗道听筒', face_to_face: '井口雨棚', telephone: '山口电话',
  through_grille: '北阁检修网', narration: '现场', slot_whisper: '门缝',
};

/** Keep selection and failed attempts local to this open folder. Only a verified cue changes the save. */
export function renderRecorderPanel(host: HTMLElement, props: RecorderPanel) {
  const { game, evidence, clips, onCue, onRead } = props;
  const connected = game.expansion?.act5?.policeCall;
  let priority = game.expansion?.act5?.priority;
  const deck = el('section', 'recorder');
  const index = el('div', 'rec-index');
  const paper = el('article', 'rec-sheet');
  const register = el('div', 'rec-register');
  register.setAttribute('role', 'status');
  const list = el('div', 'rec-clips');
  const keys = new Map<StatementId, HTMLButtonElement>();
  const pad = (n: number) => String(n).padStart(2, '0');
  index.append(el('div', 'rec-brand', 'CAM-04　/　现场摘录'), list);
  deck.append(index, paper);
  host.append(deck, register);

  function updateRegister() {
    register.textContent = connected
      ? (priority ? '接警台已录下「' + STATEMENTS[priority].title + '」。' : '地址已报出。接警通话已经结束。')
      : (priority ? '待外放 · ' + STATEMENTS[priority].title + '　／　拨通 110 时播放。接通前可以换一段。'
        : '选一段原话，找出能印证它的物证。拨通 110 时，许明会把这段放给接警员听。');
    for (const [id, key] of keys) key.classList.toggle('is-cued', priority === id);
  }

  function show(id: StatementId) {
    for (const [other, key] of keys) key.setAttribute('aria-pressed', String(other === id));
    const node = transcript(id), clip = STATEMENTS[id];
    const head = el('header', 'rec-heading');
    head.append(el('span', '', channels[node.channel] + '　/　' + node.speakerLabel),
      el('span', '', '摘录 ' + pad(clips.indexOf(id) + 1)));
    const prompt = recordedPrompt(id);
    const quote = el('blockquote', 'rec-quote', node.lines.join(' '));
    const work = el('div', 'rec-work');
    const feedback = el('div', 'rec-feedback');
    feedback.setAttribute('role', 'status');
    paper.replaceChildren(head);
    if (prompt) paper.append(el('p', 'rec-prompt', '许明　' + prompt));
    paper.append(quote, work);
    paper.scrollTop = 0;
    if (onRead) head.append(button('rec-read', '朗读', () => onRead(id)));
    if (priority === id) {
      work.append(el('strong', 'rec-stamp', connected ? '已接报' : '待外放'),
        el('h3', '', CASE_CARDS[clip.proof].title), el('p', 'rec-match', clip.match));
      if (!connected) work.append(button('rec-clear', '撤下这段', () => commit(null)));
      else work.append(el('p', 'rec-answer', '接警员　' + clip.dispatch));
      return;
    }
    const choices = lineup(id, evidence);
    work.append(el('h3', '', clip.question));
    if (connected || !choices.length) {
      work.append(el('p', 'rec-match', choices.length ? '佐证 · ' + CASE_CARDS[clip.proof].title : '随身的物证还对不上这句话，先留着。'));
      return;
    }
    const options = el('div', 'rec-options');
    function commit(next: StatementId | null, proof?: ExpansionEvidenceId) {
      const updated = onCue(next, proof);
      priority = updated.expansion?.act5?.priority;
      if (priority !== next) {
        feedback.textContent = '这件物证对不上。再读一遍原话。';
        return;
      }
      updateRegister();
      show(id);
      paper.querySelector<HTMLButtonElement>('.rec-clear, .rec-option')?.focus?.({ preventScroll: true });
    }
    for (const proof of choices) {
      const b = button('rec-option', CASE_CARDS[proof].title, () => {
        commit(id, proof);
        if (priority !== id) b.classList.add('is-rejected');
      });
      options.append(b);
    }
    work.append(options, feedback);
  }

  for (const id of [...clips].reverse()) {
    const key = button('rec-track', '', () => { onRead?.(null); show(id); });
    const tag = el('span', 'rec-track-text');
    tag.append(el('small', '', transcript(id).speakerLabel), el('strong', '', STATEMENTS[id].title));
    key.append(el('span', 'rec-number', pad(clips.indexOf(id) + 1)), tag);
    keys.set(id, key);
    list.append(key);
  }
  if (clips.length) show(connected && priority ? priority : clips[clips.length - 1]);
  else {
    list.append(el('p', 'rec-blank', '暂时没有摘录'));
    paper.append(el('header', 'rec-heading', '夜班清场　/　许明'),
      el('blockquote', 'rec-quote', '试音。一、二……胸口这盏红灯，隔着夹克都能看见。'),
      el('p', 'rec-match', '留意桌上的派工单。有人叫你时，先听他把话说完。记录仪会自动标记关键对话。'));
  }
  updateRegister();
}
