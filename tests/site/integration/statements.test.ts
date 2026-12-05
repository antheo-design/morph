/**
 * Real Antheo components whose render body or loop rows compute values with statements: a toast stack summing offsets
 * in a loop, a sticker computing two clip paths in one if/else, a usage graph declaring a type in its body, a carousel
 * and a tier card keeping refs in step while rendering, a deck whose rows build a filter list, a command palette whose
 * rows count across groups (each row's position) and a canvas stack whose rows fill a per-row cache. Each compiles through the real
 * target compilers; the statements become derived values, watchers or precise diagnostics, never "runs once at setup".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../../src/index.js';
import type { Target, TargetResult } from '../../../src/types.js';
import { assertAllCompile } from '../../helpers.js';
import { SITE_COMPONENTS } from '../site-root.js';

const COMPONENTS = SITE_COMPONENTS;
const WEB: Target[] = ['vue', 'svelte'];

async function targets(rel: string, list: Target[]): Promise<Map<Target, TargetResult>> {
  const r = await compile(join(COMPONENTS, rel), { targets: list });
  return new Map(r.targets.map((x) => [x.target, x]));
}

function get(out: Map<Target, TargetResult>, target: Target): TargetResult {
  const r = out.get(target);
  assert.ok(r, target);
  return r;
}

function text(r: TargetResult): string {
  return r.files.map((f) => f.contents).join('\n').replace(/\s+/g, ' ');
}

/** Compiled by the target's compiler, with no statement left running once at setup and no row statement dropped. */
function assertConverted(r: TargetResult, label: string): void {
  assert.equal(r.validated, true, `${label} (${r.target}): ${r.diagnostics.filter((d) => d.code === 'validation-failed').map((d) => d.message).join(' | ')}`);
  assertAllCompile(r.target, r.files);
  const left = r.diagnostics.filter((d) => d.code === 'render-statement' || d.code === 'map-statement');
  assert.deepEqual(left.map((d) => `${d.code}: ${d.message}`), [], `${label} (${r.target})`);
}

test('essentials/toast: the stack offsets and their running total are one derived block', async () => {
  const out = await targets(join('essentials', 'toast', 'Toast.tsx'), WEB);
  for (const t of WEB) assertConverted(get(out, t), 'Toast');
  // the total stays the block's own: only the offsets are read outside it
  assert.match(text(get(out, 'svelte')), /const \{ offsets \} = \$derived\.by\(\(\) => \{ const offsets: number\[\] = \[\]; let past = 0; for \(const t of live\) \{ offsets\.push\(past\);/);
  assert.match(text(get(out, 'vue')), /const offsets = computed<number\[\]>\(\(\) => offsetsAndPast\.value\.offsets\);/);
});

test('stickers/Sticker: two clip values assigned in one if/else are computed together', async () => {
  const out = await targets(join('stickers', 'Sticker.tsx'), WEB);
  for (const t of WEB) {
    const r = get(out, t);
    assert.equal(r.validated, true, t);
    assert.ok(!r.diagnostics.some((d) => d.code === 'render-statement'), `${t}: ${r.diagnostics.map((d) => d.code).join(', ')}`);
  }
  assert.match(text(get(out, 'svelte')), /const \{ keepPoly, reflect \} = \$derived\.by\(\(\) => \{ let keepPoly: string; let reflect: string; if \(g0\) \{/);
  assert.match(text(get(out, 'vue')), /const keepPolyAndReflect = computed\(\(\) => \{ let keepPoly: string; let reflect: string;/);
});

test('essentials/usage-graph: a type declared in the render body is declared at module level', async () => {
  const out = await targets(join('essentials', 'usage-graph', 'UsageGraph.tsx'), WEB);
  for (const t of WEB) assertConverted(get(out, t), 'UsageGraph');
  assert.match(text(get(out, 'vue')), /<script lang="ts">.*type Tile = \{ label: string; value: string; metric\?: UsageMetric;.*<\/script> <script setup lang="ts">/);
  assert.match(text(get(out, 'svelte')), /<script module lang="ts">.*type Tile = \{ label: string;/);
});

test('carousels/liquid: refs kept in step while rendering are written by watchers, and the stage is clean', async () => {
  const out = await targets(join('carousels', 'liquid', 'liquid-glass-stage.tsx'), WEB);
  for (const t of WEB) {
    const r = get(out, t);
    assertConverted(r, 'liquid-glass-stage');
    assert.equal(r.status, 'clean', `${t}: ${r.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
    assert.equal(r.diagnostics.filter((d) => d.code === 'render-ref').length, 3, t);
  }
  assert.match(text(get(out, 'vue')), /watchEffect\(\(\) => \{ playRef\.kind = playKind\.value; \}\);/);
  assert.match(text(get(out, 'svelte')), /\$effect\.pre\(\(\) => \{ playRef\.kind = playKind; \}\);/);
});

test('build-tier-card: the frame loop geometry ref is kept in step by a watcher', async () => {
  const out = await targets(join('build-tier-card', 'build-tier-card.tsx'), WEB);
  for (const t of WEB) {
    const r = get(out, t);
    assert.equal(r.validated, true, t);
    assert.ok(!r.diagnostics.some((d) => d.code === 'render-statement'), `${t}: ${r.diagnostics.map((d) => d.code).join(', ')}`);
    assert.ok(r.diagnostics.some((d) => d.code === 'render-ref' && /^geo is written while rendering/.test(d.message)), t);
  }
});

test('carousels/deck: a row building its filter list calls a typed helper once per row', async () => {
  const out = await targets(join('carousels', 'deck', 'cover-deck-stage.tsx'), WEB);
  for (const t of WEB) {
    const r = get(out, t);
    assert.equal(r.validated, true, t);
    assert.ok(!r.diagnostics.some((d) => d.code === 'map-statement'), `${t}: ${r.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
  }
  assert.match(text(get(out, 'svelte')), /function filterPartsOf\(grayscale: number, blur: number\) \{ const filterParts: string\[\] = \[\]; if \(grayscale > 0\) filterParts\.push\(/);
  assert.match(text(get(out, 'svelte')), /\{@const filterParts = filterPartsOf\(grayscale, blur\)\}/);
  assert.match(text(get(out, 'vue')), /const filterParts = filterPartsOf\(grayscale, blur\);/);
});

test('essentials/command-palette: the running option index across groups is each row position in the flat list', async () => {
  const out = await targets(join('essentials', 'command-palette', 'CommandPalette.tsx'), WEB);
  for (const t of WEB) {
    const r = get(out, t);
    assert.equal(r.validated, true, t);
    assert.ok(!r.diagnostics.some((d) => d.code === 'map-statement' || d.code === 'loop-mutation'), `${t}: ${r.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
  }
  // the rows of the earlier groups, summed before the loop, plus the row's own position: no counter written while rendering
  assert.match(text(get(out, 'svelte')), /const indexStarts = \$derived\( groups\.map\(\(_: unknown, at: number\) => groups\.slice\(0, at\)\.reduce\(\(sum: number, each\) => sum \+ each\.rows\.length, 0\)/);
  assert.match(text(get(out, 'svelte')), /\{@const index = 0 \+ indexStarts\[gi\]! \+ rowIndex\}\{@const i = index\}/);
  assert.doesNotMatch(text(get(out, 'svelte')), /let index = -1/);
});

test('effects/gradients/beams: the canvas stack keeps its refs in step by watchers; its per-row cache stays a plain cache', async () => {
  const out = await targets(join('effects', 'gradients', 'beams.tsx'), ['vue']);
  const r = get(out, 'vue');
  assert.equal(r.validated, true);
  assert.ok(!r.diagnostics.some((d) => d.code === 'render-statement' || d.code === 'map-statement' || d.code === 'loop-mutation'), r.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | '));
  assert.ok(r.diagnostics.some((d) => d.code === 'render-ref' && /onFrameRef/.test(d.message)));
  // each row reads and fills its own entry of a plain (never reactive) Map, as React's ref did
  const stack = r.files.find((f) => f.path.endsWith('CpuLayerStackCanvas.vue'))?.contents.replace(/\s+/g, ' ') ?? '';
  assert.match(stack, /let stateCache = new Map</);
  assert.match(stack, /function layerStateOf\(/);
  assert.match(stack, /stateCache\.set\(layer\.id, \{/);
  assert.match(stack, /const cached = stateCache\.get\(layer\.id\);/);
});
