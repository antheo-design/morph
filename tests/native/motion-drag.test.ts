import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { shown } from './shown.js';
import { toNative } from '../native-helpers.js';
import { moving, near } from './moving.js';

/** What the handlers of a drag were given, one line for each call. */
const SPY = `
import { useRef, useState } from 'react';
import { motion, useDragControls, type PanInfo } from 'motion/react';
const round = (p: { x: number; y: number }) => [Math.round(p.x), Math.round(p.y)].join();
`;

test('a drag along x moves x only, gives way past its limit, and comes back to it by a spring', needsKit, async () => {
  const screen = await moving(`${SPY}
export function Card() {
  return <motion.div data-testid="card" drag="x" dragConstraints={{ left: -40, right: 100 }} dragElastic={0.2} dragMomentum={false} whileDrag={{ opacity: 0.5 }} transition={{ duration: 0.05 }} className="size-20 border" />;
}`);
  const card = { testID: 'card' };
  const moves = screen.pan(card, { dx: 200, dy: 5, steps: 10, ms: 200 });
  await moves;
  // 100 is the limit; of the 100 points past it the card follows a fifth
  near(screen.at('card', 'translateX'), 120, 0.01);
  assert.equal(screen.at('card', 'translateY'), 0);
  await screen.advance(1500);
  assert.equal(screen.at('card', 'translateX'), 100);
  // whileDrag is over with the finger
  assert.equal(screen.at('card', 'opacity'), 1);
  // the root a drag needs is all there is to say
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['native-root']);
});

test('the handlers get the point, the way and the speed that Motion gives them', needsKit, async () => {
  const said: string[] = [];
  const screen = await moving(
    `${SPY}
export function Card({ say }: { say: (line: string) => void }) {
  const tell = (name: string) => (_: unknown, info: PanInfo) => say(name + ' ' + round(info.offset) + ' ' + round(info.delta) + ' ' + round(info.velocity));
  return <motion.div data-testid="card" drag dragMomentum={false} onDragStart={tell('start')} onDrag={tell('drag')} onDragEnd={tell('end')} onPanEnd={(_, info) => say('pan ' + round(info.offset))} className="size-20 border" />;
}`,
    { props: { say: (line: string) => said.push(line) } },
  );
  await screen.pan({ testID: 'card' }, { dx: 40, dy: 20, steps: 4, ms: 80 });
  // ten points right and five down every 20 ms: 500 and 250 points a second, known from the second move on
  assert.deepEqual(said, ['start 10,5 10,5 0,0', 'drag 10,5 10,5 0,0', 'drag 20,10 10,5 500,250', 'drag 30,15 10,5 500,250', 'drag 40,20 10,5 500,250', 'pan 40,20', 'end 40,20 0,0 500,250']);
  assert.deepEqual([screen.at('card', 'translateX'), screen.at('card', 'translateY')], [40, 20]);
});

test('something let go glides on by its speed: Motion\'s inertia rests at 0.8 of a second further', needsKit, async () => {
  let rests = 0;
  const screen = await moving(`${SPY}
export function Card({ rest }: { rest: () => void }) { return <motion.div data-testid="card" drag onDragTransitionEnd={rest} className="size-20 border" />; }`, { props: { rest: () => rests++ } });
  await screen.pan({ testID: 'card' }, { dx: 40, steps: 4, ms: 80 });
  near(screen.at('card', 'translateX'), 40, 0.01);
  await screen.advance(750);
  // after its time constant a glide has 1/e of the way left
  near(screen.at('card', 'translateX'), 40 + 400 * (1 - Math.exp(-1)), 400 * 0.03);
  assert.equal(rests, 0);
  await screen.advance(6000);
  near(screen.at('card', 'translateX'), 440, 0.01);
  assert.equal(rests, 1);
});

test('a finger that comes down on a gliding card stops it, and one that lifts without a drag sends it on into its limits', needsKit, async () => {
  const screen = await moving(`${SPY}
export function Card() { return <motion.div data-testid="card" drag="x" dragConstraints={{ left: 0, right: 20 }} dragMomentum={false} className="size-20 border" />; }`);
  await screen.pan({ testID: 'card' }, { dx: 120, steps: 4, ms: 400 });
  near(screen.at('card', 'translateX'), 55, 0.01);
  await screen.advance(60);
  const before = Number(screen.at('card', 'translateX'));
  assert.ok(before > 20 && before < 55, `it is on its way back: ${before}`);
  // up and down is not the way of this drag: the touch ends without one
  await screen.pan({ testID: 'card' }, { dy: 60, steps: 4, ms: 400 });
  await screen.advance(1500);
  assert.equal(screen.at('card', 'translateX'), 20);
});

test('a drag stays inside the view it is given', needsKit, async () => {
  const screen = await moving(
    `${SPY}
export function Board() {
  const area = useRef<HTMLDivElement>(null);
  return <div ref={area} data-testid="area" className="relative h-80 w-80 border"><motion.div data-testid="chip" drag dragConstraints={area} dragElastic={0} dragMomentum={false} className="size-10 bg-red-500" /></div>;
}`,
    { layout: ({ props }) => (props['testID'] === 'area' ? { x: 0, y: 0, width: 320, height: 300 } : props['testID'] === 'chip' ? { x: 20, y: 30, width: 40, height: 40 } : null) },
  );
  await screen.pan({ testID: 'chip' }, { dx: 900, dy: -900 });
  assert.deepEqual([screen.at('chip', 'translateX'), screen.at('chip', 'translateY')], [320 - 60, -30]);
});

test('dragSnapToOrigin brings it home, and a locked drag keeps the way it set out on', needsKit, async () => {
  const locked: string[] = [];
  const screen = await moving(
    `${SPY}
export function Card({ lock }: { lock: (axis: string) => void }) {
  return <motion.div data-testid="card" drag dragDirectionLock onDirectionLock={lock} dragSnapToOrigin className="size-20 border" />;
}`,
    { props: { lock: (axis: string) => locked.push(axis) } },
  );
  await screen.pan({ testID: 'card' }, { dx: 60, dy: 12, steps: 6, ms: 300 });
  assert.deepEqual(locked, ['x']);
  near(screen.at('card', 'translateX'), 60, 0.01);
  assert.equal(screen.at('card', 'translateY'), 0);
  await screen.advance(3000);
  assert.deepEqual([screen.at('card', 'translateX'), screen.at('card', 'translateY')], [0, 0]);
});

test('with dragControls only the handle drags', needsKit, async () => {
  const screen = await moving(`${SPY}
export function Sheet() {
  const controls = useDragControls();
  return <motion.div data-testid="sheet" drag="y" dragListener={false} dragControls={controls} dragMomentum={false} className="border"><button aria-label="Move" onPointerDown={(e) => controls.start(e)}>=</button><p data-testid="body">Text</p></motion.div>;
}`);
  await screen.pan({ testID: 'body' }, { dy: 80, steps: 8 });
  assert.equal(screen.at('sheet', 'translateY') ?? 0, 0);
  await screen.pan('Move', { dy: 80, steps: 8 });
  near(screen.at('sheet', 'translateY'), 80, 0.01);
});

test('what is pressed stays pressed while it is dragged, and its tap is called off', needsKit, async () => {
  const said: string[] = [];
  const screen = await moving(
    `${SPY}
export function Card({ say }: { say: (line: string) => void }) {
  return <motion.div data-testid="card" drag="x" dragMomentum={false} whileTap={{ scale: 0.9 }} transition={{ duration: 0 }} onTap={() => say('tap')} onTapCancel={() => say('cancel')} onDragStart={() => say('drag')} onDragEnd={() => say('end')} className="size-20 border" />;
}`,
    { props: { say: (line: string) => said.push(line) } },
  );
  await screen.pan({ testID: 'card' }, { dx: 60 });
  assert.deepEqual(said, ['drag', 'end', 'cancel']);
  await screen.advance(100);
  assert.equal(screen.at('card', 'scale'), 1);
});

test('a drag along x leaves a finger that goes down to the page', needsKit, async () => {
  const screen = await moving(`${SPY}
export function Row() { return <motion.li data-testid="row" drag="x" dragMomentum={false}>Row</motion.li>; }`);
  await screen.pan({ testID: 'row' }, { dy: 80, dx: 4 });
  assert.equal(screen.at('row', 'translateX') ?? 0, 0);
});

test('a handle outside the element it drags, and a shape that is dragged, are said where they stand', needsKit, async () => {
  const { diagnostics } = await toNative({ 'src.tsx': `import { motion, useDragControls } from 'motion/react';
export function Sheet() {
  const controls = useDragControls();
  const go = (e: React.PointerEvent) => controls.start(e);
  return <div>
    <button onPointerDown={go}>=</button>
    <motion.div drag dragListener={false} dragControls={controls}><button onPointerDown={go}>=</button></motion.div>
    <svg viewBox="0 0 10 10"><motion.circle drag cx="5" cy="5" r="2" /></svg>
  </div>;
}` });
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-drag').map((d) => [d.severity, d.line]), [['warning', 6], ['warning', 8]]);
});

test('what a drag needs at the root of the app is a warning where the drag is written', needsKit, async () => {
  const card = await shown(`import { motion } from 'motion/react';
export function App() { return <motion.div drag className="size-20 border" />; }`);
  assert.equal(card.said.length, 1, card.said.join('\n'));
  assert.match(card.said[0] ?? '', /^native-root: A drag needs <GestureHandlerRootView/);
  const still = await shown(`import { motion } from 'motion/react';
export function App() { return <motion.div drag={false} whileTap={{ scale: 0.9 }} className="size-20 border" />; }`);
  assert.deepEqual(still.said, []);
});
