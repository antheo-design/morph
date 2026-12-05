/**
 * Vue merges `class` and `style` from a separate attribute and `v-bind="object"`; React gives an element the later of
 * `className` / `style` and a spread that holds the same key. Where a spread may hold the key (by its written shape or
 * React's checker), the attribute is written into the one spread object at its place; where it cannot, nothing changes.
 * Also: a child of render-function code read from state (`picked`, written `picked.value`) that React types as an
 * element renders through markupChild. Compiled by the real @vue/compiler-sfc and the strict type check in `compile`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function vue(code: string): Promise<TargetResult> {
  const proj = tempProject({ 'Entry.tsx': code });
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets: ['vue'] });
    const out = r.targets[0];
    assert.ok(out);
    return out;
  } finally {
    proj.remove();
  }
}

const problems = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}: ${d.message}`);
const file = (r: TargetResult, name: string): string => r.files.find((f) => f.path.endsWith(name))?.contents ?? '';
const flat = (s: string): string => s.replace(/\s+/g, ' ');

const BOX = `import type { HTMLAttributes } from 'react';
type BoxProps = HTMLAttributes<HTMLDivElement> & { label: string };
export function Box({ label, ...rest }: BoxProps) {
  return <div className="base" style={{ padding: 12 }} {...rest}>{label}</div>;
}
export function After({ label, ...rest }: BoxProps) {
  return <div {...rest} id="x" className="after">{label}</div>;
}
export default function Page() {
  return <div><Box label="a" className="o" /><After label="b" /></div>;
}
`;

test('className and style before a rest that may hold them are written into the spread object, before it', async () => {
  const r = await vue(BOX);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const box = flat(file(r, 'Box.vue'));
  assert.match(box, /v-bind="\{ class: 'base', style: \{ padding: '12px', \}, \.\.\.attrs, \}"/);
  assert.doesNotMatch(box, / class=/);
  assert.doesNotMatch(box, /:style=/);
});

test('className after the rest is written after it in the spread object; other attributes keep their place', async () => {
  const r = await vue(BOX);
  const after = flat(file(r, 'After.vue'));
  assert.match(after, /v-bind="\{ \.\.\.attrs, class: 'after' \}" id="x"/);
});

test('a rest that cannot hold className (destructured by name) leaves the attributes as they were', async () => {
  const r = await vue(`import type { HTMLAttributes } from 'react';
export default function Box({ className, style, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={'base ' + (className ?? '')} style={{ padding: 12, ...style }} {...rest} />;
}
`);
  assert.deepEqual(problems(r), []);
  const box = flat(file(r, 'Box.vue'));
  assert.match(box, /:class="/);
  assert.match(box, /:style="/);
  assert.match(box, /v-bind="attrs"/);
});

test('a spread of a written object without className leaves className as it was', async () => {
  const r = await vue(`export default function Tag({ busy }: { busy: boolean }) {
  return <span className="tag" {...(busy ? { role: 'progressbar' } : null)}>x</span>;
}
`);
  assert.deepEqual(problems(r), []);
  const out = flat(file(r, 'Tag.vue'));
  assert.match(out, /class="tag"/);
});

test('a spread of a written object that holds className takes the attribute in', async () => {
  const r = await vue(`export default function Tag({ busy }: { busy: boolean }) {
  return <span className="tag" {...(busy ? { className: 'busy' } : {})}>x</span>;
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = flat(file(r, 'Tag.vue'));
  // (Vue sets the object's className as the element's DOM property, after class: the later one wins, as in React)
  assert.match(out, /v-bind="\{ class: 'tag', \.\.\.\(busy \? \{ className: 'busy', \} : \{\}\), \}"/);
  assert.doesNotMatch(out, / class="tag"/);
});

test('a spread of React DOM props on an element is renamed as it arrives (domProps); the rest and plain objects are not', async () => {
  const r = await vue(`import { useState } from 'react';
type Handlers = { onPointerEnter: () => void; onMouseDown: (e: { preventDefault: () => void }) => void };
export default function Rows({ items, ...rest }: { items: string[] } & React.HTMLAttributes<HTMLDivElement>) {
  const [active, setActive] = useState(-1);
  const handlers = (i: number): Handlers => ({ onPointerEnter: () => setActive(i), onMouseDown: (e) => e.preventDefault() });
  const plain = { id: 'x', title: 'y' };
  return (
    <div {...rest}>
      <p {...plain}>{active}</p>
      {items.map((item, i) => <button key={item} type="button" {...handlers(i)}>{item}</button>)}
    </div>
  );
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = file(r, 'Rows.vue');
  assert.match(out, /v-bind="domProps\(handlers\(i\)\)"/);
  assert.match(out, /v-bind="plain"/);
  assert.match(out, /v-bind="attrs"/);
  assert.match(out, /function domProps\(/);
});

test("a multi-word DOM event passed to a component that spreads its rest is written as Vue's listener", async () => {
  const r = await vue(`import { useState, type HTMLAttributes } from 'react';
export function Row({ label, ...rest }: HTMLAttributes<HTMLDivElement> & { label: string }) {
  return <div {...rest}>{label}</div>;
}
export function Taker({ onPointerEnter }: { onPointerEnter: () => void }) {
  return <div onPointerEnter={onPointerEnter}>t</div>;
}
export default function Page() {
  const [n, setN] = useState(0);
  return (
    <div>
      <p>{n}</p>
      <Row label="a" onPointerEnter={() => setN(n + 1)} onClick={() => setN(0)} />
      <Taker onPointerEnter={() => setN(n + 2)} />
    </div>
  );
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = file(r, 'Page.vue');
  assert.match(out, /<Row label="a" @pointerenter="[^"]+" :onClick="[^"]+" \/>/);
  // a component that takes the prop by name keeps it as a prop
  assert.match(out, /<Taker :onPointerEnter="[^"]+" \/>/);
});

test('render-function code: state that React types as an element renders through markupChild', async () => {
  const r = await vue(`import { useState, type ReactNode } from 'react';
export function Picker({ items }: { items: { id: string; icon: ReactNode }[] }) {
  const [picked, setPicked] = useState<ReactNode>(items[0]?.icon ?? null);
  const [count, setCount] = useState(1);
  return (
    <div>
      {items.map((i) => <button key={i.id} type="button" onClick={() => setPicked(i.icon)}>{i.id}</button>)}
      <button type="button" onClick={() => setCount((c) => c + 1)}>more</button>
      {(() => {
        const rows: ReactNode[] = [];
        for (let n = 0; n < count; n++) rows.push(<li key={n}>row {n}</li>);
        return <ul>{rows}<li>{picked}</li></ul>;
      })()}
    </div>
  );
}
export default function Page() {
  return <Picker items={[{ id: 'a', icon: <b>A</b> }, { id: 'b', icon: 'b' }]} />;
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = file(r, 'Picker.vue');
  assert.match(out, /markupChild\(picked\.value\)/);
  assert.match(out, /function markupChild\(/);
});

test('render-function code: state that React types as a number is not wrapped', async () => {
  const r = await vue(`import { useState, type ReactNode } from 'react';
export default function Count() {
  const [count, setCount] = useState(1);
  return (
    <div>
      <button type="button" onClick={() => setCount((c) => c + 1)}>more</button>
      {(() => {
        const rows: ReactNode[] = [];
        for (let n = 0; n < count; n++) rows.push(<li key={n}>row {n}</li>);
        return <ul>{rows}<li>{count}</li></ul>;
      })()}
    </div>
  );
}
`);
  assert.deepEqual(problems(r), []);
  const out = file(r, 'Count.vue');
  assert.doesNotMatch(out, /markupChild/);
});
