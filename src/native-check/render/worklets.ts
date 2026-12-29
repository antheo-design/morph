import type { Phone } from './phone.js';
import { RenderError } from './errors.js';

type Fn = (...args: unknown[]) => unknown;

/** What the worklets Babel plugin leaves on a function it compiled. */
interface Compiled extends Fn {
  __workletHash?: number;
  /** what the function uses from outside, in the order its code unpacks it */
  __closure?: unknown[];
  __initData?: { code: string; sourceMap?: string };
}

const isPlain = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value) as object | null;
  // the realm of the component has an Object of its own
  return proto === null || Object.getPrototypeOf(proto) === null;
};
const COPIED = /^\[object (?:Map|Set|RegExp|Error|ArrayBuffer|DataView|\w+Array)\]$/;

/**
 * The line between a phone's two JavaScript threads. A worklet runs on the UI thread, in a runtime of its own: it gets
 * copies of what it captured, and any function among them that is no worklet throws when it is called there. The render
 * check has one thread, so it does what react-native-worklets does at that line: it runs a worklet from the code the
 * Babel plugin made of it, with captured values passed through `toUI`.
 */
export class Worklets {
  private readonly copies = new WeakMap<object, unknown>();
  /** a function handed over that is no worklet → the function itself */
  private readonly originals = new WeakMap<object, Fn>();
  /** what works on both threads: exports of Reanimated, worklets and Skia, and worklets already handed over */
  private readonly both = new WeakSet<object>();
  /** says of a value that native code holds it, so both threads get the same one */
  private readonly held: ((value: object) => boolean)[] = [];

  constructor(private readonly phone: Phone) {}

  /** Marks something of a stand-in as working on the UI thread, as it does on a phone. */
  shared<T>(value: T): T {
    if ((typeof value === 'object' && value !== null) || typeof value === 'function') this.both.add(value);
    return value;
  }

  /** Objects of native code (a path of Skia) cross to the UI thread as they are. */
  passes(test: (value: object) => boolean): void {
    this.held.push(test);
  }

  /** Whether the build would make a worklet of a function: the plugin did, or it is a library's own. */
  is(fn: unknown): fn is Compiled {
    return typeof fn === 'function' && ('__workletHash' in fn || this.both.has(fn) || /^[^{]*\{\s*["']worklet["']/.test(Function.prototype.toString.call(fn)));
  }

  /** A value as a worklet that captured it, or was passed it, sees it. */
  toUI(value: unknown, within: readonly object[] = []): unknown {
    if (typeof value === 'function') return this.functionOnUI(value as Compiled);
    if (typeof value !== 'object' || value === null || this.both.has(value) || this.held.some((test) => test(value))) return value;
    if (!('__esModule' in value) && ('_isReanimatedSharedValue' in value || '$$typeof' in value)) return value;
    const known = this.copies.get(value);
    if (known !== undefined) return known;
    if (within.includes(value)) throw new RenderError('thread', 'A worklet captures an object that holds itself, which cannot be copied to the UI thread.');
    const inner = [...within, value];
    if ('__esModule' in value) return new Proxy({}, { get: (_, name) => this.toUI((value as Record<string | symbol, unknown>)[name], inner) });
    let copy: unknown;
    if (Array.isArray(value)) copy = value.map((v) => this.toUI(v, inner));
    else if (isPlain(value)) copy = Object.fromEntries(Object.entries(value).map(([name, v]) => [name, this.toUI(v, inner)]));
    else if (COPIED.test(Object.prototype.toString.call(value))) return value;
    else {
      this.phone.log.push({ level: 'warn', text: `[Worklets] Cannot copy value of type \`${value.constructor?.name ?? 'unknown'}\`: the worklet gets undefined.` });
      return undefined;
    }
    this.copies.set(value, copy);
    this.settle(value);
    return copy;
  }

  /** In development the library makes what a worklet captured read-only, for a change would never reach the copy. */
  private settle(value: object): void {
    for (const [name, held] of Object.entries(value)) {
      if (!Object.getOwnPropertyDescriptor(value, name)?.configurable) continue;
      Object.defineProperty(value, name, {
        enumerable: true,
        get: () => held as unknown,
        set: () => void this.phone.log.push({ level: 'warn', text: `Tried to modify key \`${name}\` of an object which has been already passed to a worklet: the change is lost.` }),
      });
    }
  }

  private functionOnUI(fn: Compiled): Fn {
    if (this.both.has(fn) || this.originals.has(fn)) return fn;
    const known = this.copies.get(fn) as Fn | undefined;
    if (known) return known;
    let made: Fn;
    const { name: called } = fn;
    if (fn.__initData) made = this.shared(this.run(fn));
    else if (this.is(fn)) return fn;
    else {
      const name = /^bound dispatch/.test(called) ? 'a state setter' : called || 'a function';
      made = () => {
        throw new RenderError('thread', `A worklet calls ${name}, which is no worklet: worklets run on the UI thread, and that crashes on a phone. Call it through scheduleOnRN (react-native-worklets).`);
      };
      this.originals.set(made, fn);
    }
    this.copies.set(fn, made);
    return made;
  }

  /** The worklet, run as the UI thread runs it; while React renders, as it is, for that is on the JavaScript thread. */
  private run(fn: Compiled): Fn {
    let onUI: Fn | null = null;
    const run = (...args: unknown[]): unknown => {
      if (this.phone.rendering) return fn(...args);
      if (!onUI) {
        const { code, sourceMap } = fn.__initData ?? { code: '' };
        // a worklet that calls itself finds itself under this name
        const self: Record<string, unknown> = { __closure: (fn.__closure ?? []).map((v) => this.toUI(v)), __initData: fn.__initData };
        onUI = (this.phone.realm.worklet(code, sourceMap) as Fn).bind(self);
        self['_recur'] = onUI;
      }
      return this.phone.worklet(() => (onUI as Fn)(...args));
    };
    return Object.assign(run, { __workletHash: fn.__workletHash, __closure: fn.__closure, __initData: fn.__initData });
  }

  /** The function a worklet hands back to the JavaScript thread. */
  toJS(fn: unknown, by: string): Fn {
    if (typeof fn !== 'function') throw new RenderError('thread', `${by} is given ${fn === null ? 'null' : typeof fn}, where it takes a function.`);
    const original = this.originals.get(fn);
    if (original) return original;
    if (this.phone.thread === 'ui' && !this.is(fn)) throw new RenderError('thread', `${by} is given a function made inside a worklet. It must be made in the component, and what it needs passed after it: ${by === 'runOnJS' ? 'runOnJS(close)(value)' : `${by}(close, value)`}.`);
    return fn as Fn;
  }
}
