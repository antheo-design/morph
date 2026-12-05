import * as t from '@babel/types';
import type { ComponentIR, ElementNode, TNode } from '../../ir/model.js';
import { unwrap } from '../../ir/lower.js';
import { handleMemberNames, passesHandle, passesHandleEach } from '../shared/handles.js';

/**
 * A forwarded ref put on one of several child components, each in its own branch (`if (a) return <A ref={ref}/>;
 * return b ? <B ref={ref}/> : <C ref={ref}/>`), where every way through the markup renders exactly one of them. React's
 * ref.current is the handle of the one rendered now. In Svelte each branch binds the same local (`bind:this={inner}`):
 * the branch that mounts sets it, and the one that goes clears it only while it still holds its own instance, so the
 * local holds the mounted child's exports, as React's ref holds its handle. Each member a parent reaches is exported as
 * a getter (`const m = $derived(inner?.m); export { m }`), read when the parent reads it: the mounted child's function,
 * or undefined when that child's handle has no such member, as `ref.current.m` reads in React.
 */

/** The children the ref is put on, when there are two or more and every way through the markup renders one of them. */
export function branchTargets(comp: ComponentIR): ElementNode[] | null {
  const name = comp.forwardRef;
  if (!name) return null;
  const targets: ElementNode[] = [];
  let other = false;
  const collect = (n: TNode): void => {
    if (n.type === 'element') {
      for (const a of n.attrs) {
        if (a.kind === 'ref' && t.isIdentifier(unwrap(a.expr), { name })) {
          if (n.component) targets.push(n);
          else other = true;
        }
        if (a.kind === 'slotProp') a.children.forEach(collect);
      }
    }
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(collect);
  };
  collect(comp.template);
  if (other || targets.length < 2 || scriptReads(comp, name)) return null;
  // the same children by the shared rule (the ref read nowhere else in the markup either)
  const each = passesHandleEach(comp);
  if (!each || each.length !== targets.length || !each.every((n) => targets.includes(n))) return null;
  const set = new Set<TNode>(targets);
  // exactly one target on every way through: an if needs an else, and each branch reaches one
  const count = (n: TNode): number | null => {
    if (set.has(n)) return 1;
    if (n.type === 'element') {
      // markup handed to a child as a prop renders when the child decides
      if (n.attrs.some((a) => a.kind === 'slotProp' && a.children.some((c) => containsTarget(c, set)))) return null;
      return sumOf(n.children);
    }
    if (n.type === 'fragment' || n.type === 'keyed') return sumOf(n.children);
    if (n.type === 'if') {
      // with no else, the way through that renders nothing must hold no target either
      if (n.branches[n.branches.length - 1]?.test !== null) return n.branches.some((b) => b.children.some((c) => containsTarget(c, set))) ? null : 0;
      const counts = n.branches.map((b) => sumOf(b.children));
      const [first] = counts;
      return first !== undefined && counts.every((c) => c === first) ? first : null;
    }
    // a loop, a slot, a value: the target is not inside it (collect found it elsewhere), or it is and the count is unknown
    return containsTarget(n, set) ? null : 0;
  };
  const sumOf = (kids: TNode[]): number | null => {
    let total = 0;
    for (const k of kids) {
      const c = count(k);
      if (c === null) return null;
      total += c;
    }
    return total;
  };
  return count(comp.template) === 1 ? targets : null;
}

/** Whether the component's own code reads the forwarded ref (it would then hold this component's exports, not React's). */
function scriptReads(comp: ComponentIR, name: string): boolean {
  let found = false;
  for (const item of comp.items) {
    for (const value of Object.values(item)) {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (!t.isNode(v)) continue;
        t.traverseFast(v, (n) => {
          if (t.isIdentifier(n) && comp.refs.get(n) === name) found = true;
        });
      }
    }
  }
  return found;
}

function containsTarget(n: TNode, set: Set<TNode>): boolean {
  if (set.has(n)) return true;
  if (n.type === 'element' && n.attrs.some((a) => a.kind === 'slotProp' && a.children.some((c) => containsTarget(c, set)))) return true;
  const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
  return kids.some((k) => containsTarget(k, set));
}

/**
 * The members a parent's ref reaches on a component: its own handle's (see handleMemberNames), or, when it passes its
 * ref on to one of several branch children, every member any of them has. Null when any of them is not known.
 */
export function reachedMembers(comp: ComponentIR, childOf: (c: ComponentIR, tag: string) => ComponentIR | null, depth = 0): { name: string; fn: boolean }[] | null {
  const own = handleMemberNames(comp, childOf);
  if (own) return own;
  if (depth > 4 || passesHandle(comp)) return null;
  const targets = branchTargets(comp);
  if (!targets) return null;
  const all = new Map<string, boolean>();
  for (const target of targets) {
    const child = childOf(comp, target.tag);
    const members = child ? reachedMembers(child, childOf, depth + 1) : null;
    if (!members) return null;
    for (const m of members) all.set(m.name, (all.get(m.name) ?? true) && m.fn);
  }
  return [...all].map(([name, fn]) => ({ name, fn }));
}

/** For each member, whether every target's exports have it (read plainly) or only some (read behind an `in` test). */
export function membersInEvery(comp: ComponentIR, childOf: (c: ComponentIR, tag: string) => ComponentIR | null): Map<string, boolean> | null {
  const targets = branchTargets(comp);
  if (!targets) return null;
  const sets: Set<string>[] = [];
  for (const target of targets) {
    const child = childOf(comp, target.tag);
    const members = child ? reachedMembers(child, childOf) : null;
    if (!members) return null;
    sets.push(new Set(members.map((m) => m.name)));
  }
  const out = new Map<string, boolean>();
  for (const s of sets) for (const name of s) out.set(name, sets.every((x) => x.has(name)));
  return out;
}
