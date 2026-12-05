/**
 * Markup passed to a prop the receiver reads as a value (CdPlayer's `header`: its props type lives in another file, it
 * tests `header !== undefined` in script and renders `{header}`): a Vue slot would never reach it, so the caller passes
 * the markup itself as a functional component of its setup (`:header="frameHeader"`), and the receiver renders a value
 * that may be markup with `<component :is>`. A receiver that reads the prop any other way keeps the slot-prop error.
 * Compiled by the real @vue/compiler-sfc and the strict type check inside `compile`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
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

const TYPES = `import type * as React from 'react';
export interface FrameProps {
  header?: React.ReactNode;
  footer?: React.ReactNode;
  headerHeight?: number;
}
`;

const frame = (extra = ''): string => `import { useMemo } from 'react';
import type { FrameProps } from './frame-types';
export function Frame({ header, footer, headerHeight = 28 }: FrameProps) {
  const top = useMemo(() => (header !== undefined ? headerHeight : 0), [header, headerHeight]);
  ${extra}
  return (
    <div style={{ position: 'relative', height: 140 }}>
      {header !== undefined && <div style={{ height: headerHeight }}>{header}</div>}
      <div style={{ position: 'absolute', top }}>body</div>
      {footer && <div>{footer}</div>}
    </div>
  );
}
`;

const ENTRY = `import { useState } from 'react';
import { Frame } from './Frame';
export default function Panel() {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(true);
  return (
    <div>
      <Frame
        header={<p className="title">count {count}</p>}
        footer={open ? <button type="button" onClick={() => setCount(count + 10)}>add ten</button> : undefined}
      />
      <button type="button" onClick={() => setOpen(!open)}>toggle</button>
    </div>
  );
}
`;

test('markup for a prop the receiver reads as a value is passed as a functional component', async () => {
  const r = await vue({ 'frame-types.ts': TYPES, 'Frame.tsx': frame(), 'Entry.tsx': ENTRY });
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const panel = sfc(r, 'Panel.vue');
  assert.match(panel, /const frameHeader: FunctionalComponent = \(\) =>/);
  // `footer` is read only by the markup (no code sees it): it is a slot, filled only while `open` holds (VS6, 4 Dec;
  // it was passed as a value too, `:footer="open ? frameFooter : undefined"`)
  assert.match(panel, /<Frame :header="frameHeader">\s*<template v-if="open" #footer>/);
  assert.doesNotMatch(panel, /#header/);
  const receiver = sfc(r, 'Frame.vue');
  assert.match(receiver, /<component :is="header" v-if="typeof header === 'function'" \/><template v-else>\{\{ header \}\}<\/template>/);
});

test('a receiver that passes the prop on (or reads it otherwise) keeps the slot-prop error', async () => {
  const r = await vue({ 'frame-types.ts': TYPES, 'Frame.tsx': frame("const kind = typeof header === 'object' ? 'element' : 'text';\n  void kind;"), 'Entry.tsx': ENTRY });
  assert.ok(r.diagnostics.some((d) => d.severity === 'error' && d.code === 'slot-prop' && d.message.includes('"header"')), problems(r).join('\n'));
});
