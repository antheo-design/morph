import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

/** Asks an element for the named properties after a press and shows what it says. */
const asking = (jsx: string, names: string[], before = ''): string => `
import { useRef, useState } from 'react';
export function App({ wide = false }: { wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState('');
  const ask = () => {
    const el = box.current;
    if (!el) return;
    ${before}
    const look = getComputedStyle(el);
    setSaid([${names.map((n) => `look.${n}`).join(', ')}].join(' | '));
  };
  return <main>${jsx}<button onClick={ask}>ask</button><output>{said}</output></main>;
}`;

async function said(source: string): Promise<string> {
  const c = await moving(source);
  await c.press({ role: 'button' });
  const text = c.text();
  await c.unmount();
  return text.split('ask')[1]!.trim();
}

test('a look of the element itself, as the texts a browser has', needsKit, async () => {
  const jsx = `<div ref={box} style={{ backgroundColor: '#ff000080', padding: 8, paddingLeft: 12, borderRadius: 6, borderStyle: 'solid', borderWidth: 2, borderColor: 'teal', opacity: 0.4, zIndex: 3, display: 'flex', columnGap: 10, position: 'absolute', overflow: 'hidden' }}>a</div>`;
  const names = ['backgroundColor', 'paddingLeft', 'paddingTop', 'paddingInlineStart', 'borderTopLeftRadius', 'borderTopWidth', 'borderTopColor', 'opacity', 'zIndex', 'columnGap', 'position', 'overflowX', 'visibility'];
  assert.equal(await said(asking(jsx, names)), 'rgba(255, 0, 0, 0.5) | 12px | 8px | 12px | 6px | 2px | rgb(0, 128, 128) | 0.4 | 3 | 10px | absolute | hidden | visible');
});

test('the look of its text is what the text in it says, and what nobody says is what a page starts with', needsKit, async () => {
  const names = ['color', 'fontSize', 'fontWeight', 'textAlign'];
  assert.equal(await said(asking(`<div ref={box} style={{ color: 'rgb(1, 2, 3)', fontSize: 20, fontWeight: 700, textAlign: 'center' }}><p>words</p></div>`, names)), 'rgb(1, 2, 3) | 20px | 700 | center');
  assert.equal(await said(asking(`<div ref={box} />`, ['backgroundColor', 'color', 'fontSize', 'lineHeight', 'overflowY'])), 'rgba(0, 0, 0, 0) | rgb(0, 0, 0) | 16px | normal | visible');
});

test('what code has written counts, and a hidden element is told as one', needsKit, async () => {
  const jsx = `<div ref={box} style={{ width: 40 }}>a</div><i onClick={() => { const el = box.current!; el.style.opacity = '0.25'; }}>fade</i><b onClick={() => { box.current!.style.visibility = 'hidden'; }}>hide</b>`;
  const c = await moving(asking(jsx, ['opacity', 'visibility', 'paddingLeft'], 'el.style.paddingLeft = `${2 + 2}px`;'));
  const ask = async (): Promise<string> => {
    await c.press({ role: 'button' });
    return c.text().split('ask')[1]!.trim();
  };
  assert.equal(await ask(), '1 | visible | 4px');
  await c.press({ text: 'fade' });
  assert.equal(await ask(), '0.25 | visible | 4px');
  await c.press({ text: 'hide' });
  assert.match(await ask(), /\| hidden \| 4px$/);
  await c.unmount();
});

test('the nearest ancestor with a colour is found on the way up', needsKit, async () => {
  const source = `
import { useRef, useState } from 'react';
function behind(element: HTMLElement | null): string {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    const colour = getComputedStyle(node).backgroundColor;
    if (colour !== 'rgba(0, 0, 0, 0)') return colour;
  }
  return 'none';
}
export function App() {
  const box = useRef<HTMLSpanElement>(null);
  const [said, setSaid] = useState('');
  return <section style={{ background: '#102030' }}><div><span ref={box}>x</span></div><button onClick={() => setSaid(behind(box.current))}>ask</button><p>{said}</p></section>;
}`;
  assert.equal(await said(source), 'rgb(16, 32, 48)');
});

test('it is said, once for all that is read', needsKit, async () => {
  const c = await moving(asking(`<div ref={box}>a</div>`, ['color', 'opacity']));
  assert.deepEqual(c.diagnostics.filter((d) => d.code === 'native-computed').map((d) => `${d.severity} ${d.line}`), ['info 10']);
  await c.unmount();
});
