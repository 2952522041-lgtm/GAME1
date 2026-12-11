// 02a · Reproducible cold-start baseline for the production site build.
//
// Fixed conditions: system Chromium, 900 × 600 window, SwiftShader software rendering,
// a fresh browser profile per run (Playwright creates a temp user-data dir per launch).
// Usage: node scripts/measure-startup.mjs [url] [runs]
//   url  defaults to http://localhost:4173/ (serve dist/ with `npm run preview` or any static server)
//   runs defaults to 3
//
// Reports, per run and as medians:
//   titleFirstVisible  .title-screen first observed in the DOM (page timeline ms)
//   firstContentfulPaint  browser-reported FCP
//   buttonAvailable    startupReady mark — the moment 开始/继续 becomes clickable
//   bunkerBuildMs      underground scene construction (buildBunkerWorld)
//   act5BuildMs        Act 5 courtyard construction (buildAct5World)
//   act5WorldBuilds    how many times the courtyard was built during startup
//   bunkerStages       per-stage build profile (02d): shared materials, each room, final batch pass
import { launchChrome, median, fmt, VIEWPORT } from './lib/browser.mjs';

const url = process.argv[2] ?? 'http://localhost:4173/';
const runs = Number(process.argv[3] ?? 3);

const browser = await launchChrome();
const results = [];

for (let run = 1; run <= runs; run++) {
  // A new context is a cold start: empty profile, empty cache, empty storage.
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  await page.addInitScript(() => {
    // Observe when the title screen node first reaches the DOM. Observing the Document
    // itself works even before <html> has been parsed on a cold navigation.
    window.__titleSeen = null;
    new MutationObserver(() => {
      if (window.__titleSeen === null && document.querySelector('.title-screen')) {
        window.__titleSeen = performance.now();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__SUB07_PERF__?.marks?.startupReady !== undefined,
    null,
    { timeout: 60_000 },
  );
  const data = await page.evaluate(() => {
    const marks = window.__SUB07_PERF__.marks;
    const fcp = performance.getEntriesByType('paint').find(entry => entry.name === 'first-contentful-paint');
    return {
      titleFirstVisible: window.__titleSeen,
      firstContentfulPaint: fcp ? fcp.startTime : null,
      titlePainted: marks.titlePainted ?? null,
      buttonAvailable: marks.startupReady,
      bunkerBuildMs: marks.worldBuildEnd - marks.worldBuildStart,
      act5BuildMs: window.__SUB07_PERF__.act5WorldBuildMs,
      act5WorldBuilds: window.__SUB07_PERF__.act5WorldBuilds,
      bunkerStages: window.__SUB07_PERF__.bunkerStages,
    };
  });
  results.push(data);
  const line = (label, value) => `    ${label.padEnd(22)}${value}`;
  console.log(`run ${run}`);
  console.log(line('titleFirstVisible', fmt(data.titleFirstVisible)));
  console.log(line('firstContentfulPaint', fmt(data.firstContentfulPaint)));
  console.log(line('titlePainted', fmt(data.titlePainted)));
  console.log(line('buttonAvailable', fmt(data.buttonAvailable)));
  console.log(line('bunkerBuildMs', fmt(data.bunkerBuildMs)));
  console.log(line('act5BuildMs', fmt(data.act5BuildMs)));
  console.log(line('act5WorldBuilds', String(data.act5WorldBuilds)));
  await context.close();
}
await browser.close();

const pick = key => results.map(run => run[key]);
console.log('\nmedians');
for (const key of ['titleFirstVisible', 'firstContentfulPaint', 'titlePainted', 'buttonAvailable', 'bunkerBuildMs', 'act5BuildMs']) {
  console.log(`    ${key.padEnd(22)}${fmt(median(pick(key)))}`);
}
// The stage profile is stable enough to report from the median run; list the top offenders.
const stages = results.at(-1).bunkerStages;
const total = stages.reduce((sum, stage) => sum + stage.ms, 0);
console.log('\nbunker stages (last run, total ' + fmt(total) + ')');
for (const stage of [...stages].sort((a, b) => b.ms - a.ms)) {
  console.log(`    ${stage.label.padEnd(38)}${fmt(stage.ms)}  (${(100 * stage.ms / total).toFixed(1)}%)`);
}
console.log(`\nconditions: system Chromium, 900×600, SwiftShader, fresh profile, url=${url}`);
