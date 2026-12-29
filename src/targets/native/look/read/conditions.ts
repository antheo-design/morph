import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { bare } from '../../elements/file.js';
import { handNumber, isHandText } from '../../elements/hand.js';
import { all, any, not, type Formula, type Subject } from '../world.js';
import { codeKey, heldBy, keyOf, outward, type Place } from './place.js';
import { namesRead } from './shown.js';
import { asksPart } from '../../libraries/headless.js';
import { isPartState, stateOf } from '../cascade/match.js';

/** Expressions of the source as conditions, and the strings an expression can be. */

/** A string an expression can be, and when. */
export interface Choice {
  value: string;
  when: Formula;
}

/** One thing an expression can stand for once names, conditions and tables are followed. */
export interface Alternative {
  node: t.Expression;
  place: Place;
  when: Formula;
  /** the name that holds it, which is what the output reads when it is only known at run time: a hook is not called twice */
  name?: { node: t.Expression; place: Place };
}

const isUndefined = (node: t.Node): boolean => t.isIdentifier(node, { name: 'undefined' }) || t.isUnaryExpression(node, { operator: 'void' });

/** Whether an expression counts as true. */
export function conditionOf(expression: t.Expression, place: Place): Formula {
  const node = bare(expression);
  if (t.isBooleanLiteral(node)) return node.value;
  if (t.isStringLiteral(node)) return node.value !== '';
  if (t.isNumericLiteral(node)) return node.value !== 0;
  if (t.isNullLiteral(node) || isUndefined(node)) return false;
  if (t.isObjectExpression(node) || t.isArrayExpression(node) || t.isFunction(node)) return true;
  if (t.isUnaryExpression(node, { operator: '!' })) return not(conditionOf(node.argument, place));
  if (t.isLogicalExpression(node) && node.operator !== '??') {
    const sides = [conditionOf(node.left, place), conditionOf(node.right, place)];
    return node.operator === '&&' ? all(...sides) : any(...sides);
  }
  if (t.isConditionalExpression(node)) {
    const test = conditionOf(node.test, place);
    return any(all(test, conditionOf(node.consequent, place)), all(not(test), conditionOf(node.alternate, place)));
  }
  if (t.isCallExpression(node) && t.isIdentifier(node.callee, { name: 'Boolean' }) && t.isExpression(node.arguments[0])) return conditionOf(node.arguments[0], place);
  if (t.isBinaryExpression(node) && /^[!=]==?$/.test(node.operator) && t.isExpression(node.left)) {
    const [left, right] = [bare(node.left), bare(node.right)];
    const [subject, value] = t.isStringLiteral(right) ? [left, right.value] : t.isStringLiteral(left) ? [right, left.value] : [null, ''];
    // `variant === 2` asks the same as `[data-variant="2"]` and `table[variant]` do
    if (t.isNumericLiteral(right) && /^[!=]==$/.test(node.operator) && kindOf(left, place) === 'number') {
      const equal = equals(left, String(right.value), place);
      if (equal !== null) return node.operator === '!==' ? not(equal) : equal;
    }
    if (subject) {
      const equal = equals(subject, value, place);
      if (equal !== null) return node.operator.startsWith('!') ? not(equal) : equal;
    }
    const flag = t.isBooleanLiteral(right) ? right.value : null;
    if (flag !== null && node.operator === '===' && flag) return conditionOf(left, place);
  }
  if (t.isIdentifier(node)) {
    // an argument of a function that is read through, and a constant that is a plain word
    const held = heldBy(node.name, place);
    if (held && t.isExpression(held.node) && (held.place.given !== place.given || t.isLiteral(bare(held.node)))) return conditionOf(held.node, held.place);
    const isNamed = held && held.place.view === place.view && (t.isBinaryExpression(held.node) || t.isLogicalExpression(held.node) || t.isUnaryExpression(held.node, { operator: '!' }));
    if (isNamed && isConstant(held.node, held.place.scope)) {
      const own = test(node, place);
      try {
        return typeof own === 'object' && 'kind' in own && own.kind === 'test' ? { ...own, meant: conditionOf(held.node as t.Expression, held.place) } : own;
      } catch (error) {
        if (error instanceof Unreadable) return own;
        throw error;
      }
    }
  }
  return test(node, place);
}

/** Whether it is made of names that are given a value once. */
export const isConstant = (code: t.Node, scope: Scope): boolean => {
  let isPlain = true;
  t.traverseFast(code, (n) => void (isPlain &&= !t.isMemberExpression(n) && !t.isOptionalMemberExpression(n) && !t.isCallExpression(n) && !t.isOptionalCallExpression(n)));
  return isPlain && [...namesRead(code)].every((name) => scope.getBinding(name)?.constant !== false);
};

function test(node: t.Expression, place: Place): Formula {
  if (asksPart(node)) {
    // what a render function is told that is no state here: only the app knows it
    if (!place.part || !isPartState(node.property.name)) throw new Unreadable(node);
    return stateOf(place.part, node.property.name);
  }
  const code = outward(node, place);
  if (!code) throw new Unreadable(node);
  // a text that says something, whatever is filled in
  if (t.isTemplateLiteral(code) && code.quasis.some((quasi) => quasi.value.raw)) return true;
  return { kind: 'test', key: codeKey(code, place), code };
}

/** An expression whose value only a function that is read through knows. */
export class Unreadable extends Error {
  constructor(readonly node: t.Node) {
    super('the value of this expression is only known inside another function');
  }
}

/** When an expression is this string. */
export function equals(expression: t.Expression, value: string, place: Place): Formula | null {
  const alternatives = alternativesOf(expression, place);
  const each = alternatives.map(({ node, when, ...alternative }): Formula => {
    if (t.isStringLiteral(node)) return node.value === value ? when : false;
    if (t.isNumericLiteral(node)) return String(node.value) === value ? when : false;
    if (t.isBooleanLiteral(node) || t.isNullLiteral(node) || isUndefined(node)) return false;
    // an attribute is text on the web: `data-gap={0}` is "0", so a number is compared as the text React writes
    const subject = keyedFor(subjectFor({ node, when, ...alternative }, null), node, place, [value]);
    return all(when, { kind: 'equals', key: `${subject.key} is ${value}`, subject, value });
  });
  return any(...each);
}

export function subjectFor(alternative: Alternative, table: t.ObjectExpression | null): Subject {
  const { node, place } = alternative.name ?? alternative;
  const code = outward(node, place);
  if (!code) throw new Unreadable(node);
  const { ctx } = place.view;
  const values = place.given.size ? null : ctx.oracle.literalValues(ctx.file, node.loc);
  const closed = values && [...values].every((v) => typeof v === 'string') && !mayBeNothing(node, place);
  return { key: codeKey(code, place), code, all: closed ? ([...values] as string[]) : null, table };
}

/**
 * What is asked for is a text in CSS and the key of a table. A number is compared as the number it is, as long as every
 * text is how a number is written; what is a number only sometimes, or a yes or no, is turned into text first.
 */
function keyedFor(subject: Subject, node: t.Expression, place: Place, values: Iterable<string>): Subject {
  const kind = kindOf(node, place);
  if (kind === 'text') return subject;
  if (kind === 'number' && [...values].every((value) => String(Number(value)) === value)) return { ...subject, number: true };
  return { ...subject, key: `String(${subject.key})`, code: t.callExpression(t.identifier('String'), [subject.code]), all: null };
}

/** What an expression is by its type: a number, a text (or not known), or something that is not always a text. */
function kindOf(node: t.Expression, { view }: Place): 'number' | 'text' | 'mixed' {
  if (handNumber(view.ctx, node)) return 'number';
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, node.loc);
  const kinds = new Set<string>();
  const add = (x: t.TSType): void => {
    if (t.isTSUnionType(x)) x.types.forEach(add);
    else if (t.isTSParenthesizedType(x)) add(x.typeAnnotation);
    else if (t.isTSNumberKeyword(x) || (t.isTSLiteralType(x) && (t.isNumericLiteral(x.literal) || (t.isUnaryExpression(x.literal) && t.isNumericLiteral(x.literal.argument))))) kinds.add('number');
    else if (t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x)) return;
    else kinds.add('text');
  };
  if (type) add(type);
  return !kinds.has('number') ? 'text' : kinds.size === 1 ? 'number' : 'mixed';
}

/** The comparison of an expression with one of the strings it can be. */
export function isValue(subject: Subject, value: string): t.BinaryExpression {
  const wanted = !subject.number ? t.stringLiteral(value) : Number(value) < 0 ? t.unaryExpression('-', t.numericLiteral(-Number(value))) : t.numericLiteral(Number(value));
  return t.binaryExpression('===', t.cloneNode(subject.code), wanted);
}

/** Whether a value may be null or undefined, by its type. */
export const mayBeNothing = (node: t.Expression, place: Place): boolean => nothingOf(node, place) !== null;

/** Which nothing a value may be; `any` where its type tells neither. */
function nothingOf(node: t.Expression, place: Place): 'undefined' | 'any' | null {
  const { view } = place;
  const written = handNumber(view.ctx, node);
  if (written) return written.otherwise ? nothingOf(written.otherwise, place) : 'undefined';
  if (t.isNumericLiteral(node) || isHandText(view.ctx, node)) return null;
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, node.loc);
  if (!type) return 'any';
  const some = (x: t.TSType, is: (one: t.TSType) => boolean): boolean => (t.isTSUnionType(x) ? x.types.some((one) => some(one, is)) : t.isTSParenthesizedType(x) ? some(x.typeAnnotation, is) : is(x));
  return some(type, (x) => t.isTSNullKeyword(x)) ? 'any' : some(type, (x) => t.isTSUndefinedKeyword(x)) ? 'undefined' : null;
}

/** `style={{ color: tone }}`: the condition under which that sets anything, as one that is not given leaves what a class says. */
export function isThere(node: t.Expression, place: Place): Formula {
  const nothing = nothingOf(node, place);
  const there = nothing && outward(node, place);
  if (!there) return true;
  const code = nothing === 'undefined' ? t.binaryExpression('!==', t.cloneNode(there), t.identifier('undefined')) : t.binaryExpression('!=', t.cloneNode(there), t.nullLiteral());
  return { kind: 'test', key: codeKey(code, place), code, there };
}

const isNullish = (node: t.Node): boolean => t.isNullLiteral(node) || isUndefined(node);
/** Written out here, so that it is never null or undefined. */
const isWritten = (node: t.Node): boolean => t.isLiteral(node) || t.isObjectExpression(node) || t.isArrayExpression(node) || t.isFunction(node);

/** Follows names, conditions and tables to what an expression can stand for in the end. */
export function alternativesOf(expression: t.Expression, place: Place, when: Formula = true, depth = 0): Alternative[] {
  const node = bare(expression);
  const end = (): Alternative[] => [{ node, place, when }];
  if (depth > 24 || when === false) return when === false ? [] : end();
  const on = (next: t.Expression, at: Place = place, also: Formula = true): Alternative[] => alternativesOf(next, at, all(when, also), depth + 1);
  if (t.isConditionalExpression(node)) {
    const test = conditionOf(node.test, place);
    return [...on(node.consequent, place, test), ...on(node.alternate, place, not(test))];
  }
  if (t.isLogicalExpression(node)) {
    if (node.operator === '??') {
      const there = alternativesOf(node.left, place, true, depth + 1).filter((a) => !isNullish(a.node));
      if (!there.every((a) => isWritten(a.node))) return end();
      // the other side counts wherever none of these is there, also for a key that no row of the table has
      return [...there.map((a) => ({ ...a, when: all(when, a.when) })), ...on(node.right, place, not(any(...there.map((a) => a.when))))];
    }
    const test = conditionOf(node.left, place);
    return node.operator === '&&' ? on(node.right, place, test) : [...on(node.left, place, test), ...on(node.right, place, not(test))];
  }
  if (t.isIdentifier(node)) {
    if (isUndefined(node)) return end();
    const held = heldBy(node.name, place);
    if (!held || !t.isExpression(held.node)) return end();
    const found = on(held.node, held.place);
    const [only] = found;
    return only && found.length === 1 ? [{ ...only, name: held.place.given === place.given && held.place.view === place.view ? { node, place } : (only.name ?? { node: only.node, place: only.place }) }] : found;
  }
  if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && t.isExpression(node.object)) return memberOf(node, place, when, depth) ?? end();
  if (t.isCallExpression(node) && t.isIdentifier(node.callee, { name: 'useMemo' }) && t.isArrowFunctionExpression(node.arguments[0]) && t.isExpression(node.arguments[0].body)) return on(node.arguments[0].body);
  return end();
}

/** `sizes[size]`, `card.title`: what stands in the table under each key it can be asked for. */
function memberOf(node: t.MemberExpression | t.OptionalMemberExpression, place: Place, when: Formula, depth: number): Alternative[] | null {
  const tables = alternativesOf(node.object as t.Expression, place, when, depth + 1);
  if (!tables.length || !tables.every((a) => t.isObjectExpression(a.node) || (t.isArrayExpression(a.node) && node.computed))) return null;
  const out: Alternative[] = [];
  for (const { node: table, place: at, when: holds } of tables) {
    const entries = entriesOf(table, at);
    if (!entries) return null;
    const pick = (key: string, also: Formula): void => {
      const entry = entries.get(key);
      if (entry) out.push(...alternativesOf(entry.node, entry.place, all(holds, also), depth + 1));
    };
    if (!node.computed) {
      if (!t.isIdentifier(node.property)) return null;
      pick(node.property.name, true);
      continue;
    }
    for (const key of alternativesOf(node.property as t.Expression, place, true, depth + 1)) {
      if (t.isStringLiteral(key.node) || t.isNumericLiteral(key.node)) pick(String(key.node.value), key.when);
      else if (t.isBooleanLiteral(key.node)) pick(String(key.node.value), key.when);
      else if (t.isNullLiteral(key.node) || isUndefined(key.node)) continue;
      else {
        const told = place.given.size || (key.name ?? key).node !== bare(node.property as t.Expression) ? null : toldType(node.property);
        const subject = keyedFor({ ...subjectFor(key, t.isObjectExpression(table) ? table : null), ...(told ? { told } : {}) }, key.node, key.place, entries.keys());
        for (const name of entries.keys()) pick(name, all(key.when, { kind: 'equals', key: `${subject.key} is ${name}`, subject, value: name }));
      }
    }
  }
  return out;
}

/** What the source tells the checker of a key: `sizes[size as Size]`, `sizes[size!]`. */
const toldType = (key: t.Node): t.TSType | '!' | null => (t.isTSAsExpression(key) ? key.typeAnnotation : t.isTSNonNullExpression(key) ? '!' : null);

function entriesOf(table: t.Expression, place: Place): Map<string, { node: t.Expression; place: Place }> | null {
  const out = new Map<string, { node: t.Expression; place: Place }>();
  if (t.isArrayExpression(table)) {
    for (const [i, node] of table.elements.entries()) {
      if (!t.isExpression(node)) return null;
      out.set(String(i), { node, place });
    }
    return out;
  }
  if (!t.isObjectExpression(table)) return null;
  for (const p of table.properties) {
    if (t.isSpreadElement(p)) {
      const [other, more] = alternativesOf(p.argument, place);
      const inner = other && !more && other.when === true ? entriesOf(other.node, other.place) : null;
      if (!inner) return null;
      for (const [key, value] of inner) out.set(key, value);
      continue;
    }
    const key = keyOf(p);
    if (key === null || !t.isObjectProperty(p) || !t.isExpression(p.value)) return null;
    out.set(key, { node: p.value, place });
  }
  return out;
}

/**
 * `'2px solid ' + colour` as the template it is; null for anything that joins no strings. What stands before the first
 * string is added up as numbers are: `a + b + 'px'` is `${a + b}px`.
 */
export function joined(expression: t.Expression): t.TemplateLiteral | null {
  const isText = (e: t.Expression): boolean => t.isStringLiteral(e) || t.isTemplateLiteral(e);
  const pieces = (e: t.Expression): t.Expression[] => {
    const node = bare(e);
    if (!t.isBinaryExpression(node, { operator: '+' }) || !t.isExpression(node.left)) return [node];
    const [left, right] = [pieces(node.left), pieces(node.right)];
    if (!left.some(isText) && !right.some(isText)) return [node];
    return [...(left.some(isText) ? left : [bare(node.left)]), ...(right.some(isText) ? right : [bare(node.right)])];
  };
  const parts = pieces(expression);
  if (parts.length < 2) return null;
  const quasis = [''];
  const expressions: t.Expression[] = [];
  const text = (more: string): void => void (quasis[quasis.length - 1] += more);
  for (const part of parts) {
    if (t.isStringLiteral(part)) text(part.value);
    else if (t.isTemplateLiteral(part)) {
      part.quasis.forEach((quasi, i) => {
        text(quasi.value.cooked ?? '');
        const own = part.expressions[i];
        if (!t.isExpression(own)) return;
        expressions.push(own);
        quasis.push('');
      });
    } else {
      expressions.push(part);
      quasis.push('');
    }
  }
  return t.templateLiteral(quasis.map((q, i) => t.templateElement({ raw: q, cooked: q }, i === quasis.length - 1)), expressions);
}

/** Every string an expression can be; null when one of them is only known at run time. */
export function stringsOf(expression: t.Expression, place: Place): Choice[] | null {
  const out: Choice[] = [];
  for (const alternative of alternativesOf(expression, place)) {
    const { node, place: at, when } = alternative;
    if (t.isStringLiteral(node)) out.push({ value: node.value, when });
    else if (t.isNumericLiteral(node)) out.push({ value: String(node.value), when });
    else if (t.isTemplateLiteral(node) || joined(node)) {
      const made = templateStrings(t.isTemplateLiteral(node) ? node : (joined(node) as t.TemplateLiteral), at);
      if (!made) return null;
      out.push(...made.map((c) => ({ value: c.value, when: all(when, c.when) })));
    } else {
      const subject = subjectFor(alternative, null);
      if (!subject.all) return null;
      out.push(...subject.all.map((value) => ({ value, when: all(when, { kind: 'equals', key: `${subject.key} is ${value}`, subject, value }) })));
    }
  }
  return out;
}

export function templateStrings(node: t.TemplateLiteral, place: Place): Choice[] | null {
  let made: Choice[] = [{ value: node.quasis[0]?.value.cooked ?? '', when: true }];
  for (const [i, expression] of node.expressions.entries()) {
    if (!t.isExpression(expression)) return null;
    const own = stringsOf(expression, place);
    if (!own || own.length * made.length > 256) return null;
    const after = node.quasis[i + 1]?.value.cooked ?? '';
    made = made.flatMap((a) => own.map((b) => ({ value: a.value + b.value + after, when: all(a.when, b.when) })));
  }
  return made;
}
