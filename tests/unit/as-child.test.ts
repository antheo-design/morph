/**
 * Radix's Slot without Radix (ir/as-child): `const Comp = asChild ? Slot.Root : 'button'; <Comp …/>` converts by what
 * the import is and how it is used. Vue renders `<component :is="asChild ? Slot : 'button'">` with a Slot helper that
 * merges as Radix does; Svelte takes the element as a `child` snippet given the attributes as `props`, and a caller in
 * the same conversion passes one; Angular projects the element into a holder whose directive writes the attributes on it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n');

const BUTTON = [
  "import * as React from 'react';",
  "import { Slot } from 'radix-ui';",
  '',
  "export function Button({ className, asChild = false, ...props }: React.ComponentProps<'button'> & { asChild?: boolean }) {",
  "  const Comp = asChild ? Slot.Root : 'button';",
  "  return <Comp data-slot=\"button\" className={['btn', className].filter(Boolean).join(' ')} {...props} />;",
  '}',
  '',
].join('\n');

const ENTRY = [
  "import { Button } from './Button';",
  '',
  'export default function Nav({ onGo }: { onGo: () => void }) {',
  '  return (',
  '    <nav>',
  '      <Button asChild>',
  '        <a href="/docs" className="link" onClick={onGo}>Docs</a>',
  '      </Button>',
  '      <Button type="button">Plain</Button>',
  '    </nav>',
  '  );',
  '}',
  '',
].join('\n');

test('asChild: the Slot converts on Vue and Svelte, by its import and its one use, and on Angular through a directive', async () => {
  const p = tempProject({ 'Button.tsx': BUTTON, 'Entry.tsx': ENTRY });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(!tr.diagnostics.some((d) => d.code === 'react-library'), `${tr.target}: ${loud(tr)}`);
      const all = tr.files.map((f) => f.contents).join('\n');
      assert.doesNotMatch(all, /radix-ui|Slot\.Root/, tr.target);
    }
    const [vue, svelte, angular] = r.targets;
    assert.ok(vue && svelte && angular);

    // Vue: the element or the Slot helper, one attribute list; the caller is unchanged
    assert.equal(vue.status, 'clean', loud(vue));
    assert.ok(vue.validated);
    assertAllCompile('vue', vue.files);
    const button = vue.files.find((f) => f.path === 'Button.vue')?.contents ?? '';
    assert.match(button, /import \{ Slot \} from '\.\/slot';/);
    assert.match(button, /<component\s+:is="asChild \? Slot : 'button'"\s+data-slot="button"/);
    const helper = vue.files.find((f) => f.path === 'slot.ts')?.contents ?? '';
    // handlers through Vue's mergeProps (both called, the element's first), classes joined with the slot's first as Radix
    // joins them, style under the element's, any other attribute only where the element sets none
    assert.match(helper, /const classes = normalizeClass\(\[attrs\.class, own\.class\]\);/);
    assert.match(helper, /if \(\/\^on\[A-Z\]\/\.test\(key\)\) extra\[key\] = value;/);
    assert.match(helper, /else if \(key === 'style'\) extra\.style = \[value, own\.style\];/);
    assert.match(helper, /else if \(!\(key in own\)\) extra\[key\] = value;/);
    assert.match(helper, /const drawn = cloneVNode\(child, extra, true\);/);
    assert.equal(vue.files.filter((f) => f.path.endsWith('slot.ts')).length, 1);

    // Svelte: the component takes a `child` snippet given the attributes; the caller passes its <a> as that snippet,
    // spreading them first (its own win), its class after theirs, its handler before theirs
    assert.equal(svelte.status, 'clean', loud(svelte));
    assert.ok(svelte.validated);
    assertAllCompile('svelte', svelte.files);
    const sb = svelte.files.find((f) => f.path === 'Button.svelte')?.contents ?? '';
    assert.match(sb, /child\?: Snippet<\s*\[\s*\{\s*props: Record<string, unknown>;?\s*\},?\s*\]\s*>/);
    assert.match(sb, /\{#if asChild\}\s*\{@render child\?\.\(\{ props: \{\s*'data-slot': 'button',\s*class: \['btn', className\]\.filter\(Boolean\)\.join\(' '\),\s*\.\.\.props,?\s*\} \}\)\}\s*\{:else\}\s*<button/);
    const entry = svelte.files.find((f) => f.path === 'Nav.svelte')?.contents ?? '';
    assert.match(entry, /<Button asChild=\{true\}\s*>\{#snippet child\(\{ props \}: \{ props: Record<string, unknown>;? \}\)\}<a\s+\{\.\.\.props\}\s+href="\/docs"/, entry);
    assert.match(entry, /class=\{\[props\.class, 'link'\]\.filter\(Boolean\)\.join\(' '\)\}/);
    // onGo takes nothing: called with nothing, then the handler it is given, with the event
    assert.match(entry, /onclick=\{\(?event\)? => \{\s*onGo\(\);\s*if \(typeof props\.onclick === 'function'\) props\.onclick\(event\);\s*\}\}/);
    // asChild is always set there: the <a> is not also the children
    assert.equal(entry.match(/href="\/docs"/g)?.length, 1);
    assert.match(entry, /<Button type="button">Plain<\/Button\s*>/);
    // the Vue caller is unchanged: Button's Slot merges onto the <a> it is given
    const nav = vue.files.find((f) => f.path === 'Nav.vue')?.contents ?? '';
    assert.match(nav, /<Button :asChild="true">\s*<a href="\/docs" class="link" @click="onGo">Docs<\/a>\s*<\/Button>/);

    // Angular: the element stands in a holder with no box, whose directive writes the slot's attributes on it (what it
    // does on the page: tests/fixtures/web-unseen/Slotted.tsx)
    assert.equal(angular.status, 'clean', loud(angular));
    assert.ok(angular.validated);
    const ab = angular.files.find((f) => f.path === 'button.ts')?.contents ?? '';
    assert.match(ab, /@if \(asChild\(\)\) \{\s*<span\s+\[slottedProps\]="\{ 'data-slot': 'button', className: .*, \.\.\.props\(\) \}"\s+style="display: contents"\s*>/);
    assert.match(ab, /\} @else \{\s*<button data-slot="button"/);
    assert.equal(angular.files.filter((f) => f.path.endsWith('slotted.directive.ts')).length, 1);
  } finally {
    p.remove();
  }
});

test('asChild: a Slot used any other way stays refused as a React-only library', async () => {
  const p = tempProject({
    'Wrap.tsx': "import { Slot } from '@radix-ui/react-slot';\nexport default function Wrap({ children }: { children: React.ReactNode }) {\n  return <Slot className=\"wrap\">{children}</Slot>;\n}\n",
  });
  try {
    const r = await compile(p.file('Wrap.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.equal(tr.status, 'unsupported', tr.target);
      assert.ok(tr.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error'), `${tr.target}: ${loud(tr)}`);
    }
  } finally {
    p.remove();
  }
});
