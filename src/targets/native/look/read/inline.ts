import * as t from '@babel/types';
import { kebabCase, UNITLESS } from '../../../../ir/style.js';
import { bare } from '../../elements/file.js';
import { handNumber, isHandText } from '../../elements/hand.js';
import { all, not, type Formula } from '../world.js';
import { parseValue, WORDS, type Part } from '../css/value.js';
import { alternativesOf, isThere, joined, mayBeNothing, stringsOf, subjectFor, Unreadable, type Alternative, type Choice } from './conditions.js';
import { digitsOf } from '../native/values.js';
import { calledWith, functionCalled, isMadeOnce, keyOf, outward, type Place } from './place.js';
import { returned } from './returned.js';

/** A `style` attribute as declarations, in the order they are written. */
export type InlineItem =
  | { kind: 'set'; name: string; value: Part[]; when: Formula; node: t.Node }
  /** an object only known at run time: `style` from whoever uses the component */
  | { kind: 'open'; code: t.Expression; when: Formula };

/** Whether an entry of a style is no CSS but another pass's, such as `x` on a motion element. It stays as it is written. */
export type IsTheirs = (key: string, value: t.Expression, place: Place) => boolean;

export function readStyle(expression: t.Expression, place: Place, isTheirs?: IsTheirs): InlineItem[] {
  const out: InlineItem[] = [];
  read(expression, place, true, out, isTheirs);
  return out;
}

function read(expression: t.Expression, place: Place, when: Formula, out: InlineItem[], isTheirs?: IsTheirs): void {
  let alternatives: Alternative[];
  try {
    alternatives = alternativesOf(expression, place, when);
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    alternatives = [{ node: expression, place, when }];
  }
  for (const alternative of alternatives) {
    const { node, place: at, when: holds } = alternative;
    const given = t.isCallExpression(node) ? called(node, at, holds, isTheirs) : null;
    if (given) {
      out.push(...given);
      continue;
    }
    if (t.isLiteral(node) || t.isIdentifier(node, { name: 'undefined' })) continue;
    if (!t.isObjectExpression(node) || node.properties.some((p) => !t.isSpreadElement(p) && (!t.isObjectProperty(p) || !namesOf(p, at)))) {
      const named = alternative.name ?? alternative;
      const code = outward(named.node, named.place);
      if (code) out.push({ kind: 'open', code, when: holds });
      continue;
    }
    const theirs: t.ObjectProperty[] = [];
    for (const p of node.properties) {
      if (t.isSpreadElement(p)) read(p.argument, at, holds, out, isTheirs);
      else if (t.isObjectProperty(p) && t.isExpression(p.value) && isTheirs?.(keyOf(p) ?? '', p.value, at)) theirs.push(entry(keyOf(p) ?? '', outward(p.value, at) ?? p.value));
      else if (t.isObjectProperty(p) && t.isExpression(p.value)) for (const { value, when: also } of namesOf(p, at) ?? []) set(value, p.value, at, all(holds, also), out);
    }
    if (theirs.length) out.push({ kind: 'open', code: t.objectExpression(theirs), when: holds });
  }
}

/** What an entry of a style is for: `[side]` is for each of the sides it can be, while it is that one. Null when that is not known. */
function namesOf(p: t.ObjectProperty, place: Place): Choice[] | null {
  const key = keyOf(p);
  if (key !== null) return [{ value: key, when: true }];
  if (!p.computed || !t.isExpression(p.key)) return null;
  try {
    return stringsOf(p.key, place);
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}

/**
 * `...ringMask(3)`: the style a function of the project makes, with what it was called with in the place of its
 * parameters. Null when it does more than give one back, or when something in it has a name only where it is written.
 */
function called(call: t.CallExpression, place: Place, when: Formula, isTheirs?: IsTheirs): InlineItem[] | null {
  const from = t.isExpression(call.callee) ? functionCalled(call.callee, place) : null;
  const inside = from && depth < 8 ? calledWith(from.fn, from.place, call.arguments, place) : null;
  if (!from || !inside) return null;
  const items: InlineItem[] = [];
  let isWhole = true;
  depth += 1;
  try {
    const isRead = returned(from.fn, inside, (value, at, on) => {
      // a value of the wrong kind would be taken for a style that is only known when the app runs
      if (!alternativesOf(value, at).every(({ node }) => t.isObjectExpression(node) || t.isLiteral(node) || t.isIdentifier(node, { name: 'undefined' }) || t.isCallExpression(node))) isWhole = false;
      else read(value, at, all(when, on), items, isTheirs);
    });
    const hasName = (code: t.Node): boolean => isNamedIn(code, from.place, place);
    const isSaid = (part: Part): boolean => (part.type === 'code' ? hasName(part.code) : part.type !== 'call' || part.args.every(isSaid));
    return isRead && isWhole && items.every((item) => (item.kind === 'open' ? hasName(item.code) : item.value.length > 0 && item.value.every(isSaid))) ? items : null;
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  } finally {
    depth -= 1;
  }
}
/** how many such functions are being read, one in the other */
let depth = 0;

/** Whether code of another place can stand here: a name of its file may not be known in this one. */
function isNamedIn(code: t.Node, there: Place, here: Place): boolean {
  if (there.view === here.view) return true;
  let is = true;
  t.traverseFast(code, (n) => void (is &&= !(t.isIdentifier(n) && there.view.program.scope.hasOwnBinding(n.name) && !here.view.program.scope.hasOwnBinding(n.name))));
  return is;
}

/** `px(size)` of `const px = (n: number) => `${n}px``: the text the function puts together, with what it was called with in it. */
function textMadeBy(call: t.Expression, place: Place): { node: t.TemplateLiteral; place: Place } | null {
  const from = t.isCallExpression(call) && t.isExpression(call.callee) ? functionCalled(call.callee, place) : null;
  if (!from || !t.isCallExpression(call)) return null;
  const { body } = from.fn;
  const [only, more] = t.isBlockStatement(body) ? body.body : [];
  const value = t.isExpression(body) ? body : t.isReturnStatement(only) && !more ? only.argument : null;
  const node = value && bare(value);
  if (!t.isTemplateLiteral(node) || !node.expressions.every((e) => isNamedIn(e, from.place, place))) return null;
  const inside = calledWith(from.fn, from.place, call.arguments, place);
  return inside && { node, place: inside };
}

/** `GRAIN` of `const GRAIN = `url(…) 0 0 / 90px``: the text a name always stands for. */
function textHeldBy(expression: t.Expression, place: Place): { node: t.TemplateLiteral; place: Place } | null {
  if (!t.isIdentifier(expression) && !t.isMemberExpression(expression)) return null;
  try {
    const [only, more] = alternativesOf(expression, place);
    if (!only || more || only.when !== true) return null;
    if (t.isStringLiteral(only.node)) return { node: t.templateLiteral([t.templateElement({ raw: only.node.value, cooked: only.node.value }, true)], []), place };
    return t.isTemplateLiteral(only.node) && !isMadeOnce(only.node) && only.node.expressions.every((e) => isNamedIn(e, only.place, place)) ? { node: only.node, place: only.place } : null;
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return null;
  }
}

const entry = (key: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.identifier(key), value, false, t.isIdentifier(value, { name: key }));

function set(key: string, expression: t.Expression, place: Place, when: Formula, out: InlineItem[]): void {
  const name = kebabCase(key);
  for (const alternative of alternativesOf(expression, place, when)) {
    const { node, place: at, when: holds } = alternative;
    const item = (value: Part[], also: Formula = true): void => void out.push({ kind: 'set', name, value, when: all(holds, also), node: expression });
    if (t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' }) || t.isBooleanLiteral(node)) continue;
    if (t.isStringLiteral(node)) item(parseValue(node.value));
    else if (t.isNumericLiteral(node)) item([number(name, node.value)]);
    // `tone ?? 'var(--ink)'`: what stands around the element knows the variable, the text alone says nothing to a phone
    else if (t.isLogicalExpression(node, { operator: '??' }) && hasVariable(node.right, at)) {
      const there = isThere(node.left, at);
      set(key, node.left, at, all(holds, there), out);
      set(key, node.right, at, all(holds, not(there)), out);
    }
    // what is made once goes by its name: written out here it would be another one each time
    else if (alternative.name && isMadeOnce(node)) {
      const words = COLOURED.test(name) ? null : wordsOf(alternative, name);
      if (words) for (const { value, when: also } of words) item(parseValue(value), also);
      else item(code(alternative));
    }
    else if (t.isUnaryExpression(node, { operator: '-' }) && t.isNumericLiteral(node.argument)) item([number(name, -node.argument.value)]);
    else {
      const template = t.isTemplateLiteral(node) ? node : joined(node);
      if (template?.quasis.slice(0, -1).some(({ value }) => /var\(\s*--[\w-]*$/.test(value.cooked ?? ''))) at.view.ctx.report('native-style', 'warning', `${name}: it asks for a variable whose name is put together when the app runs, and no element around it is known to have it: give the value itself.`, expression);
      const strings = template ? stringsOf(template, at) : null;
      if (strings) for (const { value, when: also } of strings) item(parseValue(value), also);
      else if (template) item(templateParts(template, at) ?? code(alternative));
      else {
        const words = COLOURED.test(name) ? null : wordsOf(alternative, name);
        const text = words ? null : textMadeBy(node, at);
        const made = text && templateParts(text.node, text.place);
        if (made) item(made);
        else if (words) for (const { value, when: also } of words) item(parseValue(value), also);
        else {
          const named = alternative.name ?? alternative;
          item(code(alternative), isNumeral(node) ? true : isThere(named.node, named.place));
        }
      }
    }
  }
}

/** Whether a text that a value can be asks for a variable of CSS. */
function hasVariable(expression: t.Expression, place: Place): boolean {
  let has = false;
  try {
    for (const { node } of alternativesOf(expression, place)) {
      t.traverseFast(node, (n) => {
        has ||= (t.isStringLiteral(n) && n.value.includes('var(')) || (t.isTemplateElement(n) && n.value.raw.includes('var('));
      });
    }
  } catch (error) {
    // what cannot be told apart stays the one value it is written as
    if (error instanceof Unreadable) return false;
    throw error;
  }
  return has;
}

/** A colour reaches the phone as it is; any other word means something else there, or stands for more than one property. */
const COLOURED = /color$|^(?:background|fill|stroke)$/;

/** Each word that a value can be, when its type spells them out: `direction?: 'row' | 'column'`. One that is not given sets nothing. */
function wordsOf(alternative: Alternative, property: string): Choice[] | null {
  const { node, place } = alternative.name ?? alternative;
  const { ctx } = place.view;
  const told = ctx.oracle.literalValues(ctx.file, node.loc, true);
  const values = told && [...told].every((value) => typeof value === 'string') ? ([...told] as string[]) : WORDS[property];
  if (!values) return null;
  const subject = subjectFor(alternative, null);
  return values.map((value) => ({ value, when: { kind: 'equals', key: `${subject.key} is ${value}`, subject, value } }));
}

function code(alternative: Alternative): Part[] {
  const { node, place } = alternative.name ?? alternative;
  const made = outward(node, place);
  if (!made) return [];
  return [{ type: 'code', ...(isNumeral(alternative.node) ? asNumber(made) : { code: made, ...kindOf(node, place) }) }];
}

/** Whether it is a number written as a text: `x.toFixed(2)`. CSS takes one where it takes a number; a phone wants the number. */
const isNumeral = (node: t.Expression): boolean => t.isCallExpression(node) && t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.property, { name: 'toFixed' }) && !node.callee.computed;

/** The same through the names it goes by: `const s = x.toFixed(2)`. */
function isAlwaysNumeral(node: t.Expression, place: Place): boolean {
  try {
    return alternativesOf(node, place, true).every((one) => isNumeral(one.node));
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return false;
  }
}

const asNumber = (code: t.Expression): { code: t.Expression; number: 'always' } => ({ code: digitsOf(code), number: 'always' });

/** Whether an expression is a number, or can be a text. */
function kindOf(node: t.Expression, place: Place): { number?: 'always' | 'or nothing'; text?: true } {
  const { ctx } = place.view;
  if (handNumber(ctx, node) || ctx.oracle.numberKind(ctx.file, node.loc) === 'number') return { number: mayBeNothing(node, place) ? 'or nothing' : 'always' };
  if (isHandText(ctx, node)) return { text: true };
  const held = ctx.oracle.elementKind(ctx.file, node.loc);
  return held.text && !held.element && !held.unknown ? { text: true } : {};
}

/** React's rule: a number without a unit is in points, for the properties that take a length. */
function number(name: string, value: number): Part {
  return { type: 'number', value, unit: name.startsWith('--') || UNITLESS.has(kebabToCamel(name)) || value === 0 ? '' : 'px' };
}

const kebabToCamel = (name: string): string => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** A text with marks in it as the template it was written as. */
function filledIn(text: string, codes: readonly t.Expression[]): t.TemplateLiteral {
  const pieces = text.split(/morph-code-(\d+)-/);
  const quasis = pieces.filter((_, i) => i % 2 === 0).map((piece, i) => (i ? piece.replace(/^percent/, '%') : piece));
  return t.templateLiteral(
    quasis.map((cooked, i) => t.templateElement({ raw: cooked.replace(/\\|`|\$\{/g, '\\$&'), cooked }, i === quasis.length - 1)),
    pieces.filter((_, i) => i % 2).map((at) => t.cloneNode(codes[Number(at)] ?? t.stringLiteral(''))),
  );
}

/**
 * A template read as CSS, with a mark where each expression stands: `translateX(${x}px)` keeps its shape, and the number
 * in it is filled in when it runs. A unit right after an expression goes with it.
 */
function templateParts(node: t.TemplateLiteral, place: Place): Part[] | null {
  const codes: { code: t.Expression; from: t.Expression; place: Place }[] = [];
  let text = '';
  const write = (template: t.TemplateLiteral, at: Place, depth: number): boolean =>
    template.quasis.every((quasi, i) => {
      text += quasi.value.cooked ?? '';
      const expression = template.expressions[i];
      if (!expression) return true;
      if (!t.isExpression(expression)) return false;
      // `translate(${px(x)}, ${px(y)})`
      const inner = depth < 4 ? (textMadeBy(bare(expression), at) ?? textHeldBy(bare(expression), at)) : null;
      if (inner) return write(inner.node, inner.place, depth + 1);
      const made = outward(bare(expression), at);
      if (!made) return false;
      text += `morph-code-${codes.length}-`;
      codes.push({ code: made, from: bare(expression), place: at });
      return true;
    });
  if (!write(node, place, 0)) return null;
  let fits = true;
  const settle = (parts: readonly Part[]): Part[] =>
    parts.map((part): Part => {
      if (part.type === 'call') return { ...part, args: settle(part.args) };
      if (part.type !== 'word' && part.type !== 'string') return part;
      const mark = /^(-?)morph-code-(\d+)-(%|[a-z]*)$/.exec(part.text);
      if (!mark) {
        if (!part.text.includes('morph-code-')) return part;
        // `url("data:image/svg+xml,${…}")`: a text between quotes is only ever read as a whole
        if (part.type === 'string') return { type: 'code', code: filledIn(part.text, codes.map(({ code: one }) => one)), text: true };
        fits = false;
        return part;
      }
      const own = codes[Number(mark[2])];
      const unit = mark[3] ?? '';
      if (!own) return part;
      // `-${width}px`: with a unit after it the expression is a number, whose opposite is meant; without one it may be a length
      if (mark[1] && !unit) fits = false;
      const kind = kindOf(own.from, own.place);
      // a text right before a unit, or one that `toFixed` made, is the digits of a number
      const { code, ...rest } = unit || isAlwaysNumeral(own.from, own.place) ? { code: kind.text ? digitsOf(own.code) : own.code, ...(unit ? { unit } : { number: 'always' as const }) } : { code: own.code, ...kind };
      return { type: 'code', code: mark[1] ? t.unaryExpression('-', code) : code, ...rest };
    });
  // `${n}%`: the sign is no part of a name, so it is read apart
  const parts = settle(parseValue(text.replace(/(morph-code-\d+-)%/g, '$1percent')));
  const made = parts.map(function percent(part): Part {
    if (part.type === 'call') return { ...part, args: part.args.map(percent) };
    return part.type === 'code' && part.unit === 'percent' ? { ...part, unit: '%' } : part;
  });
  return fits ? made : null;
}
