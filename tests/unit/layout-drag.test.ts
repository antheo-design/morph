/**
 * Framer Motion's `layout`, `layoutId` and `drag` (v0.2 M2) in the emitted code: Svelte and Angular play them through
 * motion's own engines (animateLayout, drag) in a helper written once per conversion, only with the parts the conversion
 * uses, and never for a file that uses none of them; Vue does the same for `layout` and `drag` on elements whose Framer
 * props are only those, and keeps `layoutId` (and the rest) on motion-v's `<motion.*>`. Every output here passes its
 * framework's type checker (compile validates it: a type error would be a diagnostic).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { FIXTURES, tempProject } from '../helpers.js';

const loud = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code} ${d.line ?? '-'}: ${d.message}`);
const file = (r: TargetResult, path: string): string | undefined => r.files.find((f) => f.path === path)?.contents;
const components = (r: TargetResult): string => r.files.filter((f) => f.kind === 'component').map((f) => f.contents).join('\n');

async function compileAll(path: string): Promise<Record<'vue' | 'svelte' | 'angular', TargetResult>> {
  const r = await compile(path, { targets: ['vue', 'svelte', 'angular'] });
  const by = (t: string): TargetResult => {
    const found = r.targets.find((x) => x.target === t);
    assert.ok(found, t);
    return found;
  };
  return { vue: by('vue'), svelte: by('svelte'), angular: by('angular') };
}

test('layoutId: the 3-tab pill is clean on Vue, Svelte and Angular; only the layout part of the helper is written', async () => {
  const { vue, svelte, angular } = await compileAll(join(FIXTURES, 'LayoutPill.tsx'));
  for (const r of [vue, svelte, angular]) {
    assert.equal(r.status, 'clean', `${r.target}: ${loud(r).join(' | ')}`);
    assert.deepEqual(loud(r), [], r.target);
  }
  assert.match(components(vue), /layout-id="pill"|layoutId="pill"/);
  // Svelte: use:motionLayout with React's props, the action from motion-layout.ts with animateLayout and no drag
  assert.match(components(svelte), /use:motionLayout=\{\{\s*layoutId: ["']pill["'],\s*transition:/);
  const helper = file(svelte, 'motion-layout.ts') ?? '';
  assert.match(helper, /animateLayout/);
  assert.match(helper, /flushSync/);
  assert.doesNotMatch(helper, /\bdrag\(|DragProps|whileDrag/);
  // Angular: [motionLayout] and its directive file; no drag directive file
  assert.match(components(angular), /\[motionLayout\]="\{ layoutId: (&quot;|')pill(&quot;|'), transition:/);
  assert.match(file(angular, 'motion-layout.directive.ts') ?? '', /export class MotionLayout/);
  assert.equal(file(angular, 'motion-drag.directive.ts'), undefined);
});

test('layout: true and "position" reach the helper as written, clean on the three targets (Vue: plain elements with v-motion-layout)', async () => {
  const { vue, svelte, angular } = await compileAll(join(FIXTURES, 'LayoutToggle.tsx'));
  for (const r of [vue, svelte, angular]) assert.deepEqual(loud(r), [], r.target);
  assert.match(components(vue), /<span\s+v-motion-layout="\{\s*layout: true,\s*transition:/);
  assert.match(components(vue), /<h3 v-motion-layout="\{ layout: 'position' \}"|<h3\s+v-motion-layout="\{\s*layout: 'position',?\s*\}"/);
  assert.doesNotMatch(components(vue), /motion-v|<motion\./);
  assert.match(file(vue, 'motion-layout.ts') ?? '', /export const vMotionLayout: Directive<HTMLElement, LayoutProps>/);
  assert.doesNotMatch(file(vue, 'motion-layout.ts') ?? '', /vMotionDrag|\bdrag\(/);
  assert.match(components(svelte), /use:motionLayout=\{\{\s*layout: true,/);
  assert.match(components(svelte), /use:motionLayout=\{\{\s*layout: ["']position["']\s*\}\}/);
  assert.match(components(angular), /\[motionLayout\]="\{ layout: (&quot;|')position(&quot;|') \}"/);
});

test('drag: constraints, elastic, momentum, snap to origin and whileDrag are clean on the three targets; only the drag part is written', async () => {
  const { vue, svelte, angular } = await compileAll(join(FIXTURES, 'DragCards.tsx'));
  // Vue: a plain element with v-motion-drag (motion's drag), not motion-v's <motion.div>
  assert.match(components(vue), /<div\s+v-motion-drag="\{\s*drag: true,\s*dragSnapToOrigin: true,/);
  assert.doesNotMatch(components(vue), /motion-v|<motion\./);
  assert.match(file(vue, 'motion-layout.ts') ?? '', /export const vMotionDrag: Directive<HTMLElement, DragProps>/);
  assert.doesNotMatch(file(vue, 'motion-layout.ts') ?? '', /animateLayout|vMotionLayout/);
  for (const r of [vue, svelte, angular]) {
    assert.equal(r.status, 'clean', `${r.target}: ${loud(r).join(' | ')}`);
    assert.deepEqual(loud(r), [], r.target);
  }
  const helper = file(svelte, 'motion-layout.ts') ?? '';
  assert.match(helper, /export function motionDrag/);
  assert.match(helper, /whileDrag/);
  assert.doesNotMatch(helper, /animateLayout|flushSync|motionLayout/);
  assert.match(components(svelte), /use:motionDrag=\{\{\s*drag: ["']x["'],/);
  assert.match(file(angular, 'motion-drag.directive.ts') ?? '', /export class MotionDrag/);
  assert.equal(file(angular, 'motion-layout.directive.ts'), undefined);
  assert.match(components(angular), /\[motionDrag\]="\{ drag: true, dragSnapToOrigin: true, whileDrag: \{ scale: 1\.1 \} \}"/);
});

test('nothing is emitted for a file that uses none of layout, layoutId or drag (nor for drag={false})', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { motion } from 'framer-motion';
export function Entry({ on }: { on: boolean }) {
  return (
    <div>
      <motion.div animate={{ opacity: on ? 1 : 0.5 }} whileHover={{ scale: 1.05 }}>Plain</motion.div>
      <motion.div drag={false} dragConstraints={{ left: 0 }}>Off</motion.div>
    </div>
  );
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['svelte', 'angular'] });
    for (const t of r.targets) {
      assert.deepEqual(loud(t), [], t.target);
      assert.equal(file(t, 'motion-layout.ts'), undefined, t.target);
      assert.equal(file(t, 'motion-layout.directive.ts'), undefined, t.target);
      assert.equal(file(t, 'motion-drag.directive.ts'), undefined, t.target);
      assert.doesNotMatch(components(t), /motionLayout|motionDrag|MotionLayout|MotionDrag/, t.target);
    }
  } finally {
    p.remove();
  }
});

test('what is not played as React plays it keeps a located warning', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { motion } from 'framer-motion';
export function Entry({ wide }: { wide: boolean }) {
  return (
    <motion.div
      drag
      dragConstraints={wide ? { left: -200, right: 200 } : { left: -20, right: 20 }}
      whileDrag="held"
      variants={{ held: { scale: 1.1 } }}
    >
      Card
    </motion.div>
  );
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['svelte', 'angular'] });
    for (const t of r.targets) {
      const warnings = t.diagnostics.filter((d) => d.code === 'motion-prop');
      assert.ok(warnings.some((d) => /dragConstraints is read when the element is created/.test(d.message) && d.line === 7), `${t.target}: ${loud(t).join(' | ')}`);
      assert.ok(warnings.some((d) => /whileDrag is played only when it is written as values/.test(d.message) && d.line === 8), `${t.target}: ${loud(t).join(' | ')}`);
      assert.equal(t.status, 'partial', t.target);
    }
  } finally {
    p.remove();
  }
});

test('layout: an update made outside an event (an effect, a timer) keeps a located warning', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
export function Entry() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWide(true), 500);
    return () => clearTimeout(id);
  }, []);
  return (
    <motion.div layout className={wide ? 'w-64' : 'w-32'} style={{ borderRadius: 8 }}>
      Box
    </motion.div>
  );
}
`,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['svelte', 'angular'] });
    for (const t of r.targets) {
      const warnings = t.diagnostics.filter((d) => d.code === 'motion-prop');
      assert.ok(warnings.some((d) => /also updates from an effect; a layout change made there is not animated/.test(d.message) && d.line === 11), `${t.target}: ${loud(t).join(' | ')}`);
      assert.equal(t.status, 'partial', t.target);
    }
  } finally {
    p.remove();
  }
});

test('drag on Vue beside other Framer props motion-v plays: a located warning; Vue files without drag get no drag file', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { motion } from 'framer-motion';
export function Entry() {
  return (
    <div>
      <motion.div drag="x" animate={{ opacity: 0.8 }}>Both</motion.div>
      <motion.div animate={{ opacity: 0.5 }}>Plain</motion.div>
    </div>
  );
}
`,
  });
  const q = tempProject({ 'Entry.tsx': "import { motion } from 'framer-motion';\nexport function Entry() { return <motion.div layoutId=\"a\" animate={{ x: 4 }} />; }\n" });
  try {
    const [vue] = (await compile(p.file('Entry.tsx'), { targets: ['vue'] })).targets;
    assert.ok(vue);
    assert.ok(vue.diagnostics.some((d) => d.code === 'motion-prop' && /drags with motion's drag\(\) while motion-v plays/.test(d.message) && d.line === 6), loud(vue).join(' | '));
    assert.match(components(vue), /<motion\.div\s+v-motion-drag="\{\s*drag: 'x',?\s*\}"/);
    const [plain] = (await compile(q.file('Entry.tsx'), { targets: ['vue'] })).targets;
    assert.ok(plain);
    assert.deepEqual(loud(plain), []);
    assert.equal(file(plain, 'motion-layout.ts'), undefined);
    assert.doesNotMatch(components(plain), /v-motion-drag|vMotionDrag/);
  } finally {
    p.remove();
    q.remove();
  }
});

test('layout on Vue beside other Framer props stays with motion-v and keeps a located warning; layoutId stays with motion-v, clean', async () => {
  const p = tempProject({
    'Entry.tsx': `
import { motion } from 'framer-motion';
export function Entry({ on }: { on: boolean }) {
  return (
    <div>
      <motion.div layout animate={{ opacity: on ? 1 : 0.5 }}>Both</motion.div>
      <motion.div layoutId="mark" className="h-1">Shared</motion.div>
    </div>
  );
}
`,
  });
  try {
    const [vue] = (await compile(p.file('Entry.tsx'), { targets: ['vue'] })).targets;
    assert.ok(vue);
    const warnings = vue.diagnostics.filter((d) => d.code === 'motion-prop');
    assert.equal(warnings.length, 1, loud(vue).join(' | '));
    assert.match(warnings[0]?.message ?? '', /animates `layout` along another path than React/);
    assert.equal(warnings[0]?.line, 6);
    assert.match(components(vue), /<motion\.div\s+layout\s+:animate=/);
    assert.match(components(vue), /<motion\.div layout-id="mark"|<motion\.div layoutId="mark"/);
    assert.equal(file(vue, 'motion-layout.ts'), undefined);
  } finally {
    p.remove();
  }
});
