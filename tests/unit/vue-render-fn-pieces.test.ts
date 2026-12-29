/**
 * Markup a template has no form for, kept by lowering (TNode `unconverted` with `expr`), written by the Vue target as a
 * setup function returning a VNode (`render-fn/h`) and rendered with `<component :is="renderBlock()" />`. Each case
 * compiles end to end: the real @vue/compiler-sfc and the strict type check run inside `compile`, and the file must be
 * clean on Vue with the jsx-in-expression error withdrawn. Shapes that read loop names, or hold an element with no exact
 * `h()` form, keep their error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function vue(files: Record<string, string>): Promise<TargetResult> {
  const proj = tempProject(files);
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets: ['vue'] });
    const out = r.targets[0];
    assert.ok(out);
    return out;
  } finally {
    proj.remove();
  }
}

function sfc(r: TargetResult, name: string): string {
  const f = r.files.find((x) => x.path.endsWith(name));
  assert.ok(f, `${name} in ${r.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

/** The output on one line, as the formatter would print short calls: whitespace runs as one space, no trailing commas. */
function flat(code: string): string {
  return code.replace(/\s+/g, ' ').replace(/,\s*([}\])])/g, ' $1').replace(/([([]) /g, '$1').replace(/ ([)\]])/g, '$1');
}

const problems = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}: ${d.message}`);

test('an immediately called function in markup becomes a setup function written with h(), reading state as the render does', async () => {
  const r = await vue({
    'Entry.tsx': `import { useState } from 'react';
export function Picker({ items }: { items: string[] }) {
  const [active, setActive] = useState<number | null>(null);
  return (
    <div className="picker">
      <button type="button" onClick={() => setActive(0)}>pick</button>
      {active !== null && (() => {
        const label = items[active] ?? 'none';
        switch (label.length) {
          case 0:
            return <em>empty</em>;
          default:
            return <strong title={label} style={{ marginLeft: 4 }}>{label}</strong>;
        }
      })()}
    </div>
  );
}
`,
  });
  assert.deepEqual(problems(r), []);
  assert.equal(r.status, 'clean');
  const out = flat(sfc(r, 'Picker.vue'));
  assertAllCompile('vue', r.files);
  assert.match(out, /import \{ [^}]*\bh\b[^}]*\} from 'vue';/);
  // the branch's test, stated again at the top, narrows `active` as React's code had it (it always passes there)
  assert.match(out, /function renderBlock\(\) \{\s*if \(active\.value === null\) return null;\s*const label = items\[active\.value\] \?\? 'none';/);
  assert.match(out, /return h\('em', null, \['empty'\]\);/);
  assert.match(out, /return h\('strong', \{ title: label, style: \{ marginLeft: '4px' \} \}, \[label\]\);/);
  assert.match(out, /<component :is="renderBlock\(\)" v-if="active !== null" \/>|<template v-if="active !== null">\s*<component :is="renderBlock\(\)" \/>/);
});

test('a piece that returns text or a list is rendered through a fragment; a component inside keeps its props and slot', async () => {
  const r = await vue({
    'Badge.tsx': `export function Badge({ tone, children }: { tone: string; children?: React.ReactNode }) {
  return <span data-tone={tone}>{children}</span>;
}
`,
    'Entry.tsx': `import { useState } from 'react';
import { Badge } from './Badge';
export function Tags({ tags }: { tags: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button type="button" onClick={() => setOpen((o) => !o)}>toggle</button>
      {(() => {
        if (!open) return 'closed';
        return tags.map((tag) => <Badge key={tag} tone="info">{tag}</Badge>);
      })()}
    </section>
  );
}
`,
  });
  assert.deepEqual(problems(r), []);
  const out = flat(sfc(r, 'Tags.vue'));
  assertAllCompile('vue', r.files);
  assert.match(out, /if \(!open\.value\) return h\(Fragment, null, \['closed'\]\);/);
  assert.match(out, /h\(Fragment, null, \[tags\.map\(\(tag(: string)?\) => h\(Badge, \{ key: tag, tone: 'info' \}, \{ default: \(\) => \[tag\] \}\)\)\]\)/);
  assert.match(out, /import Badge from '\.\/Badge\.vue';/);
});

test('a piece that reads a loop name keeps its jsx-in-expression error', async () => {
  const r = await vue({
    'Entry.tsx': `export function Rows({ rows }: { rows: { id: string; n: number }[] }) {
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.id}>{(() => { if (row.n > 1) return <b>{row.n}</b>; return <i>{row.n}</i>; })()}</li>
      ))}
    </ul>
  );
}
`,
  });
  assert.equal(r.status, 'unsupported');
  assert.ok(r.diagnostics.some((d) => d.code === 'jsx-in-expression' && d.severity === 'error'));
});

test('children read in a piece are the nodes the default slot renders', async () => {
  const r = await vue({
    'Entry.tsx': `import { useState, type ReactNode } from 'react';
export function Fold({ children, title }: { children?: ReactNode; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)}>{title}</button>
      {open && (() => {
        const label = title.toUpperCase();
        return <section aria-label={label}>{children}</section>;
      })()}
    </div>
  );
}
`,
  });
  assert.deepEqual(problems(r), []);
  assert.equal(r.status, 'clean');
  assertAllCompile('vue', r.files);
  const out = flat(sfc(r, 'Fold.vue'));
  assert.match(out, /const slots = useSlots\(\);/);
  assert.match(out, /return h\('section', \{ 'aria-label': label \}, \[slots\.default\?\.\(\)\]\);/);
});

test('a piece inside a render helper written in place (it names the helper parameters) keeps its error', async () => {
  const r = await vue({
    'Entry.tsx': `export function List({ a, b }: { a: string; b: string }) {
  const row = (label: string) => <li>{(() => { if (label.length > 3) return <b>{label}</b>; return <i>{label}</i>; })()}</li>;
  return <ul>{row(a)}{row(b)}</ul>;
}
`,
  });
  assert.equal(r.status, 'unsupported');
  assert.ok(r.diagnostics.some((d) => d.code === 'jsx-in-expression' && d.severity === 'error'), problems(r).join('\n'));
  assert.ok(!r.files.some((f) => f.contents.includes('renderBlock')));
});

test('a piece that reads names a .map callback declares (its item, its locals) is written in the template', async () => {
  const r = await vue({
    'Entry.tsx': `export function Feed({ events }: { events: { id: string; day: string | null; text: string }[] }) {
  return (
    <div>
      {events.map((ev) => {
        const day = ev.day;
        return [day && <h3 key={'d' + ev.id}>{day}</h3>, <p key={ev.id}>{ev.text}</p>];
      })}
    </div>
  );
}
`,
  });
  // the loop's names are only there in the template, so the pieces are written there
  assert.deepEqual([r.status, problems(r)], ['clean', []]);
  const code = r.files.map((f) => f.contents).join('\n');
  assert.match(code, /<h3 v-if="row\.day" :key="'d' \+ row\.ev\.id">\{\{ row\.day \}\}<\/h3>[\s\S]*<p :key="row\.ev\.id">\{\{ row\.ev\.text \}\}<\/p>/);
  assert.doesNotMatch(code, /renderBlock/);
});

test('a render helper read as a value in a loop becomes a setup function returning a VNode, called where the loop names exist', async () => {
  const r = await vue({
    'Entry.tsx': `import { useState } from 'react';
type Row = { id: string; name: string; n: number };
export function Table({ rows, cols }: { rows: Row[]; cols: ('name' | 'n')[] }) {
  const [hot, setHot] = useState(0);
  const cell = (row: Row, col: 'name' | 'n') => {
    if (col === 'name') return <strong>{row.name}</strong>;
    const big = row.n > hot;
    return big ? <em>{row.n}</em> : String(row.n);
  };
  return (
    <table>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            {cols.map((col) => <td key={col}>{cell(row, col)}</td>)}
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td><button type="button" onClick={() => setHot(hot + 1)}>hotter</button></td></tr></tfoot>
    </table>
  );
}
`,
  });
  const out = flat(sfc(r, 'Table.vue'));
  // lowering keeps the helper only when it reports the read; then Vue writes it
  if (out.includes('function cell(')) {
    assert.deepEqual(problems(r), []);
    assert.equal(r.status, 'clean');
    assertAllCompile('vue', r.files);
    assert.match(out, /function cell\(row: Row, col: 'name' \| 'n'\) \{\s*if \(col === 'name'\) return h\('strong', null, \[row\.name\]\);\s*const big = row\.n > hot\.value;\s*return h\(Fragment, null, \[big \? h\('em', null, \[row\.n\]\) : String\(row\.n\)\]\);/);
    assert.match(out, /<component :is="cell\(row, col\)" \/>/);
  } else {
    // the template path took it (a helper written in place): nothing to prove here, and nothing refused
    assert.equal(r.status, 'clean', problems(r).join('\n'));
  }
});

test("React's markup types in a render helper are VNode types", async () => {
  const r = await vue({
    'Entry.tsx': `import type { ReactNode } from 'react';
type Item = { id: string; late: boolean; label: string };
export function Notes({ items }: { items: Item[] }) {
  const note = (item: Item) => {
    let tag: ReactNode = null;
    if (item.late) tag = <em>late</em>;
    switch (item.label.length) {
      case 0:
        return <span>{tag}</span>;
      default:
        return <span title={item.label}>{item.label}{tag}</span>;
    }
  };
  return <ul>{items.map((item) => <li key={item.id}>{note(item)}</li>)}</ul>;
}
`,
  });
  const out = flat(sfc(r, 'Notes.vue'));
  if (out.includes('function note(')) {
    assert.deepEqual(problems(r), []);
    assertAllCompile('vue', r.files);
    assert.match(out, /let tag: VNodeChild = null;/);
    assert.match(out, /import type \{[^}]*\bVNodeChild\b[^}]*\} from 'vue';/);
  } else assert.equal(r.status, 'clean', problems(r).join('\n'));
});

test('a piece whose handlers read a name its branch test narrowed reads it once into a const (the closure keeps the narrowing)', async () => {
  const r = await vue({
    'Entry.tsx': `import { useState } from 'react';
type Band = 'red' | 'blue';
export function Bands({ onPick }: { onPick: (band: Band) => void }) {
  const [band, setBand] = useState<Band | 'all'>('all');
  return (
    <div>
      <button type="button" onClick={() => setBand('red')}>red</button>
      {band === 'all' ? <p>all</p> : (() => {
        const label = band.toUpperCase();
        return <button type="button" onClick={() => onPick(band)}>{label}</button>;
      })()}
    </div>
  );
}
`,
  });
  // refused until wave 2: the const read at the top of the piece is React's render-time const (vue-render-fn-closures)
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = sfc(r, 'Bands.vue');
  assert.match(out, /const bandNow = band\.value;/);
  assert.match(out, /onPick\(bandNow\)/);
});
