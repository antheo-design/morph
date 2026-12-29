import { CAPSULE_FORMAT, CAPSULE_VERSION, type Capsule, type Thing } from './types.js';
import { ERROR_NAMES, NUMBER_SIZE, base64Size, isBase64 } from './values.js';

/**
 * Reads a capsule that came from outside: from another window, over the network, from a file. All of it is checked before
 * any of it is used, and the first thing that is wrong refuses the whole, with its place. What passes can be opened without
 * another look: every number of a thing is in range, every kind is one we make, every text of bytes is bytes.
 */

export const LIMITS = {
  /** of the text, in characters */
  text: 16_000_000,
  things: 200_000,
  /** of all packed values together */
  values: 2_000_000,
  instances: 20_000,
  elements: 20_000,
  left: 2_000,
  /** of a component's place, and of any name */
  depth: 500,
  name: 500,
  pattern: 5_000,
} as const;

export type ReadCapsule = { capsule: Capsule } | { problem: string };

class Refused extends Error {}

export function readCapsule(source: string | unknown): ReadCapsule {
  try {
    if (typeof source === 'string' && source.length > LIMITS.text) refuse('The capsule', `is longer than ${LIMITS.text.toLocaleString('en')} characters`);
    let value = source;
    if (typeof source === 'string') {
      try {
        value = JSON.parse(source);
      } catch {
        refuse('The capsule', 'is not JSON');
      }
    }
    return { capsule: capsuleOf(value) };
  } catch (e) {
    if (e instanceof Refused) return { problem: e.message };
    throw e;
  }
}

function refuse(at: string, what: string): never {
  throw new Refused(`${at} ${what}.`);
}

function capsuleOf(value: unknown): Capsule {
  const at = 'The capsule';
  const o = object(value, at);
  if (o.format !== CAPSULE_FORMAT) refuse(at, 'is not one of ours: its format has another name');
  if (o.version !== CAPSULE_VERSION) refuse(at, `has version ${JSON.stringify(o.version) ?? 'nothing'}, and this Morph reads version ${CAPSULE_VERSION}`);
  only(o, ['format', 'version', 'time', 'root', 'instances', 'elements', 'things', 'left'], at);
  number(o.time, 'time');
  name(o.root, 'root');

  let values = 0;
  const things = list(o.things, 'things', LIMITS.things);
  const packed = (p: unknown, where: string): void => {
    if (++values > LIMITS.values) refuse(at, `holds more than ${LIMITS.values.toLocaleString('en')} values`);
    if (p === null || typeof p === 'string' || typeof p === 'boolean') return;
    if (typeof p === 'number') return Number.isFinite(p) ? undefined : refuse(where, 'is not a number JSON can hold');
    if (!Array.isArray(p)) refuse(where, 'is not a packed value');
    const [kind, text] = p as unknown[];
    if (typeof kind === 'number' && p.length === 1) return index(kind, things.length) ? undefined : refuse(where, `asks for thing ${kind}, which is not there`);
    if (p.length === 1 && (kind === 'undefined' || kind === 'NaN' || kind === 'Infinity' || kind === '-Infinity' || kind === '-0')) return;
    if (p.length === 2 && kind === 'bigint' && typeof text === 'string' && /^-?\d{1,5000}$/.test(text)) return;
    if (p.length === 2 && kind === 'symbol' && typeof text === 'string') return;
    refuse(where, 'is not a packed value');
  };
  things.forEach((t, i) => thing(t, `things[${i}]`, things, packed));

  const places = new Set<string>();
  list(o.instances, 'instances', LIMITS.instances).forEach((value, i) => {
    const where = `instances[${i}]`;
    const instance = object(value, where);
    only(instance, ['place', 'component', 'cells'], where);
    place(instance.place, `${where}.place`);
    name(instance.component, `${where}.component`);
    const key = JSON.stringify(instance.place);
    if (places.has(key)) refuse(where, 'stands where another instance stands');
    places.add(key);
    const cells = new Set<string>();
    list(instance.cells, `${where}.cells`, LIMITS.values).forEach((cell, k) => {
      const [id, held] = pair(cell, `${where}.cells[${k}]`);
      name(id, `${where}.cells[${k}]`);
      if (cells.has(id as string)) refuse(`${where}.cells[${k}]`, `is the second one called ${JSON.stringify(id)}`);
      cells.add(id as string);
      packed(held, `${where}.cells[${k}]`);
    });
  });

  list(o.elements, 'elements', LIMITS.elements).forEach((value, i) => element(value, `elements[${i}]`));

  list(o.left, 'left', LIMITS.left).forEach((value, i) => {
    const where = `left[${i}]`;
    const left = object(value, where);
    only(left, ['place', 'name', 'at', 'why'], where);
    if (left.place !== null) place(left.place, `${where}.place`);
    name(left.name, `${where}.name`);
    if (typeof left.at !== 'string' || typeof left.why !== 'string') refuse(where, 'does not say what stayed behind and why');
  });
  return o as unknown as Capsule;
}

function thing(value: unknown, at: string, things: readonly unknown[], packed: (p: unknown, at: string) => void): void {
  const o = object(value, at);
  const is = o.is as Thing['is'];
  if (o.frozen !== undefined && (o.frozen !== true || (is !== 'object' && is !== 'array'))) refuse(at, 'cannot be frozen');
  switch (is) {
    case 'object': {
      only(o, ['is', 'entries', 'bare', 'frozen'], at);
      if (o.bare !== undefined && o.bare !== true) refuse(at, 'has a `bare` that is not true');
      const keys = new Set<string>();
      list(o.entries, `${at}.entries`, LIMITS.values).forEach((entry, i) => {
        const [key, held] = pair(entry, `${at}.entries[${i}]`);
        if (typeof key !== 'string') refuse(`${at}.entries[${i}]`, 'has a name that is not text');
        if (key === '__proto__') refuse(`${at}.entries[${i}]`, 'is called __proto__');
        if (keys.has(key as string)) refuse(`${at}.entries[${i}]`, `is the second one called ${JSON.stringify(key)}`);
        keys.add(key as string);
        packed(held, `${at}.entries[${i}]`);
      });
      return;
    }
    case 'array': {
      only(o, ['is', 'items', 'holes', 'frozen'], at);
      const items = list(o.items, `${at}.items`, LIMITS.values);
      items.forEach((item, i) => packed(item, `${at}.items[${i}]`));
      if (o.holes !== undefined) list(o.holes, `${at}.holes`, items.length).forEach((hole, i) => index(hole, items.length) || refuse(`${at}.holes[${i}]`, 'is outside the list'));
      return;
    }
    case 'map':
      only(o, ['is', 'entries'], at);
      list(o.entries, `${at}.entries`, LIMITS.values).forEach((entry, i) => {
        const [key, held] = pair(entry, `${at}.entries[${i}]`);
        packed(key, `${at}.entries[${i}]`);
        packed(held, `${at}.entries[${i}]`);
      });
      return;
    case 'set':
      only(o, ['is', 'items'], at);
      list(o.items, `${at}.items`, LIMITS.values).forEach((item, i) => packed(item, `${at}.items[${i}]`));
      return;
    case 'date':
      only(o, ['is', 'time'], at);
      if (o.time !== null) number(o.time, `${at}.time`);
      return;
    case 'regexp':
      only(o, ['is', 'source', 'flags', 'last'], at);
      if (typeof o.source !== 'string' || typeof o.flags !== 'string' || o.source.length > LIMITS.pattern) refuse(at, 'is not a pattern');
      if (o.last !== undefined && !index(o.last, Number.MAX_SAFE_INTEGER)) refuse(at, 'has a `last` that is not a place in a text');
      if (!works(() => new RegExp(o.source as string, o.flags as string))) refuse(at, 'is not a pattern');
      return;
    case 'url':
      only(o, ['is', 'href'], at);
      if (typeof o.href !== 'string' || !works(() => new URL(o.href as string))) refuse(at, 'is not an address');
      return;
    case 'error':
      only(o, ['is', 'name', 'message'], at);
      if (!(ERROR_NAMES as readonly unknown[]).includes(o.name) || typeof o.message !== 'string') refuse(at, 'is not an error we know');
      return;
    case 'bytes':
      only(o, ['is', 'data'], at);
      if (typeof o.data !== 'string' || !isBase64(o.data)) refuse(at, 'is not base64');
      return;
    case 'numbers': {
      only(o, ['is', 'kind', 'bytes', 'offset', 'length'], at);
      const size = Object.prototype.hasOwnProperty.call(NUMBER_SIZE, String(o.kind)) ? NUMBER_SIZE[o.kind as keyof typeof NUMBER_SIZE] : refuse(at, 'is a kind of list we do not know');
      const under = Array.isArray(o.bytes) && o.bytes.length === 1 && index(o.bytes[0], things.length) ? (things[o.bytes[0] as number] as Partial<Thing> | null) : null;
      if (under?.is !== 'bytes' || typeof under.data !== 'string') refuse(at, 'does not stand on bytes');
      if (!index(o.offset, Infinity) || !index(o.length, Infinity) || (o.offset as number) % size !== 0) refuse(at, 'starts between two numbers');
      if ((o.offset as number) + (o.length as number) * size > base64Size(under.data)) refuse(at, 'reaches past its bytes');
      return;
    }
    default:
      refuse(at, 'is a kind of thing we do not know');
  }
}

function element(value: unknown, at: string): void {
  const o = object(value, at);
  only(o, ['tag', 'nth', 'text', 'checked', 'mixed', 'chosen', 'scroll', 'open', 'modal', 'media', 'focused', 'selection'], at);
  if (typeof o.tag !== 'string' || !/^[a-z][a-z0-9-]{0,60}$/.test(o.tag) || !index(o.nth, Infinity)) refuse(at, 'does not say which element it is');
  if (o.text !== undefined && typeof o.text !== 'string') refuse(at, 'has a text that is not text');
  if (o.checked !== undefined && typeof o.checked !== 'boolean') refuse(at, 'has a `checked` that is not true or false');
  for (const flag of ['mixed', 'open', 'modal', 'focused'] as const) if (o[flag] !== undefined && o[flag] !== true) refuse(at, `has a \`${flag}\` that is not true`);
  if (o.chosen !== undefined) list(o.chosen, `${at}.chosen`, LIMITS.elements).forEach((c) => index(c, Infinity) || refuse(at, 'has a choice that is not a place'));
  if (o.scroll !== undefined) list(o.scroll, `${at}.scroll`, 2, 2).forEach((n) => number(n, `${at}.scroll`));
  if (o.selection !== undefined) {
    const [start, end, direction] = list(o.selection, `${at}.selection`, 3, 3);
    if (!index(start, Infinity) || !index(end, Infinity) || (direction !== 'forward' && direction !== 'backward' && direction !== 'none')) refuse(at, 'has a selection that is not one');
  }
  if (o.media !== undefined) {
    const media = object(o.media, `${at}.media`);
    only(media, ['time', 'playing', 'volume', 'muted', 'rate'], `${at}.media`);
    for (const key of ['time', 'volume', 'rate'] as const) number(media[key], `${at}.media.${key}`);
    if (typeof media.playing !== 'boolean' || typeof media.muted !== 'boolean') refuse(`${at}.media`, 'does not say whether it plays');
    if ((media.time as number) < 0 || (media.volume as number) < 0 || (media.volume as number) > 1 || (media.rate as number) <= 0 || (media.rate as number) > 16) refuse(`${at}.media`, 'has a number out of range');
  }
}

function place(value: unknown, at: string): void {
  list(value, at, LIMITS.depth).forEach((entry, i) => {
    const [component, before] = pair(entry, `${at}[${i}]`);
    name(component, `${at}[${i}]`);
    if (!index(before, LIMITS.instances)) refuse(`${at}[${i}]`, 'does not say how many came before');
  });
}

function object(value: unknown, at: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) refuse(at, 'is not an object');
  return value as Record<string, unknown>;
}

function list(value: unknown, at: string, most: number, least = 0): unknown[] {
  if (!Array.isArray(value)) refuse(at, 'is not a list');
  if (value.length > most) refuse(at, `holds more than ${most.toLocaleString('en')}`);
  if (value.length < least) refuse(at, `holds fewer than ${least}`);
  return value;
}

function pair(value: unknown, at: string): [unknown, unknown] {
  const both = list(value, at, 2, 2);
  return [both[0], both[1]];
}

function number(value: unknown, at: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) refuse(at, 'is not a number');
}

function name(value: unknown, at: string): void {
  if (typeof value !== 'string' || value === '' || value.length > LIMITS.name) refuse(at, 'is not a name');
}

/** Nothing is let through that we do not know: a later version says so by its number. */
function only(o: Record<string, unknown>, known: readonly string[], at: string): void {
  const other = Object.keys(o).find((key) => !known.includes(key));
  if (other !== undefined) refuse(at, `has a part we do not know, ${JSON.stringify(other.slice(0, 60))}`);
}

const index = (value: unknown, below: number): boolean => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < below;

function works(run: () => unknown): boolean {
  try {
    run();
    return true;
  } catch {
    return false;
  }
}

