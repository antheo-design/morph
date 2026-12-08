/**
 * An element held in a local variable that a component renders itself and also hands, as it is, to an optional render
 * prop (`part ? <>{part(root)}</> : root`), whose caller wraps it (`part={(root) => <section>{root}</section>}`) or
 * gives it to a UI SDK part's `render` (`part={(root) => <BoxParts.Box render={root} />}`), so the part binds the
 * element the component built. Each web target converts it, through its real compiler and the strict type check
 * (Angular's strict templates), with no error:
 *
 * - Vue: the element is the `#root` slot of the conversion's `markup-args.ts`, which calls the render prop's slot with
 *   it as a functional component; the caller renders it with `<component :is>` (binding a part's props on it).
 * - Svelte: the element is a snippet taking the attributes it spreads first; the caller renders it, with a part's props.
 * - Angular: the element is an `<ng-template>` of the component, passed as a markup value (`{ template, context }`) that
 *   `[morphNode]` renders; a part given it binds the element that view renders (`…Of` directive, `markupPart`).
 *
 * The cases live in a folder inside the package, so `@ui-sdk/core` (morph's dependency) and `@ui-sdk/react` resolve.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { Diagnostic, TargetResult, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT, assertAllCompile } from '../helpers.js';

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

/** The component that keeps its element in a variable: rendered as it is, or handed to `part`. */
const SHELL = `import { useState, type ReactElement, type ReactNode } from 'react';

export function Shell({ label, part }: { label: string; part?: (root: ReactElement) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = (
    <div className={open ? 'shell open' : 'shell'} data-open={open ? '' : undefined}>
      <button type="button" onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && <p className="note">Open</p>}
    </div>
  );
  return part ? <>{part(root)}</> : root;
}
`;

/** Callers: the element as it is, and wrapped by the render prop. */
const WRAPPED = `import { Shell } from './Shell';

export default function Entry() {
  return (
    <main>
      <Shell label="Plain" />
      <Shell label="Framed" part={(root) => <section className="frame">{root}</section>} />
    </main>
  );
}
`;

/** A primitive with a box slot that listens to keydown (as a Morph's question does), and a caller that gives the box the element. */
const PARTS = `import { definePrimitive } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';
import { Shell } from './Shell';

const boxed = definePrimitive({
  name: 'probe-boxed',
  options: { open: 'boolean' },
  state: (o: { open?: boolean }) => ({ open: o.open ?? false }),
  api: () => ({ ping: () => {} }),
  slots: (slot) => ({ box: slot({ on: { keydown: () => {} } }) }),
  agent: { actions: ['ping'] },
});

const BoxParts = createParts(boxed, { box: 'div' });

export default function Entry() {
  return (
    <BoxParts.Root open={false}>
      <Shell label="Boxed" part={(root) => <BoxParts.Box render={root} />} />
    </BoxParts.Root>
  );
}
`;

function project(files: Record<string, string>): { file: (name: string) => string; remove: () => void } {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.element-values-'));
  writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "esnext", "moduleResolution": "bundler", "target": "es2022", "skipLibCheck": true } }\n');
  for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code);
  return { file: (name) => join(dir, name), remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

async function convert(files: Record<string, string>): Promise<Map<WebTarget, TargetResult>> {
  const p = project(files);
  try {
    const out = await compile(p.file('Entry.tsx'), { targets: TARGETS });
    return new Map(out.targets.map((t) => [t.target as WebTarget, t]));
  } finally {
    p.remove();
  }
}

const problems = (r: TargetResult | undefined): Diagnostic[] => (r?.diagnostics ?? []).filter((d) => d.severity !== 'info' || d.code === 'type-error');

function file(r: TargetResult | undefined, name: string): string {
  const f = r?.files.find((x) => x.path.endsWith(name));
  assert.ok(f, `${name} emitted: ${r?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function assertClean(results: Map<WebTarget, TargetResult>): void {
  for (const target of TARGETS) {
    const r = results.get(target);
    assert.deepEqual(problems(r).map((d) => `${d.code}: ${d.message}`), [], `${target}: nothing reported`);
    assert.equal(r?.status, 'clean', `${target}: clean`);
    assert.ok(r?.validated, `${target}: passes its compiler and the strict type check`);
    assertAllCompile(target, r?.files ?? []);
  }
}

test('an element held in a variable, rendered as it is or wrapped by an optional render prop, converts on every web target', async () => {
  const results = await convert({ 'Shell.tsx': SHELL, 'Entry.tsx': WRAPPED });
  assertClean(results);

  const vue = file(results.get('vue'), 'Shell.vue');
  // the element is the helper's #root slot, spreading what a caller binds on it; the slot is called with it as a component
  assert.match(vue, /<MarkupArgs :render="\$slots\.part"\s*>\s*<template #root="rootAttrs">\s*<div\s+v-bind="rootAttrs"/);
  assert.match(vue, /<div v-else\b/, 'without part, the element is rendered in place');
  assert.match(file(results.get('vue'), 'markup-args.ts'), /export default defineComponent\(/);
  assert.match(file(results.get('vue'), 'Entry.vue'), /<template #part="\{ root \}">\s*<section class="frame">\s*<component :is="root"/);

  const svelte = file(results.get('svelte'), 'Shell.svelte');
  // a snippet of the element (taking the attributes it spreads first), passed to the render prop
  assert.match(svelte, /\{#snippet root\(rootAttrs: Record<string, any> = \{\}\)\}<div\s+\{\.\.\.rootAttrs\}/);
  assert.match(svelte, /\{@render part\?\.\(root\)\}/);

  const ng = file(results.get('angular'), 'shell.ts');
  // an ng-template of the component, given as a markup value that [morphNode] renders
  assert.match(ng, /<ng-template #root>\s*<div/);
  assert.match(ng, /\*ngTemplateOutlet="part\(\); context: \{ root: \{ template: root, context: \{\} \} \}"/);
  assert.match(file(results.get('angular'), 'entry.ts'), /<section class="frame"><ng-container \[morphNode\]="root" \/><\/section>/);
});

test('an element handed through a render prop to a UI SDK part\'s render: the part binds that element on every web target', async () => {
  const results = await convert({ 'Shell.tsx': SHELL, 'Entry.tsx': PARTS });
  assertClean(results);
  // Vue: the part's render slot renders the element's component with the part's props (its vnode hooks bind the element)
  assert.match(file(results.get('vue'), 'Entry.vue'), /<BoxParts\.Box>\s*<template #render="\{ props: boxProps \}"\s*>\s*<component\s+:is="root"\s+v-if="typeof root === 'function'"\s+v-bind="boxProps"/);
  // Svelte: the part's render snippet renders the element's snippet with the part's props (React typed the value as an
  // element, a snippet taking none: it is given them as the snippet the component passed takes them)
  assert.match(file(results.get('svelte'), 'Entry.svelte'), /<BoxParts\.Box\s*>\{#snippet render\(\{ props: boxProps \}[^)]*\)\}\{#if typeof root === 'function'\}\{@render \(root as Snippet<\[Record<string, any>\]>\)\(boxProps\)\}\{\/if\}\{\/snippet\}<\/BoxParts\.Box>/);
  // Angular: the element's view is shown by [morphNode], and the part's own directive binds the element it renders
  const ng = file(results.get('angular'), 'entry.ts');
  assert.match(ng, /<ng-container boxPartsBoxOf \[morphNode\]="root"><\/ng-container>/);
  assert.match(ng, /class BoxPartsBoxOf \{\s*readonly part = markupPart\(\(\) => usePart\(inject\(BoxPartsRoot\)\.handle, 'box', \(\) => \(\{\s*\}\)\)\);\s*\}/);
  assert.doesNotMatch(ng, /\[attr\.render\]/, 'render is never written as an attribute');
});

test('render given a value that is not an element a render prop hands over is refused, located, not written as an attribute', async () => {
  const results = await convert({
    'Shell.tsx': SHELL,
    'Entry.tsx': PARTS.replace('<Shell label="Boxed" part={(root) => <BoxParts.Box render={root} />} />', '<BoxParts.Box render={pick} />').replace('export default function Entry() {', 'export default function Entry({ pick }: { pick?: string }) {'),
  });
  for (const target of TARGETS) {
    const r = results.get(target);
    const errors = (r?.diagnostics ?? []).filter((d) => d.code === 'ui-sdk' && d.severity === 'error');
    assert.ok(errors.some((d) => /render is a value/.test(d.message) && d.line !== undefined), `${target}: ${JSON.stringify(errors.map((d) => d.message))}`);
    assert.notEqual(r?.status, 'clean', target);
  }
});
