import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '../../src/index.js';
import { placeCandidates, type GateResult } from '../../src/gate.js';
import { tempProject } from '../helpers.js';
import { STAMP, VUE_BROKEN, VUE_CORRECT, VUE_MARKED, VUE_TYPE_ERROR, assertStampRefused } from '../assist-writers.js';

// `antheo-morph gate` without a browser: the gates before the browser reject a candidate with the right exit code and a
// verdict that names the gate and the located problems; bad arguments keep the CLI's own exit code (1). The browser and
// unmount gates are proved in tests/visual/gate-cli.test.ts.
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 240_000 });
  assert.equal(r.error, undefined, `the CLI ran (${r.error ? String(r.error) : ''})`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function stampProject(candidates: Record<string, string>): ReturnType<typeof tempProject> {
  return tempProject({ 'AssistStamp.tsx': readFileSync(STAMP, 'utf8'), ...candidates });
}

test('gate: a type-broken candidate fails the typecheck gate (exit 3), named with its located errors, in text and --json', { timeout: 300_000 }, async () => {
  const p = stampProject({ 'cand/AssistStamp.vue': VUE_TYPE_ERROR });
  try {
    await assertStampRefused(['vue'], p.file('AssistStamp.tsx'));
    const text = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('cand/AssistStamp.vue'), '--target', 'vue');
    assert.equal(text.status, 3, text.stderr);
    assert.match(text.stdout, /gate vue: FAIL at the typecheck gate \(2 of 4\)/);
    assert.match(text.stdout, /compiler\s+pass/);
    assert.match(text.stdout, /typecheck\s+FAIL\s+the strict type check found 1 error/);
    assert.match(text.stdout, /AssistStamp\.vue:\d+: /);
    assert.match(text.stdout, /browser\s+not run/);
    assert.match(text.stdout, /unmount\s+not run/);
    const json = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('cand/AssistStamp.vue'), '--target', 'vue', '--json');
    assert.equal(json.status, 3, json.stderr);
    const r = JSON.parse(json.stdout) as GateResult;
    // the documented shape (README, "gate"): these keys, in this order
    assert.deepEqual(Object.keys(r), ['version', 'file', 'target', 'candidates', 'passed', 'failedGate', 'reason', 'gates', 'score', 'leaks', 'steps', 'discoveredSteps']);
    assert.equal(r.version, 1);
    assert.deepEqual(Object.keys(r.gates[0] ?? {}), ['gate', 'status', 'reason', 'details']);
    assert.deepEqual(Object.keys(r.score), ['minMatch', 'states', 'steps']);
    assert.equal(r.leaks, null);
    assert.equal(r.passed, false);
    assert.equal(r.failedGate, 'typecheck');
    assert.deepEqual(r.gates.map((g) => [g.gate, g.status]), [['compiler', 'pass'], ['typecheck', 'fail'], ['browser', 'not-run'], ['unmount', 'not-run']]);
    assert.ok(r.gates[1]?.details.length);
    assert.equal(r.score.minMatch, null);
    assert.equal(r.candidates[0]?.file, p.file('cand/AssistStamp.vue'));
  } finally {
    p.remove();
  }
});

test('gate: a candidate the compiler rejects, and one that keeps a "not converted" mark, fail the compiler gate (exit 3)', { timeout: 300_000 }, () => {
  const p = stampProject({ 'broken/AssistStamp.vue': VUE_BROKEN, 'marked/AssistStamp.vue': VUE_MARKED });
  try {
    const broken = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('broken/AssistStamp.vue'), '--target', 'vue', '--json');
    assert.equal(broken.status, 3, broken.stderr);
    const b = JSON.parse(broken.stdout) as GateResult;
    assert.equal(b.failedGate, 'compiler');
    assert.match(b.reason ?? '', /the vue compiler rejected it/);
    const marked = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('marked/AssistStamp.vue'), '--target', 'vue');
    assert.equal(marked.status, 3, marked.stderr);
    assert.match(marked.stdout, /FAIL at the compiler gate \(1 of 4\)/);
    assert.match(marked.stdout, /still holds code the compiler marked as not converted/);
  } finally {
    p.remove();
  }
});

test('gate: bad arguments and a missing file keep the CLI\'s exit code 1', () => {
  const p = stampProject({ 'AssistStamp.vue': VUE_CORRECT });
  try {
    const noCandidate = run('gate', p.file('AssistStamp.tsx'), '--target', 'vue');
    assert.equal(noCandidate.status, 1);
    assert.match(noCandidate.stderr, /gate needs --candidate <file>/);
    const twoTargets = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('AssistStamp.vue'), '--target', 'vue,svelte');
    assert.equal(twoTargets.status, 1);
    assert.match(twoTargets.stderr, /exactly one --target/);
    const noTarget = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('AssistStamp.vue'));
    assert.equal(noTarget.status, 1);
    const rn = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('AssistStamp.vue'), '--target', 'react-native');
    assert.equal(rn.status, 1);
    const missing = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('Nope.vue'), '--target', 'vue');
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Candidate file not found/);
    const both = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('AssistStamp.vue'), '--target', 'vue', '--auto-steps', '--steps', p.file('s.json'));
    assert.equal(both.status, 1);
    const elsewhere = run('convert', p.file('AssistStamp.tsx'), '--candidate', p.file('AssistStamp.vue'));
    assert.equal(elsewhere.status, 1);
    assert.match(elsewhere.stderr, /--candidate applies to gate, not convert/);
    writeFileSync(p.file('bad-steps.json'), '[{"name":"x","action":"explode"}]');
    const badSteps = run('gate', p.file('AssistStamp.tsx'), '--candidate', p.file('AssistStamp.vue'), '--target', 'vue', '--steps', p.file('bad-steps.json'));
    assert.equal(badSteps.status, 1);
    assert.match(badSteps.stderr, /--steps: /);
  } finally {
    p.remove();
  }
});

test('placeCandidates: a candidate replaces the output file with its name, else joins the component folder; ambiguity is an error', async () => {
  const own = (await compile(STAMP, { targets: ['vue'], typecheck: false })).targets[0];
  assert.ok(own);
  const comp = own.files.find((f) => f.kind === 'component');
  assert.ok(comp, 'the output has a component file');
  const name = comp.path.slice(comp.path.lastIndexOf('/') + 1);
  const replaced = placeCandidates(own.files, [{ file: `/x/${name}`, contents: 'NEW' }]);
  assert.equal(replaced.files.length, own.files.length);
  assert.equal(replaced.files.find((f) => f.path === comp.path)?.contents, 'NEW');
  assert.deepEqual(replaced.placed, [{ file: `/x/${name}`, replaces: comp.path }]);
  const added = placeCandidates(own.files, [{ file: '/x/Brand.vue', contents: 'B' }]);
  assert.equal(added.files.length, own.files.length + 1);
  assert.equal(added.placed[0]?.replaces, `${comp.path.slice(0, comp.path.lastIndexOf('/') + 1)}Brand.vue`);
  assert.throws(() => placeCandidates([{ path: 'a/X.vue', contents: '', kind: 'component' }, { path: 'b/X.vue', contents: '', kind: 'component' }], [{ file: 'X.vue', contents: '' }]), /matches 2 output files/);
  assert.throws(() => placeCandidates(own.files, [{ file: '/a/Y.vue', contents: '' }, { file: '/b/Y.vue', contents: '' }]), /Two candidates are named Y\.vue/);
});
