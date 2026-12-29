import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moving } from './moving.js';

/** Drags written by hand, followed on the window: the element they begin on tells the listeners. */

test('a card dragged through pointer listeners on the window goes with the finger, and stays when it is let go', async () => {
  const screen = await moving(`import { useEffect, useRef, useState } from 'react';
  export default function Card() {
    const [pos, setPos] = useState({ x: 0, y: 0 });
    const start = useRef<{ x: number; y: number } | null>(null);
    useEffect(() => {
      const move = (e: PointerEvent) => {
        if (!start.current) return;
        setPos({ x: e.clientX - start.current.x, y: e.clientY - start.current.y });
      };
      const up = () => { start.current = null; };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    }, []);
    return <div data-testid="card" onPointerDown={(e) => { start.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }; }}
      className="h-20 w-20 bg-white" style={{ transform: \`translate(\${pos.x}px, \${pos.y}px)\` }}><span data-testid="word">Drag</span></div>;
  }`);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  await screen.pan({ testID: 'card' }, { dx: 40, dy: -25, steps: 4 });
  assert.deepEqual([screen.at('card', 'translateX'), screen.at('card', 'translateY')], [40, -25]);
  // a finger that comes down on what is in the card drags it too
  await screen.pan({ testID: 'word' }, { dx: 10, dy: 5, steps: 4 });
  assert.deepEqual([screen.at('card', 'translateX'), screen.at('card', 'translateY')], [50, -20]);
});

test('a handle whose mouse listeners come with the press and go with the release', async () => {
  const widths: unknown[] = [];
  const screen = await moving(`import { useState } from 'react';
  export default function Panel({ onResize }: { onResize?: (width: number) => void }) {
    const [width, setWidth] = useState(200);
    const startDrag = (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const from = width;
      const onMove = (ev: MouseEvent) => setWidth(Math.max(120, from + ev.clientX - startX));
      const onUp = (ev: MouseEvent) => {
        onResize?.(from + ev.clientX - startX);
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    };
    return <div data-testid="panel" style={{ width }}><div data-testid="handle" className="h-10 w-2 cursor-col-resize" onMouseDown={startDrag} /></div>;
  }`, { props: { onResize: (width: unknown) => void widths.push(width) } });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  await screen.pan({ testID: 'handle' }, { dx: 60, dy: 0, steps: 4 });
  assert.equal(screen.at('panel', 'width'), 260);
  await screen.pan({ testID: 'handle' }, { dx: -500, dy: 0, steps: 4 });
  assert.equal(screen.at('panel', 'width'), 120);
  // once for each release: the listeners of the first drag are gone
  assert.deepEqual(widths, [260, -240]);
});

test('listeners for a mouse and for touches hear a finger once, as in a browser on a phone', async () => {
  const screen = await moving(`import { useEffect, useRef, useState } from 'react';
  export default function Dial() {
    const [turned, setTurned] = useState(0);
    const last = useRef<number | null>(null);
    useEffect(() => {
      const xOf = (e: MouseEvent | TouchEvent) => ('touches' in e && e.touches[0] ? e.touches[0].clientX : (e as MouseEvent).clientX);
      const move = (e: MouseEvent | TouchEvent) => {
        if (last.current === null) return;
        const x = xOf(e);
        const by = x - last.current;
        last.current = x;
        setTurned((now) => now + by);
      };
      const end = () => { last.current = null; };
      window.addEventListener('mousemove', move);
      window.addEventListener('touchmove', move);
      window.addEventListener('mouseup', end);
      window.addEventListener('touchend', end);
      return () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('touchmove', move);
        window.removeEventListener('mouseup', end);
        window.removeEventListener('touchend', end);
      };
    }, []);
    return <div data-testid="dial" className="h-10 w-10" onMouseDown={(e) => { last.current = e.clientX; }} onTouchStart={(e) => { last.current = e.touches[0]?.clientX ?? 0; }}><p data-testid="turned">{Math.round(turned)}</p></div>;
  }`);
  await screen.pan({ testID: 'dial' }, { dx: 30, dy: 0, steps: 4 });
  assert.equal(screen.get({ testID: 'turned' }).text, '30');
});

test('an element that ends the drag itself hears of the release, and so does the window', async () => {
  const screen = await moving(`import { useEffect, useState } from 'react';
  export default function Pad() {
    const [said, setSaid] = useState<string[]>([]);
    useEffect(() => {
      const up = () => setSaid((s) => [...s, 'window']);
      const move = () => {};
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    }, []);
    return <div data-testid="pad" className="h-10 w-10" onPointerDown={() => setSaid([])} onPointerUp={() => setSaid((s) => [...s, 'element'])}><p data-testid="said">{said.join(' then ')}</p></div>;
  }`);
  await screen.pan({ testID: 'pad' }, { dx: 12, dy: 0, steps: 4 });
  assert.equal(screen.get({ testID: 'said' }).text, 'element then window');
});

test('two dragged elements, one in the other, tell the window once', async () => {
  const screen = await moving(`import { useEffect, useRef, useState } from 'react';
  export default function Nested() {
    const [moves, setMoves] = useState(0);
    const down = useRef(false);
    useEffect(() => {
      const move = () => { if (down.current) setMoves((n) => n + 1); };
      window.addEventListener('pointermove', move);
      return () => window.removeEventListener('pointermove', move);
    }, []);
    return <div className="h-20 w-20" onPointerDown={() => { down.current = true; }} onPointerUp={() => { down.current = false; }}><div data-testid="inner" className="h-10 w-10" onPointerDown={() => { down.current = true; }} /><p data-testid="moves">{moves}</p></div>;
  }`);
  await screen.pan({ testID: 'inner' }, { dx: 12, dy: 0, steps: 4 });
  assert.equal(screen.get({ testID: 'moves' }).text, '4');
});

test('an element that captures the pointer keeps it from a page that scrolls, on Android by its grant', async () => {
  const { code } = await moving(`import { useRef, useState } from 'react';
  export default function Slider() {
    const [x, setX] = useState(0);
    const down = useRef(false);
    return <div data-testid="track" className="h-6 w-60" onPointerDown={(e) => { down.current = true; e.currentTarget.setPointerCapture(e.pointerId); setX(e.clientX); }}
      onPointerMove={(e) => { if (down.current) setX(e.clientX); }} onPointerUp={() => { down.current = false; }}><p>{x}</p></div>;
  }`);
  assert.match(code, /onStartShouldSetResponder=\{\(\) => true\}\s+onResponderGrant=\{\(\) => true\}\s+onResponderTerminationRequest=\{\(\) => false\}/);
});

test('what follows the cursor and hears of no release is no drag: a press beside it leaves the page free to scroll', async () => {
  const { code, diagnostics } = await moving(`import { useEffect, useState } from 'react';
  export default function Glow() {
    const [x, setX] = useState(0);
    const [on, setOn] = useState(false);
    useEffect(() => {
      const move = (e: MouseEvent) => setX(e.clientX);
      window.addEventListener('mousemove', move);
      return () => window.removeEventListener('mousemove', move);
    }, []);
    return <div className="h-10 w-10" onMouseDown={() => setOn(!on)} style={{ left: x }} />;
  }`);
  assert.doesNotMatch(code, /windowDrag|ResponderTermination/);
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-listener').map((d) => d.severity), ['info']);
});
