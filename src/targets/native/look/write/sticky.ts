import * as t from '@babel/types';
import { traverse } from '../../../../analyzer/parse.js';
import type { NativeContext } from '../../plan.js';
import { jsxNameOf, renameElement } from '../../tree.js';

/** The attributes an element carries until every pass has said what it is, with the names they get then. */
export const STICKY = { x: { left: 'stickyLeft', right: 'stickyRight' }, y: { top: 'stickyTop', bottom: 'stickyBottom' }, over: 'stickyOver', up: 'stickyUp', holds: 'stickyHolds' } as const;
const NAMES: Readonly<Record<string, string>> = { stickyLeft: 'left', stickyRight: 'right', stickyTop: 'top', stickyBottom: 'bottom', stickyOver: 'over', stickyUp: 'up' };

/** What takes a ref and one style, so that it can be moved itself: views of React Native, and the boxes of the helpers. */
const HOSTS = /^(?:View|Text|Image|ScrollView|Box|Grid|ScopedText|Filtered|Measured(?:Table|Row|Cell))\d*$/;
/** What Reanimated moves already. */
const MOVES = /^(?:Animated\d*\.(?:View|Text|Image|ScrollView)|Moving(?:View|Text|Image|ScrollView)\d*)$/;
export const SCROLLS = /^(?:(?:Animated\d*\.)?ScrollView|MovingScrollView|MotionScroll)\d*$/;

/**
 * `position: sticky`, written when every element is what it will be: an element that moves itself is one that Reanimated
 * draws by then, and what follows the scroll is the component it became. Anything that moves in a way of its own keeps
 * that, and stands in a box that follows.
 */
export function writeSticky(ctx: NativeContext): void {
  traverse(ctx.ast, {
    JSXElement: {
      exit({ node }) {
        const { openingElement } = node;
        const isOurs = (a: t.Node, name?: string): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && (name ? a.name.name === name : a.name.name in NAMES);
        const [holds] = openingElement.attributes.filter((a) => isOurs(a, STICKY.holds));
        const own = openingElement.attributes.filter((a): a is t.JSXAttribute => isOurs(a));
        if (!holds && !own.length) return;
        openingElement.attributes = openingElement.attributes.filter((a) => a !== holds && !own.includes(a as t.JSXAttribute));
        const name = jsxNameOf(openingElement.name);
        if (holds) {
          if (SCROLLS.test(name)) renameElement(node, ctx.helper('motion-scroll', 'MotionScroll'));
          else ctx.report('native-sticky', 'warning', `What is sticky in <${name}> scrolls away with the rest here, because what scrolls is drawn by a component of its own: put a plain box that scrolls around it.`, node);
        }
        if (!own.length) return;
        for (const a of own) a.name = t.jsxIdentifier(NAMES[String((a.name as t.JSXIdentifier).name)] ?? '');
        const sticky = ctx.helper('look-sticky', 'Sticky');
        const now = jsxNameOf(openingElement.name);
        const moves = MOVES.test(now);
        const isMade = openingElement.attributes.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'of' }));
        if (!isMade && (moves || HOSTS.test(now))) {
          const [first = '', member] = now.split('.');
          const of = member ? t.memberExpression(t.identifier(first), t.identifier(member)) : t.identifier(first);
          const said = [...(now === 'View' ? [] : [t.jsxAttribute(t.jsxIdentifier('of'), t.jsxExpressionContainer(of))]), ...(moves ? [t.jsxAttribute(t.jsxIdentifier('moves'), null)] : [])];
          renameElement(node, sticky);
          openingElement.attributes.push(...said, ...own);
          return;
        }
        const key = openingElement.attributes.find((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' }));
        const inner = t.jsxElement(t.jsxOpeningElement(openingElement.name, openingElement.attributes.filter((a) => a !== key), openingElement.selfClosing), node.closingElement, node.children);
        node.openingElement = t.jsxOpeningElement(t.jsxIdentifier(sticky), [...(key ? [key] : []), ...own]);
        node.closingElement = t.jsxClosingElement(t.jsxIdentifier(sticky));
        node.children = [inner];
      },
    },
  });
}
