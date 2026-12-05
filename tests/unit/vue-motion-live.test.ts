/**
 * Vue: Framer's useTransform reads its ranges (and a transformer the props it closes over) and useSpring its options on
 * every render; motion-v's array and options forms read them once. Where props or state reach them, the output uses
 * motion-v's computed form (`useTransform(() => …)`, a Vue effect that recomputes when what it reads changes) and a
 * computed of the spring options, with no hook-args-once warning. Compiled by the real @vue/compiler-sfc and the strict
 * type check inside `compile`.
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

test('ranges that read props become the computed form; a transformer reading a prop too; spring options a computed', async () => {
  const r = await vue(`import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
export default function Dot({ size, stiff }: { size: number; stiff: number }) {
  const x = useMotionValue(0);
  const w = useTransform(x, [0, 100], [size, size * 2]);
  const s = useSpring(w, { stiffness: stiff });
  const o = useTransform(x, (v: number) => v / size);
  return <motion.div style={{ width: s, opacity: o, x }} />;
}
`);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = file(r, 'Dot.vue');
  assert.match(out, /const w = useTransform\(\(\) => transform\(x\.get\(\), \[0, 100\], \[size, size \* 2\]\)\);/);
  assert.match(out, /const s = useSpring\(\s*w,\s*computed\(\(\) => \(\{\s*stiffness: stiff,?\s*\}\)\),?\s*\);/);
  assert.match(out, /const o = useTransform\(\(\) => \(\(v: number\) => v \/ size\)\(\(?x\)?\.get\(\)\)\);/);
  assert.match(out, /import \{[^}]*\btransform\b[^}]*\} from 'motion-v';/);
});

test('constant ranges and a transformer that reads no prop stay as motion-v forms', async () => {
  const r = await vue(`import { motion, useMotionValue, useTransform } from 'framer-motion';
export default function Dot() {
  const x = useMotionValue(0);
  const w = useTransform(x, [0, 100], [10, 20]);
  const o = useTransform(x, (v: number) => v / 100);
  return <motion.div style={{ width: w, opacity: o, x }} />;
}
`);
  assert.deepEqual(problems(r), []);
  const out = file(r, 'Dot.vue');
  assert.match(out, /useTransform\(x, \[0, 100\], \[10, 20\]\)/);
  assert.doesNotMatch(out, /\btransform\(/);
});
