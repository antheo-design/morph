import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** What no style of a phone paints and the skin pass draws: each is converted, type checked and rendered. */

type Drawn = { type: string; style: Record<string, any>; props: Record<string, any> };

async function painted(source: string, props: Record<string, unknown> = {}) {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', props });
  const all = (type: string): Drawn[] => screen.findAll({ type }).map((e: NativeElement) => ({ type: e.type, style: e.style as Record<string, any>, props: e.props as Record<string, any> }));
  const everything = (): Drawn[] => screen.findAll({}).map((e: NativeElement) => ({ type: e.type, style: e.style as Record<string, any>, props: e.props as Record<string, any> }));
  return { code: text('src.tsx'), screen, all, everything };
}

test('frosted glass: a blur of the same strength lies under the content, within the corners', needsKit, async () => {
  const { code, screen, all } = await painted(`export function A() { return <header className="rounded-xl border-2 border-solid bg-black/60 p-4 backdrop-blur-md text-white">Menu</header>; }`);
  assert.match(code, /<Skin of=\{View\} under=\{<Frost blur=\{12\} \/>\}/);
  const [blur] = all('BlurView');
  assert.deepEqual([blur?.props['intensity'], blur?.props['tint']], [40, 'dark']);
  assert.ok(all('View').some((v) => v.style['overflow'] === 'hidden' && v.style['borderTopLeftRadius'] === 10), 'inside the border');
  assert.match(screen.text(), /Menu/);
  await screen.unmount();
});

test('frosted glass whose blur a prop sets follows the prop', needsKit, async () => {
  const { code, screen, all } = await painted("export function A({ blur = 12 }: { blur?: number }) { return <div style={{ backdropFilter: `blur(${blur}px)`, padding: 4 }}>Menu</div>; }");
  assert.match(code, /<Frost blur=\{blur\} \/>/);
  assert.equal(all('BlurView')[0]?.props['intensity'], 40);
  await screen.update({ blur: 30 });
  assert.equal(all('BlurView')[0]?.props['intensity'], 100);
  await screen.unmount();
});

test('words cut out of a gradient that also move: the mask has the words, the gradient lies behind them, and they are read out once', needsKit, async () => {
  const { code, screen, all, everything } = await painted(`export function A() { return <h1 className="mt-4 animate-pulse bg-linear-to-r from-[#ff0000] to-[#0000ff] bg-clip-text text-3xl text-transparent">Hello</h1>; }`);
  assert.match(code, /cut="linear-gradient\(to right/);
  assert.equal(all('MaskedView').length, 1);
  assert.match(code, /<MovingWords[^>]* box=\{Animated\.View\}/);
  assert.deepEqual([everything().filter((v) => v.style['marginTop'] === 16).length, everything().filter((v) => v.style['animationName']).length], [1, 1], 'the box around the mask stands where the words stood, and beats as they did');
  const words = all('Text').filter((one) => one.style['fontSize'] === 30);
  assert.ok(words.length >= 1 && words.every((one) => one.style['marginTop'] === undefined));
  assert.ok(words.some((one) => one.style['color'] === 'transparent'));
  assert.ok(all('View').some((v) => /linear-gradient/.test(JSON.stringify(v.style['backgroundImage'] ?? ''))));
  await screen.unmount();
});

test('a list that fades out at its end, and one that does so only while it is closed', needsKit, async () => {
  const { code, screen, all } = await painted(`export function A({ open }: { open: boolean }) {
  return <div className="h-40 p-2" style={{ maskImage: open ? 'none' : 'linear-gradient(to bottom, black 60%, transparent)' }}><p>One</p></div>;
}`, { open: false });
  assert.match(code, /mask=\{/);
  assert.equal(all('MaskedView')[0]?.style['height'], 160);
  await screen.update({ open: true });
  assert.equal(all('MaskedView').length, 1, 'the element stays the same one');
  assert.match(screen.text(), /One/);
  await screen.unmount();
});

test('an element that fades out along a mask and moves: the mask moves with it', needsKit, async () => {
  const { screen, everything } = await painted(`export function A({ on }: { on: boolean }) {
  return <div className="h-10 w-20" style={{ maskImage: 'linear-gradient(#000, transparent)', transition: 'transform 1s', transform: on ? 'translateX(10px)' : 'none' }}><p>One</p></div>;
}`, { on: false });
  const places = (): number[] => everything().flatMap((v) => [(v.style['transform'] as { translateX?: number }[] | undefined)?.[0]?.translateX ?? []].flat());
  assert.deepEqual(places(), [0], 'one box moves, with the mask and what it is cut with inside');
  await screen.update({ on: true });
  await screen.advance(500);
  const [half] = places();
  assert.ok(half! > 5 && half! < 10, `it glides: ${half}`);
  await screen.advance(600);
  assert.deepEqual(places(), [10]);
  await screen.unmount();
});

test('an element that Motion or a finger moves takes its mask along, and the painted box is in the mask', needsKit, async () => {
  const { code, screen, everything } = await painted(`import { motion } from 'framer-motion';
export function A() {
  return <main><motion.div className="h-10 w-20 bg-red-500 p-2" initial={{ x: 0 }} animate={{ x: 100 }} style={{ maskImage: 'linear-gradient(#000, transparent)' }}><p>One</p></motion.div>
    <motion.h1 initial={{ x: 0 }} animate={{ x: 40 }} className="bg-linear-to-r from-red-500 to-blue-500 bg-clip-text text-transparent">Two</motion.h1>
    <button type="button" className="h-10 w-20 bg-red-500 transition active:scale-95" style={{ maskImage: 'linear-gradient(#000, transparent)' }}><b>Three</b></button></main>;
}`);
  assert.deepEqual([code.match(/<MovingMasked/g)?.length, code.match(/<MovingWords/g)?.length], [2, 1]);
  await screen.advance(3000);
  const places = everything().flatMap((v) => [(v.style['transform'] as { translateX?: number }[] | undefined)?.map((one) => one.translateX ?? []) ?? []].flat(2));
  assert.deepEqual(places, [100, 40], 'each goes once, not once more inside its mask');
  assert.equal(everything().filter((v) => v.style['backgroundColor'] && v.style['transform']).length, 0);
  assert.equal(await screen.press('Three'), true);
  await screen.unmount();
});

test('a gradient around a point goes through Skia, its colours and places as in CSS', needsKit, async () => {
  const { code, screen } = await painted(`export function A() { return <div className="size-20 rounded-full" style={{ backgroundImage: 'conic-gradient(from 90deg at 25% 50%, #ff0000, #00ff00 90deg, #0000ff)' }}><b>x</b></div>; }`);
  assert.match(code, /<Sweep from=\{90\} at=\{\[0\.25, 0\.5\]\} colors=\{\[(?:'|")#ff0000(?:'|"), (?:'|")#00ff00(?:'|"), (?:'|")#0000ff(?:'|")\]\} positions=\{\[0, 0\.25, 1\]\} \/>/);
  await screen.unmount();
});

test('a blurred glow is drawn by Skia on both systems, also when it is a gradient; a blurred box with content is drawn by SwiftUI on iOS', needsKit, async () => {
  const { code, screen } = await painted(`export function A() { return <section className="relative"><div className="absolute size-20 rounded-full bg-[#ff0000] blur-xl" />
    <i className="absolute block h-10 w-20 bg-linear-to-tr from-[#ff0000] to-[#0000ff] blur-sm" /></section>; }`);
  assert.match(code, /<Glow of=\{View\} blur=\{24\}/);
  assert.match(code, /to: \[1, -1\]/);
  await screen.unmount();
  const words = await painted(`export function A() { return <p className="blur-sm">Secret</p>; }`);
  assert.match(words.code, /<Filtered\s+filtered=\{Text\}/);
  assert.equal(words.screen.findAll({}).filter((e) => (e.props as Record<string, unknown>)['modifiers']).length, 1);
  await words.screen.unmount();
});

test('a glow that is something else at other times shows then as its style says, and not as nothing', needsKit, async () => {
  const { files, text } = await toNative({ 'src.tsx': `export function A({ far }: { far: boolean }) {
    return <main><div data-testid="glow" className="size-20" style={{ filter: 'blur(8px)', backgroundImage: far ? 'radial-gradient(#ff0000, #0000ff)' : 'linear-gradient(90deg, #ff0000, #0000ff)' }} /></main>;
  }` }, 'src.tsx', { webViews: false });
  assert.match(text('src.tsx'), /<Glow\b/);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', props: { far: true } });
  const image = (): unknown => screen.get({ testID: 'glow' }).style['backgroundImage'];
  assert.match(JSON.stringify(image()), /radial-gradient/);
  await screen.update({ far: false });
  assert.equal(image(), 'none');
  await screen.unmount();
});

test('a shape an element is seen through', needsKit, async () => {
  const { code, screen, all } = await painted(`export function A() { return <div className="size-20 bg-black" style={{ clipPath: 'polygon(50% 0%, 100% 100%, 0% 100%)' }} />; }`);
  assert.match(code, /mask=\{<Shape clip="polygon\(50% 0, 100% 100%, 0 100%\)" \/>\}/);
  assert.equal(all('MaskedView')[0]?.style['width'], 80);
  await screen.unmount();
});

test('a shape with sums in it, and one that is only known when the app runs', needsKit, async () => {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': `export function A({ ear, shape }: { ear: number; shape?: string }) {
  return <main><div className="size-20 bg-black" style={{ clipPath: \`polygon(0 0, calc(100% - \${ear}px) 0, 100% min(\${ear}px, 50%), 100% 100%, 0 100%)\` }} /><div className="size-20 bg-black" style={{ clipPath: shape }} /></main>;
}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  assert.equal(text('src.tsx').match(/<Shape clip=\{/g)?.length, 2);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', props: { ear: 12 }, layout: () => ({ width: 80, height: 80 }) });
  const drawn = (): unknown[] => screen.findAll({ type: 'Path' }).map((one) => (one.props as { d?: string }).d);
  assert.deepEqual(drawn(), ['M0 0L68 0L80 12L80 80L0 80Z'], 'no shape shows all of the box');
  await screen.update({ ear: 60, shape: 'inset(10% calc(50% - 20px))' });
  assert.deepEqual(drawn(), ['M0 0L20 0L80 40L80 80L0 80Z', 'M20 8H60V72H20V8Z']);
  await screen.unmount();
});

test('a mask that is a drawing, on a box that moves, and one together with a shape', needsKit, async () => {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': `const drawn = (svg: string) => \`url("data:image/svg+xml,\${encodeURIComponent(svg)}")\`;
export function A({ svg, cut }: { svg?: string; cut: boolean }) {
  return <main><div className="size-10 animate-pulse bg-black" style={{ clipPath: cut ? 'inset(10%)' : 'none', ...(svg ? { maskImage: drawn(svg), maskSize: 'contain', maskRepeat: 'no-repeat' } : {}) }} /></main>;
}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  assert.match(text('src.tsx'), /<MaskCover[^]*size="contain"/);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', props: { cut: true, svg: '<svg viewBox="0 0 10 10"><circle r="3"/></svg>' }, layout: () => ({ width: 80, height: 80 }) });
  assert.equal(screen.findAll({ type: 'SvgXml' }).length, 1, 'the drawing is what covers');
  assert.equal(screen.findAll({ type: 'MaskedView' }).length, 2, 'and it shows only in the shape');
  await screen.update({ cut: false, svg: undefined });
  assert.equal(screen.findAll({ type: 'SvgXml' }).length, 0);
  await screen.unmount();
});

test('a drawing that is wiped in: the box it is seen through moves', needsKit, async () => {
  const { files, text, diagnostics } = await toNative({ 'a.css': `.line { width: 100px; height: 50px; animation: reveal 700ms ease } .grow { width: 9px; height: 9px; animation: reveal 1s, up 1s } @keyframes reveal { from { clip-path: inset(-10% 100% -10% 0) } to { clip-path: inset(-10% 0) } } @keyframes up { from { opacity: 0 } }`, 'src.tsx': `import './a.css';
export function A() { return <main><svg className="line" viewBox="0 0 100 50"><path d="M0 0L9 9" /></svg><div className="grow" /></main>; }` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  assert.equal(text('src.tsx').match(/mask=\{<Wipe style=\{wipes\.\w+\} \/>\}/g)?.length, 2);
  assert.match(text('src.tsx'), /right: '100%'[^]*right: 0/);
  const screen = await render(files, { entry: 'src.tsx', component: 'A' });
  assert.equal(screen.findAll({ type: 'MaskedView' }).length, 2);
  await screen.unmount();
});

test('a style that a function makes from constants of its own branch is said by what they are, and a drawing is drawn', needsKit, async () => {
  const { text, diagnostics, files } = await toNative({ 'src.tsx': `import type { CSSProperties } from 'react';
function edge(kind: string, amount: number, seed: number): CSSProperties {
  if (kind === 'soft') {
    const w = (6 + 24 * amount + seed).toFixed(1);
    return { width: \`\${w}px\`, maskImage: \`linear-gradient(90deg, #000 \${w}%, transparent)\` };
  }
  if (kind === 'torn') {
    const svg = \`<svg>\${amount}</svg>\`;
    return { maskImage: \`url("data:image/svg+xml,\${encodeURIComponent(svg)}")\` };
  }
  return {};
}
export function A({ kind, amount }: { kind: string; amount: number }) {
  return <div>{[1, 2].map((slot) => <div key={slot} data-testid={'box' + slot} style={{ height: 10, ...edge(kind, amount, slot * 7) }}><b>x</b></div>)}</div>;
}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  assert.doesNotMatch(text('src.tsx'), /cssGradient\(/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', props: { kind: 'soft', amount: 1 } });
  const masks = screen.findAll({ type: 'MaskedView' }).map((e: NativeElement) => (e.style as Record<string, unknown>)['width']);
  assert.deepEqual(masks, [37, 44]);
  const torn = await render(files, { entry: 'src.tsx', component: 'A', props: { kind: 'torn', amount: 3 } });
  assert.deepEqual(torn.findAll({ type: 'SvgXml' }).map((e: NativeElement) => (e.props as Record<string, unknown>)['xml']), ['<svg>3</svg>', '<svg>3</svg>']);
  await torn.unmount();
  await screen.unmount();
});
