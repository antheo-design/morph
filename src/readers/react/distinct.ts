import * as t from '@babel/types';
import { allNames, freshName, rewriteNames } from '../../form/rename.js';
import { declaredIn, declaringScope, hoistedIn, namesOf, type Scope } from '../../form/scope.js';
import type { AnyFunction } from './reading.js';

/** The names a function declares for its whole body: parameters, and constants and functions of its first level. */
export function ownNames(fn: AnyFunction): string[] {
  const body = t.isBlockStatement(fn.body) ? [...declaredIn(fn.body.body), ...hoistedIn(fn.body)] : [];
  return [...new Set([...fn.params.flatMap((p) => namesOf(p)), ...body])];
}

/**
 * Makes every name of a component mean one thing in all of it: a name declared inside (a callback's parameter, a constant
 * in a block) that is also one of the component's own, or one of `reserved`, gets a new one. Everything the reader does
 * after this can go by names alone.
 */
export function separateLocals(fn: AnyFunction, reserved: Iterable<string>): void {
  const own = new Set([...ownNames(fn), ...reserved]);
  const top = new Set<Scope>();
  const taken = allNames(fn as t.Node);
  for (const n of own) taken.add(n);
  const given = new Map<Scope, Map<string, string>>();
  rewriteNames(
    fn as t.Node,
    (name, scope) => {
      if (!own.has(name)) return null;
      const at = declaringScope(scope, name);
      if (!at || top.has(at)) return null;
      const names = given.get(at) ?? new Map<string, string>();
      given.set(at, names);
      if (!names.has(name)) {
        const fresh = freshName(name, taken);
        taken.add(fresh);
        names.set(name, fresh);
      }
      return names.get(name)!;
    },
    (_node, place) => {
      // the scopes of the function itself: its parameters', its body's, and the one the body's own statements stand in
      if (place.parent === fn || (place.parent !== null && place.parent === fn.body && t.isBlockStatement(fn.body))) top.add(place.scope);
    },
  );
}
