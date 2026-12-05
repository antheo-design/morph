/**
 * Vue render functions for values the render body builds out of elements (TNode `unconverted` with `value`): a value
 * the template renders once becomes a setup function written with `h()`, rendered with `<component :is>` while the
 * component renders; any other read keeps the located error. Also the h() refusal of a React context provider, and two
 * refused files whose Vue output must still compile (no validation-failed beside their own error).
 * Compiled by the real @vue/compiler-sfc and the strict type check inside `compile`.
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
const errors = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

const LOOP = `import { useState } from 'react';
export default function Ladder({ steps }: { steps: number }) {
  const [at, setAt] = useState(1);
  const rungs = [];
  for (let i = 0; i < steps; i++) {
    if (i === at) rungs.push(<b key={i}>step {i}</b>);
    else if (i % 2) rungs.push(<i key={i}>{i}</i>);
    else rungs.push(<span key={i}>{i}</span>);
  }
  return (
    <div>
      <button type="button" onClick={() => setAt((a) => (a + 1) % steps)}>next</button>
      <p>{rungs}</p>
    </div>
  );
}
`;

test('a value built by a loop and rendered once is a render function the template calls', async () => {
  const r = await vue(LOOP);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = r.files.find((f) => f.path.endsWith('Ladder.vue'))?.contents ?? '';
  assert.match(out, /function renderRungs\(\)/);
  assert.match(out, /<component :is="renderRungs\(\)" \/>/);
  assert.match(out, /h\(\s*'b',\s*\{\s*key: i,?\s*\},\s*\['step ', i\]/);
  assert.match(out, /return h\(Fragment, null, \[rungs\]\);/);
  assert.doesNotMatch(out, /not converted/);
});

test('a value rendered twice keeps its located error', async () => {
  const r = await vue(LOOP.replace('<p>{rungs}</p>', '<p>{rungs}</p><p>{rungs}</p>'));
  assert.ok(errors(r).includes('jsx-in-script'), problems(r).join('\n'));
});

test('a value whose code writes outside itself keeps its located error', async () => {
  // M4: a list declared beside it that nothing else reads is now the value's own local (ir/lower soleMarkupMember),
  // so the write goes to module data, which outlives the render
  const r = await vue(LOOP.replace('export default function', 'const SEEN: number[] = [];\nexport default function').replace('if (i === at) rungs.push', 'SEEN.push(i);\n    if (i === at) rungs.push'));
  assert.ok(errors(r).includes('jsx-in-script'), problems(r).join('\n'));
});

test('a render helper handed to .map as its callback renders its list through a render function', async () => {
  const r = await vue(`import { useState } from 'react';
const PARTS: Record<string, string[]> = { a: ['x', 'y'], b: ['z'] };
export default function Parts() {
  const [id, setId] = useState('a');
  const part = (k: string) => <i key={k} title={id}>{k}</i>;
  return (
    <div>
      <button type="button" onClick={() => setId(id === 'a' ? 'b' : 'a')}>swap</button>
      {PARTS[id].map(part)}
    </div>
  );
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = r.files.find((f) => f.path.endsWith('Parts.vue'))?.contents ?? '';
  assert.match(out, /return h\(Fragment, null, PARTS\[id\.value\]\.map\(part\w*\)\);/);
  assert.match(out, /<component :is="renderPartList\(\)" \/>/);
});

test('a render function renders markup a prop holds in data as that component, not as text', async () => {
  const r = await vue(`import { useState, type ReactNode } from 'react';
export function Menu({ items }: { items: { id: string; icon: ReactNode }[] }) {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)}>toggle</button>
      {open && (() => {
        const shown = items.filter((i) => i.id !== 'x');
        return <ul>{shown.map((i) => <li key={i.id}>{i.icon}{open && <b>!</b>}</li>)}</ul>;
      })()}
    </div>
  );
}
export default function Page() {
  return <Menu items={[{ id: 'a', icon: <b>A</b> }, { id: 'b', icon: 'text' }]} />;
}
`);
  const menu = r.files.find((f) => f.path.endsWith('Menu.vue'))?.contents ?? '';
  assert.match(menu, /markupChild\(i\.icon\)/);
  assert.match(menu, /function markupChild\(value: VNodeChild \| FunctionalComponent\): VNodeChild \{/);
  // markup written in place is a VNode already
  assert.doesNotMatch(menu, /markupChild\(\s*open/);
});

test('a context provider inside render-function code is refused, located', async () => {
  const r = await vue(`import { createContext, useState } from 'react';
const Index = createContext(0);
export default function List({ items }: { items: string[] }) {
  const [on, setOn] = useState(true);
  return (
    <div>
      <button type="button" onClick={() => setOn(!on)}>toggle</button>
      {on && (() => {
        const out = [];
        for (let i = 0; i < items.length; i++) out.push(<Index.Provider key={i} value={i}><span>{items[i]}</span></Index.Provider>);
        return out;
      })()}
    </div>
  );
}
`);
  const provider = r.diagnostics.find((d) => d.severity === 'error' && /Index\.Provider/.test(d.message));
  assert.ok(provider, problems(r).join('\n'));
  assert.ok(provider.line);
  const out = r.files.map((f) => f.contents).join('\n');
  assert.doesNotMatch(out, /h\(Index\.Provider/);
});

const TOOLS = `import { Children, cloneElement, isValidElement, useState, type ReactNode } from 'react';
export function Pill({ label, size = 1, active = false }: { label: string; size?: number; active?: boolean }) {
  return <span style={{ padding: 4 * size, background: active ? 'orange' : 'grey' }}>{label}</span>;
}
export function Row({ children, size }: { children?: ReactNode; size: number }) {
  const sized = () =>
    Children.map(children, (child) => {
      if (isValidElement(child) && child.type === Pill) return cloneElement(child, { size, active: size > 1 });
      return child;
    });
  return <div>{sized()}</div>;
}
export default function Bar() {
  const [size, setSize] = useState(1);
  return (
    <div>
      <button type="button" onClick={() => setSize((s) => (s % 3) + 1)}>size</button>
      <Row size={size}><Pill label="a" /><b>plain</b></Row>
    </div>
  );
}
`;

test("a function that runs React's element tools on the children and is rendered by the template is a render function", async () => {
  const r = await vue(TOOLS);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const row = r.files.find((f) => f.path.endsWith('Row.vue'))?.contents ?? '';
  assert.match(row, /<component :is="sized\(\)" \/>/);
  assert.match(row, /slotChildren\(slots\.default\?\.\(\)\)\.map\(/);
  assert.match(row, /isVNode\(child\) && child\.type === Pill/);
  assert.match(row, /cloneVNode\(child, \{/);
  assert.doesNotMatch(row, /\bChildren\.|cloneElement|isValidElement|typeof child === 'function'/);
});

test("slotChildren flattens a v-for over a constant list (a stable fragment with no key), as React's Children flattens the array", async () => {
  const r = await vue(TOOLS);
  const row = r.files.find((f) => f.path.endsWith('Row.vue'))?.contents ?? '';
  assert.match(row, /node\.patchFlag & 64\)?\s*&&\s*node\.key == null/);
});

// (wave 4: ranges that read a prop are written in motion-v's computed form, which follows the prop: no warning; see
// vue-motion-live.test.ts. A spring whose source is a prop has no such form and still warns.)
test("Framer's useTransform given a prop in its ranges follows it: motion-v's computed form", async () => {
  const r = await vue(`import { motion, useMotionValue, useTransform } from 'framer-motion';
export default function Grow({ size = 40 }: { size?: number }) {
  const x = useMotionValue(0);
  const width = useTransform(x, [0, 100], [size, size * 2]);
  return <motion.div style={{ width }} onMouseMove={(e) => x.set(e.clientX)}>grow</motion.div>;
}
`);
  assert.equal(r.diagnostics.find((d) => d.code === 'hook-args-once'), undefined, problems(r).join('\n'));
  const out = r.files.find((f) => f.path.endsWith('Grow.vue'))?.contents ?? '';
  assert.match(out, /useTransform\(\(\) => transform\(x\.get\(\), \[0, 100\], \[size, size \* 2\]\)\)/);
});

test("Framer's useSpring given a prop as its source warns: motion-v reads it once", async () => {
  const r = await vue(`import { motion, useSpring } from 'framer-motion';
export default function Grow({ size = 40 }: { size?: number }) {
  const width = useSpring(size);
  return <motion.div style={{ width }}>grow</motion.div>;
}
`);
  const warning = r.diagnostics.find((d) => d.code === 'hook-args-once');
  assert.ok(warning && warning.severity === 'warning', problems(r).join('\n'));
  assert.match(warning.message, /useSpring/);
});

test('such a function also read by script code keeps its react-runtime error', async () => {
  const r = await vue(TOOLS.replace('return <div>{sized()}</div>;', 'const count = sized()?.length ?? 0;\n  return <div data-count={count}>{sized()}</div>;'));
  assert.ok(errors(r).includes('react-runtime'), problems(r).join('\n'));
});

const EARLY = `import { useState } from 'react';
export default function Badge({ compact = false, label }: { compact?: boolean; label: string }) {
  const [n, setN] = useState(0);
  if (compact) {
    const short = label.slice(0, 1).toUpperCase();
    const parts = [];
    for (let i = 0; i < n; i++) parts.push(<i key={i}>.</i>);
    return <button type="button" onClick={() => setN(n + 1)}>{short}{parts}</button>;
  }
  return <button type="button" onClick={() => setN(n + 1)}>{label} {n}</button>;
}
`;

test('an early return that builds elements in statements is a render function under v-if, the rest v-else', async () => {
  const r = await vue(EARLY);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = r.files.find((f) => f.path.endsWith('Badge.vue'))?.contents ?? '';
  assert.match(out, /<component :is="renderEarly\(\)" v-if="compact" \/>/);
  assert.match(out, /<template v-else>/);
  assert.match(out, /if \(!compact\) return null;/);
});

test('an early return followed by a render-time statement keeps its error', async () => {
  const r = await vue(EARLY.replace("  return <button type=\"button\" onClick={() => setN(n + 1)}>{label} {n}</button>;\n}", "  if (n > 3) setN(0);\n  return <button type=\"button\" onClick={() => setN(n + 1)}>{label} {n}</button>;\n}"));
  assert.ok(errors(r).includes('jsx-in-script'), problems(r).join('\n'));
});

test('an async component keeps its own error and its Vue output still compiles', async () => {
  const r = await vue(`async function load(id: string): Promise<{ text: string } | undefined> {
  return id ? { text: id } : undefined;
}
export default async function Card({ id }: { id: string }) {
  const item = id ? await load(id) : undefined;
  if (!item) return <p>none</p>;
  return <p>{item.text}</p>;
}
`);
  assert.ok(errors(r).includes('async-component'), problems(r).join('\n'));
  assert.ok(!errors(r).includes('validation-failed'), problems(r).join('\n'));
});

test('a component that assigns to its prop keeps its own error and its Vue output still compiles', async () => {
  const r = await vue(`export default function Tip({ tip }: { tip?: string | { text: string } }) {
  if (typeof tip === 'string') {
    tip = { text: tip };
  }
  return <span title={tip?.text}>tip</span>;
}
`);
  assert.ok(errors(r).includes('prop-write'), problems(r).join('\n'));
  assert.ok(!errors(r).includes('validation-failed'), problems(r).join('\n'));
});
