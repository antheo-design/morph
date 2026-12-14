import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { batch, compile, repair } from '../../src/index.js';
import { browserVerdict, extractCode } from '../../src/ai/gate.js';
import type { Diagnostic, InteractionState, VerifyResult, VerifyStep } from '../../src/types.js';
import { FIXTURES, tempProject } from '../helpers.js';
import { STAMP, VUE_BROKEN, VUE_CORRECT, VUE_MARKED, VUE_TYPE_ERROR, assertStampRefused, scripted } from '../assist-writers.js';

// assisted mode's gates that run without a browser, with stand-in writers (no test calls a provider); the browser and
// unmount gates are proven in tests/visual/assisted-gate.test.ts

test('assisted: the fixture is refused by the compiler on every web target (so assisted mode starts)', async () => {
  await assertStampRefused();
});

test('assisted: a file the compiler rejects, one that fails the strict type check, one still marked: each rejected by its gate, and the result is the compiler\'s own, unchanged', async () => {
  await assertStampRefused(['vue']);
  const own = (await compile(STAMP, { targets: ['vue'] })).targets[0];
  assert.ok(own);
  const component = own.files.find((f) => f.kind === 'component');
  assert.ok(component);
  assert.notEqual(VUE_MARKED, VUE_CORRECT);
  const { writer, calls } = scripted([VUE_BROKEN, VUE_TYPE_ERROR, VUE_MARKED]);
  const r = await repair(STAMP, { target: 'vue', writer });
  assert.equal(r.triggered, true);
  assert.equal(r.accepted, false);
  assert.equal(calls.length, 3, 'at most 3 attempts');
  assert.deepEqual(r.attempts.map((a) => [a.failedGate, a.passed]), [['compiler', []], ['typecheck', ['compiler']], ['compiler', []]]);
  assert.match(r.attempts[0]?.reason ?? '', /vue compiler rejected it/);
  assert.match(r.attempts[1]?.reason ?? '', /strict type check found 1 error.*TS2345/);
  assert.match(r.attempts[2]?.reason ?? '', /still holds code the compiler marked as not converted/);
  // the writer is told why its previous attempt failed
  assert.equal(calls[0]?.previous, null);
  assert.match(calls[1]?.previous ?? '', /^compiler: /);
  assert.equal(calls[0]?.source.includes('cloneElement'), true);
  assert.equal(calls[0]?.generatedPath, component.path);
  assert.equal(calls[0]?.generated, component.contents);
  // nothing of the rejected attempts is in the result: it is the compiler's, byte for byte
  assert.equal(r.status, own.status);
  assert.deepEqual(r.files, own.files);
  assert.deepEqual(r.diagnostics, own.diagnostics);
  assert.deepEqual(r.result, own);
  assert.equal(r.initialScore, null);
  assert.equal(r.finalScore, null);
});

test('assisted: a reply with no fenced code and a writer that throws are rejected before any gate; a secret never reaches the reason', async () => {
  await assertStampRefused(['vue']);
  const secret = 'sk-ant-api03-TESTSECRETKEY0123456789abcdef';
  let n = 0;
  const r = await repair(STAMP, {
    target: 'vue',
    apiKey: secret,
    maxIterations: 2,
    writer: async () => {
      n++;
      if (n === 1) return 'I would rather describe it in words.';
      throw new Error(`401 bad key ${secret}`);
    },
  });
  assert.deepEqual(r.attempts.map((a) => a.failedGate), ['reply', 'provider']);
  assert.doesNotMatch(r.attempts[1]?.reason ?? '', /TESTSECRETKEY/);
  assert.match(r.attempts[1]?.reason ?? '', /\[redacted\]/);
  assert.equal(r.accepted, false);
});

test('assisted: nothing is asked when nothing blocks, and never for react-native (it has no browser gate)', async () => {
  const clean = scripted([VUE_CORRECT]);
  const r = await repair(join(FIXTURES, 'PressButton.tsx'), { target: 'vue', writer: clean.writer });
  assert.equal(r.triggered, false);
  assert.equal(r.accepted, false);
  assert.equal(clean.calls.length, 0);
  const native = scripted([VUE_CORRECT]);
  const rn = await repair(STAMP, { target: 'react-native', writer: native.writer });
  assert.equal(rn.triggered, false);
  assert.equal(native.calls.length, 0);
  assert.notEqual(rn.status, 'assisted');
});

test('assisted: a missing key stops after the first attempt, with no request made', async () => {
  await assertStampRefused(['vue']);
  let requests = 0;
  const fetchImpl = (async () => {
    requests++;
    return new Response('{}');
  }) as typeof fetch;
  const r = await repair(STAMP, { target: 'vue', provider: 'anthropic', apiKey: '', fetchImpl });
  assert.equal(requests, 0);
  assert.deepEqual(r.attempts.map((a) => [a.failedGate, a.reason]), [['provider', 'No API key for anthropic: set ANTHROPIC_API_KEY.']]);
  assert.equal(r.accepted, false);
});

test('assisted: a component the compiler refused whole (no file emitted) is asked for as a new file where the emitter puts it', async () => {
  const p = tempProject({
    'Boundary.tsx': "import { Component, type ReactNode } from 'react';\nexport function Fallback() { return <p>Fallback</p>; }\nexport class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {\n  state = { failed: false };\n  static getDerivedStateFromError() { return { failed: true }; }\n  render() { return this.state.failed ? <Fallback /> : this.props.children; }\n}\n",
  });
  try {
    const own = (await compile(p.file('Boundary.tsx'), { targets: ['vue'] })).targets[0];
    assert.ok(own?.diagnostics.some((d) => d.code === 'class-component'));
    assert.ok(!own?.files.some((f) => f.path.endsWith('Boundary.vue')), 'no file for the class component');
    // a candidate the type check rejects, so the test never starts a browser
    const { writer, calls } = scripted(["<script setup lang=\"ts\">\nconst n: number = 'x';\n</script>\n<template><p>{{ n }}</p></template>\n"]);
    const r = await repair(p.file('Boundary.tsx'), { target: 'vue', writer, maxIterations: 1, verifyOptions: { exportName: 'Boundary' } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.generatedPath, 'Boundary.vue');
    assert.equal(calls[0]?.generated, '');
    // nothing was accepted (that candidate is wrong), and the result has no trace of the new file
    assert.equal(r.attempts[0]?.failedGate, 'typecheck');
    assert.equal(r.accepted, false);
    assert.deepEqual(r.files, own?.files);
  } finally {
    p.remove();
  }
});

test('assisted: without a provider or a writer it refuses to start', async () => {
  await assert.rejects(repair(STAMP, { target: 'vue' }), /needs a provider/);
});

test('assisted: the browser verdict holds every state, step, page error and the unmount check to the bar; the compile\'s own errors are not the run\'s', () => {
  const NONE = { raf: 0, intervals: 0, timeouts: 0, listeners: [], observers: [] };
  const own: Diagnostic = { code: 'react-runtime', severity: 'error', message: 'cloneElement', target: 'vue' };
  const step = { step: 'add', index: 0, target: 'vue' as const, match: 1, diffPixels: 0, totalPixels: 100, changedInReact: true, changedPixels: 4, changedMatch: 1, state: [] };
  const pass: VerifyResult = {
    file: 'A.tsx',
    exportName: 'A',
    comparisons: (['idle', 'hover', 'active'] as const).map((state) => ({ state, target: 'vue' as const, match: 1, diffPixels: 0, totalPixels: 100, changedFromIdle: null })),
    shots: [],
    blocked: [],
    pageErrors: ['react: a React page error is not the target\'s'],
    minMatch: 1,
    diagnostics: [own],
    leaks: [
      { framework: 'react', ...NONE, runtime: NONE, beyondReact: null, clean: true },
      { framework: 'vue', ...NONE, runtime: NONE, beyondReact: NONE, clean: true },
    ],
    steps: [step],
  };
  const steps: VerifyStep[] = [{ name: 'add', action: 'click', target: { text: 'Add' } }];
  const states: InteractionState[] = ['idle', 'hover', 'active'];
  const verdict = (r: VerifyResult): string | null => {
    const v = browserVerdict(r, 'vue', states, steps, [own]);
    return v ? `${v.gate}: ${v.reason}` : null;
  };
  assert.equal(verdict(pass), null);
  // the compile's own error is excluded; the same code with another message is the run's; another target's is not
  assert.match(verdict({ ...pass, diagnostics: [own, { ...own, message: 'cloneElement in the candidate' }] }) ?? '', /^browser: react-runtime/);
  assert.equal(verdict({ ...pass, diagnostics: [own, { code: 'render-failed', severity: 'error', message: 'svelte did not render', target: 'svelte' }] }), null);
  assert.match(verdict({ ...pass, diagnostics: [{ code: 'render-failed', severity: 'error', message: 'vue did not render', target: 'vue' }] }) ?? '', /^browser: render-failed/);
  assert.match(verdict({ ...pass, comparisons: pass.comparisons.slice(0, 2) }) ?? '', /^browser: the active state was not compared/);
  assert.match(verdict({ ...pass, comparisons: pass.comparisons.map((c) => (c.state === 'hover' ? { ...c, match: 0.985 } : c)) }) ?? '', /^browser: hover: 98\.50%/);
  assert.match(verdict({ ...pass, steps: [] }) ?? '', /^browser: step "add" was not compared/);
  assert.match(verdict({ ...pass, steps: [{ ...step, state: [{ fact: 'focus', react: 'button "Add"', actual: null }] }] }) ?? '', /^browser: step "add": focus is missing, React's is button "Add"/);
  assert.match(verdict({ ...pass, steps: [{ ...step, failure: 'step-missing' }] }) ?? '', /^browser: step "add": step-missing/);
  assert.match(verdict({ ...pass, pageErrors: ['vue: TypeError: x is undefined'] }) ?? '', /^browser: the vue page threw/);
  assert.match(verdict({ ...pass, leaks: pass.leaks?.slice(0, 1) }) ?? '', /^unmount: vue was not measured/);
  const leaking = { ...NONE, intervals: 1 };
  assert.match(verdict({ ...pass, leaks: [pass.leaks?.[0] ?? { framework: 'react', ...NONE, runtime: NONE, beyondReact: null, clean: true }, { framework: 'vue', ...leaking, runtime: NONE, beyondReact: leaking, clean: false }] }) ?? '', /^unmount: .*1 interval/);
  // verify's own leak error belongs to the unmount gate, not the browser gate
  assert.match(verdict({ ...pass, diagnostics: [own, { code: 'unmount-leak', severity: 'error', message: 'vue leaves 1 interval', target: 'vue' }] }) ?? '', /^unmount: vue leaves 1 interval/);
});

test('assisted: the browser verdict holds what the page shows to React\'s, at rest and after each step, where the pixel score passes it', () => {
  const NONE = { raf: 0, intervals: 0, timeouts: 0, listeners: [], observers: [] };
  const step = { step: 'add', index: 0, target: 'vue' as const, match: 1, diffPixels: 0, totalPixels: 100, changedInReact: true, changedPixels: 4, changedMatch: 1, state: [] };
  // a wrong icon at rest: 60 pixels of a 640x480 page, 99.98%, every pixel score above the bar
  const pass: VerifyResult = {
    file: 'A.tsx',
    exportName: 'A',
    comparisons: (['idle', 'hover', 'active'] as const).map((state) => ({ state, target: 'vue' as const, match: 0.9998, diffPixels: 60, totalPixels: 307200, changedFromIdle: null })),
    shots: [],
    blocked: [],
    pageErrors: [],
    minMatch: 0.9998,
    diagnostics: [],
    leaks: [
      { framework: 'react', ...NONE, runtime: NONE, beyondReact: null, clean: true },
      { framework: 'vue', ...NONE, runtime: NONE, beyondReact: NONE, clean: true },
    ],
    steps: [step],
    contentStart: [{ target: 'vue', mismatches: [] }],
  };
  const steps: VerifyStep[] = [{ name: 'add', action: 'click', target: { text: 'Add' } }];
  const verdict = (r: VerifyResult): string | null => {
    const v = browserVerdict(r, 'vue', ['idle', 'hover', 'active'], steps, []);
    return v ? `${v.gate}: ${v.reason}` : null;
  };
  assert.equal(verdict(pass), null, 'the same text and shapes pass, whatever the pixels do under the bar');
  const icon = { fact: 'content icon', react: 'the icon at 55,295 (16x16)', actual: '34% of its pixels differ' };
  assert.match(verdict({ ...pass, contentStart: [{ target: 'vue', mismatches: [icon] }] }) ?? '', /^browser: at rest: the icon at 55,295 \(16x16\) differs from React's: 34% of its pixels differ \(a different icon or mark, or none\)/);
  const digit = { fact: 'content text', react: 'QualityGreatCost$3', actual: 'QualityGoodCost$3' };
  assert.match(verdict({ ...pass, steps: [{ ...step, content: [digit] }] }) ?? '', /^browser: step "add": the text it shows differs from React's: "QualityGoodCost\$3" where React's is "QualityGreatCost\$3"/);
  // another target's difference is not this one's; a run that compared content but not this target's fails
  assert.equal(verdict({ ...pass, contentStart: [{ target: 'vue', mismatches: [] }, { target: 'svelte', mismatches: [icon] }] }), null);
  assert.match(verdict({ ...pass, contentStart: [{ target: 'svelte', mismatches: [] }] }) ?? '', /^browser: what the vue page shows at rest was not compared/);
});

test('assisted in batch: counted on its own only with it on; a rejected attempt leaves the file unsupported', async () => {
  const p = tempProject({ 'AssistStamp.tsx': readFileSync(STAMP, 'utf8') });
  try {
    await assertStampRefused(['vue'], p.file('AssistStamp.tsx'));
    const off = await batch(p.dir, { targets: ['vue'] });
    assert.deepEqual(off.totals.byTarget.vue, { clean: 0, partial: 0, unsupported: 1 });
    const { writer, calls } = scripted([VUE_TYPE_ERROR]);
    const on = await batch(p.dir, { targets: ['vue'], assist: { writer, maxIterations: 1 } });
    assert.equal(calls.length, 1);
    assert.deepEqual(on.totals.byTarget.vue, { clean: 0, partial: 0, unsupported: 1, assisted: 0 });
    assert.deepEqual(on.totals.allTargets, { clean: 0, partial: 0, unsupported: 1, assisted: 0 });
    assert.deepEqual(on.entries[0]?.diagnostics, off.entries[0]?.diagnostics);
  } finally {
    p.remove();
  }
});

test('assisted: the code is the longest fenced block of the reply, or nothing', () => {
  assert.equal(extractCode('a\n```vue\nshort\n```\nb\n```ts\nthe longer one\n```'), 'the longer one\n');
  assert.equal(extractCode('```\r\nwindows\r\n```'), 'windows\r\n');
  assert.equal(extractCode('no code'), null);
});
