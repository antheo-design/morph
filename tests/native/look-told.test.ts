import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';
import { run, wordStyle } from './library-app.js';

/** Styles that ask what stands beside a component, or in what it is given, where only the place it is used in knows. */

const FIELD = `import { useState, type ComponentProps } from 'react';
function Input({ className, ...props }: ComponentProps<'input'>) { return <input className={'peer border ' + (className ?? '')} {...props} />; }
function Label({ className, ...props }: ComponentProps<'label'>) { return <label className={'peer-disabled:text-red-500 peer-focus:text-blue-500 ' + (className ?? '')} {...props} />; }
`;

test('peer-disabled and peer-focus of a label of its own ask the field of its own before it', needsKit, async () => {
  const screen = await run(`${FIELD}export function App() {
  const [off, setOff] = useState(false);
  return (
    <div>
      <div><Input aria-label="first" disabled={off} /><Label>First</Label></div>
      <div><input aria-label="second" className="peer" disabled={!off} /><Label>Second</Label></div>
      <div><Label>Alone</Label></div>
      <button onClick={() => setOff(!off)}>Turn</button>
    </div>
  );
}`);
  const colours = (): unknown[] => ['First', 'Second', 'Alone'].map((words) => wordStyle(screen, words)['color']);
  const [plain] = [wordStyle(screen, 'Alone')['color']];
  assert.deepEqual(screen.said.filter((line) => line.startsWith('warning')), []);
  assert.deepEqual(colours(), [plain, '#fb2c36', plain]);
  await screen.press('Turn');
  assert.deepEqual(colours(), ['#fb2c36', plain, plain]);
  await screen.unmount();
});

const NOTES = `import type { ReactNode } from 'react';
import './app.css';
function Item({ children }: { children?: ReactNode }) { return <p className="item">{children}</p>; }
function Note({ children }: { children?: ReactNode }) { return <p className="note">{children}</p>; }
`;

test('what stands after another component is told so by the place both are used in', needsKit, async () => {
  const { look, said, screen } = await shown({
    'src.tsx': `${NOTES}export function App() { return <div><Item>One</Item><Note>After</Note><Note>Second</Note><div><Note>Inside</Note></div></div>; }`,
    'app.css': '.item + .note { color: #ff0000; }',
  });
  assert.deepEqual(said, []);
  assert.deepEqual(['After', 'Second', 'Inside'].map((words) => look(words)['color']), ['#ff0000', '#000000', '#000000']);
  await screen.unmount();
});

test('has() of a box around what it is given is answered by each of its uses', needsKit, async () => {
  const { look, said, screen } = await shown({
    'src.tsx': `import { useState, type ReactNode } from 'react';
import './app.css';
function Card({ children }: { children?: ReactNode }) { return <div className="card">{children}</div>; }
function Foot({ children }: { children?: ReactNode }) { return <p data-slot="foot">{children}</p>; }
export function App() {
  const [on, setOn] = useState(false);
  return (
    <div>
      <Card><b>Plain</b></Card>
      <Card><b>Footed</b><Foot>foot</Foot></Card>
      <Card><b>Ticked</b><input type="checkbox" aria-label="tick" checked={on} onChange={(e) => setOn(e.target.checked)} /></Card>
    </div>
  );
}`,
    'app.css': '.card:has([data-slot="foot"]) { color: #ff0000; } .card:has(input:checked) { color: #0000ff; }',
  });
  assert.deepEqual(said, []);
  const colours = (): unknown[] => ['Plain', 'Footed', 'Ticked'].map((words) => look(words)['color']);
  assert.deepEqual(colours(), ['#000000', '#ff0000', '#000000']);
  await screen.press('tick');
  assert.deepEqual(colours(), ['#000000', '#ff0000', '#0000ff']);
  await screen.unmount();
});

test('has() hears what a part in another component is in, and whether a field there has the focus', needsKit, async () => {
  const screen = await run(`import type { ComponentProps } from 'react';
import * as Radio from '@radix-ui/react-radio-group';
function Item(props: ComponentProps<typeof Radio.Item>) { return <Radio.Item className="size-4 border" {...props}><Radio.Indicator className="size-2" /></Radio.Item>; }
function Choice({ className, ...props }: ComponentProps<'label'>) { return <label className={'flex has-data-[state=checked]:text-red-500 ' + (className ?? '')} {...props} />; }
function Group({ className, ...props }: ComponentProps<'div'>) { return <div className={'flex has-[[data-slot=control]:focus-visible]:text-blue-500 ' + (className ?? '')} {...props} />; }
function Control(props: ComponentProps<'input'>) { return <input data-slot="control" {...props} />; }
export function App() {
  return (
    <div>
      <Radio.Root defaultValue="a">
        <Choice><span>Plan A</span><Item value="a" aria-label="a" /></Choice>
        <Choice><span>Plan B</span><Item value="b" aria-label="b" /></Choice>
      </Radio.Root>
      <Group><span>Search</span><Control aria-label="words" /></Group>
    </div>
  );
}`);
  assert.deepEqual(screen.said.filter((line) => line.startsWith('warning')), []);
  const colour = (words: string): unknown => wordStyle(screen, words)['color'];
  const plain = colour('Search');
  assert.deepEqual(['Plan A', 'Plan B'].map(colour), ['#fb2c36', plain]);
  await screen.press('b');
  assert.deepEqual(['Plan A', 'Plan B'].map(colour), [plain, '#fb2c36']);
  await screen.focus('words');
  assert.equal(colour('Search'), '#2b7fff');
  await screen.blur();
  assert.equal(colour('Search'), plain);
  await screen.unmount();
});
