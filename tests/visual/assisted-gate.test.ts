import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { batch, compile, repair } from '../../src/index.js';
import type { VerifyStep } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { ANGULAR_CORRECT, ANGULAR_TYPE_ERROR, STAMP, SVELTE_CORRECT, assertStampRefused, VUE_CORRECT, VUE_LEAKS, VUE_WRONG_PIXELS, scripted } from '../assist-writers.js';

// assisted mode's whole gate in the browser, with stand-in writers (no test calls a provider): a file that compiles but
// renders differently is rejected by pixels, one that leaks by the unmount check, a correct one is accepted as `assisted`
// the fixture and the precondition every test here starts with (tests/assist-writers.ts)
// a step that changes the React render (the count goes from 0 to 1)
const STEPS: VerifyStep[] = [{ name: 'add', action: 'click', target: { role: 'button', name: 'Add' } }];

test('assisted (vue): renders differently -> rejected by the browser gate; leaks -> rejected by the unmount gate; correct -> accepted', { timeout: 600_000 }, async () => {
  await assertStampRefused(['vue']);
  const own = (await compile(STAMP, { targets: ['vue'] })).targets[0];
  assert.ok(own);
  const { writer, calls } = scripted([VUE_WRONG_PIXELS, VUE_LEAKS, VUE_CORRECT]);
  const r = await repair(STAMP, { target: 'vue', writer, verifyOptions: { steps: STEPS } });
  for (const a of r.attempts) console.log(`  attempt ${a.iteration}: ${a.accepted ? 'accepted' : `rejected by ${a.failedGate}`}, score ${a.score}, ${a.reason}`);
  assert.equal(calls.length, 3);
  assert.deepEqual(r.attempts.map((a) => a.failedGate), ['browser', 'unmount', null]);
  assert.deepEqual(r.attempts.map((a) => a.passed), [['compiler', 'typecheck'], ['compiler', 'typecheck', 'browser'], ['compiler', 'typecheck', 'browser', 'unmount']]);
  assert.ok((r.attempts[0]?.score ?? 1) < 0.99, 'the dark card is under 99%');
  assert.match(r.attempts[1]?.reason ?? '', /1 interval/);
  assert.ok((r.attempts[1]?.score ?? 0) >= 0.99, 'the leaking file renders exactly');
  assert.equal(r.accepted, true);
  assert.equal(r.status, 'assisted');
  assert.equal(r.result.status, 'assisted');
  assert.ok((r.finalScore ?? 0) >= 0.99);
  const written = r.files.find((f) => f.path === calls[0]?.generatedPath);
  assert.equal(written?.contents, VUE_CORRECT);
  // the other files are the compiler's
  for (const f of r.files) if (f.path !== written?.path) assert.deepEqual(f, own.files.find((x) => x.path === f.path));
  const warning = r.diagnostics.find((d) => d.code === 'assisted');
  assert.equal(warning?.severity, 'warning');
  assert.match(warning?.message ?? '', /written by a model/);
  assert.match(warning?.message ?? '', /the vue compiler, the strict type check, the browser harness against the React original \(3 states and 1 step/);
  assert.match(warning?.message ?? '', /unmount check/);
  // the compiler's refusal went with the code it was about; the warning repeats it
  assert.equal(r.diagnostics.some((d) => d.severity === 'error'), false);
  assert.match(warning?.message ?? '', /class component/);
});

test('assisted (angular): one that fails the strict Angular compile is rejected; a correct one passes every gate', { timeout: 400_000 }, async () => {
  await assertStampRefused(['angular']);
  const { writer } = scripted([ANGULAR_TYPE_ERROR, ANGULAR_CORRECT], (code) => `\`\`\`ts\n${code}\`\`\``);
  const r = await repair(STAMP, { target: 'angular', writer, verifyOptions: { steps: STEPS } });
  for (const a of r.attempts) console.log(`  attempt ${a.iteration}: ${a.accepted ? 'accepted' : `rejected by ${a.failedGate}`}, score ${a.score}, ${a.reason}`);
  assert.deepEqual(r.attempts.map((a) => a.failedGate), ['compiler', null]);
  assert.match(r.attempts[0]?.reason ?? '', /Angular compiler in strict mode rejected it/);
  assert.equal(r.status, 'assisted');
  assert.match(r.diagnostics.find((d) => d.code === 'assisted')?.message ?? '', /the Angular compiler in strict mode \(ngtsc, strictTemplates\)/);
});

test('assisted (svelte, through batch): a correct hand-written conversion passes every gate and is counted assisted, never clean', { timeout: 300_000 }, async () => {
  const p = tempProject({ 'AssistStamp.tsx': readFileSync(STAMP, 'utf8') });
  try {
    await assertStampRefused(['svelte'], p.file('AssistStamp.tsx'));
    const { writer, calls } = scripted([SVELTE_CORRECT], (code) => `\`\`\`svelte\n${code}\`\`\``);
    const report = await batch(p.dir, { targets: ['svelte'], assist: { writer, verifyOptions: { steps: STEPS } } });
    assert.equal(calls.length, 1);
    assert.deepEqual(report.totals.byTarget.svelte, { clean: 0, partial: 0, unsupported: 0, assisted: 1 });
    assert.deepEqual(report.totals.allTargets, { clean: 0, partial: 0, unsupported: 0, assisted: 1 });
    assert.equal(report.entries[0]?.status, 'assisted');
    assert.deepEqual(report.entries[0]?.diagnostics.map((d) => [d.code, d.severity]), [['assisted', 'warning']]);
  } finally {
    p.remove();
  }
});
