import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import type { EmittedFile } from '../../src/types.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { run, said } from './library-app.js';
import { HEAD, MENU, NOTE, ROWS, TICKS } from './ui-sdk-apps.js';

/** What a primitive asks of its elements beyond a press and a state: words, attributes, what is read out, what is around them. */

test('an element without words of its own holds those of the part it is drawn for', needsKit, async () => {
  for (const [element, type] of [['<div />', 'View'], ['<p />', 'View'], ['<span />', 'View'], ['<strong className="font-bold" />', 'View'], ['<button />', 'Pressable'], ['<h2 />', 'View'], ['<section><b>Mine</b></section>', 'View']] as const) {
    const screen = await run(`${HEAD}${NOTE}
export function App() { return <Note.Root><Note.Title render={${element}}>Words</Note.Title><Note.More>More</Note.More></Note.Root>; }`);
    const words = element.includes('Mine') ? 'Mine' : 'Words';
    assert.equal(screen.text(), `${words} More`, `${element} as ${type}`);
    await screen.unmount();
  }
});

test('words are gone while their primitive says hidden, whatever element they are', needsKit, async () => {
  for (const tag of ['p', 'span', 'h3', 'div']) {
    const screen = await run(`${HEAD}${NOTE.replace("body: 'p'", `body: '${tag}'`)}
export function App() { return <Note.Root><Note.Body className="text-red-500">Body words</Note.Body><Note.More>More</Note.More></Note.Root>; }`);
    assert.equal(screen.text(), 'Body words More', tag);
    await screen.press({ role: 'button', name: 'More' });
    assert.equal(screen.text(), 'More', tag);
    await screen.press({ role: 'button', name: 'More' });
    assert.equal(screen.text(), 'Body words More', tag);
    await screen.unmount();
  }
});

test('an attribute that is a number is one to the phone, whether it is said or written later', needsKit, async () => {
  const screen = await run(`${HEAD}
const pin = definePrimitive({
  name: 'pin', options: {}, state: (_o: object) => ({}),
  api: (context) => ({ longer: () => context.element('field')?.setAttribute('maxlength', '6') }),
  slots: (slot) => ({
    root: slot({}),
    field: slot({ attrs: () => ({ type: 'text', maxlength: '4' }) }),
    lines: slot({ attrs: () => ({ rows: '3', maxlength: 'many', tabindex: '-1' }) }),
    longer: slot({ attrs: () => ({ type: 'button' }), on: { click: (_e, { api }) => api.longer() } }),
  }),
});
const Pin = createParts(pin, { root: 'div', field: 'input', lines: 'textarea', longer: 'button' });
export function App() { return <Pin.Root><Pin.Field aria-label="Code" /><Pin.Lines aria-label="Lines" /><Pin.Longer>Longer</Pin.Longer></Pin.Root>; }`);
  const field = { role: 'textbox', name: 'Code' } as const;
  assert.equal(screen.get(field).props.maxLength, 4);
  assert.deepEqual([screen.get({ role: 'textbox', name: 'Lines' }).props.numberOfLines, screen.get({ role: 'textbox', name: 'Lines' }).props.maxLength], [3, undefined]);
  await screen.type(field, '12345');
  assert.equal(screen.get(field).props.value, '1234');
  await screen.press({ role: 'button', name: 'Longer' });
  assert.equal(screen.get(field).props.maxLength, 6);
  await screen.unmount();
});

test('what the core announces is read out', needsKit, async () => {
  const screen = await run(`${HEAD}
import { announce } from '@ui-sdk/core';
const say = definePrimitive({
  name: 'say', options: {}, state: (_o: object) => ({ n: 0 }),
  api: (context) => ({ more: () => { const n = context.store.get().n + 1; context.store.set({ n }); announce('Now ' + n, { priority: n > 1 ? 'assertive' : 'polite' }); } }),
  slots: (slot) => ({ root: slot({}), more: slot({ attrs: () => ({ type: 'button' }), on: { click: (_e, { api }) => api.more() } }) }),
});
const Say = createParts(say, { root: 'div', more: 'button' });
export function App() { return <Say.Root><Say.More>More</Say.More></Say.Root>; }`);
  const spoken = (): unknown[] => screen.calls.filter((call) => call.name.startsWith('AccessibilityInfo.announce')).map((call) => JSON.parse(JSON.stringify(call.args)) as unknown);
  await screen.press({ role: 'button', name: 'More' });
  await screen.advance(200);
  assert.deepEqual(spoken(), [['Now 1', { queue: true }]]);
  await screen.press({ role: 'button', name: 'More' });
  await screen.advance(200);
  assert.deepEqual(spoken(), [['Now 1', { queue: true }], ['Now 2', { queue: false }]]);
  assert.equal(screen.text(), 'More');
  await screen.unmount();
});

test('the back button closes the menu of a second screen before it leaves that screen', needsKit, async () => {
  const { files } = await toNative({ 'App.tsx': `${HEAD}${MENU}
export function App() {
  return <Menu.Root onOpenChange={(open, { reason }) => console.log(open ? 'open' : 'closed', reason)}><Menu.Trigger>File</Menu.Trigger><Menu.Content><p>Entries</p></Menu.Content></Menu.Root>;
}` }, 'App.tsx', { webViews: false });
  // a navigator listens once, from an effect after its first screen, and goes back while it can
  const screens: EmittedFile = { path: 'Screens.tsx', kind: 'component', contents: `
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, Text, View } from 'react-native';
import { App } from './App';
export function Screens() {
  const [isSecond, setSecond] = useState(false);
  const now = useRef(isSecond);
  now.current = isSecond;
  useEffect(() => {
    const listening = BackHandler.addEventListener('hardwareBackPress', () => { if (!now.current) return false; console.log('left'); setSecond(false); return true; });
    return () => listening.remove();
  }, []);
  return <View>{isSecond ? <App /> : <><App /><Pressable role="button" onPress={() => setSecond(true)}><Text>Next</Text></Pressable></>}</View>;
}` };
  const screen = await render([...files, screens], { entry: 'Screens.tsx', component: 'Screens', phone: { platform: 'android' } });
  const heard = (): string[] => screen.log.map((line) => line.text).filter((line) => !line.startsWith('focus'));
  await screen.press({ role: 'button', name: 'Next' });
  await screen.press({ role: 'button', name: 'File' });
  assert.ok(screen.find({ role: 'menu' }));
  assert.equal(await screen.back(), true);
  assert.equal(screen.find({ role: 'menu' }), null);
  assert.deepEqual(heard(), ['open trigger-press', 'closed escape-key']);
  // nothing is open now, so the button is the navigator's again
  assert.equal(await screen.back(), true);
  assert.deepEqual(heard().slice(2), ['left']);
  assert.equal(await screen.back(), false);
  await screen.unmount();
});

const heard = (screen: { log: readonly { text: string }[] }): string[] => screen.log.map((line) => line.text);

test('a press on a part goes on to what is around it: a part, an element of the author, and out of a part', needsKit, async () => {
  const screen = await run(`${HEAD}${ROWS}
const Plain = ({ name, stops }: { name: string; stops?: boolean }) => <button onClick={(event) => { if (stops) event.stopPropagation(); console.log('plain', name); }}>{name}</button>;
export function App() {
  return (
    <div>
      <Rows.Root onPick={(id) => console.log('pick', id)}>
        <Rows.Row value="a" onClick={() => console.log('mine')}>Row a</Rows.Row>
        <Rows.Row value="b" render={<button className="p-2">Row b</button>} />
        <Rows.Row value="c" onClick={(event) => event.stopPropagation()}>Row c</Rows.Row>
        <Rows.Row value="d" render={<div><Plain name="Inside" /></div>} />
        <Plain name="Quiet" stops />
        <Rows.Row value="f" render={<button onClickCapture={(event) => { console.log('first'); event.preventDefault(); }} onClick={() => console.log('then')}>Row f</button>} />
      </Rows.Root>
      <Rows.Root><div onClick={() => console.log('around')}><Rows.Go onClick={() => console.log('go')}>Go</Rows.Go></div></Rows.Root>
      <Rows.Root><div onClick={() => console.log('around still')}><Rows.Row value="e" render={<button onClick={() => console.log('own')}>Row e</button>} /></div></Rows.Root>
    </div>
  );
}`);
  assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), []);
  const press = async (name: string): Promise<string[]> => {
    const from = screen.log.length;
    await screen.press({ role: 'button', name });
    return heard(screen).slice(from);
  };
  // the web's order: the author's handler of the part, the part's, and those around, from the inside out
  assert.deepEqual(await press('Row a'), ['mine', 'pick a']);
  assert.deepEqual(await press('Row b'), ['pick b']);
  assert.equal(screen.get({ role: 'button', name: 'Row b' }).states.selected, true);
  assert.deepEqual(await press('Row c'), []);
  assert.deepEqual(await press('Inside'), ['plain Inside', 'pick d']);
  assert.deepEqual(await press('Quiet'), ['plain Quiet']);
  assert.deepEqual(await press('Go'), ['go', 'around']);
  assert.deepEqual(await press('Row e'), ['own', 'around still']);
  // a handler that captures the click runs first, and no part does anything with one that is prevented, nor a part around it
  assert.deepEqual(await press('Row f'), ['first', 'then']);
  // a box around a control is no control to a screen reader, which could not reach what is inside it
  const boxes = screen.findAll({ type: 'Pressable' }).filter((one) => one.role !== 'button');
  assert.ok(boxes.length >= 3);
  assert.deepEqual(boxes.map((one) => one.props.accessible), boxes.map(() => false));
  await screen.unmount();
});

test('an input is the control its primitive says, and every kind of change is heard', needsKit, async () => {
  const screen = await run(`${HEAD}${TICKS}
export function App() {
  return (
    <Ticks.Root onTell={(what) => console.log(what)}>
      <label><Ticks.Box aria-label="Terms" /> I agree</label>
      <Ticks.Box render={<input type="checkbox" aria-label="Rendered" />} />
      <Ticks.Field aria-label="Name" />
      <Ticks.Lines aria-label="Lines" />
      <button>Done</button>
    </Ticks.Root>
  );
}`);
  assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), []);
  const since = async (act: () => Promise<unknown>): Promise<string[]> => {
    const from = screen.log.length;
    await act();
    return heard(screen).slice(from);
  };
  for (const name of ['Terms', 'Rendered']) {
    assert.deepEqual(await since(() => screen.press({ role: 'checkbox', name })), ['ticked true'], name);
    assert.equal(screen.get({ role: 'checkbox', name }).states.checked, true, name);
    assert.deepEqual(await since(() => screen.press({ role: 'checkbox', name })), ['ticked false'], name);
  }
  const field = { role: 'textbox', name: 'Name' } as const;
  assert.deepEqual(await since(() => screen.type(field, 'ab')), ['focus', 'focusin', 'input a', 'input ab']);
  // the text is changed when the return key is pressed or the field is left, and only when it is another
  assert.deepEqual(await since(() => screen.submit(field)), ['changed ab']);
  assert.deepEqual(await since(() => screen.blur()), ['blur']);
  assert.deepEqual(await since(async () => { await screen.type(field, 'c'); await screen.blur(); }), ['focus', 'focusin', 'input abc', 'changed abc', 'blur']);
  assert.deepEqual(await since(async () => { await screen.type(field, 'd\b'); await screen.blur(); }), ['focus', 'focusin', 'input abcd', 'input abc', 'blur']);
  assert.equal(screen.get({ role: 'textbox', name: 'Lines' }).props.multiline, true);
  await screen.unmount();
});

test('a type that opens a picker is told of where the primitive says it', needsKit, async () => {
  const of = (type: string): Promise<string[]> => said(`${HEAD}
const day = definePrimitive({ name: 'day', options: {}, state: (_o: object) => ({ type: 'date' }), api: () => ({}), slots: (slot) => ({ root: slot({}), field: slot({ attrs: () => ({ type: '${type}' }) }) }) });
const Day = createParts(day, { root: 'div', field: 'input' });
export function App() { return <Day.Root><Day.Field aria-label="Day" /></Day.Root>; }`);
  assert.equal((await of('date')).filter((one) => /^warning \d+ .*<input type="date">.*render=/.test(one)).length, 1);
  assert.deepEqual((await of('search')).filter((one) => one.includes('nothing opens')), []);
});

test('a layer closes with a press on what stands after it, which does what it does as well', needsKit, async () => {
  const menuOf = `${HEAD}${MENU}
export function FileMenu() {
  return <Menu.Root onOpenChange={(open, { reason }) => console.log(open ? 'open' : 'closed', reason)}><Menu.Trigger>File</Menu.Trigger><Menu.Content className="absolute"><Menu.Item value="new" onClick={() => console.log('chose')}>New</Menu.Item></Menu.Content></Menu.Root>;
}`;
  const here = `${menuOf}
export function App() { return <div><FileMenu /><button onClick={() => console.log('after')}>After</button></div>; }`;
  // the menu in a file and a box of its own, the button in a row further on, the outermost element another component's
  const apart = {
    'App.tsx': `
import type { ReactNode } from 'react';
import { FileMenu } from './Menu';
const Page = ({ children }: { children: ReactNode }) => <main onTouchStart={() => console.log('own')}>{children}</main>;
export function App() { return <Page><div className="relative"><FileMenu /></div><section><button onClick={() => console.log('after')}>After</button></section></Page>; }`,
    'Menu.tsx': menuOf,
  };
  for (const app of [here, apart]) {
    const screen = await run(app);
    assert.deepEqual(screen.said.filter((one) => one.startsWith('error')), []);
    const said = (): string[] => heard(screen).filter((line) => !/^(?:focus|own)/.test(line));
    const file = { role: 'button', name: 'File' } as const;
    await screen.press(file);
    assert.ok(screen.find({ role: 'menu' }));
    // a finger in the layer is not outside it
    await screen.press({ role: 'menuitem', name: 'New' });
    assert.ok(screen.find({ role: 'menu' }));
    await screen.press({ role: 'button', name: 'After' });
    assert.equal(screen.find({ role: 'menu' }), null);
    // a phone tells of a press before it tells the views around of the finger, so the button is first here
    assert.deepEqual(said(), ['open trigger-press', 'chose', 'after', 'closed outside-press']);
    // with nothing open it is a press like any other, and the menu opens again with one press
    await screen.press({ role: 'button', name: 'After' });
    await screen.press(file);
    assert.deepEqual(said().slice(4), ['after', 'open trigger-press']);
    await screen.press({ testID: 'outside-press' });
    assert.deepEqual(said().slice(6), ['closed outside-press']);
    if (app === apart) assert.ok(heard(screen).includes('own'));
    await screen.unmount();
  }
});

test('a part that scrolls on the web holds a ScrollView, with its padding inside', needsKit, async () => {
  const screen = await run(`${HEAD}${NOTE}
export function App() { return <Note.Root className="max-h-40 overflow-y-auto border p-3 text-red-500"><Note.Title>Title</Note.Title>loose words<Note.More>More</Note.More></Note.Root>; }`);
  assert.deepEqual(screen.said, []);
  const [root] = screen.tree();
  assert.ok(typeof root === 'object');
  assert.deepEqual([root.style.maxHeight, root.style.padding], [160, undefined]);
  const [inside] = root.children;
  assert.ok(typeof inside === 'object' && inside.type === 'ScrollView', screen.code('App.tsx'));
  assert.equal(inside.text, 'Title loose words More');
  await screen.unmount();
});

test('a click that a handler captures and prevents is not the part\'s any more', needsKit, async () => {
  const screen = await run(`${HEAD}
const turn = definePrimitive({
  name: 'turn', options: {}, state: (_o: object) => ({}),
  api: () => ({ turn: () => console.log('turned') }),
  slots: (slot) => ({ root: slot({}), item: slot({ attrs: () => ({ type: 'button' }), press: ({ api }) => api.turn() }) }),
});
const Turn = createParts(turn, { root: 'div', item: 'button' });
export function App() {
  const moved = useRef(true);
  const stopOnce = (event: { preventDefault(): void }) => { if (moved.current) event.preventDefault(); moved.current = false; };
  return (
    <Turn.Root>
      <Turn.Item render={<button onClickCapture={stopOnce}>Only</button>} />
      <Turn.Item render={<button onClickCapture={(event) => event.preventDefault()} onClick={() => console.log('own')}>Both</button>} />
    </Turn.Root>
  );
}`);
  // the first press is the end of a drag, the second a press
  for (const name of ['Only', 'Only', 'Both']) await screen.press({ role: 'button', name });
  assert.deepEqual(heard(screen), ['turned', 'own']);
  await screen.unmount();
});
