import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verify } from '../../src/index.js';
import { AUTO_ROLES, DEFAULT_AUTO_STEPS, actionsFor, isNeutralSelector, looksGenerated, proposeLocators, resolveMaxSteps, stepFor, textFor, uniqueName, type ScannedControl } from '../../src/verify/auto-steps.js';
import { MAX_STEPS, checkSteps } from '../../src/verify/steps.js';
import type { VerifyStep } from '../../src/types.js';
import { FIXTURES, tempProject } from '../helpers.js';

// auto-steps (v0.2 M1) without a browser: the locators it proposes, the steps it builds, its cap and its CLI flag.

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');

function control(over: Partial<ScannedControl>): ScannedControl {
  return { index: 0, role: 'button', name: 'Save', text: 'Save', tag: 'button', attrs: { type: 'button' }, nth: 1, parent: { tag: 'div', attrs: {}, nth: 1 }, inputType: '', nativeSelect: false, key: 'button|div:1>button:1', ...over };
}

test('auto-steps: locators are role and name first, then text, then a selector of tag and semantic attributes only', () => {
  const save = proposeLocators(control({}));
  assert.deepEqual(save, [
    { role: 'button', name: 'Save' },
    { text: 'Save' },
    { selector: 'button[type="button"]' },
    { selector: 'button[type="button"]:nth-of-type(1)' },
    { selector: 'div:nth-of-type(1) > button[type="button"]:nth-of-type(1)' },
  ]);
  // an unnamed icon button: its role alone, then selectors (no text to use)
  const icon = proposeLocators(control({ name: '', text: '', attrs: { type: 'button', 'aria-label': '' }, nth: 3 }));
  assert.deepEqual(icon[0], { role: 'button' });
  assert.ok(!icon.some((l) => 'text' in l));
  // a field: placeholder and name attribute are markup the component wrote; a generated name (React's useId) is not
  const field = proposeLocators(control({ role: 'textbox', name: 'Email', text: '', tag: 'input', attrs: { type: 'email', name: ':r1:', placeholder: 'you@example.com' }, inputType: 'email' }));
  const selectors = field.flatMap((l) => ('selector' in l ? [l.selector] : []));
  assert.ok(selectors.length >= 2);
  for (const s of selectors) {
    assert.ok(isNeutralSelector(s), s);
    assert.ok(!s.includes(':r1:'), `${s} names a generated id`);
    assert.ok(s.includes('[placeholder="you@example.com"]'), s);
  }
  // a <summary> has no ARIA role a locator can name: text and selectors only
  assert.ok(proposeLocators(control({ role: 'summary', tag: 'summary', name: 'More', text: 'More', attrs: {} })).every((l) => !('role' in l)));
  // a name as long as a paragraph is no locator
  const long = 'x'.repeat(81);
  assert.ok(proposeLocators(control({ name: long, text: long })).every((l) => 'selector' in l));
});

test('auto-steps: a selector is neutral only with tags, :nth-of-type, > and the semantic attributes', () => {
  for (const ok of ['button', 'button[type="button"]:nth-of-type(2)', 'div[role="tablist"]:nth-of-type(1) > button[role="tab"]:nth-of-type(3)', 'input[placeholder="Search \\"all\\""]', 'select[name="size"]', 'button[aria-label="Close dialog"]']) {
    assert.ok(isNeutralSelector(ok), ok);
  }
  for (const bad of [
    '.btn',
    'button.primary',
    '#save',
    'button[class="x"]',
    'button[data-v-7a3b2c1d]',
    'button[data-state="open"]',
    'div.svelte-1x2y3z > button',
    'button[_ngcontent-ng-c123]',
    'button[id="radix-:r2:"]',
    'button[aria-label=":r4:"]',
    'button[name="v-123"]',
    'button:hover',
    'div button',
    'button, a',
    'div ~ button',
    'li + li',
    '*',
    'button::after',
  ]) {
    assert.ok(!isNeutralSelector(bad), bad);
  }
  assert.ok(looksGenerated(':r1:') && looksGenerated('«r3»') && looksGenerated('svelte-abc') && looksGenerated('radix-:r0:-trigger') && looksGenerated('deadbeefcafe'));
  assert.ok(!looksGenerated('size') && !looksGenerated('Close dialog') && !looksGenerated('you@example.com'));
});

test('auto-steps: every action builds a step that passes the script check; names are made unique', () => {
  const used = new Set<string>();
  const steps: VerifyStep[] = [];
  for (const role of AUTO_ROLES) {
    const c = control({ role, name: `A ${role}`, tag: role === 'summary' ? 'summary' : 'button', inputType: role === 'spinbutton' ? 'number' : '' });
    const target = proposeLocators(c)[0];
    assert.ok(target, role);
    for (const action of actionsFor(c)) {
      const s = stepFor(action, target, c, 300);
      steps.push({ ...s, name: uniqueName(s.name, used) });
    }
  }
  // the same control twice gets a second name, never the first again
  const again = stepFor('click', { role: 'button', name: 'A button' }, control({}), 300);
  steps.push({ ...again, name: uniqueName(again.name, used) });
  assert.equal(steps.at(-1)?.name, 'click button "A button" #2');
  assert.doesNotThrow(() => checkSteps(steps.slice(0, MAX_STEPS)));
  assert.ok(steps.some((s) => s.action === 'press' && s.key === 'Space'));
  assert.ok(steps.some((s) => s.action === 'press' && s.key === 'ArrowRight'));
  assert.ok(steps.some((s) => s.action === 'type' && s.text === '7'));
  // a native <select> is stepped with the keyboard (a click opens a popup no screenshot shows)
  assert.deepEqual(actionsFor({ role: 'combobox', nativeSelect: true }), ['arrow-down']);
  assert.equal(textFor({ role: 'textbox', inputType: 'email' }), 'ada@example.com');
});

test('auto-steps: maxSteps is 12 by default and a whole number from 1 to 24', () => {
  assert.equal(resolveMaxSteps(undefined), 0);
  assert.equal(resolveMaxSteps(false), 0);
  assert.equal(resolveMaxSteps(true), DEFAULT_AUTO_STEPS);
  assert.equal(DEFAULT_AUTO_STEPS, 12);
  assert.equal(resolveMaxSteps({}), 12);
  assert.equal(resolveMaxSteps({ maxSteps: 1 }), 1);
  assert.equal(resolveMaxSteps({ maxSteps: MAX_STEPS }), 24);
  for (const bad of [0, -1, 25, 2.5, Number.NaN]) assert.throws(() => resolveMaxSteps({ maxSteps: bad }), /maxSteps is a whole number from 1 to 24/, String(bad));
  // a script of the cap's length passes the script check; one more does not
  const many = (n: number): VerifyStep[] => Array.from({ length: n }, (_, i) => ({ name: `wait ${i}`, action: 'wait' }));
  assert.doesNotThrow(() => checkSteps(many(MAX_STEPS)));
  assert.throws(() => checkSteps(many(MAX_STEPS + 1)), /at most 24 steps/);
});

test('auto-steps: verify refuses a bad maxSteps before anything compiles or renders', async () => {
  const started = Date.now();
  await assert.rejects(verify(join(FIXTURES, 'StepSwitch.tsx'), { autoSteps: { maxSteps: 25 } }), /maxSteps is a whole number from 1 to 24/);
  assert.ok(Date.now() - started < 10_000, 'refused up front');
});

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.error, undefined, `the CLI ran (${r.error ? String(r.error) : ''})`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('auto-steps: the CLI flag is documented, applies to verify and gate, and is not taken with --steps', () => {
  const help = run('verify', '--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--auto-steps\s+find such a list by trying the switches/);
  assert.match(run('convert', 'Button.tsx', '--auto-steps').stderr, /--auto-steps applies to verify and gate, not convert/);
  assert.match(run('batch', 'src', '--auto-steps').stderr, /--auto-steps applies to verify and gate, not batch/);
  const p = tempProject({ 'steps.json': JSON.stringify([{ name: 'w', action: 'wait' }]) });
  try {
    const both = run('verify', 'Button.tsx', '--auto-steps', '--steps', p.file('steps.json'));
    assert.equal(both.status, 1);
    assert.match(both.stderr, /--auto-steps discovers a script and --steps gives one: use one of them/);
    // accepted: the run then stops on the missing component, not on the flag
    const alone = run('verify', p.file('Missing.tsx'), '--auto-steps');
    assert.equal(alone.status, 1);
    assert.doesNotMatch(alone.stderr, /--auto-steps/);
    assert.match(alone.stderr, /antheo-morph: /);
  } finally {
    p.remove();
  }
});
