import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkForm } from '../../../src/form/check.js';
import { CALLED, firstDifference } from '../side-by-side.js';
import { NO_PAGE } from '../page.js';
import { plainly, playAngular, playForm } from './beside.js';
import { BENCHMARKED, converted, unitsOf, unreadIn } from './samples.js';

/**
 * What Morph writes for Angular, read back: every component of the benchmark is converted here with the compiler as it is,
 * so a change of its output that the reader does not know shows at once.
 */

/** What cannot be read, by component: the piece of the output, and why the form has nothing for it. */
const UNREAD: Record<string, string[]> = {};

for (const c of BENCHMARKED) {
  test(`${c.id}: the Angular that Morph writes is read whole, and does the same from its form`, async (at) => {
    const { files } = await converted(c);
    const units = unitsOf(files);
    assert.deepEqual([...new Set(unreadIn(units).map((u) => u.code))], UNREAD[c.id] ?? []);
    for (const [file, unit] of units) assert.deepEqual(checkForm(unit), [], file);
    if (UNREAD[c.id]) return;
    if (NO_PAGE) return at.skip(NO_PAGE);
    const main = [...units].find(([, u]) => u.components.some((x) => x.name === c.export && x.exported))![0];
    const events = units.get(main)!.components.find((x) => x.name === c.export)!.props.map((p) => p.name).filter((n) => /^on[A-Z]/.test(n));
    const moves = Object.keys(files).some((f) => /motion/.test(f));
    const sample = { files, main, props: { ...Object.fromEntries(events.map((n) => [n, CALLED])), ...c.props, ...(c.children === undefined ? {} : { children: c.children }) }, actions: 24, ...(moves ? { settle: 4000 } : {}) };
    const [written, read] = [plainly(await playAngular(sample, units)), plainly(await playForm(sample, units))];
    assert.ok(!written.log[0]!.page.includes('\nerror '), `the component itself does not render: ${written.log[0]!.page}`);
    assert.equal(firstDifference(written, read), null);
  });
}
