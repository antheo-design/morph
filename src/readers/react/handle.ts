import * as t from '@babel/types';
import { renameInner } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormStep } from '../../form/types.js';
import { asExpression, constant } from './body-view.js';
import { neutral } from './code.js';
import type { AnyFunction, Reading } from './reading.js';

/** The name a parent's ref has in every component, also one that calls it something else (props.ts). */
export const REF = 'ref';

type Deps = t.Expression[] | 'mount' | 'every';

/**
 * `useImperativeHandle(ref, () => ({ … }), deps)`. For the ref a parent gives the component it is an `expose` step, or the
 * element itself when the handle is `inner.current`. Functions the handle is made with become steps beside it, under the same
 * list. Everything else is what React does for any ref: a layout effect that hands the handle over and takes it back.
 */
export function readHandle(ref: t.Expression, make: t.Expression, deps: Deps, at: FormStep['at'], r: Reading): void {
  if (!t.isIdentifier(unwrap(ref), { name: REF }) || r.names.get(REF) === 'prop' || !exposes(make, deps, at, r)) return handOver(ref, make, deps, at, r);
  r.took(unwrap(ref));
}

function exposes(make: t.Expression, deps: Deps, at: FormStep['at'], r: Reading): boolean {
  const fn = unwrap(make);
  if (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) return false;
  const { body } = fn;
  const before = t.isBlockStatement(body) ? body.body.slice(0, -1) : [];
  const last = t.isBlockStatement(body) ? body.body[body.body.length - 1] : null;
  const value = t.isBlockStatement(body) ? (t.isReturnStatement(last) ? last.argument : null) : body;
  const given = value && unwrap(value);
  const functions = before.map(functionOf);
  if (!given || functions.includes(null)) return false;

  if (before.length === 0 && t.isMemberExpression(given) && t.isIdentifier(given.object) && t.isIdentifier(given.property, { name: 'current' }) && r.names.get(given.object.name) === 'element') {
    r.forwards = given.object.name;
    r.took(given, given.object, given.property);
  } else if (t.isObjectExpression(given)) {
    // two effects may each have a function of this name, so in the component it gets one of its own
    const names = functions.map((f) => {
      const name = r.fresh(f!.id.name);
      renameInner(fn as t.Node, f!.id.name, name);
      return name;
    });
    functions.forEach((f, i) => {
      r.took(before[i], f!.id, f!.declarator);
      r.declare(names[i]!, 'function');
      r.steps.push({ kind: 'function', name: names[i]!, node: neutral(asExpression(f!.fn), r), ...(deps === 'every' ? {} : { deps }), at: r.at(before[i]!) });
    });
    r.forwards = 'expose';
    r.steps.push({ kind: 'expose', members: neutral(given, r), ...(deps === 'every' ? {} : { deps }), at });
  } else return false;
  r.took(fn, body, last);
  return true;
}

/** A statement that does nothing but name one function. */
function functionOf(s: t.Statement): { id: t.Identifier; fn: AnyFunction; declarator: t.Node | null } | null {
  if (t.isFunctionDeclaration(s) && s.id) return { id: s.id, fn: s, declarator: null };
  const [d, more] = t.isVariableDeclaration(s) && s.kind === 'const' ? s.declarations : [];
  const fn = d?.init && !more ? unwrap(d.init) : null;
  return d && t.isIdentifier(d.id) && (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) ? { id: d.id, fn, declarator: d } : null;
}

/**
 *     const handle = make();
 *     const to = ref;
 *     if (typeof to === 'function') { const undo = to(handle); return () => { if (typeof undo === 'function') undo(); else to(null); }; }
 *     if (to) { to.current = handle; return () => { to.current = null; }; }
 *
 * React follows the ref beside the list it is given, and so does this.
 */
function handOver(ref: t.Expression, make: t.Expression, deps: Deps, at: FormStep['at'], r: Reading): void {
  const [handle, to, undo] = ['handle', 'to', 'undo'].map((n) => r.fresh(n)) as [string, string, string];
  const id = (name: string): t.Identifier => t.identifier(name);
  const isFunction = (name: string): t.Expression => t.binaryExpression('===', t.unaryExpression('typeof', id(name)), t.stringLiteral('function'));
  const call = (name: string, ...args: t.Expression[]): t.Statement => t.expressionStatement(t.callExpression(id(name), args));
  const fill = (value: t.Expression): t.Statement => t.expressionStatement(t.assignmentExpression('=', t.memberExpression(id(to), id('current')), value));
  const cleanup = (...does: t.Statement[]): t.Statement => t.returnStatement(t.arrowFunctionExpression([], t.blockStatement(does)));
  if (t.isIdentifier(unwrap(ref), { name: REF }) && !r.names.has(REF)) r.declare(REF, 'prop');
  const target = neutral(ref, r);
  const body = t.blockStatement([
    constant(id(handle), t.callExpression(neutral(make, r), []), make),
    constant(id(to), target, ref),
    t.ifStatement(
      isFunction(to),
      t.blockStatement([constant(id(undo), t.callExpression(id(to), [id(handle)]), ref), cleanup(t.ifStatement(isFunction(undo), call(undo), call(to, t.nullLiteral())))]),
    ),
    t.ifStatement(id(to), t.blockStatement([fill(id(handle)), cleanup(fill(t.nullLiteral()))])),
  ]);
  const follows = deps === 'every' ? 'every' : [...(deps === 'mount' ? [] : deps), t.cloneNode(target)];
  r.steps.push({ kind: 'effect', when: 'before-paint', deps: follows, body, at });
}
