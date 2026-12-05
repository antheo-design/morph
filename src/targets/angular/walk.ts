import * as t from '@babel/types';

/** One child node of a Babel node: the visitor key it sits under and, in a list, its index. */
export interface ChildNode {
  key: string;
  index: number | null;
  node: t.Node;
}

/** A Babel node's child nodes, in visitor-key order (what `traverseFast` visits, without descending). */
export function childNodes(n: t.Node): ChildNode[] {
  const out: ChildNode[] = [];
  for (const key of t.VISITOR_KEYS[n.type] ?? []) {
    const value: unknown = Reflect.get(n, key);
    if (Array.isArray(value)) value.forEach((c: unknown, index) => t.isNode(c) && out.push({ key, index, node: c }));
    else if (t.isNode(value)) out.push({ key, index: null, node: value });
  }
  return out;
}

/** Puts `f(child)` in place of each child node of `n` (a rewrite from the leaves up when `f` recurses first). */
export function replaceChildren(n: t.Node, f: (child: t.Node) => t.Node): void {
  for (const c of childNodes(n)) {
    const next = f(c.node);
    if (next === c.node) continue;
    const value: unknown = Reflect.get(n, c.key);
    if (c.index !== null && Array.isArray(value)) value[c.index] = next;
    else Reflect.set(n, c.key, next);
  }
}
