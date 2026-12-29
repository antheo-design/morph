import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { isInPixels } from '../../../src/form/live/style.js';
import { readVue } from '../../../src/readers/vue/index.js';
import { ownFile, ownFunction } from '../../../src/readers/vue/own-helpers.js';
import { VUE_FIELD_SOURCES } from '../../../src/targets/vue/fields.js';
import { PACKAGE } from '../side-by-side.js';
import { BENCHMARKED, converted } from './samples.js';

/** The functions Morph writes into a Vue file, as they stand in the texts of its Vue target. */
function writtenByMorph(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const from = (text: string): void => {
    if (!/\bfunction \w+\(/.test(text)) return;
    let body: t.Statement[];
    try {
      body = parse(text, { sourceType: 'module', plugins: ['typescript'] }).program.body;
    } catch {
      return; // a piece of a text that is put together from several
    }
    for (const s of body) if (t.isFunctionDeclaration(s) && s.id) out.set(s.id.name, (out.get(s.id.name) ?? new Set()).add(text.slice(s.start!, s.end!)));
  };
  /** What a text can be: a template with one name in it stands for one text with each name Vue's Slot can go by. */
  const texts = (n: t.Node | null): string[] => (t.isStringLiteral(n) ? [n.value] : t.isTemplateLiteral(n) ? ['Slot', 'VueSlot'].map((name) => n.quasis.map((q, i) => (q.value.cooked ?? '') + (n.expressions[i] ? name : '')).join('')) : []);
  for (const file of ['emit.ts', 'module-builders.ts', join('radix', 'index.ts')]) {
    const ast = parse(readFileSync(join(PACKAGE, 'src', 'targets', 'vue', file), 'utf8'), { sourceType: 'module', plugins: ['typescript'] });
    t.traverseFast(ast, (n) => {
      texts(n).forEach(from);
      // a text written as a list of its lines
      if (t.isArrayExpression(n) && n.elements.length && n.elements.every((e) => texts(e).length)) for (const i of [0, 1]) from(n.elements.map((e) => texts(e)[i] ?? texts(e)[0]).join('\n'));
    });
  }
  return out;
}

const KNOWN = ['toPx', 'toStyle', 'selectDefault', 'domProps', 'slotText', 'markupNodes', 'markupChild', 'focusOnPress'] as const;
const written = writtenByMorph();

for (const name of KNOWN) {
  test(`${name} is known by its text as Morph writes it now`, () => {
    const all = [...(written.get(name) ?? [])];
    assert.ok(all.length > 0, `the Vue target has no function ${name} any more`);
    for (const text of all) assert.equal(ownFunction(text), name, text);
  });

  test(`${name} with one word changed is code like any other`, () => {
    for (const text of written.get(name)!) assert.equal(ownFunction(text.replace(/\)(?:: \w[^{]*)? \{\n/, (start) => `${start}  void 0;\n`)), null);
  });
}

test('how the text is laid out does not matter', () => {
  for (const text of written.get('toPx')!) {
    const formatted = text.replaceAll("'", '"').replaceAll(';\n', '\n').replaceAll('\n  ', '\n\t\t');
    assert.notEqual(formatted, text);
    assert.equal(ownFunction(formatted), 'toPx');
  }
});

test('a file is known by all of its text, whatever it is called', async () => {
  const source = await converted(BENCHMARKED.find((c) => c.id === 'expandable-card')!);
  const [path, code] = Object.entries(source.files).find(([, x]) => ownFile(x) === 'motion-layout') ?? [];
  assert.ok(path && code, 'the expandable card no longer comes with the file that runs its layout');
  assert.equal(ownFile(`${code}\nexport const more = 1;\n`), null);
});

test('what the layout animation is told once more has to be what the style says', async () => {
  const { files, main: file } = await converted(BENCHMARKED.find((c) => c.id === 'expandable-card')!);
  const read = (from: string, to: string): string[] => {
    const code = files[file]!.replace(from, to);
    assert.ok(!from || code !== files[file], `the expandable card no longer has ${from}`);
    return readVue({ file, code, files: new Map(Object.entries({ ...files, [file]: code })) }).unread.map((u) => u.code);
  };
  assert.deepEqual(read('', ''), []);
  assert.deepEqual(read('borderRadius: 16,', 'borderRadius: 17,'), ['vue-motion-corrected']);
  assert.deepEqual(read("borderRadius: '16px'", "borderRadius: '1rem'"), ['vue-motion-corrected']);
  assert.deepEqual(read('borderRadius: 16,', 'boxShadow: 16,'), ['vue-motion-corrected']);
  // told nothing, it pulls the corners that React keeps round
  assert.deepEqual(read('borderRadius: 16,', ''), ['vue-motion-corrected']);
});

test("a project's own toPx is read as the function it is", () => {
  const code = `<script setup lang="ts">
defineProps<{ w: number }>()
function toPx(value: number) { return value + 'em' }
</script>
<template><p :style="{ width: toPx(w) }" /></template>`;
  const unit = readVue({ file: 'A.vue', code, files: new Map() });
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(unit.trusted ?? [], []);
  assert.deepEqual(unit.components[0]!.steps.map((s) => ('name' in s ? s.name : s.kind)), ['toPx']);
});

test("a number given to Morph's toPx is marked as pixels, and one given to a project's own is not", () => {
  const width = (body: string): t.Expression => {
    const code = `<script setup lang="ts">
defineProps<{ w: number }>()
${body}
</script>
<template><p :style="{ width: toPx(w) }" /></template>`;
    const { view } = readVue({ file: 'A.vue', code, files: new Map() }).components[0]!;
    const style = view.kind === 'element' ? view.attrs.find((a) => a.name === 'style') : null;
    assert.ok(style && style.value !== true && t.isObjectExpression(style.value));
    return (style.value.properties[0] as t.ObjectProperty).value as t.Expression;
  };
  const morphs = [...writtenByMorph().get('toPx')!].at(-1)!;
  assert.ok(t.isIdentifier(width(morphs)) && isInPixels(width(morphs)));
  const own = width("function toPx(value: number) { return value + 'em' }");
  assert.ok(t.isCallExpression(own) && !isInPixels(own));
});

test('the files for form fields are known by their text, and those of a project are read as the code they are', () => {
  for (const [file, code] of Object.entries(VUE_FIELD_SOURCES)) {
    const name = file.replace('.ts', '');
    assert.equal(ownFile(code), name);
    assert.equal(ownFile(code.replaceAll("'", '"').replaceAll('\n  ', '\n\t')), name);
    assert.equal(ownFile(`${code}\nexport const more = 1;\n`), null);
  }
  const file = 'T.vue';
  const code = "<script setup lang=\"ts\">\nimport { vControlled } from './controlled';\ndefineProps<{ a: string }>();\n</script>\n<template><input v-controlled :value=\"a\" /></template>\n";
  const read = (helper: string): string[] => readVue({ file, code, files: new Map(Object.entries({ [file]: code, 'controlled.ts': helper })) }).unread.map((u) => u.code);
  assert.deepEqual(read(VUE_FIELD_SOURCES['controlled.ts']), []);
  assert.deepEqual(read('export const vControlled = {};\n'), ['vue-custom-directive']);
});
