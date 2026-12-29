import assert from 'node:assert/strict';
import { test } from 'node:test';
import { converted } from './converted.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving, near } from './moving.js';

const FRAME = 16 / 200;

test('controls, useAnimate with a ref on a plain element, and animate() on a motion value', needsKit, async () => {
  const screen = await moving(`
import { useState } from 'react';
import { animate, motion, useAnimate, useAnimationControls, useMotionValue, useMotionValueEvent, useTransform } from 'framer-motion';
export function Shake() {
  const controls = useAnimationControls();
  const [scope, run] = useAnimate();
  const [said, setSaid] = useState('idle');
  const x = useMotionValue(0);
  useMotionValueEvent(x, 'change', (v) => { if (v === 100) setSaid('there'); });
  const color = useTransform(x, [0, 100], ['#ff0000', '#0000ff']);
  return (
    <div>
      <button onClick={() => controls.start({ x: [0, 50, 0], transition: { duration: 0.2, ease: 'linear' } })}>Shake</button>
      <button onClick={async () => { await run(scope.current, { opacity: 0.5 }, { duration: 0.2, ease: 'linear' }); setSaid('faded'); }}>Fade</button>
      <button onClick={() => { animate(x, 100, { duration: 0.2, ease: 'linear' }); }}>Go</button>
      <motion.div data-testid="shaken" animate={controls} />
      <div data-testid="faded" ref={scope} className="p-2" />
      <motion.div data-testid="free" style={{ x, backgroundColor: color }} />
      <p>{said}</p>
    </div>
  );
}`);
  await screen.press('Shake', { hold: 0 });
  await screen.advance(16);
  assert.ok((screen.at('shaken', 'translateX') as number) > 0);
  await screen.advance(300);
  assert.equal(screen.at('shaken', 'translateX'), 0);
  await screen.press('Fade');
  assert.doesNotMatch(screen.text(), /faded/); // the await waits for the end
  await screen.advance(300);
  assert.equal(screen.at('faded', 'opacity'), 0.5);
  assert.match(screen.text(), /faded/);
  assert.equal(screen.at('free', 'backgroundColor'), 'rgba(255, 0, 0, 1)');
  await screen.press('Go');
  await screen.advance(300);
  assert.equal(screen.at('free', 'translateX'), 100);
  assert.equal(screen.at('free', 'backgroundColor'), 'rgba(0, 0, 255, 1)');
  assert.match(screen.text(), /there/);
});

test('set and get of a motion value agree at once in a handler, before the UI thread has heard of it', needsKit, async () => {
  const screen = await moving(`
import { useState } from 'react';
import { motion, useMotionValue } from 'framer-motion';
export function Steps() {
  const x = useMotionValue(0);
  const [seen, setSeen] = useState('none');
  return <div><button onClick={() => { x.set(x.get() + 10); x.set(x.get() + 10); setSeen(String(x.get())); }}>Step</button><motion.div data-testid="box" style={{ x }} /><p>{seen}</p></div>;
}`);
  await screen.press('Step');
  assert.match(screen.text(), /20/);
  await screen.advance(32);
  assert.equal(screen.at('box', 'translateX'), 20);
});

test('what comes into view moves in once, and useInView says so', needsKit, async () => {
  const source = `
import { useRef } from 'react';
import { motion, useInView } from 'framer-motion';
export function Seen() {
  const ref = useRef<HTMLDivElement>(null);
  const isIn = useInView(ref, { once: true });
  return <div><motion.div data-testid="seen" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true, amount: 0.5 }} transition={{ duration: 0.1 }} /><p ref={ref}>{isIn ? 'in' : 'out'}</p></div>;
}`;
  const at = async (y: number): Promise<[unknown, string]> => {
    const screen = await moving(source, { layout: () => ({ x: 0, y, width: 100, height: 100 }) });
    await screen.advance(500);
    return [screen.at('seen', 'opacity'), screen.text()];
  };
  assert.deepEqual(await at(0), [1, 'in']);
  // the window is 844 points high: this is under it
  assert.deepEqual(await at(2000), [0, 'out']);
});

test('useScroll follows the scroll view of its container', needsKit, async () => {
  const screen = await moving(`
import { useRef } from 'react';
import { motion, useScroll } from 'framer-motion';
export function Reader() {
  const box = useRef<HTMLDivElement>(null);
  const { scrollY } = useScroll({ container: box });
  return <div><motion.div data-testid="bar" className="h-1" style={{ y: scrollY }} /><div ref={box} data-testid="box" className="h-64 overflow-y-auto"><div className="h-[1000px]" /></div></div>;
}`);
  assert.equal(screen.at('bar', 'translateY'), 0);
  await screen.scroll({ testID: 'box' }, { y: 375 });
  await screen.advance(32);
  assert.equal(screen.at('bar', 'translateY'), 375);
  assert.deepEqual(screen.diagnostics, []);
});

test('what stands in presence leaves with its exit animation, and what waits comes after it', needsKit, async () => {
  const screen = await moving(`
import { AnimatePresence, motion } from 'framer-motion';
export function One({ name = 'a', mode }: { name?: string; mode?: 'sync' | 'wait' }) {
  return <AnimatePresence initial={false} mode={mode}><motion.div key={name} data-testid={name} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: 'linear' }} /></AnimatePresence>;
}`, { props: { mode: 'wait' } });
  const there = (name: string): boolean => screen.find({ testID: name }) !== null;
  assert.equal(screen.at('a', 'opacity'), 1); // initial={false}
  await screen.update({ name: 'b', mode: 'wait' });
  await screen.advance(100);
  near(screen.at('a', 'opacity'), 0.5, 2 * FRAME);
  assert.deepEqual([there('a'), there('b')], [true, false]);
  await screen.advance(150);
  assert.deepEqual([there('a'), there('b')], [false, true]);
  await screen.advance(300);
  assert.equal(screen.at('b', 'opacity'), 1);
  await screen.update({ name: 'c', mode: 'sync' });
  assert.deepEqual([there('b'), there('c')], [true, true]);
});

test('nothing moves on after its component is gone', needsKit, async () => {
  // the value outlives the component, so that the test can watch it
  const source = (body: string): string => `
import { useEffect } from 'react';
import { animate, motion, motionValue } from 'framer-motion';
const x = motionValue(0);
x.on('change', () => console.log('tick'));
export function Box() { ${body} }`;
  const ticksAfter = async (body: string): Promise<[number, number]> => {
    const screen = await moving(source(body));
    await screen.advance(200);
    const during = screen.log.length;
    await screen.unmount();
    const before = screen.log.length;
    await screen.advance(500);
    return [during, screen.log.length - before];
  };
  const [during, after] = await ticksAfter("return <motion.div style={{ x }} animate={{ x: 100 }} transition={{ duration: 0.1, repeat: Infinity, repeatType: 'reverse' }} />;");
  assert.ok(during > 5, `${during} ticks while it is there`);
  assert.equal(after, 0);
  // an animation nobody stops goes on, on the web too: this is what the test would see if the element forgot its own
  const [, left] = await ticksAfter("useEffect(() => { animate(x, 100, { duration: 0.1, repeat: Infinity }); }, []); return <motion.div style={{ x }} />;");
  assert.ok(left > 5, `${left} ticks after`);
});

test('a function runs on the UI thread only when all it uses can', async () => {
  const c = await converted(`
import { useRef } from 'react';
import { useMotionValue, useTransform } from 'framer-motion';
import { curve } from './curve';
const HALF = 0.5;
const half = (n: number) => n * HALF;
const money = (n: number) => new Intl.NumberFormat('en').format(n);
export function A({ max, format }: { max: number; format: (n: number) => string }) {
  const x = useMotionValue(0);
  const ref = useRef(0);
  const a = useTransform(x, (v) => half(v) / max);
  const b = useTransform(x, (v) => money(v));
  const c = useTransform(x, (v) => curve(v));
  const d = useTransform(x, (v) => format(v));
  const e = useTransform(() => x.get() + ref.current);
  const f = useTransform([x, a], ([p, q]: number[]) => Math.max(p ?? 0, q ?? 0));
  return null;
}`, { 'curve.ts': 'export const curve = (n: number) => n * n;' });
  const marked = [...c.code.matchAll(/const (\w+) = (?:useTransform\([^;{]*|\([^)]*\) )=> \{\s*'worklet';/g)].map((m) => m[1]);
  assert.deepEqual(marked, ['half', 'a', 'f']);
});

test('what does not move is said with its line, and hover only as a note', async () => {
  const c = await converted(`
import { motion, Reorder } from 'framer-motion';
export function A() {
  return <motion.div
    whileHover={{ scale: 2 }}
    layout
    drag="x"
    dragConstraints={{ left: 0 }}
  />;
}
export function B() { return <motion.div drag={false} layout={false} />; }
export function C() { return <Reorder.Board values={[]} onReorder={() => {}}>x</Reorder.Board>; }`);
  assert.deepEqual(c.said('native-hover'), ['info 5']);
  // what a layout does otherwise is a note; a part that is not there is an error
  assert.deepEqual(c.said('native-motion').sort(), ['error 12', 'info 6']);
  // without its root a drag throws
  assert.deepEqual(c.said('native-root'), ['warning 7']);
});

test('colours and variables of the style sheet stand in targets as a phone reads them', async () => {
  const c = await converted(`
import { motion } from 'framer-motion';
import './theme.css';
const box = { on: { backgroundColor: 'tomato', width: 'var(--wide)' } };
export function A() { return <motion.div variants={box} animate="on" whileTap={{ backgroundColor: 'var(--accent)', color: '#fff', borderColor: 'var(--line)' }} />; }`, { 'theme.css': ':root { --accent: hsl(0 0% 50%); --wide: 40px; --line: #111111; } .dark { --line: #eeeeee; }' });
  assert.match(c.code, /backgroundColor: '#ff6347',\s*width: '40px'/);
  assert.match(c.code, /backgroundColor: '#808080',\s*color: '#fff',\s*borderColor: '#111111'/);
  // the one that is another colour in the dark theme is said
  assert.deepEqual(c.said('native-motion'), ['warning 5']);
});

test('HTMLMotionProps and motion(Component) keep the author\'s names and take Motion\'s props', async () => {
  const c = await converted(`
import { motion, type HTMLMotionProps } from 'framer-motion';
import type { ReactNode } from 'react';
interface Props extends Omit<HTMLMotionProps<'button'>, 'children'> { children?: ReactNode }
export function Go({ children, ...props }: Props) { return <motion.button whileTap={{ scale: 0.9 }} {...props} onAnimationComplete={() => {}}>{children}</motion.button>; }
function Card({ title }: { title: string }) { return <p>{title}</p>; }
const MotionCard = motion.create(Card);
export function B() { return <MotionCard title="a" whileHover={{ scale: 2 }} animate={{ x: 1 }} />; }`);
  assert.match(c.code, /interface Props extends Omit<WithMotion<ButtonAttributes>, 'children'>/);
  assert.match(c.code, /const MotionCard = createMotion\(Card\);/);
  c.is('B', '<MotionCard title="a" animate={{ x: 1 }}/>');
  // what stands before a spread gives way to it, what stands after it does not
  assert.match(c.code, /whileTap=\{\{\s*scale: 0\.9,?\s*\}\}\s*\{\.\.\.props\}\s*onAnimationComplete=/);
});

test('useTransform with several outputs keeps each of them with its input', needsKit, async () => {
  const screen = await moving(`
import { motion, useMotionValue, useTransform } from 'framer-motion';
export function Slide() {
  const x = useMotionValue(0);
  const { opacity, scale } = useTransform(x, [0, 100], { opacity: [1, 0], scale: [1, 0.5] });
  return <div><button onClick={() => x.set(50)}>Go</button><motion.div data-testid="box" style={{ x, opacity, scale }} /></div>;
}`);
  assert.deepEqual([screen.at('box', 'opacity'), screen.at('box', 'scale')], [1, 1]);
  await screen.press('Go');
  await screen.advance(32);
  assert.deepEqual([screen.at('box', 'translateX'), screen.at('box', 'opacity'), screen.at('box', 'scale')], [50, 0.5, 0.75]);
});

test('a range is a worklet, so that what follows it does not wait for JavaScript', needsKit, async () => {
  const screen = await moving(`
import { isWorkletFunction } from 'react-native-worklets';
import { transform } from 'framer-motion';
const eased = transform([0, 100], ['#000000', '#ffffff'], { ease: [0.4, 0, 0.2, 1] });
export function Says() { return <p>{[transform([0, 1], [0, 10]), eased].map((map) => String(isWorkletFunction(map))).join(' ')} {transform(50, [0, 100], [0, 10])}</p>; }`);
  assert.equal(screen.text(), 'true true 5');
});

test('a ref is the one of its own component, though another of the file has the same name', async () => {
  const { diagnostics, text } = await toNative({
    'src.tsx': `
import { useRef } from 'react';
import { useScroll } from 'framer-motion';
export function Box() { const ref = useRef<HTMLDivElement>(null); return <div ref={ref} className="h-4" />; }
export function Reader() { const ref = useRef<HTMLDivElement>(null); useScroll({ container: ref }); return <div ref={ref} className="h-40 overflow-y-auto"><p>Long</p></div>; }`,
  });
  assert.deepEqual(diagnostics, []);
  assert.match(text('src.tsx'), /<View ref=\{ref\}/);
  assert.match(text('src.tsx'), /<MotionScroll ref=\{ref\}/);
});

test('what animate cannot do here is an error with its line, and does not stop the app', needsKit, async () => {
  const screen = await moving(`
import { animate, useAnimate, useMotionValue } from 'framer-motion';
export function List() {
  const [scope, play] = useAnimate();
  const x = useMotionValue(0);
  const all = async () => {
    await play('li', { opacity: 1 });
    play([['li', { x: 0 }], ['li', { x: 1 }]]);
    const moving = animate(x, 100);
    moving.stop();
    animate('0%', '100%', { duration: 0.1 });
    play(scope.current, { opacity: 0.5 }, { duration: 0.1 });
  };
  return <div><ul data-testid="list" ref={scope}><li>One</li></ul><button onClick={all}>Go</button></div>;
}
export const later = (x: any) => { const moving = animate(x, 1); moving.pause(); };`);
  assert.deepEqual(screen.diagnostics.map((d) => [d.code, d.severity, d.line]), [['native-motion', 'error', 7], ['native-motion', 'error', 8], ['native-motion', 'error', 16]]);
  await screen.press('Go');
  await screen.advance(200);
  assert.equal(screen.at('list', 'opacity'), 0.5);
});

test('slides leave to the side the presence says, by variants that are functions', needsKit, async () => {
  const screen = await moving(`
import { useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
const slide: Variants = { enter: (to: number) => ({ x: to * 300 }), center: { x: 0 }, exit: (to: number) => ({ x: to * -300 }) };
export function Slides() {
  const [[page, to], go] = useState([0, 1]);
  return <div>
    <AnimatePresence initial={false} custom={to} mode="wait"><motion.div key={page} data-testid={'page ' + page} custom={to} variants={slide} initial="enter" animate="center" exit="exit" transition={{ duration: 1, ease: 'linear' }} /></AnimatePresence>
    <button onClick={() => go([page + 1, 1])}>Next</button><button onClick={() => go([page - 1, -1])}>Back</button>
  </div>;
}`);
  assert.equal(screen.at('page 0', 'translateX'), 0);
  // it came in with 1: which way it leaves is said when it leaves
  await screen.press('Back');
  await screen.advance(400);
  near(screen.at('page 0', 'translateX'), 150, 140);
  await screen.advance(1000);
  near(screen.at('page -1', 'translateX'), -150, 140);
  await screen.advance(1000);
  assert.equal(screen.at('page -1', 'translateX'), 0);
});

test('an animation that another takes over from is over: it is told nothing more and stops nothing', needsKit, async () => {
  const first: number[] = [];
  const second: number[] = [];
  const screen = await moving(`
import { useRef } from 'react';
import { animate, motion, useMotionValue, type AnimationPlaybackControls } from 'framer-motion';
export function A({ first, second }: { first: (v: number) => void; second: (v: number) => void }) {
  const x = useMotionValue(0);
  const one = useRef<AnimationPlaybackControls | null>(null);
  return <div>
    <button onClick={() => { one.current = animate(x, 100, { duration: 1, ease: 'linear', onUpdate: first }); }}>One</button>
    <button onClick={() => { animate(x, -100, { duration: 1, ease: 'linear', onUpdate: second }); }}>Two</button>
    <button onClick={() => one.current?.stop()}>Stop</button>
    <motion.div data-testid="a" style={{ x }} /></div>;
}`, { props: { first: (v: number) => first.push(v), second: (v: number) => second.push(v) } });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  await screen.press('One');
  await screen.advance(100);
  assert.ok(first.length > 3);
  await screen.press('Two');
  const before = first.length;
  await screen.advance(100);
  await screen.press('Stop');
  await screen.advance(2000);
  assert.equal(first.length, before);
  assert.ok(second.length > 20);
  assert.equal(screen.at('a', 'translateX'), -100);
});

test('stop does stop the animation that still plays', needsKit, async () => {
  const screen = await moving(`
import { useRef } from 'react';
import { animate, motion, useMotionValue, type AnimationPlaybackControls } from 'framer-motion';
export function A() {
  const x = useMotionValue(0);
  const one = useRef<AnimationPlaybackControls | null>(null);
  return <div><button onClick={() => { one.current = animate(x, 100, { duration: 1, ease: 'linear' }); }}>One</button><button onClick={() => one.current?.stop()}>Stop</button><motion.div data-testid="a" style={{ x }} /></div>;
}`);
  await screen.press('One');
  await screen.advance(200);
  await screen.press('Stop');
  const where = screen.at('a', 'translateX') as number;
  assert.ok(where > 10 && where < 60, `it stands at ${where}`);
  await screen.advance(2000);
  assert.equal(screen.at('a', 'translateX'), where);
});

test('an effect that animates to each new value tells of each step once, however often it is interrupted', needsKit, async () => {
  let calls = 0;
  const props = { value: 0, tell: () => void calls++ };
  const screen = await moving(`
import { useEffect } from 'react';
import { animate, useMotionValue } from 'framer-motion';
export function Count({ value, tell }: { value: number; tell: () => void }) {
  const shown = useMotionValue(0);
  useEffect(() => { animate(shown, value, { duration: 0.1, onUpdate: () => tell() }); }, [value]);
  return <p>{value}</p>;
}`, { props });
  const callsFor = async (value: number, wait: number): Promise<number> => {
    calls = 0;
    await screen.update({ ...props, value });
    await screen.advance(wait);
    return calls;
  };
  const alone = await callsFor(50, 300);
  for (const value of [10, 20, 30, 40]) await callsFor(value, 40);
  await screen.advance(300);
  const after = await callsFor(90, 300);
  assert.ok(alone > 3);
  assert.equal(after, alone);
});

test('an element told to move twice is not stopped by the one that came first', needsKit, async () => {
  const screen = await moving(`
import { useRef } from 'react';
import { useAnimate, type AnimationPlaybackControls } from 'framer-motion';
export function A() {
  const [scope, animate] = useAnimate();
  const one = useRef<AnimationPlaybackControls | null>(null);
  return <div>
    <button onClick={() => { one.current = animate(scope.current, { x: 100 }, { duration: 1, ease: 'linear' }); }}>One</button>
    <button onClick={() => { animate(scope.current, { x: -100 }, { duration: 1, ease: 'linear' }); }}>Two</button>
    <button onClick={() => one.current?.stop()}>Stop</button>
    <div data-testid="a" ref={scope} /></div>;
}`);
  await screen.press('One');
  await screen.advance(200);
  await screen.press('Two');
  await screen.advance(100);
  await screen.press('Stop');
  await screen.advance(2000);
  assert.equal(screen.at('a', 'translateX'), -100);
});

test('a selector is an error whatever the target beside it is, and a CSS value is none', async () => {
  const { diagnostics } = await toNative({ 'src.tsx': `import { useEffect } from 'react';
import { animate, stagger, useAnimate } from 'framer-motion';
export function A({ open, target }: { open: boolean; target: { opacity: number } }) {
  const [scope, play] = useAnimate();
  useEffect(() => {
    void play('li', open ? { opacity: 1 } : { opacity: 0.2 }, { delay: stagger(0.1) });
    void play('.item', target);
    animate('10px', open ? '20px' : '0px', { onUpdate: () => {} });
    animate('#ff0000', '#00ff00', { onUpdate: () => {} });
  }, [open]);
  return <ul ref={scope}><li>a</li></ul>;
}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.map((d) => [d.code, d.severity, d.line]), [['native-motion', 'error', 6], ['native-motion', 'error', 7]]);
});

test('motion values in the style of a shape draw it', needsKit, async () => {
  const screen = await moving(`
import { motion, useMotionValue, useTransform } from 'framer-motion';
export function Ring() {
  const share = useMotionValue(0.25);
  const color = useTransform(share, [0.25, 0.5], ['#112233', '#445566']);
  const offset = useTransform(share, [0, 1], [100, 0]);
  return <div><button onClick={() => share.set(0.5)}>Go</button><svg width="40" height="40" viewBox="0 0 40 40">
    <motion.circle cx="20" cy="20" r="16" fill="none" style={{ pathLength: share, stroke: color }} />
    <motion.path d="M0 0 L40 40" stroke="blue" strokeDasharray="100" style={{ strokeDashoffset: offset }} /></svg></div>;
}`);
  assert.deepEqual(screen.diagnostics, []);
  const round = 2 * Math.PI * 16;
  const check = (share: number, color: RegExp): void => {
    near((screen.at({ type: 'Circle' }, 'strokeDasharray') as number[])[0], share * round, 1e-3, 'the drawn part of the ring');
    assert.match(String(screen.at({ type: 'Circle' }, 'stroke')), color);
    near(Number(screen.at({ type: 'Path' }, 'strokeDashoffset')), 100 * (1 - share), 1e-3, 'the offset of the dashes');
  };
  check(0.25, /^#112233|^rgba\(17, 34, 51, 1\)/);
  await screen.press('Go');
  await screen.advance(50);
  check(0.5, /^#445566|^rgba\(68, 85, 102, 1\)/);
});
