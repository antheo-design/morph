import { byComma, type Part } from './value.js';

/**
 * A length, an angle, a time or a plain number, as a sum of units that cannot be added before the app runs: points,
 * shares of what is around, and shares of the window or of the container around. Rem and physical units are turned into points while reading, and em
 * too unless the size of the text is itself only known when the app runs.
 */
export type Unit = 'px' | '%' | 'vw' | 'vh' | 'cqw' | 'cqh' | 'em' | 'deg' | 'ms' | 'fr' | '';
export type Sum = Partial<Record<Unit, number>>;

/** `min()`, `max()` and `clamp()` of things that only compare once the app runs. */
export type Quantity = { kind: 'sum'; of: Sum } | { kind: 'min' | 'max'; of: Quantity[] };

export interface Measures {
  /** the size of the text of the element; null when nobody can reckon with it */
  em: Quantity | null;
  /** the size of the text of the document's root */
  rem: number;
}

const POINTS: Readonly<Record<string, number>> = { px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 96 / 72, pc: 16 };
const WINDOW: Readonly<Record<string, 'vw' | 'vh'>> = { vw: 'vw', svw: 'vw', lvw: 'vw', dvw: 'vw', vi: 'vw', svi: 'vw', lvi: 'vw', dvi: 'vw', vh: 'vh', svh: 'vh', lvh: 'vh', dvh: 'vh', vb: 'vh', svb: 'vh', lvb: 'vh', dvb: 'vh' };

export const sum = (unit: Unit, value: number): Quantity => ({ kind: 'sum', of: { [unit]: value } });

/** Shares of the nearest container that says its size on that side: lines run across, so `cqi` is `cqw`. */
export const CONTAINER: Readonly<Record<string, 'cqw' | 'cqh'>> = { cqw: 'cqw', cqi: 'cqw', cqh: 'cqh', cqb: 'cqh' };

/** Whether a value is measured in the container around, which is another one where a variable that holds it is used. */
export const usesContainer = (parts: readonly Part[]): boolean => parts.some((p) => ((p.type === 'number' || p.type === 'code') && /^cq(?:[wihb]|min|max)$/.test(p.unit ?? '')) || (p.type === 'call' && usesContainer(p.args)));

/** A number with its unit; null for a unit that has no meaning here. */
export function ofNumber(value: number, unit: string, m: Measures): Quantity | null {
  if (unit === '' || unit === '%' || unit === 'fr') return sum(unit, value);
  const points = POINTS[unit];
  if (points !== undefined) return sum('px', value * points);
  if (unit === 'rem') return sum('px', value * m.rem);
  const letters = (share: number): Quantity | null => m.em && scaled(m.em, value * share);
  if (unit === 'em') return letters(1);
  // the width of a zero and the height of an x, in the system fonts: half the size of the text
  if (unit === 'ch' || unit === 'ex') return letters(unit === 'ch' ? 0.55 : 0.52);
  if (unit === 'lh') return letters(1.2);
  if (unit === 'rlh') return sum('px', value * m.rem * 1.5);
  const side = WINDOW[unit];
  if (side) return sum(side, value);
  if (/^[sld]?vmin$/.test(unit)) return { kind: 'min', of: [sum('vw', value), sum('vh', value)] };
  if (/^[sld]?vmax$/.test(unit)) return { kind: 'max', of: [sum('vw', value), sum('vh', value)] };
  const held = CONTAINER[unit];
  if (held) return sum(held, value);
  if (unit === 'cqmin' || unit === 'cqmax') return { kind: unit === 'cqmin' ? 'min' : 'max', of: [sum('cqw', value), sum('cqh', value)] };
  if (unit === 'deg') return sum('deg', value);
  if (unit === 'turn') return sum('deg', value * 360);
  if (unit === 'rad') return sum('deg', (value * 180) / Math.PI);
  if (unit === 'grad') return sum('deg', value * 0.9);
  if (unit === 'ms') return sum('ms', value);
  if (unit === 's') return sum('ms', value * 1000);
  return null;
}

/** The first unit in a value that is none of these: `lvi`, or one that is newer than this. */
export function strangeUnit(part: Part): string | null {
  if (part.type === 'number') return ofNumber(1, part.unit, { em: sum('px', 1), rem: 16 }) ? null : part.unit;
  return part.type === 'call' ? part.args.reduce<string | null>((found, one) => found ?? strangeUnit(one), null) : null;
}

export const scaled = (q: Quantity, by: number): Quantity => {
  if (q.kind === 'sum') return { kind: 'sum', of: Object.fromEntries(Object.entries(q.of).map(([unit, value]) => [unit, times(value, by)])) as Sum };
  const of = q.of.map((x) => scaled(x, by));
  // turning a comparison around turns the smallest into the largest
  return { kind: by < 0 ? (q.kind === 'min' ? 'max' : 'min') : q.kind, of };
};

/** `infinity * 0` is not a number; CSS makes it 0. */
const times = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : a * b);

export function added(a: Quantity, b: Quantity): Quantity {
  if (a.kind === 'sum' && b.kind === 'sum') {
    const of: Sum = { ...a.of };
    for (const [unit, value] of Object.entries(b.of) as [Unit, number][]) of[unit] = (of[unit] ?? 0) + value;
    return { kind: 'sum', of };
  }
  if (a.kind !== 'sum') return { kind: a.kind, of: a.of.map((x) => added(x, b)) };
  return added(b, a);
}

/** Plain numbers only: what one may multiply and divide by. */
function factor(q: Quantity): number | null {
  if (q.kind !== 'sum') return null;
  const units = Object.entries(q.of).filter(([unit, value]) => unit !== '' && value !== 0);
  return units.length ? null : (q.of[''] ?? 0);
}

/** The smallest or largest of some quantities, as far as it can be told now. */
function compared(kind: 'min' | 'max', of: Quantity[]): Quantity {
  const flat = of.flatMap((q) => (q.kind === kind ? q.of : [q]));
  const kept: Quantity[] = [];
  for (const q of flat) {
    const same = kept.findIndex((k) => comparable(k, q) !== null);
    const other = same === -1 ? undefined : kept[same];
    if (!other) {
      kept.push(q);
      continue;
    }
    const difference = comparable(other, q) ?? 0;
    if (kind === 'min' ? difference > 0 : difference < 0) kept[same] = q;
  }
  const [only] = kept;
  return kept.length === 1 && only ? only : { kind, of: kept };
}

/** `a - b` when both are the same single unit, or when their other units are equal. */
function comparable(a: Quantity, b: Quantity): number | null {
  if (a.kind !== 'sum' || b.kind !== 'sum') return null;
  const units = new Set([...Object.keys(a.of), ...Object.keys(b.of)]) as Set<Unit>;
  const different = [...units].filter((unit) => (a.of[unit] ?? 0) !== (b.of[unit] ?? 0));
  const [unit] = different;
  // plain numbers have the unit '', which is one too
  if (unit === undefined) return 0;
  return different.length === 1 ? (a.of[unit] ?? 0) - (b.of[unit] ?? 0) : null;
}

const CONSTANTS: Readonly<Record<string, number>> = { infinity: Infinity, '-infinity': -Infinity, pi: Math.PI, e: Math.E, nan: 0 };

/** A part as a quantity: a number, `calc()` and the other functions of sums. Null when it is none, or cannot be worked out. */
export function quantity(part: Part | undefined, m: Measures): Quantity | null {
  if (!part) return null;
  if (part.type === 'number') return ofNumber(part.value, part.unit, m);
  if (part.type === 'word') {
    const constant = CONSTANTS[part.text.toLowerCase()];
    return constant === undefined ? null : sum('', constant);
  }
  if (part.type !== 'call') return null;
  const args = byComma(part.args).map((list) => calculated(list, m));
  if (args.some((a) => a === null)) return null;
  const given = args as Quantity[];
  const [a, b, c] = given;
  const numbers = given.map(factor);
  const number = (make: (...x: number[]) => number): Quantity | null => (numbers.some((n) => n === null) ? null : sum('', make(...(numbers as number[]))));
  switch (part.name) {
    case '':
    case 'calc':
      return a ?? null;
    case 'min':
    case 'max':
      return given.length ? compared(part.name, given) : null;
    case 'clamp':
      return a && b && c ? compared('max', [a, compared('min', [b, c])]) : null;
    case 'abs':
      return a && a.kind === 'sum' && Object.values(a.of).every((v) => v >= 0) ? a : a && Object.keys(a.kind === 'sum' ? a.of : { a: 1, b: 1 }).length === 1 ? scaled(a, -1) : null;
    case 'round':
    case 'mod':
    case 'rem': {
      const [x, y] = [a, b ?? sum('', 1)];
      if (!x || x.kind !== 'sum' || y.kind !== 'sum') return null;
      const [unit] = Object.keys(x.of) as Unit[];
      const [value, step] = [x.of[unit ?? ''] ?? 0, y.of[unit ?? ''] ?? y.of[''] ?? 0];
      if (!unit && unit !== '') return null;
      if (Object.keys(x.of).length > 1 || !step) return null;
      return sum(unit, part.name === 'round' ? Math.round(value / step) * step : part.name === 'mod' ? value - step * Math.floor(value / step) : value % step);
    }
    case 'sin':
    case 'cos':
    case 'tan': {
      const angle = a?.kind === 'sum' ? (a.of.deg !== undefined ? (a.of.deg * Math.PI) / 180 : (a.of[''] ?? null)) : null;
      return angle === null ? null : sum('', Math[part.name](angle));
    }
    case 'pow':
      return number(Math.pow);
    case 'sqrt':
      return number(Math.sqrt);
    case 'hypot':
      return number(Math.hypot);
    case 'sign':
      return number(Math.sign);
    default:
      return null;
  }
}

/** A sum with its products first: `2 * (100% - 8px) / 3`. */
function calculated(parts: readonly Part[], m: Measures): Quantity | null {
  let total: Quantity | null = null;
  let sign = 1;
  let at = 0;
  const factorAt = (): Quantity | null => {
    const part = parts[at];
    if (part?.type === 'sign' && part.text !== '*') {
      at++;
      const next = factorAt();
      return next && part.text === '-' ? scaled(next, -1) : next;
    }
    at++;
    return quantity(part, m);
  };
  const product = (): Quantity | null => {
    let left = factorAt();
    for (;;) {
      const part = parts[at];
      const by = part?.type === 'slash' ? 'divide' : part?.type === 'sign' && part.text === '*' ? 'times' : null;
      if (!by || !left) return left;
      at++;
      const right = factorAt();
      if (!right) return null;
      const [l, r] = [factor(left), factor(right)];
      if (by === 'divide') {
        if (r === null) return null;
        left = scaled(left, 1 / r);
      } else if (r !== null) left = scaled(left, r);
      else if (l !== null) left = scaled(right, l);
      else return null;
    }
  };
  while (at < parts.length) {
    const next = product();
    if (!next) return null;
    total = total ? added(total, scaled(next, sign)) : scaled(next, sign);
    const part = parts[at];
    if (part === undefined) break;
    // `1px -2px` inside a sum has no operator, which CSS refuses; two numbers in a row are read as a sum here only when signed
    if (part.type === 'sign' && part.text !== '*') {
      sign = part.text === '-' ? -1 : 1;
      at++;
    } else if (part.type === 'number' && part.value < 0) sign = 1;
    else return null;
  }
  return total;
}

/** The value of a quantity that is one unit only (0 of any unit is 0). */
export function only(q: Quantity | null, unit: Unit): number | null {
  if (!q || q.kind !== 'sum') return null;
  const units = Object.entries(q.of).filter(([, value]) => value !== 0) as [Unit, number][];
  if (!units.length) return 0;
  const [first] = units;
  return units.length === 1 && first && first[0] === unit ? first[1] : null;
}
