import assert from 'node:assert/strict';
import test from 'node:test';
import { needsKit } from '../native.js';
import { checked } from './library-app.js';

/** Code that asks whether the browser has something a phone never has: the answer is known, and what is behind it goes. */

test('what is behind a test for something no phone has is left out', needsKit, async () => {
  const { diagnostics, files } = await checked({
    'pack.ts': `export async function deflate(text: string): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
let worker: Worker | null | undefined;
export function ensure(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === 'undefined') return (worker = null);
  worker = new Worker('/w.js');
  return worker;
}`,
    'App.tsx': `import { useState } from 'react';
import { deflate, ensure } from './pack';
export function App() {
  const [size, setSize] = useState<number | null>(null);
  const pack = async () => {
    ensure()?.postMessage('start');
    setSize((await deflate('hello'))?.length ?? 5);
  };
  return <button onClick={() => void pack()}>{size === null ? 'Pack' : \`\${size} bytes\`}</button>;
}`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.file} ${d.message}`), []);
  assert.doesNotMatch(files.map((f) => f.contents).join('\n'), /CompressionStream|Worker\b/);
});

test('without a test for it, the component runs in a web view', async () => {
  const { diagnostics } = await checked({ 'App.tsx': `export function App() {
  const start = () => new Worker('/w.js').postMessage('start');
  return <button onClick={start}>Start</button>;
}` });
  assert.ok(diagnostics.some((d) => d.code === 'web-view' && /Worker/.test(d.message)));
});

test('a direction that is any text is asked for by its two words', needsKit, async () => {
  const { diagnostics, files } = await checked({ 'App.tsx': `export function App({ dir }: { dir: string }) {
  return <main dir={dir}><p>Hello</p></main>;
}` });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.match(files.map((f) => f.contents).join('\n'), /dir === 'rtl'/);
});
