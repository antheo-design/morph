import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { VerifyStep } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * M5 on Angular, in a real browser against React (tests/fixtures/hostless-angular):
 *   - Hostless: child components with one static root element (button, li, input, span, label, a, div) under parents
 *     whose classes read positions across them: `first:` / `last:` / `odd:` on the roots, a `peer` checkbox with a
 *     `peer-checked:` sibling both ways, `[&>button]:` and `*:` on the parents. Measured before the plain host form
 *     (the display: contents host, 4 Dec 19:12): idle 99.62%, the steps 99.04 / 99.59 / 99.62 / 10.03% (the peer pair),
 *     14 ui-* elements in the page.
 *   - MixedText: `{item} {count}` inside centred buttons (A6's fixture): Angular merged the run into one text node,
 *     which Chrome shapes 1/32 px narrower (measured 94.99 / 99.18 / 99.02% on the three steps before).
 * Each case asserts: the file is clean (no error, no warning, no type error); the idle render and every step match
 * React's shot exactly (0 pixels differ at the 0.1 threshold), no blank render, every step carried out and changing the
 * React render; no DOM fact differs; no ui-* element is in the Angular page (Hostless); unmounting leaves nothing running that
 * React does not. MixedText also compares each button's text nodes with React's (Angular adds the containers' comment
 * anchors, which are no text).
 *
 * Run one case: node --test --test-name-pattern="hostless angular: Hostless" .test-build-<you>/tests/visual/hostless-angular.test.js
 */
const FIXTURES = join(PACKAGE_ROOT, 'tests', 'fixtures', 'hostless-angular');

const CASES: Record<string, string> = { Hostless: 'HostlessDemo', MixedText: 'EvDemo' };

// the ui-* elements in the page and the text nodes of every button, printed once the page has settled
const PROBE = `setTimeout(() => {
  const ui = [...document.querySelectorAll('*')].filter((e) => /^ui-/i.test(e.tagName)).map((e) => e.tagName.toLowerCase());
  const texts = [...document.querySelectorAll('button')].map((b) => [...b.childNodes].filter((n) => n.nodeType !== 8).map((n) => n.nodeType === 3 ? n.data : '<' + n.nodeName.toLowerCase() + '>'));
  console.error('M5PROBE ' + JSON.stringify({ ui, texts }));
}, 600);`;

interface Probe {
  ui: string[];
  texts: string[][];
}

for (const [name, exportName] of Object.entries(CASES)) {
  test(`hostless angular: ${name} matches React exactly (idle, steps, no ui-* element, text nodes, unmount)`, { timeout: 240_000 }, async () => {
    const file = join(FIXTURES, `${name}.tsx`);
    const steps = JSON.parse(readFileSync(join(FIXTURES, `${name}.steps.json`), 'utf8')) as VerifyStep[];

    // 1. conversion
    const compiled = await compile(file, { targets: ['angular'] });
    const result = compiled.targets.find((x) => x.target === 'angular');
    assert.ok(result, 'angular was compiled');
    assert.deepEqual(result.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`), [], 'no error and no warning');
    assert.equal(result.status, 'clean');

    const r = await verify(file, { exportName, targets: ['angular'], compiled, steps, unmount: true, probe: PROBE });
    const ran = r.steps ?? [];
    const pct = (m: number): string => `${(m * 100).toFixed(3)}%`;
    console.log(`  ${name}/angular: ${r.comparisons.map((x) => `${x.state} ${pct(x.match)}`).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)} (${s.diffPixels} px)`).join(', ')}`);

    // 2. pixels: exact
    assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource|M5PROBE/.test(e)), [], 'no page error');
    const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
      .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
      .map((s) => `${s.framework} ${s.label}`);
    assert.deepEqual(blank, [], 'no blank render');
    assert.ok(r.comparisons.length >= 1, 'idle compared');
    assert.equal(ran.length, steps.length, 'every step compared');
    assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
    assert.deepEqual(ran.filter((s) => !s.changedInReact).map((s) => s.step), [], 'every step changes the React render');
    const off = [...r.comparisons.map((x) => ({ label: x.state, diff: x.diffPixels, match: x.match })), ...ran.map((s) => ({ label: s.step, diff: s.diffPixels, match: s.match }))]
      .filter((x) => x.diff !== 0 || x.match !== 1)
      .map((x) => `${x.label} ${pct(x.match)} (${x.diff} px)`);
    assert.deepEqual(off, [], 'angular: every state and step matches React at 100%');

    // 3. DOM facts
    assert.deepEqual(ran.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} ${String(m.react)} -> ${String(m.actual)}`)), [], 'no DOM fact differs');

    // 4. no ui-* element; React's text nodes
    const probes = (prefix: string): Probe[] =>
      r.pageErrors.filter((e) => e.startsWith(prefix) && e.includes('M5PROBE ')).map((e) => JSON.parse(e.slice(e.indexOf('M5PROBE ') + 'M5PROBE '.length)) as Probe);
    const react = probes('react:');
    const angular = probes('angular:');
    assert.ok(react.length >= 1 && angular.length >= 1, 'the probe ran on both pages');
    // (MixedText's Entry builds its buttons in script code (kept markup): it keeps its host, which is not this case's
    // question)
    if (name === 'Hostless') for (const p of angular) assert.deepEqual(p.ui, [], 'no ui-* element in the Angular page');
    assert.deepEqual(angular.map((p) => p.texts), react.map((p) => p.texts), 'every button has React\'s text nodes');

    // 5. unmount
    const leaks = (r.leaks ?? []).filter((l) => l.framework === 'angular');
    assert.equal(leaks.length, 1, 'the unmount was measured');
    for (const l of leaks) assert.equal(l.clean, true, `angular leaves running after unmount: ${JSON.stringify(l.beyondReact)}`);
  });
}
