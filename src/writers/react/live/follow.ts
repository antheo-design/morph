import * as t from '@babel/types';
import { negated } from '../../../form/conditions.js';
import { ASKS, callsLater, CHANGES, isHarmless, RUNS_NOW } from '../../../form/known-calls.js';
import { asMarkup, asWrite } from '../../../form/names.js';
import { copy, freeNames } from '../../../form/rename.js';
import { sameCode } from '../../../form/same.js';
import { childrenOf, isTypeOnly, unwrap } from '../../../form/scope.js';
import type { Facts } from './facts.js';
import { methodOf } from './held.js';
import { isPure } from './pure.js';

/** One thing a value or an effect follows. */
export interface Followed {
  name: string;
  /** members read from it: `user.name` is `['name']`, and just `user` is `[]` */
  path: readonly string[];
  /** what has to hold for it to be read at all */
  when: readonly t.Expression[];
  /** it may not be read although `when` holds: a loop or a callback may have nothing to go through */
  maybe: boolean;
  /** it is read under a condition that only the code itself can know (a local, a `switch`) */
  hidden: boolean;
  /**
   * It counts for a value, which is only worked out once more, and not for an effect: the source does not run one again for it,
   * or nothing here says that it does. `event`: a prop that is called to tell something. `hook`: a function a hook gave back,
   * where the source follows what the function reads and not the function. `callback`: read by a function that was given to
   * code nobody can see, which may call it at once or later.
   */
  only?: 'event' | 'hook' | 'callback';
  /** the call `only` is about */
  by?: t.Node;
}

type At = Pick<Followed, 'when' | 'maybe' | 'hidden' | 'only' | 'by'>;

/**
 * What code reads the way Vue, Svelte and Angular follow it: everything it reads before it is first asked to wait, through
 * the functions it calls, and nothing in code that runs later. React has to be told, in a list.
 */
export function followed(code: t.Node, facts: Facts): Followed[] {
  const found: Followed[] = [];
  const active = new Set<t.Node>();
  const add = (f: Followed): void => {
    if (!found.some((x) => x.name === f.name && x.only === f.only && x.maybe === f.maybe && x.hidden === f.hidden && x.path.join('.') === f.path.join('.') && x.when.length === f.when.length && x.when.every((w, i) => sameCode(w, f.when[i])))) found.push(f);
  };
  /** nothing is followed any more once it has waited */
  let waited = false;

  const under = (at: At, test: t.Expression): At => {
    const outside = [...freeNames(test)].every((n) => facts.kind(n) !== undefined || !isLocal(n));
    return outside && isPure(test, () => false) ? { ...at, when: [...at.when, test] } : { ...at, hidden: true };
  };
  let locals: ReadonlySet<string>[] = [];
  /** functions the code makes for itself, by name */
  const made = new Map<string, t.Function>();
  const isLocal = (n: string): boolean => locals.some((l) => l.has(n));
  const functionOf = (n: string): t.Function | undefined => made.get(n) ?? facts.functions.get(n)?.node;

  const statements = (list: readonly t.Statement[], at: At, bare: boolean): void => {
    let here = at;
    // until something has been done, leaving early leaves nothing behind: the condition is no part of what is followed
    let nothingDone = bare;
    // a function can be called above the place it is written at
    for (const s of list) if (t.isFunctionDeclaration(s) && s.id) made.set(s.id.name, s);
    for (const s of list) {
      if (t.isIfStatement(s)) {
        visit(s.test, here);
        const guards = nothingDone && !s.alternate && (s === list[list.length - 1] || leaves(s.consequent));
        branch(s.consequent, guards ? optional(here) : under(here, s.test), guards);
        if (s.alternate) branch(s.alternate, under(here, negated(s.test)), false);
        if (leaves(s.consequent)) here = guards ? optional(here) : under(here, negated(s.test));
        if (!guards) nothingDone = false;
        continue;
      }
      visit(s, here);
      nothingDone &&= t.isVariableDeclaration(s) && s.declarations.every((d) => !d.init || isPure(d.init, () => false));
    }
  };
  /** Read only when a guard lets it: following it always changes nothing, but the value may not be there yet. */
  const optional = (at: At): At => ({ ...at, when: [...at.when, GUARD] });

  const branch = (s: t.Statement, at: At, bare: boolean): void => {
    if (t.isBlockStatement(s)) statements(s.body, at, bare);
    else visit(s, at);
  };

  const run = (fn: t.Function, at: At): void => {
    if (active.has(fn)) return;
    active.add(fn);
    const own = new Set<string>();
    fn.params.forEach((p) => t.traverseFast(p, (n) => void (t.isIdentifier(n) && own.add(n.name))));
    t.traverseFast(fn.body, (n) => void (t.isVariableDeclarator(n) && t.traverseFast(n.id, (x) => void (t.isIdentifier(x) && own.add(x.name)))));
    locals = [...locals, own];
    const before = waited;
    if (t.isBlockStatement(fn.body)) statements(fn.body.body, at, false);
    else visit(fn.body, at);
    // the caller goes on at once when a function it called waits
    if (fn.async) waited = before;
    locals = locals.slice(0, -1);
    active.delete(fn);
  };

  const visit = (node: t.Node | null | undefined, at: At): void => {
    if (!node || waited || isTypeOnly(node)) return;
    const e = unwrap(node);
    if (asMarkup(e)) return;
    const write = asWrite(e);
    if (write) return visit(write.value, at);
    switch (e.type) {
      case 'Identifier':
        return read(e, [], at);
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return member(e, at);
      case 'BlockStatement':
        return statements(e.body, at, false);
      case 'IfStatement':
      case 'ConditionalExpression':
        visit(e.test, at);
        visit(e.consequent, under(at, e.test));
        return visit(e.alternate, under(at, negated(e.test)));
      case 'LogicalExpression':
        visit(e.left, at);
        return visit(e.right, under(at, e.operator === '&&' ? e.left : e.operator === '||' ? negated(e.left) : t.binaryExpression('==', e.left, t.nullLiteral())));
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
      case 'FunctionDeclaration':
      case 'ClassExpression':
      case 'ClassDeclaration':
        return undefined;
      case 'AwaitExpression':
        visit(e.argument, at);
        waited = true;
        return undefined;
      case 'CallExpression':
      case 'OptionalCallExpression':
      case 'NewExpression':
        return call(e, at);
      case 'ForStatement':
      case 'ForOfStatement':
      case 'ForInStatement':
      case 'WhileStatement':
        return childrenOf(e).forEach((c) => visit(c, { ...at, maybe: true }));
      case 'SwitchStatement':
      case 'TryStatement':
        return childrenOf(e).forEach((c) => visit(c, { ...at, hidden: true }));
      case 'ObjectProperty':
        if (e.computed) visit(e.key, at);
        return visit(e.value, at);
      case 'AssignmentExpression':
        if (t.isMemberExpression(e.left)) visit(e.left.object, at);
        return visit(e.right, at);
      case 'VariableDeclarator': {
        const value = e.init && unwrap(e.init);
        if (t.isIdentifier(e.id) && t.isFunction(value)) made.set(e.id.name, value);
        return visit(e.init, at);
      }
      default:
        return childrenOf(e).forEach((c) => visit(c, at));
    }
  };

  const member = (e: t.MemberExpression | t.OptionalMemberExpression, at: At): void => {
    const path: string[] = [];
    let n: t.Node = e;
    while ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property)) {
      path.unshift(n.property.name);
      n = unwrap(n.object);
    }
    if (t.isIdentifier(n)) return read(n, path, at);
    if (n !== e) return visit(n, at);
    visit(e.object, at);
    return e.computed ? visit(e.property, at) : undefined;
  };

  const read = (n: t.Identifier, path: readonly string[], at: At): void => {
    if (facts.changes(n.name)) add({ name: n.name, path: facts.follows(n.name, path), ...at });
  };
  /** A function of a parent or a hook, called by its name. */
  const asked = (n: t.Identifier, at: At): void => {
    const kind = facts.kind(n.name);
    if (kind === 'hook') read(n, [], { ...at, only: 'hook', by: n });
    else read(n, [], kind === 'prop' && /^on[A-Z]/.test(n.name) ? { ...at, only: 'event' } : at);
  };

  const call = (e: t.CallExpression | t.OptionalCallExpression | t.NewExpression, at: At): void => {
    const callee = unwrap(e.callee);
    const inner = t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? callee : null;
    const method = methodOf(callee);
    if (t.isIdentifier(callee)) {
      const own = functionOf(callee.name);
      if (own) {
        e.arguments.forEach((a) => visit(a, at));
        return run(own, at);
      }
      if (!callee.name.startsWith('$')) asked(callee, at);
    } else if (t.isFunction(callee)) {
      e.arguments.forEach((a) => visit(a, at));
      return run(callee, at);
    } else if (inner && t.isIdentifier(unwrap(inner.object)) && facts.kind((unwrap(inner.object) as t.Identifier).name) === 'hook' && method !== null && !ASKS.has(method) && !CHANGES.has(method)) {
      // `menu.open()`: the object a hook gives back is made anew by every render, and what counts is what the function reads
      read(unwrap(inner.object) as t.Identifier, [method], { ...at, only: 'hook', by: callee });
    } else if (inner) visit(inner.object, at);
    else visit(callee, at);
    const now = (method !== null && RUNS_NOW.has(method)) || (t.isNewExpression(e) && t.isIdentifier(callee, { name: 'Promise' }));
    for (const a of e.arguments) {
      const given = unwrap(a);
      const fn = t.isIdentifier(given) ? functionOf(given.name) : t.isArrowFunctionExpression(given) || t.isFunctionExpression(given) ? given : undefined;
      if (now && fn) run(fn, { ...at, maybe: true });
      else if (fn && !callsLater(e) && !isHarmless(callee)) run(fn, { ...at, maybe: true, only: 'callback', by: callee });
      else visit(a, at);
    }
    return undefined;
  };

  if (t.isBlockStatement(code)) {
    const own = new Set<string>();
    t.traverseFast(code, (n) => void (t.isVariableDeclarator(n) && t.traverseFast(n.id, (x) => void (t.isIdentifier(x) && own.add(x.name)))));
    locals = [own];
    statements(code.body, ALWAYS, true);
  } else visit(code, ALWAYS);
  return found;
}

const ALWAYS: At = { when: [], maybe: false, hidden: false };

/** Stands for the condition of a guard, which is not written down: see `statements`. */
const GUARD = t.booleanLiteral(true);

/** Whether a statement always leaves the function. */
function leaves(s: t.Statement): boolean {
  if (t.isBlockStatement(s)) return s.body.some(leaves);
  return t.isReturnStatement(s) || t.isThrowStatement(s) || (t.isIfStatement(s) && s.alternate !== null && s.alternate !== undefined && leaves(s.consequent) && leaves(s.alternate));
}

export interface List {
  deps: t.Expression[];
  /** names an effect with this list also runs for when it did not read them */
  more: string[];
}

/**
 * What is followed as a list for React. `exact`: for an effect, which must not run when what it did not read has changed, so
 * a value that is read only under a condition is followed only under it. A value worked out once more is the same value.
 */
export function listOf(all: readonly Followed[], exact: boolean): List {
  const deps: t.Expression[] = [];
  const more = new Set<string>();
  const whole = new Set(all.filter((f) => !f.path.length).map((f) => f.name));
  const groups = new Map<string, Followed[]>();
  for (const f of all) {
    const key = whole.has(f.name) ? f.name : [f.name, ...f.path].join('.');
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const [key, reads] of groups) {
    const path = key.split('.').slice(1);
    // `user.address` follows `user.address.city` too
    if ([...groups.keys()].some((k) => key.startsWith(`${k}.`))) continue;
    const always = reads.some((f) => !f.when.length && !f.maybe && !f.hidden);
    const value = path.reduce<t.Expression>(
      (object, name) => (always || path.length === 0 ? t.memberExpression(object, t.identifier(name)) : t.optionalMemberExpression(object, t.identifier(name), false, true)),
      t.identifier(reads[0]!.name),
    );
    const conditions = reads.map((f) => f.when.filter((w) => w !== GUARD));
    if (!exact || always || conditions.some((c, i) => !c.length && !reads[i]!.hidden)) {
      deps.push(value);
      continue;
    }
    const [first] = conditions;
    if (!reads.some((f) => f.hidden) && conditions.every((c) => c.length === first!.length && c.every((x, i) => sameCode(x, first![i])))) {
      const test = first!.map((c) => copy(c)).reduce((a, b) => t.logicalExpression('&&', a, b));
      deps.push(t.conditionalExpression(test, value, t.identifier('undefined')));
      continue;
    }
    deps.push(value);
    more.add(reads[0]!.name);
  }
  return { deps, more: [...more] };
}
