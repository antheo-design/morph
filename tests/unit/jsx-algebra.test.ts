/**
 * M4, markup built in script code (tests/fixtures/jsx-algebra and small cases here): compiled to Vue and Svelte, clean,
 * validated, through the real compilers and the strict type check, with the form each target draws it in pinned.
 * The browser proof is tests/visual/jsx-algebra.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { EmittedFile, Target, TargetResult } from '../../src/types.js';
import { PACKAGE_ROOT, assertAllCompile, tempProject } from '../helpers.js';

const FIXTURES = join(PACKAGE_ROOT, 'tests', 'fixtures', 'jsx-algebra');

async function compileFile(path: string, targets: Target[]): Promise<Map<Target, TargetResult>> {
  const r = await compile(path, { targets });
  return new Map(r.targets.map((x) => [x.target, x]));
}

async function compileCode(name: string, code: string, targets: Target[]): Promise<Map<Target, TargetResult>> {
  const p = tempProject({ [name]: code });
  try {
    return await compileFile(p.file(name), targets);
  } finally {
    p.remove();
  }
}

function file(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x: EmittedFile) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}`);
  return f.contents;
}

function assertClean(result: TargetResult | undefined): void {
  assert.ok(result, 'target compiled');
  const said = result.diagnostics.filter((d) => d.severity !== 'info');
  assert.deepEqual(said.map((d) => `${d.code}: ${d.message}`), [], `${result.target} has no error and no warning`);
  assert.equal(result.status, 'clean');
  assert.equal(result.validated, true);
  assertAllCompile(result.target, result.files);
}

test('fixture (a): text and keyed <mark>s pushed in a while loop, chips and separators in a for loop, clean on Vue and Svelte', async () => {
  const out = await compileFile(join(FIXTURES, 'Highlighter.tsx'), ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'Highlighter.vue');
  // the loops run in render functions written with h(), each element keeping React's key
  assert.match(vue, /function renderParts\(\)/);
  assert.match(vue, /function renderChips\(\)/);
  assert.match(vue, /h\(\s*'mark',\s*\{\s*key: i,/);
  assert.match(vue, /<component :is="renderParts\(\)" \/>/);
  // a value computed beside the list (`at`) is the computation's own local, not a value of the component
  assert.doesNotMatch(vue, /partsAndAt/);
  // React's commit puts the focus back on a focused element an update moved (a chip reordered by key)
  assert.match(vue, /onBeforeUpdate\(\(\) => \{\s*focusedBefore = document\.activeElement;/);
  assert.match(vue, /if \(el instanceof HTMLElement && el !== document\.activeElement && el\.isConnected\) el\.focus\(\);/);
  assert.match(file(out.get('svelte'), 'MarkupView.svelte'), /\$effect\.pre\(\(\) => \{\s*if \(isList\(value\)\) focused = document\.activeElement;/);
  const svelte = file(out.get('svelte'), 'Highlighter.svelte');
  // each element a record with its snippet, React's key and the values it closes over (the chip's handler)
  assert.match(svelte, /const parts = \$derived\.by<Markup\[\]>/);
  assert.match(svelte, /draw: partsItem,\s*key: i,/);
  assert.match(svelte, /onClick: \(\) =>/);
  assert.match(svelte, /<MarkupView value=\{parts\} \/>/);
  assert.match(svelte, /<MarkupView value=\{chips\} \/>/);
  assert.doesNotMatch(svelte, /partsAndAt/);
});

test('fixture (a2): a .reduce() into a local, rendered once: a render function on Vue, records on Svelte', async () => {
  const out = await compileFile(join(FIXTURES, 'Crumbs.tsx'), ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'Crumbs.vue');
  assert.match(vue, /function renderBlock\(\)/);
  assert.match(vue, /shown\.value\.reduce<VNodeChild\[\]>/);
  assert.match(vue, /onClick: \(\) => \(depth\.value = i \+ 1\)/);
  const svelte = file(out.get('svelte'), 'Crumbs.svelte');
  assert.match(svelte, /<MarkupView value=\{shown\.reduce<Markup\[\]>/);
});

test('fixture (a3): helpers a template cannot write in place (a component picked from the arguments, a value read twice) are Vue render functions', async () => {
  const out = await compileFile(join(FIXTURES, 'Toolbar.tsx'), ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'Toolbar.vue');
  assert.match(vue, /function icon\(name: 'sun' \| 'moon', size: number\): VNode \| null \{\s*const Icon = ICONS\[name\];\s*return h\(Icon, \{/);
  assert.match(vue, /<component :is="icon\(mode, 16\)" \/>/);
  assert.match(vue, /<component :is="badge\(count\)" \/>/);
});

test('fixture (b): a recursive tree renderer, clean on Vue (a render function calling itself) and Svelte (a recursive snippet)', async () => {
  const out = await compileFile(join(FIXTURES, 'FileTree.tsx'), ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'FileTree.vue');
  assert.match(vue, /function renderNode\(node: TreeNode, depth: number\): VNode \| null \{/);
  assert.match(vue, /node\.children\.map\(\(child\) => renderNode\(child, depth \+ 1\)\)/);
  assert.match(vue, /<component :is="renderNode\(node, 0\)" \/>/);
  assert.match(vue, /key: node\.id,/);
  const svelte = file(out.get('svelte'), 'FileTree.svelte');
  assert.match(svelte, /\{#snippet renderNode\(node: TreeNode, depth: number\)\}/);
  assert.match(svelte, /\{@render renderNode\(child, depth \+ 1\)\}/);
});

test('Angular (a): the loop-built text, marks and chips are bank values; a handler taking the event is carried with it, typed', async () => {
  const out = await compileFile(join(FIXTURES, 'Highlighter.tsx'), ['angular']);
  const ng = out.get('angular');
  assertClean(ng);
  const cls = file(ng, 'highlighter.ts');
  assert.match(cls, /<ng-container \[morphNode\]="parts\(\)" \/>/);
  assert.match(cls, /<ng-container \[morphNode\]="chips\(\)" \/>/);
  assert.match(cls, /\(keydown\)="onKeyDown\(\$event\)"/);
  assert.match(cls, /onKeyDown: \(e: KeyboardEvent\) => \{\s*if \(e\.key === 'ArrowRight'\) this\.reversed\.set\(!this\.reversed\(\)\);/);
  // React's commit puts the focus back on a focused element a keyed move took it from
  assert.match(file(ng, 'markup-node.directive.ts'), /if \(focused instanceof HTMLElement && focused !== document\.activeElement && focused\.isConnected\) focused\.focus\(\);/);
});

test('Angular (c): a module-level lookup table of elements renders the entry each row picks', async () => {
  const out = await compileFile(join(FIXTURES, 'StatusBoard.tsx'), ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte', 'angular'] as const) assertClean(out.get(target));
});

test('Angular (b): a recursive tree renderer is a class function returning bank values, calling itself through the directive', async () => {
  const out = await compileFile(join(FIXTURES, 'FileTree.tsx'), ['angular']);
  const ng = out.get('angular');
  assertClean(ng);
  const cls = file(ng, 'file-tree.ts');
  assert.match(cls, /protected readonly renderNode = \(node: TreeNode, depth: number\): MarkupNode => \{/);
  assert.match(cls, /@for \(child of node\.children; track \$index\) \{<ng-container \[morphNode\]="renderNode\(child, depth \+ 1\)" \/>\}/);
  assert.match(cls, /@for \(node of TREE; track \$index\) \{<ng-container \[morphNode\]="renderNode\(node, 0\)" \/>\}/);
  assert.doesNotMatch(cls, /not converted/);
});

test('Angular: a hostless child component in banked markup is written in its hostless form, as in the template', async () => {
  const out = await compileFile(join(FIXTURES, 'ChipList.tsx'), ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte', 'angular'] as const) assertClean(out.get(target));
  const cls = file(out.get('angular'), 'chip-list.ts');
  assert.match(cls, /selector: 'button\[uiChip\]'/);
  assert.match(cls, /<ng-template #ChipList_row_2 [^>]*>\s*<button uiChip /);
  assert.doesNotMatch(cls, /<ui-chip\s/);
});

test("an element's own handler parameters are not values the loop carries (`(p) => p !== word`)", async () => {
  const code = `import { useState, type ReactNode } from 'react';
export default function Chips({ words }: { words: string[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const chips: ReactNode[] = [];
  for (const word of words) {
    const on = picked.includes(word);
    chips.push(<button key={word} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter((p) => p !== word) : [...picked, word])}>{word}</button>);
  }
  return <div>{chips}</div>;
}
`;
  const out = await compileCode('Chips.tsx', code, ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte', 'angular'] as const) assertClean(out.get(target));
  assert.match(file(out.get('vue'), 'Chips.vue'), /chips\.push\(\{\s*word,\s*on,\s*\}\)/);
});

test('a block of several values whose other value something reads stays as it was (not a sole markup value)', async () => {
  const code = `import type { ReactNode } from 'react';
export default function Count({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let n = 0;
  for (const ch of text) {
    if (ch === 'a') { out.push(<b key={n}>{ch}</b>); n++; }
    else out.push(ch);
  }
  return <p>{out} ({n})</p>;
}
`;
  const out = await compileCode('Count.tsx', code, ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) {
    const r = out.get(target);
    assert.equal(r?.status, 'unsupported', `${target} keeps the error`);
    assert.ok(r?.diagnostics.some((d) => d.code === 'jsx-in-script' && d.line !== undefined), `${target}: a located jsx-in-script`);
  }
});

test("code that reads an element it built (`out[0].props.children`) keeps a located error: the target would read something else", async () => {
  const code = `import type { ReactElement } from 'react';
export default function First({ items }: { items: string[] }) {
  const out: ReactElement<{ children: string }>[] = [];
  for (const it of items) out.push(<li key={it}>{it}</li>);
  const first = out[0];
  const label = first ? first.props.children : '';
  return <div><ul>{out}</ul><span>{label}</span></div>;
}
`;
  const out = await compileCode('First.tsx', code, ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const r = out.get(target);
    assert.equal(r?.status, 'unsupported', `${target} keeps the error`);
    assert.ok(r?.diagnostics.some((d) => d.code === 'jsx-in-script' && d.line === 4), `${target}: jsx-in-script at line 4`);
  }
});

test('no outlet, helper or record type is emitted for a file that builds no markup in script', async () => {
  const code = readFileSync(join(PACKAGE_ROOT, 'tests', 'fixtures', 'components', 'TodoList.tsx'), 'utf8');
  const out = await compileCode('TodoList.tsx', code, ['vue', 'svelte']);
  for (const r of out.values()) {
    for (const f of r.files) {
      assert.doesNotMatch(f.contents, /MarkupView|MarkupElement|markupNodes|renderNode|: VNode \| null|focusedBefore|onBeforeUpdate/, `${f.path} carries no outlet or helper`);
      assert.ok(!/(^|\/)(markup\.ts|MarkupView\.svelte)$/.test(f.path), `${f.path} is not an outlet file`);
    }
  }
});
