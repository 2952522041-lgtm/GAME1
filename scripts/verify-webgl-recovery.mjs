// 03b / R5b · Verify the WebGL failure and recovery paths against the production build.
//
// Path A (failure): WebGL is disabled before any page script runs (getContext returns null
//   for webgl2/webgl). The boot must show exactly one Chinese error page naming the cause,
//   with a working 重试 button; repeated retries keep showing one panel.
// Path A2 (WebGL 1 only): webgl2 returns null while webgl stays available. The boot must
//   explain that WebGL 2 is required, keep one panel across two retries, and after WebGL 2
//   is restored a reload must reach the title and start into CR-01.
// Path B (recovery): WebGL enabled — the title appears and a night shift can be started.
//
// Usage: node scripts/verify-webgl-recovery.mjs [url]
// Repro for a real browser without this script: launch with the canvas getContext stubbed,
// or start Chrome with WebGL switched off in chrome://gpu ("Hardware acceleration" off plus
//   --disable-webgl --disable-webgl2 on some builds).
import { launchChrome, VIEWPORT } from './lib/browser.mjs';

const url = process.argv[2] ?? 'http://localhost:4173/';
const browser = await launchChrome();

// Path A — WebGL unavailable.
{
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (String(type).startsWith('webgl')) return null;
      return original.call(this, type, ...rest);
    };
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.boot-error', { timeout: 20_000 });
  const failure = await page.evaluate(() => {
    const card = document.querySelector('.boot-error');
    return {
      panels: document.querySelectorAll('.boot-error').length,
      reason: card.querySelector('.boot-error-reason')?.textContent ?? '',
      hint: card.querySelector('.boot-error-hint')?.textContent ?? '',
      hasRetry: [...card.querySelectorAll('button')].some(b => b.textContent === '重试'),
      canvas: document.querySelector('canvas.webgl-stage') ?? null,
    };
  });
  console.log('A · WebGL disabled');
  console.log(`    panels                ${failure.panels}`);
  console.log(`    reason                ${failure.reason}`);
  console.log(`    mentions acceleration ${failure.hint.includes('图形加速') || failure.hint.includes('硬件加速')}`);
  console.log(`    retry button          ${failure.hasRetry}`);
  // Repeated retries: click 重试 twice; the reload must still land on one panel.
  await page.click('.boot-error button');
  await page.waitForSelector('.boot-error', { timeout: 20_000 });
  await page.click('.boot-error button');
  await page.waitForSelector('.boot-error', { timeout: 20_000 });
  const afterRetries = await page.evaluate(() => document.querySelectorAll('.boot-error').length);
  console.log(`    panels after 2 retry  ${afterRetries}`);
  const ok = failure.panels === 1 && failure.reason.length > 0 && failure.hasRetry && afterRetries === 1
    && (failure.hint.includes('图形加速') || failure.hint.includes('硬件加速'));
  console.log(`    result                ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) process.exitCode = 1;
  await context.close();
}

// Path A2 — only WebGL 1 available; WebGL 2 restored later in the same page.
{
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  // The stub reads a sessionStorage flag so the very same page can recover after a reload.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('sub07-webgl2') === 'restored') return;
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (String(type) === 'webgl2') return null;
      return original.call(this, type, ...rest);
    };
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.boot-error', { timeout: 20_000 });
  const failure = await page.evaluate(() => {
    const card = document.querySelector('.boot-error');
    return {
      panels: document.querySelectorAll('.boot-error').length,
      reason: card.querySelector('.boot-error-reason')?.textContent ?? '',
      hint: card.querySelector('.boot-error-hint')?.textContent ?? '',
      hasRetry: [...card.querySelectorAll('button')].some(b => b.textContent === '重试'),
    };
  });
  console.log('A2 · WebGL 1 only');
  console.log(`    panels                ${failure.panels}`);
  console.log(`    reason                ${failure.reason}`);
  console.log(`    names WebGL 2         ${failure.reason.includes('WebGL 2')}`);
  console.log(`    mentions acceleration ${failure.hint.includes('图形加速') || failure.hint.includes('硬件加速')}`);
  await page.click('.boot-error button');
  await page.waitForSelector('.boot-error', { timeout: 20_000 });
  await page.click('.boot-error button');
  await page.waitForSelector('.boot-error', { timeout: 20_000 });
  const afterRetries = await page.evaluate(() => document.querySelectorAll('.boot-error').length);
  console.log(`    panels after 2 retry  ${afterRetries}`);
  let ok = failure.panels === 1 && failure.reason.includes('WebGL 2') && failure.hasRetry && afterRetries === 1
    && (failure.hint.includes('图形加速') || failure.hint.includes('硬件加速'));
  // Restore WebGL 2 and reload the same page: the title must appear and a shift must start.
  await page.evaluate(() => sessionStorage.setItem('sub07-webgl2', 'restored'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  try {
    await page.waitForSelector('.title-screen', { timeout: 60_000 });
    await page.waitForFunction(() => window.__SUB07_PERF__?.marks?.startupReady !== undefined,
      null, { polling: 500, timeout: 180_000 });
    await page.click('.title-actions button:has-text("开始夜班清场")');
    await page.waitForSelector('.hud-layer:not(.is-hidden)', { timeout: 30_000 });
    const room = await page.evaluate(() => document.querySelector('.hud-room')?.textContent ?? '');
    console.log(`    recovered into        ${room}`);
    ok = ok && room.includes('CR-01');
  } catch (error) {
    const state = await page.evaluate(() => ({
      bootError: document.querySelector('.boot-error-reason')?.textContent ?? null,
      marks: Object.keys(window.__SUB07_PERF__?.marks ?? {}),
    })).catch(() => null);
    console.log(`    recovery              FAIL (${String(error).split('\n')[0]})`, JSON.stringify(state));
    ok = false;
  }
  console.log(`    result                ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) process.exitCode = 1;
  await context.close();
}

// Path B — WebGL available.
for (let attempt = 1; attempt <= 2; attempt++) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.title-screen', { timeout: 60_000 });
    await page.waitForFunction(() => window.__SUB07_PERF__?.marks?.startupReady !== undefined,
      null, { polling: 500, timeout: 180_000 });
    // 案卷归档 remains available during loading; the shift entries wait for readiness.
    await page.click('.title-actions button:has-text("开始夜班清场")');
    await page.waitForSelector('.hud-layer:not(.is-hidden)', { timeout: 30_000 });
    const hud = await page.evaluate(() => ({
      room: document.querySelector('.hud-room')?.textContent ?? '',
      canvas: !!document.querySelector('canvas.webgl-stage'),
    }));
    console.log('B · WebGL enabled');
    console.log(`    entered               ${hud.room}`);
    console.log(`    stage canvas         ${hud.canvas}`);
    const ok = hud.room.includes('CR-01') && hud.canvas;
    console.log(`    result                ${ok ? 'PASS' : 'FAIL'}`);
    if (!ok) process.exitCode = 1;
    await context.close();
    break;
  } catch (error) {
    const state = await page.evaluate(() => ({
      bootError: document.querySelector('.boot-error-reason')?.textContent ?? null,
      marks: Object.keys(window.__SUB07_PERF__?.marks ?? {}),
    })).catch(() => null);
    await context.close();
    if (attempt === 2) {
      console.log('B · WebGL enabled');
      console.log(`    result                FAIL (${String(error).split('\n')[0]})`, JSON.stringify(state));
      process.exitCode = 1;
    }
  }
}

await browser.close();
