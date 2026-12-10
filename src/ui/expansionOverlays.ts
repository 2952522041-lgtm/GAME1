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

// The sheet lives with the mounted device. Removing the backdrop also releases its styles and listeners.
const deviceCss = `
.exp-device-layer { pointer-events:auto; }
.exp-device { box-sizing:border-box; max-width:100%; max-height:calc(100dvh - 2rem); overflow:auto;
  color:#e3e0cf; font:14px/1.5 var(--font-sans,sans-serif); box-shadow:inset 1px 1px 1px #ffffff36, 0 16px 44px #050707c9; }
.exp-device button { font:inherit; cursor:pointer; }
.exp-device button:disabled { cursor:default; }
.exp-device button:focus-visible { outline:2px solid #e4cf95; outline-offset:2px; }
.exp-device [hidden] { display:none; }
.exp-key { min-height:34px; padding:5px 10px; color:#e3e0cf; background:linear-gradient(#47504c,#303736);
  border:1px solid; border-color:#767c70 #222724 #131817 #686f64; box-shadow:0 2px 1px #191c19; }
.exp-key:active:enabled { transform:translateY(1px); box-shadow:inset 0 1px 3px #141914; }
.exp-key:disabled { color:#a0a198; background:#353b37; }
`;
function mountDevice(container: HTMLElement, kind: string, title: string, css: string) {
  const backdrop = el('div', 'modal-backdrop exp-device-layer');
  const face = el('section', 'exp-device ' + kind);
  face.setAttribute('role', 'dialog');
  face.setAttribute('aria-modal', 'true');
  face.setAttribute('aria-label', title);
  backdrop.append(el('style', '', deviceCss + css), face);
  container.replaceChildren(backdrop);
  return { backdrop, face };
}

const phoneCss = `
.exp-phone { width:min(21rem,92vw); padding:14px clamp(14px,4vw,25px) 20px; border:3px solid;
  border-color:#707875 #292f2e #151a1a #5b6462; border-radius:32px 32px 43px 43px;
  background:linear-gradient(100deg,#333c3f,#485052 46%,#2f3739); }
.exp-earpiece { width:58px; height:8px; margin:0 auto 13px; border-radius:5px; border:1px inset #636a68;
  background:repeating-linear-gradient(90deg,#192022 0 3px,#444b4c 3px 5px); }
.exp-lcd { padding:9px 12px 13px; color:#263222; border:5px solid; border-color:#191e1d #636c62 #6e7769 #202723;
  border-radius:9px; background-color:#b2bd97; background-image:radial-gradient(#3c4b342e .65px,transparent .75px);
  background-size:3px 3px; box-shadow:inset 2px 3px 5px #38452d73; font-family:var(--font-mono,monospace); }
.exp-lcd-head { display:flex; align-items:center; gap:7px; border-bottom:1px solid #54634566; padding-bottom:4px; }
.exp-lcd-head time { margin-left:auto; font-weight:bold; font-variant-numeric:tabular-nums; }
.exp-signal { display:flex; align-items:end; gap:2px; height:12px; }
.exp-signal i { width:3px; height:3px; background:currentColor; opacity:.18; }
.exp-signal i:nth-child(2) { height:6px; } .exp-signal i:nth-child(3) { height:9px; } .exp-signal i:nth-child(4) { height:12px; }
.exp-signal i.is-lit { opacity:1; }
.exp-battery { position:relative; width:18px; height:9px; border:1px solid; padding:1px; background:repeating-linear-gradient(90deg,#34432e 0 3px,transparent 3px 4px) content-box; }
.exp-battery::after { content:''; position:absolute; left:100%; top:2px; height:3px; width:2px; background:currentColor; }
.exp-lcd h2 { font:700 19px/1.4 var(--font-serif,serif); margin:10px 0 5px; }
.exp-lcd-body { min-height:3rem; max-height:32dvh; overflow:auto; }
.exp-lcd-body p { margin:4px 0; }
.exp-ring { animation:exp-phone-ring 1.3s steps(1,end) infinite; }
@keyframes exp-phone-ring { 55% { opacity:.56; } }
@media (prefers-reduced-motion:reduce) { .exp-ring { animation:none; } }
.exp-choices { display:grid; margin-top:7px; gap:2px; }
.exp-choices button { color:inherit; background:transparent; border:0; border-top:1px dotted #56644780; text-align:left; padding:5px 2px; }
.exp-choices button:is(:hover,:focus-visible) { color:#ced7b7; background:#394631; }
.exp-softkeys { display:flex; justify-content:space-between; gap:12px; margin:12px 2px 10px; }
.exp-softkeys button { flex:1; border-radius:40% / 30%; }
.exp-softkeys .exp-answer { border-bottom-color:#859779; }
.exp-softkeys .exp-hang { border-bottom-color:#ac8072; }
.exp-phone-pad { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:5px 8px; margin:0 5px; }
.exp-phone-pad button { border-radius:45% / 28%; min-height:26px; padding:2px; font:600 15px/1.4 var(--font-mono,monospace); }
.exp-phone-pad button:disabled { color:#adb1a8; }
`;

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
  const { backdrop, face } = mountDevice(container, 'exp-phone', '山口通话', phoneCss);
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
      title.className = 'exp-ring';
      softkeys.append(key('接听', 'exp-key exp-answer', props.onAnswer));
    } else if (node?.speaker === 'GU') {
      title.textContent = '通话中 · ' + node.speakerLabel;
      for (const line of node.lines) body.append(el('p', '', line));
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
      body.append(el('p', '', '许明：七号封存站，山口网门。'),
        el('p', '', connected === 'gate_phone' ? '接警员：地址记下了。把摇柄搁下，到网门里等车灯。'
          : '接警员：七号站山口。听清了，你留在网门里面。'));
    } else {
      title.textContent = source === 'gate_phone' ? '值班亭外线' : '紧急呼叫';
      const number = el('output', 'exp-dial-number', '110');
      number.setAttribute('aria-label', '待拨号码');
      body.append(number);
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

  for (const digit of phoneDigits) {
    const action = shortcuts.get(digit);
    const button = el('button', 'exp-key', digit);
    button.type = 'button';
    button.disabled = !action;
    if (action) button.addEventListener('click', () => { props.onKey?.(digit); action(); });
    if (digit === '*') button.setAttribute('aria-label', '清除号码');
    if (digit === '#') button.setAttribute('aria-label', '拨号');
    pad.append(button);
  }
  lcd.append(lcdHead(bars), title, body);
  face.append(el('div', 'exp-earpiece'), lcd, softkeys, pad);
  return backdrop;
}

const cabinetCss = `
.exp-cabinet { width:min(31rem,94vw); padding:clamp(14px,3vw,24px); border:3px ridge #646c60; border-radius:3px;
  background:repeating-linear-gradient(7deg,transparent 0 27px,#10191417 28px,transparent 29px),
  linear-gradient(115deg,#515a50,#39413b 60%,#434a40); }
.exp-cab-head { display:flex; align-items:center; justify-content:space-between; gap:10px; }
.exp-cab-head h2 { margin:0; font:600 clamp(18px,4vw,23px)/1.4 var(--font-serif,serif); }
.exp-compartments { display:flex; gap:4px; margin:14px 0; }
.exp-compartments span { flex:1; padding:3px 8px; text-align:center; color:#b0b4a7;
  border:2px solid; border-color:#242d27 #72796b #717769 #252d27; background:#363e36; font-family:var(--font-serif,serif); }
.exp-compartments .is-third { color:#eadbb4; border-bottom-color:#c1ac79; }
.exp-inscription { margin:12px 0 5px; color:#d6ccb0; font:600 16px/1.5 var(--font-serif,serif); }
.exp-card { margin:0 0 14px; color:#ced0be; font-size:13px; }
.exp-brass { width:100%; margin-bottom:12px; color:#241f16; background:linear-gradient(#c2ae78,#a18b5e); border-color:#d2c096 #62583e #4d4533 #b8a472; }
.exp-wheels { display:flex; justify-content:center; gap:3px; margin:0 auto 12px; }
.exp-wheels span { display:grid; place-items:center; width:34px; height:42px; color:#ebdfbb; border:2px inset #667063;
  background:linear-gradient(#1c201c,#373c31 48%,#2b3028 53%,#1a1e19); font:600 26px/1 var(--font-mono,monospace); }
.exp-cab-pad { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; }
.exp-cab-pad button { min-height:36px; border-radius:2px; }
.exp-lock-result { margin:8px 0 0; color:#ead6a7; }
.exp-lock-result:empty { display:none; }
`;

export interface GateCabinetPanelProps {
  state: Pick<Act5State, 'evidence' | 'gateCabinetUnlocked'>;
  /** Return unlockGateCabinet's resulting gateCabinetUnlocked flag. No argument selects the brass key. */
  onUnlock: (code?: string) => boolean;
  onClose: () => void;
}
export function renderGateCabinetPanel(container: HTMLElement, props: GateCabinetPanelProps): HTMLElement {
  const title = '山口铁柜 · 第三格';
  const { backdrop, face } = mountDevice(container, 'exp-cabinet', title, cabinetCss);
  const head = el('header', 'exp-cab-head');
  head.append(el('h2', '', title), key('合上', 'exp-key', props.onClose));
  const slots = el('div', 'exp-compartments');
  slots.setAttribute('aria-hidden', 'true');
  slots.append(el('span', '', '壹'), el('span', '', '贰'), el('span', 'is-third', '叁'));
  const controls = el('div'), result = el('p', 'exp-lock-result');
  result.setAttribute('role', 'status');
  face.append(head, slots, el('p', 'exp-inscription', '九月十一日 / 十月十九日'));
  for (const line of GATE_CABINET_CARD) face.append(el('p', 'exp-card', line));
  face.append(controls, result);
  const opened = () => { controls.hidden = true; result.textContent = '第三格已打开'; };
  if (props.state.gateCabinetUnlocked) {
    opened();
    return backdrop;
  }

  const display = el('output', 'exp-wheels');
  display.setAttribute('aria-label', '四位机械拨轮');
  const wheels = Array.from(GATE_CABINET_CODE, () => el('span', '', '·'));
  display.append(...wheels);
  let digits = '';
  const setDigits = (value: string) => {
    digits = value;
    wheels.forEach((wheel, i) => { wheel.textContent = digits[i] ?? '·'; });
    submit.disabled = digits.length !== wheels.length;
    result.textContent = '';
  };
  const unlock = (withKey: boolean) => {
    if (controls.hidden) return;
    if (withKey ? props.onUnlock() : props.onUnlock(digits)) opened();
    else {
      setDigits('');
      result.textContent = withKey ? '钥匙没转动。' : '拨轮没咬合。对照柜门上的日期再试。';
    }
  };
  if (props.state.evidence.includes('ITEM-GATE-KEY')) {
    controls.append(key('使用三号柜黄铜钥匙开锁', 'exp-key exp-brass', () => unlock(true)));
  }
  const grid = el('div', 'exp-cab-pad');
  const submit = key('开锁', 'exp-key', () => unlock(false));
  submit.disabled = true;
  for (const digit of '1234567890') {
    if (digit === '0') grid.append(key('清除', 'exp-key', () => setDigits('')));
    grid.append(key(digit, 'exp-key', () => { if (digits.length < wheels.length) setDigits(digits + digit); }));
  }
  grid.append(submit);
  controls.append(display, grid);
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
        const exposed = inHeadlights || act5.vanPatrol.detection >= ACT5_PATROL.warnAt;
        let signal = '';
        if (!exposed && !act5.activeDialogueId && !act5.policeCall && act5.evidence.includes('ITEM-PLAYER-PHONE')) {
          if (roomId === 'GATE-09') signal = act5.gateLineConnected ? '线路已接通 · 使用亭内电话' : '信号微弱 · 检查亭外接线盒';
          else if (!callAct5Police(act5, 'ridge_signal').policeCall) signal = '信号微弱 · 需前往山口值班亭接线，或到西北松脊拨号';
        }
        const warning = act5.vanPatrol.detection >= ACT5_PATROL.warnAt ? '车灯扫过，手电逼近 —— 伏低隐蔽！' : '车灯扫过 —— 伏低隐蔽！';
        show(exposed ? warning : '暴雨掩护中 · 泥地脚步已压低', signal, exposed ? 'is-danger' : '');
      } else if (!strip.hidden) clear();
    },
    clear,
    dispose() { disposed = true; strip.remove(); },
  };
}
