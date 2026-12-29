import * as t from '@babel/types';
import { negated } from '../../../form/conditions.js';
import { copy, freeNames, renameFree } from '../../../form/rename.js';
import { unwrap } from '../../../form/scope.js';
import type { FormComponent, FormEvent, FormNode } from '../../../form/types.js';
import { reactEvent, type FieldType } from '../react-names.js';
import type { Helpers } from './helpers.js';
import type { Asked } from './remedy.js';

type Element = Extract<FormNode, { kind: 'element' }>;

/**
 * Events as React hears them. An element has one handler for each event, so several become one; what the framework's own
 * modifiers do is written into the handler; an event React has no prop for is listened to on the element itself.
 */
export function events(of: FormComponent, asked: Asked, helpers: Helpers): void {
  const once = new OnceOnly(of, asked);
  const visit = (nodes: readonly FormNode[], alone: boolean): void => {
    for (const n of nodes) {
      if (n.kind === 'element') element(n, alone);
      if (n.kind === 'component') {
        const names = [...new Set(n.events.map((e) => e.name))];
        n.events = names.map((name) => {
          const same = n.events.filter((e) => e.name === name);
          return { ...same[0]!, handler: together(same.flatMap((e) => eachOf(e.handler, of)), of, asked) };
        });
      }
      eachPart(n, (inner) => visit(inner, alone && (n.kind === 'element' || n.kind === 'group')));
    }
  };
  const element = (n: Element, alone: boolean): void => {
    const type = fieldType(n);
    const native: FormEvent[] = [];
    const heard = new Map<string, FormEvent[]>();
    for (const e of n.events) {
      const plain = bubbling(e, n);
      const prop = plain.passive || stopsScrolling(plain) ? null : reactEvent(plain.name, n.tag, type, plain.capture);
      if (!prop) native.push(plain);
      else heard.set(prop, [...(heard.get(prop) ?? []), plain]);
    }
    n.events = [...heard.values()].map((same) => {
      const [first] = same as [FormEvent, ...FormEvent[]];
      if (same.length > 1 && same.some((e) => callsImmediate(e.handler))) asked.refuse('react-event-immediate', `Several handlers of ${first.name} stand on one element and one of them stops the others. React has one handler for each event.`, first.at);
      const handlers = same.map((e) => withModifiers(e, () => once.guard(alone), of, asked));
      return { ...first, handler: together(handlers, of, asked), first: [] };
    });
    for (const e of native) helpers.listen(n, { ...e, handler: withModifiers(e, () => once.guard(alone), of, asked) });
  };
  visit([of.view], true);
  once.declare();
}

/** The nodes inside a node, each list by itself. */
export function eachPart(n: FormNode, on: (nodes: FormNode[]) => void): void {
  if (n.kind === 'when') n.branches.forEach((b) => on(b.children));
  else if (n.kind === 'component') n.slots.forEach((s) => on(s.children));
  else if (n.kind === 'slot') on(n.fallback);
  else if ('children' in n) on(n.children);
}

export function fieldType(n: Element): FieldType {
  const type = n.attrs.find((a) => a.name === 'type');
  if (type) return type.value !== true && t.isStringLiteral(type.value) ? type.value.value : null;
  return n.attrs.some((a) => a.name === '...') ? null : undefined;
}

/** `focus` and `blur` stay on the element that gets them. React's onFocus and onBlur also hear those of what is inside. */
function bubbling(e: FormEvent, n: Element): FormEvent {
  if (e.name !== 'focus' && e.name !== 'blur') return e;
  const closed = n.children.every((c) => c.kind === 'text' || c.kind === 'value');
  return { ...e, name: e.name === 'focus' ? 'focusin' : 'focusout', first: closed || e.first.includes('self') ? e.first : ['self', ...e.first] };
}

/** React listens to these at the root and lets the page scroll at once, so a handler there cannot hold it. */
function stopsScrolling(e: FormEvent): boolean {
  if (!/^(wheel|touchstart|touchmove)$/.test(e.name)) return false;
  let stops = e.first.includes('prevent');
  t.traverseFast(e.handler, (n) => void (t.isIdentifier(n, { name: 'preventDefault' }) && (stops = true)));
  return stops;
}

function callsImmediate(handler: t.Expression): boolean {
  let found = false;
  t.traverseFast(handler, (n) => void (t.isIdentifier(n, { name: 'stopImmediatePropagation' }) && (found = true)));
  return found;
}

/** The handler as a function written out: what it is called with, and what it does. */
interface Handler {
  param: t.Identifier | null;
  body: t.Statement[];
  async: boolean;
}

const call = (of: string, method: string): t.Statement => t.expressionStatement(t.callExpression(t.memberExpression(t.identifier(of), t.identifier(method)), []));
const leave = (test: t.Expression): t.Statement => t.ifStatement(test, t.returnStatement());

function writtenOut(handler: t.Expression, of: FormComponent, asked: Asked): Handler {
  const h = unwrap(handler);
  if ((t.isArrowFunctionExpression(h) || (t.isFunctionExpression(h) && !h.generator && !freeNames(h).has('arguments'))) && h.params.length <= 1) {
    const body = t.isBlockStatement(h.body) ? h.body.body : [t.expressionStatement(h.body)];
    const [param] = h.params;
    if (!param || t.isIdentifier(param)) return { param: param ?? null, body, async: h.async };
    const event = t.identifier(asked.names.around('event', h));
    return { param: event, body: [t.variableDeclaration('const', [t.variableDeclarator(param as t.LVal, t.identifier(event.name))]), ...body], async: h.async };
  }
  // a function of the component is there; what a member or a prop gives may not be
  const event = asked.names.around('event', h);
  const isThere = t.isIdentifier(h) && of.names.get(h.name) === 'function';
  const run = isThere ? t.callExpression(h, [t.identifier(event)]) : t.optionalCallExpression(h, [t.identifier(event)], true);
  return { param: t.identifier(event), body: [t.expressionStatement(run)], async: false };
}

/**
 * `(...values) => { first(...values); second(...values); }`, several handlers a reader has put together, as those: each of them
 * is known to take one value at most, so there is one to pass on.
 */
function eachOf(handler: t.Expression, of: FormComponent): t.Expression[] {
  if (!t.isArrowFunctionExpression(handler) || !t.isBlockStatement(handler.body)) return [handler];
  const [values, ...others] = handler.params;
  if (!t.isRestElement(values) || !t.isIdentifier(values.argument) || others.length) return [handler];
  const { name } = values.argument;
  const all = handler.body.body.map((s) => {
    const run = t.isExpressionStatement(s) && t.isCallExpression(s.expression) ? s.expression : null;
    if (!run || run.arguments.length !== 1 || !t.isSpreadElement(run.arguments[0]) || !t.isIdentifier(run.arguments[0].argument, { name })) return null;
    const callee = unwrap(run.callee);
    const fn = t.isIdentifier(callee) ? of.steps.find((x) => x.kind === 'function' && x.name === callee.name) : callee;
    const params = fn && 'node' in fn ? fn.node.params : fn && t.isFunction(fn as t.Node) ? (fn as t.Function).params : null;
    return params && params.length <= 1 && !t.isRestElement(params[0]) ? (callee as t.Expression) : null;
  });
  return all.every((f) => f !== null) ? all : [handler];
}

/** The handler with the framework's modifiers in it, in the order they run. */
function withModifiers(e: FormEvent, onceGuard: () => (event: string) => t.Statement[], of: FormComponent, asked: Asked): t.Expression {
  if (!e.first.length) return e.handler;
  const h = writtenOut(e.handler, of, asked);
  const event = h.param?.name ?? asked.names.around('event', e.handler);
  const first = e.first.flatMap((m): t.Statement[] => {
    switch (m) {
      case 'stop':
        return [call(event, 'stopPropagation')];
      case 'prevent':
        return [call(event, 'preventDefault')];
      case 'self':
        return [leave(t.binaryExpression('!==', t.memberExpression(t.identifier(event), t.identifier('target')), t.memberExpression(t.identifier(event), t.identifier('currentTarget'))))];
      case 'once':
        return onceGuard()(event);
    }
  });
  const fn = t.arrowFunctionExpression(first.length || h.param ? [h.param ?? t.identifier(event)] : [], t.blockStatement([...first, ...h.body]));
  fn.async = h.async;
  return fn;
}

/**
 * Several handlers of one event as one, in their order. Each of the browser's listeners runs whatever the others do, so a
 * `return` may not leave more than its own: the conditions a handler starts with become an `if` around the rest of it.
 */
function together(handlers: readonly t.Expression[], of: FormComponent, asked: Asked): t.Expression {
  const [only] = handlers;
  if (handlers.length === 1) return only!;
  const event = asked.names.around('event', ...handlers);
  let used = false;
  const body = handlers.flatMap((handler): t.Statement[] => {
    const h = writtenOut(copy(handler), of, asked);
    if (h.param) {
      used = true;
      h.body = renameFree(t.blockStatement(h.body), h.param.name, event).body;
    }
    if (h.async) return [started(h.body, true)];
    const tests: t.Expression[] = [];
    let rest = h.body;
    for (let [s] = rest; t.isIfStatement(s) && !s.alternate && isBareReturn(s.consequent); [s] = rest) {
      tests.push(negated(s.test));
      rest = rest.slice(1);
    }
    // a `return` further in leaves its own handler and nothing else
    const own = rest.some(returns) ? [started(rest, false)] : tests.length === 0 && rest.some((s) => t.isDeclaration(s)) ? [t.blockStatement(rest)] : rest;
    if (!tests.length) return own;
    return [t.ifStatement(tests.reduce((a, b) => t.logicalExpression('&&', a, b)), t.blockStatement(own))];
  });
  return t.arrowFunctionExpression(used ? [t.identifier(event)] : [], t.blockStatement(body));
}

const isBareReturn = (s: t.Statement): boolean => (t.isBlockStatement(s) ? s.body.length === 1 && isBareReturn(s.body[0]!) : t.isReturnStatement(s) && !s.argument);

function started(body: t.Statement[], async: boolean): t.Statement {
  const run = t.callExpression(t.arrowFunctionExpression([], t.blockStatement(body), async), []);
  return t.expressionStatement(async ? t.unaryExpression('void', run) : run);
}

function returns(node: t.Node): boolean {
  if (t.isReturnStatement(node)) return true;
  if (t.isFunction(node)) return false;
  return (t.VISITOR_KEYS[node.type] ?? []).some((key) => {
    const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null>)[key];
    return (Array.isArray(child) ? child : [child]).some((x) => x && returns(x));
  });
}

/** Refs that remember a handler has run. */
class OnceOnly {
  private readonly made: { name: string; rows: boolean }[] = [];

  constructor(
    private readonly of: FormComponent,
    private readonly asked: Asked,
  ) {}

  /** `alone`: there is only ever one such element; otherwise each one is remembered by itself. */
  guard(alone: boolean): (event: string) => t.Statement[] {
    const name = this.asked.names.fresh(alone ? 'done' : 'doneOn');
    this.made.push({ name, rows: !alone });
    const held = t.memberExpression(t.identifier(name), t.identifier('current'));
    if (alone) return () => [leave(held), t.expressionStatement(t.assignmentExpression('=', copy(held), t.booleanLiteral(true)))];
    const on = (event: string): t.Expression => t.memberExpression(t.identifier(event), t.identifier('currentTarget'));
    const ask = (method: string, event: string): t.Expression => t.callExpression(t.memberExpression(copy(held), t.identifier(method)), [on(event)]);
    return (event) => [leave(ask('has', event)), t.expressionStatement(ask('add', event))];
  }

  declare(): void {
    for (const { name, rows } of this.made) {
      const init = rows ? t.newExpression(t.identifier('WeakSet'), []) : t.booleanLiteral(false);
      if (rows) (init as t.NewExpression).typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier('EventTarget'))]);
      this.of.steps.push({ kind: 'box', name, init, type: null, at: this.of.at });
      this.of.names.set(name, 'box');
    }
  }
}
