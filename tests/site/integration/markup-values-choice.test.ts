/**
 * Real Antheo components holding markup in script values with an exact template form: the PC case's front chosen by a
 * `switch` that assigns it per design, its custom front's parts chosen by a `switch` whose cases declare values, the fan
 * context provided only while the fans stand still, and the pricing block's hairdos picked from an array of elements by
 * position. Each converts with no error through the real target compilers.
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

async function targets(rel: string): Promise<Map<Target, TargetResult>> {
  const r = await compile(join(COMPONENTS, rel), { targets: WEB });
  return new Map(r.targets.map((x) => [x.target, x]));
}

function get(out: Map<Target, TargetResult>, target: Target): TargetResult {
  const r = out.get(target);
  assert.ok(r, target);
  return r;
}

const errors = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);
const file = (r: TargetResult, suffix: string): string => r.files.find((f) => f.path.endsWith(suffix))?.contents ?? '';

test('build-tier-card/pc-case/shell: the front chosen per design and the conditional fan provider convert', async () => {
  const out = await targets(join('build-tier-card', 'pc-case', 'shell.tsx'));
  for (const t of WEB) {
    const r = get(out, t);
    assert.deepEqual(errors(r), [], t);
    assert.equal(r.validated, true, t);
    assertAllCompile(t, r.files);
  }
  const svelte = get(out, 'svelte');
  assert.match(file(svelte, 'PcCase.svelte'), /\{#if design === 'slot'\}/);
  // a part on its own: the still fans are provided only where it does not spin
  assert.match(file(svelte, 'FrontModuleArt.svelte'), /FanContext\.set\(\(\) => \(!spin \? STILL : fanContextAbove\(\)\)\)/);
  const vue = get(out, 'vue');
  assert.match(file(vue, 'FrontModuleArt.vue'), /provide\(\s*FanContext,\s*computed\(\(\) => \(!spin \? STILL : fanContextAbove\.value\)\)/);
});

test('blocks/ink-blocks/pricing: the hairdos picked by position from an array of elements convert', async () => {
  const out = await targets(join('blocks', 'ink-blocks', 'pricing', 'Pricing.tsx'));
  for (const t of WEB) {
    const r = get(out, t);
    assert.deepEqual(errors(r), [], t);
    assert.equal(r.validated, true, t);
    assertAllCompile(t, r.files);
  }
  const svelte = file(get(out, 'svelte'), 'Pricing.svelte');
  assert.doesNotMatch(svelte, /HAIR/);
  assert.match(svelte, /index % 4 === 1/);
});
