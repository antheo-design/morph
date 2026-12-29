import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { runOpen } from '../../src/cli/morph-file.js';
import { formDifference } from '../../src/form/equal.js';
import { placesOf } from '../../src/form/places.js';
import { convertMorph, openMorph, saveMorph } from '../../src/morph-file/index.js';
import type { JsonObject } from '../../src/morph-file/json.js';
import { printMorph } from '../../src/morph-file/file.js';
import { readReactFile } from '../../src/readers/react/index.js';
import { MorphError } from '../../src/utils/errors.js';
import { tempProject } from '../helpers.js';
import { fileIn, PROJECT, refusedWith, resealed } from './helpers.js';

const project = tempProject(PROJECT);
after(() => project.remove());
const saved = await saveMorph(project.file('src/cards/card.tsx'));
const text = saved.text!;
const damaged = (message: RegExp) => refusedWith('morph-file-damaged', message);
const refuses = (change: (file: JsonObject) => void, message: RegExp): void => assert.throws(() => openMorph(resealed(text, change)), damaged(message));

test('a component is saved with everything it is made of', () => {
  assert.deepEqual(saved.refused, []);
  const file = openMorph(text);
  assert.equal(file.entry, 'src/cards/card.tsx');
  assert.deepEqual(file.units.map((u) => u.file), ['src/lib/use-count.ts', 'src/lib/types.ts', 'src/cards/card.tsx']);
  assert.deepEqual(file.others.map((o) => [o.path, o.kind, o.text]), [['src/cards/items.json', 'data', PROJECT['src/cards/items.json']], ['src/cards/card.css', 'style', PROJECT['src/cards/card.css']]]);
  assert.deepEqual(file.assets.map((a) => [a.path, Buffer.from(a.bytes).toString()]), [['src/cards/dot.svg', PROJECT['src/cards/dot.svg']]]);
  assert.deepEqual([...file.project.paths], [['@/*', 'src/*']], 'an alias nobody uses stays behind');
  assert.deepEqual(file.project.lib, ['es2023', 'dom']);
  assert.deepEqual([...file.packages], [['clsx', '2.x'], ['react', '^19.0.0']], 'and so does a package nobody imports');
});

test('the forms that come back are the ones that were read, places and comments included', () => {
  const file = openMorph(text);
  const files = new Map(file.units.map((u) => [u.file, PROJECT[u.file]!]));
  for (const unit of file.units) {
    const read = readReactFile({ file: unit.file, code: files.get(unit.file)!, files }).unit;
    assert.equal(formDifference(read, unit), null);
    const parts = [read, ...read.hooks, ...read.components].map((p) => placesOf(p, unit.file));
    assert.deepEqual([unit, ...unit.hooks, ...unit.components].map((p) => placesOf(p, unit.file)), parts);
  }
  assert.equal(printMorph(file), text, 'printing what was opened gives the same file');
});

test('the same project gives the same bytes, wherever it stands and however its lines end', async () => {
  const windows = tempProject(Object.fromEntries(Object.entries(PROJECT).map(([path, code]) => [path, path.endsWith('.svg') ? code : code.replaceAll('\n', '\r\n')])));
  try {
    assert.equal((await saveMorph(windows.file('src/cards/card.tsx'))).text, text);
  } finally {
    windows.remove();
  }
  assert.ok(!text.includes(project.dir) && !text.includes(JSON.stringify(project.dir).slice(1, -1)), 'nothing says where it was');
});

test('a changed or cut file is refused, wherever it was changed', () => {
  for (let i = 1; i < 40; i++) assert.throws(() => openMorph(text.slice(0, Math.floor((text.length * i) / 40))), damaged(/cut off or was changed/));
  // one letter or digit at a time, spread over the file: each is a part of a value, a key or a hash
  let changed = 0;
  for (let i = 7; i < text.length; i += 41) {
    if (!/[a-z0-9]/i.test(text[i]!)) continue;
    const other = text.slice(0, i) + (text[i] === 'a' ? 'b' : text[i] === '1' ? '2' : /\d/.test(text[i]!) ? '1' : 'a') + text.slice(i + 1);
    assert.throws(() => openMorph(other), MorphError, `a change at ${i} (${text.slice(i - 10, i + 10)}) went through`);
    changed++;
  }
  assert.ok(changed > 50);
  assert.throws(() => openMorph(text.replace('count * 2', 'count * 3')), damaged(/src\/cards\/card\.tsx was changed after it was saved/));
  assert.throws(() => openMorph(text.replace('"2.x"', '"3.x"')), damaged(/^This is not a sound \.morph file\. It was changed after it was saved/));
});

test('how the JSON is laid out does not count', () => {
  assert.equal(printMorph(openMorph(JSON.stringify(JSON.parse(text)))), text);
  assert.equal(printMorph(openMorph(`\uFEFF${text}`)), text);
});

test('a file that is no .morph file says so', () => {
  for (const other of ['', 'hello', '[]', 'null', '3', '{}', '{ "name": "shop" }']) assert.throws(() => openMorph(other), damaged(/./), other);
  assert.throws(() => openMorph('{ "name": "shop" }'), damaged(/does not say which version/));
});

test('a file from a newer Morph is refused by its version, whatever else is in it', () => {
  assert.throws(() => openMorph('{ "morph": 2, "layers": [], "hash": "md5" }'), refusedWith('morph-file-newer', /version 2 of the format, and this Morph reads up to version 1\. Update Morph/));
  for (const version of [0, -1, 1.5, '1', null, true]) assert.throws(() => openMorph(JSON.stringify({ morph: version })), damaged(/version/));
  assert.throws(() => openMorph('{ "morph": 1e999 }'), damaged(/version/));
});

test('a path that leaves the folder of the file is refused', () => {
  const paths = ['../card.tsx', 'src/../../card.tsx', '/etc/card.tsx', 'C:/card.tsx', 'C:card.tsx', 'src\\card.tsx', '//host/share/card.tsx', './card.tsx', 'src//card.tsx', '', 'nul.tsx', 'src/aux', 'card.tsx.', 'src /card.tsx', 'a\0.tsx', `${'a'.repeat(300)}.tsx`];
  for (const path of paths) {
    refuses((f) => void (fileIn(f, 'src/cards/card.tsx').path = path), /stay inside its own folder/);
    refuses((f) => void ((f.assets as JsonObject[])[0]!.path = path), /stay inside its own folder/);
  }
  refuses((f) => void (fileIn(f, 'src/lib/types.ts').path = 'SRC/cards/Card.tsx'), /holds .* twice/);
  refuses((f) => void ((f.assets as JsonObject[])[0]!.path = 'tsconfig.json'), /no part of a component/);
  refuses((f) => void ((f.assets as JsonObject[])[0]!.path = 'src/cards/card.css'), /holds .* twice/);
  refuses((f) => void ((f.assets as JsonObject[])[0]!.path = 'node_modules/react/index.js'), /no part of a component/);
  refuses((f) => void (f.entry = '../card.tsx'), /which it does not hold/);
  for (const to of ['../*', '/etc/*', 'C:/*', 'src/../../*']) refuses((f) => void ((f.project as JsonObject).paths = { '@/*': to }), /leads out of its folder/);
  refuses((f) => void ((f.project as JsonObject).lib = ['../../secret']), /no library of TypeScript/);
});

test('an asset is a font, an image or a style sheet, and no file is one a tool runs or obeys', () => {
  const asset = (path: string, message: RegExp): void => refuses((f) => void ((f.assets as JsonObject[])[0]!.path = path), message);
  for (const path of ['hooks/pre-commit', 'build.sh', 'src/run.mjs', 'Makefile', 'src/setup.exe', 'data.json', 'dot.svg.js']) asset(path, /said to be a font, an image or a style sheet/);
  for (const path of ['.git/hooks/pre-commit', '.vscode/tasks.json', '.husky/pre-commit', '.npmrc', 'src/.github/dot.svg', '.a.svg']) asset(path, /starts with a dot is for a tool/);
  // the names Windows gives to a folder beside its own, and signs nobody sees
  for (const path of ['GIT~1/hooks/dot.svg', '.g\u200Cit/dot.svg', 'src/\u202Egvs.dot.svg', 'a\u009Bb.svg']) asset(path, /stay inside its own folder/);

  const add = (part: JsonObject, message: RegExp): void => refuses((f) => void (f.files as JsonObject[]).unshift(part), message);
  const data = (path: string): JsonObject => ({ path, kind: 'data', text: ['{}'] });
  for (const path of ['package.json', 'src/package.json', 'PACKAGE.json', 'vercel.json', 'deno.json', 'tsconfig.build.json', 'nx.json', 'babel.config.json']) add(data(path), /a tool finds by its name and obeys/);
  for (const path of ['.vscode/tasks.json', '.devcontainer/devcontainer.json']) add(data(path), /for a tool/);
  for (const path of ['pre-commit', 'Makefile', 'run.sh', 'data.css']) add(data(path), /said to be JSON data/);
  add({ path: 'hooks/pre-commit', kind: 'style', text: ['#!/bin/sh'] }, /said to be a style sheet/);
  for (const path of ['vite.config.ts', 'src/postcss.config.mjs', 'jest.setup.js', 'gulpfile.js']) add({ path, kind: 'code', source: 'react', reads: 'snapshot' }, /a tool finds by its name and obeys/);
});

test('what a file says of where it comes from is held to what it can be', () => {
  for (const version of ['0.4.0\u001B]0;pwned\u0007\u001B[2J', '', 'latest', '1.2', '1.2.3 and run this']) refuses((f) => void (f.savedBy = version), /no version of Morph/);
  for (const [name, range] of [['react\u001B[2J', '^19.0.0'], ['react', '19\u009B2J'], ['react; rm -rf', '1.0.0'], ['react', 'https://example.com/react.tgz'], ['', '1.0.0']] as const) refuses((f) => void (f.packages = { [name]: range }), /no npm package with a version/);
  assert.equal(openMorph(resealed(text, (f) => void (f.savedBy = '0.5.0-next.3+build.7'))).savedBy, '0.5.0-next.3+build.7');
});

test('opening a file into a repository puts nothing where a tool would run it', async () => {
  const repo = tempProject({ '.git/HEAD': 'ref: refs/heads/main\n' });
  try {
    const hook = { path: '.git/hooks/pre-commit', bytes: Buffer.from('#!/bin/sh\necho RAN > hacked.txt\n').toString('base64') };
    writeFileSync(repo.file('card.morph'), resealed(text, (f) => void (f.assets as JsonObject[]).push(hook)));
    await assert.rejects(runOpen(repo.file('card.morph'), { out: repo.dir }), damaged(/card\.morph: .*pre-commit/));
    assert.deepEqual(readdirSync(repo.dir).sort(), ['.git', 'card.morph', 'tsconfig.json']);
    assert.deepEqual(readdirSync(repo.file('.git')), ['HEAD']);
    writeFileSync(repo.file('card.morph'), text);
    const { result } = await runOpen(repo.file('card.morph'), { out: repo.file('card') });
    assert.deepEqual(result.written, ['src/lib/use-count.ts', 'src/lib/types.ts', 'src/cards/card.tsx', 'src/cards/items.json', 'src/cards/card.css', 'src/cards/dot.svg', 'tsconfig.json']);
  } finally {
    repo.remove();
  }
});

test('a key that reaches into how objects work is refused, and a field nobody knows is too', () => {
  assert.throws(() => openMorph(text.replace('"entry"', '"__proto__": { "polluted": true }, "entry"')), damaged(/__proto__/));
  assert.throws(() => openMorph(text.replace('"reactTypes"', '"__proto__": {}, "reactTypes"')), damaged(/__proto__/));
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  refuses((f) => void (f.scripts = {}), /field "scripts"/);
  refuses((f) => void (fileIn(f, 'src/cards/card.tsx').run = 'now'), /field "run"/);
  refuses((f) => void Object.assign((fileIn(f, 'src/cards/card.tsx').components as JsonObject[])[0]!, { constructor: {} }), /field "constructor"/);
});

test('deep nesting and huge numbers are refused without reading on', () => {
  const deep = '['.repeat(200_000) + ']'.repeat(200_000);
  assert.throws(() => openMorph(text.replace('"entry":', `"deep": ${deep}, "entry":`)), damaged(/nested more than/));
  const card = (f: JsonObject): JsonObject => (fileIn(f, 'src/cards/card.tsx').components as JsonObject[])[0]!;
  refuses((f) => void (card(f).view = `{${'('.repeat(100_000)}1${')'.repeat(100_000)}}`), /card\.tsx/);
  refuses((f) => void (card(f).places = String(card(f).places).replace(/^\d+/, '9'.repeat(400))), /is not written line:column/);
  refuses((f) => void (((f.answers as JsonObject).types as Record<string, JsonObject[]>)['src/cards/card.tsx']![0]!.nth = 1e300), /no larger than a million/);
  refuses((f) => void ((f.answers as JsonObject).reactTypes = -1), /whole number/);
  assert.throws(() => openMorph(`${text}${' '.repeat(9 * 2 ** 20)}`), refusedWith('morph-file-too-large', /larger than 8 MB/));
});

test('a name that is no name is refused, and no code comes in by one', () => {
  const card = (f: JsonObject): JsonObject => (fileIn(f, 'src/cards/card.tsx').components as JsonObject[])[0]!;
  const hook = (f: JsonObject): JsonObject => (fileIn(f, 'src/lib/use-count.ts').hooks as JsonObject[])[0]!;
  const code = 'Card(){} globalThis.x=1; export function B';
  for (const name of [code, '../../evil', 'a b', 'x-y', 'await', '1st', '']) {
    refuses((f) => void (card(f).name = name), /components\[0\]\.name should be a name code can use/);
    refuses((f) => void (hook(f).name = name), /hooks\[0\]\.name should be a name code can use/);
    refuses((f) => void ((hook(f).steps as JsonObject[]).find((s) => s.name)!.name = name), /steps\[\d\]\.name should be a name code can use/);
    refuses((f) => void (card(f).rest = name), /\.rest should be a name code can use/);
    refuses((f) => void (card(f).names = { [name]: 'prop' }), /names.* should be a name code can use/);
  }
  refuses((f) => void (card(f).exportedAs = 'a b'), /exportedAs should be a name other files can import/);
  refuses((f) => void ((card(f).props as JsonObject[])[0]!.name = 'title} = x, {'), /props\[0\]\.name should be a name a prop can have/);
  refuses((f) => void (card(f).attributesOf = 'div><script'), /attributesOf should be a tag/);
});

test('parts that parse alone and make no code together are refused with a message', async () => {
  const total = (f: JsonObject): JsonObject => ((fileIn(f, 'src/cards/card.tsx').components as JsonObject[])[0]!.steps as JsonObject[]).find((s) => s.kind === 'derived')!;
  const file = openMorph(resealed(text, (f) => void (total(f).value = 'await count')));
  await assert.rejects(convertMorph(file, 'vue', { validate: false }), damaged(/The code of src\/cards\/card\.tsx does not fit together/));
});

test('what is not in the vocabulary of the form is refused with the place in the file', () => {
  const card = (f: JsonObject): JsonObject => (fileIn(f, 'src/cards/card.tsx').components as JsonObject[])[0]!;
  refuses((f) => void (card(f).view = '<b>plain</b>'), /components\[0\]\.view: .*stands in quotes/);
  refuses((f) => void ((card(f).steps as JsonObject[])[0]!.kind = 'shell'), /steps\[0\]\.kind should be one of cell, reducer/);
  refuses((f) => void ((card(f).props as JsonObject[])[0]!.fallback = 'a; b'), /props\[0\]\.fallback: /);
  refuses((f) => void (card(f).name = 3), /components\[0\]\.name should be a text/);
  refuses((f) => void (card(f).props = {}), /props should be a list/);
  refuses((f) => void ((f.answers as JsonObject).types = []), /answers\.types should be an object/);
  refuses((f) => void (fileIn(f, 'src/cards/card.tsx').imports = ['steal()']), /imports\[0\]/);
  refuses((f) => void ((f.assets as JsonObject[])[0]!.bytes = 'not base64!'), /not base64/);
  refuses((f) => void (f.files = []), /should hold 1 to 400 files/);
  refuses((f) => void (fileIn(f, 'src/cards/card.css').kind = 'code'), /its name says it is something else/);
});
