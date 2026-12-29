import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type FileProof, proofLines, type ProofTarget, proveFile, type ProveFileOptions } from '../../src/proof/index.js';

const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A folder with these files. */
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'morph-proof-'));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const COUNTER = `import { useState } from 'react';
import { near } from './near';

export function Counter({ start = 0, onCount }: { start?: number; onCount?: (n: number) => void }) {
  const [count, setCount] = useState(start);
  return (
    <button
      type="button"
      onClick={() => {
        const next = near(count + 1);
        setCount(next);
        onCount?.(next);
      }}
    >
      {count}
    </button>
  );
}
`;
const NEAR = 'export function near(n: number) {\n  return Math.min(9, n);\n}\n';
const REACT = { 'package.json': '{}', 'ui/counter.tsx': COUNTER, 'ui/near.ts': NEAR };
const SVELTE = `<script lang="ts">
import { near } from './near';
let { start = 0, onCount }: { start?: number; onCount?: (n: number) => void } = $props();
let count = $state(start);
</script>

<button
  type="button"
  onclick={() => {
    const next = near(count + 1);
    count = next;
    onCount?.(next);
  }}>{count}</button>
`;
const OUTPUT = { 'ui/Counter.svelte': SVELTE, 'ui/near.ts': NEAR };

const proven = (output: Record<string, string>, options: ProveFileOptions = {}, react: Record<string, string> = REACT, target: ProofTarget = 'svelte'): Promise<FileProof> => proveFile(join(folder(react), 'ui/counter.tsx'), target, { output: folder(output), ...options });

for (const target of ['vue', 'svelte', 'angular'] as const) {
  test(`proveFile: a file is converted to ${target} in memory and proved`, async () => {
    const p = await proveFile(join(folder(REACT), 'ui/counter.tsx'), target);
    assert.equal(p.verdict, 'proved', proofLines(p).join('\n'));
    assert.equal(p.file, 'ui/counter.tsx');
    assert.equal(p.conversion, 'clean');
    assert.deepEqual(p.reports.map((r) => [r.component, r.target]), [['Counter', target]]);
    assert.match(proofLines(p)[0]!, /^PROVED: ui\/counter\.tsx/);
  });
}

test('proveFile: files somebody wrote by hand are taken from a folder', async () => {
  const p = await proven(OUTPUT);
  assert.equal(p.verdict, 'proved', proofLines(p).join('\n'));
  assert.equal(p.conversion, null);
});

test('proveFile: the folder of the target inside the one that is given, as convert writes it', async () => {
  const p = await proven({ ...Object.fromEntries(Object.entries(OUTPUT).map(([f, x]) => [`svelte/${f}`, x])), 'vue/ui/Counter.svelte': SVELTE.replace('count + 1', 'count + 2') });
  assert.equal(p.verdict, 'proved', proofLines(p).join('\n'));
});

test('proveFile: a difference is told with its place in both files, after the verdict', async () => {
  const p = await proven({ ...OUTPUT, 'ui/Counter.svelte': SVELTE.replace('onCount?.(next)', 'onCount?.(count + 1)') });
  assert.equal(p.verdict, 'differs');
  const lines = proofLines(p);
  assert.match(lines[0]!, /^DIFFERS: ui\/counter\.tsx/);
  const at = lines.indexOf('Not the same:');
  assert.ok(at > 0, lines.join('\n'));
  assert.match(lines.slice(at).join('\n'), /React {3}ui\/counter\.tsx:\d+\n {4}Svelte {2}ui\/Counter\.svelte:\d+/);
  assert.ok(!lines.includes('Not decided:'));
});

test('proveFile: a helper that does something else is a difference too', async () => {
  const p = await proven({ ...OUTPUT, 'ui/near.ts': NEAR.replace('9', '8') });
  assert.equal(p.verdict, 'differs', proofLines(p).join('\n'));
});

test('proveFile: what no reader could read is open, and never proved', async () => {
  const p = await proven({ ...OUTPUT, 'ui/Counter.svelte': SVELTE.replace('<button', '<button onclickcapture="alert(1)"') });
  assert.equal(p.verdict, 'open', proofLines(p).join('\n'));
  const lines = proofLines(p);
  assert.match(lines[0]!, /^OPEN: /);
  assert.ok(lines.includes('Not decided:'), lines.join('\n'));
});

test('proveFile: other files in the folder do not matter', async () => {
  const p = await proven({ ...OUTPUT, 'ui/Broken.svelte': '<p>{#if a}</p>', 'other/near.ts': 'export const near = 1;' });
  assert.equal(p.verdict, 'proved', proofLines(p).join('\n'));
});

test('proveFile: a helper imported through an alias of the project is found', async () => {
  const react = {
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@app/*": ["./src/*"] } } }',
    'src/ui/counter.tsx': COUNTER.replace('./near', '@app/lib/near'),
    'src/lib/near.ts': NEAR,
  };
  const output = { 'ui/Counter.svelte': SVELTE.replace('./near', '../lib/near'), 'lib/near.ts': NEAR };
  const file = join(folder(react), 'src/ui/counter.tsx');
  const same = await proveFile(file, 'svelte', { output: folder(output) });
  assert.equal(same.verdict, 'proved', proofLines(same).join('\n'));
  const other = await proveFile(file, 'svelte', { output: folder({ ...output, 'lib/near.ts': NEAR.replace('9', '8') }) });
  assert.equal(other.verdict, 'differs', proofLines(other).join('\n'));
});

const TONES = `import { createContext, useContext, useMemo, useState } from 'react';

const Tone = createContext<{ name: string; setName: (n: string) => void }>({ name: 'plain', setName: () => {} });

function Tag({ word }: { word: string }) {
  const { name } = useContext(Tone);
  const [hits, setHits] = useState(0);
  return <b data-tone={name} onClick={() => setHits(hits + 1)}>{word} {hits}</b>;
}

export function Counter() {
  const [name, setName] = useState('a');
  const tone = useMemo(() => ({ name, setName }), [name]);
  return (
    <Tone.Provider value={tone}>
      <div>
        <button type="button" onClick={() => setName('b')}>go</button>
        <Tag word="x" />
      </div>
    </Tone.Provider>
  );
}
`;
/** What to change in the converted files, and what is no longer the same then. */
const TONE_FAULTS: Record<ProofTarget & ('vue' | 'svelte' | 'angular'), [from: RegExp, to: string][]> = {
  vue: [[/name: 'plain'/, "name: 'loud'"], [/name: name\.value/, "name: 'a'"], [/provide\(Tone, tone\);\n/, '']],
  svelte: [[/name: 'plain'/, "name: 'loud'"], [/Tone\.set\(\(\) => tone\)/, "Tone.set(() => ({ ...tone, name: 'a' }))"], [/Tone\.set\(\(\) => tone\);\n/, ''], [/\(has\(\) \? get\(\) : \(\) => fallback\)/, '() => fallback']],
  angular: [[/name: 'plain'/, "name: 'loud'"]],
};
for (const [target, faults] of Object.entries(TONE_FAULTS) as [keyof typeof TONE_FAULTS, [RegExp, string][]][]) {
  test(`proveFile: a context whose provider and reader are in one file, in ${target}`, async () => {
    const file = join(folder({ 'package.json': '{}', 'ui/counter.tsx': TONES }), 'ui/counter.tsx');
    const { compileFile } = await import('../../src/pipeline.js');
    const written = (await compileFile(file, { targets: [target], validate: false })).targets[0]!.files.filter((f) => f.kind !== 'report');
    const files = Object.fromEntries(written.map((f) => [f.path, f.contents]));
    const p = await proveFile(file, target, { output: folder(files) });
    assert.equal(p.verdict, 'proved', proofLines(p).join('\n'));
    for (const [from, to] of faults) {
      const changed = Object.entries(files).find(([, text]) => from.test(text));
      assert.ok(changed, `${from} is in none of the files:\n${Object.values(files).join('\n')}`);
      const other = await proveFile(file, target, { output: folder({ ...files, [changed[0]]: changed[1].replace(from, to) }) });
      assert.notEqual(other.verdict, 'proved', `${from} for ${to}\n${proofLines(other).join('\n')}`);
    }
  });
}

/** Nothing could be looked at: the answer says why, and is never `proved`. */
const PROBLEMS: Record<string, { output?: Record<string, string>; react?: string; says: RegExp }> = {
  'no file for the component in the folder': { output: { 'ui/Other.svelte': SVELTE }, says: /has no Svelte file for Counter/ },
  'two files for the component in the folder': { output: { ...OUTPUT, 'old/Counter.svelte': SVELTE }, says: /more than one Counter\.svelte/ },
  'no component in the React file': { output: OUTPUT, react: 'export const near = 1;\n', says: /declares no component and no hook/ },
  'a conversion that is refused': { react: "import { Component } from 'react';\nexport function Fine() {\n  return <p>a</p>;\n}\nexport class Counter extends Component {\n  componentDidCatch() {}\n  render() {\n    return <p>a</p>;\n  }\n}\n", says: /does not convert this file to Svelte: / },
};
for (const [what, { output, react, says }] of Object.entries(PROBLEMS)) {
  test(`proveFile: ${what} is no proof`, async () => {
    const file = join(folder({ ...REACT, 'ui/counter.tsx': react ?? COUNTER }), 'ui/counter.tsx');
    const p = await proveFile(file, 'svelte', output ? { output: folder(output) } : {});
    assert.equal(p.verdict, 'open');
    assert.match(p.problem ?? '', says);
    assert.deepEqual(p.reports, []);
    assert.match(proofLines(p)[0]!, /^OPEN: nothing was proved/);
  });
}

test('proveFile: what is not there is an error with a code', async () => {
  const file = join(folder(REACT), 'ui/counter.tsx');
  await assert.rejects(proveFile(`${file}x`, 'vue'), { code: 'proof-no-file' });
  await assert.rejects(proveFile(file, 'vue', { output: join(file, 'nowhere') }), { code: 'proof-no-folder' });
  await assert.rejects(proveFile(file, 'solid' as ProofTarget), { code: 'proof-target', message: /There is no proof for the target solid\. It is there for vue, svelte, and angular\./ });
});

const ANGULAR = `import { Component, input, linkedSignal, output, untracked } from '@angular/core';
import { near } from './near';

@Component({
  selector: 'app-counter',
  template: \`<button type="button" (click)="add()">{{ count() }}</button>\`,
  host: { style: 'display: contents' },
})
export class Counter {
  readonly start = input(0);
  readonly onCount = output<number>();
  readonly count = linkedSignal(() => untracked(this.start));
  add() {
    const next = near(this.count() + 1);
    this.count.set(next);
    this.onCount.emit(next);
  }
}
`;

test('proveFile: an Angular file has the name of the React file, or of its component', async () => {
  const angular = (files: Record<string, string>): Promise<FileProof> => proven(files, {}, REACT, 'angular');
  for (const name of ['counter.ts', 'counter.component.ts']) {
    const same = await angular({ [`ui/${name}`]: ANGULAR, 'ui/near.ts': NEAR });
    assert.equal(same.verdict, 'proved', proofLines(same).join('\n'));
    const other = await angular({ [`ui/${name}`]: ANGULAR.replace('() + 1', '() + 2'), 'ui/near.ts': NEAR });
    assert.equal(other.verdict, 'differs', proofLines(other).join('\n'));
  }
  // a file of the same name that declares no such class is a helper, and a second class is one too many
  const beside = await angular({ 'ui/counter.ts': ANGULAR, 'ui/near.ts': NEAR, 'lib/counter.ts': 'export const from = 1;\n' });
  assert.equal(beside.verdict, 'proved', proofLines(beside).join('\n'));
  const twice = await angular({ 'ui/counter.ts': ANGULAR, 'ui/near.ts': NEAR, 'old/counter.ts': ANGULAR });
  assert.equal(twice.verdict, 'open');
  assert.match(twice.problem ?? '', /more than one counter\.ts/);
});

test('proveFile: several components of one React file stand in one Angular file', async () => {
  const react = "function Dot({ on }: { on: boolean }) {\n  return <i>{on ? 'on' : 'off'}</i>;\n}\nexport function StatRow({ on }: { on: boolean }) {\n  return (\n    <p>\n      <Dot on={on} />\n    </p>\n  );\n}\n";
  const p = await proveFile(join(folder({ 'package.json': '{}', 'ui/stat-row.tsx': react }), 'ui/stat-row.tsx'), 'angular');
  assert.equal(p.verdict, 'proved', proofLines(p).join('\n'));
  assert.ok(p.reports.some((r) => r.component === 'StatRow'));
});

const TILE = `import type { ReactNode } from 'react';
export function Tile({ title = 'Tile', size }: { title?: ReactNode; size: number }) {
  return <h2 style={{ width: size }}>{title}</h2>;
}
`;

test('proveFile: a number of pixels, and a prop that is markup or a text', async () => {
  const react = join(folder({ 'tile.tsx': TILE }), 'tile.tsx');
  const svelte = (shown: string, width = "typeof size === 'number' ? `${size}px` : size"): string =>
    `<script lang="ts">\nimport type { Snippet } from 'svelte';\nlet { title = 'Tile', size }: { title?: Snippet | string | number | boolean | null; size: number } = $props();\n</script>\n<h2 style:width={${width}}>${shown}</h2>`;
  const all = "{#if typeof title === 'function'}{@render title()}{:else if typeof title !== 'boolean'}{title}{/if}";
  const verdict = async (code: string): Promise<string> => (await proveFile(react, 'svelte', { output: folder({ 'Tile.svelte': code }) })).verdict;
  assert.equal(await verdict(svelte(all)), 'proved');
  // the same two ways to show it, each where the other one belongs
  assert.notEqual(await verdict(svelte(all.replace('{@render title()}', '{title}'))), 'proved');
  assert.notEqual(await verdict(svelte('{@render title()}')), 'proved');
  // `true` and `false` would show as words, and a number not at all
  assert.notEqual(await verdict(svelte("{#if typeof title === 'function'}{@render title()}{:else}{title}{/if}")), 'proved');
  assert.equal(await verdict(svelte(all.replace("typeof title !== 'boolean'", "typeof title === 'string'"))), 'differs');
  assert.equal(await verdict(svelte(all, '`${size}em`')), 'differs');
  for (const target of ['vue', 'svelte'] as const) {
    const pressed = await proveFile(join('tests', 'fixtures', 'components', 'PressButton.tsx'), target);
    assert.equal(pressed.verdict, 'proved', proofLines(pressed).join('\n'));
  }
});
