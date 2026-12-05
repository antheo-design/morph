/**
 * Real Antheo components whose markup lives partly in script: loaders that fill an array with one element per dot, a
 * run trail whose rows come from a render helper, a preferences list that renders itself as a tree, element values the
 * markup tests. Each compiles through the real target compilers and the strict type check, with nothing left undeclared.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../../src/index.js';
import type { Target, TargetResult } from '../../../src/types.js';
import { assertAllCompile } from '../../helpers.js';
import { SITE_COMPONENTS } from '../site-root.js';

const COMPONENTS = SITE_COMPONENTS;

async function targets(rel: string, list: Target[]): Promise<Map<Target, TargetResult>> {
  const r = await compile(join(COMPONENTS, rel), { targets: list });
  return new Map(r.targets.map((x) => [x.target, x]));
}

function contents(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}`);
  return f.contents;
}

function assertClean(result: TargetResult | undefined, label: string): void {
  assert.ok(result, label);
  const findings = result.diagnostics.filter((d) => d.severity !== 'info');
  assert.deepEqual(findings.map((d) => `${d.code}: ${d.message}`), [], `${label} (${result.target})`);
  assert.equal(result.status, 'clean', `${label} (${result.target})`);
  assert.equal(result.validated, true);
  assertAllCompile(result.target, result.files);
}

const LOADERS = ['dotbloom', 'dotring', 'dotspiral', 'matrix', 'dotwave', 'dotknight'];

for (const name of LOADERS) {
  test(`loaders/${name}: the dots pushed in a loop render from the values the loop keeps`, async () => {
    const out = await targets(join('loaders', 'loaders', `${name}.tsx`), ['vue', 'svelte', 'angular']);
    for (const target of ['vue', 'svelte', 'angular'] as const) assertClean(out.get(target), name);
    const vue = out.get('vue')?.files.find((f) => /LoaderVisual\.vue$/.test(f.path))?.contents ?? '';
    assert.match(vue, /v-for="\{ [^}]+ \} in (cells|dots)"/);
    assert.doesNotMatch(vue, /ReactNode|antheo-morph: not converted/);
    const svelte = out.get('svelte')?.files.find((f) => /LoaderVisual\.svelte$/.test(f.path))?.contents ?? '';
    assert.match(svelte, /\{#each (cells|dots) as \{ [^}]+ \} \(/);
  });
}

test('RunTrail: the row helper is written into each loop row for Vue, its time computed once per row', async () => {
  const out = await targets(join('interactions', 'run-trail', 'RunTrail.tsx'), ['vue', 'svelte']);
  assertClean(out.get('vue'), 'RunTrail');
  const vue = contents(out.get('vue'), 'RunTrail.vue');
  assert.match(vue, /const rowTime = timeOf\(step, now\.value\);/);
  assert.match(vue, /v-if="row\.rowTime !== undefined"/);
  // `row(sub, true)` settles `!sub`: the sub-row has no "queued" branch
  assert.doesNotMatch(vue, /!true|!false|\brow\(/);
  const svelte = out.get('svelte');
  assert.ok(svelte?.validated);
  assert.ok(!svelte.diagnostics.some((d) => /jsx|module-jsx/.test(d.code)), 'no markup left unconverted');
  assert.ok(!svelte.diagnostics.some((d) => /Cannot find name 'row'/.test(d.message)));
  const src = contents(svelte, 'RunTrail.svelte');
  assert.match(src, /\{#snippet row\(step: RunStep, sub: boolean\)\}\{@const time = timeOf\(step, now\)\}/);
  assert.match(src, /\{@render row\(sub, true\)\}/);
});

// (until v0.2 M4 Vue refused this file with jsx-in-script, "row renders itself (a tree)", and this test pinned the
// refusal; M4 writes such a helper as a render function that calls itself, so the pin is now that output)
test('Preferences: a row that renders its children is a recursive snippet in Svelte, a render function that calls itself in Vue', async () => {
  const out = await targets(join('blocks', 'preferences', 'Preferences.tsx'), ['vue', 'svelte']);
  const svelte = out.get('svelte');
  assert.ok(svelte?.validated);
  assertAllCompile('svelte', svelte.files);
  assert.ok(!svelte.diagnostics.some((d) => d.severity === 'error'));
  assert.ok(!svelte.diagnostics.some((d) => /Cannot find name|implicitly has an 'any'/.test(d.message)), svelte.diagnostics.map((d) => d.message).join(' | '));
  const src = contents(svelte, 'Preferences.svelte');
  assert.match(src, /\{#snippet row\(item: PrefItem, child\?: \{/);
  assert.match(src, /\{@render row\(c, \{ parentOn: !!values\[item\.id\], index: i, parent: item\.id \}\)\}/);
  const vue = out.get('vue');
  assert.ok(vue, 'vue was compiled');
  assertClean(vue, 'Preferences');
  assert.equal(vue.status, 'clean');
  assert.ok(vue.validated);
  assertAllCompile('vue', vue.files);
  const v = contents(vue, 'Preferences.vue').replace(/\s+/g, ' ');
  // the helper is a function of the script returning VNodes, with the types React's checker gives its parameters
  assert.match(v, /function row\( item: PrefItem, child\?: \{ parentOn: boolean; index: number; parent: string; \}, \): VNode \| null \{/);
  // it calls itself for each child, with the values of that render
  assert.match(v, /item\.children\.map\(\(c, i\) => row\(c, \{ parentOn: !!values\.value\[item\.id\], index: i, parent: item\.id, \}\), \)/);
  // and the template renders each call
  assert.match(v, /<template v-for="it in items"><component :is="row\(it\)" \/><\/template>/);
});

test('FeatureGate and Toast: element values the markup tests are read as their presence', async () => {
  const gate = await targets(join('blocks', 'ink-blocks', 'feature-gate', 'FeatureGate.tsx'), ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) {
    const r = gate.get(target);
    assert.ok(r?.validated);
    assert.ok(!r.diagnostics.some((d) => d.code === 'jsx-in-script' || /'look'/.test(d.message)), `${target}: ${r.diagnostics.map((d) => d.message).join(' | ')}`);
  }
  // markup a parent passes arrives as the slot, a value as the prop: the test reads whichever was passed
  assert.match(contents(gate.get('vue'), 'FeatureGate.vue'), /v-if="preview \?\? \$slots\.preview \?\? \(\(art \?\? \$slots\.art\) \? true : null\)"/);
  const toast = await targets(join('essentials', 'toast', 'Toast.tsx'), ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    assert.ok(!toast.get(target)?.diagnostics.some((d) => d.code === 'jsx-in-script'), `${target}: the icon test converts`);
  }
});

test('ContributionGraph: the memoised squares render in place, and the effect follows what React re-created them on', async () => {
  const out = await targets(join('essentials', 'contribution-graph', 'ContributionGraph.tsx'), ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) {
    const r = out.get(target);
    assert.ok(r?.validated);
    assert.ok(!r.diagnostics.some((d) => d.severity === 'error'), `${target}: ${r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join(' | ')}`);
    assert.ok(!r.diagnostics.some((d) => /Cannot find name|totalNode|squares/.test(d.message)));
  }
  const vue = contents(out.get('vue'), 'ContributionGraph.vue');
  // no value named `squares` is left (only the comments speak of squares)
  assert.doesNotMatch(vue, /const squares\b|squares\.value|\{\{ squares \}\}|\(\) => squares/);
  assert.match(vue, /v-for="\(c, i\) in grid\.cells"/);
});
