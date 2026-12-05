/**
 * Markup a file's data holds (`const OPTIONS = [{ icon: <svg/> }]`) passed to a component that renders it, on Angular:
 * the file gets a template bank and the receiver renders the member through the bank's directive, each checked by the
 * real Angular compiler; a receiver that does not render it as markup keeps the file refused, located.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Demo.tsx'): Promise<{ ng: TargetResult; src: (re: RegExp) => string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return { ng, src: (re) => ng.files.find((f) => re.test(f.path))?.contents ?? '' };
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}${d.line ? `@${d.line}` : ''}: ${d.message}`);

async function assertCompiles(ng: TargetResult): Promise<void> {
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
}

const OPTIONS = `import type { ReactNode } from 'react';
export interface Option { label: string; icon: ReactNode }
export function Options({ options }: { options: Option[] }) {
  return <ul>{options.map((o) => <li key={o.label}>{o.icon}<span>{o.label}</span></li>)}</ul>;
}
`;

test('Angular bank: module data holding markup, rendered by a component of another file', async () => {
  const { ng, src } = await angular({
    'Options.tsx': OPTIONS,
    'Demo.tsx': `import { Options } from './Options';
const OPTIONS = [{ label: 'Bolt', icon: <svg viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" /></svg> }, { label: 'Plain', icon: 'P' }];
export default function Demo() {
  return <Options options={OPTIONS} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const demo = src(/demo\.ts$/);
  const options = src(/options\.ts$/);
  // the caller: a bank declared first, then the value, then the data that names it
  assert.match(demo, /class DemoMarkup implements MarkupBank \{/);
  assert.match(demo, /<ng-template #optionsIcon>\s*<svg viewBox="0 0 8 8">/);
  assert.ok(demo.indexOf('class DemoMarkup') < demo.indexOf("const optionsIcon = markup(DemoMarkup, 'optionsIcon', {});"));
  assert.ok(demo.indexOf('const optionsIcon') < demo.indexOf('const OPTIONS'));
  assert.doesNotMatch(demo, /selector: 'ui-demo-markup'|const optionsIcon = null/);
  // the receiver: the member React types as ReactNode renders through the directive, the rest as before
  assert.match(options, /icon: MarkupNode;/);
  assert.match(options, /<ng-container \[morphNode\]="o\.icon" \/><span>\{\{ o\.label \}\}<\/span>/);
  // the runtime, once
  assert.equal(ng.files.filter((f) => f.path === 'markup-node.directive.ts').length, 1);
  await assertCompiles(ng);
});

test('Angular bank: data passed under a choice, beside a handler that reads plain data out of it', async () => {
  const { ng, src } = await angular({
    'Options.tsx': `import type { ReactNode } from 'react';
export interface Option { id: string; label: string; icon: ReactNode }
export function Options({ options, onPick }: { options: Option[]; onPick?: (id: string) => void }) {
  return <ul>{options.map((o) => <li key={o.id}><button type="button" onClick={() => onPick?.(o.id)}>{o.icon}{o.label}</button></li>)}</ul>;
}
`,
    'Demo.tsx': `import { useState } from 'react';
import { Options } from './Options';
const OPTIONS = [{ id: 'a', label: 'Bolt', icon: <svg viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" /></svg> }, { id: 'b', label: 'Plain', icon: 'P' }];
export default function Demo({ on = true }: { on?: boolean }) {
  const [note, setNote] = useState('');
  return (
    <div>
      <Options options={on ? OPTIONS : []} onPick={(id) => setNote(OPTIONS.find((o) => o.id === id)?.label ?? '')} />
      <p>{note}</p>
    </div>
  );
}
`,
  });
  assert.deepEqual(loud(ng), []);
  assert.match(src(/demo\.ts$/), /class DemoMarkup implements MarkupBank/);
  assert.match(src(/options\.ts$/), /<ng-container \[morphNode\]="o\.icon" \/>/);
  await assertCompiles(ng);
});

test('Angular bank: a receiver that renders an entry under another name and tests the markup for presence', async () => {
  const { ng, src } = await angular({
    'Tour.tsx': `import { useState, type ReactNode } from 'react';
export interface Step { id: string; title: string; art?: ReactNode }
export function Tour({ steps }: { steps: Step[] }) {
  const [index, setIndex] = useState(0);
  const current = steps[index];
  const hasArt = steps.some((s) => s.art);
  return (
    <section>
      {hasArt && <div className="band">{current.art && <div className="art">{current.art}</div>}</div>}
      <h2>{current.title}</h2>
      <button type="button" onClick={() => setIndex((i) => (i + 1) % steps.length)}>Next</button>
    </section>
  );
}
`,
    'Demo.tsx': `import { Tour } from './Tour';
const steps = (ink: boolean) => [{ id: 'a', title: 'One', art: ink ? <svg viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" /></svg> : undefined }, { id: 'b', title: 'Two' }];
export default function Demo({ ink = true, count = 2 }: { ink?: boolean; count?: number }) {
  return <Tour steps={steps(ink).slice(0, count)} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const tour = src(/tour\.ts$/);
  // the entry read through the derived value renders through the directive; the presence tests stay plain tests
  assert.match(tour, /<div class="art"><ng-container \[morphNode\]="[a-zA-Z]+\.art" \/><\/div>/);
  assert.match(tour, /hasArt = computed\(\(\) => this\.steps\(\)\.some\(\(s\) => s\.art\)\)/);
  assert.match(src(/demo\.ts$/), /class DemoMarkup implements MarkupBank/);
  await assertCompiles(ng);
});

test('Angular bank: a receiver that prints the member as text keeps the file refused, located where the data is passed', async () => {
  const { ng, src } = await angular({
    'Labels.tsx': `import type { ReactNode } from 'react';
export interface Item { label: string; icon: ReactNode }
export function Labels({ items }: { items: Item[] }) {
  return <ul>{items.map((o) => <li key={o.label} title={String(o.icon)}>{o.label}</li>)}</ul>;
}
`,
    'Demo.tsx': `import { Labels } from './Labels';
const ITEMS = [{ label: 'Bolt', icon: <b>!</b> }, { label: 'Plain', icon: 'P' }];
export default function Demo() {
  return <Labels items={ITEMS} />;
}
`,
  });
  const errors = loud(ng).filter((m) => m.startsWith('module-jsx'));
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? '', /^module-jsx@4: .*<Labels> does not render "items" as markup/);
  assert.match(src(/demo\.ts$/), /const itemsIcon = null;/);
  assert.equal(ng.files.some((f) => f.path === 'markup-node.directive.ts'), false);
  await assertCompiles(ng);
});

test('Angular bank: an SVG shape held as data, rendered inside the receiver\'s <svg>, keeps the SVG namespace', async () => {
  const { ng, src } = await angular({
    'Marks.tsx': `import type { ReactNode } from 'react';
export interface Mark { id: string; shape: ReactNode }
export function Marks({ marks }: { marks: Mark[] }) {
  return <svg viewBox="0 0 20 20">{marks.map((m) => <g key={m.id}>{m.shape}</g>)}</svg>;
}
`,
    'Demo.tsx': `import { Marks } from './Marks';
const MARKS = [{ id: 'a', shape: <circle cx="5" cy="5" r="4" /> }, { id: 'b', shape: null }];
export default function Demo() {
  return <Marks marks={MARKS} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const demo = src(/demo\.ts$/);
  assert.match(demo, /<ng-template #marksShape>\s*<svg:circle cx="5" cy="5" r="4"/);
  await assertCompiles(ng);
});

test('Angular bank: banked markup that renders a component of the same file names it as a forward reference', async () => {
  const { ng, src } = await angular({
    'Options.tsx': OPTIONS,
    'Demo.tsx': `import { Options } from './Options';
function Dot({ tone }: { tone: string }) {
  return <i className={tone}>•</i>;
}
const OPTIONS = [{ label: 'Bolt', icon: <Dot tone="hot" /> }, { label: 'Plain', icon: 'P' }];
export default function Demo() {
  return <Options options={OPTIONS} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const demo = src(/demo\.ts$/);
  assert.match(demo, /imports: \[forwardRef\(\(\) => Dot\)\]/);
  assert.match(demo, /<ui-dot tone="hot" \/>|<ui-dot \[tone\]="'hot'" \/>/);
  await assertCompiles(ng);
});
