import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { VerifyStep, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * M3: Radix packages morph writes itself (headless cores) against real Radix in React, in the browser
 * (tests/fixtures/radix, shadcn's wrappers, MIT, see LICENSE-shadcn.md). Svelte: Collapsible, Direction, Slider and
 * AlertDialog; Angular: Slider and AlertDialog (its Collapsible and Direction stay radix-ng's, see the README). Each case
 * asserts, after printing every measure:
 *   1. no error and no type error, and exactly the warnings the case lists (each located);
 *   2. the idle render and every step match React's shot at 99% or more (pixelmatch 0.1), no blank render, every step
 *      carried out and changing the React render;
 *   3. unmounting leaves nothing running that React does not;
 *   4. the DOM facts that differ from React's over all steps are exactly the ones listed (none for a core).
 * Steps: drags of the slider's thumbs, track clicks, PageUp / PageDown / Home / End and the arrows in both directions;
 * the alert dialog's focus on Cancel when it opens, Escape, Tab and Enter; a collapsible's content, typed into, closed
 * and opened again (Radix makes its children again: the field is empty).
 *
 * Run one case: node --test --test-name-pattern="headless cores: Slider in angular" .test-build-<you>/tests/visual/headless-cores.test.js
 */
const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');

interface Difference {
  step: string;
  fact: string;
  react: string | null;
  actual: string | null;
}

interface Case {
  name: string;
  target: WebTarget;
  /** the warnings the conversion carries, each matched by one pattern (radix-behaviour / radix-data) */
  warnings?: RegExp[];
  differences?: Difference[];
}

const CASES: Case[] = [
  { name: 'Collapsible', target: 'svelte' },
  { name: 'CollapsibleControlled', target: 'svelte' },
  { name: 'CollapsibleRemount', target: 'svelte' },
  { name: 'Direction', target: 'svelte' },
  { name: 'DirectionDirect', target: 'svelte' },
  { name: 'Slider', target: 'svelte' },
  { name: 'SliderKeys', target: 'svelte' },
  { name: 'SliderDirection', target: 'svelte' },
  { name: 'AlertDialog', target: 'svelte' },
  { name: 'AlertDialogPlain', target: 'svelte' },
  // (Button imported from its own file, as shadcn ships it, over Action and Cancel)
  { name: 'AlertDialogSplit', target: 'svelte' },
  { name: 'Slider', target: 'angular' },
  { name: 'SliderKeys', target: 'angular' },
  // the children shadcn's AlertDialogContent projects into the Portal keep their state between openings (said); this
  // demo's hold none, so nothing shows
  { name: 'AlertDialogPlain', target: 'angular', warnings: [/made once by the template that declares them/] },
  // (a host-form wrapper's caller gives it onClick: the listener sits on the element, as React spreads it there; the
  // output before the fix wrote `(onClick)` and matched 0.00% on the first click)
  { name: 'HostFormClick', target: 'angular' },
  // Angular's Collapsible is radix-ng's (not a core): a closed content's children are kept, so what was typed shows
  // again; said by its warning, and pinned here so the difference cannot pass unseen
  {
    name: 'CollapsibleRemount',
    target: 'angular',
    warnings: [/radix-ng keeps it in the page, hidden/],
    differences: [{ step: 'open it again: the field is new and empty', fact: 'textbox "Note text" value', react: '', actual: 'draft' }],
  },
];

const key = (d: Difference): string => JSON.stringify([d.step, d.fact, d.react, d.actual]);

for (const c of CASES) {
  test(`headless cores: ${c.name} in ${c.target} matches React (idle, steps, unmount, DOM facts)`, { timeout: 300_000 }, async () => {
    const file = join(RADIX, `${c.name}.tsx`);
    const steps = JSON.parse(readFileSync(join(RADIX, `${c.name}.steps.json`), 'utf8')) as VerifyStep[];
    const compiled = await compile(file, { targets: [c.target] });
    const result = compiled.targets.find((x) => x.target === c.target);
    assert.ok(result, `${c.target} was compiled`);
    const said = result.diagnostics.filter((d) => d.severity === 'warning' && (d.code === 'radix-behaviour' || d.code === 'radix-data'));

    const r = await verify(file, { exportName: `${c.name}Demo`, targets: [c.target], compiled, states: ['idle'], steps, unmount: true });
    const ran = r.steps ?? [];
    const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;
    console.log(`  ${c.name}/${c.target}: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

    // 1. the conversion
    assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error'), [], 'no error, no type error');
    const expected = c.warnings ?? [];
    assert.equal(said.length, expected.length, said.map((d) => d.message).join('\n'));
    for (const pattern of expected) assert.ok(said.some((d) => pattern.test(d.message) && d.line !== undefined), `a located warning matching ${pattern}`);

    // 2. pixels
    assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))].filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0)).map((s) => `${s.framework} ${s.label}`);
    assert.deepEqual(blank, [], 'no blank render');
    assert.equal(r.comparisons.length, 1, 'idle compared');
    assert.equal(ran.length, steps.length, 'every step compared');
    assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
    assert.deepEqual(ran.filter((s) => !s.changedInReact).map((s) => s.step), [], 'every step changes the React render');
    const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))].filter((x) => !(x.match >= 0.99)).map((x) => `${x.label} ${pct(x.match)}`);
    assert.deepEqual(below, [], 'every state and step matches React at 99% or more');

    // 3. unmount
    const leaks = (r.leaks ?? []).filter((l) => l.framework === c.target);
    assert.equal(leaks.length, 1, 'the unmount was measured');
    for (const l of leaks) assert.equal(l.clean, true, `${c.target} leaves running after unmount: ${JSON.stringify(l.beyondReact)}`);

    // 4. DOM facts
    const found = ran.flatMap((s) => s.state.map((m) => ({ step: s.step, fact: m.fact, react: m.react, actual: m.actual })));
    assert.deepEqual(found.map(key).sort(), (c.differences ?? []).map(key).sort(), 'the DOM facts that differ are exactly the listed ones');
  });
}
