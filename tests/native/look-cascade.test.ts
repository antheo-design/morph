import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looked } from './looked.js';

/** One `<p>` with some classes, and a style sheet. */
const paragraph = async (classes: string, css: string): Promise<Record<string, unknown>> => (await looked(`import './a.css';\nexport function Note() { return <p className="${classes}">x</p>; }`, { 'a.css': css })).style('note');

test('the later rule wins, not the later class', async () => {
  assert.equal((await paragraph('b a', '.a { color: red } .b { color: blue }')).color, '#0000ff');
});

test('a more specific rule wins over a later one; :where counts for nothing and :is for its strongest part', async () => {
  assert.equal((await paragraph('a b', '.a.b { color: red } .b { color: blue }')).color, '#ff0000');
  assert.equal((await paragraph('a b', ':where(.a.b) { color: red } p { color: blue }')).color, '#0000ff');
  assert.equal((await paragraph('b', ':is(.x.y.z, .b) { color: red } .b { color: blue } p.b { color: lime }')).color, '#ff0000');
});

test('a rule in no layer wins over one in a layer that comes later; an important one in an early layer wins over all', async () => {
  assert.equal((await paragraph('a', '.a { color: red } @layer top { .a.a.a { color: blue } }')).color, '#ff0000');
  assert.equal((await paragraph('a', '@layer low, high; @layer high { .a { color: blue !important } } @layer low { .a { color: red !important } } .a { color: lime !important }')).color, '#ff0000');
});

test('a variable holds what it does at the element, and one without a value unsets the property', async () => {
  const c = await looked(`import './a.css';
export function Outer() { return <div className="outer"><p className="text">x</p></div>; }`, { 'a.css': ':root { --ink: red } .outer { --ink: blue; color: lime } .text { color: green; color: var(--ink) }' });
  assert.equal(c.style('text').color, '#0000ff');
  // invalid when it is worked out: the colour is taken over from the box, and is not the green written before it
  const d = await looked(`import './a.css';
export function Outer() { return <div className="outer"><p className="text">x</p></div>; }`, { 'a.css': '.outer { color: lime } .text { color: green; color: var(--nothing) }' });
  assert.equal(d.style('text').color, '#00ff00');
});

test('the style attribute wins over a class, and an important class over it', async () => {
  const c = await looked(`import './a.css';
export function A() { return <p className="a" style={{ color: 'blue', fontSize: 20 }}>x</p>; }`, { 'a.css': '.a { color: red !important; font-size: 10px }' });
  assert.equal(c.style('a').color, '#ff0000');
  assert.equal(c.style('a').fontSize, 20);
});

test('Tailwind: one side wins over all sides whichever is written first', async () => {
  for (const classes of ['p-4 px-2', 'px-2 p-4']) {
    const c = await looked(`export function Box() { return <div className="${classes} border"><hr/></div>; }`);
    assert.deepEqual([c.style('box').paddingVertical, c.style('box').paddingHorizontal], [16, 8]);
  }
});

test('conditions: dark and widths are asked when it runs, hover is left out with one note for the component', async () => {
  const c = await looked(`export function Card({ on }: { on: boolean }) {
  return <div className={\`border bg-white p-2 dark:bg-black md:p-6 hover:bg-red-500 \${on ? 'opacity-50' : ''}\`}><p className="hover:underline">x</p></div>;
}`);
  assert.equal(c.style('card').backgroundColor, '#ffffff');
  assert.deepEqual(c.style('cardDark'), { backgroundColor: '#000000' });
  assert.deepEqual(c.style('cardWide'), { padding: 24 });
  assert.deepEqual(c.style('cardOn'), { opacity: 0.5 });
  assert.match(c.code, /width >= 768 && styles\.cardWide/);
  assert.match(c.code, /dark && styles\.cardDark/);
  assert.equal(c.said('native-hover').length, 1);
  assert.ok(!c.code.includes('underline'));
});

test('places among siblings: the last of a list has no line under it, every second row a colour', async () => {
  const c = await looked(`export function List({ items }: { items: string[] }) {
  return <ul>{items.map((item) => <li key={item} className="border-b last:border-b-0 odd:bg-white">{item}</li>)}</ul>;
}`);
  assert.match(c.code, /items\.map\(\(item, index\) =>/);
  // on every one but the last: a line that is there and taken away again would be the same
  assert.match(c.code, /index !== items\.length - 1 && styles\.itemNotLast/);
  assert.equal(c.style('itemNotLast').borderBottomWidth, 1);
  // the first child is odd in CSS, and number 0 here
  assert.match(c.code, /index % 2 === 0/);
});

test('a group tells its state to what is in it, a peer to what comes after it', async () => {
  const c = await looked(`import { useState } from 'react';
export function Row({ open }: { open: boolean }) {
  return <div className="group" data-state={open ? 'open' : 'closed'}><span className="border p-1 group-data-[state=open]:rotate-180">v</span></div>;
}`);
  assert.match(c.code, /open && styles\.\w+Open/);
  assert.match(c.code, /rotate: '180deg'/);
});

test('a class nobody can read is said with its line, and nothing is guessed', async () => {
  const c = await looked(`export function A({ tone }: { tone: string }) {
  return <p className={\`text-\${tone}-500\`}>x</p>;
}`);
  assert.equal(c.said('native-class').length, 1);
  assert.equal(c.diagnostics.find((d) => d.code === 'native-class')?.line, 2);
});

test('a peer that is ticked styles what comes after it, by the value the component gives it', async () => {
  const c = await looked(`export function Tick({ on, turn }: { on: boolean; turn: () => void }) {
  return <label><input type="checkbox" className="peer" checked={on} onChange={turn} /><div className="border p-1 peer-checked:bg-black"><hr/></div></label>;
}`);
  assert.match(c.code, /on && styles\.\w+/);
  assert.match(c.code, /backgroundColor: '#000000'/);
  assert.deepEqual(c.said('native-state'), []);
});

test(':has() is decided by what is in the element, where that is written', async () => {
  const c = await looked('export function Box() { return <div className="border p-2 has-[hr]:p-4 has-[img]:p-8"><hr/></div>; }');
  assert.equal(c.style('box').padding, 16);
  assert.ok(!c.code.includes('padding: 32'), c.code);
});

test('a condition nobody can answer is not said when only the cursor hangs on it', async () => {
  const { said } = await looked("import * as Tabs from '@radix-ui/react-tabs';\nexport const A = () => <Tabs.Root><p className=\"in-data-[mood=left]:cursor-w-resize in-data-[mood=left]:pl-2\">a</p></Tabs.Root>;\n");
  assert.deepEqual(said('native-state').map((m) => m.split(' ')[0]), ['in-data-[mood=left]:pl-2']);
});

test('a page that runs from right to left is asked for, and so is the size of a container', async () => {
  const c = await looked('export function Box() { return <div className="border rtl:p-6"><hr/></div>; }');
  assert.match(c.code, /I18nManager\.isRTL && styles\.\w+/);
  const d = await looked('export function Box() { return <section className="@container"><div className="border p-1 @md:p-6"><hr/></div></section>; }');
  assert.equal(d.style('box').padding, 4);
  assert.match(d.code, /holds\(vars, 'width', 448\) && styles\.boxWide/);
  assert.equal(d.said('native-state').length, 0);
});

test('a yes or no is written with no word: it is never a text that a rule asks for', async () => {
  const css = ".tab:where(:not([hidden='until-found'])) { color: red } .tab[hidden='until-found'] { color: blue } .tab[hidden=''] { opacity: 0.5 }";
  const c = await looked(`import './a.css';
export function Tab({ at, i }: { at: number; i: number }) { return <p className="tab" hidden={i !== at}>x</p>; }`, { 'a.css': css });
  assert.equal(c.style('tab').color, '#ff0000');
  assert.doesNotMatch(c.code, /until-found|0000ff/);
  assert.match(c.code, /i !== at && styles\.\w+/);
});

test('all: unset takes away what the browser and weaker rules say, and nothing of what is said after it', async () => {
  const c = await looked(`import './a.css';
export function Bar() { return <div className="bar"><button className="plain">Undo</button></div>; }`, { 'a.css': '.bar { color: #112233; font-size: 18px; } button { border: 3px solid red; opacity: 0.5; } .bar .plain { all: unset; padding-top: 7px; }' });
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info'), []);
  const [box, words] = [c.style('button'), c.style('buttonText')];
  assert.deepEqual([box['paddingTop'], box['borderWidth'], box['backgroundColor'], box['opacity'], box['paddingHorizontal']], [7, undefined, undefined, undefined, undefined]);
  assert.deepEqual([words['color'], words['fontSize'], words['textAlign']], ['#112233', 18, undefined]);
});
