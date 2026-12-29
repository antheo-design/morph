import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { run, wordStyle, type Ran } from './library-app.js';

/** The parts of a library are laid out, worded and dressed as the elements they draw on the page. */

const loud = (screen: Ran): string[] => screen.said.filter((one) => !one.startsWith('info'));
const app = (imports: string, body: string, before = ''): string => `
import { useState } from 'react';
${imports}
export function App() {
  ${before}
  return (${body});
}`;

test('buttons of a library stand in one line as plain buttons do', needsKit, async () => {
  const screen = await run(app(`import * as Dialog from '@radix-ui/react-dialog';`, `
    <div>
      <div data-testid="plain"><button className="px-4">One</button><button className="px-4">Two</button></div>
      <Dialog.Root><div data-testid="parts"><Dialog.Trigger className="px-4">Three</Dialog.Trigger><Dialog.Close className="px-4">Four</Dialog.Close></div></Dialog.Root>
    </div>`));
  assert.deepEqual(loud(screen), []);
  const line = (id: string): unknown[] => { const { style } = screen.find({ testID: id })!; return [style.flexDirection, style.flexWrap, style.alignItems]; };
  assert.deepEqual(line('parts'), line('plain'));
  assert.equal(line('parts')[0], 'row');
  await screen.unmount();
});

test('what a portal draws takes no text style from where it is written, and a popover without one does', needsKit, async () => {
  const screen = await run(app(`import * as Dialog from '@radix-ui/react-dialog';
import * as Popover from '@radix-ui/react-popover';
import { createPortal } from 'react-dom';`, `
    <div className="text-xs font-bold text-blue-500">
      <p>around</p>
      <Dialog.Root><Dialog.Trigger>Ask</Dialog.Trigger><Dialog.Portal><Dialog.Content className="bg-white"><Dialog.Title>Sure</Dialog.Title><p>in a dialog</p><Dialog.Close>Done</Dialog.Close></Dialog.Content></Dialog.Portal></Dialog.Root>
      <Popover.Root><Popover.Trigger>Hint</Popover.Trigger><Popover.Content><p>in a popover</p></Popover.Content></Popover.Root>
      <button onClick={() => setOpen(true)}>Layer</button>
      {isOpen && createPortal(<div className="fixed inset-0"><p>in a portal</p></div>, document.body)}
    </div>`, 'const [isOpen, setOpen] = useState(false);'));
  assert.deepEqual(loud(screen), []);
  const blue = wordStyle(screen, 'around').color;
  await screen.press('Hint');
  assert.equal(wordStyle(screen, 'in a popover').color, blue);
  await screen.back();
  await screen.press('Ask');
  const inDialog = wordStyle(screen, 'in a dialog');
  assert.notEqual(inDialog.color, blue);
  assert.notEqual(inDialog.fontWeight, '700');
  await screen.press('Done');
  await screen.press('Layer');
  assert.notEqual(wordStyle(screen, 'in a portal').color, blue);
  await screen.unmount();
});

test('a link of a router in a sentence is words of it, and opens', needsKit, async () => {
  const screen = await run(app(`import Link from 'next/link';`, `
    <p className="text-sm">You agree to our <Link href="/terms" className="font-bold underline">Terms</Link> and more.</p>`));
  assert.deepEqual(loud(screen), []);
  assert.match(screen.text(), /You agree to our Terms and more\./, 'one paragraph');
  assert.equal(wordStyle(screen, 'Terms').textDecorationLine, 'underline');
  await screen.press('Terms');
  assert.ok(screen.calls.some((call) => JSON.stringify(call.args).includes('/terms')), JSON.stringify(screen.calls));
  await screen.unmount();
});

test('truncate and line-clamp on a part cut its words', needsKit, async () => {
  const screen = await run(app(`import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';`, `
    <div className="w-20">
      <Link href="/x" className="block truncate">A long title of a page</Link>
      <Dialog.Root><Dialog.Trigger className="line-clamp-2">Two lines of a long trigger</Dialog.Trigger></Dialog.Root>
    </div>`));
  assert.deepEqual(loud(screen), []);
  const lines = (words: string): unknown => { const text = screen.findAll({ text: words }).find((one) => one.type === 'Text'); return text?.props.numberOfLines; };
  assert.equal(lines('A long title of a page'), 1);
  assert.equal(lines('Two lines of a long trigger'), 2);
  await screen.unmount();
});

test('a line drawn with ::after on a tab, and columns of its content, are drawn on the parts', needsKit, async () => {
  const screen = await run(app(`import * as Tabs from '@radix-ui/react-tabs';`, `
    <Tabs.Root defaultValue="a">
      <Tabs.List className="flex">
        <Tabs.Trigger value="a" className="relative px-4 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-black after:opacity-0 data-[state=active]:after:opacity-100">One</Tabs.Trigger>
        <Tabs.Trigger value="b" className="relative px-4 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-black after:opacity-0 data-[state=active]:after:opacity-100">Two</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="a" className="grid grid-cols-2 gap-4"><div data-testid="wide" className="col-span-2">A</div><div>B</div><div>C</div></Tabs.Content>
      <Tabs.Content value="b">second</Tabs.Content>
    </Tabs.Root>`));
  assert.deepEqual(loud(screen), []);
  const isLined = (name: string): boolean => screen.find({ role: 'tab', name })!.children.some((child) => typeof child !== 'string' && child.style.height === 2 && child.style.opacity !== 0);
  assert.deepEqual([isLined('One'), isLined('Two')], [true, false]);
  await screen.press({ role: 'tab', name: 'Two' });
  assert.deepEqual([isLined('One'), isLined('Two')], [false, true]);
  assert.match(screen.text(), /second/);
  await screen.unmount();
});

test('the text style of a select reaches the value in it, and a placeholder has its own', needsKit, async () => {
  const screen = await run(app(`import * as Select from '@radix-ui/react-select';`, `
    <Select.Root>
      <Select.Trigger className="text-sm text-green-500 data-[placeholder]:text-gray-500"><Select.Value placeholder="Pick" /></Select.Trigger>
      <Select.Portal><Select.Content className="bg-white"><Select.Viewport><Select.Item value="a"><Select.ItemText>Apple</Select.ItemText></Select.Item></Select.Viewport></Select.Content></Select.Portal>
    </Select.Root>`));
  assert.deepEqual(loud(screen), []);
  const before = wordStyle(screen, 'Pick');
  assert.equal(before.fontSize, 14);
  await screen.press('Pick');
  await screen.press('Apple');
  await screen.advance(400);
  const after = wordStyle(screen, 'Apple');
  assert.equal(after.fontSize, 14);
  assert.notEqual(after.color, before.color);
  await screen.unmount();
});

test('a popover is as wide as the words of its classes say about its trigger', needsKit, async () => {
  const screen = await run(app(`import * as Popover from '@radix-ui/react-popover';`, `
    <Popover.Root>
      <Popover.Trigger>Open</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="w-[calc(var(--radix-popover-trigger-width)+8px)] bg-white p-0"><p>inside</p></Popover.Content>
      </Popover.Portal>
    </Popover.Root>`));
  assert.deepEqual(loud(screen), []);
  await screen.press('Open');
  const box = screen.findAll({ role: 'dialog' }).at(-1)!;
  assert.equal(typeof box.style.width, 'number', JSON.stringify(box.style));
  await screen.unmount();
});

test('the content of an accordion folds, and what leaves is gone when it has left', needsKit, async () => {
  const screen = await run(app(`import * as A from '@radix-ui/react-accordion';
import * as T from '@radix-ui/react-dialog';`, `
    <div>
      <A.Root type="single" collapsible>
        <A.Item value="a"><A.Header><A.Trigger>Is it?</A.Trigger></A.Header><A.Content className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down"><div>Yes</div></A.Content></A.Item>
      </A.Root>
      <T.Root><T.Trigger>Open</T.Trigger><T.Portal><T.Content className="bg-white duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0"><T.Title>Box</T.Title><T.Close>Done</T.Close></T.Content></T.Portal></T.Root>
    </div>`));
  await screen.press('Is it?');
  assert.match(screen.text(), /Yes/);
  await screen.press('Is it?');
  await screen.advance(1000);
  assert.doesNotMatch(screen.text(), /Yes/);
  await screen.press('Open');
  assert.match(screen.text(), /Box/);
  await screen.press('Done');
  await screen.advance(1000);
  assert.doesNotMatch(screen.text(), /Box/);
  await screen.unmount();
});

test('an element in a part keeps its own handler, its classes and the state of the part', needsKit, async () => {
  const screen = await run(app(`import * as Dialog from '@radix-ui/react-dialog';`, `
    <Dialog.Root>
      <p>pressed {count}</p>
      <Dialog.Trigger asChild className="p-2"><button className="bg-white data-[state=open]:bg-red-500" onClick={() => setCount(count + 1)}>Ask</button></Dialog.Trigger>
      <Dialog.Content><Dialog.Title>Sure</Dialog.Title></Dialog.Content>
    </Dialog.Root>`, 'const [count, setCount] = useState(0);'));
  assert.deepEqual(loud(screen), []);
  const look = (): Record<string, unknown> => screen.find({ role: 'button', name: 'Ask' })!.style;
  assert.equal(look().padding, 8);
  const { backgroundColor } = look();
  await screen.press('Ask');
  assert.match(screen.text(), /pressed 1/);
  assert.match(screen.text(), /Sure/);
  assert.notEqual(look().backgroundColor, backgroundColor);
  await screen.unmount();
});

test('a dialog, and a component that only listens, stay where they stand beside a button or in a sentence', needsKit, async () => {
  const screen = await run(`
import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
let seen = 0;
function Listens() {
  useEffect(() => { seen += 1; }, []);
  return null;
}
export function App() {
  const [isOpen, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>Ask</button>
      <Dialog.Root open={isOpen} onOpenChange={setOpen}><Dialog.Portal><Dialog.Content><Dialog.Title>Sure</Dialog.Title></Dialog.Content></Dialog.Portal></Dialog.Root>
      <div><button onClick={() => setOpen(isOpen)}>count</button> <Listens /></div>
      <p>words <Dialog.Root open={isOpen}><Dialog.Content><Dialog.Title>Second</Dialog.Title></Dialog.Content></Dialog.Root></p>
      <button onClick={() => console.log('heard', seen)}>Say</button>
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  await screen.press('Say');
  assert.ok(screen.log.some((line) => /heard 1/.test(line.text)), JSON.stringify(screen.log));
  await screen.press('Ask');
  assert.match(screen.text(), /Sure/);
  assert.match(screen.text(), /Second/);
  await screen.unmount();
});

test('the parts of a drawer of vaul are the elements they draw, and stand in a layer', needsKit, async () => {
  const screen = await run(`
import { Drawer } from 'vaul';
export function App() {
  return (
    <div>
      <Drawer.Root>
        <Drawer.Trigger className="px-4">Open</Drawer.Trigger><button>Beside</button>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 bg-black/40" />
          <Drawer.Content className="fixed right-0 bottom-0 left-0 bg-white"><Drawer.Title>Share</Drawer.Title><Drawer.Close>Done</Drawer.Close></Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </div>
  );
}`);
  assert.deepEqual(loud(screen), []);
  assert.equal(screen.tree()[0]!.style.flexDirection, 'row', 'the two buttons are in a line');
  await screen.press('Open');
  assert.match(screen.text(), /Share/);
  await screen.press('Done');
  await screen.advance(1000);
  assert.doesNotMatch(screen.text(), /Share/);
  await screen.unmount();
});

test('a select, a checkbox and a slider are called what their label says', needsKit, async () => {
  const screen = await run(app(`import * as Select from '@radix-ui/react-select';
import * as Checkbox from '@radix-ui/react-checkbox';
import * as Slider from '@radix-ui/react-slider';
import { Label } from '@radix-ui/react-label';`, `
    <div>
      <Label htmlFor="kit">Framework</Label>
      <Select.Root defaultValue="a"><Select.Trigger id="kit"><Select.Value /></Select.Trigger><Select.Content><Select.Item value="a"><Select.ItemText>Next</Select.ItemText></Select.Item></Select.Content></Select.Root>
      <Checkbox.Root id="terms"><Checkbox.Indicator>x</Checkbox.Indicator></Checkbox.Root><label htmlFor="terms">I agree</label>
      <label htmlFor="volume">Volume</label><Slider.Root id="volume" defaultValue={[30]}><Slider.Track><Slider.Range /></Slider.Track><Slider.Thumb /></Slider.Root>
    </div>`));
  assert.deepEqual(loud(screen), []);
  const called = (role: string): unknown[] => { const { name, value } = screen.get({ role }); return [name, value]; };
  assert.deepEqual(called('combobox'), ['Framework', 'Next']);
  assert.equal(called('checkbox')[0], 'I agree');
  assert.deepEqual(called('slider'), ['Volume', 30]);
  await screen.unmount();
});
