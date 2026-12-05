/**
 * Emitter defects seen in real output, each pinned by the smallest React source that showed it: effect timing in Vue,
 * a Svelte component's declared props, another name for a component, React's element test, a binding named like a
 * Svelte rune, member rewriting inside an Angular type, Angular state taken from an input, a <select>'s defaultValue
 * through a Vue spread, and Angular hosts under child-spacing utilities.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile as compileSvelte } from 'svelte/compiler';
import { compile } from '../../src/index.js';
import type { EmittedFile, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileFiles(files: Record<string, string>, entry: string, targets: Target[]): Promise<Map<Target, TargetResult>> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets });
    return new Map(r.targets.map((x) => [x.target, x]));
  } finally {
    p.remove();
  }
}

function file(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x: EmittedFile) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}: ${result?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function codes(result: TargetResult | undefined): string[] {
  return (result?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => d.code);
}

function assertClean(result: TargetResult | undefined): void {
  assert.ok(result, 'target compiled');
  assert.deepEqual(codes(result), [], `${result.target}: ${result.diagnostics.map((d) => d.message).join(' | ')}`);
  assert.equal(result.validated, true);
  assertAllCompile(result.target, result.files);
}

test('Vue: an effect with dependencies re-runs after the DOM update (flush post), as useEffect and useLayoutEffect do', async () => {
  const source = [
    "import { useEffect, useLayoutEffect, useRef, useState } from 'react';",
    'export function Measure({ text }: { text: string }) {',
    '  const box = useRef<HTMLSpanElement>(null);',
    '  const [width, setWidth] = useState(0);',
    '  const [seen, setSeen] = useState(0);',
    '  useLayoutEffect(() => { setWidth(box.current?.offsetWidth ?? 0); }, [text]);',
    '  useEffect(() => { setSeen((n) => n + 1); }, [text]);',
    '  return <span ref={box} data-width={width} data-seen={seen}>{text}</span>;',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Measure.tsx': source }, 'Measure.tsx', ['vue']);
  const vue = file(r.get('vue'), 'Measure.vue');
  const watches = [...vue.matchAll(/watch\(\s*\(\) => text,[\s\S]*?\{\s*immediate: true,\s*flush: 'post',?\s*\}/g)];
  assert.equal(watches.length, 2, vue);
  assert.doesNotMatch(vue, /flush: 'pre'/);
  assertClean(r.get('vue'));
});

test('Svelte: a component that reads none of its props still declares them, and an unread $bindable stays bindable', async () => {
  const source = [
    "import { forwardRef } from 'react';",
    'export interface BadgeProps { label?: string; tone?: "a" | "b" }',
    'export function Badge({ label, tone }: BadgeProps) {',
    '  return <span className="badge">new</span>;',
    '}',
    'export const Field = forwardRef<HTMLInputElement, { hint?: string }>(({ hint }, ref) => <input placeholder="x" />);',
  ].join('\n');
  const r = await compileFiles({ 'Badge.tsx': source }, 'Badge.tsx', ['svelte']);
  const badge = file(r.get('svelte'), 'Badge.svelte');
  assert.match(badge, /let \{\}: Props = \$props\(\);/, badge);
  assert.match(badge, /type Props = \{\s*label\?: string;\s*tone\?: 'a' \| 'b';\s*\};/);
  const field = file(r.get('svelte'), 'Field.svelte');
  assert.match(field, /let \{ ref = \$bindable\(null\) \}: Props = \$props\(\);/, field);
  assertAllCompile('svelte', r.get('svelte')?.files ?? []);
});

test('another name for a component (export const Alias = Component) is the component file, never a statement reading it', async () => {
  const files = {
    'Spill.tsx': "export function Spill({ n }: { n: number }) { return <div className=\"spill\">{n}</div>; }\nexport const SpillCard = Spill;\n",
    'Page.tsx': "import { SpillCard } from './Spill';\nexport default function Page() { return <main><SpillCard n={2} /></main>; }\n",
  };
  const r = await compileFiles(files, 'Page.tsx', ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte'] as const) {
    const result = r.get(target);
    const spill = file(result, target === 'vue' ? 'Spill.vue' : 'Spill.svelte');
    assert.doesNotMatch(spill, /SpillCard/, `${target}: ${spill}`);
    const page = file(result, target === 'vue' ? 'Page.vue' : 'Page.svelte');
    assert.match(page, new RegExp(`import SpillCard from '\\./Spill\\.${target}'`), page);
    assertClean(result);
  }
  const angular = file(r.get('angular'), 'spill.ts');
  const klass = angular.indexOf('export class Spill');
  const alias = angular.indexOf('export const SpillCard = Spill;');
  assert.ok(klass >= 0 && alias > klass, angular);
  assertClean(r.get('angular'));
});

const ELEMENT_TEST = [
  "import { isValidElement, type ReactNode } from 'react';",
  "type Art = ReactNode | Partial<Record<'list' | 'done', ReactNode>>;",
  'export function Panel({ art, done }: { art?: Art; done: boolean }) {',
  "  const picture = art && typeof art === 'object' && !isValidElement(art) && !Array.isArray(art) ? (art as Partial<Record<'list' | 'done', ReactNode>>)[done ? 'done' : 'list'] : (art as ReactNode);",
  '  return <div className="panel">{picture}</div>;',
  '}',
].join('\n');

test("React's isValidElement becomes the target's element test, never a bare name", async () => {
  const r = await compileFiles({ 'Panel.tsx': ELEMENT_TEST }, 'Panel.tsx', ['vue', 'svelte', 'angular']);
  const vue = file(r.get('vue'), 'Panel.vue');
  // a markup value is a functional component in Vue (a function), as the template's own test reads it; isVNode would miss it
  assert.match(vue, /!\(typeof art === 'function'\)/, vue);
  assert.doesNotMatch(vue, /isVNode/);
  const svelte = file(r.get('svelte'), 'Panel.svelte');
  assert.match(svelte, /!\(typeof art === 'function'\)/, svelte);
  const angular = file(r.get('angular'), 'panel.ts');
  // Angular holds markup as a template: the receiver tells it apart by its class, and nothing is left to warn about
  assert.match(angular, /!\(art instanceof TemplateRef\)/, angular);
  assert.ok(!r.get('angular')?.diagnostics.some((d) => d.code === 'react-element-test'), angular);
  for (const [target, result] of r) {
    assert.ok(!result.files.some((f) => /\bisValidElement\b/.test(f.contents)), `${target} still names isValidElement`);
    assert.ok(!result.diagnostics.some((d) => d.code === 'type-error'), `${target}: ${result.diagnostics.map((d) => d.message).join(' | ')}`);
    assertAllCompile(target, result.files);
  }
});

test('a React runtime value with no counterpart (cloneElement) is reported where the component calls it', async () => {
  const source = [
    "import { cloneElement, type ReactElement } from 'react';",
    'export function Wrap({ child }: { child: ReactElement<{ className?: string }> }) {',
    "  const tagged = cloneElement(child, { className: 'tagged' });",
    '  return <div>{tagged}</div>;',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Wrap.tsx': source }, 'Wrap.tsx', ['vue', 'svelte', 'angular']);
  for (const [target, result] of r) {
    const d = result.diagnostics.find((x) => x.code === 'react-runtime');
    assert.ok(d, `${target}: ${result.diagnostics.map((x) => x.code).join(', ')}`);
    assert.equal(d.severity, 'error');
    assert.match(d.message, /cloneElement/);
    assert.equal(d.line, 3);
    assert.equal(result.status, 'unsupported');
  }
});

test('Svelte: a binding named like a rune (state) is renamed, so $state stays the rune', async () => {
  const source = [
    "import { useState } from 'react';",
    "type Step = { status: 'done' | 'failed' };",
    "function runState(steps: Step[]) { return steps.some((s) => s.status === 'failed') ? 'failed' : 'done'; }",
    'export function Trail({ steps }: { steps: Step[] }) {',
    '  const [open, setOpen] = useState(false);',
    '  const state = runState(steps);',
    '  const label = { state }.state.toUpperCase();',
    '  return <button data-state={state} aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>;',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Trail.tsx': source }, 'Trail.tsx', ['svelte']);
  const result = r.get('svelte');
  const svelte = file(result, 'Trail.svelte');
  assert.match(svelte, /const stateValue = \$derived\(runState\(steps\)\);/, svelte);
  assert.match(svelte, /\{\s*state: stateValue,?\s*\}\.state/);
  assert.match(svelte, /data-state=\{stateValue\}/);
  assert.match(svelte, /let open = \$state\(false\);/);
  const warnings = compileSvelte(svelte, { runes: true, filename: 'Trail.svelte' }).warnings.map((w) => w.code);
  assert.deepEqual(warnings, []);
  assertClean(result);
});

test('Svelte: a module-level name like a rune the component uses is reported, not left to subscribe to a store', async () => {
  const source = [
    "import { useState } from 'react';",
    'export const state = { ready: true };',
    'export function Ready() {',
    '  const [on, setOn] = useState(state.ready);',
    "  return <button onClick={() => setOn(!on)}>{on ? 'on' : 'off'}</button>;",
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Ready.tsx': source }, 'Ready.tsx', ['svelte']);
  const d = r.get('svelte')?.diagnostics.find((x) => x.code === 'svelte-rune-name');
  assert.ok(d, r.get('svelte')?.diagnostics.map((x) => x.code).join(', '));
  assert.equal(d.severity, 'error');
});

test('Angular: a name inside a type literal is never rewritten to a member', async () => {
  const source = [
    "import { useState } from 'react';",
    'export function Ask() {',
    "  const [answering, setAnswering] = useState<{ id: string; answer: 'yes' | 'no' } | null>(null);",
    "  const answer = (kind: 'yes' | 'no') => setAnswering({ id: 'q', answer: kind });",
    "  return <button onClick={() => answer('yes')}>{answering?.answer ?? 'ask'}</button>;",
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Ask.tsx': source }, 'Ask.tsx', ['angular']);
  const angular = file(r.get('angular'), 'ask.ts');
  assert.doesNotMatch(angular, /this\.answer:/, angular);
  assert.match(angular, /answer: 'yes' \| 'no';/);
  assertClean(r.get('angular'));
});

test('Angular: state taken from an input takes its value once the inputs are set, and never resets', async () => {
  const source = [
    "import { useState } from 'react';",
    'export function Pager({ defaultPage = 1, total }: { defaultPage?: number; total: number }) {',
    '  const [page, setPage] = useState(defaultPage);',
    '  const [seen, setSeen] = useState(0);',
    '  return <button onClick={() => { setPage((p) => (p % total) + 1); setSeen(seen + 1); }}>{page}/{seen}</button>;',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Pager.tsx': source }, 'Pager.tsx', ['angular']);
  const angular = file(r.get('angular'), 'pager.ts');
  assert.match(angular, /page = linkedSignal\(\(\) => untracked\(\(\) => this\.defaultPage\(\)\)\);/, angular);
  assert.match(angular, /seen = signal\(0\);/);
  assertClean(r.get('angular'));
});

test("Vue: a spread onto a <select> carries React's defaultValue as the value Vue sets", async () => {
  const source = [
    "import type { SelectHTMLAttributes } from 'react';",
    'export function Pick({ options, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { options: string[] }) {',
    '  return (',
    '    <div {...props}>',
    '      <select {...props}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Pick.tsx': source }, 'Pick.tsx', ['vue']);
  const vue = file(r.get('vue'), 'Pick.vue');
  // every declared prop is named, so the rest is the attributes alone
  assert.match(vue, /<select v-bind="selectDefault\(attrs\)"/, vue);
  assert.match(vue, /<div v-bind="attrs"/);
  assert.doesNotMatch(vue, /propsDeclared/);
  assert.equal([...vue.matchAll(/function selectDefault\(/g)].length, 1);
  assertClean(r.get('vue'));
});

test('Angular: a child component under space-y or divide utilities is reported (its display: contents host takes no margin)', async () => {
  const files = {
    'Title.tsx': 'export function Title({ text }: { text: string }) { return <h3 className="title">{text}</h3>; }\n',
    'Head.tsx': "import { Title } from './Title';\nexport function Head() { return <div className=\"space-y-1\"><Title text=\"a\" /><p>b</p></div>; }\n",
  };
  const r = await compileFiles(files, 'Head.tsx', ['angular', 'vue']);
  // (M5: Title has one static root element, so on Angular it is that element (`h3[uiTitle]`): the margin reaches it as
  // in React and there is nothing to report)
  assert.ok(!r.get('angular')?.diagnostics.some((x) => x.code === 'angular-host-spacing'), r.get('angular')?.diagnostics.map((x) => x.code).join(', '));
  assert.ok(r.get('angular')?.diagnostics.some((x) => x.code === 'angular-hostless' && /^Title /.test(x.message)));
  // a child that keeps its display: contents host (a root chosen by a condition) is still reported
  const kept = await compileFiles({ ...files, 'Title.tsx': 'export function Title({ text }: { text: string }) { return text ? <h3 className="title">{text}</h3> : <hr />; }\n' }, 'Head.tsx', ['angular', 'vue']);
  const d = kept.get('angular')?.diagnostics.find((x) => x.code === 'angular-host-spacing');
  assert.ok(d, kept.get('angular')?.diagnostics.map((x) => x.code).join(', '));
  assert.match(d.message, /space-y-1/);
  assert.match(d.message, /<Title>/);
  assert.ok(!r.get('vue')?.diagnostics.some((x) => x.code === 'angular-host-spacing'));
});
