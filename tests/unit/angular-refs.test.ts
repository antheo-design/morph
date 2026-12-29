/**
 * Angular refs: element refs other than the component's own `useRef` on one element (callback refs, refs in loops, refs
 * handed over by a hook or a parent), refs whose first value reads props, and a template that reads an element query.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function angular(source: string, files: Record<string, string> = {}): Promise<{ ng: TargetResult; src: string }> {
  const p = tempProject({ 'Entry.tsx': source, ...files });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return { ng, src: ng.files.find((f) => f.path === 'entry.ts')?.contents ?? '' };
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

test('Angular refs: a callback ref in a loop becomes a bindRef directive fed by a method that builds the row callback', async () => {
  const { ng, src } = await angular(`
import { useRef } from 'react';
export default function Tabs({ tabs }: { tabs: string[] }) {
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div role="tablist">
      {tabs.map((tab, k) => (
        <button key={tab} type="button" ref={(el) => { items.current[k] = el; }} onClick={() => items.current[k]?.focus()}>{tab}</button>
      ))}
    </div>
  );
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.match(src, /\[bindRef\]="itemsRef\(k\)"/);
  assert.match(src, /protected itemsRef\(k: number\) \{\s*return \(el: HTMLButtonElement \| null\) => \{\s*this\.items\[k\] = el;/);
  // the directive is a file of its own, which the component imports
  const directive = ng.files.find((f) => f.path === 'bind-ref.directive.ts')?.contents ?? '';
  assert.match(directive, /@Directive\(\{\s*selector: '\[bindRef\]'/);
  assert.match(src, /import \{ BindRef \} from '\.\/bind-ref\.directive';/);
  assert.match(src, /imports: \[BindRef\]/);
  assert.doesNotMatch(src, /class BindRef/);
  // null when the element leaves, the callback's cleanup when it returns one
  assert.match(directive, /return \(\) => \(typeof cleanup === 'function' \? cleanup\(\) : target\(null\)\);/);
});

test('Angular refs: a ref callback from a function and a ref box from a prop both go through bindRef', async () => {
  const { ng, src } = await angular(`
import { useCallback, type RefObject } from 'react';
export default function Field({ inputRef, onMount }: { inputRef?: RefObject<HTMLInputElement | null>; onMount?: (el: HTMLElement) => void }) {
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (el) onMount?.(el);
  }, [onMount]);
  return <div ref={measure}><input ref={inputRef} /></div>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  // (an output never is another one, so nothing asks for the callback again)
  assert.match(src, /<div \[bindRef\]="measure">/);
  assert.match(src, /<input \[bindRef\]="inputRef\(\)">/);
  assert.doesNotMatch(src, /angular-ref/);
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-ref'), loud(ng).join(' | '));
});

test('Angular refs: a ref whose first value reads props is set in ngOnInit, once the inputs are there', async () => {
  const { ng, src } = await angular(`
import { useEffect, useRef } from 'react';
export default function Ticker({ speed, colors }: { speed: number; colors: string[] }) {
  const latest = useRef({ speed, colors });
  useEffect(() => {
    latest.current = { speed, colors };
  }, [speed, colors]);
  return <div className="ticker">{colors.length}</div>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /export class Ticker implements OnInit/);
  assert.match(src, /private latest!: \{/);
  assert.match(src, /ngOnInit\(\): void \{\n    this\.latest = \{\n      speed: this\.speed\(\),\n      colors: this\.colors\(\),\n    \};/);
});

test('Angular refs: a template that reads an element query names its template variable apart from the member', async () => {
  const { ng, src } = await angular(`
import { useRef, useState } from 'react';
export default function Search() {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div>
      <button type="button" onClick={() => (open ? inputRef.current?.focus() : setOpen(true))}>Search</button>
      <input ref={inputRef} />
    </div>
  );
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /<input #inputRefEl>/);
  assert.match(src, /protected readonly inputRef = viewChild<ElementRef<HTMLInputElement>>\('inputRefEl'\)/);
  assert.match(src, /inputRef\(\)\?\.nativeElement\?\.focus\(\)/);
});

test('Angular refs: ref.current kept or compared reads null, as in React, where a query reads undefined', async () => {
  const { ng, src } = await angular(`
import { useEffect, useRef } from 'react';
export default function Box({ onEl }: { onEl: (el: HTMLDivElement | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onEl(ref.current);
    ref.current?.focus();
  }, []);
  return <div ref={ref} tabIndex={-1} />;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /\.emit\(ref \?\? null\)/);
  // a mount effect with no cleanup needs no DestroyRef
  assert.doesNotMatch(src, /DestroyRef/);
  assert.match(src, /\.focus\(\)/);
});
