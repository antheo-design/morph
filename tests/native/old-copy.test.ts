import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** Copying as it was done before `navigator.clipboard`, by the output: what stands on the clipboard after a press. */
const app = (copy: string): string => `
import { useState } from 'react';
export function App({ code = 'INV-7' }: { code?: string }) {
  const [said, say] = useState('idle');
  ${copy}
  return <div><button onClick={() => void copy()}>Copy</button><p>{said}</p></div>;
}`;

async function pressed(copy: string): Promise<{ code: string; severities: string[]; said: string; copied: unknown[]; faults: unknown[] }> {
  const { files, diagnostics, text } = await toNative({ 'App.tsx': app(copy) });
  const screen = await render(files, { entry: 'App.tsx', component: 'App' });
  await screen.press('Copy');
  await screen.advance(50);
  return {
    code: text('App.tsx'),
    severities: diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code} ${d.message}`),
    said: screen.text().replace('Copy', '').trim(),
    copied: screen.calls.filter((c) => c.name === 'setStringAsync').map((c) => c.args[0]),
    faults: checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info'),
  };
}

test('a copy that falls back to a hidden field copies once, and says so', needsKit, async () => {
  const at = await pressed(`const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(code);
      ok = true;
    } catch {
      const t = document.createElement('textarea');
      t.value = code;
      t.setAttribute('readonly', '');
      t.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.append(t);
      t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove();
    }
    say(ok ? 'copied' : 'failed');
  };`);
  assert.deepEqual([at.severities, at.said, at.copied, at.faults], [[], 'copied', ['INV-7'], []]);
  assert.doesNotMatch(at.code, /createElement|execCommand|textarea/);
});

test('a copy that only knows the old way copies the same text at the same moment', needsKit, async () => {
  const at = await pressed(`const copy = () => {
    const field = document.createElement('input') as HTMLInputElement;
    let text = code;
    const next = () => (text += '!');
    field.value = next();
    field.readOnly = true;
    Object.assign(field.style, { position: 'fixed', opacity: '0' });
    document.body.appendChild(field);
    field.focus();
    field.setSelectionRange(0, 999);
    // the text was taken before this
    next();
    try {
      if (document.execCommand('copy')) say('copied ' + text);
      else say('failed');
    } finally {
      document.body.removeChild(field);
    }
  };`);
  assert.deepEqual([at.severities, at.said, at.copied, at.faults], [[], 'copied INV-7!!', ['INV-7!'], []]);
});

test('a field that is there for more than the copy is left as it is, and said', needsKit, async () => {
  const { diagnostics, text } = await toNative({ 'App.tsx': app(`const copy = () => {
    const field = document.createElement('textarea');
    field.value = code;
    document.body.append(field);
    field.select();
    document.execCommand('copy');
    say(String(field.scrollHeight));
  };`) }, 'App.tsx', { webViews: false });
  assert.match(text('App.tsx'), /field\.scrollHeight/);
  assert.ok(diagnostics.some((d) => d.severity === 'error' && /document\.body\.append\(\)/.test(d.message)), 'it is not passed over in silence');
});
