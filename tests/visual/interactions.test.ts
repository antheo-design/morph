import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import { checkSteps } from '../../src/verify/steps.js';
import type { CompileResult, VerifyResult, VerifyStep, WebTarget } from '../../src/types.js';
import { FIXTURES, PACKAGE_ROOT, tempProject } from '../helpers.js';

const REPORTS = join(PACKAGE_ROOT, '.verify-out');
const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

interface Case {
  name: string;
  file: string;
  exportName: string;
  steps: VerifyStep[];
}

const CASES: Case[] = [
  {
    name: 'a switch (click, Space, Enter)',
    file: 'StepSwitch.tsx',
    exportName: 'StepSwitch',
    steps: [
      { name: 'turn on', action: 'click', target: { role: 'switch', name: 'Wi-Fi' } },
      { name: 'turn off with Space', action: 'press', key: 'Space' },
      { name: 'turn on with Enter', action: 'press', key: 'Enter' },
    ],
  },
  {
    name: 'tabs (click, ArrowRight, ArrowLeft)',
    file: 'StepTabs.tsx',
    exportName: 'StepTabs',
    steps: [
      { name: 'pick Billing', action: 'click', target: { role: 'tab', name: 'Billing' } },
      { name: 'next tab', action: 'press', key: 'ArrowRight' },
      { name: 'wrap to the first', action: 'press', key: 'ArrowRight' },
      { name: 'back to the last', action: 'press', key: 'ArrowLeft' },
    ],
  },
  {
    name: 'an accordion (open, switch, close)',
    file: 'StepAccordion.tsx',
    exportName: 'StepAccordion',
    steps: [
      { name: 'open the trial', action: 'click', target: { role: 'button', name: 'How long is the trial?' } },
      { name: 'open the refund', action: 'click', target: { role: 'button', name: 'Can I get a refund?' } },
      { name: 'close the refund', action: 'click', target: { role: 'button', name: 'Can I get a refund?' } },
    ],
  },
  {
    name: 'a dialog (open, Escape closes, open, Close closes)',
    file: 'StepDialog.tsx',
    exportName: 'StepDialog',
    steps: [
      { name: 'open', action: 'click', target: { role: 'button', name: 'Delete' } },
      { name: 'Escape closes', action: 'press', key: 'Escape' },
      { name: 'open again', action: 'click', target: { role: 'button', name: 'Delete' } },
      { name: 'Close closes', action: 'click', target: { role: 'button', name: 'Close' } },
    ],
  },
  {
    name: 'a text input (typed value shown elsewhere)',
    file: 'StepTextInput.tsx',
    exportName: 'StepTextInput',
    steps: [
      { name: 'type a name', action: 'type', target: { role: 'textbox', name: 'Your name' }, text: 'Ada' },
      { name: 'type more', action: 'type', target: { role: 'textbox', name: 'Your name' }, text: ' Lovelace' },
      { name: 'replace it', action: 'type', target: { role: 'textbox', name: 'Your name' }, text: 'Grace', clear: true },
    ],
  },
  {
    name: 'a select-like listbox (open, ArrowDown, Enter, Escape)',
    file: 'StepListbox.tsx',
    exportName: 'StepListbox',
    steps: [
      { name: 'open', action: 'click', target: { role: 'button', name: 'Fruit' } },
      { name: 'down once', action: 'press', key: 'ArrowDown' },
      { name: 'down twice', action: 'press', key: 'ArrowDown' },
      { name: 'Enter picks', action: 'press', key: 'Enter' },
      { name: 'open again', action: 'click', target: { role: 'button', name: 'Fruit' } },
      { name: 'Escape closes', action: 'press', key: 'Escape' },
    ],
  },
];

/** Every step ran in every target, visibly changed React, matched it at 99% or more, and left the same DOM state. */
function assertSteps(c: Case, r: VerifyResult, targets: WebTarget[]): void {
  assert.deepEqual(r.pageErrors, []);
  assert.deepEqual(r.diagnostics, []);
  const steps = r.steps ?? [];
  assert.equal(steps.length, c.steps.length * targets.length, 'every step compared in every target');
  for (const s of r.stepShots ?? []) assert.ok(s.variance > 0 && s.box.width > 0 && s.box.height > 0, `${s.framework} ${s.step}: blank`);
  for (const s of steps) {
    assert.equal(s.failure, undefined, `${s.target} ${s.step}: ${s.failure}`);
    // a step that changes nothing in React would prove nothing
    assert.equal(s.changedInReact, true, `${s.step} did not change the React render`);
    assert.ok(s.match >= 0.99, `${s.target} ${s.step}: ${(s.match * 100).toFixed(2)}% < 99%`);
    assert.deepEqual(s.state, [], `${s.target} ${s.step}: ${JSON.stringify(s.state)}`);
  }
  assert.ok(r.minMatch >= 0.99);
}

const compiledCache = new Map<string, CompileResult>();
async function compiledFor(file: string): Promise<CompileResult> {
  const cached = compiledCache.get(file);
  if (cached) return cached;
  const compiled = await compile(file, { targets: TARGETS });
  // every fixture converts clean everywhere: a target that dropped a handler would otherwise pass for nothing
  for (const t of compiled.targets) assert.equal(t.status, 'clean', `${t.target}: ${JSON.stringify(t.diagnostics)}`);
  compiledCache.set(file, compiled);
  return compiled;
}

test('steps: a script is checked before anything renders', () => {
  assert.doesNotThrow(() => checkSteps(CASES.flatMap((c) => c.steps.map((s) => ({ ...s, name: `${c.file} ${s.name}` })))));
  // a script read from JSON can name two kinds of target at once
  const both = { role: 'button', name: 'x', text: 'x' };
  const bad: [string, VerifyStep[], RegExp][] = [
    ['no name', [{ name: ' ', action: 'wait' }], /needs a name/],
    ['a name twice', [{ name: 'a', action: 'wait' }, { name: 'a', action: 'leave' }], /used twice/],
    ['a role that is no role', [{ name: 'a', action: 'click', target: { role: 'clicky' } }], /not an ARIA role/],
    ['two kinds of target', [{ name: 'a', action: 'click', target: both }], /exactly one of/],
    ['a key that is not allowed', [{ name: 'a', action: 'press', key: 'F5' }], /press takes one of/],
    ['a wait past the cap', [{ name: 'a', action: 'wait', wait: 60_000 }], /wait is virtual ms/],
    ['typing nothing', [{ name: 'a', action: 'type', target: { selector: 'input' }, text: '' }], /needs the text/],
  ];
  for (const [what, steps, message] of bad) assert.throws(() => checkSteps(steps), message, what);
});

for (const c of CASES) {
  test(`steps: ${c.name} behaves like React in Vue 3, Svelte 5 and Angular`, { timeout: 240_000 }, async () => {
    const file = join(FIXTURES, c.file);
    const compiled = await compiledFor(file);
    const r = await verify(file, { exportName: c.exportName, targets: TARGETS, compiled, steps: c.steps, reportDir: REPORTS });
    // the fixed states are still compared as before
    assert.equal(r.comparisons.length, 3 * TARGETS.length);
    assertSteps(c, r, TARGETS);
    console.log(`  ${c.exportName}: ${(r.steps ?? []).map((s) => `${s.step}/${s.target} ${(s.match * 100).toFixed(2)}%`).join(', ')}`);
  });
}

test('steps: a Vue switch whose click handler was removed fails the step, with the state it left; Svelte still passes', { timeout: 240_000 }, async () => {
  const file = join(FIXTURES, 'StepSwitch.tsx');
  const compiled = await compiledFor(file);
  let removed = 0;
  const broken: CompileResult = {
    ...compiled,
    targets: compiled.targets.map((t) =>
      t.target !== 'vue'
        ? t
        : {
            ...t,
            files: t.files.map((f) => {
              if (!f.path.endsWith('.vue')) return f;
              const contents = f.contents.replace(/\s@click="[^"]*"/g, () => {
                removed++;
                return '';
              });
              return { ...f, contents };
            }),
          },
    ),
  };
  assert.equal(removed, 1, 'the Vue output had exactly one click handler to remove');
  const steps: VerifyStep[] = [{ name: 'turn on', action: 'click', target: { role: 'switch', name: 'Wi-Fi' } }];
  const r = await verify(file, { exportName: 'StepSwitch', targets: ['vue', 'svelte'], compiled: broken, steps });
  // the first paint is the same: only the behaviour is broken
  for (const x of r.comparisons.filter((x) => x.state === 'idle')) assert.ok(x.match >= 0.99, `${x.target} idle ${x.match}`);
  const vue = r.steps?.find((s) => s.target === 'vue');
  const svelte = r.steps?.find((s) => s.target === 'svelte');
  assert.ok(vue && svelte);
  assert.equal(vue.changedInReact, true);
  // the switch is a small part of the page: the whole shot still matches most of it, the part the click changed does not
  assert.ok(vue.changedPixels > 0);
  assert.ok((vue.changedMatch ?? 1) < 0.5, `the dead Vue handler still matched ${vue.changedMatch} of what the click changed in React`);
  assert.ok(vue.match < 0.99, `the dead Vue handler still scored ${(vue.match * 100).toFixed(2)}%`);
  assert.deepEqual(vue.state, [{ fact: 'switch "Wi-Fi" aria-checked', react: 'true', actual: 'false' }]);
  const said = r.diagnostics.filter((d) => d.code === 'step-state' && d.target === 'vue');
  assert.equal(said.length, 1, JSON.stringify(r.diagnostics));
  assert.match(said[0]?.message ?? '', /step "turn on": vue differs from React in switch "Wi-Fi" aria-checked is "false" \(React: "true"\)/);
  assert.ok(svelte.match >= 0.99 && (svelte.changedMatch ?? 0) >= 0.99, `svelte ${(svelte.match * 100).toFixed(2)}% (${svelte.changedMatch} of the change)`);
  assert.deepEqual(svelte.state, []);
  assert.ok(r.minMatch < 0.99, 'the failed step is folded into minMatch');
  assert.equal(r.diagnostics.filter((d) => d.target === 'svelte').length, 0);
});

test('steps: a target that lacks the element React has fails that step and runs nothing after it', { timeout: 240_000 }, async () => {
  const file = join(FIXTURES, 'StepAccordion.tsx');
  const compiled = await compiledFor(file);
  // the Svelte output loses the refund question's text: the locator finds it in React, not in Svelte
  const broken: CompileResult = { ...compiled, targets: compiled.targets.map((t) => (t.target !== 'svelte' ? t : { ...t, files: t.files.map((f) => ({ ...f, contents: f.contents.replace("'Can I get a refund?'", "'Refunds'") })) })) };
  const steps: VerifyStep[] = [
    { name: 'open the trial', action: 'click', target: { role: 'button', name: 'How long is the trial?' } },
    { name: 'open the refund', action: 'click', target: { role: 'button', name: 'Can I get a refund?' } },
    { name: 'close the refund', action: 'click', target: { role: 'button', name: 'Can I get a refund?' } },
  ];
  const r = await verify(file, { exportName: 'StepAccordion', targets: ['vue', 'svelte'], compiled: broken, steps });
  const svelte = (r.steps ?? []).filter((s) => s.target === 'svelte');
  assert.equal(svelte.length, 3);
  // the first step runs (its shot differs: the text is not React's), the second cannot, the third is not run
  assert.equal(svelte[0]?.failure, undefined);
  assert.deepEqual(svelte.slice(1).map((s) => s.match), [0, 0]);
  assert.match(svelte[1]?.failure ?? '', /role button named "Can I get a refund\?" matched nothing in svelte \(it does in React\)/);
  assert.match(svelte[2]?.failure ?? '', /not run/);
  assert.ok(r.diagnostics.some((d) => d.code === 'step-missing' && d.target === 'svelte'), JSON.stringify(r.diagnostics));
  for (const s of (r.steps ?? []).filter((x) => x.target === 'vue')) assert.ok(s.match >= 0.99, `vue ${s.step}`);
});

test('steps: a step whose target React itself lacks is a script error, not a target failure', { timeout: 240_000 }, async () => {
  const file = join(FIXTURES, 'StepSwitch.tsx');
  const compiled = await compiledFor(file);
  const steps: VerifyStep[] = [
    { name: 'turn on', action: 'click', target: { role: 'switch', name: 'Wi-Fi' } },
    { name: 'no such thing', action: 'click', target: { role: 'button', name: 'Bluetooth' } },
    { name: 'never run', action: 'press', key: 'Space' },
  ];
  const r = await verify(file, { exportName: 'StepSwitch', targets: ['vue'], compiled, steps });
  assert.deepEqual(r.steps?.map((s) => s.step), ['turn on']);
  const script = r.diagnostics.filter((d) => d.code === 'step-script');
  assert.equal(script.length, 1, JSON.stringify(r.diagnostics));
  assert.equal(script[0]?.target, undefined);
  assert.match(script[0]?.message ?? '', /step "no such thing": the role button named "Bluetooth" matched nothing in React, so the script is wrong here/);
  assert.equal(r.diagnostics.filter((d) => d.target === 'vue').length, 0);
});

test('steps: a click on a link runs its handlers and the page never navigates away', { timeout: 240_000 }, async () => {
  const p = tempProject({
    'Links.tsx': `import { useState } from 'react';
export function Links() {
  const [clicks, setClicks] = useState(0);
  return (
    <nav className="flex w-64 flex-col gap-2 rounded-lg bg-white p-4 text-sm shadow">
      <a href="/elsewhere" onClick={() => setClicks(clicks + 1)} className="text-blue-700 underline">Elsewhere</a>
      <a href="#section" onClick={() => setClicks(clicks + 10)} className="text-blue-700 underline">Same page</a>
      <span className="text-2xl font-bold">{clicks} clicks</span>
    </nav>
  );
}
`,
  });
  try {
    const steps: VerifyStep[] = [
      { name: 'follow the link', action: 'click', target: { role: 'link', name: 'Elsewhere' } },
      { name: 'follow it again', action: 'click', target: { role: 'link', name: 'Elsewhere' } },
      { name: 'a hash link', action: 'click', target: { role: 'link', name: 'Same page' } },
    ];
    // the press state clicks the middle of the component too: it lands on a link and must not navigate either
    const r = await verify(p.file('Links.tsx'), { exportName: 'Links', targets: ['vue', 'svelte'], steps });
    assert.deepEqual(r.pageErrors, []);
    assert.deepEqual(r.diagnostics, []);
    assert.equal(r.steps?.length, 6);
    for (const s of r.steps ?? []) {
      assert.equal(s.changedInReact, true, `${s.step}: the click handler did not run`);
      assert.ok(s.match >= 0.99 && !s.failure, `${s.target} ${s.step}: ${s.match} ${s.failure ?? ''}`);
    }
  } finally {
    p.remove();
  }
});
