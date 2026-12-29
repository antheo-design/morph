import * as t from '@babel/types';
import type { FunctionIR } from './model.js';

/**
 * Whether code reads something live of a hook's result that is kept whole (`counter.count` or all of `counter`, after
 * `const counter = useCounter()`). The name itself holds one object for the component's whole life; its members change.
 */
export function readsLiveMember(node: t.Node, ir: FunctionIR): boolean {
  const live = (n: t.Node): string[] | undefined => (t.isIdentifier(n) ? ir.bindings.get(ir.refs.get(n) ?? '')?.hookReactiveMembers : undefined);
  const settled = new Set<t.Node>();
  let found = false;
  t.traverseFast(node, (n) => {
    if (found) return;
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property)) {
      const members = live(n.object);
      if (!members) return;
      settled.add(n.object);
      found = members.includes(n.property.name);
    } else if (!settled.has(n)) found = !!live(n);
  });
  return found;
}
