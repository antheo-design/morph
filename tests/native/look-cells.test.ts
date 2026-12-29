import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shown } from './shown.js';
import { looked } from './looked.js';
import { needsKit } from '../native.js';

test('code that reads the elements in a grid and in a list finds those of the author', needsKit, async () => {
  const { screen, said } = await shown({
    'src.tsx': `import { useEffect, useRef, useState } from 'react';
const names = ['ann', 'bob', 'cy'];
export function App() {
  const list = useRef<HTMLUListElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState('');
  useEffect(() => {
    const first = grid.current?.firstElementChild as HTMLElement | null;
    const rows = Array.from(list.current!.children);
    const all = [...(grid.current?.children ?? [])] as HTMLElement[];
    setFound([list.current?.children.length ?? 0, rows.map((row) => row.textContent).join('/'), all.length, all[1]?.id, first?.nextElementSibling?.id, first?.previousElementSibling === null, first?.parentElement === grid.current, grid.current!.childElementCount, rows.indexOf(list.current!.lastElementChild!), first?.children.item(0)?.id].join(' '));
  }, []);
  return <div>
    <p data-testid="found">{found}</p>
    <ul ref={list} style={{ listStyleType: 'disc' }}>{names.map((n) => <li key={n}>{n}</li>)}</ul>
    <div ref={grid} style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 1fr' }}>{names.map((n) => <section key={n} id={n}><hr id={n + '-line'} /></section>)}</div>
  </div>;
}`,
  });
  assert.deepEqual(said, []);
  assert.equal(screen.get({ testID: 'found' }).text, '3 ann/bob/cy 3 bob bob true true 3 2 ann-line');
});

test('a component out of the flow is placed in the box of whoever uses it, as on the web', async () => {
  const { code, style, diagnostics } = await looked(
    `import './src.css';
import type { ReactNode } from 'react';
const Badge = () => <span className="badge">3</span>;
const Card = ({ children }: { children: ReactNode }) => <div className="card"><div className="body">{children}</div></div>;
const Frame = ({ children }: { children: ReactNode }) => <div className="frame">{children}</div>;
export function App() {
  return <div className="page"><section className="flow"><Card><Badge /></Card></section><section className="other"><Frame><Badge /></Frame></section></div>;
}`,
    { 'src.css': '.badge { position: absolute; top: 0; right: 0 } .page { position: relative } .card { padding: 4px } .body { padding: 5px } .frame { position: relative; padding: 6px } .flow, .other { padding: 7px }' },
  );
  assert.deepEqual(diagnostics.map((d) => d.message), []);
  for (const passed of ['card', 'box', 'section']) assert.equal(style(passed)['position'], 'static', passed);
  // what the box is placed in, and what only holds one of those
  for (const kept of ['frame', 'section2']) assert.equal(style(kept)['position'], undefined, kept);
  assert.match(code, /return <View><View style=\{styles\.section\}>/);
});

test('how far an element is from the box it is placed in is measured past the boxes between', async () => {
  const { code, style } = await looked(
    `import './src.css';
import { useLayoutEffect, useRef, useState } from 'react';
export function App() {
  const tab = useRef<HTMLButtonElement>(null);
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => setLeft(tab.current?.offsetLeft ?? 0), []);
  return <div className="tabs"><div className="row"><button>One</button><button ref={tab}>Two</button></div><i className="line" style={{ left }} /></div>;
}`,
    { 'src.css': '.tabs { position: relative } .row { display: flex; padding: 7px } .line { position: absolute; height: 2px; width: 9px; background: red }' },
  );
  assert.equal(style('row')['position'], 'static');
  assert.match(code, /return <View><View style=\{styles\.row\}>/);
});
