import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { VerifyStep, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * The UI SDK pilots (tests/fixtures/ui-sdk: the menu and the dropdown on the pilot's own primitives and keys, and the
 * pilot's command palette as it is), converted by morph's UI SDK map (ir/ui-sdk) to Vue, Svelte and Angular, each on its
 * own UI SDK adapter, and rendered beside React. Each case asserts, in this order:
 *   1. the conversion has no error and no type error;
 *   2. the idle render, every pointer and keyboard step and every agent action match React's shot (99% at the 0.1
 *      threshold), every step was carried out, and every step changed React's render;
 *   3. the DOM facts after every step (aria-expanded, aria-selected, focus, ...) are React's;
 *   4. there is no page error (an agent action that fails logs one).
 * An agent action is a step too: a button the page adds outside the component calls `createAgent().act(...)` on the
 * component when the pointer enters it (hover: no press, no focus move), or, beside a modal dialog that makes those
 * buttons inert, a PageDown the page keeps from the component runs the next action, so open, select, setValue, setQuery and run
 * reach the component through UI SDK's agent bridge in every framework, as an agent's would.
 *
 * React's page needs `@ui-sdk/react` (the maintainers' monorepo has it; a standalone clone runs none of these cases).
 *
 * Run one case: node --test --test-name-pattern="ui-sdk: PilotMenu in angular" .test-build/tests/visual/ui-sdk.test.js
 */
const DIR = join(PACKAGE_ROOT, 'tests', 'fixtures', 'ui-sdk');
const FIXTURES = ['PilotMenu', 'PilotSelect', 'PaletteDemo'];
const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

let reactAdapter = true;
try {
  createRequire(join(DIR, 'x.js')).resolve('@ui-sdk/react/primitive');
} catch {
  reactAdapter = false;
}

interface AgentSpec {
  component: string;
  /** a viewport larger than verify's default, for a fixture that needs one (the palette's modal dialog) */
  viewport?: { width: number; height: number };
  /** shoot the whole viewport (the palette's modal dialog sits in the top layer, fixed to the viewport, not in the demo's box) */
  fill?: boolean;
  /** `key`: each PageDown runs the next action (a modal dialog makes the agent buttons outside it inert) */
  trigger?: 'hover' | 'key';
  actions: [label: string, action: string, args: unknown[]][];
}

function agentProbe(spec: AgentSpec): string {
  const buttons = spec.actions.map(([label, action, args]) => `  add(${JSON.stringify(label)}, ${JSON.stringify(action)}, ${JSON.stringify(args)});`).join('\n');
  return `import { createAgent as __morphCreateAgent } from '@ui-sdk/core/agent';
{
  const agent = __morphCreateAgent();
  const bar = document.createElement('div');
  bar.setAttribute('style', 'position:fixed;right:0;top:0;display:flex;flex-direction:column;gap:2px;font:10px sans-serif;z-index:2147483647');
  const add = (label, action, args) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('pointerenter', () => run(label, action, args));
    bar.append(b);
  };
  const run = async (label, action, args) => {
    const entry = agent.snapshot().find((c) => c.component === ${JSON.stringify(spec.component)});
    if (!entry) return console.error('agent: ' + label + ': the component is not in the snapshot');
    const r = await agent.act({ steps: [{ ref: entry.ref, action, args }] });
    if (!r.ok) console.error('agent: ' + label + ': ' + (r.error && r.error.message));
  };
  if (${JSON.stringify(spec.trigger ?? 'hover')} === 'key') {
    // a modal dialog makes the page outside it inert: each PageDown runs the next action, kept from the page
    const actions = ${JSON.stringify(spec.actions)};
    let next = 0;
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'PageDown') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const a = actions[next++];
      if (a) run(a[0], a[1], a[2]);
    }, true);
  }
${buttons}
  document.body.append(bar);
}
`;
}

const agents = JSON.parse(readFileSync(join(DIR, 'agent-actions.json'), 'utf8')) as Record<string, AgentSpec>;

for (const name of FIXTURES) {
  for (const target of TARGETS) {
    test(`ui-sdk: ${name} in ${target} matches React (idle, pointer and keyboard steps, agent actions)`, { timeout: 300_000, skip: reactAdapter ? false : '@ui-sdk/react is not installed' }, async () => {
      const file = join(DIR, `${name}.tsx`);
      const steps = JSON.parse(readFileSync(join(DIR, `${name}.steps.json`), 'utf8')) as VerifyStep[];
      const spec = agents[name];
      assert.ok(spec, `${name} has its agent actions`);
      const exportName = name.endsWith('Demo') ? name : `${name}Demo`;

      // 1. conversion
      const compiled = await compile(file, { targets: [target] });
      const result = compiled.targets.find((x) => x.target === target);
      assert.ok(result, `${target} was compiled`);
      assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error').map((d) => `${d.code}: ${d.message}`), [], 'no error and no type error');

      const r = await verify(file, { exportName, targets: [target], compiled, states: ['idle'], steps, probe: agentProbe(spec), ...(spec.viewport ?? {}), ...(spec.fill ? { fill: true } : {}) });
      const ran = r.steps ?? [];
      const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;
      console.log(`  ${name}/${target}: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

      // 2. pixels
      const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
        .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
        .map((s) => `${s.framework} ${s.label}`);
      assert.deepEqual(blank, [], 'no blank render');
      assert.equal(r.comparisons.length, 1, 'idle compared');
      assert.equal(ran.length, steps.length, 'every step compared');
      assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
      // (an arrow key that only moves a faint highlight, the palette's, is under the 0.1 threshold: the step after it
      // must change React, as tests/visual/radix.test.ts asks)
      const moves = (step: VerifyStep | undefined): boolean => step?.action === 'press' && /^Arrow/.test(step.key);
      const proves = ran.filter((s) => !s.changedInReact && !(moves(steps[s.index]) && ran.find((x) => x.index > s.index && !moves(steps[x.index]))?.changedInReact === true));
      assert.deepEqual(proves.map((s) => s.step), [], 'every step changes the React render (or the step after an arrow key does)');
      const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
        .filter((x) => !(x.match >= 0.99))
        .map((x) => `${x.label} ${pct(x.match)}`);
      assert.deepEqual(below, [], `${target}: every state, step and agent action matches React at 99% or more`);

      // 3. DOM facts
      assert.deepEqual(ran.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} react=${m.react} ${target}=${m.actual}`)), [], 'the DOM facts are React\'s after every step');

      // 4. page errors (a failed agent action logs one)
      assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    });
  }
}
