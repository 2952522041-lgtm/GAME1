// Generate engine-independent, typed, stable-ID tables. No user saves enter this pipeline.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const source = readFileSync(new URL('migration/sub07.reference.json', root), 'utf8').replaceAll('\r\n', '\n');
const snapshot = JSON.parse(source);
const target = new URL('Unity/StationSub07/Assets/Sub07/Domain/OpeningContent.Generated.cs', root);
assert.equal(snapshot.schemaVersion, 1, 'Unsupported migration schema');

// Fields with no type annotation are strings. '?' means missing is acceptable.
// Numeric limits stay nullable so a limit of zero is different from no limit.
const formats = {
  StationRules: 'dormLockerCode archiveCabinetCode maxSafeZones:int trueCulprit accompliceSurvivor gateCabinetCode',
  HorrorTiming: 'pumpBlackoutSec:float dormRattleSec:float corridorLanternSec:float firstPatrolDelaySec:float patrolDurationSec:float patrolCooldownSec:float finalChaseDelaySec:float',
  LoftTiming: 'ladderDownSec:float warningSec:float returnWalkSec:float boltDelaySec:float',
  DistractionTicks: 'yard_breaker:int shen_wrench:int fuel_drums:int',
  PatrolTiming: 'tickSec:float legTicks:int inspectTicks:int lightPeriodTicks:int graceTicks:int distractionTicks:DistractionTicks warnAt:int',
  StationTiming: 'overloadSec:float blackoutSec:float horror:HorrorTiming loft:LoftTiming patrol:PatrolTiming',
  ZoneSpec: 'id code name description defaultOn:bool',
  RoomBounds: 'minX:float maxX:float minY:float maxY:float minZ:float maxZ:float',
  RoomSpec: 'id eye?:float[] name? detail? bounds?:RoomBounds',
  WaypointSpec: 'id roomId position:float[] label',
  CameraSpec: 'code room title eye:float[] aim:float[] fov:float',
  CharacterSpec: 'id name role claimedStatus knownTraits portraitHint',
  OpeningDocument: 'id title subtitle roomId kind frontText:string[] backText:string[] summary unlocksEvidence:string[] uvBackText?:string[] uvFrontText?:string[] uvUnlocksEvidence?:string[] backUnlocksEvidence?:string[] waypoint?',
  PlaybackMode: 'speed reverse:bool',
  TapeSpec: 'id label roomId durationSec:float speakerMood normalTranscript hintText requiredMode:PlaybackMode decodedTranscript unlocksEvidence waypoint?',
  EvidenceSpec: 'id title category roomId detail waypoint?',
  LinkSpec: 'id title evidenceA evidenceB exposesCharacter conclusion alternateEvidenceB?',
  OpeningChoice: 'id text chenTrustDelta?:int shenTrustDelta?:int nextNodeId? unlocksEvidence? angerBurst?:bool minChenTrust?:int? maxChenTrust?:int? minShenTrust?:int? maxShenTrust?:int? requiresEvidence? requiresAnyEvidence?:string[] requiresAllEvidence?:string[] requiresSeenDialogue? requiresContradiction? triggersBlackout?:bool requiresShenStance? effect? requiresMeiName?:bool',
  OpeningDialogue: 'id act:int speaker speakerLabel channel lines:string[] choices:OpeningChoice[] triggersBlackout?:bool',
  OpeningStatement: 'id title proof question match dispatch coda implicatesGu?:bool',
  HintSpec: 'id act:int title tier1 tier2 tier3',
  EndingSpec: 'id title lines:string[]',
  EndingDetails: 'dawnRound policeDrawer both ledger money caught',
  GalleryEntry: 'id tier badge lockedHint summary order:int title lockedTitle',
  TruthSpec: 'id title summary',
  TimelineEntry: 'id timestamp title summary',
};
const tables = {
  rooms: 'RoomSpec', waypoints: 'WaypointSpec', cameras: 'CameraSpec', zones: 'ZoneSpec',
  characters: 'CharacterSpec', documents: 'OpeningDocument', tapes: 'TapeSpec', evidence: 'EvidenceSpec',
  contradictions: 'LinkSpec', dialogues: 'OpeningDialogue', statements: 'OpeningStatement', hints: 'HintSpec',
  endings: 'EndingSpec', gallery: 'GalleryEntry', truths: 'TruthSpec', timeline: 'TimelineEntry',
};
const singles = { story: 'StationRules', timing: 'StationTiming', endingDetails: 'EndingDetails', meiWitnesses: 'string[]' };
const columns = Object.fromEntries(Object.entries(formats).map(([type, fields]) => [type,
  fields.split(' ').map(field => {
    const [name, kind = 'string'] = field.split(':');
    return { key: name.replace('?', ''), optional: name.endsWith('?'), kind };
  })]));
const indexes = {};
const keyOf = row => row.id ?? row.code;
function index(rows, label) {
  assert.ok(Array.isArray(rows) && rows.length, 'Missing rows: ' + label);
  const ids = new Set();
  for (const row of rows) {
    const key = keyOf(row);
    assert.ok(key && !ids.has(key), 'Invalid or duplicate ID in ' + label + ' / ' + key);
    ids.add(key);
  }
  return ids;
}
for (const table in tables) indexes[table] = index(snapshot[table], table);
function check(group, ...ids) {
  for (const id of ids) if (id != null) assert.ok(indexes[group].has(id), 'Unknown ' + group + ' ID ' + id);
}
for (const item of [...snapshot.documents, ...snapshot.tapes, ...snapshot.waypoints, ...snapshot.evidence]) {
  check('rooms', item.roomId);
  check('waypoints', item.waypoint);
}
for (const cam of snapshot.cameras) check('rooms', cam.room);
for (const doc of snapshot.documents) check('evidence', doc.id, ...doc.unlocksEvidence,
  ...(doc.backUnlocksEvidence ?? []), ...(doc.uvUnlocksEvidence ?? []));
for (const tape of snapshot.tapes) check('evidence', tape.id, tape.unlocksEvidence);
for (const link of snapshot.contradictions) check('evidence', link.evidenceA, link.evidenceB, link.alternateEvidenceB);
for (const node of snapshot.dialogues) {
  index(node.choices, node.id);
  for (const option of node.choices) {
    check('dialogues', option.nextNodeId, option.requiresSeenDialogue);
    check('contradictions', option.requiresContradiction);
    check('evidence', option.unlocksEvidence, option.requiresEvidence, ...(option.requiresAnyEvidence ?? []), ...(option.requiresAllEvidence ?? []));
    assert.ok([undefined, 'shen_leave', 'shen_wrench', 'shen_key', 'gu_refuse', 'gu_hush'].includes(option.effect), 'Unknown choice effect');
    assert.ok([undefined, 'allied', 'cautious', 'hostile'].includes(option.requiresShenStance), 'Unknown stance');
  }
}
for (const clip of snapshot.statements) { check('dialogues', clip.id); check('evidence', clip.proof); }
check('statements', ...snapshot.meiWitnesses);
assert.deepEqual(indexes.endings, indexes.gallery);
assert.deepEqual(Object.keys(snapshot).sort(), ['schemaVersion', ...Object.keys(tables), ...Object.keys(singles)].sort());

function literal(type, data, optional = false) {
  if (data == null) {
    assert.ok(optional, 'Required ' + type + ' field missing');
    if (type.endsWith('[]')) return 'Array.Empty<' + type.slice(0, -2) + '>()';
    return type === 'int' ? '0' : type === 'bool' ? 'false' : 'null';
  }
  if (type.endsWith('[]')) {
    assert.ok(Array.isArray(data));
    if (type === 'float[]') assert.equal(data.length, 3);
    const nested = type === 'OpeningChoice[]';
    const values = data.map(value => literal(type.slice(0, -2), value));
    return 'new ' + type + ' {' + (nested ? '\n                    ' : ' ') +
      values.join(nested ? ',\n                    ' : ', ') + (nested ? '\n                }' : ' }');
  }
  if (type === 'string') { assert.equal(typeof data, 'string'); return JSON.stringify(data); }
  if (type === 'bool') { assert.equal(typeof data, 'boolean'); return String(data); }
  if (type === 'int' || type === 'int?') { assert.ok(Number.isInteger(data)); return String(data); }
  if (type === 'float') { assert.ok(Number.isFinite(data)); return data + 'f'; }
  const fields = columns[type];
  for (const key of Object.keys(data))
    assert.ok(fields.some(field => field.key === key), 'Unsupported ' + type + ' field ' + key);
  const args = fields.flatMap(({ key, kind, optional }) => {
    assert.ok(optional || data[key] != null, 'Missing ' + type + '.' + key);
    if (optional && data[key] == null) return [];
    return [(optional ? key + ': ' : '') + literal(kind, data[key], optional)];
  });
  return 'new ' + type + '(' + args.join(', ') + ')';
}

const hash = createHash('sha256').update(source).digest('hex');
const lines = [
  '// Generated by scripts/export-unity-opening.mjs from migration/sub07.reference.json.',
  '// Schema ' + snapshot.schemaVersion + ' / SHA-256 ' + hash,
  'using System;', 'using System.Collections.Generic;', '', 'namespace Sub07.Domain', '{',
];
for (const [type, fields] of Object.entries(columns)) {
  const parameters = fields.map(({ key, kind, optional }) => kind + ' ' + key + (optional
    ? ' = ' + (kind.endsWith('[]') ? 'null' : literal(kind, null, true)) : ''));
  lines.push('    public sealed class ' + type, '    {',
    ...fields.map(({ key, kind }) => '        public readonly ' + kind + ' ' + key + ';'),
    '', '        internal ' + type + '(' + parameters.join(', ') + ')', '        {',
    ...fields.map(({ key, kind, optional }) => '            this.' + key + ' = ' + key +
      (optional && kind.endsWith('[]') ? ' ?? ' + literal(kind, null, true) : '') + ';'),
    '        }', '    }', '');
}
const capitalize = s => s[0].toUpperCase() + s.slice(1);
lines.push('    public static class StationData', '    {',
  '        public const int SchemaVersion = ' + snapshot.schemaVersion + ';',
  '        public const string SourceHash = "' + hash + '";');
for (const [key, type] of Object.entries(singles))
  lines.push('        public static readonly ' + type + ' ' + capitalize(key) + ' = ' + literal(type, snapshot[key]) + ';');
for (const [key, type] of Object.entries(tables)) {
  const name = capitalize(key);
  lines.push('', '        public static readonly IReadOnlyDictionary<string, ' + type + '> ' + name + ' = Build' + name + '();',
    '        static Dictionary<string, ' + type + '> Build' + name + '() => new Dictionary<string, ' + type + '>', '        {',
    ...snapshot[key].map(row => '            [' + JSON.stringify(keyOf(row)) + '] = ' + literal(type, row) + ','),
    '        };');
}
lines.push('    }', '}', '');
const output = lines.join('\n');
if (process.argv.includes('--check')) {
  assert.ok(readFileSync(target, 'utf8').replaceAll('\r\n', '\n') === output, 'Review changes and run npm run unity:export');
} else writeFileSync(target, output);
console.log('StationData schema ' + snapshot.schemaVersion + ' sha256=' + hash);
console.log(Object.entries(indexes).map(([k, ids]) => k + '=' + ids.size).join(' ') + ' unsupported=0');
