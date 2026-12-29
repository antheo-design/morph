import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faultOf, needsKit, screenOf } from '../native.js';
import type { Screen } from '../../src/native-check/render/index.js';

const RN = "import { Pressable, Text, View } from 'react-native';\n";
const REANIMATED = `${RN}import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';\nimport { scheduleOnRN } from 'react-native-worklets';\n`;
const GESTURES = `${REANIMATED}import { Gesture, GestureDetector, usePanGesture } from 'react-native-gesture-handler';\n`;
const SKIA = `${REANIMATED}import { Blur, Canvas, Circle, Path, Shader, Skia, Rect } from '@shopify/react-native-skia';\nimport { useDerivedValue } from 'react-native-reanimated';\n`;

const styleOf = (screen: Screen, testID: string): Record<string, unknown> => screen.get({ testID }).style;
/** Sets off what a test looks at. A press would do, but it takes time of its own: the finger rests, and lifts. */
const go = (screen: Screen): Promise<void> => screen.update({ go: true });
const PROPS = '{ go = false }: { go?: boolean }';
/** A box whose opacity is a shared value that `start` sets off. */
const box = (start: string): string =>
  `${REANIMATED}export function Box(${PROPS}) { const v = useSharedValue(0); const [n, setN] = useState(0); const count = () => setN((k) => k + 1); const style = useAnimatedStyle(() => ({ opacity: v.value }));
  useEffect(() => { if (go) { ${start} } }, [go]);
  return <View><Text>{n}</Text><Animated.View testID="box" style={[{ width: 10 }, style]} /></View>; }`;
const opacity = (screen: Screen): number => styleOf(screen, 'box')['opacity'] as number;
const near = (value: number, wanted: number, by: number): void => assert.ok(Math.abs(value - wanted) <= by, `${value} is not within ${by} of ${wanted}`);

test('a timing plays on the clock: nothing before time moves, half way at half time, exact at the end', needsKit, async () => {
  const screen = await screenOf(box('v.value = withTiming(1, { duration: 200, easing: Easing.linear });'));
  await go(screen);
  assert.equal(opacity(screen), 0);
  await screen.advance(100);
  near(opacity(screen), 0.5, 0.1); // one frame, 16 of 200 ms, is 0.08
  await screen.advance(120);
  assert.equal(opacity(screen), 1);
  assert.equal(styleOf(screen, 'box')['width'], 10);
});

test('sequences, delays and repeats run in their order', needsKit, async () => {
  const screen = await screenOf(box('v.value = withDelay(100, withSequence(withTiming(1, { duration: 100, easing: Easing.linear }), withTiming(0.2, { duration: 100, easing: Easing.linear })));'));
  await go(screen);
  await screen.advance(90);
  assert.equal(opacity(screen), 0);
  await screen.advance(120);
  assert.ok(opacity(screen) > 0.8, `the peak is at 200 ms, and it is ${opacity(screen)}`);
  await screen.advance(200);
  assert.equal(opacity(screen), 0.2);

  const twice = await screenOf(box('v.value = withRepeat(withTiming(1, { duration: 100, easing: Easing.linear }), 2, true);'));
  await go(twice);
  await twice.advance(100);
  assert.ok(opacity(twice) > 0.8);
  await twice.advance(300);
  assert.equal(opacity(twice), 0); // there and back
});

test('a spring ends where it was sent, and its callback reaches React through scheduleOnRN', needsKit, async () => {
  const screen = await screenOf(box('v.value = withSpring(1, undefined, (finished) => { if (finished) scheduleOnRN(count); });'));
  await go(screen);
  await screen.advance(50);
  assert.ok(opacity(screen) > 0 && opacity(screen) < 1.2);
  assert.equal(screen.text(), '0');
  await screen.advance(5000);
  assert.equal(opacity(screen), 1);
  assert.equal(screen.text(), '1');
});

test('a worklet can call itself', needsKit, async () => {
  const count = `${REANIMATED}function climb(v: { value: number }, by: number) {\n  'worklet';\n  if (by <= 0) return;\n  v.value += 0.25;\n  climb(v, by - 1);\n}\n`;
  const screen = await screenOf(box('scheduleOnUI(climb, v, 3);').replace(REANIMATED, count.replace('{ scheduleOnRN }', '{ scheduleOnRN, scheduleOnUI }')));
  await go(screen);
  await screen.advance(32);
  assert.equal(opacity(screen), 0.75);
});

test('what crashes the UI thread is a thread fault', needsKit, async () => {
  const then = async (screen: Screen): Promise<void> => { await go(screen); await screen.advance(1000); };
  // React state set from the callback, which is a worklet
  assert.match(await faultOf(box('v.value = withTiming(1, {}, () => { setN(2); });'), then), /^thread components\/box\.tsx:\d+: /);
  // a function of the component called there: it is no worklet
  assert.match(await faultOf(box('v.value = withTiming(1, {}, () => { count(); });'), then), /^thread components\/box\.tsx:\d+: /);
  // the first run of an animated style: the place is that of the worklet, which has no line of its own in what Babel wrote
  const helper = `${REANIMATED}const twice = (x: number) => x * 2;\nexport function Box() {\n  const v = useSharedValue(1);\n  const style = useAnimatedStyle(() => ({\n    opacity: twice(v.value),\n  }));\n  return <Animated.View style={style} />;\n}`;
  assert.match(await faultOf(helper), /^thread components\/box\.tsx:(?:8|9): .*twice/);
  // a function made on the UI thread cannot be sent back
  assert.match(await faultOf(box('v.value = withTiming(1, {}, () => { scheduleOnRN(() => setN(2)); });'), then), /^thread /);
  assert.equal(await faultOf(box('v.value = withTiming(1, {}, () => { scheduleOnRN(setN, 2); });'), then), 'no fault');
});

test('an animated style on a plain view, or with a value no phone reads, is a prop fault', needsKit, async () => {
  assert.match(await faultOf(box('').replace('<Animated.View testID', '<View testID')), /^prop components\/box\.tsx:\d+: The style of <View> is wrong: .*is an animated style|^prop components\/box\.tsx:\d+: The style of <View> is an animated style/);
  assert.match(await faultOf(box('v.value = 1;').replace('({ opacity: v.value })', "({ width: v.value > 0 ? '3rem' : 1 })"), go), /^prop .*'3rem' is not a length/);
});

test('a CSS transition eases from the old style to the new one', needsKit, async () => {
  const screen = await screenOf(`${REANIMATED}export function Box(${PROPS}) { return <View>
    <Animated.View testID="box" style={{ width: 10, opacity: go ? 1 : 0, transitionProperty: 'opacity', transitionDuration: 200, transitionTimingFunction: 'linear' }} />
    <Animated.View testID="spin" style={{ animationName: { from: { transform: [{ rotate: '0deg' }] }, to: { transform: [{ rotate: '360deg' }] } }, animationDuration: '1s', animationIterationCount: 'infinite', animationTimingFunction: 'linear' }} /></View>; }`);
  assert.equal(opacity(screen), 0);
  await go(screen);
  assert.ok(opacity(screen) < 0.1);
  await screen.advance(100);
  near(opacity(screen), 0.5, 0.1);
  await screen.advance(120);
  assert.equal(opacity(screen), 1);
  // keyframes: 220 ms of a turn of a second, and again after whole turns
  const angle = (): number => parseFloat((styleOf(screen, 'spin')['transform'] as { rotate: string }[])[0]?.rotate ?? 'NaN');
  near(angle(), 79, 7); // 220 of 1000 ms, and a frame of 16 ms is 6 degrees
  const before = angle();
  await screen.advance(3000);
  near(angle(), before, 0.5);
});

test('an entrance plays, and a view that leaves is gone', needsKit, async () => {
  const screen = await screenOf(`${REANIMATED}export function Box(${PROPS}) { return <View>{go && <Animated.View testID="box" entering={FadeIn.duration(200)} exiting={FadeOut} />}</View>; }`);
  assert.equal(screen.find({ testID: 'box' }), null);
  await go(screen);
  assert.ok(opacity(screen) < 0.2);
  await screen.advance(250);
  assert.equal(opacity(screen) ?? 1, 1);
  await screen.update({ go: false });
  await screen.advance(1000);
  assert.equal(screen.find({ testID: 'box' }), null);
  assert.match(await faultOf(`${REANIMATED}export const Box = () => <Animated.View entering={FadeIn.duration(100).wobble()} />;`), /^thrown .*wobble is not a function/);
});

test('a pan moves what follows it, only in its own direction', needsKit, async () => {
  const screen = await screenOf(`${GESTURES}export function Box() { const x = useSharedValue(0); const [said, say] = useState(''); const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
    const pan = Gesture.Pan().activeOffsetX([-10, 10]).failOffsetY([-5, 5]).onUpdate((e) => { x.value = e.translationX; }).onEnd((e) => { x.value = withSpring(0); scheduleOnRN(say, 'moved ' + e.translationX); });
    return <GestureDetector gesture={pan}><Animated.View testID="box" style={style}><Text>{said}</Text></Animated.View></GestureDetector>; }`);
  const x = (): number => (styleOf(screen, 'box')['transform'] as { translateX: number }[])[0]?.translateX ?? NaN;
  await screen.pan({ testID: 'box' }, { dx: 8, dy: 80 }); // up and down: the pan fails
  assert.equal(x(), 0);
  assert.equal(screen.text(), '');
  await screen.pan({ testID: 'box' }, { dx: 80 });
  assert.equal(screen.text(), 'moved 80');
  await screen.advance(5000);
  assert.equal(x(), 0);
});

test('taps are told apart: one, two, and a long one', needsKit, async () => {
  const code = `${GESTURES}export function Box() { const [said, set] = useState<string[]>([]); const say = (t: string) => set((all) => [...all, t]);
    const one = Gesture.Tap().onEnd(() => { scheduleOnRN(say, 'one'); }); const two = Gesture.Tap().numberOfTaps(2).onEnd(() => { scheduleOnRN(say, 'two'); }); const long = Gesture.LongPress().minDuration(300).onStart(() => { scheduleOnRN(say, 'long'); });
    return <GestureDetector gesture={Gesture.Exclusive(two, long, one)}><View testID="box"><Text>{said.join()}</Text></View></GestureDetector>; }`;
  const after = async (use: (screen: Screen) => Promise<unknown>): Promise<string> => { const screen = await screenOf(code); await use(screen); await screen.advance(1000); return screen.text(); };
  const at = { testID: 'box' };
  assert.equal(await after((s) => s.press(at)), 'one');
  assert.equal(await after(async (s) => { await s.press(at); await s.press(at); }), 'two');
  assert.equal(await after((s) => s.press(at, { hold: 400 })), 'long');
});

/** What touchAll does with a view that has this gesture, and what the gesture says through `onDid`. */
async function touched(gesture: string): Promise<{ did: string[]; said: string[] }> {
  const said: string[] = [];
  const code = `${GESTURES}import { Directions } from 'react-native-gesture-handler';\nvoid Directions;\nexport function Box({ onDid }: { onDid: (what: string) => void }) { const say = (what: string) => onDid(what); const g = ${gesture}; return <GestureDetector gesture={g}><View><Text>Note</Text></View></GestureDetector>; }`;
  const screen = await screenOf(code, { props: { onDid: (what: string) => said.push(what) } });
  return { did: await screen.touchAll(), said };
}

test('touchAll plays the gestures of a detector, named after what it holds', needsKit, async () => {
  const saying = (what: string): string => `(() => { scheduleOnRN(say, '${what}'); })`;
  const plays: [gesture: string, does: string, says: string][] = [
    [`Gesture.Tap().onEnd${saying('tap')}`, 'tap "Note"', 'tap'],
    // it waits as long as this one asks for, and not half a second
    [`Gesture.LongPress().minDuration(2000).onStart${saying('long')}`, 'hold "Note"', 'long'],
    [`Gesture.Pan().onEnd${saying('pan')}`, 'drag "Note"', 'pan'],
    // a row that slides only to the left, and a sheet that closes only downwards
    [`Gesture.Pan().activeOffsetX(-20).failOffsetY([-10, 10]).onStart${saying('left')}`, 'drag "Note"', 'left'],
    [`Gesture.Pan().activeOffsetY(20).failOffsetX([-10, 10]).onStart${saying('down')}`, 'drag "Note"', 'down'],
    [`Gesture.Fling().direction(Directions.UP).onStart${saying('up')}`, 'drag "Note"', 'up'],
  ];
  for (const [gesture, does, says] of plays) assert.deepEqual(await touched(gesture), { did: [does, 'wait', 'leave the screen'], said: [says] }, gesture);
  // two on one view: each gets its turn
  const both = await touched(`Gesture.Race(Gesture.Pan().onEnd${saying('pan')}, Gesture.Tap().onEnd${saying('tap')})`);
  assert.deepEqual(both, { did: ['tap "Note"', 'drag "Note"', 'wait', 'leave the screen'], said: ['tap', 'pan'] });
  // and the crash of one is found, with what was being done
  await assert.rejects(touched("Gesture.Tap().onEnd(() => { say('from the UI thread'); })"), (error: { fault: string; during: string }) => error.fault === 'thread' && error.during === 'tap "Note"');
});

test('longPress holds as long as the gesture asks for', needsKit, async () => {
  const screen = await screenOf(`${GESTURES}export function Box() { const [n, set] = useState(0); const g = Gesture.LongPress().minDuration(1500).onStart(() => { scheduleOnRN(set, 1); }); return <GestureDetector gesture={g}><View testID="box"><Text>{n}</Text></View></GestureDetector>; }`);
  await screen.longPress({ testID: 'box' });
  assert.equal(screen.text(), '1');
});

test('a gesture that sets state on the UI thread, or is told what it does not know, is a fault', needsKit, async () => {
  const tap = (gesture: string): string => `${GESTURES}export function Box() { const [n, set] = useState(0); const g = ${gesture}; return <GestureDetector gesture={g}><View testID="box"><Text>{n}</Text></View></GestureDetector>; }`;
  const then = (screen: Screen): Promise<unknown> => screen.press({ testID: 'box' });
  assert.match(await faultOf(tap('Gesture.Tap().onEnd(() => { set(1); })'), then), /^thread components\/box\.tsx:\d+: /);
  assert.equal(await faultOf(tap('Gesture.Tap().runOnJS(true).onEnd(() => { set(1); })'), then), 'no fault');
  assert.match(await faultOf(tap('Gesture.Tap().onTap(() => {})'), then), /^thrown .*onTap is not a function/);
  assert.match(await faultOf(tap('usePanGesture({ onStart: () => {} })'), then), /^prop .*onStart/);
});

test("React Native's own Animated plays, and refuses the native driver what it cannot do", needsKit, async () => {
  const code = (config: string, style: string): string => `import { Animated, Easing, Text, View, useAnimatedValue } from 'react-native';\nexport function Box(${PROPS}) { const v = useAnimatedValue(0); const [done, end] = useState(''); useEffect(() => { if (go) ${config}.start(({ finished }) => end(String(finished))); }, [go]); return <View><Animated.View testID="box" style={${style}} /><Text>{done}</Text></View>; }`;
  const timing = (to: number, native: boolean): string => `Animated.timing(v, { toValue: ${to}, duration: 200, easing: Easing.linear, useNativeDriver: ${native} })`;
  const screen = await screenOf(code(timing(1, true), "{ opacity: v, transform: [{ rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] }) }] }"));
  await go(screen);
  await screen.advance(100);
  near(opacity(screen), 0.5, 0.1);
  await screen.advance(120);
  assert.deepEqual(styleOf(screen, 'box'), { opacity: 1, transform: [{ rotate: '90deg' }] });
  assert.equal(screen.text(), 'true');

  const loop = await screenOf(code(`Animated.loop(Animated.sequence([${timing(1, false)}, ${timing(0, false)}]), { iterations: 2 })`, '{ opacity: v }'));
  await go(loop);
  await loop.advance(200);
  assert.ok(opacity(loop) > 0.8);
  await loop.advance(1000);
  assert.equal(opacity(loop), 0);
  assert.equal(loop.text(), 'true');

  assert.match(await faultOf(code(timing(1, true), '{ width: v }'), async (s) => { await go(s); await s.advance(50); }), /^prop .*Style property 'width' is not supported by native animated module/);
});

test('Skia draws with its real paths and shaders, moved by shared values', needsKit, async () => {
  const screen = await screenOf(`${SKIA}const wave = Skia.RuntimeEffect.Make('uniform float t; half4 main(float2 p) { return half4(t, 0, 0, 1); }')!;
    export function Box(${PROPS}) { useEffect(() => { if (go) x.value = withTiming(10, { duration: 100 }); }, [go]); const x = useSharedValue(4); const line = useDerivedValue(() => { const b = Skia.PathBuilder.Make(); b.moveTo(0, 0); b.lineTo(x.value, 5); return b.build(); }); const uniforms = useDerivedValue(() => ({ t: x.value / 10 }));
    return <View><Canvas style={{ width: 100, height: 50 }}><Circle cx={x} cy={5} r={3} color="red"><Blur blur={2} /></Circle><Path path={line} /><Rect x={0} y={0} width={10} height={10}><Shader source={wave} uniforms={uniforms} /></Rect></Canvas></View>; }`);
  const props = (type: string): Record<string, unknown> => screen.get({ type }).props;
  assert.equal(props('Circle')['cx'], 4);
  await go(screen);
  await screen.advance(200);
  assert.equal(props('Circle')['cx'], 10);
  assert.deepEqual(props('Path')['path'], { Path: 'M0 0L10 5' });
  assert.deepEqual(props('Shader')['uniforms'], { t: 1 });
});

test('Skia takes the colours of a gradient from the code of a component', needsKit, async () => {
  const screen = await screenOf(`${SKIA}const ends = { colors: ['red', 'rgba(0, 0, 255, 0.5)'].map((c) => Skia.Color(c)), stops: [0, 1] };
    const made = [Skia.Shader.MakeLinearGradient({ x: 0, y: 0 }, { x: 9, y: 0 }, ends.colors, ends.stops, 0), Skia.Shader.MakeRadialGradient({ x: 5, y: 5 }, 5, ends.colors, null, 0), Skia.Shader.MakeSweepGradient(5, 5, ends.colors, ends.stops, 0)];
    export const Box = () => <Text>{made.filter(Boolean).length}</Text>;`);
  assert.equal(screen.text(), '3');
  // what is no list of colours is still refused
  assert.match(await faultOf(`${SKIA}const made = Skia.Shader.MakeLinearGradient({ x: 0, y: 0 }, { x: 9, y: 0 }, 'red' as never, null, 0);\nexport const Box = () => <Text>{String(made)}</Text>;`), /color/i);
});

test('Skia faults: a view in a canvas, a shape outside one, a wrong value, and a shader that does not compile', needsKit, async () => {
  const fault = (markup: string): Promise<string> => faultOf(`${SKIA}export const Box = () => ${markup};`);
  assert.match(await fault('<Canvas><View /></Canvas>'), /^element components\/box\.tsx:\d+: <View> stands inside a <Canvas>/);
  assert.match(await fault('<View><Circle cx={1} cy={1} r={2} /></View>'), /^element components\/box\.tsx:\d+: <Circle> /);
  assert.match(await fault('<Canvas><Circle cx="1" cy={1} r={2} /></Canvas>'), /^prop components\/box\.tsx:\d+: cx of <Circle> is '1'/);
  assert.match(await fault('<Canvas>hello</Canvas>'), /^text /);
  // Skia answers null, which is what the code has to deal with
  const screen = await screenOf(`${SKIA}export const Box = () => <Text>{String(Skia.RuntimeEffect.Make('half4 main( {'))} {String(Skia.Path.MakeFromSVGString('hello'))}</Text>;`);
  assert.equal(screen.text(), 'null null');
});

test('a keyframe without a transform is nothing in the unit of the one it meets', needsKit, async () => {
  const screen = await screenOf(`${REANIMATED}export function Box() { return <View>
    <Animated.View testID="share" style={{ animationName: { from: { transform: [{ translateY: '-25%' }] }, to: { transform: [] } }, animationDuration: '1s', animationTimingFunction: 'linear' }} />
    <Animated.View testID="turn" style={{ animationName: { from: { transform: [{ rotate: '1rad' }] }, to: { transform: [] } }, animationDuration: '1s', animationTimingFunction: 'linear' }} /></View>; }`);
  await screen.advance(400);
  const step = (testID: string, name: string): string => String((styleOf(screen, testID)['transform'] as Record<string, unknown>[])[0]?.[name]);
  assert.match(step('share', 'translateY'), /%$/);
  near(parseFloat(step('share', 'translateY')), -15, 0.6);
  near(parseFloat(step('turn', 'rotate')), 0.6, 0.03);
});
