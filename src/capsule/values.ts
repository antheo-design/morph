import type { CapsuleLeft, ErrorName, NumbersKind, Packed, Thing } from './types.js';

/**
 * Values in and out of a capsule. A value travels whole or not at all: a list of menu items without their `onClick` would
 * look right and fail when it is used, so the first thing that cannot travel leaves the whole value behind, by name.
 *
 * Both ways work through a list of what is still to do, not by calling themselves, so a long chain of objects cannot run
 * out of stack.
 */

export interface PackOptions {
  /**
   * What a framework put around a value, taken off: Vue's reactive proxies, Svelte's. Called for every object before
   * anything is read from it. The answer must be the same object each time, or shared things would become two.
   */
  unwrap?: (value: object) => object;
}

export interface Packer {
  things: Thing[];
  /** The packed value, or where inside it something stands that cannot travel, and why. */
  pack: (value: unknown) => { value: Packed } | { left: Pick<CapsuleLeft, 'at' | 'why'> };
}

/** The size of one number of each kind, in bytes. */
export const NUMBER_SIZE: Readonly<Record<NumbersKind, number>> = {
  Int8Array: 1, Uint8Array: 1, Uint8ClampedArray: 1, Int16Array: 2, Uint16Array: 2, Int32Array: 4, Uint32Array: 4,
  Float32Array: 4, Float64Array: 8, BigInt64Array: 8, BigUint64Array: 8, DataView: 1,
};
const NUMBER_KINDS = Object.keys(NUMBER_SIZE);
export const ERROR_NAMES: readonly ErrorName[] = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError'];

type Todo = { value: unknown; at: string; put: (packed: Packed) => void };

export function packer(options: PackOptions = {}): Packer {
  const things: Thing[] = [];
  const known = new Map<object, number>();

  const pack: Packer['pack'] = (root) => {
    // what this value added is taken back when it turns out that it cannot travel
    const before = things.length;
    const added: object[] = [];
    let result: Packed = null;
    const todo: Todo[] = [{ value: root, at: '', put: (packed) => void (result = packed) }];
    for (let next = todo.pop(); next; next = todo.pop()) {
      const { value, at, put } = next;
      const plain = packPlain(value);
      if (plain !== undefined) {
        put(plain);
        continue;
      }
      const why = typeof value === 'function' ? 'it is a function' : typeof value === 'symbol' ? 'it is a symbol of its own' : null;
      if (why === null) {
        const object = options.unwrap ? options.unwrap(value as object) : (value as object);
        const seen = known.get(object);
        if (seen !== undefined) {
          put([seen]);
          continue;
        }
        const index = things.length;
        const made = thingOf(object, at);
        if ('thing' in made) {
          if (Object.isFrozen(object) && (made.thing.is === 'object' || made.thing.is === 'array')) made.thing.frozen = true;
          things.push(made.thing);
          known.set(object, index);
          added.push(object);
          put([index]);
          // the last is done first: turned round, so that things are numbered in the order they are written
          for (let i = made.inside.length - 1; i >= 0; i--) todo.push(made.inside[i] as Todo);
          continue;
        }
        things.length = before;
        for (const one of added) known.delete(one);
        return { left: made };
      }
      things.length = before;
      for (const one of added) known.delete(one);
      return { left: { at, why } };
    }
    return { value: result };
  };
  return { things, pack };
}

/** A value without an identity, packed; undefined when it has one or cannot travel. */
function packPlain(value: unknown): Packed | undefined {
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      if (Number.isNaN(value)) return ['NaN'];
      if (value === Infinity) return ['Infinity'];
      if (value === -Infinity) return ['-Infinity'];
      return Object.is(value, -0) ? ['-0'] : value;
    case 'undefined':
      return ['undefined'];
    case 'bigint':
      return ['bigint', value.toString()];
    case 'symbol': {
      const key = Symbol.keyFor(value);
      return key === undefined ? undefined : ['symbol', key];
    }
    case 'object':
      return value === null ? null : undefined;
    default:
      return undefined;
  }
}

/** Its class, as the engine knows it: also right for objects of another window, whose `instanceof` answers false. */
const kindOf = (value: object): string => Object.prototype.toString.call(value).slice(8, -1);

function thingOf(value: object, at: string): { thing: Thing; inside: Todo[] } | { at: string; why: string } {
  const why = whyNot(value);
  if (why) return { at, why };
  const inside: Todo[] = [];
  const kind = kindOf(value);
  if (Array.isArray(value)) {
    const items: Packed[] = new Array(value.length).fill(null);
    const holes: number[] = [];
    for (let i = 0; i < value.length; i++) {
      if (i in value) inside.push({ value: value[i], at: `${at}[${i}]`, put: (p) => void (items[i] = p) });
      else holes.push(i);
    }
    const extra = Object.keys(value).find((key) => !isIndex(key, value.length));
    if (extra !== undefined) return { at: step(at, extra), why: 'it is a property put on a list' };
    return { thing: { is: 'array', items, ...(holes.length ? { holes } : {}) }, inside };
  }
  if (kind === 'Map') {
    const entries: [Packed, Packed][] = [];
    let i = 0;
    for (const [key, held] of value as Map<unknown, unknown>) {
      const entry: [Packed, Packed] = [null, null];
      entries.push(entry);
      const name = typeof key === 'string' || typeof key === 'number' ? JSON.stringify(key) : `entry ${i}`;
      inside.push({ value: key, at: `${at}(key ${i})`, put: (p) => void (entry[0] = p) }, { value: held, at: `${at}(${name})`, put: (p) => void (entry[1] = p) });
      i++;
    }
    return { thing: { is: 'map', entries }, inside };
  }
  if (kind === 'Set') {
    const items: Packed[] = [];
    for (const held of value as Set<unknown>) {
      const i = items.push(null) - 1;
      inside.push({ value: held, at: `${at}(${i})`, put: (p) => void (items[i] = p) });
    }
    return { thing: { is: 'set', items }, inside };
  }
  if (kind === 'Date') {
    const time = (value as Date).getTime();
    return { thing: { is: 'date', time: Number.isNaN(time) ? null : time }, inside };
  }
  if (kind === 'RegExp') {
    const { source, flags, lastIndex } = value as RegExp;
    return { thing: { is: 'regexp', source, flags, ...(lastIndex ? { last: lastIndex } : {}) }, inside };
  }
  if (kind === 'URL') return { thing: { is: 'url', href: (value as URL).href }, inside };
  if (kind === 'Error') {
    const error = value as Error;
    return { thing: { is: 'error', name: ERROR_NAMES.find((n) => n === error.name) ?? 'Error', message: String(error.message) }, inside };
  }
  if (kind === 'ArrayBuffer') return { thing: { is: 'bytes', data: toBase64(new Uint8Array(value as ArrayBuffer)) }, inside };
  if (NUMBER_KINDS.includes(kind)) {
    const view = value as Uint8Array;
    const thing: Thing = { is: 'numbers', kind: kind as NumbersKind, bytes: [0], offset: view.byteOffset, length: kind === 'DataView' ? view.byteLength : view.length };
    inside.push({ value: view.buffer, at: `${at}.buffer`, put: (p) => void (thing.bytes = p as [number]) });
    return { thing, inside };
  }

  const entries: [string, Packed][] = [];
  for (const key of Object.keys(value)) {
    if (key === '__proto__') return { at: step(at, key), why: 'its name would change what kind of object it is in' };
    const own = Object.getOwnPropertyDescriptor(value, key);
    if (own && !('value' in own)) return { at: step(at, key), why: 'it is worked out each time it is read (a getter)' };
    const entry: [string, Packed] = [key, null];
    entries.push(entry);
    inside.push({ value: own ? own.value : (value as Record<string, unknown>)[key], at: step(at, key), put: (p) => void (entry[1] = p) });
  }
  const symbol = Object.getOwnPropertySymbols(value).find((s) => Object.prototype.propertyIsEnumerable.call(value, s));
  if (symbol) return { at: `${at}[${String(symbol)}]`, why: 'it is kept under a symbol' };
  return { thing: { is: 'object', entries, ...(Object.getPrototypeOf(value) === null ? { bare: true } : {}) }, inside };
}

const TRAVELS = new Set(['Map', 'Set', 'Date', 'RegExp', 'URL', 'Error', 'ArrayBuffer', ...NUMBER_KINDS]);

/** Why an object cannot travel, as the end of a sentence; null when it can. */
function whyNot(value: object): string | null {
  const element = (value as { $$typeof?: unknown }).$$typeof;
  if (typeof element === 'symbol') return 'it is markup';
  const node = value as { nodeType?: unknown; nodeName?: unknown };
  if (typeof node.nodeType === 'number' && typeof node.nodeName === 'string') return 'it is an element of the page';
  const kind = kindOf(value);
  if (kind === 'Promise' || typeof (value as { then?: unknown }).then === 'function') return 'it is work that is not finished (a promise)';
  if (Array.isArray(value)) return hasClass(value, 'Array') ? classWhy(value) : null;
  if (TRAVELS.has(kind)) {
    if (kind === 'Error' ? !ERROR_NAMES.some((name) => !hasClass(value, name)) : hasClass(value, kind)) return classWhy(value);
    if (kind === 'Error' && Object.prototype.hasOwnProperty.call(value, 'cause')) return 'it is an error that holds its cause';
    const numbered = NUMBER_KINDS.includes(kind);
    return !numbered && Object.keys(value).length > 0 ? `it is a ${kind} with properties put on it` : null;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  // an object of another window has that window's Object.prototype: one that has nothing above it
  if (proto === null || (Object.getPrototypeOf(proto) === null && Object.prototype.hasOwnProperty.call(proto, 'hasOwnProperty'))) return kind === 'Object' ? null : `it is a ${kind}`;
  return classWhy(value);
}

/** Whether it is made by a class of its own that extends a built-in one. */
function hasClass(value: object, builtIn: string): boolean {
  const made = (Object.getPrototypeOf(value) as { constructor?: { name?: string } } | null)?.constructor?.name;
  return made !== builtIn;
}

function classWhy(value: object): string {
  const name = (Object.getPrototypeOf(value) as { constructor?: { name?: string } } | null)?.constructor?.name;
  return name ? `it is an object of the class ${name}` : 'it is an object with a prototype of its own';
}

const isIndex = (key: string, length: number): boolean => String(Number(key) >>> 0) === key && Number(key) < length;
const step = (at: string, key: string): string => (/^[A-Za-z_$][\w$]*$/.test(key) ? (at ? `${at}.${key}` : key) : `${at}[${JSON.stringify(key)}]`);

/**
 * Gives back values of a capsule that check.ts has accepted. Every thing is made once, whoever asks for it, so what was
 * one object before is one object again.
 */
export function unpacker(things: readonly Thing[]): (packed: Packed) => unknown {
  const made = new Map<number, unknown>();

  const plain = (packed: Exclude<Packed, [number]>): unknown => {
    if (!Array.isArray(packed)) return packed;
    switch (packed[0]) {
      case 'undefined':
        return undefined;
      case 'NaN':
        return NaN;
      case 'Infinity':
        return Infinity;
      case '-Infinity':
        return -Infinity;
      case '-0':
        return -0;
      case 'bigint':
        return BigInt(packed[1] ?? '0');
      case 'symbol':
        return Symbol.for(packed[1] ?? '');
    }
  };

  return (root) => {
    const filled: (() => void)[] = [];
    const frozen: object[] = [];
    const todo: number[] = [];
    /** The value itself, or the empty object it will be, which is filled before anyone outside sees it. */
    const get = (packed: Packed): unknown => {
      if (!isThing(packed)) return plain(packed as Exclude<Packed, [number]>);
      const index = packed[0];
      if (!made.has(index)) {
        const thing = things[index];
        if (!thing) throw new Error(`The capsule has no thing number ${index}.`);
        // the numbers of a list need their bytes to be made at all
        if (thing.is === 'numbers') get(thing.bytes);
        made.set(index, empty(thing, made));
        todo.push(index);
      }
      return made.get(index);
    };
    const result = get(root);
    for (let index = todo.pop(); index !== undefined; index = todo.pop()) {
      const thing = things[index] as Thing;
      const target = made.get(index) as object;
      fill(thing, target, get, filled);
      if (thing.frozen) frozen.push(target);
    }
    // maps and sets last: their keys have to be whole things only in name, but the order of entries is the packed one
    for (const run of filled) run();
    for (const one of frozen) Object.freeze(one);
    return result;
  };
}

const isThing = (packed: Packed): packed is [number] => Array.isArray(packed) && typeof packed[0] === 'number';

function empty(thing: Thing, made: ReadonlyMap<number, unknown>): unknown {
  switch (thing.is) {
    case 'object':
      return thing.bare ? Object.create(null) : {};
    case 'array':
      return new Array(thing.items.length);
    case 'map':
      return new Map();
    case 'set':
      return new Set();
    case 'date':
      return new Date(thing.time ?? NaN);
    case 'regexp': {
      const made = new RegExp(thing.source, thing.flags);
      made.lastIndex = thing.last ?? 0;
      return made;
    }
    case 'url':
      return new URL(thing.href);
    case 'error':
      return errorOf(thing.name, thing.message);
    case 'bytes':
      return fromBase64(thing.data).buffer;
    case 'numbers':
      return numbersOf(thing, made.get(thing.bytes[0]) as ArrayBuffer);
  }
}

function fill(thing: Thing, target: object, get: (packed: Packed) => unknown, later: (() => void)[]): void {
  switch (thing.is) {
    case 'object':
      // defined, not assigned: a key such as __proto__ is then a property like any other
      for (const [key, packed] of thing.entries) Object.defineProperty(target, key, { value: get(packed), writable: true, enumerable: true, configurable: true });
      return;
    case 'array': {
      const holes = new Set(thing.holes);
      thing.items.forEach((packed, i) => {
        if (!holes.has(i)) (target as unknown[])[i] = get(packed);
      });
      return;
    }
    case 'map':
      for (const [key, packed] of thing.entries) {
        const entry = [get(key), get(packed)] as const;
        later.push(() => void (target as Map<unknown, unknown>).set(entry[0], entry[1]));
      }
      return;
    case 'set':
      for (const packed of thing.items) {
        const held = get(packed);
        later.push(() => void (target as Set<unknown>).add(held));
      }
      return;
    default:
      return;
  }
}

function errorOf(name: ErrorName, message: string): Error {
  const kinds: Record<ErrorName, new (message: string) => Error> = { Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError };
  return new kinds[name](message);
}

function numbersOf(thing: Extract<Thing, { is: 'numbers' }>, buffer: ArrayBuffer): object {
  const { kind, offset, length } = thing;
  switch (kind) {
    case 'Int8Array':
      return new Int8Array(buffer, offset, length);
    case 'Uint8Array':
      return new Uint8Array(buffer, offset, length);
    case 'Uint8ClampedArray':
      return new Uint8ClampedArray(buffer, offset, length);
    case 'Int16Array':
      return new Int16Array(buffer, offset, length);
    case 'Uint16Array':
      return new Uint16Array(buffer, offset, length);
    case 'Int32Array':
      return new Int32Array(buffer, offset, length);
    case 'Uint32Array':
      return new Uint32Array(buffer, offset, length);
    case 'Float32Array':
      return new Float32Array(buffer, offset, length);
    case 'Float64Array':
      return new Float64Array(buffer, offset, length);
    case 'BigInt64Array':
      return new BigInt64Array(buffer, offset, length);
    case 'BigUint64Array':
      return new BigUint64Array(buffer, offset, length);
    case 'DataView':
      return new DataView(buffer, offset, length);
  }
}

// base64 by hand: pages, phones and Node have it under three names, and btoa takes text, not bytes
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let part = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i] ?? 0, bytes[i + 1], bytes[i + 2]];
    const three = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    part += DIGITS.charAt(three >> 18) + DIGITS.charAt((three >> 12) & 63) + (b === undefined ? '=' : DIGITS.charAt((three >> 6) & 63)) + (c === undefined ? '=' : DIGITS.charAt(three & 63));
    if (part.length > 8190) {
      parts.push(part);
      part = '';
    }
  }
  return parts.join('') + part;
}

/** The bytes of a base64 text that `isBase64` accepts. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const digits = text.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((digits.length * 3) / 4));
  let held = 0;
  let bits = 0;
  let at = 0;
  for (let i = 0; i < digits.length; i++) {
    held = ((held << 6) | DIGITS.indexOf(digits.charAt(i))) & 0xfffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (held >> bits) & 255;
    }
  }
  return bytes;
}

export const isBase64 = (text: string): boolean => text.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(text);

/** How many bytes a base64 text holds. */
export const base64Size = (text: string): number => (text.length / 4) * 3 - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0);
