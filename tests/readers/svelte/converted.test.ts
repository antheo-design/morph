import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkForm } from '../../../src/form/check.js';
import { NO_PAGE } from '../page.js';
import { firstDifference } from '../side-by-side.js';
import { plainly, playForm, playSvelte, unitsOf } from './beside.js';
import { BENCHMARKED, converted, runnable, unreadIn } from './samples.js';

/**
 * What Morph writes for Svelte, read back: every component of the benchmark is converted here with the compiler as it is,
 * so a change of its output that the reader does not know shows at once.
 */

/** What cannot be read, by component: the piece of the output, and why the form has nothing for it. */
const UNREAD: Record<string, string[]> = {};

for (const c of BENCHMARKED) {
  test(`${c.id}: the Svelte that Morph writes is read whole, and does the same from its form`, async (at) => {
    const source = await converted(c);
    const units = unitsOf(source.files);
    assert.deepEqual(unreadIn(units).map((u) => u.code), UNREAD[c.id] ?? []);
    for (const [file, unit] of units) assert.deepEqual(checkForm(unit), [], file);
    if (UNREAD[c.id]) return;
    if (NO_PAGE) return at.skip(NO_PAGE);
    // Morph's motion actions and Framer Motion play an animation in frames of their own; both end in the same place
    const moves = Object.keys(source.files).some((f) => /motion-(?:action|layout)\.ts$/.test(f));
    const sample = { ...runnable(source, units), ...(moves ? { settle: 4000 } : {}) };
    const [written, read] = [plainly(await playSvelte(sample)), plainly(await playForm(sample, units))];
    assert.ok(!written.log[0]!.page.includes('\nerror '), `the component itself does not render: ${written.log[0]!.page}`);
    assert.equal(firstDifference(written, read), null);
  });
}
