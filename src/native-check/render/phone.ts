import { nativeTypesRoot } from '../root.js';
import type { EmittedFile } from '../../types.js';
import { MORPH_ROOT } from '../../typecheck/host.js';
import { Clock } from './clock.js';
import { RenderError, messageOfThrown, type RenderFault } from './errors.js';
import { Host, elementOf, type Frame, type HostNeeds, type HostNode } from './host.js';
import { kindProblem, reactNativeExports, type PropKind } from './prop-kinds.js';
import type { Context, Exports, Props, ReactLike } from './react.js';
import { Realm, type LogLine } from './realm.js';
import { Worklets } from './worklets.js';
import { withoutFlow, workletCode } from './worklet-code.js';
import { checkStyle, isLive, resolveStyle, styleParts } from './styles.js';

export interface PhoneSettings {
  platform: 'ios' | 'android';
  /** the size of the screen, in points */
  window: { width: number; height: number };
  scale: number;
  fontScale: number;
  colorScheme: 'light' | 'dark';
  /** whether the app is in front; `inactive` is iOS alone, for example under the control centre */
  appState: 'active' | 'inactive' | 'background';
  reduceMotion: boolean;
  screenReader: boolean;
}

/** A package answered here instead of loaded: given the phone, it returns what the package exports. */
export interface StandIn {
  (phone: Phone): Exports;
  /** what must have happened before it is made, when that takes time: called before a render that imports the package */
  ready?: (root: string) => Promise<void>;
}

/** Something the code asked of the phone itself: `{ module: 'expo-clipboard', name: 'setStringAsync', args: ['a'] }`. */
export interface PhoneCall {
  module: string;
  name: string;
  args: unknown[];
}

/** How a view reacts to a finger. Kept on the view's props, under a name no component can pass. */
export interface PressHandlers {
  disabled: boolean;
  /** milliseconds of holding before a long press; null when it has none */
  longAfter: number | null;
  down?: (event: object) => unknown;
  up?: (event: object) => unknown;
  press?: (event: object) => unknown;
  long?: (event: object) => unknown;
}

/** What a stand-in tells the render check about a view, beside its real props. Never shown in the tree. */
export interface ViewMeta {
  /** the component's own name: `Pressable`, `Path` */
  $kind: string;
  $press?: PressHandlers;
  /** what Android's back button calls (a Modal's onRequestClose) */
  $back?: () => unknown;
  /** gestures around the view, from Gesture Handler */
  $gestures?: unknown;
}

/** React's warnings that mean the code is wrong, not only untidy. On a phone they are red screens or lost state. */
const FATAL: readonly [RegExp, RenderFault][] = [
  [/^Text strings must be rendered within a <Text> component/, 'text'],
  [/^React has detected a change in the order of Hooks/, 'hook'],
  [/^Invalid hook call/, 'hook'],
  [/^Do not call Hooks inside useEffect/, 'hook'],
  [/^Cannot update a component .* while rendering a different component/, 'thrown'],
];
/** What React throws when hooks are wrong, whatever reported it. */
const HOOKS = /^(?:Rendered (?:more|fewer) hooks than|Invalid hook call|Cannot read properties of null \(reading 'use[A-Z])/;

/** Expo runs a file that starts with `'use dom'` in a web view, and gives its importers a component that shows it. */
const isPage = (code: string): boolean => /^\s*(['"])use dom\1/.test(code);

/** What stands for such a page on the screen: a web view with its props, as nothing here can run a page. */
const pageInWebView = (path: string): string => `import { createElement } from 'react';
import { WebView } from 'react-native-webview';
export default function Page({ dom, ...given }) {
  return createElement(WebView, { ...dom, given, source: { html: ${JSON.stringify(path)} } });
}
`;

/** One rendered component's phone: its realm, its React, its native side, its clock, and the packages it stands on. */
export class Phone {
  readonly clock = new Clock();
  readonly log: LogLine[] = [];
  readonly calls: PhoneCall[] = [];
  /** props and style properties a phone does nothing with, once each: `View className` */
  readonly ignored = new Set<string>();
  readonly host: Host;
  readonly realm: Realm;
  readonly React: ReactLike;
  readonly worklets = new Worklets(this);
  /** `ui` while a worklet runs: on a phone that is another thread, where React state cannot be set */
  thread: 'js' | 'ui' = 'js';
  /** views a finger is on */
  readonly pressed = new Set<number>();
  /** the text and the cursor native keeps for each input, beside what React was told */
  readonly inputs = new Map<number, { text: string }>();
  readonly scroll = new Map<number, { x: number; y: number }>();
  focused: number | null = null;
  readonly settings: PhoneSettings;
  /** the folder React and React Native come from */
  readonly root: string;
  /** a React context, true inside a Skia canvas: only Skia's own elements are drawn there */
  readonly canvas: Context<boolean>;

  /** Stands around the component. Under act() React tells which components an error came through only to a boundary. */
  private readonly top: new (props: Props) => unknown;
  private readonly renderer: { render(element: unknown, tag: number, done: null, concurrent: boolean, options: object): unknown; stopSurface(tag: number): void };
  private readonly needs: HostNeeds;
  private readonly standIns = new Map<string, Exports>();
  private readonly listeners = new Map<string, Set<(value: never) => void>>();
  private readonly layouts = new Map<number, string>();
  private queue: (() => unknown)[] = [];
  private fault: RenderError | null = null;

  constructor(
    private readonly files: readonly EmittedFile[],
    settings: PhoneSettings,
    /** the package answered here under a name, if it is */
    private readonly standInFor: (name: string) => StandIn | undefined,
    private readonly layout: ((view: HostNode) => Partial<Frame> | null | undefined) | null,
    projectRoot: string | null,
    private readonly answers: Readonly<Record<string, unknown>> = {},
  ) {
    this.settings = settings;
    const root = nativeTypesRoot(projectRoot === null ? null : { root: projectRoot });
    if (!root) throw new RenderError('load', 'The render check needs React Native: set MORPH_NATIVE_KIT to a folder that has it in node_modules.');
    this.root = root;
    this.needs = { frameOf: (node) => this.frameOf(node), command: (node, name, args) => this.command(node, name, args), scrolled: (node) => this.scroll.get(node.tag) ?? { x: 0, y: 0 } };
    this.host = new Host(this.needs);
    this.realm = new Realm({
      clock: this.clock,
      platform: settings.platform,
      files,
      roots: [...(projectRoot === null ? [] : [projectRoot]), root, MORPH_ROOT],
      standIn: (name) => this.standIn(name),
      log: (line) => this.heard(line),
      build: (code, path) => (isPage(code) ? pageInWebView(path) : workletCode(code, path, root)),
      withoutFlow: (code, path) => withoutFlow(code, path, root),
      carry: (run) => this.carry(run),
      ask: (name, args, usual) => this.ask(name, name, args, usual),
    });
    this.realm.global['IS_REACT_ACT_ENVIRONMENT'] = true;
    this.React = this.realm.installed('react') as unknown as ReactLike;
    this.canvas = this.React.createContext(false);
    this.top = class Screen extends this.React.Component {
      override state = { failed: false };
      static getDerivedStateFromError(): object {
        return { failed: true };
      }
      render(): unknown {
        return this.state.failed ? null : this.props['children'];
      }
    };
    this.renderer = this.realm.installed('react-native/Libraries/Renderer/implementations/ReactFabric-dev') as unknown as Phone['renderer'];
  }

  // ---- packages

  /** What a package exports, for a stand-in that builds on another. */
  package(name: string): Exports {
    return this.standIn(name) ?? this.realm.installed(name);
  }

  private standIn(name: string): Exports | null {
    if (name === 'react-native/setup-env') return {};
    if (name === 'react-native/react-private-interface') return { ...this.host.privateInterface(), ...this.priorities() };
    let made = this.standIns.get(name);
    if (made) return made;
    const make = this.standInFor(name);
    if (!make) return null;
    const exports = make(this);
    // a name the stand-in lacks must not come out as a silent undefined
    const missing = new Proxy({}, {
      get: (_, key) => {
        if (typeof key === 'symbol' || key === '__esModule' || key === 'then' || key === 'toJSON' || key in Object.prototype) return undefined;
        if (name === 'react-native' && !reactNativeExports(this.root, key)) throw new RenderError('load', `react-native has no export ${key}, so it is undefined on a phone.`);
        const gap = new RenderError('stand-in', `The render check has no stand-in for ${key} of ${name}. Give one with the \`modules\` option, or add it to src/native-check/render/stand-ins.`);
        // reported even when the code catches it, or the gap would look like a phone that answers no
        this.fail(gap);
        throw gap;
      },
    });
    // what is slow to make may stand behind a getter, and is made when it is first read
    made = Object.defineProperties(Object.create(missing) as Exports, Object.getOwnPropertyDescriptors(exports));
    Object.defineProperty(made, '__esModule', { value: true });
    this.standIns.set(name, made);
    return made;
  }

  /** React asks which priority an update has when state is set: the moment to notice a worklet doing it. */
  private priorities(): { fabricUIManager: object } {
    const manager = this.host.privateInterface()['fabricUIManager'] as object;
    return {
      fabricUIManager: {
        ...manager,
        unstable_DiscreteEventPriority: 1,
        unstable_ContinuousEventPriority: 2,
        unstable_IdleEventPriority: 3,
        unstable_getCurrentEventPriority: () => {
          if (this.thread === 'ui') throw new RenderError('thread', 'React state is set from a worklet, which runs on the UI thread: that crashes on a phone. Call it through scheduleOnRN (react-native-worklets).');
          return null;
        },
      },
    };
  }

  // ---- what the component said and did

  private heard(line: LogLine): void {
    this.log.push(line);
    if (line.level !== 'error') return;
    // an effect that sets state every time it runs: a phone goes on with it for ever, and so would this
    if (/^Maximum update depth exceeded/.test(line.text)) throw new RenderError('thrown', line.text.split('\n')[0] ?? line.text);
    const fatal = FATAL.find(([pattern]) => pattern.test(line.text));
    if (fatal) this.fail(new RenderError(fatal[1], line.text.split('\n')[0] ?? line.text));
  }

  /** Records a call of the phone itself (the clipboard, a vibration), for the test to read. */
  called(module: string, name: string, args: unknown[]): void {
    if (this.thread === 'ui') throw new RenderError('thread', `A worklet calls ${name} of ${module}, which works only on the JavaScript thread. Call it through scheduleOnRN (react-native-worklets).`);
    this.calls.push({ module, name, args });
  }

  /**
   * Asks something of the phone: recorded like any call, and answered by the test (`answers`), else with what a phone
   * says when nothing special is going on.
   */
  ask(module: string, name: string, args: unknown[], usual: () => unknown): unknown {
    this.called(module, name, args);
    const answer = this.answers[module === name ? name : `${module}.${name}`];
    return answer === undefined ? usual() : typeof answer === 'function' ? (answer as (...a: unknown[]) => unknown)(...args) : answer;
  }

  /** The first fault is the one that is reported: the ones after it often come from it. */
  fail(error: unknown, around?: string): void {
    // React makes what is in an element first, so loose text in a web tag is seen before the tag, which is the cause
    const cause = this.fault?.fault === 'text' && error instanceof RenderError && error.fault === 'element';
    if (!this.fault || cause) this.fault = this.wrap(error, around);
  }

  /** `around` is React's own list of the components a render error came through. */
  private wrap(error: unknown, around?: string): RenderError {
    // who wrote the element, when React is at work on one: the only trace of a fault found inside a stand-in
    const owners = this.owners();
    const at = this.realm.locate(error) ?? this.realm.linesIn(owners)[0] ?? null;
    // React gives a component without hooks no place, so its name is looked up among the output's own
    const components = [...(around ?? owners).matchAll(/^\s+at ([\w.$]+) \((phone:|<anonymous>)/gm)]
      .filter(([, name = '', place]) => place === 'phone:' || this.declares(name))
      .map((m) => m[1] ?? '')
      .filter((n, i, all) => n !== all[i - 1]);
    if (error instanceof RenderError) {
      error.at ??= at;
      if (!error.components.length) error.components = components;
      return error;
    }
    const message = messageOfThrown(error);
    return Object.assign(new RenderError(HOOKS.test(message) ? 'hook' : 'thrown', message, at, components), { cause: error });
  }

  /** Whether a file of the output declares this name. */
  private declares(name: string): boolean {
    const declaration = new RegExp(`\\b(?:function|class|const|let|var)\\s+${name.replace(/[.$]/g, '\\$&')}\\b`);
    return this.files.some((f) => declaration.test(f.contents));
  }

  private owners(): string {
    try {
      return this.React?.captureOwnerStack?.() ?? '';
    } catch {
      return '';
    }
  }

  /** Whether the element React is at work on was written by the output, not by a package of its own accord. */
  private fromOutput(): boolean {
    const line = this.owners().split('\n').find((l) => l.includes('phone:/') || (l.includes('node_modules') && !/react-native-(?:reanimated|gesture-handler)/.test(l)));
    return line === undefined || line.includes('phone:/');
  }

  // ---- running React

  /** Whether React is rendering a component right now. Effects and handlers are no part of that. */
  get rendering(): boolean {
    return this.React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.A?.getOwner() != null;
  }

  /** A callback to run later: on the thread that asked for it, its fault kept instead of thrown into nowhere. */
  private carry(run: () => void): { run: () => void; quiet: boolean } {
    const quiet = this.thread === 'ui';
    return {
      quiet,
      run: () => {
        try {
          if (quiet) this.worklet(run);
          else run();
        } catch (error) {
          this.fail(error);
        }
      },
    };
  }

  /** Does something as React expects its tests to, waits until all that follows from it has happened, and reports faults. */
  async act(work: () => unknown): Promise<void> {
    const run = async (task: () => unknown): Promise<void> => {
      try {
        await this.React.act(async () => {
          const result = task();
          // a handler's promise may wait for the clock, so it is watched and not waited for
          if (typeof result === 'object' && result !== null && 'then' in result) (result as PromiseLike<unknown>).then(undefined, (e: unknown) => this.fail(e));
          // a turn of Node's own loop: every promise that can go on without the clock has gone on by then
          await new Promise((next) => setImmediate(next));
        });
      } catch (error) {
        this.fail(error);
      }
      this.rethrow();
    };
    await run(work);
    // what native answers with: focus events, scroll events, the size of new views
    for (let round = 0; round < 50; round++) {
      const next = this.queue.splice(0);
      const measured = next.length ? [] : this.measured();
      if (!next.length && !measured.length) return;
      await run(() => [...next, ...measured].forEach((task) => this.handle(task)));
    }
    throw new RenderError('thrown', 'The component never settles: every layout or focus event causes another one.');
  }

  private rethrow(): void {
    const { fault } = this;
    this.fault = null;
    if (fault) throw fault;
  }

  /** Runs a handler of the component. Its promise, if it gives one, is watched for a rejection. */
  handle(work: () => unknown): void {
    const result = work();
    if (typeof result === 'object' && result !== null && 'then' in result) (result as PromiseLike<unknown>).then(undefined, (e: unknown) => this.fail(e));
  }

  /** Something native does after the code that asked for it has finished. */
  soon(work: () => unknown): void {
    this.queue.push(work);
  }

  /** Runs a worklet, as the UI thread would. */
  worklet<T>(work: () => T): T {
    const before = this.thread;
    this.thread = 'ui';
    try {
      return work();
    } finally {
      this.thread = before;
    }
  }

  async advance(ms: number): Promise<void> {
    await this.clock.advance(ms, (work, quiet) => {
      if (!quiet) return this.act(work);
      try {
        work();
      } catch (error) {
        this.fail(error);
      }
      this.rethrow();
      return this.queue.length ? this.act(() => {}) : undefined;
    });
  }

  async show(element: unknown): Promise<void> {
    await this.act(() => {
      this.renderer.render(this.React.createElement(this.top, null, element), 1, null, true, {
        onCaughtError: (error: unknown, { componentStack, errorBoundary }: { componentStack?: string; errorBoundary: unknown }) => {
          if (errorBoundary instanceof this.top) this.fail(error, componentStack);
          else this.log.push({ level: 'warn', text: `An error boundary caught: ${messageOfThrown(error)}` });
        },
        onRecoverableError: (error: unknown) => this.log.push({ level: 'warn', text: `React recovered from: ${messageOfThrown(error)}` }),
      });
    });
  }

  async stop(): Promise<void> {
    await this.act(() => this.renderer.stopSurface(1));
  }

  // ---- native views

  /**
   * A native view for a stand-in to return. Its props are held to the component's own table (props.ts): a value of the
   * wrong kind throws, as it crashes on a phone; a prop React Native does not have is noted and dropped, as it is there.
   */
  view(view: string, meta: ViewMeta, table: ReadonlyMap<string, PropKind>, props: Props, children?: unknown): unknown {
    const kind = meta.$kind;
    if (this.React.use(this.canvas)) throw new RenderError('element', `<${kind}> stands inside a <Canvas>, where only the elements of @shopify/react-native-skia are drawn.`);
    const given: Props = { ...meta };
    for (const [name, value] of Object.entries(props)) {
      if (name === 'children') continue;
      const rule = table.get(name);
      if (name === 'ref' || name === 'key' || name.startsWith('$')) given[name] = value;
      else if (!rule) {
        if (value !== undefined && !this.ignored.has(`${kind} ${name}`) && this.fromOutput()) this.ignored.add(`${kind} ${name}`);
      } else if (rule.kinds.has('style')) given[name] = this.checkedStyle(`<${kind}>`, name, value);
      else {
        const problem = kindProblem(rule, value);
        if (problem) throw new RenderError('prop', `${name} of <${kind}> is ${problem}.`);
        given[name] = value;
      }
    }
    return Array.isArray(children) ? this.React.createElement(view, given, ...(children as unknown[])) : this.React.createElement(view, given, children);
  }

  private checkedStyle(where: string, prop: string, style: unknown): unknown {
    for (const part of styleParts(style)) {
      if (typeof part !== 'object' || part === null) throw new RenderError('prop', `The ${prop} of ${where} is wrong: ${typeof part === 'string' ? `'${part}'` : typeof part} is no style object.`);
      if ('viewDescriptors' in part) throw new RenderError('prop', `The ${prop} of ${where} is an animated style, which plays only on an animated component (Animated.View, or createAnimatedComponent).`);
      if (isLive(part)) continue;
      this.checkStyle(where, part as Record<string, unknown>);
    }
    return style;
  }

  checkStyle(where: string, style: Record<string, unknown>): void {
    // the states of a property (`{ default, ':active' }`) are each a value of it
    const flat = resolveStyle(style);
    checkStyle(where, flat, (property) => this.ignored.add(`${where.replace(/[<>]/g, '')} style.${property}`));
    const states = resolveStyle(style, { pressed: true, focused: true });
    checkStyle(where, states, () => {});
  }

  /** The style a view has at this moment. */
  styleOf(node: HostNode): Record<string, unknown> {
    const style = resolveStyle(node.props['style'], { pressed: this.pressed.has(node.tag), focused: this.focused === node.tag });
    // a written value stays until React gives the view another one for the same property
    for (const [name, { value, given }] of this.styles.get(node.tag) ?? []) if (JSON.stringify(style[name]) === given) style[name] = value;
    checkStyle(`<${String(node.props['$kind'] ?? node.view)}>`, style, () => {});
    return style;
  }

  /** The props a view has at this moment, the animated ones as they are now. */
  propsOf(node: HostNode): Props {
    const live = node.props['$live'];
    const props = typeof live === 'function' ? { ...node.props, ...((live as () => Props)()) } : node.props;
    const told = [...(this.told.get(node.tag) ?? [])].filter(([name, { given }]) => same(node.props[name], given));
    return told.length ? { ...props, ...Object.fromEntries(told.map(([name, { value }]) => [name, value])) } : props;
  }

  element(node: HostNode): object {
    return elementOf(this.host, this.needs, node);
  }

  // ---- size and place

  /**
   * Where a view is. There is no layout engine here, so this is no measurement: the test's own `layout` answers first,
   * then a width or height the style writes as a number or a percentage, then the width of the view around it and 40
   * points of height. Every view starts at its own left and top.
   */
  frameOf(node: HostNode): Frame {
    const at = this.host.find(node.tag);
    const around = at?.around.at(-1);
    const outer = around ? this.frameOf(around) : { x: 0, y: 0, ...this.settings.window };
    const style = resolveStyle(node.props['style']);
    const size = (value: unknown, whole: number): number | null => (typeof value === 'number' ? value : typeof value === 'string' && /^[\d.]+%$/.test(value) ? (Number(value.slice(0, -1)) / 100) * whole : null);
    const own = { x: outer.x + (size(style['left'], outer.width) ?? 0), y: outer.y + (size(style['top'], outer.height) ?? 0), width: size(style['width'], outer.width) ?? outer.width, height: size(style['height'], outer.height) ?? 40 };
    return { ...own, ...this.layout?.(node) };
  }

  /** The onLayout calls due: a view that is new, or has another size than it was last told. */
  private measured(): (() => unknown)[] {
    const due: (() => unknown)[] = [];
    for (const { node } of this.host.walk()) {
      const { onLayout } = node.props;
      if (typeof onLayout !== 'function') continue;
      const layout = this.frameOf(node);
      const seen = JSON.stringify(layout);
      if (this.layouts.get(node.tag) === seen) continue;
      this.layouts.set(node.tag, seen);
      due.push(() => (onLayout as (e: object) => unknown)(this.event(node, { layout })));
    }
    return due;
  }

  /**
   * A native event: what a phone puts in it, under `nativeEvent`, and nothing a browser's event has. One that says its
   * target goes to every view on its way up, and `nativeEvent` is the same object for all of them.
   */
  event(node: HostNode, nativeEvent: Record<string, unknown>, target: HostNode = node, way: Stops = stoppable()): Record<string, unknown> {
    const element = this.element(node);
    return { nativeEvent: 'target' in nativeEvent ? nativeEvent : { target: node.tag, ...nativeEvent }, currentTarget: element, target: target === node ? element : this.element(target), bubbles: true, cancelable: true, eventPhase: 0, isTrusted: true, timeStamp: this.clock.elapsed, type: null, ...way, defaultPrevented: way.isDefaultPrevented() };
  }

  /** Calls a handler prop of a view, when it has one. `way`: what the listeners of one event share as it goes up. `target`: the view the event began on, when it is on its way up from there. */
  tell(node: HostNode, prop: string, nativeEvent: Record<string, unknown>, target?: HostNode, way?: Stops): void {
    const now = this.host.find(node.tag)?.node ?? node;
    const handler = now.props[prop];
    if (typeof handler === 'function') this.handle(() => (handler as (e: object) => unknown)(this.event(now, nativeEvent, target, way)));
  }

  // ---- what elements are told to do

  private command(node: HostNode, name: string, args: unknown[]): void {
    if (name === 'focus') this.soon(() => this.focus(node));
    else if (name === 'blur') this.soon(() => this.blur(node));
    else if (name === 'isFocused') (args[0] as (is: boolean) => void)(this.focused === node.tag);
    else if (name === 'clear') this.inputs.set(node.tag, { text: '' });
    else if (name === 'scrollTo') {
      const { x = 0, y = 0 } = args[0] as { x?: number; y?: number };
      this.soon(() => this.scrollTo(node, x, y));
    } else if (name === 'setNativeProps') this.written(node, args[0] as Record<string, unknown>);
    else this.called('element', name, args);
  }

  /** What `setNativeProps` wrote to a view, and the value React had given it then. */
  private readonly styles = new Map<number, Map<string, { value: unknown; given: string | undefined }>>();

  /** The same for props that are no style, as the shapes of an SVG are told. */
  private readonly told = new Map<number, Map<string, { value: unknown; given: unknown }>>();

  private written(node: HostNode, { style, ...props }: Record<string, unknown>): void {
    const told = this.told.get(node.tag) ?? new Map<string, { value: unknown; given: unknown }>();
    for (const [name, value] of Object.entries(props)) told.set(name, { value, given: node.props[name] });
    this.told.set(node.tag, told);
    if (style === undefined) return;
    const own = resolveStyle(node.props['style'], { pressed: false, focused: false });
    const all = this.styles.get(node.tag) ?? new Map<string, { value: unknown; given: string | undefined }>();
    for (const [name, value] of Object.entries(resolveStyle(style, { pressed: false, focused: false }))) all.set(name, { value, given: JSON.stringify(own[name]) });
    this.styles.set(node.tag, all);
  }

  focus(node: HostNode): void {
    if (this.focused === node.tag) return;
    const before = this.focused === null ? null : this.host.find(this.focused)?.node;
    if (before) this.blur(before);
    this.focused = node.tag;
    this.tell(node, 'onFocus', {});
    if (/TextInput/.test(node.view)) this.emit('keyboardDidShow', { endCoordinates: { height: 300, screenX: 0, screenY: this.settings.window.height - 300, width: this.settings.window.width }, duration: 250, easing: 'keyboard' });
  }

  blur(node: HostNode): void {
    if (this.focused !== node.tag) return;
    this.focused = null;
    this.tell(node, 'onEndEditing', { text: this.textOf(node) });
    this.tell(node, 'onBlur', {});
    if (/TextInput/.test(node.view)) this.emit('keyboardDidHide', { endCoordinates: { height: 0, screenX: 0, screenY: this.settings.window.height, width: this.settings.window.width }, duration: 250, easing: 'keyboard' });
  }

  scrollTo(node: HostNode, x: number, y: number): void {
    this.scroll.set(node.tag, { x, y });
    this.emit('scrolled', { element: this.element(node), x, y });
    const frame = this.frameOf(node);
    this.tell(node, 'onScroll', { contentOffset: { x, y }, contentSize: { width: frame.width, height: frame.height }, layoutMeasurement: { width: frame.width, height: frame.height }, contentInset: { top: 0, left: 0, bottom: 0, right: 0 }, zoomScale: 1, velocity: { x: 0, y: 0 } });
  }

  /** What an input shows: what React says it holds, else what was typed, else what it began with. */
  textOf(node: HostNode): string {
    // `text` is how Reanimated writes into an input without React
    const { value, defaultValue, text } = this.propsOf(node);
    return typeof text === 'string' ? text : typeof value === 'string' ? value : (this.inputs.get(node.tag)?.text ?? (typeof defaultValue === 'string' ? defaultValue : ''));
  }

  // ---- the phone's own events (the keyboard, the back button, a rotation)

  listen(event: string, listener: (value: never) => void): { remove: () => void } {
    const all = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, all);
    all.add(listener);
    return { remove: () => void all.delete(listener) };
  }

  /** Tells the listeners of an event, newest last. */
  emit(event: string, value: unknown): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) this.handle(() => (listener as (v: unknown) => unknown)(value));
  }

  listenersOf(event: string): ((value: never) => unknown)[] {
    return [...(this.listeners.get(event) ?? [])];
  }
}

/** Whether React gives a prop the value it had: a list or an object made anew with the same in it counts as that. */
const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** What the listeners of one event tell each other as it goes from the innermost view out: prevented, and not to go on. */
export interface Stops {
  preventDefault(): void;
  isDefaultPrevented(): boolean;
  stopPropagation(): void;
  isPropagationStopped(): boolean;
  persist(): void;
}

/** What a handler tells its event, which React Native's own event keeps for the handlers after it. */
export function stoppable(): Stops {
  let isStopped = false;
  let isPrevented = false;
  return {
    preventDefault(this: { defaultPrevented?: boolean }) {
      this.defaultPrevented = true;
      isPrevented = true;
    },
    isDefaultPrevented: () => isPrevented,
    stopPropagation: () => void (isStopped = true),
    isPropagationStopped: () => isStopped,
    persist: () => {},
  };
}
