// Portable, read-only reference for the Unity port. Never import a player's browser storage.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = new URL('../', import.meta.url);
const output = new URL('migration/sub07.reference.json', root);
const vite = await createServer({
  root: fileURLToPath(root), configFile: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
const source = path => vite.ssrLoadModule('/src/' + path + '.ts');
const rows = record => Object.entries(record).map(([id, data]) => {
  assert(data.id === undefined || data.id === id, 'Mismatched id: ' + id);
  return { id, ...data };
});
const index = records => {
  const ids = new Set(records.map(item => item.id));
  assert(!ids.has(undefined) && ids.size === records.length, 'Duplicate or missing id');
  return ids;
};

try {
  const base = await source('data/storyData');
  const extra = await source('data/expansionData');
  const clips = await source('data/testimonies');
  const board = await source('systems/caseFile');
  const archive = await source('systems/dossierArchive');
  const story = await source('systems/storyEngine');
  const loft = await source('systems/loftEngine');
  const yard = await source('systems/act5Engine');
  const cameras = await source('systems/cctv');
  const data = {
    schemaVersion: 1,
    story: { ...base.STORY_CONSTANTS, gateCabinetCode: extra.GATE_CABINET_CODE },
    timing: {
      overloadSec: story.OVERLOAD_TRIP_SEC, blackoutSec: story.BLACKOUT_DURATION_SEC,
      horror: story.HORROR_TIMING, loft: loft.LOFT_TIMING, patrol: yard.ACT5_PATROL,
    },
    zones: base.POWER_ZONE_LIST,
    rooms: [
      ...Object.entries(base.BUNKER_RESUME_POINTS).map(([id, eye]) => ({ id, eye })),
      ...rows(extra.EXPANSION_ROOMS).map(room => ({ ...room, bounds: extra.EXPANSION_ROOM_BOUNDS[room.id] })),
    ],
    waypoints: rows(extra.EXPANSION_WAYPOINTS),
    cameras: cameras.CCTV_CHANNELS,
    characters: base.CHARACTER_DOSSIERS,
    documents: [...rows(base.DOCUMENTS), ...rows(extra.EXPANSION_DOCUMENTS)],
    tapes: [...rows(base.TAPES), ...rows(extra.EXPANSION_TAPES)],
    evidence: rows(board.CASE_CARDS),
    contradictions: board.allLinks,
    dialogues: [...rows(base.DIALOGUES), ...rows(extra.EXPANSION_DIALOGUES)],
    statements: rows(clips.STATEMENTS),
    meiWitnesses: clips.MEI_WITNESSES,
    hints: [...base.HINT_TIERS, ...extra.EXPANSION_HINTS],
    endings: [...rows(base.ENDING_SCENES), ...rows(extra.EXPANSION_ENDINGS)],
    endingDetails: extra.EXPANSION_ENDING_DETAILS,
    gallery: archive.ALL_ENDINGS_CATALOG,
    // The corresponding predicates remain executable TypeScript. Only export the editorial text.
    truths: base.CORE_TRUTHS.map(({ id, title, summary }) => ({ id, title, summary })),
    timeline: archive.FORENSIC_TIMELINE.map(({ id, timestamp, title, summary }) => ({ id, timestamp, title, summary })),
  };
  const evidence = index(data.evidence), dialogues = index(data.dialogues), statements = index(data.statements);
  const rooms = index(data.rooms), links = index(data.contradictions);
  for (const item of [...data.evidence, ...data.waypoints]) assert(rooms.has(item.roomId), item.id);
  for (const clip of data.statements) assert(dialogues.has(clip.id) && evidence.has(clip.proof), clip.id);
  for (const id of data.meiWitnesses) assert(statements.has(id), id);
  for (const link of data.contradictions) {
    for (const id of [link.evidenceA, link.evidenceB, link.alternateEvidenceB]) if (id) assert(evidence.has(id), id);
  }
  for (const node of data.dialogues) for (const choice of node.choices) {
    if (choice.nextNodeId) assert(dialogues.has(choice.nextNodeId), choice.nextNodeId);
    if (choice.requiresContradiction) assert(links.has(choice.requiresContradiction), choice.requiresContradiction);
    for (const id of [choice.requiresEvidence, ...(choice.requiresAnyEvidence ?? []), ...(choice.requiresAllEvidence ?? [])]) {
      if (id) assert(evidence.has(id), id);
    }
  }
  assert.deepEqual(index(data.endings), index(data.gallery));
  const json = JSON.stringify(data, (key, value) => {
    assert.notEqual(typeof value, 'function', 'Explicitly map predicate: ' + key);
    return value;
  }, 2) + '\n';
  if (process.argv.includes('--check')) {
    const current = await readFile(output, 'utf8');
    assert(current.replaceAll('\r\n', '\n') === json, 'Reference changed. Review and run npm run unity:export');
  } else {
    await mkdir(new URL('.', output), { recursive: true });
    await writeFile(output, json, 'utf8');
  }
  console.log('migration/sub07.reference.json', Object.fromEntries(
    Object.entries(data).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])));
} finally {
  await vite.close();
}
