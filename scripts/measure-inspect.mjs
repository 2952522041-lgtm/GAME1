// 04a · Rendering cost of the evidence-inspection mode, measured in a real browser.
//
// Fixed conditions: system Chromium, 900 × 600, SwiftShader, fresh profile, production build,
// QA debug entry (?qa=1) into a new underground night, the work order DOC-ORDER on the CR-01 desk.
//
// Reports, for a settled 240-frame window in each state:
//   idle-field    main-scene draws, loupe draws, median/p95 frame ms
//   inspect-idle  same counters with the loupe open and untouched
//   inspect-drag  same counters while dragging the evidence model
// Usage: node scripts/measure-inspect.mjs [url]
import { launchChrome, median, fmt, VIEWPORT } from './lib/browser.mjs';

const url = (process.argv[2] ?? 'http://localhost:4173/') + '?qa=1';
// SwiftShader renders the full scene at well under 2 fps, so a 60-frame window keeps each
// state under a minute while still giving a stable draw count and frame-time median.
const FRAMES = 60;

async function sampleFrames(page, frames, drag = null) {
  const sampling = page.evaluate(count => new Promise(resolve => {
    const gaps = [];
    let last = performance.now();
    const loop = (now) => {
      gaps.push(now - last);
      last = now;
      if (gaps.length < count) requestAnimationFrame(loop);
      else resolve({ gaps, main: window.__SUB07_PERF__.mainRenders(), loupe: window.__SUB07_PERF__.inspectRenders() });
    };
    requestAnimationFrame(loop);
  }), frames);
  if (drag) await drag();
  return sampling;
}

const report = (label, data) => {
  const gaps = data.gaps;
  const sorted = [...gaps].sort((a, b) => a - b);
  console.log(label);
  console.log(`    main-scene draws      ${data.main}`);
  console.log(`    loupe draws           ${data.loupe}`);
  console.log(`    median frame          ${fmt(median(gaps))}`);
  console.log(`    p95 frame             ${fmt(sorted[Math.floor(sorted.length * .95)])}`);
};

const browser = await launchChrome();
try {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  page.on('pageerror', e => console.error('[pageerror]', String(e).slice(0, 400)));
  page.on('crash', () => console.error('[pagecrash] renderer crashed'));
  const since = label => console.error(`[step ${Date.now() % 100000}] ${label}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  since('goto done');
  await page.waitForFunction(() => window.__SUB07_PERF__?.marks?.startupReady !== undefined,
    null, { timeout: 120_000 });
  since('startup ready');
  await page.evaluate(() => window.__SUB07_DEBUG__.startNew());
  await page.waitForFunction(() => window.__SUB07_DEBUG__.getState().started
    && !!document.querySelector('.hud-layer')
    && !document.querySelector('.hud-layer').classList.contains('is-hidden'),
    null, { timeout: 60_000 });
  since('in field');

  let data = await sampleFrames(page, FRAMES);
  since('idle sampled');
  report('idle field', data);

  // Open the work order from the CR-01 desk (field entry path).
  await page.evaluate(() => window.__SUB07_DEBUG__.openOverlay('inspect', 'DOC-ORDER'));
  await page.waitForFunction(() => !!document.querySelector('.inspect-canvas'), null, { timeout: 30_000 });
  since('inspect opened');
  data = await sampleFrames(page, FRAMES);
  since('inspect idle sampled');
  report('inspect idle', data);

  // Drag the model: hold the left button and sweep across the loupe canvas.
  const box = await page.locator('.inspect-canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  data = await sampleFrames(page, FRAMES, async () => {
    await page.mouse.move(cx - 140, cy);
    await page.mouse.down();
    for (let i = 0; i <= 24; i++) {
      await page.mouse.move(cx - 140 + (280 * i) / 24, cy + Math.sin(i / 3) * 30);
      await page.waitForTimeout(12);
    }
    await page.mouse.up();
  });
  since('inspect drag sampled');
  report('inspect drag', data);

  // Returning to the field must restore main-scene presentation.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.inspect-canvas'), null, { timeout: 30_000 });
  since('inspect closed');
  data = await sampleFrames(page, FRAMES);
  since('exit sampled');
  report('idle field (after exit)', data);
  await context.close();
} finally {
  await browser.close();
}
console.log(`\nconditions: system Chromium, 900×600, SwiftShader, ${FRAMES} frames per state, url=${url}`);
