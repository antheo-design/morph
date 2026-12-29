import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { checked, run, said, wordStyle, type Ran } from './library-app.js';
import { HEAD, LAMP, MENU, SEARCH, TASKS } from './ui-sdk-apps.js';

/**
 * Components on UI SDK: the behaviour is a primitive over its core, and `createParts` renders it. The apps here are small
 * ones of our own with the shapes such components have: parts that take a button of their own, keys, items, layers.
 */

/** What the app said, in order. */
const heard = (screen: Ran): string[] => screen.log.map((line) => line.text);

test('a part is drawn with what its primitive says and hears a press', needsKit, async () => {
  const screen = await run(`${HEAD}${LAMP}
export function App() {
  return (
    <Lamp.Root className="p-4" onOnChange={(on, { reason }) => console.log('on', on, reason)}>
      <Lamp.Control className="group h-6 bg-gray-300 text-white data-[on]:bg-green-500 data-[mode]:border-2 data-[mode=lit]:opacity-50" onClick={() => console.log('mine first')}>
        Lamp <span className="group-data-[mode=lit]:text-red-500">switch</span>
      </Lamp.Control>
      <Lamp.Note>It is lit</Lamp.Note>
    </Lamp.Root>
  );
}`);
  assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), []);
  const control = screen.get({ role: 'switch' });
  assert.match(screen.print(), /switch "Lamp switch".*checked=false/);
  assert.equal(control.style.backgroundColor, '#d1d5dc');
  assert.equal(wordStyle(screen, 'switch').color, '#ffffff');
  assert.equal(screen.find({ text: 'It is lit' }), null);
  await screen.press({ role: 'switch' });
  assert.deepEqual(heard(screen), ['mine first', 'on true press']);
  assert.equal(screen.get({ role: 'switch' }).style.backgroundColor, '#00c950');
  assert.match(screen.print(), /switch "Lamp switch".*checked=true/);
  // any attribute its primitive gives it can be asked for, by the part's own classes and by those inside it
  assert.deepEqual([control.style.borderWidth, control.style.opacity ?? 1, screen.get({ role: 'switch' }).style.opacity], [2, 1, 0.5]);
  assert.equal(wordStyle(screen, 'switch').color, '#fb2c36');
  assert.ok(screen.find({ text: 'It is lit' }));
  await screen.unmount();
});

test('an owner holds the value, says no, and prevents what the part does', needsKit, async () => {
  const screen = await run(`${HEAD}${LAMP}
export function App() {
  const [on, setOn] = useState(false);
  const [locked, setLocked] = useState(false);
  return (
    <StrictMode>
      <Lamp.Root on={on} onOnChange={(next) => { console.log('asked', next); if (next !== on && !(on && locked)) setOn(next); }}>
        <Lamp.Control onClick={(event) => { if (locked && !on) event.preventDefault(); }}>Lamp</Lamp.Control>
        <Lamp.Note>It is lit</Lamp.Note>
      </Lamp.Root>
      <button onClick={() => setLocked(!locked)}>Lock</button>
    </StrictMode>
  );
}`);
  const isLit = (): boolean => screen.find({ text: 'It is lit' }) !== null;
  await screen.press({ role: 'switch' });
  assert.ok(isLit());
  await screen.press({ role: 'button', name: 'Lock' });
  await screen.press({ role: 'switch' });
  // it asked, and its owner said no
  assert.ok(isLit());
  await screen.press({ role: 'button', name: 'Lock' });
  await screen.press({ role: 'switch' });
  assert.ok(!isLit());
  await screen.press({ role: 'button', name: 'Lock' });
  await screen.press({ role: 'switch' });
  // the owner's own handler ran first and the part was skipped
  assert.ok(!isLit());
  assert.deepEqual(heard(screen), ['asked true', 'asked false', 'asked false']);
  await screen.unmount();
});

test('an agent finds what is on the screen and its actions press the real buttons', needsKit, async () => {
  const screen = await run(`${HEAD}${TASKS}
const agent = createAgent();
export function App() {
  const [tasks, setTasks] = useState<Task[]>([{ id: 'a', label: 'Water plants', done: false }, { id: 'b', label: 'Post letter', done: false }]);
  const flip = (id: string) => setTasks((all) => all.map((one) => (one.id === id ? { ...one, done: !one.done } : one)));
  const ask = async () => {
    const [found] = agent.snapshot();
    console.log(found?.component, found?.actions.join());
    const good = await agent.act({ steps: [{ ref: found?.ref ?? '', action: 'finish', args: ['Post letter'] }] });
    console.log('good', good.ok, good.error?.message ?? '');
    const bad = await agent.act({ steps: [{ ref: found?.ref ?? '', action: 'finish', args: ['Nothing'] }] });
    console.log('bad', bad.ok, bad.error?.message);
    console.log(typeof document);
  };
  return (
    <div>
      <Tasks.Root tasks={tasks} render={<ul className="list" />}>
        {tasks.map((task) => (
          <li key={task.id}>
            <Tasks.Tick value={task.id} render={<button className="text-red-500" aria-label={task.label} onClick={() => { console.log('ticked', task.id); flip(task.id); }}>{task.done ? 'Done' : 'Open'}</button>} />
          </li>
        ))}
      </Tasks.Root>
      <button onClick={() => void ask()}>Ask</button>
    </div>
  );
}`);
  assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), []);
  await screen.press({ role: 'button', name: 'Water plants' });
  assert.ok(screen.find({ text: 'Done' }));
  assert.equal(wordStyle(screen, 'Done').color, '#fb2c36');
  await screen.press({ role: 'button', name: 'Ask' });
  await screen.advance(3000);
  assert.deepEqual(heard(screen), ['ticked a', 'tasks finish', 'ticked b', 'good true ', 'bad false No task "Nothing".', 'undefined']);
  assert.equal(screen.find({ text: 'Open' }), null);
  await screen.unmount();
});

test('a function that components call as well is given the element of the phone by a primitive', needsKit, async () => {
  const files = { 'press.ts': `export function pressRow(root: Element | null | undefined) {
  const row = root?.querySelector<HTMLElement>('.row');
  if (!row) throw new Error('No row.');
  row.click();
}`, 'App.tsx': `${HEAD}import { pressRow } from './press';
const box = definePrimitive({
  name: 'box',
  state: () => ({}),
  api: (context) => ({ go: () => pressRow(context.element('root')) }),
  slots: (slot) => ({ root: slot({}) }),
  agent: { actions: ['go'] },
});
const Box = createParts(box, { root: 'div' });
const agent = createAgent();
export function App() {
  const own = useRef<HTMLDivElement>(null);
  const ask = async () => {
    const [found] = agent.snapshot();
    const did = await agent.act({ steps: [{ ref: found?.ref ?? '', action: 'go' }] });
    console.log(did.ok, did.error?.message ?? '');
  };
  return (
    <div>
      <Box.Root><button className="row" onClick={() => console.log('pressed')}>Row</button></Box.Root>
      <div ref={own}><button className="row" onClick={() => console.log('mine')}>Mine</button></div>
      <button onClick={() => void ask()}>Ask</button>
      <button onClick={() => pressRow(own.current)}>Own</button>
    </div>
  );
}` };
  const screen = await run(files);
  assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), []);
  await screen.press({ role: 'button', name: 'Ask' });
  await screen.advance(3000);
  await screen.press({ role: 'button', name: 'Own' });
  assert.deepEqual(heard(screen), ['pressed', 'true ', 'mine']);
  await screen.unmount();
  assert.deepEqual((await checked(files)).diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), []);
});

test('a menu closes with a press outside, a choice and the back button, and the focus goes back', needsKit, async () => {
  const screen = await run(`${HEAD}${MENU}
export function App() {
  const first = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex-1">
      <Menu.Root onOpenChange={(open, { reason }) => console.log(open ? 'open' : 'closed', reason)}>
        <Menu.Trigger ref={first}>File</Menu.Trigger>
        <Menu.Content className="absolute data-[side=bottom]:mt-2">
          {['New', 'Save'].map((name) => <Menu.Item key={name} value={name} onClick={() => console.log('chose', name)}>{name}</Menu.Item>)}
        </Menu.Content>
      </Menu.Root>
      <button onClick={() => console.log('has', first.current !== null)}>Ref</button>
    </div>
  );
}`, { phone: { platform: 'android' } });
  assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), []);
  const isOpen = (): boolean => screen.find({ role: 'menu' }) !== null;
  const trigger = { role: 'button', name: 'File' } as const;
  await screen.press({ role: 'button', name: 'Ref' });
  assert.ok(!isOpen());
  assert.equal(screen.find({ testID: 'outside-press' }), null);
  await screen.press(trigger);
  assert.ok(isOpen());
  assert.equal(screen.get({ role: 'menu' }).style.marginTop, 8);
  await screen.press({ role: 'menuitem', name: 'Save' });
  await screen.press({ testID: 'outside-press' });
  assert.ok(!isOpen());
  assert.equal(screen.find({ testID: 'outside-press' }), null);
  await screen.press(trigger);
  // the back button is this menu's Escape, and the screen does not go back with it
  assert.equal(await screen.back(), true);
  assert.ok(!isOpen());
  assert.equal(await screen.back(), false);
  assert.deepEqual(heard(screen), ['has true', 'open trigger-press', 'chose Save', 'closed outside-press', 'focus was inside false', 'open trigger-press', 'closed escape-key', 'focus was inside false']);
  await screen.unmount();
});

test('a field is typed in, hears its keys and is emptied by its primitive', needsKit, async () => {
  for (const field of ['<Search.Field aria-label="Find" className="text-lg text-red-500" />', '<Search.Field render={<input aria-label="Find" className="text-lg text-red-500" />} />']) {
    const screen = await run(`${HEAD}${SEARCH}
export function App() {
  return (
    <Search.Root onQueryChange={(query) => console.log('query', query)} onPick={(query) => console.log('pick', query)}>
      ${field}
      <Search.Clear>x</Search.Clear>
    </Search.Root>
  );
}`);
    assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), [], field);
    assert.equal(screen.find({ role: 'button', name: 'Clear' }), null);
    await screen.type({ role: 'textbox', name: 'Find' }, 'tea');
    assert.equal(screen.get({ role: 'textbox', name: 'Find' }).props.value, 'tea', field);
    assert.equal(screen.get({ role: 'textbox', name: 'Find' }).style.color, '#fb2c36', field);
    await screen.submit({ role: 'textbox', name: 'Find' });
    await screen.press({ role: 'button', name: 'Clear' });
    assert.equal(screen.get({ role: 'textbox', name: 'Find' }).props.value, '', field);
    assert.deepEqual(heard(screen), ['query t', 'query te', 'query tea', 'pick tea', 'query '], field);
    await screen.unmount();
  }
});

test('only the code of a primitive has a page: a component is told what a phone does not answer, and of the ready parts', needsKit, async () => {
  // what a component asks of a part's own element is answered, by the tag and the classes it is written with
  const screen = await run(`${HEAD}${LAMP}
export function App() {
  const own = useRef<HTMLButtonElement>(null);
  return <div className="shelf"><Lamp.Root><Lamp.Control ref={own} onClick={() => console.log('in', own.current?.closest('.shelf') !== null, own.current?.closest('nav') !== null)}>Lamp</Lamp.Control></Lamp.Root></div>;
}`);
  await screen.press({ role: 'switch', name: 'Lamp' });
  assert.deepEqual(heard(screen).filter((one) => one.startsWith('in')), ['in true false']);
  await screen.unmount();
  const outside = await said(`${HEAD}${LAMP}
export function App() { return <Lamp.Root onClick={() => document.querySelector('.any')?.remove()}>x</Lamp.Root>; }`);
  assert.ok(outside.some((one) => /^error /.test(one)), outside.join('\n'));
  const ready = await said(`
import { Tabs } from '@ui-sdk/react/tabs';
export function App() { return <Tabs defaultValue="a">Hi</Tabs>; }`);
  assert.ok(ready.some((one) => /^error .*"@ui-sdk\/react\/tabs" has no native form.*@ui-sdk\/core/.test(one)), ready.join('\n'));
});

test('the primitives that come with the core are rendered as well, and their presses are those of a page', needsKit, async () => {
  const screen = await run(`
import { tabs } from '@ui-sdk/core/tabs';
import { segmentedControl } from '@ui-sdk/core/segmented-control';
import { createParts } from '@ui-sdk/react/primitive';
const Tabs = createParts(tabs, { root: 'div', list: 'div', tab: 'button', panel: 'div' });
const Size = createParts(segmentedControl, { root: 'div', item: 'button' });
export function App() {
  return (
    <div>
      <Tabs.Root defaultValue="a" onValueChange={(value) => console.log('tab', value)}>
        <Tabs.List aria-label="Pages">
          <Tabs.Tab value="a" className="aria-selected:text-red-500">First</Tabs.Tab>
          <Tabs.Tab value="b" className="aria-selected:text-red-500">Second</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="a">One</Tabs.Panel>
        <Tabs.Panel value="b">Two</Tabs.Panel>
      </Tabs.Root>
      <Size.Root defaultValue="s" onValueChange={(value) => console.log('size', value)}>
        <Size.Item value="s">Small</Size.Item>
        <Size.Item value="l">Large</Size.Item>
      </Size.Root>
    </div>
  );
}`);
  assert.deepEqual([screen.find({ text: 'One' }) !== null, screen.find({ text: 'Two' })], [true, null]);
  await screen.press({ role: 'tab', name: 'Second' });
  assert.deepEqual([screen.find({ text: 'One' }), screen.find({ text: 'Two' }) !== null], [null, true]);
  assert.equal(wordStyle(screen, 'Second').color, '#fb2c36');
  assert.notEqual(wordStyle(screen, 'First').color, '#fb2c36');
  await screen.press({ role: 'radio', name: 'Large' });
  assert.match(screen.print(), /radio "Large".*checked=true/);
  assert.deepEqual(heard(screen), ['tab b', 'size l']);
  await screen.unmount();
});

test('a root that draws nothing itself is asked by no style', needsKit, async () => {
  const code = `import './App.css';
${HEAD}
const Shelf = createParts(definePrimitive({ name: 'shelf', options: {}, state: () => ({}), api: () => ({}), slots: (slot) => ({ board: slot({}) }) }), { board: 'div' });
export function App() {
  return <div className="shelf"><Shelf.Root><p data-swap="">New</p></Shelf.Root></div>;
}`;
  const screen = await run({ 'App.tsx': code, 'App.css': '.shelf [data-swap] { opacity: 0.5; }' });
  assert.deepEqual(screen.said.filter((one) => /data-swap/.test(one)), []);
  assert.equal(wordStyle(screen, 'New').opacity, 0.5);
});
