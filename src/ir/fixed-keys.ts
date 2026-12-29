import * as t from '@babel/types';
import type { ModuleIR, TNode } from './model.js';

/**
 * A key that is always the same (`[<dt key="name"/>, <dd key="about"/>]`, written because React asks for keys in a list)
 * says nothing on a part that always stands in the same place among the same others: React finds it by its place just as
 * well. It is left out there, so no framework makes a block for it. It stays where it does say something: on the one thing
 * under a condition, on a row, and on what enters and leaves through a presence.
 */
export function dropFixedKeys(mod: ModuleIR): void {
  const isFixed = (key: t.Expression): boolean => t.isStringLiteral(key) || t.isNumericLiteral(key);
  const among = (parts: TNode[]): TNode[] => parts.flatMap((p) => (p.type === 'keyed' && isFixed(p.key) ? among(p.children) : [visit(p)]));
  const visit = (n: TNode): TNode => {
    switch (n.type) {
      case 'element':
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children = among(a.children);
        n.children = among(n.children);
        break;
      case 'fragment':
        n.children = among(n.children);
        break;
      case 'keyed':
      case 'for':
      case 'presence':
        n.children = n.children.length > 1 && n.type !== 'presence' ? among(n.children) : n.children.map(visit);
        break;
      case 'if':
        for (const b of n.branches) b.children = b.children.length > 1 ? among(b.children) : b.children.map(visit);
        break;
      case 'slot':
        n.fallback = n.markup ? n.fallback.map(visit) : among(n.fallback);
        break;
    }
    return n;
  };
  for (const c of mod.components) {
    c.template = visit(c.template);
    for (const f of c.fragments) f.template = visit(f.template);
  }
}
