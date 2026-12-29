import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { bothEnds, inWebView, NO_PAGE } from './web-view.js';
import { checkNative } from '../../src/native-check/index.js';

const CARD = `'use client';
import { useState } from 'react';
import { cn } from '@/lib/cn';
export interface CardProps { title: string; since: Date; tags?: Set<string>; onPick?: (n: number, at: Date) => void; rows?: { id: number; onOpen: () => void }[] }
export function Card({ title, since, tags, onPick, rows = [] }: CardProps) {
  const [n, setN] = useState(0);
  return (
    <section className={cn('rounded-xl p-4', n > 0 && 'bg-red-500')}>
      <h2>{title} {since.getUTCFullYear()} {[...(tags ?? [])].join('+')}</h2>
      <button className="pick" onClick={() => { setN(n + 1); onPick?.(n + 1, since); }}>{n}</button>
      {rows.map((r) => <button key={r.id} className={'row' + r.id} onClick={r.onOpen}>open</button>)}
    </section>
  );
}
`;
const FILES = { 'src/card.tsx': CARD, 'src/lib/cn.ts': "export const cn = (...c: unknown[]) => c.filter(Boolean).join(' ');\n", 'tsconfig.json': '{"compilerOptions":{"strict":true,"jsx":"react-jsx","paths":{"@/*":["./src/*"]}}}', 'package.json': '{"dependencies":{"react":"19.3.0","tailwindcss":"^4.1.0"}}' };

describe('what crosses to a web view and back', () => {
  it('is the same on the other side', async () => {
    const { pack, unpack } = await loadNativeHelper<typeof import('../../native-runtime/web-crossing.js')>('web-crossing');
    const over = (value: unknown): unknown => unpack(JSON.parse(JSON.stringify(pack(value))));
    for (const value of [null, true, 'a', '', 0, -0, 1.5, NaN, Infinity, -Infinity, 12n, undefined, [1, [2, undefined]], { a: { b: [] } }, new Date(5), new Set([1, 'a']), new Map<unknown, unknown>([[{ k: 1 }, new Date(7)]]), /a+/gi, { $morph: 'date', value: 3 }, { $morph: undefined, x: 1 }]) assert.deepStrictEqual(over(value), value && typeof value === 'object' && '$morph' in value && value.$morph === undefined ? { x: 1 } : value);
    assert.ok(Number.isNaN((over(new Date(NaN)) as Date).getTime()));
    const error = over(new RangeError('far')) as Error;
    assert.deepEqual([error.name, error.message], ['RangeError', 'far']);
  });

  it('leaves out what only exists where it is, and what holds itself', async () => {
    const { pack, unpack } = await loadNativeHelper<typeof import('../../native-runtime/web-crossing.js')>('web-crossing');
    const round: Record<string, unknown> = { a: 1 };
    round['self'] = round;
    const same = { x: 1 };
    assert.deepEqual(unpack(pack({ event: { nativeEvent: {} }, node: { nodeType: 1 }, markup: { $$typeof: 1 }, run: () => 1, round, twice: [same, same] })), { event: undefined, node: undefined, markup: undefined, run: undefined, round: { a: 1, self: undefined }, twice: [same, same] });
  });

  it('names each function by where it stands', async () => {
    const { pack, unpack } = await loadNativeHelper<typeof import('../../native-runtime/web-crossing.js')>('web-crossing');
    const kept: string[] = [];
    const packed = pack({ onPick() {}, rows: [{ open() {} }], by: new Map([['a', () => {}]]) }, (_, path) => kept.push(path));
    assert.deepEqual(kept, ['onPick', 'rows.0.open', 'by.0.1']);
    const asked: string[] = [];
    const back = unpack(packed, (path) => () => asked.push(path)) as { onPick: () => void; rows: { open: () => void }[]; by: Map<string, () => void> };
    back.rows[0]?.open();
    back.by.get('a')?.();
    assert.deepEqual(asked, ['rows.0.open', 'by.0.1']);
  });
});

describe('a component in a web view', () => {
  it('has a native file with the same name, props and types, and a page with its own source', async () => {
    const { files, text, packages, said, refused } = await inWebView(FILES);
    assert.equal(refused, null);
    assert.deepEqual(files.map((f) => `${f.kind} ${f.path}`).sort(), ['component src/card.tsx', 'core morph-native/web-crossing.ts', 'core morph-native/web-part.tsx', 'web morph-native/web-page.ts', 'web morph-web/page.css', 'web morph-web/src/card.page.tsx', 'web morph-web/src/card.tsx', 'web morph-web/src/lib/cn.ts']);
    assert.equal(text('morph-web/src/card.tsx'), CARD.replace("'@/lib/cn'", "'./lib/cn'"));
    const native = text('src/card.tsx');
    assert.match(native, /^\/\/ Runs in a web view: a phone has no such thing\.\n/);
    assert.match(native, /export type \{ CardProps \} from '\.\.\/morph-web\/src\/card';/);
    assert.match(native, /export function Card\(\{ dom, \.\.\.given \}: ComponentProps<typeof CardOnTheWeb> & \{ dom\?: DOMProps \}\)/);
    const page = text('morph-web/src/card.page.tsx');
    assert.match(page, /^'use dom';\n/);
    assert.equal(page.match(/^export /gm)?.length, 1, 'Expo takes one export, the default one');
    const css = text('morph-web/page.css');
    assert.match(css, /\.rounded-xl/);
    assert.match(css, /\.bg-red-500/);
    assert.match(css, /#root \{\n {2}display: block;/);
    assert.deepEqual([...packages.keys()].sort(), ['@expo/metro-runtime', 'expo', 'react', 'react-dom', 'react-native', 'react-native-web']);
    assert.deepEqual(said, ['web-view src/card.tsx: Card runs in a web view: a phone has no such thing. It looks and works as it does on the web, takes longer to start than native views, and what it opens (a menu, a tooltip) cannot leave its frame.']);
  });

  it('is given data and functions, and runs the functions of the newest render', { skip: NO_PAGE }, async () => {
    const { files } = await inWebView(FILES);
    const calls: unknown[] = [];
    const since = new Date(Date.UTC(2026, 11, 25));
    const props = (name: string): Record<string, unknown> => ({ title: 'Notes', since, tags: new Set(['a', 'b']), onPick: (...args: unknown[]) => calls.push([name, ...args]), rows: [{ id: 7, onOpen: () => calls.push(`${name} row`) }] });
    const both = await bothEnds(files, 'src/card.tsx', 'Card', props('first'), { dark: true });
    assert.match(both.page(), /<h2>Notes 2026 a\+b<\/h2>/);
    assert.ok(both.document.documentElement.classList.contains('dark'));
    await both.click('.pick');
    await both.click('.row7');
    const before = both.given().times;
    await both.show(props('second'));
    assert.equal(both.given().times, before, 'a render that gives the page nothing new does not reach it');
    await both.click('.pick');
    assert.deepEqual(calls, [['first', 1, since], 'first row', ['second', 2, since]]);
    assert.match(both.page(), /class="pick">2</, 'the page keeps its state');
    await both.show({ ...props('second'), title: 'Other' });
    assert.match(both.page(), /<h2>Other 2026/);
    assert.match(both.page(), /class="pick">2</);
    assert.equal(both.given().dom['matchContents'], true);
    await both.close();
  });

  it('stands as tall as its outermost element asks for', async () => {
    const sized = async (className: string): Promise<string> => /size="(\w+)"/.exec((await inWebView({ 'a.tsx': `export function A() { const inner = () => { return <i className="h-full"/>; }; return <div className="${className}">{inner()}</div>; }\n` })).text('a.tsx'))?.[1] ?? 'content';
    assert.deepEqual([await sized('p-4'), await sized('h-full w-full'), await sized('absolute inset-0'), await sized('min-h-screen')], ['content', 'fill', 'cover', 'screen']);
  });

  it('goes up to the file that uses it when markup or something other than a component would have to cross', async () => {
    const box = "import type { ReactNode } from 'react';\nexport function Box({ children }: { children: ReactNode }) { return <div>{children}</div>; }\n";
    const byMarkup = await inWebView({ 'app.tsx': "import { Box } from './box';\nexport function App() { return <Box><b>hi</b></Box>; }\n", 'box.tsx': box }, 'box.tsx');
    assert.match(byMarkup.text('app.tsx'), /^\/\/ Runs in a web view: it uses box\.tsx: a phone has no such thing\./);
    assert.ok(!byMarkup.files.some((f) => f.path === 'box.tsx'), 'what only the page uses has no native file');
    const byHook = await inWebView({ 'app.tsx': "import { useA } from './use-a';\nexport function App() { return <b>{useA()}</b>; }\n", 'use-a.ts': 'export const useA = () => 1;\n' }, 'use-a.ts');
    assert.match(byHook.text('app.tsx'), /<WebPart/);
    const byContext = await inWebView({ 'app.tsx': "import { Ctx } from './ctx';\nimport { In } from './in';\nexport function App() { return <Ctx value={1}><In/></Ctx>; }\n", 'in.tsx': "import { use } from 'react';\nimport { Ctx } from './ctx';\nexport function In() { return <b>{use(Ctx)}</b>; }\n", 'ctx.ts': "import { createContext } from 'react';\nexport const Ctx = createContext(0);\n" }, 'in.tsx');
    assert.match(byContext.text('app.tsx'), /<WebPart/);
  });

  it('stays beside its native neighbours when it can stand alone', async () => {
    const { files, text } = await inWebView({ 'app.tsx': "import { Dot } from './dot';\nexport function App() { return <Dot n={1}/>; }\n", 'dot.tsx': 'export function Dot({ n }: { n: number }) { return <i>{n}</i>; }\n' }, 'dot.tsx');
    assert.match(text('app.tsx'), /import \{ Dot \} from '\.\/dot';/);
    assert.match(text('dot.tsx'), /<WebPart page=\{DotPage\}/);
    assert.ok(!files.some((f) => f.path === 'morph-web/app.tsx'));
  });

  it('keeps both names of a component that is the default export and a named one', async () => {
    const stage = `import { forwardRef } from 'react';
export const Stage = forwardRef<HTMLElement, { n: number }>(function Stage({ n }, ref) { return <i ref={ref}>{n}</i>; });
export default Stage;
`;
    const { text, refused, files } = await inWebView({ 'app.tsx': "import { Stage } from './stage';\nimport Same from './stage';\nexport function App() { return <Stage n={1}/> ?? <Same n={2}/>; }\n", 'stage.tsx': stage }, 'stage.tsx');
    assert.equal(refused, null);
    assert.match(text('stage.tsx'), /^export function Stage\(/m);
    assert.match(text('stage.tsx'), /^export default Stage;$/m);
    assert.deepEqual(checkNative(files, { types: false }).findings.filter((f) => f.severity === 'error'), []);
  });

  it('says what it is not given', async () => {
    const { text, said } = await inWebView({ 'a.tsx': `import type { ReactNode } from 'react';
export const SIZES = [1, 2];
export default function A({ label, icon, format = String, children }: { label: string; icon?: () => ReactNode; format?: (n: number) => string; children?: ReactNode }) { return <p>{icon?.()}{format(1)}{label}{children}</p>; }
` });
    assert.match(text('a.tsx'), /Omit<ComponentProps<typeof AOnTheWeb>, 'icon' \| 'format' \| 'children'> & \{ children\?: string \| number \| null \}/);
    assert.deepEqual(said.slice(1), ['web-view-prop a.tsx: A is not given icon: markup, refs and what holds them cannot be handed to a web view.', 'web-view-prop a.tsx: A is not given format: a web view gets the result of a function too late to render with it.', 'web-view-prop a.tsx: children of A takes text only: markup cannot be handed to a web view.', 'web-view-export a.tsx: SIZES of a.tsx stays with the page of the web view: the native file exports its components and types.']);
  });

  it('is refused where a page could not work either, with the reason', async () => {
    const why = async (code: string): Promise<string | null> => (await inWebView({ 'a.tsx': code })).refused;
    assert.equal(await why("import { headers } from 'next/headers';\nexport async function A() { await headers(); return <b/>; }\n"), 'a.tsx imports next/headers, which works in a Next.js app only');
    assert.equal(await why("import { readFileSync } from 'node:fs';\nexport function A() { return <b>{readFileSync('a', 'utf8')}</b>; }\n"), 'a.tsx runs on a server (it imports node:fs)');
    assert.equal(await why("export function A({ row }: { row: (n: number) => string }) { return <b>{row(1)}</b>; }\n"), 'A needs row, and the result of a function cannot be handed to a web view');
    assert.equal(await why('export const a = 1;\n'), 'a.tsx holds no component');
  });

  it('has the plain tags of what Next.js gives a page', { skip: NO_PAGE }, async () => {
    const { files, text } = await inWebView({ 'a.tsx': "import Image from 'next/image';\nimport NextLink, { type LinkProps } from 'next/link';\nexport function A({ href }: { href: string }) { const to: LinkProps['href'] = href; return <NextLink href={to}><Image src=\"/a.png\" alt=\"a\" fill /></NextLink>; }\n" });
    assert.match(text('morph-web/a.tsx'), /import \{ Image \} from '\.\.\/morph-native\/web-next';\nimport \{ Link as NextLink, type LinkProps \} from '\.\.\/morph-native\/web-next';/);
    const both = await bothEnds(files, 'a.tsx', 'A', { href: '/x' });
    assert.match(both.page(), /^<a href="\/x"><img alt="a" loading="lazy" [^>]*inset: 0;" src="\/a\.png"><\/a>$/);
    await both.close();
  });
});

it('the converter goes down the ladder by itself, and says so', async () => {
  const scene = { 'scene.tsx': "import { Canvas } from '@react-three/fiber';\nexport function Scene({ hue }: { hue: string }) { return <Canvas><mesh><boxGeometry /><meshStandardMaterial color={hue} /></mesh></Canvas>; }\n" };
  const { files, diagnostics, text } = await toNative(scene);
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error'), []);
  assert.ok(diagnostics.some((d) => d.code === 'web-view' && d.severity === 'warning'), JSON.stringify(diagnostics));
  assert.match(text('scene.tsx'), /<WebPart page=\{ScenePage\}/);
  assert.ok(files.some((f) => f.path === 'morph-web/scene.tsx'));

  // who wants native parts alone is told what is in the way
  const alone = await toNative(scene, 'scene.tsx', { webViews: false });
  assert.ok(alone.diagnostics.some((d) => d.severity === 'error' && d.message.includes('<mesh>')), JSON.stringify(alone.diagnostics));
  assert.ok(!alone.files.some((f) => f.path.startsWith('morph-web/')));
});

it('what is written has strict types against the real Expo packages', { skip: process.env.MORPH_NATIVE_KIT ? false : 'set MORPH_NATIVE_KIT' }, async () => {
  const { files } = await inWebView(FILES);
  const { findings, untyped } = checkNative(files, { types: true });
  assert.equal(untyped, null);
  assert.deepEqual(findings, []);
  // the props are the component's own: one that is not there is an error, and so is a wrong type
  const use = (props: string): number => checkNative([...files, { path: 'use.tsx', kind: 'component', contents: `import { Card } from './src/card';\nexport const Use = () => <Card ${props} />;\n` }], { types: true }).findings.length;
  assert.equal(use('title="a" since={new Date()} dom={{ scrollEnabled: true }}'), 0);
  assert.equal(use('title="a"'), 1);
  assert.equal(use('title={1} since={new Date()}'), 1);
});
