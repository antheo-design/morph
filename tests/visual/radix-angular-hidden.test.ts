import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { VerifyStep } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * Radix on Angular (targets/angular/radix), the cases whose one remaining difference is an element radix-ng keeps in the
 * page, hidden, where Radix removes it (Avatar's image before it loads and fallback after; a closed Collapsible
 * content). A hidden element is in no DOM fact the harness reads, so tests/visual/radix-angular.test.ts (which pairs
 * every warning with a measured fact) cannot hold them. The same bar otherwise:
 *   1. the conversion has no error and no type error;
 *   2. the idle render and every scripted step match React's shot (99% at the 0.1 threshold), and every step changes
 *      the React render;
 *   3. unmounting leaves nothing running that React does not;
 *   4. no DOM fact differs from React's;
 *   5. the hidden element is said: exactly the located radix-behaviour warnings listed here.
 * CollapsibleControlled is a parent that refuses a close (radix-ng's own write is cancelled where Radix's `open` is
 * given: without it that step scores 68%, measured by hand on 4 Dec).
 *
 * Run one case: node --test --test-name-pattern="radix angular hidden: Avatar" .test-build-<you>/tests/visual/radix-angular-hidden.test.js
 */
const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');
const CASES: Record<string, string[]> = {
  Avatar: ['Radix puts the img in the page only once it has loaded', 'Radix removes the fallback once the image has loaded'],
  CollapsibleControlled: ['Radix removes a closed content from the page'],
  // (moved here from radix-angular.test.ts on 4 Dec, round 3: its one DOM fact difference, white space around the
  // trigger's @if text, is gone with the printer's white space work)
  Collapsible: ['Radix removes a closed content from the page'],
};

for (const [name, warnings] of Object.entries(CASES)) {
  test(`radix angular hidden: ${name} matches React (idle, steps, unmount, no DOM difference, the hidden element said)`, { timeout: 240_000 }, async () => {
    const file = join(RADIX, `${name}.tsx`);
    const steps = JSON.parse(readFileSync(join(RADIX, `${name}.steps.json`), 'utf8')) as VerifyStep[];

    // 1. conversion
    const compiled = await compile(file, { targets: ['angular'] });
    const result = compiled.targets.find((x) => x.target === 'angular');
    assert.ok(result, 'angular was compiled');
    assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error'), [], 'no error-level diagnostic');
    assert.deepEqual(result.diagnostics.filter((d) => d.code === 'type-error'), [], 'no type-error warning');

    const r = await verify(file, { exportName: `${name}Demo`, targets: ['angular'], compiled, states: ['idle'], steps, unmount: true });
    const ran = r.steps ?? [];
    const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;
    console.log(`  ${name}/angular: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

    // 2. pixels
    assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
      .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
      .map((s) => `${s.framework} ${s.label}`);
    assert.deepEqual(blank, [], 'no blank render');
    assert.equal(r.comparisons.length, 1, 'idle compared');
    assert.equal(ran.length, steps.length, 'every step compared');
    assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
    assert.deepEqual(ran.filter((s) => !s.changedInReact).map((s) => s.step), [], 'every step changes the React render');
    const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
      .filter((x) => !(x.match >= 0.99))
      .map((x) => `${x.label} ${pct(x.match)}`);
    assert.deepEqual(below, [], 'angular: every state and step matches React at 99% or more');

    // 3. unmount
    const leaks = (r.leaks ?? []).filter((l) => l.framework === 'angular');
    assert.equal(leaks.length, 1, 'the unmount was measured');
    for (const l of leaks) assert.equal(l.clean, true, `angular leaves running after unmount: ${JSON.stringify(l.beyondReact)}`);

    // 4. DOM facts
    assert.deepEqual(ran.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} ${String(m.react)} -> ${String(m.actual)}`)), [], 'no DOM fact differs');

    // 5. the hidden element said, located
    const said = result.diagnostics.filter((d) => d.severity === 'warning' && (d.code === 'radix-behaviour' || d.code === 'radix-data'));
    assert.equal(said.length, warnings.length, said.map((d) => d.message).join('\n'));
    for (const w of warnings) assert.ok(said.some((d) => d.message.includes(w) && d.line !== undefined), `${name}: said, located: ${w}`);
  });
}
