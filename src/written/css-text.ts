import * as t from '@babel/types';
import { kebabCase } from '../ir/style.js';

/** The styles of a template or an object as a list, with the code that stands in them kept where it stands. */

/** Text, and code whose value stands there when it runs. */
export type Piece = string | t.Expression;

export type Item =
  | { kind: 'said'; name: string; value: Piece[] }
  | { kind: 'rule'; prelude: Piece[]; items: Item[] }
  /** code that stands where declarations do: `${(p) => p.$big && css`padding: 8px`}` */
  | { kind: 'code'; code: t.Expression };

const MARK = '\u0001';
const marked = new RegExp(`${MARK}(\\d+)${MARK}`, 'g');

/** Reads a template of CSS; null when it cannot be told where its declarations end. */
export function itemsOf({ quasis, expressions }: t.TemplateLiteral): Item[] | null {
  const codes: t.Expression[] = [];
  let text = '';
  for (const [i, quasi] of quasis.entries()) {
    text += quasi.value.cooked ?? quasi.value.raw;
    const code = expressions[i];
    if (!code) continue;
    if (!t.isExpression(code)) return null;
    text += `${MARK}${codes.push(code) - 1}${MARK}`;
  }
  const pieces = (part: string): Piece[] => {
    const out: Piece[] = [];
    let at = 0;
    for (const found of part.matchAll(marked)) {
      if (found.index > at) out.push(part.slice(at, found.index));
      out.push(codes[Number(found[1])]!);
      at = found.index + found[0].length;
    }
    if (at < part.length) out.push(part.slice(at));
    return out;
  };
  text = text.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[\s;{}])\/\/[^\n]*/g, '$1');
  let at = 0;
  const block = (isInside: boolean): Item[] | null => {
    const items: Item[] = [];
    let word = '';
    const say = (): void => {
      let said = word.trim();
      word = '';
      // code before a declaration that has no semicolon after it: `${mixin}\n color: red`
      for (let lead = new RegExp(`^${MARK}(\\d+)${MARK}\\s*(?=$|\\n|${MARK}|[\\w-]+\\s*:)`).exec(said); lead && !/^\s*:/.test(said.slice(lead[0].length)); lead = new RegExp(`^${MARK}(\\d+)${MARK}\\s*(?=$|\\n|${MARK}|[\\w-]+\\s*:)`).exec(said)) {
        items.push({ kind: 'code', code: codes[Number(lead[1])]! });
        said = said.slice(lead[0].length).trim();
      }
      if (!said) return;
      const colon = said.indexOf(':');
      if (colon < 1 || said.slice(0, colon).includes(MARK)) return void (broken = true);
      items.push({ kind: 'said', name: said.slice(0, colon).trim(), value: pieces(said.slice(colon + 1).trim()) });
    };
    let depth = 0;
    let quote = '';
    for (; at < text.length; at++) {
      const one = text[at]!;
      if (quote) {
        if (one === quote && text[at - 1] !== '\\') quote = '';
        word += one;
      } else if (one === '"' || one === "'") word += quote = one;
      else if (one === '(' || one === ')') {
        depth += one === '(' ? 1 : -1;
        word += one;
      } else if (one === ';' && depth <= 0) say();
      else if (one === '}') {
        if (!isInside) return null;
        say();
        return items;
      } else if (one === '{') {
        // what stands before the selector on lines of its own is code: `${mixin}\n &:hover {`
        const lines = word.split('\n');
        const last = lines.findLastIndex((line) => new RegExp(`^\\s*${MARK}\\d+${MARK}\\s*;?\\s*$`).test(line));
        const prelude = lines.slice(last + 1).join('\n').trim();
        word = lines.slice(0, last + 1).join('\n');
        say();
        at++;
        const inside = block(true);
        if (!inside) return null;
        items.push({ kind: 'rule', prelude: pieces(prelude.replace(/\s+/g, ' ')), items: inside });
      } else word += one;
    }
    say();
    return isInside ? null : items;
  };
  let broken = false;
  const items = block(false);
  return broken ? null : items;
}

/** Numbers that are no lengths. */
const PLAIN = /^(?:animationIterationCount|aspectRatio|columnCount|columns|flex(?:Grow|Shrink)?|fontWeight|grid(?:Row|Column)(?:Start|End)?|gridArea|lineClamp|lineHeight|opacity|order|orphans|scale|tabSize|widows|zIndex|zoom|fillOpacity|strokeOpacity|strokeWidth|strokeDashoffset|WebkitLineClamp)$/;

/** Reads an object of styles, as `css({ paddingTop: 8, '&:hover': { … } })` has it. */
export function itemsIn(object: t.ObjectExpression): Item[] | null {
  const items: Item[] = [];
  for (const one of object.properties) {
    if (t.isSpreadElement(one)) {
      items.push({ kind: 'code', code: one.argument });
      continue;
    }
    if (!t.isObjectProperty(one) || one.computed || !t.isExpression(one.value)) return null;
    const name = t.isIdentifier(one.key) ? one.key.name : t.isStringLiteral(one.key) ? one.key.value : null;
    if (name === null) return null;
    const value = bare(one.value);
    if (t.isObjectExpression(value)) {
      const inside = itemsIn(value);
      if (!inside) return null;
      items.push({ kind: 'rule', prelude: [name], items: inside });
      continue;
    }
    const property = name.startsWith('--') || name.includes('-') ? name : kebabCase(name);
    const length = (number: number): string => (number && !PLAIN.test(name) && !name.startsWith('--') ? `${number}px` : String(number));
    if (t.isNumericLiteral(value)) items.push({ kind: 'said', name: property, value: [length(value.value)] });
    else if (t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument)) items.push({ kind: 'said', name: property, value: [length(-value.argument.value)] });
    else if (t.isStringLiteral(value)) items.push({ kind: 'said', name: property, value: [value.value] });
    else items.push({ kind: 'said', name: property, value: [PLAIN.test(name) || name.startsWith('--') ? value : t.callExpression(t.identifier(LENGTH), [value])] });
  }
  return items;
}

/** What stands around a value of an object that is a length when it is a number; `styled.ts` writes it out. */
export const LENGTH = '$length';

export function bare(node: t.Expression): t.Expression {
  return t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node) || t.isTSNonNullExpression(node) ? bare(node.expression) : node;
}
