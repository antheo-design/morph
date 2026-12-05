import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreFidelity } from '../../src/targets/react-native/fidelity.js';
import type { GraphNode } from '../../src/pipeline.js';

const node = (rel: string, code: string): GraphNode => ({ file: `/p/${rel}`, rel, code, deps: [], css: rel.endsWith('.css') });

test('a plain flex component keeps nearly everything', () => {
  const r = scoreFidelity([node('A.tsx', "export const A = () => <div className=\"flex gap-2 p-4 bg-white\"><span>Hi</span></div>;")], new Map(), []);
  assert.equal(r.score, 100);
  assert.deepEqual(r.lost, []);
  assert.ok(r.kept.some((k) => /NativeWind/.test(k)));
});

test('each lost web feature lowers the score by its weight', () => {
  const code = `export function B() {
  useEffect(() => { const ctx = c.current.getContext('2d'); window.addEventListener('resize', f); }, []);
  return <div className="hover:bg-blue-500 bg-[linear-gradient(90deg,#000,#fff)] backdrop-blur transition-colors before:content-['']" onMouseEnter={f} />;
}`;
  const r = scoreFidelity([node('B.tsx', code), node('b.css', '@keyframes spin { to { rotate: 360deg } }')], new Map(), []);
  const features = r.lost.map((l) => l.feature);
  for (const f of ['canvas', 'stylesheet', 'css-gradients', 'hover', 'keyframe-animations', 'blur-filters', 'transitions', 'pseudo-elements', 'dom-apis']) assert.ok(features.includes(f), f);
  const expected = Math.max(0, 100 - r.lost.reduce((s, l) => s + l.weight, 0));
  assert.equal(r.score, expected);
  assert.equal(r.score, 0);
});

test('motion features Reanimated cannot take are counted', () => {
  const r = scoreFidelity([node('C.tsx', "import { motion } from 'framer-motion';\nexport const C = () => <motion.div layoutId=\"x\" />;")], new Map(), [{ code: 'rn-motion', severity: 'warning', message: 'layoutId' }]);
  assert.ok(r.lost.some((l) => l.feature === 'motion-partial'));
  assert.ok(r.kept.some((k) => /Reanimated/.test(k)));
});
