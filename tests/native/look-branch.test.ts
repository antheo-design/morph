import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { checked } from './library-app.js';
import { looked } from './looked.js';

/** What the conditions around a piece of markup have settled is not asked for again in its styles. */

const CSS = `.node { color: green; }
.node[data-status='warn'] { color: orange; }
.node[data-status='error'] { color: red; }`;
const HEAD = `import { Check } from 'lucide-react';\nimport './a.css';\ntype Status = 'done' | 'warn' | 'error';\n`;
const icon = async (body: string): Promise<string> => {
  const { code } = await looked(`${HEAD}export function A({ status, on }: { status: Status; on: boolean }) {${body}}`, { 'a.css': CSS });
  return /<Check[^]*?\/>/.exec(code)?.[0].replace(/\s+/g, ' ') ?? '';
};
const around = (inside: string): string => `<span className="node" data-status={status}>${inside}</span>`;

test('an icon that is only shown for one status has the colour of that one', async () => {
  for (const [body, colour] of [
    [`return ${around("{status === 'error' && <Check/>}")};`, '#ff0000'],
    [`return ${around("{status !== 'error' ? null : <Check/>}")};`, '#ff0000'],
    [`return ${around("{on && status === 'warn' && <Check/>}")};`, '#ffa500'],
    [`return ${around("{status === 'warn' || status === 'error' || <Check/>}")};`, '#008000'],
    [`const isBad = status === 'error'; return ${around('{isBad && <Check/>}')};`, '#ff0000'],
    [`const isBad = status === 'warn' || status === 'error'; return ${around('{!isBad && <Check/>}')};`, '#008000'],
    [`if (status === 'warn') return null; if (status === 'done') { return null; } return ${around('<Check/>')};`, '#ff0000'],
    [`return ${around("{status === 'error' && [1, 2].map((n) => <Check key={n}/>)}")};`, '#ff0000'],
  ] as const) assert.match(await icon(body), new RegExp(`color=['"]${colour}['"]`), body);
});

test('what they leave open is still asked', async () => {
  const two = await icon(`const isBad = status === 'warn' || status === 'error'; return ${around('{isBad && <Check/>}')};`);
  assert.match(two, /color=\{\w+\[status\]\}|color=\{status === /);
  // what a name was before it was given another value says nothing
  assert.match(await icon(`let now = status; const isBad = now === 'error'; now = 'warn'; return <span className="node" data-status={now}>{isBad && <Check/>}</span>;`), /#ffa500/);
  // nor does a condition on something else
  assert.match(await icon(`return ${around('{on && <Check/>}')};`), /status/);
});

test('a name for a condition and what it stands for are one question, whichever is asked first', async () => {
  const css = `.box { width: 10px; } .box[data-busy] { width: 20px; } .box[data-status='warn'] { height: 5px; } .box[data-busy][data-status='warn'] { padding: 3px; } .box[data-busy][data-status='error'] { margin: 1px; }`;
  const page = (busy: string, how = 'const') => looked(`import './b.css';\nexport function A({ status }: { status: 'done' | 'warn' | 'error' | 'idle' }) { ${how} busy = ${busy}; return <div className="box" data-busy={busy || undefined} data-status={status}/>; }`, { 'b.css': css });
  const { code } = await page(`status === 'done' || status === 'warn'`);
  // with it, the status is no error; without it, it is no warn
  assert.doesNotMatch(code, /margin: 1/);
  assert.match(code, /padding: 3/);
  assert.doesNotMatch(code, /busy && status === 'error'|!busy && status === 'warn'/);
  // one that can change on its own says nothing of the status
  const open = await page(`status === 'done'; if (Date.now() > 0) busy = status === 'error'`, 'let');
  assert.match(open.code, /margin: 1/);
});

test('a row of a list of the same name is another one', async () => {
  const { code } = await looked(`${HEAD}interface Row { id: string; status: Status; rows: Row[] }
export function A({ row }: { row: Row }) {
  return <div>{row.status === 'error' && <ul>{row.rows.map((row) => <li key={row.id} className="node" data-status={row.status}><Check/></li>)}</ul>}</div>;
}`, { 'a.css': CSS });
  assert.match(code, /<Check[^]*?row\.status/);
});

test('the output asks nothing that TypeScript knows to be so, and a colour of the phone in a text is made one', needsKit, async () => {
  const { diagnostics, files } = await checked({
    'App.tsx': `${HEAD}const Ring = () => <i className="ring" />;
export function App({ rows }: { rows: { id: string; status: Status }[] }) {
  return <ul>{rows.map((row) => <li key={row.id} className="node" data-status={row.status}>{row.status === 'done' && <Check/>}{row.status === 'warn' && <Check/>}<button className="node"><Ring/>Go</button></li>)}</ul>;
}`,
    'a.css': `${CSS} .ring { display: block; width: 12px; height: 12px; border: 2px solid color-mix(in oklab, currentColor 28%, transparent); }`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), []);
  assert.match(files.map((f) => f.contents).join('\n'), /\$\{String\(around\.color\)\}/);
});

test('a style that depends on a status and on a name for some of its values asks for neither twice', needsKit, async () => {
  const { diagnostics, files } = await checked({
    'App.tsx': `import { useState } from 'react';
import './a.css';
type Phase = 'idle' | 'checking' | 'done' | 'wrong';
export function App({ value = '', focused = false }: { value?: string; focused?: boolean }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const merged = phase === 'checking' || phase === 'done';
  return <div className="code" data-phase={phase} data-merged={merged || undefined} onClick={() => setPhase('checking')}>
    {[0, 1, 2].map((i) => <div key={i} className="slot" data-filled={value[i] !== undefined || undefined} data-active={focused && !merged && i === value.length ? '' : undefined}>{value[i]}</div>)}
  </div>;
}`,
    'a.css': `.slot { border: 1px solid #ccc; background: #fff; } .slot[data-filled] { border-color: #888; } .slot[data-active] { border-color: #06f; }
      .code[data-phase='wrong'] .slot[data-filled] { border-color: #d00; } .code[data-merged] .slot { border-color: transparent; background: transparent; }`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const code = files.map((f) => f.contents).join('\n');
  assert.equal(code.match(/phase === 'wrong'/g)?.length, 1);
  assert.equal(code.match(/phase === 'checking'/g)?.length, 1, 'only where the source says it');
});
