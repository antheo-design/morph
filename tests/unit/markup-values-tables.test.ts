/**
 * Markup a module's data holds as values (`const TABS = [{ icon: <Layers size={14} /> }]`, `{ icon: icon('M…') }` with
 * `icon` a module render helper), rendered where React renders the value (`{tab.icon}` typed ReactNode):
 * - Svelte: snippets of a file beside the main one (`TabsMarkup.svelte`, a module script exporting them), imported by
 *   the main file's module script; the value renders `{#if typeof v === 'function'}{@render v()}{:else if typeof v !== 'boolean'}{v}{/if}`.
 * - Vue: functional components (`const tabsIcon: FunctionalComponent = () => h(Layers, { size: 14 })`); the value
 *   renders `<component :is>` when it is one, text otherwise.
 * Another file importing the table renders it the same way (React's types say what it holds).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult, WebTarget } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileAll(files: Record<string, string>, targets: WebTarget[] = ['vue', 'svelte']): Promise<Map<WebTarget, TargetResult>> {
  const proj = tempProject(files);
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets });
    return new Map(r.targets.map((x) => [x.target as WebTarget, x]));
  } finally {
    proj.remove();
  }
}

function text(r: TargetResult | undefined, file: string): string {
  const f = r?.files.find((x) => x.path.endsWith(file));
  assert.ok(f, `${file} emitted: ${r?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function clean(r: TargetResult | undefined): void {
  assert.ok(r, 'compiled');
  const loud = r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
  assert.deepEqual(loud, [], `${r.target} ${r.status}`);
  assertAllCompile(r.target, r.files);
}

const squash = (s: string): string => s.replace(/\s+/g, ' ');

const TABS = `
import type { ReactNode } from 'react';
import { Layers } from 'lucide-react';
export interface TabItem { id: string; label: string; icon?: ReactNode }
const glyph = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>
);
export const DEFAULT_TABS: TabItem[] = [
  { id: 'a', label: 'Layers', icon: <Layers size={14} aria-hidden="true" /> },
  { id: 'b', label: 'Path', icon: glyph('M2 2h12') },
  { id: 'c', label: 'Plain', icon: 'P' },
];
export function Tabs({ tabs = DEFAULT_TABS }: { tabs?: TabItem[] }) {
  return <div>{tabs.map((tab) => <button key={tab.id}>{tab.icon}<span>{tab.label}</span></button>)}</div>;
}
`;

const DEMO = `
import { Tabs, DEFAULT_TABS } from './Tabs';
export default function Demo() {
  return <section><Tabs tabs={DEFAULT_TABS.slice(1)} /><i>{DEFAULT_TABS[0]?.icon}</i></section>;
}
`;

test('markup in a module table: Svelte exported snippets, Vue functional components, rendered as markup', async () => {
  const out = await compileAll({ 'Entry.tsx': TABS.replace('export function Tabs', 'export default function Tabs') });
  const vue = out.get('vue');
  const svelte = out.get('svelte');
  clean(vue);
  clean(svelte);
  const v = squash(text(vue, 'Tabs.vue'));
  assert.match(v, /import \{ h \} from 'vue';/);
  assert.match(v, /const defaultTabsIcon: FunctionalComponent = \(\) => h\(Layers, \{ size: 14, 'aria-hidden': 'true', \}\);/);
  assert.match(v, /const defaultTabsIcon2: FunctionalComponent = \(\) => h\( 'svg', \{ width: '16', height: '16', viewBox: '0 0 16 16', 'aria-hidden': 'true', \}, \[ h\('path', \{ d: 'M2 2h12', \}\), \], \);/);
  assert.match(v, /icon: defaultTabsIcon,/);
  assert.match(v, /<component :is="tab\.icon" v-if="typeof tab\.icon === 'function'" \/><template v-else>\{\{ tab\.icon \}\}<\/template/);
  const sm = squash(text(svelte, 'TabsMarkup.svelte'));
  assert.match(sm, /<script module lang="ts"> import \{ Layers \} from '@lucide\/svelte'; export \{ defaultTabsIcon, defaultTabsIcon2 \}; <\/script>/);
  assert.match(sm, /\{#snippet defaultTabsIcon\(\)\}<Layers size=\{14\} aria-hidden="true" \/>\{\/snippet\}/);
  assert.match(sm, /\{#snippet defaultTabsIcon2\(\)\}<svg[^}]*><path d="M2 2h12"/);
  const s = squash(text(svelte, 'Tabs.svelte'));
  assert.match(s, /<script module lang="ts">.*import \{ defaultTabsIcon, defaultTabsIcon2 \} from '\.\/TabsMarkup\.svelte';/);
  assert.match(s, /\{#if typeof tab\.icon === 'function'\}\{@render tab\.icon\(\)\}\{:else if typeof tab\.icon !== 'boolean'\}\{tab\.icon\}\{\/if\}/);
  assert.ok(svelte?.diagnostics.some((d) => d.code === 'svelte-version' && /5\.5\.0/.test(d.message)), 'the Svelte version it needs is said');
});

test('a file importing the table renders its markup the same way', async () => {
  const out = await compileAll({ 'Entry.tsx': DEMO, 'Tabs.tsx': TABS });
  for (const target of ['vue', 'svelte'] as const) clean(out.get(target));
  assert.match(squash(text(out.get('svelte'), 'Demo.svelte')), /\{#if typeof DEFAULT_TABS\[0\]\?\.icon === 'function'\}\{@render \(DEFAULT_TABS\[0\]\?\.icon as Snippet\)\(\)\}/);
  assert.match(squash(text(out.get('vue'), 'Demo.vue')), /<component :is="DEFAULT_TABS\[0\]\?\.icon" v-if="typeof DEFAULT_TABS\[0\]\?\.icon === 'function'" \/>/);
});

const IN_FUNCTION = `
import type { ReactNode } from 'react';
export const make = (n: number): { mark: ReactNode }[] => [{ mark: <b>{n}</b> }];
export default function List() {
  return <ul>{make(2).map((m, i) => <li key={i}>{m.mark}</li>)}</ul>;
}
`;

test('markup made inside a function reads its parameters: not a module value, still reported', async () => {
  const out = await compileAll({ 'Entry.tsx': IN_FUNCTION }, ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const r = out.get(target);
    assert.ok(r?.diagnostics.some((d) => d.code === 'module-jsx' && d.severity === 'error'), `${target}: ${r?.diagnostics.map((d) => d.code).join(', ')}`);
  }
});

test('Angular reports a module table holding markup', async () => {
  const out = await compileAll({ 'Entry.tsx': TABS.replace('export function Tabs', 'export default function Tabs') }, ['angular']);
  const r = out.get('angular');
  assert.ok(r?.diagnostics.some((d) => d.code === 'module-jsx' && d.severity === 'error' && /defaultTabsIcon/.test(d.message)), r?.diagnostics.map((d) => d.code).join(', '));
});
