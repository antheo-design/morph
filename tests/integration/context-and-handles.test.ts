/**
 * React context and imperative handles on the benchmark components: the checkbox (a handle that is the component's own
 * input) and the text field (a forwarded ref). The accordion group and the PC case parts, real Antheo components, are in
 * tests/site/integration/context-and-handles.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { PACKAGE_ROOT, assertAllCompile } from '../helpers.js';
import { contents, noContextFindings } from '../context-checks.js';

const CHECKBOX = join(PACKAGE_ROOT, 'benchmark', 'components', 'checkbox.tsx');
const INPUT = join(PACKAGE_ROOT, 'benchmark', 'components', 'input.tsx');

test('the benchmark checkbox (a handle that is its own input) and text field (a forwarded ref) convert on Vue and Svelte', async () => {
  for (const [entry, file] of [[CHECKBOX, 'Checkbox'], [INPUT, 'TextField']] as const) {
    const r = await compile(entry, { targets: ['vue', 'svelte', 'angular'] });
    for (const t of r.targets) noContextFindings(t);
    for (const target of ['vue', 'svelte'] as const) {
      const t = r.targets.find((x) => x.target === target);
      assert.equal(t?.status, 'clean', `${file} ${target}: ${t?.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
      assertAllCompile(target, t?.files ?? []);
    }
    const vue = contents(r.targets.find((t) => t.target === 'vue'), `${file}.vue`);
    assert.match(vue, /defineExpose\(\{\s*el(: inputRef)?,\s*focus:/);
    const svelte = contents(r.targets.find((t) => t.target === 'svelte'), `${file}.svelte`);
    assert.match(svelte, /ref(: inputRef)? = \$bindable\(null\)/);
    assert.ok(r.targets.find((t) => t.target === 'angular')?.validated, `${file} angular`);
  }
});
