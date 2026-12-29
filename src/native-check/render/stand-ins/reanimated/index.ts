import type { Phone, StandIn } from '../../phone.js';
import type { Exports } from '../../react.js';
import { RenderError } from '../../errors.js';
import { shareAll, threads } from '../worklets.js';
import { animatedComponents } from './component.js';
import { LiveValues } from './live.js';

type Fn = (...args: unknown[]) => unknown;
interface SharedValue {
  value: unknown;
}
interface AnimatedRef {
  current: { getScrollableNode?: () => object } | null;
  observe(observer: (tag: unknown) => (() => void) | undefined): () => void;
}

const FROM = 'lib/module/';

/**
 * react-native-reanimated. Its own code runs: shared values, hooks, easings, springs and every named entrance are the
 * installed library's, in the version it ships for one thread. Answered here are the ends that reach native: the
 * animated component, the props it sends to a view, the reduced motion setting, the keyboard and scroll positions.
 */
export const reanimated: StandIn = (phone) => {
  const { worklets: line } = phone;
  const live = new LiveValues(phone);
  const files: Record<string, (load: (file: string) => Exports, real: () => Exports) => Exports> = {
    'updateProps/updateProps.js': () => ({ default: live.receive }),
    // a value is set, and its animation begun, on the UI thread, whoever sets it
    'valueSetter.js': (_, real) => {
      const { valueSetter } = real() as { valueSetter: Fn };
      return { valueSetter: (...args: unknown[]) => phone.worklet(() => valueSetter(...args)) };
    },
    'ReducedMotion.js': (load) => ({
      isReducedMotionEnabledInSystem: () => phone.settings.reduceMotion,
      ReducedMotionManager: (load(`${FROM}ReducedMotionCommon.js`)['createReducedMotionManager'] as Fn)(phone.settings.reduceMotion),
    }),
    'ReanimatedModule/index.js': () => ({ ReanimatedModule: nativeModule(phone) }),
    'createAnimatedComponent/index.js': (load) => ({ createAnimatedComponent: animatedComponents(phone, live, (file) => load(`${FROM}${file}`)), NativeEventsManager: class {} }),
    'css/component/index.js': (load) => ({ createAnimatedComponent: load(`${FROM}createAnimatedComponent/index.js`)['createAnimatedComponent'] }),
    'css/platform.js': (load) => ({ CSSKeyframesRuleImpl: load(`${FROM}css/models/index.js`)['CSSKeyframesRuleBase'] }),
    'hook/useScrollOffset.js': (load) => ({ useScrollOffset: scrollOffset(phone, load(`${FROM}hook/useSharedValue.js`)['useSharedValue'] as (initial: number) => SharedValue) }),
  };
  const real = phone.realm.library({ name: 'react-native-reanimated', entry: `${FROM}index.js`, files: Object.fromEntries(Object.entries(files).map(([file, answer]) => [FROM + file, answer])), imports: { 'react-native-worklets': threads(phone, false) } });

  const call = (name: string, ...args: unknown[]): unknown => (real[name] as Fn)(...args);
  const worklet = (by: string, fn: unknown): unknown => {
    if (!line.is(fn)) throw new RenderError('thread', `${by} is given ${typeof fn === 'function' ? 'a function that is no worklet' : typeof fn}, and it runs on the UI thread. Give it the function itself, or start the function with 'worklet'.`);
    return line.toUI(fn);
  };
  const maybe = (fn: unknown): unknown => (typeof fn === 'function' ? line.toUI(fn) : fn);
  /** The easing of an animation runs on the UI thread too. */
  const eased = (config: unknown): unknown => (typeof config === 'object' && config !== null && 'easing' in config && typeof config.easing === 'function' ? { ...config, easing: line.toUI(config.easing) } : config);
  const animation = (name: string) => (to: unknown, config?: unknown, done?: unknown) => call(name, to, eased(config), maybe(done));
  const own = {
    useAnimatedStyle: (updater: unknown, ...rest: unknown[]) => call('useAnimatedStyle', worklet('useAnimatedStyle', updater), ...rest),
    useAnimatedProps: (updater: unknown, ...rest: unknown[]) => call('useAnimatedProps', worklet('useAnimatedProps', updater), ...rest),
    useDerivedValue: (updater: unknown, deps?: unknown) => call('useDerivedValue', worklet('useDerivedValue', updater), deps),
    useAnimatedReaction: (prepare: unknown, react: unknown, deps?: unknown) => call('useAnimatedReaction', worklet('useAnimatedReaction', prepare), worklet('useAnimatedReaction', react), deps),
    useFrameCallback: (run: unknown, start?: boolean) => call('useFrameCallback', worklet('useFrameCallback', run), start),
    useAnimatedScrollHandler: (handlers: unknown, deps?: unknown) =>
      call('useAnimatedScrollHandler', typeof handlers === 'function' ? worklet('useAnimatedScrollHandler', handlers) : Object.fromEntries(Object.entries(handlers as object).map(([name, fn]) => [name, fn === undefined ? fn : worklet(`${name} of useAnimatedScrollHandler`, fn)])), deps),
    withTiming: animation('withTiming'),
    withSpring: animation('withSpring'),
    withDecay: (config: unknown, done?: unknown) => call('withDecay', config, maybe(done)),
    withRepeat: (inner: unknown, times?: unknown, reverse?: unknown, done?: unknown, motion?: unknown) => call('withRepeat', inner, times, reverse, maybe(done), motion),
  };
  return shareAll(phone, { ...Object.fromEntries(Object.keys(real).map((name) => [name, real[name]])), ...own });
};

/** What the library asks of native code, where that is more than moving a view. */
function nativeModule(phone: Phone): Record<string, unknown> {
  const { worklets: line } = phone;
  const listeners = new Map<number, { remove: () => void }[]>();
  let last = 0;
  const CLOSED = 4;
  const OPEN = 2;
  return {
    subscribeForKeyboardEvents: (tell: (state: number, height: number) => void) => {
      const id = ++last;
      const say = (state: number) => (event: { endCoordinates: { height: number } }) => phone.worklet(() => tell(state, event.endCoordinates.height));
      listeners.set(id, [phone.listen('keyboardDidShow', say(OPEN)), phone.listen('keyboardDidHide', say(CLOSED))]);
      return id;
    },
    unsubscribeFromKeyboardEvents: (id: number) => listeners.get(id)?.forEach((l) => l.remove()),
    getViewProp: () => undefined,
    registerSensor: () => -1,
    unregisterSensor: () => {},
    registerEventHandler: () => -1,
    unregisterEventHandler: () => {},
    configureLayoutAnimationBatch: () => {},
    setShouldAnimateExitingForTag: () => {},
    setDynamicFeatureFlag: () => {},
    getStaticFeatureFlag: () => false,
    makeShareableClone: (value: unknown) => line.shared(value),
  };
}

/** useScrollOffset: a shared value that follows a scroll view. */
function scrollOffset(phone: Phone, useSharedValue: (initial: number) => SharedValue) {
  const { React } = phone;
  return (ref: AnimatedRef | null, given?: SharedValue): SharedValue => {
    const own = useSharedValue(0);
    const offset = given ?? own;
    React.useEffect(
      () =>
        ref?.observe(() => {
          const view = ref.current?.getScrollableNode?.() ?? ref.current;
          const follow = phone.listen('scrolled', ({ element, x, y }: { element: object; x: number; y: number }) => {
            if (element === view) phone.worklet(() => (offset.value = x === 0 ? y : x));
          });
          return follow.remove;
        }),
      [ref, offset],
    );
    return offset;
  };
}
