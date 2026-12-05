/**
 * Markup a component builds in its script code on Angular (a value lowering kept: a loop that pushes elements, a
 * derived value that holds one), written through the file's template bank: the value stays script code computed as
 * React computes it, each element in it is a bank value carrying the names it reads, and `{value}` prints through
 * `[morphNode]`; a handler in the markup calls the component through the context. A value whose markup has a ref, or
 * that the template reads anywhere but as a rendered child or a test, keeps lowering's error. Each converted output is checked by the real Angular compiler.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<TargetResult> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return ng;
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
const main = (ng: TargetResult): string => ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';

async function assertCompiles(ng: TargetResult): Promise<void> {
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
}

const MARKED = `
import { type ReactNode } from 'react';
function marks(title: string, query: string): [number, number][] {
  const out: [number, number][] = [];
  const at = title.toLowerCase().indexOf(query.toLowerCase());
  if (query && at >= 0) out.push([at, at + query.length]);
  return out;
}
function Marked({ text, query }: { text: string; query: string }) {
  const ranges = marks(text, query);
  if (!ranges.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a < at) continue;
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark key={a}>{text.slice(a, b)}</mark>);
    at = b;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}
export default function Entry({ query }: { query: string }) {
  return <p><Marked text="Pay by card" query={query} /></p>;
}
`;

test('Angular: a loop that pushes elements is a computed member whose elements are bank values, rendered through morphNode', async () => {
  const ng = await angular({ 'Entry.tsx': MARKED });
  assert.deepEqual(loud(ng), []);
  assert.equal(ng.status, 'clean');
  const code = main(ng);
  // the element is a banked template reading its context; React's key is the value's key
  assert.match(code, /<ng-template #Marked_outAndAt_1 let-a="a" let-text="text" let-b="b">\s*<mark>\{\{ text\.slice\(a, b\) \}\}<\/mark>/);
  assert.match(code, /markup\(\s*EntryMarkup,\s*'Marked_outAndAt_1',\s*\{\s*a: a,\s*text: text,\s*b: b,?\s*\},\s*a,?\s*\)/);
  // the value is computed again when the inputs change, typed as the runtime's node
  assert.match(code, /protected readonly outAndAt = computed\(\(\) => \{\s*const text = this\.text\(\);\s*const out: MarkupNode\[\] = \[\];/);
  assert.match(code, /<ng-container \[morphNode\]="out\(\)" \/>/);
  // the loop's cursor, which nothing reads, is no member
  assert.doesNotMatch(code, /readonly at = /);
  assert.doesNotMatch(code, /ReactNode/);
  await assertCompiles(ng);
});

test('Angular: banked markup built in script calls the component back through its context (a handler, its state, an output)', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useState, type ReactNode } from 'react';
export default function Entry({ items, onPick }: { items: string[]; onPick?: (item: string) => void }) {
  const [picked, setPicked] = useState('');
  const choose = (item: string) => {
    setPicked(item);
    onPick?.(item);
  };
  const out: ReactNode[] = [];
  let n = 0;
  for (const item of items) {
    if (item.length < 2) continue;
    n += 1;
    out.push(<button key={item} type="button" data-n={n} className={picked === item ? 'on' : undefined} onClick={() => choose(item)}>{item}</button>);
  }
  return <div>{out}<span>{picked}</span></div>;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  assert.equal(ng.status, 'clean');
  const code = main(ng);
  assert.match(code, /\(click\)="choose\(item\)"/);
  assert.match(code, /picked: this\.picked\(\),\s*choose: this\.choose,/);
  assert.match(code, /<ng-container \[morphNode\]="out\(\)" \/>/);
  await assertCompiles(ng);
});

test('Angular: markup built in script with a ref in it keeps its error', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useRef, type ReactNode } from 'react';
export default function Entry({ items }: { items: string[] }) {
  const seen = useRef(new Map<string, HTMLElement>());
  const out: ReactNode[] = [];
  let n = 0;
  for (const item of items) {
    if (item.length < 2) continue;
    n += 1;
    out.push(<b key={item} data-n={n} ref={(el) => { if (el) seen.current.set(item, el); }}>{item}</b>);
  }
  return <div>{out}</div>;
}
`,
  });
  assert.ok(loud(ng).some((d) => d.startsWith('jsx-in-script')), loud(ng).join('; '));
  assert.doesNotMatch(main(ng), /morphNode/);
});

test('Angular: a value built in script that the template passes to an attribute keeps its error', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { type ReactNode } from 'react';
function Box({ head }: { head: ReactNode }) {
  return <section>{head}</section>;
}
export default function Entry({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const word of text.split(' ')) {
    if (word.length < 3) continue;
    out.push(<b key={at}>{word}</b>);
    at += 1;
  }
  return <div><Box head={out} />{out}</div>;
}
`,
  });
  assert.ok(loud(ng).some((d) => d.startsWith('jsx-in-script')), loud(ng).join('; '));
});

test('Angular: an immediately called function rendered in a branch is a computed member guarded by the branch tests', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useState } from 'react';
const BANDS = { red: { label: 'Red' }, blue: { label: 'Blue' } } as const;
type Band = keyof typeof BANDS;
export default function Entry({ band }: { band: Band | 'all' }) {
  const [count, setCount] = useState(0);
  const bump = () => setCount(count + 1);
  return (
    <div>
      {band === 'all' ? (
        <p>all</p>
      ) : (
        (() => {
          const meta = BANDS[band];
          return (
            <p>
              <span>{meta.label}</span>
              <button type="button" onClick={bump}>{count}</button>
            </p>
          );
        })()
      )}
    </div>
  );
}
`,
  });
  assert.deepEqual(loud(ng), []);
  assert.equal(ng.status, 'clean');
  const code = main(ng);
  // the member re-tests the branch (React runs the function only there), which narrows `band` as React's code had it
  assert.match(code, /protected readonly view = computed\(\(\) => \{\s*const band = this\.band\(\);\s*if \(band === 'all'\) return null;\s*const meta = BANDS\[band\];\s*return markup\(EntryMarkup, 'Entry_view_1'/);
  assert.match(code, /\(click\)="bump\(\)"/);
  assert.match(code, /bump: this\.bump/);
  assert.match(code, /<ng-container \[morphNode\]="view\(\)" \/>/);
  await assertCompiles(ng);
});

test('Angular: a DOM handler in banked markup that sets state or calls a callback prop is carried whole, written in class code', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useState } from 'react';
export default function Entry({ on, onPick }: { on: boolean; onPick?: (n: number) => void }) {
  const [count, setCount] = useState(0);
  return <div>{on && (() => { const label = String(count); return <p><button type="button" onClick={() => setCount(count + 1)}>{label}</button><button type="button" onClick={() => onPick?.(count)}>pick</button></p>; })()}</div>;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const code = main(ng);
  assert.match(code, /\(click\)="onClick\(\$event\)"/);
  assert.match(code, /\(click\)="onClick2\(\$event\)"/);
  assert.match(code, /onClick: \(\) => this\.count\.set\(count \+ 1\)/);
  assert.match(code, /onClick2: \(\) => this\.pick\.emit\(count\)/);
  await assertCompiles(ng);
});

test('Angular: banked markup whose handler takes the event and sets state keeps its error', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useState } from 'react';
export default function Entry({ on }: { on: boolean }) {
  const [text, setText] = useState('');
  return <div>{on && (() => { const label = text.toUpperCase(); return <input value={label} onChange={(e) => setText(e.target.value)} />; })()}</div>;
}
`,
  });
  assert.ok(loud(ng).some((d) => d.startsWith('jsx-in-expression')), loud(ng).join('; '));
  assert.doesNotMatch(main(ng), /morphNode/);
});

test('Angular: a render helper of the component called per row is a class function returning bank values', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useState, type ReactNode } from 'react';
type Row = { name: string; paid: boolean };
export default function Entry({ rows }: { rows: Row[] }) {
  const [busy, setBusy] = useState('');
  const pay = (r: Row) => setBusy(r.name);
  const cell = (r: Row): ReactNode => {
    let note: ReactNode = null;
    if (busy === r.name) note = <i>paying</i>;
    if (r.paid) return <b>{r.name}</b>;
    return (
      <span>
        <button type="button" onClick={() => pay(r)}>{r.name}</button>
        {note}
      </span>
    );
  };
  return <ul>{rows.map((r) => <li key={r.name}>{cell(r)}</li>)}</ul>;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  assert.equal(ng.status, 'clean');
  const code = main(ng);
  assert.match(code, /protected readonly cell = \(r: Row\): MarkupNode => \{/);
  assert.match(code, /<li><ng-container \[morphNode\]="cell\(r\)" \/><\/li>/);
  // the local holding an element renders through the directive inside the banked markup
  assert.match(code, /<ng-container \[morphNode\]="note"\s*\/>/);
  assert.match(code, /if \(this\.busy\(\) === r\.name\) note = markup\(EntryMarkup, 'Entry_cell_1', \{\}\);/);
  await assertCompiles(ng);
});

test('Angular: a render helper passed to .map as the rows of a list is a class function, the list rendered through morphNode', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useState } from 'react';
export default function Entry({ items }: { items: string[] }) {
  const [picked, setPicked] = useState('');
  const choose = (item: string) => setPicked(item);
  const row = (item: string) => (
    <li key={item} data-on={picked === item || undefined}>
      <button type="button" onClick={() => choose(item)}>{item}</button>
    </li>
  );
  return <ul>{items.map(row)}</ul>;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const code = main(ng);
  assert.match(code, /<ul>\s*<ng-container \[morphNode\]="items\(\)\.map\(row\)" \/>\s*<\/ul>/);
  assert.match(code, /protected readonly row = \(item: string\) =>/);
  await assertCompiles(ng);
});

test('Angular: a callback prop the banked markup tests for presence is a function input, carried as a value', async () => {
  const ng = await angular({
    'Entry.tsx': `
type Row = { name: string };
export default function Entry({ rows, onOpen }: { rows: Row[]; onOpen?: (r: Row) => void }) {
  const cell = (r: Row) => (
    <li key={r.name}>
      {onOpen ? (
        <button type="button" onClick={() => onOpen(r)}>{r.name}</button>
      ) : (
        <b>{r.name}</b>
      )}
    </li>
  );
  return <ul>{rows.map(cell)}</ul>;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const code = main(ng);
  // tested, so an input holding the function (not an output): the banked markup tests and calls the value it carries
  assert.match(code, /public readonly onOpen = input/);
  assert.doesNotMatch(code, /output</);
  assert.match(code, /onOpen: this\.onOpen\(\)/);
  await assertCompiles(ng);
});
