import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** What elements of a component are to those beside them, which only the place it is used in knows. */

const ITEMS = `import { useState, type ReactNode } from 'react';
import './app.css';
function Item({ children }: { children?: ReactNode }) { return <p className="item">{children}</p>; }
function Note({ children }: { children?: ReactNode }) { return <p className="note">{children}</p>; }
`;

test('.item + .item and .item ~ .item of a component ask on the screen what is before each', needsKit, async () => {
  const { screen, look, said } = await shown({
    'src.tsx': `${ITEMS}export function App() {
  const [names, setNames] = useState(['One', 'Two', 'Three']);
  return <div><h2>Names</h2>{names.map((name) => <Item key={name}>{name}</Item>)}<Note>Note</Note><Item>Late</Item><button onClick={() => setNames((all) => all.slice(1))}>Drop</button></div>;
}`,
    'app.css': '.item + .item { border-top: 1px solid #eee; } .item ~ .item { color: #ff0000; }',
  });
  assert.deepEqual(said, []);
  const of = (words: string): unknown[] => [look(words)['borderTopWidth'], look(words)['color']];
  assert.deepEqual(['One', 'Two', 'Three', 'Late'].map(of), [[undefined, '#000000'], [1, '#ff0000'], [1, '#ff0000'], [undefined, '#ff0000']]);
  // the first goes, and the next one stands after no other
  await screen.press('Drop');
  assert.deepEqual(['Two', 'Three', 'Late'].map(of), [[undefined, '#000000'], [1, '#ff0000'], [undefined, '#ff0000']]);
  await screen.unmount();
});

test('a style for what stands after another component is told where nobody can ask for it', needsKit, async () => {
  const { said } = await shown({ 'src.tsx': `${ITEMS}function Pair({ children }: { children?: ReactNode }) { return <div>{children}<Note>Note</Note></div>; }
export function App() { return <Pair><Item>One</Item></Pair>; }`, 'app.css': '.item + .note { color: red; }' });
  assert.equal(said.length, 1);
  assert.match(said[0] ?? '', /native-state: note asks .*\(\+\)/);
  const none = await shown({ 'src.tsx': `${ITEMS}export function App() { return <div><Note>Note</Note><Item>One</Item></div>; }`, 'app.css': '.item + .note { color: red; }' });
  assert.deepEqual(none.said, []);
});

test('margins that meet the distance a box puts between its children are one with it', needsKit, async () => {
  const { look, said } = await shown({
    'src.tsx': `import './app.css';
export function App() { return <div className="stack"><h2>Title</h2><section>One</section><p className="far">Two</p><p className="near">Three</p><h3>Four</h3></div>; }`,
    'app.css': '* { margin: 0; } h2 { margin: 20px 0; } h3 { margin: 4px 0 6px; } .stack > * + * { margin-top: 12px; } .stack .far { margin-top: 30px; } .stack .near { margin-top: 5px; }',
  });
  assert.deepEqual(said, []);
  // the distances a browser has: 20 above the title, then 20, 30, 5 and 12, and 6 below the last
  const words = ['Title', 'One', 'Two', 'Three', 'Four'];
  const [top, bottom] = ['marginTop', 'marginBottom'].map((side) => words.map((one) => Number(look(one)[side] ?? look(one)['marginVertical'] ?? 0)));
  const between = words.slice(1).map((_, i) => 12 + (bottom?.[i] ?? 0) + (top?.[i + 1] ?? 0));
  assert.deepEqual([top?.[0], ...between, bottom?.at(-1)], [20, 20, 30, 5, 12, 6]);
});

const ROWS = `import { memo, useState, type ReactNode } from 'react';
import './app.css';
const Row = memo(function Row({ name }: { name: string }) { if (!name) return null; return <li className="row">{name}</li>; });
const Card = ({ className = '', children }: { className?: string; children: ReactNode }) => <div className={\`card \${className}\`}>{children}</div>;
`;
const LINES = '* { margin: 0 } .row { border: 0 solid red; padding: 4px } .lines > :not(:last-child) { border-bottom: 1px solid #00ff00; } .lines > :first-child { color: #0000ff; }';

test('a style for whatever stands in an element is on the root of a component that stands there, and only there', needsKit, async () => {
  const { screen, look, said } = await shown({
    'src.tsx': `${ROWS}export function App() {
  const [names, setNames] = useState(['One', '', 'Two', 'Three']);
  return <div><Row name="Alone" /><Card>Plain</Card><ul className="lines">{names.map((name) => <Row key={name} name={name} />)}</ul><Card className="lines"><Row name="Four" /><Row name="Five" /></Card><button onClick={() => setNames((all) => all.slice(0, -1))}>Drop</button></div>;
}`,
    'app.css': LINES,
  });
  assert.deepEqual(said, []);
  const of = (words: string): unknown[] => [look(words)['borderBottomWidth'] ?? 0, look(words)['color']];
  const [line, first] = [1, '#0000ff'];
  assert.deepEqual(['Alone', 'One', 'Two', 'Three', 'Four', 'Five'].map(of), [[0, '#000000'], [line, first], [line, '#000000'], [0, '#000000'], [line, first], [0, '#000000']]);
  await screen.press('Drop');
  assert.deepEqual(['One', 'Two'].map(of), [[line, first], [0, '#000000']]);
  await screen.unmount();
});

test('a distance between all children is there once when they are components', needsKit, async () => {
  const { look, said, screen } = await shown({
    'src.tsx': `${ROWS}export function App() { return <section data-testid="stack" className="stack"><Row name="One" /><Row name="Two" /><Card>Three</Card></section>; }`,
    'app.css': '* { margin: 0 } .stack > * + * { margin-top: 12px; }',
  });
  assert.deepEqual(said, []);
  assert.deepEqual(['One', 'Two', 'Three'].map((one) => look(one)['marginTop'] ?? 0), [0, 0, 0]);
  assert.equal((screen.get({ testID: 'stack' }).style as { rowGap?: number }).rowGap, 12);
});

test('where nobody can see what a component draws, a style for whatever stands there is told', needsKit, async () => {
  const { said } = await shown({ 'src.tsx': `${ROWS}const Either = ({ children }: { children: ReactNode }) => <>{children}</>;
export function App() { return <div className="lines"><Either><li>One</li></Either><p>Two</p></div>; }`, 'app.css': LINES });
  assert.ok(said.length > 0 && said.every((one) => /<Either> is a component/.test(one)), said.join('\n'));
});

test('the first, the last and every second component of a grid are told apart, though the grid puts boxes around them', needsKit, async () => {
  const { screen, look, said } = await shown({
    'src.tsx': `import { useState } from 'react';
import './app.css';
function Tile({ name }: { name: string }) { return <article className="tile">{name}</article>; }
export function App() {
  const [names, setNames] = useState(['One', 'Two', 'Three', 'Four']);
  return <div><div className="even">{names.map((name) => <Tile key={name} name={name} />)}<h4>End</h4></div><div className="cut"><Tile name="Wide" /><Tile name="Narrow" /></div><button onClick={() => setNames((all) => all.slice(1))}>Drop</button></div>;
}`,
    'app.css': '.even { display: grid; grid-template-columns: 1fr 1fr 1fr; } .cut { display: grid; grid-template-columns: 2fr 1fr; } .tile:first-child { color: #ff0000; } .tile:last-child { font-weight: 700; } .tile:nth-child(even) { text-align: right; }',
  });
  assert.deepEqual(said, []);
  const of = (words: string): string => [look(words)['color'] === '#ff0000' && 'first', look(words)['fontWeight'] === '700' && 'last', look(words)['textAlign'] === 'right' && 'even'].filter(Boolean).join(' ');
  assert.deepEqual(['One', 'Two', 'Three', 'Four', 'Wide', 'Narrow'].map(of), ['first', 'even', '', 'even', 'first', 'last even']);
  await screen.press('Drop');
  assert.deepEqual(['Two', 'Three', 'Four'].map(of), ['first', 'even', '']);
  await screen.unmount();
});

test('the distance a component puts between its children is not put on them again', needsKit, async () => {
  const button = `import type { ComponentPropsWithoutRef } from 'react';
import { Slot } from '@radix-ui/react-slot';
import './app.css';
function Footer({ className, ...props }: ComponentPropsWithoutRef<'div'>) { return <div data-testid="footer" className={'footer ' + (className ?? '')} {...props} />; }
function Bare({ className, ...props }: ComponentPropsWithoutRef<'div'>) { return <div data-testid="bare" className={className} {...props} />; }
function Button({ asChild = false, ...props }: ComponentPropsWithoutRef<'button'> & { asChild?: boolean }) { const Comp = asChild ? Slot : 'button'; return <Comp className="button" {...props} />; }`;
  const css = '* { margin: 0 } .footer { display: flex } .footer > * + * { margin-left: 8px } .apart > * + * { margin-top: 6px }';
  const own = await shown({ 'src.tsx': `${button}\nexport function App() { return <Footer><Button>Keep</Button><Button>Leave</Button></Footer>; }`, 'app.css': css });
  assert.deepEqual(own.said, []);
  assert.equal((own.screen.get({ testID: 'footer' }).style as { columnGap?: number }).columnGap, 8);
  assert.deepEqual(['Keep', 'Leave'].map((one) => own.look(one)['marginLeft'] ?? 0), [0, 0]);
  await own.screen.unmount();
  const handed = await shown({ 'src.tsx': `${button}\nexport function App() { return <Bare className="apart"><p>one</p><p>two</p></Bare>; }`, 'app.css': css });
  assert.deepEqual(handed.said, []);
  const gap = (handed.screen.get({ testID: 'bare' }).style as { rowGap?: number }).rowGap ?? 0;
  assert.equal(gap + Number(handed.look('two')['marginTop'] ?? 0), 6);
  await handed.screen.unmount();
});
