/**
 * Angular templates: values narrowed by a test read once as `@let`, expressions the template parser refuses moved into
 * the class, literal types kept, callbacks with several arguments, spreads, `<style>` elements and empty handlers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function angular(source: string): Promise<{ ng: TargetResult; src: string }> {
  const p = tempProject({ 'Entry.tsx': source });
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

test('Angular template: a value tested and then read through is one @let, which the strict check narrows', async () => {
  const { ng, src } = await angular(`
type Lead = { name: string; parts?: { label: string }[] };
export default function Card({ lead, accent }: { lead: Lead; accent?: string | string[] }) {
  return (
    <div>
      {lead.parts && lead.parts.length > 0 && <ul>{lead.parts.map((p) => <li key={p.label}>{p.label}</li>)}</ul>}
      <b style={{ color: typeof accent === 'string' || !accent ? accent : accent[0] }}>{lead.name}</b>
    </div>
  );
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.match(src, /@let leadValue = lead\(\);/);
  assert.match(src, /@let accentValue = accent\(\);/);
  assert.match(src, /@if \(leadValue\.parts && leadValue\.parts\.length > 0\)/);
});

test('Angular template: a plain value read twice is not snapshotted', async () => {
  const { ng, src } = await angular(`
export default function Count({ count }: { count: number }) {
  return <p>{count > 0 ? <b>{count}</b> : 'none'}</p>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.doesNotMatch(src, /@let/);
  assert.match(src, /\{\{ count\(\) \}\}/);
});

test('Angular template: an expression the parser refuses moves into the class (computed, or a method taking the row)', async () => {
  const { ng, src } = await angular(`
import { useState } from 'react';
export default function Feed({ items }: { items: { at: string; side: 'left' | 'right' }[] }) {
  const [now] = useState(() => Date.now());
  return (
    <ul>
      {items.map((item) => (
        <li key={item.at} style={{ [item.side]: 8 }}>{Math.round((now - +new Date(item.at)) / 1000)}</li>
      ))}
      <li>{items.map((i) => i.at).join(', ') || new Date(now).toISOString()}</li>
    </ul>
  );
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-template-expr'), loud(ng).join(' | '));
  // reads the row: a method that takes it, typed as React typed it
  assert.match(src, /protected \w+\(item: \{ at: string; side: 'left' \| 'right' \}\)/);
  // reads signals only: a computed
  assert.match(src, /protected readonly text2 = computed\(/);
});

test('Angular template: a literal typed by an assertion stays a typed class field', async () => {
  const { ng, src } = await angular(`
import { useState } from 'react';
export default function Sort() {
  const [sort, setSort] = useState<'best' | 'newest'>('best');
  return <div>{(['best', 'newest'] as const).map((o) => <button key={o} type="button" aria-pressed={sort === o} onClick={() => setSort(o)}>{o}</button>)}</div>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /protected readonly oOptions = \['best', 'newest'\] as const;/);
  assert.match(src, /@for \(o of oOptions; track o\)/);
});

test('Angular template: a callback called with several arguments stays a function input, so every argument arrives', async () => {
  const { ng, src } = await angular(`
export default function Picker({ onPick }: { onPick?: (value: string, index: number) => void }) {
  return <button type="button" onClick={() => onPick?.('a', 0)}>Pick</button>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-output-args'), loud(ng).join(' | '));
  assert.match(src, /readonly onPick = input<\(value: string, index: number\) => void>\(\)/);
  assert.match(src, /onPick\(\)\?\.\('a', 0\)/);
});

test('Angular template: a spread object on an element goes through the spreadProps directive', async () => {
  const { ng, src } = await angular(`
export default function Link({ href, label }: { href: string; label: string }) {
  const extra = href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {};
  return <a href={href} {...extra}>{label}</a>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.match(src, /<a \[attr\.href\]="href\(\)" \[spreadProps\]="extra\(\)">/);
  const directive = ng.files.find((f) => f.path === 'spread-props.directive.ts')?.contents ?? '';
  assert.match(src, /import \{ SpreadProps \} from '\.\/spread-props\.directive';/);
  assert.match(directive, /@Directive\(\{\s*selector: '\[spreadProps\]'/);
  assert.match(directive, /function applyProps\(element: HTMLElement \| SVGElement, props: object, first: boolean\): \(\) => void/);
  assert.match(directive, /afterRenderEffect\(\(onCleanup\) => \{/);
});

test('Angular template: rest props on an input carry its common attributes as inputs, and any other in restProps', async () => {
  const { ng, src } = await angular(`
import type { InputHTMLAttributes } from 'react';
interface FieldProps extends InputHTMLAttributes<HTMLInputElement> { label: string }
export default function Field({ label, className, ...props }: FieldProps) {
  return <label className={className}>{label}<input {...props} /></label>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /readonly placeholder = input<string>\(\)/);
  assert.match(src, /readonly defaultValue = input<string \| number>\(\)/);
  assert.match(src, /<input \[spreadProps\]="props\(\)">/);
  // aria-*, data-* and listeners a parent writes: one input the spread sets on the element too, so nothing is lost
  assert.match(src, /public readonly restProps = input<Record<string, unknown>>\(\{\}\);/);
  assert.match(src, /\.\.\.this\.restProps\(\),/);
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-rest'), loud(ng).join(' | '));
});

test('Angular template: a <style> element becomes the component styles, or a head style kept up to date', async () => {
  const fixed = await angular(`
export default function Pulse() {
  return <div className="pulse"><style>{\`.pulse { animation: pulse 1s infinite; }\`}</style></div>;
}
`);
  assert.ok(fixed.ng.validated, loud(fixed.ng).join(' | '));
  assert.deepEqual(loud(fixed.ng), []);
  assert.match(fixed.src, /styles: \[\s*`\s*\.pulse \{\s*animation: pulse 1s infinite;\s*\}/);
  assert.match(fixed.src, /encapsulation: ViewEncapsulation\.None/);
  assert.doesNotMatch(fixed.src, /<style/);
  const live = await angular(`
export default function Flicker({ level }: { level: number }) {
  return <div className="flicker"><style>{\`.flicker { opacity: \${level}; }\`}</style></div>;
}
`);
  assert.ok(live.ng.validated, loud(live.ng).join(' | '));
  assert.deepEqual(loud(live.ng), []);
  assert.match(live.src, /const style = document\.createElement\('style'\);/);
  assert.match(live.src, /style\.textContent = this\.styleSheet\(\);/);
  assert.match(live.src, /onDestroy\(\(\) => style\.remove\(\)\)/);
});

test('Angular template: an empty handler listens for nothing; children in two places is reported', async () => {
  const { ng, src } = await angular(`
import type { ReactNode } from 'react';
export default function Pinned({ v, children }: { v: string; children?: ReactNode }) {
  return <div><input value={v} onChange={() => {}} /><header>{children}</header><footer>{children}</footer></div>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.doesNotMatch(src, /\(input\)=""|\(change\)=""/);
  assert.ok(ng.diagnostics.some((d) => d.code === 'angular-children-twice'), loud(ng).join(' | '));
  // in two branches of one condition only one place shows at a time: nothing to report
  const branches = await angular(`
import type { ReactNode } from 'react';
export default function Wrap({ open, children }: { open: boolean; children?: ReactNode }) {
  return open ? <section>{children}</section> : <aside>{children}</aside>;
}
`);
  assert.ok(branches.ng.validated, loud(branches.ng).join(' | '));
  assert.ok(!branches.ng.diagnostics.some((d) => d.code === 'angular-children-twice'), loud(branches.ng).join(' | '));
});
