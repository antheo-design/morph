import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { compile, verify } from '../../../src/index.js';
import type { Diagnostic, VerifyStep, WebTarget } from '../../../src/types.js';
import { PACKAGE_ROOT } from '../../helpers.js';
import { SITE_ROOT, siteFile } from '../site-root.js';

/**
 * The site's generated menus (src/components/creative/menus and pixel-menu, one template for all of them), converted to
 * Vue, Svelte and Angular. Until 0.3.7 every one was refused on every target: its glass hook returns its filter as
 * markup built from the hook's state and the module's tables (`defs: map ? <svg><filter>…</filter></svg> : null`,
 * `jsx-in-script`), and its panel hands itself to its primitive's content part through a component that only calls the
 * render prop it is given (`<AsPart part={asPart}>{panel}</AsPart>`, `slot-prop` on Vue and Svelte,
 * `angular-children-value` on Angular), with a hook's `useId()` refused by Svelte's compiler.
 *
 * The dropdowns (Dropdown and its four effects, and pixel-menu's PixelSelect) render beside React: at rest, opening
 * from a click, two arrow keys walking the rows (the highlight is given a colour the comparison sees: the paper look's
 * hover tint is under pixelmatch's threshold), choosing a row with Enter, and an agent's `open` through UI SDK's agent
 * bridge. A step after which an effect plays (opening, choosing, the agent's open) waits 4.5 s of the page's virtual
 * time, so the effect has handed over to the real panel: mid-effect, Particles' frame on Vue is a few frames off React's
 * (open 15.99% at 1.5 s; Svelte and Angular match it there too), which the shot after the effect does not show. Each
 * case asserts that the conversion reports no error and no type error but the known one, that every state
 * and step matches React's shot at 99% or more with the step carried out, that the DOM facts (focus, aria-expanded,
 * data-state, accessible names) are React's, and that the page logs no error.
 *
 * The menubars stay refused, each for the reasons listed in MENUBAR_REFUSED, located: their rows hand their children to
 * a function (`labelFrom(children)`) and their trigger and rows read the forwarded ref as a value (`assignRef(forwardedRef,
 * el)`), which have no Vue or Svelte form; on Angular their parts sit in exported components a caller places inside the
 * root, which Angular's injector does not follow, and the children read as a value. Until this case they were refused
 * for the glass hook and the panel's render prop, which hid these: with those converted they rendered but did not open
 * (Vue and Svelte, measured: open 66.7 to 67.3%, the keys 0 to 49%), so they are said instead of converted.
 *
 * Run one case: node --test --test-name-pattern="Dropdown in vue" .test-build/tests/site/visual/menus-site.test.js
 */
const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

interface DropdownCase {
  name: string;
  path: string[];
  exportName: string;
  /** a canvas effect plays the opening and the closing: the steps wait for it */
  effect: boolean;
}

const DROPDOWNS: DropdownCase[] = [
  { name: 'Dropdown', path: ['creative', 'menus', 'Dropdown.tsx'], exportName: 'Dropdown', effect: false },
  { name: 'DissolveDropdown', path: ['creative', 'menus', 'DissolveDropdown.tsx'], exportName: 'DissolveDropdown', effect: true },
  { name: 'GlitchDropdown', path: ['creative', 'menus', 'GlitchDropdown.tsx'], exportName: 'GlitchDropdown', effect: true },
  { name: 'ParticlesDropdown', path: ['creative', 'menus', 'ParticlesDropdown.tsx'], exportName: 'ParticlesDropdown', effect: true },
  { name: 'PixelsDropdown', path: ['creative', 'menus', 'PixelsDropdown.tsx'], exportName: 'PixelsDropdown', effect: true },
  { name: 'PixelSelect', path: ['creative', 'pixel-menu', 'dropdown.tsx'], exportName: 'PixelSelect', effect: true },
];

/** Vue's `ref-prop` limit (0.3.7's too): a ref object passed to a child component (`triggerRef`) is the element there. */
const VUE_REF_PROP = /TS2322: Type 'HTML\w*Element \| null' is not assignable to type '\{ current: HTML\w*Element \| null; \}'|TS2741: Property 'current' is missing in type 'Ref<HTML\w+Element \| null, HTML\w+Element \| null>'/;

/** What a case shows that is not React's, each measured and explained in docs/measured-results.md. */
const KNOWN: Record<string, { allowed?: RegExp; below?: Record<string, number> }> = {
  // pixel-menu's core types its trigger and rows over React's DOM attributes; Svelte's are narrower (TS2430)
  'PixelSelect/svelte': { allowed: /TS2430: Interface 'PixelMenubar\w*Props' incorrectly extends|TS2430: Interface 'PixelNavbarTriggerProps' incorrectly extends/ },
};

const OPTIONS = [
  { value: 'calm', label: 'Calm' },
  { value: 'bright', label: 'Bright' },
  { value: 'moody', label: 'Moody' },
  { value: 'loud', label: 'Loud' },
];

/** A button the page adds outside the component: hovering it runs the select's `open` through UI SDK's agent bridge. */
const AGENT_PROBE = `import { createAgent as __morphCreateAgent } from '@ui-sdk/core/agent';
{
  const agent = __morphCreateAgent();
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = 'agent: open';
  b.setAttribute('style', 'position:fixed;right:0;top:0;font:10px sans-serif;z-index:2147483647');
  b.addEventListener('pointerenter', async () => {
    const entry = agent.snapshot().find((c) => c.component === 'select');
    if (!entry) return console.error('agent: open: the select is not in the snapshot');
    const r = await agent.act({ steps: [{ ref: entry.ref, action: 'open', args: [] }] });
    if (!r.ok) console.error('agent: open: ' + (r.error && r.error.message));
  });
  document.body.append(b);
}
`;

const steps = (effect: boolean): VerifyStep[] => [
  { name: 'open', action: 'click', target: { role: 'combobox' }, wait: effect ? 4500 : 500 },
  { name: 'key: ArrowDown', action: 'press', key: 'ArrowDown', wait: 300 },
  { name: 'key: ArrowDown again', action: 'press', key: 'ArrowDown', wait: 300 },
  { name: 'choose: Enter', action: 'press', key: 'Enter', wait: effect ? 4500 : 800 },
  { name: 'agent: open', action: 'hover', target: { role: 'button', name: 'agent: open' }, wait: effect ? 4500 : 800 },
];

const said = (d: Diagnostic): string => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`;
const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;

for (const menu of DROPDOWNS) {
  for (const target of TARGETS) {
    test(`menus: ${menu.name} in ${target} matches React (rest, open, keys, choose, an agent's open)`, { timeout: 600_000 }, async () => {
      const file = siteFile(...menu.path);
      const known = KNOWN[`${menu.name}/${target}`] ?? {};
      const compiled = await compile(file, { targets: [target] });
      const result = compiled.targets.find((x) => x.target === target);
      assert.ok(result, `${target} was compiled`);
      // the glass hook's markup and the panel's render prop convert
      assert.deepEqual(result.diagnostics.filter((d) => /^(jsx-in-script|slot-prop|ui-sdk|angular-children-value|validation-failed)$/.test(d.code)).map(said), [], 'the hook markup and the panel convert');
      const allowed = (d: Diagnostic): boolean => (target === 'vue' && VUE_REF_PROP.test(d.message)) || !!known.allowed?.test(d.message);
      assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error' || (d.code === 'type-error' && !allowed(d))).map(said), [], 'no error and no type error but the known ones');
      assert.ok(result.validated, 'passes its compiler and the strict type check');

      const props = { options: OPTIONS, defaultValue: 'calm', label: 'Vibe', 'aria-label': 'Vibe', hoverColor: '#93c5fd' };
      const script = steps(menu.effect);
      const r = await verify(file, { exportName: menu.exportName, props, targets: [target], compiled, states: ['idle'], steps: script, probe: AGENT_PROBE, width: 480, height: 420 });
      const ran = r.steps ?? [];
      console.log(`  ${menu.name}/${target}: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

      const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
        .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
        .map((s) => `${s.framework} ${s.label}`);
      assert.deepEqual(blank, [], 'no blank render');
      assert.equal(r.comparisons.length, 1, 'rest compared');
      assert.equal(ran.length, script.length, 'every step compared');
      assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
      assert.deepEqual(ran.filter((s) => !s.changedInReact).map((s) => s.step), [], 'every step changes the React render');
      const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
        .filter((x) => !(x.match >= (known.below?.[x.label] ?? 0.99)))
        .map((x) => `${x.label} ${pct(x.match)}`);
      assert.deepEqual(below, [], `${target}: every state and step matches React at 99% or more`);
      assert.deepEqual(ran.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} react=${m.react} ${target}=${m.actual}`)), [], "the DOM facts are React's after every step");
      assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    });
  }
}

/** The menubars' refusals, by target: every error is one of these, and each of these is said. */
const MENUBAR_REFUSED: Record<WebTarget, RegExp[]> = {
  vue: [/^children-in-script:\d+: \w*MenubarItem hands its children to a function/, /^forward-ref:\d+: \w*MenubarTrigger reads its forwarded ref \(forwardedRef\) as a value/, /^forward-ref:\d+: MenuRow reads its forwarded ref/],
  svelte: [/^children-value:\d+: \w*MenubarItem hands its children to a function/, /^forward-ref:\d+: \w*MenubarTrigger reads its forwarded ref \(forwardedRef\) as a value/, /^forward-ref:\d+: MenuRow reads its forwarded ref/],
  angular: [/^ui-sdk:\d+: <MenuParts\.Trigger> is not inside <MenuParts\.Root> in \w*MenubarTrigger's own markup/, /^angular-children-value:\d+: The children are read as a value \(labelFrom\(children, textValue\)\)/],
};
const MENUBAR_ALSO: Record<WebTarget, RegExp> = {
  vue: /^(children-in-script|forward-ref):\d+: /,
  svelte: /^(children-value|forward-ref):\d+: /,
  angular: /^(ui-sdk|angular-children-value|angular-dynamic-tag|jsx-in-script)(:\d+)?: /,
};

for (const prefix of ['', 'Dissolve', 'Glitch', 'Particles', 'Pixels']) {
  test(`menus: ${prefix}Menubar is refused on every web target, each reason located (no guess)`, { timeout: 600_000 }, async () => {
    // a menubar of two menus, as a page writes one (the compound parts are placed by the caller)
    const dir = mkdtempSync(join(PACKAGE_ROOT, '.menus-site-'));
    try {
      const P = `${prefix}Menubar`;
      const from = relative(dir, siteFile('creative', 'menus', `${P}`)).split('\\').join('/');
      writeFileSync(join(dir, 'Entry.tsx'), `import { ${P}, ${P}Menu, ${P}Trigger, ${P}Content, ${P}Item } from '${from}';\nexport default function Entry() {\n  return (\n    <${P} aria-label="App">\n      <${P}Menu value="file">\n        <${P}Trigger>File</${P}Trigger>\n        <${P}Content>\n          <${P}Item>New</${P}Item>\n        </${P}Content>\n      </${P}Menu>\n    </${P}>\n  );\n}\n`);
      const compiled = await compile(join(dir, 'Entry.tsx'), { targets: TARGETS, root: SITE_ROOT, validate: false });
      for (const target of TARGETS) {
        const r = compiled.targets.find((x) => x.target === target);
        const errors = (r?.diagnostics ?? []).filter((d) => d.severity === 'error').map(said);
        assert.equal(r?.status, 'unsupported', target);
        for (const want of MENUBAR_REFUSED[target]) assert.ok(errors.some((e) => want.test(e)), `${target}: ${want} in ${JSON.stringify(errors)}`);
        assert.deepEqual(errors.filter((e) => !MENUBAR_ALSO[target].test(e)), [], `${target}: refused for these reasons only`);
        // the glass hook and the panel's render prop are not among them
        assert.ok(!errors.some((e) => /useLiquidGlass returns or builds elements|^slot-prop/.test(e)), target);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
}
