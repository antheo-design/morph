/**
 * The lines `verify` prints for scripted steps and for unmount leaks, from a fixed result object (no browser).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leakLine, stepLines, verifyLines } from '../../src/cli/format.js';
import type { LeakCounts, StepComparison, UnmountLeaks, VerifyResult } from '../../src/types.js';

const NONE: LeakCounts = { raf: 0, intervals: 0, timeouts: 0, listeners: [], observers: [] };

function step(over: Partial<StepComparison>): StepComparison {
  return { step: 'open menu', index: 0, target: 'vue', match: 1, diffPixels: 0, totalPixels: 100, changedInReact: true, changedPixels: 10, changedMatch: 1, state: [], ...over };
}

function leaks(over: Partial<UnmountLeaks>): UnmountLeaks {
  return { framework: 'vue', ...NONE, runtime: NONE, beyondReact: NONE, clean: true, ...over };
}

function result(over: Partial<VerifyResult>): VerifyResult {
  return { file: 'Menu.tsx', exportName: 'Menu', comparisons: [], shots: [], blocked: [], pageErrors: [], minMatch: 1, diagnostics: [], ...over };
}

test('a passing step prints its number, name, target, match and changed region', () => {
  assert.deepEqual(stepLines(step({ index: 2, step: 'pick Two', target: 'svelte', match: 0.9951, changedMatch: 0.987 })), ['  step  3 pick Two svelte  99.51% match, changed region 98.70%']);
});

test('a step React shows no change for says so', () => {
  assert.deepEqual(stepLines(step({ changedMatch: null, changedInReact: false })), ['  step  1 open menu vue     100.00% match  (React shows no change)']);
  assert.deepEqual(stepLines(step({ changedMatch: null, changedInReact: true })), ['  step  1 open menu vue     100.00% match']);
});

test('a failed step prints FAILED with its reason, then each differing DOM fact', () => {
  const lines = stepLines(
    step({
      target: 'angular',
      match: 0,
      changedMatch: 0,
      failure: 'the angular shot is blank',
      state: [
        { fact: 'switch "Email" aria-checked', react: 'true', actual: 'false' },
        { fact: 'focus', react: 'button "Save"', actual: null },
      ],
    }),
  );
  assert.deepEqual(lines, [
    '  step  1 open menu angular 0.00% match, changed region 0.00%  FAILED: the angular shot is blank',
    '    switch "Email" aria-checked: React true, angular false',
    '    focus: React button "Save", angular missing',
  ]);
});

test('a target that leaks prints what it leaves running beyond React', () => {
  const l = leaks({
    framework: 'svelte',
    clean: false,
    beyondReact: { raf: 1, intervals: 2, timeouts: 0, listeners: [{ target: 'window', type: 'resize', count: 3 }], observers: [{ kind: 'ResizeObserver', count: 1 }] },
  });
  assert.equal(leakLine(l), '  unmount svelte  leaves running (beyond React): 1 requestAnimationFrame loop, 2 intervals, window resize listener ×3, 1 ResizeObserver');
});

test('clean targets, React itself and an unmeasured React print their own wording', () => {
  assert.equal(leakLine(leaks({ framework: 'vue' })), '  unmount vue     leaves nothing that React does not');
  assert.equal(leakLine(leaks({ framework: 'react', beyondReact: null })), '  unmount react   leaves nothing');
  assert.equal(leakLine(leaks({ framework: 'react', clean: false, beyondReact: null, raf: 1 })), '  unmount react   leaves running: 1 requestAnimationFrame loop');
  assert.equal(leakLine(leaks({ framework: 'angular', clean: false, beyondReact: null })), '  unmount angular not compared (React could not be measured)');
});

test('verifyLines puts states, steps, leaks and diagnostics in one report, in order', () => {
  const lines = verifyLines(
    result({
      comparisons: [{ state: 'idle', target: 'vue', match: 1, diffPixels: 0, totalPixels: 100, changedFromIdle: null }],
      minMatch: 0.5,
      blocked: ['https://x.test/a.png'],
      steps: [step({ match: 0.5, failure: 'it matched nothing' })],
      leaks: [leaks({ framework: 'vue', clean: false, beyondReact: { ...NONE, timeouts: 1 } })],
      diagnostics: [{ code: 'step-blank', severity: 'error', message: 'step "open menu": blank', target: 'vue' }],
      reportPath: 'out/Menu.verify.html',
    }),
  );
  assert.deepEqual(lines, [
    'Menu.tsx · Menu',
    '  idle   vue     100.00% match',
    '  lowest 50.00% · 1 blocked request(s) · 0 page error(s)',
    '  step  1 open menu vue     50.00% match, changed region 100.00%  FAILED: it matched nothing',
    '  unmount vue     leaves running (beyond React): 1 re-armed or pending timeout',
    '  [error] step-blank: step "open menu": blank',
    '  report: out/Menu.verify.html',
  ]);
});
