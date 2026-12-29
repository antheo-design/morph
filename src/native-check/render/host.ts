import { boxOf, lengthOf, linesOf, pointAlong, type Point } from './stand-ins/shape-line.js';
import { RenderError } from './errors.js';
import type { Props } from './react.js';

/** One native view, as the renderer made it. React never changes one: a new version replaces it. */
export interface HostNode {
  /** the same for every version of one view */
  tag: number;
  /** the native name (`RCTView`), or `RCTRawText` for a string */
  view: string;
  props: Props;
  children: HostNode[];
  /** React's own record of the view, which always leads to its newest version */
  handle: { stateNode?: { node?: HostNode } };
  /** hidden by React itself (a suspended or inactive part of the tree) */
  hidden: boolean;
}

/** A view in the tree, and the views around it, outermost first. */
export interface At {
  node: HostNode;
  around: readonly HostNode[];
}

export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the props of a view become on their way to native: all of them, or the one that hides it. */
interface Payload {
  hide: boolean;
  props: Props;
}

const HIDES = { style: { display: 'none' } };
const DISPLAY_NONE = (props: Props): boolean => Object.keys(props).length === 1 && JSON.stringify(props) === JSON.stringify(HIDES);

/** What the host asks of the phone around it. */
export interface HostNeeds {
  /** where a view is; there is no layout engine, so this is what the test or the style says */
  frameOf: (node: HostNode) => Frame;
  /** a method of an element was called that does something on a phone: focus, scrollTo */
  command: (node: HostNode, name: string, args: unknown[]) => void;
  scrolled: (node: HostNode) => { x: number; y: number };
}

/**
 * The native side of React Native's own renderer (ReactFabric): it takes the views React makes and keeps the newest tree.
 * Using the real renderer keeps its rules real: which host element text may stand in, when effects run, what a ref holds.
 */
export class Host {
  root: HostNode[] = [];
  /** goes up with every change React commits */
  version = 0;

  constructor(private readonly needs: HostNeeds) {}

  /** `react-native/react-private-interface`, the module ReactFabric talks to native through. */
  privateInterface(): Record<string, unknown> {
    const node = (tag: number, view: string, props: Props, handle: HostNode['handle']): HostNode => ({ tag, view, props, children: [], handle, hidden: false });
    const changed = (before: HostNode, payload: Payload): HostNode => ({ ...before, children: before.children, hidden: payload.hide, props: payload.hide ? before.props : payload.props });
    const fabricUIManager = {
      createNode: (tag: number, view: string, _root: number, given: Payload | Props, handle: HostNode['handle']) => node(tag, view, view === 'RCTRawText' ? (given as Props) : (given as Payload).props, handle),
      cloneNodeWithNewChildren: (before: HostNode) => ({ ...before, children: [] }),
      cloneNodeWithNewProps: (before: HostNode, payload: Payload) => ({ ...changed(before, payload), children: [...before.children] }),
      cloneNodeWithNewChildrenAndProps: (before: HostNode, payload: Payload) => ({ ...changed(before, payload), children: [] }),
      appendChild: (parent: HostNode, child: HostNode) => {
        parent.children.push(child);
        return parent;
      },
      createChildSet: () => [] as HostNode[],
      appendChildToSet: (set: HostNode[], child: HostNode) => void set.push(child),
      completeRoot: (_root: number, set: HostNode[]) => {
        this.root = set;
        this.version++;
      },
      registerEventHandler: () => {},
      setIsJSResponder: () => {},
      dispatchCommand: (target: HostNode, name: string, args: unknown[]) => this.needs.command(target, name, args),
      measure: (target: HostNode, done: (...frame: number[]) => void) => {
        const f = this.needs.frameOf(target);
        done(0, 0, f.width, f.height, f.x, f.y);
      },
    };
    return {
      fabricUIManager,
      ReactNativeViewConfigRegistry: {
        customBubblingEventTypes: {},
        customDirectEventTypes: {},
        get: (view: string) => {
          if (/^[a-z]/.test(view)) throw new RenderError('element', `<${view}> is a web element. React Native has none by that name and crashes: use one of its own components.`);
          return { uiViewClassName: view, validAttributes: {}, bubblingEventTypes: {}, directEventTypes: {} };
        },
      },
      ReactFiberErrorDialog: { showErrorDialog: () => false },
      ReactNativeFeatureFlags: new Proxy({}, { get: () => () => false }),
      RawEventEmitter: { emit: () => {} },
      createAttributePayload: (props: Props): Payload => ({ hide: DISPLAY_NONE(props), props }),
      diffAttributePayloads: (before: Props, after: Props): Payload | null => (before === after ? null : { hide: false, props: after }),
      deepFreezeAndThrowOnMutationInDev: () => {},
      dispatchNativeEvent: () => {},
      createPublicInstance: (_tag: number, config: { uiViewClassName: string }, handle: HostNode['handle']) => makeElement(this, this.needs, config.uiViewClassName, handle),
      createPublicRootInstance: () => null,
      createPublicTextInstance: () => null,
      getInternalInstanceHandleFromPublicInstance: (element: NativeInstance) => element[HANDLE],
      getNativeTagFromPublicInstance: (element: NativeInstance) => element[HANDLE].stateNode?.node?.tag,
      getNodeFromPublicInstance: (element: NativeInstance) => element[HANDLE].stateNode?.node,
    };
  }

  /** Every view in the tree with the views around it, outermost first. */
  *walk(nodes: readonly HostNode[] = this.root, around: readonly HostNode[] = []): Generator<At> {
    const levels = [{ nodes, around, next: 0 }];
    for (let level = levels.at(-1); level; level = levels.at(-1)) {
      const node = level.nodes[level.next++];
      if (!node) {
        levels.pop();
        continue;
      }
      yield { node, around: level.around };
      if (node.children.length) levels.push({ nodes: node.children, around: [...level.around, node], next: 0 });
    }
  }

  /** The newest version of a view, and what is around it; null when it is gone. */
  find(tag: number): At | null {
    return this.places().get(tag) ?? null;
  }

  /** Which of two views of the tree comes first. */
  isBefore(one: HostNode, other: HostNode): boolean {
    for (const tag of this.places().keys()) if (tag === one.tag || tag === other.tag) return tag === one.tag;
    return false;
  }

  /**
   * Every view by its tag, in the order of the tree. React changes no tree it has handed over, it hands over another, so
   * this holds until then. Effects ask where views are many times between two trees: a search each time made one draw of
   * a large table take minutes.
   */
  private places(): Map<number, At> {
    if (this.indexed?.root !== this.root) this.indexed = { root: this.root, at: new Map([...this.walk()].map((at) => [at.node.tag, at])) };
    return this.indexed.at;
  }
  private indexed: { root: HostNode[]; at: Map<number, At> } | null = null;
}

/** where React Native keeps it too, and where Reanimated reads it */
const HANDLE = '__internalInstanceHandle';

/** The text a view holds, its strings joined as they are drawn. */
export function rawText(node: HostNode): string {
  return node.view === 'RCTRawText' ? String(node.props['text']) : node.children.map(rawText).join('');
}

/**
 * What a ref of a native element holds: the members React Native 0.88 gives it (ReactNativeElement and the read-only DOM
 * classes under it) and no others. Reading `style` gives undefined, and setting `scrollTop` throws, as on a phone.
 */
class NativeInstance {
  readonly [HANDLE]: HostNode['handle'];
  readonly #host: Host;
  readonly #needs: HostNeeds;

  constructor(host: Host, needs: HostNeeds, handle: HostNode['handle']) {
    this[HANDLE] = handle;
    this.#host = host;
    this.#needs = needs;
  }

  /** The newest version of this view in the tree, or null once it is gone. */
  #at(): { node: HostNode; around: readonly HostNode[] } | null {
    const tag = this[HANDLE].stateNode?.node?.tag;
    return tag === undefined ? null : this.#host.find(tag);
  }
  protected frame(): Frame {
    const at = this.#at();
    return at ? this.#needs.frameOf(at.node) : { x: 0, y: 0, width: 0, height: 0 };
  }
  #scroll(): { x: number; y: number } {
    const at = this.#at();
    return at ? this.#needs.scrolled(at.node) : { x: 0, y: 0 };
  }
  #element(node: HostNode | undefined): NativeInstance | null {
    if (!node || node.view === 'RCTRawText') return null;
    const element = makeElement(this.#host, this.#needs, node.view, node.handle);
    // in the tree stands the view, not the component of react-native-svg that a ref gets
    return element instanceof SvgInstance ? element.root : element;
  }
  #kin(): NativeInstance[] {
    return (this.#at()?.node.children ?? []).flatMap((n) => this.#element(n) ?? []);
  }
  protected seen(): HostNode | null { return this.#at()?.node ?? null; }
  protected do(name: string, args: unknown[] = []): void {
    const at = this.#at();
    if (at) this.#needs.command(at.node, name, args);
  }

  blur(): void { this.do('blur'); }
  focus(): void { this.do('focus'); }
  measure(done: (x: number, y: number, width: number, height: number, pageX: number, pageY: number) => void): void {
    const f = this.frame();
    if (this.#at()) done(0, 0, f.width, f.height, f.x, f.y);
  }
  measureInWindow(done: (x: number, y: number, width: number, height: number) => void): void {
    const f = this.frame();
    if (this.#at()) done(f.x, f.y, f.width, f.height);
  }
  measureLayout(from: NativeInstance, done: (x: number, y: number, width: number, height: number) => void, failed?: () => void): void {
    if (!this.#at() || !(from instanceof NativeInstance) || !from.#at()) return failed?.();
    const f = this.frame();
    const g = from.frame();
    done(f.x - g.x, f.y - g.y, f.width, f.height);
  }
  setNativeProps(props: Props): void { this.do('setNativeProps', [props]); }

  get offsetWidth(): number { return Math.round(this.frame().width); }
  get offsetHeight(): number { return Math.round(this.frame().height); }
  get offsetLeft(): number { return Math.round(this.frame().x); }
  get offsetTop(): number { return Math.round(this.frame().y); }
  get offsetParent(): NativeInstance | null { return this.parentElement; }
  get clientWidth(): number { return Math.round(this.frame().width); }
  get clientHeight(): number { return Math.round(this.frame().height); }
  get clientLeft(): number { return 0; }
  get clientTop(): number { return 0; }
  get scrollWidth(): number { return Math.round(this.frame().width); }
  get scrollHeight(): number { return Math.round(this.frame().height); }
  get scrollLeft(): number { return this.#scroll().x; }
  get scrollTop(): number { return this.#scroll().y; }
  getBoundingClientRect(): Frame & { left: number; top: number; right: number; bottom: number } {
    const f = this.frame();
    return { ...f, left: f.x, top: f.y, right: f.x + f.width, bottom: f.y + f.height };
  }

  get id(): string { return String(this.#at()?.node.props['id'] ?? this.#at()?.node.props['nativeID'] ?? ''); }
  get tagName(): string { return `RN:${(this.#at()?.node.view ?? '').replace(/^RCT/, '')}`; }
  get nodeName(): string { return this.tagName; }
  get nodeType(): number { return 1; }
  get nodeValue(): null { return null; }
  get textContent(): string { return this.#at() ? rawText((this.#at() as { node: HostNode }).node) : ''; }
  get isConnected(): boolean { return this.#at() !== null; }
  get parentElement(): NativeInstance | null {
    const around = this.#element(this.#at()?.around.at(-1));
    return around instanceof ScrollInstance ? around.getInnerViewRef() : around;
  }
  get parentNode(): NativeInstance | null { return this.parentElement; }
  get children(): NativeInstance[] { return this.#kin(); }
  get childNodes(): NativeInstance[] { return this.#kin(); }
  get childElementCount(): number { return this.#kin().length; }
  get firstChild(): NativeInstance | null { return this.#kin()[0] ?? null; }
  get lastChild(): NativeInstance | null { return this.#kin().at(-1) ?? null; }
  get firstElementChild(): NativeInstance | null { return this.firstChild; }
  get lastElementChild(): NativeInstance | null { return this.lastChild; }
  get nextElementSibling(): NativeInstance | null { return this.#beside(1); }
  get previousElementSibling(): NativeInstance | null { return this.#beside(-1); }
  get nextSibling(): NativeInstance | null { return this.#beside(1); }
  get previousSibling(): NativeInstance | null { return this.#beside(-1); }
  #beside(step: number): NativeInstance | null {
    const kin = this.parentElement?.children ?? [];
    const at = kin.indexOf(this);
    return at < 0 ? null : (kin[at + step] ?? null);
  }
  hasChildNodes(): boolean { return this.#kin().length > 0; }
  contains(other: unknown): boolean {
    if (!(other instanceof NativeInstance)) return false;
    const at = other.#at();
    const tag = this.#at()?.node.tag;
    return !!at && (at.node.tag === tag || at.around.some((n) => n.tag === tag));
  }
  /** Which of two elements comes first, in the numbers of the DOM. */
  compareDocumentPosition(other: NativeInstance): number {
    if (other === this) return 0;
    const [own, its] = [this.#at(), other.#at()];
    if (!own || !its) return 1;
    if (this.contains(other)) return 16 + 4;
    if (other.contains(this)) return 8 + 2;
    return this.#host.isBefore(own.node, its.node) ? 4 : 2;
  }
  /** The document an element is in: it knows the ids in it, the first of two that are the same. */
  get ownerDocument(): { getElementById(id: string): NativeInstance | null } | null {
    if (!this.#at()) return null;
    return {
      getElementById: (id) => {
        for (const { node } of this.#host.walk()) if (id && (node.props['id'] ?? node.props['nativeID']) === id) return this.#element(node);
        return null;
      },
    };
  }
  getRootNode(): NativeInstance { return this.parentElement?.getRootNode() ?? this; }
  hasPointerCapture(): boolean { return false; }
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
}

/** The ref of a TextInput does a little more. */
class TextInputInstance extends NativeInstance {
  clear(): void { this.do('clear'); }
  isFocused(): boolean {
    let focused = false;
    this.do('isFocused', [(is: boolean) => (focused = is)]);
    return focused;
  }
  setSelection(start: number, end: number): void { this.do('setSelection', [start, end]); }
  getNativeRef(): NativeInstance { return this; }
}

/** The box a ScrollView puts around its children: at least as large as what is seen of it, and as all of them. */
class ScrollContent extends NativeInstance {
  readonly #scroller: ScrollInstance;
  constructor(host: Host, needs: HostNeeds, scroller: ScrollInstance) {
    super(host, needs, scroller[HANDLE]);
    this.#scroller = scroller;
  }
  protected override frame(): Frame {
    const seen = super.frame();
    const inside = this.children.map((child) => child.getBoundingClientRect());
    return { ...seen, width: Math.max(seen.width, ...inside.map((f) => f.right - seen.x)), height: Math.max(seen.height, ...inside.map((f) => f.bottom - seen.y)) };
  }
  override get parentElement(): NativeInstance { return this.#scroller; }
}

/** The ref of a ScrollView, and of the lists that are one. */
class ScrollInstance extends NativeInstance {
  readonly #content: ScrollContent;
  constructor(host: Host, needs: HostNeeds, handle: HostNode['handle']) {
    super(host, needs, handle);
    this.#content = new ScrollContent(host, needs, this);
  }
  scrollTo(to?: { x?: number; y?: number; animated?: boolean } | number, x?: number): void { this.do('scrollTo', [typeof to === 'number' ? { y: to, x: x ?? 0 } : (to ?? { x: 0, y: 0 })]); }
  scrollToEnd(options?: { animated?: boolean }): void { this.do('scrollToEnd', [options ?? {}]); }
  scrollToOffset(to: { offset: number; animated?: boolean }): void { this.do('scrollTo', [{ y: to.offset, x: 0 }]); }
  scrollToIndex(to: { index: number }): void { this.do('scrollToIndex', [to]); }
  scrollToItem(to: { item: unknown }): void { this.do('scrollToItem', [to]); }
  flashScrollIndicators(): void {}
  getScrollResponder(): ScrollInstance { return this; }
  getScrollableNode(): ScrollInstance { return this; }
  getInnerViewRef(): NativeInstance { return this.#content; }
  getNativeScrollRef(): NativeInstance { return this; }
}

/** One element per view, so `===` holds between a ref, `currentTarget` and a parent. */
const elements = new WeakMap<object, NativeInstance>();

/** The ref of an `<Svg>` is react-native-svg's own component, which holds its view as `root`. */
class SvgInstance extends NativeInstance {
  readonly root: NativeInstance;
  constructor(host: Host, needs: HostNeeds, handle: HostNode['handle']) {
    super(host, needs, handle);
    this.root = new NativeInstance(host, needs, handle);
  }
}

/** The ref of a shape: react-native-svg's component too, which can also be asked what is drawn. */
class ShapeInstance extends SvgInstance {
  #lines(): Point[][] {
    const node = this.seen();
    return node ? linesOf(String(node.props['$kind']), node.props) : [];
  }
  getTotalLength(): number { return lengthOf(this.#lines()); }
  getPointAtLength(far: number): Point { return pointAlong(this.#lines(), far); }
  getBBox(): Frame { return boxOf(this.#lines()); }
}

function makeElement(host: Host, needs: HostNeeds, view: string, handle: HostNode['handle']): NativeInstance {
  // both of React's records of a view share this object
  const key = (handle as { stateNode?: { canonical?: object } }).stateNode?.canonical ?? handle;
  let element = elements.get(key);
  if (!element) {
    const Kind = /TextInput/.test(view) ? TextInputInstance : /Scroll/.test(view) ? ScrollInstance : view === 'RNSVGSvgView' ? SvgInstance : view.startsWith('RNSVG') ? ShapeInstance : NativeInstance;
    elements.set(key, (element = new Kind(host, needs, handle)));
  }
  return element;
}

/** The element a handler is given as `currentTarget`. */
export const elementOf = (host: Host, needs: HostNeeds, node: HostNode): object => makeElement(host, needs, node.view, node.handle);
export type { NativeInstance };

/** `HTMLElement` and the classes under it: every element is an instance of them, and code cannot make one, as in React Native. */
export function elementClass(name: 'Node' | 'Element' | 'HTMLElement'): object {
  const made = { [name]: function (): never { throw new TypeError(`Failed to construct '${name}': Nodes cannot be imperatively created in React Native`); } }[name] as unknown as { prototype: object };
  made.prototype = NativeInstance.prototype;
  return made;
}
