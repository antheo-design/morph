/**
 * With no React render there is no reference: every target is `unmeasured` for the same reason. A blank target next to a
 * React render that has content is not that case.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REACT_BLANK_REASON, reactRendersNothing, unmeasuredReason } from '../../src/verify/verdict.js';
import type { StateShot } from '../../src/types.js';
import { propsFor } from '../../src/verify/bundle.js';
import { VUE_PROP_RENAMES } from '../../src/targets/vue/emit.js';

function shot(framework: StateShot['framework'], variance: number, width = 100, height = 40): StateShot {
  return { state: 'idle', framework, png: Buffer.alloc(0), box: { width, height }, variance };
}

test('React rendering nothing is unmeasured, with one reason, whatever the targets rendered', () => {
  for (const targets of [[shot('vue', 0), shot('svelte', 0), shot('angular', 0)], [shot('vue', 0), shot('svelte', 12), shot('angular', 0, 0, 0)], []]) {
    const shots = [shot('react', 0), ...targets];
    assert.equal(reactRendersNothing({ shots }), true);
    assert.equal(unmeasuredReason({ shots }), REACT_BLANK_REASON);
  }
  assert.equal(unmeasuredReason({ shots: [shot('react', 5, 0, 0), shot('vue', 5)] }), REACT_BLANK_REASON, 'an empty box is nothing too');
});

test('a blank target against a React render with content is not unmeasured (it stays a failure that scores 0)', () => {
  const shots = [shot('react', 8), shot('vue', 0), shot('svelte', 0, 0, 0), shot('angular', 8)];
  assert.equal(reactRendersNothing({ shots }), false);
  assert.equal(unmeasuredReason({ shots }), null);
});

test('no React shot at all is not read as a blank reference', () => {
  assert.equal(unmeasuredReason({ shots: [shot('vue', 0)] }), null);
});

test('the verify bundler renames props with the Vue emitter\'s own table', () => {
  assert.ok(VUE_PROP_RENAMES.size > 0);
  for (const [react, vue] of VUE_PROP_RENAMES) assert.deepEqual(propsFor('vue', { [react]: 'x', label: 'y' }), { [vue]: 'x', label: 'y' });
  assert.deepEqual(propsFor('svelte', { className: 'a', onClick: 'f' }), { class: 'a', onclick: 'f' });
  assert.deepEqual(propsFor('angular', { className: 'a' }), { className: 'a' });
});
