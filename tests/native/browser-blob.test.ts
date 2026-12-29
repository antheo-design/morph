import assert from 'node:assert/strict';
import { test } from 'node:test';
import { converted } from './converted.js';
import { needsKit, shown } from './shown.js';

/** `new Blob(parts)`: React Native's own throws for bytes. */

test('a Blob of bytes is made, cut and read as in a browser', needsKit, async () => {
  const calls: string[] = [];
  const app = await shown(`
export function App({ onAct }: { onAct: (what: string) => void }) {
  const make = async () => {
    const bytes = new Uint8Array([104, 105, 33, 63]);
    const whole = new Blob([bytes.subarray(0, 3), ' you', new Blob([new Uint8Array([33])]), bytes.buffer], { type: 'Text/Plain' });
    bytes[0] = 0;
    onAct([whole.size, whole.type, await whole.text(), await whole.slice(1, 5).text(), await whole.slice(-3).text(), (await whole.arrayBuffer()).byteLength].join('|'));
  };
  return <button onClick={make}>Make</button>;
}`, { props: { onAct: (what: string) => void calls.push(what) } });
  assert.deepEqual(app.said, []);
  await app.screen.press('Make');
  await app.screen.advance(50);
  assert.deepEqual(calls, ['12|text/plain|hi! you!hi!?|i! y|i!?|12']);
});

test('a Blob of texts stays React Native\'s own', async () => {
  const c = await converted(`
export const page = (html: string) => new Blob([html, '\\n'], { type: 'text/html' });
export const all = (parts: (string | Blob)[]) => new Blob(parts);
export const zip = (parts: Uint8Array<ArrayBuffer>[]) => new Blob([...parts, 'end'], { type: 'application/zip' });
export function A() { return <p>a</p>; }`);
  assert.match(c.code, /new Blob\(\[html/);
  assert.match(c.code, /new Blob\(parts\)/);
  assert.match(c.code, /blobFrom\(\[\.\.\.parts, 'end'\]/);
  assert.deepEqual(c.said('native-blob'), ['info 4']);
});
