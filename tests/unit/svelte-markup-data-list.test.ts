/**
 * Svelte, elements held as data (src/targets/svelte/markup-data): a value script code builds out of elements in
 * statements (a loop pushing different elements, an element inside a value) keeps its code; each element becomes a
 * record (`{ draw, key, ...values }`) and a snippet that draws it, and the template draws the value through the
 * conversion's MarkupView, as React draws a child. Every file passes the real Svelte compiler and the strict type check
 * (status clean). What cannot be written exactly keeps lowering's error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const STEPS = `import type { ReactNode } from 'react';

export function Steps({ count, label, active, onPick }: { count: number; label: string; active: number; onPick: (i: number) => void }) {
  const items: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    const done = i < active;
    if (i % 2 === 0) {
      items.push(
        <li key={\`s\${i}\`} className={done ? 'done' : 'todo'} onClick={() => onPick(i)}>
          {label} {i + 1}
        </li>,
      );
    } else {
      items.push(
        <li key={\`d\${i}\`} className="sep" aria-hidden="true">
          {done ? <b>ok</b> : null}
        </li>,
      );
    }
  }
  return <ol>{items}</ol>;
}
`;

const svelteOf = async (files: Record<string, string>, entry: string) => {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    return tr;
  } finally {
    p.remove();
  }
};

test('a loop that pushes different elements keeps its code: records, one snippet per element, drawn by MarkupView', async () => {
  const tr = await svelteOf({ 'Steps.tsx': STEPS }, 'Steps.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  assert.ok(tr.validated);
  const steps = tr.files.find((f) => f.path.endsWith('Steps.svelte'))?.contents ?? '';
  // the code React ran on every render re-runs when what it reads changes
  assert.match(steps, /const items = \$derived\.by<Markup\[\]>\(\(\) => \{/);
  assert.match(steps, /const items: Markup\[\] = \[\];/);
  // each element is a record of the values it reads, taken where React took them (the handler closes over `i`)
  assert.match(steps, /draw: itemsItem,\s*key: `s\$\{i\}`,\s*className: done \? 'done' : 'todo',\s*onClick: \(\) => onPick\(i\),\s*child: label,\s*child2: i \+ 1,/);
  // an element inside a value is a record of its own, chosen where React chose it
  assert.match(steps, /child: done\s*\?\s*\{\s*draw: itemsItem3,?\s*\}\s*:\s*null/);
  // each site is a snippet that reads only its record
  assert.match(steps, /\{#snippet itemsItem\(el: MarkupElement & \{ className: "done" \| "todo"; onClick: \(\) => void; child: string; child2: number; \}\)\}<li class=\{el\.className\} onclick=\{el\.onClick\}>\{el\.child\} \{el\.child2\}<\/li>\{\/snippet\}/);
  assert.match(steps, /\{#snippet itemsItem2\(el: MarkupElement & \{ child: Markup; \}\)\}<li class="sep" aria-hidden="true"\s*><MarkupView value=\{el\.child\}\s*\/><\/li>\{\/snippet\}/);
  assert.match(steps, /\{#snippet itemsItem3\(el: MarkupElement\)\}<b>ok<\/b>\{\/snippet\}/);
  assert.match(steps, /<ol\s*><MarkupView value=\{items\} \/><\/ol>/);
  assert.match(steps, /import type \{ Markup, MarkupElement \} from '\.\/markup';/);
  assert.match(steps, /import MarkupView from '\.\/MarkupView\.svelte';/);
  // the two helper files, once
  assert.equal(tr.files.filter((f) => f.path === 'markup.ts').length, 1);
  const view = tr.files.find((f) => f.path === 'MarkupView.svelte')?.contents ?? '';
  assert.match(view, /\{#each value as item, i \(keyOf\(item, i\)\)\}<MarkupView value=\{item\} \/>\{\/each\}/);
  assert.match(view, /\{@render value\.draw\(value\)\}/);
});

test('an element that holds a ref keeps the jsx-in-script error, and no helper file is written', async () => {
  const code = STEPS.replace("className=\"sep\" aria-hidden=\"true\"", 'className="sep" aria-hidden="true" ref={(el) => void el}');
  const tr = await svelteOf({ 'Steps.tsx': code }, 'Steps.tsx');
  assert.equal(tr.status, 'unsupported');
  assert.ok(tr.diagnostics.some((d) => d.code === 'jsx-in-script' && d.severity === 'error'), tr.diagnostics.map((d) => d.code).join(', '));
  assert.ok(!tr.files.some((f) => f.path === 'markup.ts' || f.path === 'MarkupView.svelte'));
});

test('an element holding the markup the component is given (a snippet in Svelte) keeps the error', async () => {
  const code = STEPS.replace('label: string;', 'label: string; children?: ReactNode;')
    .replace('{ count, label, active, onPick }', '{ count, label, active, onPick, children }')
    .replace('{done ? <b>ok</b> : null}', '{children}');
  const tr = await svelteOf({ 'Steps.tsx': code }, 'Steps.tsx');
  assert.equal(tr.status, 'unsupported');
  assert.ok(tr.diagnostics.some((d) => d.code === 'jsx-in-script' && d.severity === 'error'));
});

const READOUT = `import { useState } from 'react';

export function Readout({ points }: { points: { x: number; y: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  return (
    <div className="readout">
      {points.map((p, i) => (
        <button key={i} type="button" onClick={() => setActive(i)}>
          {i}
        </button>
      ))}
      {active !== null &&
        (() => {
          const p = points[active];
          if (!p) return null;
          const label = \`\${p.x}, \${p.y}\`;
          return (
            <span className="tip" style={{ left: p.x, top: p.y }}>
              {label}
            </span>
          );
        })()}
    </div>
  );
}
`;

test('statements run inside markup (`{x && (() => { …; return <span/>; })()}`) keep their code; the element is a record', async () => {
  const tr = await svelteOf({ 'Readout.tsx': READOUT }, 'Readout.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = tr.files.find((f) => f.path.endsWith('Readout.svelte'))?.contents ?? '';
  assert.match(out, /\{#if active !== null\}<MarkupView value=\{\(\(\) => \{ const p = points\[active\]; if \(!p\) return null; const label = `\$\{p\.x\}, \$\{p\.y\}`; return \{ draw: valueItem, style: \{ left: p\.x, top: p\.y \}, child: label \}; \}\)\(\)\} \/>\{\/if\}/);
  // a style object is written as React writes it, from the record
  assert.match(out, /\{#snippet valueItem\(el: MarkupElement & \{ style: \{ left: number; top: number; \}; child: string; \}\)\}<span class="tip" style=\{toStyleString\(el\.style\)\}>\{el\.child\}<\/span>\{\/snippet\}/);
  // no record type is named where none is used
  assert.doesNotMatch(out, /import type \{ Markup,/);
});

test('a handler whose parameters React typed from its prop is refused inside an element held as data, by name', async () => {
  const code = READOUT.replace('<span className="tip" style={{ left: p.x, top: p.y }}>', '<span className="tip" style={{ left: p.x, top: p.y }} onPointerDown={(e) => e.preventDefault()}>');
  const tr = await svelteOf({ 'Readout.tsx': code }, 'Readout.tsx');
  assert.equal(tr.status, 'unsupported');
  assert.ok(tr.diagnostics.some((d) => d.code === 'jsx-in-expression' && d.severity === 'error'));
  assert.ok(!tr.files.some((f) => f.path === 'markup.ts'));
});

const PICKS = `import type { ReactNode } from 'react';

export function Picks({ names, onPick }: { names: string[]; onPick: (name: string, shift: boolean) => void }) {
  const rows: ReactNode[] = [];
  for (const name of names) {
    if (name.startsWith('-')) rows.push(<hr key={name} />);
    else
      rows.push(
        <button key={name} type="button" onClick={(e) => onPick(name, e.shiftKey)}>
          {name}
        </button>,
      );
  }
  return <nav>{rows}</nav>;
}
`;

test('a handler with parameters inside an element built in script code carries the type React gave them', async () => {
  const tr = await svelteOf({ 'Picks.tsx': PICKS }, 'Picks.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = tr.files.find((f) => f.path.endsWith('Picks.svelte'))?.contents ?? '';
  assert.match(out, /onClick: \(\s*e: MouseEvent & \{\s*currentTarget: HTMLButtonElement;\s*\},?\s*\) => onPick\(name, e\.shiftKey\),/);
  assert.match(out, /\{#snippet rowsItem\(el: MarkupElement\)\}<hr \/>\{\/snippet\}/);
  assert.match(out, /<button type="button" onclick=\{el\.onClick\}>\{el\.child\}<\/button>/);
});

const CELLS = `const STAGES = ['Lead', 'Won'];

type Row = { id: string; name: string; stage?: number };

export function Cells({ rows }: { rows: Row[] }) {
  const cell = (r: Row, i: number) => {
    if (i === 0) return <b>{r.name}</b>;
    if (r.stage === undefined) return null;
    const s = STAGES[r.stage] ?? '?';
    return <i title={s}>{s}</i>;
  };
  return (
    <table>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            {[0, 1].map((i) => (
              <td key={i}>{cell(r, i)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
`;

test('a render helper with statements, read where markup goes, stays a function that returns records', async () => {
  const tr = await svelteOf({ 'Cells.tsx': CELLS }, 'Cells.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = tr.files.find((f) => f.path.endsWith('Cells.svelte'))?.contents ?? '';
  assert.match(out, /const cell = \(r: Row, i: number\) => \{\s*if \(i === 0\)\s*return \{\s*draw: cellItem,\s*child: r\.name,?\s*\};\s*if \(r\.stage === undefined\) return null;/);
  assert.match(out, /return \{\s*draw: cellItem2,\s*title: s,\s*child: s,?\s*\};/);
  assert.match(out, /<td\s*><MarkupView value=\{cell\(r, i\)\} \/><\/td>/);
  assert.doesNotMatch(out, /\{cell\(r, i\)\}<\/td>/);
});
