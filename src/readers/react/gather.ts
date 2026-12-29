import * as t from '@babel/types';
import { copy, renameInner } from '../../form/rename.js';
import { inScope, namesOf, unwrap } from '../../form/scope.js';
import { walkCode, type Place } from '../../form/walk.js';
import type { AnyFunction } from './reading.js';

/**
 * Code that builds a value in several statements, as one constant:
 *
 *     let label = 'Off';                 const label = (() => {
 *     if (on) label = 'On';        →       let label2 = 'Off'; if (on) label2 = 'On'; return label2;
 *                                        })();
 *
 * The form's steps each hold one value, so this is what makes such code readable at all. It is the same code at the same
 * moment, moved into a function that is called at once. Two variables that one `if` sets are two constants when neither
 * needs the other. A statement is left where it is when it also does something outside, when a function writes the variable
 * later, or when another constant reads it halfway.
 *
 * `fresh` gives the variable inside a name of its own, so the constant keeps the one the code knows. Left out when a caller
 * only wants to know what would come out: then nothing is renamed, and the statements given are as they were.
 */
export function gather(statements: readonly t.Statement[], fresh?: (name: string) => string): t.Statement[] {
  const declared = declaredHere(statements);
  const changes = statements.map((s) => (t.isVariableDeclaration(s) || t.isFunctionDeclaration(s) || hasReturn(s) ? null : changesOf(s, declared)));
  if (changes.every((c) => !c || (c.names.size === 0 && c.clean))) return [...statements];

  const groups = groupNames(statements, changes).filter((g) => g.every((n) => declared.get(n)!.alone));
  const replaced = new Map<number, t.Statement[]>();
  const gone = new Set<number>();
  const movedNames = new Set<string>();
  for (const names of groups) {
    const at = changes.flatMap((c, i) => (c && names.some((n) => c.names.has(n)) ? [i] : []));
    const from = Math.min(...names.map((n) => declared.get(n)!.index));
    const last = at[at.length - 1]!;
    if (at.some((i) => !changes[i]!.clean) || !settled(statements, names, from, last, at)) continue;
    const alone = names.length === 1 ? names[0]! : null;
    const body: t.Statement[] = [];
    for (let i = from; i <= last; i++) {
      const s = statements[i]!;
      if (t.isVariableDeclaration(s)) {
        const own = s.declarations.filter((d) => t.isIdentifier(d.id) && names.includes(d.id.name));
        // the name is copied, since the one outside keeps what it is called
        if (own.length) body.push({ ...s, declarations: own.map((d) => ({ ...d, id: copy(d.id) })) });
      } else if (at.includes(i)) {
        const part = alone && changes[i]!.names.size > 1 ? slice(copy(s), alone, changes[i]!.names) : s;
        if (part) body.push(part);
      }
    }
    names.forEach((n) => movedNames.add(n));
    at.forEach((i) => gone.add(i));
    replaced.set(last, [...(replaced.get(last) ?? []), calledAtOnce(names, body)]);
  }
  // a change stays when one of the names it changes could not be gathered; its reader says so
  for (const i of gone) if ([...changes[i]!.names].some((n) => !movedNames.has(n))) return [...statements];
  if (fresh) for (const made of [...replaced.values()].flat()) nameInside(made as t.VariableDeclaration, fresh);

  return statements.flatMap((s, i) => {
    if (replaced.has(i)) return replaced.get(i)!;
    if (gone.has(i)) return [];
    if (!t.isVariableDeclaration(s)) return [s];
    const kept = s.declarations.filter((d) => !t.isIdentifier(d.id) || !movedNames.has(d.id.name));
    return kept.length === s.declarations.length ? [s] : kept.length ? [{ ...s, declarations: kept }] : [];
  });
}

/** The names a function made by gather builds, or null for any other function. */
export function gatheredNames(fn: AnyFunction): string[] | null {
  const names = fn.extra?.gathered;
  return Array.isArray(names) ? (names as string[]) : null;
}

function calledAtOnce(names: string[], body: t.Statement[]): t.VariableDeclaration {
  const ids = names.map((n) => t.identifier(n));
  const pairs = (): t.ObjectProperty[] => names.map((n) => t.objectProperty(t.identifier(n), t.identifier(n), false, true));
  const result = ids.length === 1 ? ids[0]! : t.objectExpression(pairs());
  const fn = t.arrowFunctionExpression([], t.blockStatement([...body, t.returnStatement(result)]));
  fn.extra = { gathered: names };
  const first = body[0];
  const written = t.isVariableDeclaration(first) && ids.length === 1 ? first.declarations[0]?.id : null;
  const id = ids.length === 1 ? t.identifier(names[0]!) : t.objectPattern(pairs());
  if (t.isIdentifier(written) && t.isIdentifier(id)) id.typeAnnotation = written.typeAnnotation;
  return t.variableDeclaration('const', [t.variableDeclarator(id, t.callExpression(fn, []))]);
}

function nameInside(made: t.VariableDeclaration, fresh: (name: string) => string): void {
  const fn = (made.declarations[0]!.init as t.CallExpression).callee as t.ArrowFunctionExpression;
  const names = gatheredNames(fn)!.map((name) => {
    const to = fresh(name);
    renameInner(fn as t.Node, name, to);
    return to;
  });
  fn.extra = { gathered: names };
}

/** Whether a statement returns from the function it stands in. */
export function hasReturn(s: t.Node): boolean {
  let found = false;
  walkCode(s, {
    enter(n) {
      if (t.isFunction(n) || t.isClass(n)) return false;
      if (t.isReturnStatement(n)) found = true;
      return undefined;
    },
  });
  return found;
}

/** A constant or variable of a body, and what can be said of its value where it is declared. */
export interface Declared {
  at: t.Node;
  index: number;
  /** declared by name, not out of a pattern */
  alone: boolean;
  /** its value is an object made on the spot, so filling it is part of making it; of any other, it is a change outside */
  made: boolean;
}

export function declaredHere(statements: readonly t.Statement[]): Map<string, Declared> {
  const out = new Map<string, Declared>();
  statements.forEach((s, index) => {
    if (!t.isVariableDeclaration(s)) return;
    for (const d of s.declarations) for (const n of namesOf(d.id)) out.set(n, { at: d, index, alone: t.isIdentifier(d.id), made: !d.init || isMadeHere(d.init) });
  });
  return out;
}

const COPIES = new Set(['map', 'filter', 'slice', 'concat', 'from', 'split', 'fill', 'keys', 'values', 'entries', 'fromEntries', 'toSorted', 'toReversed', 'flatMap', 'flat']);

/** A literal, `new X()`, or a call that always gives a new list or object. */
export function isMadeHere(init: t.Expression): boolean {
  const e = unwrap(init);
  if (t.isObjectExpression(e) || t.isArrayExpression(e) || t.isNewExpression(e) || t.isLiteral(e) || t.isBinaryExpression(e)) return true;
  if (t.isConditionalExpression(e)) return isMadeHere(e.consequent) && isMadeHere(e.alternate);
  if (!t.isCallExpression(e)) return false;
  const callee = unwrap(e.callee as t.Expression);
  if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.property)) return false;
  return COPIES.has(callee.property.name) || (callee.property.name === 'assign' && t.isObjectExpression(e.arguments[0]));
}

interface Changes {
  names: Set<string>;
  /** it does nothing but change those names */
  clean: boolean;
}

const CHANGES_ITSELF = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set', 'add', 'delete', 'clear', 'append', 'setHours', 'setMinutes', 'setSeconds', 'setMilliseconds', 'setDate', 'setMonth', 'setFullYear', 'setTime']);

/** What a statement changes among the names declared beside it, when it is run. */
export function changesOf(s: t.Statement, declared: ReadonlyMap<string, Declared>): Changes {
  const names = new Set<string>();
  let clean = true;
  /** names the statement declares itself, with what they are read from: they may be a part of one of ours */
  const partOf = new Map<string, t.Node>();
  const change = (target: t.Node, place: Place, seen: ReadonlySet<string> = new Set()): void => {
    const root = rootOf(target);
    if (!t.isIdentifier(root)) return void (clean = false);
    const whole = root === unwrap(target);
    if (inScope(place.scope, root.name)) {
      const from = whole || seen.has(root.name) ? undefined : partOf.get(root.name);
      if (from) mentionedIn(from).forEach((n) => (inScope(place.scope, n) ? change(t.memberExpression(t.identifier(n), t.identifier('x')), place, new Set([...seen, root.name])) : declared.get(n)?.made && names.add(n)));
      return;
    }
    const ours = declared.get(root.name);
    if (ours && (whole || ours.made)) names.add(root.name);
    else clean = false;
  };
  walkCode(s, {
    enter(n, place) {
      if (t.isFunction(n)) {
        // one given to `forEach` and its like runs here and now
        const call = place.parent;
        const callee = t.isCallExpression(call) && place.key === 'arguments' ? unwrap(call.callee as t.Expression) : null;
        if (t.isMemberExpression(callee) && t.isIdentifier(callee.property) && RUNS_NOW.has(callee.property.name)) {
          n.params.forEach((p) => namesOf(p).forEach((x) => partOf.set(x, callee.object)));
          return undefined;
        }
        // what a function does when it runs later is not a change now, but a write in it cannot be moved
        walkCode(n, { name: (x, p) => void (p.role === 'write' && !inScope(p.scope, x.name) && !inScope(place.scope, x.name) && (clean = false)) });
        return false;
      }
      if (t.isVariableDeclarator(n) && n.init) namesOf(n.id).forEach((x) => partOf.set(x, n.init!));
      if (t.isForOfStatement(n) && t.isVariableDeclaration(n.left)) n.left.declarations.forEach((d) => namesOf(d.id).forEach((x) => partOf.set(x, n.right)));
      if (t.isAssignmentExpression(n)) targetsOf(n.left).forEach((x) => change(x, place));
      else if (t.isUpdateExpression(n)) change(n.argument, place);
      else if (t.isUnaryExpression(n, { operator: 'delete' })) change(n.argument, place);
      else if ((t.isForOfStatement(n) || t.isForInStatement(n)) && !t.isVariableDeclaration(n.left)) change(n.left, place);
      else if (t.isThrowStatement(n) || t.isAwaitExpression(n) || t.isYieldExpression(n)) clean = false;
      else if (t.isExpressionStatement(n)) {
        const e = unwrap(n.expression);
        if (t.isCallExpression(e) || t.isOptionalCallExpression(e)) {
          const callee = unwrap(e.callee as t.Expression);
          const method = (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.property) ? callee.property.name : null;
          const first = e.arguments[0];
          if (method && t.isExpression((callee as t.MemberExpression).object) && CHANGES_ITSELF.has(method)) change((callee as t.MemberExpression).object, place);
          else if (method === 'assign' && first) change(first, place);
          else if (method !== 'forEach') clean = false;
        } else if (!t.isAssignmentExpression(e) && !t.isUpdateExpression(e) && !t.isUnaryExpression(e, { operator: 'delete' })) clean = false;
      }
      return undefined;
    },
  });
  return { names, clean };
}

/** Functions given to these run before the call is over. */
export const RUNS_NOW = new Set(['map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap', 'forEach', 'reduce', 'reduceRight', 'sort', 'toSorted', 'from']);
/** Methods that give back a part of what they are called on, and not a copy. */
const GIVES_PART = new Set(['at', 'get', 'find', 'findLast']);

/** `x` in `x.a[0].b` and `x.at(-1).rows`. */
function rootOf(target: t.Node): t.Node {
  let n = unwrap(target);
  for (;;) {
    if (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) n = unwrap(n.object);
    else if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.property) && GIVES_PART.has(n.callee.property.name)) n = unwrap(n.callee.object);
    else return n;
  }
}

function mentionedIn(node: t.Node): string[] {
  const names: string[] = [];
  walkCode(node, { name: (n, place) => void (inScope(place.scope, n.name) || names.push(n.name)) });
  return names;
}

function targetsOf(left: t.Node): t.Node[] {
  const l = unwrap(left);
  if (t.isObjectPattern(l)) return l.properties.flatMap((p) => targetsOf(t.isRestElement(p) ? p.argument : p.value));
  if (t.isArrayPattern(l)) return l.elements.flatMap((e) => (e ? targetsOf(e) : []));
  if (t.isAssignmentPattern(l)) return targetsOf(l.left);
  return [l];
}

/** Names that need each other are gathered together; a statement that only assigns can be cut into one per name. */
function groupNames(statements: readonly t.Statement[], changes: (Changes | null)[]): string[][] {
  const groups: Set<string>[] = [];
  const join = (names: Iterable<string>): void => {
    const all = new Set(names);
    for (let i = groups.length - 1; i >= 0; i--) if ([...groups[i]!].some((n) => all.has(n))) groups.splice(i, 1)[0]!.forEach((n) => all.add(n));
    groups.push(all);
  };
  changes.forEach((c, i) => {
    if (!c || c.names.size === 0) return;
    const apart = [...c.names].every((n) => {
      const part = c.names.size > 1 ? slice(copy(statements[i]!), n, c.names) : statements[i]!;
      return part && ![...c.names].some((other) => other !== n && mentions(part, other));
    });
    if (apart) for (const n of c.names) join([n]);
    else join(c.names);
  });
  return groups.map((g) => [...g]);
}

function mentions(node: t.Node, name: string): boolean {
  let found = false;
  walkCode(node, { name: (n, place) => void (n.name === name && !inScope(place.scope, name) && (found = true)) });
  return found;
}

/** The part of a statement that concerns one name: assignments to the other names go, and branches left empty by that. */
function slice(s: t.Statement, name: string, names: ReadonlySet<string>): t.Statement | null {
  if (t.isExpressionStatement(s)) {
    const e = unwrap(s.expression);
    return t.isAssignmentExpression(e) && t.isIdentifier(e.left) && names.has(e.left.name) && e.left.name !== name ? null : s;
  }
  const list = (body: t.Statement[]): t.Statement[] => body.flatMap((x) => slice(x, name, names) ?? []);
  if (t.isBlockStatement(s)) return { ...s, body: list(s.body) };
  if (t.isIfStatement(s)) {
    const alternate = s.alternate ? slice(s.alternate, name, names) : null;
    return { ...s, consequent: slice(s.consequent, name, names) ?? t.blockStatement([]), alternate };
  }
  if (t.isSwitchStatement(s)) return { ...s, cases: s.cases.map((c) => ({ ...c, consequent: list(c.consequent) })) };
  return s;
}

/** Whether nothing between the first and the last statement of a group reads its names halfway, and no function writes them. */
function settled(statements: readonly t.Statement[], names: string[], from: number, last: number, own: number[]): boolean {
  return statements.every((s, i) => {
    let fine = true;
    walkCode(s, {
      name(n, place) {
        if (!names.includes(n.name) || inScope(place.scope, n.name) || place.role === 'declare') return;
        if (i >= from && i <= last && !own.includes(i) && !t.isFunctionDeclaration(s) && !declaresItself(s, names) && !insideFunction(s, n)) fine = false;
        if (place.role === 'write' && !own.includes(i)) fine = false;
      },
    });
    return fine;
  });
}

function declaresItself(s: t.Statement, names: string[]): boolean {
  return t.isVariableDeclaration(s) && s.declarations.every((d) => t.isIdentifier(d.id) && names.includes(d.id.name));
}

function insideFunction(s: t.Node, name: t.Node): boolean {
  let found = false;
  walkCode(s, {
    enter(n) {
      if (t.isFunction(n)) {
        walkCode(n as t.Node, { name: (x) => void (x === name && (found = true)) });
        return false;
      }
      return undefined;
    },
  });
  return found;
}
