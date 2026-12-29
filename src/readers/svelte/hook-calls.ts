import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { capitalize } from '../../form/live/attributes.js';
import type { Cell, Key, Meaning } from '../../form/live/meaning.js';
import { called, id, isFunc, keyOf, propertyName, standsAt, type Func } from '../../form/live/tree.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { NameKind } from '../../form/types.js';
import { readsState } from './live.js';
import type { Gives, HookFacts, ParamFacts } from './project.js';
import { SCRIPT, type Site } from './site.js';

/**
 * Values that go from one component or function to another. Svelte hands on a value of the moment, and says that something
 * is to be read anew each time with a function or a getter: `useMenu(() => open)`, `{ get open() { return open } }`. In the
 * form the names of a hook's arguments, results and a context are read as they are at that moment, so a getter is the value
 * itself, and a value of the first moment is `$initial(…)`.
 */
export function hookArguments(call: t.CallExpression, s: Site): t.Expression[] {
  const facts = s.project.hook(s.file, (call.callee as t.Identifier).name)!;
  return call.arguments.map((arg, i) => {
    if (!t.isExpression(arg)) {
      s.report.loseAll('svelte-hook-arguments', 'What this function is given is spread from a list, so what each parameter is cannot be told.', arg);
      return id('undefined', arg);
    }
    return argument(arg, facts.params[i] ?? { kind: 'value', getters: new Set(), once: false, ignores: false }, s);
  });
}

function argument(arg: t.Expression, param: ParamFacts, s: Site): t.Expression {
  const node = unwrap(arg);
  if (param.kind === 'getter') return valueOf(node, arg, s);
  if (t.isObjectExpression(node)) return objectOf(node, arg, s, param);
  const value = s.code.rewrite(copy(arg), { ...SCRIPT, unused: param.ignores });
  return once(value, arg, s);
}

/** What a function that stands for a value gives: `() => open`, or a function by its name. */
function valueOf(node: t.Expression, arg: t.Expression, s: Site): t.Expression {
  if (isFunc(node)) {
    tookFunction(node, arg, s);
    return s.code.rewrite(copy(called(node)), SCRIPT);
  }
  const m = s.code.meaning(node, SCRIPT);
  if (m?.is === 'getter') {
    s.code.tookChain(arg);
    return copy(m.value);
  }
  return t.callExpression(s.code.rewrite(copy(arg), SCRIPT), []);
}

function tookFunction(fn: Func, around: t.Node, s: Site): void {
  s.report.took(around, fn, t.isBlockStatement(fn.body) ? fn.body : null, t.isBlockStatement(fn.body) && fn.body.body.length === 1 ? fn.body.body[0] : null);
}

/** A value of the first moment, where it can be another one later. */
function once(value: t.Expression, source: t.Expression, s: Site): t.Expression {
  const node = unwrap(source);
  if (isFunc(node) || !readsState(source, s)) return value;
  const m = s.code.meaning(node, SCRIPT);
  if (m?.is === 'plain' && s.table.kinds.get(m.name) === 'function') return value;
  // an object kept in $state is handed on itself, and whoever has it sees what changes inside; it stays the same one
  if (m?.is === 'place' && !m.path.length && m.cell.kind === 'cell' && m.cell.deep && t.isIdentifier(node) && !s.uses.isReplaced(node.name)) return value;
  return standsAt(neutral('initial', value), source);
}

/** `{ get open() { return open }, set open(v) { … }, close }`, given or handed out: `{ open, setOpen, close }`. */
export function objectOf(node: t.ObjectExpression, at: t.Node, s: Site, param: Pick<ParamFacts, 'getters' | 'once'> = { getters: new Set(), once: false }): t.ObjectExpression {
  s.report.took(at, node);
  const members: t.ObjectExpression['properties'] = [];
  const names = new Set(node.properties.map((p) => (t.isSpreadElement(p) ? null : keyOf(p))));
  for (const p of node.properties) {
    if (t.isSpreadElement(p)) {
      s.report.took(p);
      members.push(t.spreadElement(once(s.code.rewrite(copy(p.argument), SCRIPT), p.argument, s)));
      continue;
    }
    const key = keyOf(p);
    if (key === null) {
      s.report.loseAll('svelte-computed-member', 'The name of this member is worked out while the code runs, so what it is cannot be told.', p);
      continue;
    }
    s.report.took(p, p.key);
    const put = (name: string, value: t.Expression): void => void members.push(standsAt(t.objectProperty(propertyName(name), value, false, t.isIdentifier(value, { name })), p));
    if (t.isObjectMethod(p) && p.kind !== 'method') {
      const fn = standsAt(t.functionExpression(null, p.params as t.FunctionExpression['params'], p.body), p);
      if (p.kind === 'get') {
        tookFunction(fn, p, s);
        const value = s.code.rewrite(copy(called(fn)), SCRIPT);
        put(key, param.once && readsState(called(fn), s) ? neutral('initial', value) : value);
      } else {
        const setter = `set${capitalize(key)}`;
        if (names.has(setter)) s.report.loseAll('svelte-setter-name', `${key} is set through the object, for which the form has a function called ${setter}, and the object has another member of that name.`, p);
        s.report.took(p.body);
        put(setter, s.code.rewrite(t.arrowFunctionExpression(copy(p.params) as t.ArrowFunctionExpression['params'], copy(p.body)), { ...SCRIPT, unused: true }));
      }
      continue;
    }
    if (t.isObjectMethod(p)) {
      s.report.took(p.body);
      put(key, s.code.rewrite(standsAt(t.functionExpression(null, copy(p.params) as t.FunctionExpression['params'], copy(p.body), p.generator, p.async), p), SCRIPT));
      continue;
    }
    const value = p.value as t.Expression;
    put(key, param.getters.has(key) ? valueOf(unwrap(value), value, s) : once(s.code.rewrite(copy(value), SCRIPT), value, s));
  }
  return standsAt(t.objectExpression(members), node);
}

/** What a hook gives back, or a component puts in a context. Null when it has no reading. */
export function handedOut(value: t.Expression, s: Site, to: 'hook' | 'context'): t.Expression | null {
  const node = unwrap(value);
  if (t.isObjectExpression(node)) {
    const facts = s.project.givesOf(node, s.file);
    const made = objectOf(node, value, s);
    if (to === 'context' || facts.is !== 'members' || !facts.list) return made;
    // `{ get 0() { … }, 1: set }` is how a list is written whose first entry is read anew each time
    return standsAt(t.arrayExpression(made.properties.map((p) => (p as t.ObjectProperty).value as t.Expression)), node);
  }
  if (t.isArrayExpression(node)) {
    s.report.took(value, node);
    return standsAt(t.arrayExpression(node.elements.map((e) => (t.isExpression(e) ? once(s.code.rewrite(copy(e), SCRIPT), e, s) : (e && s.report.loseAll('svelte-spread-result', 'A list is spread into what is handed on here, so what each entry is cannot be told.', e), null)))), node);
  }
  return once(s.code.rewrite(copy(value), SCRIPT), value, s);
}

/** The meaning of a name that holds what a hook gave: each member is read from it, and set through the function beside it. */
export function meaningOfGives(form: string, gives: Gives, kind: NameKind & ('hook' | 'context' | 'prop')): Meaning {
  const cell = (write: Cell['write']): Cell => ({ name: form, kind, write, deep: false });
  const nobody = { by: 'nobody', why: kind === 'context' ? 'it belongs to the component that provides it, and nothing beside it there sets it' : 'it belongs to the function that gives it, and nothing beside it there sets it' } as const;
  if (gives.is !== 'members') return { is: 'place', cell: cell(nobody), path: [] };
  const members = new Map([...gives.members].map(([key, m]): [string, Meaning] => {
    const path: Key[] = [gives.list ? t.numericLiteral(Number(key)) : key];
    return [key, { is: 'place', cell: cell(m.setter ? { by: 'member', at: [key], name: `set${capitalize(key)}` } : nobody), path }];
  }));
  return { is: 'object', what: form, members, whole: form };
}

export function meaningOfHook(form: string, facts: HookFacts): Meaning {
  return meaningOfGives(form, facts.gives, 'hook');
}
