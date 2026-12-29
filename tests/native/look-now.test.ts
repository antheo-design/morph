import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moving, near } from './moving.js';
import { needsKit, shown } from './shown.js';

test('markup in a constant, in a function that is no component and in a class follows the phone', needsKit, async () => {
  const c = await shown(`import { Component } from 'react';
const EMPTY = <p className="text-black dark:text-white">Nothing here</p>;
function row(name: string) { return <div key={name} className="bg-white p-2 sm:p-4 dark:bg-black"><span>{name}</span></div>; }
class Panel extends Component { render() { return <section className="bg-white dark:bg-black"><p>Panel</p></section>; } }
export function App({ names }: { names: string[] }) { return <div>{EMPTY}{names.map(row)}{names.map((n) => row(n + '!'))}<Panel /></div>; }`, { props: { names: ['Ann', 'Ben'] } });
  assert.deepEqual(c.said, []);
  assert.equal(c.look('Nothing here').color, '#000000');
  assert.equal(c.around('Ann').backgroundColor, '#ffffff');
  assert.equal(c.around('Ann').padding, 8);
  await c.screen.change({ colorScheme: 'dark' });
  assert.equal(c.look('Nothing here').color, '#ffffff');
  for (const name of ['Ann', 'Ben', 'Ann!', 'Panel']) assert.equal(c.around(name).backgroundColor, '#000000', name);
  await c.screen.change({ window: { width: 800, height: 600 } });
  assert.equal(c.around('Ann').padding, 16);
  // the row keeps its key, on the outside
  assert.match(c.code, /<Now key=\{name\}>/);
  assert.doesNotMatch(c.code, /Appearance|Dimensions/);
});

test('a component asks once at its top, and markup inside markup is not asked twice', needsKit, async () => {
  const { code } = await shown(`const BAR = <div className="bg-white dark:bg-black"><p className="text-black dark:text-white sm:text-lg">Bar</p></div>;
export function App() { return <main className="bg-white dark:bg-black">{BAR}</main>; }`);
  assert.equal(code.match(/<Now>/g)?.length, 1, code);
  assert.equal(code.match(/useColorScheme\(\)/g)?.length, 1, code);
});

test('what markup outside of a component cannot ask is said where it stands', needsKit, async () => {
  const c = await shown(`const row = (name: string, look: string) => <p key={name} className={look}>{name}</p>;
export function App({ look = 'dark:text-white' }: { look?: string }) { return <div>{row('a', look)}<p className={look}>b</p></div>; }`);
  assert.deepEqual(c.diagnostics.filter((d) => /in no component/.test(d.message)).map((d) => `${d.line} ${d.severity} ${d.code}`).sort(), ['1 warning native-class']);
});

test('markup outside of a component stands still for a person who asked for less motion', needsKit, async () => {
  const source = `const WAIT = <p data-testid="wait" className="bg-white animate-spin motion-reduce:animate-none dark:bg-black">wait</p>;
const row = (name: string) => <p key={name} data-testid={name} className="animate-spin motion-reduce:animate-none">{name}</p>;
export function App({ names }: { names: string[] }) { return <div>{WAIT}{names.map(row)}</div>; }`;
  const turned = async (reduceMotion: boolean): Promise<unknown[]> => {
    const screen = await moving(source, { props: { names: ['a'] }, phone: { reduceMotion } });
    assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
    await screen.advance(250);
    return ['wait', 'a'].map((words) => screen.at(words, 'rotate'));
  };
  const [still, moved] = [await turned(true), await turned(false)];
  assert.deepEqual(still, [undefined, undefined]);
  for (const one of moved) near(parseFloat(String(one)), 90, 12);
});
