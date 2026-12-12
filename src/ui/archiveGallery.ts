import { STATEMENTS } from '../data/testimonies';
import type { ExpansionEvidenceId } from '../data/expansionData';
import {
  ALL_ENDINGS_CATALOG, FORENSIC_TIMELINE, createEmptyArchive, getArchiveProgress, isTimelineEventUnlocked,
  type CaseArchive,
} from '../systems/dossierArchive';

export interface ArchiveGalleryProps {
  readonly archive: CaseArchive;
  readonly liveEvidence?: readonly ExpansionEvidenceId[];
  readonly onClose: () => void;
  /** Supply the storage operation to enable clearing. A false return keeps the current file on screen. */
  readonly onClear?: () => boolean | void;
}

const galleryCss = `
.sub07-archive {
  --folder: #222729; --paper: #cdbd9a; --ink: #302c25; --seal: #84382e;
  --amber: var(--rust-amber, #d88f3b); --bone: var(--ink-bone, #e8e2d5); --dim: #b8b9ad;
  --serif: var(--font-serif, "Songti SC", SimSun, serif);
  --mono: var(--font-mono, "Courier New", monospace);
  position: fixed; inset: 0; z-index: 41; display: grid; place-items: center; overflow: auto;
  padding: clamp(8px, 3vw, 32px); pointer-events: auto; background: rgb(4 7 9 / 94%);
  backdrop-filter: blur(6px);
  color: var(--bone); font: 14px/1.55 var(--font-sans, "Microsoft YaHei", sans-serif);
}
.sub07-archive, .sub07-archive * { box-sizing: border-box; }
.sub07-archive .ag-folder {
  width: min(100%, 50rem); max-height: 92vh; max-height: 92dvh; min-height: 0;
  display: flex; flex-direction: column; overflow: auto; background: var(--folder);
  border: 1px solid #484d48; box-shadow: 0 16px 52px #0009;
}
.sub07-archive .ag-head, .sub07-archive .ag-register, .sub07-archive .ag-tabs, .sub07-archive .ag-foot {
  flex: none; padding-inline: clamp(12px, 3vw, 30px);
}
.sub07-archive .ag-head, .sub07-archive .ag-foot, .sub07-archive .ag-actions {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
.sub07-archive .ag-head { padding-block: 18px 12px; }
.sub07-archive .ag-label {
  display: flex; align-items: center; gap: 12px; padding: 5px 12px; background: var(--paper);
  border: 3px double #665e4c; color: var(--ink);
}
.sub07-archive .ag-file-no { border-right: 1px solid #91856d; padding-right: 12px; font: 600 13px var(--mono); }
.sub07-archive h2 { margin: 0; font: 600 clamp(17px, 3vw, 24px)/1.3 var(--serif); letter-spacing: .06em; }
.sub07-archive button {
  cursor: pointer; font: inherit; color: var(--bone); background: transparent; border: 1px solid #686b61;
  border-radius: 1px; min-height: 36px; padding: 5px 10px;
}
.sub07-archive button:enabled:hover { border-color: var(--paper); }
.sub07-archive button:disabled { color: #858a81; border-color: #444944; cursor: default; }
.sub07-archive :focus-visible { outline: 2px solid var(--amber); outline-offset: -3px; }
.sub07-archive kbd { margin-left: 7px; font: 11px var(--mono); color: var(--dim); }
.sub07-archive .ag-register {
  display: grid; grid-template-columns: minmax(6rem, 1fr) auto auto; align-items: end;
  gap: clamp(12px, 5vw, 48px); margin: 0; padding-block: 4px 16px; font-size: 12px; color: var(--dim);
}
.sub07-archive .ag-register dt, .sub07-archive .ag-register dd { margin: 0; }
.sub07-archive .ag-register dd { color: var(--bone); font: 15px/1.6 var(--mono); font-variant-numeric: tabular-nums; }
.sub07-archive .ag-rate { display: flex; align-items: center; gap: 10px; }
.sub07-archive progress {
  width: 100%; min-width: 0; height: 7px; appearance: none; border: 1px solid #55594f;
  background: #141819; accent-color: var(--amber);
}
.sub07-archive progress::-webkit-progress-bar { background: #141819; }
.sub07-archive progress::-webkit-progress-value { background: var(--amber); }
.sub07-archive progress::-moz-progress-bar { background: var(--amber); }
.sub07-archive .ag-tabs { display: flex; gap: 5px; border-bottom: 3px solid var(--paper); }
.sub07-archive .ag-tab {
  padding: 7px clamp(8px, 2vw, 18px); border-radius: 3px 8px 0 0; border-bottom: 0; background: #303536; color: var(--dim);
}
.sub07-archive .ag-tab[aria-selected="true"] { background: var(--paper); border-color: var(--paper); color: var(--ink); }
.sub07-archive .ag-pages {
  min-height: 4rem; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable;
  padding: 10px clamp(10px, 2.8vw, 26px) 28px; background: #181d1f;
  mask-image: linear-gradient(to bottom, black calc(100% - 28px), transparent);
}
.sub07-archive .ag-pages:has(.ag-card) { max-height: 56dvh; }
.sub07-archive ol { list-style: none; padding: 0; margin: 0; }
.sub07-archive .ag-card {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px;
  padding: 9px 14px; border-left: 3px solid #625f51; border-bottom: 1px solid #474b46; background: #262b2d;
}
.sub07-archive .ag-card + .ag-card { margin-top: 4px; }
.sub07-archive h3 { margin: 0; font: 600 16px/1.5 var(--serif); letter-spacing: .04em; }
.sub07-archive p { margin: 3px 0 0; max-width: 44em; line-height: 1.65; }
.sub07-archive .ag-card p { color: var(--dim); }
.sub07-archive .ag-stamp {
  display: inline-block; padding: 2px 7px; white-space: nowrap; color: #d8ae73; border: 1px solid #ae8c61;
  font: 600 12px/1.6 var(--serif); letter-spacing: .14em;
}
.sub07-archive .ag-filed { border-color: #8a7a5e; background: var(--paper); color: var(--ink); }
.sub07-archive .ag-filed p { color: #443d30; }
.sub07-archive .ag-filed .ag-supplement { margin-top: 9px; padding-top: 7px; border-top: 1px dashed #8a7a5e; color: #563529; }
.sub07-archive .ag-filed .ag-stamp { border: 3px double var(--seal); color: var(--seal); transform: rotate(-3deg); }
.sub07-archive .ag-reference { margin-bottom: 2px; font: 12px/1.6 var(--mono); color: #554c3a; }
.sub07-archive .ag-event {
  position: relative; display: grid; grid-template-columns: 10.6rem minmax(0, 1fr); gap: 12px;
  padding: 13px 4px 13px 18px; margin-left: 4px; border-left: 1px solid #787465; border-bottom: 1px dotted #484c46;
}
.sub07-archive .ag-event::before {
  content: ""; position: absolute; top: 20px; left: -4px; width: 7px; height: 7px;
  border: 1px solid #a79a80; border-radius: 50%; background: #24292a;
}
.sub07-archive .ag-documented::before { background: var(--paper); }
.sub07-archive .ag-date, .sub07-archive .ag-missing { font: 13px/1.7 var(--mono); }
.sub07-archive .ag-date { color: #dfbc86; font-variant-numeric: tabular-nums; }
.sub07-archive .ag-event p, .sub07-archive .ag-missing { color: var(--dim); }
.sub07-archive .ag-blank-date { width: 5.8rem; height: .55em; align-self: start; margin-top: .52em; background: #444945; }
.sub07-archive .ag-foot { flex-wrap: wrap; justify-content: flex-end; padding-block: 10px; border-top: 1px solid #51534a; }
.sub07-archive .ag-notice { margin-right: auto; color: var(--dim); font-size: 13px; }
.sub07-archive .ag-confirm { background: var(--seal); border-color: #b76f60; color: #fff0dd; }
@media (max-width: 540px) {
  .sub07-archive .ag-head { padding-block: 12px 9px; }
  .sub07-archive .ag-file-no { display: none; }
  .sub07-archive .ag-register { gap: 12px; }
  .sub07-archive .ag-tab { font-size: 12px; }
  .sub07-archive .ag-card { padding: 10px; gap: 7px; }
  .sub07-archive .ag-event { grid-template-columns: minmax(0, 1fr); gap: 3px; }
}
`;

function elementsFor(doc: Document) {
  return function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
}
type CreateElement = ReturnType<typeof elementsFor>;

function replaceContents(host: HTMLElement, ...nodes: HTMLElement[]) {
  if (host.replaceChildren) host.replaceChildren(...nodes);
  else {
    host.innerHTML = '';
    host.append(...nodes);
  }
}

function endingList(el: CreateElement, archive: CaseArchive): HTMLElement {
  const list = el('ol');
  for (const card of ALL_ENDINGS_CATALOG) {
    const filed = archive.unlockedEndings.includes(card.id);
    const row = el('li', filed ? 'ag-card ag-filed' : 'ag-card');
    const body = el('div');
    if (filed) {
      body.append(el('div', 'ag-reference', '结局 ' + String(card.order).padStart(2, '0') + '　/　' + card.badge),
        el('h3', '', card.title), el('p', '', card.summary));
      const filedClips = new Set(archive.runs.filter(run => run.endingId === card.id).map(run => run.reported));
      for (const id of filedClips) {
        if (!id) continue;
        const clip = STATEMENTS[id];
        const detail = card.id === 'act5_hushed_disappearance' ? '接警台留存了这段原话。' : clip.coda;
        body.append(el('p', 'ag-supplement', '附录 · ' + clip.title + '　' + detail));
      }
    } else {
      body.append(el('h3', '', card.lockedTitle), el('p', '', card.lockedHint));
    }
    row.append(body, el('span', 'ag-stamp', filed ? '已结案' : '未归档'));
    list.append(row);
  }
  return list;
}

function timelineList(el: CreateElement, archive: CaseArchive, liveEvidence?: readonly ExpansionEvidenceId[]): HTMLElement {
  const list = el('ol');
  for (const event of FORENSIC_TIMELINE) {
    const row = el('li', 'ag-event');
    if (isTimelineEventUnlocked(event, archive, liveEvidence)) {
      row.className += ' ag-documented';
      const body = el('div');
      body.append(el('h3', '', event.title), el('p', '', event.summary));
      row.append(el('span', 'ag-date', event.timestamp), body);
    } else {
      row.append(el('span', 'ag-blank-date'), el('span', 'ag-missing', '[ 卷宗缺页 · 待物证补全 ]'));
    }
    list.append(row);
  }
  return list;
}

function duration(seconds: number | null) {
  if (seconds === null) return '—';
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(n => String(n).padStart(2, '0')).join(':');
}

let galleryNumber = 0;

/** Mount in a dedicated overlay container. The returned backdrop owns its sheet and keyboard handlers. */
export function renderArchiveGalleryPanel(container: HTMLElement, props: ArchiveGalleryProps): HTMLElement {
  let archive = props.archive;
  let tab: 'endings' | 'timeline' = 'endings';
  let confirming = false;
  let closed = false;
  const doc = container.ownerDocument ?? document;
  const el = elementsFor(doc);
  const opener = doc.activeElement as HTMLElement | null;
  const id = 'sub07-archive-' + ++galleryNumber;
  const layer = el('div', 'sub07-archive');
  const folder = el('section', 'ag-folder');
  folder.setAttribute('role', 'dialog');
  folder.setAttribute('aria-modal', 'true');
  folder.setAttribute('aria-labelledby', id + '-title');
  folder.tabIndex = -1;

  function button(label: string, className: string, press: () => void) {
    const key = el('button', className, label);
    key.type = 'button';
    key.addEventListener('click', press);
    return key;
  }

  function close() {
    if (closed) return;
    closed = true;
    if (container.children[0] === layer) replaceContents(container);
    opener?.focus?.();
    props.onClose();
  }

  const head = el('header', 'ag-head');
  const label = el('div', 'ag-label');
  const title = el('h2', '', '七号封存站案件档案');
  title.id = id + '-title';
  label.append(el('span', 'ag-file-no', 'SUB-07'), title);
  const closeKey = button('关闭', '', close);
  closeKey.setAttribute('aria-label', '关闭档案');
  closeKey.setAttribute('aria-keyshortcuts', 'Escape');
  closeKey.append(el('kbd', '', 'ESC'));
  head.append(label, closeKey);

  const register = el('dl', 'ag-register');
  const rate = el('dd', 'ag-rate');
  const meter = el('progress');
  meter.max = 100;
  meter.setAttribute('aria-label', '归档进度');
  const percent = el('span');
  rate.append(meter, percent);
  const count = el('dd'), best = el('dd');
  for (const [name, value] of [['归档进度', rate], ['累计夜班', count], ['最快结案', best]] as const) {
    const field = el('div');
    field.append(el('dt', '', name), value);
    register.append(field);
  }

  const tabs = el('div', 'ag-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '档案索引');
  const pages = el('div', 'ag-pages');
  pages.id = id + '-pages';
  pages.tabIndex = 0;
  pages.setAttribute('role', 'tabpanel');
  const endings = button('', 'ag-tab', () => selectTab('endings'));
  const timeline = button('案发时间轴 (2001–2004)', 'ag-tab', () => selectTab('timeline'));
  endings.id = id + '-endings';
  timeline.id = id + '-timeline';
  for (const key of [endings, timeline]) {
    key.setAttribute('role', 'tab');
    key.setAttribute('aria-controls', pages.id);
    key.addEventListener('keydown', event => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Home') selectTab('endings');
      else if (event.key === 'End') selectTab('timeline');
      else selectTab(tab === 'endings' ? 'timeline' : 'endings');
    });
  }
  tabs.append(endings, timeline);

  function draw() {
    const progress = getArchiveProgress(archive, props.liveEvidence);
    count.textContent = archive.totalRuns + ' 次';
    best.textContent = duration(archive.fastestClearSec);
    meter.value = progress.completionPercent;
    percent.textContent = progress.completionPercent + '%';
    endings.textContent = '结局卷宗 (' + progress.unlockedEndings + ' / ' + progress.totalEndings + ')';
    clearKey.disabled = archive.totalRuns === 0 && archive.unlockedEndings.length === 0;
    const active = tab === 'endings' ? endings : timeline;
    for (const key of [endings, timeline]) {
      key.setAttribute('aria-selected', String(key === active));
      key.tabIndex = key === active ? 0 : -1;
    }
    pages.setAttribute('aria-labelledby', active.id);
    replaceContents(pages, tab === 'endings' ? endingList(el, archive) : timelineList(el, archive, props.liveEvidence));
    pages.scrollTop = 0;
  }

  const foot = el('footer', 'ag-foot');
  const notice = el('span', 'ag-notice');
  notice.setAttribute('role', 'status');
  const actions = el('div', 'ag-actions');
  const clearKey = button('清空档案记录', '', () => {
    if (clearKey.disabled) return;
    resetPrompt(true, '清空后，历次夜班记录无法恢复。');
    cancelKey.focus?.();
  });
  const cancelKey = button('取消', '', () => {
    resetPrompt(false);
    clearKey.focus?.();
  });
  const confirmKey = button('确认清空', 'ag-confirm', () => {
    if (!confirming || closed || !props.onClear) return;
    confirming = false;
    let cleared: boolean;
    try { cleared = props.onClear() !== false; } catch { cleared = false; }
    if (cleared) {
      archive = createEmptyArchive();
      draw();
    }
    resetPrompt(false, cleared ? '历次夜班记录已清空。' : '未能清空，原记录已保留。');
    (cleared ? pages : clearKey).focus?.();
  });
  function resetPrompt(armed: boolean, message = '') {
    confirming = armed;
    notice.textContent = message;
    replaceContents(actions, ...(armed ? [cancelKey, confirmKey] : [clearKey]));
  }
  function selectTab(next: typeof tab) {
    if (tab !== next) {
      tab = next;
      resetPrompt(false);
      draw();
    }
    (tab === 'endings' ? endings : timeline).focus?.();
  }

  folder.append(head, register, tabs, pages);
  if (props.onClear) {
    resetPrompt(false);
    foot.append(notice, actions);
    folder.append(foot);
  }
  layer.append(el('style', '', galleryCss), folder);
  layer.addEventListener('click', event => { if (event.target === layer) close(); });
  layer.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      event.stopPropagation();
      const last = props.onClear && !clearKey.disabled ? (confirming ? confirmKey : clearKey) : pages;
      if (event.shiftKey && (doc.activeElement === closeKey || doc.activeElement === folder)) {
        event.preventDefault();
        last.focus?.();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        closeKey.focus?.();
      }
    }
  });
  draw();
  replaceContents(container, layer);
  endings.focus?.();
  return layer;
}
