import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving, near, type Moving } from './moving.js';

const MOTION = "import { motion } from 'framer-motion';\n";
const said = ({ diagnostics }: { diagnostics: Moving['diagnostics'] }): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.line ?? 0} ${d.message}`);

/** How far an element stands to the side, with the shares of its own width among the steps. */
function shift(screen: Moving, element: string, width: number): number {
  const steps = (screen.get({ testID: element }).style as { transform?: Record<string, unknown>[] }).transform ?? [];
  return steps.flatMap((step) => ('translateX' in step ? [step['translateX']] : [])).reduce<number>((sum, x) => sum + (typeof x === 'string' ? (parseFloat(x) * width) / 100 : Number(x)), 0);
}

test('a target in shares of the window comes in from its edge', needsKit, async () => {
  const screen = await moving(`${MOTION}export function A() { return <motion.aside data-testid="a" initial={{ x: '100vw' }} animate={{ x: 0 }} transition={{ duration: 0.2, ease: 'linear' }}><p>x</p></motion.aside>; }`);
  assert.deepEqual(said(screen), []);
  // the phone of the check is 390 points wide
  assert.equal(shift(screen, 'a', 100), 390);
  await screen.advance(100);
  near(shift(screen, 'a', 100), 195, 390 * 0.1, 'half way');
  await screen.advance(200);
  assert.equal(shift(screen, 'a', 100), 0);
});

test('a target worked out from its own size and points goes all of its way', needsKit, async () => {
  const screen = await moving(`${MOTION}export function A() { return <motion.aside data-testid="a" initial={{ x: 'calc(-100% - 20px)' }} animate={{ x: 0 }} transition={{ duration: 0.2, ease: 'linear' }}><p>x</p></motion.aside>; }`);
  assert.deepEqual(said(screen), []);
  assert.equal(shift(screen, 'a', 100), -120);
  await screen.advance(100);
  near(shift(screen, 'a', 100), -60, 12, 'half way');
  await screen.advance(200);
  assert.equal(shift(screen, 'a', 100), 0);
});

test('a menu that is no block when it is closed takes no room then, and is there when it opens', needsKit, async () => {
  const screen = await moving(`${MOTION}export function Menu({ open }: { open: boolean }) { return <motion.nav data-testid="a" initial={false} animate={open ? 'open' : 'closed'} variants={{ open: { opacity: 1, display: 'block' }, closed: { opacity: 0, transitionEnd: { display: 'none' } } }} transition={{ duration: 0.2 }}><p>Hi</p></motion.nav>; }`, { props: { open: true } });
  assert.deepEqual(said(screen), []);
  assert.equal(screen.at('a', 'display'), 'flex');
  await screen.update({ open: false });
  await screen.advance(100);
  assert.equal(screen.at('a', 'display'), 'flex', 'it is there until it has faded');
  await screen.advance(200);
  assert.equal(screen.find({ testID: 'a' }), null);
});

test('a cursor in a target is left out with a note, and the rest of the target plays', needsKit, async () => {
  const screen = await moving(`${MOTION}export function A() { return <motion.button data-testid="a"
    whileTap={{ cursor: 'grabbing', scale: 0.5 }} transition={{ duration: 0 }}>Hold</motion.button>; }`);
  assert.deepEqual(screen.diagnostics.filter((d) => d.code !== 'native-place').map((d) => [d.severity, d.line]), [['info', 3]]);
  await screen.fire({ testID: 'a' }, 'onTouchStart', { pageX: 1, pageY: 1, touches: [], changedTouches: [] });
  await screen.advance(100);
  assert.equal(screen.at('a', 'scaleX') ?? screen.at('a', 'scale'), 0.5);
});

test('a padding of several sides moves each side by itself', needsKit, async () => {
  const screen = await moving(`${MOTION}export function A({ on }: { on: boolean }) { return <motion.div data-testid="a" initial={false} animate={{ padding: on ? '10px 20px' : '4px 8px' }} transition={{ duration: 0.2, ease: 'linear' }}><p>x</p></motion.div>; }`, { props: { on: false } });
  assert.deepEqual(said(screen), []);
  const sides = (): unknown[] => ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].map((side) => screen.at('a', side));
  assert.deepEqual(sides(), [4, 8, 4, 8]);
  await screen.update({ on: true });
  await screen.advance(100);
  const [top, right] = sides();
  near(top, 7, 0.7, 'the top half way');
  near(right, 14, 1.4, 'the right half way');
  await screen.advance(200);
  assert.deepEqual(sides(), [10, 20, 10, 20]);
});

test('a border written in one text moves its width and its colour', needsKit, async () => {
  const screen = await moving(`${MOTION}export function A({ on }: { on: boolean }) { return <motion.div data-testid="a" initial={false} animate={{ border: on ? '5px solid rgb(0, 0, 255)' : '1px solid #0000ff' }} transition={{ duration: 0.2, ease: 'linear' }}><p>x</p></motion.div>; }`, { props: { on: false } });
  assert.deepEqual([said(screen), screen.ignored], [[], []]);
  assert.equal(screen.at('a', 'borderWidth'), 1);
  await screen.update({ on: true });
  await screen.advance(100);
  near(screen.at('a', 'borderWidth'), 3, 0.4, 'half way');
  await screen.advance(200);
  assert.equal(screen.at('a', 'borderWidth'), 5);
  assert.match(String(screen.at('a', 'borderColor')), /^#0000ff|^rgba?\(0, 0, 255/);
});

test('variables stand in variants of another file as in those of the component', needsKit, async () => {
  const screen = await moving(`${MOTION}import './theme.css';
import { rise } from './variants';
export function A() { return <motion.p data-testid="a" variants={rise} initial="off" animate="on" transition={{ duration: 0.1 }}>x</motion.p>; }`, {}, {
    'variants.ts': `import type { Variants } from 'framer-motion';
export const rise: Variants = { off: { color: 'tomato' }, on: { color: 'var(--fg)' } };`,
    'theme.css': ':root { --fg: #112233; }',
  });
  assert.deepEqual(said(screen), []);
  await screen.advance(300);
  assert.match(String(screen.at('a', 'color')), /^#112233|^rgba\(17, 34, 51, 1\)/);
});

test('a background in a target is the colour of the box', needsKit, async () => {
  const screen = await moving(`${MOTION}export function A({ on }: { on: boolean }) { return <motion.div data-testid="a" className="h-10 w-10" initial={false} animate={{ background: on ? '#ff0000' : '#00ff00' }} transition={{ duration: 0.1 }} />; }`, { props: { on: false } });
  assert.deepEqual([said(screen), screen.ignored], [[], []]);
  assert.match(String(screen.at('a', 'backgroundColor')), /^#00ff00|^rgba\(0, 255, 0, 1\)/);
  await screen.update({ on: true });
  await screen.advance(300);
  assert.match(String(screen.at('a', 'backgroundColor')), /^#ff0000|^rgba\(255, 0, 0, 1\)/);
});

test('what is hidden by its visibility cannot be pressed', needsKit, async () => {
  const props = { open: false, pick: () => void picked++ };
  let picked = 0;
  const screen = await moving(`${MOTION}export function Menu({ open, pick }: { open: boolean; pick: () => void }) { return <motion.nav data-testid="a" initial={false} animate={open ? { visibility: 'visible' } : { visibility: 'hidden' }}><button onClick={pick}>Pick</button></motion.nav>; }`, { props });
  assert.deepEqual(said(screen), []);
  assert.equal(screen.at('a', 'opacity'), 0);
  assert.equal(await screen.press('Pick'), false);
  await screen.update({ ...props, open: true });
  await screen.advance(500);
  assert.equal(screen.at('a', 'opacity') ?? 1, 1);
  assert.equal(await screen.press('Pick'), true);
  assert.equal(picked, 1);
});

test('what no phone draws in a target is said at its line, wherever the target is written', async () => {
  const lossesOf = async (source: string, more: Record<string, string> = {}): Promise<string[]> => {
    const { diagnostics } = await toNative({ 'src.tsx': source, ...more });
    return diagnostics.map((d) => `${d.severity} ${d.file?.split('/').pop() ?? ''}:${d.line ?? 0} ${/clipPath|blur|sepia|backdropFilter|gradient|wobble/.exec(d.message)?.[0] ?? d.message}`);
  };
  assert.deepEqual(await lossesOf(`${MOTION}export function A() { return <motion.div
    initial={{ clipPath: 'inset(0 100% 0 0)' }}
    animate={{ clipPath: 'inset(0 0% 0 0)' }} />; }`), ['warning src.tsx:3 clipPath']);
  assert.deepEqual(await lossesOf(`${MOTION}export function A({ on }: { on: boolean }) { return <motion.div
    animate={on
      ? { opacity: 1, filter: 'blur(0px)' }
      : { opacity: 0, filter: 'sepia(1) blur(10px)' }} />; }`), ['warning src.tsx:5 sepia']);
  assert.deepEqual(await lossesOf(`${MOTION}export function A() { return <motion.div
    animate={{ background: 'linear-gradient(red, blue)' }} />; }`), ['warning src.tsx:3 gradient']);
});

test('a target handed to animate() or to controls says what it loses too', async () => {
  const { diagnostics } = await toNative({ 'src.tsx': `import { useAnimate, useAnimationControls, motion } from 'framer-motion';
export function A({ on }: { on: boolean }) {
  const [scope, animate] = useAnimate();
  const controls = useAnimationControls();
  const go = () => {
    animate(scope.current, { opacity: 1, clipPath: 'inset(0)' });
    animate(scope.current, on ? { color: 'var(--fg)' } : { color: '#ffffff' });
    controls.start({ x: '50vw', maskSize: '100%' });
    controls.set({ x: 0 });
  };
  return <div ref={scope} onClick={go}><motion.p animate={controls}>x</motion.p></div>;
}` });
  assert.deepEqual(diagnostics.map((d) => [d.code, d.severity, d.line]), [['native-motion', 'warning', 6], ['native-motion', 'warning', 7], ['native-motion', 'warning', 8]]);
});

test('a value that is only known as it runs and that no phone reads is left out, and the app goes on', needsKit, async () => {
  const screen = await moving(`${MOTION}export function A({ size }: { size: string }) { return <motion.div data-testid="a" initial={false} animate={{ opacity: 0.5, width: size }} transition={{ duration: 0.1 }}><p>x</p></motion.div>; }`, { props: { size: '40px' } });
  assert.equal(screen.at('a', 'width'), 40);
  await screen.update({ size: 'nonsense(1)' });
  await screen.advance(300);
  assert.equal(screen.at('a', 'opacity'), 0.5);
  // the target says nothing of the width any more, so it is the element's own again
  assert.equal(screen.at('a', 'width'), 'auto');
});

test('a blur on a spring that swings past its end stops at none', needsKit, async () => {
  const { files } = await toNative({ 'src.tsx': `${MOTION}export function A() { return <motion.div data-testid="a" initial={{ filter: 'blur(8px)' }} animate={{ filter: 'blur(0px)' }} transition={{ type: 'spring', stiffness: 300, damping: 5 }}><p>x</p></motion.div>; }` });
  for (const platform of ['android', 'ios'] as const) {
    const screen = await render(files, { entry: 'src.tsx', phone: { platform } });
    // Android draws the style, and a view of SwiftUI the same number on iOS
    const blur = (): number => {
      if (platform === 'android') return parseFloat(String((screen.get({ testID: 'a' }).style as Record<string, unknown>)['filter']).replace('blur(', ''));
      const [modifiers] = screen.findAll({}).flatMap((e) => ((e.props as Record<string, any>)['modifiers'] ? [(e.props as Record<string, any>)['modifiers'] as { $type: string; radius?: number }[]] : []));
      return modifiers?.find((one) => one.$type === 'blur')?.radius ?? 0;
    };
    const seen: number[] = [];
    for (let i = 0; i < 60; i++) {
      await screen.advance(16);
      seen.push(blur());
    }
    assert.ok(seen.every((one) => one >= 0), `the least on ${platform} is ${Math.min(...seen)}`);
    assert.ok(seen.includes(0) && Math.max(...seen.slice(seen.indexOf(0))) > 0.5, `it swings back on ${platform}`);
    await screen.unmount();
  }
});
