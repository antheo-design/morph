import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { allNames } from '../../../src/form/rename.js';
import type { FormUnit } from '../../../src/form/types.js';
import { writeReact } from '../../../src/writers/react/index.js';
import { NO_PAGE } from '../../readers/page.js';
import { CALLED, firstDifference } from '../../readers/side-by-side.js';
import { live, seenInReact, seenInVue } from './runs.js';
import { SAMPLES } from './samples.js';

/** What somebody would write who took the reads for React's own, and listed for an effect all it mentions. */
function naive(unit: FormUnit): FormUnit {
  for (const c of unit.components) {
    for (const s of c.steps) {
      if (s.kind !== 'effect' || s.deps !== 'tracked') continue;
      const cells = [...allNames(s.body)].filter((n) => c.names.get(n) === 'cell');
      s.deps = cells.map((n) => t.identifier(n));
    }
  }
  return { ...unit, reads: 'snapshot' };
}

for (const [name, { code, fault, change, given, later, copies }] of Object.entries(SAMPLES)) {
  test(name, { skip: NO_PAGE }, async () => {
    const use = { props: { log: CALLED, ...given }, ...(later ? { later } : {}), ...(copies ? { copies } : {}) };
    const vue = await seenInVue(live(code, change), use);
    assert.ok(new Set(vue.log.map((l) => l.page + l.calls.join())).size > 2, 'nothing happened in this run');
    const written = await writeReact(live(code, change));
    assert.deepEqual(written.refused, []);
    const difference = firstDifference(vue, await seenInReact(written.code!, use));
    assert.equal(difference, null, `${JSON.stringify(difference, null, 2)}\n${written.code}`);
    // and the run is one that tells right from wrong
    const wrong = fault ? fault(written.code!) : (await writeReact(naive(live(code, change)))).code!;
    assert.notEqual(wrong, written.code);
    assert.notEqual(firstDifference(vue, await seenInReact(wrong, use)), null, `the comparison does not see what is wrong here:\n${wrong}`);
  });
}
