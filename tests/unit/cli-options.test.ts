import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempProject } from '../helpers.js';

// The CLI runs `main` when it is loaded, so these tests spawn the built file, as a user does. Every case here fails (or
// ends) before a browser would start: `verify` is only given input that is refused up front.
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.error, undefined, `the CLI ran (${r.error ? String(r.error) : ''})`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A project holding a steps file (and a component for the commands that need one); returns its paths. */
function withFiles(files: Record<string, string>, body: (file: (name: string) => string) => void): void {
  const project = tempProject(files);
  try {
    body(project.file);
  } finally {
    project.remove();
  }
}

const BUTTON = "export function Button() { return <button type=\"button\">Go</button>; }\n";

test('--help documents the new flags and keeps the tier wording', () => {
  const r = run('--help');
  assert.equal(r.status, 0);
  for (const flag of ['--steps', '--unmount', '--no-typecheck', '--file-timeout']) assert.ok(r.stdout.includes(flag), `${flag} is in the help`);
  assert.match(r.stdout, /vue, svelte\s+Tier 1/);
  assert.match(r.stdout, /angular\s+Ask for it with --target; checked by the Angular compiler in strict mode \(needs the\s+optional @angular packages\)/);
  assert.match(r.stdout, /react-native\s+Experimental/);
  assert.doesNotMatch(r.stdout, /angular[^\n]*Experimental/);
});

test('--steps: a file that does not exist is named in the error', () => {
  const r = run('verify', 'Button.tsx', '--steps', 'no-such-steps.json');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--steps: cannot read no-such-steps\.json/);
});

test('--steps: a file that is not JSON, or not an array, is refused', () => {
  withFiles({ 'bad.json': '{ not json', 'object.json': '{ "name": "a" }' }, (file) => {
    const notJson = run('verify', 'Button.tsx', '--steps', file('bad.json'));
    assert.equal(notJson.status, 1);
    assert.match(notJson.stderr, /is not valid JSON/);
    const notArray = run('verify', 'Button.tsx', '--steps', file('object.json'));
    assert.equal(notArray.status, 1);
    assert.match(notArray.stderr, /must hold a JSON array of steps/);
  });
});

test('--steps: an unknown action names the step that has it', () => {
  const steps = [{ name: 'open', action: 'click', target: { role: 'button' } }, { name: 'shake', action: 'shake' }];
  withFiles({ 'steps.json': JSON.stringify(steps) }, (file) => {
    const r = run('verify', 'Button.tsx', '--steps', file('steps.json'));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /step 2: unknown action "shake"/);
  });
});

test('--steps: the same checks as the API (a missing target, an ARIA role that does not exist, a repeated name)', () => {
  const cases: { steps: unknown[]; message: RegExp }[] = [
    { steps: [{ name: 'a', action: 'click' }], message: /step 1: needs a target/ },
    { steps: [{ name: 'a', action: 'click', target: { role: 'buton' } }], message: /step 1: "buton" is not an ARIA role/ },
    { steps: [{ name: 'a', action: 'wait' }, { name: 'a', action: 'wait' }], message: /step 2: the name "a" is used twice/ },
    { steps: [{ name: 'a', action: 'wait', wait: 99999 }], message: /step 1: wait is virtual ms/ },
    { steps: [{ action: 'wait' }], message: /step 1: needs a name/ },
  ];
  withFiles(Object.fromEntries(cases.map((c, i) => [`steps-${i}.json`, JSON.stringify(c.steps)])), (file) => {
    cases.forEach((c, i) => {
      const r = run('verify', 'Button.tsx', '--steps', file(`steps-${i}.json`));
      assert.equal(r.status, 1);
      assert.match(r.stderr, c.message);
    });
  });
});

test('--steps: a valid script passes the check and the run then stops on the missing component file', () => {
  const steps = [
    { name: 'focus', action: 'focus', target: { role: 'button', name: 'Go' } },
    { name: 'press', action: 'press', key: 'Enter', wait: 200 },
    { name: 'leave', action: 'leave' },
  ];
  withFiles({ 'steps.json': JSON.stringify(steps) }, (file) => {
    const r = run('verify', join(dirname(file('steps.json')), 'Missing.tsx'), '--steps', file('steps.json'), '--unmount');
    assert.equal(r.status, 1);
    assert.doesNotMatch(r.stderr, /--steps/);
    assert.match(r.stderr, /antheo-morph: /);
  });
});

test('--file-timeout: only a whole number of milliseconds above 0', () => {
  for (const value of ['abc', '0', '-5', '1.5', '10s', '']) {
    const r = run('batch', 'src', `--file-timeout=${value}`);
    assert.equal(r.status, 1, `"${value}" is refused`);
    assert.match(r.stderr, /--file-timeout takes a whole number of milliseconds above 0/);
  }
});

test('flags apply only to the commands that use them', () => {
  assert.match(run('convert', 'Button.tsx', '--steps', 'steps.json').stderr, /--steps applies to verify, not convert/);
  assert.match(run('batch', 'src', '--unmount').stderr, /--unmount applies to verify, not batch/);
  assert.match(run('convert', 'Button.tsx', '--file-timeout', '1000').stderr, /--file-timeout applies to batch, not convert/);
  assert.match(run('verify', 'Button.tsx', '--no-typecheck').stderr, /--no-typecheck applies to convert and batch, not verify/);
  assert.match(run('analyze', 'Button.tsx', '--no-typecheck').stderr, /--no-typecheck applies to convert and batch, not analyze/);
});

test('convert --no-typecheck and batch --file-timeout run to the end on a small component', () => {
  withFiles({ 'src/Button.tsx': BUTTON }, (file) => {
    const convert = run('convert', file('src/Button.tsx'), '--no-typecheck', '--json');
    assert.equal(convert.status, 0, convert.stderr);
    const result = JSON.parse(convert.stdout) as { status: string; targets: { target: string; validated: boolean; diagnostics: { code: string }[] }[] };
    assert.deepEqual(result.targets.map((t) => t.target), ['vue', 'svelte']);
    for (const t of result.targets) {
      assert.equal(t.validated, true);
      assert.ok(!t.diagnostics.some((d) => d.code === 'type-error'), 'no type check ran');
    }
    const batch = run('batch', join(dirname(file('src/Button.tsx'))), '--file-timeout', '120000', '--no-typecheck', '--json');
    assert.equal(batch.status, 0, batch.stderr);
    const report = JSON.parse(batch.stdout) as { totals: { files: number } };
    assert.equal(report.totals.files, 1);
  });
});

test('batch --corpus reads the sub-folders to compile from a JSON file; a bad file is refused', () => {
  withFiles({ 'src/a/One.tsx': BUTTON, 'src/b/Two.tsx': BUTTON, 'src/c/Three.tsx': BUTTON, 'corpus.json': '["a", "c"]\n', 'bad.json': '{ "dirs": ["a"] }\n' }, (file) => {
    const batch = run('batch', join(dirname(file('src/a/One.tsx')), '..'), '--corpus', file('corpus.json'), '--target', 'vue', '--no-typecheck', '--json');
    assert.equal(batch.status, 0, batch.stderr);
    const report = JSON.parse(batch.stdout) as { totals: { files: number }; entries: { file: string }[] };
    assert.equal(report.totals.files, 2);
    assert.deepEqual(report.entries.map((e) => e.file.replace(/^.*src\//, '')).sort(), ['a/One.tsx', 'c/Three.tsx']);
    const bad = run('batch', dirname(file('src/a/One.tsx')), '--corpus', file('bad.json'));
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /must hold a non-empty JSON array of folder names/);
  });
});
