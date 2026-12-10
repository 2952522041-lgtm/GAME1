import { build, createLogger, type UserConfig } from 'vite';
import { assert, describe, expect, it } from 'vitest';
import webConfig from '../vite.config';
import offlineConfig from '../vite.single.config';
import indexHtml from '../index.html?raw';
import readme from '../README.md?raw';
import { EXPANSION_ENDINGS, GATE_CABINET_CODE } from '../src/data/expansionData';
import { CORE_TRUTHS, ENDING_SCENES, STORY_CONSTANTS } from '../src/data/storyData';
import { ALL_ENDINGS_CATALOG } from '../src/systems/dossierArchive';

async function bundle(config: UserConfig) {
  const warnings: string[] = [];
  const logger = createLogger('warn');
  logger.warn = logger.warnOnce = message => { warnings.push(message); };
  const result = await build({
    ...config,
    configFile: false,
    logLevel: 'warn',
    customLogger: logger,
    build: { ...config.build, write: false },
  });
  expect(warnings).toEqual([]);
  assert('output' in result, 'Expected one client bundle');
  return result.output;
}

describe('Vite delivery formats', () => {
  it('isolates Three.js and emits resolvable imports and lean game chunks', async () => {
    expect(webConfig).toMatchObject({ base: './', build: { outDir: 'dist' } });
    const output = await bundle(webConfig);
    const files = new Set(output.map(file => file.fileName));
    const page = output.find(file => file.fileName === 'index.html');
    assert(page?.type === 'asset' && typeof page.source === 'string');
    const base = 'https://station.test/GAME1/';
    const urls = new Set(output.map(file => new URL(file.fileName, base).href));
    for (const [, ref] of page.source.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="(?!data:)([^"]+)"/gi)) {
      expect(urls.has(new URL(ref, base).href), ref).toBe(true);
    }
    const chunks = output.filter(file => file.type === 'chunk');
    const threePath = /[\\/]node_modules[\\/]three[\\/]/;
    const owners = chunks.filter(chunk => chunk.moduleIds.some(id => threePath.test(id)));
    expect(owners.map(chunk => chunk.name)).toEqual(['vendor-three']);
    const [vendor] = owners;
    expect(vendor.fileName).toMatch(/vendor-three-[\w-]+\.js$/);
    expect(vendor.imports).toEqual([]);
    expect(vendor.moduleIds.every(id => threePath.test(id))).toBe(true);
    expect(chunks.map(chunk => chunk.name)).toEqual(expect.arrayContaining(['case-data', 'station-world']));

    const warningLimit = webConfig.build?.chunkSizeWarningLimit ?? 500;
    for (const chunk of chunks) {
      assert(chunk.viteMetadata);
      const { importedAssets, importedCss } = chunk.viteMetadata;
      for (const ref of [...chunk.imports, ...chunk.dynamicImports, ...importedAssets, ...importedCss]) {
        expect(files.has(ref), `${chunk.fileName} imports ${ref}`).toBe(true);
      }
      const limit = chunk === vendor ? warningLimit : Math.min(warningLimit, 500);
      expect(new TextEncoder().encode(chunk.code).byteLength, chunk.name).toBeLessThanOrEqual(limit * 1000);
    }
  });

  it('embeds scripts, styles and textures in a single offline HTML file', async () => {
    expect(offlineConfig).toMatchObject({ base: './', build: { outDir: 'dist-single', cssCodeSplit: false } });
    const output = await bundle(offlineConfig);
    expect(output.map(file => file.fileName)).toEqual(['index.html']);
    const page = output.find(file => file.type === 'asset');
    assert(page && typeof page.source === 'string');
    expect(page.source).toMatch(/<script\b(?![^>]*\bsrc=)[^>]*type="module"[^>]*>\s*[^\s<]/i);
    expect(page.source).toMatch(/<style\b[^>]*>\s*[^\s<]/i);
    expect(page.source).toContain('data:image/jpeg;base64,');
  });

  it('mounts the app and supplies its SVG favicon inline', () => {
    expect(indexHtml).toMatch(/<div\b[^>]*\bid=["']app["'][^>]*>/i);
    const icon = indexHtml.match(/<link\b[^>]*\brel=["']icon["'][^>]*>/i)?.[0] ?? '';
    expect(icon).toMatch(/\btype=["']image\/svg\+xml["']/i);
    expect(decodeURIComponent(icon)).toMatch(/\bhref=["']data:image\/svg\+xml,<svg\b.*<\/svg>["']/is);
  });
});

describe('player README', () => {
  it('documents the controls and exact npm commands', () => {
    for (const key of ['WASD', 'Shift', 'C', 'F', 'U', 'E', 'Space', 'Tab', 'P', '1-4', 'Esc']) {
      expect(readme).toMatch(new RegExp(`\\b${key}\\b`));
    }
    const commands = Array.from(readme.matchAll(/\bnpm (?:run [\w:-]+|test)\b/g), match => match[0]);
    expect(commands).toEqual(expect.arrayContaining([
      'npm run dev', 'npm test', 'npm run typecheck', 'npm run build', 'npm run build:single', 'npm run build:all',
    ]));
  });

  it('keeps combinations, case resolutions and ending plots under seal', () => {
    const guide = readme.normalize('NFKC');
    const spoilers = [
      STORY_CONSTANTS.dormLockerCode, STORY_CONSTANTS.archiveCabinetCode, GATE_CABINET_CODE,
      ...CORE_TRUTHS.flatMap(truth => [truth.title, truth.summary]),
      ...ALL_ENDINGS_CATALOG.flatMap(ending => [ending.id, ending.title, ending.summary]),
      ...Object.values({ ...ENDING_SCENES, ...EXPANSION_ENDINGS }).flatMap(scene => scene.lines),
    ];
    for (const spoiler of spoilers) expect(guide).not.toContain(spoiler.normalize('NFKC'));

    // Players may encounter these reveals in either word order.
    const disclosures = [
      [/陈默|chen\s*mo|广播值班人|radio operator/i, /真凶|凶手|杀[人害死了]|冒充|killer|killed|murder|culprit|impersonat/i],
      [/沈岚|shen\s*lan/i, /共犯|帮凶|同谋|封口费|0?4\s*号|accomplice|complicit|hush money|subject 0?4|restrained/i],
      [/隐藏.{0,3}结局|(?:hidden|secret) ending/i, /双闸|两道闸|派工底联|seal(?:ing)? both|dispatch receipt/i],
    ];
    for (const sentence of guide.split(/[。.!?\n]+/)) {
      for (const [subject, reveal] of disclosures) {
        expect(subject.test(sentence) && reveal.test(sentence), sentence).toBe(false);
      }
    }
  });
});
