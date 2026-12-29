import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { run, wordStyle, type Ran } from './library-app.js';

/** Where an absolute box without a place stands, and how classes that come at run time look and move. */

const loud = (screen: Ran): string[] => screen.said.filter((one) => !one.startsWith('info'));
const topOf = (screen: Ran, id: string): { inStatic: boolean } => {
  let inStatic = false;
  const walk = (of: ReturnType<Ran['tree']>, height: unknown): void => {
    for (const one of of) {
      if (one.props.testID === id) inStatic = one.style.top === undefined && height === undefined;
      walk(one.children.filter((child) => typeof child !== 'string'), one.style.top);
    }
  };
  walk(screen.tree(), undefined);
  return { inStatic };
};

test('a menu that is absolute without a top opens under its button', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
export function App() {
  const [isOpen, setOpen] = useState(false);
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(!isOpen)}>Menu</button>
      {isOpen && <div data-testid="items" className="absolute right-0 mt-2 w-56 bg-white">Items</div>}
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  await screen.press('Menu');
  assert.match(screen.text(), /Items/);
  assert.ok(topOf(screen, 'items').inStatic, 'nothing pulls it over the button');
  await screen.unmount();
});

test('a button takes the size, the place and the text colour of classes that a use brings', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
function Button({ className, children, onClick }: { className?: string; children: string; onClick?: () => void }) {
  return <button className={'flex text-sm text-black transition-all ' + (className ?? '')} onClick={onClick}>{children}</button>;
}
export function App() {
  const [isOn, setOn] = useState(false);
  return <div><Button onClick={() => setOn(!isOn)} className={isOn ? 'h-6 text-gray-500' : 'h-8'}>go</Button></div>;
}`);
  assert.deepEqual(loud(screen), []);
  const { height } = screen.find({ role: 'button' })!.style;
  const { color } = wordStyle(screen, 'go');
  assert.equal(height, 32);
  await screen.press('go');
  await screen.advance(600);
  assert.equal(screen.find({ role: 'button' })!.style.height, 24);
  assert.notEqual(wordStyle(screen, 'go').color, color);
  await screen.unmount();
});
