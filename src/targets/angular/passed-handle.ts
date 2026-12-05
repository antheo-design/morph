import * as t from '@babel/types';
import type { ComponentIR, ElementNode, ModuleIR, ScriptItem, TNode } from '../../ir/model.js';
import { unwrap } from '../../ir/lower.js';
import { childComponent, forwardsElement } from '../shared/handles.js';
import { templateExpressions } from '../shared/inline.js';
import type { WebContext } from '../shared/module.js';

/**
 * A forwarded ref put on child components (`<TurnStage ref={ref} />`, or one of several by condition:
 * `if (!layers) return <Single ref={ref} />; return <Stack ref={ref} />`). React's ref then holds the handle of the one
 * child rendered now. An Angular parent's query reaches this component's instance, so the instance passes the
 * handle on: one query per child the ref is put on, and one public getter per member the children's handles have,
 * reading it from the child rendered now (undefined where that child's handle lacks it, as React's would).
 *
 * Exact only when exactly one of those children is rendered whenever this component is (each sits under conditions
 * whose every branch, an else included, renders one; none in a loop, a slot, a presence or another component's
 * markup), the ref is used nowhere else, and each child's handle members are known by name: an object literal's,
 * a typed handle's, or another such pass.
 */
export interface PassedHandle {
  /** the elements the ref is put on */
  readonly targets: ElementNode[];
  /** each target's handle members, by element */
  readonly members: Map<ElementNode, ReadonlySet<string>>;
  /** every member a parent can read, in the order first met */
  readonly names: string[];
}

/** A component the given component renders, found from that component's own module. */
export type ChildOfAny = (parent: ComponentIR, tag: string) => ComponentIR | null;

/** childOfAny over the compiled files: the module the parent component sits in, then its tag there. */
export function childOfAnyIn(mod: ModuleIR, ctx: WebContext): ChildOfAny {
  return (parent, tag) => {
    const home = parent.file === mod.file ? mod : (ctx.moduleOf?.(parent.file) ?? null);
    return home ? childComponent(home, tag, ctx) : null;
  };
}

/** Whether an element carries `ref={name}`. */
function carriesRef(n: ElementNode, name: string): boolean {
  return n.attrs.some((a) => a.kind === 'ref' && t.isIdentifier(unwrap(a.expr), { name }));
}

type Count = 'none' | 'one' | 'bad';

/**
 * The elements the forwarded ref is put on when exactly one of them is rendered whenever the component renders, all
 * of them components; null otherwise.
 */
export function exclusiveTargets(comp: ComponentIR): ElementNode[] | null {
  const name = comp.forwardRef;
  if (!name) return null;
  const targets: ElementNode[] = [];
  // a render helper's markup is written at each call: a ref inside one is not followed
  if (comp.fragments.some((f) => countIn([f.template], name, []) !== 'none')) return null;
  if (countIn([comp.template], name, targets) !== 'one' || !targets.length) return null;
  // the ref is read nowhere but on those elements
  const onTargets = new Set<t.Node>(targets.flatMap((n) => n.attrs.filter((a) => a.kind === 'ref').map((a) => a.expr)));
  const roots: t.Node[] = [...comp.items.flatMap((i) => nodesOf(i)), ...templateExpressions(comp.template).filter((e) => !onTargets.has(e))];
  let read = false;
  for (const root of roots) {
    t.traverseFast(root, (n) => {
      if (t.isIdentifier(n) && comp.refs.get(n) === name) read = true;
    });
  }
  return read ? null : targets;
}

/** The source nodes a script item holds. */
function nodesOf(item: ScriptItem): t.Node[] {
  const out: t.Node[] = [];
  for (const v of Object.values(item)) {
    for (const x of Array.isArray(v) ? v : [v]) if (x && typeof x === 'object' && t.isNode(x)) out.push(x);
  }
  return out;
}

/** How many elements carrying the ref a list of sibling nodes renders: none, exactly one always, or anything else. */
function countIn(nodes: TNode[], name: string, into: ElementNode[]): Count {
  let ones = 0;
  for (const n of nodes) {
    const c = countOne(n, name, into);
    if (c === 'bad') return 'bad';
    if (c === 'one') ones++;
  }
  return ones === 0 ? 'none' : ones === 1 ? 'one' : 'bad';
}

function countOne(n: TNode, name: string, into: ElementNode[]): Count {
  switch (n.type) {
    case 'element': {
      // markup handed to another component is rendered when that component chooses
      for (const a of n.attrs) if (a.kind === 'slotProp' && countIn(a.children, name, []) !== 'none') return 'bad';
      if (carriesRef(n, name)) {
        if (!n.component || n.asChild || countIn(n.children, name, []) !== 'none') return 'bad';
        into.push(n);
        return 'one';
      }
      return countIn(n.children, name, into);
    }
    case 'if': {
      const counts = n.branches.map((b) => countIn(b.children, name, into));
      if (counts.every((c) => c === 'none')) return 'none';
      // every branch renders one, and one of them is the else
      return counts.every((c) => c === 'one') && n.branches.some((b) => b.test === null) ? 'one' : 'bad';
    }
    case 'fragment':
    case 'keyed':
      return countIn(n.children, name, into);
    case 'for':
    case 'presence':
      return countIn(n.children, name, []) === 'none' ? 'none' : 'bad';
    case 'slot':
      return countIn(n.fallback, name, []) === 'none' ? 'none' : 'bad';
    default:
      return 'none';
  }
}

/**
 * The names a parent's ref reads on a component: its handle's members (an object literal's, or a typed handle's), or
 * those of the handles it passes on (see passedHandle). Null when they are not known by name, or when one of them
 * shares its name with a prop or value of the component (its Angular member then has another name).
 */
export function reachedMembers(comp: ComponentIR, childOf: ChildOfAny, ctx: WebContext, depth = 0): ReadonlySet<string> | null {
  if (forwardsElement(comp) || depth > 4) return null;
  const handles = comp.items.filter((i): i is Extract<ScriptItem, { kind: 'handle' | 'expose' }> => i.kind === 'handle' || i.kind === 'expose');
  if (handles.length > 1) return null;
  const [only] = handles;
  let names: string[] | null = null;
  if (only?.kind === 'expose') {
    names = [];
    for (const p of only.object.properties) {
      const key = t.isObjectMember(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null;
      if (key === null) return null;
      names.push(key);
    }
  } else if (only?.kind === 'handle') {
    const type = only.type ?? comp.handleType;
    const typed = only.members || !type ? null : ctx.types.members(type, comp.file);
    names = only.members ? only.members.map((m) => m.name) : typed ? [...typed.keys()] : null;
    if (!names) return null;
  }
  if (names) {
    const taken = (n: string): boolean => !/^[A-Za-z_$][\w$]*$/.test(n) || comp.bindings.has(n) || comp.props.some((p) => p.key === n);
    return names.some(taken) ? null : new Set(names);
  }
  const passed = passedHandle(comp, childOf, ctx, depth + 1);
  return passed ? new Set(passed.names) : null;
}

/** How a component passes a parent's ref on to the handles of the children it puts the ref on, or null. */
export function passedHandle(comp: ComponentIR, childOf: ChildOfAny, ctx: WebContext, depth = 0): PassedHandle | null {
  if (comp.items.some((i) => i.kind === 'handle' || i.kind === 'expose' || i.kind === 'forward')) return null;
  const targets = exclusiveTargets(comp);
  if (!targets) return null;
  const members = new Map<ElementNode, ReadonlySet<string>>();
  const names: string[] = [];
  for (const target of targets) {
    const child = childOf(comp, target.tag);
    const reached = child ? reachedMembers(child, childOf, ctx, depth) : null;
    if (!reached) return null;
    members.set(target, reached);
    for (const n of reached) if (!names.includes(n)) names.push(n);
  }
  return names.length ? { targets, members, names } : null;
}
