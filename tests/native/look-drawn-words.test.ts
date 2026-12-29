import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { needsKit, shown } from './shown.js';

/** The words and gradients of a drawing: what a browser takes from the page, or from a style, a drawing on a phone has to be told. */

const flat = (elements: readonly (NativeElement | string)[]): NativeElement[] => elements.flatMap((one) => (typeof one === 'string' ? [] : [one, ...flat(one.children)]));

test('words of a drawing are as large, as heavy and as placed as on the page', needsKit, async () => {
  const { said, screen } = await shown({
    'src.tsx': `import './app.css';
export function App() {
  return (
    <div className="small">
      <svg width="20" height="20" className="bold">
        <text>plain</text>
        <text className="large">styled</text>
        <text fontSize="9" textAnchor="middle" dominantBaseline="central">said</text>
        <text style={{ fontSize: 4, textAnchor: 'end' }}>inline</text>
      </svg>
    </div>
  );
}`,
    'app.css': '.small { font-size: 12px; } .bold { font-weight: 700; } .large { font-size: 18px; font-weight: 400; }',
  });
  assert.deepEqual(said, []);
  const of = (words: string): unknown[] => {
    const text = flat(screen.tree()).find((one) => /Text$/.test(one.type) && one.text === words);
    const font = { ...(text?.props['font'] as object | undefined), ...text?.props } as Record<string, unknown>;
    return ['fontSize', 'fontWeight', 'textAnchor', 'alignmentBaseline'].map((name) => (font[name] === undefined ? undefined : String(font[name])));
  };
  assert.deepEqual(of('plain').slice(0, 2), ['12', '700']);
  assert.equal(of('styled')[0], '18');
  assert.deepEqual(of('said'), ['9', '700', 'middle', 'central']);
  assert.deepEqual(of('inline').slice(0, 3), ['4', '700', 'end']);
  await screen.unmount();
});

test('a colour of a gradient is taken from a style, a class and the text around', async () => {
  const { said, code } = await shown({
    'src.tsx': `import './app.css';
export function App() {
  return (
    <svg width="20" height="20" className="tone">
      <defs><linearGradient id="g"><stop offset="0" stopColor="currentColor" /><stop offset="1" className="end" /></linearGradient></defs>
      <rect width="20" height="20" fill="url(#g)" />
    </svg>
  );
}`,
    'app.css': '.tone { color: #ff0000; } .end { stop-color: #00ff00; stop-opacity: 0.5; }',
  });
  assert.deepEqual(said, []);
  assert.match(code, /stopColor='#ff0000'/);
  assert.match(code, /stopColor='#00ff00'/);
  assert.match(code, /stopOpacity=\{0\.5\}/);
});
