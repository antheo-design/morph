import * as R from 'react';

/**
 * What a form read from Vue or Svelte needs to run on React: names that are read as they are at that moment (`reads: 'live'`), the
 * four moments an effect can run at, and the neutral calls of src/form/calls.ts. A form that runs here beside its own
 * file and does the same thing was read right.
 *
 * All of it is written from what the form says a thing means, never from how the reader works it out.
 */
type Get = () => unknown;
type Body = () => unknown;
type Deps = 'mount' | 'every' | 'tracked' | (() => unknown[]);
interface Seen {
  again: Get;
  value: unknown;
}

/** What is being read, while something that follows its reads is worked out. */
let following: Seen[] | null = null;

function followed(run: Get): { value: unknown; seen: Seen[] } {
  const outer = following;
  const seen: Seen[] = [];
  following = seen;
  try {
    return { value: run(), seen };
  } finally {
    following = outer;
  }
}

function unfollowed<T>(run: () => T): T {
  const outer = following;
  following = null;
  try {
    return run();
  } finally {
    following = outer;
  }
}

const changed = (seen: Seen[]): boolean => unfollowed(() => seen.some((s) => !Object.is(s.again(), s.value)));

/** Whether a prop is still what it was; a handler written in place and markup are new each time and show nothing. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b) || typeof b === 'function' || R.isValidElement(b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys(x).length === Object.keys(y).length && Object.keys(y).every((k) => Object.hasOwn(x, k) && (typeof y[k] === 'function' || Object.is(x[k], y[k])));
}

/** `user.address.city`, as far as these are fields of their own: `list.map` is a question about the list. */
function along(value: unknown, path: string[]): unknown {
  for (const name of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, name)) return value;
    value = (value as Record<string, unknown>)[name];
  }
  return value;
}

/** A value worked out again only when something it read has changed, so what is made of the same things is the same thing. */
function kept(make: Get): Get {
  let last: { value: unknown; seen: Seen[] } | null = null;
  return () => {
    if (!last || changed(last.seen)) last = followed(make);
    return last.value;
  };
}

/** A value on its way to another component or hook, which sees each new one. */
class Passed {
  constructor(readonly get: Get) {}
}
export const passed = (get: Get): Passed => new Passed(get);
export const still = (get: Get): Passed => {
  const value = unfollowed(get);
  return new Passed(() => value);
};
export const open = (value: unknown): unknown => (value instanceof Passed ? value.get() : value);

// `$afterView`: what waits for the page to show the writes made so far
let waiting: (() => void)[] = [];
let unseen = 0;
function shown(): void {
  unseen = 0;
  const ready = waiting;
  waiting = [];
  for (const run of ready) queueMicrotask(run);
}
export function $afterView(run?: () => void): Promise<void> {
  return new Promise<void>((done, fail) => {
    const go = (): void => {
      try {
        run?.();
        done();
      } catch (e) {
        fail(e as Error);
      }
    };
    if (unseen) waiting.push(go);
    else queueMicrotask(go);
  });
}

class Live {
  private readonly names = new Map<string, Get>();
  private readonly cells = new Map<string, (value: unknown) => void>();
  private readonly held = new Map<string, unknown>();
  /** the effects in the order they are written, each with what it does when it goes */
  private readonly effects: { undo: (() => void) | null }[] = [];
  private place = 0;
  private gone = false;
  /** counts what could change what the component shows: Vue updates it only then, React whenever its parent is drawn */
  private version = 0;

  constructor(private readonly draw: () => void) {}

  /** Before each render: steps are told apart by their place. */
  start(): this {
    this.place = 0;
    return this;
  }

  private once<T>(make: () => T, key = `step ${this.place++}`): T {
    if (!this.held.has(key)) this.held.set(key, unfollowed(make));
    return this.held.get(key) as T;
  }

  read(name: string, ...path: string[]): unknown {
    const get = this.names.get(name);
    if (!get) throw new ReferenceError(`${name} is read before it is there`);
    const value = unfollowed(get);
    following?.push({ again: () => along(this.names.get(name)!(), path), value: along(value, path) });
    return value;
  }

  /** a prop, or the props nobody named: what the latest render was given */
  given(name: string, value: unknown): void {
    const before = this.names.get(name);
    if (!before || !same(before(), value)) this.version++;
    this.names.set(name, () => value);
  }

  cell(name: string, init: Get): void {
    this.once(() => {
      let value = init();
      this.names.set(name, () => value);
      this.cells.set(name, (next) => {
        if (Object.is(value, next)) return;
        value = next;
        if (!this.gone) {
          unseen++;
          this.version++;
          this.draw();
        }
      });
      return true;
    });
  }

  write(name: string, value: unknown): unknown {
    const set = this.cells.get(name);
    if (!set) throw new ReferenceError(`${name} is not a cell`);
    set(value);
    return value;
  }

  /** the cell itself, for code outside that reads and writes it */
  cellOf(name: string): { value: unknown } {
    const live = this;
    return {
      get value() {
        return live.read(name);
      },
      set value(next) {
        live.write(name, next);
      },
    };
  }

  derived(name: string, make: Get, deps: 'mount' | (() => unknown[]) | null = null): void {
    this.once(() => {
      if (deps) {
        let last: { value: unknown; before: unknown[] } | null = null;
        this.names.set(name, () => {
          const now = deps === 'mount' ? [] : unfollowed(deps);
          if (!last || now.some((d, i) => !Object.is(d, last!.before[i]))) last = { value: unfollowed(make), before: now };
          return last.value;
        });
      } else this.names.set(name, kept(make));
      return true;
    });
  }

  /** the first one is as good as any later one: all it reads is read through here */
  fn(name: string, made: unknown): void {
    this.once(() => {
      this.names.set(name, () => made);
      return true;
    });
  }

  /** several names out of one value; `value` may be on its way from a hook or a context */
  taken(names: string[], value: Get, apart: (value: unknown) => Record<string, unknown>): void {
    const all = kept(() => apart(open(value()))) as () => Record<string, unknown>;
    this.once(() => {
      for (const name of names) this.names.set(name, () => all()[name]);
      return true;
    });
  }

  /** what a hook or a context gives, which may be another object at each render */
  received(names: string[], value: unknown, apart: (value: unknown) => Record<string, unknown>): void {
    const box = this.once(() => ({ value }));
    box.value = value;
    const now = (): unknown => {
      following?.push({ again: () => box.value, value: box.value });
      return box.value;
    };
    this.taken(names, now, apart);
  }

  /** `at`: which one it is, where it stands in an expression that is worked out again later */
  initial(make: Get, at?: number): unknown {
    return at === undefined ? this.once(make) : this.once(make, `first ${at}`);
  }

  run(body: Body): void {
    this.once(() => (body(), true));
  }

  /** a value for the components inside: the same one until what it is made of changes */
  provided(make: Get): Passed {
    const get = this.once(() => kept(make));
    const value = unfollowed(get);
    const last = this.once(() => ({ value: Symbol('none') as unknown, passed: null as Passed | null }));
    if (!last.passed || !Object.is(last.value, value)) Object.assign(last, { value, passed: new Passed(get) });
    return last.passed!;
  }

  effect(when: 'before-paint' | 'after-paint' | 'before-update' | 'render', deps: Deps, body: Body): void {
    const mine = this.once(() => {
      const made = { ran: false, before: [] as unknown[], seen: [] as Seen[], undo: null as (() => void) | null, version: 0 };
      this.effects.push(made);
      return made;
    });
    const due = (): boolean => {
      if (!mine.ran) return true;
      if (deps === 'every') return mine.version !== this.version;
      if (deps === 'mount') return false;
      if (deps === 'tracked') return changed(mine.seen);
      const now = unfollowed(deps);
      return now.some((d, i) => !Object.is(d, mine.before[i]));
    };
    const undo = (): void => {
      const last = mine.undo;
      mine.undo = null;
      last?.();
    };
    const go = (): void => {
      if (!due()) return;
      mine.ran = true;
      mine.version = this.version;
      undo();
      if (typeof deps === 'function') mine.before = unfollowed(deps);
      const { value, seen } = followed(body);
      mine.seen = seen;
      if (typeof value === 'function') mine.undo = value as () => void;
    };
    if (when === 'before-paint') R.useLayoutEffect(go);
    else if (when === 'after-paint') R.useEffect(go);
    else go();
  }

  /** when the component leaves */
  end(): void {
    this.gone = true;
    for (const effect of this.effects) {
      const { undo } = effect;
      effect.undo = null;
      undo?.();
    }
  }
}

/** The names of one component, or of one use of a hook in it. */
export function useLive(): Live {
  const [, draw] = R.useReducer((n: number) => n + 1, 0);
  const box = R.useRef<Live | null>(null);
  box.current ??= new Live(draw);
  const live = box.current.start();
  R.useLayoutEffect(shown);
  R.useLayoutEffect(() => () => live.end(), [live]);
  return live;
}

const contexts = new Map<string, R.Context<unknown>>();
/** One context for a name, whichever files write it: Vue finds a provided value by its key. */
export function contextOf(name: string, fallback: unknown): R.Context<unknown> {
  if (!contexts.has(name)) contexts.set(name, R.createContext(fallback));
  return contexts.get(name)!;
}

// the neutral calls, from what calls.ts says of each

export function $text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value) || (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)) return JSON.stringify(value, null, 2);
  return String(value);
}

export function $class(...parts: unknown[]): string {
  const names = (part: unknown): string[] => {
    if (typeof part === 'string') return part.split(/\s+/).filter(Boolean);
    if (Array.isArray(part)) return part.flatMap(names);
    if (part && typeof part === 'object') return Object.entries(part).flatMap(([name, on]) => (on ? names(name) : []));
    return [];
  };
  return parts.flatMap(names).join(' ');
}

const camel = (name: string): string => (name.startsWith('--') ? name : name.replace(/^-ms-/, 'ms-').replace(/-(\w)/g, (_, c: string) => c.toUpperCase()));

export function $style(...parts: unknown[]): Record<string, unknown> {
  const all: Record<string, unknown> = {};
  const add = (part: unknown): void => {
    if (typeof part === 'string') {
      for (const one of part.split(/;(?![^(]*\))/)) {
        const at = one.indexOf(':');
        if (at > 0) all[camel(one.slice(0, at).trim())] = one.slice(at + 1).trim();
      }
    } else if (Array.isArray(part)) part.forEach(add);
    else if (part && typeof part === 'object') for (const [name, value] of Object.entries(part)) all[camel(name)] = value;
  };
  parts.forEach(add);
  return all;
}

export function $items(value: unknown): unknown[] {
  if (typeof value === 'number') return Array.from({ length: value }, (_, i) => i + 1);
  if (value === null || value === undefined) return [];
  if (typeof value === 'string') return value.split('');
  if (typeof value === 'object') return Symbol.iterator in value ? [...(value as Iterable<unknown>)] : Object.values(value);
  return [];
}

export function $looseEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => $looseEqual(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((k) => Object.hasOwn(y, k) && $looseEqual(x[k], y[k]));
  }
  return String(a) === String(b);
}

export function $looseNumber(value: unknown): unknown {
  const n = parseFloat(value as string);
  return Number.isNaN(n) ? value : n;
}

export const $composing = (event: Event): boolean => (event as InputEvent).isComposing === true || (event.target !== null && composing.has(event.target));
const composing = new WeakSet<object>();

class Merged {
  constructor(readonly attrs: Record<string, unknown>) {}
}
export const $merge = (attrs: Record<string, unknown> | null | undefined): Merged => new Merged(attrs ?? {});

interface Listener {
  name: string;
  run: unknown;
  capture?: boolean;
  passive?: boolean;
  first?: string[];
  after?: number;
}

/** Handlers with what the modifiers do put in front, for one that is given to a component or an animation library. */
export function firstly(first: string[], run: unknown): (event: Event) => void {
  let heard = false;
  return (event) => {
    if (first.includes('once')) {
      if (heard) return;
      heard = true;
    }
    if (pass(first, event)) call(run, event);
  };
}

function pass(first: string[], event: Event): boolean {
  for (const f of first) {
    if (f === 'stop') event.stopPropagation();
    if (f === 'prevent') event.preventDefault();
    if (f === 'self' && event.target !== event.currentTarget) return false;
  }
  return true;
}

const call = (run: unknown, event: Event): void => {
  if (Array.isArray(run)) for (const one of run) call(one, event);
  else if (typeof run === 'function') (run as (e: Event) => void)(event);
};

/** Attributes in the order they are written: a later one replaces, a merged object adds its classes, styles and handlers. */
export function together(entries: [string, unknown][]): { attrs: Record<string, unknown>; on: Listener[] } {
  const attrs: Record<string, unknown> = {};
  const on = new Map<string, Listener[]>();
  // a merged object meets what is written before it and after it alike
  const merges = entries.some(([name, value]) => name === '...' && value instanceof Merged);
  const put = (written: string, value: unknown, adds: boolean): void => {
    const name = written === 'className' ? 'class' : written;
    if (/^on[A-Z]/.test(name)) {
      const heard: Listener = { name: name.slice(2).toLowerCase(), run: value };
      on.set(name, adds ? [...(on.get(name) ?? []), heard] : [heard]);
    } else if (merges && name === 'class') attrs.class = $class(attrs.class, value);
    else if (merges && name === 'style') attrs.style = $style(attrs.style, value);
    else attrs[name] = value;
  };
  for (const [name, value] of entries) {
    if (name !== '...') put(name, value, false);
    else if (value instanceof Merged) for (const [n, v] of Object.entries(value.attrs)) put(n, v, true);
    else for (const [n, v] of Object.entries((value ?? {}) as object)) put(n, v, false);
  }
  return { attrs, on: [...on.values()].flat() };
}

/** Of a listener of the element and one in a plain spread the later one stands; `first`: how many entries were put in front. */
function byPlace(entries: [string, unknown][], on: Listener[], first: number): { entries: [string, unknown][]; on: Listener[] } {
  const isPlain = ([name, value]: [string, unknown]): boolean => name === '...' && !(value instanceof Merged) && typeof value === 'object' && value !== null;
  const heard = (name: string): string => (/^on[A-Z]/.test(name) ? name.slice(2).toLowerCase() : '');
  const place = (l: Listener): number => (l.after ?? 0) + first;
  return {
    on: on.filter((l) => l.after === undefined || !entries.some((e, i) => isPlain(e) && i >= place(l) && Object.entries(e[1] as object).some(([name, run]) => heard(name) === l.name && run !== undefined))),
    entries: entries.map((e, i) => (isPlain(e) ? [e[0], Object.fromEntries(Object.entries(e[1] as object).filter(([name]) => !on.some((l) => l.after !== undefined && l.name === heard(name) && place(l) > i)))] : e)),
  };
}

/** The same for a component, which takes its handlers as props like any other. */
export function propsOf(entries: [string, unknown][]): Record<string, unknown> {
  const props: Record<string, unknown> = { ...together(entries).attrs };
  if ('class' in props) {
    props.className = props.class;
    delete props.class;
  }
  const byName = new Map<string, Listener[]>();
  for (const [name, value] of entries) {
    const from = name === '...' ? Object.entries((value instanceof Merged ? value.attrs : value) ?? {}) : [[name, value] as const];
    for (const [n, v] of from) if (/^on[A-Z]/.test(n)) byName.set(n, [...(value instanceof Merged ? (byName.get(n) ?? []) : []), { name: n, run: v }]);
  }
  for (const [name, all] of byName) props[name] = all.length === 1 ? all[0]!.run : (...a: unknown[]) => all.forEach((l) => typeof l.run === 'function' && (l.run as (...a: unknown[]) => void)(...a));
  return props;
}

/** And for an animation library's element, which takes React's names for attributes. */
export function attrsOf(entries: [string, unknown][]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(propsOf(entries)).map(([name, value]) => [REACT_NAME[name] ?? name, value]));
}

const REACT_NAME: Record<string, string> = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly', maxlength: 'maxLength', minlength: 'minLength', autocomplete: 'autoComplete', autofocus: 'autoFocus', colspan: 'colSpan', rowspan: 'rowSpan', contenteditable: 'contentEditable', spellcheck: 'spellCheck', novalidate: 'noValidate', srcset: 'srcSet', crossorigin: 'crossOrigin', inputmode: 'inputMode', enterkeyhint: 'enterKeyHint', datetime: 'dateTime', playsinline: 'playsInline', autoplay: 'autoPlay' };

type Target = HTMLInputElement & { options?: HTMLCollectionOf<HTMLOptionElement> };

/**
 * An element of the page. React writes its attributes; its events are the DOM's own, so `change` is the DOM's change and not
 * React's, and a field's value is put in when the component is drawn, which is all Vue says about it.
 */
export function Native({ tag, entries: own, on, refs, html, children, ...given }: { tag: string; entries: [string, unknown][]; on: Listener[]; refs: unknown; html?: { value: string }; children?: R.ReactNode }): R.ReactNode {
  // a part with `asChild` gives its props to the element that stands in for it
  const entries: [string, unknown][] = Object.keys(given).length ? [['...', $merge(given)], ...own] : own;
  const at = R.useRef<Element | null>(null);
  const placed = byPlace(entries, on, entries.length - own.length);
  const { attrs, on: spread } = together(placed.entries);
  const field = tag === 'input' || tag === 'textarea' || tag === 'select';
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(attrs)) if (!field || !['value', 'checked'].includes(name)) props[REACT_NAME[name] ?? name] = value;
  // `value` of a checkbox or radio is only an attribute
  const choice = field && (attrs.type === 'checkbox' || attrs.type === 'radio');
  if (choice && 'value' in attrs) props.value = attrs.value;
  if (choice) props.onChange = () => {};
  if (html) props.dangerouslySetInnerHTML = { __html: html.value };

  // one listener for each event, asking for the latest handlers
  const latest = R.useRef<Listener[]>([]);
  latest.current = [...placed.on, ...spread];
  R.useLayoutEffect(() => {
    const el = at.current!;
    const taken = new Set<number>();
    const all = latest.current.map((l, i) => {
      const hear = (event: Event): void => {
        const now = latest.current[i];
        if (!now || taken.has(i)) return;
        if (now.first?.includes('once')) taken.add(i);
        if (pass(now.first ?? [], event)) call(now.run, event);
      };
      el.addEventListener(l.name, hear, { capture: l.capture ?? false, passive: l.passive ?? false });
      return () => el.removeEventListener(l.name, hear, l.capture ?? false);
    });
    const start = (): void => void composing.add(el);
    const stop = (): void => void composing.delete(el);
    el.addEventListener('compositionstart', start, true);
    el.addEventListener('compositionend', stop, true);
    return () => {
      all.forEach((off) => off());
      el.removeEventListener('compositionstart', start, true);
      el.removeEventListener('compositionend', stop, true);
    };
    // the same events in the same order as long as the element stands
  }, [latest.current.map((l) => `${l.name}${l.capture}`).join()]);
  R.useLayoutEffect(() => {
    if (!field) return;
    const el = at.current as Target;
    if ('checked' in attrs) el.checked = Boolean(attrs.checked);
    if (!('value' in attrs) || choice) return;
    const { value } = attrs;
    if (tag === 'select' && Array.isArray(value)) for (const o of Array.from(el.options ?? [])) o.selected = value.map(String).includes(o.value);
    else {
      const text = value === null || value === undefined ? '' : String(value);
      if (el.value !== text) el.value = text;
    }
  });
  const give = R.useRef(refs);
  give.current = refs;
  const attach = R.useCallback((el: Element | null) => {
    at.current = el;
    const to = give.current;
    if (typeof to === 'function') {
      // what a callback ref gives back is its cleanup; without one it is called again with null
      const leave = (to as (el: Element | null) => unknown)(el);
      return typeof leave !== 'function'
        ? undefined
        : () => {
            at.current = null;
            leave();
          };
    }
    if (to) (to as { current: unknown }).current = el;
    return undefined;
  }, []);
  return R.createElement(tag, { ...props, ref: attach }, ...(html ? [] : R.Children.toArray(children).length ? [children] : []));
}

/** Vue's own components, as far as they show anything: a page without layout has no transitions to play. */
export const Transition = ({ children }: { children?: R.ReactNode }): R.ReactNode => children;
export const KeepAlive = Transition;
export const Suspense = Transition;
export const TransitionGroup = ({ tag, children }: { tag?: string; children?: R.ReactNode }): R.ReactNode => (tag ? R.createElement(tag, null, children) : children);
