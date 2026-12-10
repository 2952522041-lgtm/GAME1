import { PCFShadowMap } from 'three';
import {
  CIRCUITS, CIRCUIT_LIST, CONTRADICTIONS, DOCUMENTS, EVIDENCE_CATALOG, HINT_TIERS,
  STAFF_PROFILES, TAPES, TERMINAL_LOGS, TRUTH_CONSTANTS,
} from '../data/truthTable';
import { InspectViewer } from '../graphics/inspectViewer';
import { createWhiteboardTexture } from '../graphics/textures';
import { computeWaveInterference, evaluateTapeFilter, getPowerStatus, getTotalPowerKw } from '../systems/puzzleEngine';
import type {
  CircuitId, DocumentId, EvidenceId, ForensicSubmission, GameState, InteractableDef,
  OscilloscopeState, OverlayType, RoomId, TapeFilterState, TapeId,
} from '../types';

export type InspectionId = DocumentId | TapeId | 'whiteboard';
export type ScopeDials = Pick<OscilloscopeState, 'frequencyHz' | 'phaseDeg' | 'harmonicRatio'>;
export interface Settings { sensitivity: number; volume: number; muted: boolean }

export interface OverlayCallbacks {
  state(): GameState;
  hasSave(): boolean;
  start(): void;
  resumeSave(): void;
  close(): void;
  inspect(id: DocumentId): void;
  scan(id: DocumentId): void;
  inspectLamp(uv: boolean): void;
  flipPaper(): void;
  circuit(id: CircuitId): void;
  playTape(id: TapeId, filter: TapeFilterState): void;
  filterTape(id: TapeId, filter: TapeFilterState): void;
  stopTape(): void;
  tapeSamples(out: Uint8Array): void;
  readAudit(): void;
  submit(form: ForensicSubmission): void;
  tune(dials: Partial<ScopeDials>): void;
  monitor(enabled: boolean): void;
  keypadClick(): void;
  unlockBox(code: string): boolean;
  openExit(): void;
  compare(a: EvidenceId, b: EvidenceId): string;
  writeNote(text: string): void;
  unlockHint(id: string): void;
  settings(): Settings;
  configure(settings: Partial<Settings>): void;
  save(): void;
}

const ROOMS: Record<RoomId, string> = {
  'CR-01': '总控室', 'COR-02': '中央主廊', 'PWR-03': '配电与冷却井',
  'ARC-04': '物证档案室', 'ANE-ACCESS': '静音舱观察廊', 'ANE-05': '静音实验舱',
};
const CONTROLS = [
  ['WASD', '移动'], ['Shift', '疾跑'], ['C/Ctrl', '潜行'], ['F', '白光手电'],
  ['U', '365nm 紫外灯'], ['E', '检视/操作'], ['Tab', '证据推理板'], ['Esc', '暂停'],
];
const TOTAL_EVIDENCE = Object.keys(EVIDENCE_CATALOG).length;
const RATIOS = [[1, '1:1'], [1.25, '5:4'], [1.5, '3:2'], [2, '2:1']] as const;
const defaultFilter = (): TapeFilterState => ({ reverse: false, halfSpeed: false, bandpass: false });
type LiveUpdate = (state: GameState, time: number) => void;
type TerminalTab = keyof typeof TERMINAL_LOGS | 'PROTOCOL';
type Side = 'front' | 'back';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = '', text = '') {
  const element = document.createElement(tag);
  if (css) element.className = css;
  if (text) element.textContent = text;
  return element;
}
function button(label: string, run: () => void, css = 'key-button') {
  const b = el('button', css, label);
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
}
function setText(node: HTMLElement, text: string) {
  if (node.textContent !== text) node.textContent = text;
}
function timestamp(sec: number) {
  return [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, Math.floor(sec) % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}
function stationTime(sec: number) {
  const date = new Date(Date.UTC(2001, 10, 14, 23, 26) + Math.floor(sec) * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 19).replace('T', '  ') : timestamp(sec);
}
function controls() {
  const strip = el('div', 'control-legend');
  for (const [key, action] of CONTROLS) {
    const pair = el('span');
    pair.append(el('kbd', '', key), action);
    strip.append(pair);
  }
  return strip;
}
function lampLabel(text: string, color = '') {
  const label = el('span', 'lamp-label ' + color);
  label.append(el('i', 'pilot'), text);
  return label;
}
function lineRange(label: string, min: number, max: number, step: number, value: number, apply: (v: number) => void) {
  const input = el('input');
  input.type = 'range';
  Object.assign(input, { min: String(min), max: String(max), step: String(step), value: String(value) });
  input.setAttribute('aria-label', label);
  input.addEventListener('input', () => apply(input.valueAsNumber));
  return input;
}
function option(value: string, text: string) {
  const o = el('option', '', text);
  o.value = value;
  return o;
}
function field(name: string, control: HTMLElement) {
  const label = el('label', 'field');
  control.setAttribute('aria-label', name);
  label.append(el('span', '', name), control);
  return label;
}
function paragraphs(lines: readonly string[]) { return lines.map(line => el('p', '', line)); }
function instrument(label: string, css: string) {
  const c = el('canvas', css);
  c.setAttribute('role', 'img');
  c.setAttribute('aria-label', label);
  return c;
}
function canvasPen(canvas: HTMLCanvasElement) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return null;
  const scale = Math.min(window.devicePixelRatio || 1, 1.5);
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  const g = canvas.getContext('2d')!;
  g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

function drawGauge(canvas: HTMLCanvasElement, kw: number) {
  const pen = canvasPen(canvas);
  if (!pen) return;
  const { g, w, h } = pen;
  g.save();
  g.translate(w / 2, h * .87);
  const r = Math.min(w * .46, h * .93);
  const angle = (v: number) => Math.PI * (1.18 + .64 * v / 32);
  const path = (a: number, b: number, color: string) => {
    g.beginPath(); g.arc(0, 0, r * .91, angle(a), angle(b)); g.strokeStyle = color; g.lineWidth = r * .043; g.stroke();
  };
  path(0, 18, '#557762'); path(18, 20, '#ba842d'); path(20, 32, '#a64b3f');
  g.fillStyle = '#282f2a'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold ' + Math.max(10, r * .085) + 'px monospace';
  for (let i = 0; i <= 32; i++) {
    const a = angle(i), major = i % 4 === 0;
    g.beginPath(); g.moveTo(Math.cos(a) * r * .89, Math.sin(a) * r * .89);
    g.lineTo(Math.cos(a) * r * (major ? .79 : .85), Math.sin(a) * r * (major ? .79 : .85));
    g.lineWidth = major ? 2 : 1; g.strokeStyle = '#3a4138'; g.stroke();
    if (major) g.fillText(String(i), Math.cos(a) * r * .69, Math.sin(a) * r * .69);
  }
  g.font = 'bold ' + Math.round(r * .14) + 'px monospace'; g.fillText('kW', 0, -r * .28);
  g.rotate(angle(kw)); g.shadowColor = '#443d3680'; g.shadowBlur = 3; g.shadowOffsetY = 2;
  g.beginPath(); g.moveTo(-r * .08, -2.5); g.lineTo(r * .97, 0); g.lineTo(-r * .08, 2.5);
  g.fillStyle = '#843e32'; g.fill(); g.shadowBlur = 0;
  g.beginPath(); g.arc(0, 0, r * .055, 0, 2 * Math.PI); g.fillStyle = '#303532'; g.fill();
  g.restore();
}

function grid(g: CanvasRenderingContext2D, w: number, h: number, rows: number) {
  g.strokeStyle = '#87bfa229'; g.lineWidth = 1; g.beginPath();
  for (let c = 0; c <= 10; c++) { g.moveTo(c * w / 10, 0); g.lineTo(c * w / 10, h); }
  for (let r = 0; r <= rows; r++) { g.moveTo(0, r * h / rows); g.lineTo(w, r * h / rows); }
  g.stroke();
}
function trace(g: CanvasRenderingContext2D, samples: ArrayLike<number>, w: number, zero: number, scale: number, color: string) {
  g.strokeStyle = color; g.lineWidth = 1.7; g.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const x = i * w / (samples.length - 1), y = zero - samples[i] * scale;
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  }
  g.stroke();
}

// A triggered capture holds the traces steady while the phosphor sweep moves.
// Match both channels' RMS over the same four-period Hann window as the meter.
function scopeCapture(dials: ScopeDials) {
  const truth = TRUTH_CONSTANTS, a = new Float32Array(512), b = new Float32Array(512), sum = new Float32Array(512);
  const wave = (t: number, hz: number, phase: number, ratio: number) =>
    Math.sin(t * hz + phase) + .3 * Math.sin(t * hz * ratio + phase);
  let energyA = 0, energyB = 0;
  for (let i = 0; i < a.length; i++) {
    const u = (i + .5) / a.length, t = (u - .5) * 8 * Math.PI / truth.targetFreqHz;
    const weight = Math.sin(Math.PI * u) ** 4;
    a[i] = wave(t, truth.targetFreqHz, truth.anomalyPhaseDeg * Math.PI / 180, truth.targetHarmonicRatio);
    b[i] = wave(t, dials.frequencyHz, dials.phaseDeg * Math.PI / 180, dials.harmonicRatio);
    energyA += a[i] ** 2 * weight; energyB += b[i] ** 2 * weight;
  }
  const gain = Math.sqrt(energyA / energyB);
  for (let i = 0; i < a.length; i++) { b[i] *= gain; sum[i] = a[i] + b[i]; }
  return { a, b, sum };
}

export class OverlayManager {
  private readonly ui = el('div', 'station-ui');
  private readonly layer = el('div', 'overlay-layer');
  private readonly hud = el('div', 'body-hud');
  private readonly notices = el('div', 'notices');
  private readonly noticeQueue: { element: HTMLElement; expires: number }[] = [];
  private readonly room = el('b');
  private readonly clock = el('time');
  private readonly lamp = el('span');
  private readonly battery = el('meter');
  private readonly hold = el('span', 'status-flag');
  private readonly load = el('span', 'status-flag');
  private readonly reticle = el('div', 'reticle');
  private readonly target = el('strong');
  private readonly sublabel = el('small');
  private readonly noise = el('b');
  private readonly pulse = instrument('环境声压波形', 'hud-pulse');
  private readonly count = el('span');
  private view: OverlayType = 'title';
  private live?: LiveUpdate;
  private feed?: CircuitId;
  private powered = false;
  private item?: InspectionId;
  private viewer?: InspectViewer;
  private inspectUv = false;
  private selectedTape?: TapeId;
  private filters = defaultFilter();
  private playing = false;
  private monitoring = false;
  private terminalTab: TerminalTab = 'ACCESS_LOG';
  private protocolDraft?: ForensicSubmission;
  private keypad?: (key: string) => void;
  private slots: [EvidenceId | null, EvidenceId | null] = [null, null];
  private activeSlot: 0 | 1 = 0;
  private focusedEvidence?: EvidenceId;
  private comparison = '';
  private lastHud = -Infinity;

  constructor(root: HTMLElement, private readonly cb: OverlayCallbacks) {
    this.notices.setAttribute('role', 'status');
    this.notices.setAttribute('aria-live', 'polite');
    this.layer.tabIndex = -1;
    this.ui.append(this.hud, this.layer, this.notices);
    root.append(this.ui);
    const recorder = el('div', 'hud-record');
    recorder.append(lampLabel('REC', 'red'), ' CAM-04 // SUB-07');
    const topLeft = el('div', 'hud-corner hud-tl');
    topLeft.append(recorder, this.room, this.clock);
    const topRight = el('div', 'hud-corner hud-tr');
    this.battery.min = 0; this.battery.max = 100; this.battery.setAttribute('aria-label', '手电电量');
    const charge = el('div', 'battery-row'); charge.append('BAT', this.battery);
    topRight.append(this.lamp, charge, this.hold, this.load);
    const aim = el('div', 'aim-label'); aim.append(this.target, this.sublabel);
    this.reticle.append(el('i'), aim);
    const acoustic = el('div', 'hud-corner hud-bl');
    acoustic.append(el('small', '', '声压 / MIC'), this.pulse, this.noise);
    const shortcuts = el('div', 'hud-corner hud-br');
    shortcuts.append(this.count, el('span', '', '[Esc] 暂停'));
    this.hud.append(topLeft, topRight, this.reticle, acoustic, shortcuts);
  }

  get current() { return this.view; }
  get inspected() { return this.item; }

  reset() {
    this.slots = [null, null]; this.activeSlot = 0; this.focusedEvidence = undefined;
    this.comparison = ''; this.selectedTape = undefined; this.filters = defaultFilter();
    this.protocolDraft = undefined; this.terminalTab = 'ACCESS_LOG';
    this.notices.replaceChildren(); this.noticeQueue.length = 0;
  }

  toast(message: string, tone: 'green' | 'amber' | 'violet' | 'red' = 'green') {
    const index = this.noticeQueue.findIndex(notice => notice.element.textContent === message);
    let element: HTMLElement;
    if (index >= 0) {
      // Renew the deadline without moving the visible banner or replaying its entrance.
      element = this.noticeQueue.splice(index, 1)[0].element;
      const fade = element.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === 'toast-out');
      if (fade) fade.currentTime = 0;
    } else {
      if (this.noticeQueue.length >= 3) this.noticeQueue.shift()!.element.remove();
      element = el('div', 'toast ' + tone, message);
      this.notices.append(element);
    }
    this.noticeQueue.push({ element, expires: performance.now() + 4600 });
  }

  show(view: OverlayType, item?: InspectionId) {
    if (this.view === 'inspect') { this.viewer?.stop(); this.cb.inspectLamp(false); }
    if (this.playing) this.cb.stopTape();
    if (this.monitoring) this.cb.monitor(false);
    this.playing = this.monitoring = false;
    this.live = this.keypad = undefined;
    this.view = view; this.item = item;
    this.ui.dataset.overlay = view;
    this.hud.hidden = view !== 'none';
    this.layer.hidden = view === 'none'; this.layer.replaceChildren();
    this.feed = view === 'tape_deck' ? 'ARCHIVE_DECK' : view === 'terminal' || view === 'oscilloscope' ? 'CTRL_CORE' : undefined;
    this.powered = this.feed ? this.cb.state().circuits[this.feed] : true;
    if (view === 'none') { this.lastHud = -Infinity; return; }
    switch (view) {
      case 'title': this.title(); break;
      case 'inspect': if (item) this.inspection(item); break;
      case 'breaker': this.breaker(); break;
      case 'tape_deck': this.deck(); break;
      case 'terminal': this.terminal(); break;
      case 'oscilloscope': this.scope(); break;
      case 'evidence_box': this.box(); break;
      case 'evidence_board': this.board(); break;
      case 'pause': this.pause(); break;
      case 'ending': this.ending(); break;
      case 'airlock_keypad': {
        const body = this.panel('EXIT-00', '地表撤离主闸', '液压操作台');
        body.append(button('转动主闸手轮', this.cb.openExit, 'primary-button')); break;
      }
    }
    this.layer.focus({ preventScroll: true });
  }

  update(state: GameState, target: InteractableDef | null, time: number) {
    while (this.noticeQueue.length && this.noticeQueue[0].expires < time * 1000) this.noticeQueue.shift()!.element.remove();
    if (this.feed && state.circuits[this.feed] !== this.powered) this.show(this.view, this.item);
    if (this.view === 'none' && time - this.lastHud >= 1 / 16) {
      this.lastHud = time;
      setText(this.room, state.currentRoom + '  ' + ROOMS[state.currentRoom]);
      setText(this.clock, stationTime(state.elapsedSec));
      setText(this.lamp, { off: '[F/U] 灯光关闭', white: '[F] 白光', uv: '[U] 紫外 365nm' }[state.flashlightMode]);
      this.lamp.classList.toggle('violet', state.flashlightMode === 'uv');
      this.battery.value = state.battery;
      const kw = getTotalPowerKw(state.circuits), sec = Math.ceil(state.oscilloscope.capacitorHoldSec);
      this.hold.hidden = !sec; this.load.hidden = kw <= TRUTH_CONSTANTS.safeBudgetKw;
      if (sec) setText(this.hold, '电容保持 ' + sec + ' s');
      if (!this.load.hidden) {
        this.load.className = 'status-flag ' + (getPowerStatus(state.circuits) === 'overload' ? 'red' : 'amber');
        setText(this.load, '母线超载 ' + kw.toFixed(1) + ' kW');
      }
      this.reticle.classList.toggle('acquired', !!target);
      setText(this.target, target ? '[E] ' + target.label : '');
      const feed = target?.requiresCircuit;
      const uvItem = target?.kind === 'badge' || target?.id === 'DOC-06';
      setText(this.sublabel, feed && !state.circuits[feed] ? CIRCUITS[feed].code + ' 回路断开'
        : target?.sublabel ?? (uvItem ? '可用 365nm 检验灯' : ''));
      setText(this.count, '[Tab] 证据板（已收集 ' + state.discoveredEvidence.length + '/' + TOTAL_EVIDENCE + '）');
      const db = Math.round(state.threat.noiseDb);
      setText(this.noise, db + ' dB');
      const pen = canvasPen(this.pulse);
      if (pen) {
        const { g, w, h } = pen; g.strokeStyle = db > 70 ? '#e0a040' : '#9fc1b0'; g.beginPath();
        for (let x = 0; x <= w; x += 2) {
          const y = h / 2 + Math.sin(x * .27 + time * 9) * Math.cos(x * .15 - time * 2) * (db / 92) * h * .45;
          if (x) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.stroke();
      }
    }
    this.live?.(state, time);
  }

  handleKey(key: string) {
    if (this.view === 'inspect' && key.toLowerCase() === 'u' && this.item !== 'whiteboard') {
      this.layer.querySelector<HTMLButtonElement>('[data-inspect-lamp]')?.click(); return true;
    }
    if (this.keypad && (/^\d$/.test(key) || key === 'Backspace' || key === 'Delete' || key === 'Enter')) {
      if (key === 'Enter' && document.activeElement instanceof HTMLButtonElement) return false;
      this.keypad(key); return true;
    }
    return false;
  }

  private panel(code: string, title: string, model: string) {
    const shell = el('section', 'panel panel-' + this.view);
    shell.setAttribute('role', 'dialog'); shell.setAttribute('aria-label', title); shell.setAttribute('aria-modal', 'true');
    const header = el('header', 'panel-head'), identity = el('div', 'panel-identity');
    identity.append(el('span', 'asset-code', code), el('h2', '', title), el('small', '', model));
    header.append(identity, button('关闭 [Esc]', this.cb.close, 'close-button'));
    const body = el('div', 'panel-body');
    shell.append(header, body); this.layer.append(shell);
    return body;
  }

  private powerOff(body: HTMLElement) {
    if (this.powered || !this.feed) return false;
    const spec = CIRCUITS[this.feed], tag = el('div', 'unpowered');
    tag.append(lampLabel('电源断开', 'amber'), el('h3', '', '设备无供电'),
      el('p', '', '到 PWR-03 配电井合上 ' + spec.code + ' / ' + spec.id + '。'),
      el('small', '', spec.name + '　' + spec.kw.toFixed(1) + ' kW'));
    body.append(tag); return true;
  }

  private title() {
    const screen = el('main', 'title-screen');
    const mast = el('header', 'title-mast'), ident = el('div', 'station-ident');
    const mark = el('span', 'station-mark'); mark.setAttribute('aria-hidden', 'true');
    mark.append(el('i'), el('i'), el('i'));
    ident.append(mark, el('span', '', '地下声学监测站'), el('small', '', 'SUB-07'));
    mast.append(ident, lampLabel('CAM-04　在线', 'live-feed'));
    const hero = el('section', 'title-hero');
    const file = el('div', 'file-tab'); file.append(el('i'), '事件调查卷宗', el('span', '', 'ECHO-09'));
    const h1 = el('h1', '', '七号静音站'); h1.append(el('span', '', 'STATION SUB-07'));
    const premise = el('p', 'premise');
    premise.append('封舱那晚，四个人签了退。录音里却有第五声应答。', el('br'),
      '重走夜班的路线，把被改写的那一分钟找回来。');
    const actions = el('div', 'title-actions');
    const start = button('开始新的调查', this.cb.start, 'start-button'); start.prepend(el('i', 'play-icon'));
    const resume = button('继续上次存档', this.cb.resumeSave, 'resume-button'); resume.disabled = !this.cb.hasSave();
    actions.append(start, resume); hero.append(file, h1, premise, actions);
    const view = el('aside', 'feed-caption'), clock = el('time');
    view.append(el('span', '', 'CR-01　总控室'), clock);
    const frame = el('div', 'viewfinder-frame'); frame.setAttribute('aria-hidden', 'true');
    frame.append(el('i'), el('i'), el('i'), el('i'));
    const footer = el('footer', 'title-footer'); footer.append(controls());
    screen.append(mast, frame, hero, view, footer); this.layer.append(screen);
    this.live = (_s, t) => setText(clock, stationTime(t - this.titleStart));
  }
  private readonly titleStart = performance.now() / 1000;

  private inspection(id: InspectionId) {
    if (id === 'whiteboard') {
      const body = this.panel('CR-01', '声学干涉实验板', '夜班交接');
      const tex = createWhiteboardTexture(), picture = el('canvas', 'whiteboard-image');
      picture.width = tex.image.width; picture.height = tex.image.height;
      picture.getContext('2d')!.drawImage(tex.image, 0, 0); tex.dispose();
      body.append(picture, el('p', 'bench-note', 'A、B 两道等幅，相差 180° 时相消。母线负载上限 18 kW。'));
      return;
    }
    const doc = id in DOCUMENTS ? DOCUMENTS[id as DocumentId] : undefined;
    const tape = doc ? undefined : TAPES[id as TapeId];
    const body = this.panel(id, doc?.title ?? tape!.label, '物证检视台');
    const split = el('div', 'inspection'), stage = el('div', 'inspect-stage');
    const canvas = this.viewer?.canvas ?? instrument('物证三维检视，拖动旋转，滚轮缩放', 'inspect-canvas');
    stage.append(canvas, el('small', 'inspect-instruction', '拖动旋转 360°　·　滚轮缩放'));
    const reader = el('article', 'transcription');
    reader.append(el('div', 'engraved', '原件誊录'), el('h3', '', doc?.subtitle ?? tape!.label));
    if (doc) {
      reader.append(el('h4', '', '正面'), ...paragraphs(doc.frontText), el('h4', '', '背面'), ...paragraphs(doc.backText));
    } else {
      reader.append(...paragraphs([tape!.normalTranscript, tape!.processedHint]));
    }
    const uv = el('div', 'uv-reading'); uv.hidden = true; reader.append(uv);
    const revealed = (side: Side) => {
      const lines = side === 'front' ? doc?.uvFrontText : doc?.uvBackText;
      if (!doc || !lines?.length) return;
      uv.hidden = false;
      uv.append(el('h4', '', '365nm 显影 / ' + (side === 'front' ? '正面' : '背面')), ...paragraphs(lines));
      this.cb.scan(doc.id);
      uv.scrollIntoView({ block: 'nearest' });
    };
    const strip = el('div', 'tool-strip');
    const lamp = button('', () => {
      this.inspectUv = !this.inspectUv; this.viewer?.setUvMode(this.inspectUv); this.cb.inspectLamp(this.inspectUv);
      syncLamp();
    });
    const syncLamp = () => {
      setText(lamp, this.inspectUv ? '[U] 365nm 紫外灯 → 白光' : '[U] 白光 → 365nm 紫外灯');
      lamp.setAttribute('aria-pressed', String(this.inspectUv)); lamp.classList.toggle('uv-active', this.inspectUv);
    };
    lamp.dataset.inspectLamp = '';
    strip.append(button('翻转正/背面', () => { this.viewer?.flip(); this.cb.flipPaper(); }), lamp);
    const bench = el('div', 'inspect-bench'); bench.append(stage, strip);
    split.append(bench, reader); body.append(split);
    this.viewer ??= new InspectViewer(canvas);
    this.viewer.renderer.shadowMap.type = PCFShadowMap;
    this.viewer.onUvRevealed = revealed;
    this.viewer.setItem(doc ?? tape!);
    this.inspectUv = this.cb.state().flashlightMode === 'uv' && this.cb.state().battery > 0;
    this.viewer.setUvMode(this.inspectUv); syncLamp(); this.cb.inspectLamp(this.inspectUv); this.viewer.start();
  }

  private breaker() {
    const body = this.panel('PWR-03', '六回路配电柜', '低压母线 / MDB-03');
    const rack = el('div', 'breaker-rack'), meter = el('section', 'load-panel');
    const dial = instrument('母线负载指针表，0 至 32 千瓦', 'kw-gauge');
    const readout = el('output', 'load-reading'), status = lampLabel('母线稳定');
    meter.append(el('h3', 'engraved', '母线有功功率'), dial, readout, status,
      el('p', 'bench-note', '连续额定 18 kW。超过 20 kW 持续六秒，保护器切断非必要回路。'));
    const bank = el('div', 'breaker-bank');
    const switches = CIRCUIT_LIST.map(spec => {
      const b = button('', () => { this.cb.circuit(spec.id); sync(this.cb.state()); }, 'breaker-switch');
      b.dataset.circuit = spec.id;
      const top = el('div', 'switch-meta'); top.append(el('span', '', spec.code), el('span', '', spec.kw.toFixed(1) + ' kW'));
      const well = el('span', 'toggle-well'); well.append(el('i', 'toggle-lever'));
      const contact = el('span', 'contact');
      const mechanism = el('div', 'switch-mechanism'); mechanism.append(well, contact);
      b.append(top, mechanism, el('strong', '', spec.name), el('small', '', spec.description));
      bank.append(b); return { spec, b, contact };
    });
    rack.append(meter, bank); body.append(rack);
    let lastKw = -1, lastWidth = 0;
    const sync = (s: GameState) => {
      const kw = getTotalPowerKw(s.circuits), mode = getPowerStatus(s.circuits);
      if (kw !== lastKw || dial.clientWidth !== lastWidth) {
        drawGauge(dial, kw); lastKw = kw; lastWidth = dial.clientWidth;
      }
      setText(readout, kw.toFixed(1) + ' / 32 kW');
      status.className = 'lamp-label ' + ({ safe: 'green', warning: 'amber', overload: 'red' }[mode]);
      setText(status, { safe: '● 母线稳定', warning: '● 负载警戒', overload: '● 过载脱扣 ' + Math.ceil(6 - s.threat.overloadTimerSec) + ' s' }[mode]);
      for (const { spec, b, contact } of switches) {
        const on = s.circuits[spec.id];
        if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
        setText(contact, on ? '合闸 ON' : '分闸 OFF');
      }
    };
    sync(this.cb.state()); this.live = sync;
  }

  private deck() {
    const body = this.panel('ARC-04', '磁带取证分析仪', '双道监听 / DSP');
    if (this.powerOff(body)) return;
    const s = this.cb.state();
    if (!this.selectedTape || !s.collectedTapes.includes(this.selectedTape)) this.selectedTape = s.collectedTapes[0];
    const transport = el('div', 'deck-layout'), bay = el('section', 'tape-bay'), head = el('div', 'tape-window');
    const reels = el('div', 'tape-reels'); reels.append(el('i'), el('i'));
    const tapeName = el('strong', 'tape-label'); head.append(reels, tapeName);
    const slots = el('div', 'button-row tape-slots');
    const tapes = Object.values(TAPES).map(tape => {
      const found = s.collectedTapes.includes(tape.id);
      const b = button(found ? tape.id : tape.id + ' · 空槽', () => {
        if (this.selectedTape === tape.id) return;
        this.cb.stopTape(); this.playing = false; this.selectedTape = tape.id; sync();
      });
      b.disabled = !found; slots.append(b); return { id: tape.id, b };
    });
    const play = button('▶ 播放', () => {
      if (!this.selectedTape) return;
      this.playing = true; this.cb.playTape(this.selectedTape, this.filters); sync();
    }, 'key-button transport-key');
    const stop = button('■ 停止', () => { this.cb.stopTape(); this.playing = false; sync(); }, 'key-button transport-key');
    const keys = el('div', 'button-row'); keys.append(play, stop);
    bay.append(head, slots, keys);
    const analysis = el('section', 'deck-analysis'), wave = instrument('磁带输出波形', 'deck-wave');
    const switches = el('div', 'filter-bank'), dsp = [
      ['reverse', '倒放 REV'], ['halfSpeed', '0.5× 慢放'], ['bandpass', '带通降噪 300–1200 Hz'],
    ] as const;
    const filters = dsp.map(([key, name]) => {
      const b = button(name, () => {
        this.filters = { ...this.filters, [key]: !this.filters[key] };
        if (this.playing && this.selectedTape) this.cb.filterTape(this.selectedTape, this.filters);
        sync();
      }, 'dsp-switch');
      switches.append(b); return { key, b };
    });
    const clarity = el('meter'), clarityText = el('output');
    clarity.min = 0; clarity.max = 100; clarity.setAttribute('aria-label', '信号清晰度');
    const meter = el('div', 'clarity'); meter.append(el('span', '', '信号清晰度'), clarity, clarityText);
    analysis.append(el('h3', 'engraved', '监听输出'), wave, switches, meter);
    transport.append(bay, analysis);
    const transcript = el('div', 'transcript'), note = el('p');
    transcript.append(el('h3', 'engraved', '监听誊录'), note); body.append(transport, transcript);
    const sync = () => {
      const id = this.selectedTape, result = id ? evaluateTapeFilter(id, this.filters) : undefined;
      head.classList.toggle('spinning', this.playing);
      setText(tapeName, id ? TAPES[id].label : '磁带仓空');
      for (const tape of tapes) tape.b.setAttribute('aria-pressed', String(tape.id === id));
      for (const f of filters) { f.b.disabled = !id; f.b.setAttribute('aria-pressed', String(this.filters[f.key])); }
      play.disabled = !id || this.playing; stop.disabled = !this.playing;
      const quality = this.playing && result ? Math.round(Math.min(1, result.signalQuality) * 100) : 0;
      clarity.value = quality; setText(clarityText, quality + '%');
      setText(note, id ? this.playing && result ? result.transcript : TAPES[id].normalTranscript
        : '尚未收存磁带。到总控室的西侧钢架或档案柜查找原带。');
      transcript.classList.toggle('decoded', this.playing && !!result?.matched);
    };
    sync();
    const samples = new Uint8Array(512), normalized = new Float32Array(samples.length);
    this.live = () => {
      const pen = canvasPen(wave); if (!pen) return;
      this.cb.tapeSamples(samples);
      for (let i = 0; i < samples.length; i++) normalized[i] = (samples[i] - 128) / 128;
      grid(pen.g, pen.w, pen.h, 4); trace(pen.g, normalized, pen.w, pen.h / 2, pen.h * .48, '#79deb0');
    };
  }

  private terminal() {
    const body = this.panel('CR-01', '审计终端', 'CRT / AUDIT-01');
    if (this.powerOff(body)) return;
    const tabs = el('nav', 'terminal-tabs'), screen = el('section', 'crt terminal-screen');
    const tabNames: [TerminalTab, string][] = [
      ['ACCESS_LOG', '门禁审计 ACCESS_LOG'], ['VOLT_LOG', '配电遥测 VOLT_LOG'],
      ['ECHO_09_REPORT', '实验与人员 ECHO-09'], ['PROTOCOL', '撤离协议 PROTOCOL'],
    ];
    const buttons = tabNames.map(([id, name]) => {
      const b = button(name, () => { this.terminalTab = id; this.cb.keypadClick(); render(); }, 'terminal-tab');
      tabs.append(b); return { id, b };
    });
    const render = () => {
      screen.replaceChildren();
      for (const { id, b } of buttons) b.setAttribute('aria-pressed', String(id === this.terminalTab));
      if (this.terminalTab === 'PROTOCOL') { this.protocol(screen, render); return; }
      if (this.terminalTab === 'ACCESS_LOG') this.cb.readAudit();
      const rows = el('div', 'log-rows');
      for (const entry of TERMINAL_LOGS[this.terminalTab]) {
        const row = el('div', 'log-row');
        row.append(el('time', '', entry.time), el('b', '', entry.source), el('p', '', entry.message)); rows.append(row);
      }
      screen.append(el('h3', 'crt-heading', this.terminalTab + ' / 2001-11-14'), rows);
      if (this.terminalTab === 'ECHO_09_REPORT') for (const person of STAFF_PROFILES) {
        const record = el('section', 'personnel');
        record.append(el('h4', '', person.id + '　' + person.name + ' / ' + person.role), el('small', '', person.clearance), el('p', '', person.bio));
        screen.append(record);
      }
    };
    body.append(tabs, screen); render();
  }

  private protocol(screen: HTMLElement, refresh: () => void) {
    const s = this.cb.state(), draft = this.protocolDraft ?? s.protocolSubmission;
    screen.append(el('h3', 'crt-heading', '撤离协议 / 取证复核'));
    if (s.protocolVerified) {
      screen.append(lampLabel('协议已核验通过'), el('p', '', s.protocolSubmission.culprit + '　/　' + s.protocolSubmission.timestamp + '　/　' + s.protocolSubmission.anchorCircuit));
      return;
    }
    const form = el('form', 'protocol-form'), suspect = el('select'), anchor = el('select'), time = el('input');
    suspect.append(option('', '选择责任人'), ...STAFF_PROFILES.map(p => option(p.id, p.id + '　' + p.name)));
    anchor.append(option('', '选择声锚回路'), ...CIRCUIT_LIST.map(c => option(c.id, c.code + '　' + c.name + ' / ' + c.id)));
    time.type = 'text'; time.placeholder = 'HH:MM'; time.maxLength = 5; time.pattern = '([01][0-9]|2[0-3]):[0-5][0-9]';
    suspect.required = anchor.required = time.required = true;
    suspect.value = draft.culprit; time.value = draft.timestamp; anchor.value = draft.anchorCircuit;
    const fields = () => ({ culprit: suspect.value as ForensicSubmission['culprit'], timestamp: time.value, anchorCircuit: anchor.value as ForensicSubmission['anchorCircuit'] });
    form.addEventListener('input', () => { this.protocolDraft = fields(); });
    form.append(field('责任人', suspect), field('失稳时分 HH:MM', time), field('声锚回路', anchor));
    const submit = el('button', 'crt-submit', '提交核验'); submit.type = 'submit';
    form.append(el('p', 'protocol-warning', '剩余尝试 ' + (2 - s.protocolAttempts) + ' / 2　·　两次错误将启动零号协议，永久封站。'), submit);
    form.addEventListener('submit', e => {
      e.preventDefault(); this.protocolDraft = fields(); this.cb.submit(this.protocolDraft);
      if (this.view === 'terminal') refresh();
    });
    screen.append(form);
  }

  private scope() {
    const body = this.panel('CR-01', '主示波器与反相合成器', '双踪 / OSC-02');
    if (this.powerOff(body)) return;
    const scope = this.cb.state().oscilloscope;
    const device = el('div', 'scope-device'), glass = el('div', 'crt scope-glass');
    const display = instrument('A 异常波、B 反相波与两道合成残差', 'scope-canvas');
    const legend = el('div', 'trace-legend'); legend.append(el('span', 'amber', 'A　异常波'), el('span', 'cyan', 'B　反相波'), el('span', '', 'Σ　合成残差'));
    glass.append(legend, display);
    const dials = el('div', 'scope-dials');
    const adjust = (name: 'frequencyHz' | 'phaseDeg', value: number) => {
      this.cb.tune({ [name]: value }); sync(this.cb.state());
    };
    const dial = (name: 'frequencyHz' | 'phaseDeg', label: string, unit: string, min: number, max: number, step: number, increments: number[]) => {
      const group = el('div', 'dial-control'), title = el('div', 'dial-heading'), value = el('output');
      title.append(el('strong', '', label), value);
      const slider = lineRange(label, min, max, step, scope[name], n => adjust(name, n));
      const fine = el('div', 'fine-steps');
      for (const n of increments) fine.append(button((n < 0 ? '−' : '+') + Math.abs(n) + unit, () => {
        const next = this.cb.state().oscilloscope[name] + n;
        adjust(name, name === 'phaseDeg' ? (next + 360) % 360 : Math.min(max, Math.max(min, next)));
      }));
      group.append(title, slider, fine); dials.append(group);
      return (state: OscilloscopeState) => {
        const n = state[name];
        if (slider.valueAsNumber !== n && !(name === 'phaseDeg' && n === 0 && slider.valueAsNumber === 360)) slider.value = String(n);
        setText(value, (name === 'frequencyHz' ? n.toFixed(1) : n.toFixed(0)) + unit);
      };
    };
    const freq = dial('frequencyHz', '载波频率', ' Hz', 20, 80, .5, [-.5, .5]);
    const phase = dial('phaseDeg', '相位偏移', '°', 0, 360, 1, [-5, -1, 1, 5]);
    const harmonic = el('div', 'dial-control'), ratios = el('div', 'button-row');
    const ratioButtons = RATIOS.map(([n, label]) => {
      const b = button(label, () => { this.cb.tune({ harmonicRatio: n }); sync(this.cb.state()); });
      ratios.append(b); return { n, b };
    });
    harmonic.append(el('strong', '', '谐波比'), ratios);
    const monitor = button('音频监听', () => {
      this.monitoring = !this.monitoring; this.cb.monitor(this.monitoring);
      monitor.setAttribute('aria-pressed', String(this.monitoring));
    }, 'dsp-switch');
    monitor.setAttribute('aria-pressed', 'false');
    dials.append(harmonic, monitor); device.append(glass, dials);
    const read = el('div', 'scope-readout'), rms = el('output'), status = el('strong'), feed = el('p', 'bench-note');
    read.append(el('span', '', '残余振幅 / Residual RMS'), rms, status); body.append(device, read, feed);
    let last = '', capture = scopeCapture(scope), preview = 0;
    const sync = (s: GameState) => {
      const osc = s.oscilloscope, amp = s.circuits.CHAMBER_AMP;
      const key = [osc.frequencyHz, osc.phaseDeg, osc.harmonicRatio].join('/');
      if (key !== last) {
        last = key; capture = scopeCapture(osc);
        preview = computeWaveInterference(osc.frequencyHz, osc.phaseDeg, osc.harmonicRatio).residualPercent;
        freq(osc); phase(osc);
        for (const { n, b } of ratioButtons) b.setAttribute('aria-pressed', String(n === osc.harmonicRatio));
      }
      setText(rms, (amp ? osc.residualPercent : preview).toFixed(1) + '%');
      setText(status, { idle: '未锁定', cancelled: '消音锁定 PHASE CANCELLED（电容保持 ' + Math.ceil(osc.capacitorHoldSec) + 's）',
        constructive: '同频共振 CONSTRUCTIVE AMPLIFICATION' }[osc.mode]);
      status.className = osc.mode === 'constructive' ? 'red' : osc.mode === 'cancelled' ? 'green' : 'muted';
      setText(feed, amp ? '● C-05 功放已接通　·　消音锁定时自动充入 90 秒储能保持器。'
        : 'C-05 / CHAMBER_AMP 断开。当前为本机预览；合上功放回路后可锁相并充入 90 秒储能保持器。');
    };
    sync(this.cb.state());
    this.live = (s, time) => {
      sync(s); const pen = canvasPen(display); if (!pen) return;
      const { g, w, h } = pen; grid(g, w, h, 9);
      trace(g, capture.a, w, h * .17, h * .095, '#e0a040');
      trace(g, capture.b, w, h * .50, h * .095, '#76d9dd');
      trace(g, capture.sum, w, h * .83, h * .058, preview >= 150 ? '#e77767' : '#69e89c');
      g.fillStyle = '#a5e5bd13'; g.fillRect((time * .37 % 1) * w, 0, Math.max(2, w * .012), h);
    };
  }

  private box() {
    const body = this.panel('ARC-04', '物证箱机械密码锁', '四位检修锁');
    const station = el('div', 'keypad-station'), read = el('output', 'keypad-display'), pad = el('div', 'keypad');
    const note = el('p', 'bench-note'); note.setAttribute('role', 'status');
    const open = () => {
      read.textContent = 'OPEN'; pad.hidden = true; note.textContent = '箱盖已打开。TAPE-C 和 DOC-05 现可在箱内检取。';
    };
    let digits = '';
    const draw = () => setText(read, digits.padEnd(4, '–').split('').join(' '));
    const press = (key: string) => {
      if (this.cb.state().evidenceBoxUnlocked) return;
      if (key === 'Enter') {
        if (digits.length === 4 && this.cb.unlockBox(digits)) { open(); return; }
        if (digits.length < 4) this.cb.keypadClick();
        setText(note, digits.length === 4 ? '拨码不符。请核对编号后重试。' : '请输入完整的四位编号。');
        digits = ''; draw(); return;
      }
      this.cb.keypadClick();
      if (key === 'Delete') digits = '';
      else if (key === 'Backspace') digits = digits.slice(0, -1);
      else if (digits.length < 4) digits += key;
      draw();
    };
    this.keypad = press;
    for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '清除', '0', '确认']) {
      pad.append(button(key, () => press(key === '清除' ? 'Delete' : key === '确认' ? 'Enter' : key), 'keycap'));
    }
    station.append(read, pad, note); body.append(station);
    if (this.cb.state().evidenceBoxUnlocked) open(); else { draw(); note.textContent = '输入物证箱的四位检修编号。'; }
  }

  private board() {
    const body = this.panel('ECHO-09', '证据与矛盾推理板', '现场卷宗');
    const columns = el('div', 'board-columns'), inventory = el('section', 'inventory');
    const bench = el('section', 'compare-bench'), memo = el('section', 'memo');
    const s = this.cb.state();
    inventory.append(el('h3', 'board-heading', '已收存物证　' + s.discoveredEvidence.length + '/' + TOTAL_EVIDENCE));
    const cards = new Map<EvidenceId, HTMLButtonElement>();
    const groups = [
      ['文书与实物', ['书证', '实物']], ['磁带与录音', ['录音']], ['审计记录', ['审计']], ['紫外与检验线索', ['检验']],
    ] as const;
    for (const [name, categories] of groups) {
      const items = s.discoveredEvidence.filter(id => (categories as readonly string[]).includes(EVIDENCE_CATALOG[id].category));
      inventory.append(el('h4', 'group-heading', name + '　' + items.length));
      for (const id of items) {
        const record = EVIDENCE_CATALOG[id];
        const b = button('', () => {
          this.focusedEvidence = id; this.comparison = '';
          if (!this.slots.includes(id)) {
            this.slots[this.activeSlot] = id; this.activeSlot = this.activeSlot === 0 ? 1 : 0;
          }
          renderBench();
        }, 'evidence-card');
        b.dataset.evidence = id;
        b.append(el('small', '', id + '　/　' + record.roomId), el('strong', '', record.title));
        cards.set(id, b); inventory.append(b);
      }
      if (!items.length) inventory.append(el('p', 'empty-file', '尚无记录'));
    }
    const renderBench = () => {
      bench.replaceChildren(el('h3', 'board-heading', '矛盾交叉比对台'));
      for (const [id, b] of cards) b.setAttribute('aria-pressed', String(this.slots.includes(id)));
      const pair = el('div', 'compare-slots');
      this.slots.forEach((id, i) => {
        const b = button('', () => {
          this.activeSlot = i === 0 ? 0 : 1;
          if (id) this.focusedEvidence = id;
          renderBench();
        }, 'compare-slot');
        b.setAttribute('aria-pressed', String(i === this.activeSlot));
        b.append(el('small', '', i === 0 ? '物证 A' : '物证 B'), el('strong', '', id ? EVIDENCE_CATALOG[id].title : '从左栏选取物证'));
        pair.append(b);
      });
      const submit = button('执行交叉比对', () => {
        const [a, b] = this.slots;
        if (a && b) { this.comparison = this.cb.compare(a, b); renderBench(); }
      }, 'primary-button');
      submit.disabled = !this.slots[0] || !this.slots[1];
      bench.append(pair, submit);
      const result = el('p', 'compare-result', this.comparison); result.setAttribute('role', 'status'); bench.append(result);
      if (this.focusedEvidence) {
        const record = EVIDENCE_CATALOG[this.focusedEvidence], detail = el('article', 'case-detail');
        detail.append(el('small', '', record.id + ' / ' + record.roomId), el('h4', '', record.title), el('p', '', record.detail));
        if (s.discoveredDocuments.includes(record.id as DocumentId)) {
          detail.append(button('三维检视原件', () => this.cb.inspect(record.id as DocumentId)));
        }
        bench.append(detail);
      }
      const solved = CONTRADICTIONS.filter(c => this.cb.state().solvedContradictions.includes(c.id));
      bench.append(el('h4', 'group-heading', '已证实的矛盾　' + solved.length + '/' + CONTRADICTIONS.length));
      for (const link of solved) {
        const detail = el('article', 'solved-link');
        detail.append(el('small', '', link.evidenceA + ' × ' + link.evidenceB), el('h4', '', link.title), el('p', '', link.conclusion)); bench.append(detail);
      }
      if (!solved.length) bench.append(el('p', 'empty-file', '比对两份物证后，调查结论将记录在这里。'));
    };
    renderBench();
    const notes = el('textarea'); notes.value = s.notes; notes.placeholder = '记下待核对的时刻、编号或证词……';
    notes.setAttribute('aria-label', '调查备忘录'); notes.addEventListener('input', () => this.cb.writeNote(notes.value));
    memo.append(el('h3', 'board-heading', '调查备忘录'), notes);
    const hints = el('details', 'hint-drawer');
    hints.append(el('summary', '', '三级温和提示'));
    for (const stage of HINT_TIERS) {
      const section = el('section', 'hint-stage');
      const render = () => {
        const level = this.cb.state().hintLevelsUnlocked[stage.id] ?? 0;
        section.replaceChildren(el('h4', '', stage.title));
        for (const [i, line] of [stage.tier1, stage.tier2, stage.tier3].slice(0, level).entries()) {
          section.append(el('p', '', '第 ' + (i + 1) + ' 级　' + line));
        }
        if (level < 3) {
          const unlock = button('解锁第 ' + (level + 1) + ' 级提示', () => { this.cb.unlockHint(stage.id); render(); });
          unlock.setAttribute('aria-label', stage.title + ' · ' + unlock.textContent); section.append(unlock);
        }
      };
      render(); hints.append(section);
    }
    memo.append(hints); columns.append(inventory, bench, memo); body.append(columns);
  }

  private pause() {
    const body = this.panel('CAM-04', '调查已暂停', '记录仪设置');
    const prefs = this.cb.settings(), settings = el('section', 'settings');
    const sensitivity = el('output', '', prefs.sensitivity.toFixed(4));
    const sens = lineRange('鼠标灵敏度', .0005, .005, .0001, prefs.sensitivity, n => {
      sensitivity.textContent = n.toFixed(4); this.cb.configure({ sensitivity: n });
    });
    const volume = el('output', '', Math.round(prefs.volume * 100) + '%');
    const master = lineRange('主音量', 0, 100, 1, Math.round(prefs.volume * 100), n => {
      volume.textContent = n + '%'; this.cb.configure({ volume: n / 100 });
    });
    const mute = button('静音', () => {
      const muted = !this.cb.settings().muted; this.cb.configure({ muted }); mute.setAttribute('aria-pressed', String(muted));
    }, 'dsp-switch');
    mute.setAttribute('aria-pressed', String(prefs.muted));
    const sensLabel = field('鼠标灵敏度', sens), volLabel = field('主音量', master);
    sensLabel.append(sensitivity); volLabel.append(volume);
    settings.append(sensLabel, volLabel, mute);
    const actions = el('div', 'pause-actions'), reset = button('重置调查', () => {
      reset.hidden = true; confirm.hidden = false; confirm.focus();
    });
    const confirm = button('清除存档并重新调查', this.cb.start, 'key-button danger');
    confirm.hidden = true;
    actions.append(button('继续调查', this.cb.close, 'primary-button'), button('立即保存', this.cb.save), reset, confirm);
    body.append(settings, actions, el('h3', 'engraved', '操作指南'), controls());
  }

  private ending() {
    const s = this.cb.state();
    if (s.ending === 'none') return;
    const records = {
      true_zero_phase: {
        code: 'ZERO PHASE', title: '零点消音', tag: '撤离完成', lines: [
          '手轮转过最后半圈，走廊的低鸣停了。门缝里落进一线天光。你听见自己的鞋底离开格栅，第一次没有回声。',
          '地面值班员接过封袋。原始纸带、母钟报时和被改写的通行表，终于回到同一份卷宗里。',
        ], finding: '核验记录指认陈默（CHEN-02）。失稳时刻 23:17，声锚为 CHAMBER_AMP。撤离时铜环已取得反相消音。',
      },
      bad_protocol_zero: {
        code: 'PROTOCOL ZERO', title: '永久静默', tag: '永久封锁', lines: [
          '第二声拒绝音之后，灯从主廊尽头逐盏熄灭。门岗无人接听。磁带机自行压下放音键，播出你刚进站时的脚步。',
          '到第七步，带上的人停了下来。你还站在终端前，听着录音里下一扇门慢慢合拢。',
        ], finding: '两次撤离复核均未通过。控制机已封存最后一次提交，现场记录随零号协议归档。',
      },
      secret_echo_10: {
        code: 'ECHO-10', title: '同频共鸣', tag: '新增录音', lines: [
          '你踏进铜环，椅下的两个声部合成一声。记录仪退回 2001-11-14 23:17:00。话筒插头垂在地上，电平表却随你的呼吸起落。',
          '档案室的空白带首写进了第十个编号。这一次，报出“空椅”的人用的是你的声音。',
        ], finding: '换能阵列在同相叠加时记录到环内响应。归档序列由 ECHO-09 延续至 ECHO-10。',
      },
    };
    const record = records[s.ending], screen = el('main', 'debrief ' + s.ending);
    const story = el('section', 'debrief-story'), file = el('div', 'file-tab', 'ECHO-09 / 调查结案');
    story.append(file, el('h1', '', record.title), el('div', 'ending-code', record.code), ...paragraphs(record.lines));
    const report = el('section', 'debrief-report');
    report.append(lampLabel(record.tag), el('h2', '', '取证摘要'), el('p', '', record.finding));
    const stats = el('dl');
    const figures = [
      ['调查历时', timestamp(s.elapsedSec)], ['收存物证', s.discoveredEvidence.length + ' / ' + TOTAL_EVIDENCE],
      ['已解矛盾', s.solvedContradictions.length + ' / ' + CONTRADICTIONS.length], ['峰值声学威胁', Math.round(s.threat.peakLevel) + ' / 100'],
    ];
    for (const [name, n] of figures) stats.append(el('dt', '', name), el('dd', '', n));
    report.append(stats, button('重新开始调查', this.cb.start, 'primary-button'));
    screen.append(story, report); this.layer.append(screen);
  }

  dispose() {
    this.viewer?.dispose(); this.viewer = undefined;
    if (this.playing) this.cb.stopTape();
    if (this.monitoring) this.cb.monitor(false);
    this.ui.remove(); this.noticeQueue.length = 0;
  }
}
