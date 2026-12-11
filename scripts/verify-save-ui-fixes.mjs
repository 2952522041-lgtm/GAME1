// R1b / R2b / R4 · Browser regressions for the save-overwrite and startup fixes.
//
// R1: save in the SUR-08 courtyard, reload the page cold, continue — the yard must be
//     rebuilt exactly once, the player resumes at the saved pose, can walk and interact,
//     and re-continuing in the same instance keeps the single build. No null-read errors.
// R2: two same-origin tabs share storage. A opens the title first, B files a memo and
//     saves; A (never refreshed) must ask before overwriting, Esc keeps B's slot
//     byte-for-byte, and only an explicit confirmation writes the new shift.
// R4: the overwrite warning traps Tab/Shift+Tab between its two buttons, Enter activates
//     the focused button, and Cancel/Esc restore focus to the triggering control.
//
// Usage: node scripts/verify-save-ui-fixes.mjs [url]
//   site:   node scripts/verify-save-ui-fixes.mjs http://localhost:4173/
//   single: serve dist-single/ and pass its URL (e.g. http://localhost:4174/)
import { launchChrome, VIEWPORT } from './lib/browser.mjs';

const base = process.argv[2] ?? 'http://localhost:4173/';
const url = base + (base.includes('?') ? '&' : '?') + 'qa=1';
const SAVE_KEY = 'station_sub07_v2_save';
const browser = await launchChrome();
let failures = 0;
const step = (label, ok, extra = '') => {
  console.log(`    ${label.padEnd(28)}${ok ? 'PASS' : 'FAIL'} ${extra}`);
  if (!ok) failures++;
};
// Software rendering under load can drop rAF to ~0.25 fps, so every observation waits
// on a timer poll instead of animation frames; only real clicks need the frame budget.
const ready = async page => {
  await page.waitForSelector('.title-screen', { timeout: 120_000 });
  await page.waitForFunction(() => window.__SUB07_PERF__?.marks?.startupReady !== undefined,
    null, { polling: 500, timeout: 180_000 });
};
const started = page => page.waitForFunction(() => window.__SUB07_DEBUG__.getState().started
  && !document.querySelector('.title-screen'), null, { polling: 500, timeout: 90_000 });
const activeText = page => page.evaluate(() => document.activeElement?.textContent ?? '');
const rawSave = page => page.evaluate(key => localStorage.getItem(key), SAVE_KEY);
// Software rendering can starve a tab's rAF under GPU contention, which stalls Playwright's
// actionability checks. Activate the tab, give the real click time, and fall back to a
// synthetic click event (the handlers under test are plain click listeners).
const clickButton = async (page, selector) => {
  await page.bringToFront();
  try {
    await page.click(selector, { timeout: 90_000 });
  } catch {
    console.log(`    [synthetic click] ${selector}`);
    await page.dispatchEvent(selector, 'click');
  }
};

try {
  // R1 — cold refresh with a surface checkpoint.
  {
    console.log('R1 · surface save → refresh → continue');
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await ready(page);
    await clickButton(page, '.title-actions button:has-text("开始夜班清场")');
    await started(page);
    step('first run one click', !(await page.$('.overwrite-dialog')));
    // Reach the courtyard and file a SUR-08 checkpoint through the pause menu.
    await page.evaluate(() => {
      window.__SUB07_DEBUG__.enterAct5();
      window.__SUB07_DEBUG__.teleport([25.6, 3.47, -2.7], -Math.PI / 2);
    });
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pause-actions', { timeout: 10_000 });
    await clickButton(page, '.pause-actions button:has-text("立即存档")');
    const saved = await page.evaluate(() => {
      const s = window.__SUB07_DEBUG__.getState();
      return { room: s.currentRoom, pos: s.playerPos };
    });
    step('saved in SUR-08', saved.room === 'SUR-08', JSON.stringify(saved.pos));
    // Cold reload: only the slot survives.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    const buildsBefore = await page.evaluate(() => window.__SUB07_PERF__.act5WorldBuilds);
    step('yard builds before continue', buildsBefore === 0, `(${buildsBefore})`);
    await clickButton(page, '.title-actions button:has-text("继续上次调查")');
    await started(page);
    const resumed = await page.evaluate(() => ({
      builds: window.__SUB07_PERF__.act5WorldBuilds,
      room: window.__SUB07_DEBUG__.getState().currentRoom,
      pos: window.__SUB07_DEBUG__.getState().playerPos,
    }));
    step('yard built exactly once', resumed.builds === 1, `(${resumed.builds})`);
    step('resumed room + pose', resumed.room === 'SUR-08'
      && resumed.pos.every((v, i) => Math.abs(v - saved.pos[i]) < 1e-6), JSON.stringify(resumed.pos));
    // Walk, then use the yard breaker by physical aim + E. Software rendering can take
    // ~1 s per frame, so hold the key until a few real ticks have moved the player.
    const walkDraws = await page.evaluate(() => window.__SUB07_PERF__.mainRenders());
    await page.keyboard.down('KeyW');
    await page.waitForFunction(n => window.__SUB07_PERF__.mainRenders() >= n + 3, walkDraws,
      { polling: 500, timeout: 90_000 }).catch(() => {});
    await page.keyboard.up('KeyW');
    const walked = await page.evaluate(() => window.__SUB07_DEBUG__.getState().playerPos);
    step('can walk after restore', walked[0] > saved.pos[0] + 0.05, `x ${saved.pos[0].toFixed(2)} → ${walked[0].toFixed(2)}`);
    await page.evaluate(() => window.__SUB07_DEBUG__.teleport([27.25, 3.47, 5.9], Math.PI, -0.909));
    // Software rendering can take ~1 s per frame: wait for a real tick to pick the target.
    const draws = await page.evaluate(() => window.__SUB07_PERF__.mainRenders());
    await page.waitForFunction(n => window.__SUB07_PERF__.mainRenders() > n, draws, { polling: 500, timeout: 90_000 });
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => window.__SUB07_DEBUG__.getState().expansion?.act5?.yardBreakerOff === true,
      null, { polling: 500, timeout: 90_000 }).catch(() => {});
    const breaker = await page.evaluate(() => window.__SUB07_DEBUG__.getState().expansion?.act5?.yardBreakerOff);
    step('can interact after restore', breaker === true);
    // Same instance: return to title and continue again — still one build.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pause-actions', { timeout: 10_000 });
    await clickButton(page, '.pause-actions button:has-text("返回标题")');
    await page.waitForSelector('.title-screen', { timeout: 10_000 });
    await clickButton(page, '.title-actions button:has-text("继续上次调查")');
    await started(page);
    const buildsAgain = await page.evaluate(() => window.__SUB07_PERF__.act5WorldBuilds);
    step('re-continue keeps one build', buildsAgain === 1, `(${buildsAgain})`);
    const fatal = errors.filter(e => /getGroundHeight|Cannot read properties of null/.test(e));
    step('no null-read console errors', fatal.length === 0, fatal[0] ?? '');
    await context.close();
  }

  // R2 — two tabs sharing one storage area.
  {
    console.log('R2 · cross-tab overwrite guard');
    const context = await browser.newContext({ viewport: VIEWPORT });
    const a = await context.newPage();
    a.on('pageerror', error => console.log('    [A pageerror]', String(error).slice(0, 200)));
    await a.goto(url, { waitUntil: 'domcontentloaded' });
    await ready(a);
    const b = await context.newPage();
    b.on('pageerror', error => console.log('    [B pageerror]', String(error).slice(0, 200)));
    await b.goto(url, { waitUntil: 'domcontentloaded' });
    await ready(b);
    await clickButton(b, '.title-actions button:has-text("开始夜班清场")');
    await started(b);
    await b.keyboard.press('Tab');
    await b.waitForSelector('.notes-area', { timeout: 10_000 });
    await b.fill('.notes-area', '来自 B');
    await b.keyboard.press('Escape');
    await b.keyboard.press('Escape');
    await b.waitForSelector('.pause-actions', { timeout: 10_000 });
    await clickButton(b, '.pause-actions button:has-text("立即存档")');
    const filed = await rawSave(b);
    step('B filed a memo', filed !== null && JSON.parse(filed).notes === '来自 B');
    // A never refreshed: the stale title must still ask. Bring the tab forward so its
    // rAF-driven hit testing runs — the page itself stays open and untouched.
    await a.bringToFront();
    await clickButton(a, '.title-actions button:has-text("开始夜班清场")');
    await a.waitForSelector('.overwrite-dialog', { timeout: 10_000 });
    step('A asks without refresh', true);
    await a.keyboard.press('Escape');
    await a.waitForSelector('.overwrite-dialog', { state: 'detached', timeout: 10_000 });
    step('Esc keeps A on title', !!(await a.$('.title-screen')));
    step('B slot byte-for-byte', (await rawSave(a)) === filed);
    // Only an explicit confirmation replaces B's checkpoint.
    await clickButton(a, '.title-actions button:has-text("开始夜班清场")');
    await a.waitForSelector('.overwrite-dialog', { timeout: 10_000 });
    await clickButton(a, '.overwrite-dialog button:has-text("确认覆盖并重开")');
    await started(a);
    const replaced = await rawSave(a);
    step('confirmed overwrite writes', replaced !== filed && JSON.parse(replaced).notes === '');
    const bNotes = await b.evaluate(() => window.__SUB07_DEBUG__.getState().notes);
    step('B investigation untouched', bNotes === '来自 B');
    await context.close();
  }

  // R4 — keyboard focus inside the overwrite warning.
  {
    console.log('R4 · overwrite dialog focus');
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await ready(page);
    await clickButton(page, '.title-actions button:has-text("开始夜班清场")');
    await started(page);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pause-actions', { timeout: 10_000 });
    const before = await rawSave(page);
    await clickButton(page, '.pause-actions button:has-text("重开本夜班")');
    await page.waitForSelector('.overwrite-dialog', { timeout: 10_000 });
    step('Cancel focused by default', (await activeText(page)) === '取消 (Esc)');
    const cycle = [];
    for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      cycle.push(await activeText(page));
    }
    step('Tab circles both buttons', JSON.stringify(cycle)
      === JSON.stringify(['确认覆盖并重开', '取消 (Esc)', '确认覆盖并重开', '取消 (Esc)']), JSON.stringify(cycle));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.overwrite-dialog', { state: 'detached', timeout: 10_000 });
    step('Esc restores pause trigger', (await activeText(page)) === '重开本夜班');
    step('Esc kept the slot', (await rawSave(page)) === before);
    // Title entry: Cancel button restores focus to 开始夜班清场.
    await clickButton(page, '.pause-actions button:has-text("返回标题")');
    await page.waitForSelector('.title-screen', { timeout: 10_000 });
    await clickButton(page, '.title-actions button:has-text("开始夜班清场")');
    await page.waitForSelector('.overwrite-dialog', { timeout: 10_000 });
    await clickButton(page, '.overwrite-dialog button:has-text("取消 (Esc)")');
    await page.waitForSelector('.overwrite-dialog', { state: 'detached', timeout: 10_000 });
    step('Cancel restores title trigger', (await activeText(page)) === '开始夜班清场');
    step('Cancel kept the slot', (await rawSave(page)) === before);
    // Enter activates only the focused button: on Cancel it must not overwrite.
    await clickButton(page, '.title-actions button:has-text("开始夜班清场")');
    await page.waitForSelector('.overwrite-dialog', { timeout: 10_000 });
    await page.keyboard.press('Enter');
    await page.waitForSelector('.overwrite-dialog', { state: 'detached', timeout: 10_000 });
    step('Enter on Cancel keeps slot', (await rawSave(page)) === before && !!(await page.$('.title-screen')));
    // Enter on the focused confirm button starts the new shift.
    await clickButton(page, '.title-actions button:has-text("开始夜班清场")');
    await page.waitForSelector('.overwrite-dialog', { timeout: 10_000 });
    await page.keyboard.press('Tab');
    step('Tab reaches confirm', (await activeText(page)) === '确认覆盖并重开');
    await page.keyboard.press('Enter');
    await started(page);
    const room = await page.evaluate(() => document.querySelector('.hud-room')?.textContent ?? '');
    step('Enter confirmed new shift', room.includes('CR-01'), room);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log(failures === 0 ? 'save/ui fixes PASS' : `save/ui fixes FAIL (${failures})`);
process.exitCode = failures === 0 ? 0 : 1;
