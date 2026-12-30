import * as t from '@babel/types';
import { neutral } from '../calls.js';
import { unwrap } from '../scope.js';
import { camelize } from './attributes.js';
import { only, parts, type Shape, type Shapes } from './shapes.js';
import { isUndefined, keyOf, propertyName, standsAt } from './tree.js';

/** One `class` or `style` written on an element: `class="a"` is text, `:class="…"` an expression. */
export type Piece = string | t.Expression;

type Locals = ReadonlyMap<string, Shape>;
/** Tells the account which nodes became something else: a list or object that was taken apart. */
type Took = (...nodes: t.Node[]) => void;

/**
 * The class names an element gets. Vue and Svelte join everything it is given: strings, lists, and objects whose keys are names and
 * whose values say whether they are on. One text stays a text and one string an expression; anything else is
 * `$class('a', on && 'b')`, taken apart so that equal classes are equal code.
 */
export function classOf(pieces: Piece[], shapes: Shapes, locals: Locals, took: Took): t.Expression {
  const names = pieces.flatMap((p) => classNames(p, took));
  const [only1] = names;
  if (names.length === 0) return t.stringLiteral('');
  if (names.length === 1 && only1 && (t.isStringLiteral(only1) || isText(only1, shapes, locals))) return only1;
  if (names.every((n): n is t.StringLiteral => t.isStringLiteral(n))) {
    // one text of them all, in the place of each
    took(...names.filter((n) => n.loc));
    return t.stringLiteral(names.map((n) => n.value).join(' '));
  }
  return neutral('class', ...names);
}

function isText(node: t.Expression, shapes: Shapes, locals: Locals): boolean {
  return only(shapes.of(node, locals), 'string', 'nothing');
}

function classNames(piece: Piece, took: Took): t.Expression[] {
  if (typeof piece === 'string') return piece.trim() ? [t.stringLiteral(piece.trim())] : [];
  const node = unwrap(piece);
  if (t.isStringLiteral(node)) return node.value.trim() ? [standsAt(t.stringLiteral(node.value.trim()), node)] : [];
  if (t.isArrayExpression(node)) {
    took(node, piece);
    return node.elements.flatMap((e) => (!e ? [] : t.isSpreadElement(e) ? (took(e), [e.argument]) : classNames(e, took)));
  }
  if (t.isObjectExpression(node)) {
    if (!node.properties.every((p) => t.isObjectProperty(p) && t.isExpression(p.value))) return [node];
    took(node, piece);
    const out: t.Expression[] = [];
    for (const p of node.properties as (t.ObjectProperty & { value: t.Expression })[]) {
      const key = keyOf(p);
      const name = key === null ? (p.key as t.Expression) : t.stringLiteral(key);
      took(p, p.key);
      if (t.isBooleanLiteral(p.value)) {
        took(p.value);
        if (p.value.value) out.push(name);
      } else out.push(standsAt(t.logicalExpression('&&', p.value, name), p));
    }
    return out;
  }
  if (t.isBooleanLiteral(node) || t.isNullLiteral(node) || isUndefined(node)) {
    took(node, piece);
    return [];
  }
  return [piece];
}

/** CSS properties whose value may be a bare number. */
const UNITLESS = new Set(
  ('animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth columnCount columns fillOpacity flex flexGrow flexShrink floodOpacity ' +
    'fontWeight gridArea gridColumn gridColumnEnd gridColumnStart gridRow gridRowEnd gridRowStart lineClamp lineHeight opacity order orphans scale stopOpacity ' +
    'strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth tabSize widows zIndex zoom').split(' '),
);

/**
 * Marks a value whose numbers are pixels, as every length is in React: a function the compiler wrote adds the unit. The
 * code stays what a person would write in React (`width: size`), and who compares the two sides asks `isInPixels`.
 */
const asPixels = <T extends t.Expression>(node: T): T => ((node.extra = { ...node.extra, pixels: true }), node);
export const isInPixels = (node: t.Node): boolean => node.extra?.pixels === true;
/** The same for a whole style that such a function was given: every length in it is a number of pixels, also behind a spread. */
const asReactStyle = <T extends t.Expression>(node: T): T => ((unwrap(node).extra = { ...unwrap(node).extra, reactStyle: true }), node);
export const isReactStyle = (node: t.Node): boolean => node.extra?.reactStyle === true;

export interface Styling {
  shapes: Shapes;
  locals: Locals;
  took: Took;
  /** an animation library sets the style, and there a number is a number of pixels, as in React */
  pixels: boolean;
  /** a function the compiler wrote, by name, and what a call of it was given; null for any other expression */
  own?: { given(node: t.Node, name: 'toStyle' | 'toPx'): t.Expression[] | null; tookCall(node: t.Node): void };
  framework: string;
  trust(message: string): void;
}

/**
 * The style an element gets, as one object with names in camel case. Vue and Svelte write a number as it is, without a unit, where
 * React adds `px`: a number on a length is therefore given as the text it is.
 */
export function styleOf(pieces: Piece[], how: Styling): t.Expression {
  const { shapes, locals, took, own } = how;
  const members: (t.ObjectProperty | t.SpreadElement)[] = [];
  for (const piece of pieces) {
    if (typeof piece === 'string') {
      members.push(...declarations(piece).map(([name, value]) => t.objectProperty(propertyName(name), t.stringLiteral(value))));
      continue;
    }
    const node = unwrap(piece);
    const list = t.isArrayExpression(node) && node.elements.every((e): e is t.Expression => t.isExpression(e)) ? node.elements : [piece];
    for (const e of list) {
      const one = unwrap(e as t.Expression);
      const asReact = own?.given(one, 'toStyle') ?? [];
      if (t.isObjectExpression(one)) {
        took(node, piece, one, e as t.Expression);
        members.push(...one.properties.map((p) => styleMember(p, how)));
      } else if (asReact.length) {
        took(node, piece, e as t.Expression);
        own!.tookCall(one);
        asReact.forEach(asReactStyle);
        if (list.length + pieces.length + asReact.length === 3) return asReact[0]!;
        // several parts are one style, in which a later one wins: `{ ...base, ...style }`
        members.push(...asReact.map((part) => t.spreadElement(part)));
      } else if (isObject(one, shapes, locals)) {
        if (!how.pixels && lengthsMayBeNumbers(shapes.of(one, locals))) how.trust(`The object given as a style here is taken to have a unit on every length: a bare number there does nothing in ${how.framework}, and would be pixels in React.`);
        if (list.length + pieces.length === 2) return e as t.Expression;
        members.push(t.spreadElement(e as t.Expression));
      } else return neutral('style', ...pieces.map((p) => (typeof p === 'string' ? t.stringLiteral(p) : p)));
    }
  }
  return t.objectExpression(lastOfEach(members));
}

function isObject(node: t.Expression, shapes: Shapes, locals: Locals): boolean {
  return parts(shapes.of(node, locals)).every((p) => p.is === 'object' || p.is === 'nothing') && only(shapes.of(node, locals), 'object', 'nothing');
}

/** Whether a style object can hold a bare number on a property that needs a unit. */
function lengthsMayBeNumbers(shape: Shape): boolean {
  return parts(shape).some((p) => {
    if (p.is !== 'object') return p.is !== 'nothing';
    if (!p.members || p.rest) return true;
    return [...p.members].some(([name, m]) => !name.startsWith('--') && !UNITLESS.has(camelize(name)) && !only(m, 'string', 'nothing'));
  });
}

function styleMember(p: t.ObjectExpression['properties'][number], { shapes, locals, took, pixels, own }: Styling): t.ObjectProperty | t.SpreadElement {
  if (t.isSpreadElement(p)) return p;
  if (!t.isObjectProperty(p) || !t.isExpression(p.value)) return t.objectProperty((p as t.ObjectMethod).key as t.Identifier, t.identifier('undefined'));
  const written = keyOf(p);
  if (written === null) return p;
  const name = written.startsWith('--') ? written : camelize(written).replace(/^ms([A-Z])/, 'Ms$1').replace(/^Ms(?=[A-Z])/, 'ms');
  took(p.key);
  p.key = standsAt(propertyName(name), p.key);
  p.shorthand = p.shorthand && t.isIdentifier(p.value, { name });
  const value = unwrap(p.value);
  const [inPixels] = own?.given(value, 'toPx') ?? [];
  if (inPixels && !name.startsWith('--') && !UNITLESS.has(name)) {
    took(p.value);
    own!.tookCall(value);
    p.value = asPixels(inPixels);
  } else if (!pixels && !name.startsWith('--') && !UNITLESS.has(name)) {
    if (t.isNumericLiteral(value) && value.value !== 0) {
      took(value, p.value);
      p.value = standsAt(t.stringLiteral(String(value.value)), value);
    } else if (!t.isNumericLiteral(value) && shapes.of(value, locals).is === 'number') p.value = t.callExpression(t.identifier('String'), [p.value]);
  }
  return p;
}

/** Of two members with one name the later one counts, and stands where it is written. */
function lastOfEach(members: (t.ObjectProperty | t.SpreadElement)[]): (t.ObjectProperty | t.SpreadElement)[] {
  return members.filter((m, i) => {
    const key = t.isObjectProperty(m) ? keyOf(m) : null;
    return key === null || !members.slice(i + 1).some((n) => t.isObjectProperty(n) && keyOf(n) === key);
  });
}

/** `color: red; --gap: 4px` as pairs. A semicolon inside brackets or quotes does not end a declaration. */
export function declarations(css: string): [string, string][] {
  return css
    .replace(/\/\*[^]*?\*\//g, '')
    .split(/;(?![^(]*\))/g)
    .flatMap((d): [string, string][] => {
      const i = d.indexOf(':');
      if (i < 0) return [];
      const name = d.slice(0, i).trim();
      const value = d.slice(i + 1).trim();
      return name && value ? [[name.startsWith('--') ? name : camelize(name.toLowerCase().replace(/^-ms-/, 'ms-')), value]] : [];
    });
}
