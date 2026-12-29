import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { run, wordStyle } from './library-app.js';

/** A box whose text style comes and goes is one box all the while: what is in it keeps its state. */

test('what is in a box keeps its state when the box takes or drops a text colour', needsKit, async () => {
  const screen = await run(`
import { useState, type ReactNode } from 'react';
function Count() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>count {count}</button>;
}
function Panel({ className, children }: { className?: string; children: ReactNode }) { return <div className={className}>{children}</div>; }
export function App() {
  const [isOn, setOn] = useState(false);
  return (
    <div>
      <button onClick={() => setOn(!isOn)}>mark</button>
      <Panel className={isOn ? 'text-red-500 font-bold' : undefined}><p>words</p><Count /></Panel>
    </div>
  );
}`);
  await screen.press('count 0');
  await screen.press('count 1');
  const before = wordStyle(screen, 'words').color;
  await screen.press('mark');
  assert.match(screen.text(), /count 2/);
  assert.notEqual(wordStyle(screen, 'words').color, before, 'the colour did come');
  await screen.press('mark');
  assert.match(screen.text(), /count 2/);
  await screen.unmount();
});
