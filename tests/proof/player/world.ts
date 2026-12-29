import { CannotPlay, type Names } from './code.js';

/** Numbers that look random and are the same in every run with the same seed. */
export class Dice {
  constructor(private seed: number) {}
  next(): number {
    // mulberry32: short, and neighbouring seeds have nothing to do with each other
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let x = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  }
  below(n: number): number {
    return Math.floor(this.next() * n);
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  one<T>(all: readonly T[]): T {
    return all[this.below(all.length)]!;
  }
}

/** An element as the component's code finds it through a ref or an event. What code does to it is written down. */
export interface PageElement {
  /** its place on the page, the same on both sides: given anew whenever the page changes */
  name: string;
  readonly tag: string;
  value: unknown;
  checked: unknown;
  /** the value the component gave last, and whether the framework puts it back after an event */
  given: { value?: unknown; checked?: unknown };
  /** see World.since */
  since?: number;
}

/** A promise whose failure nobody waits for is quiet: what the component does about it is what is compared. */
class Answer<T> extends Promise<T> {
  override then<A = T, B = never>(done?: ((v: T) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    const next = super.then(done, fail);
    super.then.call(next, undefined, () => undefined);
    return next;
  }
}

type Listener = { target: string; type: string; run: (e: unknown) => unknown; capture: boolean; once: boolean };

/** Everything outside the component: the clock, the page, the storage, and a list of what the component did to them. */
export class World {
  readonly did: string[] = [];
  readonly elements = new WeakMap<object, PageElement>();
  listeners: Listener[] = [];
  now = 1000;
  private timers: { id: number; at: number; run: () => unknown; every: number | null }[] = [];
  private lastTimer = 0;
  private ids = 0;
  private readonly store = new Map<string, string>();
  readonly globals: Names;

  constructor() {
    const later = (every: boolean) => (run: () => unknown, ms: unknown = 0, ...args: unknown[]): number => {
      const wait = Math.max(0, Number(ms) || 0);
      const id = ++this.lastTimer;
      this.timers.push({ id, at: this.now + wait, run: () => this.follow((run as (...a: unknown[]) => unknown)(...args)), every: every ? Math.max(1, wait) : null });
      return id;
    };
    const stop = (id: unknown): void => {
      this.timers = this.timers.filter((x) => x.id !== id);
    };
    const page = { setTimeout: later(false), setInterval: later(true), clearTimeout: stop, clearInterval: stop, requestAnimationFrame: (run: (at: number) => unknown) => later(false)(() => run(this.now), 16), cancelAnimationFrame: stop };
    const time = (): number => this.now;
    const clock = class extends Date {
      static override now = time;
    };
    const localStorage = {
      // what an earlier visit left there: something for every other name
      getItem: (k: string) => this.store.get(String(k)) ?? (String(k).length % 2 ? `kept ${k}` : null),
      setItem: (k: string, v: unknown) => void (this.say('storage', [k, v]), this.store.set(String(k), String(v))),
      removeItem: (k: string) => void (this.say('storage without', [k]), this.store.delete(k)),
    };
    const document = this.emitter('document');
    // nothing here may reach the real page or network: what is not made here is written down and answered by us
    const fetch = (...args: unknown[]): unknown => {
      this.say('fetch', args);
      const answer = { ok: true, status: 200, json: () => Answer.resolve({ id: '7' }), text: () => Answer.resolve('an answer') };
      return new Answer((done) => page.setTimeout(() => done(answer), 30));
    };
    // the same numbers on both sides, in the order they are asked for
    let drawn = 0;
    const chance = Object.create(Math, { random: { value: () => ((drawn++ * 37 + 11) % 101) / 101 } }) as Math;
    this.globals = Object.assign(Object.create(null) as Names, page, { Date: clock, Math: chance, fetch, localStorage, document, alert: (x: unknown) => this.say('alert', [x]), console: { log: () => {}, warn: () => {}, error: () => {} }, queueMicrotask: (f: () => void) => void Promise.resolve().then(f) });
    this.globals.window = this.emitter('window', this.globals);
  }

  say(what: string, args: readonly unknown[] = []): void {
    this.did.push(`${what}(${args.map((a) => this.show(a)).join(', ')})`);
  }

  /** Code that goes on later may fail later: that is written down like everything else. */
  follow(result: unknown): unknown {
    if (result instanceof Promise) result.catch(() => this.say('fails later'));
    return result;
  }

  /** What still listens outside of the component. */
  listening(): string {
    return this.listeners.map((l) => `${l.target} ${l.type}${l.capture ? ' first' : ''}`).sort().join(', ');
  }

  private born = 0;
  /** A number an element keeps for as long as it lives, so that one made anew in its place is told from it. */
  since(el: object): number {
    const it = this.elements.get(el)!;
    return (it.since ??= ++this.born);
  }

  id(): string {
    return `id-${++this.ids}`;
  }

  private emitter(name: string, own: Names = {}): object {
    const captures = (o: unknown): boolean => (typeof o === 'object' && o !== null ? !!(o as { capture?: boolean }).capture : !!o);
    const once = (o: unknown): boolean => typeof o === 'object' && o !== null && !!(o as { once?: boolean }).once;
    const known: Names = {
      addEventListener: (type: string, run: Listener['run'], o?: unknown) => {
        const l = { target: name, type, run, capture: captures(o), once: once(o) };
        if (!this.listeners.some((x) => x.target === name && x.type === type && x.run === run && x.capture === l.capture)) this.listeners.push(l);
      },
      removeEventListener: (type: string, run: Listener['run'], o?: unknown) => {
        this.listeners = this.listeners.filter((x) => !(x.target === name && x.type === type && x.run === run && x.capture === captures(o)));
      },
    };
    return this.recorder(() => name, (key) => (key in known ? known[key] : key in own ? own[key] : undefined));
  }

  /** An object whose methods and members only write down that they were used, and give the same answers on both sides. */
  private recorder(name: () => string, known: (key: string) => unknown): object {
    const members = new Map<string, unknown>();
    const does = (key: string) => (...args: unknown[]): unknown => this.say(`${name()}.${key}`, args);
    return new Proxy({}, {
      get: (_, key) => {
        if (typeof key === 'symbol') return undefined;
        const own = known(key);
        if (own !== undefined) return own;
        if (members.has(key)) return members.get(key);
        if (/(Height|Width|Top|Left|length|scroll[XY]|inner\w+)$/.test(key)) return key.length;
        const made = key === 'style' || key === 'dataset' || key === 'classList' || key === 'body' || key === 'documentElement' ? this.recorder(() => `${name()}.${key}`, () => undefined) : does(key);
        members.set(key, made);
        return made;
      },
      set: (_, key, value) => {
        this.say(`${name()}.${String(key)} =`, [value]);
        members.set(String(key), value);
        return true;
      },
    });
  }

  /** An object of somebody else's, which only writes down what is called on it. */
  foreign(name: string): object {
    return this.recorder(() => name, () => undefined);
  }

  element(tag: string): object {
    const it: PageElement = { name: '', tag, value: undefined, checked: undefined, given: {} };
    const known: Names = {
      tagName: tag.toUpperCase(),
      contains: (x: unknown) => {
        const other = typeof x === 'object' && x !== null ? this.elements.get(x) : undefined;
        return !!other && (other.name === it.name || other.name.startsWith(`${it.name}/`));
      },
      getBoundingClientRect: () => ({ top: 10, left: 20, width: 100, height: 40, right: 120, bottom: 50, x: 20, y: 10 }),
      matches: () => false,
      closest: () => null,
    };
    const made = this.recorder(() => `<${tag} ${it.name}>`, (key) => (key === 'value' || key === 'checked' ? it[key] : known[key]));
    this.elements.set(made, it);
    return made;
  }

  /** A value as text: enough to tell two values apart that code could tell apart. */
  show(v: unknown, depth = 0): string {
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'function') return 'a function';
    if (typeof v !== 'object' || v === null) return Object.is(v, -0) ? '-0' : String(v);
    const el = this.elements.get(v);
    if (el) return `<${el.tag} ${el.name}>`;
    if (depth > 4) return '…';
    if (v instanceof Error) return `an error: ${v.name}`;
    if (Array.isArray(v)) return `[${v.map((x) => this.show(x, depth + 1)).join(', ')}]`;
    if ('$event' in v) return 'an event';
    return `{${Object.entries(v).map(([k, x]) => `${k}: ${this.show(x, depth + 1)}`).join(', ')}}`;
  }

  /** The next timer due within this time, taken off the list; the clock goes on to it. */
  due(until: number): (() => unknown) | null {
    const next = this.timers.filter((x) => x.at <= until).sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!next) {
      this.now = until;
      return null;
    }
    this.now = next.at;
    if (next.every === null) this.timers = this.timers.filter((x) => x !== next);
    else next.at += next.every;
    return next.run;
  }
}

/** A component of a library: the tests only see that it is shown, and what it is given. */
export interface LibraryComponent { $component: string }

export const isLibraryComponent = (v: unknown): v is LibraryComponent => typeof v === 'object' && v !== null && '$component' in v;

/** What a file finds under an imported name: a function the tests know, one the caller of `play` gives, or a component. */
export function imported(world: World, name: string, library: Names): unknown {
  const ask = (what: string) => (...args: unknown[]): Promise<unknown> => {
    world.say(what, args);
    const text = String(args[0]);
    return new Answer((done, fail) => (world.globals.setTimeout as (f: () => void, ms: number) => void)(() => (text.length % 3 === 2 ? fail(new Error('no')) : done([{ id: text, title: `about ${text}` }])), 30));
  };
  const known: Names = { ...library, cn: (...all: unknown[]) => classes(all), clsx: (...all: unknown[]) => classes(all), find: ask('find') };
  if (name in known) return known[name];
  if (/^[A-Z][A-Za-z0-9]*[a-z]/.test(name)) return { $component: name } satisfies LibraryComponent;
  throw new CannotPlay(`what \`${name}\` does`);
}

/** Class names out of strings, lists and objects, as `clsx` and Vue join them. */
export function classes(v: unknown): string {
  if (typeof v === 'string' || (typeof v === 'number' && v)) return String(v);
  if (Array.isArray(v)) return v.map(classes).filter(Boolean).join(' ');
  if (typeof v === 'object' && v !== null) return Object.entries(v).filter(([, on]) => on).map(([k]) => k).join(' ');
  return '';
}
