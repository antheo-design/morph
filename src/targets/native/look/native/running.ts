import * as t from '@babel/types';
import { printColour, isColour } from '../css/colour.js';
import { only, quantity, usesContainer } from '../css/quantity.js';
import { byComma, onlyWord, printValue, round, type Part } from '../css/value.js';
import { asksForDark, type Reading } from './reading.js';
import { arithmetic, CSS, codeValue, hasCode, inText, windowCode, type NativeValue, hasAround } from './values.js';

/**
 * Values with expressions of the source in them, such as `0 4px ${blur}px ${colour}`. Everything that is known now is
 * settled here as in any other value, and what is left is written as a template. Where the expressions leave open what
 * they are, or stand in something React Native cannot read, a function of native-runtime/look-css.ts reads the template
 * when the app runs, by the same rules.
 */

/** The functions of the helper, by what they read. */
export type Reads = 'cssColor' | 'cssFirstColour' | 'cssShadow' | 'cssTextShadow' | 'cssGradient' | 'cssBackground' | 'cssFilter' | 'cssTransform' | 'cssLength' | 'cssPoints' | 'cssNumber' | 'cssWeight' | 'cssTime' | 'cssTracks';

/** A value as text and expressions, in turn. */
type Piece = string | t.Expression;

/** Whether a value is only known when it runs: an expression of the source is in it, or a share of the window or of a container. */
export const runs = (r: Reading, value: readonly Part[]): boolean =>
  value.some((part) => {
    if (part.type === 'code') return true;
    if (part.type === 'call' && runs(r, part.args)) return true;
    if (part.type !== 'number' || !/^(?:[sld]?v|cq|r?em)/.test(part.unit)) return false;
    const size = quantity(part, r.measures());
    return !!size && only(size, 'px') === null;
  });

/** `value`, as the function that reads it when the app runs gives it; as it is where it is a template React Native reads itself. */
export function running(r: Reading, property: string, given: readonly Part[], reads: Reads): NativeValue | undefined {
  const value = litFor(r, given);
  if (value.some(isUnknownThere)) return r.lose(property, 'its colour is mixed when it runs in a way that is only worked out while converting: mix it in oklab, oklch, hsl or srgb');
  const pieces = written(r, value);
  if (!pieces) return r.lose(property, 'it is put together when it runs, from parts that cannot be read');
  const text = template(pieces);
  return codeValue(reads !== 'cssWeight' && reads !== 'cssTransform' && reads !== 'cssFirstColour' && reads !== 'cssTracks' && reads !== 'cssTextShadow' && isPlain(value) ? text : t.callExpression(t.identifier(`${CSS}${reads}`), [text]));
}

/** `value` as a template, for what takes a text as CSS has it. */
export function asText(r: Reading, value: readonly Part[]): NativeValue | undefined {
  const pieces = written(r, litFor(r, value));
  return pieces ? codeValue(template(pieces)) : undefined;
}

/** A value that is known now as the text or the number that says it, and one with expressions in it as a template. `isHanded`: it is read somewhere else, so shares of a container stay what they are. */
export function said(r: Reading, value: readonly Part[], isHanded = false): t.Expression {
  const pieces = written(r, litFor(r, value), isHanded) ?? [printValue(value)];
  if (!pieces.every((one) => typeof one === 'string')) return template(pieces);
  const text = pieces.join('');
  return /^\d+(?:\.\d+)?$/.test(text) ? t.numericLiteral(Number(text)) : t.stringLiteral(text);
}

/** A value as a text of CSS, for a helper that reads all of it when the app runs; null when a part of it cannot be said. */
export function textOf(r: Reading, given: readonly Part[]): t.Expression | null {
  const value = litFor(r, given);
  if (value.some(isUnknownThere)) return null;
  const pieces = written(r, value);
  if (!pieces) return null;
  return pieces.every((one) => typeof one === 'string') ? t.stringLiteral(pieces.join('')) : template(pieces);
}

/** `light-dark()` as the side that shows: which one is a question of the style, so the helper never has to ask it. */
function litFor(r: Reading, value: readonly Part[]): readonly Part[] {
  if (!value.some(asksForDark)) return value;
  const isDark = r.isDark(value);
  const lit = (parts: readonly Part[]): Part[] =>
    parts.flatMap((part) => {
      if (part.type !== 'call') return [part];
      if (part.name !== 'light-dark') return [{ ...part, args: lit(part.args) }];
      const [light = [], dark = []] = byComma(part.args);
      return lit(isDark ? dark : light);
    });
  return lit(value);
}

/** Spaces the helper does not have, which are rare in what is mixed when an app runs. */
const isUnknownThere = (part: Part): boolean => part.type === 'call' && (/^(?:lab|lch)$/.test(part.name) || (/^color(?:-mix)?$/.test(part.name) && part.args.some((a) => a.type === 'word' && /^(?:lab|lch|xyz.*|display-p3)$/.test(a.text))) || part.args.some(isUnknownThere));

/** Whether React Native reads the text as it is: every expression in it is a number, by its unit or by where it stands. */
const isPlain = (value: readonly Part[]): boolean =>
  value.every((part) => {
    if (part.type === 'code') return /^(?:px|%|deg)$/.test(part.unit ?? '');
    if (part.type !== 'call' || !hasCode(part.args)) return true;
    if (hasAround(part.args)) return false;
    // `rgba(0, 0, 0, ${alpha})`: nothing but numbers can stand there
    if (/^(?:rgba|hsla)$/.test(part.name)) return part.args.filter((a) => a.type === 'comma').length === 3 && part.args.every((a) => a.type === 'comma' || a.type === 'number' || a.type === 'code');
    if (/^(?:brightness|contrast|saturate|opacity|grayscale|sepia|invert)$/.test(part.name)) return part.args.length === 1;
    return /^(?:(?:linear|radial)-gradient|blur|hue-rotate|drop-shadow)$/.test(part.name) && !part.args.some((a) => (a.type === 'word' && a.text === 'in') || (a.type === 'number' && a.unit === '')) && isPlain(part.args);
  });

function written(r: Reading, value: readonly Part[], isHanded = false): Piece[] | null {
  const out: Piece[] = [];
  for (const [i, part] of value.entries()) {
    const made = piece(r, part, isHanded);
    if (!made) return null;
    if (i && part.type !== 'comma') out.push(' ');
    out.push(...made.map((one) => (typeof one === 'string' ? one : r.sized(one))));
  }
  return out;
}

function piece(r: Reading, part: Part, isHanded: boolean): Piece[] | null {
  const stays = isHanded && usesContainer([part]);
  const m = r.measures();
  const points = (code: t.Expression | null): Piece[] | null => (code ? [code, 'px'] : null);
  switch (part.type) {
    case 'word': {
      if (onlyWord([part]) !== 'currentcolor') return [part.text];
      const current = r.at.lender() === 'known' ? r.current() : null;
      return current && [printColour(current)];
    }
    case 'comma':
      return [','];
    case 'slash':
      return ['/'];
    case 'sign':
      return [part.text];
    case 'string':
      return [JSON.stringify(part.text)];
    case 'code':
      return stays || /^(?:|px|%|deg)$/.test(part.unit ?? '') ? [part.code, part.unit ?? ''] : points(arithmetic(part, m));
    case 'number':
      return stays || part.unit === 'fr' ? [`${part.value}${part.unit}`] : settled(part, r);
    case 'call': {
      if (hasCode(part.args)) {
        const inside = written(r, part.args, isHanded);
        // an address may have a bracket or a quote in it; `JSON.stringify(cover)` brings its own quotes
        const [only] = part.args;
        const mark = part.name === 'url' && part.args.length === 1 && only?.type === 'code' && !t.isCallExpression(only.code) ? '"' : '';
        return inside && [`${nameOf(part.name)}(${mark}`, ...inside, `${mark})`];
      }
      if (isColour(part)) {
        const colour = r.colourOf([part]);
        return colour && [printColour(colour)];
      }
      const made = stays ? null : settled(part, r);
      if (made) return made;
      const inside = written(r, part.args, isHanded);
      return inside && [`${nameOf(part.name)}(`, ...inside, ')'];
    }
  }
}

/** Names are read in small letters; people write `translateX`. */
const nameOf = (name: string): string => name.replace(/^(translate|scale|rotate|skew)([xyz])$/, (_, own: string, axis: string) => own + axis.toUpperCase());

/** A number, or a sum of them, that is known now: in points, a share or degrees, or in shares of the window. */
function settled(part: Part, r: Reading): Piece[] | null {
  const q = quantity(part, r.measures());
  if (!q) return null;
  // a zero keeps its unit: `0%` stands in a colour, and a bare 0 in a gradient is nothing React Native reads
  if (part.type === 'number' && part.value === 0) return [`0${/^(?:|%|deg)$/.test(part.unit) ? part.unit : 'px'}`];
  for (const unit of ['px', '%', 'deg', 'ms', ''] as const) {
    const value = only(q, unit);
    if (value) return [`${round(value)}${unit}`];
  }
  if (only(q, 'px') === 0) return ['0px'];
  const code = windowCode(q);
  return code && [code, 'px'];
}

function template(pieces: readonly Piece[]): t.Expression {
  const quasis = [''];
  const expressions: t.Expression[] = [];
  for (const one of pieces) {
    if (typeof one === 'string') quasis[quasis.length - 1] += one;
    else {
      expressions.push(inText(one));
      quasis.push('');
    }
  }
  const [only] = expressions;
  if (only && expressions.length === 1 && quasis.every((text) => text === '')) return only;
  return t.templateLiteral(quasis.map((text, i) => t.templateElement({ raw: text.replace(/[\\`]|\$\{/g, '\\$&'), cooked: text }, i === quasis.length - 1)), expressions);
}
