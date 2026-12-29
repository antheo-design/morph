/**
 * JSX that lives in script: element values tested by the markup, arrays filled with elements in a loop, render helpers
 * with values of their own (and ones that render themselves), and module maps of elements. Each pattern is compiled to
 * Vue, Svelte and Angular, checked by the real compilers and the strict type check, and its emitted text is pinned.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const TARGETS: Target[] = ['vue', 'svelte', 'angular'];

async function compileOne(name: string, code: string, targets: Target[] = TARGETS): Promise<Map<Target, TargetResult>> {
  const p = tempProject({ [name]: code });
  try {
    const r = await compile(p.file(name), { targets });
    return new Map(r.targets.map((x) => [x.target, x]));
  } finally {
    p.remove();
  }
}

function file(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x: EmittedFile) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}`);
  return f.contents;
}

function codes(result: TargetResult | undefined): string[] {
  return (result?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => d.code);
}

/** Clean, validated, and through the target's real compiler. */
function assertClean(result: TargetResult | undefined): void {
  assert.ok(result, 'target compiled');
  assert.deepEqual(codes(result), [], `${result.target}: ${result.diagnostics.map((d) => d.message).join(' | ')}`);
  assert.equal(result.status, 'clean');
  assert.equal(result.validated, true);
  assertAllCompile(result.target, result.files);
}

const TESTED_ELEMENT = `
import type { ReactNode } from 'react';

function Check() {
  return <svg viewBox="0 0 16 16"><path d="M3 8l3 3 7-7" /></svg>;
}

export default function Notice({ kind, custom, title }: { kind: 'ok' | 'plain'; custom?: ReactNode; title: string }) {
  const icon = custom ?? (kind === 'ok' ? <Check /> : null);
  return (
    <div className="notice">
      {icon && <span className="notice-icon">{icon}</span>}
      <p data-bare={!icon ? '' : undefined}>{title}</p>
    </div>
  );
}
`;

test('an element value the markup tests reads as its presence (each element is true)', async () => {
  const out = await compileOne('Notice.tsx', TESTED_ELEMENT);
  for (const target of TARGETS) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'Notice.vue');
  // markup a parent passes arrives as the slot, a value as the prop: the test reads whichever was passed
  assert.match(vue, /v-if="custom \?\? \$slots\.custom \?\? \(kind === 'ok' \? true : null\)"/);
  assert.match(vue, /:data-bare="!\(custom \?\? \$slots\.custom \?\? \(kind === 'ok' \? true : null\)\) \? '' : undefined"/);
  // the name `icon` is gone: nothing reads an undeclared value
  assert.doesNotMatch(vue, /"icon|!icon|\{\{ icon/);
  const svelte = file(out.get('svelte'), 'Notice.svelte');
  assert.match(svelte, /\{#if custom \?\? \(kind === 'ok' \? true : null\)\}/);
  assert.doesNotMatch(svelte, /\{icon|#if icon|!icon/);
  const angular = file(out.get('angular'), 'notice.ts');
  assert.match(angular, /@if \(custom\(\) \?\? \(kind\(\) === 'ok' \? true : null\)\)/);
});

test('an element value read as a value (not rendered, not tested) is reported, not left undeclared', async () => {
  const out = await compileOne(
    'Labelled.tsx',
    `
export default function Labelled({ on }: { on: boolean }) {
  const mark = on ? <b>on</b> : <i>off</i>;
  return <div title={String(mark)}>{mark}</div>;
}
`,
    ['vue', 'svelte'],
  );
  for (const target of ['vue', 'svelte'] as const) {
    const r = out.get(target);
    assert.equal(r?.status, 'unsupported');
    const d = r?.diagnostics.find((x) => x.code === 'jsx-in-script');
    assert.ok(d, `${target}: jsx-in-script`);
    assert.match(d.message, /"mark" holds elements and is read here as a value/);
  }
});

const FILLED_LIST = `
import type { ReactNode } from 'react';

export default function Dots({ count = 5, speed = 1 }: { count?: number; speed?: number }) {
  const dots: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    const delay = -(i / count) * 1.2;
    dots.push(<i key={i} className="dot" style={{ animationDelay: \`\${delay / speed}s\`, opacity: (i + 1) / count }} />);
  }
  return <div className="dots" aria-label={\`\${dots.length} dots\`}>{dots}</div>;
}
`;

test('an array filled with one element per entry: the loop pushes values, the template renders the element', async () => {
  const out = await compileOne('Dots.tsx', FILLED_LIST);
  for (const target of TARGETS) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'Dots.vue');
  assert.match(vue, /const dots = computed\(\(\) => \{\s*const dots = \[\];/);
  assert.match(vue, /dots\.push\(\{\s*i,\s*delay,?\s*\}\)/);
  assert.match(vue, /<i\s+v-for="\{ i, delay \} in dots"\s+:key="i"/);
  assert.doesNotMatch(vue, /ReactNode|<i[^>]*>\s*<\/i>\s*<i/);
  const svelte = file(out.get('svelte'), 'Dots.svelte');
  assert.match(svelte, /const dots = \$derived\.by\(\(\) => \{\s*const dots = \[\];/);
  assert.match(svelte, /\{#each dots as \{ i, delay \} \(i\)\}<i/);
  const angular = file(out.get('angular'), 'dots.ts');
  assert.match(angular, /@for \(item of dots\(\); track item\.i\) \{\s*@let i = item\.i;\s*@let delay = item\.delay;/);
});

const ROW_HELPER = `
type Step = { id: string; title: string; ms?: number; done: boolean };

const clock = (ms: number) => \`\${(ms / 1000).toFixed(1)}s\`;

export default function Steps({ steps, unit = 's' }: { steps: Step[]; unit?: string }) {
  const row = (step: Step, sub: boolean) => {
    const time = step.ms !== undefined ? step.ms * (sub ? 1 : 2) : undefined;
    return (
      <div className="row" data-done={step.done ? '' : undefined}>
        <span>{step.title}</span>
        {!sub && <small>top</small>}
        {time !== undefined ? <em>{clock(time)}{unit}</em> : <em className="quiet">queued</em>}
      </div>
    );
  };
  return (
    <ol>
      {steps.map((step) => (
        <li key={step.id}>{row(step, false)}</li>
      ))}
    </ol>
  );
}
`;

test('a render helper with its own values: a Svelte snippet, written in place per loop row in Vue and Angular', async () => {
  const out = await compileOne('Steps.tsx', ROW_HELPER);
  for (const target of TARGETS) assertClean(out.get(target));
  const svelte = file(out.get('svelte'), 'Steps.svelte');
  assert.match(svelte, /\{@render row\(step, false\)\}/);
  assert.match(svelte, /\{#snippet row\(step: Step, sub: boolean\)\}\{@const time = step\.ms !== undefined \? step\.ms \* \(sub \? 1 : 2\) : undefined\}/);
  assert.match(svelte, /\{\/snippet\}/);
  // Vue: the value read twice is computed once per row, in script
  const vue = file(out.get('vue'), 'Steps.vue');
  // the literal argument settles what it decides: `sub` is false here
  assert.match(vue, /const rowTime = step\.ms !== undefined \? step\.ms \* 2 : undefined;/);
  assert.match(vue, /<\/span>\s*<small>top<\/small>/);
  assert.match(vue, /v-if="row\.rowTime !== undefined"/);
  assert.doesNotMatch(vue, /\brow\(/);
  const angular = file(out.get('angular'), 'steps.ts');
  assert.match(angular, /@let rowTime = step\.ms !== undefined \? step\.ms \* 2 : undefined;/);
});

const TREE_HELPER = `
type Node = { id: string; label: string; children?: Node[] };

export default function Tree({ nodes }: { nodes: Node[] }) {
  const item = (node: Node, depth: number) => {
    const pad = depth * 12;
    return (
      <li key={node.id} style={{ paddingLeft: pad }}>
        {node.label}
        {node.children?.length ? <ul>{node.children.map((c) => item(c, depth + 1))}</ul> : null}
      </li>
    );
  };
  return <ul className="tree">{nodes.map((n) => item(n, 0))}</ul>;
}
`;

test('a render helper that renders itself: a recursive Svelte snippet, a Vue render function calling itself, an Angular class function returning bank values (M4)', async () => {
  const out = await compileOne('Tree.tsx', TREE_HELPER);
  assertClean(out.get('svelte'));
  assertClean(out.get('vue'));
  const vue = file(out.get('vue'), 'Tree.vue');
  assert.match(vue, /function item\(node: Node, depth: number\): VNode \| null \{/);
  assert.match(vue, /node\.children\.map\(\(c\) => item\(c, depth \+ 1\)\)/);
  assert.match(vue, /<component :is="item\(n, 0\)" \/>/);
  const svelte = file(out.get('svelte'), 'Tree.svelte');
  assert.match(svelte, /\{#snippet item\(node: Node, depth: number\)\}\{@const pad = depth \* 12\}/);
  assert.match(svelte, /\{@render item\(c, depth \+ 1\)\}/);
  assert.match(svelte, /\{@render item\(n, 0\)\}/);
  // M4: on Angular the helper stays a function of the class whose elements are bank values, each call drawn by the
  // directive (bank/kept.ts keepTreeHelpers)
  assertClean(out.get('angular'));
  const ng = file(out.get('angular'), 'tree.ts');
  assert.match(ng, /protected readonly item = \(node: Node, depth: number\) => \{/);
  assert.match(ng, /<ng-container \[morphNode\]="item\(c, depth \+ 1\)" \/>/);
  assert.match(ng, /<ng-container \[morphNode\]="item\(n, 0\)" \/>/);
});

test('a render helper whose value is read twice, called outside a loop: a snippet in Svelte, a Vue render function (M4)', async () => {
  const out = await compileOne(
    'Badge.tsx',
    `
export default function Badge({ n, label }: { n: number; label: string }) {
  const badge = (value: number) => {
    const text = value > 99 ? '99+' : String(value);
    return <span className="badge" title={text}>{text}</span>;
  };
  return <button type="button">{label}{badge(n)}</button>;
}
`,
    ['vue', 'svelte'],
  );
  assertClean(out.get('svelte'));
  assert.match(file(out.get('svelte'), 'Badge.svelte'), /\{#snippet badge\(value: number\)\}\{@const text = value > 99 \? '99\+' : String\(value\)\}/);
  // M4: the helper the template cannot write in place is drawn by a render function, its value computed once per call
  assertClean(out.get('vue'));
  const vue = file(out.get('vue'), 'Badge.vue');
  assert.match(vue, /function badge\(value: number\): VNode \| null \{\s*const text = value > 99 \? '99\+' : String\(value\);/);
  assert.match(vue, /<component :is="badge\(n\)" \/>/);
});

test('a module map of elements with an entry that renders nothing: one branch per element', async () => {
  const out = await compileOne(
    'Status.tsx',
    `
type State = 'idle' | 'busy' | 'done';
const ICON: Record<State, JSX.Element | null> = {
  idle: null,
  busy: <span className="spin" />,
  done: <svg viewBox="0 0 8 8"><path d="M1 4l2 2 4-4" /></svg>,
};

export default function Status({ state }: { state: State }) {
  return <span className="status">{ICON[state]}{state}</span>;
}
`,
  );
  for (const target of TARGETS) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'Status.vue');
  assert.match(vue, /v-if="state === 'busy'"/);
  assert.match(vue, /v-else-if="state === 'done'"/);
  assert.doesNotMatch(vue, /ICON/);
  const svelte = file(out.get('svelte'), 'Status.svelte');
  assert.match(svelte, /\{#if state === 'busy'\}<span class="spin"\s*><\/span\s*>\{:else if state === 'done'\}<svg/);
  assert.doesNotMatch(svelte, /ICON/);
});

test('a value that holds a component (not an element) stays a component reference', async () => {
  const out = await compileOne(
    'Toggle.tsx',
    `
function Up() {
  return <svg viewBox="0 0 8 8"><path d="M1 6l3-3 3 3" /></svg>;
}
function Down() {
  return <svg viewBox="0 0 8 8"><path d="M1 2l3 3 3-3" /></svg>;
}

export default function Toggle({ open }: { open: boolean }) {
  const Icon = open ? Up : Down;
  return <button type="button" aria-expanded={open}><Icon /></button>;
}
`,
    ['vue', 'svelte'],
  );
  for (const target of ['vue', 'svelte'] as const) assertClean(out.get(target));
  assert.match(file(out.get('vue'), 'Toggle.vue'), /<component :is="Icon" \/>/);
  assert.match(file(out.get('svelte'), 'Toggle.svelte'), /<Icon\s*\/>/);
});

test('a switch whose every case returns markup: one branch per case, the default last', async () => {
  const out = await compileOne(
    'Flag.tsx',
    `
export default function Flag({ code }: { code: 'fi' | 'dk' | 'se' }) {
  switch (code) {
    case 'fi':
      return <svg viewBox="0 0 20 14"><rect width="20" height="14" fill="#fff" /></svg>;
    case 'dk':
    case 'se':
      return <svg viewBox="0 0 20 14"><rect width="20" height="14" fill="#c00" /></svg>;
    default:
      return null;
  }
}
`,
  );
  for (const target of TARGETS) assertClean(out.get(target));
  const vue = file(out.get('vue'), 'Flag.vue');
  assert.match(vue, /<svg v-if="code === 'fi'"/);
  assert.match(vue, /<svg v-else-if="code === 'dk' \|\| code === 'se'"/);
  const svelte = file(out.get('svelte'), 'Flag.svelte');
  assert.match(svelte, /\{#if code === 'fi'\}<svg/);
  assert.match(svelte, /\{:else if code === 'dk' \|\| code === 'se'\}<svg/);
});

test('a module helper with early returns, called in a loop: a snippet in Svelte, written per row in Vue', async () => {
  const out = await compileOne(
    'Leads.tsx',
    `
type Lead = { id: string; name: string; mark?: 'star' | 'dot' };

function leadMark(lead: Lead) {
  if (!lead.mark) return null;
  if (lead.mark === 'star') return <svg className="mark" viewBox="0 0 8 8"><path d="M4 0l1 3h3L5 5l1 3-2-2-2 2 1-3-3-2h3z" /></svg>;
  return <span className="mark dot" />;
}

export default function Leads({ leads }: { leads: Lead[] }) {
  return (
    <ul>
      {leads.map((lead) => (
        <li key={lead.id}>
          {leadMark(lead)}
          {lead.name}
        </li>
      ))}
    </ul>
  );
}
`,
  );
  for (const target of TARGETS) assertClean(out.get(target));
  for (const target of TARGETS) assert.ok(!out.get(target)?.diagnostics.some((d) => d.code === 'module-jsx'));
  const svelte = file(out.get('svelte'), 'Leads.svelte');
  assert.match(svelte, /\{@render leadMark\(lead\)\}/);
  // the branch that renders nothing is gone: the ones after it take its negation
  assert.match(svelte, /\{#snippet leadMark\(lead: Lead\)\}\{#if lead\.mark && lead\.mark === 'star'\}<svg/);
  const vue = file(out.get('vue'), 'Leads.vue');
  assert.match(vue, /<svg v-if="lead\.mark && lead\.mark === 'star'" class="mark"/);
  assert.match(vue, /<span v-else-if="lead\.mark" class="mark dot"><\/span>/);
  assert.doesNotMatch(vue, /leadMark/);
});
