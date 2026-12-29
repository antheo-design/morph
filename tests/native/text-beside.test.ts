import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { shown, type Shown } from './shown.js';

/** Words beside something that is a box: they stay a line of their own, and nothing of what stands there is lost. */

const CARD = `import { memo, useEffect, type ReactNode } from 'react';
function Card({ children }: { children?: ReactNode }) { return <div className="rounded border p-4">{children}</div>; }
`;
const linesOf = ({ screen }: Shown): string[] => screen.findAll({ type: 'Text' }).map((one) => one.text);

test('words that an expression gives stand above a box in a component, as written ones do', needsKit, async () => {
  const page = await shown(`${CARD}export function App({ on = true, name }: { on?: boolean; name?: string }) {
  return <main><Card>{on ? 'first' : 'second'}<div>below</div></Card><Card>{name ?? 'nobody'}<p>is here</p></Card></main>;
}`);
  assert.deepEqual(page.said, []);
  assert.deepEqual(linesOf(page), ['first', 'below', 'nobody', 'is here']);
});

test('a component that is only words, and gives no type of it, is words alone in a box', needsKit, async () => {
  const page = await shown(`${CARD}const Note = memo(function Note({ label }: { label: string }) { return <em>{label}</em>; });
export function App() { return <main><div><Note label="alone" /></div><p>so: <Note label="within" /></p></main>; }`);
  assert.deepEqual(page.said, []);
  assert.deepEqual([...new Set(linesOf(page))], ['alone', 'so: within', 'within']);
});

test('a button that is a block is no word of the line it is in', needsKit, async () => {
  const page = await shown(`export function App() { return <div>before<button className="block">Go</button>after</div>; }`);
  assert.deepEqual(page.said, []);
  assert.deepEqual(linesOf(page), ['before', 'Go', 'after']);
  assert.equal(page.screen.findAll({ role: 'button' }).length, 1);
});

test('links in a row that is there on a wide screen alone are items of it there', needsKit, async () => {
  const source = `export function App() { return <div><nav className="hidden gap-6 md:flex"><a href="/a">First</a><a href="/b">Second</a></nav><p>below</p></div>; }`;
  const wide = await shown(source, { phone: { window: { width: 1024, height: 768 } } });
  assert.deepEqual(wide.said, []);
  assert.deepEqual(linesOf(wide), ['First', 'Second', 'below']);
  const row = wide.screen.get({ role: 'navigation' }).style;
  assert.deepEqual([row.flexDirection, row.gap, row.display], ['row', 24, undefined]);
  assert.equal((await shown(source)).screen.find({ role: 'navigation' })?.style.display ?? 'none', 'none');
});

test('an element that is styled away while nothing is in it is there once something is', needsKit, async () => {
  const source = {
    'src.tsx': `import './a.css';
export function App({ error = '', left = 0 }: { error?: string; left?: number }) { return <div><p className="note">{error}</p><p className="note">{left}</p><p className="note">{error && <b>why</b>}</p><p className="note" /></div>; }`,
    'a.css': '.note { color: #010203 } .note:empty { display: none }',
  };
  const quiet = await shown(source);
  assert.deepEqual(quiet.said, []);
  const seen = ({ screen }: Shown): number => screen.findAll({ type: 'Text' }).filter((one) => one.style.display !== 'none' && one.style.color === '#010203').length;
  assert.equal(seen(quiet), 1);
  assert.equal(seen(await shown(source, { props: { error: 'no' } })), 3);
});

test('a button whose children are told what it stands in still puts their words in a Text', needsKit, async () => {
  const page = await shown(`import { useState, type ReactNode } from 'react';
export function Notes({ children }: { children: ReactNode }) {
  const [list] = useState(['a']);
  return <>{children}<div className="fixed bottom-4 space-y-2">{list.map((one) => <div key={one}>{one}</div>)}</div></>;
}
function Save({ busy, children }: { busy?: boolean; children: ReactNode }) { return <button>{busy ? <i>wait</i> : null}{children}</button>; }
const Page = () => <section><Save>Save {1}</Save></section>;
export function App() { return <Notes><Page /></Notes>; }`);
  assert.match(page.code, /<GroupScope/);
  assert.equal(page.screen.get({ role: 'button' }).text, 'Save 1');
});
