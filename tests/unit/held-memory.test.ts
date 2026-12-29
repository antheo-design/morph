/** What a thread holds is told apart from waste that is not collected yet (utils/held-memory, for the batch and mcp threads). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdsMoreThan } from '../../src/utils/held-memory.js';

const inUse = (): number => process.memoryUsage().heapUsed / 2 ** 20;
/** About 80 MB of small objects. */
const objects = (): object[] => Array.from({ length: 1_000_000 }, (_, i) => ({ i, own: [i] }));

test('a heap full of waste holds little, one full of objects in use holds them', async () => {
  const limit = inUse() + 40;
  assert.equal(await holdsMoreThan(limit), false);

  let kept: object[] | null = objects();
  assert.equal(await holdsMoreThan(limit), true);
  assert.equal(kept.length, 1_000_000);

  kept = null;
  assert.ok(inUse() > limit, 'the waste is still there when it is asked');
  assert.equal(await holdsMoreThan(limit), false);
});
