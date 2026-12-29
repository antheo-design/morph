/**
 * The render check: React Native output, run in plain Node. For tests and scripts only. Converting never comes here,
 * because this runs the code it is given.
 *
 *   const screen = await render(result.files, { component: 'Switch', props: { label: 'Wi-Fi' } });
 *   screen.find({ role: 'switch' })?.states;          // { checked: false }
 *   await screen.press('Wi-Fi');                      // by label or by text; the innermost pressable around it reacts
 *   screen.find({ role: 'switch' })?.states;          // { checked: true }
 *   screen.find('Wi-Fi')?.style;                      // { flexDirection: 'row', … }, one flat object
 *   await screen.type('Search', 'tea');               // key by key, through the input's own handlers
 *   screen.text();                                    // all that is written on the screen, in reading order
 *   console.log(screen.print());                      // the tree, one line for each element
 *
 * In a test of morph, tests/native.ts has two shorter ways in: screenOf(code) and faultOf(code, whatToDo).
 *
 * WHAT IS REAL. React and React Native's own renderer (ReactFabric), from the project's node_modules or the folder
 * MORPH_NATIVE_KIT names: hooks, effects, keys, context, Suspense, refs and the rule of text inside Text are theirs. The
 * props each component takes are read from the types its package ships. Worklets go through the real Babel plugin.
 * Reanimated's animations and easings, Gesture Handler's builders, Skia's paths, colours and shaders (on canvaskit, which
 * draws nothing), the Expo packages, lucide-react-native and every package that is plain JavaScript run as installed.
 *
 * WHAT STANDS IN (stand-ins/). The native side: react-native's components and APIs, the threads of worklets, the views of
 * Reanimated, svg and Skia, the touches of Gesture Handler, and the modules Expo asks the phone through. They are strict.
 * What crashes a phone, or is dropped there without a word, throws a RenderError here, with its kind (`fault`), the
 * emitted file and line (`at`) and the components around it:
 *
 *   text      text outside Text                        prop     a prop or style value of a kind the component cannot read
 *   element   a web tag, or a view inside a canvas     hook     a hook called where React forbids it
 *   thread    React state set from a worklet           load     the output does not parse, or an import leads nowhere
 *   thrown    anything else the component threw, in a render, an effect, a handler, a timer or a promise
 *   stand-in  the check knows no such export: a gap of the check, not of the output (give one with `modules`)
 *   query     the test asked for what is not on the screen; the message prints what is
 *
 * What a phone ignores (className, gridTemplateColumns) does not throw: it is listed in `screen.ignored`.
 *
 * THE PHONE ANSWERS as one does when nothing special goes on: permissions are given, pickers are dismissed, fetch never
 * comes back. `answers` says otherwise, call by call, and `screen.calls` lists what was asked.
 *
 * TIME stands still. Timers, animations, transitions and debounces move only with `advance(ms)`, so right after a press
 * an animated style has its old value. The date is 1 January 2026, 09:00 UTC, and Math.random gives the same numbers
 * every time, so a tree can be compared with a stored one. A press takes 130 ms, the least React Native shows one for.
 *
 * WHAT IT CANNOT SAY. No layout and no pixel: a size is what the style or the `layout` option says, and a list draws
 * every row. A view that leaves is gone at once, without its exiting animation, and the `layout` animation of Reanimated
 * is not played. A canvas knows what stands in it and not what it looks like. The app around the component is taken to
 * have a SafeAreaProvider, as expo-router gives one, and a GestureHandlerRootView, which an app has to put in its root
 * itself: that a component throws without one is not seen here, so the conversion says it (`native-root`).
 *
 * To render children that are elements, or two components together, add a small file of your own to `files` and name it
 * as the entry.
 */
import type { EmittedFile } from '../../types.js';
import { RenderError } from './errors.js';
import type { Frame, HostNode } from './host.js';
import { Phone, stoppable, type PhoneCall, type PhoneSettings, type PressHandlers, type StandIn } from './phone.js';
import type { Props } from './react.js';
import type { LogLine } from './realm.js';
import { STAND_INS } from './stand-ins/index.js';
import { insideReactNative } from './stand-ins/native.js';
import { gesturesOn, type GestureKind } from './stand-ins/gestures.js';
import { longestHold, playGesture, playPan, playTap, type PanOptions } from './stand-ins/touches.js';
import { touchAll } from './touch-all.js';
import { drawnText, elementFor, printed, treeOf, undrawn, viewOf, type NativeElement } from './tree.js';

export { RenderError, type RenderFault } from './errors.js';
export type { Phone, PhoneCall, PhoneSettings, StandIn } from './phone.js';
export type { ElementStates, NativeElement } from './tree.js';
export type { LogLine } from './realm.js';
export type { PanOptions } from './stand-ins/touches.js';

export interface RenderOptions {
  /** the emitted file that has the component; needed only when there is more than one (default: the last .tsx of `files`) */
  entry?: string;
  /** the export to render; `default` for a default export (default: the file's only component) */
  component?: string;
  props?: Props;
  /** the converted project: its node_modules are looked in before the kit's */
  project?: { root: string };
  /** the phone: iOS, 390 by 844 points, light, no reduced motion, unless said otherwise */
  phone?: Partial<PhoneSettings>;
  /** where a view is, for code that reads sizes: `(view) => view.name === 'Volume' ? { width: 200 } : null` */
  layout?: (view: NativeElement) => Partial<Frame> | null | undefined;
  /**
   * What the phone and the network answer, by the name of the call: `{ 'expo-document-picker.getDocumentAsync': {
   * canceled: false, assets: [file] }, fetch: (url) => ({ status: 404 }) }`. A value, or a function given the arguments.
   * fetch is answered with `{ status, body }`, or with the body alone.
   */
  answers?: Record<string, unknown>;
  /** packages to answer here, by name; they win over the stand-ins and the installed ones */
  modules?: Record<string, StandIn>;
}

/**
 * Which element is meant. A string is the name a screen reader gives it, else its text or placeholder. An object asks
 * for all it lists; `at` picks one of several, counted from 0. An element read from the tree stands for itself.
 */
export type Query = string | RegExp | NativeElement | { role?: string; name?: string | RegExp; text?: string | RegExp; type?: string; testID?: string; at?: number };

/** A rendered component. Every action waits until React, effects, focus and layout have settled, then faults are thrown. */
export interface Screen {
  /** the native elements, as plain data */
  tree(): NativeElement[];
  /** all the text on the screen, in reading order */
  text(): string;
  /** the tree as indented lines, for a message */
  print(): string;
  /** the element that is meant, or null */
  find(query: Query): NativeElement | null;
  findAll(query: Query): NativeElement[];
  /** the element that is meant; throws with the tree printed when there is none */
  get(query: Query): NativeElement;

  /** Touches an element: press in, press, press out. False when it is disabled or takes no touches. */
  press(query: Query, options?: { /** how long the finger rests, in ms (default 50); 500 or more is a long press */ hold?: number; /** where, from the element's own corner */ at?: { x: number; y: number } }): Promise<boolean>;
  longPress(query: Query): Promise<boolean>;
  /** Types into an input key by key after what is there; '\b' deletes the last character, '\n' submits a one-line input. */
  type(query: Query, text: string): Promise<void>;
  /** Pastes into an input after what is there: all of it at once, cut to the `maxLength` as the phone does. */
  paste(query: Query, text: string): Promise<void>;
  /** Presses the keyboard's return key. */
  submit(query: Query): Promise<void>;
  focus(query: Query): Promise<void>;
  blur(): Promise<void>;
  /** Scrolls the scroll view that is, or is around, the element. */
  scroll(query: Query, to: { x?: number; y?: number }): Promise<void>;
  /** Moves a finger across an element that follows it: with a pan of Gesture Handler, a PanResponder, or `onTouchMove`. */
  pan(query: Query, move: PanOptions): Promise<void>;
  /** Runs any other gesture of Gesture Handler with the events given: `gesture('Map', 'Pinch', [{ scale: 1.5 }, { scale: 2 }])`. */
  gesture(query: Query, kind: GestureKind, events: readonly Record<string, unknown>[]): Promise<void>;
  /** Calls a handler of an element with a native event: `fire(slider, 'onAccessibilityAction', { actionName: 'increment' })`. */
  fire(query: Query, handler: string, nativeEvent?: Record<string, unknown>): Promise<void>;

  /**
   * Uses everything on the screen once: presses, holds, types into and drags whatever reacts, what appears on the way
   * included, waits, and unmounts. For finding handlers that crash in a component nobody wrote a test for: it cannot
   * know what should have happened. Gives what it did; a fault says in `during` what was being done.
   */
  touchAll(): Promise<string[]>;

  /** Moves time on: timers, animations and what follows from them happen, each at its own moment. */
  advance(ms: number): Promise<void>;
  /** Android's back button. False when nothing answered it. */
  back(): Promise<boolean>;
  /** Presses a button of the alert that is up. */
  answer(button: string): Promise<void>;
  /** Changes the phone while the component stands: a rotation, dark mode, another app in front. */
  change(phone: Partial<Pick<PhoneSettings, 'window' | 'colorScheme' | 'fontScale' | 'appState'>>): Promise<void>;
  /** Renders again with other props; the state stays. */
  update(props: Props): Promise<void>;
  unmount(): Promise<void>;

  /** what the code asked of the phone: `[{ module: 'expo-haptics', name: 'impactAsync', args: ['light'] }]` */
  readonly calls: readonly PhoneCall[];
  /** what a phone ignored: `['View className', 'View style.gridTemplateColumns']` */
  readonly ignored: readonly string[];
  /** what was written to the console, React's own warnings included */
  readonly log: readonly LogLine[];
}

/** A finger lifts no sooner than this after it came down, or React Native waits with press out. */
const SHORTEST_PRESS = 130;

const isElement = (query: Query): query is NativeElement => typeof query === 'object' && !(query instanceof RegExp) && 'children' in query && 'handlers' in query;

/** Renders a component of emitted React Native files. Throws a RenderError when it cannot stand on a phone. */
export async function render(files: readonly EmittedFile[], options: RenderOptions = {}): Promise<Screen> {
  const settings: PhoneSettings = { platform: 'ios', window: { width: 390, height: 844 }, scale: 3, fontScale: 1, colorScheme: 'light', appState: 'active', reduceMotion: false, screenReader: false, ...options.phone };
  const code = files.filter((f) => f.kind !== 'style' && f.kind !== 'report');
  const entry = options.entry ?? [...code].reverse().find((f) => f.path.endsWith('.tsx'))?.path;
  if (!entry) throw new RenderError('load', 'There is no .tsx file to render.');
  const { layout } = options;
  const packages: Record<string, StandIn> = { ...STAND_INS, ...options.modules };
  const phone: Phone = new Phone(code, settings, (name) => packages[name] ?? insideReactNative(name), layout ? (node) => layout(elementFor(phone, node)) : null, options.project?.root ?? null, options.answers);
  for (const [name, { ready }] of Object.entries(packages)) if (ready && code.some((f) => f.contents.includes(name))) await ready(phone.root);

  let made: Record<string, unknown>;
  try {
    made = phone.realm.file(entry);
  } catch (error) {
    phone.fail(error);
    await phone.act(() => {});
    throw error;
  }
  const names = Object.keys(made).filter((n) => /^[A-Z]/.test(n) || n === 'default').filter((n) => typeof made[n] === 'function' || (typeof made[n] === 'object' && made[n] !== null && '$$typeof' in made[n]));
  const component = options.component ?? (names.length === 1 ? names[0] : undefined);
  if (!component) throw new RenderError('load', `${entry} has ${names.length ? `${names.length} components (${names.join(', ')}): name one with the component option` : 'no component'}.`);
  if (!names.includes(component)) throw new RenderError('load', `${entry} has no component ${component}. It has ${names.join(', ') || 'none'}.`);
  const show = (props: Props): Promise<void> => phone.show(phone.React.createElement(made[component], props));
  await show(options.props ?? {});
  return screenOf(phone, show);
}

function screenOf(phone: Phone, show: (props: Props) => Promise<void>): Screen {
  // ---- finding

  const matches = (element: NativeElement, query: Exclude<Query, NativeElement>): boolean => {
    const fits = (value: string | null, wanted: string | RegExp): boolean => value !== null && (typeof wanted === 'string' ? value === wanted : wanted.test(value));
    if (typeof query === 'string' || query instanceof RegExp) return fits(element.name, query) || fits(element.text.trim(), query) || fits((element.props['placeholder'] as string | undefined) ?? null, query);
    return (
      (query.role === undefined || element.role === query.role) && (query.type === undefined || element.type === query.type) && (query.testID === undefined || element.props['testID'] === query.testID) &&
      (query.name === undefined || fits(element.name, query.name)) && (query.text === undefined || fits(element.text.trim(), query.text))
    );
  };
  const everything = (elements: readonly (NativeElement | string)[]): NativeElement[] => elements.flatMap((e) => (typeof e === 'string' ? [] : [e, ...everything(e.children)]));

  const findAll = (query: Query): NativeElement[] => {
    const all = everything(treeOf(phone));
    if (isElement(query)) return all.filter((e) => viewOf(e) === viewOf(query));
    const found = all.filter((e) => matches(e, query));
    if (typeof query === 'object' && !(query instanceof RegExp)) return query.at === undefined ? found : found.slice(query.at, query.at + 1);
    // by name first; by text the innermost element, for every box around it has the same text
    const named = found.filter((e) => e.name !== null && (typeof query === 'string' ? e.name === query : query.test(e.name)) && e.type !== 'Text');
    if (named.length) return named;
    return found.filter((e) => !everything(e.children).some((c) => found.includes(c)));
  };
  const shown = (query: Query): string => (typeof query === 'string' ? JSON.stringify(query) : query instanceof RegExp ? String(query) : isElement(query) ? `the ${query.type} ${JSON.stringify(query.name ?? query.text)}` : JSON.stringify(query, (_, v: unknown) => (v instanceof RegExp ? String(v) : v)));
  const print = (): string => printed(treeOf(phone));
  const get = (query: Query): NativeElement => {
    const element = findAll(query)[0];
    if (!element) throw new RenderError('query', `Nothing on the screen is ${shown(query)}. The screen:\n${print()}`);
    return element;
  };

  /** The one view an action is for, with the views around it. */
  const target = (query: Query): { node: HostNode; around: readonly HostNode[] } => {
    const found = findAll(query);
    if (found.length > 1) throw new RenderError('query', `${found.length} elements are ${shown(query)}: say which with { …, at: 0 }. The screen:\n${print()}`);
    const at = phone.host.find(viewOf(found[0] ?? get(query)) ?? -1);
    if (!at) throw new RenderError('query', `${shown(query)} is no longer on the screen.`);
    // a Modal covers everything outside it
    const top = [...phone.host.walk()].filter(({ node }) => node.view === 'RCTModalHostView' && !undrawn(phone, node)).at(-1)?.node;
    if (top && top.tag !== at.node.tag && !at.around.some((n) => n.tag === top.tag)) throw new RenderError('query', `${shown(query)} is behind an open Modal, so no finger reaches it.`);
    return at;
  };

  const now = (node: HostNode): HostNode | null => phone.host.find(node.tag)?.node ?? null;
  const pointer = (node: HostNode): unknown => phone.styleOf(node)['pointerEvents'] ?? node.props['pointerEvents'];

  // ---- touching

  /** What a view hears of a finger itself, whoever answers the press. */
  type Heard = 'onTouchStart' | 'onTouchEnd';
  const hears = (node: HostNode, what: Heard): boolean => typeof node.props[what] === 'function';

  /**
   * Calls a press handler with a touch event, whichever version of the view is on the screen by then. When the finger comes
   * down or goes, every view `under` it hears that too, from the innermost out: React Native asks the one that answers
   * first (its ResponderEventPlugin comes before the one of the touches) and draws again after both.
   */
  const touch = async (node: HostNode, which: 'down' | 'up' | 'press' | 'long' | null, where: { x: number; y: number }, heard?: Heard, under: readonly HostNode[] = []): Promise<void> => {
    await phone.act(() => {
      if (which === 'down') phone.pressed.add(node.tag);
      if (which === 'up') phone.pressed.delete(node.tag);
      const view = now(node);
      if (!view) return undefined;
      const handler = which && (view.props['$press'] as PressHandlers | undefined)?.[which];
      const frame = phone.frameOf(view);
      const point = { locationX: where.x, locationY: where.y, pageX: frame.x + where.x, pageY: frame.y + where.y, identifier: 1, timestamp: phone.clock.elapsed, target: view.tag };
      const listeners = heard ? under.flatMap((n) => now(n) ?? []).filter((n) => hears(n, heard)) : [];
      const done = handler ? handler(phone.event(view, { ...point, touches: which === 'up' ? [] : [point], changedTouches: [point] })) : undefined;
      const way = stoppable();
      for (const listener of listeners) if (!way.isPropagationStopped()) phone.tell(listener, heard ?? '', { ...point, touches: heard === 'onTouchStart' ? [point] : [], changedTouches: [point] }, view, way);
      return done;
    });
  };

  const press: Screen['press'] = async (query, options = {}) => {
    const { node, around } = target(query);
    const path = [...around, node].reverse();
    if (path.some((n, i) => pointer(n) === 'none' || (i > 0 && pointer(n) === 'box-only' && !n.props['$press']))) return false;
    const box = path.findLast((n, i) => i > 0 && pointer(n) === 'box-only');
    const under = path.slice(box ? path.indexOf(box) : 0);
    const answers = (n: HostNode): boolean => (n.props['$press'] !== undefined && pointer(n) !== 'box-none') || gesturesOn(phone, n, ['Tap', 'LongPress', 'Native', 'Manual']).length > 0;
    // a view with `onTouchStart` alone answers no press, and hears the finger all the same
    const reacts = under.find(answers) ?? under.find((n) => hears(n, 'onTouchStart') || hears(n, 'onTouchEnd'));
    if (!reacts) throw new RenderError('query', `Nothing at ${shown(query)} reacts to a press. The screen:\n${print()}`);
    const hold = options.hold ?? 50;
    if (!reacts.props['$press'] && answers(reacts)) return playTap(phone, reacts, options.at, hold);
    const handlers = reacts.props['$press'] as PressHandlers | undefined;
    const frame = phone.frameOf(reacts);
    const where = options.at ?? { x: frame.width / 2, y: frame.height / 2 };
    if (!handlers || handlers.disabled) {
      await touch(reacts, null, where, 'onTouchStart', under);
      await phone.advance(hold);
      await touch(reacts, null, where, 'onTouchEnd', under);
      return !handlers;
    }
    if (/TextInput/.test(reacts.view)) {
      await touch(reacts, null, where, 'onTouchStart', under);
      await touch(reacts, null, where, 'onTouchEnd', under);
      await phone.act(() => phone.focus(reacts));
      return true;
    }
    await touch(reacts, 'down', where, 'onTouchStart', under);
    const long = handlers.longAfter !== null && hold >= handlers.longAfter;
    if (long) {
      await phone.advance(handlers.longAfter ?? 0);
      await touch(reacts, 'long', where);
    }
    await phone.advance(hold - (long ? (handlers.longAfter ?? 0) : 0));
    // a quick press shows for a while after it has run; a slower one is over first (Pressability._deactivate)
    if (hold >= SHORTEST_PRESS) await touch(reacts, 'up', where);
    await touch(reacts, long ? null : 'press', where, 'onTouchEnd', under);
    if (hold >= SHORTEST_PRESS) return true;
    await phone.advance(SHORTEST_PRESS - hold);
    await touch(reacts, 'up', where);
    return true;
  };

  // ---- typing

  const input = (query: Query): HostNode => {
    const { node } = target(query);
    const field = /TextInput/.test(node.view) ? node : [...phone.host.walk([node])].map((w) => w.node).find((n) => /TextInput/.test(n.view));
    if (!field) throw new RenderError('query', `${shown(query)} is no input and holds none. The screen:\n${print()}`);
    if (field.props['editable'] === false || field.props['readOnly'] === true) throw new RenderError('query', `${shown(query)} cannot be edited.`);
    return field;
  };
  const enter = async (field: HostNode): Promise<void> => {
    await phone.act(() => {
      const node = now(field);
      if (!node) return;
      phone.tell(node, 'onSubmitEditing', { text: phone.textOf(node) });
      const { submitBehavior, blurOnSubmit } = node.props;
      if (submitBehavior === undefined ? blurOnSubmit !== false : submitBehavior === 'blurAndSubmit') phone.blur(node);
    });
  };
  const fill = (node: Parameters<typeof phone.textOf>[0], text: string): void => {
    phone.inputs.set(node.tag, { text });
    phone.tell(node, 'onChange', { text, eventCount: 1 });
    const changed = node.props['onChangeText'];
    if (typeof changed === 'function') phone.handle(() => (changed as (t: string) => unknown)(text));
  };
  const type: Screen['type'] = async (query, text) => {
    const field = input(query);
    await phone.act(() => phone.focus(field));
    for (const key of text) {
      const node = now(field);
      if (!node) throw new RenderError('query', `${shown(query)} left the screen while it was typed into.`);
      if (key === '\n' && node.props['multiline'] !== true) {
        await enter(field);
        continue;
      }
      await phone.act(() => {
        const before = phone.textOf(node);
        const limit = node.props['maxLength'];
        const full = key !== '\b' && typeof limit === 'number' && before.length >= limit;
        phone.tell(node, 'onKeyPress', { key: key === '\b' ? 'Backspace' : key === '\n' ? 'Enter' : key });
        const after = key === '\b' ? before.slice(0, -1) : full ? before : before + key;
        if (after !== before) fill(node, after);
      });
    }
  };
  const paste: Screen['paste'] = async (query, text) => {
    const field = input(query);
    await phone.act(() => phone.focus(field));
    const node = now(field);
    if (!node) throw new RenderError('query', `${shown(query)} left the screen while it was pasted into.`);
    const [before, limit] = [phone.textOf(node), node.props['maxLength']];
    const after = (before + text).slice(0, typeof limit === 'number' ? Math.max(limit, before.length) : undefined);
    if (after !== before) await phone.act(() => fill(node, after));
  };

  const screen: Screen = {
    tree: () => treeOf(phone),
    text: () => phone.host.root.map((n) => drawnText(phone, n)).filter(Boolean).join(' '),
    print,
    find: (query) => findAll(query)[0] ?? null,
    findAll,
    get,
    press,
    longPress: (query) => {
      const { node, around } = target(query);
      return press(query, { hold: Math.max(600, ((node.props['$press'] as PressHandlers | undefined)?.longAfter ?? 0) + 100, ...[node, ...around].map((n) => longestHold(phone, n))) });
    },
    type,
    paste,
    submit: async (query) => enter(input(query)),
    focus: async (query) => {
      const { node } = target(query);
      await phone.act(() => phone.focus(node));
    },
    blur: async () => {
      const node = phone.focused === null ? null : phone.host.find(phone.focused)?.node;
      if (node) await phone.act(() => phone.blur(node));
    },
    scroll: async (query, to) => {
      const { node, around } = target(query);
      const view = [...around, node].reverse().find((n) => n.view === 'RCTScrollView') ?? [...phone.host.walk([node])].map((w) => w.node).find((n) => n.view === 'RCTScrollView');
      if (!view) throw new RenderError('query', `${shown(query)} is in no scroll view. The screen:\n${print()}`);
      const at = phone.scroll.get(view.tag) ?? { x: 0, y: 0 };
      await phone.act(() => phone.tell(view, 'onScrollBeginDrag', { contentOffset: at }));
      await phone.act(() => phone.scrollTo(view, to.x ?? at.x, to.y ?? at.y));
      const end = { contentOffset: phone.scroll.get(view.tag) };
      await phone.act(() => phone.tell(view, 'onScrollEndDrag', end));
      await phone.act(() => phone.tell(view, 'onMomentumScrollEnd', end));
    },
    pan: async (query, move) => {
      const { node, around } = target(query);
      const under = [...around, node].reverse();
      const view = under.find((n) => gesturesOn(phone, n, ['Pan', 'Fling']).length > 0 || typeof n.props['onResponderMove'] === 'function') ?? under.find((n) => typeof n.props['onTouchMove'] === 'function');
      if (!view) throw new RenderError('query', `${shown(query)} has no pan gesture. The screen:\n${print()}`);
      await playPan(phone, view, move, under);
    },
    gesture: async (query, kind, events) => {
      const { node, around } = target(query);
      for (const view of [...around, node].reverse()) {
        const [found] = gesturesOn(phone, view, [kind]);
        if (found) return playGesture(phone, found, view, events);
      }
      throw new RenderError('query', `${shown(query)} has no ${kind} gesture. The screen:\n${print()}`);
    },
    fire: async (query, handler, nativeEvent = {}) => {
      const { node, around } = target(query);
      const view = [node, ...[...around].reverse()].find((n) => typeof n.props[handler] === 'function');
      if (!view) throw new RenderError('query', `${shown(query)} has no ${handler}. The screen:\n${print()}`);
      await phone.act(() => phone.tell(view, handler, nativeEvent));
    },
    touchAll: () => touchAll(phone, screen),
    advance: (ms) => phone.advance(ms),
    back: async () => {
      const modal = [...phone.host.walk()].map((w) => w.node).filter((n) => n.view === 'RCTModalHostView').at(-1);
      let answered = false;
      await phone.act(() => {
        const close = modal?.props['$back'] as (() => unknown) | undefined;
        if (modal) {
          answered = close !== undefined;
          return close?.();
        }
        answered = [...phone.listenersOf('back')].reverse().some((listener) => listener(undefined as never) === true);
        return undefined;
      });
      return answered;
    },
    answer: async (button) => {
      const index = phone.calls.findLastIndex((c) => c.name === 'Alert.alert' && !answeredAlerts.has(c));
      const alert = phone.calls[index];
      if (!alert) throw new RenderError('query', 'No alert is up.');
      const buttons = (alert.args[2] as { text?: string; onPress?: () => unknown }[] | undefined) ?? [{ text: 'OK' }];
      const chosen = buttons.find((b) => (b.text ?? 'OK') === button);
      if (!chosen) throw new RenderError('query', `The alert has no button ${JSON.stringify(button)}. It has ${buttons.map((b) => JSON.stringify(b.text ?? 'OK')).join(', ')}.`);
      answeredAlerts.add(alert);
      await phone.act(() => chosen.onPress?.());
    },
    change: async (to) => {
      Object.assign(phone.settings, to);
      await phone.act(() => {
        if (to.appState) phone.emit('app change', to.appState);
        if (to.window || to.fontScale !== undefined) phone.emit('dimensions', { window: { ...phone.settings.window, scale: phone.settings.scale, fontScale: phone.settings.fontScale }, screen: { ...phone.settings.window, scale: phone.settings.scale, fontScale: phone.settings.fontScale } });
        if (to.colorScheme) phone.emit('appearance', { colorScheme: to.colorScheme });
      });
    },
    update: (props) => show(props),
    unmount: () => phone.stop(),
    get calls() {
      return phone.calls;
    },
    get ignored() {
      return [...phone.ignored].sort();
    },
    get log() {
      return phone.log;
    },
  };
  return screen;
}

const answeredAlerts = new WeakSet<PhoneCall>();
