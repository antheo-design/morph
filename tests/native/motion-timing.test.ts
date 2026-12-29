import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving, near, type Moving } from './moving.js';
import { toNative } from '../native-helpers.js';

const REACT = "import { useRef, useState } from 'react';\n";
const said = (screen: { diagnostics: Moving['diagnostics'] }): string[] => screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.line ?? 0} ${d.message}`);

/** The height of a cubic Bézier curve at `x`, by bisection. */
function eased(x: number, x1: number, y1: number, x2: number, y2: number): number {
  const at = (t: number, a: number, b: number): number => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 60; i++) {
    const t = (low + high) / 2;
    if (at(t, x1, x2) < x) low = t;
    else high = t;
  }
  return at(low, y1, y2);
}

test('a timing that depends on the state is the one of the state it goes to', needsKit, async () => {
  const screen = await moving(`export default function Pop({ open }: { open: boolean }) {
    return <div data-testid="a" className={\`\${open ? 'duration-500 opacity-100' : 'duration-100 opacity-0'} transition-opacity ease-linear\`} />;
  }`, { props: { open: false } });
  assert.deepEqual(said(screen), []);
  await screen.update({ open: true });
  await screen.advance(100);
  near(screen.at('a', 'opacity'), 0.2, 0.04, 'a fifth of the 500 ms it opens in');
  await screen.advance(500);
  await screen.update({ open: false });
  await screen.advance(50);
  near(screen.at('a', 'opacity'), 0.5, 0.1, 'half of the 100 ms it closes in');
  await screen.advance(60);
  assert.equal(screen.at('a', 'opacity'), 0);
});

test('a drag written by hand follows the finger at once, and goes back by its transition', needsKit, async () => {
  const screen = await moving(`${REACT}export default function Sheet() {
    const [y, setY] = useState(0);
    const [drag, setDrag] = useState(false);
    const start = useRef(0);
    return <div data-testid="a" onPointerDown={(e) => { start.current = e.clientY; setDrag(true); }} onPointerMove={(e) => { if (drag) setY(Math.max(0, e.clientY - start.current)); }} onPointerUp={() => { setDrag(false); setY(0); }}
      style={{ transform: \`translateY(\${y}px)\`, transition: drag ? 'none' : 'transform 300ms linear' }}><p>Sheet</p></div>;
  }`);
  assert.deepEqual(said(screen), []);
  const finger = (y: number): Record<string, unknown> => ({ pageX: 50, pageY: y, locationX: 50, locationY: y, touches: [{ pageX: 50, pageY: y }], changedTouches: [{ pageX: 50, pageY: y }] });
  await screen.fire({ testID: 'a' }, 'onTouchStart', finger(0));
  await screen.fire({ testID: 'a' }, 'onTouchMove', finger(100));
  assert.equal(screen.at('a', 'translateY'), 100);
  await screen.fire({ testID: 'a' }, 'onTouchEnd', finger(100));
  await screen.advance(150);
  near(screen.at('a', 'translateY'), 50, 6, 'half way back');
  await screen.advance(200);
  assert.equal(screen.at('a', 'translateY') ?? 0, 0);
});

test('two questions about one timing keep every answer', needsKit, async () => {
  const source = `export default function Pop({ open, slow }: { open: boolean; slow: boolean }) {
    return <div data-testid="a" className={\`transition-opacity ease-linear \${open ? (slow ? 'duration-1000' : 'duration-500') : 'duration-200'} \${open ? 'opacity-100' : 'opacity-0'}\`} />;
  }`;
  for (const [slow, open, wanted] of [[true, true, 0.1], [false, true, 0.2], [true, false, 0.5], [false, false, 0.5]] as const) {
    const screen = await moving(source, { props: { open: !open, slow } });
    await screen.update({ open, slow });
    await screen.advance(100);
    near(screen.at('a', 'opacity'), wanted, 0.03, `100 ms after open is ${open}, slow is ${slow}`);
  }
});

test('a duration worked out when it runs turns the spinner by it', needsKit, async () => {
  const screen = await moving(`export default function Spin({ speed }: { speed: number }) { return <div data-testid="a" className="h-8 w-8 animate-spin border-2" style={{ animationDuration: \`\${speed}s\` }} />; }`, { props: { speed: 2 } });
  assert.deepEqual(said(screen), []);
  await screen.advance(500);
  near(parseFloat(String(screen.at('a', 'rotate'))), 90, 4, 'a quarter of 2 s');
});

test('delays worked out for each item of a list come one after another', needsKit, async () => {
  const props = { items: ['a', 'b', 'c'], show: false };
  const screen = await moving(`export default function List({ items, show }: { items: string[]; show: boolean }) {
    return <ul>{items.map((item, i) => <li key={item} data-testid={item} className={\`transition-opacity ease-linear duration-500 \${show ? 'opacity-100' : 'opacity-0'}\`} style={{ transitionDelay: \`\${i * 100}ms\` }}>{item}</li>)}</ul>;
  }`, { props });
  assert.deepEqual(said(screen), []);
  await screen.update({ ...props, show: true });
  await screen.advance(250);
  near(screen.at('a', 'opacity'), 0.5, 0.04, 'the first');
  near(screen.at('b', 'opacity'), 0.3, 0.04, 'the second');
  near(screen.at('c', 'opacity'), 0.1, 0.04, 'the third');
});

test('dots that bounce one after another go the way of Tailwind\'s keyframes', needsKit, async () => {
  const screen = await moving(`export default function Dots() {
    return <div className="flex">{[0, 1, 2].map((i) => <span key={i} data-testid={\`dot\${i}\`} className="h-2 w-2 animate-bounce bg-black" style={{ animationDelay: \`\${i * 100}ms\` }} />)}</div>;
  }`);
  assert.deepEqual(said(screen), []);
  // from -25% at the start to nothing at the half, by cubic-bezier(0.8, 0, 1, 1)
  const at = (ms: number): number => -25 * (1 - eased(ms / 500, 0.8, 0, 1, 1));
  await screen.advance(304);
  for (const i of [0, 1, 2]) {
    const y = String(screen.at(`dot${i}`, 'translateY'));
    assert.match(y, /%$/);
    near(parseFloat(y), at(304 - i * 100), 0.6, `the dot that began ${i * 100} ms later`);
  }
  assert.ok(at(300) - at(100) > 5, 'the dots stand apart by more than what is let through');
});

test('a time in text that is only known as it runs is read then', needsKit, async () => {
  const source = `export default function Pop({ open, time }: { open: boolean; time: string }) {
    return <div data-testid="a" style={{ opacity: open ? 1 : 0, transitionProperty: 'opacity', transitionTimingFunction: 'linear', transitionDuration: time }} />;
  }`;
  for (const [time, wanted] of [['0.4s', 0.25], ['200ms', 0.5]] as const) {
    const screen = await moving(source, { props: { open: false, time } });
    assert.deepEqual(said(screen), []);
    await screen.update({ open: true, time });
    await screen.advance(100);
    near(screen.at('a', 'opacity'), wanted, 0.05, `100 ms of ${time}`);
  }
});

test('a transition nobody can read is said where it stands', async () => {
  const { diagnostics } = await toNative({ 'src.tsx': `export default function Pop({ open, how }: { open: boolean; how: string }) {
  return <div className={open ? 'opacity-100' : 'opacity-0'}
    style={{ transition: how }} />;
}` });
  const [loss] = diagnostics.filter((d) => d.severity !== 'info');
  assert.match(loss?.message ?? '', /transition/);
  assert.equal(loss?.line, 2);
});

const TOAST = (more: string): string => `${REACT}export default function Toast({ open, gone }: { open: boolean; gone: (of?: string) => void }) {
  const [mounted, setMounted] = useState(true);
  if (!mounted) return null;
  return <div data-testid="a" className={\`transition-opacity duration-300 \${open ? 'opacity-100' : 'opacity-0'}\`} ${more}><p>Saved</p></div>;
}`;

test('what waits for the end of a transition happens at its end', needsKit, async () => {
  const told: unknown[] = [];
  const props = { open: true, gone: (of?: string) => void told.push(of ?? 'gone') };
  const screen = await moving(TOAST('onTransitionEnd={() => { if (!open) { setMounted(false); gone(); } }}'), { props });
  assert.deepEqual(said(screen), []);
  await screen.update({ ...props, open: false });
  await screen.advance(200);
  assert.ok(screen.find('Saved'), 'it is still there while it fades');
  await screen.advance(150);
  assert.equal(screen.find('Saved'), null);
  assert.deepEqual(told, ['gone']);
});

test('its event says the property as CSS does, and that the element moved itself', needsKit, async () => {
  const told: unknown[] = [];
  const props = { open: true, gone: (of?: string) => void told.push(of) };
  const screen = await moving(TOAST("onTransitionEnd={(e) => { if (e.target === e.currentTarget) gone(`${e.type} ${e.propertyName} ${e.elapsedTime}`); }}").replace("'opacity-100'", "'opacity-100 bg-red-500'").replace("'opacity-0'", "'opacity-0 bg-blue-500'").replace('transition-opacity', 'transition-all'), { props });
  assert.deepEqual(said(screen), []);
  await screen.update({ ...props, open: false });
  await screen.advance(400);
  assert.deepEqual(told.sort(), ['transitionend background-color 0.3', 'transitionend opacity 0.3']);
});

test('an event of a transition knows the element its handler stands on, and not which one inside it came from', async () => {
  const { diagnostics } = await toNative({ 'src.tsx': TOAST("onTransitionEnd={(e) => { measure(e.target as Element); }}") + '\ndeclare function measure(of: Element): void;' }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error').map((d) => [d.code, d.line]), [['native-event', 5]]);
  const own = await toNative({ 'src.tsx': TOAST("onTransitionEnd={(e) => { measure(e.currentTarget); }}") + '\ndeclare function measure(of: Element): void;' }, 'src.tsx', { webViews: false });
  assert.deepEqual(own.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
  assert.match(own.text('src.tsx'), /measure\(endedRef\.current!?\)/);
});

test('the end of keyframes, of a row that opens and of an icon that turns are told too', needsKit, async () => {
  const told: string[] = [];
  const props = { open: false, tell: (what: string) => void told.push(what) };
  const screen = await moving(`import { ChevronDown } from 'lucide-react';
import './rise.css';
export default function Section({ open, tell }: { open: boolean; tell: (what: string) => void }) {
  return <div>
    <ChevronDown className={\`transition-transform duration-200 \${open ? 'rotate-180' : ''}\`} onTransitionEnd={(e) => tell('icon ' + e.propertyName)} />
    <div className={\`grid transition-all duration-300 \${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}\`} onTransitionEnd={(e) => tell('row ' + e.propertyName)}><div className="overflow-hidden"><p>More</p></div></div>
    {open && <div style={{ animation: 'rise 400ms linear' }} onAnimationEnd={(e) => tell('box ' + e.animationName)} />}
  </div>;
}`, { props, layout: () => ({ x: 0, y: 0, width: 100, height: 40 }) }, { 'rise.css': '@keyframes rise { from { opacity: 0 } to { opacity: 1 } }' });
  assert.deepEqual(said(screen), []);
  await screen.update({ ...props, open: true });
  await screen.advance(1000);
  assert.deepEqual(told, ['icon transform', 'row grid-template-rows', 'box rise']);
});

test('an end that nothing here sends is an error, for what waits for it never happens', async () => {
  const { diagnostics } = await toNative({ 'src.tsx': `export default function A({ done }: { done: () => void }) {
  return <div
    onTransitionEnd={done} onTransitionStart={done}><p>x</p></div>;
}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.map((d) => [d.severity, d.code, d.line]), [['error', 'native-event', 3], ['warning', 'native-event', 3]]);
  assert.match(diagnostics[0]?.message ?? '', /onTransitionEnd on <div> does not run: this element has no CSS transition/);
});

test('an element whose tag is a value moves as any other', needsKit, async () => {
  const screen = await moving(`import type { ElementType } from 'react';
export default function Fade({ as: Tag = 'div', on }: { as?: ElementType; on: boolean }) { return <Tag data-testid="a" className={'transition-opacity ease-linear duration-300 ' + (on ? 'opacity-100' : 'opacity-0')}>Hi</Tag>; }`, { props: { on: false } });
  assert.deepEqual(said(screen), []);
  await screen.update({ on: true });
  await screen.advance(150);
  near(screen.at('a', 'opacity'), 0.5, 0.06, 'half way');
});
