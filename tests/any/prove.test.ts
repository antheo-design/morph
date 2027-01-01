import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { convertAny, proveConversion, proveFiles, type Compared } from '../../src/any/index.js';
import { convertedLines, runProve } from '../../src/cli/proof.js';
import { compile } from '../../src/index.js';
import type { Rule } from '../../src/learns/rule.js';
import { tempProject } from '../helpers.js';
import { WRAPPED, WRONG } from '../learns/rules.js';

const COUNTER = `import { useState } from 'react';
import { step } from './step';
export function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0);
  return (
    <button type="button" aria-label={label} onClick={() => setCount(count + step)}>
      {count}
    </button>
  );
}
`;
// written by hand, not by Morph
const BY_HAND = `<script setup lang="ts">
import { ref } from 'vue';
import { step } from './step';
defineProps<{ label: string }>();
const count = ref(0);
function more() {
  count.value += step;
}
</script>

<template>
  <button type="button" :aria-label="label" @click="more">{{ count }}</button>
</template>
`;
const STEP = 'export const step = 2;\n';

const project = tempProject({
  'package.json': '{ "name": "counters" }',
  'react/Counter.tsx': COUNTER,
  'react/step.ts': STEP,
  'vue/Counter.vue': BY_HAND,
  'vue/step.ts': STEP,
  'vue/Badge.vue': `<script setup lang="ts">
import { ref } from 'vue';
defineProps<{ text: string }>();
const on = ref(false);
</script>

<template>
  <button type="button" class="badge" @click="on = !on">{{ text }}<i v-if="on">on</i></button>
</template>
`,
  'back/step.ts': STEP,
  'wrong/Counter.vue': BY_HAND.replace('count.value += step', 'count.value = step'),
  'wrong/step.ts': STEP,
  'lost/Counter.vue': BY_HAND.replace("import { step } from './step';", "import { step } from './gone';"),
  'phone/Counter.tsx': `import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { step } from './step';
export function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => setCount(count + step)}>
      <Text>{count}</Text>
    </Pressable>
  );
}
`,
  'phone/step.ts': STEP,
});
after(() => project.remove());
const { file } = project;

describe('prove', () => {
  it('proves the way from Vue to React, where the class and the listeners of a parent have to be written down', async () => {
    const { targets } = await convertAny(file('vue/Badge.vue'), { root: project.dir, targets: ['react'] });
    const [react] = targets;
    assert.equal(react!.status, 'clean', JSON.stringify(react!.diagnostics));
    const code = react!.files.find((f) => f.path.endsWith('.tsx'))!.contents;
    assert.match(code, /className=\{\['badge', className\]\.filter\(Boolean\)\.join\(' '\)\}/);
    assert.equal(react!.proof?.verdict, 'proved', JSON.stringify(react!.proof?.components.flatMap((c) => c.parts.filter((p) => p.verdict !== 'proved')), null, 1));
    writeFileSync(file('back/Badge.tsx'), code);
    assert.equal((await runProve(file('vue/Badge.vue'), [file('back/Badge.tsx')])).result.verdict, 'proved');
    // and the proof is about exactly that: without the handler of the parent it is another component
    writeFileSync(file('back/Badge.tsx'), code.replace(/onClick\?\.\(\w+\);?/, ''));
    assert.notEqual((await runProve(file('vue/Badge.vue'), [file('back/Badge.tsx')])).result.verdict, 'proved');
  });

  it('proves files that were written by hand, with the files they import', async () => {
    const { result, lines } = await runProve(file('react/Counter.tsx'), [file('vue/Counter.vue')]);
    assert.equal(result.verdict, 'proved', lines.join('\n'));
    assert.equal(lines[0], 'react/Counter.tsx (React) and vue/Counter.vue (Vue): the same');
    assert.match(lines[1]!, /^ {2}(\d+) of \1 parts proved the same as the React file$/);
  });

  it('names what is not the same, with its place on both sides', async () => {
    const { result, lines } = await runProve(file('react/Counter.tsx'), [file('wrong/Counter.vue')]);
    assert.equal(result.verdict, 'differs');
    const text = lines.join('\n');
    assert.match(text, /NOT the same/);
    assert.match(text, /Counter: not the same: /);
    assert.match(text, /React react\/Counter\.tsx:6, Vue wrong\/Counter\.vue:\d+/);
  });

  it('calls nothing proved while a file is missing', async () => {
    const { verdict, diagnostics } = await proveFiles(file('react/Counter.tsx'), [file('lost/Counter.vue')]);
    assert.notEqual(verdict, 'proved');
    assert.deepEqual(diagnostics.map((d) => [d.code, d.severity, d.file]), [['unresolved-import', 'error', 'lost/Counter.vue']]);
  });

  it('knows React Native by what it imports, and says what it does not compare', async () => {
    const { result, lines } = await runProve(file('react/Counter.tsx'), [file('phone/Counter.tsx')]);
    assert.equal(result.output.framework, 'react-native');
    assert.equal(result.verdict, 'proved', lines.join('\n'));
    assert.match(lines.join('\n'), /What this says nothing about:\n(?: {4}.*\n)* {4}How it looks/);
  });

  it('goes the other way round: a React file against the Vue file it stands for', async () => {
    const { result, lines } = await runProve(file('vue/Counter.vue'), [file('react/Counter.tsx')]);
    assert.equal(result.verdict, 'proved', lines.join('\n'));
    assert.match(lines[1]!, /as the Vue file$/);
  });

  it('refuses one framework against itself, and two at once', async () => {
    await assert.rejects(proveFiles(file('react/Counter.tsx'), [file('react/Counter.tsx')]), /written in the same framework/);
    await assert.rejects(proveFiles(file('react/Counter.tsx'), [file('vue/Counter.vue'), file('phone/Counter.tsx')]), /Compare one framework at a time/);
  });

  it('compares each result of a conversion, and none that was refused', async () => {
    const { targets } = await compile(file('react/Counter.tsx'), { targets: ['vue', 'svelte'], validate: false, typecheck: false });
    const [vue, svelte, refused] = await proveConversion(file('react/Counter.tsx'), [...targets, { ...targets[0]!, status: 'unsupported' }]);
    assert.equal(vue!.verdict, 'proved');
    assert.equal(svelte!.verdict, 'proved');
    assert.equal(refused, null);
  });
});

describe('a result a learned rule had a part in', () => {
  const PICKER = `export function Picker({ row, many }: { row: string; many: boolean }) {
  let shown = <b>{row}</b>;
  if (many) shown = <a href="#all">{shown}</a>;
  return <p>{shown}</p>;
}
`;
  const provedWith = async (rule: Rule): Promise<Compared> => {
    const files = tempProject({ 'Picker.tsx': PICKER });
    try {
      // nobody judges the rule here: the comparison has to see for itself what it did
      const { targets } = await compile(files.file('Picker.tsx'), { targets: ['vue'], validate: false, typecheck: false, rules: [rule] });
      assert.deepEqual(targets[0]!.diagnostics.map((d) => [d.code, d.line]), [['rule', 2]]);
      return (await proveConversion(files.file('Picker.tsx'), targets, { rules: [rule] }))[0]!;
    } finally {
      files.remove();
    }
  };

  it('is compared with the file as it was written, and names the rule where they differ', async () => {
    const proof = await provedWith(WRONG.find((w) => w.rule.name === 'wrapped-other-way')!.rule);
    assert.equal(proof.verdict, 'differs');
    const wrong = proof.components.flatMap((c) => c.parts).filter((p) => p.verdict !== 'proved');
    assert.ok(wrong.length > 0);
    for (const p of wrong) assert.deepEqual([p.verdict, p.rule, p.original?.file], ['differs', 'wrapped-other-way', 'Picker.tsx']);
    assert.match(convertedLines(proof, ['react', 'vue']).join('\n'), /not the same: [^]*\n {2}The learned rule wrapped-other-way was used here\.\n/);
  });

  it('and is proved like any other when the rule is right', async () => {
    const proof = await provedWith(WRAPPED);
    assert.equal(proof.verdict, 'proved', convertedLines(proof, ['react', 'vue']).join('\n'));
  });

  it('says what could not be decided there, which is no part the rule can be trusted with', () => {
    const at = { file: 'Picker.tsx', line: 3, column: 8, endLine: 3, endColumn: 12 };
    const part = { id: 'a', about: 'view' as const, by: [], reason: 'It cannot tell.', original: at, output: at, verdict: 'open' as const };
    const proof: Compared = { verdict: 'open', components: [{ component: 'Picker', verdict: 'open', outside: [], parts: [{ ...part, what: 'the rows are the same', rule: 'rows' }, { ...part, what: 'another thing' }] }] };
    assert.deepEqual(convertedLines(proof, ['react', 'vue']), ['Picker: not decided: the rows are the same', '  It cannot tell.', '  The learned rule rows was used here.', '  React Picker.tsx:3, Vue Picker.tsx:3']);
  });
});

const CLI = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'src', 'cli.js');
function run(...args: string[]): { status: number | null; out: string; error: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 120_000 });
  return { status, out: stdout, error: stderr };
}

describe('the commands', () => {
  it('convert says what is proved beside the status, and --no-proof leaves it out', () => {
    const args = ['convert', file('react/Counter.tsx'), '--target', 'vue', '--no-typecheck'];
    const { status, out } = run(...args);
    assert.equal(status, 0, out);
    assert.match(out, /^ {2}vue: clean, .*, (\d+) of \1 parts proved the same as the React file$/m);
    const without = run(...args, '--no-proof', '--json');
    assert.equal((JSON.parse(without.out) as { targets: { proof: unknown }[] }).targets[0]!.proof, null);
    assert.match(run('batch', project.dir, '--no-proof').error, /--no-proof applies to convert, not batch/);
  });

  it('prove ends with 0 when every part is proved and with 3 when not', () => {
    assert.equal(run('prove', file('react/Counter.tsx'), file('vue/Counter.vue')).status, 0);
    assert.equal(run('prove', file('react/Counter.tsx'), file('wrong/Counter.vue'), '--target', 'vue').status, 3);
    assert.match(run('prove', file('vue/Counter.vue')).error, /Name the files to compare with/);
  });

  it('prove takes a React file by itself, and a folder with the converted files', () => {
    const alone = run('prove', file('react/Counter.tsx'), '--target', 'vue,svelte');
    assert.equal(alone.status, 0, alone.error);
    assert.deepEqual(alone.out.match(/^PROVED: .*$/gm)?.map((l) => /its (\w+) files/.exec(l)![1]), ['Vue', 'Svelte']);
    assert.equal(run('prove', file('react/Counter.tsx'), file('vue'), '--target', 'vue').status, 0);
    const wrong = run('prove', file('react/Counter.tsx'), file('wrong'), '--target', 'vue');
    assert.equal(wrong.status, 3);
    assert.match(wrong.out, /^DIFFERS: /m);
  });

  it('save, open and convert a .morph file', () => {
    const saved = run('save', file('react/Counter.tsx'), '--out', project.dir);
    assert.equal(saved.status, 0, saved.error);
    const morph = file('Counter.morph');
    assert.match(saved.out, /2 files, \d+ KB, opened again and found equal/);

    const opened = run('open', morph, '--out', file('again'));
    assert.match(opened.out, /react\/Counter\.tsx: <Counter>/);
    assert.match(opened.out, /written as React to /);
    assert.match(readFileSync(file('again/react/Counter.tsx'), 'utf8'), /useState\(0\)/);

    // a folder that has something else under one of the names is left as it is
    writeFileSync(file('again/tsconfig.json'), '{}');
    const refused = run('open', morph, '--out', file('again'));
    assert.equal(refused.status, 1);
    assert.match(refused.error, /Nothing was written: tsconfig\.json is in .* already/);
    assert.equal(readFileSync(file('again/tsconfig.json'), 'utf8'), '{}');
    assert.equal(run('open', morph, '--out', file('again'), '--overwrite').status, 0);
    assert.notEqual(readFileSync(file('again/tsconfig.json'), 'utf8'), '{}');

    const converted = run('convert', morph, '--target', 'vue', '--no-typecheck', '--out', file('out'));
    assert.equal(converted.status, 0, converted.error);
    assert.match(converted.out, /^ {2}vue: clean, .*, (\d+) of \1 parts proved the same as the React file$/m);
    assert.ok(existsSync(file('out/vue/react/Counter.vue')));
    assert.match(run('convert', morph, '--bridge').error, /--bridge needs the project a component is in/);
  });

  it('says which file is damaged', () => {
    writeFileSync(file('Broken.morph'), '{ "morph": 1');
    const { status, error } = run('open', file('Broken.morph'));
    assert.equal(status, 1);
    assert.match(error, /Broken\.morph: /);
  });

  it('shows what would steer the terminal, and does not send it there', () => {
    writeFileSync(file('Evil.morph'), JSON.stringify({ morph: 1, '\u001B]0;pwned\u0007\u009B2J\u202E': 1 }));
    for (const args of [['open'], ['open', '--json']]) {
      const { status, error } = run(args[0]!, file('Evil.morph'), ...args.slice(1));
      assert.equal(status, 1);
      assert.match(error, /pwned/);
      assert.ok(!/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202E]/.test(error.trimEnd()), JSON.stringify(error));
    }
  });
});
