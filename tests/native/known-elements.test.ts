import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { converted } from './converted.js';
import { checked } from './library-app.js';
import { moving } from './moving.js';

/** Code that looks for elements by tag, class and attribute, reads them, and presses what it found. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

interface Subject {
  tag: string;
  get: (name: string) => string | null;
  around: Subject | null;
}
const subject = (tag: string, attributes: Record<string, string> = {}, around: Subject | null = null): Subject => ({ tag, get: (name) => attributes[name] ?? null, around });

test('a selector means what it means in a browser', async () => {
  const { matches } = await loadNativeHelper<{ matches: (subject: Subject, selector: string) => boolean }>('element-selector');
  const list = subject('ul', { class: 'menu big', role: 'menu' });
  const item = subject('li', { 'data-id': 'a:1', class: 'row' }, list);
  const button = subject('button', { disabled: '', class: 'go now', 'data-state': 'open' }, item);
  const is = (selector: string, of = button): boolean => matches(of, selector);
  for (const selector of ['button', '*', '.go', '.now.go', 'button.go', 'button:disabled', '[data-state]', '[data-state="open"]', "[data-state='open']", '[data-state=open]', 'li button', 'li > button', 'ul>li > .go', '.menu .go', '[role="menu"] [data-id] button', 'a, button', ':is(a, button)', 'button:not(.x)', 'button:not(:enabled)', '[class~="now"]', '[data-state^="op"]']) assert.ok(is(selector), selector);
  for (const selector of ['a', '.g', 'button.x', 'button:enabled', '[data-state="ope"]', 'ol button', 'ul > button', '.go .menu', 'button:not(.go)', 'button:not(:disabled)', ':hover', 'button:focus-visible', 'a, li', 'li:disabled']) assert.ok(!is(selector), selector);
  // what CSS.escape writes
  assert.ok(is('[data-id="a\\:1"]', item));
  assert.ok(is('.a\\:1', subject('i', { class: 'a:1' })));
  assert.throws(() => is('button >'), SyntaxError);
});

const MENU = `import { useRef, useState } from 'react';
export default function Menu({ items = ['Copy', 'Paste', 'Cut'] }: { items?: string[] }) {
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState('none');
  const press = (selector: string) => {
    const el = root.current?.querySelector<HTMLElement>(selector);
    if (!el) return setPicked('missing');
    el.click();
  };
  return <div ref={root}>
    <button data-testid="second" onClick={() => press('[data-item="Paste"]')}>Second</button>
    <button data-testid="off" onClick={() => press('.item:disabled')}>Off</button>
    <button data-testid="gone" onClick={() => press('[data-item="Print"]')}>Gone</button>
    <button data-testid="count" onClick={() => setPicked(String(Array.from(root.current!.querySelectorAll<HTMLButtonElement>('.item')).filter((b) => !b.disabled).map((b) => b.dataset.item).join()))}>Count</button>
    <ul>{items.map((item) => <li key={item}><button type="button" className="item" data-item={item} disabled={item === 'Cut'} onClick={() => setPicked(item)}>{item}</button></li>)}</ul>
    <p data-testid="picked">{picked}</p>
  </div>;
}`;

test('code finds an element by its attribute and presses it as a finger does; one that is disabled stays as it is', needsKit, async () => {
  const screen = await moving(MENU);
  assert.deepEqual(errors(screen), []);
  const picked = (): string => screen.get({ testID: 'picked' }).text;
  await screen.press({ testID: 'second' });
  assert.equal(picked(), 'Paste');
  await screen.press({ testID: 'off' });
  assert.equal(picked(), 'Paste');
  await screen.press({ testID: 'gone' });
  assert.equal(picked(), 'missing');
  await screen.press({ testID: 'count' });
  assert.equal(picked(), 'Copy,Paste');
  // in the order of the screen, also after the list has changed
  await screen.update({ items: ['Paste', 'New', 'Copy'] });
  await screen.press({ testID: 'count' });
  assert.equal(picked(), 'Paste,New,Copy');
});

test('an event finds the row it came from, and what the row says', needsKit, async () => {
  const screen = await moving(`import { useState } from 'react';
  export default function Rows() {
    const [at, setAt] = useState('nowhere');
    const down = (e: React.MouseEvent<HTMLDivElement>) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row]');
      setAt(row ? \`\${row.dataset.row} \${row.getAttribute('data-kind')} \${row.hasAttribute('data-none')} \${row.matches(':hover')}\` : 'outside');
    };
    return <div data-testid="list" onClick={down}>
      <div data-row={1} data-kind="first"><div data-testid="one" onClick={down}><hr /></div></div>
      <div data-row={2} data-kind="second"><div data-testid="two" onClick={down}><hr /></div></div>
      <p data-testid="at">{at}</p>
    </div>;
  }`);
  // the finger that pressed is on the row, and `:hover` does not say so
  assert.deepEqual(errors(screen).map((d) => { const { code, line } = d as { code: string; line: number }; return `${code} ${line}`; }), ['native-hover 6']);
  assert.doesNotMatch(screen.code, /:hover/);
  const down = async (testID: string): Promise<string> => {
    await screen.press({ testID });
    return screen.get({ testID: 'at' }).text;
  };
  assert.equal(await down('two'), '2 second false false');
  assert.equal(await down('one'), '1 first false false');
  assert.equal(await down('list'), 'outside');
});

test('an attribute that only code reads is written and read; so is one that a style looks at, with a text only known when it runs', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ open }: { open: string }) {
  const box = useRef<HTMLDivElement>(null);
  const run = () => {
    box.current!.dataset.seen = 'yes';
    box.current!.setAttribute('data-open', open);
    if (box.current!.dataset.seen) box.current!.removeAttribute('data-seen');
  };
  return <div ref={box} onClick={run} className="data-[open]:opacity-50"><hr/></div>;
}`);
  assert.deepEqual(c.said('native-node'), []);
  assert.match(c.code, /write\(box\.current!?, 'data-open', anyText\(open, true\)\)/);
  assert.match(c.code, /writeData\(box\.current!?, 'seen', 'yes'\)/);
  assert.match(c.code, /if \(readData\(box\.current!?, 'seen'\)\) writeAttribute\(box\.current!?, 'data-seen', null\)/);
});

test('code finds an element of any component by its id; one that only the page around the app has is refused', needsKit, async () => {
  const screen = await moving(`import { useId, useState } from 'react';
function Row({ id, name, onPick }: { id: string; name: string; onPick: (name: string) => void }) {
  return <button type="button" id={id} onClick={() => onPick(name)}>{name}</button>;
}
export default function List({ names = ['One', 'Two'] }: { names?: string[] }) {
  const id = useId();
  const [picked, setPicked] = useState('none');
  const rowId = (name: string) => \`\${id}-\${name}\`;
  const press = (name: string) => document.getElementById(rowId(name))?.click();
  return <div>
    <button data-testid="two" onClick={() => press('Two')}>Second</button>
    <button data-testid="none" onClick={() => setPicked(document.getElementById(rowId('Three')) ? 'there' : 'missing')}>Third</button>
    {names.map((name) => <Row key={name} id={rowId(name)} name={name} onPick={setPicked}/>)}
    <p data-testid="picked">{picked}</p>
  </div>;
}`);
  assert.deepEqual(errors(screen), []);
  const picked = (): string => screen.get({ testID: 'picked' }).text;
  await screen.press({ testID: 'two' });
  assert.equal(picked(), 'Two');
  await screen.press({ testID: 'none' });
  assert.equal(picked(), 'missing');
  // gone from the screen, gone for the code
  await screen.update({ names: ['One'] });
  await screen.press({ testID: 'none' });
  await screen.press({ testID: 'two' });
  assert.equal(picked(), 'missing');
  const page = await checked({ 'App.tsx': `export const App = () => <p id="here" onClick={() => console.log(document.getElementById('app-root')?.id)}>x</p>;` });
  assert.match(errors(page).map((d) => (d as { message: string }).message).join(), /document does not exist on a phone/);
});

test('the element under a finger is the one it is on, or none', needsKit, async () => {
  const code = `import { useRef, useState } from 'react';
export default function Days({ days = ['a', 'b', 'c'] }: { days?: string[] }) {
  const grid = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState('none');
  const track = (x: number, y: number) => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-day]');
    setOn(el && grid.current?.contains(el) ? el.dataset.day ?? '' : 'none');
  };
  return <div ref={grid} data-day="all">
    <button data-testid="second" onClick={() => track(15, 5)}>Second</button>
    <button data-testid="edge" onClick={() => track(20, 0)}>Edge</button>
    <button data-testid="gap" onClick={() => track(5, 50)}>Gap</button>
    <button data-testid="off" onClick={() => track(500, 5)}>Off</button>
    <p>{days.map((day) => <i key={day} data-day={day}/>)}</p>
    <p data-testid="on">{on}</p>
  </div>;
}`;
  const place = (view: { props: Record<string, unknown> }): { x: number; y: number; width: number; height: number } | null => {
    const at = 'abc'.indexOf(String(view.props['data-day'] ?? view.props.testID ?? '-'));
    return at === -1 ? { x: 0, y: 0, width: 100, height: 100 } : { x: at * 10, y: 0, width: 10, height: 10 };
  };
  const screen = await moving(code.replace('<i key={day} data-day={day}/>', '<i key={day} data-day={day} data-testid={day}/>'), { layout: place as never });
  assert.deepEqual(errors(screen), []);
  const on = async (button: string): Promise<string> => {
    await screen.press({ testID: button });
    return screen.get({ testID: 'on' }).text;
  };
  // what is inside another lies over it, a box ends before its far edge, and beside them is the grid itself
  assert.deepEqual([await on('second'), await on('edge'), await on('gap'), await on('off')], ['b', 'c', 'all', 'none']);
  assert.deepEqual(checkNative((await toNative({ 'src.tsx': code })).files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
});

test('code asks an element for one of its classes', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
export function App({ items = ['a', 'b', 'c'] }: { items?: string[] }) {
  const list = useRef<HTMLUListElement>(null);
  const [said, setSaid] = useState('');
  const count = () => {
    let rows = 0;
    for (const el of list.current?.querySelectorAll<HTMLElement>('li') ?? []) if (el.classList.contains('row')) rows++;
    setSaid(String(rows));
  };
  return <div>
    <ul ref={list}><li className="head">Names</li>{items.map((item) => <li key={item} className={item === 'b' ? 'row on' : 'row'}>{item}</li>)}</ul>
    <button data-testid="count" onClick={count}>Count</button>
    <p data-testid="said">{said}</p>
  </div>;
}`);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'count' });
  assert.equal(screen.get({ testID: 'said' }).text, '3');
});

test('a child is found by its parent, not by one further out', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Lists() {
    const root = useRef<HTMLDivElement>(null);
    const [at, setAt] = useState('');
    return <div ref={root}>
      <section><p title="near">a</p><div><p title="far">b</p></div></section>
      <button data-testid="ask" onClick={() => setAt(Array.from(root.current!.querySelectorAll('section > p')).map((p) => p.getAttribute('title')).join())}>Ask</button>
      <i data-testid="at">{at}</i>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'ask' });
  assert.equal(screen.get({ testID: 'at' }).text, 'near');
});

test('an element that a part of a library takes over is still found', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  import { Slot } from '@radix-ui/react-slot';
  export default function Panel() {
    const root = useRef<HTMLDivElement>(null);
    const [at, setAt] = useState('none');
    return <div ref={root}>
      <Slot onClick={() => setAt((was) => was + ' slot')}><button data-tab="one" onClick={() => setAt('own')}>One</button></Slot>
      <button data-testid="go" onClick={() => root.current?.querySelector<HTMLElement>('[data-tab="one"]')?.click()}>Go</button>
      <i data-testid="at">{at}</i>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'go' });
  assert.equal(screen.get({ testID: 'at' }).text, 'own slot');
});

test('what cannot be told is refused, and elements nobody asks for stay as they are', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ where }: { where: string }) {
  const box = useRef<HTMLDivElement>(null);
  const run = () => {
    box.current!.querySelector(where);
    box.current!.querySelector('div + p');
    box.current!.querySelector('p:first-child');
    box.current!.querySelector('p');
    box.current!.querySelector<HTMLElement>(where)!.click();
  };
  return <div ref={box} onClick={run}><p>One</p><hr/></div>;
}`);
  assert.deepEqual(c.said('native-node').sort(), ['error 10', 'error 6', 'error 7', 'error 8']);
  assert.doesNotMatch(c.code, /[cC]lick\(/);
  assert.match(c.code, /<Known tag="p">\s*<Text>One<\/Text>\s*<\/Known>/);
  assert.equal(c.code.match(/<Known/g)?.length, 1);
});

test('the output holds up against the types of the packages', needsKit, async () => {
  const { files } = await toNative({ 'src.tsx': MENU });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
});

test('a question for :hover is never so, which is said, as a finger enters and leaves; one for the focus ring loses nothing', async () => {
  const c = await converted(`
import { useRef, useState } from 'react';
export function A() {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const later = () => { setTimeout(() => {
    if (!root.current!.matches(':hover')) setOpen(false);
  }, 200); };
  const ring = () => root.current!.matches(':focus-visible');
  return <div ref={root} onMouseEnter={() => setOpen(true)} onMouseLeave={later} onClick={() => console.log(ring())}>{open && <p>Items</p>}</div>;
}`);
  assert.deepEqual(c.said('native-hover').filter((one) => !one.startsWith('info')), ['warning 7']);
});

test('`in` asks the data of an element what hasAttribute() asks, and that of any other object what it did', needsKit, async () => {
  const source = `
import { useState } from 'react';
const chart = { dataset: { danger: 1 } };
export function App() {
  const [told, tell] = useState('nothing');
  const ask = (el: Element | null) => tell(el instanceof HTMLElement && el.matches('.row') && 'isDanger' in el.dataset ? 'danger' : 'safe');
  return (
    <div>
      <p>{told} {String('danger' in chart.dataset)}</p>
      <button className="row" data-is-danger="" onClick={(event) => ask(event.currentTarget)}>Delete</button>
      <button className="row" onClick={(event) => ask(event.currentTarget)}>Rename</button>
    </div>
  );
}`;
  const { files, diagnostics } = await toNative({ 'App.tsx': source });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const screen = await render(files, { entry: 'App.tsx', component: 'App' });
  assert.match(screen.text(), /nothing true/);
  await screen.press({ role: 'button', name: 'Delete' });
  assert.match(screen.text(), /danger true/);
  await screen.press({ role: 'button', name: 'Rename' });
  assert.match(screen.text(), /safe true/);
  await screen.unmount();
});

test('a table gives its rows, its head and its foot, and a row its cells', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Sheet({ foot = true }: { foot?: boolean }) {
    const table = useRef<HTMLTableElement>(null);
    const body = useRef<HTMLTableSectionElement>(null);
    const [said, say] = useState('');
    const ask = () => {
      const t = table.current;
      if (!t) return;
      const ids: string[] = [];
      for (const tr of t.rows) ids.push(tr.dataset.id ?? '-');
      const last = [...body.current!.rows].at(-1);
      say([ids.join(''), body.current?.rows.length, t.tHead?.dataset.part, t.tFoot ? 'foot' : 'no foot', t.tBodies.length, last?.cells.length, last?.cells[1]?.dataset.of].join(' '));
    };
    return <div>
      <table ref={table}>
        <thead data-part="head"><tr data-id="h"><th data-of="n">Name</th></tr></thead>
        <tbody ref={body}>{['a', 'b'].map((id) => <tr key={id} data-id={id}><td data-of="n">{id}</td><td data-of="v">1</td></tr>)}</tbody>
        {foot && <tfoot><tr data-id="f"><td>Sum</td></tr></tfoot>}
      </table>
      <button data-testid="ask" onClick={ask}>Ask</button><p data-testid="said">{said}</p>
    </div>;
  }`);
  const wrong = screen.diagnostics.filter((d) => d.severity !== 'info' && d.code !== 'native-table');
  assert.deepEqual(wrong, []);
  assert.doesNotMatch(screen.code, /\.rows\b|\.tHead\b|\.cells\b/);
  await screen.press({ testID: 'ask' });
  assert.equal(screen.get({ testID: 'said' }).text, 'habf 2 head foot 1 2 v');
  await screen.update({ foot: false });
  await screen.press({ testID: 'ask' });
  assert.equal(screen.get({ testID: 'said' }).text, 'hab 2 head no foot 1 2 v');
});

test('a heading whose level is a prop is found by its class', async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Group({ level = 3 }: { level?: number }) {
    const root = useRef<HTMLDivElement>(null);
    const [said, say] = useState('');
    const H = \`h\${level}\` as 'h3';
    return <div ref={root}>
      <section className="group"><H className="heading" data-part="title">Todo</H></section>
      <button data-testid="ask" onClick={() => say(root.current?.querySelector('.group')?.querySelector<HTMLElement>('.heading')?.dataset.part ?? 'nothing')}>Ask</button><p data-testid="said">{said}</p>
    </div>;
  }`);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  await screen.press({ testID: 'ask' });
  assert.equal(screen.get({ testID: 'said' }).text, 'title');
});

test('a change of a tick has a native event to ask for the keys that are held', async () => {
  const screen = await moving(`import { useState } from 'react';
  export default function Row() {
    const [said, say] = useState('');
    return <div><input type="checkbox" aria-label="Pick" onChange={(e) => say(String((e.nativeEvent as MouseEvent).shiftKey))} /><p data-testid="said">{said}</p></div>;
  }`);
  await screen.press({ role: 'checkbox' });
  assert.equal(screen.get({ testID: 'said' }).text, 'false');
});
