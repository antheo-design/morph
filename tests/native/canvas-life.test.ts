import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';

/** A canvas while it is hidden and shown again, and the fingers on it. */

const hiding = (kind: string, draw: string): string => `
import { Suspense, use, useEffect, useRef, useState } from 'react';
const first = Promise.resolve('one');
function Detail({ from }: { from: Promise<string> }) {
  return <p>{use(from)}</p>;
}
function Dots() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current!.getContext('${kind}')!;
    let frame = 0;
    const loop = () => {
      ${draw}
      frame = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      console.log('stop');
      cancelAnimationFrame(frame);
    };
  }, []);
  return <canvas ref={ref} width={20} height={10} />;
}
export function Page() {
  const [from, setFrom] = useState(first);
  return (
    <div>
      <button onClick={() => setFrom(new Promise((done) => setTimeout(() => done('two'), 500)))}>Next</button>
      <Suspense fallback={<p>Loading</p>}>
        <Dots />
        <Detail from={from} />
      </Suspense>
    </div>
  );
}
`;

test('a canvas that Suspense has hidden goes on drawing once it is shown again', needsKit, async () => {
  for (const [kind, draw] of [['webgl', 'ctx.clear(ctx.COLOR_BUFFER_BIT);'], ['2d', 'ctx.clearRect(0, 0, 20, 10); ctx.fillRect(0, 0, 5, 5);']] as const) {
    const { files } = await toNative({ 'page.tsx': hiding(kind, draw) });
    // what the view of a 2D canvas is given has no name in the stand-in for Skia, so it is counted where it is set
    const set = '  set(picture: SkPicture): void {';
    const counted = files.map((file) => ({ ...file, contents: file.contents.replace(set, `${set}\n    console.log('shown');`) }));
    const screen = await render(counted, { entry: 'page.tsx', component: 'Page' });
    const shown = (): number => screen.calls.filter((c) => c.name === 'endFrameEXP').length + screen.log.filter((line) => line.text === 'shown').length;
    await screen.advance(100);
    assert.ok(shown() >= 4, `${kind}: ${shown()} frames before`);
    await screen.press('Next');
    await screen.advance(100);
    assert.match(screen.text(), /Loading/);
    await screen.advance(1000);
    assert.match(screen.text(), /two/);
    const back = shown();
    await screen.advance(100);
    assert.ok(shown() - back >= 4, `${kind}: ${shown() - back} frames once it is back`);
    assert.ok(!screen.log.some((line) => line.text === 'stop'), 'the effect ran on all the while');
    await screen.unmount();
    const last = shown();
    await screen.advance(100).catch(() => {});
    assert.equal(shown(), last, `${kind}: nothing is shown once it is gone`);
  }
});

const PAD = `
import { useEffect, useRef } from 'react';
export function Pad() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const start = (e: PointerEvent) => { ctx.beginPath(); ctx.moveTo(e.offsetX, e.offsetY); console.log('down ' + e.offsetX + ' ' + e.offsetY); };
    const move = (e: PointerEvent) => { ctx.lineTo(e.offsetX, e.offsetY); ctx.stroke(); console.log('move ' + e.clientX); };
    canvas.addEventListener('pointerdown', start);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('touchmove', (e) => console.log('finger ' + e.touches.length), { passive: true });
    canvas.addEventListener('click', () => console.log('click'));
    canvas.addEventListener('mouseleave', () => console.log('left'), { once: true });
    return () => canvas.removeEventListener('pointermove', move);
  }, []);
  return <canvas ref={ref} width={300} height={150} aria-label="Pad" onPointerDown={() => console.log('prop')} />;
}
`;

test('the listeners that code puts on a canvas hear the finger on it, before the props do', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'pad.tsx': PAD });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const screen = await render(files, { entry: 'pad.tsx', component: 'Pad' });
  const at = (x: number, y: number) => {
    const touch = { identifier: 0, locationX: x, locationY: y, pageX: x + 40, pageY: y + 40, timestamp: x, force: 0 };
    return { ...touch, touches: [touch], changedTouches: [touch] };
  };
  let heard = 0;
  const said = (): string[] => {
    const lines = screen.log.slice(heard).map((line) => line.text);
    heard = screen.log.length;
    return lines;
  };
  await screen.fire('Pad', 'onTouchStart', at(10, 5));
  assert.deepEqual(said(), ['down 10 5', 'prop']);
  await screen.fire('Pad', 'onTouchMove', at(30, 5));
  assert.deepEqual(said(), ['move 70', 'finger 1']);
  await screen.fire('Pad', 'onTouchEnd', at(30, 5));
  assert.deepEqual(said(), ['left'], 'a finger that has moved does not click');
  await screen.fire('Pad', 'onTouchStart', at(10, 5));
  await screen.fire('Pad', 'onTouchEnd', at(12, 5));
  assert.deepEqual(said(), ['down 10 5', 'prop', 'click']);
  await screen.unmount();
});

test('a listener on a canvas for what no finger does is said at its line, as on any element', needsKit, async () => {
  const { diagnostics } = await toNative({ 'pad.tsx': PAD.replace("'click', () => console.log('click')", "'dblclick', () => console.log('twice')").replace("'mouseleave'", "'wheel'") }, 'pad.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-node').map((d) => `${d.severity} ${d.line} ${/"(\w+)"/.exec(d.message)?.[1]}`).sort(), ['error 13 dblclick', 'info 14 wheel']);
});
