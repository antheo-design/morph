import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, verify } from '../../../src/index.js';
import type { Diagnostic, VerifyStep, WebTarget } from '../../../src/types.js';
import { siteFile } from '../site-root.js';

/**
 * The site's Morphs (src/components/interactions: Hold, Confirm, Type, Publish, Form and Menu Morph), converted to Vue,
 * Svelte and Angular and rendered beside React. Each Morph's shell keeps its root element in a variable and hands it,
 * as it is, to the Morph's UI SDK part through an optional render prop (`part={(root) => <Parts.Box render={root} />}`,
 * see MarkupArg in ir/model): the part binds that element, so an agent sees the Morph while it rests and can open it.
 * Each case asserts that the conversion reports nothing about that element (no `jsx-in-script`, no `ui-sdk`) and no
 * other error or type error than the ones below, that the idle render and an agent's `open` (which finds the Morph
 * through the part's element and presses the trigger in it, so the step renders inside the element the shell handed
 * over) match React's shot at 99% or more with the step carried out and changing React's render, that the DOM facts
 * are React's, and that the page logs no error (a failed agent action logs one).
 *
 * What the Morphs' conversion lacked before the shell took `part` (905471ae) is listed in KNOWN, each one measured the
 * same on the sources before that commit and on these: those cases assert it is exactly that, and nothing more.
 * Closing again is left out of the steps for the same reason: focus going back to the trigger differs on Vue (a ref
 * passed to a child component is unwrapped, the `ref-prop` warning: focus goes nowhere, 89.68%) and Angular (the
 * trigger's focus ring, 97.93%), the same numbers on 905471ae^ (Enter, then Escape).
 *
 * Run one case: node --test --test-name-pattern="HoldMorph in angular" .test-build/tests/site/visual/morphs-site.test.js
 */
const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

interface MorphCase {
  name: string;
  path: string[];
  /** its primitive's name, as the agent's snapshot lists it */
  component: string;
}

const MORPHS: MorphCase[] = [
  { name: 'HoldMorph', path: ['interactions', 'hold-morph', 'HoldMorph.tsx'], component: 'hold-morph' },
  { name: 'ConfirmMorph', path: ['interactions', 'confirm-morph', 'ConfirmMorph.tsx'], component: 'confirm-morph' },
  { name: 'TypeMorph', path: ['interactions', 'type-morph', 'TypeMorph.tsx'], component: 'type-morph' },
  { name: 'PublishMorph', path: ['interactions', 'publish-morph', 'PublishMorph.tsx'], component: 'publish-morph' },
  { name: 'FormMorph', path: ['interactions', 'form-morph', 'FormMorph.tsx'], component: 'form-morph' },
  { name: 'MenuMorph', path: ['interactions', 'menu-morph', 'MenuMorph.tsx'], component: 'menu-morph' },
];

/** Vue's `ref-prop` limit: a ref object passed to a child component (`rootRef`, `triggerRef`) is typed as the element there. */
const VUE_REF_PROP = /TS2322: Type '(\{ current: HTML\w+Element \| null; \}' is not assignable to type 'VNodeRef \| undefined'|HTML\w+Element \| null' is not assignable to type '\{ current: HTML\w+Element \| null; \}')/;

/** What each case had before the shell took `part`, unchanged by it (see the header). */
const KNOWN: Record<string, { allowed?: RegExp; refused?: RegExp; below?: string }> = {
  // the trigger's icon, passed only while a test holds, which MorphTrigger renders through a helper Angular cannot see
  'ConfirmMorph/angular': { refused: /^render-prop: "icon" on <MorphTrigger> passes markup only while a test holds/ },
  'PublishMorph/angular': { refused: /^render-prop: "icon" on <MorphTrigger> passes markup only while a test holds/ },
  // a key handler that reads React's `nativeEvent` (isComposing), which a DOM KeyboardEvent does not have
  'FormMorph/svelte': { allowed: /TS2339: Property 'nativeEvent' does not exist on type 'KeyboardEvent/ },
  // the open menu's rows differ in a few pixels (a click opens it at 95.06% on 905471ae^ and here alike)
  'MenuMorph/svelte': { below: 'agent: open' },
};

/** Buttons the page adds outside the component: hovering one runs an agent action on the Morph through UI SDK's agent bridge. */
function agentProbe(component: string, actions: [label: string, action: string][]): string {
  return `import { createAgent as __morphCreateAgent } from '@ui-sdk/core/agent';
{
  const agent = __morphCreateAgent();
  const bar = document.createElement('div');
  bar.setAttribute('style', 'position:fixed;right:0;top:0;display:flex;flex-direction:column;gap:2px;font:10px sans-serif;z-index:2147483647');
  for (const [label, action] of ${JSON.stringify(actions)}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('pointerenter', async () => {
      const entry = agent.snapshot().find((c) => c.component === ${JSON.stringify(component)});
      if (!entry) return console.error('agent: ' + label + ': the component is not in the snapshot');
      const r = await agent.act({ steps: [{ ref: entry.ref, action, args: [] }] });
      if (!r.ok) console.error('agent: ' + label + ': ' + (r.error && r.error.message));
    });
    bar.append(b);
  }
  document.body.append(bar);
}
`;
}

for (const morph of MORPHS) {
  for (const target of TARGETS) {
    test(`morphs: ${morph.name} in ${target} matches React (idle, an agent's open through its part)`, { timeout: 300_000 }, async () => {
      const file = siteFile(...morph.path);
      const known = KNOWN[`${morph.name}/${target}`] ?? {};
      const compiled = await compile(file, { targets: [target] });
      const result = compiled.targets.find((x) => x.target === target);
      assert.ok(result, `${target} was compiled`);
      const said = (d: Diagnostic): string => `${d.code}: ${d.message}`;
      // nothing about the element the shell hands over
      assert.deepEqual(result.diagnostics.filter((d) => d.code === 'jsx-in-script' || d.code === 'ui-sdk').map(said), [], 'the element handed to part converts');
      const errors = result.diagnostics.filter((d) => d.severity === 'error').map(said);
      if (known.refused) {
        // refused for its known reason only, before and after: no page to render
        assert.ok(errors.length > 0 && errors.every((e) => known.refused?.test(e)), `${target}: refused only for its known reason: ${JSON.stringify(errors)}`);
        return;
      }
      const allowed = (d: Diagnostic): boolean => (target === 'vue' && VUE_REF_PROP.test(d.message)) || !!known.allowed?.test(d.message);
      assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error' || (d.code === 'type-error' && !allowed(d))).map(said), [], 'no error and no type error but the known ones');

      const steps: VerifyStep[] = [{ name: 'agent: open', action: 'hover', target: { role: 'button', name: 'agent: open' }, wait: 800 }];
      const r = await verify(file, { exportName: morph.name, targets: [target], compiled, states: ['idle'], steps, probe: agentProbe(morph.component, [['agent: open', 'open']]) });
      const ran = r.steps ?? [];
      const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;
      console.log(`  ${morph.name}/${target}: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

      const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
        .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
        .map((s) => `${s.framework} ${s.label}`);
      assert.deepEqual(blank, [], 'no blank render');
      assert.equal(r.comparisons.length, 1, 'idle compared');
      assert.equal(ran.length, steps.length, 'every step compared');
      assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
      assert.deepEqual(ran.filter((s) => !s.changedInReact).map((s) => s.step), [], 'every step changes the React render');
      const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
        .filter((x) => !(x.match >= 0.99) && x.label !== known.below)
        .map((x) => `${x.label} ${pct(x.match)}`);
      assert.deepEqual(below, [], `${target}: every state and step matches React at 99% or more`);
      assert.deepEqual(ran.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} react=${m.react} ${target}=${m.actual}`)), [], 'the DOM facts are React\'s after every step');
      assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    });
  }
}
