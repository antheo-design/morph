/**
 * Real Antheo components that pass markup as a value or read React at module level: an ink block's demo passing its
 * drawing only while ink is on (`art={ink ? <Drawing/> : undefined}`), a canvas stack filling a per-row cache, tables
 * whose SSR-safe layout effect alias reads React at module level, and a CD player forwarding its ref through
 * `forwardRef(Inner)` cast to a generic signature. Each converts through the real target compilers.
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

const errors = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

test('blocks/ink-blocks/no-results: the drawing passed only while ink is on is a slot under that test', async () => {
  const out = await targets(join('blocks', 'ink-blocks', 'no-results', 'Demo.tsx'), WEB);
  for (const t of WEB) {
    const r = get(out, t);
    assert.deepEqual(errors(r), [], t);
    assert.equal(r.validated, true, t);
    assertAllCompile(t, r.files);
  }
  const vue = get(out, 'vue').files.find((f) => f.path.endsWith('no-results/Demo.vue'))?.contents ?? '';
  assert.match(vue, /<template v-if="ink" #art>/);
  const svelte = get(out, 'svelte').files.find((f) => f.path.endsWith('no-results/Demo.svelte'))?.contents ?? '';
  assert.match(svelte, /art=\{ink \? artSnippet : undefined\}/);
  assert.match(svelte, /\{#snippet artSnippet\(\)\}<Drawing/);
});

test('blocks/crm-table and invoice-table: the SSR-safe layout effect alias is the layout effect, not module code reading React', async () => {
  for (const rel of [join('blocks', 'crm-table', 'CrmTable.tsx'), join('blocks', 'invoice-table', 'InvoiceTable.tsx')]) {
    const out = await targets(rel, WEB);
    for (const t of WEB) {
      const r = get(out, t);
      assert.ok(!r.diagnostics.some((d) => d.code === 'react-runtime'), `${rel} ${t}: ${errors(r).join(' | ')}`);
      const text = r.files.map((f) => f.contents).join('\n');
      assert.doesNotMatch(text, /typeof window === 'undefined' \? useEffect/);
    }
  }
});

test('cd-player: forwardRef(CdPlayerInner) cast to a generic signature names the component, not module code', async () => {
  const out = await targets(join('cd-player', 'cd-player.tsx'), WEB);
  for (const t of WEB) {
    const r = get(out, t);
    assert.ok(!r.diagnostics.some((d) => d.code === 'react-runtime'), `${t}: ${errors(r).join(' | ')}`);
    assert.ok(!r.files.some((f) => /React\.forwardRef\(/.test(f.contents)), t);
  }
});
