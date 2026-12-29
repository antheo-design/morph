import * as t from '@babel/types';
import { atOf } from '../../form/at.js';
import { asLatest, asMarkup, asWrite, latestOf, LATEST, MARKUP, WRITE } from '../../form/names.js';
import { uncommented } from '../../form/layout.js';
import { copy } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import { inScope, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { markup } from './jsx.js';
import type { Writing } from './writing.js';

/**
 * Code of the form as React code. A write is a call of the setter; one that reads the latest value is an updater
 * (`setCount((prev) => prev + 1)`); a function that only writes what it is given is the setter itself; `$markup(…)` is JSX.
 */
export function toReact<N extends t.Node>(node: N, w: Writing): N {
  const own = uncommented(copy(node));
  // `typeof count2`: a walk through code leaves types out, and a state is called something else there too
  if (w.shown.size) t.traverseFast(own, (n) => void (t.isTSTypeQuery(n) && t.isIdentifier(n.exprName) && w.names.get(n.exprName.name) === 'cell' && (n.exprName = id(w.local(n.exprName.name)))));
  return walkCode(own, {
    enter(n, place) {
      const nodes = asMarkup(n);
      if (nodes) return place.replace(markup(nodes, w));
      const handed = asSetter(n, w);
      if (handed !== null) return place.replace(id(w.setter(handed)));
      const write = asWrite(n);
      if (write) return place.replace(setterCall(write.cell, write.value, w));
      if (asLatest(n) !== null) refuseLatest(n, w);
      return undefined;
    },
    leave(n) {
      if (!t.isObjectProperty(n) || n.computed || !t.isIdentifier(n.key)) return;
      const value = t.isAssignmentPattern(n.value) ? n.value.left : n.value;
      n.shorthand = t.isIdentifier(value, { name: n.key.name });
    },
    name(n, place) {
      const shown = w.local(n.name);
      if (shown !== n.name && !inScope(place.scope, n.name)) n.name = shown;
      else if (t.isIdentifier(n) && n.name.startsWith('$') && FORM_WORDS.has(n.name)) refuseLatest(n, w);
    },
  });
}

const FORM_WORDS = new Set([WRITE, LATEST, MARKUP]);
export const id = (name: string): t.Identifier => t.identifier(name);

function refuseLatest(n: t.Node, w: Writing): void {
  w.file.refuse('react-latest-out-of-place', 'The code asks for the newest value of a state where React only has the one of the render.', atOf(n, w.file.unit.file));
}

/**
 * `next => $write(open, next)` as the reader writes a setter that is handed on: the cell it sets, or null. What a React file
 * calls the parameter otherwise is a function its author wrote out.
 */
function asSetter(n: t.Node, w: Writing): string | null {
  if (!t.isArrowFunctionExpression(n) || n.async || n.params.length !== 1) return null;
  const [param] = n.params;
  const write = asWrite(n.body);
  return write && t.isIdentifier(param) && !param.typeAnnotation && (w.file.unit.source !== 'react' || /^next\d*$/.test(param.name)) && t.isIdentifier(write.value, { name: param.name }) ? write.cell : null;
}

export function setterCall(cell: string, value: t.Expression, w: Writing): t.Expression {
  return t.callExpression(id(w.setter(cell)), [settable(cell, value, w)]);
}

/** What the setter is given. React calls a function it gets, so a value that is one is given by a function that returns it. */
function settable(cell: string, value: t.Expression, w: Writing): t.Expression {
  const either = valueOrUpdater(cell, value);
  if (either) return toReact(either, w);
  if (readsLatest(value, cell)) {
    const updater = calledWithLatest(cell, value, w);
    if (updater) return toReact(updater, w);
    const name = w.inner('prev', value);
    const body = walkCode(copy(value), {
      enter(n, place) {
        // a write of the same cell further in has a latest value of its own
        if (asWrite(n)?.cell === cell) return false;
        if (asLatest(n) === cell) {
          place.replace(id(name));
          if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
        }
        return undefined;
      },
    });
    return t.arrowFunctionExpression([id(name)], toReact(body, w));
  }
  const written = toReact(value, w);
  // where the source is not React, a state that can be a function is given it as any other value
  const mayBe = w.file.unit.source !== 'react' && !w.kinds.of(value) && w.kinds.of(id(cell))?.has('function');
  return mayBe || isFunctionValue(value, w) ? t.arrowFunctionExpression([], written) : written;
}

/** `typeof x === 'function' ? x($latest(cell)) : x` is what React does with any `x` it is given: x. */
const valueOrUpdater = (cell: string, value: t.Expression): t.Expression | null => valueOrCalled(value, [latestOf(cell)]);

/** x, when the value is `typeof x === 'function' ? x(…) : x`. */
export function valueOrCalled(value: t.Expression, given: t.Expression[]): t.Expression | null {
  if (!t.isConditionalExpression(value) || !t.isBinaryExpression(value.test, { operator: '===' })) return null;
  const { left, right } = value.test;
  if (!t.isUnaryExpression(left, { operator: 'typeof' }) || !t.isStringLiteral(right, { value: 'function' })) return null;
  const x = value.alternate;
  return sameCode(left.argument, x) && sameCode(value.consequent, t.callExpression(copy(x), given)) ? x : null;
}

/** `(tags => { … })($latest(tags))`: the function, which React calls with that value itself. */
function calledWithLatest(cell: string, value: t.Expression, w: Writing): t.Expression | null {
  if (!t.isCallExpression(value) || value.arguments.length !== 1 || asLatest(value.arguments[0]) !== cell) return null;
  const callee = unwrap(value.callee as t.Expression);
  if (t.isArrowFunctionExpression(callee) || t.isFunctionExpression(callee)) return callee;
  return t.isIdentifier(callee) && w.names.get(callee.name) === 'function' ? callee : null;
}

export function readsLatest(value: t.Node, cell: string): boolean {
  let found = false;
  walkCode(value, {
    enter(n) {
      if (asWrite(n)?.cell === cell) return false;
      if (asLatest(n) === cell) found = true;
      return undefined;
    },
  });
  return found;
}

function isFunctionValue(value: t.Expression, w: Writing): boolean {
  const v = unwrap(value);
  return t.isIdentifier(v) && w.names.get(v.name) === 'function' ? true : (w.kinds.of(v)?.has('function') ?? false);
}
