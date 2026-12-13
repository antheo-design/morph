/**
 * A component of the file whose whole markup calls a function it is given with its children (`function AsPart({ part,
 * children }) { return <>{part(children)}</>; }`), used by a component to hand its own panel to a render prop it was
 * given (`<AsPart part={asPart}><div ref={panelRef}>…</div></AsPart>`), whose caller wraps the panel or gives it to a UI
 * SDK part (`asPart={(panel) => <ListParts.Content render={panel} />}`). Until 0.3.7 the render prop was refused on Vue
 * and Svelte (`slot-prop`: the receiving component passes it on instead of rendering it) and the children read as a
 * value on Angular (`angular-children-value`). The element is written as that call where it is, so it is 0.3.7's
 * element handed to a render prop; the component that only calls is no component of the output.
 *
 * The cases live in a folder inside the package, so `@ui-sdk/core` and `@ui-sdk/react` resolve.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT, assertAllCompile } from '../helpers.js';

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

const ENTRY = `import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { definePrimitive } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';

const listed = definePrimitive({
  name: 'probe-listed',
  options: { open: 'boolean' },
  state: (o: { open?: boolean }) => ({ open: o.open ?? false }),
  api: () => ({ ping: () => {} }),
  slots: (slot) => ({ content: slot({ on: { keydown: () => {} } }) }),
  agent: { actions: ['ping'] },
});

const ListParts = createParts(listed, { content: 'div' });

/** Hands the panel, as it is, to the function it is given. */
function AsPart({ part, children }: { part: (panel: ReactElement) => ReactNode; children: ReactElement }) {
  return <>{part(children)}</>;
}

function Panel({ open, asPart, children }: { open: boolean; asPart: (panel: ReactElement) => ReactNode; children?: ReactNode }) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [hits, setHits] = useState(0);
  return (
    <AsPart part={asPart}>
      <div ref={panelRef} role="listbox" data-state={open ? 'open' : 'closed'} className="panel" onClick={() => setHits(hits + 1)}>
        <span className="hits">{hits}</span>
        {children}
      </div>
    </AsPart>
  );
}

export default function Entry() {
  const [open, setOpen] = useState(true);
  return (
    <ListParts.Root open={open}>
      <button type="button" onClick={() => setOpen(!open)}>Toggle</button>
      <Panel open={open} asPart={(panel) => <ListParts.Content render={panel} />}>
        <p>Row</p>
      </Panel>
      <Panel open={open} asPart={(panel) => <section className="frame">{panel}</section>}>
        <p>Framed</p>
      </Panel>
    </ListParts.Root>
  );
}
`;

async function convert(code: string): Promise<Map<WebTarget, TargetResult>> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.applied-render-prop-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "esnext", "moduleResolution": "bundler", "target": "es2022", "skipLibCheck": true } }\n');
    writeFileSync(join(dir, 'Entry.tsx'), code);
    const out = await compile(join(dir, 'Entry.tsx'), { targets: TARGETS });
    return new Map(out.targets.map((t) => [t.target as WebTarget, t]));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const file = (r: TargetResult | undefined, re: RegExp): string => r?.files.find((f) => re.test(f.path))?.contents ?? '';

test('an element handed to a render prop through a component that only calls it converts on every web target, binding a UI SDK part', async () => {
  const results = await convert(ENTRY);
  for (const target of TARGETS) {
    const r = results.get(target);
    const loud = (r?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
    assert.deepEqual(loud, [], `${target}: nothing reported`);
    assert.equal(r?.status, 'clean', target);
    assert.ok(r?.validated, `${target}: passes its compiler and the strict type check`);
    assertAllCompile(target, r?.files ?? []);
    // the component that only calls is written as its call: no file, class or snippet of its own
    assert.ok(!r?.files.some((f) => /AsPart|as-part/.test(f.path)), `${target}: ${r?.files.map((f) => f.path).join(', ')}`);
    assert.doesNotMatch(r?.files.map((f) => f.contents).join('\n') ?? '', /\bAsPart\b/, target);
  }
  // Vue: the panel is the markup-args helper's slot, called with the render prop's slot
  assert.match(file(results.get('vue'), /EntryPanel\.vue$/), /<MarkupArgs :render="\$slots\.asPart"\s*><template #panel="panelAttrs">\s*<div[^>]*v-bind="panelAttrs"/);
  assert.match(file(results.get('vue'), /Entry\.vue$/), /<template #asPart="\{ panel \}">\s*<ListParts\.Content>\s*<template #render="\{ props: contentProps \}"\s*><component :is="panel"/);
  // Svelte: a snippet of the panel, handed to the render prop
  assert.match(file(results.get('svelte'), /EntryPanel\.svelte$/), /\{#snippet markup\(markupAttrs: Record<string, any> = \{\}\)\}<div\s+\{\.\.\.markupAttrs\}/);
  assert.match(file(results.get('svelte'), /EntryPanel\.svelte$/), /\{@render asPart\?\.\(markup\)\}/);
  // Angular: the panel is an ng-template given as a markup value; the part binds the element that view renders
  const ng = file(results.get('angular'), /entry\.ts$/);
  assert.match(ng, /<ng-template #markup>/);
  assert.match(ng, /<ng-container listPartsContentOf \[morphNode\]="panel"><\/ng-container>/);
  assert.doesNotMatch(ng, /angular-children-value|<ng-content select/);
});

test('a component that only calls the function it is given, also rendered with a spread, stays a component: the elements it can be written as are, the rest as before', async () => {
  const code = ENTRY.replace('<Panel open={open} asPart={(panel) => <section className="frame">{panel}</section>}>', '<Panel open={open} asPart={(panel) => <section className="frame">{panel}</section>}>\n        <AsPart {...{ part: (x: ReactElement) => <b>{x}</b> }}><i>spread</i></AsPart>');
  const results = await convert(code);
  // the spread element keeps the component, whose own call of its children is what it was before (refused on Angular)
  const ng = results.get('angular');
  assert.ok(ng?.diagnostics.some((d) => d.code === 'angular-children-value'), JSON.stringify(ng?.diagnostics.map((d) => d.code)));
  // the panel's element is still written as the call
  assert.match(file(results.get('vue'), /EntryPanel\.vue$/), /<MarkupArgs :render="\$slots\.asPart"/);
});

test('a function written at the element of a component that only calls it takes the element as its parameter', async () => {
  const code = ENTRY.replace(
    '<button type="button" onClick={() => setOpen(!open)}>Toggle</button>',
    '<button type="button" onClick={() => setOpen(!open)}>Toggle</button>\n      <AsPart part={(el) => <aside className="wrap">{el}</aside>}><em className="inner">{open ? "on" : "off"}</em></AsPart>',
  );
  const results = await convert(code);
  for (const target of TARGETS) {
    const r = results.get(target);
    assert.equal(r?.status, 'clean', `${target}: ${JSON.stringify(r?.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message))}`);
    assertAllCompile(target, r?.files ?? []);
  }
  // the parameter took the element: written in place, inside the function's own markup
  assert.match(file(results.get('vue'), /Entry\.vue$/), /<aside class="wrap"\s*>\s*<em class="inner"/);
  assert.match(file(results.get('svelte'), /Entry\.svelte$/), /<aside class="wrap"\s*>\s*<em class="inner"/);
  assert.match(file(results.get('angular'), /entry\.ts$/), /<aside class="wrap"\s*>\s*<em class="inner"/);
});
