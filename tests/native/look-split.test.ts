import assert from 'node:assert/strict';
import test from 'node:test';
import { looked } from './looked.js';

/** Lengths that are a share and points together, styles that a function gives back, and the direction of a box. */

const lost = ({ diagnostics }: Awaited<ReturnType<typeof looked>>): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);

test('a place that is a share and points is both, in the two properties a phone has for it', async () => {
  const menu = await looked('export function Menu() { return <div className="relative"><p className="absolute left-0 top-[calc(100%+0.5rem)]">a</p></div>; }\n');
  assert.deepEqual([menu.style('text')['top'], menu.style('text')['marginTop'], menu.style('text')['left']], ['100%', 8, 0]);
  assert.deepEqual(lost(menu), []);
});

test('a width of a share and points out of the flow is told by its two sides', async () => {
  const far = await looked("export function Bar() { return <div style={{ position: 'relative' }}><i style={{ position: 'absolute', left: 4, width: 'calc(50% - 10px)', height: 'calc(100% + 1rem)', top: -8 }} /></div>; }\n");
  // 4 and half of it less 10: it ends 6 before the middle
  const { left, right, marginRight, width, top, bottom, marginBottom, height } = far.style('emphasis');
  assert.deepEqual({ left, right, marginRight, width }, { left: 4, right: '50%', marginRight: 6, width: undefined });
  assert.deepEqual({ top, bottom, marginBottom, height }, { top: -8, bottom: '0%', marginBottom: -8, height: undefined });
  assert.deepEqual(lost(far), []);
});

test('the same of numbers that are only known when the app runs, and it moves with its transition', async () => {
  const tabs = await looked(`
export function Tabs({ at, count }: { at: number; count: number }) {
  return <div style={{ position: 'relative' }}><span style={{ position: 'absolute', top: 0, bottom: 0, left: \`calc(2px + (100% - 4px) * \${at / count})\`, width: \`calc((100% - 4px) * \${1 / count})\`, transition: 'left 420ms ease-out, width 420ms ease-out' }} /></div>;
}
`);
  assert.deepEqual(lost(tabs), []);
  const style = tabs.code.replace(/\s+/g, ' ');
  assert.match(style, /left: `\$\{100 \* \(at \/ count\)\}%`/);
  assert.match(style, /marginLeft: 2 - 4 \* \(at \/ count\)/);
  assert.match(style, /right: `\$\{100 - \(100 \* \(at \/ count\) \+ 100 \* \(1 \/ count\)\)\}%`/);
  assert.match(style, /transitionProperty: \[[^\]]*'marginLeft'[^\]]*\]/);
  assert.match(style, /transitionProperty: \[[^\]]*'right'[^\]]*\]/);
});

test('a place of a share and points that is handed to a component is both there too', async () => {
  const pins = await looked(`import type { CSSProperties, ReactNode } from 'react';
export function Pins({ at, size }: { at: number; size: number }) {
  return <div style={{ position: 'relative' }}><Pin style={{ left: \`calc(\${(at * 100).toFixed(3)}% - \${size / 2}px)\` }}>a</Pin></div>;
}
function Pin({ children, style }: { children: ReactNode; style: CSSProperties }) { return <div style={{ position: 'absolute', ...style }}>{children}</div>; }
`);
  assert.deepEqual(lost(pins), []);
  assert.match(pins.code.replace(/\s+/g, ' '), /left: `\$\{\(at \* 100\)\.toFixed\(3\)\}%`, marginLeft: -\(size \/ 2\)/);
});

test('a share alone is one, wherever the box stands', async () => {
  const strip = await looked('export function Strip({ n }: { n: number }) { return <div style={{ width: `calc(100% * ${n} / ${n + 1})` }} />; }\n');
  assert.match(strip.code, /width: `\$\{100 \* n \/ \(n \+ 1\)\}%`/);
  assert.deepEqual(lost(strip), []);
});

test('a style that a function gives back is read where it is used, also from another file', async () => {
  const mask = "import type { CSSProperties } from 'react';\nexport function fade(percent: number): CSSProperties {\n  if (!percent) return {};\n  const m = `linear-gradient(to right, transparent 0%, #000 ${percent}%)`;\n  return { maskImage: m, WebkitMaskImage: m };\n}\nexport const FADED: CSSProperties = { maskImage: 'linear-gradient(to top, transparent, #000)' };\n";
  const card = await looked("import { fade, FADED } from './mask';\nexport function Card() { return <div><div style={{ width: 80, height: 20, ...fade(20) }} /><div style={{ width: 80, height: 20, ...fade(0) }} /><div style={{ width: 80, height: 20, ...FADED }} /></div>; }\n", { 'mask.ts': mask });
  assert.deepEqual(lost(card), []);
  assert.match(card.code, /transparent, #000000 20%/);
  assert.equal(card.code.split('<Faded').length - 1, 2);
});

test('a style function that does more than give a style back stays a call', async () => {
  const card = await looked("import type { CSSProperties } from 'react';\nlet made = 0;\nfunction next(): CSSProperties { made += 1; return { opacity: made / 10 }; }\nexport function Card() { return <div style={{ width: 80, ...next() }} />; }\n");
  assert.match(card.code, /next\(\)/);
});

test('dir is the direction of the box and of what is in it', async () => {
  const rows = await looked('export function Rows({ dir }: { dir?: \'ltr\' | \'rtl\' }) { return <section><div dir="rtl" className="flex"><p>a</p></div><p dir={dir}>b</p></section>; }\n');
  assert.equal(rows.style('row')['direction'], 'rtl');
  assert.match(rows.code, /direction/);
  assert.deepEqual(lost(rows), []);
});
