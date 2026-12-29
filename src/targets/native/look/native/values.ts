import * as t from '@babel/types';
import { generate } from '../../../../analyzer/parse.js';
import { byComma, round, type Part } from '../css/value.js';
import { CONTAINER, only, quantity, type Measures, type Quantity, type Unit } from '../css/quantity.js';

import type { Split } from './linear.js';

/** What a style property of React Native is set to. */
export type Plain = string | number | boolean | null | readonly Plain[] | { readonly [key: string]: Plain };
/** A value that is only there when the app runs: an expression of the source, or a share of the window. */
export interface Code {
  code: t.Expression;
  key: string;
  /** the same for as long as the app runs, so it can stand in a style sheet */
  fixed?: boolean;
}
export type NativeValue = Plain | Code;

export const isCode = (value: unknown): value is Code => typeof value === 'object' && value !== null && 'code' in value && 'key' in value;

export function same(a: NativeValue | undefined, b: NativeValue | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (isCode(a) || isCode(b)) return isCode(a) && isCode(b) && a.key === b.key;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function codeValue(code: t.Expression): NativeValue {
  if (t.isStringLiteral(code) || t.isNumericLiteral(code)) return code.value;
  return { code, key: generate(code, { compact: true, comments: false }).code };
}

/** A value that differs by system: `Platform.select({ ios: 'Menlo', default: 'monospace' })`. */
export function bySystem(ios: string, others: string): NativeValue {
  const code = t.callExpression(t.memberExpression(t.identifier(PLATFORM), t.identifier('select')), [t.objectExpression([t.objectProperty(t.identifier('ios'), t.stringLiteral(ios)), t.objectProperty(t.identifier('default'), t.stringLiteral(others))])]);
  return { code, key: `${ios} ${others}`, fixed: true };
}

/** React Native's `Platform`, by a name the writer replaces with the one it imports. */
export const PLATFORM = 'morph:Platform';

/** What is before the name of a function of native-runtime/look-css.ts, which the writer replaces with the one it imports. */
export const CSS = 'morph:css:';

/** What is before the place of the variables that come from around an element (see write/vars.ts), which the writer replaces with their name there. */
export const VARS = 'morph:vars:';

/** The size of the window, by names the writer replaces with the ones its hook gives. */
export const WINDOW = { vw: 'morph:width', vh: 'morph:height' } as const;

/** The size of the text of an element where only the app knows it, by a name its reading replaces with the expression that says it. */
export const TEXT_SIZE = 'morph:size';

/** The size of the container around an element, by names its reading replaces with the expression that says it. */
export const SPAN = { cqw: 'morph:container-width', cqh: 'morph:container-height' } as const;
/** The function of native-runtime/look-contain.tsx that says how large that is, by a name the writer replaces. */
export const SPAN_OF = 'morph:span';
/** The one that reads a variable with shares of a container in it. */
export const VAR_OF = 'morph:var';

/** The function of native-runtime/look-contain.tsx that says how wide the box around an element is, by a name the writer replaces. */
export const ROOM = 'morph:room';

/** The colour of the text around a component, by a name the writer replaces with what the text's scope gives. */
export const AROUND = 'morph:colour';
/** The same at the element itself, where a box between it and the top of its component has a say. */
export const AROUND_HERE = 'morph:colour-here';

const number = (value: number): t.Expression => (value < 0 ? t.unaryExpression('-', t.numericLiteral(-value)) : t.numericLiteral(value));

/** `width * 0.9 - 32`; null when a share of what is around is in it, which only layout knows, unless `room` says how large that is. */
export function windowCode(q: Quantity, room: t.Expression | null = null): t.Expression | null {
  if (q.kind !== 'sum') {
    const parts = q.of.map((one) => windowCode(one, room));
    return parts.every((p) => p !== null) ? t.callExpression(t.memberExpression(t.identifier('Math'), t.identifier(q.kind)), parts as t.Expression[]) : null;
  }
  let out: t.Expression | null = null;
  const add = (term: t.Expression, minus: boolean): void => {
    out = out ? t.binaryExpression(minus ? '-' : '+', out, term) : minus ? t.unaryExpression('-', term) : term;
  };
  const entries = (Object.entries(q.of) as [Unit, number][]).filter(([, v]) => v !== 0).sort(([a], [b]) => Number(a === 'px') - Number(b === 'px'));
  for (const [unit, value] of entries) {
    if (unit === 'vw' || unit === 'vh' || unit === 'cqw' || unit === 'cqh' || unit === 'em') {
      const size = t.identifier(unit === 'em' ? TEXT_SIZE : unit === 'vw' || unit === 'vh' ? WINDOW[unit] : SPAN[unit]);
      const share = round(Math.abs(value) / (unit === 'em' ? 1 : 100));
      add(share === 1 ? size : t.binaryExpression('*', size, t.numericLiteral(share)), value < 0);
    } else if (unit === '%' && room) add(t.binaryExpression('*', t.cloneNode(room), t.numericLiteral(round(Math.abs(value) / 100))), value < 0);
    else if (unit === 'px') add(t.numericLiteral(round(Math.abs(value))), value < 0);
    else return null;
  }
  return out ?? t.numericLiteral(0);
}

/** Whether an expression of the source is in a value. */
export const hasCode = (parts: readonly Part[]): boolean => parts.some((p) => p.type === 'code' || (p.type === 'call' && hasCode(p.args)));

/** Whether a variable that something out of sight sets is in a value. */
export const hasAround = (parts: readonly Part[]): boolean => parts.some((p) => (p.type === 'code' && p.around !== undefined) || (p.type === 'call' && hasAround(p.args)));

/** The number a text of CSS comes to when the app runs; `otherwise` where it is none. */
export const numberOf = (code: t.Expression, otherwise = 0): t.Expression => t.logicalExpression('??', t.callExpression(t.identifier(`${CSS}cssNumber`), [code]), t.numericLiteral(otherwise));

/** Whether an expression in a value has no unit and is no number for sure: it may bring its unit along, as `12px` does. */
export const mayHaveUnit = (part: Part): boolean => (part.type === 'code' ? !part.unit && !part.number : part.type === 'call' && part.args.some(mayHaveUnit));

/**
 * A sum with expressions of the source in it, as code in points: `calc(var(--size) * 1px + 1rem)` is `size * 1 + 16`.
 * Null when it has a share of what is around, or something that is no number.
 */
export function arithmetic(part: Part | undefined, m: Measures): t.Expression | null {
  if (!part) return null;
  if (part.type === 'code') {
    if (part.around) return numberOf(part.code);
    if (!part.unit || part.unit === 'px' || part.unit === 'deg') return part.code;
    if (part.unit === 'rem') return t.binaryExpression('*', part.code, t.numericLiteral(m.rem));
    if (part.unit === 'em' || part.unit === 'ch' || part.unit === 'ex') {
      const size = m.em && quantity({ type: 'number', value: 1, unit: part.unit }, m);
      const one = size && windowCode(size);
      return one && t.binaryExpression('*', part.code, one);
    }
    if (part.unit === 'vw' || part.unit === 'vh') return t.binaryExpression('/', t.binaryExpression('*', t.identifier(WINDOW[part.unit]), part.code), t.numericLiteral(100));
    const held = CONTAINER[part.unit];
    if (held) return t.binaryExpression('/', t.binaryExpression('*', t.identifier(SPAN[held]), part.code), t.numericLiteral(100));
    return null;
  }
  if (part.type === 'number') {
    if (part.unit === '') return number(part.value);
    const q = quantity(part, m);
    return q ? windowCode(q) : null;
  }
  if (part.type !== 'call') return null;
  if (part.name === '' || part.name === 'calc') return sum(part.args, m);
  const args = byComma(part.args).map((a) => sum(a, m));
  return args.every((a) => a !== null) ? mathOf(part.name, args) : null;
}

/** The functions of CSS that `Math` has by the same name, with how many numbers each is given. */
const MATH = new Map([['min', Infinity], ['max', Infinity], ['hypot', Infinity], ['sqrt', 1], ['abs', 1], ['sign', 1], ['exp', 1], ['pow', 2]]);

/** A function of CSS as one of JavaScript; null for one that has none. */
export function mathOf(name: string, given: t.Expression[]): t.Expression | null {
  const math = (own: string, ...list: t.Expression[]): t.Expression => t.callExpression(t.memberExpression(t.identifier('Math'), t.identifier(own)), list);
  const [a, b, c] = given;
  if (name === 'clamp') return a && b && c && given.length === 3 ? math('max', a, math('min', b, c)) : null;
  const most = MATH.get(name);
  return most !== undefined && a && (most === Infinity || given.length === most) ? math(name, ...given) : null;
}

/** The number that a text of digits stands for: `Number(x.toFixed(2))`. */
export const digitsOf = (code: t.Expression): t.Expression => t.callExpression(t.identifier('Number'), [code]);

/** An expression where it is put into a text, which takes the digits as they are. */
export const inText = (code: t.Expression): t.Expression => (t.isCallExpression(code) && t.isIdentifier(code.callee, { name: 'Number' }) && t.isExpression(code.arguments[0]) ? code.arguments[0] : code);

/** `${n}deg` */
export const withUnit = (code: t.Expression, unit: string): t.Expression => t.templateLiteral([t.templateElement({ raw: '', cooked: '' }), t.templateElement({ raw: unit, cooked: unit }, true)], [inText(code)]);

/** A plain number with an expression of the source in it, such as an opacity or a factor: `${n}%` is `n / 100`. */
export function plainCode(part: Part, m: Measures): t.Expression | null {
  return part.type === 'code' && part.unit === '%' ? t.binaryExpression('/', part.code, t.numericLiteral(100)) : part.type === 'code' && part.unit ? null : arithmetic(part, m);
}

function sum(parts: readonly Part[], m: Measures): t.Expression | null {
  let at = 0;
  const factor = (): t.Expression | null => arithmetic(parts[at++], m);
  const isOne = (e: t.Expression): boolean => t.isNumericLiteral(e, { value: 1 });
  const product = (): t.Expression | null => {
    let left = factor();
    for (;;) {
      const p = parts[at];
      const operator = p?.type === 'slash' ? '/' : p?.type === 'sign' && p.text === '*' ? '*' : null;
      if (!operator || !left) return left;
      at++;
      const right = factor();
      if (!right) return null;
      left = isOne(right) ? left : operator === '*' && isOne(left) ? right : t.binaryExpression(operator, left, right);
    }
  };
  let total = product();
  while (at < parts.length && total) {
    const p = parts[at++];
    if (p?.type !== 'sign' || p.text === '*') return null;
    const right = product();
    total = right ? t.binaryExpression(p.text, total, right) : null;
  }
  return total;
}

/** A length in the way React Native takes it. `mixed` is one it has no word for: a share of what is around plus points. `split` is such a one that is only known when the app runs. */
export type Size = { points: number } | { share: number } | { code: t.Expression } | { mixed: Quantity } | { split: Split };

export function sizeOf(q: Quantity): Size {
  const points = only(q, 'px');
  if (points !== null) return { points };
  const share = only(q, '%');
  if (share !== null) return { share };
  const code = windowCode(q);
  return code ? { code } : { mixed: q };
}
