import * as t from '@babel/types';
import { asMarkup } from './names.js';
import type { FormUnit } from './types.js';

/**
 * The first place where two forms are not the same, as a path into the form with both sides; null when they are the same.
 *
 * Every field of every node counts, types included. Left out is what says nothing about the program: places, comments, the
 * quotes of a string, `{ a: a }` for `{ a }`, parentheses in a type, and whether something that is not there is missing,
 * null or false (Babel writes the three alike).
 */
export function formDifference(a: FormUnit, b: FormUnit): string | null {
  return difference(a, b, '');
}

export function codeDifference(a: t.Node, b: t.Node): string | null {
  return difference(a, b, '');
}

/** (Babel leaves `comments` and `errors` on an expression that was parsed alone.) */
const SAYS_NOTHING = new Set(['at', 'loc', 'start', 'end', 'range', 'leadingComments', 'trailingComments', 'innerComments', 'shorthand', 'extra', 'comments', 'errors']);

function difference(a: unknown, b: unknown, path: string): string | null {
  a = bare(a);
  b = bare(b);
  if (nothing(a) || nothing(b)) return nothing(a) && nothing(b) ? null : told(a, b, path);
  if (a instanceof Map && b instanceof Map) return difference([...a], [...b], path);
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: ${a.length} and ${b.length}`;
    return firstOf(a.keys(), (i) => difference(a[i], b[i], `${path}[${i}]`));
  }
  if (typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    const names = new Set([...Object.keys(x), ...Object.keys(y)].filter((name) => !SAYS_NOTHING.has(name)));
    return ownWords(x as unknown as t.Node, y as unknown as t.Node, path) ?? firstOf(names, (name) => difference(fieldOf(x, name), fieldOf(y, name), path ? `${path}.${name}` : name));
  }
  return a === b ? null : told(a, b, path);
}

/** What Babel keeps in `extra` and a program can tell: the markup of a `$markup` call. How a number is spelled counts too. */
function ownWords(a: t.Node, b: t.Node, path: string): string | null {
  if (t.isNumericLiteral(a) && t.isNumericLiteral(b)) {
    const spelled = (n: t.NumericLiteral): unknown => n.extra?.raw ?? String(n.value);
    if (a.value === b.value && spelled(a) !== spelled(b)) return told(spelled(a), spelled(b), path);
  }
  return difference(asMarkup(a), asMarkup(b), `${path}.$markup`);
}

/** `importKind: 'value'` is what an import is anyway. */
const fieldOf = (of: Record<string, unknown>, name: string): unknown => ((name === 'importKind' || name === 'exportKind') && of[name] === 'value' ? null : of[name]);

const nothing = (v: unknown): boolean => v === null || v === undefined || v === false;

function bare(v: unknown): unknown {
  let n = v;
  while (n && typeof n === 'object' && 'type' in n && n.type === 'TSParenthesizedType') n = (n as t.TSParenthesizedType).typeAnnotation;
  return n;
}

function firstOf<K>(keys: Iterable<K>, look: (key: K) => string | null): string | null {
  for (const key of keys) {
    const found = look(key);
    if (found) return found;
  }
  return null;
}

function told(a: unknown, b: unknown, path: string): string {
  const short = (v: unknown): string => {
    const text = v && typeof v === 'object' && 'type' in v ? String(v.type) : (JSON.stringify(v) ?? 'nothing');
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  };
  return `${path || 'the form'}: ${short(a)} and ${short(b)}`;
}
