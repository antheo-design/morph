/**
 * Real Antheo components whose module data holds markup: the tabs' default tabs with Lucide icons (an exported table),
 * and the empty-state block's demo whose options draw their icons with a module render helper. Each converts with no
 * error through the real target compilers: Svelte snippets in a file beside the component, Vue functional components.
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

for (const [rel, main] of [
  [join('interactions', 'tabs', 'Tabs.tsx'), 'Tabs'],
  [join('blocks', 'ink-blocks', 'empty-state', 'Demo.tsx'), 'Demo'],
] as const) {
  test(`${rel.replace(/\\/g, '/')}: markup held in module data converts`, async () => {
    const out = await targets(rel);
    for (const t of WEB) {
      const r = get(out, t);
      assert.deepEqual(errors(r), [], t);
      assert.equal(r.validated, true, t);
      assertAllCompile(t, r.files);
    }
    assert.match(file(get(out, 'svelte'), `${main}Markup.svelte`), /\{#snippet \w+\(\)\}/);
    assert.match(file(get(out, 'vue'), `${main}.vue`), /: FunctionalComponent = \(\) =>\s+h\(/);
  });
}
