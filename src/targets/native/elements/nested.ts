import * as t from '@babel/types';
import type { NativeConversion } from '../plan.js';
import { isPressedPart, sdkPartOf } from '../libraries/ui-sdk.js';
import { attributeOf, type FileView, type SourceElement, valueOfAttribute, viewOf } from './file.js';
import { handlerFacts } from './handlers.js';
import { shownIn } from './shows.js';
import { tagRule } from './tags.js';

/**
 * Presses inside presses. A click on a button in a clickable card runs both handlers on the web, the button's first; a
 * phone gives the press to the innermost element only. This finds, over the whole conversion, which elements have to
 * pass a press on and which have to hear one from inside.
 */
export interface NestedPresses {
  /** elements with a press that an element around them has to hear of */
  passOn: ReadonlySet<t.Node>;
  /** clickable elements that must hear presses made on what is inside them */
  hear: ReadonlySet<t.Node>;
  /** clickable elements with other controls inside: a screen reader must reach those one by one */
  hold: ReadonlySet<t.Node>;
}

/** A pressable element in some markup. */
interface Pressed {
  element: SourceElement;
  /** a press on it does not get out: it, or something around it, stops it */
  stopped: boolean;
  /** it stops presses itself */
  stops: boolean;
}

const PRESSED = new Set(['button', 'link', 'summary', 'label', 'input', 'select']);

const found = new WeakMap<NativeConversion, NestedPresses>();

export function nestedPresses(conversion: NativeConversion): NestedPresses {
  let nested = found.get(conversion);
  if (!nested) found.set(conversion, (nested = search(conversion)));
  return nested;
}

function search(conversion: NativeConversion): NestedPresses {
  const passOn = new Set<t.Node>();
  const hear = new Set<t.Node>();
  const hold = new Set<t.Node>();
  const views = [...conversion.files.values()].map(viewOf);

  /** elements that stop a press, inside an element that hears presses: they must hear them too, or it would pass them by */
  const between = new Set<t.Node>();

  const pressed = (view: FileView, root: t.Node, visited: Set<t.Node>, stopped: boolean): Pressed[] => {
    if (visited.has(root)) return [];
    visited.add(root);
    const out: Pressed[] = [];
    const visit = (node: t.Node, inside: boolean): void => {
      let quiet = inside;
      const element = t.isJSXElement(node) ? view.element(node) : null;
      if (element?.tag) {
        const press = attributeOf(element.node, 'onClick');
        // a file field that is only opened by code is not there to be pressed
        if (press || (PRESSED.has(tagRule(element.tag)?.kind ?? '') && !shownIn(view).factsOf(element).unseen && !attributeOf(element.node, 'hidden'))) {
          const stops = !!press && handlerFacts(view, valueOfAttribute(press), element.scope).stops;
          quiet ||= stops;
          out.push({ element, stopped: quiet, stops });
        }
      } else if (element) {
        const part = sdkPartOf(view, element);
        if (part && isPressedPart(part, element)) {
          const press = attributeOf(element.node, 'onClick');
          const stops = !!press && handlerFacts(view, valueOfAttribute(press), element.scope).stops;
          quiet ||= stops;
          out.push({ element, stopped: quiet, stops });
        }
        const fn = part ? null : shownIn(view).functionOf(element.name, element.scope);
        if (fn) out.push(...pressed(fn.view, fn.node, visited, quiet));
      }
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, key);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, quiet);
      }
    };
    visit(root, stopped);
    return out;
  };

  const settle = (outer: SourceElement, inner: Pressed[]): void => {
    const others = inner.filter(({ element }) => element.node !== outer.node);
    if (!others.length) return;
    hold.add(outer.node);
    const heard = others.filter(({ stopped }) => !stopped);
    if (!heard.length) return;
    hear.add(outer.node);
    for (const { element } of heard) passOn.add(element.node);
    for (const { element, stops } of others) if (stops) between.add(element.node);
  };

  for (const view of views) {
    for (const element of view.elements) {
      if (element.tag && attributeOf(element.node, 'onClick')) {
        const inside = element.node.children.flatMap((child) => pressed(view, child, new Set(), false));
        settle(element, inside);
      } else if (!element.tag && element.node.children.length) {
        // a part takes the presses inside it by itself: what is inside only has to let them out
        const part = sdkPartOf(view, element);
        if (part && (attributeOf(element.node, 'onClick') || part.hearsClicks())) {
          for (const { element: inner, stopped } of element.node.children.flatMap((child) => pressed(view, child, new Set(), false))) if (!stopped && inner.tag) passOn.add(inner.node);
        }
        // `<Card onClick={open}><button/></Card>`, where Card has its children inside the element it makes clickable
        const fn = shownIn(view).functionOf(element.name, element.scope);
        if (!fn) continue;
        const around = fn.view.elements.filter((e) => e.tag && attributeOf(e.node, 'onClick') && isWithin(e.path, fn.node) && holdsChildren(e.node));
        if (!around.length) continue;
        const inside = element.node.children.flatMap((child) => pressed(view, child, new Set(), false));
        for (const outer of around) settle(outer, inside);
      }
    }
  }
  for (const node of between) if (hold.has(node)) hear.add(node);
  return { passOn, hear, hold };
}

function isWithin(path: SourceElement['path'], fn: t.Node): boolean {
  return !!path.findParent((p) => p.node === fn);
}

/** Whether `{children}` or `{props.children}` stands inside an element. */
function holdsChildren(node: t.JSXElement): boolean {
  let holds = false;
  t.traverseFast(node, (n) => {
    if (!t.isJSXExpressionContainer(n)) return;
    const { expression } = n;
    if (t.isIdentifier(expression, { name: 'children' }) || (t.isMemberExpression(expression) && t.isIdentifier(expression.property, { name: 'children' }))) holds = true;
  });
  return holds;
}
