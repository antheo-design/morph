import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURES, tempProject } from '../helpers.js';
import { assertStampRefused } from '../assist-writers.js';

// assisted mode (--ai) and the fonts option (--fonts) on the CLI: every case ends before any request or browser. No case
// here passes --fonts to a command that would download (only the flag checks run).
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  // no key in the environment: a provider call fails before any request
  const env = { ...process.env, ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' };
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 120_000, env });
  assert.equal(r.error, undefined, `the CLI ran (${r.error ? String(r.error) : ''})`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('the help says what --ai sends and what --fonts asks, and that everything else is offline', () => {
  const r = run('--help');
  assert.equal(r.status, 0);
  assert.match(r.stdout.replace(/\s+/g, ' '), /Everything runs on this computer\. Only --ai and learn --provider \(the model you name\), --fonts \(Google Fonts\) and add \(the address you give\) use the network\./);
  for (const command of ['convert', 'batch', 'verify']) {
    const said = run(command, '--help').stdout.replace(/\s+/g, ' ');
    assert.match(said, /--ai assisted mode: where a conversion is not clean, send the component's source to the model you name/);
    assert.match(said, /--fonts fetch the files of next\/font\/google fonts from Google Fonts/);
  }
});

test('--ai and --fonts are refused on commands that do not take them', () => {
  const p = tempProject({ 'Button.tsx': 'export function Button() { return <button type="button">Go</button>; }\n' });
  try {
    const ai = run('analyze', p.file('Button.tsx'), '--ai');
    assert.equal(ai.status, 1);
    assert.match(ai.stderr, /--ai applies to convert, batch, add and verify, not analyze/);
    const fonts = run('analyze', p.file('Button.tsx'), '--fonts');
    assert.equal(fonts.status, 1);
    assert.match(fonts.stderr, /--fonts applies to convert, batch and verify, not analyze/);
    // --steps on convert only with --ai (for its browser gate)
    const steps = run('convert', p.file('Button.tsx'), '--steps', p.file('steps.json'));
    assert.equal(steps.status, 1);
    assert.match(steps.stderr, /--steps does something in convert only together with --ai/);
  } finally {
    p.remove();
  }
});

test('convert --ai without a key: one attempt, named, and the compiler\'s output is kept', async () => {
  const p = tempProject({ 'AssistStamp.tsx': readFileSync(join(FIXTURES, 'AssistStamp.tsx'), 'utf8') });
  try {
    await assertStampRefused(['vue'], p.file('AssistStamp.tsx'));
    const r = run('convert', p.file('AssistStamp.tsx'), '--target', 'vue', '--ai');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stdout, /AssistStamp\.tsx: unsupported/);
    assert.match(r.stdout, /assisted mode: no attempt passed every gate; the compiler's output is kept unchanged/);
    assert.match(r.stdout, /attempt 1: the provider call failed: No API key for anthropic: set ANTHROPIC_API_KEY\./);
    assert.doesNotMatch(r.stdout, /attempt 2/);
  } finally {
    p.remove();
  }
});

test('batch --ai without a key: the totals get an assisted count of 0 and the refused file stays unsupported', async () => {
  const p = tempProject({ 'AssistStamp.tsx': readFileSync(join(FIXTURES, 'AssistStamp.tsx'), 'utf8') });
  try {
    await assertStampRefused(['vue'], p.file('AssistStamp.tsx'));
    const r = run('batch', p.dir, '--target', 'vue', '--ai');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /vue\s+clean\s+0\s+partial\s+0\s+unsupported\s+1\s+assisted\s+0/);
    const off = run('batch', p.dir, '--target', 'vue');
    assert.doesNotMatch(off.stdout, /assisted/);
  } finally {
    p.remove();
  }
});

test('convert --ai when the refused code is in a module, not a component: nothing is asked, and it says why', () => {
  const p = tempProject({
    'Stamp.tsx': "import { cloneElement, type ReactElement } from 'react';\nexport default function Stamp({ child }: { child: ReactElement<{ className?: string }> }) { return cloneElement(child, { className: 'x' }); }\n",
  });
  try {
    const r = run('convert', p.file('Stamp.tsx'), '--target', 'vue', '--ai');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stdout, /assisted mode: the output has no component file to write again \(the refused code is in a module\); nothing was asked/);
    assert.doesNotMatch(r.stdout, /attempt 1/);
  } finally {
    p.remove();
  }
});
