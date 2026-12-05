import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { verify } from '../../src/index.js';
import { FIXTURES, PACKAGE_ROOT } from '../helpers.js';

/**
 * Framer Motion's SVG shapes on every target. Angular: a component rendered inside <svg> (a dot grid whose dots are a child component, every other one scaled up by Framer
 * Motion): in Angular the child's host is an SVG <g>, and the shapes it draws must match React's, the scaled ones about
 * their own centre as Framer scales an SVG shape. Before that form, the Angular render of such a child was blank.
 */
test('visual: a child component drawn inside <svg> matches React in Angular (>= 99%)', { timeout: 120_000 }, async () => {
  const r = await verify(join(FIXTURES, 'SvgDots.tsx'), { exportName: 'SvgDots', states: ['idle'], reportDir: join(PACKAGE_ROOT, '.verify-out'), targets: ['angular'] });
  assert.equal(r.shots.length, 2, 'React and Angular');
  for (const s of r.shots) {
    assert.ok(s.box.width > 0 && s.box.height > 0, `${s.framework}: zero-size render`);
    assert.ok(s.variance > 0, `${s.framework}: blank render`);
  }
  assert.equal(r.comparisons.length, 1);
  const angular = r.comparisons[0];
  assert.equal(angular?.target, 'angular');
  assert.ok((angular?.match ?? 0) >= 0.99, `angular: ${((angular?.match ?? 0) * 100).toFixed(2)}% < 99%`);
  assert.deepEqual(r.pageErrors, []);
  // no error or warning (verify leaves out the info that the <g> host is one element more than React renders)
  assert.deepEqual(r.diagnostics.map((d) => `${d.severity} ${d.target ?? ''} ${d.code}`), []);
  console.log(`  SvgDots: angular ${((angular?.match ?? 0) * 100).toFixed(2)}%`);
});

/**
 * The same dots on Vue (motion-v renders Framer's own SVG styles) and Svelte (the motion action, which centres a
 * transformed SVG shape as Framer does; before it, the scaled dots grew from the corner of the <svg>, 97.75%).
 */
test('visual: Framer scales SVG shapes about their own centre on Vue and Svelte too (>= 99%)', { timeout: 120_000 }, async () => {
  const r = await verify(join(FIXTURES, 'SvgDots.tsx'), { exportName: 'SvgDots', states: ['idle'], reportDir: join(PACKAGE_ROOT, '.verify-out'), targets: ['vue', 'svelte'] });
  assert.equal(r.shots.length, 3, 'React, Vue and Svelte');
  for (const s of r.shots) {
    assert.ok(s.box.width > 0 && s.box.height > 0, `${s.framework}: zero-size render`);
    assert.ok(s.variance > 0, `${s.framework}: blank render`);
  }
  assert.deepEqual(r.comparisons.map((c) => c.target).sort(), ['svelte', 'vue']);
  for (const c of r.comparisons) assert.ok(c.match >= 0.99, `${c.target}: ${(c.match * 100).toFixed(2)}% < 99%`);
  assert.deepEqual(r.pageErrors, []);
  assert.deepEqual(r.diagnostics.map((d) => `${d.severity} ${d.target ?? ''} ${d.code}`), []);
  console.log(`  SvgDots: ${r.comparisons.map((c) => `${c.target} ${(c.match * 100).toFixed(2)}%`).join(', ')}`);
});
