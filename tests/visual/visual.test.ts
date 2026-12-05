import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { verify } from '../../src/index.js';
import { PIXEL_THRESHOLD } from '../../src/verify/diff.js';
import { FIXTURES, tempProject } from '../helpers.js';
import { registerVisualCases, type Case } from '../visual-cases.js';

// The Antheo site components of this list (ShinyButton, ArcLoader, VerificationCode) are in tests/site/visual/visual-site.test.ts.
const CASES: Case[] = [
  { name: 'Tailwind hover/active button (fixture)', file: join(FIXTURES, 'PressButton.tsx'), exportName: 'PressButton', interactive: ['hover', 'active'], angular: true },
  { name: 'Framer Motion spring card (fixture)', file: join(FIXTURES, 'SpringCard.tsx'), exportName: 'SpringCard', interactive: ['hover', 'active'], angular: true },
  { name: 'Canvas 2D animated effect (fixture)', file: join(FIXTURES, 'CanvasWaves.tsx'), exportName: 'CanvasWaves', interactive: ['hover'], angular: true },
];

test('the pixel threshold is never looser than 0.1', () => {
  assert.ok(PIXEL_THRESHOLD <= 0.1);
});

registerVisualCases(CASES);

test('visual: two blank renders never count as a match', { timeout: 90_000 }, async () => {
  const p = tempProject({ 'Empty.tsx': 'export function Empty({ items }: { items?: string[] }) { return <div>{(items ?? []).map((i) => <span key={i}>{i}</span>)}</div>; }\n' });
  try {
    const r = await verify(p.file('Empty.tsx'), { exportName: 'Empty', states: ['idle'] });
    assert.ok(r.comparisons.length > 0);
    for (const c of r.comparisons) assert.equal(c.match, 0, `${c.target}: blank vs blank scored ${c.match}`);
    assert.equal(r.minMatch, 0);
    assert.ok(r.diagnostics.some((d) => d.code === 'verify-blank' && /both renders are blank/.test(d.message)));
  } finally {
    p.remove();
  }
});

test('visual: a component that fills its box is given the viewport with fill, and is blank without it', { timeout: 90_000 }, async () => {
  const p = tempProject({ 'Wash.tsx': "export function Wash({ color = '#7c3aed' }: { color?: string }) { return <div style={{ width: '100%', height: '100%', background: `linear-gradient(90deg, ${color}, #f0abfc)` }} />; }\n" });
  try {
    const centred = await verify(p.file('Wash.tsx'), { exportName: 'Wash', states: ['idle'], targets: ['vue'] });
    assert.equal(centred.minMatch, 0, 'a zero-height box draws nothing, and nothing never counts');
    const filled = await verify(p.file('Wash.tsx'), { exportName: 'Wash', states: ['idle'], fill: true });
    for (const s of filled.shots) assert.ok(s.box.height > 0 && s.variance > 0, `${s.framework}: drawn`);
    assert.ok(filled.minMatch >= 0.99, `fill: ${filled.minMatch}`);
  } finally {
    p.remove();
  }
});

test('visual: one target that fails to render is reported for that target; the others are still compared', { timeout: 120_000 }, async () => {
  // a Vue file that compiles but cannot be built (it imports a file that is not there): Vue's failure, never Svelte's
  const broken = [{ path: 'components/PressButton.vue', kind: 'component' as const, contents: "<script setup lang=\"ts\">\nimport { boom } from './not-there';\n</script>\n\n<template>\n  <button>{{ boom }}</button>\n</template>\n" }];
  const r = await verify(join(FIXTURES, 'PressButton.tsx'), { exportName: 'PressButton', states: ['idle'], targets: ['vue', 'svelte'], files: { vue: broken } });
  const vue = r.diagnostics.filter((d) => d.target === 'vue' && d.code === 'render-failed');
  assert.equal(vue.length, 1, JSON.stringify(r.diagnostics));
  assert.match(vue[0]?.message ?? '', /vue did not build/);
  assert.ok(!r.comparisons.some((c) => c.target === 'vue'), 'no comparison for a target that did not render');
  const svelte = r.comparisons.filter((c) => c.target === 'svelte');
  assert.equal(svelte.length, 1);
  assert.ok((svelte[0]?.match ?? 0) >= 0.99);
});
