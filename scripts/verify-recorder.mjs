// Run with a built site or a file:// URL. The checkpoint starts at the awning, with the photograph but no ledger.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { launchChrome } from './lib/browser.mjs';

async function atAwning() {
  const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const story = await vite.ssrLoadModule('/src/systems/storyEngine.ts');
    const yard = await vite.ssrLoadModule('/src/systems/act5Engine.ts');
    let s = story.createInitialGameState();
    s = story.discoverDocument(s, 'DOC-ORDER');
    s = story.startDialogue(s, 'ACT1_CHEN_INTRO');
    s = story.discoverDocument(s, 'ITEM-ZHOU-REMAINS');
    s = story.discoverDocument(s, 'DOC-MEDICAL');
    s = story.discoverDocument(story.tryUnlockArchiveCabinet(s, '0419'), 'DOC-PHOTO');
    s = story.inspectDocumentBack(s, 'DOC-PHOTO');
    s = { ...s, started: true, act: 4, horror: { ...s.horror, act3Triggered: true, act3Survived: true } };
    s = story.togglePowerZone(story.mountExitWheel(story.collectKeyItem(s, 'ITEM-WHEEL-MAIN')), 'ZONE_EXIT_VALVE');
    const exit = story.attemptExitEscape(story.chooseBulkheadSeal(s, 'SEAL_CHEN'));
    const act5 = yard.startShenRainDialogue({ ...yard.enterAct5FromExit(yard.createInitialAct5State(), exit),
      playerPos: [24.85, 1.82, -.45] });
    return { ...exit, currentRoom: 'SUR-08', playerPos: [24.85, 3.47, -.45], playerYaw: -1.5, ending: 'none', expansion: { act5 } };
  } finally { await vite.close(); }
}

const checkpoint = await atAwning();
const browser = await launchChrome();
const url = new URL(process.argv[2] ?? 'http://127.0.0.1:4173/');
url.searchParams.set('qa', '1');
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', e => { errors.push(String(e)); console.error(e); });
  await page.addInitScript(s => {
    localStorage.setItem('station_sub07_v2_save', JSON.stringify(s));
    localStorage.setItem('station_sub07_v2_quality', 'low');
  }, checkpoint);
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  const click = text => page.getByRole('button', {name: text}).first().click();
  const shot = async name => {
    if (process.env.SUB07_SHOTS) await page.screenshot({path: process.env.SUB07_SHOTS + '/' + name + '.png'});
  };
  await click('继续上次调查');
  await click('把那张相片');
  await click('把钥匙留下');
  console.log('Rain testimony collected');
  await page.evaluate(() => window.__SUB07_DEBUG__.openFeaturePhone());
  for (const label of ['接听', '三年前的夜班', '04号上椅子', '小梅。', '怎么找到山口', '挂断']) await click(label);
  await page.keyboard.press('Tab');
  await click('记录仪摘录');
  const paper = page.locator('.rec-sheet');
  assert.match(await paper.innerText(), /蓝线/);
  await shot('recorder');
  await page.locator('.rec-option').filter({hasNotText:'拍立得'}).first().click();
  assert.match(await paper.innerText(), /对不上/);
  await click('走廊抓拍的拍立得');
  assert.match(await paper.innerText(), /待外放/);
  await shot('cued');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('station_sub07_v2_save')).expansion.act5);
  assert.equal((await saved()).priority, 'ACT5_GU_POSTER');
  await click('撤下这段');
  assert.equal((await saved()).priority, null);
  await click('走廊抓拍的拍立得');
  console.log('Reject, match, withdraw and restore PASS');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__SUB07_DEBUG__.openFeaturePhone('dial_110'));
  await click('拨打 110 报警');
  assert.equal((await saved()).policeCall, 'ridge_signal');
  assert.match(await page.locator('.exp-lcd').innerText(), /右脚鞋尖/);
  await shot('reported');
  await click('收起');
  await page.evaluate(() => window.__SUB07_DEBUG__.teleport([34.55, 3.47, 8.45], -Math.PI / 2, Math.atan2(-.68, .35)));
  await page.waitForFunction(() => document.body.innerText.includes('[E]') && document.body.innerText.includes('网门'));
  await page.keyboard.press('e');
  await page.waitForSelector('.ending-screen', { timeout: 180000 });
  assert.equal((await saved()).ending, 'act5_full_reckoning');
  assert.match(await page.locator('.ending-story').innerText(), /罗冬梅/);
  await shot('outcome');
  await click('案卷归档');
  assert.match(await page.locator('.ag-pages').innerText(), /罗冬梅/);
  assert.deepEqual(errors, []);
  console.log('Report, barrier, ending and archive PASS');
} finally {
  await browser.close();
}
