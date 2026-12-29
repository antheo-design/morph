import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** Markup that is not written where it is shown: held by a name, made by a function of the file, pushed onto a list. */

test('text made in a held list or a local function has the style of the box it is shown in', needsKit, async () => {
  const app = await shown(`export function App({ rows = ['One', 'Two'] }: { rows?: string[] }) {
  const cells = rows.map((r) => <p key={r}>{r}</p>);
  function footer() { return <p>Foot</p>; }
  const row = (label: string) => <li>{label}</li>;
  const more = [];
  more.push(<i key="a">Pushed</i>);
  const tabs = [{ id: 'a', icon: <em>Star</em> }];
  return <section className="bg-black p-4 text-lg text-white">{cells}{footer()}<ul className="text-sm">{row('A')}{row('B')}</ul>{more}{tabs.map((t) => <span key={t.id}>{t.icon}</span>)}</section>;
}`);
  // Tailwind: text-lg is 18 on a line of 28, text-sm 14 on 20
  for (const words of ['One', 'Two', 'Foot', 'Pushed', 'Star']) assert.deepEqual([app.look(words).color, app.look(words).fontSize, app.look(words).lineHeight], ['#ffffff', 18, 28], words);
  for (const words of ['A', 'B']) assert.deepEqual([app.look(words).color, app.look(words).fontSize, app.look(words).lineHeight], ['#ffffff', 14, 20], words);
});

test('markup shown in two places has the style of each', needsKit, async () => {
  const app = await shown(`const badge = <b>New</b>;
export function App() { return <div><h1 className="text-xl text-red-500">{badge}</h1><h2 className="text-xs text-white">{badge}</h2></div>; }`);
  const both = app.looks('New').map((style) => [style.color, style.fontSize, style.fontWeight]);
  // red-500 of Tailwind's own page; text-xl is 20, text-xs 12
  assert.deepEqual(both, [['#fb2c36', 20, '700'], ['#ffffff', 12, '700']]);
});

test('a condition that is not there yet where the markup is written is not asked there', needsKit, async () => {
  const app = await shown(`import { useState } from 'react';
export function App({ rows = ['One'] }: { rows?: string[] }) {
  const cells = rows.map((r) => <p key={r}>{r}</p>);
  const [on, setOn] = useState(false);
  return <section className={on ? 'text-white' : 'text-red-500'}>{cells}<button onClick={() => setOn(!on)}>Switch</button></section>;
}`);
  assert.equal(app.look('One').color, '#fb2c36');
  await app.screen.press('Switch');
  assert.equal(app.look('One').color, '#ffffff');
});

test('the first of a held list is the first where the list is shown', needsKit, async () => {
  const app = await shown(`export function App({ rows = ['One', 'Two'] }: { rows?: string[] }) {
  const cells = rows.map((r) => <p key={r} className="font-normal first:font-bold last:text-white">{r}</p>);
  return <div className="text-black">{cells}</div>;
}`);
  assert.deepEqual([app.look('One').fontWeight, app.look('One').color, app.look('Two').fontWeight, app.look('Two').color], ['700', '#000000', undefined, '#ffffff']);
  assert.deepEqual(app.said, []);
});

const LIST = `const ITEMS = [{ id: 1, name: 'Draft', ok: false }, { id: 2, name: 'Live', ok: true }, { id: 3, name: 'Old', ok: true }, { id: 4, name: 'Gone', ok: false }];
`;
const EDGES = 'border-b py-2 first:pt-0 last:border-b-0 odd:bg-gray-100';
/** What first:, last: and odd: do to an entry. */
const edges = (style: Record<string, unknown>): unknown[] => [style.paddingTop ?? style.paddingVertical ?? 0, style.borderBottomWidth ?? 0, style.backgroundColor];

test('first:, last: and odd: count the entries that are shown, not those of the data', needsKit, async () => {
  for (const entry of [
    `(all || i.ok) && <li key={i.id} className="${EDGES}">{i.name}</li>`,
    `!all && !i.ok ? null : <li key={i.id} className="${EDGES}">{i.name}</li>`,
  ]) {
    const app = await shown(`${LIST}export function App({ all }: { all: boolean }) { return <ul>{ITEMS.map((i) => ${entry})}</ul>; }`, { props: { all: false } });
    // of four entries two are shown: Live is the first and odd, Old the last and even
    assert.deepEqual([edges(app.around('Live')), edges(app.around('Old'))], [[0, 1, '#f3f4f6'], [8, 0, undefined]], entry);
    const whole = await shown(`${LIST}export function App({ all }: { all: boolean }) { return <ul>{ITEMS.map((i) => ${entry})}</ul>; }`, { props: { all: true } });
    assert.deepEqual(['Draft', 'Live', 'Old', 'Gone'].map((name) => edges(whole.around(name))), [[0, 1, '#f3f4f6'], [8, 1, undefined], [8, 1, '#f3f4f6'], [8, 0, undefined]], entry);
  }
});

test('an entry left out by an early return, and what stands after the list', needsKit, async () => {
  const app = await shown(`${LIST}export function App() {
  return <ul>{ITEMS.map((i) => { if (!i.ok) return null; const big = i.id > 2; return <li key={i.id} className={'nth-2:text-white first:p-1 ' + (big ? 'text-lg' : '')}>{i.name}</li>; })}<li className="first:p-2 last:p-1">End</li></ul>;
}`);
  assert.deepEqual([app.look('Live').padding, app.look('Live').color, app.look('Old').padding, app.look('Old').color, app.look('Old').fontSize], [4, '#000000', undefined, '#ffffff', 18]);
  assert.equal(app.look('End').padding, 4);
  assert.deepEqual(app.said, []);
});

test('two kinds of entry are one list, and a list that is there or not as a whole counts by its index', needsKit, async () => {
  const app = await shown(`${LIST}export function App({ on = true }: { on?: boolean }) {
  return <div><ul>{ITEMS.map((i) => i.ok ? <li key={i.id} className="first:p-1">{i.name}</li> : <li key={i.id} className="first:p-1 last:p-2"><b>{i.name}</b></li>)}</ul><ol>{ITEMS.map((i) => on && <li key={i.id} className="first:p-1">{i.id}</li>)}</ol></div>;
}`);
  assert.deepEqual([app.around('Draft').padding, app.look('Live').padding, app.around('Gone').padding], [4, undefined, 8]);
  assert.deepEqual([app.look('1').padding, app.look('2').padding], [4, undefined]);
  assert.match(app.code, /index === 0/);
});

test('an entry that hangs on what only the inside of the list knows still finds out which it is', needsKit, async () => {
  const app = await shown(`${LIST}export function App() { return <ul>{ITEMS.map((i) => { const show = i.ok; return show && <li key={i.id} className="first:p-1">{i.name}</li>; })}</ul>; }`);
  assert.deepEqual([app.look('Live').padding, app.look('Old').padding], [4, undefined]);
  assert.deepEqual(app.said, []);
});

test('a rule for one entry after another holds for every entry of a list but the first', needsKit, async () => {
  const app = await shown({ 'src.tsx': `import './a.css';
export function App() { return <ul className="list">{['a', 'b'].map((n) => <li key={n}>{n}</li>)}</ul>; }`, 'a.css': '.list li + li { padding: 7px }' });
  assert.deepEqual([app.look('a').padding, app.look('b').padding], [undefined, 7]);
});

test('a tag that a prop picks takes the class it is given', needsKit, async () => {
  const app = await shown(`import type { ElementType, HTMLAttributes, ReactNode } from 'react';
function Heading({ as: Tag = 'h2', children, ...rest }: { as?: ElementType; children: ReactNode } & HTMLAttributes<HTMLElement>) { return <Tag {...rest}>{children}</Tag>; }
export function App() { return <div><Heading as="h1" className="text-3xl font-bold text-red-600">Hello</Heading><Heading style={{ padding: 3 }}>Plain</Heading></div>; }`);
  // text-3xl is 30, red-600 is #e7000b
  assert.deepEqual([app.look('Hello').fontSize, app.look('Hello').fontWeight, app.look('Hello').color], [30, '700', '#e7000b']);
  assert.equal(app.look('Plain').padding ?? app.around('Plain').padding, 3);
});

test('a rule about what is around an element reaches it in another component, when all its places answer alike', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './app.css';
import { Item } from './Item';
import { Row } from './Row';
import { Menu, Plain } from './Menu';
export function App() {
  return <div>
    <ul className="menu"><Item label="Home" active /><Item label="Away" /></ul>
    <Row label="Alone" />
    <Menu><p className="item">Given</p></Menu>
    <Plain><p className="note">Noted</p></Plain>
  </div>;
}`,
    'Item.tsx': `export function Item({ label, active }: { label: string; active?: boolean }) { return <li className={active ? 'item active' : 'item'}><p>{label}</p></li>; }`,
    'Row.tsx': `export function Row({ label }: { label: string }) { return <p className="item">{label}</p>; }`,
    'Menu.tsx': `import type { ReactNode } from 'react';
export function Menu({ children }: { children: ReactNode }) { return <ul className="menu">{children}</ul>; }
export function Plain({ children }: { children: ReactNode }) { return <section className="box">{children}</section>; }`,
    'app.css': '.menu .item { padding: 10px 20px } .menu > .item.active { background: #f00 } .menu .note { color: #0f0 }',
  });
  assert.deepEqual([app.around('Home').paddingHorizontal, app.around('Home').paddingVertical, app.around('Home').backgroundColor], [20, 10, '#ff0000']);
  assert.deepEqual([app.around('Away').paddingHorizontal, app.around('Away').backgroundColor], [20, undefined]);
  assert.equal(app.look('Alone').paddingHorizontal, undefined);
  // what a component of the project always puts around what it is given is known
  assert.equal(app.look('Given').paddingHorizontal, 20);
  assert.notEqual(app.look('Noted').color, '#00ff00');
  assert.deepEqual(app.said, []);
});

test('an element that is in two places a rule tells apart has its style in one of them', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './app.css';
import { Item } from './Item';
export function App() { return <div><ul className="menu"><Item label="In" /></ul><Item label="Out" /></div>; }`,
    'Item.tsx': `export function Item({ label }: { label: string }) { return <li className="item"><p>{label}</p></li>; }`,
    'app.css': '.menu .item { padding: 10px }',
  });
  assert.deepEqual([app.around('In').padding, app.around('Out').padding], [10, undefined]);
  assert.deepEqual(app.said, []);
});

test('a state of a field that a phone does not have is told, on the field and on what follows it', needsKit, async () => {
  const app = await shown(`export function App() {
  return <div><input type="email" required aria-label="Email" className="peer border invalid:border-red-500" /><p className="hidden peer-invalid:block">Bad email</p><p className="visited:text-red-500">plain</p></div>;
}`);
  assert.equal(app.said.length, 2, app.said.join('\n'));
  assert.match(app.said[0] ?? '', /^native-state: invalid:border-red-500 .*:invalid/);
  assert.match(app.said[1] ?? '', /^native-state: peer-invalid:block .*:invalid/);
});

test('an app that switches its theme itself does not follow the phone', needsKit, async () => {
  const theme = await shown({
    'src.tsx': `import { useState } from 'react';
import './app.css';
export function App() {
  const [theme, setTheme] = useState('light');
  return <div data-theme={theme} className="app"><p>words</p><button onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>Switch</button></div>;
}`,
    'app.css': `:root { --fg: #111111 } [data-theme='dark'] { --fg: #eeeeee } .app { color: var(--fg) }`,
  }, { phone: { colorScheme: 'dark' } });
  assert.equal(theme.look('words').color, '#111111');
  await theme.screen.press('Switch');
  assert.equal(theme.look('words').color, '#eeeeee');

  const classed = await shown({
    'src.tsx': `import { useState } from 'react';
import './app.css';
import { Page } from './Page';
export function App() {
  const [dark, setDark] = useState(false);
  return <div className={dark ? 'dark' : ''}><p className="text-black dark:text-white">words</p><button onClick={() => setDark(!dark)}>Switch</button><Page /></div>;
}`,
    'Page.tsx': `export function Page() { return <p className="text-black dark:text-white">other</p>; }`,
    'app.css': `@import "tailwindcss"; @custom-variant dark (&:where(.dark, .dark *));`,
  }, { phone: { colorScheme: 'dark' } });
  // the page is another component, which is told what stands around it
  const colours = (): unknown[] => ['words', 'other'].map((words) => classed.look(words).color);
  assert.deepEqual(colours(), ['#000000', '#000000']);
  await classed.screen.press('Switch');
  assert.deepEqual(colours(), ['#ffffff', '#ffffff']);
  assert.doesNotMatch(classed.said.join(), /native-state/);
});

test('a theme nobody in the app switches is the phone\'s', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './app.css';
export function App() { return <div className="app"><p>words</p></div>; }`,
    'app.css': `.app { color: #111111 } [data-theme='dark'] .app { color: #eeeeee }`,
  }, { phone: { colorScheme: 'dark' } });
  assert.equal(app.look('words').color, '#eeeeee');
});

test('a preview with a theme of its own leaves the theme of the page to the phone, when the page has one', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { useEffect, useState } from 'react';
import './app.css';
export function App() {
  const [on, setOn] = useState(false);
  useEffect(() => { document.documentElement.classList.add('ready'); }, []);
  return <div><p className="text-black dark:text-white">page</p><div className={on ? 'dark' : ''}><button onClick={() => setOn(!on)}>Try</button></div></div>;
}`,
    'app.css': `@import "tailwindcss"; @custom-variant dark (&:where(.dark, .dark *));`,
  }, { phone: { colorScheme: 'dark' } });
  assert.equal(app.look('page').color, '#ffffff');
});

test('space between components is put there once, and what cannot reach a component is said', needsKit, async () => {
  const files = (list: string): Record<string, string> => ({
    'src.tsx': `import { Name } from './Name';
export function App() { return <div className="${list}"><Name>one</Name><Name>two</Name></div>; }`,
    'Name.tsx': `export function Name({ children }: { children: string }) { return <p className="text-sm">{children}</p>; }`,
  });
  const spaced = await shown(files('space-y-4'));
  assert.deepEqual([spaced.around('one').rowGap, spaced.look('one').marginBottom, spaced.look('two').marginTop], [16, undefined, undefined]);
  assert.deepEqual(spaced.said, []);
  // a gap cannot be less than nothing, and a line between two is on one of them: the component has those on its own root
  const over = await shown(files('flex -space-x-2'));
  assert.deepEqual([over.said, over.look('one').marginEnd, over.look('two').marginEnd], [[], -8, undefined]);
  const lines = await shown(files('divide-y'));
  assert.deepEqual([lines.said, lines.around('one').borderBottomWidth, lines.around('two').borderBottomWidth], [[], 1, undefined]);
  // what stands there may be anything, so nobody can put it there
  const open = await shown({ 'src.tsx': `import type { ReactNode } from 'react';
const Any = ({ children }: { children: ReactNode }) => children;
export function App() { return <div className="flex -space-x-2"><Any><p>one</p></Any><Any><p>two</p></Any></div>; }` });
  assert.match(open.said.join('\n'), /native-style: -space-x-2 \(margin-.*<Any> is a component/);
});

test('a box that is no button knows whether a finger is on it, and each entry of a list by itself', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { useState, type HTMLAttributes } from 'react';
import './chips.css';
export function App() {
  const [picked, setPicked] = useState('');
  return <main>
    {['Slow', 'Wrong'].map((name) => <label key={name}><input type="checkbox" checked={picked === name} onChange={() => setPicked(name)} /><span className="chip" data-testid={name}>{name}</span></label>)}
    <Tile data-testid="tile" />
  </main>;
}
function Tile(props: HTMLAttributes<HTMLDivElement>) { return <div {...props} className="tile"><p>Tile</p></div>; }`,
    'chips.css': '.chip { display: inline-flex; padding: 4px; } .chip:active { opacity: 0.5; } .tile { opacity: 1; } .tile:active { opacity: 0.25; }',
  });
  assert.deepEqual(app.said, []);
  const { screen } = app;
  const shows = (id: string): unknown => (screen.get({ testID: id }).style as { opacity?: number }).opacity ?? 1;
  const one = { identifier: 0, pageX: 1, pageY: 1, locationX: 1, locationY: 1, timestamp: 1 };
  const finger = { ...one, touches: [one], changedTouches: [one] };
  assert.deepEqual(['Slow', 'Wrong', 'tile'].map(shows), [1, 1, 1]);
  await screen.fire({ testID: 'Slow' }, 'onTouchStart', finger);
  assert.deepEqual(['Slow', 'Wrong', 'tile'].map(shows), [0.5, 1, 1]);
  await screen.fire({ testID: 'Slow' }, 'onTouchEnd', finger);
  await screen.fire({ testID: 'tile' }, 'onTouchStart', finger);
  assert.deepEqual(['Slow', 'Wrong', 'tile'].map(shows), [1, 1, 0.25]);
  // a list that starts to scroll takes the finger
  await screen.fire({ testID: 'tile' }, 'onTouchCancel', finger);
  assert.deepEqual(['Slow', 'Wrong', 'tile'].map(shows), [1, 1, 1]);
});

test('a plain box, with nothing given to it, hears the finger as well', needsKit, async () => {
  const app = await shown({ 'src.tsx': `import './tile.css';\nexport function App() { return <div className="tile" data-testid="tile"><p>Tile</p></div>; }`, 'tile.css': '.tile:active { opacity: 0.25; }' });
  assert.deepEqual(app.said, []);
  await app.screen.fire({ testID: 'tile' }, 'onTouchStart', { identifier: 0, pageX: 1, pageY: 1, locationX: 1, locationY: 1, timestamp: 1 });
  assert.equal((app.screen.get({ testID: 'tile' }).style as { opacity?: number }).opacity, 0.25);
});

test('a held drawing mixes its colour from the text it is shown in, wherever that is', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './thumbs.css';
const thumb = <svg viewBox="0 0 20 20"><path d="M6 9v7" /></svg>;
export function App({ chosen }: { chosen: string }) {
  return <main>{['up', 'down'].map((v) => <button key={v} className="thumb" data-v={v} data-chosen={chosen === v || undefined}><span>{thumb}</span></button>)}</main>;
}`,
    'thumbs.css': '.thumb { color: #112233; } .thumb[data-chosen] { color: #ff0000; } .thumb svg { width: 18px; height: 18px; fill: color-mix(in srgb, currentColor 50%, transparent); stroke: currentColor; }',
  }, { props: { chosen: 'down' } });
  assert.deepEqual(app.said, []);
  const fills = [0, 1].map((at) => String(app.screen.get({ type: 'Svg', at }).props['fill']).replaceAll(' ', ''));
  assert.deepEqual(fills.map((one) => one.toLowerCase()), ['rgba(17,34,51,0.5)', 'rgba(255,0,0,0.5)']);
});
