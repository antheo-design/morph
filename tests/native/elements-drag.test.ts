import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { converted } from './converted.js';
import { needsKit, shown } from './shown.js';

/** HTML's drag and drop between elements of an app. */

/** where each stands: the simulated phone has no layout of its own */
const PLACES: { readonly [id: string]: { x: number; y: number; width: number; height: number } } = {
  part: { x: 0, y: 0, width: 40, height: 40 },
  around: { x: 0, y: 40, width: 300, height: 100 },
  zone: { x: 0, y: 40, width: 300, height: 60 },
};
const layout = ({ props }: NativeElement) => PLACES[String(props['testID'])] ?? null;

const BOARD = `
import { useState, type DragEvent } from 'react';
export function App({ onAct }: { onAct: (what: string) => void }) {
  const [holds, setHolds] = useState(false);
  const zone = {
    onDragEnter: () => onAct('enter'),
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('x/part')) e.preventDefault(); },
    onDragLeave: () => onAct('leave'),
    onDrop: (e: DragEvent) => { onAct('drop ' + e.dataTransfer.getData('x/part')); setHolds(true); },
  };
  return (
    <div style={{ width: 300, height: 300 }}>
      <div
        data-testid="part"
        style={{ width: 40, height: 40 }}
        draggable
        onDragStart={(e) => { e.dataTransfer.setData('x/part', 'fan'); e.dataTransfer.effectAllowed = 'move'; onAct('start'); }}
        onDragEnd={(e) => onAct('end ' + e.dataTransfer.dropEffect)}
      />
      <div data-testid="around" style={{ height: 100 }} onDrop={() => onAct('around')}>
        <div data-testid="zone" style={{ height: 60 }} {...zone}>{holds ? 'full' : 'empty'}</div>
      </div>
    </div>
  );
}`;

test('an element is picked up, goes over another one and is let go there, with the events of a browser', needsKit, async () => {
  const calls: string[] = [];
  const app = await shown(BOARD, { props: { onAct: (what: string) => void calls.push(what) }, layout });
  assert.deepEqual(app.said, []);
  await app.screen.pan({ testID: 'part' }, { dx: 0, dy: 50 });
  assert.deepEqual(calls, ['start', 'enter', 'drop fan', 'around', 'end move']);
  assert.match(app.screen.text(), /full/);
});

test('what is let go beside every place is dropped nowhere', needsKit, async () => {
  const calls: string[] = [];
  const app = await shown(BOARD, { props: { onAct: (what: string) => void calls.push(what) }, layout });
  await app.screen.pan({ testID: 'part' }, { dx: 0, dy: 200 });
  // it goes over the zone, over the box around that, and out of both
  assert.deepEqual(calls, ['start', 'enter', 'leave', 'end none']);
  assert.match(app.screen.text(), /empty/);
});

test('what is dragged goes with the finger, and back when it is let go', needsKit, async () => {
  const seen: unknown[] = [];
  const app = await shown(`
export function App({ see }: { see: () => void }) {
  return <button draggable aria-label="Part" style={{ opacity: 0.5, transform: 'scale(2)' }} onDrag={see} onClick={() => {}}>Part</button>;
}`, { props: { see: () => void seen.push(true) }, layout });
  const style = (): string => JSON.stringify(app.screen.get('Part').style);
  const before = style();
  await app.screen.pan('Part', { dx: 10, dy: 30, steps: 2 });
  assert.equal(seen.length, 2);
  assert.equal(style(), before);
});

test('one whose drag is refused stays where it is, and one that may not be dragged now is not', needsKit, async () => {
  const calls: string[] = [];
  const app = await shown(`
export function App({ onAct }: { onAct: (what: string) => void }) {
  const has = (what: string) => what === 'b';
  return (
    <div>
      <div data-testid="a" draggable onDragStart={(e) => { onAct('a'); e.preventDefault(); }} onDrag={() => onAct('a goes')} onDragEnd={() => onAct('a ends')} />
      <div data-testid="b" draggable={!has('b')} onDragStart={() => onAct('b')} />
    </div>
  );
}`, { props: { onAct: (what: string) => void calls.push(what) }, layout });
  await app.screen.pan({ testID: 'a' }, { dx: 10, dy: 30 });
  await app.screen.pan({ testID: 'b' }, { dx: 10, dy: 30 }).catch(() => undefined);
  assert.deepEqual(calls, ['a']);
});

test('a place to drop on where nothing can be dragged waits for a file, which is told', async () => {
  const c = await converted(`
import type { DragEvent } from 'react';
export function A({ take }: { take: (files: number) => void }) { return <div onDragOver={(e) => e.preventDefault()} onDrop={(e: DragEvent) => take(e.dataTransfer.files.length)}>Files</div>; }`);
  assert.deepEqual(c.said('native-event'), ['warning 3']);
});

test('what is never dragged is written as it was', async () => {
  const c = await converted(`
export function A() { return <div draggable={false}><p draggable="false">a</p></div>; }`);
  assert.deepEqual([c.said('native-event'), c.said('native-drag')], [[], []]);
  c.is('A', '<View><Text>a</Text></View>');
});

test('all the props of an element say nothing of a drag, also when some have been taken out', async () => {
  const c = await converted(`
import type { ComponentProps } from 'react';
export function A({ className, ...props }: ComponentProps<'div'>) { return <div className={className} {...props} />; }
export function Pick({ className, id, ...props }: ComponentProps<'option'>) { return <option className={className} id={id} {...props} />; }`);
  assert.doesNotMatch(c.code, /Drags/);
  assert.deepEqual(c.said('type-error'), []);
});

test("Motion's own drag on a motion element is not a drag of HTML", async () => {
  const c = await converted(`
import { motion, type HTMLMotionProps } from 'framer-motion';
export function A({ onAct, className, ...props }: { onAct: (x: number) => void } & HTMLMotionProps<'div'>) {
  return <div><i draggable>a</i><motion.div drag onDragStart={(_, info) => onAct(info.offset.x)} className={className} {...props} /></div>;
}`);
  assert.equal(c.code.match(/<Drags/g)?.length, 1);
  assert.match(c.code, /onDragStart=\{\(_, info\)/);
});

test('the drag event of the page itself is the same type as that of React here', async () => {
  const c = await converted(`
export function A({ onAct }: { onAct: (id: string) => void }) {
  const take = (e: globalThis.DragEvent) => { e.preventDefault(); onAct(e.dataTransfer?.getData('text/plain') ?? ''); };
  return <div><p draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', 'a')}>a</p><div onDragOver={(e) => e.preventDefault()} onDrop={(e) => take(e as unknown as globalThis.DragEvent)}>Here</div></div>;
}`);
  assert.doesNotMatch(c.code, /globalThis\.DragEvent/);
  assert.match(c.code, /take = \(e: NativeDragEvent/);
});
