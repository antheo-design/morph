/**
 * React's DOM event semantics on Vue (targets/vue/events), on the template path, in markup values (functional
 * components) and in render functions:
 * - onFocus / onBlur bubble in React (it listens to focusin / focusout): Vue listens to `focusin` / `focusout`;
 * - React listens to wheel, touchstart and touchmove passively: Vue's listeners are `.passive` (`onWheelPassive`).
 * A component's onFocus prop is the component's own callback, not a DOM listener, and stays as it is.
 * Each output is compiled by the real @vue/compiler-sfc and the strict type check inside `compile`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vueDomEvent } from '../../src/targets/vue/events.js';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function vue(files: Record<string, string>): Promise<TargetResult> {
  const proj = tempProject(files);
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
const sfc = (r: TargetResult, name: string): string => r.files.find((f) => f.path.endsWith(name))?.contents ?? '';

test('vueDomEvent: focus and blur bubble, wheel and touch are passive, other events as they are', () => {
  assert.deepEqual(vueDomEvent('focus'), { event: 'focusin', passive: false });
  assert.deepEqual(vueDomEvent('blur'), { event: 'focusout', passive: false });
  assert.deepEqual(vueDomEvent('wheel'), { event: 'wheel', passive: true });
  assert.deepEqual(vueDomEvent('touchstart'), { event: 'touchstart', passive: true });
  assert.deepEqual(vueDomEvent('touchmove'), { event: 'touchmove', passive: true });
  assert.deepEqual(vueDomEvent('touchend'), { event: 'touchend', passive: false });
  assert.deepEqual(vueDomEvent('click'), { event: 'click', passive: false });
});

test('template: a container hears focus inside it (focusin / focusout), as React does', async () => {
  const r = await vue({ 'Entry.tsx': `import { useState } from 'react';
export default function FocusRing() {
  const [inside, setInside] = useState(false);
  return (
    <div data-inside={inside} onFocus={() => setInside(true)} onBlur={() => setInside(false)}>
      <input aria-label="Name" onFocusCapture={() => undefined} />
    </div>
  );
}
` });
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = sfc(r, 'FocusRing.vue');
  assert.match(out, /@focusin="/);
  assert.match(out, /@focusout="/);
  assert.match(out, /@focusin\.capture="/);
  assert.doesNotMatch(out, /@focus="|@blur="/);
});

test('template: wheel and touch listeners are passive, as React registers them', async () => {
  const r = await vue({ 'Entry.tsx': `import { useState } from 'react';
export default function WheelBox() {
  const [n, setN] = useState(0);
  return (
    <div style={{ height: 120, overflow: 'auto' }} onWheel={(e) => { e.preventDefault(); setN(n + 1); }} onTouchStart={() => setN(0)} onTouchMove={() => setN(n + 1)} onTouchEnd={() => setN(0)}>
      <div style={{ height: 600 }}>{n}</div>
    </div>
  );
}
` });
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = sfc(r, 'WheelBox.vue');
  assert.match(out, /@wheel\.passive="/);
  assert.match(out, /@touchstart\.passive="/);
  assert.match(out, /@touchmove\.passive="/);
  assert.match(out, /@touchend="/);
});

test("template: a component's onFocus prop is its own callback, not a DOM listener", async () => {
  const r = await vue({
    'Field.tsx': `export function Field({ onFocus }: { onFocus?: () => void }) {
  return <input aria-label="Field" onFocus={() => onFocus?.()} />;
}
`,
    'Entry.tsx': `import { useState } from 'react';
import { Field } from './Field';
export default function Form() {
  const [hit, setHit] = useState(0);
  return <div data-hit={hit}><Field onFocus={() => setHit(hit + 1)} /></div>;
}
`,
  });
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  assert.match(sfc(r, 'Form.vue'), /:onFocus="/);
  assert.match(sfc(r, 'Field.vue'), /@focusin="/);
});

test('markup value (functional component): onFocus listens to focusin', async () => {
  const r = await vue({
    'List.tsx': `import type { ReactNode } from 'react';
export function List({ items }: { items: { id: string; icon: ReactNode }[] }) {
  return <ul>{items.map((i) => <li key={i.id}>{i.icon}</li>)}</ul>;
}
`,
    'Entry.tsx': `import { List } from './List';
const ITEMS = [{ id: 'a', icon: <button type="button" onFocus={() => console.log('in')}>a</button> }, { id: 'b', icon: 'b' }];
export default function Demo() {
  return <List items={ITEMS} />;
}
`,
  });
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const all = r.files.map((f) => f.contents).join('\n');
  assert.match(all, /onFocusin:/);
  assert.doesNotMatch(all, /onFocus:/);
});

test("markup value: a text field's onChange is the input event and onDoubleClick is dblclick, as on the template path", async () => {
  const r = await vue({
    'List.tsx': `import type { ReactNode } from 'react';
export function List({ items }: { items: { id: string; icon: ReactNode }[] }) {
  return <ul>{items.map((i) => <li key={i.id}>{i.icon}</li>)}</ul>;
}
`,
    'Entry.tsx': `import { List } from './List';
const ITEMS = [{ id: 'a', icon: <input aria-label="A" onChange={() => console.log('typed')} onDoubleClick={() => console.log('dbl')} /> }, { id: 'b', icon: 'b' }];
export default function Demo() {
  return <List items={ITEMS} />;
}
`,
  });
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const all = r.files.map((f) => f.contents).join('\n');
  assert.match(all, /onInput:/);
  assert.match(all, /onDblclick:/);
  assert.doesNotMatch(all, /onChange:|onDoubleClick:/);
});
