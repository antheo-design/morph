import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

// a Grid and a List put a box around each child, and a component may draw several elements there, or none

const read = (text: string): string => text.replace(/\s+/g, ' ').trim();

test('what a list with markers does not show has no marker, and the numbers go on without it', needsKit, async () => {
  const { screen, said } = await shown({ 'src.tsx': `import { useState } from 'react';
import './app.css';
function Extra({ on }: { on: boolean }) { const [name] = useState('Honey'); if (!on) return null; return <li>{name}</li>; }
function Rows({ names }: { names: string[] }) { return <>{names.map((name) => <li key={name}>{name}</li>)}</>; }
export function App() {
  const [on, setOn] = useState(false);
  return <div><ol>{on && <li>Kettle</li>}<Extra on={on} /><><li>Water</li><li>Tea</li></><Rows names={['Milk', 'Sugar']} /></ol><button onClick={() => setOn(!on)}>Turn</button></div>;
}`, 'app.css': '* { margin: 0 }' });
  assert.deepEqual(said, []);
  assert.equal(read(screen.text()), '1. Water 2. Tea 3. Milk 4. Sugar Turn');
  await screen.press('Turn');
  assert.equal(read(screen.text()), '1. Kettle 2. Honey 3. Water 4. Tea 5. Milk 6. Sugar Turn');
  await screen.press('Turn');
  assert.equal(read(screen.text()), '1. Water 2. Tea 3. Milk 4. Sugar Turn');
  await screen.unmount();
});

const PAIRS = `import { useState, type ReactNode } from 'react';
import './app.css';
const Pair = ({ name, value }: { name: string; value: string }) => <><span>{name}</span><b>{value}</b></>;
function Maybe({ on, name }: { on: boolean; name: string }) { if (!on) return null; return <Pair name={name} value="yes" />; }
const Facts = ({ children }: { children: ReactNode }) => <div className="facts">{children}</div>;`;

test('each element a component draws in a grid has a cell of its own, and nothing has none', needsKit, async () => {
  const { screen, said, around } = await shown({ 'src.tsx': `${PAIRS}
export function App() {
  const [on, setOn] = useState(false);
  return <div><Facts><Maybe on={on} name="First" /><Pair name="Name" value="Ada" /><Pair name="Born" value="1815" /></Facts><button onClick={() => setOn(true)}>Turn</button></div>;
}`, 'app.css': '.facts { display: grid; grid-template-columns: 1fr 1fr; }' });
  assert.deepEqual(said, []);
  const cells = (): string[] => {
    const found: string[] = [];
    const visit = (all: ReturnType<typeof screen.tree>[number]['children']): void => all.forEach((one) => typeof one !== 'string' && (one.style['width'] === '50%' ? found.push(read(one.text)) : visit(one.children)));
    visit(screen.tree());
    return found;
  };
  assert.deepEqual(cells(), ['Name', 'Ada', 'Born', '1815']);
  assert.equal(around('Ada')['width'], '50%');
  await screen.press('Turn');
  assert.deepEqual(cells(), ['First', 'yes', 'Name', 'Ada', 'Born', '1815']);
  await screen.unmount();
});

test('what a component draws side by side is one line of text in a block, and items of their own in a flex box', needsKit, async () => {
  const of = async (display: string): Promise<{ said: string[]; texts: string[] }> => {
    const { screen, said } = await shown({ 'src.tsx': `${PAIRS.replace(/^function Maybe.*$/m, '')}\nexport function App() { return <Facts><Pair name="Name" value="Ada" /></Facts>; }`, 'app.css': `.facts { display: ${display}; gap: 8px }` });
    const texts: string[] = [];
    const visit = (all: ReturnType<typeof screen.tree>[number]['children']): void => all.forEach((one) => typeof one !== 'string' && (one.type === 'Text' ? texts.push(one.text) : visit(one.children)));
    visit(screen.tree());
    await screen.unmount();
    return { said, texts };
  };
  assert.deepEqual(await of('block'), { said: [], texts: ['NameAda'] });
  assert.deepEqual(await of('flex'), { said: [], texts: ['Name', 'Ada'] });
});

test('several elements of a component with hooks have one cell of a grid, and that is told', needsKit, async () => {
  const { said } = await shown({ 'src.tsx': `import { useState } from 'react';
import './app.css';
function Counter() { const [n, setN] = useState(0); return <><i>{n}</i><button onClick={() => setN(n + 1)}>more</button></>; }
export function App() { return <div className="facts"><Counter /><p>end</p></div>; }`, 'app.css': '.facts { display: grid; grid-template-columns: 1fr 1fr; }' });
  assert.equal(said.length, 1);
  assert.match(said[0] ?? '', /^native-grid: <Counter> draws several elements where it stands here/);
});

test('a component that hands its props to a grid lays them out in it, and each child has its cell', needsKit, async () => {
  const { screen, said } = await shown({ 'src.tsx': `import type { ComponentProps, ReactNode } from 'react';
import './app.css';
function Cards({ className, ...props }: ComponentProps<'div'>) { return <div className={'cards ' + (className ?? '')} {...props} />; }
const Plain = (props: ComponentProps<'section'>) => <section className="cards" {...props} />;
const Held = ({ children }: { children: ReactNode }) => <div className="cards">{children}</div>;
export function App() { return <div><Cards data-testid="cards"><p>one</p>two</Cards><Plain data-testid="plain"><p>three</p></Plain><Held><p>four</p><p>five</p></Held></div>; }`, 'app.css': '.cards { display: grid; grid-template-columns: 1fr 1fr; row-gap: 6px }' });
  assert.deepEqual(said, []);
  const cells: string[] = [];
  let gaps = 0;
  const visit = (all: ReturnType<typeof screen.tree>[number]['children']): void => all.forEach((one) => {
    if (typeof one === 'string') return;
    if (one.style['rowGap'] === 6) gaps++;
    if (one.style['width'] === '50%') cells.push(read(one.text));
    else visit(one.children);
  });
  visit(screen.tree());
  assert.deepEqual([cells, gaps], [['one', 'two', 'three', 'four', 'five'], 3]);
});

test('words and an element that a flex box is handed are items of their own', needsKit, async () => {
  const { screen, look } = await shown({ 'src.tsx': `import type { ReactNode } from 'react';
const Row = ({ children }: { children: ReactNode }) => <div style={{ display: 'flex', gap: 8 }}>{children}</div>;
export function App() { return <Row>Hello <b>you</b></Row>; }` });
  assert.equal(look('Hello')['fontWeight'] ?? '400', '400');
  assert.equal(look('you')['fontWeight'], '700');
  assert.equal(screen.tree().flatMap((one) => one.children).length, 2);
});

test('a grid that hangs on what its component is handed has its columns where a use hands that, and the cell a component asks for', needsKit, async () => {
  const { screen, said, code } = await shown({ 'src.tsx': `import { useState, type ComponentProps } from 'react';
import './app.css';
function Head({ className, ...props }: ComponentProps<'header'>) { return <header className={'head ' + (className ?? '')} {...props} />; }
function Action({ className, ...props }: ComponentProps<'div'>) { return <div data-slot="action" className={'action ' + (className ?? '')} {...props} />; }
const Outer = (props: ComponentProps<'header'>) => <Head {...props} />;
export function App() {
  const [on, setOn] = useState(false);
  return <div><Head data-testid="plain"><p>Title</p><p>Words</p></Head><Outer data-testid="full"><p>Title</p><p>Words</p><Action>Go</Action></Outer><Head data-testid="some"><p>Title</p>{on && <Action>Later</Action>}</Head><button onClick={() => setOn(true)}>Turn</button></div>;
}`, 'app.css': '.head { display: grid; row-gap: 8px } .head:has([data-slot="action"]) { grid-template-columns: 1fr auto; } .action { grid-column-start: 2; grid-row: 1 / span 2; }' });
  assert.deepEqual(said, []);
  assert.match(code, /<Cell rows=\{2\} column=\{2\} row=\{1\}>\s*<Action>Go/);
  const hasColumns = (testID: string): boolean => {
    // in one column every cell is as wide as the grid
    let has = true;
    const visit = (all: ReturnType<typeof screen.tree>[number]['children']): void => all.forEach((one) => typeof one !== 'string' && (one.style['width'] === '100%' ? (has = false) : visit(one.children)));
    visit(screen.get({ testID }).children);
    return has;
  };
  assert.deepEqual(['plain', 'full', 'some'].map(hasColumns), [false, true, false]);
  await screen.press('Turn');
  assert.deepEqual(['plain', 'full', 'some'].map(hasColumns), [false, true, true]);
  await screen.unmount();
});

test('what a grid in a component is handed says there how much of it each covers', needsKit, async () => {
  const { said, screen } = await shown({ 'src.tsx': `import type { ComponentProps, ReactNode } from 'react';
import './app.css';
const Cards = ({ children }: { children: ReactNode }) => <div className="cards">{children}</div>;
const Wide = ({ isWide, ...props }: ComponentProps<'p'> & { isWide?: boolean }) => <p className={isWide ? 'wide' : ''} {...props} />;
export function App() { return <Cards><p className="wide">one</p><p>two</p><Wide isWide>three</Wide><Wide>four</Wide></Cards>; }`, 'app.css': '.cards { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; } .wide { grid-column: span 3; }' });
  assert.deepEqual(said, []);
  const widths: string[] = [];
  const visit = (all: ReturnType<typeof screen.tree>[number]['children']): void => all.forEach((one) => typeof one !== 'string' && (typeof one.style['width'] === 'string' ? widths.push(`${read(one.text)} ${one.style['width']}`) : visit(one.children)));
  visit(screen.tree());
  assert.deepEqual(widths, ['one 75%', 'two 25%', 'three 75%', 'four 25%']);
});

test('words that come with the props of a component take as many lines as its class says', needsKit, async () => {
  const { screen, said } = await shown({ 'src.tsx': `import type { ComponentProps } from 'react';
import './app.css';
const Name = (props: ComponentProps<'div'>) => <div className="cut" {...props} />;
const Action = ({ className, ...props }: ComponentProps<'button'>) => <button className={'cut ' + (className ?? '')} {...props} />;
export function App() { return <div><Name>A long name</Name><Action>A long action</Action></div>; }`, 'app.css': '.cut { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }' });
  assert.deepEqual(said, []);
  const lines = new Map<string, unknown>();
  const visit = (all: ReturnType<typeof screen.tree>[number]['children']): void => all.forEach((one) => typeof one !== 'string' && (one.type === 'Text' ? lines.set(one.text, one.props['numberOfLines']) : visit(one.children)));
  visit(screen.tree());
  assert.deepEqual([...lines], [['A long name', 1], ['A long action', 1]]);
});

test('a label whose class asks for a box that is ticked in it hears that from where it is used', needsKit, async () => {
  const { screen, said } = await shown({ 'src.tsx': `import { useState, type ComponentProps } from 'react';
import './app.css';
const Choice = ({ className, ...props }: ComponentProps<'label'>) => <label className={'choice ' + (className ?? '')} {...props} />;
const Box = ({ children, ...props }: ComponentProps<'div'>) => <div className="choice" {...props}>{children}</div>;
export function App() {
  const [on, setOn] = useState(false);
  return <div><Choice data-testid="tea"><input type="checkbox" aria-label="Tea" checked={on} onChange={() => setOn(!on)} />Tea</Choice><Choice data-testid="milk"><input type="checkbox" disabled />Milk</Choice><Box data-testid="box"><button disabled>Off</button></Box><Box data-testid="none">Words</Box></div>;
}`, 'app.css': '.choice:has(:checked) { background: #0000ff } .choice:has(:disabled) { opacity: 0.5 }' });
  assert.deepEqual(said, []);
  const of = (testID: string): unknown[] => [screen.get({ testID }).style['backgroundColor'], screen.get({ testID }).style['opacity']];
  assert.deepEqual([of('tea'), of('milk')], [[undefined, undefined], [undefined, 0.5]]);
  assert.deepEqual([of('box')[1], of('none')[1]], [0.5, undefined]);
  await screen.press({ role: 'checkbox', name: 'Tea' });
  assert.deepEqual([of('tea'), of('milk')], [['#0000ff', undefined], [undefined, 0.5]]);
  await screen.unmount();
});
