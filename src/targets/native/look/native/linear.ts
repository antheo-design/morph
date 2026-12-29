import * as t from '@babel/types';
import { ofNumber, only, type Measures } from '../css/quantity.js';
import { byComma, round, type Part } from '../css/value.js';
import { mathOf, withUnit } from './values.js';

/**
 * A share of what is around plus points, `calc(2px + (100% - 4px) * ${at / count})`, kept apart. A phone cannot add the
 * two in one property, and each has a property of its own for a box that is out of the flow: its place is the share, and
 * its margin the points.
 */
export type Term = number | t.Expression;
export interface Split {
  share: Term;
  points: Term;
}

/** What a part of a length is: a share, points, and a plain number to multiply with. */
interface Three extends Split {
  plain: Term;
}

const isZero = (a: Term): boolean => a === 0;
const node = (a: Term, digits?: number): t.Expression => (typeof a !== 'number' ? a : a < 0 ? t.unaryExpression('-', t.numericLiteral(round(-a, digits))) : t.numericLiteral(round(a, digits)));

export function plus(a: Term, b: Term): Term {
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  if (isZero(a)) return b;
  if (isZero(b)) return a;
  if (typeof b === 'number' && b < 0) return t.binaryExpression('-', node(a), node(-b));
  // `2 - 4 * x`, not `2 + -4 * x`
  if (typeof b !== 'number' && t.isBinaryExpression(b, { operator: '*' }) && t.isUnaryExpression(b.left, { operator: '-' })) return t.binaryExpression('-', node(a), t.binaryExpression('*', b.left.argument, b.right));
  return t.binaryExpression('+', node(a), node(b));
}

export function times(a: Term, b: Term): Term {
  if (typeof a === 'number' && typeof b === 'number') return a * b;
  if (isZero(a) || isZero(b)) return 0;
  if (a === 1) return b;
  if (b === 1) return a;
  return t.binaryExpression('*', node(a), node(b));
}

export const minus = (a: Term, b: Term): Term => (typeof b === 'number' ? plus(a, -b) : isZero(a) ? t.unaryExpression('-', b) : t.binaryExpression('-', node(a), b));

function over(a: Term, b: Term): Term | null {
  if (b === 0) return null;
  if (typeof a === 'number' && typeof b === 'number') return a / b;
  return isZero(a) ? 0 : b === 1 ? a : t.binaryExpression('/', node(a), node(b));
}

const each = (a: Three, b: Three, how: (a: Term, b: Term) => Term): Three => ({ share: how(a.share, b.share), points: how(a.points, b.points), plain: how(a.plain, b.plain) });
const isPlain = (a: Three): boolean => isZero(a.share) && isZero(a.points);

function read(part: Part | undefined, m: Measures): Three | null {
  if (part?.type === 'number') {
    const q = ofNumber(part.value, part.unit, m);
    const [plain, share, points] = [only(q, ''), only(q, '%'), only(q, 'px')];
    return plain !== null || share !== null || points !== null ? { plain: plain ?? 0, share: share ?? 0, points: points ?? 0 } : null;
  }
  if (part?.type === 'code') {
    // a text may hold a unit of its own
    if (part.around || part.text || !['', 'px', '%', 'rem', undefined].includes(part.unit)) return null;
    const none = { share: 0, points: 0, plain: 0 };
    return part.unit === '%' ? { ...none, share: part.code } : part.unit === 'px' ? { ...none, points: part.code } : part.unit === 'rem' ? { ...none, points: times(part.code, m.rem) } : { ...none, plain: part.code };
  }
  if (part?.type !== 'call') return null;
  return part.name === '' || part.name === 'calc' ? sum(part.args, m) : reckoned(part, m);
}

/** `min(1, 0.75 * sqrt(${aspect}))`: a function of plain numbers, and one that picks among lengths which are all shares or all points. */
function reckoned(part: Extract<Part, { type: 'call' }>, m: Measures): Three | null {
  const given = byComma(part.args).map((arg) => sum(arg, m));
  if (!given.length || !given.every((one) => one !== null)) return null;
  const none = { share: 0, points: 0, plain: 0 };
  for (const kind of ['plain', 'share', 'points'] as const) {
    if (kind !== 'plain' && !/^(?:min|max|clamp)$/.test(part.name)) break;
    if (!given.every((one) => (['plain', 'share', 'points'] as const).every((other) => other === kind || isZero(one[other])))) continue;
    const made = mathOf(part.name, given.map((one) => node(one[kind], 6)));
    if (!made) return null;
    const numbers = given.map((one) => one[kind]);
    return { ...none, [kind]: numbers.every((n) => typeof n === 'number') ? known(part.name, numbers as number[]) : made };
  }
  return null;
}

/** What a function of CSS gives for numbers that are known now. */
function known(name: string, given: number[]): number {
  const [least = 0, wanted = 0, most = 0] = given;
  return name === 'clamp' ? Math.max(least, Math.min(wanted, most)) : (Math as unknown as Record<string, (...given: number[]) => number>)[name]!(...given);
}

function sum(parts: readonly Part[], m: Measures): Three | null {
  let at = 0;
  const product = (): Three | null => {
    let left = read(parts[at++], m);
    for (;;) {
      const p = parts[at];
      const operator = p?.type === 'slash' ? '/' : p?.type === 'sign' && p.text === '*' ? '*' : null;
      if (!operator || !left) return left;
      at++;
      const right = read(parts[at++], m);
      if (!right) return null;
      if (operator === '*') {
        if (!isPlain(left) && !isPlain(right)) return null;
        const [length, by]: [Three, Term] = isPlain(right) ? [left, right.plain] : [right, left.plain];
        left = { share: times(length.share, by), points: times(length.points, by), plain: times(length.plain, by) };
      } else {
        if (!isPlain(right)) return null;
        const [share, points, plain] = [over(left.share, right.plain), over(left.points, right.plain), over(left.plain, right.plain)];
        left = share === null || points === null || plain === null ? null : { share, points, plain };
      }
    }
  };
  let total = product();
  while (at < parts.length && total) {
    const p = parts[at++];
    if (p?.type !== 'sign' || p.text === '*') return null;
    const right = product();
    total = right && each(total, right, p.text === '-' ? minus : plus);
  }
  return total;
}

/** A length as a share and points; null when it is more than that, or when a number in it has no unit. */
export function split(part: Part | undefined, m: Measures): Split | null {
  const found = read(part, m);
  return found && isZero(found.plain) ? { share: found.share, points: found.points } : null;
}

/** `'40%'`, or a text that is made when the app runs. */
export const shareOf = (share: Term): string | t.Expression => (typeof share === 'number' ? `${round(share)}%` : withUnit(share, '%'));
export const pointsOf = (points: Term): number | t.Expression => (typeof points === 'number' ? round(points) : points);
