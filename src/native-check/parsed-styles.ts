import { phoneReadsColour } from './colours.js';
import { table } from './table.js';

/**
 * The style values React Native reads out of a text, or a list of objects, with a parser of its own: shadows, filters,
 * transforms and backgrounds. Each parser is all or nothing. One part it does not know (`1rem`, a length without px) and
 * the whole value is dropped without a word, so a card loses its shadow and nothing says why.
 *
 * These are the rules of Libraries/StyleSheet/process*.js of React Native 0.88, written again because the check runs where
 * React Native is not installed. tests/unit/native-check-parsed-styles.test.ts holds them to the real parsers.
 */

/** Why a text is not read, as the end of a sentence; null when it is. */
type Reader = (text: string) => string | null;

const shown = (text: string): string => `'${text.trim().slice(0, 60)}'`;
const commas = (text: string): string[] => text.split(/,(?![^(]*\))/).map((part) => part.trim());
const words = (text: string): string[] => text.trim().split(/\s+(?![^(]*\))/).filter(Boolean);

const LENGTH = /^([+-]?\d*\.?\d+)(px)?$/;
/** A length of a shadow: with px, or 0. A number object fields give needs no unit. */
function lengthProblem(value: string | number, least = -Infinity): string | null {
  if (typeof value === 'number') return value < least ? `${value} is less than 0` : null;
  const match = LENGTH.exec(value);
  if (!match) return `${shown(value)} is not a length React Native reads there: it takes px`;
  const size = Number(match[1]);
  if (match[2] === undefined && size !== 0) return `${shown(value)} has no unit, and React Native takes px there`;
  return size < least ? `${shown(value)} is less than 0` : null;
}

/** One shadow: two to `most` lengths together, with a colour (and `inset`) before or after them. */
function shadowProblem(text: string, most: number, inset: boolean): string | null {
  let colours = 0;
  let insets = 0;
  let lengths = 0;
  let ended = false;
  for (const word of words(text)) {
    if (phoneReadsColour(word) || (inset && word === 'inset')) {
      if (word === 'inset' ? insets++ : colours++) return `${shown(text)} has two ${word === 'inset' ? 'insets' : 'colours'}`;
      ended ||= lengths > 0;
      continue;
    }
    if (lengths === most) return `${shown(word)} is not a colour React Native reads`;
    if (lengths > 0 && ended) return `${shown(word)} stands apart from the other lengths`;
    const problem = /^[-+.\d]/.test(word) ? lengthProblem(word, lengths === 2 ? 0 : undefined) : `${shown(word)} is not a colour or a length React Native reads`;
    if (problem) return problem;
    lengths++;
  }
  return lengths < 2 ? `${shown(text)} has no two offsets` : null;
}

const boxShadow: Reader = (text) => {
  if (text.trim() === 'none') return null;
  for (const shadow of commas(text).filter(Boolean)) {
    const problem = shadowProblem(shadow, 4, true);
    if (problem) return problem;
  }
  return null;
};

const FILTERS = table<'length' | 'angle' | 'amount'>({ blur: 'length', hueRotate: 'angle', brightness: 'amount', contrast: 'amount', grayscale: 'amount', invert: 'amount', opacity: 'amount', saturate: 'amount', sepia: 'amount' });
const UNITS = { length: ['px'], angle: ['deg', 'rad'], amount: ['%', 'px'] } as const;

/** The argument of one filter function, `name` as an object writes it (`hueRotate`). */
export function filterProblem(name: string, amount: string | number): string | null {
  const takes = FILTERS[name];
  if (!takes) return `${name}() is not a filter React Native has`;
  const match = typeof amount === 'number' ? [String(amount), String(amount)] : /^([+-]?\d*(?:\.\d+)?)([a-zA-Z%]+)?/.exec(amount);
  const size = Number(match?.[1] || (typeof amount === 'number' ? amount : 0));
  const unit = match?.[2];
  const right = takes === 'angle' ? size === 0 || (unit !== undefined && (UNITS.angle as readonly string[]).includes(unit)) : (unit === undefined || (UNITS[takes] as readonly string[]).includes(unit)) && size >= 0;
  return right ? null : `${shown(String(amount))} is not ${takes === 'length' ? 'a length' : takes === 'angle' ? 'an angle' : 'an amount'} React Native reads in ${name}()`;
}

const filter: Reader = (text) => {
  if (text.trim() === 'none') return null;
  let rest = text;
  for (const [whole, name = '', args = ''] of text.matchAll(/([\w-]+)\(([^()]*|\([^()]*\)|[^()]*\([^()]*\)[^()]*)\)/g)) {
    rest = rest.replace(whole, '');
    const called = name.toLowerCase();
    // a filter's drop shadow takes no inset and no spread
    const problem = called === 'drop-shadow' ? shadowProblem(args, 3, false) : filterProblem(called === 'hue-rotate' ? 'hueRotate' : called, args);
    if (problem) return problem;
  }
  return rest.trim() ? `${shown(rest)} is not a filter React Native reads` : null;
};

const ANGLE = /^[+-]?\d*\.?\d+(?:deg|rad)$/;
/** A `transform` written as text. In a release a length in rem or a percentage of translateX() is read as so many points. */
const transform: Reader = (text) => {
  if (text.trim() === 'none') return null;
  let rest = text;
  for (const [whole, name = '', args = ''] of text.matchAll(/(\w+)\(([^)]+)\)/g)) {
    rest = rest.replace(whole, '');
    const given = args.split(',').map((a) => a.trim());
    const wrong = (what: string): string => `${shown(whole)} is not a transform React Native reads as text: ${what}`;
    const lengths = given.every((a) => /^[+-]?\d+(?:\.\d+)?(?:px|%)$/.test(a) || Number(a) === 0);
    if (name === 'translate' || name === 'translate3d') {
      if (!lengths || (name === 'translate' ? given.length > 2 : given.length !== 3)) return wrong('it takes lengths in px or %');
    } else if (name === 'translateX' || name === 'translateY' || name === 'perspective') {
      if (given.length !== 1 || !lengths || args.includes('%')) return wrong('it takes one length in px');
    } else if (/^(?:scale|scaleX|scaleY)$/.test(name)) {
      if (given.length !== 1 || Number.isNaN(Number(args))) return wrong('it takes one number');
    } else if (/^(?:rotate|rotateX|rotateY|rotateZ|skewX|skewY)$/.test(name)) {
      if (!ANGLE.test(args.trim())) return wrong('it takes one angle in deg or rad');
    } else if (name === 'matrix') {
      if (given.length !== 9 && given.length !== 16) return wrong('it takes 9 or 16 numbers');
    } else return `${name}() is not a transform React Native has`;
  }
  return rest.trim() ? `${shown(rest)} is not a transform React Native reads` : null;
};

const transformOrigin: Reader = (text) => {
  const given = words(text).map((w) => w.toLowerCase());
  if (!given.length || given.length > 3) return `${shown(text)} is not a point`;
  const unknown = given.find((w) => !/^(?:top|bottom|left|right|center|-?\d*\.?\d+(?:%|px)|0)$/.test(w));
  if (unknown) return `${shown(unknown)} is not a place React Native reads: it takes px, % or a side`;
  const [x = '', y, z] = given;
  const upright = /^(?:top|bottom)$/;
  if (upright.test(x) && y !== undefined && !/^(?:left|right|center)$/.test(y)) return `${shown(text)} gives the height first, which React Native reads only before a side`;
  if (y !== undefined && /^(?:left|right)$/.test(y) && !upright.test(x)) return `${shown(text)} gives a side second, which React Native refuses`;
  return z !== undefined && !/^(?:-?\d*\.?\d+px|0)$/.test(z) ? `${shown(z)} is not a depth: it takes px` : null;
};

/** The same for a point written as a list, `['50%', 8, 0]`; a part that is only known when it runs is undefined. */
export function originListProblem(list: readonly unknown[]): string | null {
  if (list.length !== 3) return `a list for it has all of x, y and z, and this one has ${list.length}`;
  const isWrong = (part: unknown, index: number): boolean => part !== undefined && !(typeof part === 'number' ? Number.isFinite(part) : index < 2 && typeof part === 'string' && /^[-+]?(?:\d+\.?\d*|\.\d+)%$/.test(part));
  const at = list.findIndex(isWrong);
  return at === -1 ? null : `${shown(String(list[at]))} is not a place React Native reads in a list: it takes ${at === 2 ? 'a number' : 'a number or %'}`;
}

const isPosition = (word: string): boolean => word.endsWith('px') || word.endsWith('%');
const positionProblem = (word: string): string | null => (isPosition(word) ? null : `${shown(word)} is not a place React Native reads in a gradient: it takes px or %, for 0 as well`);

/** The colours of a gradient: `red`, `red 20%`, `red 20% 40%`, and a bare `30%` between two colours. */
function stopsProblem(stops: readonly string[]): string | null {
  let hint = false;
  for (const [i, stop] of stops.entries()) {
    const [colour = '', ...places] = stop.match(/\S+\([^)]*\)|\S+/g) ?? [];
    if (!places.length && isPosition(colour)) {
      if (hint || i === 0 || i === stops.length - 1) return `${shown(stop)} stands between no two colours`;
      hint = true;
      continue;
    }
    hint = false;
    if (!phoneReadsColour(colour)) return `${shown(colour || stop)} is not a colour React Native reads`;
    if (places.length > 2) return `${shown(stop)} has more than two places`;
    for (const place of places) {
      const problem = positionProblem(place);
      if (problem) return problem;
    }
  }
  return null;
}

/** The shape, size and place before the colours of a radial gradient. Null for a place, `false` when there is none. */
function radialProblem(head: string): string | null | false {
  const all = words(head);
  const at = all.indexOf('at');
  const [before, place] = at < 0 ? [all, null] : [all.slice(0, at), all.slice(at + 1)];
  const shape = /^(?:circle|ellipse)$/;
  const size = /^(?:closest|farthest)-(?:side|corner)$/;
  const [firstWord] = all;
  if (firstWord === undefined || !(shape.test(firstWord) || size.test(firstWord) || isPosition(firstWord) || firstWord === 'at')) return false;
  const unknown = before.find((w) => !shape.test(w) && !size.test(w) && !isPosition(w));
  if (unknown) return `${shown(unknown)} is not a shape or a size React Native reads`;
  const sizes = before.filter(isPosition);
  if (sizes.some((s) => Number.parseFloat(s) < 0)) return `${shown(head)} has a size below 0`;
  const round = before.includes('circle') || (!before.includes('ellipse') && sizes.length === 1);
  if (sizes.length === 1 && before.includes('ellipse')) return `${shown(head)} gives an ellipse one size`;
  if (round && sizes.some((s) => s.endsWith('%'))) return `${shown(head)} gives a circle a size in %`;
  if (place === null) return null;
  const side = /^(?:left|right|top|bottom|center)$/;
  if (place.length === 4) return side.test(place[0] ?? '') && isPosition(place[1] ?? '') && side.test(place[2] ?? '') && isPosition(place[3] ?? '') ? null : `${shown(place.join(' '))} is not a place React Native reads`;
  if (place.length < 1 || place.length > 2 || place.some((w) => !side.test(w) && !isPosition(w))) return `${shown(place.join(' '))} is not a place React Native reads: it takes px, % or a side`;
  return null;
}

/** Commas outside every parenthesis, however deep. */
function layers(text: string): string[] {
  const out: string[] = [''];
  let depth = 0;
  for (const c of text) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((l) => l.trim()).filter(Boolean);
}

const DIRECTION = /^(?:[+-]?\d*\.?\d+(?:deg|grad|rad|turn)|to\s+(?:top|bottom|left|right)|to\s+(?:top|bottom)\s+(?:left|right)|to\s+(?:left|right)\s+(?:top|bottom))$/;

const backgroundImage: Reader = (text) => {
  if (text.trim() === 'none') return null;
  for (const layer of layers(text.toLowerCase())) {
    const match = /^(linear|radial)-gradient\(((?:\([^)]*\)|[^()])*)\)$/.exec(layer);
    if (!match) return `${shown(layer)} is not a gradient React Native reads: it takes linear-gradient() and radial-gradient()`;
    const parts = commas(match[2] ?? '');
    const [head = ''] = parts;
    if (match[1] === 'linear') {
      if (DIRECTION.test(head)) parts.shift();
    } else {
      const problem = radialProblem(head);
      if (problem) return problem;
      if (problem === null) parts.shift();
    }
    const problem = stopsProblem(parts);
    if (problem) return problem;
  }
  return null;
};

/** A comma list whose entries are each held to one rule. */
const each = (what: string, test: (words: string[]) => boolean): Reader => (text) => {
  const wrong = text.split(',').find((entry) => !test(words(entry.toLowerCase())));
  return wrong === undefined ? null : `${shown(wrong)} is not a ${what} React Native reads`;
};
const isSize = (w: string): boolean => w === 'auto' || (isPosition(w) && Number.parseFloat(w) >= 0);
const backgroundSize = each('size', (w) => (w.length === 1 || w.length === 2) && w.every(isSize));
const REPEAT = /^(?:repeat|space|round|no-repeat)$/;
const backgroundRepeat = each('repeat', (w) => (w.length === 1 && /^repeat-[xy]$/.test(w[0] ?? '')) || ((w.length === 1 || w.length === 2) && w.every((k) => REPEAT.test(k))));

const ACROSS = new Set(['left', 'right']);
const DOWN = new Set(['top', 'bottom']);
const backgroundPosition = each('place', (w) => {
  const place = (k: string | undefined): boolean => k !== undefined && (isPosition(k) || k === '0');
  const [a = '', b, c = '', d] = w;
  if (w.length === 1) return ACROSS.has(a) || DOWN.has(a) || a === 'center' || place(a);
  if (w.length === 2) return (ACROSS.has(a) && DOWN.has(b ?? '')) || (DOWN.has(a) && ACROSS.has(b ?? '')) || ((ACROSS.has(a) || a === 'center' || place(a)) && (DOWN.has(b ?? '') || b === 'center' || place(b)));
  if (w.length === 3) {
    if (a === 'center') return DOWN.has(b ?? '') && place(c);
    if (c === 'center') return ACROSS.has(a) && place(b);
    const sides = w.filter((k) => !place(k));
    return sides.length === 2 && !place(a) && sides.some((k) => ACROSS.has(k)) && sides.some((k) => DOWN.has(k));
  }
  return w.length === 4 && ACROSS.has(a) && place(b) && DOWN.has(c) && place(d);
});

const READERS = table<Reader>({ boxShadow, filter, transform, transformOrigin, backgroundImage, backgroundSize, backgroundPosition, backgroundRepeat });

/** Why React Native does not read a text it parses itself, as the end of a sentence; null when it does. */
export function parsedTextProblem(property: string, text: string): string | null {
  const name = property.startsWith('experimental_background') ? `background${property.slice('experimental_background'.length)}` : property;
  // an empty text asks for nothing, and nothing is what it gives
  return text.trim() === '' ? null : (READERS[name]?.(text.replace(/\n/g, ' ')) ?? null);
}

/**
 * The same for one field of a value written as objects: `{ offsetX: 0, blurRadius: '1rem' }` of a shadow, `{ blur: 4 }`
 * or `{ dropShadow: { … } }` of a filter. The colours among them are left to the caller, which knows where they stand.
 */
export function parsedFieldProblem(property: string, field: string, value: string | number): string | null {
  if (field === 'color') return typeof value === 'string' && !phoneReadsColour(value) ? `${shown(value)} is not a colour React Native reads` : null;
  if (property === 'boxShadow' && /^(?:offsetX|offsetY|spreadDistance)$/.test(field)) return lengthProblem(value);
  if (property === 'boxShadow' && field === 'blurRadius') return lengthProblem(value, 0);
  if (property === 'dropShadow') return field === 'standardDeviation' ? lengthProblem(value, 0) : /^offset[XY]$/.test(field) ? lengthProblem(value) : `${field} is not a part of a drop shadow React Native has`;
  if (property === 'filter') return field === 'dropShadow' ? (typeof value === 'string' ? shadowProblem(value, 3, false) : null) : filterProblem(field, value);
  return null;
}

/** Units of CSS lengths that React Native has nowhere. */
const UNIT = /(?:[\d.]|\u0000)(rem|em|ch|ex|lh|rlh|vw|vh|vmin|vmax|[dsl]v[wh]|cq[whib]|in|cm|mm|pt|pc|q)(?![\w-])/i;

/** The first unit in a text that React Native does not read, also right after a value that is worked out. */
export const unreadUnit = (text: string): string | null => UNIT.exec(text)?.[1]?.toLowerCase() ?? null;
