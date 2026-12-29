import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { KIT, needsKit } from '../native.js';
import { loadNativeHelper } from '../native-helpers.js';

/**
 * Motion's maths, ported to native-runtime/motion-*.ts, held against the package itself: both are asked for the same
 * animation at the same moments. The package's own animations run without a browser when each is sampled by hand.
 */

type Scalar = number | string;
type Offset = string | number | [string | number, string | number];
type Keyframes = (Scalar | null)[];
interface Run {
  valueAt: (t: number) => Scalar;
  speedAt: (t: number) => number;
  isDoneAt: (t: number) => boolean;
}
interface RunHelper {
  runAt: (now: Scalar, speed: number, keyframes: Keyframes, options: Record<string, unknown>) => Run;
}
interface MotionPackage {
  JSAnimation: new (options: Record<string, unknown>) => unknown;
  spring: (options: Record<string, unknown>) => { next: (t: number) => { value: number; done: boolean }; velocity: (t: number) => number };
  transform: (input: number[], output: Scalar[], options?: Record<string, unknown>) => (value: number) => Scalar;
  mix: (from: Scalar, to: Scalar) => (p: number) => Scalar;
}

const real = (): MotionPackage => createRequire(join(KIT ?? '', 'package.json'))('motion-dom') as MotionPackage;
const helper = loadNativeHelper<RunHelper>('motion-run.ts');

/** Motion's own animation, moved from frame to frame by hand: its value at each moment asked for, in order. */
function theirs(options: Record<string, unknown>): (t: number) => Scalar {
  let frame = (_: number): void => {};
  let value: Scalar = 0;
  new (real().JSAnimation)({
    ...options,
    onUpdate: (v: Scalar) => void (value = v),
    driver: (update: (t: number) => void) => {
      frame = update;
      return { start: () => {}, stop: () => void (frame = () => {}), now: () => 0 };
    },
  });
  return (t) => {
    frame(t);
    return value;
  };
}

/** The largest gap between numbers, and any text that is not the same one. */
async function gap(keyframes: Scalar[], options: Record<string, unknown>, step = 7): Promise<number> {
  const { runAt } = await helper;
  const valueOf = theirs({ ...options, keyframes: [...keyframes] });
  const ours = runAt(keyframes[0] ?? 0, (options['velocity'] as number | undefined) ?? 0, keyframes, options);
  let worst = 0;
  for (let t = 0; t <= 3000; t += step) {
    const [a, b] = [valueOf(t), ours.valueAt(t)];
    if (typeof a === 'number' && typeof b === 'number') worst = Math.max(worst, Math.abs(a - b));
    else assert.equal(b, a, `${JSON.stringify(keyframes)} ${JSON.stringify(options)} at ${t} ms`);
  }
  return worst;
}

test('springs move as Motion moves them, whatever describes them', needsKit, async () => {
  const settings: Record<string, unknown>[] = [];
  for (const stiffness of [40, 100, 300, 550, 1200]) for (const damping of [0, 5, 10, 20, 34.64, 40, 90]) for (const mass of [0.5, 1, 3]) settings.push({ stiffness, damping, mass });
  settings.push({ stiffness: 100, damping: 20 }, { stiffness: 900, damping: 2000 }, { stiffness: 1e6, damping: 1e5 }, { stiffness: 500, damping: 25, restSpeed: 10 }, { stiffness: -1, damping: 10 }, {});
  for (const bounce of [-0.6, -0.2, 0, 0.1, 0.25, 0.5, 0.9]) for (const seconds of [0.2, 0.5, 1.4]) settings.push({ bounce, duration: seconds * 1000 }, { bounce, visualDuration: seconds });
  let worst = 0;
  for (const setting of settings) for (const velocity of [0, 400, -2500]) for (const [from, to] of [[0, 100], [1, 0.9], [-30, 260]] as const) worst = Math.max(worst, await gap([from, to], { type: 'spring', velocity, ...setting }));
  assert.ok(worst < 1e-6, `the largest gap is ${worst}`);
});

test('the speed of a spring is the one Motion hands to the animation that takes over', needsKit, async () => {
  const { runAt } = await helper;
  for (const setting of [{ stiffness: 100, damping: 10 }, { stiffness: 100, damping: 20 }, { stiffness: 100, damping: 60 }, { duration: 600, bounce: 0.4 }]) {
    const theirs = real().spring({ keyframes: [0, 100], velocity: 300, ...setting });
    const ours = runAt(0, 300, [0, 100], { type: 'spring', ...setting });
    for (let t = 10; t < 600; t += 30) assert.ok(Math.abs(theirs.velocity(t) - ours.speedAt(t)) < 1e-6, `${JSON.stringify(setting)} at ${t} ms`);
  }
});

test('tweens follow the same easings, times and repeats', needsKit, async () => {
  const eases: unknown[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'circIn', 'circOut', 'circInOut', 'backIn', 'backOut', 'backInOut', 'anticipate', [0.22, 1, 0.36, 1], [0.25, 0.1, 0.35, 1], undefined];
  let worst = 0;
  for (const ease of eases) {
    const given = ease === undefined ? {} : { ease };
    worst = Math.max(worst, await gap([0, 100], { duration: 700, ...given }), await gap([0, 80, 20], { duration: 700, times: [0, 0.3, 1], ...given }), await gap([5, 5, 60, 60], { duration: 500, ...given }));
    for (const repeatType of ['loop', 'reverse', 'mirror']) for (const repeat of [1, 2, Infinity]) worst = Math.max(worst, await gap([0, 100], { duration: 300, repeat, repeatType, repeatDelay: 120, delay: 90, ...given }));
  }
  worst = Math.max(worst, await gap([0, 50, 100], { duration: 600, ease: ['easeIn', 'circOut'] }), await gap([0, 50, 100, 0], { duration: 600, ease: ['easeIn'] }), await gap([0, 100], { duration: 0 }), await gap([0, 100], { type: 'spring', stiffness: 200, damping: 12, repeat: 2, repeatType: 'reverse' }));
  assert.ok(worst < 1e-6, `the largest gap is ${worst}`);
});

test('colours, units and shadows are mixed to the same text', needsKit, async () => {
  const pairs: Scalar[][] = [
    ['#ff0000', '#00ff00'], ['#f00', 'rgba(0, 0, 255, 0.5)'], ['hsl(200, 80%, 50%)', '#101010'], ['rgb(10 20 30)', '#ffffff80'], ['0%', '100%'], ['10deg', '-45deg'],
    ['0px 0px 0px rgba(0, 0, 0, 0)', '0px 8px 24px rgba(0, 0, 0, 0.25)'], ['blur(4px) brightness(50%)', 'blur(0px) brightness(100%)'], ['M0 0L10 10', 'M5 5L20 -3.5'], ['none', 'block'],
  ];
  for (const pair of pairs) for (const options of [{ duration: 500 }, { type: 'spring', stiffness: 260, damping: 14 }]) assert.equal(await gap(pair, options), 0);
});

test('something let go glides to the same place and springs back at a limit', needsKit, async () => {
  let worst = 0;
  for (const velocity of [900, -1500, 60]) for (const timeConstant of [200, 350, 700]) worst = Math.max(worst, await gap([20, 20], { type: 'inertia', velocity, timeConstant, power: 0.8 }));
  for (const velocity of [1400, -700, 5200]) for (const from of [40, 260]) worst = Math.max(worst, await gap([from, from], { type: 'inertia', velocity, min: 0, max: 220, bounceStiffness: 400, bounceDamping: 30 }));
  assert.ok(worst < 1e-6, `the largest gap is ${worst}`);
});

test('a range is mapped as useTransform maps it', needsKit, async () => {
  const { interpolate } = await loadNativeHelper<{ interpolate: MotionPackage['transform'] }>('motion-mix.ts');
  const { transform } = real();
  const cases: [number[], Scalar[], Record<string, unknown>?][] = [
    [[0, 100], [0, 1]], [[100, 0], [0, 1]], [[-100, 0, 100], [0, 1, 0]], [[0, 100], ['#fff', '#000']], [[0, 1, 2], ['0%', '50%', '20%']], [[0, 100], [0, 1], { clamp: false }], [[0, 0, 100], [5, 10, 20]], [[0, 100], [7, 7]],
  ];
  for (const [input, output, options] of cases) for (let v = -150; v <= 250; v += 12.5) assert.deepEqual(interpolate(input, output, options)(v), transform(input, output, options)(v), JSON.stringify([input, output, options, v]));
});

test('a planted fault shows: a spring with a little more mass is not the same spring', needsKit, async () => {
  const { runAt } = await helper;
  const theirs = real().spring({ keyframes: [0, 100], stiffness: 100, damping: 10 });
  const ours = runAt(0, 0, [0, 100], { type: 'spring', stiffness: 100, damping: 10, mass: 1.01 });
  assert.ok(Math.abs(theirs.next(200).value - (ours.valueAt(200) as number)) > 1e-3);
});

test('the progress of a scroll between any offsets is Motion\'s', needsKit, async () => {
  const from = pathToFileURL(join(KIT ?? '', 'node_modules/framer-motion/dist/es/render/dom/scroll/offsets/index.mjs')).href;
  const { resolveOffsets } = (await import(from)) as { resolveOffsets: (info: Record<string, Record<string, unknown>>, options: { offset?: Offset[] }) => void };
  const { meetingOf, progressOf } = await loadNativeHelper<{
    meetingOf: (offset: Offset, window: { width: number; height: number }) => unknown;
    progressOf: (axis: { at: number; content: number; seen: number }, place: { at: number; size: number }, meetings: unknown[]) => number;
  }>('motion-offsets.ts');
  const all: Offset[][] = [['start start', 'end end'], ['start end', 'end start'], ['end start', 'start end'], ['start end', 'center center', 'end start'], [0, 0.5, 1], ['100px', 'end'], ['25% 0.5', [1, '40px']], ['start start', 'start start'], ['center']];
  const [seen, content, place] = [300, 2000, { at: 700, size: 400 }];
  let looked = 0;
  for (const offset of all) {
    for (let at = 0; at <= content - seen; at += 25) {
      const axis = { current: at, offset: [], progress: 0, targetOffset: place.at, targetLength: place.size, containerLength: seen };
      resolveOffsets({ x: { ...axis }, y: axis }, { offset });
      const ours = progressOf({ at, content, seen }, place, offset.map((one) => meetingOf(one, { width: 390, height: 844 })));
      assert.ok(Math.abs(ours - axis.progress) < 1e-9, `${JSON.stringify(offset)} at ${at}: ${ours}, and Motion says ${axis.progress}`);
      looked++;
    }
  }
  assert.equal(looked, 9 * 69);
});

test('lines are measured to a tenth of a percent, and the box around them is right', async () => {
  const { shapeFacts } = await loadNativeHelper<{ shapeFacts: (attributes: Record<string, unknown>) => { length: number; box: { x: number; y: number; width: number; height: number } } }>('motion-path.ts');
  const length = (attributes: Record<string, unknown>, wanted: number): void => {
    const { length: found } = shapeFacts(attributes);
    assert.ok(Math.abs(found - wanted) <= wanted / 1000, `${JSON.stringify(attributes)} is ${found}, not ${wanted}`);
  };
  length({ d: 'M0 0 H30 V40 Z' }, 30 + 40 + 50);
  length({ d: 'M10,10 l3,4 -3,-4' }, 10);
  // half a circle of radius 10, its flags written against what follows them, and a whole one of two arcs
  length({ d: 'M0 0a10 10 0 0120 0' }, 10 * Math.PI);
  length({ d: 'M-5 0A5 5 0 1 1 5 0A5 5 0 1 1 -5 0' }, 10 * Math.PI);
  // a quarter circle as the usual cubic, right to 0.03 percent
  length({ d: 'M0 10C5.5228 10 10 5.5228 10 0' }, 5 * Math.PI);
  // a parabola from 0 to 1: sqrt(5) / 2 + asinh(2) / 4
  length({ d: 'M0 0Q.5 0 1 1' }, 1.4789);
  length({ cx: 50, cy: 50, r: 40 }, 80 * Math.PI);
  length({ x1: 0, y1: 0, x2: 3, y2: 4 }, 5);
  length({ points: '0,0 3,4 6,0' }, 10);
  length({ x: 1, y: 1, width: 10, height: 20 }, 60);
  assert.deepEqual(shapeFacts({ d: 'M2 3h10v5' }).box, { x: 2, y: 3, width: 10, height: 5 });
});
