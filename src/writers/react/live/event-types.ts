import * as t from '@babel/types';
import { inScope } from '../../../form/scope.js';
import type { FormComponent, FormImport, FormNode, FormStep, FormUnit } from '../../../form/types.js';
import { walkCode, walkComponent } from '../../../form/walk.js';

/** What React's own event object has. Anything else is asked of the browser's, which it carries as `nativeEvent`. */
const OWN = new Set(
  ('bubbles cancelable currentTarget defaultPrevented eventPhase isTrusted nativeEvent preventDefault isDefaultPrevented stopPropagation isPropagationStopped persist timeStamp type target detail view ' +
    'altKey button buttons clientX clientY ctrlKey getModifierState metaKey movementX movementY pageX pageY relatedTarget screenX screenY shiftKey charCode code key keyCode locale location repeat which ' +
    'pointerId pressure tangentialPressure tiltX tiltY twist width height pointerType isPrimary changedTouches targetTouches touches deltaMode deltaX deltaY deltaZ dataTransfer clipboardData ' +
    'animationName elapsedTime pseudoElement propertyName').split(' '),
);
/** React's types for the events it hands on, by the browser's. */
const TYPES: Record<string, string> = {
  Event: 'SyntheticEvent', UIEvent: 'UIEvent', MouseEvent: 'MouseEvent', PointerEvent: 'PointerEvent', KeyboardEvent: 'KeyboardEvent', FocusEvent: 'FocusEvent', InputEvent: 'FormEvent', SubmitEvent: 'FormEvent',
  DragEvent: 'DragEvent', ClipboardEvent: 'ClipboardEvent', TouchEvent: 'TouchEvent', WheelEvent: 'WheelEvent', CompositionEvent: 'CompositionEvent', AnimationEvent: 'AnimationEvent', TransitionEvent: 'TransitionEvent',
};

/**
 * A handler in React is called with React's event, not the browser's. Members only the browser's has are read from
 * `nativeEvent`, and what a handler says of its event becomes React's type for it.
 */
export function eventTypes(unit: FormUnit): void {
  for (const c of unit.components) {
    for (const p of c.props) if (/^on[A-Z]/.test(p.name) && p.type) retype(p.type, unit);
    walkComponent(c, { node: (n) => void (n.kind === 'element' && handlersOf(n).forEach((e) => handler(e.handler, e.name, n, unit))) });
    functions(c, unit);
  }
}

type Element = Extract<FormNode, { kind: 'element' }>;

/** The handlers of an element: its events, and those joined with a caller's in an object that is spread on it (`mergeProps({ onChange }, attrs)`). */
function handlersOf(n: Element): { name: string; handler: t.Expression }[] {
  const joined = n.attrs.flatMap((a) => (a.name === '...' && a.value !== true && t.isCallExpression(a.value) ? a.value.arguments : []));
  const inObject = joined.flatMap((o) => (t.isObjectExpression(o) ? o.properties : [])).flatMap((p) => {
    if (!t.isObjectProperty(p) || !t.isIdentifier(p.key) || !/^on[A-Z]/.test(p.key.name) || !t.isExpression(p.value)) return [];
    return [{ name: p.key.name.slice(2).toLowerCase(), handler: p.value }];
  });
  return [...n.events, ...inObject];
}

type FunctionStep = Extract<FormStep, { kind: 'function' }>;

/**
 * Functions of a component that say they take an event get React's, where all that is ever given to them is the event of a
 * handler of its view, or of another such function.
 */
function functions(of: FormComponent, unit: FormUnit): void {
  const asked = of.steps
    .filter((s): s is FunctionStep => s.kind === 'function')
    .flatMap((s) => s.node.params.flatMap((p, i) => (t.isIdentifier(p) && t.isTSTypeAnnotation(p.typeAnnotation) && eventType(p.typeAnnotation.typeAnnotation) ? [{ step: s, at: i, param: p }] : [])));
  if (!asked.length) return;
  const uses = new Map<string, number>();
  walkComponent(of, { name: (n) => void uses.set(n.name, (uses.get(n.name) ?? 0) + 1) });
  // code that has an event of React's, with the names it has it by
  const known: { code: t.Node; events: string[] }[] = [];
  const direct: string[] = [];
  walkComponent(of, {
    node(n) {
      if (n.kind !== 'element') return;
      for (const { handler: h } of handlersOf(n)) {
        if (t.isIdentifier(h)) direct.push(h.name);
        if (t.isFunction(h) && t.isIdentifier(h.params[0])) known.push({ code: h.body, events: [h.params[0].name] });
      }
    },
  });
  const isFine = ({ step, at }: (typeof asked)[number]): boolean => {
    const fine = new Set<t.Node>();
    walkComponent(of, { enter: (n) => void (t.isCallExpression(n) && t.isIdentifier(n.callee, { name: step.name }) && n.arguments.length <= at && fine.add(n)) });
    for (const { code, events } of known) {
      t.traverseFast(code, (n) => {
        if (!t.isCallExpression(n) || !t.isIdentifier(n.callee, { name: step.name })) return;
        const given = n.arguments[at];
        if (t.isIdentifier(given) && events.includes(given.name)) fine.add(n);
      });
    }
    return fine.size + (at === 0 ? direct.filter((n) => n === step.name).length : 0) === uses.get(step.name);
  };
  for (let left = asked; ; ) {
    const next = left.filter(isFine);
    if (!next.length) return;
    for (const { step, param } of next) {
      members(step.node, param.name);
      retype(param.typeAnnotation!, unit);
      known.push({ code: step.node.body, events: [param.name] });
    }
    left = left.filter((a) => !next.includes(a));
  }
}

function eventType(type: t.TSType): boolean {
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && Object.hasOwn(TYPES, type.typeName.name);
}

function handler(e: t.Expression, name: string, n: Element, unit: FormUnit): void {
  if (!t.isArrowFunctionExpression(e) && !t.isFunctionExpression(e)) return;
  const [param] = e.params;
  if (!t.isIdentifier(param)) return;
  members(e, param.name);
  if (param.typeAnnotation) retype(param.typeAnnotation, unit);
  // a field has nothing in it that could be the target instead, and React only gives that one its type
  if (/^(input|textarea|select)$/.test(n.tag) && name !== 'input' && name !== 'change') {
    walkCode(e.body, {
      enter(x, place) {
        if ((t.isMemberExpression(x) || t.isOptionalMemberExpression(x)) && !x.computed && t.isIdentifier(x.object, { name: param.name }) && t.isIdentifier(x.property, { name: 'target' }) && !inScope(place.scope, param.name)) x.property.name = 'currentTarget';
      },
    });
  }
}

function members(fn: t.Function, event: string): void {
  walkCode(fn.body, {
    enter(x, place) {
      if ((!t.isMemberExpression(x) && !t.isOptionalMemberExpression(x)) || x.computed || !t.isIdentifier(x.property) || OWN.has(x.property.name)) return;
      if (t.isIdentifier(x.object, { name: event }) && !inScope(place.scope, event)) x.object = t.memberExpression(t.identifier(event), t.identifier('nativeEvent'));
    },
  });
}

/** `MouseEvent` as `ReactMouseEvent`, which leaves the browser's name to the code that means that one. */
function retype(type: t.Node, unit: FormUnit): void {
  t.traverseFast(type, (n) => {
    if (!t.isTSTypeReference(n) || !t.isIdentifier(n.typeName) || !Object.hasOwn(TYPES, n.typeName.name)) return;
    const imported = TYPES[n.typeName.name]!;
    const known = unit.imports.find((i) => i.from === 'react' && i.imported === imported);
    const local = known?.local ?? `React${imported}`;
    if (!known) unit.imports.push({ from: 'react', imported, local, typeOnly: true } satisfies FormImport);
    n.typeName = t.identifier(local);
  });
}
