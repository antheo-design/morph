import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * A page in Node with a clock of its own, so a component can be run twice and see exactly the same world both times.
 * There is no layout and no paint: it answers for state, events, text, attributes and their order.
 */
const KIT = process.env.MORPH_DOM_KIT ?? '';
const KIT_FILE = join(KIT, 'package.json');

/** Why the page cannot be made here, or false when it can: the option node:test takes as `skip`. */
export const NO_PAGE: string | false = KIT && existsSync(join(KIT, 'node_modules', 'happy-dom')) ? false : 'happy-dom is not here: set MORPH_DOM_KIT to a folder that has it installed';

interface Timer {
  at: number;
  every: number | null;
  run: () => void;
}

/** How many timers one stretch of time may run: a loop that never ends would hold the test. */
const MOST = 2000;

/** Timers and frames that go off only when the test says time passes. */
class Clock {
  now = 0;
  private next = 1;
  private timers = new Map<number, Timer>();

  set(run: () => void, ms: number, every: number | null = null): number {
    this.timers.set(this.next, { at: this.now + Math.max(ms || 0, 1), every, run });
    return this.next++;
  }

  clear(id: number): void {
    this.timers.delete(id);
  }

  /** Runs what is due in the next `ms`, in order. */
  pass(ms: number): void {
    const end = this.now + ms;
    for (let left = MOST; left > 0 && this.step(end); left--);
    this.now = end;
  }

  /**
   * The same with every timer and frame a task of its own, as in a browser: what waits for a microtask runs before the next.
   * Motion counts on it, and draws once however many frames go by in one task.
   */
  async flow(ms: number): Promise<void> {
    const end = this.now + ms;
    for (let left = MOST; left > 0 && this.step(end); left--) await null;
    this.now = end;
  }

  /** Runs the next timer due by `end`; false when there is none. */
  private step(end: number): boolean {
    const due = [...this.timers].filter(([, x]) => x.at <= end).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0];
    if (!due) return false;
    const [id, timer] = due;
    this.now = timer.at;
    if (timer.every === null) this.timers.delete(id);
    else timer.at += Math.max(timer.every, 1);
    timer.run();
    return true;
  }

  reset(): void {
    this.now = 0;
    this.next = 1;
    this.timers.clear();
  }
}

export const clock = new Clock();
export type Page = Window & typeof globalThis;
let page: Page | null = null;

/** Puts a page into this process, once. React and what else reads `window` as it loads must be loaded after it. */
export async function openPage(): Promise<Page> {
  if (page) return page;
  const { Window } = (await import(pathToFileURL(createRequire(KIT_FILE).resolve('happy-dom')).href)) as { Window: new (o: object) => Page };
  const w = new Window({ url: 'http://localhost/', width: 1280, height: 800 });
  const target = globalThis as unknown as Record<string, unknown>;
  const put = (name: string, value: unknown): void => void Object.defineProperty(target, name, { value, configurable: true, writable: true });
  for (const name of Object.getOwnPropertyNames(w)) {
    if (name in target && !['navigator', 'Event', 'EventTarget', 'MessageChannel', 'MessagePort', 'CustomEvent', 'AbortController', 'AbortSignal', 'FormData'].includes(name)) continue;
    if (/^[A-Z]|^(document|navigator|location|history|localStorage|sessionStorage|getComputedStyle|matchMedia|getSelection|customElements|scrollTo|scrollBy|innerWidth|innerHeight|devicePixelRatio|screen)$/.test(name)) put(name, (w as unknown as Record<string, unknown>)[name]);
  }
  for (const name of ['document', 'getComputedStyle', 'matchMedia', 'getSelection', 'scrollTo', 'scrollBy'] as const) {
    const value = w[name] as unknown;
    put(name, typeof value === 'function' ? value.bind(w) : value);
  }
  put('window', w);
  put('self', w);
  const time = {
    setTimeout: (run: (...a: unknown[]) => void, ms = 0, ...a: unknown[]) => clock.set(() => run(...a), ms),
    setInterval: (run: (...a: unknown[]) => void, ms = 0, ...a: unknown[]) => clock.set(() => run(...a), ms, ms),
    requestAnimationFrame: (run: (now: number) => void) => clock.set(() => run(clock.now), 16),
    clearTimeout: (id: number) => clock.clear(id),
    clearInterval: (id: number) => clock.clear(id),
    cancelAnimationFrame: (id: number) => clock.clear(id),
    requestIdleCallback: (run: (d: object) => void) => clock.set(() => run({ didTimeout: false, timeRemaining: () => 5 }), 1),
    cancelIdleCallback: (id: number) => clock.clear(id),
  };
  for (const [name, value] of Object.entries(time)) {
    put(name, value);
    Object.defineProperty(w, name, { value, configurable: true, writable: true });
  }
  put('IS_REACT_ACT_ENVIRONMENT', true);
  // without the browser's own animations a library works out every value itself, frame by frame, where a test can see it
  delete (w.Element.prototype as { animate?: unknown }).animate;
  // a browser makes text of whatever this is given; happy-dom shows nothing for the number 0
  const text = Object.getOwnPropertyDescriptor(w.Element.prototype, 'textContent')!;
  Object.defineProperty(w.Element.prototype, 'textContent', { ...text, set: function (this: Element, value: unknown) { text.set!.call(this, value === null ? null : String(value)); } });
  page = w;
  return w;
}

/** The same start for every run: time, chance and an empty page. */
export function cleanPage(): void {
  clock.reset();
  let seed = 7;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const byte = (): number => Math.floor(Math.random() * 256);
  const chance = {
    getRandomValues: <T extends ArrayBufferView>(into: T): T => (new Uint8Array(into.buffer, into.byteOffset, into.byteLength).forEach((_, i, all) => (all[i] = byte())), into),
    randomUUID: () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (byte() % 16).toString(16)),
  };
  for (const [name, value] of Object.entries(chance)) Object.defineProperty(crypto, name, { value, configurable: true, writable: true });
  Date.now = () => 1_700_000_000_000 + clock.now;
  performance.now = () => clock.now;
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  document.body.removeAttribute('class');
  localStorage.clear();
  sessionStorage.clear();
}
