import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/* What React Native draws of `filter` on Android only: on iOS a view of SwiftUI around a box whose size is known draws it. */

const converted = (source: string) => toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });

async function shown(source: string, props: Record<string, unknown> = {}, platform: 'ios' | 'android' = 'ios') {
  const { files, text, diagnostics } = await converted(source);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', props, phone: { platform } });
  const hosts = () => screen.findAll({}).filter((e: NativeElement) => (e.props as Record<string, unknown>)['modifiers']);
  const modifiers = () => hosts().map((e) => (e.props as { modifiers: Record<string, unknown>[] }).modifiers);
  const looks = () => screen.findAll({}).map((e: NativeElement) => e.style as Record<string, any>);
  return { code: text('src.tsx'), screen, hosts, modifiers, looks };
}

test('a box of a known size: SwiftUI blurs it on iOS, in its place, and Android draws the style', needsKit, async () => {
  const CARD = `export function A({ on }: { on: boolean }) { return <div className="absolute left-2 top-4 h-10 w-20 bg-white" style={{ filter: on ? 'blur(4px) saturate(1.5)' : 'none' }}><p>One</p></div>; }`;
  const { code, screen, modifiers, looks } = await shown(CARD, { on: true });
  assert.match(code, /<Filtered\s+filtered=\{View\}/);
  assert.deepEqual(modifiers(), [[{ $type: 'blur', radius: 4 }, { $type: 'saturation', amount: 1.5 }]]);
  const placed = looks().filter((s) => s['left'] === 8);
  assert.deepEqual(placed.map((s) => [s['top'], s['width'], s['height'], s['backgroundColor']]), [[16, 80, 40, undefined]], 'one box says where it stands');
  assert.deepEqual(looks().filter((s) => s['backgroundColor']).map((s) => [s['flex'], s['filter']]), [[1, 'none']], 'and what is in it fills it, with nothing drawn twice');
  await screen.update({ on: false });
  assert.deepEqual(modifiers(), [[{ $type: 'blur', radius: 0 }, { $type: 'saturation', amount: 1 }]], 'the same views stay');
  await screen.unmount();
  const android = await shown(CARD, { on: true }, 'android');
  assert.equal(android.hosts().length, 0);
  assert.ok(android.looks().some((s) => s['left'] === 8 && s['filter'] === 'blur(4px) saturate(1.5)'));
  await android.screen.unmount();
});

test('a shadow along a shape, in its colour', needsKit, async () => {
  const { screen, modifiers } = await shown(`export function A() { return <div className="size-10" style={{ filter: 'drop-shadow(1px 2px 3px rgba(255, 0, 0, 0.5)) brightness(0.5)' }}><p>One</p></div>; }`);
  const [[shadow, ...more] = []] = modifiers();
  assert.deepEqual([shadow?.['$type'], shadow?.['x'], shadow?.['y'], shadow?.['radius'], more.length], ['shadow', 1, 2, 3, 0]);
  assert.ok(screen.findAll({}).some((e) => (e.style as Record<string, unknown>)['filter'] === 'brightness(0.5)'), 'what a style draws stays one');
  await screen.unmount();
});

test('a filter that shows only when it runs, on a picture that is as large as its frame', needsKit, async () => {
  const { screen, modifiers } = await shown(`export function A({ look }: { look: string }) { return <div className="size-20"><img src="https://a.test/a.png" alt="" className="h-full w-full" style={{ filter: look }} /></div>; }`, { look: 'grayscale(80%) sepia(1)' });
  assert.deepEqual(modifiers(), [[{ $type: 'grayscale', amount: 0.8 }]]);
  await screen.unmount();
});

test('a box that moves: what is filtered is inside what moves', needsKit, async () => {
  const { code, screen, looks, modifiers } = await shown(`export function A({ on }: { on: boolean }) { return <div className="size-10 bg-white blur-sm" style={{ transition: 'transform 1s', transform: on ? 'translateX(10px)' : 'none' }}><p>One</p></div>; }`, { on: true });
  assert.match(code, /<MovingFiltered/);
  assert.equal(modifiers().length, 1);
  assert.ok(looks().some((s) => s['transform'] && s['width'] === 40 && !s['backgroundColor']));
  await screen.unmount();
});

test('a faded box that is grey as well: the mask lies around the filter', needsKit, async () => {
  const { code, screen, modifiers } = await shown(`export function A() { return <div className="size-10 grayscale" style={{ maskImage: 'linear-gradient(#000, transparent)' }}><p>One</p></div>; }`);
  assert.match(code, /<Faded[^]*<Filtered\s+filtered=\{View\}/);
  assert.equal(modifiers().length, 1);
  await screen.unmount();
});

test('touches go through a box that lets them through', needsKit, async () => {
  const { screen, hosts } = await shown(`export function A() { return <div className="relative size-20"><div className="pointer-events-none absolute inset-0 blur-sm"><p>One</p></div></div>; }`);
  assert.equal((hosts()[0]?.props as Record<string, unknown>)['pointerEvents'], 'none');
  await screen.unmount();
});

const radius = (all: Record<string, unknown>[][]): unknown => all[0]?.find((one) => one['$type'] === 'blur')?.['radius'];

test('a box as large as what is in it tells SwiftUI so, and what is around it may make it longer', needsKit, async () => {
  const { code, screen, hosts } = await shown(`export function A() { return <div className="flex items-start"><div className="blur-sm bg-white p-1"><p>One</p></div></div>; }`);
  assert.match(code, /<Filtered\s+filtered=\{View\}\s+fits="both"/);
  const inside = screen.findAll({}).find((e) => (e.props as Record<string, unknown>)['expoInternalSizeFromChildren']);
  assert.deepEqual(['matchContentsHorizontal', 'matchContentsVertical'].map((name) => (inside?.props as Record<string, unknown>)[name]), [true, true]);
  assert.equal(hosts().length, 1);
  await screen.unmount();
  const wide = await shown(`export function A() { return <main className="w-80"><p className="blur-sm">as wide as its line, and as high as it has lines</p></main>; }`);
  assert.match(wide.code, /<Filtered\s+filtered=\{Text\}\s+fits="height"/);
  await wide.screen.unmount();
});

test('a filter that changes along a transition is told to SwiftUI on its way', needsKit, async () => {
  const BOX = `export function A({ on }: { on: boolean }) { return <div className="size-10" style={{ transition: 'filter 1s linear', filter: on ? 'blur(8px)' : 'none' }}><p>One</p></div>; }`;
  const { screen, modifiers } = await shown(BOX, { on: false });
  assert.equal(radius(modifiers()) ?? 0, 0);
  await screen.update({ on: true });
  await screen.advance(500);
  const half = radius(modifiers()) as number;
  assert.ok(half > 3 && half < 5, `halfway it is ${half}`);
  await screen.advance(600);
  assert.equal(radius(modifiers()), 8);
  await screen.unmount();
  const android = await shown(BOX, { on: true }, 'android');
  assert.equal(android.hosts().length, 0);
  await android.screen.unmount();
});

test('@keyframes that take the blur away, on words', needsKit, async () => {
  const { screen, modifiers, looks, code } = await shown(`const CSS = '@keyframes comes { from { filter: blur(10px); opacity: 0 } to { filter: blur(0); opacity: 1 } } .c { display: inline-block; animation: comes 1s linear both }';
export function A({ words }: { words: string }) { return <div><style>{CSS}</style><span className="c">{words}</span></div>; }`, { words: 'One' });
  assert.match(code, /<MovingFiltered\s+of=\{Animated\.Text\}/);
  assert.ok(Number(radius(modifiers())) > 9);
  await screen.advance(500);
  const half = radius(modifiers()) as number;
  assert.ok(half > 4 && half < 6, `halfway it is ${half}`);
  await screen.advance(600);
  assert.equal(radius(modifiers()), 0);
  assert.ok(!looks().some((s) => /blur/.test(JSON.stringify(s['filter'] ?? ''))), 'nothing is drawn twice');
  assert.equal(screen.get({ type: 'Text' }).text, 'One');
  await screen.unmount();
});

test('a button is still pressed through the filter that stands around it', needsKit, async () => {
  const { screen, modifiers } = await shown(`import { useState } from 'react';
export function A() { const [n, set] = useState(0); return <button style={{ transition: 'filter 100ms', filter: n ? 'grayscale(1)' : 'none' }} onClick={() => set(n + 1)}>{n} times</button>; }`);
  await screen.press({ role: 'button' });
  await screen.advance(200);
  assert.deepEqual(modifiers()[0]?.map((one) => one['amount']), [1]);
  assert.match(screen.get({ role: 'button' }).text, /1 times/);
  await screen.unmount();
});

test('a filter that a control has while a finger lies on it', needsKit, async () => {
  for (const more of ['', ' transition-[scale] active:scale-95']) {
    const { screen, modifiers } = await shown(`export function A() { return <button className="active:blur-[6px]${more}" onClick={() => {}}>Go</button>; }`);
    assert.equal(radius(modifiers()) ?? 0, 0);
    await screen.fire({ role: 'button' }, 'onPressIn');
    assert.equal(radius(modifiers()), 6);
    await screen.fire({ role: 'button' }, 'onPressOut');
    assert.equal(radius(modifiers()), 0);
    await screen.unmount();
  }
});

test('where it cannot stand around an element, it is said', needsKit, async () => {
  const said = async (body: string): Promise<string[]> => (await converted(`export function A({ on }: { on: boolean }) { return ${body}; }`)).diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message);
  assert.ok((await said('<p>some <b className="blur-sm">words</b> of a line</p>')).some((message) => /no filter on some of the words/.test(message)));
  assert.ok((await said('<p>some <b className="sepia">words</b> of a line</p>')).some((message) => /no filter on some of the words/.test(message)));
  assert.ok((await said(`<div className="size-10" style={{ filter: 'sepia(1) blur(2px)' }}><p>One</p></div>`)).some((message) => /sepia\(\)/.test(message)));
});

test('a filter that code writes, frame by frame', needsKit, async () => {
  const LOOP = `import { useEffect, useRef } from 'react';
export function A({ peak }: { peak: number }) {
  const cards = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    let at = 0;
    let frame = requestAnimationFrame(function turn() {
      at = Math.min(peak, at + 1);
      cards.current.forEach((card, i) => {
        if (!card) return;
        card.style.transform = \`translateX(\${at * (i + 1)}px)\`;
        card.style.filter = at ? \`blur(\${at * (i + 1)}px)\` : 'none';
      });
      frame = requestAnimationFrame(turn);
    });
    return () => cancelAnimationFrame(frame);
  }, [peak]);
  return <div className="relative h-40 w-80">{[0, 1].map((i) => <div key={i} ref={(node) => { cards.current[i] = node; }} className="absolute left-0 top-0 h-10 w-20 bg-white"><p>One</p></div>)}</div>;
}`;
  const { code, screen, modifiers, looks } = await shown(LOOP, { peak: 3 });
  assert.match(code, /<Filtered\s+filtered=\{View\}\s+tells/);
  await screen.advance(300);
  assert.deepEqual(modifiers().map((all) => radius([all])), [3, 6]);
  const moved = looks().filter((s) => JSON.stringify(s['transform'] ?? '').includes('translateX'));
  assert.deepEqual(moved.map((s) => [s['width'], s['backgroundColor']]), [[80, undefined], [80, undefined]], 'the box around the filter is what moves');
  await screen.unmount();
  const android = await shown(LOOP, { peak: 3 }, 'android');
  await android.screen.advance(300);
  assert.ok(android.looks().some((s) => s['filter'] === 'blur(6px)' && s['width'] === 80));
  await android.screen.unmount();
});

test('a written filter beside a colour is said: the box that code has is outside of what is painted', needsKit, async () => {
  const { diagnostics } = await converted(`import { useEffect, useRef } from 'react';
export function A({ tone }: { tone: string }) { const cards = useRef<(HTMLDivElement | null)[]>([]); useEffect(() => { let at = 0; const timer = setInterval(() => { at++; for (const el of cards.current) { if (!el) continue; el.style.backgroundColor = tone; el.style.filter = \`blur(\${at}px)\`; } }, 16); return () => clearInterval(timer); }, [tone]); return <div>{[0, 1].map((i) => <div key={i} ref={(node) => { cards.current[i] = node; }} className="size-10"><p>One</p></div>)}</div>; }`);
  assert.match(diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message).join(), /style\.filter shows otherwise on a phone: iOS does not draw blur\(\)/);
});

test('a filter that el.animate() plays', needsKit, async () => {
  const ROW = `import { useEffect, useRef } from 'react';
export function A() {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { row.current?.animate([{ opacity: 0, transform: 'translateY(-10px)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0px)' }], { duration: 1000 }); }, []);
  return <div className="w-80"><div ref={row} className="bg-white p-2"><p>One</p></div></div>;
}`;
  const { screen, modifiers } = await shown(ROW);
  await screen.advance(500);
  const half = radius(modifiers()) as number;
  assert.ok(half > 2 && half < 4, `halfway it is ${half}`);
  await screen.advance(700);
  assert.equal(radius(modifiers()) ?? 0, 0);
  await screen.unmount();
  const { diagnostics } = await converted(ROW.replaceAll('opacity: ', 'borderRadius: '));
  assert.match(diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message).join(), /filter in these keyframes .* iOS does not draw blur\(\)/);
});

test('the rows of a table that code asks for by their tag, and those of its head stay as they are', needsKit, async () => {
  const { screen, modifiers } = await shown(`import { useLayoutEffect, useRef } from 'react';
export function A({ view = ['a', 'b'] }: { view?: string[] }) {
  const body = useRef<HTMLTableSectionElement>(null);
  useLayoutEffect(() => {
    const tb = body.current;
    if (!tb) return;
    for (const tr of tb.querySelectorAll('tr')) tr.animate([{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'none' }], { duration: 400 });
  }, [view]);
  return <table><thead><tr><th>Name</th></tr></thead><tbody ref={body}>{view.map((v) => <tr key={v}><td>{v}</td></tr>)}</tbody></table>;
}`);
  await screen.advance(200);
  const seen = modifiers().map((all) => radius([all]) as number);
  assert.equal(seen.length, 2, 'the two rows of the body');
  assert.ok(seen.every((one) => one > 1 && one < 3), seen.join());
  await screen.advance(400);
  assert.deepEqual(modifiers().map((all) => radius([all]) ?? 0), [0, 0]);
  await screen.unmount();
});

test('invert() on iOS is a contrast below nothing, which turns every tone over its middle', needsKit, async () => {
  const { screen, modifiers } = await shown(`export function A({ on }: { on: boolean }) { return <div className="size-10 bg-white" style={{ filter: on ? 'invert(1) hue-rotate(180deg)' : 'invert(25%) hue-rotate(0deg)' }}><p>One</p></div>; }`, { on: true });
  assert.deepEqual(modifiers(), [[{ $type: 'contrast', amount: -1 }, { $type: 'hueRotation', angle: 180 }]]);
  await screen.update({ on: false });
  // half of the way to the middle: black is a quarter, white three quarters
  assert.deepEqual(modifiers(), [[{ $type: 'contrast', amount: 0.5 }, { $type: 'hueRotation', angle: 0 }]]);
  await screen.unmount();
  const icon = await shown('export function A() { return <img src="https://a.test/a.png" alt="" width={20} height={20} className="invert" />; }');
  assert.deepEqual(icon.modifiers(), [[{ $type: 'contrast', amount: -1 }]]);
  await icon.screen.unmount();
});
