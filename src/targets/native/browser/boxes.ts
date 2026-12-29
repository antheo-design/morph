import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import type { NativeContext, NodeWrite } from '../plan.js';
import { call, type BrowserFile } from './file.js';

/**
 * Scrolling through a ref. A box that scrolls is a ScrollView, which is asked in other words; an element inside one is
 * brought into view by asking the ones around it, which are found when the app runs.
 */
const found = new WeakMap<NativeContext, NodeWrite[]>();

const SCROLL_VALUES = new Set(['scrollTop', 'scrollLeft']);

export function findBoxes(ctx: NativeContext): void {
  const moves = ctx.writes.filter((write) => {
    const { what, takenBy, element, name, node } = write;
    if (what !== 'scroll' || takenBy !== null) return false;
    const calls = t.isCallExpression(node) || t.isOptionalCallExpression(node);
    if (name === 'scrollIntoView') return calls;
    return !!element?.scroll && ((calls && /^scroll(?:To|By)?$/.test(name ?? '')) || (SCROLL_VALUES.has(name ?? '') && t.isAssignmentExpression(node) && /^[-+]?=$/.test(node.operator)));
  });
  for (const write of moves) write.takenBy = 'browser';
  found.set(ctx, moves);
}

export function convertBoxes(file: BrowserFile): void {
  const moves = found.get(file.ctx);
  if (!moves?.length) return;
  const byNode = new Map(moves.map((m) => [m.node, m]));
  traverse(file.ctx.ast, {
    'AssignmentExpression|CallExpression|OptionalCallExpression'(path) {
      const move = byNode.get(path.node);
      if (!move) return;
      byNode.delete(path.node);
      const { node } = path;
      if (t.isAssignmentExpression(node)) {
        const target = node.left as t.MemberExpression;
        const top = t.isIdentifier(target.property, { name: 'scrollTop' });
        if (node.operator !== '=') {
          const way = node.operator === '-=' ? t.unaryExpression('-', node.right) : node.right;
          path.replaceWith(call(file.use('scroll.by'), target.object, t.objectExpression([t.objectProperty(t.identifier(top ? 'top' : 'left'), way)])));
          return;
        }
        const toEnd = t.isMemberExpression(node.right) && t.isIdentifier(node.right.property, { name: top ? 'scrollHeight' : 'scrollWidth' });
        path.replaceWith(toEnd ? call(file.use('scroll.to-end'), target.object) : call(file.use('scroll.box'), target.object, t.objectExpression([t.objectProperty(t.identifier(top ? 'top' : 'left'), node.right)])));
        return;
      }
      const callee = (node as t.CallExpression).callee as t.MemberExpression;
      const args = (node as t.CallExpression).arguments as t.Expression[];
      if (move.name !== 'scrollIntoView') {
        const [first, second] = args;
        const to = second && t.isExpression(first) ? t.objectExpression([t.objectProperty(t.identifier('left'), first), t.objectProperty(t.identifier('top'), second)]) : first;
        path.replaceWith(call(file.use(move.name === 'scrollBy' ? 'scroll.by' : 'scroll.box'), callee.object, to ?? t.objectExpression([])));
        return;
      }
      path.replaceWith(call(file.use('scroll.into-view'), callee.object, ...args));
    },
  });
}
