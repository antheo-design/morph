import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** Attributes that code sets through a ref, as `inert` had to be before React 19. */
const drawer = (ref: string): string => `
import { useState } from 'react';
export function App() {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(0);
  return <div>
    <button onClick={() => setOpen(!open)}>Toggle</button>
    <div data-testid="drawer" ref={${ref}}><button onClick={() => setSent(sent + 1)}>Send</button></div>
    <p>sent {sent}</p>
  </div>;
}`;

for (const [way, ref] of [
  ['set in an if', '(el) => { if (el) el.inert = !open; }'],
  ['set after &&', '(el) => el && (el.inert = !open)'],
  ['toggled', "(el) => { el?.toggleAttribute('inert', !open); }"],
] as const) {
  test(`inert ${way}, through a ref, keeps a finger out until it is off`, needsKit, async () => {
    const { files, diagnostics, text } = await toNative({ 'App.tsx': drawer(ref) });
    assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
    assert.doesNotMatch(text('App.tsx'), /\binert\b|toggleAttribute/);
    const screen = await render(files, { entry: 'App.tsx', component: 'App' });
    assert.equal(await screen.press('Send'), false, 'no finger reaches it');
    await screen.press('Toggle');
    await screen.press('Send');
    assert.match(screen.text(), /sent 1/);
    await screen.press('Toggle');
    assert.equal(await screen.press('Send'), false, 'no finger reaches it');
  });
}

test('a ref that does more than set attributes is not read as attributes', needsKit, async () => {
  const { text } = await toNative({ 'App.tsx': drawer('(el) => { if (el) { el.inert = !open; console.log(el.offsetHeight); } }') });
  assert.match(text('App.tsx'), /Runs in a web view: Setting the attribute inert/);
});
