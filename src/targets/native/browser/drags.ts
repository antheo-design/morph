import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { attributeName, attributeOf, valueOfAttribute, viewOf } from '../elements/file.js';
import type { NativeContext } from '../plan.js';
import type { BrowserFile } from './file.js';
import { listenerOf } from './listeners.js';

/**
 * A drag that is followed on the window: `onPointerDown` on an element, and listeners for the move and the release that
 * its handler or an effect puts on `window` or `document`. On a phone a finger's events stay with the element it went
 * down on, so that element tells the listeners (native-runtime/browser-drag.ts), and the author's code stays as it is.
 */
interface Drags {
  /** the elements a drag begins on; `holds` when a pointer or a mouse begins it, which no scroll takes away */
  elements: { node: t.JSXElement; holds: boolean; isPressable: boolean }[];
  /** the variable that stands for the window */
  name: string | null;
}

const MOVES = /^(?:pointermove|mousemove|touchmove)$/;
/** The events of a drag that the window is told of. */
export const DRAG = /^(?:pointermove|mousemove|touchmove|pointerup|mouseup|touchend|pointercancel|touchcancel)$/;
const HOLDS = /^on(?:Pointer|Mouse)Down$/;

const found = new WeakMap<NativeContext, Drags>();

/** The drags of a file, from its source: the first call is made before any pass changes it. */
export function dragsOf(ctx: NativeContext): Drags {
  let drags = found.get(ctx);
  if (drags) return drags;
  found.set(ctx, (drags = { elements: [], name: null }));
  if (!/addEventListener/.test(ctx.code)) return drags;
  let follows = false;
  // what follows the mouse and never hears of a release is an effect of the cursor, and no drag
  let ends = /\bon(?:PointerUp|MouseUp|TouchEnd|PointerCancel)\b/.test(ctx.code);
  traverse(ctx.ast, {
    'CallExpression|OptionalCallExpression'(path: NodePath) {
      const listening = listenerOf(path);
      if (listening?.method !== 'addEventListener' || !DRAG.test(listening.type ?? '')) return;
      if (MOVES.test(listening.type ?? '')) follows = true;
      else ends = true;
    },
  });
  if (!follows || !ends) return drags;
  for (const { node } of viewOf(ctx).elements) {
    const host = ctx.plan(node).host;
    const names = node.openingElement.attributes.flatMap((a) => (t.isJSXAttribute(a) ? [attributeName(a)] : []));
    const holds = names.some((name) => HOLDS.test(name));
    if (host && host.from !== 'react-native-svg' && (holds || names.includes('onTouchStart'))) drags.elements.push({ node, holds, isPressable: host.name === 'Pressable' || host.name === 'Button' });
  }
  return drags;
}

/** Whether the listeners of this file for an event are those of a drag that an element of it begins. */
export const followsDrag = (ctx: NativeContext, type: string | null): boolean => DRAG.test(type ?? '') && dragsOf(ctx).elements.length > 0;

/** The variable at the top of the file that stands for the window: `const windowDrag = createWindowDrag();`. */
export function windowDrag(file: BrowserFile): string {
  const drags = dragsOf(file.ctx);
  if (drags.name) return drags.name;
  const name = (drags.name = file.free('windowDrag'));
  file.ctx.prelude.module.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.callExpression(t.identifier(file.ctx.helper('browser-drag', 'createWindowDrag')), []))]));
  return name;
}

/** The elements a drag begins on tell the window: `<View {...windowDrag.held} onTouchStart={…}>`. */
export function placeDrags(file: BrowserFile): void {
  for (const { node, holds, isPressable } of dragsOf(file.ctx).elements) {
    const { attributes } = node.openingElement;
    const told = (): t.MemberExpression => t.memberExpression(t.identifier(windowDrag(file)), t.identifier(holds && !isPressable ? 'held' : 'followed'));
    for (const name of ['onTouchMove', 'onTouchEnd', 'onTouchCancel']) {
      const own = attributeOf(node, name);
      // the element hears of it first, then the window
      if (own) own.value = t.jsxExpressionContainer(t.callExpression(t.identifier(file.ctx.helper('element-pointer', 'each')), [valueOfAttribute(own), t.memberExpression(told(), t.identifier(name))]));
    }
    attributes.unshift(t.jsxSpreadAttribute(told()));
    // a Pressable is let go when the page scrolls, unless it says otherwise
    if (holds && isPressable && !attributeOf(node, 'cancelable')) attributes.push(t.jsxAttribute(t.jsxIdentifier('cancelable'), t.jsxExpressionContainer(t.booleanLiteral(false))), t.jsxAttribute(t.jsxIdentifier('blockNativeResponder')));
  }
}
