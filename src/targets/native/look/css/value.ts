import type { Expression } from '@babel/types';

/** CSS values as parts, so that variables, sums and colours are worked out on structure and not on text. */

export type Part =
  /** a name, a hash or anything else that stands by itself: `solid`, `#fff`, `span` */
  | { type: 'word'; text: string }
  | { type: 'number'; value: number; unit: string }
  | { type: 'string'; text: string }
  | { type: 'call'; name: string; args: Part[] }
  | { type: 'comma' }
  | { type: 'slash' }
  /** `+`, `-` and `*` inside a sum; `/` is a slash everywhere */
  | { type: 'sign'; text: '+' | '-' | '*' }
  /** an expression of the source, whose value is there when the app runs */
  | { type: 'code'; code: Expression; /** written right after it: `${n}px` */ unit?: string; /** whether it is a number, as far as its type tells */ number?: 'always' | 'or nothing'; /** its type says it can be a text, such as `12px` */ text?: true; /** the whole value of its property, in the form React Native takes */ whole?: true; around?: FromAround };

/** A variable that something out of sight sets when the app runs, as far as anybody does. */
export interface FromAround {
  name: string;
  /** what holds where nobody sets it: the value of the page, or what `var()` says after the comma; null for nothing */
  otherwise: readonly Part[] | null;
  /** a value that is written for it somewhere, which tells what kind of thing it is */
  sample: readonly Part[];
}

/** Properties whose value is one of a few words, which a phone has other words or other means for: they have to be known one by one. */
export const WORDED = /^(?:display|position|float|clear|direction|visibility|pointer-events|flex-(?:direction|wrap)|(?:align|justify|place)-(?:items|self|content)|overflow(?:-[xy])?|text-(?:align|transform|decoration(?:-line)?|overflow)|font-style|white-space|object-fit|border(?:-\w+)?-style|list-style(?:-type)?|vertical-align|mix-blend-mode|backface-visibility)$/;

const ALIGNED = ['flex-start', 'flex-end', 'center', 'stretch', 'baseline', 'start', 'end'];
const SHARED_OUT = ['flex-start', 'flex-end', 'center', 'space-between', 'space-around', 'space-evenly', 'start', 'end'];
/** Every word that says something, for the properties where that is a short list: a string that can be anything is asked for each. */
export const WORDS: Readonly<Record<string, readonly string[]>> = {
  direction: ['ltr', 'rtl'],
  'flex-direction': ['row', 'column', 'row-reverse', 'column-reverse'], 'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
  'align-items': ALIGNED, 'align-self': ['auto', ...ALIGNED], 'justify-content': SHARED_OUT, 'align-content': ['stretch', ...SHARED_OUT],
  'text-align': ['left', 'center', 'right', 'justify', 'start', 'end'], 'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'], 'font-style': ['normal', 'italic', 'oblique'],
};

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const NAME = /^-?-?(?:[A-Za-z_\u0080-\uffff]|\\.)(?:[\w\u0080-\uffff-]|\\.)*|^--(?:[\w\u0080-\uffff-]|\\.)*/;

/** Reads a value. White space only separates; what CSS would not read either ends up as single words. */
export function parseValue(text: string): Part[] {
  const [parts] = read(text, 0, false);
  return parts;
}

function read(text: string, from: number, inside: boolean): [Part[], number] {
  const parts: Part[] = [];
  let at = from;
  while (at < text.length) {
    const c = text.charAt(at);
    if (/\s/.test(c)) {
      at++;
      continue;
    }
    if (c === ')') {
      if (inside) return [parts, at + 1];
      at++;
      continue;
    }
    if (c === ',') {
      parts.push({ type: 'comma' });
      at++;
      continue;
    }
    if (c === '/') {
      if (text.charAt(at + 1) === '*') {
        const end = text.indexOf('*/', at + 2);
        at = end === -1 ? text.length : end + 2;
        continue;
      }
      parts.push({ type: 'slash' });
      at++;
      continue;
    }
    if (c === '"' || c === "'") {
      let end = at + 1;
      let out = '';
      while (end < text.length && text.charAt(end) !== c) {
        if (text.charAt(end) === '\\') {
          // `\2022` is the character with that number; before anything else a backslash only keeps it as it is
          const code = /^[0-9a-f]{1,6}/i.exec(text.slice(end + 1))?.[0];
          end += 1 + (code?.length ?? 0);
          if (code) {
            out += String.fromCodePoint(Number.parseInt(code, 16) || 0xfffd);
            if (/\s/.test(text.charAt(end))) end++;
            continue;
          }
        }
        out += text.charAt(end);
        end++;
      }
      parts.push({ type: 'string', text: out });
      at = end + 1;
      continue;
    }
    if (c === '(') {
      const [args, end] = read(text, at + 1, true);
      parts.push({ type: 'call', name: '', args });
      at = end;
      continue;
    }
    const rest = text.slice(at);
    const number = NUMBER.exec(rest)?.[0];
    // `1 -2px` is two numbers, `1 - 2px` a sum: a sign belongs to a number only when it touches it
    if (number) {
      const unit = /^(?:%|[A-Za-z]+)/.exec(rest.slice(number.length))?.[0] ?? '';
      parts.push({ type: 'number', value: Number(number), unit: unit.toLowerCase() });
      at += number.length + unit.length;
      continue;
    }
    const name = NAME.exec(rest)?.[0];
    if (name) {
      if (rest.charAt(name.length) === '(') {
        const called = name.toLowerCase();
        if (called === 'url' && !/^url\(\s*["']/i.test(rest)) {
          const end = rest.indexOf(')');
          parts.push({ type: 'call', name: 'url', args: [{ type: 'string', text: rest.slice(name.length + 1, end === -1 ? undefined : end).trim() }] });
          at += end === -1 ? rest.length : end + 1;
          continue;
        }
        const [args, end] = read(text, at + name.length + 1, true);
        parts.push({ type: 'call', name: name.startsWith('--') ? name : called, args });
        at = end;
        continue;
      }
      parts.push({ type: 'word', text: name });
      at += name.length;
      continue;
    }
    if (c === '#') {
      const hash = /^#[\w-]*/.exec(rest)?.[0] ?? '#';
      parts.push({ type: 'word', text: hash });
      at += hash.length;
      continue;
    }
    if (c === '+' || c === '-' || c === '*') parts.push({ type: 'sign', text: c });
    else parts.push({ type: 'word', text: c });
    at++;
  }
  return [parts, at];
}

/** Writes parts back as CSS. */
export function printValue(parts: readonly Part[]): string {
  let out = '';
  parts.forEach((part, i) => {
    const text = printPart(part);
    const tight = i === 0 || part.type === 'comma';
    out += tight ? text : ` ${text}`;
  });
  return out;
}

export function printPart(part: Part): string {
  switch (part.type) {
    case 'word':
      return part.text;
    case 'number':
      return `${plain(part.value)}${part.unit}`;
    case 'string':
      return JSON.stringify(part.text);
    case 'comma':
      return ',';
    case 'slash':
      return '/';
    case 'sign':
      return part.text;
    case 'call':
      return `${part.name}(${printValue(part.args)})`;
    case 'code':
      return '…';
  }
}

/** A number as short as it can be written without changing what shows: four places after the point. */
export function plain(value: number): string {
  return String(round(value));
}

export function round(value: number, places = 4): number {
  if (!Number.isFinite(value)) return value;
  const made = Number(value.toFixed(places));
  return Object.is(made, -0) ? 0 : made;
}

/** The parts between top-level commas. */
export function byComma(parts: readonly Part[]): Part[][] {
  const lists: Part[][] = [[]];
  for (const part of parts) {
    if (part.type === 'comma') lists.push([]);
    else lists[lists.length - 1]?.push(part);
  }
  return lists.length === 1 && !lists[0]?.length ? [] : lists;
}

/** The parts between slashes: `grid-area`, the size after a background's position, the alpha of a colour. */
export function bySlash(parts: readonly Part[]): Part[][] {
  const lists: Part[][] = [[]];
  for (const part of parts) {
    if (part.type === 'slash') lists.push([]);
    else lists[lists.length - 1]?.push(part);
  }
  return lists;
}

export const word = (part: Part | undefined): string | null => (part?.type === 'word' ? part.text.toLowerCase() : null);

/** The one word a value is, or null. */
export const onlyWord = (parts: readonly Part[]): string | null => (parts.length === 1 ? word(parts[0]) : null);

/** What a variable holds where it is asked for; null when it is not set or has no valid value. */
export type VariableLookup = (name: string) => readonly Part[] | null;

/** Puts variables in their places. Null when one is missing and has no fallback: the declaration is then as if not written. */
export function substitute(parts: readonly Part[], lookup: VariableLookup): Part[] | null {
  const out: Part[] = [];
  for (const part of parts) {
    if (part.type !== 'call') {
      out.push(part);
      continue;
    }
    if (part.name === 'var') {
      const [first, ...rest] = part.args;
      const held = first?.type === 'word' ? lookup(first.text) : null;
      if (held) {
        const [one] = held;
        // nobody may set it when the app runs either: then what is said after the comma holds
        const otherwise = one?.type === 'code' && one.around && !one.around.otherwise && rest[0]?.type === 'comma' ? substitute(rest.slice(1), lookup) : null;
        if (one?.type === 'code' && one.around && otherwise) out.push({ ...one, around: { ...one.around, otherwise } });
        else out.push(...held);
        continue;
      }
      if (rest[0]?.type !== 'comma') return null;
      const fallback = substitute(rest.slice(1), lookup);
      if (!fallback) return null;
      out.push(...fallback);
      continue;
    }
    const args = substitute(part.args, lookup);
    if (!args) return null;
    out.push({ ...part, args });
  }
  return out;
}

/** The variables a value asks for. */
export function variablesIn(parts: readonly Part[], into: Set<string> = new Set()): Set<string> {
  for (const part of parts) {
    if (part.type !== 'call') continue;
    if (part.name === 'var' && part.args[0]?.type === 'word') into.add(part.args[0].text);
    variablesIn(part.args, into);
  }
  return into;
}

/** What a part most likely is, for telling a time from a name: a variable from around stands for a value that is written for it. */
export function likely(part: Part): Part {
  const [first, ...more] = part.type === 'code' && part.around ? (part.around.otherwise ?? part.around.sample) : [];
  return first && !more.length ? likely(first) : part;
}

/** Whether a word stands anywhere in a value, also inside calls. */
export function mentions(parts: readonly Part[], text: string): boolean {
  return parts.some((p) => (p.type === 'word' ? p.text.toLowerCase() === text : p.type === 'call' && mentions(p.args, text)));
}
