/**
 * Module render helpers of the renderIcon family, inside one file:
 * - a helper that tests `isValidElement(x)` renders an element value as markup (Vue `<component :is>`, Svelte
 *   `{@render}`) and the rest as text, also where Vue writes the helper in place;
 * - a branch that declares values before its markup (`if (…) { const Icon = ICONS[name as Name]; return <Icon/>; }`):
 *   a key of a module object literal is computed before the tests (it cannot throw), renamed when two branches use one
 *   name; a parameter named like a prop takes a name of its own. Svelte renders it; Vue, which writes the helper in
 *   place, has no name for a component picked from the arguments and keeps a precise error;
 * - a branch value that could throw or reads a narrowed name keeps the error.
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

const ITEM_LEAD = `
import { isValidElement, type ReactNode } from 'react';
interface Item { id: string; label: string; icon?: ReactNode; flag?: string }
function Flag({ code }: { code: string }) {
  return <b>{code}</b>;
}
function renderLead(item: Item): ReactNode {
  if (item.icon !== undefined && item.icon !== null) {
    return <span className="lead">{isValidElement(item.icon) ? item.icon : String(item.icon)}</span>;
  }
  if (item.flag) {
    return (
      <span className="lead flag">
        <Flag code={item.flag} />
      </span>
    );
  }
  return null;
}
export default function Picker({ items, selected }: { items: Item[]; selected?: Item }) {
  return (
    <div>
      {selected && renderLead(selected)}
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            {renderLead(item)}
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
`;

test('a module render helper that tests isValidElement renders an element value as markup and the rest as text', async () => {
  const out = await compileAll({ 'Entry.tsx': ITEM_LEAD });
  const vue = out.get('vue');
  const svelte = out.get('svelte');
  await clean(vue);
  await clean(svelte);
  const v = squash(text(vue, 'Picker.vue'));
  // written in place, the element value is still markup: a functional component, never printed as text
  // (under the element test it is only markup: no second test, no text arm)
  assert.match(v, /<template v-if="typeof selected\.icon === 'function'"\s*><component :is="selected\.icon" \/><\/template>/);
  assert.match(v, /<template v-if="typeof item\.icon === 'function'"\s*><component :is="item\.icon" \/><\/template>/);
  assert.match(v, /\{\{ String\(item\.icon\) \}\}/);
  assert.doesNotMatch(v, /\{\{ (selected|item)\.icon \}\}/);
  assert.doesNotMatch(v, /isValidElement/);
  const s = squash(text(svelte, 'Picker.svelte'));
  assert.match(s, /\{#snippet renderLead\(item: Item\)\}/);
  assert.match(s, /\{#if typeof item\.icon === 'function'\}\{@render item\.icon\(\)\}\{:else\}\{String\(item\.icon\)\}\{\/if\}/);
  assert.doesNotMatch(s, /isValidElement/);
});

const SPLIT_ICON = `
import { isValidElement, type ReactNode } from 'react';
function Bell({ size }: { size: number }) {
  return <svg width={size} height={size} />;
}
function Star({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 2 2" />;
}
const ICONS = { bell: Bell, star: Star };
type IconName = keyof typeof ICONS;
export type SplitIcon = 'auto' | 'none' | IconName | ReactNode;
function renderSplitIcon(icon: SplitIcon, fallback: IconName, size: number): ReactNode {
  if (icon === 'none' || icon === false || icon == null) return null;
  if (icon === 'auto') {
    const Icon = ICONS[fallback];
    return <Icon size={size} />;
  }
  if (typeof icon === 'string') {
    const Icon = ICONS[icon as IconName];
    return Icon ? <Icon size={size} /> : null;
  }
  return isValidElement(icon) ? icon : null;
}
export default function Split({ icon = 'auto', size = 14, label }: { icon?: SplitIcon; size?: number; label: string }) {
  const el = renderSplitIcon(icon, 'bell', size);
  return (
    <button type="button">
      {el}
      <span>{label}</span>
    </button>
  );
}
`;

// (until v0.2 M4 Vue refused this helper, "a component it picks from its arguments; written in place, the template has
// no name to render it by", and this test pinned the refusal; M4 writes it as a render function, so the pin is now
// that output)
test('a helper branch that picks a component from a module object: Svelte renders it as a snippet, Vue as a render function', async () => {
  const out = await compileAll({ 'Entry.tsx': SPLIT_ICON });
  const svelte = out.get('svelte');
  await clean(svelte);
  const s = squash(text(svelte, 'Split.svelte'));
  // the parameters named like props take names of their own; the second Icon is renamed; both are snippet values
  assert.match(s, /\{#snippet renderSplitIcon\(iconValue: SplitIcon, fallback: IconName, sizeValue: number\)\}\{@const Icon = ICONS\[fallback\]\}\{@const Icon2 = ICONS\[iconValue as IconName\]\}/);
  assert.match(s, /\{#if Icon2\}<Icon2 size=\{sizeValue\} \/>\{\/if\}/);
  assert.match(s, /\{#if typeof iconValue === 'function'\}\{@render iconValue\(\)\}\{\/if\}/);
  assert.match(s, /\{@render renderSplitIcon\(icon, 'bell', size\)\}/);
  const vue = out.get('vue');
  await clean(vue);
  assert.equal(vue?.status, 'clean');
  const v = squash(text(vue, 'Split.vue'));
  // the helper keeps its code; the parameters named like props take names of their own, as on Svelte
  assert.match(v, /function renderSplitIcon\(iconValue: SplitIcon, fallback: IconName, sizeValue: number\): VNode \| null \{/);
  // each picked component is rendered by the name the code gave it
  assert.match(v, /if \(iconValue === 'auto'\) \{ const Icon = ICONS\[fallback\]; return h\(Icon, \{ size: sizeValue, \}\); \}/);
  assert.match(v, /const Icon = ICONS\[iconValue as IconName\]; return h\(Fragment, null, \[ Icon \? h\(Icon, \{ size: sizeValue, \}\) : null, \]\);/);
  // an element passed in is rendered as it is
  assert.match(v, /return h\(Fragment, null, \[isVNode\(iconValue\) \? iconValue : null\]\);/);
  assert.match(v, /<component :is="renderSplitIcon\(icon, 'bell', size\)" \/><span>\{\{ label \}\}<\/span>/);
});

test('a helper branch value that could throw or reads a narrowed name keeps its error', async () => {
  const narrowed = SPLIT_ICON.replace('ICONS[icon as IconName]', 'ICONS[icon]');
  const called = SPLIT_ICON.replace('ICONS[icon as IconName]', 'pick(icon)').replace('const ICONS', 'const pick = (n: string) => ICONS[n as IconName];\nconst ICONS');
  for (const src of [narrowed, called]) {
    const out = await compileAll({ 'Entry.tsx': src });
    for (const target of ['vue', 'svelte'] as const) {
      const r = out.get(target);
      assert.equal(r?.status, 'unsupported', `${target}: ${errors(r).join(' | ')}`);
      assert.ok(errors(r).some((m) => /"renderSplitIcon" holds elements and is read here as a value/.test(m)), `${target}: ${errors(r).join(' | ')}`);
    }
  }
});
