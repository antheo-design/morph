import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeContext, NativePass } from '../../src/targets/native/plan.js';
import { looked } from './looked.js';

test('a grid of columns stands in the Grid helper; a span is told to its cell', async () => {
  const c = await looked(`export function Plans() {
  return <div className="grid grid-cols-3 gap-4"><div className="col-span-2 border"><hr/></div><div className="border"><hr/></div></div>;
}`);
  const grid = c.attributes('Grid');
  assert.equal(grid.columns, '3');
  assert.equal(c.attributes('Cell').span, '2');
  // a grid with children side by side would need no helper: this one does, and says nothing was lost
  assert.deepEqual(c.said('native-grid'), []);
  assert.ok(!/gridTemplate|display: 'grid'/.test(c.code), c.code);
});

test('columns that change with the width of the window are asked when it runs', async () => {
  const c = await looked(`export function Plans() {
  return <div className="grid grid-cols-1 md:grid-cols-2 gap-4"><p className="border">a</p><p className="border">b</p></div>;
}`);
  assert.equal(c.attributes('Grid').columns, 'width>=768?2:1');
});

test('the smallest width of a repeated column is kept', async () => {
  const c = await looked(`export function Photos() {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2"><p>a</p><p>b</p></div>;
}`);
  assert.equal(c.attributes('Grid').least, '120');
});

test('fixed covers the screen from the top of the app, with its own layer', async () => {
  const c = await looked(`export function Sheet({ open }: { open: boolean }) {
  return <div className="border p-2">{open && <div className="fixed inset-0 bg-black/50"><p>x</p></div>}</div>;
}`);
  assert.ok('cover' in c.attributes('Overlay'), c.code);
  assert.ok(!/'fixed'/.test(c.code), c.code);
});

test('a list that scrolls sideways is a ScrollView with its bar hidden and its stops set', async () => {
  const c = await looked(`export function Row() {
  return <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 [scrollbar-width:none]"><div className="w-40 shrink-0 snap-start border"><hr/></div><div className="w-40 shrink-0 snap-start border"><hr/></div></div>;
}`);
  const scroll = c.attributes('ScrollView');
  assert.equal(scroll.horizontal, 'true');
  assert.equal(scroll.showsHorizontalScrollIndicator, 'false');
  // one stop is a child of 160 and the space of 12 after it
  assert.equal(scroll.snapToInterval, '172');
});

test('the words in a box take its text style, and a word in a sentence only what differs', async () => {
  const c = await looked(`export function Note() {
  return <div className="border p-2 text-sm text-red-500 text-center"><p>one <strong>two</strong></p></div>;
}`);
  const words = c.style('text');
  assert.deepEqual([words.color, words.fontSize, words.lineHeight, words.textAlign], ['#fb2c36', 14, 20, 'center']);
  // a View has no text style: none is left on the box
  assert.equal(c.style('note').color, undefined);
  assert.equal(c.style('note').fontSize, undefined);
});

test('the browser\'s own look is there where no reset takes it away, and is not under Tailwind', async () => {
  const plain = await looked(`import './a.css';\nexport function T() { return <h1 className="a">x</h1>; }`, { 'a.css': '.a { color: red }' });
  assert.deepEqual([plain.style('t').fontSize, plain.style('t').fontWeight], [32, '700']);
  const reset = await looked('export function T() { return <h1 className="text-red-500">x</h1>; }');
  assert.deepEqual([reset.style('t').fontSize, reset.style('t').fontWeight], [16, undefined]);
});

test('::after is a box or a Text of its own, and an empty one without a look is nothing', async () => {
  const c = await looked(`export function Label() { return <label className="after:ml-0.5 after:content-['*'] after:text-red-500">Email</label>; }`);
  // a margin inside a line of text does nothing on a phone, so the 2 points (0.125rem) are a box of that width
  assert.match(c.code, /Email<View style=\{\{\s*width: 2\s*\}\} \/><Text style=\{styles\.labelAfterText\}>\*<\/Text>/);
  assert.equal(c.style('labelAfterText').color, '#fb2c36');
  const d = await looked(`export function Line() { return <div className="relative border before:absolute"><hr/></div>; }`);
  assert.ok(!/absolute/.test(d.code), d.code);
});

/** A stand-in for the motion pass: takes every change and animation of the look, and nothing else. */
const taking = (saw: (ctx: NativeContext) => void): NativePass => ({
  name: 'taking',
  analyse(ctx) {
    saw(ctx);
    for (const { look } of ctx.elements.values()) for (const part of [...(look?.changes ?? []), ...(look?.animations ?? []), ...(look?.paints ?? [])]) part.takenBy = 'taking';
  },
  apply() {},
});

const CARD = `import { useState } from 'react';
export function Card() {
  const [open, setOpen] = useState(false);
  return <button onClick={() => setOpen(!open)} className={\`border transition-opacity duration-300 ease-out \${open ? 'opacity-100' : 'opacity-50'}\`}><hr/></button>;
}`;

test('what changes with a transition is set at once when no pass moves it, and said', async () => {
  const c = await looked(CARD, {}, []);
  assert.match(c.code, /opacity/);
  assert.equal(c.said('native-still').length, 1);
});

test('a pass that takes a change finds its value, time and curve, and the style leaves the property out', async () => {
  let seen: unknown;
  const c = await looked(CARD, {}, [taking((ctx) => {
    const [change] = [...ctx.elements.values()].flatMap((p) => p.look?.changes ?? []);
    seen = change && { property: change.property, of: change.of, by: change.by, seconds: change.seconds, delay: change.delay, ease: change.ease, still: change.still };
  })]);
  assert.deepEqual(seen, { property: 'opacity', of: 'box', by: 'state', seconds: 0.3, delay: 0, ease: 'cubic-bezier(0, 0, 0.2, 1)', still: false });
  assert.ok(!/opacity/.test(c.code), c.code);
  assert.deepEqual(c.said('native-still'), []);
});

test('an animation tells its steps, how long and how often', async () => {
  let seen: unknown;
  await looked('export function Wait() { return <div className="size-4 animate-spin border"><hr/></div>; }', {}, [taking((ctx) => {
    const [spin] = [...ctx.elements.values()].flatMap((p) => p.look?.animations ?? []);
    seen = spin && [spin.name, spin.seconds, spin.times, spin.ease, spin.steps.map((s) => [s.at, [...s.style.keys()].join()])];
  })]);
  const [name, seconds, times, ease, steps] = seen as [string, number, unknown, string, [number, string][]];
  assert.deepEqual([name, seconds, times, ease], ['spin', 1, 'infinite', 'linear']);
  assert.deepEqual(steps.at(-1), [1, 'transform']);
});

test('words for a screen reader stay there for it, and nothing is said about them', async () => {
  const c = await looked('export function Close() { return <button className="p-2"><span className="sr-only">Close</span></button>; }');
  assert.match(c.code, />Close<\/Text>/);
  assert.deepEqual([c.style('box').width, c.style('box').height, c.style('box').overflow], [1, 1, 'hidden']);
  // a phone does not read out what has an opacity of 0
  assert.ok(!/opacity/.test(c.code), c.code);
  assert.deepEqual(c.diagnostics.filter((d) => d.severity === 'warning'), []);
});

test('what has nothing between two values changes at once on the web too, so nothing is said of it', async () => {
  const c = await looked(`export function Box({ open }: { open: boolean }) {
  return <div className={\`border transition-all duration-200 \${open ? 'flex flex-col' : 'hidden'}\`}><hr/></div>;
}`, {}, []);
  assert.match(c.code, /display: 'none'/);
  assert.deepEqual(c.said('native-still'), []);
  const d = await looked(`export function Box({ open }: { open: boolean }) {
  return <div className={\`border transition-all duration-200 \${open ? 'h-8' : 'h-4'}\`}><hr/></div>;
}`, {}, []);
  assert.equal(d.said('native-still').length, 1);
});

test('a row that is wider than its box by the margins it has on both sides', async () => {
  const css = (over: string): string => `ul { margin: 0; padding: 0; } .in { margin-inline: -8px; width: calc(100% + ${over}); padding-inline: 8px; border: 0; background: none; box-sizing: border-box; }`;
  const source = 'import "./a.css";\nexport function Rows({ onRow }: { onRow: () => void }) { return <ul><li><button type="button" className="in" onClick={onRow}><span>One</span></button></li></ul>; }';
  const c = await looked(source, { 'a.css': css('16px') });
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(c.code, /margin(?:Horizontal|Left|Start): -8/);
  assert.doesNotMatch(c.code, /calc\(/);
  // by more than its margins: no margin says that, and a box around it does
  const more = await looked(source, { 'a.css': css('40px') });
  assert.deepEqual(more.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(more.code, /spare=\{\{\s*x: -40,\s*width: '100%',?\s*\}\}/);
});

test('a part of a library stands where it is, so what it draws in its place does too', async () => {
  const css = '.in { margin-inline: -8px; width: calc(100% + 16px); padding-inline: 8px; border: 0; box-sizing: border-box; }';
  const row = (part: string): string => `import './a.css';\n${part}\nexport function Rows() { return <div><div><Row render={<button type="button" className="in">One</button>} /></div></div>; }`;
  const spared = async (part: string): Promise<number> => {
    const { code, diagnostics } = await looked(row(part), { 'a.css': css });
    assert.deepEqual(diagnostics.filter((d) => d.message.includes('(width)')), []);
    return code.match(/<Spared/g)?.length ?? 0;
  };
  assert.equal(await spared("import { Row } from 'some-rows';"), 0);
  // one of the project may put a box around it, so the margins alone do not say it
  assert.equal(await spared("import type { ReactNode } from 'react';\nfunction Row({ render }: { render: ReactNode }) { return <div className=\"flex\">{render}</div>; }"), 1);
});

test('a limit that is all there is between the margins says nothing; any other sum is a box around the element', async () => {
  const spared = async (limit: string): Promise<string | undefined> => {
    const css = `.in { display: flex; margin: -3px -5px; max-inline-size: calc(100% + ${limit}); }`;
    const { code, diagnostics } = await looked('import "./a.css";\nexport const Head = () => <div><div className="in"><b>a</b></div></div>;', { 'a.css': css });
    assert.deepEqual(diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message), []);
    return /spare=\{\{([^}]*)\}\}/.exec(code)?.[1]?.replace(/\s/g, '');
  };
  assert.equal(await spared('10px'), undefined);
  assert.equal(await spared('30px'), "x:-30,maxWidth:'100%'");
});

const told = (all: readonly { severity: string; message: string }[]): string[] => all.filter((d) => d.severity !== 'info').map((d) => d.message);

test('a component whose root says by its props how much of a grid it covers has that in each place', async () => {
  const { code, diagnostics } = await looked(`type Size = 'sm' | 'lg';
const spans: Record<Size, string> = { sm: 'col-span-1', lg: 'col-span-3 row-span-2' };
function Tile({ title, wide = false }: { title: string; wide?: boolean }) { return <div className={\`p-2 \${wide ? 'col-span-2' : ''}\`}>{title}</div>; }
function Box({ size = 'sm' }: { size?: Size }) { return <section className={spans[size]}>box</section>; }
const Either = (props: { wide?: boolean }) => <div className={props.wide ? 'col-span-2' : 'col-span-3'}>either</div>;
export default function Dash({ big, size }: { big: boolean; size: Size }) {
  return <div className="grid grid-cols-3"><Tile title="a" wide /><Tile title="b" /><Tile title="c" wide={big} /><Box size="lg" /><Box /><Box size={size} /><Either wide /><Either /></div>;
}`);
  assert.deepEqual(told(diagnostics), []);
  const cells = [...code.matchAll(/<Cell ([^>]*)>\s*<(\w+)/g)].map(([, props, name]) => `${name} ${props}`);
  assert.deepEqual(cells, ['Tile span={2}', 'Tile span={big ? 2 : undefined}', 'Box span={3} rows={2}', "Box span={size === 'lg' ? 3 : undefined} rows={size === 'lg' ? 2 : undefined}", 'Either span={2}', 'Either span={3}']);
});

test('what a component only knows itself of its place in a grid is told', async () => {
  const own = await looked(`import { useState } from 'react';
function Later() { const [on, set] = useState(false); return <button onClick={() => set(!on)} className={on ? 'col-span-2' : 'col-span-3'}>later</button>; }
export function App() { return <div className="grid grid-cols-3"><Later /></div>; }`);
  assert.match(told(own.diagnostics).join(), /<Later> works out by itself/);
  const two = await looked(`function Late({ on }: { on: boolean }) { if (!on) return <p>off</p>; return <p className="col-span-2">on</p>; }
export function App({ on }: { on: boolean }) { return <div className="grid grid-cols-3"><Late on={on} /></div>; }`);
  assert.match(told(two.diagnostics).join(), /<Late> works out by itself/);
});

test('grid-template names rows, columns and parts in one line', async () => {
  const { code, diagnostics } = await looked(`import './app.css';
export function App() { return <div><header className="head"><b className="pic" /><h2 className="name">Name</h2><p className="bio">Bio</p></header><div className="plain"><hr /><hr /></div></div>; }`, {
    'app.css': `.head { display: grid; grid-template: 'pic name' auto 'pic bio' 1fr / 80px 1fr; } .pic { grid-area: pic; height: 9px } .name { grid-area: name } .bio { grid-area: bio } .plain { display: grid; grid-template: 20px 30px / 1fr 2fr; }`,
  });
  assert.deepEqual(told(diagnostics), []);
  assert.match(code, /<Grid columns=\{\[80, '1fr'\]\} rows=\{\['auto', '1fr'\]\}/);
  assert.deepEqual([...code.matchAll(/<Cell ([^>]*)>/g)].map(([, props]) => props), ['rows={2} column={1} row={1}', 'column={2} row={1}', 'column={2} row={2}']);
  assert.match(code, /<Grid columns=\{\['1fr', '2fr'\]\} rows=\{\[20, 30\]\}/);
});

test('an item that shares a height is as high as its content where nothing says that height', async () => {
  const basis = async (around: string, more = ''): Promise<unknown> => {
    const { style, code } = await looked(`import './app.css';
import type { ReactNode } from 'react';
${more}
export function App() { return ${around.replace('BODY', '<div className="col"><h2>Title</h2><div className="body"><hr /></div></div>')}; }`, {
      'app.css': '.col { display: flex; flex-direction: column } .body { flex: 1 } .high { height: 300px } .most { max-height: 300px } .over { position: fixed; inset: 0 } .mid { display: flex; align-items: center } .row { display: flex }',
    });
    const [, name = ''] = /<(?:View|ScrollView) style=\{styles\.(\w+)\}>\s*<View role=/.exec(code) ?? [];
    const { flex, flexGrow, flexBasis } = style(name);
    return flex ?? { flexGrow, ...(flexBasis !== undefined && { flexBasis }) };
  };
  const [shares, grows] = [1, { flexGrow: 1 }];
  assert.deepEqual(await basis('BODY'), grows);
  assert.deepEqual(await basis('<div>BODY</div>'), grows);
  assert.deepEqual(await basis('<div className="col most"><h2>Title</h2><div className="body"><hr /></div></div>'), grows);
  assert.deepEqual(await basis('<div className="over mid">BODY</div>'), grows);
  assert.deepEqual(await basis('<div className="col high"><h2>Title</h2><div className="body"><hr /></div></div>'), shares);
  assert.deepEqual(await basis('<div className="row high">BODY</div>'), shares);
  assert.deepEqual(await basis('<Page>BODY</Page>', 'const Page = ({ children }: { children: ReactNode }) => <main className="high row">{children}</main>;'), shares);
  assert.deepEqual(await basis('<Page>BODY</Page>', 'const Page = ({ children }: { children: ReactNode }) => <main>{children}</main>;'), grows);
});

test('a word keeps its width beside something as wide as the row; what is as wide as the row gives way', async () => {
  const { code, style, diagnostics } = await looked(`import './app.css';
export function App() { return <div className="row"><i className="all" /><b className="go">Go</b><b className="two">Sign up</b><b className="all line">Buy now</b></div>; }`, {
    'app.css': '.row { display: flex } .all { width: 100% } .go { padding: 4px } .two { padding: 5px } .line { white-space: nowrap }',
  });
  assert.deepEqual(told(diagnostics), []);
  const shrinks = [...code.matchAll(/style=\{styles\.(\w+)\}/g)].map(([, name = '']) => style(name).flexShrink ?? 0);
  assert.deepEqual(shrinks, [0, 1, 0, 1, 1]);
});

test('align-self puts what stands in a cell at the top, in the middle or at the end of its row', async () => {
  const { code, style, diagnostics } = await looked(`import './app.css';
export function App() { return <div className="grid"><p className="big">Big</p><p className="end">a</p><p className="mid">b</p><p className="top">c</p><p className="own">d</p></div>; }`, {
    'app.css': 'p { margin: 0 } .grid { display: grid; grid-template-columns: 1fr 1fr; align-items: center } .big { font-size: 40px } .end { align-self: end } .mid { align-self: center; color: red } .top { align-self: start } .own { align-self: end; margin-top: 8px }',
  });
  assert.deepEqual(told(diagnostics), []);
  const names = [...code.matchAll(/<Text style=\{styles\.(\w+)\}/g)].map(([, name = '']) => name);
  assert.deepEqual(names.slice(1).map((name) => { const { marginTop, marginBottom, marginVertical } = style(name); return [marginTop, marginBottom, marginVertical]; }), [['auto', undefined, undefined], [undefined, undefined, undefined], [undefined, 'auto', undefined], [8, undefined, undefined]]);
});

test('a word of ::after has its space on both sides, and takes it away with it', async () => {
  const { code, diagnostics } = await looked(`import './app.css';
export function App({ path }: { path: string[] }) { return <ol>{path.map((one) => <li key={one}>{one}</li>)}</ol>; }`, {
    'app.css': 'ol { display: flex; list-style: none; margin: 0; padding: 0 } li::after { content: "/"; margin: 0 8px } li:last-child::after { content: none }',
  });
  assert.deepEqual(told(diagnostics), []);
  assert.ok(code.replace(/\s+/g, ' ').includes('{one}{index !== path.length - 1 && <><View style={{ width: 8 }} /><Text>/</Text><View style={{ width: 8 }} /></>}'), code);
});

test('a limit is one of the content where nothing says that padding is in it', async () => {
  const of = async (reset: string): Promise<unknown[]> => {
    const { style } = await looked(`import './app.css';
export function App() { return <div className="card"><hr /></div>; }`, { 'app.css': `${reset} .card { min-height: 64px; max-width: 300px; padding: 12px 10px; border: 1px solid red }` });
    return [style('app').minHeight, style('app').maxWidth, style('app').boxSizing];
  };
  assert.deepEqual(await of(''), [90, 322, undefined]);
  assert.deepEqual(await of('* { box-sizing: border-box }'), [64, 300, undefined]);
});

test('a value with inherit among other words is one no browser reads', async () => {
  const { style } = await looked(`import './app.css';
export function App() { return <p>Words</p>; }`, { 'app.css': 'p { margin: 0; font-size: 20px; font: 600 14px/1 inherit; border: 1px solid initial }' });
  const { fontSize, fontWeight, borderWidth } = style('app');
  assert.deepEqual([fontSize, fontWeight, borderWidth], [20, undefined, undefined]);
});
