import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const snapshot = JSON.parse(readFileSync(new URL('migration/sub07.reference.json', root), 'utf8'));
const output = new URL('Unity/StationSub07/Assets/Sub07/Domain/OpeningContent.Generated.cs', root);

if (snapshot.schemaVersion !== 1) throw new Error('Unsupported migration schema');
const intro = 'ACT1_CHEN_INTRO';
const documents = ['DOC-ORDER', 'DOC-SLOT-NOTE'].map(id => find(snapshot.documents, id));
const nodes = snapshot.dialogues.filter(node => node.act === 1);
const clip = find(snapshot.statements, intro);
const q = JSON.stringify;
const array = strings => 'new[] { ' + strings.map(value => q(value)).join(', ') + ' }';

function find(list, id) {
  const matches = list.filter(entry => entry.id === id);
  if (matches.length !== 1) throw new Error('Missing or duplicate ID ' + id);
  return matches[0];
}

function choiceArgs(choice) {
  const fields = ['chenTrustDelta', 'shenTrustDelta', 'unlocksEvidence', 'nextNodeId'];
  const unknown = Object.keys(choice).filter(key => !['id', 'text', ...fields].includes(key));
  if (unknown.length) throw new Error('Unsupported opening choice fields: ' + unknown.join(', '));
  if (choice.nextNodeId) find(nodes, choice.nextNodeId);
  if (choice.unlocksEvidence) find(documents, choice.unlocksEvidence);
  return [q(choice.id), q(choice.text), ...fields.filter(key => choice[key] != null)
    .map(key => key + ': ' + q(choice[key]))].join(', ');
}

const source = [
  '// Generated from migration/sub07.reference.json by scripts/export-unity-opening.mjs.',
  'using System.Collections.Generic;', '', 'namespace Sub07.Domain', '{',
  '    public static partial class OpeningStory', '    {',
  '        private static readonly Dictionary<string, OpeningDocument> Documents = new Dictionary<string, OpeningDocument>',
  '        {',
  ...documents.map(doc => '            [' + q(doc.id) + '] = new OpeningDocument(' +
    [q(doc.id), q(doc.title), q(doc.subtitle), array(doc.frontText), array(doc.backText), q(doc.summary)].join(', ') + '),'),
  '        };', '',
  '        private static readonly Dictionary<string, OpeningDialogue> Dialogues = new Dictionary<string, OpeningDialogue>',
  '        {',
  ...nodes.flatMap(node => [
    '            [' + q(node.id) + '] = new OpeningDialogue(' +
      [q(node.id), q(node.speakerLabel), array(node.lines)].join(', ') + ', new[]',
    '            {',
    ...node.choices.map(choice => '                new OpeningChoice(' + choiceArgs(choice) + '),'),
    '            }),',
  ]),
  '        };', '',
  '        public static readonly OpeningStatement Statement = new OpeningStatement(',
  '            ' + [clip.id, clip.title, clip.question, clip.proof, clip.match].map(value => q(value)).join(', ') + ');',
  '    }', '}', '',
].join('\n');

if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== source)
    throw new Error('Re-export opening content with node scripts/export-unity-opening.mjs');
} else {
  writeFileSync(output, source);
}
