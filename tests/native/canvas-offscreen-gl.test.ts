import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';

/** WebGL on a canvas that is on no screen, which a phone makes in its own time. */

const PAINTER = `
import { useEffect, useRef } from 'react';
class Painter {
  private canvas = document.createElement('canvas');
  private gl: WebGLRenderingContext | null = null;
  private context() {
    this.gl ??= this.canvas.getContext('webgl');
    return this.gl;
  }
  paint(on: CanvasRenderingContext2D) {
    const gl = this.context();
    console.log(gl ? 'paints' : 'has no context');
    if (!gl) return;
    this.canvas.width = 40;
    this.canvas.height = 20;
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    on.drawImage(this.canvas, 0, 0);
    on.drawImage(this.canvas, 20, 0);
  }
  drop() {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    console.log('lost ' + this.gl?.isContextLost());
  }
}
export function Swatch({ shared = false, label = 'Swatch' }: { shared?: boolean; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!shared || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const painter = new Painter();
    painter.paint(ctx);
    return () => painter.drop();
  }, [shared]);
  return <canvas ref={ref} width={40} height={20} aria-label={label} />;
}
export function Shared() {
  return <Swatch shared />;
}
`;

test('an effect waits for the WebGL of a canvas on no screen, and another canvas draws what it holds', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'swatch.tsx': PAINTER });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(diagnostics.find((d) => d.code === 'native-canvas')?.message ?? '', /through memory/);
  const screen = await render(files, { entry: 'swatch.tsx', component: 'Shared' });
  await screen.advance(100);
  const said = (): string[] => screen.log.map((line) => line.text).filter((text) => /paints|context|lost/.test(text));
  assert.deepEqual(said(), ['paints'], 'it ran once, when it could');
  const calls = screen.calls.filter((c) => c.module === 'expo-gl').map((c) => c.name);
  assert.equal(calls.filter((name) => name === 'createContextAsync').length, 1);
  assert.equal(calls.filter((name) => name === 'readPixels').length, 1, 'a frame is read once, however often it is drawn');
  assert.ok(!calls.includes('endFrameEXP'), 'nothing of it is shown by itself');
  await screen.unmount();
  assert.deepEqual(said(), ['paints', 'lost true']);
  assert.equal(screen.calls.filter((c) => c.name === 'destroyContextAsync').length, 1, 'its memory is given back');
});

test('no context is made ahead for a canvas whose setting is off', needsKit, async () => {
  const { files } = await toNative({ 'swatch.tsx': PAINTER });
  const screen = await render(files, { entry: 'swatch.tsx', component: 'Swatch' });
  await screen.advance(100);
  assert.equal(screen.calls.filter((c) => c.name === 'createContextAsync').length, 0);
  await screen.unmount();
});

const LATE = `
import { useState } from 'react';
export function Late() {
  const [said, say] = useState('nothing');
  const ask = () => {
    const canvas = document.createElement('canvas');
    canvas.addEventListener('webglcontextrestored', () => say(canvas.getContext('webgl2') ? 'there' : 'none'));
    say(canvas.getContext('webgl2') ? 'at once' : 'not yet');
  };
  return <button onClick={ask}>{said}</button>;
}
`;

test('code that no effect runs gets no context the first time, is told so, and hears when there is one', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'late.tsx': LATE });
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-canvas').map((d) => d.severity), ['warning', 'warning']);
  const screen = await render(files, { entry: 'late.tsx', component: 'Late' });
  await screen.press('nothing');
  await screen.advance(100);
  assert.match(screen.text(), /there/);
  await screen.unmount();
});
