import * as t from '@babel/types';
import { asMarkup } from '../../form/names.js';
import type { FormComponent, FormNode } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import { REACHES } from './parts.js';
import type { LeftOut } from './reduce.js';

/**
 * On a page a click goes up through everything around it until a handler stops it. A phone gives a press to one part, and
 * a file has to say which others hear it. So both sides are asked the same question before anything is reduced: how many
 * of the parts around this one hear a press on it too? The answer stands on the part as an attribute of its own.
 */
export type Pressing = {
  /** what this part does with a press; null when it does not listen */
  handler: (n: FormNode) => t.Expression | null;
  /** whether it hears a press on a part inside it, when that part lets it through */
  hears: (n: FormNode) => boolean;
  /** whether it lets a press through at all */
  lets: (handler: t.Expression) => boolean;
};

export function pressesReach(component: FormComponent, how: Pressing): void {
  const go = (node: FormNode, around: number): void => {
    const handler = how.handler(node);
    if (handler && around && how.lets(handler)) {
      const attr = { name: REACHES, value: t.numericLiteral(around), at: node.at };
      if (node.kind === 'element') node.attrs.unshift(attr);
      else if (node.kind === 'component') node.props.unshift(attr);
      if (node.kind === 'element' || node.kind === 'component') for (const e of node.events) if (e.after !== undefined) e.after++;
    }
    const inner = around + (how.hears(node) ? 1 : 0);
    for (const list of inside(node)) for (const n of list) go(n, inner);
  };
  go(component.view, 0);
}

export function inside(node: FormNode): FormNode[][] {
  switch (node.kind) {
    case 'when':
      return node.branches.map((b) => b.children);
    case 'component':
      return node.slots.map((s) => s.children);
    case 'slot':
      return [node.fallback];
    default:
      return 'children' in node ? [node.children] : [];
  }
}

/** The function a handler is, also when it is written by its name. */
export function functionOf(handler: t.Expression, own: FormComponent): t.Function | null {
  if (t.isFunction(handler)) return handler;
  if (!t.isIdentifier(handler)) return null;
  const step = own.steps.find((s) => s.kind === 'function' && s.name === handler.name);
  return step?.kind === 'function' ? step.node : null;
}

const callOn = (n: t.Node | null | undefined, method: RegExp): t.Expression | null => {
  const call = t.isExpressionStatement(n) ? n.expression : n;
  if (!t.isCallExpression(call) && !t.isOptionalCallExpression(call)) return null;
  const { callee } = call;
  const named = t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? callee : null;
  return named && t.isIdentifier(named.property) && !named.computed && method.test(named.property.name) ? (named.object as t.Expression) : null;
};
const STOP = /^stop(Immediate)?Propagation$/;

/** `e.stopPropagation()` among the statements that always run, before anything may return. */
export function alwaysStops(handler: t.Expression, own: FormComponent): boolean {
  const fn = functionOf(handler, own);
  const [event] = fn?.params ?? [];
  if (!fn || !t.isIdentifier(event)) return false;
  const stops = (n: t.Node): boolean => t.isIdentifier(callOn(n, STOP), { name: event.name });
  if (!t.isBlockStatement(fn.body)) return stops(fn.body);
  for (const s of fn.body.body) {
    if (stops(s)) return true;
    let leaves = false;
    t.traverseFast(s, (n) => void (leaves ||= t.isReturnStatement(n) || t.isThrowStatement(n)));
    if (leaves) return false;
  }
  return false;
}

/**
 * Takes out what has nothing to do on a phone: holding on to a finger, which stays with the part it went down on, and
 * stopping a press in a function that always does, which `pressesReach` has already taken into account.
 */
export function withoutPointerCare(own: FormComponent, stopped: ReadonlySet<t.Node>, left: LeftOut): void {
  const holds = (n: t.Node): boolean => callOn(n, /^(set|release)PointerCapture$/) !== null;
  const strip = (body: t.Statement[], event: string | null): t.Statement[] =>
    body.filter((s) => {
      if (holds(s)) return !(left.capture = true);
      return !(event !== null && t.isIdentifier(callOn(s, STOP), { name: event }));
    });
  const stopping: (string | null)[] = [];
  const visit = {
    enter(n: t.Node): void {
      if (t.isFunction(n)) {
        const [event] = n.params;
        const name = stopped.has(n) && t.isIdentifier(event) ? event.name : null;
        stopping.push(name);
        if (t.isArrowFunctionExpression(n) && t.isExpression(n.body) && (holds(n.body) || (name && t.isIdentifier(callOn(n.body, STOP), { name })))) {
          left.capture ||= holds(n.body);
          n.body = t.blockStatement([]);
        }
      } else if (t.isBlockStatement(n)) n.body = strip(n.body, stopping.at(-1) ?? null);
    },
    leave(n: t.Node): void {
      if (t.isFunction(n)) stopping.pop();
    },
  };
  walkComponent(own, visit);
}

/** Every node of a component's markup, also of markup that code holds. */
export function eachMarkup(own: FormComponent, visit: (n: FormNode) => void): void {
  const down = (n: FormNode): void => {
    visit(n);
    for (const list of inside(n)) list.forEach(down);
  };
  down(own.view);
  walkComponent(own, { enter: (n) => void asMarkup(n)?.forEach(down) });
}
