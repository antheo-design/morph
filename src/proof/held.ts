import * as t from '@babel/types';
import { changedIn } from './changed.js';
import { Flow } from './flow.js';
import { bare } from './forms.js';
import { isPlainValue, type Names, namesOf } from './given.js';
import { isPackage } from './libraries.js';
import { rootOf } from './local-values.js';
import type { Scope } from './scope.js';
import { ALWAYS_THERE, WINDOW_NAMES } from './standard.js';

/**
 * Whether an object that code changes in place may be part of what a component shows: something in its state, something
 * a parent, a context or a hook of the project gave, or an object inside one of them. React does not hear of such a
 * change, a framework that follows its objects shows it at once, so code that makes one is not the same on both sides
 * however equal it looks. An object the code made itself, with nothing of the component in it, is free to change.
 *
 * The answer comes from what names are ever given, wherever that happens and whatever the order: "no" is only said when
 * no value a name may have is one of the component's. Names that are used twice count together.
 */
export function mayBeHeld(object: t.Node, scope: Scope, taken: Taken): boolean {
  const asked = new Held(scope, namesOf(scope));
  if (asked.mayBe(object, false)) return true;
  for (const name of asked.trusted) taken.leavesAlone.add(name);
  return false;
}

/** What a "no" rests on when code that is not at hand has a part in it; the report says so. */
export interface Taken {
  /** functions from outside that change nothing in a list or object they are given */
  readonly leavesAlone: Set<string>;
  /** methods of what a hook or context gave that are functions of their own, not the ones of a list, set or map (`cart.add`) */
  readonly ownMethods: Set<string>;
  /** state a hook shows in what it gives back, which React and the output show differently while the hook calls other code (looks.ts) */
  readonly notLookedAt: Set<string>;
}

/**
 * Whether a method that changes what it is called on (`push`, `set`) may change something the component holds.
 * `cart.add(x)` may as well be a function of an object a hook gave. When the hook's own file is at hand it says which;
 * when it is not, or the object came from a context, it is taken to be a function.
 */
export function mayChangeHeld(callee: t.MemberExpression | t.OptionalMemberExpression, scope: Scope, taken: Taken): boolean {
  const object = bare(callee.object);
  if (!mayBeHeld(object, scope, taken)) return false;
  if (!t.isIdentifier(object) || !t.isIdentifier(callee.property) || namesOf(scope).of(object) !== object.name) return true;
  const { kind } = scope.lookup(object.name);
  const step = scope.steps.find((s) => s.kind === 'hook' && s.names.includes(object.name));
  if (kind !== 'context' && !(step?.kind === 'hook' && (step.pattern === null || t.isIdentifier(step.pattern)))) return true;
  const from = step?.kind === 'hook' ? bare(step.call.callee) : null;
  const hook = t.isIdentifier(from) ? scope.file.hooks.get(from.name) : undefined;
  const { name } = callee.property;
  if (hook) return !(hook.returns && t.isObjectExpression(bare(hook.returns)) && (bare(hook.returns) as t.ObjectExpression).properties.some((p) => !t.isSpreadElement(p) && t.isIdentifier(p.key, { name }) && !p.computed));
  taken.ownMethods.add(`${object.name}.${name}`);
  return false;
}

/** Looks for objects the component holds. */
class Held extends Flow {
  constructor(
    scope: Scope,
    names: Names,
    asked: Set<string> = new Set(),
    /** functions from outside whose good behaviour the answer rests on */
    readonly trusted: Set<string> = new Set(),
  ) {
    super(scope, names, asked);
  }

  protected nobodyKnows(): boolean {
    return true;
  }
  protected elsewhere(scope: Scope, names: Names, asked: Set<string>): Flow {
    return new Held(scope, names, asked, this.trusted);
  }
  protected mayHavePut(by: string): boolean {
    this.trusted.add(by);
    return false;
  }

  protected isOne(name: string, inside: boolean, isGiven: boolean): boolean {
    if (changedIn(this.scope).givenToState.has(name)) return true;
    const named = this.scope.lookup(name);
    switch (named.kind) {
      case 'cell':
      case 'prop':
      case 'rest':
      case 'derived':
      case 'taken':
        return !this.isPlain(name);
      case 'context':
      case 'hook':
        return this.isOfProject(name);
      case 'module':
        // what a file keeps for all its components can have been given anything by code that is not looked at here
        return inside ? !(named.node && t.isFunction(bare(named.node))) : named.node === null;
      case 'import':
        return !isPackage(moduleOf(named.name));
      case 'global':
        return !isGiven && name !== 'undefined' && !WINDOW_NAMES.has(name) && !ALWAYS_THERE.has(name) && name !== 'NaN' && name !== 'Infinity';
      default:
        return false;
    }
  }

  /** Whether a prop or state is a number, text or yes and no by its type: nothing inside it can change. */
  private isPlain(name: string): boolean {
    const step = this.scope.steps.find((s) => (s.kind === 'cell' || s.kind === 'derived') && s.name === name);
    const named = this.scope.lookup(name);
    const type = step?.kind === 'cell' || step?.kind === 'derived' ? step.type : named.kind === 'prop' ? (named.prop?.type ?? null) : null;
    if (type) return isPlainType(type);
    const value = step?.kind === 'cell' ? step.init : step?.kind === 'derived' ? step.value : null;
    return value !== null && isPlainValue(bare(value));
  }

  /** A hook or context of a package follows its own objects by its own means, the same on both sides; one of the project keeps state as a component does. */
  private isOfProject(name: string): boolean {
    const step = this.scope.steps.find((s) => (s.kind === 'hook' && s.names.includes(name)) || (s.kind === 'context' && s.name === name));
    const start = step?.kind === 'hook' ? rootOf(step.call.callee) : null;
    const giver = step?.kind === 'context' ? step.context : t.isIdentifier(start) ? start.name : null;
    const from = giver === null ? null : this.scope.lookup(giver);
    return !(from?.kind === 'import' && isPackage(moduleOf(from.name)));
  }
}

/** The module of an import, which goes by `module#name`. */
const moduleOf = (name: string): string => name.slice(0, name.lastIndexOf('#'));

function isPlainType(type: t.TSType): boolean {
  if (t.isTSParenthesizedType(type)) return isPlainType(type.typeAnnotation);
  if (t.isTSUnionType(type)) return type.types.every(isPlainType);
  return t.isTSNumberKeyword(type) || t.isTSStringKeyword(type) || t.isTSBooleanKeyword(type) || t.isTSBigIntKeyword(type) || t.isTSLiteralType(type) || t.isTSTemplateLiteralType(type) || t.isTSUndefinedKeyword(type) || t.isTSNullKeyword(type);
}
