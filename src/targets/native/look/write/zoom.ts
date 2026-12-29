import * as t from '@babel/types';
import { traverse } from '../../../../analyzer/parse.js';
import type { NativeContext } from '../../plan.js';
import { givesWay, jsxNameOf } from '../../tree.js';
import { layoutAround } from '../native/box.js';
import type { Reading } from '../native/reading.js';

/** The attribute an element that is zoomed carries until every pass has said what it is. */
export const ZOOM = 'zoomBy';

/** What takes a ref and a style, so that a box around it can have its room. */
const HOSTS = /^(?:(?:View|Text|ScrollView|Pressable|Button|Anchor|Box|Grid|ScopedText|Filtered|Skin|Measured(?:Table|Row|Cell))\d*|Animated\d*\.(?:View|Text|ScrollView))$/;

/** Whether how wide a box is hangs on what is around it or on itself, and not on what is in it: only then the room for it is known. */
export function isWideByItself(r: Reading): boolean {
  if (r.word('width') !== 'auto') return true;
  return layoutAround(r) === 'block' && !/^(?:inline|table)/.test(r.word('display')) && !/^(?:absolute|fixed)$/.test(r.word('position'));
}

/** The attribute with what a box around an element is told, for sizes a phone cannot add up (native/spare.ts). */
export const SPARE = 'spare';

/** An element with sizes a phone cannot add up becomes `Spared`, and stays what it was in that. */
export function writeSpares(ctx: NativeContext): void {
  traverse(ctx.ast, {
    JSXElement: {
      exit({ node }) {
        if (node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: SPARE }))) givesWay(node, jsxNameOf(node.openingElement.name), ctx.helper('look-spare', 'Spared'), 'spared');
      },
    },
  });
}

/** An element with a `zoom` becomes `Zoomed`, written when every element is what it will be, and stays what it was in that (`zoomed`). */
export function writeZooms(ctx: NativeContext): void {
  traverse(ctx.ast, {
    JSXElement: {
      exit({ node }) {
        const { openingElement } = node;
        const by = openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: ZOOM }));
        if (!by) return;
        const name = jsxNameOf(openingElement.name);
        if (!HOSTS.test(name)) {
          openingElement.attributes = openingElement.attributes.filter((a) => a !== by);
          ctx.report('native-style', 'warning', `zoom: <${name}> is as large as without it here, because a component of its own draws it: put a plain box with the zoom around it.`, openingElement);
          return;
        }
        by.name = t.jsxIdentifier('by');
        givesWay(node, name, ctx.helper('look-zoom', 'Zoomed'), 'zoomed');
      },
    },
  });
}
