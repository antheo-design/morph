import type { DirectiveNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { neutral } from '../../form/calls.js';
import { allNames, freshName } from '../../form/rename.js';
import type { FormEvent } from '../../form/types.js';
import { hyphenate } from './names.js';
import { id, isFunc, isMember, standsAt } from '../../form/live/tree.js';

type First = FormEvent['first'][number];

/** What the modifiers of one `v-on` do, sorted the way Vue applies them. */
export interface Listening {
  /** the DOM event listened to; `click.right` is `contextmenu` */
  event: string;
  capture: boolean;
  passive: boolean;
  first: First[];
  /** checks and actions that stand before the handler, when `first` cannot say them in their order */
  before: (event: string) => t.Statement[];
}

const OPTIONS = new Set(['passive', 'once', 'capture']);
const SYSTEM = ['ctrl', 'shift', 'alt', 'meta'];
const GUARDS = new Set(['stop', 'prevent', 'self', ...SYSTEM, 'exact', 'middle']);
const KEYBOARD = new Set(['keyup', 'keydown', 'keypress']);

/** Vue's short names for keys, and the ones the keyboard event gives in several words, as the event itself names them. */
const KEYS: Record<string, string[]> = {
  esc: ['Escape'],
  space: [' '],
  up: ['ArrowUp'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  down: ['ArrowDown'],
  delete: ['Delete', 'Backspace'],
  ...Object.fromEntries(
    'Enter Tab Escape Backspace ArrowUp ArrowDown ArrowLeft ArrowRight Home End PageUp PageDown Insert CapsLock Shift Control Alt Meta ContextMenu F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12'.split(' ').map((k) => [hyphenate(k), [k]]),
  ),
};

/**
 * Sorts modifiers as Vue's compiler does. `once`, `capture` and `passive` are options of the listener. Keys are asked
 * first, then the others in the order they are written. On an event that is not a keyboard's, names of keys mean nothing.
 * `inline`: every guard is written into the handler, for a component, whose events have no `first` of the browser's kind.
 */
export function listening(event: string, modifiers: string[], inline = false): Listening {
  const keyboard = KEYBOARD.has(event.toLowerCase());
  const guards: string[] = [];
  const keys: string[] = [];
  for (const m of modifiers) {
    if (OPTIONS.has(m)) continue;
    if (m === 'left' || m === 'right') (keyboard ? keys : guards).push(m);
    else (GUARDS.has(m) ? guards : keys).push(m);
  }
  const heard = event === 'click' && guards.includes('right') ? 'contextmenu' : event === 'click' && guards.includes('middle') ? 'mouseup' : event;
  const asked = keyboard ? keys : [];
  const simple = !inline && asked.length === 0 && guards.every((g) => g === 'stop' || g === 'prevent' || g === 'self');
  // the listener is taken off at the first event it hears, before any guard is asked
  const first: First[] = [...(modifiers.includes('once') ? (['once'] as const) : []), ...(simple ? (guards as First[]) : [])];
  return {
    event: heard,
    capture: modifiers.includes('capture'),
    passive: modifiers.includes('passive'),
    first,
    before: (e) => (simple ? [] : [...keyCheck(asked, e), ...guards.flatMap((g) => guard(g, guards, e))]),
  };
}

const leave = (test: t.Expression): t.Statement => t.ifStatement(test, t.returnStatement());
const of = (e: string, name: string): t.MemberExpression => t.memberExpression(id(e), t.identifier(name));

function keyCheck(keys: string[], e: string): t.Statement[] {
  if (!keys.length) return [];
  const isNot = keys.flatMap((k): t.Expression[] => {
    const known = KEYS[k];
    if (known) return known.map((name) => t.binaryExpression('!==', of(e, 'key'), t.stringLiteral(name)));
    // Vue compares names in small letters with hyphens: `.a` hears `a` and `A`
    const small = t.callExpression(t.memberExpression(of(e, 'key'), t.identifier('toLowerCase')), []);
    return [t.binaryExpression('!==', small, t.stringLiteral(k.replace(/-/g, '')))];
  });
  return [leave(isNot.reduce((a, b) => t.logicalExpression('&&', a, b)))];
}

function guard(name: string, all: string[], e: string): t.Statement[] {
  const does = (method: string): t.Statement => t.expressionStatement(t.callExpression(of(e, method), []));
  const button = (n: number): t.Statement => leave(t.logicalExpression('&&', t.binaryExpression('in', t.stringLiteral('button'), id(e)), t.binaryExpression('!==', of(e, 'button'), t.numericLiteral(n))));
  switch (name) {
    case 'stop':
      return [does('stopPropagation')];
    case 'prevent':
      return [does('preventDefault')];
    case 'self':
      return [leave(t.binaryExpression('!==', of(e, 'target'), of(e, 'currentTarget')))];
    case 'left':
      return [button(0)];
    case 'middle':
      return [button(1)];
    case 'right':
      return [button(2)];
    case 'exact': {
      const others = SYSTEM.filter((m) => !all.includes(m)).map((m): t.Expression => of(e, `${m}Key`));
      return others.length ? [leave(others.reduce((a, b) => t.logicalExpression('||', a, b)))] : [];
    }
    default:
      return [leave(t.unaryExpression('!', of(e, `${name}Key`)))];
  }
}

export function modifiersOf(d: DirectiveNode): string[] {
  return d.modifiers.map((m) => m.content);
}

/** Whether Vue calls this as a function, and does not run it as a statement: a name, a chain of members, a function. */
export function isHandler(node: t.Expression): boolean {
  if (isFunc(node) || t.isIdentifier(node)) return true;
  if (t.isTSNonNullExpression(node) || t.isTSAsExpression(node)) return isHandler(node.expression);
  return isMember(node) && (isHandler(node.object) || t.isThisExpression(node.object));
}

/** Puts statements before a handler, which becomes a function of the event. */
export function withBefore(handler: t.Expression, before: (event: string) => t.Statement[], taken: ReadonlySet<string>): t.Expression {
  const [param] = isFunc(handler) ? handler.params : [];
  const name = t.isIdentifier(param) ? param.name : freshName('event', new Set([...allNames(handler), ...taken]));
  const checks = before(name);
  if (!checks.length) return handler;
  if (isFunc(handler) && !handler.async && !handler.generator && handler.params.length <= 1 && (!param || t.isIdentifier(param))) {
    const body = t.isBlockStatement(handler.body) ? handler.body.body : [t.expressionStatement(handler.body)];
    return standsAt(t.arrowFunctionExpression(param ? [param] : [t.identifier(name)], t.blockStatement([...checks, ...body])), handler);
  }
  return standsAt(t.arrowFunctionExpression([t.identifier(name)], t.blockStatement([...checks, t.expressionStatement(t.callExpression(handler, [t.identifier(name)]))])), handler);
}

/** `event.target.value` and the other things a form field says, for the handlers Vue writes itself. */
export function targetOf(event: string, property: string): t.MemberExpression {
  return t.memberExpression(of(event, 'target'), t.identifier(property));
}

export function notWhileComposing(event: string): t.Statement {
  return leave(neutral('composing', id(event)));
}
