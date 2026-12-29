import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { behind } from './behind.js';
import type { NativeConversion } from '../plan.js';
import { attributeName, attributeOf, bare, valueOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import { foundBy } from './found.js';
import { memberName, objectOf } from './nodes.js';
import { forgetNames, reached } from './reach.js';
import { isSvgPart, SVG_TAGS } from './svg.js';

/**
 * Listeners that code puts on elements of the project: `box.addEventListener('scroll', place)`. The element gets the prop for
 * the event, which tells the listeners (native-runtime/element-heard.ts), so that the code around stays as it is and every
 * later pass sees a handler like any other.
 */

/** The prop React has for an event of an element, where a finger, a field or a scroll view sends it. */
const PROPS: Readonly<Record<string, string>> = {
  scroll: 'onScroll', click: 'onClick', dblclick: 'onDoubleClick', contextmenu: 'onContextMenu',
  pointerdown: 'onPointerDown', pointermove: 'onPointerMove', pointerup: 'onPointerUp', pointercancel: 'onPointerCancel',
  mousedown: 'onMouseDown', mousemove: 'onMouseMove', mouseup: 'onMouseUp',
  touchstart: 'onTouchStart', touchmove: 'onTouchMove', touchend: 'onTouchEnd', touchcancel: 'onTouchCancel',
};

/** Tags with an event target of their own in the output, or none. */
const HAS_OWN = /^(?:canvas|video|audio|img|iframe|option|select|input|textarea)$/;

interface Listening {
  view: FileView;
  path: NodePath<t.CallExpression> | NodePath<t.OptionalCallExpression>;
  adds: boolean;
  type: string;
  of: t.Expression;
  elements: readonly SourceElement[];
}

/** Takes over the listeners of a conversion: a hook of its own file listens to the element it is given a ref of. Runs before any pass has looked at the handlers. */
export function takeListeners(conversion: NativeConversion): void {
  const found: Listening[] = [];
  for (const ctx of conversion.files.values()) {
    if (!/\.addEventListener\b/.test(ctx.code)) continue;
    const view = viewOf(ctx);
    view.program.traverse({
      'CallExpression|OptionalCallExpression': (path: NodePath): void => {
        const one = listeningOf(view, path);
        if (one) found.push(one);
      },
    });
  }
  if (!found.length) return;
  // what is taken off has to have been put on here
  const added = found.filter(({ adds }) => adds);
  const taken = found.filter((one) => one.adds || one.elements.every((e) => added.some((other) => other.type === one.type && other.elements.includes(e))));
  const told = new Map<SourceElement, Set<string>>();
  for (const { view, path, adds, type, of, elements } of taken) {
    const [, ...rest] = path.node.arguments;
    path.replaceWith(t.callExpression(t.identifier(view.ctx.helper('element-heard', adds ? 'listen' : 'unlisten')), [t.cloneNode(of), t.stringLiteral(type), ...rest]));
    for (const element of elements) told.set(element, (told.get(element) ?? new Set()).add(PROPS[type] ?? ''));
  }
  for (const [{ node, view }, props] of told) for (const prop of props) tell(view, node, prop);
  for (const view of new Set([...taken.map((one) => one.view), ...[...told.keys()].map((element) => element.view)])) view.program.scope.crawl();
  forgetNames(conversion);
}

/** The elements that are listened to, when each can be told; null when something else can be behind the name. */
function heardOn(view: FileView, of: t.Expression, path: NodePath): readonly SourceElement[] | null {
  const holds = behind(view, of, path);
  const asked = holds.questions.map((one) => foundBy(view, one));
  if (holds.complete && asked.every((one) => one !== null)) return [...new Set([...holds.elements, ...asked.flat()])];
  const anywhere = reached(view, of, path.scope);
  return anywhere.complete ? [...anywhere.elements] : null;
}

function listeningOf(view: FileView, path: NodePath): Listening | null {
  if (!path.isCallExpression() && !path.isOptionalCallExpression()) return null;
  const method = memberName(path.node.callee);
  if (method !== 'addEventListener' && method !== 'removeEventListener') return null;
  const of = objectOf(path.node.callee);
  const [name, listener] = path.node.arguments;
  const type = t.isExpression(name) ? bare(name) : null;
  if (!of || !t.isStringLiteral(type) || !(type.value in PROPS) || !t.isExpression(listener)) return null;
  if (t.isIdentifier(of) && !path.scope.hasBinding(of.name, true)) return null;
  const elements = heardOn(view, of, path);
  const canHear = (element: SourceElement): boolean => element.tag !== null && !HAS_OWN.test(element.tag) && !SVG_TAGS.has(element.tag) && !isSvgPart(element.view, element);
  return elements?.length && elements.every(canHear) ? { view, path, adds: method === 'addEventListener', type: type.value, of, elements } : null;
}

/** `onScroll={tells(own)}`, after everything else the element is given. */
function tell({ ctx }: FileView, node: t.JSXElement, prop: string): void {
  const { attributes } = node.openingElement;
  const own = ownHandler(node, prop);
  const given = attributeOf(node, prop);
  if (given) attributes.splice(attributes.indexOf(given), 1);
  attributes.push(t.jsxAttribute(t.jsxIdentifier(prop), t.jsxExpressionContainer(t.callExpression(t.identifier(ctx.helper('element-heard', 'tells')), own ? [own] : []))));
}

/** The handler an element has for an event already, also from `{...props}`: the last one counts. */
function ownHandler(node: t.JSXElement, prop: string): t.Expression | null {
  for (const attribute of [...node.openingElement.attributes].reverse()) {
    if (t.isJSXSpreadAttribute(attribute)) return t.optionalMemberExpression(t.tsAsExpression(t.cloneNode(attribute.argument), t.tsAnyKeyword()), t.identifier(prop), false, true);
    if (attributeName(attribute) === prop) return valueOfAttribute(attribute);
  }
  return null;
}
