import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { test } from 'node:test';
import { NATIVE_PASSES } from '../../src/targets/native/passes.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';
import { looked } from './looked.js';
import { throughPasses } from './passes.js';

test('cn, clsx and conditions are read: what always holds is one style, the rest is asked', async () => {
  const c = await looked(`import { clsx } from 'clsx';
export function A({ on, wide }: { on: boolean; wide?: boolean }) {
  return <div className={clsx('border p-2', on && 'bg-black', { 'px-6': wide }, on ? 'mt-1' : 'mt-2')}><hr/></div>;
}`);
  assert.deepEqual(c.style('a').padding, 8);
  assert.deepEqual(c.style('aWide'), { paddingHorizontal: 24 });
  assert.match(c.code, /on \? styles\.aOn : styles\.aNotOn/);
  assert.deepEqual(c.style('aOn'), { marginTop: 4, backgroundColor: '#000000' });
  assert.deepEqual(c.style('aNotOn'), { marginTop: 8 });
});

test('tailwind-merge lets the later class win where the style sheet would let the other', async () => {
  // in the sheet px-4 comes after px-2, so without the merge 16 would win
  const merged = await looked(`import { twMerge } from 'tailwind-merge';
export function A() { return <div className={twMerge('border px-4', 'px-2')}><hr/></div>; }`);
  assert.equal(merged.style('a').paddingHorizontal, 8);
  const joined = await looked(`import { clsx } from 'clsx';
export function A() { return <div className={clsx('border px-4', 'px-2')}><hr/></div>; }`);
  assert.equal(joined.style('a').paddingHorizontal, 16);
});

const CVA = `import { cva } from 'class-variance-authority';
const badge = cva('border p-1', {
  variants: { tone: { good: 'bg-white', bad: 'bg-black' }, size: { sm: 'h-4', lg: 'h-9' } },
  compoundVariants: [{ tone: 'bad', size: 'lg', className: 'opacity-50' }],
  defaultVariants: { tone: 'good', size: 'sm' },
});
export function Badge({ tone, size }: { tone?: 'good' | 'bad'; size?: 'sm' | 'lg' }) {
  return <div className={badge({ tone, size })}><hr/></div>;
}`;

test('cva: every variant has its style, the first ones where none is given, and two together only together', async () => {
  const c = await looked(CVA);
  const values = c.code.replace(/\s+/g, ' ');
  for (const one of ["backgroundColor: '#ffffff'", "backgroundColor: '#000000'", 'height: 16', 'height: 36', 'opacity: 0.5']) assert.ok(values.includes(one), `${one} in\n${c.code}`);
  assert.ok(!/cva|className/.test(c.code), c.code);
  // of two values the second needs no question of its own; the pair asks for both
  assert.match(values, /\(tone \?\? 'good'\) === 'good' \? styles\.badgeGood : styles\.badgeBad,/);
  assert.match(values, /\(tone \?\? 'good'\) === 'bad' && \(size \?\? 'sm'\) === 'lg' && styles\.badgeBadLg/);
});

test('a CSS module is read by the names of its file', async () => {
  const c = await looked(`import css from './a.module.css';
export function A({ on }: { on: boolean }) { return <div className={\`\${css.box} \${on ? css.on : ''}\`}><hr/></div>; }`, { 'a.module.css': '.box { padding: 1rem } .on { padding-left: 0 }' });
  // the later rule takes the left side away: it is there only while that class is not
  assert.deepEqual([c.style('a').paddingRight, c.style('a').paddingLeft], [16, undefined]);
  assert.match(c.code, /\[styles\.a, !on && styles\.aNotOn\]/);
  assert.deepEqual(c.style('aNotOn'), { paddingLeft: 16 });
});

test('a style worked out when it runs stays code, and is laid over the known one', async () => {
  const c = await looked(`export function Bar({ value }: { value: number }) {
  return <div className="h-2 border" style={{ width: \`\${value}%\`, '--x': 'red' } as React.CSSProperties}><hr/></div>;
}`);
  assert.equal(c.style('bar').height, 8);
  assert.match(c.code, /width: `\$\{value\}%`/);
  assert.ok(!c.code.includes('--x'), c.code);
});

test('classes a caller hands over are looked up in one table, made of the same rules, and every file is there', async () => {
  const files = {
    'src.tsx': `import { Card } from './card';
export function Page() { return <Card className="p-6 dark:bg-black">x</Card>; }`,
    'card.tsx': `import type { ReactNode } from 'react';
export function Card({ className, children }: { className?: string; children?: ReactNode }) {
  return <div className={\`border bg-white p-2 \${className ?? ''}\`}>{children}</div>;
}`,
  };
  const { files: out, text } = await throughPasses(files, NATIVE_PASSES);
  const table = text('morph-native/classes.ts');
  assert.match(table, /'p-6': \{\s*padding: 24\s*\}/);
  assert.match(table, /\{\s*dark: true\s*\}, \{\s*backgroundColor: '#000000'\s*\}/);
  assert.match(text('card.tsx'), /style=\{\[styles\.card, look\(className \?\? ''\)\]\}/);
  // every file that is imported is part of the output
  const paths = new Set(out.map((f) => f.path.replace(/\.tsx?$/, '')));
  for (const file of out) {
    for (const [, from = ''] of file.contents.matchAll(/from '(\.[^']+)'/g)) {
      assert.ok(paths.has(posix.normalize(posix.join(posix.dirname(file.path), from))), `${file.path} imports ${from}`);
    }
  }
});

test('a field tells its focus and still does what it did', async () => {
  const c = await looked(`export function Field({ save }: { save: () => void }) {
  return <div className="border focus-within:border-red-500"><input className="p-1" onBlur={() => save()} /></div>;
}`);
  assert.match(c.code, /const \[focused, setFocused\] = useState\(false\)/);
  assert.match(c.code, /onBlur=\{\(\) => \{\s*setFocused\(false\);\s*save\(\);\s*\}\}/);
  assert.match(c.code, /onFocus=\{\(\) => setFocused\(true\)\}/);
});

test('a variant with a default and the same prop asked for by a selector are one question', async () => {
  const { code, diagnostics } = await looked(`import { cva, type VariantProps } from 'class-variance-authority';
const toggle = cva('p-2', { variants: { variant: { plain: 'border-0', outline: 'border border-solid' } }, defaultVariants: { variant: 'plain' } });
export function Item({ variant }: VariantProps<typeof toggle>) {
  return <div data-variant={variant} className={toggle({ variant, className: 'data-[variant=outline]:border-l-0' })}><hr/></div>;
}`);
  // asked twice, the second could only be answered no
  assert.equal([...code.matchAll(/=== 'outline'/g)].length, 1, code);
  assert.doesNotMatch(code, /!== 'outline'/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});

const ACTION = '.foot > .btn { flex: 1 1 auto; } .btn { position: relative; height: 32px; padding: 0 14px; border: 0; } .btn:active { opacity: 0.5; } .btn::before { content: ""; position: absolute; inset: 0; background: linear-gradient(#f00, #00f); } .main { background: #000; color: #fff; } .quiet { background: #eee; }';

test('the classes a component of one file is handed are a choice between those its uses write', async () => {
  const action = (uses: string, how = 'function Action', props = '{ className }: { className?: string }') => looked(`import './a.css';\n${how}(${props}) { return <button type="button" className={className}>Go</button>; }\nexport function Foot({ on }: { on: boolean }) { return <div className="foot" style={{ display: 'flex' }}>${uses}</div>; }`, { 'a.css': ACTION });
  const { code, diagnostics } = await action('<Action className="btn main"/><Action className={on ? "btn main" : "btn quiet"}/>');
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  // no table that is read when it runs, the finger is asked, and the box before the words is there
  assert.doesNotMatch(code, /useLook/);
  assert.match(code, /className === 'btn main' \? styles\.\w+ : styles\.\w+/);
  assert.match(code, /pressed && styles\./);
  assert.match(code, /<View style=\{styles\.\w+Before\}/);
  // one use leaves it out: then it is none of them
  const less = await action('<Action className="btn main"/><Action/>');
  assert.match(less.code, /className === 'btn main' && /);
  assert.doesNotMatch(less.code, /useLook/);
  const usual = await action('<Action className="btn main"/><Action/>', 'function Action', "{ className = 'btn quiet' }: { className?: string }");
  assert.match(usual.code, /className === 'btn main' \? /);
  // others can use it too, or it is handed what only the running app knows
  for (const open of [await action('<Action className="btn main"/>', 'export function Action'), await action('<Action className={String(on)}/>'), await action('<Action {...{ className: "btn main" }}/>')]) assert.match(open.code, /useLook/);
});

test('a class that is handed over and runs, blurs or waits for a finger is said to do nothing there, when who hands it is out of sight', async () => {
  const { diagnostics } = await looked(`import type { ReactNode } from 'react';
export function Card({ className, children }: { className?: string; children: ReactNode }) { return <div className={\`p-4 \${className ?? ''}\`}>{children}</div>; }
export function Named({ name }: { name: number }) { return <Card className={String(name)}><p>c</p></Card>; }
export function Page() { return <main><Card className="animate-pulse backdrop-blur-sm active:opacity-50 opacity-90"><p>a</p></Card><Card className="animate-none m-2"><p>b</p></Card></main>; }`);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code} ${d.line} ${d.message.split(/[ :](?=is handed| |\()/)[0]}`), [
    'native-still 2 animate-pulse', 'native-still 2 backdrop-blur-sm', 'native-state 2 active:opacity-50',
  ]);
});

test('a component that gets many sets of classes is worked out once for each, not for every property and screen', async () => {
  // on every one of the calls a style asks about the finger and the width, which is where it used to pile up
  const uses = Array.from({ length: 24 }, (_, i) => `<Box wide={wide} className="p-${i} hover:p-${i + 1} sm:mt-${i} dark:mb-${i} active:opacity-${i % 10}0" />`).join('');
  const source = `function Box({ className = '', wide }: { className?: string; wide: boolean }) { return <button className={'rounded border hover:underline ' + (wide ? 'px-4 md:px-8 ' : 'px-2 ') + className}>a</button>; }
export function Page({ wide }: { wide: boolean }) { return <div>${uses}</div>; }
`;
  let elements = 0;
  // every new element has its declarations worked out from all rules: count them where they are kept
  const set = WeakMap.prototype.set;
  WeakMap.prototype.set = function (key: object, value: unknown) {
    if ('classes' in key && 'items' in key && value instanceof Map) elements++;
    return set.call(this, key, value) as WeakMap<object, unknown>;
  };
  try {
    await looked(source);
  } finally {
    WeakMap.prototype.set = set;
  }
  assert.ok(elements < 1000, `${elements} elements were matched against the style sheet`);
});

test('a shape of a drawing takes no text style or place from classes that may be handed to it, only its colours and lines', async () => {
  const shapes = (css: string, given = true): Promise<Awaited<ReturnType<typeof looked>>> => looked(`type Shape = Record<string, string | number | undefined>;
const shapes = (n: number): Shape[] => [0, 1].map((i) => ({ x: i * 4, y: n, width: 3, height: 3 }));
export function Name() { return <b className="${css}">a</b>; }
export function Loader(${given ? '{ all }: { all: Shape[] }' : ''}) { return <svg viewBox="0 0 24 24">{${given ? 'all' : 'shapes(4)'}.map((a, i) => <rect key={i} {...a} />)}</svg>; }`);
  assert.deepEqual((await shapes('grow leading-loose text-red-500')).diagnostics.filter((d) => d.severity !== 'info'), []);
  const [lost] = (await shapes('fill-red-500')).diagnostics.filter((d) => d.severity !== 'info');
  assert.match(lost?.message ?? '', /"fill-red-500" that are handed to this shape say its fill/);
  // a list that is made here says that no class is in it
  assert.deepEqual((await shapes('fill-red-500', false)).diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('a <style> in the markup is a style sheet, and one that is only known when it runs is told', async () => {
  const said = (c: { diagnostics: { severity: string; message: string }[] }): string[] => c.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);
  const c = await looked('export function Box() { return <><style>{`.bx { width: 40px; height: 40px; background: #f00; }`}</style><div className="bx" /></>; }');
  assert.deepEqual(said(c), []);
  assert.match(c.code, /width: 40/);
  assert.match(c.code, /backgroundColor: '#ff0000'/);
  assert.doesNotMatch(c.code, /<style|\.bx/i);
  const named = await looked("const CSS = '.bx { width: 41px; height: 40px; }';\nexport function Box() { return <div><style dangerouslySetInnerHTML={{ __html: CSS }} /><p className=\"bx\">x</p></div>; }");
  assert.deepEqual(said(named), []);
  assert.match(named.code, /width: 41/);
  // rules that are there at times are the styles of those times
  for (const late of ['{open && <style>{`.bx { width: 9px; }`}</style>}', '{open ? <style>{`.bx { width: 9px; }`}</style> : null}', '<style>{open ? ".bx { width: 9px; }" : ""}</style>']) {
    const at = await looked(`export function Box({ open }: { open: number }) { return <div>${late}<p className="bx">x</p></div>; }`);
    assert.deepEqual(said(at), [], late);
    assert.match(at.code, /!!open && styles\.\w+/, late);
    assert.match(at.code, /width: 9/);
  }
  for (const late of ['<style>{`.b${open} { width: 9px; }`}</style>', '<style>{`@media (min-width: ${open}px) { .bx { width: 9px; } }`}</style>']) {
    assert.match(said(await looked(`export function Box({ open }: { open: number }) { return <div>${late}<p className="bx">x</p></div>; }`)).join(), /put together when the app runs/, late);
  }
});

test('classes one of which is handed over at a time are judged one at a time', async () => {
  const c = await looked(
    `export function Box({ className }: { className?: string }) { return <div className={\`absolute \${className}\`}><p>x</p></div>; }
    export function Row({ on }: { on: boolean }) { return <Box className={on ? 'top-1/2 -left-12 -translate-y-1/2' : '-top-12 left-1/2 -translate-x-1/2'} />; }`,
  );
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
});

test('words that a class makes parts of a row stand in one line without it', async () => {
  const c = await looked(
    `import './t.css';
    export function Title({ on }: { on: boolean }) { return <div className={on ? 'row' : 'tall'}><i>a</i><b>b</b></div>; }`,
    { 't.css': '.row { display: flex; gap: 6px; } .tall { padding: 4px; }' },
  );
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.deepEqual(c.style('title'), { flexDirection: 'row' });
  assert.deepEqual([c.style('titleOn'), c.style('titleNotOn')], [{ gap: 6 }, { flexWrap: 'wrap', alignItems: 'baseline', padding: 4 }]);
});

test('words of another file that every use hands a row are a box with that gap; when only some do, what is lost is said', needsKit, async () => {
  const convert = async (kinds: string): Promise<{ title: string; said: string }> => {
    const { files, diagnostics } = await toNative({
      't.css': '.row { display: flex; gap: 6px; } .wide { gap: 9px; } .tall { padding: 4px; }',
      'title.tsx': `export function Title({ className }: { className?: string }) { return <div className={className}><i>a</i><b>b</b></div>; }`,
      'src.tsx': `import './t.css';
        import { Title } from './title';
        const KINDS = ${kinds};
        export function Page({ kind }: { kind: 'one' | 'two' }) { return <Title className={KINDS[kind]} />; }`,
    }, 'src.tsx', { webViews: false });
    return { title: files.find(({ path }) => path === 'title.tsx')?.contents ?? '', said: diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message).join(' ') };
  };
  const all = await convert("{ one: 'row', two: 'row wide' }");
  assert.match(all.title, /<View style=\{look\(className\)\}>\s*<Text\b/);
  assert.equal(all.said, '');
  const some = await convert("{ one: 'row', two: 'tall' }");
  assert.match(some.title, /return \(\s*<Text\b/);
  assert.match(some.said, /handed to this element lay out what is in it/);
});

test('a class that may be a boolean is handed on as it is typed, and true gives no style', needsKit, async () => {
  const { diagnostics, files } = await toNative({
    'src.tsx': `export const Row = ({ className }: { className?: string | boolean }) => <div className={className}>Hi</div>;
      export function App({ wide }: { wide?: boolean }) { return <><Row className={wide && 'w-full'} /><Row className={wide} /></>; }`,
  }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(files.find(({ path }) => path === 'src.tsx')?.contents ?? '', /look\(className\)/);
});
