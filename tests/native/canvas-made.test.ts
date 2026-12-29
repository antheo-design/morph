import assert from 'node:assert/strict';
import test from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement, type Screen } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';

/** A canvas that code makes and puts into an element of the page: an engine that is given a box to draw in. */

const ENGINE = `
export class Waves {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  constructor(private readonly host: HTMLElement, onTap: () => void) {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position: absolute; inset: 0 4px; border-radius: 8px';
    canvas.style.width = '50%';
    host.appendChild(canvas);
    this.canvas = canvas;
    this.canvas.addEventListener('pointerdown', onTap);
    this.ctx = canvas.getContext('2d');
    const { width, height } = this.host.getBoundingClientRect();
    this.canvas.width = Math.round(width * 2);
    this.canvas.height = Math.round(height * 2);
    this.draw();
  }
  draw() {
    this.ctx?.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }
  fade() {
    this.canvas.style.opacity = '0.5';
  }
  destroy() {
    this.canvas.remove();
  }
}
`;
const PAGE = `
import { useEffect, useRef, useState } from 'react';
import { Waves } from './engine';

export function Sea({ isOn = true }: { isOn?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const waves = useRef<Waves | null>(null);
  const [taps, setTaps] = useState(0);
  useEffect(() => {
    if (!isOn || !host.current) return;
    const engine = new Waves(host.current, () => setTaps((n) => n + 1));
    waves.current = engine;
    return () => engine.destroy();
  }, [isOn]);
  return (
    <section>
      <div ref={host} data-testid="host" style={{ position: 'relative', width: 200, height: 100 }} />
      <button data-testid="fade" onClick={() => waves.current?.fade()}>{taps} taps</button>
    </section>
  );
}
`;

/** The boxes of the canvases that stand in an element. */
const boxes = (screen: Screen, testID: string): NativeElement[] =>
  (screen.get({ testID }).children as NativeElement[]).filter(({ children }) => children?.some((one) => typeof one !== 'string' && one.type === 'SkiaPictureView'));

test('a canvas that an engine puts into the box it is given is drawn there, for as long as it is in it', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'sea.tsx': PAGE, 'engine.ts': ENGINE }, 'sea.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual((await checkNative(files, { types: true })).findings, []);
  const screen = await render(files, { entry: 'sea.tsx', component: 'Sea', layout: ({ props }) => (props['testID'] === 'host' ? { x: 0, y: 0, width: 200, height: 100 } : { x: 4, y: 0, width: 96, height: 100 }) });
  await screen.advance(50);
  const pictures = screen.findAll({ type: 'SkiaPictureView' });
  assert.equal(pictures.length, 1);
  assert.deepEqual(pictures[0]?.props.picture, { Picture: 'native' });
  const box = (): NativeElement => boxes(screen, 'host')[0] as NativeElement;
  const { position, left, right, top, bottom, width, borderRadius, opacity } = box().style;
  assert.deepEqual({ position, left, right, top, bottom, width, borderRadius, opacity }, { position: 'absolute', left: 4, right: 4, top: 0, bottom: 0, width: '50%', borderRadius: 8, opacity: undefined });
  await screen.press({ testID: 'fade' });
  assert.equal(box().style['opacity'], 0.5);
  const down = { identifier: 1, pageX: 10, pageY: 10, locationX: 10, locationY: 10 };
  await screen.fire(box(), 'onTouchStart', { touches: [down], changedTouches: [down], ...down });
  await screen.advance(20);
  assert.match(screen.text(), /1 taps/);
  await screen.update({ isOn: false });
  assert.equal(screen.findAll({ type: 'SkiaPictureView' }).length, 0);
  assert.deepEqual(screen.log.map((line) => line.text), []);
  await screen.unmount();
});

test('a canvas is as large as its drawing where no style says a size, and one before the others stands there', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'two.tsx': `
import { useEffect, useRef } from 'react';
function add(host: HTMLElement, side: number, first: boolean) {
  let canvas: HTMLCanvasElement | null = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side / 2;
  if (first) host.prepend(canvas);
  else host.append(canvas);
  canvas.getContext('2d')?.fillRect(0, 0, 4, 4);
  return () => {
    if (canvas) host.removeChild(canvas);
    canvas = null;
  };
}
export function Two() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const ends = [add(box, 40, false), add(box, 60, true)];
    return () => ends.forEach((end) => end());
  }, []);
  return <div ref={host} data-testid="host"><i data-testid="mark" /></div>;
}
` }, 'two.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const screen = await render(files, { entry: 'two.tsx', component: 'Two' });
  await screen.advance(50);
  const sizes = boxes(screen, 'host').map(({ style: { width, height } }) => [width, height]);
  assert.deepEqual(sizes, [[60, 30], [40, 20]]);
  await screen.unmount();
});

test('a canvas for WebGL, one with a class and one put on the page itself are left and reported', needsKit, async () => {
  const made = (more: string, into = 'box'): string => `
import { useEffect, useRef } from 'react';
export function Box() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const canvas = document.createElement('canvas');
    ${more}
    ${into}.appendChild(canvas);
  }, []);
  return <div ref={host} />;
}
`;
  const errors = async (code: string): Promise<string[]> => (await toNative({ 'box.tsx': code }, 'box.tsx', { webViews: false })).diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
  assert.match((await errors(made("canvas.getContext('webgl2');"))).join(), /appendChild does nothing/);
  assert.match((await errors(made("canvas.className = 'absolute'; canvas.getContext('2d');"))).join(), /className/);
  assert.match((await errors(made("canvas.style.mixBlendMode = 'multiply'; canvas.getContext('2d');"))).join(), /mixBlendMode/);
  assert.notEqual((await errors(made("canvas.getContext('2d');", 'document.body'))).length, 0);
});
