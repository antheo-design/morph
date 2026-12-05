/**
 * Night of 4 Dec (VS6), Vue and Svelte:
 * - a kept render helper (`cell`, built in statements: a switch with locals) that calls another render helper of the
 *   component (`quiet`, which only that helper calls, so lowering keeps it nowhere else: KeptMarkup `calls`) is written
 *   with the one it calls (Vue: both setup functions written with h(); Svelte: both script functions building records);
 * - Svelte: a key on an element nested in an element built in script code (`<span key={r.status}>` inside the helper's
 *   markup) is a `{#key}` in the site's snippet, as React remounts that element when the key changes;
 * - `ref={undefined}` (a component written in place whose caller passes no ref prop) attaches nothing, where the output
 *   used to call `undefined(el)` when the element mounted;
 * - a prop typed by an interface imported from another file (`header?: ReactNode` in types.ts) renders as a slot or
 *   snippet, so markup a caller passes for it is rendered (it was refused as slot-prop: lowering gave it the kind
 *   'value'), and Vue maps React's types of such members as their file does (no `import type { ReactNode } from './types'`).
 * Every file passes the real compilers and the strict type check inside `compile`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function both(files: Record<string, string>, entry: string): Promise<{ vue: TargetResult; svelte: TargetResult }> {
  const proj = tempProject(files);
  try {
    const r = await compile(proj.file(entry), { targets: ['vue', 'svelte'] });
    const vue = r.targets.find((x) => x.target === 'vue');
    const svelte = r.targets.find((x) => x.target === 'svelte');
    assert.ok(vue && svelte);
    return { vue, svelte };
  } finally {
    proj.remove();
  }
}

const problems = (r: TargetResult): string => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}: ${d.message}`).join('\n');
const fileOf = (r: TargetResult, suffix: string): string => r.files.find((f) => f.path.endsWith(suffix))?.contents ?? '';

const TABLE = `import { useState, type Ref } from 'react';

type Col = 'name' | 'amount' | 'status' | 'tags';
interface Row { id: string; name: string; amount: number; status: 'paid' | 'late'; tags?: string[] }

function Check({ inputRef, checked, label, onChange }: { inputRef?: Ref<HTMLInputElement>; checked: boolean; label: string; onChange: () => void }) {
  return (
    <label>
      <input ref={inputRef} type="checkbox" checked={checked} aria-label={label} onChange={onChange} />
    </label>
  );
}

export function Table({ rows }: { rows: Row[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const quiet = (n: number) =>
    money.formatToParts(n).map((p, i) => (p.type === 'currency' ? <span key={i} className="unit">{p.value}</span> : p.value));
  const cell = (r: Row, c: Col) => {
    switch (c) {
      case 'name':
        return <b>{r.name}</b>;
      case 'amount':
        return <span className="amt">{quiet(r.amount)}</span>;
      case 'status':
        return (
          <span data-s={r.status}>
            <span key={r.status}>{r.status}</span>
          </span>
        );
      case 'tags': {
        const tags = r.tags ?? [];
        if (!tags.length) return null;
        return <span title={tags.join(', ')}>{tags.slice(0, 2).join(', ')}</span>;
      }
    }
  };
  const cols: Col[] = ['name', 'amount', 'status', 'tags'];
  return (
    <table>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>
              <Check checked={picked.includes(r.id)} label={r.name} onChange={() => setPicked([...picked, r.id])} />
            </td>
            {cols.map((c) => (
              <td key={c}>{cell(r, c)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
`;

test('a kept render helper that calls another render helper is written with it, on Vue and Svelte', async () => {
  const { vue, svelte } = await both({ 'Table.tsx': TABLE }, 'Table.tsx');
  assert.equal(vue.status, 'clean', problems(vue));
  assert.equal(svelte.status, 'clean', problems(svelte));
  const v = fileOf(vue, 'Table.vue');
  // both helpers are setup functions written with h(); the one called renders as a child of the other
  assert.match(v, /function quiet\(n: number\) \{/);
  assert.match(v, /function cell\(r: Row, c: Col\) \{/);
  assert.match(v, /quiet\(r\.amount\)/);
  assert.match(v, /<component :is="cell\(r, c\)" \/>/);
  const s = fileOf(svelte, 'Table.svelte');
  // both are script functions building records; MarkupView draws the value
  assert.match(s, /const quiet = \(n: number\) =>/);
  assert.match(s, /const cell = \(r: Row, c: Col\) =>/);
  assert.match(s, /<MarkupView value=\{cell\(r, c\)\} \/>/);
});

test('Svelte: a key nested in an element built in script code is a {#key} in its snippet, its value a field of the record', async () => {
  const { svelte } = await both({ 'Table.tsx': TABLE }, 'Table.tsx');
  const s = fileOf(svelte, 'Table.svelte');
  assert.match(s, /keyValue: r\.status/);
  assert.match(s, /\{#key el\.keyValue\}<span>\{el\.child\}<\/span>\{\/key\}/);
});

test('ref={undefined} on an element of a component written in place attaches nothing (no call of undefined)', async () => {
  const { vue, svelte } = await both({ 'Table.tsx': TABLE }, 'Table.tsx');
  const v = fileOf(vue, 'Table.vue');
  const s = fileOf(svelte, 'Table.svelte');
  assert.doesNotMatch(v, /undefined\(el/);
  assert.doesNotMatch(s, /= undefined; set\(node\)/);
  assert.match(v, /<input\s+type="checkbox"/);
});

test('a helper that reads the other helper as a value (not where it renders) keeps its error', async () => {
  const code = TABLE.replace('return <span className="amt">{quiet(r.amount)}</span>;', 'return <span className="amt">{quiet(r.amount).length}</span>;');
  const { vue } = await both({ 'Table.tsx': code }, 'Table.tsx');
  assert.equal(vue.status, 'unsupported');
  assert.ok(vue.diagnostics.some((d) => d.code === 'jsx-in-script' && d.message.includes('"cell"')), problems(vue));
});

const TYPES = `import type { ReactNode } from 'react';
export interface PanelProps {
  title: string;
  header?: ReactNode;
  footer?: ReactNode;
}
`;
const PANEL = `import type { PanelProps } from './types';
export function Panel({ title, header, footer }: PanelProps) {
  return (
    <section>
      {header !== undefined && <div className="hd">{header}</div>}
      <h2>{title}</h2>
      {footer}
    </section>
  );
}
`;
const DEMO = `import { useState } from 'react';
import { Panel } from './Panel';
export function Demo() {
  const [n, setN] = useState(0);
  return (
    <div>
      <Panel title="Counter" header={<em>Count {n}</em>} footer={<p>{n % 2 ? 'odd' : 'even'}</p>} />
      <Panel title="Plain" />
      <button type="button" onClick={() => setN(n + 1)}>more</button>
    </div>
  );
}
`;

test('a markup prop declared by an imported props interface renders as a slot (Vue) or snippet (Svelte)', async () => {
  const { vue, svelte } = await both({ 'types.ts': TYPES, 'Panel.tsx': PANEL, 'Demo.tsx': DEMO }, 'Demo.tsx');
  assert.equal(vue.status, 'clean', problems(vue));
  assert.equal(svelte.status, 'clean', problems(svelte));
  const panel = fileOf(vue, 'Panel.vue');
  assert.match(panel, /<slot name="header"/);
  assert.match(panel, /v-if="\(header \?\? \$slots\.header\) !== undefined"/);
  // React's node type of the imported member is Vue's, never imported from the file that declares the interface
  assert.doesNotMatch(panel, /import type \{[^}]*ReactNode[^}]*\} from '\.\/types'/);
  assert.match(fileOf(vue, 'Demo.vue'), /<template #header>/);
  const sPanel = fileOf(svelte, 'Panel.svelte');
  assert.match(sPanel, /\{@render header\(\)\}|\{@render header\?\.\(\)\}/);
  assert.match(fileOf(svelte, 'Demo.svelte'), /\{#snippet header\(\)\}/);
});

test('the same prop typed as text in the imported interface stays a value: markup passed to it is still refused', async () => {
  const types = TYPES.replace('header?: ReactNode;', 'header?: string;');
  const demo = DEMO.replace('footer={<p>{n % 2 ? \'odd\' : \'even\'}</p>}', '');
  const { vue, svelte } = await both({ 'types.ts': types, 'Panel.tsx': PANEL, 'Demo.tsx': demo }, 'Demo.tsx');
  assert.ok(vue.diagnostics.some((d) => d.code === 'slot-prop'), problems(vue));
  assert.ok(svelte.diagnostics.some((d) => d.code === 'slot-prop'), problems(svelte));
});

const CONTROLLED = `import { useLayoutEffect, useRef, useState, type Ref } from 'react';

function useValue<T>(value: T | undefined, initial: T, onChange?: (v: T) => void) {
  const [own, setOwn] = useState(initial);
  const set = (v: T) => {
    if (value === undefined) setOwn(v);
    onChange?.(v);
  };
  return [value === undefined ? own : value, set] as const;
}

function Check({ inputRef, checked, onChange }: { inputRef?: Ref<HTMLInputElement>; checked: boolean; onChange: () => void }) {
  return <input ref={inputRef} type="checkbox" checked={checked} onChange={onChange} />;
}

export function Picker({ items, picked: pickedIn, onPickedChange }: { items: string[]; picked?: string[]; onPickedChange?: (p: string[]) => void }) {
  const [picked, setPicked] = useValue(pickedIn, [] as string[], onPickedChange);
  const all = useRef<HTMLInputElement>(null);
  const every = items.length > 0 && items.every((i) => picked.includes(i));
  const some = items.some((i) => picked.includes(i));
  useLayoutEffect(() => {
    if (all.current) all.current.indeterminate = some && !every;
  });
  const focusAll = () => all.current?.focus();
  const toggle = (i: string) => {
    setPicked(picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]);
    focusAll();
  };
  return (
    <div>
      <Check inputRef={all} checked={every} onChange={() => setPicked(every ? [] : items)} />
      {items.map((i) => (
        <button key={i} type="button" onClick={() => toggle(i)}>
          {i}
        </button>
      ))}
    </div>
  );
}
`;

test('Svelte: a layout effect runs after the DOM update ($effect), as useLayoutEffect does', async () => {
  const { svelte } = await both({ 'Picker.tsx': CONTROLLED }, 'Picker.tsx');
  assert.equal(svelte.status, 'clean', problems(svelte));
  const s = fileOf(svelte, 'Picker.svelte');
  assert.match(s, /\$effect\(\(\) => \{\s*if \(all\.current\) all\.current\.indeterminate = some && !every;/);
  assert.doesNotMatch(s, /\$effect\.pre/);
});

test('Svelte: a hook that returns a tuple its code keeps in a derived value hands each member through a getter', async () => {
  const { svelte } = await both({ 'Picker.tsx': CONTROLLED }, 'Picker.tsx');
  const s = fileOf(svelte, 'Picker.svelte');
  // the callers read value[0] and value[1]: both are there, never `{ value }`
  assert.match(s, /get 0\(\) \{\s*return \w+\[0\];\s*\}/);
  assert.match(s, /get 1\(\) \{\s*return \w+\[1\];\s*\}/);
  assert.match(s, /\$derived\(\w+\[0\]\)/);
});

test('Vue: a ref object the setup keeps as { current } (it escapes) is filled by a function ref on the element', async () => {
  const { vue } = await both({ 'Picker.tsx': CONTROLLED }, 'Picker.tsx');
  assert.equal(vue.status, 'clean', problems(vue));
  const v = fileOf(vue, 'Picker.vue');
  if (/const all: \{/.test(v)) {
    assert.match(v, /:ref="\(el\) => \(all\.current = el as HTMLInputElement \| null\)"/);
    assert.doesNotMatch(v, /ref="all"/);
  } else assert.match(v, /ref="all"/);
});

// verify fixture NOTES/vs6/fx/fit (React against Svelte, threshold 0.1): `$effect.pre` 37.83% / 48.99% on the grow and
// shrink steps (it measured the DOM before the update), `$effect` 100% on idle and all three steps
const FIT = `import { useLayoutEffect, useRef, useState } from 'react';
export function Fit() {
  const [label, setLabel] = useState('Short');
  const text = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (text.current) setW(text.current.offsetWidth);
  }, [label]);
  return (
    <div>
      <span ref={text}>{label}</span>
      <div style={{ height: 12, width: w }} />
      <button type="button" onClick={() => setLabel(label === 'Short' ? 'A much longer label here' : 'Short')}>grow</button>
    </div>
  );
}
`;

test('Svelte: a layout effect that measures the DOM after an update is $effect (after the DOM update), not $effect.pre', async () => {
  const { svelte } = await both({ 'Fit.tsx': FIT }, 'Fit.tsx');
  assert.equal(svelte.status, 'clean', problems(svelte));
  const s = fileOf(svelte, 'Fit.svelte');
  assert.match(s, /\$effect\(\(\) => \{\s*label;\s*return untrack\(\(\) => \{\s*if \(text\) w = text\.offsetWidth;/);
  assert.doesNotMatch(s, /\$effect\.pre/);
});

const ORDER = (passiveReads: string): string => `import { useEffect, useLayoutEffect, useRef, useState } from 'react';
export function Order() {
  const box = useRef<HTMLDivElement>(null);
  const width = useRef(0);
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    ${passiveReads}
  }, []);
  useLayoutEffect(() => {
    if (box.current) width.current = box.current.offsetWidth;
  }, []);
  return <div ref={box}>{seen}</div>;
}
`;

// verify fixture NOTES/vs6/fx/order (effects append their names to a log the page shows; both kinds interleaved, with
// and without deps, two re-renders): registered in source order 99.75% / 78.92% / 79.59%, layout effects first 100% x3
test('Svelte: layout effects are registered before the useEffects written ahead of them, each kind in source order', async () => {
  const { svelte } = await both({ 'Order.tsx': ORDER('setSeen(width.current);') }, 'Order.tsx');
  assert.equal(svelte.status, 'clean', problems(svelte));
  const s = fileOf(svelte, 'Order.svelte');
  const layout = s.indexOf('if (box) width = box.offsetWidth;');
  const passive = s.indexOf('seen = width;');
  assert.ok(layout > 0 && passive > layout, s);
  assert.ok(!svelte.diagnostics.some((d) => d.code === 'effect-order'), problems(svelte));
});

test('Svelte: a custom hook with a layout effect of its own called before a useLayoutEffect is a located effect-order warning', async () => {
  // the call first (before the hook's own layout effect exists in the text), then the hook
  const code = ORDER('setSeen(width.current);')
    .replace('  useLayoutEffect(() => {', `  useTicker();
  useLayoutEffect(() => {`)
    .replace('export function Order() {', `function useTicker() {
  useLayoutEffect(() => {
    document.title = 'tick';
  }, []);
}
export function Order() {`);
  const { svelte } = await both({ 'Order.tsx': code }, 'Order.tsx');
  const w = svelte.diagnostics.filter((d) => d.code === 'effect-order');
  assert.equal(w.length, 1, problems(svelte));
  assert.equal(w[0]?.severity, 'warning');
  assert.match(w[0]?.message ?? '', /useTicker/);
});

const CURRIED = `import { useState } from 'react';
export function Tiles({ items }: { items: string[] }) {
  const [hot, setHot] = useState(-1);
  const [locked, setLocked] = useState(false);
  const enter = (i: number) => () => setHot(i);
  const leave = () => setHot(-1);
  return (
    <ul>
      {items.map((it, i) => (
        <li key={it} onPointerEnter={enter(i)} onPointerLeave={locked ? undefined : leave} data-hot={hot === i || undefined}>
          {it}
        </li>
      ))}
      <li><button type="button" onClick={() => setLocked(!locked)}>lock</button></li>
    </ul>
  );
}
`;

test('Vue: a handler given as the value of a call or a test is bound as the listener prop, not run as a statement', async () => {
  const { vue } = await both({ 'Tiles.tsx': CURRIED }, 'Tiles.tsx');
  assert.equal(vue.status, 'clean', problems(vue));
  const v = fileOf(vue, 'Tiles.vue');
  // `@pointerenter="enter(i)"` would build the handler on each event and drop it
  assert.match(v, /:onPointerenter="enter\(i\)"/);
  assert.match(v, /:onPointerleave="locked \? undefined : leave"/);
  assert.doesNotMatch(v, /@pointerenter="enter\(i\)"/);
});

const LOOP = (handler: string): string => `import { useState, type ReactNode } from 'react';
export function Entry({ items }: { items: string[] }) {
  const [picked, setPicked] = useState('');
  const out: ReactNode[] = [];
  for (const item of items) {
    out.push(<button key={item} type="button" onClick={${handler}}>{item}</button>);
  }
  return <div>{out}<span>{picked}</span></div>;
}
`;

test('lowering: a loop that pushes elements whose handler calls a setter is a value block, not a render-time watcher', async () => {
  const { lowerModule } = await import('../../src/ir/lower.js');
  const mod = lowerModule(LOOP('() => setPicked(item)'), { file: '/virtual/Entry.tsx', importedHook: () => null });
  const comp = mod.components[0];
  assert.ok(comp);
  assert.ok(!comp.items.some((i) => i.kind === 'effect' && i.phase === 'render'), 'no render-phase effect');
  // the same shape as the loop whose handler calls a component function: `out` is a value block the render computes
  assert.ok(comp.items.some((i) => i.kind === 'block' && i.name === 'out'), 'out is a value block');
  assert.ok(!comp.diagnostics.some((d) => d.code === 'render-state'));
});

test('lowering: a setter the render body itself calls in a loop still adjusts state while rendering', async () => {
  const { lowerModule } = await import('../../src/ir/lower.js');
  const code = LOOP('() => undefined').replace('  for (const item of items) {\n', '  for (const item of items) {\n    if (item === picked) setPicked(item);\n');
  const mod = lowerModule(code, { file: '/virtual/Entry.tsx', importedHook: () => null });
  const comp = mod.components[0];
  assert.ok(comp?.items.some((i) => i.kind === 'effect' && i.phase === 'render'));
});

const FWD = `import React, { useRef, useState } from 'react';
const Stage = React.memo(
  React.forwardRef<HTMLDivElement, { label: string }>(function Stage({ label }, ref) {
    return <div ref={ref}>{label}</div>;
  }),
);
export function Fwd() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const measure = () => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    setW(Math.round(stageEl.getBoundingClientRect().width));
  };
  return (
    <div>
      <Stage ref={stageRef} label="stage" />
      <button type="button" onClick={measure}>measure {w}</button>
    </div>
  );
}
`;

// verify fixture NOTES/vs6/fx/fwd (measure the forwarded element's width): 100% idle and step, unmount clean; the
// earlier output (`ref="stageRef"`) held the component's handle and threw on getBoundingClientRect
test('Vue: a ref on a child that forwards its root element holds that element (read through a name too)', async () => {
  const { vue } = await both({ 'Fwd.tsx': FWD }, 'Fwd.tsx');
  assert.equal(vue.status, 'clean', problems(vue));
  const v = fileOf(vue, 'Fwd.vue');
  assert.match(v, /:ref="\s*\(instance\) =>\s*\(stageRef =/);
  assert.match(v, /\?\.el \?\? null/);
});

test("Vue: a forwarded element that is not the child's root keeps the located forward-ref warning", async () => {
  const code = FWD.replace('return <div ref={ref}>{label}</div>;', 'return <section><div ref={ref}>{label}</div></section>;');
  const { vue } = await both({ 'Fwd.tsx': code }, 'Fwd.tsx');
  const w = vue.diagnostics.filter((d) => d.code === 'forward-ref' && d.severity === 'warning');
  assert.equal(w.length, 1, problems(vue));
  assert.match(w[0]?.message ?? '', /getBoundingClientRect/);
  assert.equal(w[0]?.line, 17);
});

test('Svelte: a custom hook with only a useEffect called before a useLayoutEffect needs no warning: the layout effect is registered ahead of it', async () => {
  const code = ORDER('setSeen(width.current);')
    .replace('export function Order() {', `function useTicker() {
  useEffect(() => {
    document.title = 'tick';
  }, []);
}
export function Order() {`)
    .replace('  useLayoutEffect(() => {', `  useTicker();
  useLayoutEffect(() => {`);
  const { svelte } = await both({ 'Order.tsx': code }, 'Order.tsx');
  assert.equal(svelte.status, 'clean', problems(svelte));
  const s = fileOf(svelte, 'Order.svelte');
  assert.ok(s.indexOf('if (box) width = box.offsetWidth;') < s.lastIndexOf('useTicker();'), s);
});
