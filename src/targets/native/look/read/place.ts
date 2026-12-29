import type { Binding, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { generate } from '../../../../analyzer/parse.js';
import { bare, type FileView } from '../../elements/file.js';
import { returnsOf } from '../../elements/shows.js';
import type { Formula, StateOwner } from '../world.js';

/**
 * Where an expression stands: its file, its scope, and what the parameters around it were given when the function it is
 * in was called while compiling (`cn(…)` is read by running `twMerge(clsx(inputs))` on the arguments, not by its name).
 */
export interface Place {
  view: FileView;
  scope: Scope;
  given: ReadonlyMap<Binding, Given>;
  /** inside a function that was called: its scope, and where the call stands */
  called?: { scope: Scope; from: Place } | undefined;
  /** the part of a library whose class or style it is, which `$part.open` asks */
  part?: StateOwner;
}

export interface Given {
  node: t.Expression;
  place: Place;
}

export const placeOf = (view: FileView, scope: Scope): Place => ({ view, scope, given: new Map() });

/** The package a name comes from, with the name it has there; null for the project's own. */
export function fromPackage(name: string, { view, scope }: Place): { from: string; name: string } | null {
  const origin = view.originOf(name, scope);
  return origin && { from: origin.from, name: origin.name === '*' ? 'default' : origin.name };
}

/** What a name stands for, when it is one value for good: a constant here or in another file, or an argument. */
export function heldBy(name: string, place: Place): { node: t.Node; place: Place } | null {
  const { view, scope, given, called } = place;
  const binding = scope.getBinding(name);
  if (!binding) return null;
  const argument = given.get(binding);
  if (argument) return argument;
  const own = view.valueOf(name, scope);
  if (own) return { node: own, place: { view, scope: binding.path.scope, given, called } };
  const taken = binding.constant ? takenApart(binding) : null;
  if (taken) return { node: taken, place: { view, scope: binding.path.scope, given, called } };
  const other = view.imported(name, scope);
  const node = other?.view.topLevel(other.exported);
  return other && node ? { node, place: placeOf(other.view, other.view.program.scope) } : null;
}

/** `const { box, icon: Icon } = styles[variant]`: `box` is `styles[variant].box`. */
function takenApart(binding: Binding): t.Expression | null {
  // one expression for a name, so that whoever follows it knows it again; the tree it stands for may change
  const { node } = binding.path;
  const from = t.isVariableDeclarator(node) ? node.init : null;
  if (!from) return null;
  const known = apart.get(binding);
  if (known?.from === from) return known.value;
  const value = partOf(binding);
  apart.set(binding, { from, value });
  return value;
}

const apart = new WeakMap<Binding, { from: t.Expression; value: t.Expression | null }>();

function partOf({ path, identifier }: Binding): t.Expression | null {
  if (!path.isVariableDeclarator()) return null;
  const { id, init } = path.node;
  const inside = (pattern: t.Node, from: t.Expression): t.Expression | null => {
    if (pattern === identifier) return from;
    if (t.isAssignmentPattern(pattern)) return inside(pattern.left, t.logicalExpression('??', from, pattern.right));
    if (!t.isObjectPattern(pattern)) return null;
    for (const p of pattern.properties) {
      const key = t.isObjectProperty(p) ? keyOf(p) : null;
      if (key === null || !t.isObjectProperty(p)) continue;
      const found = inside(p.value, t.isValidIdentifier(key) ? t.memberExpression(from, t.identifier(key)) : t.memberExpression(from, t.stringLiteral(key), true));
      if (found) return found;
    }
    return null;
  };
  return t.isObjectPattern(id) && init ? inside(id, init) : null;
}

/** The function a call runs, when it is one of the project. */
export function functionCalled(callee: t.Expression, place: Place): { fn: t.Function; place: Place } | null {
  let node: t.Node | null = callee;
  let at = place;
  for (let i = 0; i < 8 && node; i++) {
    if (t.isFunction(node)) return { fn: node, place: { ...at, scope: scopeInside(node, at) } };
    const value: t.Node = t.isExpression(node) ? bare(node) : node;
    if (value !== node) node = value;
    else if (t.isIdentifier(node)) {
      const held = heldBy(node.name, at);
      if (!held || held.node === node) return null;
      ({ node, place: at } = held);
    } else return null;
  }
  return null;
}

const scopes = new WeakMap<t.Function, Scope>();

function scopeInside(fn: t.Function, { view, scope }: Place): Scope {
  const known = scopes.get(fn);
  if (known) return known;
  view.program.traverse({ Function: (path) => void scopes.set(path.node, path.scope) });
  return scopes.get(fn) ?? scope;
}

const blocks = new WeakMap<t.Node, Scope>();

/** The place inside a block of a function, whose constants have names nowhere else. */
export function inBlock(block: t.BlockStatement | t.SwitchStatement, place: Place): Place {
  if (!blocks.has(block)) place.view.program.traverse({ 'BlockStatement|SwitchStatement': (path) => void blocks.set(path.node, path.scope) });
  return { ...place, scope: blocks.get(block) ?? place.scope };
}

const NOTHING = t.identifier('undefined');

/**
 * What an object that is written out has under a name, `undefined` when it has nothing there. What is spread in it may have
 * it, and is asked then. Null when that cannot be told.
 */
function partIn({ properties }: t.ObjectExpression, key: string): { value: t.Expression; spread: boolean } | null {
  for (const one of [...properties].reverse()) {
    if (t.isSpreadElement(one)) {
      const from = bare(one.argument);
      // the first of several has a word in it as well
      if (properties.filter((p) => t.isSpreadElement(p)).length > 1 || !(t.isIdentifier(from) || t.isMemberExpression(from))) return null;
      if (properties.some((p) => t.isObjectProperty(p) && keyOf(p) === key)) return null;
      return { value: t.isValidIdentifier(key) ? t.memberExpression(from, t.identifier(key)) : t.memberExpression(from, t.stringLiteral(key), true), spread: true };
    }
    if (keyOf(one) !== key) continue;
    return t.isObjectProperty(one) && t.isExpression(one.value) ? { value: one.value, spread: false } : null;
  }
  return { value: NOTHING, spread: false };
}

/** The place inside a function called with these arguments; null when a parameter cannot be followed. */
export function calledWith(fn: t.Function, inside: Place, args: readonly t.Node[], from: Place): Place | null {
  const given = new Map(inside.given);
  const { scope } = inside;
  const give = (name: string, node: t.Expression, place: Place): boolean => {
    const binding = scope.getBinding(name);
    if (!binding) return false;
    given.set(binding, { node, place });
    return true;
  };
  for (const [i, param] of fn.params.entries()) {
    if (t.isRestElement(param)) {
      if (!t.isIdentifier(param.argument)) return null;
      const rest = args.slice(i).filter((a): a is t.Expression | t.SpreadElement => t.isExpression(a) || t.isSpreadElement(a));
      give(param.argument.name, t.arrayExpression(rest), from);
      continue;
    }
    const [target, otherwise] = t.isAssignmentPattern(param) ? [param.left, param.right] : [param, null];
    const argument = args[i];
    if (argument && !t.isExpression(argument)) return null;
    const missing = !argument || t.isIdentifier(argument, { name: 'undefined' });
    if (t.isIdentifier(target)) {
      if (missing) give(target.name, otherwise ?? NOTHING, otherwise ? inside : from);
      else give(target.name, argument, from);
      continue;
    }
    if (!t.isObjectPattern(target) || missing) return null;
    const object = bare(argument);
    if (!t.isObjectExpression(object)) return null;
    const taken = new Set(target.properties.flatMap((p) => (t.isObjectProperty(p) && t.isIdentifier(p.key) ? [p.key.name] : [])));
    for (const p of target.properties) {
      if (t.isRestElement(p)) {
        if (!t.isIdentifier(p.argument)) return null;
        // `({ className, ...props })`: the rest is what is given without what has a name
        const left = object.properties.filter((one) => !t.isObjectProperty(one) || !taken.has(t.isIdentifier(one.key) ? one.key.name : t.isStringLiteral(one.key) ? one.key.value : ''));
        give(p.argument.name, t.objectExpression(left), from);
        continue;
      }
      if (!t.isObjectProperty(p) || !t.isIdentifier(p.key)) return null;
      const [local, first] = t.isAssignmentPattern(p.value) ? [p.value.left, p.value.right] : [p.value, null];
      if (!t.isIdentifier(local)) return null;
      const { name: key } = p.key;
      const own = partIn(object, key);
      if (!own) return null;
      if (own.spread && first && !t.isLiteral(first)) return null;
      if (own.spread) give(local.name, first ? t.logicalExpression('??', own.value, first) : own.value, from);
      else if (own.value !== NOTHING) give(local.name, own.value, from);
      else give(local.name, first ?? NOTHING, first ? inside : from);
    }
  }
  return { ...inside, given, called: { scope, from } };
}

export { returnsOf };

export function keyOf(p: t.ObjectProperty | t.ObjectMethod): string | null {
  if (t.isIdentifier(p.key) && !p.computed) return p.key.name;
  // `['--tone' as string]`, which is how a variable gets into a style that is typed
  const key = p.computed && t.isExpression(p.key) ? bare(p.key) : p.key;
  if (t.isStringLiteral(key)) return key.value;
  return t.isNumericLiteral(p.key) ? String(p.key.value) : null;
}

/** Whether a name in a called function, one of the component around it, means the same where the function was called. */
function isKnownOutside(binding: Binding, place: Place): boolean {
  let at = place;
  for (let { called } = at; called; { called } = at) {
    for (let scope: Scope | undefined = binding.scope; scope; scope = scope.parent) if (scope === called.scope) return false;
    at = called.from;
  }
  return at !== place && at.scope.getBinding(binding.identifier.name) === binding;
}

/** Whether an expression gives something else each time it stands somewhere, or may stand nowhere else: a hook, a random number, the time. */
export function isMadeOnce(node: t.Node): boolean {
  let is = false;
  t.traverseFast(node, (one) => {
    if (!t.isCallExpression(one)) return;
    const { callee } = one;
    const name = t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? callee.property.name : '';
    is ||= /^(?:use(?:[A-Z].*)?|random|randomUUID|getRandomValues|now)$/.test(name);
  });
  return is;
}

/** An expression as it can be written where the functions around it were called; null when that is not possible. */
export function outward(node: t.Expression, place: Place, steps = 0): t.Expression | null {
  // a copy, because passes after this one change the tree the expression stands in
  const copy = t.cloneNode(node);
  if (!place.given.size && !place.called) return copy;
  let fits = true;
  const swap = (from: t.Node): void => {
    for (const key of t.VISITOR_KEYS[from.type] ?? []) {
      const child: unknown = Reflect.get(from, key);
      const settle = (c: unknown): unknown => {
        if (!t.isNode(c)) return c;
        if (t.isIdentifier(c) && t.isReferenced(c, from)) {
          const binding = place.scope.getBinding(c.name);
          const argument = binding && place.given.get(binding);
          if (argument) {
            const made = outward(argument.node, argument.place, steps + 1);
            if (!made) fits = false;
            return made ?? c;
          }
          if (!binding || binding.scope.block === place.view.program.node || isKnownOutside(binding, place)) return c;
          // what only the called function knows has no name outside, but a constant can be said as what it is
          const own = steps < 12 ? place.view.valueOf(c.name, place.scope) : null;
          const made = t.isExpression(own) && !t.isFunction(own) && !isMadeOnce(own) ? outward(own, { ...place, scope: binding.path.scope }, steps + 1) : null;
          if (!made) fits = false;
          return made ?? c;
        }
        swap(c);
        return settled(c);
      };
      Reflect.set(from, key, Array.isArray(child) ? child.map(settle) : settle(child));
    }
  };
  const holder = t.expressionStatement(copy);
  swap(holder);
  return fits ? holder.expression : null;
}

/** What an expression comes to once the arguments of a call stand in it: `'all' === 'x' ? a : b` is `b`, and a text in a text is one text. */
function settled(node: t.Node): t.Node {
  if (t.isMemberExpression(node) && t.isObjectExpression(node.object)) {
    const key = t.isIdentifier(node.property) && !node.computed ? node.property.name : t.isStringLiteral(node.property) ? node.property.value : null;
    return (key !== null && partIn(node.object, key)?.value) || node;
  }
  if (t.isBinaryExpression(node) && /^[!=]==$/.test(node.operator)) {
    const [left, right] = [writtenIn(node.left), writtenIn(node.right)];
    return left && right ? t.booleanLiteral((left.value === right.value) === (node.operator === '===')) : node;
  }
  if (t.isConditionalExpression(node)) {
    const test = writtenIn(node.test);
    return test ? (test.value ? node.consequent : node.alternate) : node;
  }
  if (t.isLogicalExpression(node)) {
    const left = writtenIn(node.left);
    if (!left) return node;
    const goesOn = node.operator === '??' ? (left.value ?? null) === null : node.operator === '&&' ? !!left.value : !left.value;
    return goesOn ? node.right : node.left;
  }
  if (!t.isTemplateLiteral(node) || !node.expressions.some((one) => t.isStringLiteral(one) || t.isTemplateLiteral(one))) return node;
  const quasis = [{ raw: '', cooked: '' }];
  const expressions: t.TemplateLiteral['expressions'] = [];
  const add = (raw: string, cooked: string): void => {
    const last = quasis[quasis.length - 1];
    if (last) Object.assign(last, { raw: last.raw + raw, cooked: last.cooked + cooked });
  };
  const join = (template: t.TemplateLiteral): void =>
    template.quasis.forEach(({ value }, i) => {
      add(value.raw, value.cooked ?? '');
      const one = template.expressions[i];
      if (t.isStringLiteral(one)) add(one.value.replace(/\\|`|\$\{/g, '\\$&'), one.value);
      else if (t.isTemplateLiteral(one)) join(one);
      else if (one) {
        expressions.push(one);
        quasis.push({ raw: '', cooked: '' });
      }
    });
  join(node);
  return t.templateLiteral(quasis.map((value, i) => t.templateElement(value, i === quasis.length - 1)), expressions);
}

const writtenIn = (node: t.Node): { value: unknown } | null => (t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) ? { value: node.value } : t.isNullLiteral(node) ? { value: null } : t.isIdentifier(node, { name: 'undefined' }) ? { value: undefined } : null);

/** Text that is the same for the same question: the code, with each name told apart from others of the same spelling. */
export function codeKey(node: t.Expression, place: Place): string {
  const { code } = generate(node, { compact: true, comments: false });
  const own: string[] = [];
  t.traverseFast(node, (n) => {
    if (!t.isIdentifier(n)) return;
    const binding = place.scope.getBinding(n.name);
    if (binding && binding.scope !== place.view.program.scope) own.push(`${n.name}${binding.identifier.start ?? ''}`);
  });
  return own.length ? `${code}#${[...new Set(own)].join()}` : code;
}

/** Whether a class is among those an expression of the source gives when it runs. */
export const wearing = (code: t.Expression, place: Place, name: string): Formula => ({ kind: 'test', key: `${codeKey(code, place)} wears ${name}`, code, said: { name: 'class', value: name } });
