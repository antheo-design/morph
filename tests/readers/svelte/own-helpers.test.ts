import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest } from '../../../src/form/live/digest.js';
import { unitText } from '../../../src/form/text.js';
import { readSvelte } from '../../../src/readers/svelte/index.js';
import { MOTION_ACTION } from '../../../src/readers/svelte/motion-digests.js';
import { ownFile } from '../../../src/readers/svelte/own-helpers.js';
import { SVELTE_FIELD_SOURCES } from '../../../src/targets/svelte/fields.js';
import { layoutHelperSource } from '../../../src/targets/svelte/motion-layout.js';
import { motionHelperSource } from '../../../src/targets/svelte/motion.js';
import { unitsOf } from './beside.js';
import { BENCHMARKED, converted, unreadIn } from './samples.js';

/** Morph writes its files with what a conversion uses of them, so each has as many texts as there are choices. */
function* choices<T>(all: readonly T[]): Generator<Set<T>> {
  for (let i = 0; i < 1 << all.length; i++) yield new Set(all.filter((_, b) => (i >> b) & 1));
}

type Motion = Parameters<typeof motionHelperSource>[0] extends ReadonlySet<infer F> ? F : never;
type Layout = Parameters<typeof layoutHelperSource>[0] extends ReadonlySet<infer F> ? F : never;
const MOTION: readonly Motion[] = ['hover', 'tap', 'focus', 'inView', 'values', 'exit', 'skipInitial', 'enter', 'wait', 'svg'];
const LAYOUT: readonly Layout[] = ['layout', 'drag', 'whileDrag'];

test('every text of the motion action that Morph can write now is known, and no other is listed', () => {
  const made = new Set([...choices(MOTION)].map((parts) => digest(motionHelperSource(parts)).slice(0, 12)));
  assert.ok(!made.has(''));
  assert.deepEqual([...made].filter((d) => !MOTION_ACTION.has(d)), []);
  assert.deepEqual([...MOTION_ACTION].filter((d) => !made.has(d)), []);
});

test('every text of the layout and drag actions that Morph can write now is known', () => {
  for (const parts of choices(LAYOUT)) if (parts.size) assert.equal(ownFile(layoutHelperSource(parts)), 'motion-layout', [...parts].join(' '));
});

test('a file is known by all of its text, whatever it is called', () => {
  const code = motionHelperSource(new Set(MOTION));
  assert.equal(ownFile(code), 'motion-action');
  assert.equal(ownFile(code.replaceAll("'", '"').replaceAll('\n  ', '\n\t')), 'motion-action');
  assert.equal(ownFile(`${code}\nexport const more = 1;\n`), null);
});

test('the function that writes a style object as text is taken for the object', async () => {
  const source = await converted(BENCHMARKED.find((c) => c.id === 'skeleton')!);
  const units = unitsOf(source.files);
  assert.deepEqual(unreadIn(units), []);
  const [file, code] = Object.entries(source.files).find(([, x]) => x.includes('function toStyleString'))!;
  const unit = units.get(file)!;
  assert.ok(!unitText(unit).includes('toStyleString('));
  assert.ok(unit.trusted!.some((x) => x.code === 'svelte-own-function'));

  // with one word changed it is code like any other
  const changed = code.replace("join('; ')", "join(';  ')");
  assert.notEqual(changed, code);
  const other = readSvelte({ file, code: changed, files: new Map(Object.entries({ ...source.files, [file]: changed })) });
  assert.ok(unitText(other).includes('toStyleString('));
});

test("a project's own motion-action.ts is read as the code it is", () => {
  const files = new Map(Object.entries({ 'motion-action.ts': 'export function motionAction(node: Element) {\n  node.classList.add("on");\n}\n' }));
  const unit = readSvelte({ file: 'motion-action.ts', code: files.get('motion-action.ts')!, files });
  assert.deepEqual(unit.unread, []);
  assert.equal(unit.trusted, undefined);
  assert.equal(unit.module.length, 1);
});

test('the files for form fields are known by their text, and those of a project are read as the code they are', () => {
  for (const [file, code] of Object.entries(SVELTE_FIELD_SOURCES)) {
    const name = file.replace('.ts', '');
    assert.equal(ownFile(code), name);
    assert.equal(ownFile(code.replaceAll("'", '"').replaceAll('\n  ', '\n\t')), name);
    assert.equal(ownFile(`${code}\nexport const more = 1;\n`), null);
  }
  // what is put back has to be what the field shows
  const file = 'T.svelte';
  const shows = (put: string): boolean => {
    const code = `<script lang="ts">\nimport { controlled } from './controlled';\nlet { a, b }: { a: string; b: string } = $props();\n</script>\n<input value={a} {@attach controlled(() => ({ value: ${put} }))} />\n`;
    return unitText(readSvelte({ file, code, files: new Map(Object.entries({ [file]: code, 'controlled.ts': SVELTE_FIELD_SOURCES['controlled.ts'] })) })).includes('$controlled');
  };
  assert.deepEqual([shows('a'), shows('b')], [true, false]);
});
