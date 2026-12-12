import { STATEMENTS, isStatement } from '../data/testimonies';
import { EXPANSION_DIALOGUES, GATE_CABINET_CARD, GATE_CABINET_CODE, type ExpansionRoomId } from '../data/expansionData';
import { ACT5_PATROL, callAct5Police, getAct5DialogueChoices, type Act5State, type PolicePhone } from '../systems/act5Engine';
import { LOFT_TIMING, type LoftState } from '../systems/loftEngine';
import { HORROR_TIMING } from '../systems/storyEngine';
import type { RoomId } from '../types';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}
function key(label: string, className: string, press: () => void) {
  const button = el('button', className, label);
  button.type = 'button';
  button.addEventListener('click', press);
  return button;
}

function mountDevice(container: HTMLElement, kind: string, title: string) {
  const backdrop = el('div', 'modal-backdrop exp-device-layer');
  const face = el('section', 'exp-device ' + kind);
  face.setAttribute('role', 'dialog');
  face.setAttribute('aria-modal', 'true');
  face.setAttribute('aria-label', title);
  face.tabIndex = -1;
  face.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    // The game binds Tab to the case board. On a mounted device it moves between keys.
    event.stopPropagation();
    const keys = Array.from(face.querySelectorAll<HTMLButtonElement>('button:enabled')).filter(b => !b.closest('[hidden]'));
    const first = keys[0], last = keys[keys.length - 1];
    if (event.shiftKey && (event.target === first || event.target === face)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && event.target === last) { event.preventDefault(); first?.focus(); }
  });
  backdrop.append(face);
  container.replaceChildren(backdrop);
  face.focus?.({preventScroll:true});
  return { backdrop, face };
}

/** The host owns Act 5 state and re-renders the modal after applying an action.
 * Ringing is a presentation beat: the engine can already have opened Gu's first dialogue node.
 * onHangUp handles both declining and the connected hang_up choice. */
export type FeaturePhonePanelProps = { state: Act5State; onKey?: (digit: string) => void } & (
  | { mode: 'incoming_gu'; ringing: boolean; onAnswer: () => void; onHangUp: () => void; onChoice: (id: string) => void }
  | { mode: 'signal_search'; onClose: () => void }
  | { mode: 'dial_110'; source: PolicePhone; onDial110: (source: PolicePhone) => void; onClose: () => void }
);
const noService = '无服务 —— 前往院落高处或修复值班亭线路';
const phoneDigits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
const keyLegends = ['· ,', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ', '', '+', ''];

function lcdHead(bars: number) {
  const head = el('div', 'exp-lcd-head'), signal = el('span', 'exp-signal'), battery = el('span', 'exp-battery');
  signal.setAttribute('role', 'img');
  signal.setAttribute('aria-label', bars ? '信号 ' + bars + ' 格' : '无移动信号');
  for (let i = 0; i < 4; i++) signal.append(el('i', i < bars ? 'is-lit' : ''));
  battery.setAttribute('role', 'img');
  battery.setAttribute('aria-label', '电池三格');
  head.append(signal, battery, el('time', '', '04:12'));
  return head;
}

/** Render into a dedicated modal mount. The returned backdrop can also be removed directly. */
export function renderFeaturePhonePanel(container: HTMLElement, props: FeaturePhonePanelProps): HTMLElement {
  const { state } = props;
  const { backdrop, face } = mountDevice(container, 'exp-phone', '山口通话');
  const lcd = el('div', 'exp-lcd'), title = el('h2'), body = el('div', 'exp-lcd-body');
  title.setAttribute('aria-live', 'polite');
  const softkeys = el('div', 'exp-softkeys'), pad = el('div', 'exp-phone-pad');
  const shortcuts = new Map<string, () => void>();
  let bars = 0;
  if (props.mode === 'incoming_gu') {
    const node = state.activeDialogueId ? EXPANSION_DIALOGUES[state.activeDialogueId] : undefined;
    bars = state.guCallSource === 'gate_phone' ? 0 : 1;
    if (props.ringing) {
      title.textContent = '来电：顾先生';
      const waves = el('div', 'exp-ring-waves');
      waves.setAttribute('aria-hidden', 'true');
      waves.append(el('i', 'exp-ring-receiver'));
      const status = el('p', 'exp-ring-status', '正在振铃...');
      status.setAttribute('role', 'status');
      body.className += ' is-ringing'; body.append(waves, status);
      softkeys.append(key('接听', 'exp-key exp-answer', props.onAnswer));
    } else if (node?.speaker === 'GU') {
      title.textContent = '通话中 · ' + node.speakerLabel;
      for (const line of node.lines) body.append(el('p', '', line));
      if (isStatement(node.id)) body.append(el('strong', '', '● 记录仪已摘录'));
      const list = el('div', 'exp-choices');
      const choices = getAct5DialogueChoices(state).filter(choice => choice.id !== 'hang_up');
      choices.forEach((choice, index) => {
        const digit = String(index + 1);
        const choose = () => props.onChoice(choice.id);
        list.append(key(digit + '　' + choice.text, '', choose));
        shortcuts.set(digit, choose);
      });
      body.append(list);
    } else {
      title.textContent = '通话已结束';
    }
    softkeys.append(key('挂断', 'exp-key exp-hang', props.onHangUp));
  } else if (props.mode === 'signal_search') {
    title.textContent = '搜寻网络';
    body.append(el('p', '', noService));
    softkeys.append(key('收起', 'exp-key', props.onClose));
  } else {
    const { source } = props;
    const connected = state.policeCall;
    // Ask the pure reducer so range, phone ownership, repairs and an occupied line all agree with gameplay.
    const ready = !connected && callAct5Police(state, source).policeCall === source;
    bars = (connected === 'ridge_signal' || (ready && source === 'ridge_signal')) ? 2 : 0;
    if (connected) {
      title.textContent = '110 · 已接通';
      if (state.priority) {
        body.append(el('strong', '', '已外放 · ' + STATEMENTS[state.priority].title),
          el('p', '', '接警员　' + STATEMENTS[state.priority].dispatch),
          el('p', '', '七号站山口。留在网门里等。'));
      } else body.append(el('p', '', '许明：七号封存站，山口网门。'),
        el('p', '', connected === 'gate_phone' ? '接警员：地址记下了。把摇柄搁下，到网门里等车灯。'
          : '接警员：七号站山口。听清了，你留在网门里面。'));
    } else {
      title.textContent = source === 'gate_phone' ? '值班亭外线' : '紧急呼叫';
      const number = el('output', 'exp-dial-number', '110');
      number.setAttribute('aria-label', '待拨号码');
      body.append(number);
      if (ready && state.recordings?.length) body.append(el('p', '', state.priority
        ? '接通后外放「' + STATEMENTS[state.priority].title + '」。收起后可在卷宗更换。'
        : '只报地址。想附上原话，先收起电话，按 Tab 核对摘录。'));
      if (!ready) {
        let reason = noService;
        if (state.activeDialogueId) reason = '线路占用 · 先结束通话';
        else if (source === 'gate_phone') {
          if (!state.gateLineConnected) reason = '外线已断 · 检查亭外接线盒';
          else reason = state.guCallSource ? '请到亭内电话旁拨号' : '亭内电话正在响 · 先摘机接听';
        }
        body.append(el('p', '', reason));
      }
      let digits = '';
      const dial = key('拨打 110 报警', 'exp-key exp-answer', () => props.onDial110(source));
      dial.disabled = !ready;
      softkeys.append(dial);
      if (ready) {
        const enter = (value: string) => {
          digits = value;
          number.textContent = digits || '110';
          dial.disabled = digits !== '' && digits !== '110';
        };
        for (const digit of phoneDigits) {
          if (digit === '*') shortcuts.set(digit, () => enter(''));
          else if (digit === '#') shortcuts.set(digit, () => { if (!dial.disabled) dial.click(); });
          else shortcuts.set(digit, () => enter((digits + digit).slice(0, 3)));
        }
      }
    }
    softkeys.append(key('收起', 'exp-key', props.onClose));
  }

  for (const [index, digit] of phoneDigits.entries()) {
    const action = shortcuts.get(digit);
    const button = el('button', 'exp-key', digit);
    button.type = 'button';
    button.setAttribute('data-letters', keyLegends[index]);
    button.disabled = !action;
    if (action) button.addEventListener('click', () => { props.onKey?.(digit); action(); });
    if (digit === '*') button.setAttribute('aria-label', '清除号码');
    if (digit === '#') button.setAttribute('aria-label', '拨号');
    pad.append(button);
  }
  const legends = el('div', 'exp-lcd-softkeys');
  legends.setAttribute('aria-hidden', 'true');
  for (const button of Array.from(softkeys.children)) legends.append(el('span', '', button.textContent ?? ''));
  lcd.append(lcdHead(bars), title, body, legends);
  face.append(el('div', 'exp-earpiece'), lcd, softkeys, pad);
  return backdrop;
}

export interface GateCabinetPanelProps {
  state: Pick<Act5State, 'evidence' | 'gateCabinetUnlocked'>;
  /** Return unlockGateCabinet's resulting gateCabinetUnlocked flag. No argument selects the brass key. */
  onUnlock: (code?: string) => boolean;
  onClose: () => void;
}
export function renderGateCabinetPanel(container: HTMLElement, props: GateCabinetPanelProps): HTMLElement {
  const title = '山口铁柜 · 第三格';
  const { backdrop, face } = mountDevice(container, 'exp-cabinet', title);
  const head = el('header', 'exp-cab-head');
  head.append(el('h2', '', title), key('合上', 'exp-key', props.onClose));
  const slots = el('div', 'exp-compartments');
  slots.setAttribute('role', 'list'); slots.setAttribute('aria-label', '柜格锁扣');
  const svgNS = 'http://www.w3.org/2000/svg';
  const badges = ['壹','贰','叁'].map((numeral, index) => {
    const tab = el('div', index === 2 ? 'exp-slot is-third' : 'exp-slot');
    const icon = document.createElementNS(svgNS, 'svg'), state = el('small','','已锁');
    icon.setAttribute('class', 'exp-lock-icon');
    icon.setAttribute('viewBox', '0 0 18 18');
    const shackle = document.createElementNS(svgNS, 'path');
    shackle.setAttribute('d', 'M5 10V6a4 4 0 0 1 8 0v4');
    shackle.setAttribute('fill', 'none');
    shackle.setAttribute('stroke', 'currentColor');
    shackle.setAttribute('stroke-width', '2');
    const body = document.createElementNS(svgNS, 'path');
    body.setAttribute('d', 'M3 9h12v7H3z');
    body.setAttribute('fill', 'currentColor');
    icon.append(shackle, body);
    tab.setAttribute('role','listitem'); icon.setAttribute('aria-hidden','true');
    tab.append(icon, el('b','',numeral), state); slots.append(tab);
    return { tab, state, shackle };
  });
  const controls = el('div'), result = el('p', 'exp-lock-result');
  result.setAttribute('role', 'status');
  const card = el('div','exp-shift-card');
  card.append(el('p', 'exp-inscription', '九月十一日 / 十月十九日'));
  for (const line of GATE_CABINET_CARD) card.append(el('p', 'exp-card', line));
  face.append(head, slots, card, controls, result);
  const opened = () => {
    controls.hidden = true; result.textContent = '第三格已打开';
    badges[2].tab.className = 'exp-slot is-third is-open'; badges[2].state.textContent = '已开';
    badges[2].shackle.setAttribute('d', 'M5 10V6a4 4 0 0 1 8 0');
  };
  if (props.state.gateCabinetUnlocked) {
    opened();
    return backdrop;
  }

  const display = el('output', 'exp-wheels');
  display.setAttribute('aria-label', '四位机械拨轮');
  const wheels = Array.from(GATE_CABINET_CODE, () => el('span', '', '·'));
  display.append(...wheels);
  const digits = wheels.map(() => '');
  const refresh = () => {
    wheels.forEach((wheel, i) => {
      wheel.className = digits[i] === '' ? 'is-undialed' : '';
      wheel.textContent = digits[i] || '·';
      wheel.setAttribute('data-next', digits[i] && String((Number(digits[i]) + 1) % 10));
      wheel.setAttribute('data-prev', digits[i] && String((Number(digits[i]) + 9) % 10));
    });
    submit.disabled = digits.includes('');
    result.textContent = '';
  };
  function enterDigit(digit: string) {
    const empty = digits.indexOf('');
    if (empty >= 0) { digits[empty] = digit; refresh(); }
  }
  const unlock = (withKey: boolean) => {
    if (controls.hidden) return;
    if (withKey ? props.onUnlock() : props.onUnlock(digits.join(''))) opened();
    else {
      digits.fill(''); refresh();
      result.textContent = withKey ? '钥匙没转动。' : '拨轮没咬合。对照柜门上的日期再试。';
    }
  };
  if (props.state.evidence.includes('ITEM-GATE-KEY')) {
    controls.append(key('使用三号柜黄铜钥匙开锁', 'exp-key exp-brass', () => unlock(true)));
  }
  const grid = el('div', 'exp-cab-pad');
  const submit = key('开锁', 'exp-key exp-unlock', () => unlock(false));
  const lock = el('div','exp-lock-mechanism');
  for (const direction of [1,-1]) {
    const row = el('div','exp-wheel-arrows');
    wheels.forEach((_, i) => {
      const arrow = key(direction > 0 ? '▴' : '▾', 'exp-wheel-turn', () => {
        const from = digits[i] === '' && direction > 0 ? -1 : Number(digits[i]);
        digits[i] = String((from + direction + 10) % 10); refresh();
      });
      arrow.setAttribute('aria-label', '第' + (i+1) + '轮' + (direction > 0 ? '向上拨' : '向下拨'));
      row.append(arrow);
    });
    lock.append(row);
    if (direction > 0) lock.append(display);
  }
  for (const digit of '1234567890') {
    if (digit === '0') grid.append(key('清除', 'exp-key', () => { digits.fill(''); refresh(); }));
    grid.append(key(digit, 'exp-key', () => enterDigit(digit)));
  }
  grid.append(submit);
  controls.append(lock, grid); refresh();
  face.addEventListener('keydown', event => {
    if (controls.hidden || event.ctrlKey || event.altKey || event.metaKey) return;
    if (/^[0-9]$/.test(event.key)) enterDigit(event.key);
    else if (event.key === 'Backspace') {
      const last = digits.map(Boolean).lastIndexOf(true);
      if (last >= 0) { digits[last] = ''; refresh(); }
    } else if (event.key === 'Enter' && event.target === face && !submit.disabled) submit.click();
    else return;
    event.preventDefault(); event.stopPropagation();
  });
  return backdrop;
}

const hudCss = `
.exp-hud { position:absolute; top:clamp(14px,2.6vh,30px); left:50%; transform:translateX(-50%); pointer-events:none;
  width:max-content; max-width:calc(100% - 24px); padding:6px 12px; border-left:3px solid #898e78; border-radius:2px;
  background:rgba(21,26,24,.92); color:#d8d9c8; font:13px/1.45 var(--font-sans,sans-serif); font-variant-numeric:tabular-nums; }
.exp-hud.is-loft { border-color:#c29959; } .exp-hud.is-danger { border-color:#b65a4c; color:#f1d6bc; }
.exp-hud small { display:block; color:#c4c2b4; font-size:12px; }
.exp-hud meter { display:block; width:100%; height:5px; margin:4px 0 1px; appearance:none; background:#312e28; border:0; }
.exp-hud meter::-webkit-meter-bar { background:#312e28; border:0; }
.exp-hud meter::-webkit-meter-optimum-value { background:#bc9454; } .exp-hud meter::-moz-meter-bar { background:#bc9454; }
.exp-hud.is-danger meter::-webkit-meter-optimum-value { background:#b65a4c; } .exp-hud.is-danger meter::-moz-meter-bar { background:#b65a4c; }
.exp-hud[hidden], .exp-hud [hidden] { display:none; }
@media (max-width:650px) { .exp-hud { top:clamp(82px,15vh,120px); } }
`;

export interface ExpansionHudState {
  roomId: ExpansionRoomId | RoomId | null;
  loft?: Pick<LoftState, 'playerInLoft' | 'loftEscapeUrgencySec' | 'boltDropped'>;
  act5?: Act5State;
  /** The scene can report a beam crossing before the patrol's suspicion reaches its warning threshold. */
  inHeadlights?: boolean;
}
export interface ExpansionHudController {
  update(state: ExpansionHudState): void;
  clear(): void;
  dispose(): void;
}
export function createExpansionHudController(root: HTMLElement): ExpansionHudController {
  const strip = el('aside', 'exp-hud'), line = el('div'), hint = el('small'), meter = el('meter');
  strip.setAttribute('aria-label', '现场状态');
  meter.setAttribute('aria-label', '陈默返回前剩余秒数');
  strip.hidden = true;
  strip.append(el('style', '', hudCss), line, meter, hint);
  root.append(strip);
  let disposed = false;
  function clear() {
    strip.hidden = true;
    line.textContent = hint.textContent = '';
    meter.hidden = hint.hidden = true;
  }
  function show(message: string, detail: string, tone: string) {
    const className = ('exp-hud ' + tone).trimEnd();
    if (strip.className !== className) strip.className = className;
    if (line.textContent !== message) line.textContent = message;
    if (hint.textContent !== detail) hint.textContent = detail;
    hint.hidden = !detail;
    strip.hidden = false;
  }
  return {
    update({ roomId, loft, act5, inHeadlights }) {
      if (disposed) return;
      if (roomId === 'LOFT-08' && loft?.playerInLoft && Number.isFinite(loft.loftEscapeUrgencySec) && loft.loftEscapeUrgencySec > 0) {
        const left = Math.ceil(loft.loftEscapeUrgencySec);
        meter.max = HORROR_TIMING.patrolDurationSec + LOFT_TIMING.returnWalkSec + (loft.boltDropped ? LOFT_TIMING.boltDelaySec : 0);
        if (meter.value !== left) meter.value = left;
        meter.hidden = false;
        show('陈默即将返回北阁梯口 · ' + left + ' 秒', loft.boltDropped ? '' : '[F/E] 落门栓拖延 ' + LOFT_TIMING.boltDelaySec + ' 秒',
          left <= LOFT_TIMING.warningSec ? 'is-loft is-danger' : 'is-loft');
      } else if ((roomId === 'SUR-08' || roomId === 'GATE-09') && act5?.route && act5.ending === 'none') {
        meter.hidden = true;
        const indoors = roomId === 'GATE-09';
        const detected = act5.vanPatrol.detection >= ACT5_PATROL.warnAt;
        const exposed = detected || (!indoors && inHeadlights);
        let signal = '';
        if (!exposed && !act5.activeDialogueId && !act5.policeCall && act5.evidence.includes('ITEM-PLAYER-PHONE')) {
          if (roomId === 'GATE-09') signal = act5.gateLineConnected ? '线路已接通 · 使用亭内电话' : '信号微弱 · 检查亭外接线盒';
          else if (!callAct5Police(act5, 'ridge_signal').policeCall) signal = '信号微弱 · 需前往山口值班亭接线，或到西北松脊拨号';
        }
        if (indoors) {
          show(detected ? '巡逻手电逼近 · 避开窗沿' : '铁皮屋顶 · 雨声落在檐外', signal, detected ? 'is-danger' : 'is-sheltered');
        } else {
          const warning = detected ? '车灯扫过，手电逼近 —— 伏低隐蔽！' : '车灯扫过 —— 伏低隐蔽！';
          show(exposed ? warning : '暴雨掩护中 · 泥地脚步已压低', signal, exposed ? 'is-danger' : '');
        }
      } else if (!strip.hidden) clear();
    },
    clear,
    dispose() { disposed = true; strip.remove(); },
  };
}
