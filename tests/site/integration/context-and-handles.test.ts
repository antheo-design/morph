/**
 * React context and imperative handles on real files of the Antheo site: the accordion group (a provider whose value is
 * state and setters, consumers in the same file) and the PC case parts (contexts declared in one file, read in another,
 * read inside expressions). The benchmark checkbox and text field are in tests/integration/context-and-handles.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../../src/index.js';
import { assertAllCompile } from '../../helpers.js';
import { contents, noContextFindings } from '../../context-checks.js';
import { siteFile } from '../site-root.js';

const ACCORDION = siteFile('ui', 'accordion.tsx');
const PARTS = siteFile('build-tier-card', 'pc-case', 'parts.tsx');

test('the accordion group: provider and consumers convert clean on every web target', async () => {
  const r = await compile(ACCORDION, { targets: ['vue', 'svelte', 'angular'] });
  for (const t of r.targets) {
    assert.equal(t.status, 'clean', `${t.target}: ${t.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
    assert.ok(t.validated);
    assertAllCompile(t.target, t.files);
  }
  const vue = r.targets.find((t) => t.target === 'vue');
  assert.match(contents(vue, 'Accordion.vue'), /export const AccordionGroupContext: InjectionKey<Readonly<Ref<AccordionGroupState \| null>>> =\s*Symbol\('AccordionGroupContext'\);/);
  assert.match(contents(vue, 'Accordion.vue'), /const group = inject\(AccordionGroupContext, shallowRef\(null\)\);/);
  assert.match(contents(vue, 'AccordionGroup.vue'), /provide\(\s*AccordionGroupContext,\s*computed\(\(\) => \(\{\s*open: open\.value,/);
  const svelte = r.targets.find((t) => t.target === 'svelte');
  assert.match(contents(svelte, 'AccordionGroup.svelte'), /AccordionGroupContext\.set\(\(\) => \(\{\s*open,/);
  assert.match(contents(svelte, 'Accordion.svelte'), /const group = \$derived\.by\(AccordionGroupContext\.get\(\)\);/);
  const angular = r.targets.find((t) => t.target === 'angular');
  assert.match(contents(angular, 'accordion.ts'), /useFactory: \(\) => inject\(AccordionGroup\)\.accordionGroupContextValue/);
  assert.match(contents(angular, 'accordion.ts'), /protected readonly group = inject\(AccordionGroupContext\);/);
});

test('the PC case parts: contexts from another file, read in expressions, defaults kept', async () => {
  const r = await compile(PARTS, { targets: ['vue', 'svelte', 'angular'] });
  for (const t of r.targets) {
    noContextFindings(t);
    assert.ok(t.validated, t.target);
  }
  for (const target of ['svelte', 'angular'] as const) assert.equal(r.targets.find((t) => t.target === target)?.status, 'clean', target);
  const vue = r.targets.find((t) => t.target === 'vue');
  assert.match(contents(vue, 'pc-case/context.ts'), /export const PaletteContextDefault: \{/);
  assert.match(contents(vue, 'pc-case/context.ts'), /export const FanContext: InjectionKey<Readonly<Ref<typeof FanContextDefault>>> =\s*Symbol\('FanContext'\);/);
  const svelte = r.targets.find((t) => t.target === 'svelte');
  assert.match(contents(svelte, 'pc-case/context.ts'), /export const MaterialContext = contextOf<MaterialSpec>\(MATERIALS\.plastic\);/);
  const angular = r.targets.find((t) => t.target === 'angular');
  assert.match(contents(angular, 'pc-case/context.ts'), /export const MaterialContext = new InjectionToken<Signal<MaterialSpec>>\('MaterialContext'/);
});
