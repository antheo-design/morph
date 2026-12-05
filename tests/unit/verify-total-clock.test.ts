/**
 * verify's total clock (armTotalClock): time a run waits on once-per-process work (the Angular linker's first link)
 * postpones the timeout, but only up to an allowance; a wait that never ends (a linker thread alive but never answering)
 * still ends in the timeout, with a message that says the allowance was exceeded. Short test values stand in for the
 * real 60 s clock and 180 s allowance.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_EXCUSED_MS, armTotalClock } from '../../src/verify/runner.js';

/** Resolves with the message and the time the clock fired after, or null if it has not fired within `limitMs`. */
function watch(totalMs: number, allowanceMs: number, takeExcused: () => number, limitMs: number): Promise<{ message: string; after: number } | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    let stop: () => void = () => undefined;
    const guard = setTimeout(() => {
      stop();
      resolve(null);
    }, limitMs);
    stop = armTotalClock(totalMs, allowanceMs, takeExcused, (message) => {
      clearTimeout(guard);
      resolve({ message, after: Date.now() - started });
    });
  });
}

test('verify clock: a wait on one-time work that never ends still times out, once the allowance is used up', async () => {
  // an open wait: every look reports more excused time (VerifyRun.takeExcused gives at least a second while a wait is open)
  const fired = await watch(50, 200, () => 40, 5000);
  assert.ok(fired, 'the clock fired');
  assert.match(fired.message, /exceeded its allowance of 0\.2s/);
  // the clock's own 50 ms plus the 200 ms allowance, not more than a little scheduling slack
  assert.ok(fired.after >= 240 && fired.after < 1500, `fired after ${fired.after} ms`);
});

test('verify clock: a finished wait within the allowance postpones the timeout by its length; no wait, no postponement', async () => {
  let reports = [120];
  const postponed = await watch(50, 1000, () => reports.shift() ?? 0, 5000);
  assert.ok(postponed);
  assert.equal(postponed.message, 'verify took longer than 0.05s and was stopped');
  assert.ok(postponed.after >= 165, `fired after ${postponed.after} ms`);
  reports = [];
  const plain = await watch(50, 1000, () => 0, 5000);
  assert.ok(plain);
  assert.equal(plain.message, 'verify took longer than 0.05s and was stopped');
  assert.ok(plain.after < 160, `fired after ${plain.after} ms`);
});

test('verify clock: the allowance is a fixed bound, a generous multiple of the measured worst one-time wait', () => {
  assert.equal(MAX_EXCUSED_MS, 180_000);
});

test('verify clock: stopping the clock before it fires means it never fires', async () => {
  let fired = false;
  const stop = armTotalClock(30, 0, () => 0, () => {
    fired = true;
  });
  stop();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(fired, false);
});
