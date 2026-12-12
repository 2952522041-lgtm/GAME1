// Run after npm run build:excerpt. Optionally pass a URL or set SUB07_SHOTS to capture the scenes.
import assert from 'node:assert/strict';
import { launchChrome } from './lib/browser.mjs';

const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4500);
  await page.goto(process.argv[2] ?? new URL('../dist/preview/index.html', import.meta.url).href);
  const click = name => page.getByRole('button', {name}).first().click();
  const shot = async name => {
    if (process.env.SUB07_SHOTS) await page.screenshot({path: process.env.SUB07_SHOTS + '/' + name + '.png', fullPage: true});
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  };
  await shot('pass');
  await click('雨声');
  await click('把那张相片');
  await click('把钥匙留下');
  for (const label of ['接听', '三年前的夜班', '04号上椅子', '小梅。', '怎么找到山口']) await click(label);
  await shot('call');
  await click('挂断');
  await shot('review');
  await click('走廊抓拍的拍立得');
  await click('拨通 110');
  assert.match(await page.innerText('main'), /右脚鞋尖/);
  await click('走到网门');
  assert.match(await page.innerText('main'), /罗冬梅/);
  await click('从雨棚重来');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('phone');
  for (const label of ['侧身', '接听', '三年前的夜班', '04号上椅子']) await click(label);
  assert.doesNotMatch(await page.innerText('main'), /小梅/);
  await click('挂断');
  await shot('small-review');
  await click('拨通 110');
  await click('走到网门');
  assert.match(await page.innerText('main'), /破晓证人/);
  await click('从雨棚重来');
  for (const label of ['侧身', '接听', '你要我留下什么', '说收到']) await click(label);
  assert.match(await page.innerText('main'), /山路湿滑/);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  assert.deepEqual(errors, []);
  console.log('Three endings, name gate, replay, mobile and isolated storage PASS');
} finally {
  await browser.close();
}
