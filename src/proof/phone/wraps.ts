import * as t from '@babel/types';
import { asMarkup } from '../../form/names.js';
import type { FormComponent, FormNode } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import { domEvent } from '../../readers/react/attributes.js';
import { type HeldAs, heldAs } from './parts.js';
import { inside } from './press.js';
import type { ComponentNode } from './reduce.js';

/**
 * A phone's file puts parts around an element that a page has no need of: one hands variables down, one draws a gradient
 * behind it, one listens to a drag. None of them is something a page shows. So before anything is compared each gives way
 * to what it holds, and what it was told about that element goes to the element.
 */
export function withoutWraps(own: FormComponent, helper: (name: string) => { file: string; imported: string } | null): void {
  const change = (n: FormNode): void => {
    for (const list of inside(n)) list.forEach(change);
    if (n.kind === 'when' && n.branches.every((b) => b.children.every(isGone)) && n.branches.some((b) => b.children.length)) return become(n, { kind: 'group', children: [], at: n.at });
    if (n.kind !== 'component') return;
    if (isOfSheet(n)) return become(n, { kind: 'group', children: [], at: n.at });
    const from = helper(n.name);
    const held = from && heldAs(from.file, from.imported);
    if (held) give(n, held);
  };
  change(own.view);
  walkComponent(own, { enter: (n) => void asMarkup(n)?.forEach(change) });
}

/** Stands before the DOM name of an event that a wrapper hears for its element, which no prop can be written as. */
export const PAGE_EVENT = '$';

function give(n: ComponentNode, held: HeldAs): void {
  const children = n.slots.filter((s) => s.name === 'children').flatMap((s) => s.children);
  const value = (name: string): t.Expression | null => {
    const found = n.props.find((p) => p.name === name)?.value;
    return found && found !== true ? found : null;
  };
  switch (held.kind) {
    case 'around':
      if (held.setter) children.forEach((c) => withoutSetter(c, setterOf(c)));
      return become(n, { kind: 'group', children, at: n.at });
    case 'value': {
      const shown = value(held.prop);
      return shown ? become(n, { kind: 'value', expr: shown, at: n.at }) : undefined;
    }
    case 'host': {
      const of = value(held.prop);
      const name = of ? nameOf(of) : held.usual;
      if (!name) return;
      const at = n.props.findIndex((p) => p.name === held.prop);
      n.name = name;
      if (held.drops) for (const p of n.props) if (held.drops.has(p.name) || (p.name === 'transform' && p.value !== true && !t.isStringLiteral(p.value))) p.name = 'style';
      if (at < 0) return;
      n.props.splice(at, 1);
      for (const e of [...n.events, ...n.slots, ...(n.motion?.props ?? [])]) if (e.after !== undefined && e.after > at) e.after--;
      return;
    }
    case 'drags': {
      const drag = value('drag');
      const element = only(children);
      if (!element || !t.isObjectExpression(drag) || !drag.properties.every((p) => t.isSpreadElement(p) || (t.isObjectProperty(p) && t.isIdentifier(p.key) && !p.computed && t.isExpression(p.value)))) return;
      const lastSpread = drag.properties.findLastIndex((p) => t.isSpreadElement(p));
      drag.properties.forEach((p, i) => {
        // what is spread on the element stands on the element itself too
        if (!t.isObjectProperty(p)) return;
        const name = (p.key as t.Identifier).name;
        const handler = p.value as t.Expression;
        if (name === 'draggable') element.props.push({ name, value: t.isBooleanLiteral(handler, { value: true }) ? true : handler, at: n.at });
        // Motion has an `onDragStart` of its own
        else element.events.push({ name: PAGE_EVENT + domEvent(name, 'div', undefined).name, handler, capture: false, passive: false, first: [], after: i < lastSpread ? 0 : element.props.length, at: n.at });
      });
      return become(n, { kind: 'group', children, at: n.at });
    }
  }
}

const isGone = (n: FormNode): boolean => n.kind === 'group' && !n.children.length;

/**
 * `<View style={styles.rowBefore} />`: what a style sheet itself puts beside an element (`::before`) has no element on
 * the page. On a phone it needs a box, which shows nothing but looks. A box of the page that is told like this would be
 * missed on the phone's side, never overlooked.
 */
function isOfSheet(n: ComponentNode): boolean {
  if (n.events.length || n.ref || n.motion || n.props.some((p) => !/^(?:style|pointerEvents|key|accessible|aria-hidden)$/.test(p.name))) return false;
  const style = n.props.find((p) => p.name === 'style')?.value;
  if (!style || style === true) return false;
  const [first] = t.isArrayExpression(style) ? style.elements : [style];
  if (!t.isMemberExpression(first) || !t.isIdentifier(first.property) || !/(?:Before|After)\d*$/.test(first.property.name)) return false;
  const isPlain = (x: FormNode): boolean => x.kind === 'text' || isGone(x) || (x.kind === 'component' && !x.events.length && !x.ref && x.slots.every((s) => s.children.every(isPlain)));
  return n.slots.every((s) => s.children.every(isPlain));
}

/** Another node in the place of this one, for whoever holds it. */
function become(n: FormNode, other: FormNode): void {
  for (const key of Object.keys(n)) delete (n as unknown as Record<string, unknown>)[key];
  Object.assign(n, other);
}

const nameOf = (e: t.Expression): string | null => (t.isIdentifier(e) ? e.name : t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.object) && t.isIdentifier(e.property) ? `${e.object.name}.${e.property.name}` : null);

/** The one component among these, also inside a group; null when there is more than that. */
function only(nodes: readonly FormNode[]): ComponentNode | null {
  const [first] = nodes;
  if (nodes.length !== 1 || !first) return null;
  return first.kind === 'component' ? first : first.kind === 'group' ? only(first.children) : null;
}

/** `([held, setHeld]) => …`: the second name. */
function setterOf(n: FormNode): string | null {
  if (n.kind !== 'group') return null;
  for (const { id } of n.locals?.flatMap((l) => l.declarations) ?? []) {
    const set = t.isArrayPattern(id) ? id.elements[1] : null;
    if (t.isIdentifier(set)) return set.name;
  }
  return null;
}

/**
 * Takes out what only tells such a holder yes or no. Who asks it for that keeps the name in the comparison, where nothing
 * of the page answers to it, unless it is a style that asks.
 */
function withoutSetter(n: FormNode, setter: string | null): void {
  if (!setter) return;
  const tells = (e: t.Node): boolean => {
    if (t.isArrowFunctionExpression(e)) return t.isBlockStatement(e.body) ? e.body.body.length > 0 && e.body.body.every((s) => t.isExpressionStatement(s) && isCall(s.expression)) : isCall(e.body);
    return false;
  };
  const isCall = (e: t.Node): boolean => t.isCallExpression(e) && t.isIdentifier(e.callee, { name: setter }) && e.arguments.every((a) => t.isBooleanLiteral(a));
  const go = (x: FormNode): void => {
    if (x.kind === 'component') {
      for (const e of x.events) if (t.isCallExpression(e.handler) && e.handler.arguments.length > 1) e.handler.arguments = e.handler.arguments.filter((a) => !tells(a));
      x.events = x.events.filter((e) => !tells(e.handler));
    }
    if (x.kind === 'group' && x.locals) x.locals = x.locals.filter((l) => !l.declarations.some((d) => t.isArrayPattern(d.id) && t.isIdentifier(d.id.elements[1], { name: setter })));
    for (const list of inside(x)) list.forEach(go);
  };
  go(n);
}
