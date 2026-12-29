import type { Phone, StandIn } from '../phone.js';
import type { HostNode } from '../host.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { reactNative } from './react-native.js';

type Fn = (...args: unknown[]) => unknown;
export type GestureKind = 'Tap' | 'Pan' | 'LongPress' | 'Pinch' | 'Rotation' | 'Fling' | 'Hover' | 'Manual' | 'Native' | 'ForceTouch';

/** What happens to a gesture, in this order. `update` comes any number of times. */
export type Moment = 'begin' | 'activate' | 'update' | 'end' | 'finalize';

/** One gesture that listens to a finger, whichever of the library's two ways it was written in. */
export interface Recognizer {
  kind: GestureKind;
  /** its settings, by the names the native side has: `minDist`, `numberOfTaps`, `activeOffsetXStart` */
  config: Record<string, unknown>;
  /** gestures that must fail before this one may start */
  waitsFor: unknown[];
  /** the gesture object of the component, for `waitsFor` */
  is: unknown;
  tell(moment: Moment, event: Record<string, unknown>, ok?: boolean): void;
  touches(which: 'Down' | 'Move' | 'Up', event: Record<string, unknown>, control: object): void;
  /** the number `GestureStateManager` knows it by, for a gesture of a hook */
  tag: number | null;
}

/** A gesture of `Gesture.Pan()`, as the library's own builder makes it. */
interface Built {
  handlerName: string;
  config: Record<string, unknown>;
  handlers: Record<string, unknown>;
  toGestureArray(): Built[];
  prepare(): void;
  initialize(): void;
}
/** A gesture of `usePanGesture({ … })`. */
interface Hooked {
  $hook: GestureKind | 'Race' | 'Simultaneous' | 'Exclusive';
  config: Record<string, unknown>;
  gestures: Hooked[];
  handlerTag: number;
}

/** Gestures that `GestureStateManager.activate` was called for: a manual one begins no other way. */
const activated = new WeakMap<Phone, Set<number>>();
export function wasActivated(phone: Phone, { tag }: Recognizer): boolean {
  return tag !== null && activated.get(phone)?.delete(tag) === true;
}

const isShared = (v: unknown): v is { _value: unknown } => typeof v === 'object' && v !== null && '_isReanimatedSharedValue' in v;
/** Settings of the hooks by their native names, the shared values among them read. */
const NATIVE: Readonly<Record<string, string>> = { minDistance: 'minDist', maxDistance: 'maxDist', maxDuration: 'maxDurationMs', maxDelay: 'maxDelayMs', minDuration: 'minDurationMs', testID: 'testId' };
function nativeConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, given] of Object.entries(config)) {
    const value = isShared(given) ? given._value : given;
    if (/^(?:active|fail)Offset[XY]$/.test(name)) {
      const [start, end] = Array.isArray(value) ? (value as number[]) : (value as number) < 0 ? [value as number, undefined] : [undefined, value as number];
      if (start !== undefined) out[`${name}Start`] = start;
      if (end !== undefined) out[`${name}End`] = end;
    } else out[NATIVE[name] ?? name] = value;
  }
  return out;
}

const HOOK_CALLBACKS = new Set(['onBegin', 'onActivate', 'onUpdate', 'onDeactivate', 'onFinalize', 'onTouchesDown', 'onTouchesMove', 'onTouchesUp', 'onTouchesCancel']);

/** Calls the callbacks of one gesture on the thread they are for. */
function caller(phone: Phone, name: string, callbacks: Record<string, unknown>, onJS: boolean): (which: string, ...args: unknown[]) => void {
  const given = Object.entries(callbacks).filter((c): c is [string, Fn] => typeof c[1] === 'function');
  const worklets = given.filter(([, fn]) => phone.worklets.is(fn));
  if (!onJS && worklets.length > 0 && worklets.length < given.length) {
    const plain = given.filter(([, fn]) => !phone.worklets.is(fn)).map(([n]) => n);
    throw new RenderError('thread', `${plain.join(' and ')} of ${name} ${plain.length > 1 ? 'are' : 'is'} no worklet while its other callbacks are, which Gesture Handler refuses. Start the function with 'worklet', or call .runOnJS(true).`);
  }
  const onUI = !onJS && worklets.length > 0;
  return (which, ...args) => {
    const fn = callbacks[which];
    if (typeof fn !== 'function') return;
    if (onUI) (phone.worklets.toUI(fn) as Fn)(...args);
    else phone.handle(() => (fn as Fn)(...args));
  };
}

function fromBuilder(phone: Phone, gesture: Built): Recognizer {
  const kind = gesture.handlerName.replace(/GestureHandler$/, '').replace(/^NativeView$/, 'Native') as GestureKind;
  const call = caller(phone, `Gesture.${kind}()`, Object.fromEntries(Object.entries(gesture.handlers).filter(([n]) => /^on[A-Z]/.test(n))), gesture.config['runOnJS'] === true);
  return {
    kind,
    config: gesture.config,
    waitsFor: (gesture.config['requireToFail'] as unknown[] | undefined) ?? [],
    is: gesture,
    tag: null,
    tell: (moment, event, ok = true) => {
      if (moment === 'update') {
        call('onUpdate', event);
        call('onChange', event);
      } else if (moment === 'begin') call('onBegin', event);
      else if (moment === 'activate') call('onStart', event);
      else call(moment === 'end' ? 'onEnd' : 'onFinalize', event, ok);
    },
    touches: (which, event, control) => call(`onTouches${which}`, event, control),
  };
}

function fromHook(phone: Phone, gesture: Hooked, waitsFor: unknown[]): Recognizer[] {
  if (gesture.$hook === 'Race' || gesture.$hook === 'Simultaneous') return gesture.gestures.flatMap((g) => fromHook(phone, g, waitsFor));
  if (gesture.$hook === 'Exclusive') return gesture.gestures.flatMap((g, i) => fromHook(phone, g, [...waitsFor, ...gesture.gestures.slice(0, i).flatMap(leaves)]));
  const call = caller(phone, `use${gesture.$hook}Gesture`, Object.fromEntries(Object.entries(gesture.config).filter(([n]) => HOOK_CALLBACKS.has(n))), gesture.config['runOnJS'] === true);
  const names: Record<Moment, string> = { begin: 'onBegin', activate: 'onActivate', update: 'onUpdate', end: 'onDeactivate', finalize: 'onFinalize' };
  return [
    {
      kind: gesture.$hook,
      config: nativeConfig(gesture.config),
      waitsFor: [...waitsFor, ...[gesture.config['requireToFail'] ?? []].flat()],
      is: gesture,
      tag: gesture.handlerTag,
      tell: (moment, event, ok = true) => call(names[moment], moment === 'end' || moment === 'finalize' ? { ...event, canceled: !ok } : event),
      touches: (which, event) => call(`onTouches${which}`, { ...event, handlerTag: gesture.handlerTag }),
    },
  ];
}
const leaves = (gesture: Hooked): Hooked[] => (gesture.gestures.length ? gesture.gestures.flatMap(leaves) : [gesture]);

/** The gestures a detector put around a view, switched-off ones left out. */
export function gesturesOn(phone: Phone, node: HostNode, kinds?: readonly GestureKind[]): Recognizer[] {
  const given = node.props['$gestures'] as Built | Hooked | undefined;
  if (!given) return [];
  let all: Recognizer[];
  if ('$hook' in given) all = fromHook(phone, given, []);
  else {
    given.prepare();
    all = given.toGestureArray().map((g) => fromBuilder(phone, g));
  }
  return all.filter((g) => g.config['enabled'] !== false && (!kinds || kinds.includes(g.kind)));
}

/** Prop tables have nothing to add here: these are the wrappers' own props, and what they pass on is a gesture. */
const NONE: ReadonlyMap<string, never> = new Map<string, never>();

/**
 * react-native-gesture-handler 3. `Gesture.Pan()` is the library's own builder, so a method it does not have throws;
 * the hooks (`usePanGesture`) are read here. A detector is a view of its own, as in the library, and the tree leaves it
 * out. The app is taken to have a GestureHandlerRootView at its root: without one the library throws in development.
 */
export const gestureHandler: StandIn = (phone) => {
  const { React } = phone;
  const FROM = 'lib/module/';
  const real = phone.realm.library({
    name: 'react-native-gesture-handler',
    entry: `${FROM}handlers/gestures/gestureObjects.js`,
    files: { [`${FROM}RNGestureHandlerModule.js`]: () => ({ default: {} }) },
  });
  const file = (path: string): Exports => phone.realm.library({ name: 'react-native-gesture-handler', entry: `${FROM}${path}`, files: {} });
  const native = reactNative(phone);

  const asked = new Set<number>();
  activated.set(phone, asked);
  let last = 0;
  const hook = (kind: Hooked['$hook']) => (config: Record<string, unknown> = {}): Hooked => {
    const tag = React.useRef(0);
    tag.current ||= ++last;
    for (const [name, value] of Object.entries(config)) if (typeof value === 'function' && !HOOK_CALLBACKS.has(name)) throw new RenderError('prop', `use${kind}Gesture has no ${name}. It has ${[...HOOK_CALLBACKS].slice(0, 5).join(', ')}, and the four onTouches callbacks.`);
    return { $hook: kind, config, gestures: [], handlerTag: tag.current };
  };
  const composed = (kind: Hooked['$hook']) => (...gestures: Hooked[]): Hooked => ({ $hook: kind, config: {}, gestures, handlerTag: -1 });

  const GestureDetector = (props: Props): unknown => {
    const { gesture, children } = props;
    if (typeof gesture !== 'object' || gesture === null || !('$hook' in gesture || 'toGestureArray' in gesture)) throw new RenderError('prop', `gesture of <GestureDetector> is ${gesture === null ? 'null' : typeof gesture}, where it takes a gesture.`);
    const only = React.Children.only(children);
    // the callbacks are looked at now, for the library refuses a wrong mix when it attaches them
    React.useLayoutEffect(() => {
      if ('initialize' in gesture) (gesture as Built).initialize();
      gesturesOn(phone, { props: { $gestures: gesture } } as unknown as HostNode);
    }, [gesture]);
    return phone.view('RNGestureHandlerDetector', { $kind: 'GestureDetector', $gestures: gesture }, NONE, {}, only);
  };

  /** The library's buttons: a view that is pressed, told whether the finger was inside. */
  const button = (kind: string) => (props: Props): unknown => {
    const { onPress, onLongPress, onActiveStateChange, enabled, children, rippleColor, underlayColor, activeOpacity, exclusive, borderless, delayLongPress, ...rest } = props;
    void [rippleColor, underlayColor, activeOpacity, exclusive, borderless, onActiveStateChange];
    const inside = (fn: unknown) => (typeof fn === 'function' ? () => (fn as Fn)(true) : undefined);
    return React.createElement(native['Pressable'], { ...rest, disabled: enabled === false, onPress: inside(onPress), onLongPress: typeof onLongPress === 'function' ? () => (onLongPress as Fn)() : undefined, delayLongPress, $as: kind }, children);
  };

  const core = Object.fromEntries(['Pressable', 'ScrollView', 'FlatList', 'TextInput', 'Switch', 'RefreshControl', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback', 'TouchableNativeFeedback'].map((name) => [name, native[name]]));
  const Root = (props: Props): unknown => React.createElement(native['View'], { ...props, style: props['style'] ?? { flex: 1 } });
  return {
    ...core,
    Gesture: real['GestureObjects'],
    GestureDetector,
    InterceptingGestureDetector: GestureDetector,
    VirtualGestureDetector: GestureDetector,
    GestureHandlerRootView: Root,
    gestureHandlerRootHOC: (Component: unknown) => (props: Props) => React.createElement(Root, null, React.createElement(Component, props)),
    ...Object.fromEntries((['Tap', 'Pan', 'LongPress', 'Pinch', 'Rotation', 'Fling', 'Hover', 'Manual', 'Native'] as const).map((kind) => [`use${kind}Gesture`, hook(kind)])),
    useSimultaneousGestures: composed('Simultaneous'),
    useExclusiveGestures: composed('Exclusive'),
    useCompetingGestures: composed('Race'),
    GestureStateManager: phone.worklets.shared({ activate: (tag: number) => void asked.add(tag), begin: () => {}, fail: () => {}, deactivate: () => {} }),
    RectButton: button('RectButton'),
    BaseButton: button('BaseButton'),
    BorderlessButton: button('BorderlessButton'),
    RawButton: button('RawButton'),
    Touchable: (props: Props) => React.createElement(native['Pressable'], props),
    Directions: file('Directions.js')['Directions'],
    State: file('State.js')['State'],
    PointerType: file('PointerType.js')['PointerType'],
    HoverEffect: file('HoverEffect.js')['HoverEffect'],
    MouseButton: { LEFT: 1, RIGHT: 2, MIDDLE: 4, BUTTON_4: 8, BUTTON_5: 16, ALL: 31 },
  };
};
