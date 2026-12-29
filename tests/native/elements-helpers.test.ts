import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as React from 'react';
import { loadNativeHelper } from '../native-helpers.js';
import { outline, phone } from './rendered.js';

/** A native view as far as the helpers ask: what is around it and what it says. */
interface Node {
  name: string;
  parentNode: Node | null;
  textContent: string;
}
const node = (name: string, parentNode: Node | null = null, textContent = ''): Node => ({ name, parentNode, textContent });

/** A press as React Native sends it. */
function pressOn(target: Node, at: { x?: number; y?: number; time?: number } = {}): { sent: unknown; stopped: () => boolean } {
  let stopped = false;
  const sent = { currentTarget: target, target, timeStamp: at.time ?? 0, nativeEvent: { pageX: at.x, pageY: at.y }, preventDefault() {}, stopPropagation: () => void (stopped = true) };
  return { sent, stopped: () => stopped };
}

interface PressEvent {
  type: string;
  detail: number;
  clientX: number;
  currentTarget: Node;
  target: Node;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
type Handler = (event: PressEvent) => void;
interface Events {
  press(handler: Handler | null, afterwards?: Handler): (native: unknown) => void;
  doublePress(onDoubleClick: Handler, onClick?: Handler): (native: unknown) => void;
  hearPresses(handler: Handler, ref?: React.Ref<Node>): (node: Node) => () => void;
  upward(...handlers: (((event: { isPropagationStopped(): boolean }) => void) | null)[]): (event: { isPropagationStopped(): boolean }) => void;
}

test('a press runs the handler, then what the element does by itself unless it was prevented', async () => {
  const { press } = await loadNativeHelper<Events>('element-events.ts');
  const ran: string[] = [];
  const { sent } = pressOn(node('link'), { x: 12, y: 30 });
  press((e) => void ran.push(`${e.type} ${e.detail} ${e.clientX}`), () => void ran.push('opens'))(sent);
  press((e) => e.preventDefault(), () => void ran.push('never'))(sent);
  press(null, () => void ran.push('opens without a handler'))(sent);
  assert.deepEqual(ran, ['click 1 12', 'opens', 'opens without a handler']);
});

test('a press inside a clickable card runs both handlers, the inner one first, until one stops it', async () => {
  const { press, hearPresses } = await loadNativeHelper<Events>('element-events.ts');
  const page = node('page');
  const card = node('card', page);
  const button = node('button', node('row', card));
  const ran: string[] = [];
  const leave = hearPresses((e) => void ran.push(`card at ${e.currentTarget.name} from ${e.target.name}`))(card);
  press((e) => void ran.push(`button at ${e.currentTarget.name}`))(pressOn(button).sent);
  assert.deepEqual(ran, ['button at button', 'card at card from button']);
  ran.length = 0;
  press((e) => e.stopPropagation())(pressOn(button).sent);
  assert.deepEqual(ran, []);
  // a card that is gone hears nothing
  leave();
  press(() => {})(pressOn(button).sent);
  assert.deepEqual(ran, []);
});

test('two quick presses are two clicks and a double click; two slow ones are two clicks', async () => {
  const { doublePress } = await loadNativeHelper<Events>('element-events.ts');
  const ran: string[] = [];
  const handler = doublePress((e) => void ran.push(e.type), (e) => void ran.push(`${e.type} ${e.detail}`));
  const card = node('card');
  handler(pressOn(card, { time: 1000 }).sent);
  handler(pressOn(card, { time: 1200 }).sent);
  assert.deepEqual(ran, ['click 1', 'click 2', 'dblclick']);
  ran.length = 0;
  handler(pressOn(card, { time: 5000 }).sent);
  handler(pressOn(card, { time: 5600 }).sent);
  assert.deepEqual(ran, ['click 1', 'click 1']);
});

test('a live region is read out on iOS as its words change, an alert also as it appears; Android does it itself', async () => {
  const run = async (OS: string, live: string): Promise<string[]> => {
    const said: string[] = [];
    const AccessibilityInfo = { announceForAccessibilityWithOptions: (words: string, { queue }: { queue: boolean }) => void said.push(`${words}${queue ? ' (after what is being said)' : ''}`) };
    const { readOut } = await loadNativeHelper<{ readOut(live: string): (n: Node) => () => void }>('element-live.ts', { 'react-native': { Platform: { OS }, AccessibilityInfo } });
    const region = node('region', null, 'One left');
    readOut(live)(region)();
    readOut(live)(region)();
    region.textContent = 'None left';
    readOut(live)(region)();
    region.textContent = '';
    readOut(live)(region)();
    return said;
  };
  assert.deepEqual(await run('ios', 'polite'), ['None left (after what is being said)']);
  assert.deepEqual(await run('ios', 'assertive'), ['One left', 'None left']);
  assert.deepEqual(await run('ios', 'off'), []);
  assert.deepEqual(await run('android', 'assertive'), []);
});

test('the ref of a live region is still given its node, and let go of it', async () => {
  const { readOut } = await loadNativeHelper<{ readOut(live: string, ref: React.RefObject<Node | null>): (n: Node) => () => void }>('element-live.ts', { 'react-native': { Platform: { OS: 'android' }, AccessibilityInfo: {} } });
  const ref: React.RefObject<Node | null> = { current: null };
  const region = node('region');
  const leave = readOut('polite', ref)(region);
  assert.equal(ref.current, region);
  leave();
  assert.equal(ref.current, null);
});

/** What Content renders for some children, as short markup. */
async function content(children: React.ReactNode, props: object = {}, insideText = false): Promise<string> {
  const { Content } = await loadNativeHelper<{ Content: React.ComponentType<{ children: React.ReactNode }> }>('text-content.tsx', { react: React, 'react-native': native });
  const shown = h(Content, { children, ...props });
  return outline(insideText ? h(Text, null, shown) : shown);
}
const native = phone();
const { Text } = native;
const h = React.createElement;

test('children that turn out to be text get a Text; markup stays as it is', async () => {
  assert.equal(await content('Save'), '<Text>Save</Text>');
  assert.equal(await content(0), '<Text>0</Text>');
  assert.equal(await content(false), '');
  assert.equal(await content(h('View')), '<View></View>');
  // an icon beside a word
  assert.equal(await content([h('Svg', { key: 'i' }), ' Save']), '<Svg></Svg><Text>Save</Text>');
  // words and bold words are one sentence, and a sentence of its own beside a box
  assert.equal(await content(['Two ', h(Text, { key: 'b' }, 'bold'), ' words', h('View', { key: 'v' })]), '<Text>Two <Text>bold</Text> words</Text><View></View>');
  // in a row each is an item
  assert.equal(await content(['Two', h(Text, { key: 'b' }, 'bold')], { row: true }), '<Text>Two</Text><Text>bold</Text>');
  assert.equal(await content(h(React.Fragment, null, 'In a fragment')), '<Text>In a fragment</Text>');
  // inside a Text nothing is needed
  assert.equal(await content('Save', {}, true), '<Text>Save</Text>');
});

test('an SVG given on its props is a picture when it has a name, and nothing to stop at when it does not', async () => {
  const { svgProps, shapeProps } = await loadNativeHelper<Record<'svgProps' | 'shapeProps', (props: object) => Record<string, unknown>>>('element-svg.ts', { 'react-native': {} });
  assert.deepEqual(svgProps({ width: '1.5em', height: 20, className: 'size-4', stroke: 'red' }), { stroke: 'red', width: 24, height: 20 });
  assert.deepEqual(svgProps({ 'aria-label': 'Star' }), { accessible: true, role: 'img', accessibilityLabel: 'Star' });
  assert.deepEqual(svgProps({ title: 'Star', 'aria-hidden': 'true' }), { accessible: false });
  // what was not given undoes nothing that stands before the spread
  assert.deepEqual(svgProps({}), {});
  assert.deepEqual(Object.keys(shapeProps({ onClick: () => {}, xlinkHref: '#a', className: 'x' })).sort(), ['href', 'onPress']);
});

test('a drawing is given elements only, and a gradient its stops as a list', async () => {
  const { drawn, stops } = await loadNativeHelper<Record<'drawn' | 'stops', (children: React.ReactNode) => React.ReactElement[]>>('element-svg.ts', { 'react-native': {} });
  const names = (all: React.ReactElement[]): unknown[] => all.map((e) => e.type);
  assert.deepEqual(names(drawn(['Some words', 0, h('Path', { key: 'p' }), false])), ['Path']);
  assert.deepEqual(names(stops(h(React.Fragment, null, h('Stop'), false, h(React.Fragment, null, h('Stop'))))), ['Stop', 'Stop']);
});

test('a link opens an address with the app for it and a path as a place in this app; one that cannot be opened says why', async () => {
  const opened: string[] = [];
  const warned: string[] = [];
  let scheme = true;
  const Linking = { openURL: (url: string) => (url.startsWith('tel:') ? Promise.reject(new Error('no phone')) : Promise.resolve(void opened.push(url))) };
  const createURL = (path: string): string => {
    if (!scheme) throw new TypeError('no scheme');
    return `shop:/${path}`;
  };
  const { openLink } = await loadNativeHelper<{ openLink(href?: string): Promise<void> }>('element-link.ts', { 'react-native': { Linking }, 'expo-linking': { createURL } });
  const { warn } = console;
  Object.assign(globalThis, { __DEV__: true });
  console.warn = (message: string) => void warned.push(message);
  try {
    for (const href of ['https://a.dev/x', '//cdn.a.dev', '/orders/12', '#part', undefined, 'tel:1']) await openLink(href);
    scheme = false;
    await openLink('/orders/12');
  } finally {
    console.warn = warn;
    Reflect.deleteProperty(globalThis, '__DEV__');
  }
  assert.deepEqual(opened, ['https://a.dev/x', 'https://cdn.a.dev', 'shop://orders/12']);
  assert.equal(warned.length, 2);
  assert.match(warned[0] ?? '', /^Nothing on this phone opens tel:1/);
  assert.match(warned[1] ?? '', /orders\/12 opens nothing: give the app a scheme/);
});

test('a field is wrong for the reasons a browser gives', async () => {
  const { problemWith } = await loadNativeHelper<{ problemWith(value: string, rules: object): string | null }>('form-field.ts', { 'react-native': {} });
  assert.match(problemWith('', { required: true }) ?? '', /fill out/);
  // an empty field that may be empty is right, whatever else is asked of it
  assert.equal(problemWith('', { type: 'email', minLength: 3 }), null);
  assert.match(problemWith('ada', { type: 'email' }) ?? '', /email/);
  assert.equal(problemWith('ada@example.com', { type: 'email', required: true }), null);
  assert.match(problemWith('example.com', { type: 'url' }) ?? '', /URL/);
  assert.match(problemWith('ab', { minLength: 3 }) ?? '', /3 characters/);
  // a pattern is about the whole value
  assert.match(problemWith('12a', { pattern: '\\d+' }) ?? '', /format/);
  assert.equal(problemWith('12', { pattern: '\\d+' }), null);
  assert.match(problemWith('11', { type: 'number', max: '10' }) ?? '', /less than or equal to 10/);
  assert.match(problemWith('-1', { type: 'number', min: 0 }) ?? '', /greater than or equal to 0/);
});

test('what a form holds can be read as FormData is', async () => {
  const { FormEntries } = await loadNativeHelper<{ FormEntries: new (rows: [string, string][]) => FormData & Iterable<[string, string]> }>('form-scope.ts');
  const data = new FormEntries([['tag', 'a'], ['name', 'Ada'], ['tag', 'b']]);
  assert.equal(data.get('tag'), 'a');
  assert.deepEqual(data.getAll('tag'), ['a', 'b']);
  assert.equal(data.get('none'), null);
  assert.equal(data.has('name'), true);
  assert.deepEqual(Object.fromEntries(data), { tag: 'b', name: 'Ada' });
  // it is still what `fetch` sends
  assert.ok(data instanceof FormData);
});

test('days and times are written and read as the browser does', async () => {
  const { readDate, writeDate } = await loadNativeHelper<{ readDate(kind: string, value: string): Date | null; writeDate(kind: string, at: Date): string }>('form-dates.ts');
  const at = new Date(2026, 2, 9, 17, 5);
  assert.equal(writeDate('date', at), '2026-03-09');
  assert.equal(writeDate('time', at), '17:05');
  assert.equal(writeDate('datetime-local', at), '2026-03-09T17:05');
  assert.equal(writeDate('month', at), '2026-03');
  assert.equal(writeDate('week', at), '2026-W11');
  // 2027 starts on a Friday: its first days are in the last week of 2026, which has 53
  assert.equal(writeDate('week', new Date(2027, 0, 1)), '2026-W53');
  // a day is a day of this place, not of Greenwich
  assert.equal(readDate('date', '2026-03-09')?.getDate(), 9);
  assert.equal(readDate('week', '2026-W11')?.getDay(), 1);
  for (const kind of ['date', 'datetime-local', 'month', 'week']) {
    const value = writeDate(kind, at);
    const read = readDate(kind, value);
    assert.equal(read && writeDate(kind, read), value, kind);
  }
  assert.equal(readDate('date', 'tomorrow'), null);
  assert.equal(readDate('date', ''), null);
});
