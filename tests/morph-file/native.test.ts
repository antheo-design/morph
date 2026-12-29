import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { compileMorph, convertMorph, openMorph, saveMorph } from '../../src/morph-file/index.js';
import type { Json, JsonObject } from '../../src/morph-file/json.js';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';
import { resealed } from './helpers.js';

// the React Native writer that reads style sheets and classes, chosen as everywhere
const chosen = process.env.MORPH_NATIVE;
before(() => void (process.env.MORPH_NATIVE = 'next'));
after(() => void (chosen === undefined ? delete process.env.MORPH_NATIVE : (process.env.MORPH_NATIVE = chosen)));

const QUICK = { validate: false, typecheck: false };
const FILES = {
  'package.json': '{ "dependencies": { "react": "19.0.0", "tailwindcss": "4.0.0" } }',
  'globals.css': '@import "tailwindcss";\n@theme {\n  --color-shop: #123456;\n}\n',
  'card.css': '@reference "./globals.css";\n.note {\n  @apply bg-shop;\n  margin-top: 7px;\n}\n',
  'card.tsx': "import './card.css';\nexport function Card({ name }: { name: string }) {\n  return (\n    <div className=\"p-[13px] note\">\n      <p className=\"text-shop\">{name}</p>\n    </div>\n  );\n}\n",
};

async function saved(): Promise<{ text: string; source: string }> {
  const project = tempProject(FILES);
  try {
    const { text, refused } = await saveMorph(project.file('card.tsx'));
    assert.deepEqual(refused, []);
    const { targets } = await compileFile(project.file('card.tsx'), { ...QUICK, targets: ['react-native'] });
    return { text: text!, source: targets[0]!.files.map((f) => f.contents).join('\n') };
  } finally {
    project.remove();
  }
}

test('the style rules of the classes are in the file, with the theme of the project, and the conversion uses them', async () => {
  const { text, source } = await saved();
  const { tailwind, compiledSheets } = openMorph(text).answers;
  assert.equal(tailwind?.uses, 'yes');
  assert.match(tailwind!.rules[0]!.css, /13px/);
  assert.match(tailwind!.rules[0]!.css, /#123456/i);
  assert.match(compiledSheets.get('card.css')!, /margin-top: 7px/);
  assert.doesNotMatch(compiledSheets.get('card.css')!, /@apply/);
  const opened = await convertMorph(openMorph(text), 'react-native', QUICK);
  const output = opened.files.map((f) => f.contents).join('\n');
  for (const value of [/13/, /#123456/i, /marginTop: 7/]) {
    assert.match(source, value, 'beside the project');
    assert.match(output, value, 'from the file');
  }
  assert.deepEqual(opened.diagnostics.filter((d) => d.code === 'morph-file-answers'), []);
});

test('rules made for other classes are not passed off as these', async () => {
  const { text } = await saved();
  const other = resealed(text, (f) => void ((((f.answers as JsonObject).tailwind as JsonObject).rules as JsonObject[])[0]!.classes = '0'.repeat(16)));
  const { diagnostics, status } = await convertMorph(openMorph(other), 'react-native', QUICK);
  assert.match(diagnostics.find((d) => d.code === 'morph-file-answers')!.message, /the style rules of its classes/);
  assert.notEqual(status, 'clean');
});

test('the Tailwind config of a project is run, and one inside a file is not', async () => {
  const ran = (): unknown => (globalThis as Record<string, unknown>).morphConfigRan;
  const config = "globalThis.morphConfigRan = (globalThis.morphConfigRan ?? 0) + 1;\nexport default { content: [] };\n";
  const project = tempProject({ ...FILES, 'globals.css': `${FILES['globals.css']}@config "./theme.mjs";\n`, 'theme.mjs': config });
  let text: string;
  try {
    text = (await saveMorph(project.file('card.tsx'))).text!;
  } finally {
    project.remove();
  }
  const before = ran();
  assert.ok(before, 'this is what a config that is run looks like');
  const holding = (path: string, drop: boolean): string =>
    resealed(text, (f) => {
      (f.files as Json[]).unshift({ path, kind: 'code', source: 'react', reads: 'snapshot', module: config.trim().split('\n'), places: '1:0-1:1 2:0-2:1' });
      if (drop) delete (f.answers as JsonObject).tailwind;
    });
  for (const drop of [false, true]) {
    const { targets } = await compileMorph(openMorph(holding('theme.mjs', drop)), QUICK);
    assert.equal(targets.length, 4);
  }
  // under the name Tailwind itself looks for, no file has one
  assert.throws(() => openMorph(holding('tailwind.config.mjs', false)), /a tool finds by its name and obeys/);
  assert.equal(ran(), before);
});
