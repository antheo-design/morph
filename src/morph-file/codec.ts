import * as t from '@babel/types';
import { errorMessage, MorphError } from '../utils/errors.js';
import { damaged, type Json, type JsonObject } from './json.js';

/**
 * How one kind of value is written in a .morph file and read back. Both ways stand next to each other, so a field cannot be
 * written and forgotten when reading. `write` gives undefined for a value that is left out; `read` gets null for one that
 * is not there.
 */
export interface Codec<T> {
  write(value: T): Json | undefined;
  read(json: Json | undefined, path: string): T;
}

const wrong = (path: string, what: string): MorphError => damaged(`${path || 'The file'} should be ${what}.`);

export const word: Codec<string> = {
  write: (v) => v,
  read(json, path) {
    if (typeof json !== 'string') throw wrong(path, 'a text');
    return json;
  },
};

/** A text that has to be one kind of name, since it is written into code as it is. */
export function named(what: string, is: (text: string) => boolean): Codec<string> {
  return {
    write: (v) => v,
    read(json, path) {
      const given = word.read(json, path);
      if (!is(given)) throw wrong(path, `${what}, and ${JSON.stringify(given.slice(0, 60))} is none`);
      return given;
    },
  };
}

/** What code calls a value: a name JavaScript lets a constant have. */
export const variable = named('a name code can use', (v) => t.isValidIdentifier(v));

/** One of a few words. */
export function oneOf<W extends string>(...words: W[]): Codec<W> {
  return {
    write: (v) => v,
    read(json, path) {
      const found = words.find((w) => w === json);
      if (found === undefined) throw wrong(path, `one of ${words.join(', ')}`);
      return found;
    },
  };
}

/** True, or left out. */
export const flag: Codec<boolean> = {
  write: (v) => v || undefined,
  read(json, path) {
    if (json === undefined) return false;
    if (json !== true) throw wrong(path, 'true, or left out');
    return true;
  },
};

export const count: Codec<number> = {
  write: (v) => v,
  read(json, path) {
    if (typeof json !== 'number' || !Number.isInteger(json) || json < 0 || json > 1e6) throw wrong(path, 'a whole number, no larger than a million');
    return json;
  },
};

/** A text as lines: one line as it is, more as a list. */
export const lines: Codec<string> = {
  write(v) {
    const all = v.split('\n');
    return all.length === 1 ? v : all;
  },
  read(json, path) {
    if (typeof json === 'string') return json;
    if (!Array.isArray(json) || !json.every((l) => typeof l === 'string')) throw wrong(path, 'a text, or a list of lines');
    return json.join('\n');
  },
};

export function list<T>(of: Codec<T>, most = 20_000): Codec<T[]> {
  return {
    write: (v) => v.map((x) => of.write(x) ?? null),
    read(json, path) {
      if (!Array.isArray(json)) throw wrong(path, 'a list');
      if (json.length > most) throw wrong(path, `a list of no more than ${most}`);
      return json.map((x, i) => of.read(x, `${path}[${i}]`));
    },
  };
}

/** A list that is left out when it is empty. */
export function some<T>(of: Codec<T>, most?: number): Codec<T[]> {
  const whole = list(of, most);
  return { write: (v) => (v.length ? whole.write(v) : undefined), read: (json, path) => (json === undefined ? [] : whole.read(json, path)) };
}

/** Null, or left out. */
export function maybe<T>(of: Codec<T>): Codec<T | null> {
  return { write: (v) => (v === null ? undefined : of.write(v)), read: (json, path) => (json === undefined ? null : of.read(json, path)) };
}

/** Undefined, or left out: for a field that says something only when it is there. */
export function optional<T>(of: Codec<T>): Codec<T | undefined> {
  return { write: (v) => (v === undefined || v === null ? undefined : of.write(v)), read: (json, path) => (json === undefined ? undefined : of.read(json, path)) };
}

/** Words with a value each, in their order. `key`: what the words have to be. */
export function dictionary<T>(of: Codec<T>, key: Codec<string> = word): Codec<Map<string, T>> {
  return {
    write: (v) => Object.fromEntries([...v].map(([name, x]) => [name, of.write(x) ?? null])),
    read(json, path) {
      if (!isObject(json)) throw wrong(path, 'an object');
      return new Map(Object.entries(json).map(([name, x]) => [key.read(name, `A name in ${path}`), of.read(x, `${path}.${name}`)]));
    },
  };
}

/** A value kept as text that is not simply its text: what cannot be read is told with the place in the file. */
export function text<T>(print: (value: T) => string, parse: (text: string) => T): Codec<T> {
  return {
    write: (v) => lines.write(print(v)),
    read(json, path) {
      const given = lines.read(json, path);
      try {
        return parse(given);
      } catch (error) {
        throw damaged(`${path}: ${errorMessage(error)}`);
      }
    },
  };
}

type Fields<T> = { [K in keyof Required<T>]: Codec<T[K]> };

/** An object with these fields and no others, written in this order. */
export function record<T extends object>(fields: Fields<T>): Codec<T> {
  const names = Object.keys(fields) as (keyof T & string)[];
  return {
    write(v) {
      const out: JsonObject = {};
      for (const name of names) {
        const json = fields[name].write(v[name]);
        if (json !== undefined) out[name] = json;
      }
      return out;
    },
    read(json, path) {
      const from = objectAt(json, path, names);
      const out: Partial<T> = {};
      for (const name of names) {
        const value = fields[name].read(from[name], path ? `${path}.${name}` : name);
        if (value !== undefined) out[name] = value;
      }
      return out as T;
    },
  };
}

const isObject = (json: Json | undefined): json is JsonObject => json !== null && typeof json === 'object' && !Array.isArray(json);

/** An object that has no fields but the ones it may have: another one was put there by something else than this format. */
export function objectAt(json: Json | undefined, path: string, known: readonly string[]): JsonObject {
  if (!isObject(json)) throw wrong(path, 'an object');
  for (const key of Object.keys(json)) if (!known.includes(key)) throw damaged(`${path || 'The file'} has a field ${JSON.stringify(key.slice(0, 60))}, which this format does not have.`);
  return json;
}
