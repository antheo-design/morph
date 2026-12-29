import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looked } from './looked.js';
import { needsKit, shown } from './shown.js';

/** What a browser shows only under a pointer: on a phone it has to be there, or nobody can ever press it. */

const hover = (c: { diagnostics: readonly { code: string; message: string }[] }): string[] => c.diagnostics.filter((d) => d.code === 'native-hover').map((d) => d.message.replace(/^(What is only there|Styles for hover)[^:]*/, '$1'));

test('a button that a pointer on its row brings is always there, as it looks under the pointer', async () => {
  const c = await looked(`export function Row({ onRemove }: { onRemove: () => void }) {
  return <li className="group flex p-2 hover:bg-gray-100"><span>Milk</span>
    <button onClick={onRemove} className="opacity-0 translate-x-2 rounded bg-white group-hover:translate-x-0 group-hover:opacity-100 hover:bg-red-500">x</button></li>;
}`);
  const button = c.style('button');
  assert.equal(button.opacity ?? 1, 1);
  assert.doesNotMatch(JSON.stringify(button.transform ?? []), /8/);
  assert.equal(button.backgroundColor, '#ffffff');
  assert.equal(c.style('row').backgroundColor, undefined);
  assert.deepEqual(hover(c).sort(), ['Styles for hover: hover:bg-gray-100 and 1 more.', 'What is only there: group-hover:opacity-100 and 1 more.']);
});

test('what holds the buttons is there too, and what makes room for them stays away', async () => {
  const c = await looked(`export function Message({ time, onReply, onPin }: { time: string; onReply: () => void; onPin: () => void }) {
  return <article className="group p-2"><time className="visible group-hover:invisible group-hover:text-red-500">{time}</time>
    <div className="hidden gap-1 group-hover:flex"><button onClick={onReply}>Reply</button><button onClick={onPin}>Pin</button></div></article>;
}`);
  assert.match(c.code, /Reply/);
  assert.doesNotMatch(c.code, /display: 'none'/);
  // the time makes room; that it would turn red under a pointer is of no use then
  assert.equal(c.style('time').opacity, 0);
  assert.doesNotMatch(c.code, /fb2c36/);
});

test('a glow, a tooltip and a control that is only brighter under a pointer stay as they are at rest', async () => {
  const c = await looked(`export function Card() {
  return <div className="group relative p-2"><div className="absolute inset-0 bg-red-500 opacity-0 group-hover:opacity-100" />
    <span role="tooltip" className="opacity-0 group-hover:opacity-100">Copies the link</span>
    <button className="opacity-60 hover:opacity-100">Copy</button></div>;
}`);
  assert.deepEqual([...c.code.matchAll(/opacity: ([\d.]+)/g)].map((m) => m[1]).sort(), ['0', '0', '0.6']);
  assert.deepEqual(hover(c), ['Styles for hover: group-hover:opacity-100 and 1 more.']);
});

test('a group in another component counts, and so does a component that is a button by its name', async () => {
  const c = await looked(`declare function CopyButton(props: { className?: string; text: string }): React.ReactNode;
export function Remove({ onClick }: { onClick: () => void }) { return <button onClick={onClick} className="opacity-0 group-hover/row:opacity-100">x</button>; }
export function Line({ text }: { text: string }) { return <div className="group/line"><p>{text}</p><div className="opacity-0 group-hover/line:opacity-100"><CopyButton text={text} /></div></div>; }`);
  assert.doesNotMatch(c.code, /opacity: 0\b/);
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('the same in a style sheet, also when it is said the other way round', async () => {
  const c = await looked(`import './row.css';
export function Row() { return <div className="row"><button className="bin">x</button><button className="pin">y</button><button className="off">z</button></div>; }`, { 'row.css': `.bin { opacity: 0; transition: opacity 0.2s } .row:hover .bin { opacity: 0.8 }
.row:not(:hover) .pin { opacity: 0; width: 20px }
.off { opacity: 0 } @media (min-width: 900px) { .row:hover .off { opacity: 1 } }` });
  assert.deepEqual([c.style('button').opacity, c.style('button2').opacity ?? 1, c.style('button2').width, c.style('button3').opacity ?? 1, c.style('buttonNarrow').opacity], [0.8, 1, 20, 1, 0]);
  assert.match(c.code, /width < 900 && styles\.buttonNarrow/);
});

test('a style for a pointer or the focus on something that cannot be seen from here is still one for those', async () => {
  const { diagnostics } = await looked(
    `import type { ReactNode } from 'react';
    import './row.css';
    export function Row({ children }: { children: ReactNode }) { return <div className="row">{children}</div>; }`,
    { 'row.css': '.row { padding: 4px; } .row:has(a:focus-visible) { outline: 2px solid red; } .row:has(a:hover) { opacity: 0.5; } .row:has(> p) { padding: 0; }' },
  );
  assert.deepEqual(diagnostics.filter((d) => /^native-(?:state|hover|focus)$/.test(d.code)).map((d) => `${d.code} ${d.severity}`).sort(), ['native-focus info', 'native-hover info', 'native-state warning']);
});

test('a style for the focus of what is in a label is one for the keyboard, also with words beside it', async () => {
  const { diagnostics } = await looked(
    `import './pick.css';
    export function Pick({ label, on }: { label: string; on: boolean }) { return <label className="pick"><input type="radio" checked={on} onChange={() => {}} />{label}</label>; }`,
    { 'pick.css': '.pick { padding: 4px; } .pick:has(:focus-visible) { outline: 2px solid red; }' },
  );
  assert.deepEqual(diagnostics.filter((d) => d.code.startsWith('native-st') && d.severity !== 'info').map((d) => d.message), []);
});

test('an element that is told of enter and leave knows whether a finger is on it', needsKit, async () => {
  const app = await shown(`import { useState } from 'react';
export function App() {
  const [said, setSaid] = useState('nothing');
  return <main>
    <input aria-label="Field" onMouseEnter={() => {}} onMouseLeave={() => {}} onBlur={(event) => setSaid(event.currentTarget.matches(':hover') ? 'on it' : 'off it')} />
    <p>{said}</p>
  </main>;
}`);
  assert.deepEqual(app.said, []);
  await app.screen.fire('Field', 'onTouchStart', { identifier: 0, pageX: 1, pageY: 1, locationX: 1, locationY: 1, timestamp: 1 });
  await app.screen.fire('Field', 'onBlur');
  assert.match(app.screen.text(), /on it/);
  await app.screen.fire('Field', 'onTouchEnd', { identifier: 0, pageX: 1, pageY: 1, locationX: 1, locationY: 1, timestamp: 2 });
  await app.screen.fire('Field', 'onBlur');
  assert.match(app.screen.text(), /off it/);
});
