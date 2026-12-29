/**
 * What crosses between the app and a part of it that runs in a web view. A web view is a page of its own: nothing but text
 * gets in or out. So values are written as JSON, with a word of their own for what JSON cannot say (a date, a set, NaN),
 * and a function stays on its side: the other one gets a function that asks for it to be run.
 */
export type Crossed = null | boolean | number | string | Crossed[] | { [key: string]: Crossed };
export type Run = (...args: unknown[]) => unknown;

const WORD = '$morph';
const NOTHING: Crossed = { [WORD]: 'undefined' };
const word = (name: string, value: Crossed): Crossed => ({ [WORD]: name, value });

/** An event, an element of either side, or what React makes of a tag: things that only exist where they are. */
function staysWhereItIs(value: object): boolean {
  return '$$typeof' in value || 'nativeEvent' in value || 'nodeType' in value || typeof Reflect.get(value, 'preventDefault') === 'function' || Reflect.get(value, 'window') === value;
}

/**
 * Writes a value down. `keep` is given each function in it, with the path that names it (`items.0.onPress`); without `keep`
 * functions are left out, as is what can only exist where it is.
 */
export function pack(value: unknown, keep?: (run: Run, path: string) => void, path = '', above: readonly object[] = []): Crossed {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? value : word('number', Object.is(value, -0) ? '-0' : String(value));
  if (typeof value === 'bigint') return word('bigint', String(value));
  if (typeof value === 'function') {
    if (!keep) return NOTHING;
    keep(value as Run, path);
    return word('function', path);
  }
  if (typeof value !== 'object' || above.includes(value) || staysWhereItIs(value)) return NOTHING;

  const inside = [...above, value];
  const at = (key: string | number): string => (path ? `${path}.${key}` : String(key));
  const list = (values: readonly unknown[]): Crossed[] => values.map((one, i) => pack(one, keep, at(i), inside));
  if (Array.isArray(value)) return list(value);
  if (value instanceof Date) return word('date', pack(value.getTime()));
  if (value instanceof Set) return word('set', list([...value]));
  if (value instanceof Map) return word('map', list([...value]));
  if (value instanceof RegExp) return word('regexp', [value.source, value.flags]);
  if (value instanceof Error) return word('error', [value.name, value.message]);
  const entries = Object.entries(value).filter(([, one]) => one !== undefined);
  const written = entries.map(([key, one]) => [key, pack(one, keep, at(key), inside)] as const);
  // an object that has our own word as a key is written as a list, so that it is not read as one
  return WORD in value ? word('object', written.map(([key, one]) => [key, one])) : Object.fromEntries(written);
}

/** Reads a value back. `ask` makes the function that stands for one of the other side. */
export function unpack(value: Crossed, ask?: (path: string) => Run): unknown {
  if (value === null || typeof value !== 'object') return value;
  const list = (values: Crossed | undefined): unknown[] => (Array.isArray(values) ? values.map((one) => unpack(one, ask)) : []);
  if (Array.isArray(value)) return list(value);
  const name = value[WORD];
  if (name === undefined) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, unpack(one, ask)]));
  const held = value['value'] ?? null;
  switch (name) {
    case 'number':
      return Number(held);
    case 'bigint':
      return BigInt(String(held));
    case 'function':
      return ask?.(String(held));
    case 'date':
      return new Date(Number(unpack(held)));
    case 'set':
      return new Set(list(held));
    case 'map':
      return new Map(list(held) as [unknown, unknown][]);
    case 'regexp': {
      const [source, flags] = list(held);
      return new RegExp(String(source), String(flags));
    }
    case 'error': {
      const [kind, message] = list(held);
      return Object.assign(new Error(String(message)), { name: String(kind) });
    }
    case 'object':
      return Object.fromEntries(list(held) as [string, unknown][]);
    default:
      return undefined;
  }
}
