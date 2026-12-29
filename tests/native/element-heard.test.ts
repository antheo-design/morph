import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

/** Listeners that code puts on an element with addEventListener. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

const RAIL = `import { useEffect, useRef, useState } from 'react';
export default function Rail({ on = true, ...rest }: { on?: boolean; onScroll?: () => void }) {
  const rail = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    const box = rail.current;
    if (!box || !on) return;
    const hear = (event: Event) => setSeen((all) => [...all, event.type]);
    const once = () => setSeen((all) => [...all, 'once']);
    box.addEventListener('scroll', hear, { passive: true });
    box.addEventListener('scroll', once, { once: true });
    return () => box.removeEventListener('scroll', hear);
  }, [on]);
  return <div>
    <div ref={rail} data-testid="rail" className="flex w-40 overflow-x-auto" {...rest}><p>one</p><p>two</p></div>
    <p data-testid="seen">{seen.join(' ')}</p>
  </div>;
}`;

const scrolled = { nativeEvent: { contentOffset: { x: 12, y: 0 }, contentSize: { width: 300, height: 20 }, layoutMeasurement: { width: 160, height: 20 } } };

test('a listener on a box that scrolls hears it scroll, until it is taken off', needsKit, async () => {
  const told: string[] = [];
  const screen = await moving(RAIL, { props: { onScroll: () => told.push('own') } });
  assert.deepEqual(errors(screen), []);
  const words = (): unknown => screen.get({ testID: 'seen' }).text;
  await screen.fire({ testID: 'rail' }, 'onScroll', scrolled.nativeEvent);
  assert.equal(words(), 'scroll once');
  await screen.fire({ testID: 'rail' }, 'onScroll', scrolled.nativeEvent);
  assert.equal(words(), 'scroll once scroll');
  await screen.update({ on: false, onScroll: () => told.push('own') });
  await screen.fire({ testID: 'rail' }, 'onScroll', scrolled.nativeEvent);
  assert.equal(words(), 'scroll once scroll');
  // the handler that is handed in hears of it all the while
  assert.deepEqual(told, ['own', 'own', 'own']);
});

test('a finger on an element tells its listeners, and one that stops the event keeps it from React', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef, useState } from 'react';
  export default function Pad() {
    const pad = useRef<HTMLDivElement>(null);
    const [said, say] = useState('');
    useEffect(() => {
      const el = pad.current!;
      const down = (e: PointerEvent) => { say((s) => s + \`down \${e.clientX} \`); if (e.clientX > 50) e.stopPropagation(); };
      el.addEventListener('pointerdown', down);
      return () => el.removeEventListener('pointerdown', down);
    }, []);
    return <div><div ref={pad} data-testid="pad" onPointerDown={() => say((s) => s + 'react ')} /><p data-testid="said">{said}</p></div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const touch = async (x: number): Promise<void> => {
    const finger = { identifier: 1, pageX: x, pageY: 5, locationX: x, locationY: 5, timestamp: 1 };
    await screen.fire({ testID: 'pad' }, 'onTouchStart', { ...finger, touches: [finger], changedTouches: [finger], targetTouches: [finger] });
  };
  await touch(5);
  await touch(60);
  assert.equal(screen.get({ testID: 'said' }).text, 'down 5 react down 60 ');
});

test('a listener on an element that is not known for sure is still refused', async () => {
  const screen = await moving(`import { useEffect, useRef, type RefObject } from 'react';
  export function useWatch(box: RefObject<HTMLDivElement | null>) {
    useEffect(() => { const el = box.current; const f = () => {}; el?.addEventListener('scroll', f); return () => el?.removeEventListener('scroll', f); }, []);
  }
  export default function Box() { const box = useRef<HTMLDivElement>(null); useWatch(box); return <div ref={box} />; }`);
  assert.ok(errors(screen).length > 0);
});
