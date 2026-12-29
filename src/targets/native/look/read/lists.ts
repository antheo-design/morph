import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { all, any, isQuestion, not, questionsOf, type Formula, type Question } from '../world.js';
import { isValue } from './conditions.js';
import { isSame, type LookElement, type LookFile, type Loop, type Slot } from './tree.js';
import { meansTheSame, namesRead } from './shown.js';

/**
 * Which place an element has among its siblings, also in a list that `.map` writes out. A list may leave entries out
 * (`item.ok && <li/>`): what counts then is how many of the entries before it are shown, and not its index.
 */

/** The place of an element among its siblings, counted from the start or the end: whether it is one of `step`n + `offset`. */
export function position(element: LookElement, from: 'start' | 'end', step: number, offset: number, ofType: boolean): Formula | null {
  const { parent, file } = element;
  if (element.probe) return step === 0 && offset === 1 ? false : null;
  if (!file || !parent?.source) return null;
  const slots = file.childrenOf(parent).filter((s) => !ofType || s.element === null || s.element.tag === element.tag);
  const [own, twice] = slots.filter((s) => isSame(s.element, element));
  // made by a function that is called twice: one place in the source for two on the screen
  if (!own || twice) return null;
  const at = slots.indexOf(own);
  const others = (from === 'start' ? slots.slice(0, at) : slots.slice(at + 1)).filter((s) => !own.loop || s.loop?.fn !== own.loop.fn);
  const whens: Formula[] = [];
  for (const other of others) {
    const when = seenFrom(other, element);
    if (when === null) return null;
    whens.push(when);
  }
  const isFirst = step === 0 && offset === 1;
  // more than one element for each entry, or something nobody can see
  const isMany = others.some((s) => s.loop || !s.element);
  if (own.loop) {
    const listed = placeInList(file, slots, own, from);
    if (!listed) return null;
    const fixed = !isMany && whens.every((when) => when === true) ? others.length : null;
    if (fixed === null) return isFirst ? all(not(any(...whens)), listed.is(0)) : null;
    if (step === 0) return offset - 1 - fixed < 0 ? false : listed.is(offset - 1 - fixed);
    // number of the list + fixed + 1 = step * n + offset
    return listed.counts(step, offset - 1 - fixed);
  }
  if (isMany) {
    // only "nothing before it" can be told when others come and go
    if (!isFirst || others.some((s, i) => !s.element && whens[i] === true)) return null;
    return not(any(...whens));
  }
  // every number of others that can be there, each with when
  let numbers = new Map<number, Formula>([[0, true]]);
  for (const when of whens) {
    const next = new Map<number, Formula>();
    const put = (n: number, f: Formula): void => void next.set(n, any(next.get(n) ?? false, f));
    for (const [n, f] of numbers) {
      put(n + 1, all(f, when));
      put(n, all(f, not(when)));
    }
    numbers = next;
  }
  // `n` in `an + b`: which places count
  const counts = (place: number): boolean => (step === 0 ? place === offset : (place - offset) / step >= 0 && (place - offset) % step === 0);
  return any(...[...numbers].filter(([n]) => counts(n + 1)).map(([, f]) => f));
}

/** Whether an entry of the list the element is in is shown before it; null when that cannot be told, false outside of a list. */
export function followsInList(element: LookElement): Formula | null {
  const { parent, file } = element;
  if (!file || !parent?.source) return false;
  const slots = file.childrenOf(parent);
  const own = slots.find((s) => isSame(s.element, element));
  if (!own?.loop) return false;
  const listed = placeInList(file, slots, own, 'start');
  return listed && not(listed.is(0));
}

/**
 * Whether the entry shown right before the one an element is written for answers a question about its own data, or any
 * before it does: `days.slice(0, i).slice(-1).some((day) => day.done)`. Null when that takes more than the entry to tell.
 */
export function entryBefore(element: LookElement, fit: Formula, near: boolean): Formula | null {
  const { parent, file } = element;
  if (!file || !parent?.source) return null;
  const slots = file.childrenOf(parent);
  const own = slots.find((s) => isSame(s.element, element));
  const loop = own?.loop;
  if (!own || !loop?.list || loop.inAnother || slots.filter((s) => s.loop?.fn === loop.fn).length !== 1) return null;
  const isAll = never(not(own.each)) || !asksForEntry(own.each, loop);
  const [test, isShown] = [entryTest(loop, fit), isAll ? null : entryTest(loop, own.each)];
  // the numbers of the entries are other ones once some are left out
  if (!test || (!isAll && !isShown) || (test.params.length > 1 && (near || !isAll))) return null;
  file.countIn(loop, true);
  const before = called(t.cloneNode(loop.list), 'slice', t.numericLiteral(0), t.identifier(loop.index));
  const shown = isShown ? called(before, 'filter', isShown) : before;
  return { kind: 'test', key: `${loop.fn.start} ${near ? 'right before' : 'before'} ${wholeKey(fit)}`, code: called(near ? called(shown, 'slice', t.unaryExpression('-', t.numericLiteral(1))) : shown, 'some', test), within: loop.fn };
}

/** When a sibling is there, asked where another element is written; null when what it depends on means something else there. */
export function seenFrom(slot: Slot, element: LookElement): Formula | null {
  const { loop, path } = slot;
  const there = element.source?.path;
  if (!path || !there) return slot.when;
  let when = slot.when;
  // some entry of its list has to be shown, and not the one that is written beside this element
  if (loop && !there.findParent((p) => p.node === loop.fn) && slot.each !== true && asksForEntry(slot.each, loop)) {
    const shown = loop.list && entryTest(loop, slot.each);
    if (!loop.list || !shown) return null;
    when = all(slot.outer, { kind: 'test', key: `${loop.fn.start} shows some ${keyOf(slot.each)}`, code: called(t.cloneNode(loop.list), 'some', shown) });
  }
  return questionsOf(when).every((q) => q.kind === 'test' ? meansTheSame(q.code, path.scope, there) : q.kind !== 'equals' || meansTheSame(q.subject.code, path.scope, there)) ? when : null;
}

/** The place of an entry among those of its list that are shown. */
interface Listed {
  /** exactly so many before it, or after it */
  is: (wanted: number) => Formula;
  /** the number before it is `step`n + `start` */
  counts: (step: number, start: number) => Formula | null;
}

function placeInList(file: LookFile, slots: readonly Slot[], own: Slot, from: 'start' | 'end'): Listed | null {
  const loop = own.loop as Loop;
  if (loop.inAnother) return null;
  const beside = slots.filter((s) => s.loop?.fn === loop.fn);
  if (beside.some((a, i) => beside.slice(i + 1).some((b) => !never(all(a.each, b.each))))) return null;
  const shown = any(...beside.map((s) => s.each));
  const test = (key: string, code: t.Expression): Formula => ({ kind: 'test', key: `${loop.fn.start} ${key}`, code, within: loop.fn });
  const index = t.identifier(loop.index);
  if (never(not(shown)) || !asksForEntry(shown, loop)) {
    return {
      is(wanted) {
        file.countIn(loop, from === 'end');
        if (from === 'start') return test(`is ${wanted}`, t.binaryExpression('===', index, t.numericLiteral(wanted)));
        const last = t.isNumericLiteral(loop.total) ? t.numericLiteral(loop.total.value - 1 - wanted) : t.binaryExpression('-', loop.total, t.numericLiteral(1 + wanted));
        return test(`is last ${wanted}`, t.binaryExpression('===', index, last));
      },
      counts(step, start) {
        if (from === 'end') return null;
        file.countIn(loop, false);
        return steps(index, step, start, test);
      },
    };
  }
  const isShown = loop.list && entryTest(loop, shown);
  // from the entry on the numbers are other ones
  if (!loop.list || !isShown || (from === 'end' && loop.fn.params.length > 1 && [...namesRead(isShown.body)].some((name) => loop.fn.params.slice(1).some((p) => name in t.getBindingIdentifiers(p))))) return null;
  const rest = called(t.cloneNode(loop.list), 'slice', ...(from === 'start' ? [t.numericLiteral(0), index] : [t.binaryExpression('+', index, t.numericLiteral(1))]));
  const number = t.memberExpression(called(rest, 'filter', isShown), t.identifier('length'));
  file.countIn(loop, true);
  return {
    is: (wanted) => (wanted === 0 ? not(test(`${from} shows some`, called(rest, 'some', isShown))) : test(`${from} shows ${wanted}`, t.binaryExpression('===', number, t.numericLiteral(wanted)))),
    counts: (step, start) => steps(number, step, start, (key, code) => test(`${from} ${key}`, code)),
  };
}

function steps(number: t.Expression, step: number, start: number, test: (key: string, code: t.Expression) => Formula): Formula | null {
  const key = `counts ${step} ${start}`;
  if (Math.abs(step) === 1) return start <= 0 && step > 0 ? true : test(key, t.binaryExpression(step > 0 ? '>=' : '<=', number, t.numericLiteral(Math.max(0, start))));
  if (step < 0) return null;
  return test(key, t.binaryExpression('===', t.binaryExpression('%', number, t.numericLiteral(step)), t.numericLiteral(((start % step) + step) % step)));
}

const called = (object: t.Expression, method: string, ...args: t.Expression[]): t.CallExpression => t.callExpression(t.memberExpression(object, t.identifier(method)), args);

const codeIn = (q: Question): t.Expression | null => (q.kind === 'test' ? q.code : q.kind === 'equals' ? q.subject.code : null);

/** Whether a condition differs from one entry of a list to the next. */
export function asksForEntry(f: Formula, { fn, own }: Loop): boolean {
  return questionsOf(f).some((q) => {
    const code = codeIn(q);
    return code !== null && [...namesRead(code)].some((name) => own.has(name) || fn.params.some((p) => name in t.getBindingIdentifiers(p)));
  });
}

/** `(item) => item.ok`: whether an entry is shown, asked of any entry; null when it takes more than the entry to tell. */
function entryTest(loop: Loop, shown: Formula): t.ArrowFunctionExpression | null {
  const { params } = loop.fn;
  const code = codeOf(shown);
  if (!code) return null;
  const names = namesRead(code);
  if ([...names].some((name) => loop.own.has(name))) return null;
  const used = params.findLastIndex((p) => Object.keys(t.getBindingIdentifiers(p)).some((name) => names.has(name)));
  return t.arrowFunctionExpression(params.slice(0, used + 1).map((p) => t.cloneNode(p)), code);
}

function codeOf(f: Formula): t.Expression | null {
  if (typeof f === 'boolean') return t.booleanLiteral(f);
  if (isQuestion(f)) return f.kind === 'test' ? t.cloneNode(f.code) : f.kind === 'equals' ? isValue(f.subject, f.value) : null;
  if ('not' in f) {
    const code = codeOf(f.not);
    return code && t.unaryExpression('!', code);
  }
  const [list, operator] = 'all' in f ? [f.all, '&&' as const] : [f.any, '||' as const];
  const codes = list.map(codeOf);
  return codes.every((code) => code !== null) ? codes.reduce((a, b) => t.logicalExpression(operator, a, b)) : null;
}

/** A formula as a text of its own: `a` and `not a` are two questions about the same thing. */
const wholeKey = (f: Formula): string => (typeof f === 'boolean' ? String(f) : isQuestion(f) ? f.key : 'not' in f ? `!(${wholeKey(f.not)})` : 'all' in f ? `(${f.all.map(wholeKey).join(' & ')})` : `(${f.any.map(wholeKey).join(' | ')})`);

const keyOf = (f: Formula): string => questionsOf(f).map((q) => q.key).join();

/** Whether a condition holds for no answers at all. */
function never(f: Formula): boolean {
  const keys = [...new Set(questionsOf(f).map((q) => q.key))];
  if (keys.length > 8) return false;
  const holds = (g: Formula, yes: ReadonlySet<string>): boolean => (typeof g === 'boolean' ? g : isQuestion(g) ? yes.has(g.key) : 'not' in g ? !holds(g.not, yes) : 'all' in g ? g.all.every((x) => holds(x, yes)) : g.any.some((x) => holds(x, yes)));
  for (let bits = 0; bits < 2 ** keys.length; bits++) if (holds(f, new Set(keys.filter((_, i) => bits & (2 ** i))))) return false;
  return true;
}

/** When the statements of a function come to a `return`, past the ones before it that end the function; null when that is not plain. */
export function reached(statements: readonly t.Statement[], wanted: t.ReturnStatement, holds: (test: t.Expression) => Formula): Formula | null {
  let when: Formula = true;
  for (const statement of statements) {
    if (statement === wanted) return when;
    if (!t.isIfStatement(statement)) {
      if (returnsIn(statement).length) return null;
      continue;
    }
    const test = holds(statement.test);
    const [yes, no] = [statement.consequent, statement.alternate].map((side) => (!side ? [] : t.isBlockStatement(side) ? side.body : [side])) as [t.Statement[], t.Statement[]];
    for (const [side, own] of [[yes, test], [no, not(test)]] as const) {
      const returns = side.flatMap(returnsIn);
      if (returns.includes(wanted)) {
        const inside = reached(side, wanted, holds);
        return inside === null ? null : all(when, own, inside);
      }
      if (!returns.length) continue;
      if (!t.isReturnStatement(side.at(-1))) return null;
      when = all(when, not(own));
    }
  }
  return null;
}

function returnsIn(node: t.Node): t.ReturnStatement[] {
  if (t.isFunction(node)) return [];
  if (t.isReturnStatement(node)) return [node];
  return (t.VISITOR_KEYS[node.type] ?? []).flatMap((key) => {
    const child: unknown = Reflect.get(node, key);
    return (Array.isArray(child) ? child : [child]).filter(t.isNode).flatMap(returnsIn);
  });
}

export const returnsOfBlock = (body: t.BlockStatement): t.ReturnStatement[] => body.body.flatMap(returnsIn);

/** The names a function makes for itself, beside its parameters. */
export function ownNames(fn: NodePath<t.Function>): ReadonlySet<string> {
  const names = new Set<string>();
  fn.traverse({ Scope: (inner) => void Object.keys(inner.scope.bindings).forEach((name) => names.add(name)) });
  for (const [name, binding] of Object.entries(fn.scope.bindings)) if (binding.kind !== 'param') names.add(name);
  return names;
}
