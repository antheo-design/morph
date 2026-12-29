import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkForm } from '../../../src/form/check.js';
import { NO_PAGE } from '../page.js';
import { firstDifference } from '../side-by-side.js';
import { plainly, playForm, playVue, unitsOf } from './beside.js';
import { BENCHMARKED, converted, runnable, unreadIn } from './samples.js';

/**
 * What Morph writes for Vue, read back: every component of the benchmark is converted here with the compiler as it is, so
 * a change of its output that the reader does not know shows at once.
 */

for (const c of BENCHMARKED) {
  test(`${c.id}: the Vue that Morph writes is read whole, and does the same from its form`, async (at) => {
    const source = await converted(c);
    const units = unitsOf(source.files);
    assert.deepEqual(unreadIn(units).map((u) => u.code), []);
    for (const [file, unit] of units) assert.deepEqual(checkForm(unit), [], file);
    if (NO_PAGE) return at.skip(NO_PAGE);
    const sample = runnable(source, units);
    const [written, read] = [plainly(await playVue(sample)), plainly(await playForm(sample, units))];
    assert.ok(!written.log[0]!.page.includes('\\nerror '), `the component itself does not render: ${written.log[0]!.page}`);
    assert.equal(firstDifference(written, read), null);
  });
}
