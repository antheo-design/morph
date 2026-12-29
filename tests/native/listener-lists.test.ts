import assert from 'node:assert/strict';
import test from 'node:test';
import { toNative } from '../native-helpers.js';

/** Listeners put on for a list of events in one go, and those that a phone never comes to. */

const said = async (code: string): Promise<{ code: string; told: string[] }> => {
  const { files, diagnostics } = await toNative({ 'a.tsx': code }, 'a.tsx', { webViews: false });
  return { code: files.find((f) => f.path.endsWith('a.tsx'))?.contents ?? '', told: diagnostics.filter((d) => /^native-(?:listener|page-scroll|keys)$/.test(d.code)).map((d) => `${d.severity} ${d.message}`) };
};

test('each event of a written list goes to what tells it on a phone', async () => {
  const { code, told } = await said(`
import { useEffect } from 'react';
const EVENTS = ['resize', 'pointerdown', 'wheel'] as const;
export function Idle({ onActive }: { onActive: () => void }) {
  useEffect(() => {
    EVENTS.forEach((name) => window.addEventListener(name, onActive));
    return () => EVENTS.forEach((name) => window.removeEventListener(name, onActive));
  }, [onActive]);
  return <p>Idle</p>;
}`);
  assert.doesNotMatch(code, /forEach/);
  for (const event of ['resize', 'pointerdown', 'wheel']) assert.equal(code.split(`EventListener("${event}"`).length + code.split(`EventListener('${event}'`).length - 2, 2, event);
  assert.deepEqual(told, ['info The listener for "wheel" never runs: a phone does not send it.']);
});

test('a for loop over the events is written out too, and a list that changes is not', async () => {
  const loop = (list: string) => `
import { useEffect } from 'react';
export function Idle({ onActive, more }: { onActive: () => void; more: string }) {
  useEffect(() => {
    const events = ['resize', 'online'];
    ${list}
    for (const name of events) window.addEventListener(name, onActive);
    return () => { for (const name of events) window.removeEventListener(name, onActive); };
  }, [onActive]);
  return <p>Idle</p>;
}`;
  assert.deepEqual((await said(loop(''))).told, []);
  const { code, told } = await said(loop('events.push(more);'));
  assert.match(code, /for \(const name of events\)/);
  assert.ok(told.some((one) => one.startsWith('warning') && one.includes('only known when the app runs')));
});

test('a listener behind something a phone never has is no loss, and one that is reached another way is', async () => {
  const page = (rest: string) => `
import { useEffect, useRef } from 'react';
function whenStill(done: () => void) {
  const events = ['scroll', 'touchmove'];
  events.forEach((e) => window.addEventListener(e, done, { capture: true, passive: true }));
}
export function Dots() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const gl = canvas?.getContext('webgl2');
    if (!canvas || !gl) return;
    ${rest}
    return () => {
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) whenStill(() => lose.loseContext());
    };
  }, []);
  return <canvas ref={ref} />;
}`;
  assert.deepEqual((await said(page(''))).told.map((one) => one.split(' ')[0]), ['info']);
  assert.ok((await said(page('whenStill(() => {});'))).told.some((one) => one.startsWith('warning')));
});

test('a touch that is called off is said to be lost only where one is heard at all', async () => {
  const app = (more: string): string => `import { useEffect, useState } from 'react';
export function App() {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const move = (e: PointerEvent) => setAt(e.clientX);
    const leave = () => setAt(0);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointercancel', leave);
    ${more}
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointercancel', leave); };
  }, []);
  return <p>{at}</p>;
}`;
  const about = async (more: string): Promise<string[]> => (await toNative({ 'App.tsx': app(more) })).diagnostics.filter((d) => /pointercancel/.test(d.message)).map((d) => d.severity);
  assert.deepEqual(await about(''), ['info']);
  assert.deepEqual(await about("window.addEventListener('pointerdown', leave);"), ['warning']);
});
