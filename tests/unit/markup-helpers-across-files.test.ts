/**
 * A render helper exported from one file and called in another (the renderIcon / triggerIcon family):
 * - Vue: the defining file keeps the function, typed, returning markup as Vue holds markup as a value (a functional
 *   component, `() => h(Glyph, { size })`), with React's element test as Vue's (`typeof x === 'function'`); the
 *   importing file calls it in markup (`<component :is>`) and as a prop value (`:icon="triggerIcon(icon, 'star')"`, named
 *   like the prop it reads), and a helper that only calls another helper is plain code;
 * - a helper whose markup has no exact `h()` form keeps its module-jsx error on Vue;
 * - Svelte has no value form for a function that returns markup (a snippet is not a value a function can return with
 *   its arguments bound): each helper is a top-level snippet of the defining file's main component, exported from its
 *   module script, with a predicate (`showsRenderIcon`) derived from the helper's own empty returns. A call in markup
 *   renders the snippet; a call passed as a prop passes a snippet only while the predicate holds, so a receiver that
 *   tests the prop sees what React's saw. Any other read, and a helper in a file with no component, stays an error.
 * Clean results are compiled by the real compilers and strictly type-checked.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { typecheckWeb } from '../../src/typecheck/index.js';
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

async function clean(r: TargetResult | undefined): Promise<void> {
  assert.ok(r, 'compiled');
  const loud = r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
  assert.deepEqual(loud, [], `${r.target} ${r.status}`);
  assertAllCompile(r.target, r.files);
  const problems = await typecheckWeb(r.files, r.target === 'vue' ? 'vue' : 'svelte');
  assert.deepEqual(problems.map((p) => `${p.path}:${p.line ?? '?'} ${p.message}`), [], `${r.target} type check`);
}

const errors = (r: TargetResult | undefined): string[] => (r?.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => d.message);
const squash = (s: string): string => s.replace(/\s+/g, ' ');

const CORE = `
import { isValidElement, type ReactNode } from 'react';
function Bell({ size }: { size: number }) {
  return <svg width={size} height={size} />;
}
function Star({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 2 2" />;
}
export const ICONS = { bell: Bell, star: Star };
export type IconName = keyof typeof ICONS;
export type Icon = IconName | ReactNode;
export function renderIcon(icon: Icon | undefined, size: number): ReactNode {
  if (icon == null || icon === false) return null;
  if (typeof icon === 'string') {
    const Glyph = ICONS[icon as IconName];
    return Glyph ? <Glyph size={size} aria-hidden="true" /> : null;
  }
  return isValidElement(icon) ? icon : null;
}
export const triggerIcon = (icon: 'auto' | 'none' | Icon, auto: IconName) => (icon === 'none' ? null : renderIcon(icon === 'auto' ? auto : icon, 15));
export function Trigger({ icon, label }: { icon?: ReactNode; label: string }) {
  return (
    <button type="button">
      {icon && <span className="lead">{icon}</span>}
      <span>{label}</span>
    </button>
  );
}
`;

const MENU = `
import { Trigger, renderIcon, triggerIcon, type Icon } from './core';
interface Option {
  id: string;
  label: string;
  icon?: Icon;
}
export default function Menu({ icon = 'auto', options }: { icon?: 'auto' | 'none' | Icon; options: Option[] }) {
  return (
    <div>
      <Trigger icon={triggerIcon(icon, 'star')} label="More" />
      <ul>
        {options.map((o) => (
          <li key={o.id}>
            {renderIcon(o.icon, 14)}
            {o.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
`;

test('Vue: a render helper exported from one file returns functional components, and the importer renders its calls as markup', async () => {
  const out = await compileAll({ 'core.tsx': CORE, 'Entry.tsx': MENU });
  const vue = out.get('vue');
  await clean(vue);
  const core = squash(text(vue, 'Trigger.vue'));
  // the helper keeps its parameters and is still exported; each element it returns is a functional component
  assert.match(core, /export function renderIcon\( icon: Icon \| undefined, size: number, \): FunctionalComponent \| string \| number \| boolean \| null \| undefined \{/);
  assert.match(core, /return Glyph \? \(\) => h\(Glyph, \{ size, 'aria-hidden': 'true', \}\) : null;/);
  assert.match(core, /return typeof icon === 'function' \? icon : null;/);
  assert.match(core, /import \{ h \} from 'vue';/);
  // the helper that calls a helper stays plain code
  assert.match(core, /export const triggerIcon = \(icon: 'auto' \| 'none' \| Icon, auto: IconName\) => icon === 'none' \? null : renderIcon\(icon === 'auto' \? auto : icon, 15\);/);
  assert.doesNotMatch(core, /isValidElement|not converted/);
  const menu = squash(text(vue, 'Menu.vue'));
  assert.match(menu, /import Trigger, \{ renderIcon, triggerIcon \} from '\.\/Trigger\.vue';/);
  // a prop value named like the prop it reads: the value, as React passed it
  assert.match(menu, /<Trigger :icon="triggerIcon\(icon, 'star'\)" label="More" \/>/);
  // a call in markup renders what it returns as markup, never as text alone
  assert.match(menu, /<component :is="renderIcon\(o\.icon, 14\)" v-if="typeof renderIcon\(o\.icon, 14\) === 'function'" \/>/);
  assert.doesNotMatch(menu, /<li v-for="o in options" :key="o\.id">\s*\{\{ renderIcon/);
});

test('Vue: a helper read only by another helper in its own file converts the same way', async () => {
  const out = await compileAll({
    'Entry.tsx': `
import { isValidElement, type ReactNode } from 'react';
function Dot({ size }: { size: number }) {
  return <i style={{ width: size }} />;
}
function renderMark(mark: ReactNode | 'dot', size: number): ReactNode {
  if (mark === 'dot') return <Dot size={size} />;
  return isValidElement(mark) ? mark : null;
}
const leadMark = (mark: ReactNode | 'dot' | 'none') => (mark === 'none' ? null : renderMark(mark, 12));
export default function Row({ mark = 'dot', label }: { mark?: ReactNode | 'dot' | 'none'; label: string }) {
  return (
    <p>
      {leadMark(mark)}
      {label}
    </p>
  );
}
`,
  }, ['vue']);
  const vue = out.get('vue');
  await clean(vue);
  const v = squash(text(vue, 'Row.vue'));
  assert.match(v, /function renderMark\( mark: [^)]*, size: number, \)[^{]*\{ if \(mark === 'dot'\) return \(\) => h\(Dot, \{ size, \}\);/);
  assert.match(v, /<component :is="leadMark\(mark\)" v-if="typeof leadMark\(mark\) === 'function'" \/>/);
});

test('Vue keeps the module-jsx error when a helper builds markup it has no exact h() form for', async () => {
  const out = await compileAll(
    {
      'core.tsx': `
import type { ReactNode } from 'react';
export function badge(n: number, label: ReactNode): ReactNode {
  return <span className="badge" style={{ width: n }}>{label}</span>;
}
export function bar(w: number, h: number): ReactNode {
  return <rect width={w} height={h} />;
}
`,
      'Entry.tsx': `
import { badge, bar } from './core';
export default function Count({ n }: { n: number }) {
  return (
    <div>
      {badge(n, 'new')}
      <svg>{bar(n, 4)}</svg>
    </div>
  );
}
`,
    },
    ['vue'],
  );
  const vue = out.get('vue');
  assert.equal(vue?.status, 'unsupported');
  // an expression child may itself be markup held as a value, which h() children would print as text
  assert.ok(errors(vue).some((m) => /JSX outside a component \(badge\) is not converted/.test(m)), errors(vue).join('\n'));
  // a parameter named `h` would hide Vue's h()
  assert.ok(errors(vue).some((m) => /JSX outside a component \(bar\) is not converted/.test(m)), errors(vue).join('\n'));
});

// the same helpers, with icons whose props take what the helper passes (Svelte's check reads a component's props)
const CORE_SVELTE = CORE.replace('<Glyph size={size} aria-hidden="true" />', '<Glyph size={size} />');

const MENU_SVELTE = `
import { Trigger, renderIcon, triggerIcon, type Icon } from './core';
interface Option {
  id: string;
  label: string;
  icon?: Icon;
}
export default function Menu({ icon = 'auto', danger = false, options }: { icon?: 'auto' | 'none' | Icon; danger?: boolean; options: Option[] }) {
  return (
    <div>
      <Trigger icon={triggerIcon(icon, 'star')} label="More" />
      <Trigger icon={icon === 'auto' && danger ? <b>!</b> : triggerIcon(icon, 'bell')} label="Delete" />
      <ul>
        {options.map((o) => (
          <li key={o.id}>
            {renderIcon(o.icon, 14)}
            {o.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
`;

test('Svelte: a render helper exported from one file is an exported snippet with a predicate, and the importer passes it only while it renders', async () => {
  const out = await compileAll({ 'core.tsx': CORE_SVELTE, 'Entry.tsx': MENU_SVELTE }, ['svelte']);
  const svelte = out.get('svelte');
  await clean(svelte);
  const core = squash(text(svelte, 'Trigger.svelte'));
  // each helper is a top-level snippet of the file's main component, with its parameters, exported from its module script
  assert.match(core, /\{#snippet renderIcon\(icon: Icon \| undefined, size: number\)\}\{@const Glyph = ICONS\[icon as IconName\]\}/);
  assert.match(core, /\{#if typeof icon === 'function'\}\{@render icon\(\)\}\{\/if\}/);
  assert.match(core, /\{#snippet triggerIcon\(icon: 'auto' \| 'none' \| Icon, auto: IconName\)\}\{#if icon === 'none'\}\{:else\}\{@render renderIcon\(icon === 'auto' \? auto : icon, 15\)\}\{\/if\}\{\/snippet\}/);
  assert.match(core, /export \{ renderIcon, triggerIcon \};/);
  // the predicate: the helper's own tests, each return whether its value renders (the size it never reads left out)
  assert.match(core, /export function showsRenderIcon\(icon: Icon \| undefined\): boolean \{ if \(icon == null \|\| icon === false\) return false; if \(typeof icon === 'string'\) \{ const Glyph = ICONS\[icon as IconName\]; return !!Glyph; \} return typeof icon === 'function'; \}/);
  assert.match(core, /export const showsTriggerIcon = \(icon: 'auto' \| 'none' \| Icon, auto: IconName\): boolean => icon !== 'none' && showsRenderIcon\(icon === 'auto' \? auto : icon\);/);
  assert.doesNotMatch(core, /isValidElement|not converted/);
  assert.ok(svelte?.diagnostics.some((d) => d.code === 'svelte-version' && /exports snippets from its module script \(renderIcon, triggerIcon/.test(d.message)));
  const menu = squash(text(svelte, 'Menu.svelte'));
  assert.match(menu, /import Trigger, \{ renderIcon, showsTriggerIcon, triggerIcon \} from '\.\/Trigger\.svelte';/);
  // a call in markup renders the snippet
  assert.match(menu, /<li >\{@render renderIcon\(o\.icon, 14\)\}\{o\.label\}<\/li>/);
  // a call passed as a prop: a snippet passed only while the helper renders something, so `{#if icon}` sees React's value
  assert.match(menu, /<Trigger label="More" icon=\{showsTriggerIcon\(icon, 'star'\) \? iconSnippet : undefined\} \/>/);
  assert.match(menu, /\{#snippet iconSnippet\(\)\}\{@render triggerIcon\(icon, 'star'\)\}\{\/snippet\}/);
  // markup or a call: there while the test holds or the helper renders
  assert.match(menu, /icon=\{\(icon === 'auto' && danger\) \|\| showsTriggerIcon\(icon, 'bell'\) \? iconSnippet2 : undefined\}|icon=\{icon === 'auto' && danger \|\| showsTriggerIcon\(icon, 'bell'\) \? iconSnippet2 : undefined\}/);
  assert.match(menu, /\{#snippet iconSnippet2\(\)\}\{#if icon === 'auto' && danger\}<b>!<\/b >\{:else\}\{@render triggerIcon\(icon, 'bell'\)\}\{\/if\}\{\/snippet\}/);
});

test('Svelte: a render helper the same file exports and another helper calls converts in place too', async () => {
  const out = await compileAll(
    {
      'Entry.tsx': `
import type { ReactNode } from 'react';
export function badge(n: number): ReactNode {
  if (n <= 0) return null;
  return <span className="badge">{n}</span>;
}
const lead = (n: number, on: boolean) => (on ? badge(n) : null);
export default function Count({ n, on }: { n: number; on: boolean }) {
  return <p>{lead(n, on)}</p>;
}
`,
    },
    ['svelte'],
  );
  const svelte = out.get('svelte');
  await clean(svelte);
  const s = squash(text(svelte, 'Count.svelte'));
  assert.match(s, /export function showsBadge\(n: number\): boolean \{ if \(n <= 0\) return false; return true; \}/);
  assert.match(s, /export \{ badge \};/);
  // a predicate nothing reads is not written
  assert.doesNotMatch(s, /showsLead/);
  assert.match(s, /<p >\{@render lead\(n, on\)\}<\/p>/);
  assert.match(s, /\{#snippet lead\(n: number, on: boolean\)\}\{#if on\}\{@render badge\(n\)\}\{\/if\}\{\/snippet\}/);
});

test('Svelte reports a read of a render helper outside markup, and keeps the module-jsx error in a file with no component', async () => {
  const out = await compileAll(
    {
      'core.tsx': `
import type { ReactNode } from 'react';
export function bar(n: number): ReactNode {
  return <i style={{ width: n }} />;
}
`,
      'kit.tsx': `
import type { ReactNode } from 'react';
export function mark(n: number): ReactNode {
  return n > 0 ? <b>{n}</b> : null;
}
export function tag(v: ReactNode): ReactNode {
  return v ? <b>{v}</b> : v;
}
export function Box({ children }: { children?: ReactNode }) {
  return <div>{children}</div>;
}
`,
      'Entry.tsx': `
import { bar } from './core';
import { Box, mark, tag } from './kit';
export default function Count({ n }: { n: number }) {
  const shown = mark(n);
  return (
    <Box>
      {bar(n)}
      {shown}
      {tag(n)}
    </Box>
  );
}
`,
    },
    ['svelte'],
  );
  const svelte = out.get('svelte');
  assert.equal(svelte?.status, 'unsupported');
  // a .ts module has no markup to declare a snippet in
  assert.ok(errors(svelte).some((m) => /JSX outside a component \(bar\) is not converted: Svelte would declare it as a snippet of the file's main component, with a test of whether it renders, but the file has no component whose markup could declare it\./.test(m)), errors(svelte).join('\n'));
  // a snippet is no value a function returns: a read in script code has no form
  assert.ok(errors(svelte).some((m) => /Count reads the render helper mark outside markup \(in script code, an element's attribute or an argument\): Svelte declares it as a snippet/.test(m)), errors(svelte).join('\n'));
  // a helper that returns a value passed through (0 here) has no predicate: React passes 0 on, which a receiver renders
  assert.ok(errors(svelte).some((m) => /JSX outside a component \(tag\) is not converted: .* but whether it renders anything has no exact test: it returns a value it is given \(which may be a number React passes on and a receiver renders\)/.test(m)), errors(svelte).join('\n'));
});
