import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repair } from '../../src/index.js';
import type { GateResult } from '../../src/gate.js';
import { tempProject } from '../helpers.js';
import { STAMP, VUE_CORRECT, VUE_LEAKS, VUE_WRONG_DIGIT, VUE_WRONG_PIXELS, assertStampRefused, scripted } from '../assist-writers.js';

// `antheo-morph gate` in the browser, through the CLI: a correct hand-written candidate passes all four gates (exit 0),
// one that renders differently fails the browser gate (exit 3), one that leaks fails the unmount gate (exit 3). Then
// assisted mode without a script: auto-steps is its default, so a candidate that looks right but whose button does
// nothing is rejected on behaviour. No test calls a provider (stand-in writers, tests/assist-writers.ts).
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');
const STEPS = [{ name: 'add', action: 'click', target: { role: 'button', name: 'Add' } }];

function gateCli(...args: string[]): { status: number | null; result: GateResult; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, 'gate', ...args, '--json'], { encoding: 'utf8', timeout: 400_000 });
  assert.equal(r.error, undefined, `the CLI ran (${r.error ? String(r.error) : ''})`);
  return { status: r.status, result: JSON.parse(r.stdout) as GateResult, stderr: r.stderr };
}

const show = (label: string, r: GateResult): void => console.log(`  ${label}: passed ${r.passed}, failed ${r.failedGate}, min ${r.score.minMatch}, ${r.reason ?? ''}`);

test('gate (vue, CLI): correct -> exit 0 with --auto-steps --unmount; wrong pixels -> exit 3 at browser; leaking -> exit 3 at unmount', { timeout: 1_200_000 }, async () => {
  const p = tempProject({ 'AssistStamp.tsx': readFileSync(STAMP, 'utf8'), 'ok/AssistStamp.vue': VUE_CORRECT, 'dark/AssistStamp.vue': VUE_WRONG_PIXELS, 'leak/AssistStamp.vue': VUE_LEAKS, 'steps.json': JSON.stringify(STEPS) });
  try {
    await assertStampRefused(['vue'], p.file('AssistStamp.tsx'));
    const ok = gateCli(p.file('AssistStamp.tsx'), '--candidate', p.file('ok/AssistStamp.vue'), '--target', 'vue', '--auto-steps', '--unmount');
    show('correct', ok.result);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.result.passed, true);
    assert.deepEqual(ok.result.gates.map((g) => g.status), ['pass', 'pass', 'pass', 'pass']);
    assert.ok((ok.result.discoveredSteps?.length ?? 0) >= 1, 'auto-steps found the Add button');
    assert.ok(ok.result.score.steps.length >= 1);
    assert.ok((ok.result.score.minMatch ?? 0) >= 0.99);
    assert.equal(ok.result.leaks?.clean, true);

    const dark = gateCli(p.file('AssistStamp.tsx'), '--candidate', p.file('dark/AssistStamp.vue'), '--target', 'vue', '--steps', p.file('steps.json'));
    show('wrong pixels', dark.result);
    assert.equal(dark.status, 3, dark.stderr);
    assert.equal(dark.result.failedGate, 'browser');
    assert.match(dark.result.reason ?? '', /% of pixels match React's \(needs 99%\)/);
    assert.ok((dark.result.score.minMatch ?? 1) < 0.99);
    assert.deepEqual(dark.result.gates.map((g) => g.status), ['pass', 'pass', 'fail', 'not-run']);

    const leak = gateCli(p.file('AssistStamp.tsx'), '--candidate', p.file('leak/AssistStamp.vue'), '--target', 'vue', '--steps', p.file('steps.json'), '--unmount');
    show('leaking', leak.result);
    assert.equal(leak.status, 3, leak.stderr);
    assert.equal(leak.result.failedGate, 'unmount');
    assert.match(leak.result.reason ?? '', /1 interval/);
    assert.ok((leak.result.score.minMatch ?? 0) >= 0.99, 'the leaking file renders exactly');
    assert.equal(leak.result.leaks?.clean, false);
  } finally {
    p.remove();
  }
});

test('assisted mode without a script discovers one by default: a button that does nothing is rejected, the correct file is accepted', { timeout: 900_000 }, async () => {
  await assertStampRefused(['vue']);
  const inert = VUE_CORRECT.replace('@click="n = n + 1"', '@click="n = n"');
  assert.notEqual(inert, VUE_CORRECT);
  const { writer, calls } = scripted([inert, VUE_CORRECT]);
  const r = await repair(STAMP, { target: 'vue', writer });
  for (const a of r.attempts) console.log(`  attempt ${a.iteration}: ${a.accepted ? 'accepted' : `rejected by ${a.failedGate}`}, score ${a.score}, ${a.reason}`);
  assert.equal(calls.length, 2);
  assert.deepEqual(r.attempts.map((a) => a.failedGate), ['browser', null]);
  assert.match(r.attempts[0]?.reason ?? '', /step "/);
  assert.equal(r.accepted, true);
  assert.match(r.diagnostics.find((d) => d.code === 'assisted')?.message ?? '', /3 states and \d+ steps?/);
});


test('gate (vue, CLI): one wrong digit, a few pixels and every pixel score above 99%, fails the browser gate on what the page shows', { timeout: 900_000 }, async () => {
  const p = tempProject({ 'AssistStamp.tsx': readFileSync(STAMP, 'utf8'), 'digit/AssistStamp.vue': VUE_WRONG_DIGIT });
  try {
    // no steps: at rest, where the wrong digit is the only difference and every pixel score is above the bar
    const digit = gateCli(p.file('AssistStamp.tsx'), '--candidate', p.file('digit/AssistStamp.vue'), '--target', 'vue', '--unmount');
    show('wrong digit', digit.result);
    assert.equal(digit.status, 3, digit.stderr);
    assert.equal(digit.result.failedGate, 'browser');
    // the pixel score alone would pass it: the content check is what fails it
    assert.ok((digit.result.score.minMatch ?? 0) >= 0.99, `every pixel score is above the bar (${digit.result.score.minMatch})`);
    assert.match(digit.result.reason ?? '', /^at rest: the text it shows differs from React's: "Add ?Count ?1" where React's is "Add ?Count ?0"/);
  } finally {
    p.remove();
  }
});
