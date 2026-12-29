import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';

/** What the writer makes of canvases: which component, which effects wait, and what it says cannot be drawn. */

const said = (diagnostics: readonly { code: string; severity: string; line?: number }[]): string[] => diagnostics.filter((d) => d.code === 'native-canvas').map((d) => `${d.severity} ${d.line}`);

const HOOK = {
  'glow.tsx': `import { useRef } from 'react';
import { useShader } from './use-shader';
export function Glow({ hue = 0.2 }: { hue?: number }) {
  const first = useRef<HTMLCanvasElement>(null);
  useShader(first, hue);
  return <div><canvas ref={first} width={64} height={64} /><p>{hue}</p></div>;
}
`,
  'use-shader.ts': `import * as React from 'react';
import { start } from './start';
export function useShader(target: React.RefObject<HTMLCanvasElement | null>, hue: number) {
  React.useEffect(() => { document.title = String(hue); }, [hue]);
  React.useLayoutEffect(() => {
    if (!target.current) return;
    return start(target.current, hue);
  }, [target, hue]);
}
`,
  'start.ts': `export function start(canvas: HTMLCanvasElement, hue: number): () => void {
  const gl = canvas.getContext('webgl');
  if (!gl) throw new Error('no WebGL');
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => console.log('again'));
  gl.clearColor(hue, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  return () => gl.clearColor(0, 0, 0, 0);
}
`,
};

test('an effect waits for its canvas, also when the context is asked for in another file', needsKit, async () => {
  const { text, files, diagnostics } = await toNative(HOOK, 'glow.tsx');
  assert.deepEqual(said(diagnostics), []);
  assert.match(text('use-shader.ts'), /useCanvasLayoutEffect\(\s*\[target\],/);
  assert.match(text('use-shader.ts'), /target: React\.RefObject<CanvasElement \| null>/);
  assert.match(text('glow.tsx'), /<WebGLCanvas ref=\{first\}/);
  assert.match(text('start.ts'), /canvas: CanvasElement/);

  const screen = await render(files, { entry: 'glow.tsx', component: 'Glow', props: { hue: 0.5 } });
  // what the author set is set again after each frame is shown, so the same colour counts once
  const cleared = (): unknown[] => [...new Set(screen.calls.filter((c) => c.module === 'expo-gl' && c.name === 'clearColor' && c.args[0] !== 0).map((c) => c.args[0]))];
  await screen.advance(50);
  assert.deepEqual(cleared(), [0.5]);
  // the clean-up runs and then the effect with the new value, with no wait this time
  await screen.update({ hue: 0.75 });
  assert.deepEqual(cleared(), [0.5, 0.75]);
  await screen.unmount();
});

const SHARED = `import { useEffect, useRef } from 'react';
let one: HTMLCanvasElement | null = null;
const board = () => (one ??= document.createElement('canvas'));
export function Tile({ shared = false }: { shared?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!shared || !canvas) return;
    const off = document.createElement('canvas');
    const gl = off.getContext('webgl2');
    gl?.clear(gl.COLOR_BUFFER_BIT);
    board().width = 20;
  }, [shared]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (shared || !canvas) return;
    const gl = canvas.getContext('webgl2');
    gl?.clear(gl.COLOR_BUFFER_BIT);
  }, [shared]);
  return <canvas ref={canvasRef} className="h-full w-full" />;
}
`;

test('an effect that draws with WebGL off the screen waits for it, and only when it comes there', needsKit, async () => {
  const { diagnostics, text } = await toNative({ 'tile.tsx': SHARED });
  assert.deepEqual(said(diagnostics), ['info 10']);
  assert.match(text('tile.tsx'), /const off = new OffscreenCanvas\(\)/);
  assert.match(text('tile.tsx'), /\[shared && offScreenGL\(1\)\]/);
  // the one waits for that alone, the other, which comes after it, for the canvas on the screen as well
  assert.equal(text('tile.tsx').match(/useCanvasEffect\(/g)?.length, 2);
  assert.match(text('tile.tsx'), /useCanvasEffect\(\s*\[canvasRef, shared && offScreenGL\(1\)\]/);

  const always = await toNative({ 'tile.tsx': SHARED.replace('if (!shared || !canvas) return;', 'if (!canvas) return;') }, 'tile.tsx', { webViews: false });
  assert.deepEqual(said(always.diagnostics), ['info 10']);
  assert.match(always.text('tile.tsx'), /\[offScreenGL\(1\)\]/);
});

test('a canvas nobody draws on is an empty box, and one that asks for WebGPU is an error', needsKit, async () => {
  const empty = await toNative({ 'box.tsx': 'export function Box() { return <canvas width={40} height={20} />; }' });
  assert.deepEqual(said(empty.diagnostics), []);
  const gpu = await toNative({ 'box.tsx': `import { useEffect, useRef } from 'react';
export function Box() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    ref.current?.getContext('webgpu');
  }, []);
  return <canvas ref={ref} />;
}` }, 'box.tsx', { webViews: false });
  assert.deepEqual(said(gpu.diagnostics), ['error 5']);
});
