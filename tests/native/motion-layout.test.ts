import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving, near } from './moving.js';
import { toNative } from '../native-helpers.js';
import { render } from '../../src/native-check/render/index.js';

/** Motion's own curve for a layout that says nothing, by bisection: cubic-bezier(0.4, 0, 0.1, 1) in 0.45 s. */
function eased(x: number): number {
  const at = (t: number, a: number, b: number): number => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 40; i++) at((low + high) / 2, 0.4, 0.1) < x ? (low = (low + high) / 2) : (high = (low + high) / 2);
  return at(low, 0, 1);
}

const TABS = `
import { LayoutGroup, motion } from 'motion/react';
const LINEAR = { layout: { duration: 0.2, ease: 'linear' as const } };
export function Tabs({ tab }: { tab: string }) {
  return <LayoutGroup id="tabs">{['a', 'b', 'c'].map((name) => <div key={name} data-testid={name} className="relative">{tab === name && <motion.div layoutId="line" data-testid={'line-' + name} transition={LINEAR} className="absolute inset-x-0 bottom-0 h-1 bg-black" />}</div>)}</LayoutGroup>;
}`;
/** The tabs stand at 0, 100 and 250; the line is as wide as its tab. */
const WIDTHS: Record<string, { x: number; width: number }> = { a: { x: 0, width: 80 }, b: { x: 100, width: 120 }, c: { x: 250, width: 60 } };

test('a box that has another size after a render goes there by the curve and the time of Motion', needsKit, async () => {
  const screen = await moving(
    `
import { motion } from 'motion/react';
export function Card({ open = false }: { open?: boolean }) { return <motion.div layout data-testid="card" className={open ? 'w-80 h-40 border' : 'w-20 h-20 border'} />; }`,
    { props: { open: false } },
  );
  await screen.update({ open: true });
  await screen.advance(224);
  const share = eased(224 / 450);
  near(screen.at('card', 'width'), 80 + 240 * share, 240 * 0.04);
  near(screen.at('card', 'height'), 80 + 80 * share, 80 * 0.04);
  await screen.advance(300);
  assert.deepEqual([screen.at('card', 'width'), screen.at('card', 'height')], [320, 160]);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('layout="position" glides to the new place, and has its new size at once', needsKit, async () => {
  const at = { x: 0, width: 50 };
  const screen = await moving(
    `
import { motion } from 'motion/react';
export function Row({ n }: { n: number }) { return <motion.div layout="position" transition={{ duration: 0.2, ease: 'linear' }} data-testid="row" data-n={n} />; }`,
    { props: { n: 0 }, layout: ({ props }) => (props['testID'] === 'row' ? { x: at.x, y: 0, width: at.width, height: 20 } : null) },
  );
  Object.assign(at, { x: 100, width: 90 });
  await screen.update({ n: 1 });
  await screen.advance(96);
  near(screen.at('row', 'originX'), 50, 10);
  assert.equal(screen.at('row', 'width'), 90);
});

test('the line under tabs goes from the old tab to the new one, and turns round from where it is', needsKit, async () => {
  const screen = await moving(TABS, {
    props: { tab: 'a' },
    layout: ({ props }) => {
      const [, line, tab = ''] = /^(line-)?(.*)$/.exec(String(props['testID'])) ?? [];
      const at = WIDTHS[tab];
      return at ? { ...at, y: 0, height: line ? 4 : 40 } : null;
    },
  });
  // the first one is there with no way behind it
  assert.equal(screen.at('line-a', 'originX'), undefined);
  await screen.update({ tab: 'b' });
  await screen.advance(96);
  // in its own tab, which begins at 100: half of the way from -100 to 0
  near(screen.at('line-b', 'originX'), -50, 10);
  near(screen.at('line-b', 'width'), 100, 4);
  const [x, width] = [100 + Number(screen.at('line-b', 'originX')), Number(screen.at('line-b', 'width'))];
  await screen.update({ tab: 'a' });
  // it was half way: it goes back from there, not from the tab it never reached
  near(screen.at('line-a', 'originX'), x, 12);
  near(screen.at('line-a', 'width'), width, 5);
  await screen.advance(260);
  assert.equal(screen.at('line-a', 'originX') ?? 0, 0);
});

const PHOTOS = `
import { AnimatePresence, motion } from 'motion/react';
const WAY = { duration: 0.2, ease: 'linear' as const };
export function Photos({ open }: { open: boolean }) {
  return <div>
    <motion.div layoutId="photo" data-testid="small" transition={WAY} />
    <AnimatePresence>{open && <motion.div key="large" layoutId="photo" data-testid="large" transition={WAY} />}</AnimatePresence>
  </div>;
}`;
const FRAMES: Record<string, object> = { small: { x: 0, y: 0, width: 100, height: 100 }, large: { x: 100, y: 200, width: 200, height: 200 } };

test('a card opens out of its place and goes back into it; what it covers fades, and the large one is gone at the end', needsKit, async () => {
  const screen = await moving(PHOTOS, { props: { open: false }, layout: ({ props }) => FRAMES[String(props['testID'])] ?? null });
  assert.equal(screen.at('small', 'opacity') ?? 1, 1);
  await screen.update({ open: true });
  await screen.advance(96);
  near(screen.at('large', 'originX'), 50, 10);
  near(screen.at('large', 'width'), 150, 10);
  assert.ok(Number(screen.at('large', 'opacity')) > 0.8, 'what comes shows in the first half');
  await screen.advance(200);
  // the small one is under it, and does not show
  assert.equal(screen.at('small', 'opacity'), 0);
  await screen.update({ open: false });
  await screen.advance(96);
  // both are on the same way: from the middle of the large one, at 200 and 300, to that of the small one
  near(screen.at('large', 'translateX'), -75, 15);
  near(screen.at('large', 'scaleX'), 0.75, 0.05);
  near(screen.at('small', 'translateX'), 75, 15);
  near(screen.at('small', 'scaleX'), 1.5, 0.1);
  await screen.advance(200);
  assert.equal(screen.find({ testID: 'large' }) ?? null, null);
  assert.deepEqual([screen.at('small', 'translateX'), screen.at('small', 'scaleX'), screen.at('small', 'opacity') ?? 1], [0, 1, 1]);
});

test('people who ask for less motion get the new place at once', needsKit, async () => {
  const screen = await moving(
    `
import { MotionConfig, motion } from 'motion/react';
export function Card({ open }: { open: boolean }) { return <MotionConfig reducedMotion="user"><motion.div layout data-testid="card" className={open ? 'w-80 h-40' : 'w-20 h-20'} /></MotionConfig>; }`,
    { props: { open: false }, phone: { reduceMotion: true } },
  );
  await screen.update({ open: true });
  await screen.advance(16);
  assert.equal(screen.at('card', 'width'), 320);
});

test('layoutDependency holds nothing back here, and that is said', async () => {
  const { diagnostics } = await toNative({
    'src.tsx': `import { motion } from 'framer-motion';
export function A({ n }: { n: number }) { return <motion.div layout layoutDependency={n} style={{ height: n }} />; }`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message.split(' ')[0]), ['layoutDependency']);
});

test('a button of a moving element that is measured puts bare words in a Text, in its own text style', needsKit, async () => {
  const { files } = await toNative({ 'src.tsx': `
import { motion, type HTMLMotionProps } from 'framer-motion';
export function A({ open, ...props }: { open: boolean } & HTMLMotionProps<'button'>) { return <motion.button animate={{ height: open ? 'auto' : 24 }} {...props} />; }` }, 'src.tsx');
  // morph writes the words in a Text itself: here somebody else writes the app
  const app = `
import { Button } from './morph-native/form-form';
import { createMotion } from './morph-native/motion-element';
const Measured = createMotion(Button, { measures: true });
export function A() { return <Measured animate={{ height: 'auto' }} textStyle={{ color: '#ffffff' }}>Read more</Measured>; }`;
  const screen = await render(files.map((f) => (f.path === 'src.tsx' ? { ...f, contents: app } : f)), { entry: 'src.tsx' });
  assert.equal(screen.findAll({ type: 'Text' }).length, 1);
});
