import * as t from '@babel/types';
import { latestOf, markupValue, writeCell } from '../../form/names.js';
import { copy, writesTo } from '../../form/rename.js';
import { inScope, namesOf, unwrap, type Scope } from '../../form/scope.js';
import { walkCode, type Place } from '../../form/walk.js';
import { RUNS_NOW } from './gather.js';
import { hookOf } from './hook-names.js';
import type { Reading } from './reading.js';
import { isSteady } from './steady.js';
import { asJsx, shadowed, truthOf, typesOfPattern, viewOf, writtenTypes } from './view.js';

/**
 * React code in the form's own words. A setter call becomes `$write`, an updater reads `$latest`, a setter handed on is a
 * function that writes, markup becomes `$markup(…)`. Everything else is left exactly as written.
 */
export function neutral<N extends t.Node>(node: N, r: Reading): N {
  const locals = new LocalTypes(r);
  return walkCode(node, {
    leave(n) {
      if (t.isFunction(n) || t.isBlockStatement(n)) locals.leave(n);
    },
    enter(n, place) {
      if (t.isJSXElement(n) || t.isJSXFragment(n)) {
        // the names of the functions around it are known here, and inside the markup they mean the same
        return place.replace(markupValue(shadowed(namesAround(place.scope), r, () => viewOf(n, r))));
      }
      if (t.isFunction(n) && n !== node && callsHook(n, r)) {
        r.unread('react-component-inside', 'A component or hook is made inside a function, so each call makes a new one with state of its own. Move it to the top of the file.', n);
        return false;
      }
      if (t.isFunction(n)) locals.enter(n, locals.given(n, place));
      if (t.isBlockStatement(n)) locals.enter(n, constantsOf(n));
      if (t.isCallExpression(n)) {
        if (r.file.imports.react(n.callee) === 'createElement') {
          const made = asJsx(n, r);
          if (made) place.replace(markupValue(shadowed(namesAround(place.scope), r, () => viewOf(made, r))));
          return undefined;
        }
        const callee = unwrap(n.callee as t.Expression);
        if (t.isIdentifier(callee) && r.setters.has(callee.name) && !inScope(place.scope, callee.name)) {
          r.took(n, callee);
          return place.replace(written(n, r.setters.get(callee.name)!, r));
        }
        if (hookOf(n, r.file.imports)) {
          r.unread('react-hook-out-of-place', 'A hook is called inside a condition or a function, where React gives it no fixed place. Call it at the top of the component.', n);
          return false;
        }
      }
      return undefined;
    },
    name(n, place) {
      if (inScope(place.scope, n.name) || place.role === 'declare') return;
      const cell = r.setters.get(n.name);
      if (cell) {
        if (place.role === 'write') return r.unread('react-setter-replaced', `The code gives ${n.name} another value, so what it writes later cannot be followed.`, n);
        r.took(n);
        keepKey(place);
        return place.replace(setterValue(cell, n, r));
      }
      if (r.held.has(n.name)) {
        const truth = asksTruth(place) ? truthOf(r.held.get(n.name)!) : null;
        if (truth) {
          r.took(n);
          return place.replace(truth);
        }
        r.needed.add(n.name);
      } else if (r.helpers.has(n.name)) r.needed.add(n.name);
    },
  });
}

/**
 * What is known of the names inside a function while the walk is in it: written types, what a list hands to a callback, and
 * constants. Two functions may use the same name for different things, so each one's are forgotten when it is left.
 */
class LocalTypes {
  private readonly open = new Map<t.Node, [string, t.TSType | t.Expression | undefined][]>();

  constructor(private readonly r: Reading) {}

  /** The types of a function's parameters. */
  given(fn: t.Function, place: Place): Known {
    const known: Known = new Map(fn.params.flatMap((p) => namesOf(p)).map((n) => [n, t.tsUnknownKeyword()]));
    const call = place.key === 'arguments' && (t.isCallExpression(place.parent) || t.isOptionalCallExpression(place.parent)) ? place.parent : null;
    const callee = call && (t.isMemberExpression(call.callee) || t.isOptionalMemberExpression(call.callee)) ? call.callee : null;
    if (callee && t.isExpression(callee.object) && t.isIdentifier(callee.property) && GIVES_ITEM.has(callee.property.name)) {
      const list = this.r.kinds.typeOf(callee.object);
      const item = list && this.r.kinds.item(list);
      if (item && fn.params[0]) typesOfPattern(fn.params[0], item, this.r).forEach((type, name) => known.set(name, type));
      const [, index] = fn.params;
      if (t.isIdentifier(index)) known.set(index.name, t.tsNumberKeyword());
    }
    if (!t.isObjectMethod(fn) && !t.isClassMethod(fn) && !t.isClassPrivateMethod(fn)) writtenTypes(fn, this.r).forEach((type, name) => known.set(name, type));
    return known;
  }

  enter(node: t.Node, known: Known): void {
    this.open.set(node, [...known.keys()].map((n) => [n, this.r.types.get(n)]));
    known.forEach((type, name) => this.r.types.set(name, type));
  }

  leave(node: t.Node): void {
    for (const [name, before] of this.open.get(node) ?? []) {
      if (before) this.r.types.set(name, before);
      else this.r.types.delete(name);
    }
    this.open.delete(node);
  }
}

type Known = Map<string, t.TSType | t.Expression>;

/** The constants of a block with what they are made of, and its variables with the type that is written on them. */
function constantsOf(block: t.BlockStatement): Known {
  const known: Known = new Map();
  for (const s of block.body) {
    if (!t.isVariableDeclaration(s)) continue;
    for (const d of s.declarations) {
      if (!t.isIdentifier(d.id)) continue;
      const written = t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : s.kind === 'const' ? d.init : null;
      known.set(d.id.name, written ?? t.tsUnknownKeyword());
    }
  }
  return known;
}

/** Methods that call a function with an item of the list first, and its place second. */
const GIVES_ITEM = new Set(['map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap', 'forEach']);

/** Whether a function calls a hook itself, as a component does. */
function callsHook(fn: t.Function, r: Reading): boolean {
  let found = false;
  walkCode(fn.body as t.Node, {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (hookOf(n, r.file.imports)) found = true;
      return undefined;
    },
  });
  return found;
}

function namesAround(scope: Scope | null): string[] {
  const names: string[] = [];
  for (let s = scope; s; s = s.parent) names.push(...s.names);
  return names;
}

/** `{ setOpen }` keeps its key when the value becomes something else. */
function keepKey(place: Place): void {
  if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
}

/** Whether only the truth of the value matters where it stands: a test, `!x`. */
function asksTruth(place: Place): boolean {
  const p = place.parent;
  return (t.isUnaryExpression(p) && p.operator === '!') || ((t.isConditionalExpression(p) || t.isIfStatement(p)) && place.key === 'test');
}

/** `setCount(…)` as `$write(count, …)`. */
function written(call: t.CallExpression, cell: string, r: Reading): t.Expression {
  const arg = call.arguments[0];
  if (!arg) return writeCell(cell, t.identifier('undefined'));
  if (!t.isExpression(arg) || call.arguments.length > 1) {
    r.unread('react-setter-arguments', 'A state setter is called with more than one value or with a spread, which React ignores or reads in a way that depends on the list.', call);
    return call;
  }
  return writeCell(cell, nextValue(arg, cell, r));
}

/**
 * The value a setter call writes. React calls a function it is given with the latest value, so an updater is written out as
 * what it returns. When only the program can tell whether the value is a function, the choice React makes is written out too.
 */
function nextValue(arg: t.Expression, cell: string, r: Reading): t.Expression {
  const e = unwrap(arg);
  if (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) return updated(e, cell, r);
  if (t.isConditionalExpression(e)) {
    r.took(e);
    const made = t.conditionalExpression(neutral(e.test, r), nextValue(e.consequent, cell, r), nextValue(e.alternate, cell, r));
    made.loc = e.loc;
    return made;
  }
  const kinds = r.kinds.kinds(e);
  if (t.isIdentifier(e) && r.names.get(e.name) === 'function') return t.callExpression(e, [latestOf(cell)]);
  if (kinds?.size === 1 && kinds.has('function')) return t.callExpression(neutral(copy(arg), r), [latestOf(cell)]);
  if (r.kinds.canBeFunction(e) && isSteady(arg, r)) return whenFunction(neutral(copy(arg), r), [latestOf(cell)]);
  if ((!kinds || kinds.has('function')) && mayBeFunction(e)) r.trust('react-setter-value', `The value given to the setter of ${cell} is read as a value. If it were a function, React would call it with the latest value.`, e);
  return neutral(arg, r);
}

/** What React does with a value that may be a function: `typeof x === 'function' ? x(…) : x`. */
export function whenFunction(value: t.Expression, given: t.Expression[]): t.Expression {
  return t.conditionalExpression(t.binaryExpression('===', t.unaryExpression('typeof', value), t.stringLiteral('function')), t.callExpression(copy(value), given), copy(value));
}

/** An expression whose result is plainly made here (`[...tags, tag]`, `a + b`, `!open`) is not a function, whatever its type. */
export function mayBeFunction(e: t.Expression): boolean {
  return !(t.isBinaryExpression(e) || t.isUnaryExpression(e) || t.isLiteral(e) || t.isObjectExpression(e) || t.isArrayExpression(e) || t.isNewExpression(e) || t.isUpdateExpression(e));
}

/** `(n) => n + 1` given the latest value: `$latest(count) + 1`. A longer updater stays a function, called with it. */
function updated(fn: t.ArrowFunctionExpression | t.FunctionExpression, cell: string, r: Reading): t.Expression {
  const [param] = fn.params;
  if (fn.async || fn.generator) return t.callExpression(neutral(fn, r), [latestOf(cell)]);
  if (t.isExpression(fn.body) && fn.params.length === 0) {
    r.took(fn);
    return neutral(fn.body, r);
  }
  if (t.isExpression(fn.body) && t.isIdentifier(param) && fn.params.length === 1 && readsNow(fn.body, param.name) && !writesTo(fn.body, param.name)) {
    const { name } = param;
    r.took(fn, param);
    return neutral(r.putIn(fn.body, name, latestOf(cell)), r);
  }
  return t.callExpression(neutral(fn, r), [latestOf(cell)]);
}

/** Whether a name is read only while the expression is worked out, and not by a function that lives on after it. */
function readsNow(body: t.Expression, name: string): boolean {
  let later = false;
  walkCode(body, {
    enter(n, place) {
      if (!t.isFunction(n)) return;
      const call = place.parent;
      const callee = t.isCallExpression(call) && place.key === 'arguments' ? call.callee : null;
      const now = t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) && RUNS_NOW.has(callee.property.name);
      if (!now) walkCode(n, { name: (x, inner) => void (x.name === name && !inScope(inner.scope, name) && (later = true)) });
    },
  });
  return !later;
}

/** A setter that is handed on is a function that writes what it is given. */
function setterValue(cell: string, at: t.Node, r: Reading): t.Expression {
  const next = r.fresh('next');
  r.taken.delete(next);
  r.trust('react-setter-handed-on', `The setter of ${cell} is handed on and read as a function that writes the value it is given. Code that gives it a function would have React call that with the latest value.`, at);
  return t.arrowFunctionExpression([t.identifier(next)], writeCell(cell, t.identifier(next)));
}
