import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { convertMorph, openMorph, saveMorph, type SavedMorph } from '../../src/morph-file/index.js';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';

async function save(files: Record<string, string>, entry = 'card.tsx', then: (dir: string) => void = () => undefined): Promise<SavedMorph> {
  const project = tempProject(files);
  try {
    then(project.dir);
    return await saveMorph(project.file(entry));
  } finally {
    project.remove();
  }
}
const CARD = 'export const Card = () => <p>Hi</p>;\n';

test('what cannot be kept is refused with its name, file and line, and nothing is saved', async () => {
  const refused = async (files: Record<string, string>, code: string, message: RegExp, at: string, entry?: string): Promise<void> => {
    const { text, refused: [first] } = await save(files, entry);
    assert.equal(text, null);
    assert.equal(first?.code, code);
    assert.match(first!.message, message);
    assert.equal(`${first!.file}:${first!.line ?? ''}`, at);
  };
  await refused({ 'card.tsx': "import { Component } from 'react';\n\nexport class Card extends Component {\n  render() {\n    return <p>Hi</p>;\n  }\n}\n" }, 'react-class-component', /class/i, 'card.tsx:3');
  await refused({ 'card.tsx': `import { size } from './size';\n${CARD}` }, 'unresolved-import', /\.\/size/, 'card.tsx:');
  await refused({ 'card.tsx': 'export const Card = () => <p>Hi</b>;' }, 'parse-error', /./, 'card.tsx:1');
  await refused({ 'card.css': 'p { color: red }' }, 'morph-not-code', /not a file of React code/, 'card.css:', 'card.css');
  await refused({ 'card.tsx': `import './nul.css';\n${CARD}`, 'nul.css ': '' }, 'unresolved-import', /nul\.css/, 'card.tsx:');
});

test('one refused file of several is the one that is named', async () => {
  const { text, refused } = await save({ 'card.tsx': "import { Old } from './old';\nexport const Card = () => <Old />;\n", 'old.tsx': "import { PureComponent } from 'react';\nexport class Old extends PureComponent {\n  render() {\n    return null;\n  }\n}\n" });
  assert.equal(text, null);
  assert.deepEqual([...new Set(refused.map((r) => r.file))], ['old.tsx']);
});

test('a font a component loads is carried, and the output has it with the project gone', async () => {
  // the header and tables next/font reads are not needed to carry a file whose fallback is turned off
  const files = { 'card.tsx': "import localFont from 'next/font/local';\nconst face = localFont({ src: './face.woff2', adjustFontFallback: false });\nexport const Card = () => <p className={face.className}>Hi</p>;\n" };
  const project = tempProject(files);
  writeFileSync(project.file('face.woff2'), Buffer.from('wOF2 a font', 'latin1'));
  const saved = await saveMorph(project.file('card.tsx'));
  const source = (await compileFile(project.file('card.tsx'), { targets: ['vue'], validate: false })).targets[0]!;
  project.remove();
  assert.deepEqual(saved.refused, []);
  const file = openMorph(saved.text!);
  assert.deepEqual(file.assets.map((a) => a.path), ['face.woff2']);
  const opened = await convertMorph(file, 'vue', { validate: false });
  assert.deepEqual(opened.files, source.files);
  assert.ok(opened.files.some((f) => f.contents.includes(Buffer.from('wOF2 a font', 'latin1').toString('base64'))));
});

test('an asset too large to carry is told, and the rest is saved', async () => {
  const { text, notes } = await save({ 'card.tsx': `import './card.css';\n${CARD}`, 'card.css': 'p { background: url(big.png), url(gone.png), url(https://example.com/a.png), url(data:image/png;base64,AA) }' }, 'card.tsx', (dir) => writeFileSync(`${dir}/big.png`, Buffer.alloc(2 ** 20 + 1)));
  assert.deepEqual(notes.map((n) => [n.code, n.file]), [['morph-asset-left-out', 'card.css']]);
  assert.match(notes[0]!.message, /big\.png is 1025 KB/);
  assert.deepEqual(openMorph(text!).assets, []);
});

test('what a tool finds by its name is not carried, and the person is told', async () => {
  const theme = await save({ 'card.tsx': `import { dark } from './tailwind.config';\n${CARD.replace('Hi', '{dark}')}`, 'tailwind.config.ts': "export const dark = 'class';\n" }, 'card.tsx');
  assert.equal(theme.text, null);
  assert.deepEqual(theme.refused.map((d) => [d.code, d.file]), [['morph-path', 'tailwind.config.ts']]);
  assert.match(theme.refused[0]!.message, /finds by its name and obeys.*Move what it needs from there/);
  const { text, notes } = await save({ 'card.tsx': `import './card.css';\n${CARD}`, 'card.css': 'p { background: url(.art/dot.svg) }', '.art/dot.svg': '<svg/>' }, 'card.tsx');
  assert.deepEqual(notes.map((n) => [n.code, n.file]), [['morph-asset-left-out', 'card.css']]);
  assert.deepEqual(openMorph(text!).assets, []);
});

test('versions that say something about one machine are not in the file', async () => {
  const { text } = await save({
    'package.json': '{ "dependencies": { "clsx": "file:../../private/clsx", "@shop/colours": "workspace:*", "d3": "npm:d3@7" }, "devDependencies": { "zod": ">=3 <5" } }',
    'node_modules/clsx/package.json': '{ "name": "clsx", "version": "2.0.9" }',
    'node_modules/d3/package.json': '{ "name": "d3", "version": "7.1.0" }',
    'card.tsx': `import { clsx } from 'clsx';\nimport { rgb } from '@shop/colours';\nimport { z } from 'zod';\nimport type { Zoom } from 'd3/zoom';\nexport const Card = ({ zoom }: { zoom?: Zoom }) => <p className={clsx(String(rgb('red')), String(z), String(zoom))}>Hi</p>;\n`,
  });
  assert.deepEqual([...openMorph(text!).packages], [['@shop/colours', '*'], ['clsx', '2.0.9'], ['d3', '7.1.0'], ['zod', '>=3 <5']]);
  assert.ok(!text!.includes('private'));
});
