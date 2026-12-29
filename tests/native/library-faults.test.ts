import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render } from '../../src/native-check/render/index.js';
import type { EmittedFile } from '../../src/types.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving, near } from './moving.js';

/** Small components with what the library's components do and the writer once got wrong: each is held against the types of the packages. */

const faults = (files: EmittedFile[]): string[] =>
  checkNative(files, { types: true })
    .findings.filter((f) => f.code !== 'rn-text-maybe')
    .map((f) => `${f.path}:${f.line} ${f.message}`);

/** Converts, asks for no fault, and gives the main file. */
async function clean(source: string, more: Record<string, string> = {}): Promise<{ code: string; files: EmittedFile[]; text: (path: string) => string }> {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': source, ...more }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
  assert.deepEqual(faults(files), []);
  return { code: text('src.tsx'), files, text };
}

const DRAWN = `
import './src.css';
export default function Mark({ done = false }: { done?: boolean }) {
  return <svg width="24" height="24" viewBox="0 0 24 24">
    <circle className="turn" cx="12" cy="12" r="10" fill="none" stroke="black" strokeDasharray="60" />
    <path d="M4 12l5 5L20 6" fill="none" stroke="black" strokeDasharray="24" strokeDashoffset={done ? 0 : 24} style={{ transition: 'stroke-dashoffset 1s linear' }} />
    {done && <path className="turn" d="M0 0h1" stroke="black" strokeDasharray="60" />}
  </svg>;
}`;
const DRAWN_CSS = '@keyframes turn { from { stroke-dashoffset: 60; } to { stroke-dashoffset: 0; } } .turn { animation: turn 1s linear infinite; }';

test('a shape of an SVG that CSS moves takes it as animatedProps, which is where it has types and where it moves', needsKit, async () => {
  const { code } = await clean(DRAWN, { 'src.css': DRAWN_CSS });
  assert.match(code, /animatedProps=/);
  const screen = await moving(DRAWN, {}, { 'src.css': DRAWN_CSS });
  await screen.advance(500);
  near(screen.at({ type: 'Circle' }, 'strokeDashoffset'), 30, 1, 'the keyframes half way');
  await screen.update({ done: true });
  await screen.advance(500);
  const [tick] = screen.findAll({ type: 'Path' });
  near(tick?.props['strokeDashoffset'], 12, 1, 'the transition half way');
});

const PICKED = `
const SIZES = ['h-1', 'h-2', 'h-3'];
export default function Bars({ level = 2, only = 1 }: { level?: 1 | 2 | 3; only?: number }) {
  return <div>
    {[0, 1, 2].map((index) => <div key={index} data-testid={'bar' + index} className={\`w-1 \${SIZES[index]} \${index === only ? 'bg-red-500' : 'bg-black'}\`} />)}
    <div data-testid="level" className={level === 3 ? 'w-8' : 'w-4'} />
  </div>;
}`;

test('a style that a number picks is asked for with a number, and is there on the screen', needsKit, async () => {
  const { files } = await clean(PICKED);
  const screen = await render(files, { entry: 'src.tsx' });
  assert.deepEqual([0, 1, 2].map((i) => screen.get({ testID: `bar${i}` }).style['height']), [4, 8, 12]);
  assert.notEqual(screen.get({ testID: 'bar1' }).style['backgroundColor'], screen.get({ testID: 'bar0' }).style['backgroundColor']);
  assert.equal(screen.get({ testID: 'level' }).style['width'], 16);
  await screen.update({ level: 3 });
  assert.equal(screen.get({ testID: 'level' }).style['width'], 32);
});

test('the ends and joins of a line stay the words their type knows', needsKit, async () => {
  await clean(`
const ENDS = { soft: '[stroke-linecap:round] [stroke-linejoin:round]', hard: '[stroke-linecap:square] [stroke-linejoin:bevel]', plain: '[stroke-linecap:butt] [stroke-linejoin:miter]' };
export default function Line({ ends = 'soft' }: { ends?: keyof typeof ENDS }) {
  return <svg width="24" height="24"><path d="M0 0h9" className={ENDS[ends]} stroke="black" /></svg>;
}`);
});

test('a ref on a box that scrolls is one of a ScrollView', needsKit, async () => {
  const { code } = await clean(`
import { useRef } from 'react';
export default function List({ names }: { names: string[] }) {
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  return <div ref={box}><button onClick={() => list.current?.scrollTo({ top: 0 })}>Top</button><div ref={list} className="h-40 overflow-y-auto">{names.map((name) => <p key={name}>{name}</p>)}</div></div>;
}`);
  assert.match(code, /useRef<ScrollViewInstance>\(null\)/);
  assert.match(code, /const box = useRef<(?:HostInstance|ViewInstance|View)>/);
});

test('an observer says how much is seen and of what, as a browser does', needsKit, async () => {
  await clean(`
import { useEffect, useRef, useState } from 'react';
export default function Seen() {
  const ref = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const seen = new IntersectionObserver(([entry]) => { if (entry?.rootBounds) setShare(entry.intersectionRect.height / entry.rootBounds.height); });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, []);
  return <div ref={ref}><p>{Math.round(share * 100)}</p></div>;
}`);
});

test('a function that gives a text is no component for its name in capitals, and stays as it is', needsKit, async () => {
  const { text } = await clean(`
import { HEAD_GLSL } from './glsl';
export default function Shown() { return <p>{HEAD_GLSL('near', 3).length}</p>; }`, { 'glsl.ts': 'export const HEAD_GLSL = (name: string, count: number) => `float ${name}() { return ${count}.0; }`;' });
  assert.doesNotMatch(text('glsl.ts'), /Text/);
});

test('a component in a .ts file makes its element with createElement, and one that needs markup is written as .tsx', needsKit, async () => {
  const { files } = await clean(`
import { Named } from './named';
import { Priced } from './priced';
export default function Both() { return <div><Named name="Ada" /><Priced price={4} /></div>; }`, {
    'named.ts': "import { createElement } from 'react';\nimport { Tag } from './tag';\nexport function Named({ name }: { name: string }) { return createElement(Tag, { name }); }",
    'tag.tsx': 'export function Tag({ name }: { name: string }) { return <span>{name}</span>; }',
    'priced.ts': 'export function Priced({ price }: { price: number }) { return `$${price}`; }',
  });
  const paths = files.map((f) => f.path).filter((path) => !path.startsWith('morph-native/'));
  assert.deepEqual(paths.sort(), ['named.ts', 'priced.tsx', 'src.tsx', 'tag.tsx']);
  assert.equal((await render(files, { entry: 'src.tsx' })).text(), 'Ada $4');
});

test('a type named in place leads to the file it is in, also through an alias', needsKit, async () => {
  const { code } = await clean(`
export default function Size({ size = 'sm' }: { size?: import('@/lib/size').Size }) { return <p>{size}</p>; }`, {
    'lib/size.ts': "export type Size = 'sm' | 'md';",
    'tsconfig.json': '{"compilerOptions":{"strict":true,"jsx":"react-jsx","module":"esnext","moduleResolution":"bundler","baseUrl":".","paths":{"@/*":["./*"]}}}',
  });
  assert.match(code, /import\(["']\.\/lib\/size["']\)\.Size/);
});

test('the table of classes read at run time has what its rows name', needsKit, async () => {
  const { text } = await clean(`
export function Code({ className }: { className?: string }) { return <div className={className}><p>let a = 1;</p></div>; }
export default function Page() { return <Code className="font-mono p-4" />; }`);
  const table = text('morph-native/classes.ts');
  assert.match(table, /Platform\.select/);
  assert.match(table, /import \{ Platform \} from ["']react-native["']/);
});

test('attributes that are handed on give a shape one x and one y', needsKit, async () => {
  await clean(`
import type { SVGProps } from 'react';
const Tile = (props: SVGProps<SVGRectElement>) => <rect width="4" height="4" {...props} />;
const PLACES: Record<string, string | number>[] = [{ x: 1, y: 7 }];
export default function Tiles() { return <svg width="9" height="9">{[0, 5].map((x) => <Tile key={x} x={x} y={2} />)}{PLACES.map((place, i) => <rect key={i} width="2" height="2" {...place} />)}</svg>; }`);
});

test('a drawing told to take the colour around it takes that, also when it is told as it runs', needsKit, async () => {
  const { files } = await clean(`
function Mark({ color = 'red' }: { color?: string }) { return <svg data-testid="mark" width="9" height="9" style={{ color }}><path d="M0 0h9" stroke="currentColor" /></svg>; }
function Dot({ color = 'red' }: { color?: string }) { return <svg data-testid="dot" width="9" height="9" color={color}><circle r="4" fill="currentColor" /></svg>; }
export default function Row({ tone }: { tone?: string }) { return <div className="text-[#0000ff]"><Mark color={tone} /><Dot color={tone} /></div>; }`);
  const screen = await render(files, { entry: 'src.tsx', props: { tone: 'currentColor' } });
  const colours = (): unknown[] => screen.findAll({ type: 'Svg' }).map((one) => one.props['color']);
  assert.deepEqual(colours(), ['#0000ff', '#0000ff']);
  await screen.update({ tone: 'green' });
  assert.deepEqual(colours(), ['green', 'green']);
});

test('an icon in the colour around it keeps its props as it turns', needsKit, async () => {
  const { code } = await clean(`
import { ChevronDown } from 'lucide-react';
export function Mark({ open = false }: { open?: boolean }) { return <ChevronDown size={14} strokeWidth={2} aria-hidden className={'transition-transform duration-200' + (open ? ' rotate-180' : '')} />; }
export default function Row({ open = false }: { open?: boolean }) { return <button className="text-red-500"><Mark open={open} /></button>; }`);
  assert.match(code, /<MovingSvg\s+as=\{ScopedIcon\}\s+icon=\{ChevronDown\}/);
});

test('a style that others give is laid together before it is spread into another', needsKit, async () => {
  const { files } = await clean(`
import type { CSSProperties } from 'react';
function Box({ width, style }: { width: number; style?: CSSProperties }) {
  const all: CSSProperties = { width, height: 5, ...style };
  return <div data-testid="box" style={all} />;
}
export default function Two({ tall = false, style }: { tall?: boolean; style?: CSSProperties }) { return <Box width={8} style={{ height: tall ? 9 : 7, ...style }} />; }`);
  const screen = await render(files, { entry: 'src.tsx', props: { tall: true, style: [{ opacity: 0.5 }, { width: 3 }] } });
  const { width, height, opacity, ...others } = screen.get({ testID: 'box' }).style;
  assert.deepEqual([width, height, opacity, Object.keys(others).filter((name) => /^\d/.test(name))], [3, 9, 0.5, []]);
});

test('a picture takes the style that others give a box', needsKit, async () => {
  await clean(`
import type { CSSProperties } from 'react';
export default function Shot({ url, className, fit = 'cover', style }: { url: string; className?: string; fit?: 'cover' | 'contain'; style?: CSSProperties }) {
  return <img src={url} alt="" width={40} height={30} className={className} style={{ objectFit: fit, ...style }} />;
}`);
});

test('a picture that fades in still gives its ref the picture', needsKit, async () => {
  await clean(`
import { useCallback, useState } from 'react';
export default function Shot({ url }: { url: string }) {
  const [ready, setReady] = useState(false);
  const take = useCallback((img: HTMLImageElement | null) => { if (img?.complete) setReady(true); }, []);
  return <img ref={take} src={url} alt="" className={'h-10 w-10 transition-opacity duration-300' + (ready ? '' : ' opacity-0')} onLoad={() => setReady(true)} />;
}`);
});

test('an icon that is handed over is hidden from a screen reader by a yes, not by a word', needsKit, async () => {
  const { code } = await clean(`
import { Bell, Star, type LucideIcon } from 'lucide-react';
const ICONS: Record<string, LucideIcon> = { bell: Bell, star: Star };
export default function Mark({ name = 'bell' }: { name?: string }) { const Icon = ICONS[name]; return Icon ? <Icon size={16} aria-hidden="true" /> : null; }`);
  assert.match(code, /aria-hidden=\{true\}/);
});

test('a button of Motion may look different while it is pressed', needsKit, async () => {
  await clean(`
import { motion } from 'motion/react';
export default function Go({ off = false }: { off?: boolean }) { return <motion.button disabled={off} whileTap={{ scale: 0.98 }} className="rounded bg-white p-2 active:bg-black">Go</motion.button>; }`);
});

test('a step of a filter leaves out what no browser reads of it', needsKit, async () => {
  const { code } = await clean(`
export default function Goo() {
  return <svg width="40" height="40"><defs><filter id="goo"><feGaussianBlur in="SourceGraphic" stdDeviation="2" result="blur" /><feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" /></filter></defs><g filter="url(#goo)"><circle cx="9" cy="9" r="4" fill="red" /></g></svg>;
}`);
  assert.doesNotMatch(code, /mode=/);
});

test('a listener that says globalThis.KeyboardEvent is given the event of a phone', needsKit, async () => {
  await clean(`
import { useEffect, useState, type KeyboardEvent } from 'react';
export default function Sheet() {
  const [open, setOpen] = useState(true);
  const onField = (e: KeyboardEvent) => { if (e.key === 'Enter') setOpen(false); };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return open ? <div><p>Open</p><input aria-label="Name" onKeyDown={onField} /></div> : null;
}`);
});

test('an element that code finds and that moves may leave the screen', needsKit, async () => {
  const { files } = await clean(`
import { useRef, useState } from 'react';
export default function Row({ open = true }: { open?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState('');
  return <div ref={box}><button onClick={() => setFound(box.current?.querySelector('[data-mark]')?.getAttribute('data-mark') ?? 'none')}>Look</button>{open && <div data-mark="a" className="h-2 w-2 animate-pulse bg-black" />}<p>{found}</p></div>;
}`);
  const screen = await render(files, { entry: 'src.tsx' });
  await screen.press('Look');
  assert.match(screen.text(), /a$/);
  await screen.update({ open: false });
  await screen.press('Look');
  assert.match(screen.text(), /none$/);
});

test('a style does not ask for what the code around it has settled', needsKit, async () => {
  const { files, code } = await clean(`
import { Check, X } from 'lucide-react';
type Kind = 'done' | 'wrong' | 'idle';
const TONES: Record<Kind, string> = { done: 'text-green-600 p-1 dark:text-green-300', wrong: 'text-red-600 p-2 dark:text-red-300', idle: 'text-gray-600 p-3' };
export default function Row({ kind = 'done' }: { kind?: Kind }) {
  if (kind === 'idle') return <p data-testid="row" className={TONES[kind]}>Idle</p>;
  return <div data-testid="row" className={TONES[kind]}>{kind === 'done' && <Check size={11} />}{kind === 'wrong' && <X size={11} />}<p>{kind}</p></div>;
}`);
  // the icon of one kind has the colour of that kind, by day and by night, and no other to ask for
  assert.doesNotMatch(code, /kind === 'done' && \(?\s*<Check[^>]*kind ===/);
  const screen = await render(files, { entry: 'src.tsx' });
  const seen: unknown[] = [];
  for (const kind of ['done', 'wrong', 'idle']) {
    await screen.update({ kind });
    seen.push([screen.get({ testID: 'row' }).style['padding'], screen.find({ type: 'Svg' })?.props['stroke'] ?? null]);
  }
  assert.deepEqual(seen.map((one) => (one as unknown[])[0]), [4, 8, 12]);
  const [done, wrong, idle] = seen.map((one) => (one as unknown[])[1]);
  assert.ok(done && wrong && done !== wrong && idle === null, JSON.stringify(seen));
});

test('what may be another value by the time it is asked for is asked for again', needsKit, async () => {
  const { files } = await clean(`
import { useState } from 'react';
const door = { now: 'shut', open() { this.now = 'open'; } };
export default function Door({ word = 'shut' }: { word?: string }) {
  const [seen, setSeen] = useState('nothing');
  const push = () => {
    if (door.now !== 'open') {
      door.open();
      setSeen(door.now === 'open' ? 'opened' : 'stuck');
    }
    if (word === 'open') return;
    for (const word of ['one', 'open']) setSeen((was) => (word === 'open' ? was + ' ' + word : was));
  };
  return <button onClick={push}>{seen}</button>;
}`);
  const screen = await render(files, { entry: 'src.tsx' });
  await screen.press('nothing');
  assert.equal(screen.text(), 'opened open');
});

test('a value that a style hangs on by an attribute stays, and one that nothing reads goes', needsKit, async () => {
  const { files, code } = await clean(`
import './src.css';
export default function Seat({ on = false, busy = false }: { on?: boolean; busy?: boolean }) {
  const shown = on && !busy;
  const target = on ? 'a' : 'b';
  return <div data-testid="seat" className="seat" data-shown={shown ? '' : undefined} data-target={target} />;
}`, { 'src.css': '.seat { width: 10px; height: 10px; opacity: 0.2; } .seat[data-shown] { opacity: 1; }' });
  assert.doesNotMatch(code, /target/);
  const screen = await render(files, { entry: 'src.tsx' });
  assert.equal(screen.get({ testID: 'seat' }).style['opacity'], 0.2);
  await screen.update({ on: true });
  assert.equal(screen.get({ testID: 'seat' }).style['opacity'] ?? 1, 1);
});

test('code that asks for the clipboard before it copies does copy', needsKit, async () => {
  const { files } = await clean(`
import { useState } from 'react';
export default function Copy({ words = 'hey' }: { words?: string }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(words).catch(() => {});
      setDone(true);
    }
  };
  return <button onClick={copy}>{done ? 'Copied' : 'Copy'}</button>;
}`);
  const screen = await render(files, { entry: 'src.tsx' });
  await screen.press('Copy');
  assert.equal(screen.text(), 'Copied');
  assert.deepEqual(screen.calls.map((call) => [call.name, call.args[0]]), [['setStringAsync', 'hey']]);
});

test('a promise that only waits holds up against the timer of a phone', needsKit, async () => {
  await clean(`
import { useState } from 'react';
export default function Save({ send }: { send?: () => Promise<number> }) {
  const [state, setState] = useState('Save');
  const save = async () => {
    const least = new Promise((done) => setTimeout(done, 400));
    const [count] = await Promise.all([send ? send() : 1, least]);
    setState('Saved ' + count);
  };
  return <button onClick={() => void save()}>{state}</button>;
}`);
});
