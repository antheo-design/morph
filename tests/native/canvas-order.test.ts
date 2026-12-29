import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { recordingGL } from '../../src/native-check/render/stand-ins/gl.js';
import { tempProject } from '../helpers.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { needsPage, WebPage } from './web-page.js';

/**
 * A canvas of a phone has no WebGL context until its view is laid out, so effects that draw wait. What they do, and in
 * which order, stays what it is in a browser: each component here logs that, and both logs are the same.
 */
async function bothLogs(files: Record<string, string>, component: string, props: Record<string, unknown>[] = [{}]): Promise<{ web: string[]; phone: string[]; code: string; said: string[] }> {
  const [entry = ''] = Object.keys(files);
  const { files: out, diagnostics, text } = await toNative(files, entry);
  const dir = tempProject(files);
  try {
    const gl = recordingGL(() => {});
    const web: string[] = [];
    const page = await WebPage.open(dir.file(entry), component, props[0], (window) => {
      Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: (kind: string) => (kind === '2d' ? {} : gl) });
      window.console.log = (...said: unknown[]) => void web.push(said.join(' '));
    });
    await page.advance(100);
    const screen = await render(out, { entry, component, props: props[0] });
    await screen.advance(100);
    for (const next of props.slice(1)) await screen.update(next);
    const phone = screen.log.map((line) => line.text);
    await screen.unmount();
    await page.close();
    return { web, phone, code: text(entry), said: diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message) };
  } finally {
    dir.remove();
  }
}
const needs = { ...needsKit, ...needsPage };

test('an effect that sends a prop to what the first one set up sends the first value too', needs, async () => {
  const { web, phone, code, said } = await bothLogs({ 'glow.tsx': `
import { useEffect, useRef, useState } from 'react';
export function Glow({ hue = 0.5 }: { hue?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scene = useRef<{ gl: WebGLRenderingContext; buffer: WebGLBuffer | null } | null>(null);
  const [turns, setTurns] = useState(1);
  useEffect(() => {
    console.log('title ' + hue);
    // the effects below run again before the phone has a context for the first of them
    setTurns(2);
  }, [hue]);
  useEffect(() => {
    const gl = canvasRef.current!.getContext('webgl')!;
    scene.current = { gl, buffer: gl.createBuffer() };
    console.log('set up');
    return () => console.log('undone');
  }, []);
  useEffect(() => {
    const now = scene.current;
    if (!now) return console.log('nothing to colour');
    now.gl.clearColor(hue * turns, 0, 0, 1);
    console.log('colour ' + hue * turns);
  }, [hue, turns]);
  useEffect(() => {
    console.log('own');
  }, []);
  return <canvas ref={canvasRef} width={20} height={10} />;
}
` }, 'Glow');
  assert.deepEqual(said, []);
  assert.deepEqual(web, ['title 0.5', 'set up', 'colour 0.5', 'own', 'colour 1']);
  // the value it had before the canvas could be drawn on was never shown, and only the last one is sent
  assert.deepEqual(phone, ['title 0.5', 'own', 'set up', 'colour 1']);
  // what has nothing to do with the canvas is the author's own
  assert.equal(code.match(/useCanvasEffect\(/g)?.length, 2);
});

test('an effect set up again before its canvas can be drawn on keeps its place before the later ones', needs, async () => {
  const { web, phone } = await bothLogs({ 'glow.tsx': `
import { useEffect, useRef, useState } from 'react';
export function Glow() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scene = useRef<WebGLRenderingContext | null>(null);
  const [size, setSize] = useState(1);
  useEffect(() => setSize(2), []);
  useEffect(() => {
    scene.current = canvasRef.current!.getContext('webgl');
    console.log('set up ' + size);
    return () => { scene.current = null; };
  }, [size]);
  useEffect(() => {
    console.log(scene.current ? 'light' : 'dark');
  }, []);
  return <canvas ref={canvasRef} width={20} height={10} />;
}
` }, 'Glow');
  assert.deepEqual(web, ['set up 1', 'light', 'set up 2']);
  assert.deepEqual(phone, ['set up 2', 'light']);
});

test('two effects that both ask for the context run one after the other, once each', needs, async () => {
  const { web, phone } = await bothLogs({ 'panel.tsx': `
import { useEffect, useRef } from 'react';
export function Panel({ tint = 0.5 }: { tint?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buffer = useRef<{ id: WebGLBuffer | null } | null>(null);
  useEffect(() => {
    const gl = canvasRef.current!.getContext('webgl')!;
    console.log('set up');
    buffer.current = { id: gl.createBuffer() };
    return () => console.log('set up undone');
  }, []);
  useEffect(() => {
    const gl = canvasRef.current!.getContext('webgl')!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer.current!.id);
    console.log('paint ' + tint);
    return () => console.log('paint undone');
  }, [tint]);
  return <canvas ref={canvasRef} width={20} height={10} />;
}
` }, 'Panel', [{ tint: 0.5 }, { tint: 0.75 }]);
  assert.deepEqual(web, ['set up', 'paint 0.5']);
  assert.deepEqual(phone, ['set up', 'paint 0.5', 'paint undone', 'paint 0.75']);
});

test('a ref function that joins two refs is given its canvas at once', needs, async () => {
  const { web, phone, code } = await bothLogs({ 'sky.tsx': `
import { useEffect, useRef, type Ref } from 'react';
export function Sky({ ref }: { ref?: Ref<HTMLCanvasElement> }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    console.log(canvasRef.current ? 'watched' : 'nothing to watch');
  }, []);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return console.log('no canvas');
    canvas.getContext('webgl')!.clearColor(0, 0, 1, 1);
    console.log('drawn');
  }, []);
  return (
    <canvas
      ref={(node) => {
        canvasRef.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      }}
      width={20}
      height={10}
    />
  );
}
` }, 'Sky');
  assert.deepEqual(web, ['watched', 'drawn']);
  assert.deepEqual(phone, web);
  assert.doesNotMatch(code, /askingRef/);
});

test('a ref function that asks for the context itself is given a canvas that has one, before the effects that use it', needs, async () => {
  const { web, phone, code } = await bothLogs({ 'sky.tsx': `
import { useCallback, useEffect, useRef } from 'react';
export function Sky({ blue = 1 }: { blue?: number }) {
  const gl = useRef<WebGLRenderingContext | null>(null);
  const start = useCallback((node: HTMLCanvasElement | null) => {
    gl.current = node?.getContext('webgl') ?? null;
    console.log(gl.current ? 'started' : 'gone');
  }, []);
  useEffect(() => {
    gl.current?.clearColor(0, 0, blue, 1);
    console.log(gl.current ? 'blue ' + blue : 'no context');
  }, [blue]);
  return <canvas ref={start} width={20} height={10} />;
}
` }, 'Sky', [{ blue: 1 }, { blue: 0.5 }]);
  assert.deepEqual(web, ['started', 'blue 1']);
  // the same function is the same ref: it is not called again when the component renders again
  assert.deepEqual(phone, ['started', 'blue 1', 'blue 0.5']);
  assert.match(code, /ref=\{askingRef\(start\)\}/);
});

const HOOK = `
import { useEffect, useRef } from 'react';
export function useShader() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const program = useRef<WebGLRenderingContext | null>(null);
  useEffect(() => {
    program.current = canvasRef.current!.getContext('webgl');
    console.log('ready');
  }, []);
  return { canvasRef, program };
}
`;

test('an effect waits for what a hook of the author makes, and is said to be too early when nothing tells its canvas', needs, async () => {
  const card = (given: string): string => `
import { useEffect } from 'react';
import { useShader } from './use-shader';
export function Card() {
  const ${given};
  useEffect(() => {
    console.log(program.current ? 'uses it' : 'too early');
  }, []);
  return <canvas ref={canvasRef} width={20} height={10} />;
}
`;
  const { web, phone, code, said } = await bothLogs({ 'card.tsx': card('{ canvasRef, program } = useShader()'), 'use-shader.ts': HOOK }, 'Card');
  assert.deepEqual(web, ['ready', 'uses it']);
  assert.deepEqual(phone, web);
  assert.deepEqual(said, []);
  assert.match(code, /<WebGLCanvas ref=\{canvasRef\}/);
  const hidden = await toNative({ 'card.tsx': card('{ Picture, program } = useShader()').replace('<canvas ref={canvasRef} width={20} height={10} />', '<Picture />'), 'use-shader.tsx': HOOK.replace('return { canvasRef, program };', 'const Picture = () => <canvas ref={canvasRef} />;\n  return { Picture, program };') }, 'card.tsx', { webViews: false });
  assert.match(hidden.diagnostics.filter((d) => d.code === 'native-canvas').map((d) => `${d.severity} ${d.line} ${d.message}`).join('\n'), /^warning 6 This effect uses what a hook makes/);
});
