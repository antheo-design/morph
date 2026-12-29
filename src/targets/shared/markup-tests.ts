import * as t from '@babel/types';
import type { FunctionIR } from '../../ir/model.js';
import { childAt } from '../../ir/walk.js';

/**
 * The places script code only tests whether children were given (`!children`, `children ? a : b`, `if (children)`,
 * `children || !errors?.length` as a test): where each such read sits, so it can be replaced.
 */
export function childrenTests(root: t.Node, ir: FunctionIR, local: string, isRead: (id: t.Identifier) => boolean = (id) => ir.refs.get(id) === local): { holder: object; key: string; index: number | null }[] {
  const out: { holder: object; key: string; index: number | null }[] = [];
  const visit = (n: t.Node, truthy: boolean): void => {
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const test = ((t.isIfStatement(n) || t.isConditionalExpression(n) || t.isWhileStatement(n) || t.isDoWhileStatement(n) || t.isForStatement(n)) && key === 'test') || t.isUnaryExpression(n, { operator: '!' });
      const compared = t.isBinaryExpression(n) && /^[!=]==?$/.test(n.operator) && [n.left, n.right].some((x) => t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' }));
      const inner = test || compared || (t.isLogicalExpression(n) && (truthy || (n.operator === '&&' && key === 'left')));
      const held = childAt(n, key);
      const each = (child: unknown, index: number | null): void => {
        if (!t.isNode(child)) return;
        if (inner && t.isIdentifier(child) && isRead(child)) out.push({ holder: n, key, index });
        else visit(child, inner);
      };
      if (Array.isArray(held)) held.forEach((c: unknown, i) => each(c, i));
      else each(held, null);
    }
  };
  visit(root, false);
  return out;
}
