import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import type { Cell, Key, Meaning } from '../../form/live/meaning.js';
import { called, id, isCall, isFunc, keyOf, propertyName, standsAt } from '../../form/live/tree.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { NameKind } from '../../form/types.js';
import { tookFunction } from './code.js';
import type { Given, HookFacts, ParamFacts } from './project.js';
import { readsState } from './reads.js';
import { SCRIPT, type Site } from './site.js';

/**
 * Values that go from a class to a function that sets something up, and back. What such a function is given is a value of
 * that moment; something that is to be read anew each time is a signal, a function without arguments, or a member behind a
 * getter. In the form the arguments and results of a hook are read as they are at that moment, so each of those three is the
 * value itself, and a value of the first moment is `$initial(…)`.
 */
export function hookArguments(call: t.CallExpression, s: Site): t.Expression[] {
  const facts = s.project.hook(s.file, (call.callee as t.Identifier).name)!;
  return call.arguments.map((arg, i) => {
    if (!t.isExpression(arg)) {
      s.report.loseAll('angular-hook-arguments', 'What this function is given is spread from a list, so what each parameter is cannot be told.', arg);
      return id('undefined', arg);
    }
    return argument(arg, facts.params[i] ?? { kind: 'value', getters: new Set(), ignores: false, followed: new Set() }, s);
  });
}

function argument(arg: t.Expression, param: ParamFacts, s: Site): t.Expression {
  const node = unwrap(arg);
  const m = s.code.meaning(node, SCRIPT);
  if (m?.is === 'ref') {
    s.code.tookChain(arg);
    return s.code.read(s.code.meaning(t.callExpression(node, []), SCRIPT)!, arg) ?? id('undefined', arg);
  }
  if (param.kind === 'getter') {
    follows(node, param.followed.has(''), s);
    return valueOf(node, arg, s);
  }
  const [live] = s.own.given(node, 'live') ?? [];
  const members = live && unwrap(live);
  if (t.isObjectExpression(members)) {
    s.own.tookCall(node);
    s.report.took(arg);
    return objectOf(members, live!, s, param, true);
  }
  if (t.isObjectExpression(node)) return objectOf(node, arg, s, param);
  const value = s.code.rewrite(copy(arg), { ...SCRIPT, unused: param.ignores });
  return once(value, arg, s);
}

/** An effect and a linkedSignal run again for every signal a getter calls, also when what the getter gives stays the same; the form follows the value. */
function follows(node: t.Expression, followed: boolean, s: Site): void {
  if (!followed || !isFunc(node)) return;
  const value = unwrap(called(node));
  if (isCall(value) && s.code.meaning(value, SCRIPT)?.is === 'place') return;
  if (!readsState(value, s)) return;
  s.report.lose('angular-getter-followed', 'An effect or a linkedSignal follows the signals that are read here, and so it runs again also when the value they lead to stays the same; keep the value in a computed.', node);
}

/** What a function that stands for a value gives: `() => this.open()`, or a function by its name. */
function valueOf(node: t.Expression, arg: t.Node, s: Site): t.Expression {
  if (isFunc(node)) {
    tookFunction(node, arg, s.report);
    return s.code.rewrite(copy(called(node)), SCRIPT);
  }
  const m = s.code.meaning(node, SCRIPT);
  if (m?.is === 'getter') {
    s.code.tookChain(arg);
    return copy(m.value);
  }
  return t.callExpression(s.code.rewrite(copy(node), SCRIPT), []);
}

/** A value of the first moment, where it can be another one later. */
function once(value: t.Expression, source: t.Expression, s: Site): t.Expression {
  const node = unwrap(source);
  if (isFunc(node) || !readsState(source, s)) return value;
  const m = s.code.meaning(node, SCRIPT);
  // a function, a box and an element are the same thing at every moment
  if (m?.is === 'plain' && /^(?:function|box|element)$/.test(s.table.kinds.get(m.name) ?? '')) return value;
  return standsAt(neutral('initial', value), source);
}

/** `{ get open() { return this.open() }, close }`, given or handed out: `{ open, close }`. `live`: every member is a function that gives the value. */
function objectOf(node: t.ObjectExpression, at: t.Node, s: Site, param: Pick<ParamFacts, 'getters' | 'followed'> = { getters: new Set(), followed: new Set() }, live = false): t.ObjectExpression {
  s.report.took(at, node);
  const members: t.ObjectExpression['properties'] = [];
  for (const p of node.properties) {
    if (t.isSpreadElement(p)) {
      s.report.took(p);
      members.push(t.spreadElement(once(s.code.rewrite(copy(p.argument), SCRIPT), p.argument, s)));
      continue;
    }
    const key = keyOf(p);
    if (key === null) {
      s.report.loseAll('angular-computed-member', 'The name of this member is worked out while the code runs, so what it is cannot be told.', p);
      continue;
    }
    s.report.took(p, p.key);
    const put = (value: t.Expression): void => void members.push(standsAt(t.objectProperty(propertyName(key), value, false, t.isIdentifier(value, { name: key })), p));
    if (t.isObjectMethod(p, { kind: 'get' })) {
      const fn = standsAt(t.functionExpression(null, p.params as t.FunctionExpression['params'], p.body), p);
      follows(fn, param.followed.has(key), s);
      tookFunction(fn, p, s.report);
      put(s.code.rewrite(copy(called(fn)), SCRIPT));
      continue;
    }
    if (t.isObjectMethod(p, { kind: 'set' })) {
      s.report.loseAll('angular-setter', `${key} is set through the object here; hand on a function that sets it.`, p);
      continue;
    }
    if (t.isObjectMethod(p)) {
      s.report.took(p.body);
      put(s.code.rewrite(standsAt(t.functionExpression(null, copy(p.params) as t.FunctionExpression['params'], copy(p.body), p.generator, p.async), p), SCRIPT));
      continue;
    }
    const value = p.value as t.Expression;
    const m = s.code.meaning(value, SCRIPT);
    if (live || param.getters.has(key)) {
      follows(unwrap(value), param.followed.has(key), s);
      put(valueOf(unwrap(value), value, s));
    } else if (m?.is === 'ref') {
      s.code.tookChain(value);
      put(s.code.read(s.code.meaning(t.callExpression(copy(value), []), SCRIPT)!, value) ?? id('undefined', value));
    } else put(once(s.code.rewrite(copy(value), SCRIPT), value, s));
  }
  return standsAt(t.objectExpression(members), node);
}

/** What a function hands out, or a component puts in a context. */
export function handedOut(value: t.Expression, gives: Given, s: Site): t.Expression {
  const node = unwrap(value);
  const m = s.code.meaning(node, SCRIPT);
  if (m?.is === 'ref') {
    s.code.tookChain(value);
    return s.code.read(s.code.meaning(t.callExpression(copy(value), []), SCRIPT)!, value) ?? id('undefined', value);
  }
  if (t.isObjectExpression(node)) {
    const made = objectOf(node, value, s);
    if (gives.is !== 'members' || !gives.list) return made;
    // `{ get 0() { … }, 1: set }` is how a list is written whose first entry is read anew each time
    return standsAt(t.arrayExpression(made.properties.map((p) => (p as t.ObjectProperty).value as t.Expression)), node);
  }
  if (t.isArrayExpression(node)) {
    s.report.took(value, node);
    const entry = (e: t.Expression): t.Expression => {
      const inner = s.code.meaning(e, SCRIPT);
      if (inner?.is !== 'ref') return once(s.code.rewrite(copy(e), SCRIPT), e, s);
      s.code.tookChain(e);
      return s.code.read(s.code.meaning(t.callExpression(copy(e), []), SCRIPT)!, e) ?? id('undefined', e);
    };
    return standsAt(
      t.arrayExpression(
        node.elements.map((e) => {
          if (t.isExpression(e)) return entry(e);
          if (e) s.report.loseAll('angular-spread-result', 'A list is spread into what is handed on here, so what each entry is cannot be told.', e);
          return null;
        }),
      ),
      node,
    );
  }
  return once(s.code.rewrite(copy(value), SCRIPT), value, s);
}

/** The meaning of a name that holds what a hook or a context gave: a member that is a signal is read by calling it. */
export function meaningOfGiven(form: string, gives: Given, kind: NameKind & ('hook' | 'context')): Meaning {
  const cell: Cell = { name: form, kind, write: { by: 'nobody', why: kind === 'context' ? 'it belongs to the component that provides it' : 'it belongs to the function that gives it' }, deep: false };
  if (gives.is === 'signal') return { is: 'ref', cell };
  if (gives.is !== 'members') return { is: 'place', cell, path: [] };
  const members = new Map([...gives.members].map(([key, m]): [string, Meaning] => {
    const path: Key[] = [gives.list ? t.numericLiteral(Number(key)) : key];
    return [key, m.signal ? { is: 'ref', cell, path } : { is: 'place', cell, path }];
  }));
  return { is: 'object', what: form, members, whole: form };
}

export function meaningOfHook(form: string, facts: HookFacts): Meaning {
  return meaningOfGiven(form, facts.gives, 'hook');
}

