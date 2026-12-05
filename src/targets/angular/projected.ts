import * as t from '@babel/types';
import type { ComponentIR, TNode } from '../../ir/model.js';

/**
 * Whether a component's template renders a node prop's slot only inside a branch whose test reads that prop
 * (`{header !== undefined && <div>{header}</div>}`). A parent's markup projected into it leaves the input unset, so on
 * Angular that test is false and the projected content is never rendered: whole pieces of the page are missing, a wrong
 * render rather than a difference (see the `angular-projected-read` error). Returns the test as written, or null.
 */
export function slotGuardedByProp(comp: ComponentIR, key: string): t.Expression | null {
  const prop = comp.props.find((p) => p.key === key);
  if (!prop) return null;
  const readsProp = (e: t.Node): boolean => {
    let found = false;
    t.traverseFast(e, (x) => {
      if (t.isIdentifier(x, { name: prop.local })) found = true;
    });
    return found;
  };
  const holdsSlot = (nodes: TNode[]): boolean =>
    nodes.some((n) => {
      if (n.type === 'slot') return n.prop === key || holdsSlot(n.fallback);
      if (n.type === 'element') return holdsSlot(n.children) || n.attrs.some((a) => a.kind === 'slotProp' && holdsSlot(a.children));
      if (n.type === 'if') return n.branches.some((b) => holdsSlot(b.children));
      if (n.type === 'for' || n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') return holdsSlot(n.children);
      return false;
    });
  let guard: t.Expression | null = null;
  const visit = (nodes: TNode[]): void => {
    for (const n of nodes) {
      if (guard) return;
      if (n.type === 'if') {
        n.branches.forEach((b, i) => {
          if (guard || !holdsSlot(b.children)) return;
          // the branch's own test, or a test before it that must be false for it to show
          const tests = n.branches.slice(0, i + 1).flatMap((x) => (x.test ? [x.test] : []));
          const reading = tests.find(readsProp);
          if (reading) guard = reading;
        });
        for (const b of n.branches) visit(b.children);
      } else if (n.type === 'element') {
        visit(n.children);
        for (const a of n.attrs) if (a.kind === 'slotProp') visit(a.children);
      } else if (n.type === 'slot') visit(n.fallback);
      else if (n.type === 'for' || n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') visit(n.children);
    }
  };
  visit([comp.template, ...comp.fragments.map((f) => f.template)]);
  return guard;
}
