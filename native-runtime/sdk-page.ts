import { AccessibilityInfo, BackHandler, I18nManager, type HostInstance } from 'react-native';
import { keyEvent, syntheticEvent } from './element-events';

/**
 * What stands in for the page where a component's behaviour is written against one (UI SDK): an element for each part,
 * and a document and a window around them. A part's element is a stand-in for its native view. It answers what it can
 * from the view and from the attributes the part was drawn with; what is written to it draws the part again; and what
 * has no meaning on a phone does nothing.
 */

declare global {
  // a project that knows a browser's types has all of these: this only says that there are such names
  /* eslint-disable @typescript-eslint/no-empty-object-type */
  interface Window {}
  interface CSSStyleDeclaration {}
  /* eslint-enable @typescript-eslint/no-empty-object-type */
}

/** What an event stands for: the web event React's handlers were given, which hears that it was prevented. */
interface Source {
  preventDefault?(): void;
  stopPropagation?(): void;
  readonly defaultPrevented?: boolean;
  readonly [field: string]: unknown;
}

/** The fields of a browser's event that are passed on when the one it stands for has them. */
const FIELDS = ['key', 'code', 'keyCode', 'repeat', 'clientX', 'clientY', 'pageX', 'pageY', 'screenX', 'screenY', 'offsetX', 'offsetY', 'movementX', 'movementY', 'pointerId', 'pointerType', 'isPrimary', 'pressure', 'button', 'buttons', 'detail', 'altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const;

/** Runs a job when what runs now is done, before anything else. */
export const soon = (job: () => void): void => void Promise.resolve().then(job);

/** An event as the browser gives it to a listener. */
export class PageEvent {
  readonly bubbles = true;
  readonly cancelable = true;
  readonly isTrusted = true;
  readonly isComposing = false;
  readonly relatedTarget = null;
  readonly timeStamp = Date.now();
  currentTarget: unknown = null;
  private readonly source: Source | null;
  private isPrevented = false;
  isStopped = false;
  isOver = false;

  constructor(
    readonly type: string,
    readonly target: PageTarget | null,
    source: object | null = null,
  ) {
    this.source = source as Source | null;
    for (const name of FIELDS) if (this.source?.[name] !== undefined) Object.defineProperty(this, name, { value: this.source[name], enumerable: true });
  }

  get defaultPrevented(): boolean {
    return this.isPrevented || !!this.source?.defaultPrevented;
  }
  preventDefault(): void {
    this.isPrevented = true;
    this.source?.preventDefault?.();
  }
  stopPropagation(): void {
    this.isStopped = true;
    this.source?.stopPropagation?.();
  }
  stopImmediatePropagation(): void {
    this.isOver = true;
    this.stopPropagation();
  }
  getModifierState(): boolean {
    return false;
  }
  composedPath(): unknown[] {
    return [...pathOf(this.target), page, view];
  }
}

type Listener = ((event: never) => unknown) | { handleEvent(event: never): unknown };
type Options = boolean | { capture?: boolean; once?: boolean; passive?: boolean; signal?: unknown };

interface Entry {
  type: string;
  listener: Listener;
  capture: boolean;
  once: boolean;
}

const captures = (options?: Options): boolean => (typeof options === 'object' ? !!options.capture : !!options);

/** Something listeners are added to. */
export class PageTarget {
  private entries: Entry[] = [];

  addEventListener(type: string, listener: Listener | null | undefined, options?: Options): void {
    const capture = captures(options);
    if (!listener || this.entries.some((e) => e.type === type && e.listener === listener && e.capture === capture)) return;
    const { once = false, signal } = typeof options === 'object' ? options : {};
    const abort = signal as { aborted: boolean; addEventListener(type: string, then: () => void): void } | undefined;
    if (abort?.aborted) return;
    abort?.addEventListener('abort', () => this.removeEventListener(type, listener, options));
    this.entries.push({ type, listener, capture, once });
    this.listenersChanged(type);
  }

  removeEventListener(type: string, listener: Listener | null | undefined, options?: Options): void {
    const capture = captures(options);
    const left = this.entries.filter((e) => e.type !== type || e.listener !== listener || e.capture !== capture);
    if (left.length === this.entries.length) return;
    this.entries = left;
    this.listenersChanged();
  }

  dispatchEvent(event: { readonly type: string; readonly defaultPrevented?: boolean }): boolean {
    const sent = event instanceof PageEvent ? event : new PageEvent(event.type, this, event);
    sendIn(sent, this);
    sendOut(sent);
    return !sent.defaultPrevented;
  }

  /** whether anything here listens for one of these */
  listens(...types: string[]): boolean {
    return this.entries.some((e) => types.includes(e.type));
  }

  /** Runs the listeners of one phase. */
  hear(event: PageEvent, capture: boolean): void {
    for (const entry of this.entries.filter((e) => e.type === event.type && e.capture === capture)) {
      if (event.isOver) return;
      if (!this.entries.includes(entry)) continue;
      if (entry.once) this.removeEventListener(entry.type, entry.listener, entry.capture);
      event.currentTarget = this;
      if (typeof entry.listener === 'function') entry.listener.call(this, event as never);
      else entry.listener.handleEvent(event as never);
    }
  }

  /** `added`: what a new listener listens for; nothing when one was taken away */
  protected listenersChanged(_added?: string): void {}
}

/** An element and those around it, from the inside out. */
function pathOf(target: PageTarget | null): PageTarget[] {
  const path: PageTarget[] = [];
  for (let at: PageTarget | null = target; at; at = at instanceof PageElement ? at.parentElement : null) path.push(at);
  return path;
}

/** An event's way through listeners that code added: from the window in to the element, and out again up to the document. `isTold`: the page heard it already. */
export function sendIn(event: PageEvent, to: PageTarget | null, isTold = false): void {
  const path = pathOf(to).filter((at) => at !== page && at !== view);
  for (const at of [...(isTold ? [] : [view, page]), ...[...path].reverse()]) if (!event.isStopped) at.hear(event, true);
  for (const at of path) if (!event.isStopped) at.hear(event, false);
}

/** The rest of it, past React's own handlers, which stand between an element and the document. */
export function sendOut(event: PageEvent): void {
  for (const at of [page, view]) if (!event.isStopped) at.hear(event, false);
}

/** What a part tells its element of itself. */
export interface Drawn {
  /** the web element it is */
  tag: string;
  /** the attributes it was drawn with, by their names in React */
  props: Readonly<Record<string, unknown>>;
  /** presses it, as a finger does */
  press: () => void;
  /** draws it again */
  changed: () => void;
  /** it is an element of React Native that the author wrote, whose own handlers are not among the props */
  isHost: boolean;
}

const inReact: Readonly<Record<string, string>> = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly', maxlength: 'maxLength', minlength: 'minLength' };
const dashed = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
/** Written as `disabled=""`: there or not there. */
const FLAGS: ReadonlySet<string> = new Set(['hidden', 'disabled', 'readonly', 'required', 'inert', 'checked', 'multiple']);

/** Written as a number, which a browser reads out of the attribute and React Native takes as one. */
const NUMBERS: ReadonlySet<string> = new Set(['maxlength', 'minlength', 'rows', 'cols', 'size', 'tabindex']);

/** An attribute as the prop of React that says the same. One that should be a number and is none says nothing. */
export function asProp(name: string, value: string): unknown {
  if (FLAGS.has(name)) return true;
  if (!NUMBERS.has(name)) return value;
  const number = Number.parseInt(value, 10);
  return Number.isNaN(number) || (number < 0 && name !== 'tabindex') ? undefined : number;
}

/** The declarations an element's own style holds, as `el.style` reads and writes them. */
class PageStyle {
  readonly declared = new Map<string, string>();
  constructor(private readonly changed: () => void) {}
  getPropertyValue(name: string): string {
    return this.declared.get(name) ?? '';
  }
  getPropertyPriority(): string {
    return '';
  }
  setProperty(name: string, value: string | null): void {
    if (value === null || value === '') return this.removeProperty(name);
    if (this.declared.get(name) === String(value)) return;
    this.declared.set(name, String(value));
    this.changed();
  }
  removeProperty(name: string): void {
    if (this.declared.delete(name)) this.changed();
  }
}

const styleOf = (changed: () => void): PageStyle & Record<string, unknown> =>
  new Proxy(new PageStyle(changed), {
    get: (style, name) => (typeof name === 'string' && !(name in style) ? style.getPropertyValue(dashed(name)) : Reflect.get(style, name, style)),
    set: (style, name, value) => {
      if (typeof name === 'string') style.setProperty(dashed(name), value === null ? null : String(value));
      return true;
    },
  }) as PageStyle & Record<string, unknown>;

interface FormCalls {
  requestSubmit(): void;
  submit(): void;
  reset(): void;
  checkValidity(): boolean;
  reportValidity(): boolean;
}

export class PageElement extends PageTarget {
  drawn: Drawn | null = null;
  /** attributes that were written to it, over those it was drawn with; null for one that was taken away */
  private readonly written = new Map<string, string | null>();
  private readonly told = (): void => this.drawn?.changed();
  private readonly declared = styleOf(this.told);
  private readonly data = new Proxy({} as Record<string, string | undefined>, {
    get: (_, name) => (typeof name === 'string' ? (this.getAttribute(`data-${dashed(name)}`) ?? undefined) : undefined),
    has: (_, name) => typeof name === 'string' && this.hasAttribute(`data-${dashed(name)}`),
    set: (_, name, value) => {
      if (typeof name === 'string') this.setAttribute(`data-${dashed(name)}`, String(value));
      return true;
    },
    deleteProperty: (_, name) => {
      if (typeof name === 'string') this.removeAttribute(`data-${dashed(name)}`);
      return true;
    },
  });
  private readonly names = {
    contains: (name: string): boolean => this.classes().includes(name),
    add: (...names: string[]): void => this.setAttribute('class', [...new Set([...this.classes(), ...names])].join(' ')),
    remove: (...names: string[]): void => this.setAttribute('class', this.classes().filter((c) => !names.includes(c)).join(' ')),
    toggle: (name: string, on = !this.classes().includes(name)): boolean => {
      this.names[on ? 'add' : 'remove'](name);
      return on;
    },
  };

  constructor(readonly node: HostInstance) {
    super();
  }

  private classes(): string[] {
    return (this.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  }

  // getters, as React Native's own element has some of these names: a field of them could not be set on what inherits from it
  get nodeType(): number {
    return 1;
  }
  get namespaceURI(): string {
    return 'http://www.w3.org/1999/xhtml';
  }
  get style(): PageStyle & Record<string, unknown> {
    return this.declared;
  }
  get dataset(): Record<string, string | undefined> {
    return this.data;
  }
  get classList(): { contains(name: string): boolean; add(...names: string[]): void; remove(...names: string[]): void; toggle(name: string, on?: boolean): boolean } {
    return this.names;
  }
  get localName(): string {
    return this.drawn?.tag ?? 'div';
  }
  get tagName(): string {
    return this.localName.toUpperCase();
  }
  get nodeName(): string {
    return this.tagName;
  }
  get ownerDocument(): PageDocument {
    return page;
  }
  get isConnected(): boolean {
    // the helper of a <dialog> is no view
    return (this.node as { isConnected?: boolean }).isConnected ?? page.parts.has(this);
  }

  getAttribute(name: string): string | null {
    const own = this.written.get(name);
    if (own !== undefined) return own;
    const value = this.drawn?.props[inReact[name] ?? name];
    if (value === undefined || value === null || typeof value === 'function' || typeof value === 'object') return null;
    return FLAGS.has(name) ? (value === false ? null : '') : String(value);
  }
  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }
  setAttribute(name: string, value: unknown): void {
    if (this.getAttribute(name) === String(value)) return;
    this.written.set(name, String(value));
    this.told();
  }
  removeAttribute(name: string): void {
    if (!this.hasAttribute(name)) return;
    // one it was drawn with has to be held back; one that was written is gone
    const isDrawn = this.drawn?.props[inReact[name] ?? name] !== undefined;
    if (isDrawn) this.written.set(name, null);
    else this.written.delete(name);
    this.told();
  }
  toggleAttribute(name: string, on = !this.hasAttribute(name)): boolean {
    if (on) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return on;
  }
  /** What was written to it, for the part that draws it; undefined for an attribute that is taken away. */
  ownProps(): Record<string, unknown> | null {
    if (!this.written.size) return null;
    return Object.fromEntries([...this.written].map(([name, value]) => [inReact[name] ?? name, value === null ? undefined : asProp(name, value)]));
  }

  get id(): string {
    return this.getAttribute('id') ?? this.node.id ?? '';
  }
  set id(value: string) {
    this.setAttribute('id', value);
  }
  get className(): string {
    return this.getAttribute('class') ?? '';
  }
  set className(value: string) {
    this.setAttribute('class', value);
  }
  get hidden(): boolean {
    return this.hasAttribute('hidden');
  }
  set hidden(on: boolean) {
    this.toggleAttribute('hidden', on);
  }
  get disabled(): boolean {
    return this.hasAttribute('disabled');
  }
  set disabled(on: boolean) {
    this.toggleAttribute('disabled', on);
  }
  get inert(): boolean {
    return this.hasAttribute('inert');
  }
  set inert(on: boolean) {
    this.toggleAttribute('inert', on);
  }
  get tabIndex(): number {
    return Number(this.getAttribute('tabindex') ?? (/^(?:button|a|input|select|textarea)$/.test(this.localName) ? 0 : -1));
  }
  set tabIndex(at: number) {
    this.setAttribute('tabindex', at);
  }
  get isContentEditable(): boolean {
    return false;
  }
  get dir(): string {
    return this.getAttribute('dir') ?? '';
  }
  get type(): string {
    return this.getAttribute('type') ?? '';
  }
  get value(): string {
    return (this.node as { value?: string }).value ?? this.getAttribute('value') ?? '';
  }
  set value(text: string) {
    if ('value' in this.node) (this.node as { value?: string }).value = text;
  }
  get checked(): boolean {
    return (this.node as { checked?: boolean }).checked ?? this.hasAttribute('checked');
  }
  get selectionStart(): number {
    return (this.node as { selectionStart?: number }).selectionStart ?? this.value.length;
  }
  get selectionEnd(): number {
    return (this.node as { selectionEnd?: number }).selectionEnd ?? this.value.length;
  }
  setSelectionRange(start: number, end: number): void {
    const field = this.node as { setSelectionRange?(a: number, b: number): void; setSelection?(a: number, b: number): void };
    if (field.setSelectionRange) field.setSelectionRange(start, end);
    else field.setSelection?.(start, end);
  }
  select(): void {
    this.setSelectionRange(0, this.value.length);
  }
  // what a form can be asked, answered by the form that is drawn (form-form.tsx)
  requestSubmit(): void {
    this.form.requestSubmit?.();
  }
  submit(): void {
    this.form.submit?.();
  }
  reset(): void {
    this.form.reset?.();
  }
  checkValidity(): boolean {
    return this.form.checkValidity?.() ?? true;
  }
  reportValidity(): boolean {
    return this.form.reportValidity?.() ?? true;
  }
  private get form(): Partial<FormCalls> {
    return this.node as Partial<FormCalls>;
  }
  get textContent(): string {
    return this.node.textContent ?? '';
  }
  get innerText(): string {
    return this.textContent;
  }

  get parentElement(): PageElement | null {
    return around(this.node.parentElement);
  }
  get parentNode(): PageElement | null {
    return this.parentElement;
  }
  get children(): PageElement[] {
    return [...(this.node.children as Iterable<unknown>)].map((child) => elementOf(child as HostInstance));
  }
  get childNodes(): PageElement[] {
    return this.children;
  }
  get firstElementChild(): PageElement | null {
    return this.children[0] ?? null;
  }
  get lastElementChild(): PageElement | null {
    return this.children.at(-1) ?? null;
  }
  get nextElementSibling(): PageElement | null {
    return around(this.node.nextElementSibling);
  }
  get previousElementSibling(): PageElement | null {
    return around(this.node.previousElementSibling);
  }
  getRootNode(): PageDocument {
    return page;
  }
  contains(other: unknown): boolean {
    return other instanceof PageElement && (other === this || this.node.contains(other.node));
  }
  compareDocumentPosition(other: PageElement): number {
    return this.node.compareDocumentPosition(other.node);
  }
  matches(selector: string): boolean {
    return matching(selector)(this, this);
  }
  closest<Found = PageElement>(selector: string): Found | null;
  closest(selector: string): PageElement | null {
    const fits = matching(selector);
    for (let at: PageElement | null = this; at; at = at.parentElement) if (fits(at, this)) return at;
    return null;
  }
  querySelectorAll<Found = PageElement>(selector: string): Found[];
  querySelectorAll(selector: string): PageElement[] {
    const fits = matching(selector);
    const found: PageElement[] = [];
    const walk = (element: PageElement): void => {
      for (const child of element.children) {
        if (fits(child, this)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector<Found = PageElement>(selector: string): Found | null;
  querySelector(selector: string): PageElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getBoundingClientRect(): ReturnType<HostInstance['getBoundingClientRect']> {
    return this.node.getBoundingClientRect();
  }
  get offsetWidth(): number {
    return this.node.offsetWidth;
  }
  get offsetHeight(): number {
    return this.node.offsetHeight;
  }
  get offsetLeft(): number {
    return this.node.offsetLeft;
  }
  get offsetTop(): number {
    return this.node.offsetTop;
  }
  get offsetParent(): PageElement | null {
    return this.parentElement;
  }
  get clientWidth(): number {
    return this.node.clientWidth;
  }
  get clientHeight(): number {
    return this.node.clientHeight;
  }
  get scrollWidth(): number {
    return this.node.scrollWidth;
  }
  get scrollHeight(): number {
    return this.node.scrollHeight;
  }
  get scrollTop(): number {
    return this.node.scrollTop;
  }
  set scrollTop(y: number) {
    this.scrollTo({ top: y });
  }
  get scrollLeft(): number {
    return this.node.scrollLeft;
  }
  set scrollLeft(x: number) {
    this.scrollTo({ left: x });
  }
  scrollTo({ top, left }: { top?: number; left?: number }): void {
    (this.node as { scrollTo?(to: { x?: number; y?: number; animated: boolean }): void }).scrollTo?.({ x: left ?? this.scrollLeft, y: top ?? this.scrollTop, animated: false });
  }
  checkVisibility(): boolean {
    return this.isConnected && !this.closest('[hidden]');
  }

  focus(): void {
    if (this.disabled || !this.isConnected) return;
    (this.node as { focus?(): void }).focus?.();
    page.activate(this);
  }
  blur(): void {
    (this.node as { blur?(): void }).blur?.();
    if (page.activeElement === this) page.activate(null);
  }
  click(): void {
    if (this.disabled) return;
    this.drawn?.press();
  }

  /** Tells what listens on it that focus came or went. A field is told by the phone; the others are not, so their part is told here. */
  focusMoved(type: 'focus' | 'blur'): void {
    for (const one of type === 'focus' ? ['focus', 'focusin'] : ['blur', 'focusout']) this.hear(new PageEvent(one, this), false);
    const hears = 'value' in this.node ? undefined : this.drawn?.props[type === 'focus' ? 'onFocus' : 'onBlur'];
    if (typeof hears === 'function') (hears as (event: object) => void)(syntheticEvent(type, this.node, null));
  }

  // a phone moves nothing for these, and code that calls them goes on
  scrollIntoView(): void {}
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  hasPointerCapture(): boolean {
    return false;
  }
  getAnimations(): never[] {
    return [];
  }

  /** Whether code listens to a finger on it, which its view has to be told of. */
  hearsTouches = false;
  protected override listenersChanged(): void {
    const hears = this.listens(...TOUCHES);
    if (hears === this.hearsTouches) return;
    this.hearsTouches = hears;
    this.told();
  }
}

/** The events a touch is on a page, by the native one that says it. */
export const TOUCH_EVENTS = {
  onTouchStart: ['pointerover', 'pointerenter', 'pointerdown', 'touchstart', 'mousedown'],
  onTouchMove: ['pointermove', 'touchmove', 'mousemove'],
  onTouchEnd: ['pointerup', 'pointerout', 'pointerleave', 'touchend', 'mouseup'],
  onTouchCancel: ['pointercancel', 'pointerout', 'pointerleave', 'touchcancel'],
} as const;
const TOUCHES = Object.values(TOUCH_EVENTS).flat();

const elements = new WeakMap<object, PageElement>();

/** The element that stands for a native view: always the same one for the same view. */
export function elementOf(node: HostInstance): PageElement {
  let element = elements.get(node);
  if (!element) elements.set(node, (element = new PageElement(node)));
  return element;
}

/** The element of the phone that one of these stands for, for code that is no part of a primitive. */
export const nodeOf = (element: unknown): HostInstance | null => (element instanceof PageElement ? element.node : ((element as HostInstance | null | undefined) ?? null));

const around = (node: unknown): PageElement | null => (node ? elementOf(node as HostInstance) : null);

// `el instanceof HTMLElement` asks React Native's own class, which is there on a phone
const { HTMLElement } = globalThis as { HTMLElement?: { prototype: object } };
if (HTMLElement) Object.setPrototypeOf(PageTarget.prototype, HTMLElement.prototype);

/**
 * An element that code makes for a screen reader (`announce()` of the core): a live region, which nobody sees. What is
 * written to it is read out, once it is in the page.
 */
class PageRegion {
  readonly style: Record<string, string> = {};
  isConnected = false;
  private readonly attributes = new Map<string, string>();
  private words = '';

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }
  remove(): void {
    this.isConnected = false;
  }
  get textContent(): string {
    return this.words;
  }
  set textContent(words: string) {
    this.words = String(words);
    const role = this.getAttribute('role');
    const live = this.getAttribute('aria-live') ?? (role === 'alert' ? 'assertive' : role === 'status' ? 'polite' : 'off');
    if (this.words && this.isConnected && live !== 'off') AccessibilityInfo.announceForAccessibilityWithOptions(this.words, { queue: live === 'polite' });
  }
}

/** What is around every part: focus is here when it is on none of them. */
class PageBody extends PageTarget {
  get nodeType(): number {
    return 1;
  }
  get tagName(): string {
    return 'BODY';
  }
  get localName(): string {
    return 'body';
  }
  get parentElement(): null {
    return null;
  }
  get parentNode(): null {
    return null;
  }
  get ownerDocument(): PageDocument {
    return page;
  }
  contains(): boolean {
    return true;
  }
  append(...regions: PageRegion[]): void {
    for (const region of regions) region.isConnected = true;
  }
  closest(): null {
    return null;
  }
  matches(): boolean {
    return false;
  }
  focus(): void {
    page.activate(null);
  }
}

/** The document around the parts. */
export class PageDocument extends PageTarget {
  private active: PageElement | null = null;
  /** the elements of the parts that are drawn */
  readonly parts = new Set<PageElement>();
  private readonly watchers = new Set<() => void>();
  private isTelling = false;
  private back: { remove(): void } | null = null;
  readonly body = new PageBody();
  /** which way the app is read */
  readonly dir = I18nManager.isRTL ? 'rtl' : 'ltr';

  get nodeType(): number {
    return 9;
  }
  get hidden(): boolean {
    return false;
  }
  get visibilityState(): string {
    return 'visible';
  }
  get defaultView(): PageWindow {
    return view;
  }
  get documentElement(): PageBody {
    return this.body;
  }
  get activeElement(): PageElement | PageBody {
    if (this.active && !this.active.isConnected) this.active = null;
    return this.active ?? this.body;
  }

  /** Moves focus. A phone shows it on a text field only, and code that asks where it is gets the element it went to. */
  activate(next: PageElement | null): void {
    const before = this.active;
    if (before === next) return;
    this.active = next;
    before?.focusMoved('blur');
    next?.focusMoved('focus');
  }

  private inOrder(): PageElement[] {
    return [...this.parts].filter((el) => el.isConnected).sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  }
  getElementById(id: string): PageElement | null {
    return this.inOrder().find((el) => el.id === id) ?? null;
  }
  querySelectorAll<Found = PageElement>(selector: string): Found[];
  querySelectorAll(selector: string): PageElement[] {
    const fits = matching(selector);
    return this.inOrder().filter((el) => fits(el, null));
  }
  querySelector<Found = PageElement>(selector: string): Found | null;
  querySelector(selector: string): PageElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  contains(): boolean {
    return true;
  }
  /** What code makes is not drawn on a phone. A live region needs no drawing, as it is only heard. */
  createElement(): PageRegion {
    return new PageRegion();
  }
  /** Steps through the elements in a container, as far as the order of parts asks it. */
  createTreeWalker(container: PageElement): { nextNode(): PageElement | null } {
    const all = container.querySelectorAll('*');
    let at = 0;
    return { nextNode: () => all[at++] ?? null };
  }

  /** Tells the parts that a layer may have opened or closed: they ask whether they are one. */
  watch = (told: () => void): (() => void) => {
    this.watchers.add(told);
    return () => void this.watchers.delete(told);
  };
  tell(): void {
    if (this.isTelling) return;
    this.isTelling = true;
    soon(() => {
      this.isTelling = false;
      for (const told of [...this.watchers]) told();
    });
  }

  /** A part is there, or gone. The back button of a phone is the Escape key while there are any. */
  join(element: PageElement): () => void {
    this.parts.add(element);
    if (!this.back) this.hearBack();
    return () => {
      this.parts.delete(element);
      if (this.parts.size) return;
      this.back?.remove();
      this.back = null;
    };
  }

  /**
   * Listens for the back button from now on. A phone asks who listened last first, so this is done again when something
   * opens: a navigator, which listens since its first screen, would otherwise leave the screen before that is closed.
   */
  hearBack(): void {
    this.back?.remove();
    this.back = this.parts.size ? BackHandler.addEventListener('hardwareBackPress', () => this.escape()) : null;
  }
  protected override listenersChanged(added?: string): void {
    if (added === 'keydown') this.hearBack();
  }

  /** When the finger came down that the page was told of last, and when one was lifted. */
  private touchedAt: unknown = null;
  private liftedAt: unknown = null;
  /** Tells what listens to the page that a finger came down on an element, once for one finger however many elements tell of it. */
  touch(target: PageElement | PageBody, { timestamp, pageX: clientX = 0, pageY: clientY = 0 }: { timestamp?: unknown; pageX?: number; pageY?: number }): void {
    if (timestamp !== undefined && this.touchedAt === timestamp) return;
    this.touchedAt = timestamp;
    const event = new PageEvent('pointerdown', target, { clientX, clientY, button: 0, detail: 0, pointerType: 'touch' });
    onThePage(() => {
      sendIn(event, target);
      sendOut(event);
    });
  }
  /** Tells what listens to the page that the finger was lifted, which is a click for it. Listeners on elements hear of that from the press. */
  lift(target: PageElement | PageBody, { timestamp, pageX: clientX = 0, pageY: clientY = 0 }: { timestamp?: unknown; pageX?: number; pageY?: number }): void {
    if (this.tookLift(timestamp)) return;
    const at = { clientX, clientY, button: 0, pointerType: 'touch' };
    onThePage(() => {
      for (const event of [new PageEvent('pointerup', target, at), new PageEvent('click', target, { ...at, detail: 1 })]) {
        for (const one of [view, page]) if (!event.isStopped) one.hear(event, true);
        sendOut(event);
      }
    });
  }
  /** Whether the page heard of the finger that is lifted at this moment. From now on it has. */
  tookLift(timestamp: unknown): boolean {
    const was = timestamp !== undefined && this.liftedAt === timestamp;
    this.liftedAt = timestamp;
    return was;
  }
  /** Whether the finger that presses now was told of as it came down. */
  tookTouch(): boolean {
    const was = this.touchedAt !== null;
    this.touchedAt = null;
    return was;
  }

  /** True when something was closed with it, so that the screen does not go back as well. */
  private escape(): boolean {
    const { active } = this;
    const web = keyEvent('keydown', 'Escape', active?.node ?? null, null);
    const event = new PageEvent('keydown', active ?? this.body, web);
    sendIn(event, active);
    for (const at of pathOf(active)) {
      if (web.isPropagationStopped()) break;
      const heard = at instanceof PageElement ? at.drawn?.props.onKeyDown : undefined;
      if (typeof heard === 'function') (heard as (key: typeof web) => void)(web);
    }
    if (!web.isPropagationStopped()) sendOut(event);
    return event.defaultPrevented;
  }
}

/** The window around the document. */
class PageWindow extends PageTarget {
  get document(): PageDocument {
    return page;
  }
  protected override listenersChanged(added?: string): void {
    if (added === 'keydown') page.hearBack();
    page.tell();
  }
}

export const page = new PageDocument();
export const view = new PageWindow();

/** The same two under the names a browser's code has for them. */
export const pageDocument = page as unknown as Document & { readonly dir: 'rtl' | 'ltr' };
export const pageWindow = view as unknown as Window;

/** The elements of a browser that have a class of their own, by their tags. */
interface Kinds {
  HTMLInputElement: HTMLInputElement;
  HTMLTextAreaElement: HTMLTextAreaElement;
  HTMLSelectElement: HTMLSelectElement;
  HTMLButtonElement: HTMLButtonElement;
  HTMLFormElement: HTMLFormElement & FormCalls;
  HTMLAnchorElement: HTMLAnchorElement;
  HTMLImageElement: HTMLImageElement;
}
const TAGS: Readonly<Record<string, string>> = { HTMLInputElement: 'input', HTMLIFrameElement: 'iframe', HTMLTextAreaElement: 'textarea', HTMLSelectElement: 'select', HTMLButtonElement: 'button', HTMLFormElement: 'form', HTMLAnchorElement: 'a', HTMLImageElement: 'img', HTMLUListElement: 'ul', HTMLOListElement: 'ol', HTMLParagraphElement: 'p', SVGSVGElement: 'svg' };

/** `el instanceof HTMLInputElement`: a phone has one class for all elements, so it is asked by its tag. */
export function isKind<Kind extends string>(value: unknown, kind: Kind): value is Kind extends keyof Kinds ? Kinds[Kind] : HTMLElement {
  return value instanceof PageElement && value.localName === (TAGS[kind] ?? kind.replace(/^HTML|Element$/g, '').toLowerCase());
}

/** Something to ask `instanceof` of. */
function classOf(isOne: (value: unknown) => boolean): object {
  return class {
    static [Symbol.hasInstance](value: unknown): boolean {
      return isOne(value);
    }
  };
}

function eventClass(types: RegExp): object {
  return class extends PageEvent {
    constructor(type: string, init: object | null = null) {
      super(type, null, init);
    }
    static [Symbol.hasInstance](value: unknown): boolean {
      return value instanceof PageEvent && types.test(value.type);
    }
  };
}

class Unwatched {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): [] {
    return [];
  }
}

/**
 * The core asks `typeof document` whether anything is drawn at all, and finds no component for an agent where there is
 * none. It sees this page while it is at work, and only then: to the other packages of an app a `document` would mean
 * that they run in a browser.
 */
const LENT: Readonly<Record<string, unknown>> = {
  document: page, addEventListener: view.addEventListener.bind(view), removeEventListener: view.removeEventListener.bind(view),
  // `event instanceof MouseEvent`, `el instanceof HTMLInputElement`: asked of what stands in for them
  MouseEvent: eventClass(/^(?:click|dblclick|contextmenu|mouse|pointer)/), PointerEvent: eventClass(/^(?:click|contextmenu|pointer)/), KeyboardEvent: eventClass(/^key/), InputEvent: eventClass(/^(?:before)?input$/),
  ...Object.fromEntries(['Input', 'TextArea', 'Select', 'Button', 'Label', 'FieldSet', 'Form', 'Anchor', 'Dialog', 'Progress', 'Meter', 'Output', 'IFrame', 'Slot'].map((kind) => [`HTML${kind}Element`, classOf((value) => isKind(value, `HTML${kind}Element`))])),
  Document: classOf((value) => value === page), ShadowRoot: classOf(() => false),
  // what a part changes is told to it when it is drawn, not watched from outside
  MutationObserver: Unwatched, ResizeObserver: Unwatched, IntersectionObserver: Unwatched,
};
let users = 0;
let lent: string[] = [];

/** Lets the core see the page until the function that comes back is called. */
export function lendPage(): () => void {
  if (!users++) {
    lent = Object.keys(LENT).filter((name) => (globalThis as Record<string, unknown>)[name] === undefined);
    for (const name of lent) Object.defineProperty(globalThis, name, { value: LENT[name], configurable: true, writable: true });
  }
  let isBack = false;
  return () => {
    if (isBack) return;
    isBack = true;
    if (!--users) for (const name of lent) Reflect.deleteProperty(globalThis, name);
  };
}

export function onThePage<T>(job: () => T): T {
  const giveBack = lendPage();
  try {
    return job();
  } finally {
    giveBack();
  }
}

/** What `getComputedStyle` can say of a part: which way it reads, and what was written to its style. */
export function computedStyle(element: unknown): CSSStyleDeclaration {
  const own = element instanceof PageElement ? element.style : null;
  const isHidden = element instanceof PageElement && !!element.closest('[hidden]');
  const said: Record<string, string> = { direction: I18nManager.isRTL ? 'rtl' : 'ltr', display: isHidden ? 'none' : 'block', visibility: 'visible', opacity: '1' };
  const read = (name: string): string => own?.getPropertyValue(name) || said[name] || '';
  return new Proxy({ getPropertyValue: read } as Record<string, unknown>, { get: (style, name) => (typeof name === 'string' ? (style[name] ?? read(dashed(name))) : undefined) });
}

// UI SDK's own code asks these by their names on a page. Only what is not there is added, and never `document`: other
// packages tell a page from a phone by it.
const world = globalThis as Record<string, unknown>;
world.getComputedStyle ??= computedStyle;

type Fits = (element: PageElement, scope: PageElement | null) => boolean;
const compiled = new Map<string, Fits>();

/** `button[data-id="a"]:not([disabled]), .item`, with spaces and `>` between elements: whether an element fits it. */
function matching(selector: string): Fits {
  let fits = compiled.get(selector);
  if (!fits) {
    const lists = splitAt(selector, ',').map((one) => chain(one.trim()));
    fits = (element, scope) => lists.some((list) => list(element, scope));
    compiled.set(selector, fits);
  }
  return fits;
}

/** Splits outside brackets, parentheses and quotes. */
function splitAt(text: string, mark: string): string[] {
  const out = [''];
  let depth = 0;
  let quote = '';
  for (const char of text) {
    if (quote) quote = char === quote ? '' : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '[' || char === '(') depth++;
    else if (char === ']' || char === ')') depth--;
    if (char === mark && !depth && !quote) out.push('');
    else out[out.length - 1] += char;
  }
  return out;
}

function chain(selector: string): Fits {
  const steps = splitAt(selector.replace(/\s*>\s*/g, ' > '), ' ').filter(Boolean);
  const last = steps.pop();
  if (!last) return () => false;
  const own = simple(last);
  if (!steps.length) return own;
  const isChild = steps.at(-1) === '>';
  if (isChild) steps.pop();
  const outer = steps.length ? chain(steps.join(' ')) : () => true;
  return (element, scope) => {
    if (!own(element, scope)) return false;
    for (let at = element.parentElement; at; at = at.parentElement) {
      if (outer(at, scope)) return true;
      if (isChild) return false;
    }
    return false;
  };
}

const PIECE = /^(?:\*|([a-z][\w-]*)|\.([\w-]+)|#([\w-]+)|\[([\w:-]+)(?:([~|^$*]?)=(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*i?)?\]|:([\w-]+)(?:\(((?:[^()]|\([^()]*\))*)\))?)/i;

/** One step of a selector: a tag, classes, attributes and the few states a phone's element can be asked. */
function simple(step: string): Fits {
  const tests: Fits[] = [];
  for (let rest = step; rest; ) {
    const found = PIECE.exec(rest);
    if (!found) return () => false;
    rest = rest.slice(found[0].length);
    const [, tag, name, id, attribute, how, double, single, bare, state, inside] = found;
    if (tag) tests.push((el) => el.localName === tag.toLowerCase());
    else if (name) tests.push((el) => el.classList.contains(name));
    else if (id) tests.push((el) => el.id === id);
    else if (attribute) {
      const wanted = double ?? single ?? bare;
      tests.push((el) => {
        const value = el.getAttribute(attribute);
        if (value === null || wanted === undefined) return value !== null;
        if (how === '^') return value.startsWith(wanted);
        if (how === '$') return value.endsWith(wanted);
        if (how === '*') return value.includes(wanted);
        if (how === '~') return value.split(/\s+/).includes(wanted);
        if (how === '|') return value === wanted || value.startsWith(`${wanted}-`);
        return value === wanted;
      });
    } else if (state) tests.push(stateOf(state, inside));
  }
  return (element, scope) => tests.every((test) => test(element, scope));
}

function stateOf(state: string, inside: string | undefined): Fits {
  if (state === 'scope') return (el, scope) => el === scope;
  if (state === 'disabled') return (el) => el.disabled;
  if (state === 'enabled') return (el) => !el.disabled;
  if (state === 'checked') return (el) => el.checked;
  if (state === 'focus' || state === 'focus-visible') return (el) => page.activeElement === el;
  if (state === 'focus-within') return (el) => el.contains(page.activeElement);
  if (inside !== undefined) {
    const fits = matching(inside);
    if (state === 'not') return (el, scope) => !fits(el, scope);
    if (state === 'is' || state === 'where') return fits;
    if (state === 'has') return (el) => el.querySelector(inside) !== null;
  }
  // `:hover`, `:popover-open`: never on a phone
  return () => false;
}
