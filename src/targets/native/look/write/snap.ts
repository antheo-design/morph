import * as t from '@babel/types';
import { traverse } from '../../../../analyzer/parse.js';
import type { NativeContext } from '../../plan.js';
import { jsxNameOf, renameElement } from '../../tree.js';
import { SCROLLS } from './sticky.js';

/** The attributes a box whose stops are measured carries until every pass has said what it is, with the names they get then. */
export const SNAP = { align: 'snapAlign', before: 'snapBefore', after: 'snapAfter', start: 'snapStart', end: 'snapEnd' } as const;
const NAMES: Readonly<Record<string, string>> = { snapAlign: 'align', snapBefore: 'before', snapAfter: 'after', snapStart: 'start', snapEnd: 'end' };

/** `scroll-snap-type` with stops that are measured, written when every element is what it will be: whatever scrolls is drawn by SnapScroll. */
export function writeSnaps(ctx: NativeContext): void {
  traverse(ctx.ast, {
    JSXElement({ node }) {
      const { openingElement } = node;
      const own = openingElement.attributes.filter((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && a.name.name in NAMES);
      if (!own.length) return;
      const name = jsxNameOf(openingElement.name);
      if (!SCROLLS.test(name)) {
        openingElement.attributes = openingElement.attributes.filter((a) => !own.includes(a as t.JSXAttribute));
        ctx.report('native-snap', 'warning', `<${name}> scrolls freely here, because what scrolls is drawn by a component of its own: put a plain box that scrolls around it.`, node);
        return;
      }
      for (const a of own) a.name = t.jsxIdentifier(NAMES[String((a.name as t.JSXIdentifier).name)] ?? '');
      const [first = '', member] = name.split('.');
      const of = member ? t.memberExpression(t.identifier(first), t.identifier(member)) : t.identifier(first);
      renameElement(node, ctx.helper('look-snap', 'SnapScroll'));
      if (name !== 'ScrollView') openingElement.attributes.unshift(t.jsxAttribute(t.jsxIdentifier('of'), t.jsxExpressionContainer(of)));
    },
  });
}
