import assert from 'node:assert/strict';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { after, test } from 'node:test';
import { compileMorph, convertMorph, openMorph, reactOf, saveMorph } from '../../src/morph-file/index.js';
import type { JsonObject } from '../../src/morph-file/json.js';
import { printMorph } from '../../src/morph-file/file.js';
import { compileFile } from '../../src/pipeline.js';
import { TARGETS, type TargetResult } from '../../src/types.js';
import { morphTempDirs, tempProject } from '../helpers.js';
import { fileIn, PROJECT, resealed } from './helpers.js';

const QUICK = { validate: false, typecheck: false };
const project = tempProject(PROJECT);
const entry = project.file('src/cards/card.tsx');
const text = (await saveMorph(entry)).text!;
const direct = (await compileFile(entry, QUICK)).targets;
// from here on there is no project: its folder has another name, and then none
const away = `${project.dir}-away`;
renameSync(project.dir, away);
after(() => rmSync(away, { recursive: true, force: true }));

const contents = (r: TargetResult): [string, string][] => r.files.map((f) => [f.path, f.contents]);

test('a file converts to every web target as its source did, with the project gone', async () => {
  assert.ok(!existsSync(entry));
  const file = openMorph(text);
  for (const target of TARGETS.filter((t) => t !== 'react-native')) {
    const source = direct.find((r) => r.target === target)!;
    const opened = await convertMorph(file, target, QUICK);
    assert.deepEqual(contents(opened), contents(source), target);
    assert.equal(opened.status, source.status, target);
    assert.ok(contents(opened).length > 2, `${target} gave ${contents(opened).length} files`);
  }
});

test('React Native gets the same component with the same things said about it', async () => {
  const source = direct.find((r) => r.target === 'react-native')!;
  const opened = await convertMorph(openMorph(text), 'react-native', QUICK);
  assert.deepEqual(opened.files.map((f) => f.path), source.files.map((f) => f.path));
  const said = (r: TargetResult): string[] => r.diagnostics.map((d) => `${d.code} ${d.severity} ${d.file}:${d.line ?? ''}`).sort();
  assert.ok(said(source).some((s) => /^native-style warning src\/cards\/card\.tsx:\d+$/.test(s)), String(said(source)));
  assert.deepEqual(said(opened), said(source));
});

test('converting leaves the opened file as it was, and nothing on the disk', async () => {
  const file = openMorph(text);
  const before = morphTempDirs().length;
  await compileMorph(file, { ...QUICK, targets: ['vue'] });
  await compileMorph(file, { ...QUICK, targets: ['vue', 'angular'] });
  assert.equal(printMorph(file), text);
  assert.ok(morphTempDirs().length <= before);
});

test('the React in a file is ordinary code that saves as the same file', async () => {
  const { react, refused } = await reactOf(openMorph(text));
  assert.deepEqual(refused, []);
  const again = tempProject({ ...PROJECT, ...Object.fromEntries(react) });
  try {
    const second = await saveMorph(again.file('src/cards/card.tsx'));
    assert.deepEqual(second.refused, []);
    // the places are those of the written code; everything else is what was saved first
    const bare = (morph: string): unknown => JSON.parse(morph, (key, value: unknown) => (key === 'places' || key === 'hash' ? undefined : value));
    assert.deepEqual(bare(second.text!), bare(text));
  } finally {
    again.remove();
  }
});

test('the types a project knows are in the file, and one that is missing is said', async () => {
  const types = (f: JsonObject): Record<string, JsonObject[]> => (f.answers as JsonObject).types as Record<string, JsonObject[]>;
  const all = types(JSON.parse(text) as JsonObject)['src/cards/card.tsx']!;
  const about = (of: string, ask: string): JsonObject | undefined => all.find((a) => a.of === of && a.ask === ask);
  // `total && <em/>` shows a 0 in React; only the types say that total is a number
  assert.equal(about('total', 'number')?.is, 'number');
  const without = openMorph(resealed(text, (f) => void (types(f)['src/cards/card.tsx'] = all.filter((a) => a.ask !== 'number'))));
  const weaker = await convertMorph(without, 'vue', QUICK);
  const [note] = weaker.diagnostics.filter((d) => d.code === 'morph-file-answers');
  assert.match(note!.message, /number of total in Card, src\/cards\/card\.tsx.*Save it again from the source/);
  assert.notEqual(weaker.status, 'clean');
  assert.notDeepEqual(contents(weaker), contents(await convertMorph(openMorph(text), 'vue', QUICK)), 'the answer is what the output goes by');
});

test('the answer in the file is what a conversion goes by, and nothing else is asked', async () => {
  const changed = openMorph(resealed(text, (f) => {
    const list = ((f.answers as JsonObject).types as Record<string, JsonObject[]>)['src/cards/card.tsx']!;
    for (const a of list) if (a.ask === 'number') a.is = 'never';
  }));
  const vue = (r: TargetResult): string => r.files.find((f) => f.path.endsWith('Card.vue'))!.contents;
  assert.notEqual(vue(await convertMorph(changed, 'vue', QUICK)), vue(await convertMorph(openMorph(text), 'vue', QUICK)));
});

test('a sheet that other files of the project use too stays a file of its own', async () => {
  const shared = tempProject({ ...PROJECT, 'src/cards/other.tsx': "import './card.css';\nexport const Other = () => <i className=\"card\" />;\n" });
  try {
    const saved = await saveMorph(shared.file('src/cards/card.tsx'));
    const paths = async (morph: string): Promise<string[]> => (await convertMorph(openMorph(morph), 'vue', QUICK)).files.map((f) => f.path);
    assert.ok((await paths(saved.text!)).includes('src/cards/card.css'));
    assert.ok(!(await paths(text)).includes('src/cards/card.css'), 'alone, it moves into the component');
  } finally {
    shared.remove();
  }
});

test('code in a file is never run', async () => {
  const flag = 'morphFileRan';
  const file = openMorph(resealed(text, (f) => {
    const card = fileIn(f, 'src/cards/card.tsx');
    card.module = [`globalThis.${flag} = true;`, `(() => { globalThis.${flag} = true; })();`];
    card.places = `${String(card.places)} 1:0-1:1 1:0-1:1`;
  }));
  await compileMorph(file, QUICK);
  assert.equal((globalThis as Record<string, unknown>)[flag], undefined);
});
