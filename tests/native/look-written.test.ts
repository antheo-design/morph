import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** The ways people put a class or a style together, each asked by the style that is on the screen in the end. */

test('classes pushed onto a list count, also the ones pushed only at times', needsKit, async () => {
  const source = `export function App({ on }: { on: boolean }) {
  const classes = ['p-4'];
  if (on) classes.push('bg-blue-600', 'text-white');
  return <p className={classes.join(' ')}>Go</p>;
}`;
  const on = (await shown(source, { props: { on: true } })).look('Go');
  // Tailwind's blue-600 is #155dfc
  assert.deepEqual([on.paddingTop, on.backgroundColor, on.color], [16, '#155dfc', '#ffffff']);
  const off = (await shown(source, { props: { on: false } })).look('Go');
  assert.deepEqual([off.paddingTop, off.backgroundColor, off.color], [16, undefined, '#000000']);
});

test('a style that gets a property later is not read as it was first written', needsKit, async () => {
  const app = await shown(`import type { CSSProperties } from 'react';
export function App({ on = true }: { on?: boolean }) {
  const style: CSSProperties = { padding: 4 };
  if (on) style.color = '#ff0000';
  return <p style={style}>Go</p>;
}`);
  assert.deepEqual([app.look('Go').padding, app.look('Go').color], [4, '#ff0000']);
});

const TABLE = `const COLORS: Record<string, string> = { ok: '#00ff00', bad: '#ff0000' };
const BOXES: Record<string, { padding: number }> = { ok: { padding: 1 }, bad: { padding: 2 } };
const TONES: Record<string, string> = { ok: 'text-red-500', bad: 'text-blue-500' };
export function App({ state }: { state: string }) {
  return <div>
    <p style={{ color: COLORS[state] ?? '#999999' }}>dot</p>
    <p style={BOXES[state] ?? { padding: 9 }}>box</p>
    <p className={TONES[state] ?? 'text-white'}>tone</p>
    <p className={'text-white ' + (BOXES[state] ? 'm-1' : '') + ' p-3'}>plus</p>
  </div>;
}`;

test('what stands after ?? holds for a key that no row of the table has, and only then', needsKit, async () => {
  const odd = await shown(TABLE, { props: { state: 'odd' } });
  assert.deepEqual([odd.look('dot').color, odd.look('box').padding, odd.look('tone').color], ['#999999', 9, '#ffffff']);
  const bad = await shown(TABLE, { props: { state: 'bad' } });
  // blue-500 of Tailwind's own page
  assert.deepEqual([bad.look('dot').color, bad.look('box').padding, bad.look('tone').color], ['#ff0000', 2, '#2b7fff']);
  assert.deepEqual([bad.look('plus').color, bad.look('plus').margin, bad.look('plus').padding], ['#ffffff', 4, 12]);
});

test('a table asked for a key it does not have leaves what the other classes say', needsKit, async () => {
  const source = `const TONES: Record<string, string> = { a: 'p-4 text-red-500', b: 'p-2 text-blue-500' };
export function App({ tone }: { tone: string }) { return <p className={'p-1 text-black ' + TONES[tone]}>x</p>; }`;
  assert.equal((await shown(source, { props: { tone: 'c' } })).look('x').padding, 4);
  assert.equal((await shown(source, { props: { tone: 'a' } })).look('x').padding, 16);
});

test('strings joined with + are read as a template is', needsKit, async () => {
  const app = await shown(`const PRIMARY = '#6366f1';
export function App({ w = 4, gap = 2, tone = '#00ff00' }: { w?: number; gap?: number; tone?: string }) {
  return <div>
    <p style={{ borderBottom: '2px solid ' + PRIMARY }}>const</p>
    <p style={{ border: w + 'px solid ' + tone }}>both</p>
    <p style={{ padding: w + gap }}>sum</p>
    <p style={{ paddingTop: w + gap + 'px' }}>unit</p>
    <p className={'p-4 ' + (w > 2 ? 'text-white' : 'text-black')}>class</p>
  </div>;
}`);
  assert.deepEqual([app.around('const').borderBottomWidth, app.around('const').borderBottomColor], [2, '#6366f1']);
  assert.deepEqual([app.around('both').borderWidth, app.around('both').borderColor], [4, '#00ff00']);
  assert.equal(app.look('sum').padding, 6);
  assert.equal(app.look('unit').paddingTop, 6);
  assert.deepEqual([app.look('class').padding, app.look('class').color], [16, '#ffffff']);
  assert.deepEqual(app.said, []);
});

test('a number is no yes or no: every other row has its own look', needsKit, async () => {
  const app = await shown(`export function App() { return <div>{['a', 'b'].map((r, i) => <p key={r} className={i % 2 ? 'bg-gray-100' : ''}>{r}</p>)}</div>; }`);
  assert.deepEqual([app.look('a').backgroundColor, app.look('b').backgroundColor], [undefined, '#f3f4f6']);
});

test('a word handed to a style is asked for one by one, and is never written as a word of CSS a phone does not know', needsKit, async () => {
  const source = `import type { CSSProperties, ReactNode } from 'react';
function Stack({ direction, align, spread, children }: { direction?: 'row' | 'column'; align?: 'center' | 'stretch'; spread?: CSSProperties['justifyContent']; children: ReactNode }) {
  return <div style={{ display: 'flex', flexDirection: direction, alignItems: align, justifyContent: spread }}>{children}</div>;
}
export function App() {
  return <div><Stack direction="row" align="center" spread="end"><i>a</i></Stack><Stack direction="column" align="stretch"><i>b</i></Stack><Stack><i>c</i></Stack></div>;
}`;
  const app = await shown(source);
  const box = (words: string): unknown[] => [app.around(words).flexDirection ?? 'column', app.around(words).alignItems ?? 'stretch', app.around(words).justifyContent ?? 'flex-start'];
  // a flex box is a row until something says otherwise, and `end` is `flex-end` in React Native
  assert.deepEqual([box('a'), box('b'), box('c')], [['row', 'center', 'flex-end'], ['column', 'stretch', 'flex-start'], ['row', 'stretch', 'flex-start']]);
  assert.deepEqual(app.said, []);
});

test('a word that shows only when it runs is said to be lost where it stands for something else on a phone', needsKit, async () => {
  const app = await shown(`export function App({ how = 'none' }: { how?: string }) { return <p style={{ display: how, color: 'red' }}>x</p>; }`);
  assert.equal(app.said.length, 1);
  assert.match(app.said[0] ?? '', /^native-style: display: which word it is shows only when it runs/);
});

test('two CSS modules with one file name are two sheets: each component gets its own', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import styles from './styles.module.css';
import { Title } from './title/Title';
import { Note } from '@/note/Note';
export function App() { return <section className={styles.root}><p className={styles.text}>card</p><Title /><Note /></section>; }`,
    'styles.module.css': '.root { padding: 24px; background: #ffffff } .text { color: #111111; font-size: 16px }',
    'title/Title.tsx': `import styles from './styles.module.css';
export function Title() { return <div className={styles.root}><p className={styles.text}>title</p></div>; }`,
    'title/styles.module.css': '.root { padding: 4px; background: #ff0000 } .text { color: #00ff00; font-size: 30px }',
    'note/Note.tsx': `import styles from '@/note/title/styles.module.css';
export function Note() { return <p className={styles.text}>note</p>; }`,
    'note/title/styles.module.css': '.text { composes: big from "../../title/styles.module.css"; color: #0000ff } .big { color: #123456 }',
    'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "baseUrl": ".", "paths": { "@/*": ["./*"] } } }',
  });
  assert.deepEqual([app.look('card').color, app.look('card').fontSize, app.around('card').padding], ['#111111', 16, 24]);
  assert.deepEqual([app.look('title').color, app.look('title').fontSize, app.around('title').padding, app.around('title').backgroundColor], ['#00ff00', 30, 4, '#ff0000']);
  assert.equal(app.look('note').color, '#0000ff');
});

test('a line and every em follow a size that only the running app knows', needsKit, async () => {
  const app = await shown({ 'src.tsx': `import './a.css';
export function App({ size, ratio, maybe }: { size: number; ratio: number; maybe?: number }) {
  return <div className="page">
    <h2 style={{ fontSize: size, lineHeight: 1.1, padding: '0.5em' }}>title</h2>
    <p style={{ fontSize: size }}>plain</p>
    <p style={{ fontSize: size * 2 }} className="share">share</p>
    <p style={{ fontSize: 20, lineHeight: ratio }}>ratio</p>
    <p style={{ fontSize: maybe }}>maybe</p>
    <p className="clamp">clamp</p>
  </div>;
}`, 'a.css': '.page { line-height: 1.5 } .share { line-height: 120%; letter-spacing: .1em } .clamp { font-size: clamp(2rem, 10vw, 6rem); line-height: 1.1 }' }, { props: { size: 48, ratio: 2 }, phone: { window: { width: 820, height: 1180 } } });
  const of = (words: string): unknown[] => ['fontSize', 'lineHeight'].map((name) => Math.round((app.look(words)[name] as number) * 100) / 100);
  // 48 * 1.1, 48 * 1.5, 96 * 1.2, 20 * 2, 16 * 1.5 for a size that is not given, and a tenth of a window of 820 times 1.1
  assert.deepEqual([of('title'), of('plain'), of('share'), of('ratio'), of('maybe'), of('clamp')], [[48, 52.8], [48, 72], [96, 115.2], [20, 40], [16, 24], [82, 90.2]]);
  assert.equal(app.look('title').padding, 24);
  assert.equal(Math.round((app.look('share').letterSpacing as number) * 100), 960);
  assert.deepEqual(app.said, []);
});

test('an em is measured where it is said, and handed on as the length it comes to', needsKit, async () => {
  const app = await shown({ 'src.tsx': `import './a.css';
export function App() { return <div className="wide"><p className="small">x</p></div>; }`, 'a.css': '.wide { font-size: 40px; letter-spacing: .1em; line-height: 2em } .small { font-size: 10px }' });
  assert.deepEqual([app.look('x').fontSize, app.look('x').letterSpacing, app.look('x').lineHeight], [10, 4, 80]);
});

test('a size that may be no number is not reckoned with, and that is said', needsKit, async () => {
  const app = await shown(`export function App({ size }: { size: number | string }) { return <p className="leading-tight" style={{ fontSize: size }}>x</p>; }`, { props: { size: 48 } });
  assert.deepEqual([app.look('x').fontSize, app.look('x').lineHeight], [48, undefined]);
  assert.equal(app.said.length, 1);
  assert.match(app.said[0] ?? '', /line-height.*may be something else than a number/);
});

test('a layer that takes no touches lets the ones in it take them again', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { useState } from 'react';
import type { ReactNode } from 'react';
import { Bar } from './Bar';
function Layer({ children }: { children: ReactNode }) { return <div className="pointer-events-none absolute inset-0">{children}</div>; }
export function App() {
  const [n, setN] = useState(0);
  const toasts = ['a'].map((id) => <div key={id} className="pointer-events-auto"><button onClick={() => setN(n + 100)}>Held</button></div>);
  return <div>
    <p>Count {n}</p>
    <div className="pointer-events-none flex"><p>Only seen</p><div><div className="pointer-events-auto p-2"><button onClick={() => setN(n + 1)}>Undo</button></div></div></div>
    <div className="pointer-events-none">{toasts}</div>
    <div className="pointer-events-none"><Bar onGo={() => setN(n + 10)} /></div>
    <Layer><button className="pointer-events-auto" onClick={() => setN(n + 1000)}>Given</button></Layer>
    <div className="pointer-events-none p-1"><p>Quiet</p></div>
  </div>;
}`,
    'Bar.tsx': `export function Bar({ onGo }: { onGo: () => void }) { return <div className="p-1"><button className="pointer-events-auto" onClick={onGo}>Go</button></div>; }`,
  });
  for (const words of ['Undo', 'Held', 'Go', 'Given']) await app.screen.press(words);
  assert.ok(app.screen.text().includes('Count 1111'), app.screen.print());
  assert.deepEqual([app.look('Only seen').pointerEvents, app.around('Only seen').pointerEvents, app.around('Quiet').pointerEvents], ['none', 'box-none', 'none']);
});

test('what is fixed behind the page is never put in front of the app', needsKit, async () => {
  const app = await shown(`import { useState } from 'react';
export function App() {
  const [n, setN] = useState(0);
  return <div className="relative isolate min-h-screen">
    <div aria-hidden="true" className="fixed inset-0 -z-10 bg-sky-100" />
    <h1>Hello</h1><button onClick={() => setN(n + 1)}>Clicked {n}</button>
  </div>;
}`);
  await app.screen.press('Clicked 0');
  assert.ok(app.screen.find('Clicked 1'), app.screen.print());
  assert.doesNotMatch(app.code, /Overlay/);
  assert.deepEqual(app.said, []);

  const loose = await shown('export function App() { return <main><div className="fixed inset-0 -z-10 bg-sky-100" /><p>Hello</p></main>; }');
  assert.match(loose.said.join(), /native-overlay.*behind the page/);
});

test('a window measured in em is measured in the 16 points of the page', needsKit, async () => {
  const files = { 'src.tsx': `import './a.css';
export function App() { return <div className="page"><p>x</p></div>; }`, 'a.css': '.page { padding: 4px; font-size: 40px } @media (min-width: 48em) { .page { padding: 30px } }' };
  // 48 times 16 is 768, whatever size the text of the element has
  for (const [width, padding] of [[767, 4], [768, 30]] as const) assert.equal((await shown(files, { phone: { window: { width, height: 900 } } })).around('x').padding, padding);
});

test('what scrolls across stands under each other unless it is a row', needsKit, async () => {
  const app = await shown(`export function App() {
  return <div>
    <div className="overflow-x-auto"><h3>Stock</h3><div className="flex gap-2"><p>a</p><p>b</p></div></div>
    <div className="flex overflow-x-auto"><p>c</p><p>d</p></div>
    <div className="flex flex-col overflow-x-auto"><p>e</p><p>f</p></div>
    <div className="overflow-x-auto"><div className="w-96"><p>g</p></div></div>
  </div>;
}`);
  const across = [...app.code.matchAll(/<ScrollView ([^>]*)>/g)].map((m) => (m[1] ?? '').includes('contentContainerStyle={styles.boxContent}'));
  // a flex row, and a single box that is wider than the screen, are what a ScrollView shows by itself
  assert.deepEqual(across, [true, false, true, false], app.code);
  assert.match(app.code, /boxContent: \{\s*flexDirection: 'column',\s*minWidth: '100%'\s*\}/);
  assert.deepEqual(app.said, []);
});

test('the named parts of a grid stand where the grid puts them', needsKit, async () => {
  const files = (nav: string): Record<string, string> => ({ 'src.tsx': `import './a.css';
export function App() { return <div className="page"><main className="main"><p>Main</p></main><nav className="nav"><p>Nav</p></nav><footer className="foot"><p>Foot</p></footer></div>; }`,
  'a.css': `.page { display: grid; grid-template-columns: 100px 1fr; grid-template-areas: "nav main" "foot foot" } .nav { grid-area: ${nav} } .main { grid-area: main } .foot { grid-area: foot }` });
  const app = await shown(files('nav'));
  const cells = [...app.code.matchAll(/<Cell ([^>]*)>/g)].map((m) => m[1]);
  // written main, nav, foot: the second and the first column of row one, and both columns of row two
  assert.deepEqual(cells, ['column={2} row={1}', 'column={1} row={1}', 'span={2} column={1} row={2}'], app.code);
  assert.deepEqual(app.said, []);

  const other = await shown(files('side'));
  assert.match(other.said.join(), /native-style: .*no part with the name "side"/);
});

test('a list has the markers a browser gives it, and none where its style takes them away', needsKit, async () => {
  const css = (code: string): Record<string, string> => ({ 'src.tsx': `import './a.css';
export function App() { return <div><ol><li>Boil water</li><li>Add tea</li></ol><ul className="plain"><li>Milk</li></ul></div>; }`, 'a.css': code });
  const app = await shown(css('p { margin: 0 }'));
  assert.equal(app.screen.text().replace(/\s+/g, ' '), '1. Boil water 2. Add tea \u2022 Milk');
  const none = await shown(css('ol, .plain { list-style: none }'));
  assert.equal(none.screen.text().replace(/\s+/g, ' '), 'Boil water Add tea Milk');
  const rows = await shown(css('ol { list-style: none } .plain li { display: flex }'));
  assert.equal(rows.screen.text().replace(/\s+/g, ' '), 'Boil water Add tea Milk');
});

test('code in a pre keeps its lines', needsKit, async () => {
  const app = await shown(`export function App() { return <pre><code>{'const a = 1;\\n  b();'}</code></pre>; }`);
  assert.equal(app.screen.text(), 'const a = 1;\n  b();');
});

test('a field nobody gives a width is wide enough to type in; one that fills its box still does', needsKit, async () => {
  const app = await shown(`import { useState } from 'react';
export function App() {
  const [q, setQ] = useState('');
  return <div>
    <div><input aria-label="free" className="border px-3 py-2" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div><input aria-label="short" size={4} className="px-3 py-2" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="flex"><input aria-label="grows" className="flex-1" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="flex flex-col"><input aria-label="column" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div><input aria-label="full" className="w-full" value={q} onChange={(e) => setQ(e.target.value)} /></div>
  </div>;
}`);
  const width = (name: string): unknown => app.screen.get(name).style.width;
  // twenty letters of text of 16, each a bit more than half as wide as it is high, and the padding and border of its box
  assert.deepEqual(['free', 'short', 'grows', 'column', 'full'].map(width), [20 * 0.55 * 16 + 24 + 2, Math.round((4 * 0.55 * 16 + 24) * 100) / 100, undefined, undefined, '100%']);
});

test('the markers of a list and the button in a file field have the look their own class gives them; other parts are said', needsKit, async () => {
  const app = await shown(`export function App() { return <div><ul className="list-disc marker:text-[#ff0000]"><li>Milk</li></ul><input type="file" aria-label="photo" className="file:bg-[#00ff00] file:px-2 file:text-[#0000ff]" /></div>; }`);
  assert.deepEqual(app.said, []);
  assert.equal(app.look('\u2022')['color'], '#ff0000');
  assert.notEqual(app.look('Milk')['color'], '#ff0000');
  const button = app.look('Choose file');
  assert.deepEqual([button['color'], button['backgroundColor'], button['paddingHorizontal'], button['borderWidth']], ['#0000ff', '#00ff00', 8, undefined]);
  const other = await shown(`export function App() { return <div><p className="first-letter:text-3xl">Once</p><ol className="list-decimal"><li className="marker:font-bold">one</li></ol><ul><li className="marker:font-bold">two</li></ul></div>; }`);
  assert.deepEqual(other.said.map((one) => /(::[\w-]+)/.exec(one)?.[1]), ['::first-letter', '::marker']);
});
