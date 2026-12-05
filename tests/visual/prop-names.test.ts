import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { verify } from '../../src/index.js';
import { propsFor } from '../../src/verify/bundle.js';
import { PACKAGE_ROOT } from '../helpers.js';

test('props: each target gets a prop under the name its output declares', () => {
  const props = { className: 'w-72 p-5', onClick: 'x', onValueChange: 'y', label: 'Hi' };
  assert.deepEqual(propsFor('react', props), props);
  assert.deepEqual(propsFor('angular', props), props);
  // Vue renames className only (its emitter's VUE_PROP_RENAMES); callbacks stay as React spells them
  assert.deepEqual(propsFor('vue', props), { class: 'w-72 p-5', onClick: 'x', onValueChange: 'y', label: 'Hi' });
  // Svelte renames className and DOM event props (onclick), not a callback that is no DOM event
  assert.deepEqual(propsFor('svelte', props), { class: 'w-72 p-5', onclick: 'x', onValueChange: 'y', label: 'Hi' });
});

test('props: the benchmark card, given className, matches React in Vue and Svelte at 100%', { timeout: 120_000 }, async () => {
  const file = join(PACKAGE_ROOT, 'benchmark', 'components', 'card.tsx');
  const r = await verify(file, {
    exportName: 'Card',
    props: { className: 'w-72 p-5 text-sm text-zinc-600', children: 'Your workspace is on the Free plan. Upgrade to unlock unlimited projects and audit logs.' },
    targets: ['vue', 'svelte'],
  });
  assert.deepEqual(r.pageErrors, []);
  assert.equal(r.comparisons.length, 6);
  for (const s of r.shots) assert.ok(s.variance > 0 && s.box.width > 0, `${s.framework} ${s.state}: blank`);
  // the class reaches the element: w-72 (288px) is the card's width in every framework
  for (const s of r.shots) assert.equal(Math.round(s.box.width), 288, `${s.framework} ${s.state}: ${s.box.width}px wide`);
  for (const c of r.comparisons) assert.equal(c.match, 1, `${c.target} ${c.state}: ${(c.match * 100).toFixed(2)}%`);
});
