/**
 * More shapes of markup held in script values that have an exact template form:
 * - `list?.map((x) => <el/>)` (also `a?.b.map(…)`, also in a ternary arm): the loop where its source holds a value,
 *   nothing where it is nullish; an else arm that is itself a choice continues the chain (`v-else-if`, `{:else if}`);
 * - markup inside a module function (`(ink) => [{ art: ink ? art(gem) : undefined }]`) that reads no name the function
 *   binds is a markup value of the module;
 * - Vue: a markup value's style of literal numbers takes React's units in its render function.
 * Each converts cleanly on Vue and Svelte, compiled by the real compilers and strictly type-checked. Shapes with no
 * exact form keep an error. Also: Vue's props type takes a free name; Svelte reports a motion element held as a value,
 * motion props spread onto a motion element, and children read as text.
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
  if (r.target === 'vue' || r.target === 'svelte') {
    const problems = await typecheckWeb(r.files, r.target);
    assert.deepEqual(problems.map((p) => `${p.path}:${p.line ?? '?'} ${p.message}`), [], `${r.target} type check`);
  }
}

const squash = (s: string): string => s.replace(/\s+/g, ' ');

const OPTIONAL_MAP = `
type Pt = readonly [number, number];
interface Def { body: string[]; detail?: string[] }
export default function Hex({ solid, centers, edges, def }: { solid: boolean; centers: Pt[]; edges?: Pt[]; def: Def }) {
  return (
    <svg>
      {solid
        ? centers.map(([cx, cy]) => <polygon key={cx + '-' + cy} points={cx + ',' + cy} />)
        : edges?.map(([a, b]) => <line key={a + '-' + b} x1={a} x2={b} y1={0} y2={0} />)}
      {def.detail?.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
`;

test('an optional .map is the loop under a test that its source holds a value', async () => {
  const out = await compileAll({ 'Entry.tsx': OPTIONAL_MAP });
  const vue = out.get('vue');
  const svelte = out.get('svelte');
  await clean(vue);
  await clean(svelte);
  const v = squash(text(vue, 'Hex.vue'));
  assert.match(v, /<template v-else-if="edges != null"> <line v-for="\[a, b\] in edges"/);
  assert.match(v, /<template v-if="def\.detail != null"> <path v-for="\(d, i\) in def\.detail"/);
  const s = squash(text(svelte, 'Hex.svelte'));
  assert.match(s, /\{:else if edges != null\}\{#each edges as \[a, b\]/);
  assert.match(s, /\{#if def\.detail != null\}\{#each def\.detail as d, i/);
});

test('Vue: a module type named Props does not clash with the props type of a component', async () => {
  const src = `
import { forwardRef } from 'react';
type Props = React.ComponentPropsWithRef<'canvas'> & { manual?: boolean };
export const First = forwardRef<HTMLCanvasElement, Props>((props, ref) => <canvas ref={ref} {...props} />);
export interface SecondProps extends React.ComponentPropsWithoutRef<'button'> { label?: string }
export const Second = forwardRef<HTMLButtonElement, SecondProps>(({ label, ...rest }, ref) => <button ref={ref} {...rest}>{label}</button>);
`;
  const vue = (await compileAll({ 'Entry.tsx': src }, ['vue'])).get('vue');
  await clean(vue);
  const first = text(vue, 'First.vue');
  const alias = /type (Props\d*) = \{/.exec(first)?.[1];
  assert.ok(alias, 'a props type is declared');
  assert.equal(first.match(new RegExp(`type ${alias}\\b`, 'g'))?.length, 1, 'declared once');
  assert.match(first, new RegExp(`defineProps<${alias}>\\(\\)`));
  assert.doesNotMatch(text(vue, 'Second.vue'), /import type \{ Props \}/);
});

const DATA_FUNCTION = `
import type { ReactNode } from 'react';
function Art({ d, accent }: { d: string; accent: string }) { return <svg data-accent={accent}><path d={d} /></svg>; }
const art = (d: string) => <Art d={d} accent="red" />;
const face = (initials: string, hue: number) => <span data-hue={hue}>{initials}</span>;
interface Step { id: string; art?: ReactNode }
const steps = (ink: boolean): Step[] => [
  { id: 'a', art: ink ? art('M1 1h4') : undefined },
  { id: 'b', art: ink ? art('M2 2h4') : undefined },
];
function people(say: (w: string) => void): Step[] {
  const list: Step[] = [{ id: 'ml', art: face('ML', 300) }];
  say('built');
  return list;
}
export default function Tour({ ink }: { ink: boolean }) {
  const all = [...steps(ink), ...people(() => {})];
  return <ul>{all.map((s) => <li key={s.id}>{s.art}</li>)}</ul>;
}
`;

test('markup inside a module function that reads none of its parameters is a markup value of the module', async () => {
  const out = await compileAll({ 'Entry.tsx': DATA_FUNCTION });
  for (const target of ['vue', 'svelte'] as const) {
    const r = out.get(target);
    await clean(r);
    const all = r?.files.map((f) => f.contents).join('\n') ?? '';
    assert.match(all, /art: ink \? steps\w*Art\w* : undefined/, `${target}: the function holds the value's name`);
    assert.match(all, /art: people\w*Art\w*/, `${target}: a local array in a function declaration too`);
  }
});

test('a .flatMap returning arrays of items is a loop whose row renders them in order', async () => {
  const src = `
export default function Sent({ sent, text, email, ys, xs }: { sent: boolean; text: string; email: string; ys: number[]; xs: number[] }) {
  const doneText = (template: string) => template.split('{email}').flatMap((part, i) => (i === 0 ? [part] : [<strong key={i}>{email}</strong>, part]));
  return (
    <div>
      <p>{sent ? text.split('{email}').flatMap((part, i) => (i === 0 ? [part] : [<strong key={i}>{email.trim()}</strong>, part])) : text}</p>
      <p>{doneText(text)}</p>
      {ys.flatMap((y) => xs.map((x) => <i key={x + ':' + y}>{x * y}</i>))}
    </div>
  );
}
`;
  const out = await compileAll({ 'Entry.tsx': src });
  await clean(out.get('vue'));
  await clean(out.get('svelte'));
  const v = squash(text(out.get('vue'), 'Sent.vue'));
  assert.match(v, /<template v-for="\(part, i\) in text\.split\('\{email\}'\)"> <template v-if="i === 0">\{\{ part \}\}<\/template> <template v-else ><strong>\{\{ email\.trim\(\) \}\}<\/strong >\{\{ part \}\}<\/template >/);
  assert.match(v, /<template v-for="y in ys"> <i v-for="x in xs" :key="x \+ ':' \+ y">/);
  const s = squash(text(out.get('svelte'), 'Sent.svelte'));
  assert.match(s, /\{#each text\.split\('\{email\}'\) as part, i\}\{#if i === 0\}\{part\}\{:else\}<strong>\{email\.trim\(\)\}<\/strong>\{part\}\{\/if\}\{\/each\}/);
});

test('Vue: a .flatMap whose arrays hold elements keyed by the item is a render function (a template row has no key of its own)', async () => {
  const src = `
export default function Tiles({ items }: { items: { id: string; name: string }[] }) {
  return <div>{items.flatMap((m) => [<button key={m.id}>{m.name}</button>, <hr key={m.id + 'x'} />])}</div>;
}
`;
  const out = await compileAll({ 'Entry.tsx': src });
  // Vue writes it as a render function: the arrays and their keys are Vue children as they are React's
  const vue = out.get('vue');
  assert.equal(vue?.status, 'clean', vue?.diagnostics.map((d) => d.message).join('\n'));
  assert.match(oneLine(text(vue, 'Tiles.vue')), /items\.flatMap\(\(m(: \{ id: string; name: string \})?\) => \[ ?h\('button', \{ key: m\.id \}, \[m\.name\]\), h\('hr', \{ key: m\.id \+ 'x' \}\) ?\]\)/);
});

test('a capitalised module helper that takes text is a render helper, not a component, and module data calls it', async () => {
  const src = `
const I = (d: string) => <svg viewBox="0 0 16 16"><path d={d} /></svg>;
const ICON = { open: I('M1 1h4'), doc: I('M2 2h4') };
export default function Demo() { return <div>{ICON.doc}</div>; }
`;
  const out = await compileAll({ 'Entry.tsx': src });
  for (const target of ['vue', 'svelte'] as const) {
    const r = out.get(target);
    await clean(r);
    assert.ok(!r?.files.some((f) => /DemoI\.(vue|svelte)$/.test(f.path)), `${target}: no component file for the helper`);
    const all = r?.files.map((f) => f.contents).join('\n') ?? '';
    assert.match(all, /path[^>]*d[:=]\s*['"]M2 2h4['"]/, `${target}: the helper's markup is written with its argument`);
  }
});

test('Vue: a markup value with a style of literal numbers takes React units in its render function', async () => {
  const src = `
import type { ReactNode } from 'react';
const face = (initials: string, hue: number) => (
  <span style={{ display: 'grid', background: \`oklch(0.6 0.1 \${hue})\`, fontSize: 11, fontWeight: 600, marginTop: -2, opacity: 0 }}>{initials}</span>
);
const PEOPLE: { id: string; icon: ReactNode }[] = [{ id: 'ml', icon: face('ML', 300) }];
export default function People() { return <ul>{PEOPLE.map((p) => <li key={p.id}>{p.icon}</li>)}</ul>; }
`;
  const vue = (await compileAll({ 'Entry.tsx': src }, ['vue'])).get('vue');
  await clean(vue);
  const v = squash(text(vue, 'People.vue'));
  assert.match(v, /display: 'grid', background: `oklch\(0\.6 0\.1 \$\{300\}\)`, fontSize: '11px', fontWeight: 600, marginTop: '-2px', opacity: 0/);
});

test('markup a module function returns (not data) keeps its error even when it reads no parameter', async () => {
  const src = `
let calls = 0;
function badge() { calls += 1; return calls > 1 ? <b>again</b> : null; }
export default function B() { return <div>{badge()}</div>; }
`;
  const out = await compileAll({ 'Entry.tsx': src });
  for (const r of out.values()) assert.ok(r.diagnostics.some((d) => d.severity === 'error' && d.code === 'module-jsx'), `${r.target} reports module-jsx`);
});

test('markup inside a module function that reads a parameter keeps its error (Vue); Svelte holds it as data', async () => {
  const src = `
import type { ReactNode } from 'react';
const rows = (n: number): { el: ReactNode }[] => [{ el: <b>{n}</b> }];
export default function List() { return <ul>{rows(2).map((r, i) => <li key={i}>{r.el}</li>)}</ul>; }
`;
  const out = await compileAll({ 'Entry.tsx': src });
  const vue = out.get('vue');
  assert.ok(vue?.diagnostics.some((d) => d.severity === 'error' && (d.code === 'module-jsx' || d.code === 'jsx-in-script')), 'vue reports it');
  // Svelte (wave 3, markup-data/module-data): the element is a record built where React built it, drawn by MarkupView
  const svelte = out.get('svelte');
  assert.equal(svelte?.status, 'clean', svelte?.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  assert.match(squash(text(svelte, 'List.svelte')), /<MarkupView value=\{r\.el\} \/>/);
});

test('Svelte: a Framer Motion element picked from a table of motion elements keyed by their tags is that motion element', async () => {
  const src = `
import { motion } from 'framer-motion';
const tags = { div: motion.div, span: motion.span } as const;
export default function Dyn({ as = 'span', text }: { as?: 'div' | 'span'; text: string }) {
  const Comp = tags[as];
  return <Comp initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{text}</Comp>;
}
`;
  // wave 3 (targets/svelte/motion-table): `<svelte:element this={as}>` with the motion action; other reads of such a
  // table stay a motion-value error (svelte-module-data.test.ts)
  const svelte = (await compileAll({ 'Entry.tsx': src }, ['svelte'])).get('svelte');
  assert.ok(!svelte?.diagnostics.some((x) => x.code === 'motion-value'), 'not reported');
  assert.equal(svelte?.status, 'clean', svelte?.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  assert.match(squash(text(svelte, 'Dyn.svelte')), /<svelte:element this=\{as\} use:motionAction=/);
});

test('Svelte: motion props spread onto a motion element are reported by what the object carries', async () => {
  const src = `
import { motion } from 'framer-motion';
const animationProps = { initial: { scale: 0.8 }, animate: { scale: 1 } };
type Tap = { whileTap?: { scale: number }; title?: string };
export function Always({ label }: { label: string }) { return <motion.button {...animationProps}>{label}</motion.button>; }
export function Maybe({ label, ...rest }: { label: string } & Tap) { return <motion.button {...rest}>{label}</motion.button>; }
export function Plain({ label, ...rest }: { label: string; title?: string }) { return <motion.button {...rest} animate={{ opacity: 1 }}>{label}</motion.button>; }
`;
  const svelte = (await compileAll({ 'Entry.tsx': src }, ['svelte'])).get('svelte');
  const spread = (svelte?.diagnostics.filter((x) => x.code === 'motion-spread') ?? []).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  assert.deepEqual(spread.map((d) => [d.severity, d.line]), [['error', 5], ['warning', 6]], JSON.stringify(spread));
  assert.match(spread[0]?.message ?? '', /\{\.\.\.animationProps\} on <motion\.button> carries Framer Motion props \(initial, animate\)/);
});

test('Svelte: children typed as markup but read as text are reported where they are read', async () => {
  // (children typed `string` are a string prop on Svelte: tests/unit/svelte-text-children.test.ts)
  const src = `
export function Chars({ children }: { children: React.ReactNode }) {
  return <span>{typeof children === 'string' ? children.length : 0}</span>;
}
`;
  const svelte = (await compileAll({ 'Entry.tsx': src }, ['svelte'])).get('svelte');
  const d = svelte?.diagnostics.find((x) => x.code === 'children-value');
  assert.ok(d, 'reported');
  assert.equal(d.severity, 'error');
  assert.equal(d.line, 3);
  assert.match(d.message, /children\.length/);
});

test('Vue: an optional .map over a call is a render function (a template would read the source twice)', async () => {
  const src = `
const load = (): string[] | undefined => ['a'];
export default function List() { return <ul>{load()?.map((x) => <li key={x}>{x}</li>)}</ul>; }
`;
  const out = await compileAll({ 'Entry.tsx': src });
  // a template would read the source twice (its test, then the loop); Vue writes it as a render function, which calls
  // it once per render as React does (vue-render-fn-pieces)
  const vue = out.get('vue');
  assert.equal(vue?.status, 'clean', vue?.diagnostics.map((d) => d.message).join('\n'));
  assert.match(oneLine(text(vue, 'List.vue')), /function renderBlock\(\) \{\s*return h\(Fragment, null, \[load\(\)\?\.map\(\(x(: string)?\) => h\('li', \{ key: x \}, \[x\]\)\)\]\);/);
});

/** Output on one line as a formatter would print short calls: whitespace runs as one space, no trailing commas. */
function oneLine(code: string): string {
  return code.replace(/\s+/g, ' ').replace(/,\s*([}\])])/g, ' $1').replace(/([([]) /g, '$1').replace(/ ([)\]])/g, '$1');
}
