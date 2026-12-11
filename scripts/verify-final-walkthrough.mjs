// Final acceptance walkthrough for both published artefacts (site + single-file).
// Path under test: 开始夜班 → 打开卷宗(Tab 焦点) → 检视物证 → 返回现场 → 暂停/存档.
// Usage: node scripts/verify-final-walkthrough.mjs <url>
//   site:  node scripts/verify-final-walkthrough.mjs http://localhost:4173/
//   single: serve dist-single/ and pass its URL (e.g. http://localhost:4174/)
import { launchChrome, VIEWPORT } from './lib/browser.mjs';

const url = (process.argv[2] ?? 'http://localhost:4173/') + (process.argv[2]?.includes('?') ? '&' : '?') + 'qa=1';
const browser = await launchChrome();
let failures = 0;
try {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const step = (label, ok, extra = '') => {
    console.log(`    ${label.padEnd(24)}${ok ? 'PASS' : 'FAIL'} ${extra}`);
    if (!ok) failures++;
  };

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.title-screen', { timeout: 60_000 });
  step('title visible', true);

  await page.waitForFunction(() => window.__SUB07_PERF__?.marks?.startupReady !== undefined,
    null, { polling: 500, timeout: 180_000 });
  const entry = page.locator('.title-actions button', { hasText: '开始夜班清场' });
  await entry.click();
  await page.waitForFunction(() => window.__SUB07_DEBUG__.getState().started, null, { polling: 500, timeout: 90_000 });
  step('night started', true);

  // Dossier via keyboard: Tab moves focus inside; Esc closes.
  await page.keyboard.press('Tab');
  await page.waitForSelector('.case-tabs', { timeout: 10_000 });
  const focusInBoard = await page.evaluate(() =>
    !!document.querySelector('.modal-layer')?.contains(document.activeElement)
    && document.activeElement?.textContent?.includes('合上卷宗'));
  step('Tab focuses dossier', focusInBoard);
  await page.keyboard.press('Tab');
  const secondHop = await page.evaluate(() =>
    document.activeElement?.textContent?.includes('物证与谎言拆穿台'));
  step('Tab walks controls', secondHop);
  await page.keyboard.press('Escape');
  const closed = await page.evaluate(() => !document.querySelector('.case-tabs'));
  step('Esc closes dossier', closed);

  // Inspect the work order from the desk, then return to the field.
  await page.evaluate(() => window.__SUB07_DEBUG__.openOverlay('inspect', 'DOC-ORDER'));
  await page.waitForSelector('.inspect-canvas', { timeout: 30_000 });
  const drawsFrozen = await page.evaluate(async () => {
    const before = window.__SUB07_PERF__.mainRenders();
    await new Promise(r => setTimeout(r, 900));
    return window.__SUB07_PERF__.mainRenders() - before;
  });
  step('field draws frozen', drawsFrozen === 0, `(+${drawsFrozen})`);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.inspect-canvas'), null, { polling: 500, timeout: 90_000 });
  const drawsResume = await page.evaluate(async () => {
    const before = window.__SUB07_PERF__.mainRenders();
    await new Promise(r => setTimeout(r, 1200));
    return window.__SUB07_PERF__.mainRenders() - before;
  });
  step('field draws resume', drawsResume > 0, `(+${drawsResume})`);

  // Pause, save, return to the title and continue the same investigation.
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pause-actions', { timeout: 10_000 });
  await page.click('.pause-actions button:has-text("立即存档")');
  await page.click('.pause-actions button:has-text("返回标题")');
  await page.waitForSelector('.title-screen', { timeout: 10_000 });
  const ranked = await page.evaluate(() => [...document.querySelectorAll('.title-actions button')]
    .map(b => b.textContent));
  step('Continue ranked first', ranked[0]?.includes('继续上次调查') ?? false, JSON.stringify(ranked.slice(0, 2)));
  await page.click('.title-actions button:has-text("继续上次调查")');
  await page.waitForFunction(() => window.__SUB07_DEBUG__.getState().started
    && !document.querySelector('.title-screen'), null, { polling: 500, timeout: 90_000 });
  step('continued same run', true);

  await context.close();
} finally {
  await browser.close();
}
console.log(failures === 0 ? 'walkthrough PASS' : `walkthrough FAIL (${failures})`);
process.exitCode = failures === 0 ? 0 : 1;
