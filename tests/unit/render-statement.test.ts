import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

/** Compiles one file to Vue, Svelte and Angular; every target must validate, type-check and carry no render-statement. */
async function compileAll(name: string, code: string, extra: Record<string, string> = {}): Promise<Record<'vue' | 'svelte' | 'angular', TargetResult & { text: string }>> {
  const p = tempProject({ [name]: code, ...extra });
  try {
    const r = await compile(p.file(name), { targets: ['vue', 'svelte', 'angular'] });
    const out: Partial<Record<'vue' | 'svelte' | 'angular', TargetResult & { text: string }>> = {};
    for (const tr of r.targets) {
      const codes = tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n');
      assert.ok(tr.validated, `${tr.target}: ${codes}`);
      assertAllCompile(tr.target, tr.files);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'type-error'), `${tr.target}: ${codes}`);
      const text = tr.files.map((f) => f.contents).join('\n').replace(/\s+/g, ' ');
      if (tr.target === 'vue' || tr.target === 'svelte' || tr.target === 'angular') out[tr.target] = { ...tr, text };
    }
    const { vue, svelte, angular } = out;
    assert.ok(vue && svelte && angular);
    return { vue, svelte, angular };
  } finally {
    p.remove();
  }
}

const noCode = (tr: TargetResult, code: string): void => assert.ok(!tr.diagnostics.some((d) => d.code === code), `${tr.target}: ${tr.diagnostics.map((d) => d.code).join(', ')}`);

test('render statements: a value assigned in branches, a switch and a try/catch are derived values', async () => {
  const r = await compileAll(
    'Status.tsx',
    [
      'export function Status({ open, mode, raw }: { open: boolean; mode: "x" | "y" | "z"; raw: string }) {',
      '  let label: string;',
      '  if (open) label = "Open";',
      '  else label = "Closed";',
      '  let color = "red";',
      '  switch (mode) {',
      '    case "x":',
      '      color = "blue";',
      '      break;',
      '    case "y":',
      '      color = "green";',
      '      break;',
      '    default:',
      '      color = "gray";',
      '  }',
      '  let parsed: number;',
      '  try {',
      '    parsed = Number(JSON.parse(raw));',
      '  } catch {',
      '    parsed = 0;',
      '  }',
      '  return <p style={{ color }}>{label} {parsed}</p>;',
      '}',
      '',
    ].join('\n'),
  );
  for (const tr of [r.vue, r.svelte, r.angular]) noCode(tr, 'render-statement');
  // the declaration keeps having no initializer (`= undefined` would not type-check against `string`)
  assert.match(r.vue.text, /const label = computed<string>\(\(\) => \{ let label: string; if \(open\) label = 'Open'; else label = 'Closed'; return label; \}\);/);
  assert.match(r.svelte.text, /const label = \$derived\.by<string>\(\(\) => \{ let label: string; if \(open\) label = 'Open';/);
  assert.match(r.angular.text, /protected readonly label = computed\(\(\) => \{ let label: string; if \(this\.open\(\)\) label = 'Open';/);
  assert.match(r.vue.text, /const color = computed\(\(\) => \{ let color = 'red'; switch \(mode\) \{/);
  assert.match(r.svelte.text, /const color = \$derived\.by\(\(\) => \{ let color = 'red'; switch \(mode\) \{/);
  assert.match(r.angular.text, /protected readonly color = computed\(\(\) => \{ let color = 'red'; switch \(this\.mode\(\)\) \{/);
  assert.match(r.vue.text, /const parsed = computed<number>\(\(\) => \{ let parsed: number; try \{ parsed = Number\(JSON\.parse\(raw\)\); \} catch \{ parsed = 0; \} return parsed; \}\);/);
  assert.match(r.svelte.text, /const parsed = \$derived\.by<number>\(\(\) => \{ let parsed: number; try \{/);
  assert.match(r.angular.text, /protected readonly parsed = computed\(\(\) => \{ let parsed: number; try \{ parsed = Number\(JSON\.parse\(this\.raw\(\)\)\);/);
});

test('render statements: a loop filling an array and summing a total computes both values in one block', async () => {
  const r = await compileAll(
    'Stack.tsx',
    [
      'interface Item { id: string; h: number }',
      'export function Stack({ items, gap = 4 }: { items: Item[]; gap?: number }) {',
      '  const offsets: number[] = [];',
      '  let past = 0;',
      '  for (const it of items) {',
      '    offsets.push(past);',
      '    past += it.h + gap;',
      '  }',
      '  let total = 0;',
      '  let i = 0;',
      '  while (i < items.length) {',
      '    total += items[i]?.h ?? 0;',
      '    i++;',
      '  }',
      '  return (',
      '    <div data-height={past} data-total={total}>',
      '      {items.map((it, k) => <span key={it.id} data-top={offsets[k]}>{it.id}</span>)}',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  );
  for (const tr of [r.vue, r.svelte, r.angular]) noCode(tr, 'render-statement');
  // Vue: one computed for the block, one per value read from it
  assert.match(r.vue.text, /const offsetsAndPast = computed\(\(\) => \{ const offsets: number\[\] = \[\]; let past = 0; for \(const it of items\) \{ offsets\.push\(past\); past \+= it\.h \+ gap; \} return \{ offsets, past, \}; \}\);/);
  assert.match(r.vue.text, /const offsets = computed<number\[\]>\(\(\) => offsetsAndPast\.value\.offsets\);/);
  assert.match(r.vue.text, /const past = computed\(\(\) => offsetsAndPast\.value\.past\);/);
  // the loop counter stays the block's own local: only what something reads is given out
  assert.match(r.vue.text, /return \{ total, \}; \}\); const total = computed\(\(\) => totalAndI\.value\.total\);/);
  assert.doesNotMatch(r.vue.text, /const i = /);
  // Svelte: destructured where it is declared
  assert.match(r.svelte.text, /const \{ offsets, past \} = \$derived\.by\(\(\) => \{ const offsets: number\[\] = \[\]; let past = 0; for \(const it of items\)/);
  assert.match(r.svelte.text, /const \{ total \} = \$derived\.by\(\(\) => \{ let total = 0; let i = 0; while \(i < items\.length\)/);
  // Angular: one computed returning the object, each value a computed reading it
  assert.match(r.angular.text, /protected readonly offsetsAndPast = computed\(\(\) => \{ const offsets: number\[\] = \[\]; let past = 0; for \(const it of this\.items\(\)\) \{ offsets\.push\(past\); past \+= it\.h \+ this\.gap\(\); \}/);
  assert.match(r.angular.text, /protected readonly past = computed\(\(\) => this\.offsetsAndPast\(\)\.past\);/);
  assert.match(r.angular.text, /\[attr\.data-total\]="total\(\)"/);
});

test('render statements: several values assigned in one if/else, and a value built after other values', async () => {
  const r = await compileAll(
    'Fold.tsx',
    [
      'export function Fold({ flat, w, h }: { flat: boolean; w: number; h: number }) {',
      '  const half = w / 2;',
      '  let keep: string, mirror: string;',
      '  if (flat) {',
      '    const t = half + h;',
      '    keep = `0,0 ${t},0`;',
      '    mirror = "none";',
      '  } else {',
      '    keep = `0,0 ${w},${h}`;',
      '    mirror = `scale(-1, 1) translate(${half}px)`;',
      '  }',
      '  return <svg width={w} height={h}><polygon points={keep} transform={mirror} /></svg>;',
      '}',
      '',
    ].join('\n'),
  );
  for (const tr of [r.vue, r.svelte, r.angular]) noCode(tr, 'render-statement');
  assert.match(r.vue.text, /const keepAndMirror = computed\(\(\) => \{ let keep: string; let mirror: string; if \(flat\) \{ const t = half\.value \+ h;/);
  assert.match(r.vue.text, /const keep = computed<string>\(\(\) => keepAndMirror\.value\.keep\);/);
  assert.match(r.svelte.text, /const \{ keep, mirror \} = \$derived\.by\(\(\) => \{ let keep: string; let mirror: string; if \(flat\)/);
  assert.match(r.angular.text, /protected readonly mirror = computed<string>\(\(\) => this\.keepAndMirror\(\)\.mirror\);/);
});

test('render statements: early returns, an else-if chain and values after them keep React order and narrowing', async () => {
  const r = await compileAll(
    'Card.tsx',
    [
      'interface User { name: string; tags: string[] }',
      'export function Card({ user, loading, error }: { user: User | null; loading?: boolean; error?: string }) {',
      '  if (loading) return <p>Loading</p>;',
      '  else if (error) return <p role="alert">{error}</p>;',
      '  if (!user) return null;',
      '  const name = user.name.toUpperCase();',
      '  let shown = 0;',
      '  for (const tag of user.tags) if (tag) shown++;',
      '  return <div>{name} {shown}</div>;',
      '}',
      '',
    ].join('\n'),
  );
  for (const tr of [r.vue, r.svelte, r.angular]) {
    noCode(tr, 'render-statement');
    noCode(tr, 'jsx-in-script');
  }
  // the branches in React's order, the main return last
  assert.match(r.vue.text, /<p v-if="loading">Loading<\/p> <p v-else-if="error" role="alert">\{\{ error \}\}<\/p> <template v-else-if="!user"><\/template> <div v-else>\{\{ name \}\} \{\{ shown \}\}<\/div>/);
  assert.match(r.svelte.text, /\{#if loading\}<p>Loading<\/p >\{:else if error\}<p role="alert">\{error\}<\/p >\{:else if !user\}\{:else\}<div>\{name\} \{shown\}<\/div>\{\/if\}/);
  assert.match(r.angular.text, /@if \(loading\(\)\) \{ <p>Loading<\/p> \} @else if \(error\(\)\) \{ <p role="alert">\{\{ error\(\) \}\}<\/p> \} @else if \(!user\(\)\) \{\} @else \{/);
  // a value after `if (!user) return null` knows the user is there, as React's types did
  assert.match(r.vue.text, /const name = computed\(\(\) => user!\.name\.toUpperCase\(\)\);/);
  assert.match(r.vue.text, /for \(const tag of user!\.tags\) if \(tag\) shown\+\+;/);
  assert.match(r.svelte.text, /const name = \$derived\(user!\.name\.toUpperCase\(\)\);/);
  assert.match(r.angular.text, /protected readonly name = computed\(\(\) => this\.user\(\)!\.name\.toUpperCase\(\)\);/);
});

test('render statements: an early-return branch with values of its own reads them narrowed by its test', async () => {
  const r = await compileAll(
    'Notice.tsx',
    [
      'interface Problem { message: string; code: number }',
      'export function Notice({ problem, text }: { problem?: Problem; text: string }) {',
      '  if (problem) {',
      '    const label = `${problem.code}: ${problem.message}`;',
      '    return <p role="alert">{label}</p>;',
      '  }',
      '  return <p>{text}</p>;',
      '}',
      '',
    ].join('\n'),
  );
  assert.match(r.vue.text, /const label = computed\(\(\) => `\$\{problem!\.code\}: \$\{problem!\.message\}`\);/);
  assert.match(r.svelte.text, /const label = \$derived\(`\$\{problem!\.code\}: \$\{problem!\.message\}`\);/);
  assert.match(r.angular.text, /<p role="alert">\{\{ label\(\) \}\}<\/p>/);
});

test('render statements: a ref kept in step while rendering becomes a watcher (a latest-value ref is the prop itself in Vue and Svelte); logging stays reported', async () => {
  const r = await compileAll(
    'Latest.tsx',
    [
      'import { useEffect, useRef } from "react";',
      'export function Latest({ value, onTick }: { value: number; onTick: (v: number) => void }) {',
      '  const latest = useRef<(v: number) => void>(() => {});',
      '  latest.current = onTick;',
      '  const cache = useRef<Map<number, string> | null>(null);',
      '  if (!cache.current) cache.current = new Map();',
      '  console.log("render");',
      '  useEffect(() => {',
      '    const id = setInterval(() => latest.current(cache.current?.size ?? 0), 1000);',
      '    return () => clearInterval(id);',
      '  }, []);',
      '  return <output>{value}</output>;',
      '}',
      '',
    ].join('\n'),
  );
  for (const tr of [r.vue, r.svelte, r.angular]) {
    const refs = tr.diagnostics.filter((d) => d.code === 'render-ref');
    // Vue, Svelte and Angular callbacks read \`onTick\` as it is now: only the cache is kept in step
    assert.equal(refs.length, 1, `${tr.target}: ${tr.diagnostics.map((d) => d.code).join(', ')}`);
    assert.ok(refs.every((d) => d.severity === 'info'));
    // logging while rendering has no faithful form: a watcher would log when its reads change, not on every render
    const logged = tr.diagnostics.filter((d) => d.code === 'render-statement');
    // said once, by lowering (the targets do not repeat it)
    assert.equal(logged.length, 1, `${tr.target}: ${logged.map((d) => d.message).join(' | ')}`);
    assert.match(logged[0]?.message ?? '', /it logs while rendering/);
  }
  assert.match(r.vue.text, /setInterval\(\(\) => onTick\(cache\?\.size \?\? 0\), 1000\)/);
  assert.doesNotMatch(r.vue.text, /latest/);
  assert.match(r.vue.text, /watchEffect\(\(\) => \{ if \(!cache\) cache = new Map\(\); \}\);/);
  assert.match(r.svelte.text, /setInterval\(\(\) => onTick\(cache\?\.size \?\? 0\), 1000\)/);
  assert.doesNotMatch(r.svelte.text, /latest/);
  // Angular too: the callback emits the output itself, no ref kept in step
  assert.match(r.angular.text, /setInterval\(\(\) => this\.tick\.emit\(this\.cache\?\.size \?\? 0\), 1000\)/);
  assert.doesNotMatch(r.angular.text, /this\.latest/);
});

test('render statements: a type declared in the body moves to module level', async () => {
  const r = await compileAll(
    'Tiles.tsx',
    [
      'export function Tiles({ count }: { count: number }) {',
      '  type Tile = { label: string; value: number };',
      '  const tiles: Tile[] = [{ label: "Count", value: count }, { label: "Double", value: count * 2 }];',
      '  return <ul>{tiles.map((tile) => <li key={tile.label}>{tile.label}: {tile.value}</li>)}</ul>;',
      '}',
      '',
    ].join('\n'),
  );
  for (const tr of [r.vue, r.svelte, r.angular]) noCode(tr, 'render-statement');
  assert.match(r.vue.text, /<script lang="ts"> import \{ computed \} from 'vue'; type Tile = \{ label: string; value: number; \}; <\/script>/);
  assert.match(r.svelte.text, /<script module lang="ts"> type Tile = \{ label: string; value: number; \}; <\/script>/);
  assert.match(r.angular.text, /type Tile = \{ label: string; value: number; \}; @Component/);
});

test('inline: a context is recognised by its declaration, not its name (React 19 <Theme value>, a component named MenuContext)', async () => {
  const p = tempProject({
    'theme.ts': ['import { createContext } from "react";', 'export const Theme = createContext<string>("light");', ''].join('\n'),
    'Panel.tsx': [
      'import type { ReactNode } from "react";',
      'import { Theme } from "./theme";',
      'function Dark({ children }: { children: ReactNode }) {',
      '  return <Theme value="dark"><div className="dark">{children}</div></Theme>;',
      '}',
      'function MenuContext({ label }: { label: string }) {',
      '  const [open] = [false];',
      '  return <menu data-open={open}>{label}</menu>;',
      '}',
      'function Item({ label }: { label: string }) {',
      '  return <li><MenuContext label={label} /></li>;',
      '}',
      'export function Panel({ title }: { title: string }) {',
      '  return <Dark><ul><Item label={title} /></ul></Dark>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Panel.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${JSON.stringify(tr.diagnostics)}`);
      assertAllCompile(tr.target, tr.files);
      const all = tr.files.map((f) => `--- ${f.path}\n${f.contents}`).join('\n');
      // Dark provides Theme from its own instance: it is never written in place in Panel
      if (tr.target === 'vue') {
        assert.ok(tr.files.some((f) => f.path.endsWith('PanelDark.vue')), all);
        assert.match(all, /provide\(\s*Theme,\s*computed\(\(\) => 'dark'\),?\s*\);/);
      }
      if (tr.target === 'svelte') assert.ok(tr.files.some((f) => f.path.endsWith('PanelDark.svelte')), all);
      if (tr.target === 'angular') assert.match(all, /providers: \[\s*\{\s*provide: Theme,/);
      // Item renders a component named like a context, which is none: Item is written in place as before
      assert.ok(!tr.files.some((f) => /PanelItem\.(vue|svelte)$/.test(f.path)), all);
    }
  } finally {
    p.remove();
  }
});
