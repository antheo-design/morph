import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { AnyTarget } from '../../src/any/index.js';
import { NO_PAGE } from '../readers/page.js';
import { convertSample, difference, samples } from './samples.js';

export interface Expected {
  /** samples that are refused, and the codes of what stands in the way */
  refused: Readonly<Record<string, readonly string[]>>;
  /** samples that are converted and do something else than the original: what. Empty is the aim */
  differs?: Readonly<Record<string, string>>;
}

/**
 * Converts every Vue sample of the reader's tests to one framework and, where it can be run here, plays it beside the original.
 * What is not right yet stands in the lists by name, and a list is wrong as soon as one of its samples is right.
 */
export function everySample(target: AnyTarget, { refused, differs = {} }: Expected): void {
  const all = samples();
  for (const id of [...Object.keys(refused), ...Object.keys(differs)]) assert.ok(all.some((s) => s.id === id), `there is no sample ${id}`);
  for (const sample of all) {
    it(sample.id, { skip: NO_PAGE }, async () => {
      const result = await convertSample(sample, [target]);
      const [made] = result.targets;
      assert.ok(made);
      const errors = [...new Set(made.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code))].sort();
      assert.deepEqual(errors, [...(refused[sample.id] ?? [])].sort(), made.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('\n'));
      if (errors.length) {
        assert.deepEqual([made.status, made.files, made.proof], ['unsupported', [], null]);
        return;
      }
      assert.ok(made.validated && made.files.length);
      if (target !== 'react' && target !== 'vue') return;
      assert.ok(made.proof, 'it was compared with the original');
      const found = await difference(sample, result, target).catch((e: Error) => e.message);
      if (sample.id in differs) assert.ok(found, `${sample.id} is the same now: take it off the list`);
      else assert.equal(found, null, JSON.stringify(found, null, 1));
    });
  }
}
