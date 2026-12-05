/**
 * Svelte and Framer's motion hooks and types. Framer's useTransform and useSpring read their arguments again on every
 * render; motion's mapValue, transformValue and springValue read them when the value is made, so a prop or state given
 * to them is a `hook-args-once` warning (as on Vue and Angular). Framer's React types that `motion` does not export
 * (MotionProps, UseInViewOptions, DOMMotionComponents) become the types `motion` and the DOM have, so a converted file
 * passes the strict type check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const svelteOf = async (source: string) => {
  const p = tempProject({ 'Bar.tsx': source });
  try {
    const r = await compile(p.file('Bar.tsx'), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assertAllCompile('svelte', tr.files);
    return tr;
  } finally {
    p.remove();
  }
};

const said = (tr: { diagnostics: { code: string; severity: string; message: string }[] }): string =>
  tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n');

test('svelte motion hooks: a prop given to useTransform or useSpring is a hook-args-once warning; a motion value is not', async () => {
  const tr = await svelteOf(`import { motion, useMotionValue, useSpring, useTransform } from 'motion/react';
export function Bar({ max, stiffness }: { max: number; stiffness: number }) {
  const x = useMotionValue(50);
  const width = useTransform(x, [0, 100], [0, max]);
  const smooth = useSpring(width, { stiffness });
  const steady = useSpring(width, { stiffness: 300 });
  return <motion.div style={{ width: smooth, height: steady }} />;
}
`);
  const once = tr.diagnostics.filter((d) => d.code === 'hook-args-once');
  assert.equal(once.length, 2, said(tr));
  assert.ok(once.every((d) => d.severity === 'warning'));
  assert.match(once[0]?.message ?? '', /useTransform\(\) is given "max".*mapValue\(\)/);
  assert.match(once[1]?.message ?? '', /useSpring\(\) is given "stiffness".*springValue\(\)/);
  assert.equal(tr.status, 'partial');
});

test("svelte motion types: MotionProps, UseInViewOptions and DOMMotionComponents become motion's and the DOM's types", async () => {
  const tr = await svelteOf(`import { motion, type DOMMotionComponents, type MotionProps, type UseInViewOptions } from 'motion/react';
type Tag = Extract<keyof DOMMotionComponents, 'div' | 'span'>;
type Margin = UseInViewOptions['margin'];
interface BarProps extends Omit<MotionProps, 'children'> {
  as?: Tag;
  margin?: Margin;
  label: string;
}
export function Bar({ label, as = 'span', margin = '0px' }: BarProps) {
  return (
    <motion.div animate={{ opacity: 1 }} data-as={as} data-margin={margin}>
      {label}
    </motion.div>
  );
}
`);
  assert.equal(tr.status, 'clean', said(tr));
  const out = tr.files.find((f) => f.path.endsWith('Bar.svelte'))?.contents ?? '';
  assert.match(out, /import type \{ MotionNodeOptions \} from 'motion';/);
  assert.match(out, /keyof \(HTMLElementTagNameMap & SVGElementTagNameMap\)/);
  assert.match(out, /NonNullable<Parameters<typeof import\('motion'\)\.inView>\[2\]>\['margin'\]/);
  assert.doesNotMatch(out, /MotionProps|DOMMotionComponents|UseInViewOptions/);
});
