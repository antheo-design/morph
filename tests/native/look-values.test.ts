import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { shown } from './shown.js';
import { looked } from './looked.js';

/** A `<div>` with some Tailwind classes and a line inside, so that it stays a box. */
const box = async (classes: string): Promise<Record<string, unknown>> => (await looked(`export function Box() { return <div className="border ${classes}"><hr/></div>; }`)).style('box');
const text = async (classes: string): Promise<Record<string, unknown>> => (await looked(`export function Note() { return <p className="${classes}">x</p>; }`)).style('note');
const css = async (rule: string): Promise<Record<string, unknown>> => (await looked(`import './a.css';\nexport function Box() { return <div className="a"><hr/></div>; }`, { 'a.css': `.a { ${rule} }` })).style('box');

test('flex is a row on the web and has to say so on a phone; a column says nothing', async () => {
  assert.equal((await box('flex')).flexDirection, 'row');
  assert.equal((await box('flex flex-col')).flexDirection, undefined);
  assert.equal((await box('flex flex-row-reverse')).flexDirection, 'row-reverse');
});

test('colours are worked out to sRGB', async () => {
  // Tailwind 4 writes red-500 as oklch(63.7% 0.237 25.331), which its own docs give as #fb2c36
  assert.equal((await box('bg-red-500')).backgroundColor, '#fb2c36');
  // two whose last digit turns on the exact numbers of the way there, from the same page
  assert.equal((await box('bg-red-600')).backgroundColor, '#e7000b');
  assert.equal((await box('bg-blue-500')).backgroundColor, '#2b7fff');
  assert.equal((await box('bg-black/50')).backgroundColor, 'rgba(0, 0, 0, 0.5)');
  assert.equal((await css('background-color: hsl(240 100% 50% / 50%); width: 1px')).backgroundColor, 'rgba(0, 0, 255, 0.5)');
  assert.equal((await css('background-color: color-mix(in srgb, white 25%, black); width: 1px')).backgroundColor, '#404040');
  assert.equal((await css('color: #123456; border: 1px solid currentColor')).borderColor, '#123456');
});

test('plain numbers are compared in min(), max() and clamp()', async () => {
  assert.equal((await css('opacity: clamp(0, 0.5, 1); width: 1px')).opacity, 0.5);
  assert.equal((await css('opacity: min(0.8, 0.3); width: 1px')).opacity, 0.3);
  assert.equal((await css('opacity: max(0.2, 0.6); width: 1px')).opacity, 0.6);
  // black or white, whichever can be read on the colour: how style sheets write it
  const on = async (ground: string): Promise<unknown> => (await css(`background-color: oklch(from ${ground} clamp(0, (0.62 - l) * 1000, 1) 0 0); width: 1px`)).backgroundColor;
  assert.deepEqual([await on('#000'), await on('#fff'), await on('#1e3a8a'), await on('#fde047')], ['#ffffff', '#000000', '#ffffff', '#000000']);
});

test('em is the size of the text: of the element for a padding, of what is around it for the text itself', async () => {
  const c = await looked(`import './a.css';\nexport function Box() { return <div className="a"><p className="b">x</p></div>; }`, { 'a.css': '.a { font-size: 20px } .b { font-size: 0.5em; padding: 2em; line-height: 1.5 }' });
  assert.deepEqual([c.style('text').fontSize, c.style('text').padding, c.style('text').lineHeight], [10, 20, 15]);
});

test('line height and letter spacing are shares of the text on the web and points on a phone', async () => {
  const style = await text('text-lg leading-tight tracking-tight');
  // 18 * 1.25 and 18 * -0.025
  assert.deepEqual([style.fontSize, style.lineHeight, style.letterSpacing], [18, 22.5, -0.45]);
});

test('calc, clamp and the window', async () => {
  const known = await css('padding: calc(1rem + 2px) max(4px, 0.5rem); width: 1px');
  assert.deepEqual([known.paddingVertical, known.paddingHorizontal], [18, 8]);
  const c = await looked(`export function Box() { return <div className="w-[min(90vw,400px)] border"><hr/></div>; }`);
  assert.match(c.code, /width: Math\.min\(width \* 0\.9, 400\)/);
});

test('a size a phone cannot add up is made by a box around it, and is said where no box can', async () => {
  const c = await looked(`export function Box() { return <div className="w-[calc(100%-2rem)] border"><hr/></div>; }`);
  assert.equal(c.style('box').width, undefined);
  assert.match(c.code, /<Spared[^>]*/);
  assert.equal(c.said('native-style').length, 0);
  const moved = await looked(`export function Box({ open }: { open: boolean }) { return <div className="transition-[width]" style={{ width: open ? 'calc(100% - 2rem)' : '50%' }}><hr/></div>; }`);
  assert.equal(moved.said('native-style').length, 1);
  assert.match(moved.said('native-style')[0] ?? '', /width.*adds points to a share/);
});

test('ring and shadow are one shadow, the ring on top', async () => {
  assert.equal((await box('shadow-sm ring-2 ring-black')).boxShadow, '0 0 0 2px #000000, 0 1px 3px rgba(0, 0, 0, 0.1), 0 1px 2px -1px rgba(0, 0, 0, 0.1)');
});

test('transforms keep the order of CSS: translate, rotate, scale, then transform', async () => {
  assert.deepEqual((await box('scale-95 rotate-45 -translate-x-1/2')).transform, [{ translateX: '-50%' }, { rotate: '45deg' }, { scale: 0.95 }]);
  assert.deepEqual((await css('transform: rotate(10deg) translateX(5px); translate: 1px; width: 1px')).transform, [{ translateX: 1 }, { rotate: '10deg' }, { translateX: 5 }]);
});

test('a gradient in oklab gets stops in between where sRGB would show another colour, one in sRGB does not', async () => {
  const plain = String((await css('background-image: linear-gradient(to right, red, blue); width: 1px')).backgroundImage);
  assert.equal(plain, 'linear-gradient(to right, #ff0000, #0000ff)');
  const mixed = String((await box('bg-linear-to-r from-red-500 to-blue-500')).backgroundImage);
  assert.ok(mixed.split('#').length > 3, mixed);
});

test('space between children is a gap, a line between them is a border on all but one', async () => {
  const c = await looked(`export function Box() { return <div className="space-y-4 divide-y border"><p>a</p><p>b</p></div>; }`);
  assert.equal(c.style('box').gap ?? c.style('box').rowGap, 16);
  assert.ok(!/margin/.test(c.code), c.code);
});

test('margins that meet in a block are one, as large as the larger', async () => {
  const c = await looked(`import './a.css';\nexport function Box() { return <section><p className="a">x</p><p className="b">y</p></section>; }`, { 'a.css': 'p { margin: 0 } .a { margin-bottom: 20px } .b { margin-top: 30px }' });
  const [first, second] = [c.style('text'), c.style('text2')];
  assert.equal(Number(first.marginBottom ?? 0) + Number(second.marginTop ?? 0), 30);
});

test('what a side is by the way a line runs stays that', async () => {
  const style = await box('ms-2 pe-4 mr-1');
  assert.deepEqual([style.marginStart, style.paddingEnd, style.marginRight], [8, 16, 4]);
});

test('truncate and line-clamp are lines of a Text, not styles', async () => {
  const c = await looked('export function Note() { return <p className="line-clamp-2">x</p>; }');
  assert.equal(c.attributes('Text').numberOfLines, '2');
  const d = await looked('export function Note() { return <p className="truncate">x</p>; }');
  assert.equal(d.attributes('Text').numberOfLines, '1');
});

test('a number of lines that is only known when it runs is given to the Text', async () => {
  const c = await looked(`export function Note({ text, lines = 2 }: { text: string; lines?: number }) {
  return <p style={{ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{text}</p>;
}`);
  assert.equal(c.attributes('Text').numberOfLines, 'lines', c.code);
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('the size and place of a round gradient are points and shares', async () => {
  assert.equal((await box('bg-[radial-gradient(45rem_50rem_at_top,theme(colors.indigo.100),white)]')).backgroundImage, 'radial-gradient(720px 800px at top, #e0e7ff, #ffffff)');
  assert.equal((await css('background-image: radial-gradient(ellipse 80% 5em at 50% -20%, #000, #fff); font-size: 20px')).backgroundImage, 'radial-gradient(ellipse 80% 100px at 50% -20%, #000000, #ffffff)');
});

test('words cut out of a gradient stay readable where nothing cuts them', async () => {
  const cut = await looked('export function Title() { return <h1 className="bg-conic from-red-500 to-blue-500 bg-clip-text text-transparent">x</h1>; }');
  assert.match(cut.code, /cutOf=\{\s*<Layers image=['"]conic-gradient/);
  assert.equal(cut.said('native-still').length, 0);
  // the words are there also before the gradient is
  assert.equal(cut.style('title').color, '#fb2c36');
  assert.equal(cut.style('title').backgroundImage, undefined);
  const lost = await looked('export function Title() { return <h1 style={{ background: "url(/art/metal.png)", WebkitBackgroundClip: "text", color: "transparent" }}>x</h1>; }');
  assert.equal(lost.said('native-still').filter((message) => message.includes('(background-clip)')).length, 1);
  assert.notEqual(lost.style('title').color, 'transparent');
});

test('a transform with an expression in it, also after a minus, is the list of moves React Native reads', async () => {
  const { code, diagnostics } = await looked(`export function Bar({ value, x }: { value: number; x: number }) {
  return <div><i style={{ display: 'block', transform: \`translateX(-\${100 - value}%) translateY(-\${x}px) rotate(-\${x}deg)\` }}/></div>;
}`);
  assert.match(code, /transform: \[\s*\{\s*translateX: `\$\{-\(100 - value\)\}%`,?\s*\},\s*\{\s*translateY: -x,?\s*\},\s*\{\s*rotate: `\$\{-x\}deg`,?\s*\}/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('a transform that is a text only known when it runs is read when it runs', async () => {
  for (const transform of ['move', '`translateX(-${move})`']) {
    const { code, diagnostics } = await looked(`export function Bar({ move }: { move: string }) { return <div><i style={{ display: 'block', transform: ${transform} }}/></div>; }`);
    // React Native reads such a text itself, and takes a percentage of translateX() for points
    assert.ok(code.includes(`transform: cssTransform(${transform})`), code);
    assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  }
});

test('a length that a small function puts together is the number in it, also from another file and inside a text', async () => {
  const kit = 'export const px = (n: number) => `${n}px`;\nexport function fine(value: number): string { return `${value.toFixed(2)}px`; }\nconst HALF = 2;\nexport const half = (n: number) => `${n / HALF}px`;\n';
  const { code, diagnostics } = await looked("import { fine, half, px } from './kit';\nexport function Bar({ n }: { n: number }) {\n  return <div style={{ fontSize: px(n), lineHeight: 1.5, letterSpacing: '0.1em', transform: `translate(${fine(n)}, ${px(n * 2)})`, width: half(n) }}>a<hr/></div>;\n}", { 'kit.ts': kit });
  assert.match(code, /fontSize: n,/);
  assert.match(code, /lineHeight: n \* 1\.5/);
  assert.match(code, /translateX: Number\(n\.toFixed\(2\)\)/);
  assert.match(code, /translateY: n \* 2/);
  // a name of the other file has no meaning here, so that function is asked when it runs
  assert.match(code, /width: cssLength\(half\(n\)\)/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('a value about something that may be missing is worked out only where it is there', async () => {
  const c = await looked(`export function Bar({ tilt }: { tilt?: number }) {
  return <div className={tilt === undefined ? 'border hidden' : 'border'} style={{ opacity: tilt === undefined ? undefined : Number(tilt.toFixed(1)) }}><hr/></div>;
}`);
  // the box is not there without a tilt, and `tilt.toFixed` would throw there all the same
  const code = c.code.replace(/\s+/g, ' ');
  assert.equal(code.match(/toFixed/g)?.length, 1);
  assert.match(code, /tilt === undefined \? styles\.\w+ : \{ opacity: Number\(tilt\.toFixed\(1\)\),? \}|tilt !== undefined && \{ opacity/);
});

test('functions of CSS on numbers that are only known when it runs: shares, places and round corners', async () => {
  const c = await looked(`import './a.css';
export function Frame({ aspect, wide, corner }: { aspect: number; wide: number; corner: number }) {
  return <div className="stage"><div className="frame" style={{ '--aspect': aspect, '--wide': wide, '--corner': \`\${corner}px\` } as React.CSSProperties}><hr /></div></div>;
}`, { 'a.css': `.stage { position: relative; padding: 9px clamp(9px, 7%, 12px) }
.frame { position: absolute; left: calc((1 - max(1, var(--aspect) / 2)) * 100%); width: calc(min(0.75 * sqrt(var(--aspect)), 1, var(--aspect)) / var(--wide) * 100%); height: calc(clamp(1, var(--wide), 3) * 10px); border-radius: min(var(--corner), 50%) }` });
  assert.deepEqual(c.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const code = c.code.replace(/\s+/g, ' ');
  assert.ok(code.includes('width: `${100 * (Math.min(0.75 * Math.sqrt(aspect), 1, aspect) / wide)}%`'), code);
  assert.ok(code.includes('left: `${100 * (1 - Math.max(1, aspect / 2))}%`'), code);
  assert.match(code, /height: Math\.max\(1, Math\.min\(wide, 3\)\) \* 10/);
  assert.match(code, /borderRadius: corner/);
  // a share that hardly matters is told, and is no reason to leave the padding out
  assert.equal(c.style('frame').paddingHorizontal, 12);
  assert.ok(c.diagnostics.some((d) => /between 9 and 12 points, and is 12 here/.test(d.message)));
});

test('a style that a function of the component makes may name what the component knows', async () => {
  const source = (use: string): string => `import type { CSSProperties } from 'react';
const px = (n: number) => \`\${n}px\`;
export function Key({ r = 9, em = 18, all }: { r?: number; em?: number; all: number[] }) {
  const corner = px(r);
  const reach = \`calc(max(\${corner}, 3px) + 0.5em)\`;
  const glint = (side: 'left' | 'right'): CSSProperties => ({ [side]: r, width: reach });
  return <div style={{ fontSize: em }}>${use}</div>;
}`;
  const said = (c: Awaited<ReturnType<typeof looked>>): string[] => c.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);
  const here = await looked(source("<i style={{ position: 'absolute', ...glint('left') }} />"));
  assert.deepEqual(said(here), []);
  assert.match(here.code, /left: r,\s+width: cssLength\(`calc\(max\(\$\{corner\}, 3px\) \+ \$\{em \* 0\.5\}px\)`\)/);
  // `r` is something else in the list: there the function has to run, and what is lost of it is said although the first was read
  const both = await looked(source("<i style={{ position: 'absolute', ...glint('left') }} />{all.map((r) => <b key={r} style={glint('right')} />)}"));
  assert.match(both.code, /glint\('right'\)/);
  assert.match(said(both).join(' '), /width: it is a share of the size of the text/);
});

test('light-dark() around whole shadows is left out as in a browser, and one around their colours is drawn', async () => {
  const no = await looked(`export function Box() { return <div className="border" style={{ boxShadow: 'light-dark(0 1px 2px #0003, 0 0 0 1px #fff)' }}><hr/></div>; }`);
  assert.deepEqual([no.diagnostics.filter((d) => d.severity === 'warning'), /boxShadow/.test(no.code)], [[], false]);
  assert.match(no.said('native-style').join(), /a browser leaves it out as well/);
  const yes = await looked(`export function Box() { return <div className="border" style={{ boxShadow: '0 1px 2px light-dark(#00000033, #ffffff)' }}><hr/></div>; }`);
  assert.match(yes.code, /boxShadow: '0 1px 2px/);
});

test('a textarea of the size of its content grows from one line, or from the least its style says', needsKit, async () => {
  const app = await shown(`
export function App() {
  return <><textarea aria-label="bare" rows={4} style={{ fieldSizing: 'content', lineHeight: '20px', padding: 0, border: 0 }} /><textarea aria-label="least" className="field-sizing-content min-h-16" /><textarea aria-label="still" rows={4} style={{ lineHeight: '20px', padding: 0, border: 0 }} /></>;
}`);
  assert.deepEqual(app.said, []);
  const tall = (name: string): unknown[] => ['height', 'minHeight'].map((side) => app.screen.get({ name }).style[side]);
  assert.deepEqual([tall('bare'), tall('least'), tall('still')], [[undefined, 20], [undefined, 64], [80, undefined]]);
  await app.screen.unmount();
});
