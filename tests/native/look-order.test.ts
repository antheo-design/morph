import assert from 'node:assert/strict';
import test from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

const words = (text: string): string => text.replace(/\s+/g, ' ').trim();

test('things in a flex box stand in the order they say, and keep what they hold when it changes', needsKit, async () => {
  const screen = await moving(`
import { useState } from 'react';
function Count({ name }: { name: string }) { const [n, setN] = useState(0); return <button onClick={() => setN(n + 1)}>{name + n}</button>; }
export function Bar({ last = false, more }: { last?: boolean; more: string[] }) {
  return <div data-testid="bar" className="flex">
    <div className={last ? 'order-last' : ''}><Count name="a" /></div>
    <div><Count name="b" /></div>
    {more.map((name) => <div key={name} className="-order-1"><Count name={name} /></div>)}
  </div>;
}`, { props: { more: ['c', 'd'] } });
  assert.deepEqual(screen.diagnostics, [], screen.code);
  const said = (): string => words(screen.get({ testID: 'bar' }).text);
  assert.equal(said(), 'c0 d0 a0 b0');
  await screen.press('a0');
  await screen.update({ last: true, more: ['c', 'd'] });
  assert.equal(said(), 'c0 d0 b0 a1');
});

test('a box that is none itself lets what is in it stand among the others', needsKit, async () => {
  const screen = await moving(`
import './head.css';
export function Head({ icon }: { icon: boolean }) { return <header data-testid="head" className="head" data-icon={icon}><i className="icon">i</i><div className="words"><p className="code">404</p><h1>Gone</h1></div></header>; }`,
    { props: { icon: true } }, { 'head.css': ".head { display: flex } .head[data-icon='true'] .words { display: contents } .head[data-icon='true'] .code { order: -1 }" });
  assert.deepEqual(screen.diagnostics, [], screen.code);
  const said = (): string => words(screen.get({ testID: 'head' }).text);
  assert.equal(said(), '404 i Gone');
  await screen.update({ icon: false });
  assert.equal(said(), 'i 404 Gone');
});

test('a grid fills its cells in the order they say', needsKit, async () => {
  const screen = await moving(`export function Grid() { return <div data-testid="grid" className="grid grid-cols-2"><p>one</p><p className="order-first">two</p><p>three</p></div>; }`);
  assert.deepEqual(screen.diagnostics, [], screen.code);
  assert.equal(words(screen.get({ testID: 'grid' }).text), 'two one three');
});

test('a component of the project that says its own order is said not to be heard', needsKit, async () => {
  const screen = await moving(`function Part() { return <p className="order-first">part</p>; } export function Row() { return <div className="flex"><b>row</b><Part /></div>; }`);
  assert.deepEqual(screen.diagnostics.map((d) => [d.code, d.severity]), [['native-style', 'warning']]);
});
