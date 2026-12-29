import * as t from '@babel/types';
import { Flow } from './flow.js';
import { bare, childrenOf, codeOf, eachViewCode, isWriteCall, walk, writtenBy } from './forms.js';
import { isCall, isRefValue, methodOf, type Names, namesOf } from './given.js';
import { isPageObject, pageParameters } from './receivers.js';
import type { Scope } from './scope.js';
import { CALLBACK_METHODS, CHANGING_METHODS } from './standard.js';
import { isFresh } from './value.js';

/** Functions of the language that change the object they are given first. */
export const CHANGES_FIRST = new Set('Object.assign Object.defineProperty Object.defineProperties Object.setPrototypeOf Object.freeze Object.seal Object.preventExtensions Reflect.set Reflect.defineProperty Reflect.deleteProperty Reflect.setPrototypeOf'.split(' '));

/** The objects a node itself changes in place: by writing or deleting a member, or by a method such as `push`. */
export function objectsChangedBy(n: t.Node, scope: Scope): t.Node[] {
  const out = writtenBy(n).flatMap((at) => ((t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) && !isRefValue(at, scope) ? [bare(at.object)] : []));
  if (!t.isCallExpression(n) && !t.isOptionalCallExpression(n)) return out;
  const method = methodOf(bare(n.callee));
  if (method && CHANGING_METHODS.has(method.property.name)) out.push(bare(method.object));
  if (method && t.isIdentifier(method.object) && CHANGES_FIRST.has(`${method.object.name}.${method.property.name}`) && n.arguments[0]) out.push(bare(n.arguments[0]));
  return out;
}

/** Where a piece of code stands: the function it runs in, and the loops around it there. */
interface Place {
  in: t.Node | null;
  loops: readonly t.Node[];
}

/** Visits code with its place. A function that is called at once, again and again (`forEach`), counts as a loop of the one around it. */
function eachWithPlace(root: t.Node, visit: (node: t.Node, place: Place) => void): void {
  const go = (node: t.Node, parent: t.Node | null, place: Place): void => {
    if (t.isTSType(node) || t.isTSTypeAnnotation(node)) return;
    visit(node, place);
    let inner = place;
    if (t.isFunction(node)) {
      const method = isCall(parent) ? methodOf(bare(parent.callee)) : null;
      const atOnce = isCall(parent) && (bare(parent.callee) === node || (method !== null && CALLBACK_METHODS.has(method.property.name)));
      inner = atOnce ? { ...place, loops: [...place.loops, node] } : { in: node, loops: [] };
    } else if (t.isLoop(node)) inner = { ...place, loops: [...place.loops, node] };
    for (const c of childrenOf(node)) go(c, node, inner);
  };
  go(root, null, { in: null, loops: [] });
}

/** Collects the names a value may come from. */
class Sources extends Flow {
  readonly found = new Set<string>();
  /** the value may come from where nothing can be told, so it may be anything */
  anything = false;

  protected isOne(name: string): boolean {
    this.found.add(name);
    return false;
  }
  protected nobodyKnows(): boolean {
    this.anything = true;
    return false;
  }
  protected elsewhere(scope: Scope, names: Names, asked: Set<string>): Flow {
    return new Sources(scope, names, asked);
  }
  protected mayHavePut(): boolean {
    return false;
  }
}

function sourcesOf(value: t.Node, inside: boolean, scope: Scope): Sources {
  const out = new Sources(scope, namesOf(scope));
  out.mayBe(value, inside);
  return out;
}

/** What the changes in the code of a component mean for the names in it. */
export interface Changed {
  /**
   * Names whose object may be changed through another name, from another function, or as a part of something. What is read
   * from such an object cannot be told from what it was made with, so the runner keeps it as one object with a name of
   * its own (`make` in state.ts). All the others are only changed by the name itself, which then holds the changed value.
   */
  isShared(name: t.Identifier): boolean;
  /** Whether a local or ref that stands in `argument` is looked at again after the call it is given to. */
  isUsedAfter(argument: t.Node, call: t.Node): boolean;
  /** names whose object is given to the state and may be changed after that, in the state's own hands */
  givenToState: ReadonlySet<string>;
}

const cache = new WeakMap<Scope, Changed>();

export function changedIn(scope: Scope): Changed {
  const known = cache.get(scope);
  if (known) return known;
  const out = workOut(scope);
  cache.set(scope, out);
  return out;
}

function workOut(scope: Scope): Changed {
  /** the functions a local is declared in, null for a parameter, which others give its value */
  const homes = new Map<string, Set<t.Node | null | 'given'>>();
  const changes: { object: t.Node; at: Place }[] = [];
  const writes: { value: t.Node; at: Place }[] = [];
  const uses = new Map<string, { node: t.Node; at: Place }[]>();
  const calls = new Map<t.Node, Place>();
  const code: t.Node[] = scope.steps.length || 'view' in scope.of ? scope.steps.flatMap(codeOf) : [...scope.file.unit.module];
  if ('returns' in scope.of && scope.of.returns) code.push(scope.of.returns);
  if ('view' in scope.of) eachViewCode([scope.of.view], (c) => void code.push(c));
  const { given, values, itself, of } = namesOf(scope);
  const home = (pattern: t.Node, where: t.Node | null | 'given'): void => {
    for (const n of Object.values(t.getBindingIdentifiers(pattern))) homes.set(of(n), new Set([...(homes.get(of(n)) ?? []), where]));
  };
  for (const root of code) {
    eachWithPlace(root, (n, place) => {
      const at = { ...place, in: place.in ?? root };
      if (t.isIdentifier(n)) uses.set(of(n), [...(uses.get(of(n)) ?? []), { node: n, at }]);
      if (isCall(n)) calls.set(n, at);
      if (t.isVariableDeclarator(n)) home(n.id, at.in);
      if (t.isFunction(n)) for (const p of n.params) home(p, 'given');
      for (const object of objectsChangedBy(n, scope)) changes.push({ object, at });
      if (isWriteCall(n) && n.arguments[1]) writes.push({ value: n.arguments[1], at });
    });
  }
  /** changed by the one name that has it, in the function that made it */
  const isOwn = ({ object, at }: (typeof changes)[number]): boolean => {
    if (!t.isIdentifier(object)) return false;
    const [first, ...more] = homes.get(of(object)) ?? [];
    return !more.length && first === at.in && (given.get(of(object)) ?? []).every((g) => g.how === 'in' || (g.how === 'it' && isFresh(g.value)));
  };
  const typed = pageParameters(code);
  const shared = new Set<string>();
  const toState = new Set<string>();
  let everything = false;
  for (const c of changes) {
    if (isPageObject(c.object, scope, values, { itself, typed })) continue;
    const from = sourcesOf(c.object, false, scope);
    if (!isOwn(c)) {
      everything ||= from.anything;
      for (const n of from.found) shared.add(n);
    }
    for (const w of writes) {
      // changed before it is given away, once, and in the same function: the state gets the finished object
      const before = c.at.in === w.at.in && (c.object.start ?? 0) < (w.value.start ?? 0) && !c.at.loops.some((l) => w.at.loops.includes(l));
      if (before) continue;
      const kept = sourcesOf(w.value, true, scope);
      if ([...from.found].some((n) => kept.found.has(n))) for (const n of from.found) toState.add(n);
    }
  }
  const isUsedAfter = (argument: t.Node, call: t.Node): boolean => {
    const place = calls.get(call);
    if (!place) return true;
    const names = new Set<string>();
    walk(argument, (n) => void (t.isIdentifier(n) && (homes.has(of(n)) || ['box', 'element'].includes(scope.lookup(n.name).kind)) && names.add(of(n))));
    const inside = (n: t.Node): boolean => (n.start ?? 0) >= (call.start ?? 0) && (n.end ?? 0) <= (call.end ?? 0);
    return [...names].some((name) =>
      (uses.get(name) ?? []).some(({ node, at }) => !inside(node) && (at.in !== place.in || (node.start ?? 0) > (call.start ?? 0) || at.loops.some((l) => place.loops.includes(l)))),
    );
  };
  const byName = new Set([...shared].map((n) => n.split(' ')[0]!));
  // a name in code that was written anew for the comparison has no name of its own, so any of its name counts
  const isShared = (id: t.Identifier): boolean => everything || shared.has(of(id)) || (of(id) === id.name && byName.has(id.name));
  return { isUsedAfter, isShared, givenToState: toState };
}
