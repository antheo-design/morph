import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving, near } from './moving.js';
import { textsOf } from './shown.js';

/** One frame of 16 ms, as a share of an animation of 200 ms. */
const FRAME = 16 / 200;
const LINEAR = "transition={{ duration: 0.2, ease: 'linear' }}";

test('a button comes in, gives way under a finger and springs back; hover is left out with a note', needsKit, async () => {
  const screen = await moving(`
import { motion } from 'framer-motion';
export function Save({ onSave, go = true }: { onSave?: () => void; go?: boolean }) {
  return <motion.button data-testid="b" className="rounded-lg px-4" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} ${LINEAR} whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.9 }} onClick={onSave}>Save</motion.button>;
}`);
  assert.deepEqual([screen.at('b', 'opacity'), screen.at('b', 'translateY'), screen.at('b', 'paddingHorizontal')], [0, 20, 16]);
  await screen.advance(100);
  near(screen.at('b', 'opacity'), 0.5, FRAME);
  near(screen.at('b', 'translateY'), 10, 20 * FRAME);
  await screen.advance(120);
  assert.deepEqual([screen.at('b', 'opacity'), screen.at('b', 'translateY')], [1, 0]);
  await screen.fire({ testID: 'b' }, 'onTouchStart', { pageX: 1, pageY: 1 });
  await screen.advance(300);
  assert.equal(screen.at('b', 'scale'), 0.9);
  await screen.fire({ testID: 'b' }, 'onTouchEnd', { pageX: 1, pageY: 1 });
  await screen.advance(300);
  assert.equal(screen.at('b', 'scale'), 1);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.deepEqual(screen.diagnostics.filter((d) => d.code !== 'native-place').map((d) => [d.code, d.line]), [['native-hover', 4]]);
});

test('a list hands its variants down, one item after the other', needsKit, async () => {
  const screen = await moving(`
import { motion, type Variants } from 'framer-motion';
const list: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.1, delayChildren: 0.1 } } };
const item: Variants = { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.2, ease: 'linear' } } };
export function Cards() {
  return <motion.ul initial="hidden" animate="show" variants={list}>{['a', 'b', 'c'].map((name) => <motion.li key={name} data-testid={name} variants={item}>{name}</motion.li>)}</motion.ul>;
}`);
  const now = (): unknown[] => ['a', 'b', 'c'].map((name) => screen.at(name, 'opacity'));
  assert.deepEqual(now(), [0, 0, 0]);
  await screen.advance(90);
  assert.deepEqual(now(), [0, 0, 0]);
  await screen.advance(110); // 200 ms: the first is half way, the second begins, the third waits
  near(now()[0], 0.5, FRAME);
  near(now()[1], 0, FRAME);
  assert.equal(now()[2], 0);
  await screen.advance(400);
  assert.deepEqual(now(), [1, 1, 1]);
});

test('when: beforeChildren keeps the children waiting for the parent', needsKit, async () => {
  const screen = await moving(`
import { motion } from 'framer-motion';
const box = { off: { opacity: 0 }, on: { opacity: 1, transition: { when: 'beforeChildren', duration: 0.2, ease: 'linear' } } };
const part = { off: { opacity: 0 }, on: { opacity: 1, transition: { duration: 0.2, ease: 'linear' } } };
export function Box() { return <motion.div data-testid="box" initial="off" animate="on" variants={box}><motion.p data-testid="part" variants={part}>Text</motion.p></motion.div>; }`);
  await screen.advance(150);
  near(screen.at('box', 'opacity'), 0.75, FRAME);
  assert.equal(screen.at('part', 'opacity'), 0);
  await screen.advance(170);
  assert.equal(screen.at('box', 'opacity'), 1);
  near(screen.at('part', 'opacity'), 0.5, 2 * FRAME);
});

test('an accordion opens to the height of its content and closes from wherever it is', needsKit, async () => {
  const screen = await moving(
    `
import { useState } from 'react';
import { motion } from 'framer-motion';
export function Faq() {
  const [open, setOpen] = useState(false);
  return <div><button onClick={() => setOpen(!open)}>Toggle</button><motion.div data-testid="a" className="overflow-hidden px-4" initial={false} animate={{ height: open ? 'auto' : 0 }} ${LINEAR}><p>Answer</p></motion.div></div>;
}`,
    { layout: () => ({ width: 100, height: 80 }) },
  );
  assert.equal(screen.at('a', 'height'), 0);
  await screen.press('Toggle');
  const before = screen.at('a', 'height') as number;
  assert.ok(before > 0 && before < 80, `${before}`);
  await screen.advance(48);
  near(screen.at('a', 'height'), before + (48 / 200) * 80, 80 * FRAME);
  await screen.advance(200);
  // from here on it is as high as what is in it, whatever that becomes
  assert.equal(screen.at('a', 'height'), 'auto');
  await screen.press('Toggle');
  const closing = screen.at('a', 'height') as number;
  assert.ok(closing > 0 && closing < 80, `${closing}`);
  await screen.advance(200);
  assert.equal(screen.at('a', 'height'), 0);
});

test('a button that goes to the height of its content keeps its words in a Text, also words it is given', needsKit, async () => {
  const screen = await moving(
    `
import { useState } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
export function App() {
  const [open, setOpen] = useState(false);
  return <form onSubmit={(e) => e.preventDefault()}><motion.button type="submit" data-testid="a" className="flex gap-2 text-white" initial={false} animate={{ height: open ? 'auto' : 40 }} ${LINEAR} onClick={() => setOpen(!open)}>Save it</motion.button><Big>Written</Big><Big children="Handed" /></form>;
}
function Big(props: HTMLMotionProps<'button'>) { return <motion.button initial={false} animate={{ height: 'auto' }} className="px-4 text-white" {...props} />; }`,
    { layout: () => ({ width: 100, height: 80 }) },
  );
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  for (const words of ['Save it', 'Written', 'Handed']) assert.equal(textsOf(screen, words)[0]?.color, '#ffffff', words);
  assert.equal(screen.at('a', 'height'), 40);
  await screen.press('Save it');
  await screen.advance(250);
  assert.equal(screen.at('a', 'height'), 'auto');
});

test('a counter on a spring counts up as text, and a bar follows it on the UI thread', needsKit, async () => {
  const screen = await moving(`
import { useEffect } from 'react';
import { motion, useSpring, useTransform } from 'framer-motion';
export function Counter({ value = 0 }: { value?: number }) {
  const spring = useSpring(value, { stiffness: 100, damping: 20 });
  const shown = useTransform(spring, (v) => Math.round(v).toLocaleString());
  const width = useTransform(() => spring.get() / 10);
  useEffect(() => { spring.set(value); }, [spring, value]);
  return <div><motion.span>{shown}</motion.span><motion.div data-testid="bar" className="h-2" style={{ width }} /></div>;
}`);
  // the formatter asks for the phone's language, which only JavaScript knows; the division is a worklet
  assert.match(screen.code, /useTransform\(spring, \(?v\)? => Math\.round\(v\)\.toLocaleString\(\)\)/);
  assert.match(screen.code, /useTransform\(\(\) => \{\s*'worklet';\s*return spring\.get\(\) \/ 10;/);
  assert.equal(screen.text(), '0');
  await screen.update({ value: 1000 });
  await screen.advance(200);
  // critically damped (stiffness 100, damping 20): 1000 (1 - (1 + 10 t) e^(-10 t)), which is 594 at 0.2 s
  near(screen.at('bar', 'width'), 59.4, 5);
  await screen.advance(3000);
  assert.equal(screen.text(), '1,000');
  assert.equal(screen.at('bar', 'width'), 100);
});

test('a ring draws its share of the real length of its line', needsKit, async () => {
  const screen = await moving(`
import { motion } from 'framer-motion';
export function Ring({ percent = 0.5 }: { percent?: number }) {
  return <svg viewBox="0 0 100 100" width={100} height={100}><motion.circle cx={50} cy={50} r={40} fill="none" stroke="#000" strokeWidth={8} initial={{ pathLength: 0 }} animate={{ pathLength: percent }} transition={{ duration: 0.2, ease: 'linear' }} /></svg>;
}`);
  const round = 2 * Math.PI * 40;
  const drawn = (): number => (screen.at({ type: 'Circle' }, 'strokeDasharray') as number[])[0] ?? NaN;
  assert.equal(drawn(), 0);
  await screen.advance(100);
  near(drawn(), round / 4, round * FRAME);
  await screen.advance(200);
  near(drawn(), round / 2, 1e-6);
});

test('a line under tabs moves from one to the other with the speed it has', needsKit, async () => {
  const screen = await moving(`
import { useState } from 'react';
import { motion } from 'framer-motion';
export function Tabs() {
  const [at, setAt] = useState(0);
  return <div>{['One', 'Two', 'Three'].map((name, i) => <button key={name} onClick={() => setAt(i)}>{name}</button>)}
    <motion.div data-testid="line" className="h-0.5 w-20" initial={false} animate={{ x: at * 80 }} transition={{ type: 'spring', stiffness: 300, damping: 30 }} /></div>;
}`);
  assert.equal(screen.at('line', 'translateX'), 0);
  await screen.press('Three');
  const on = screen.at('line', 'translateX') as number;
  await screen.advance(16);
  const step = (screen.at('line', 'translateX') as number) - on;
  assert.ok(step > 2, `it moves ${step} points in a frame`);
  await screen.press('One', { hold: 0 });
  await screen.advance(2000);
  assert.equal(screen.at('line', 'translateX'), 0);
});

test('people who ask for less motion get it where MotionConfig listens, and only there', needsKit, async () => {
  const source = (config: string): string => `
import { motion, MotionConfig } from 'framer-motion';
export function Box() { return <MotionConfig ${config}><motion.div data-testid="box" initial={{ x: 100, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: 0.2, ease: 'linear' }} /></MotionConfig>; }`;
  const now = async (config: string, reduceMotion: boolean): Promise<unknown[]> => {
    const screen = await moving(source(config), { phone: { reduceMotion } });
    await screen.advance(100);
    return [screen.at('box', 'translateX'), screen.at('box', 'opacity')];
  };
  const [x, opacity] = await now('reducedMotion="user"', true);
  // the place is there at once, the fade stays
  assert.equal(x, 0);
  near(opacity, 0.5, FRAME);
  near((await now('reducedMotion="user"', false))[0], 50, 100 * FRAME);
  near((await now('transition={{}}', true))[0], 50, 100 * FRAME);
  assert.equal((await now('reducedMotion="always"', false))[0], 0);
});

test('the words of a heading come in one by one, side by side', needsKit, async () => {
  const screen = await moving(`
import { motion } from 'framer-motion';
const word = { off: { opacity: 0 }, on: { opacity: 1 } };
export function Title() {
  return <motion.h1 data-testid="title" className="text-center" initial="off" animate="on" transition={{ staggerChildren: 0.1 }}>
    {'Make it'.split(' ').map((w) => <motion.span key={w} data-testid={w} className="mr-2 inline-block" variants={word} ${LINEAR}>{w}</motion.span>)}
  </motion.h1>;
}`);
  assert.deepEqual([screen.at('title', 'flexDirection'), screen.at('title', 'justifyContent'), screen.at('Make', 'marginRight')], ['row', 'center', 8]);
  await screen.advance(100);
  near(screen.at('Make', 'opacity'), 0.5, FRAME);
  near(screen.at('it', 'opacity'), 0, FRAME);
  await screen.advance(300);
  assert.equal(screen.at('it', 'opacity'), 1);
});

test('StrictMode, which starts every effect twice, does not leave an entrance half way', needsKit, async () => {
  const screen = await moving(`
import { StrictMode } from 'react';
import { motion } from 'framer-motion';
export function Box() { return <StrictMode><motion.div data-testid="box" initial={{ opacity: 0 }} animate={{ opacity: 1 }} ${LINEAR} /></StrictMode>; }`);
  await screen.advance(100);
  near(screen.at('box', 'opacity'), 0.5, FRAME);
  await screen.advance(200);
  assert.equal(screen.at('box', 'opacity'), 1);
});

test('a button that is given its words shows them, and a component made to move gets its children as they are', needsKit, async () => {
  const screen = await moving(`
import { motion, type HTMLMotionProps } from 'framer-motion';
function Button({ children, ...props }: HTMLMotionProps<'button'>) { return <motion.button whileTap={{ scale: 0.9 }} {...props}>{children}</motion.button>; }
export function Form() { return <Button data-testid="b" onClick={() => {}}>Save {2} files</Button>; }`);
  assert.equal(screen.text(), 'Save 2 files');
  await screen.fire({ testID: 'b' }, 'onTouchStart', { pageX: 1, pageY: 1, touches: [], changedTouches: [] });
  await screen.advance(1000);
  assert.equal(screen.at('b', 'scale'), 0.9);
});
