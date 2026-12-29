import * as t from '@babel/types';
import type { FormNode, FormUnit } from '../form/types.js';
import { type Bench, found } from './bench.js';
import type { Link } from './compare.js';
import type { Facts } from './facts.js';
import { bare, eachViewCode } from './forms.js';
import { heldBy } from './local-values.js';
import type { Owner } from './project.js';
import { quote } from './say.js';
import type { Scope } from './scope.js';
import { type Found, OK } from './sheet.js';
import type { Term } from './term.js';
import { holdsFunction, type Touch, touchesOf, touchOf } from './reach.js';
import { Types } from './types.js';

/** A function handed to other code, by the name that code knows it by (`onChange`, `actions.save`). */
export interface Handed {
  as: string;
  code: t.Node;
}

/** Who is handed something, and which functions could run in the same go as the ones it is handed. */
export interface Receiver {
  /** `<Button>`, "whoever reads `Theme`" */
  what: string;
  given: [Handed[], Handed[]];
  /** functions of the component that other code holds and may call in the same go */
  others: [Touch, Touch];
  /** a component of the project, whose own proof knows what it calls in one go, or the hook that gives the functions */
  child: Owner | null;
  /** the React file of `child`, for the types it writes */
  unit?: FormUnit;
  isHook?: true;
}

/** One go of `child` in which it calls `second` after `first` would show `name` to be older in React. */
export interface Claim {
  child: Owner;
  /** `child` is the hook that gives the functions, and whoever calls it is asked */
  ofHook: boolean;
  first: string;
  second: string;
  name: string;
  /** the row the claim belongs to */
  id: string;
  what: string;
}

/** What each side reads, written with the kind of the name (`cell:open`). */
const readOf = (x: Touch, live: boolean): Set<string> => new Set([...[...x.reads].map((n) => `cell:${n}`), ...(live ? x.given : [])]);

/** The functions in a value that is handed over, whole or as members of an object. */
export function functionsIn(raw: t.Node, scope: Scope, as: string, depth = 0): Handed[] {
  const node = bare(raw);
  const inside = (n: t.Node, name = as): Handed[] => functionsIn(n, scope, name, depth + 1);
  if (t.isObjectExpression(node)) {
    return node.properties.flatMap((p): Handed[] => {
      if (t.isSpreadElement(p)) return inside(p.argument);
      const key = !p.computed && t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '?';
      return t.isObjectMethod(p) ? [{ as: `${as}.${key}`, code: p }] : inside(p.value, `${as}.${key}`);
    });
  }
  if (t.isArrayExpression(node)) return node.elements.flatMap((e, i) => (e ? inside(e, `${as}[${i}]`) : []));
  if (t.isConditionalExpression(node)) return [...inside(node.consequent), ...inside(node.alternate)];
  if (t.isIdentifier(node) && depth < 8) {
    const named = scope.lookup(node.name);
    if (named.kind === 'derived') return inside(named.step.value);
    // a name the view gives in a row
    if (named.kind === 'global') return (heldBy(scope).get(node.name) ?? []).flatMap((v) => inside(v));
  }
  return holdsFunction(node, scope) ? [{ as, code: node }] : [];
}

/** The functions the components among some nodes are given. */
function givenTo(nodes: readonly FormNode[], scope: Scope): t.Node[] {
  const out: t.Node[] = [];
  eachViewCode(nodes, (code, use) => {
    if (use.node.kind === 'component' && (use.kind === 'attr' || use.kind === 'event') && holdsFunction(code, scope)) out.push(code);
  });
  return out;
}

/** The handlers of the elements among some nodes: an event that hits one goes on to what is around it. */
function handlersIn(nodes: readonly FormNode[]): t.Node[] {
  const out: t.Node[] = [];
  eachViewCode(nodes, (code, use) => void (use.kind === 'event' && use.node.kind === 'element' && out.push(code)));
  return out;
}

/** Functions other code holds: on a ref, in a context, given back by a hook. `but` is left out. */
function heldElsewhere(scope: Scope, but: t.Node | null): t.Node[] {
  const out = scope.steps.flatMap((s): t.Node[] => (s.kind === 'expose' ? [s.members] : s.kind === 'provide' ? [s.value] : s.kind === 'hook' ? [s.call] : []));
  if ('returns' in scope.of && scope.of.returns) out.push(scope.of.returns);
  return out.filter((c) => c !== but && holdsFunction(c, scope));
}

type ComponentNode = Extract<FormNode, { kind: 'component' }>;

/** Notes for the functions in values that are handed over what the type written for them in the React file says of whoever calls them. */
export function asTyped({ comparer }: Bench, to: 'component' | 'context', type: t.TSType | null, unit: FormUnit, ...values: Term[]): void {
  if (!type) return;
  const types = new Types(unit);
  for (const v of values) types.functionsIn(v, type, (fn, says) => void comparer.typed.set(to === 'context' ? fn.node : fn.id, says));
}

/** A component in the view: it calls its functions in its own events and effects, and so do those around and inside it. */
export function componentReceiver(b: Bench, x: ComponentNode, y: ComponentNode, around: readonly [ComponentNode, ComponentNode][], child: Owner | null): Receiver {
  const { a, b: other } = b.link;
  const half = (n: ComponentNode, scope: Scope, outer: ComponentNode[]): { given: Handed[]; others: Touch } => {
    const given = [...n.props, ...n.events].flatMap((p) => {
      const code = 'handler' in p ? p.handler : p.value;
      return code === true ? [] : functionsIn(code, scope, p.name);
    });
    const own = (o: ComponentNode): FormNode => ({ ...o, slots: [] });
    const inside = n.slots.flatMap((s) => s.children);
    return { given, others: touchesOf([...givenTo([...outer.map(own), ...inside], scope), ...handlersIn(inside), ...heldElsewhere(scope, null)], scope) };
  };
  const [p, q] = [half(x, a.scope, around.map((r) => r[0])), half(y, other.scope, around.map((r) => r[1]))];
  return { what: `<${x.name}>`, given: [p.given, q.given], others: [p.others, q.others], child };
}

/** Whoever finds a value in a context, on a ref or in what a hook gives back. */
export function openReceiver(b: Bench, what: string, x: t.Node, y: t.Node, as = 'it'): Receiver {
  const half = (code: t.Node, scope: Scope): { given: Handed[]; others: Touch } => {
    const view = 'view' in scope.of ? givenTo([scope.of.view], scope) : [];
    return { given: functionsIn(code, scope, as), others: touchesOf([...view, ...heldElsewhere(scope, code)], scope) };
  };
  const [p, q] = [half(x, b.link.a.scope), half(y, b.link.b.scope)];
  return { what, given: [p.given, q.given], others: [p.others, q.others], child: null };
}

/**
 * Compares two values that hold functions for other code to call.
 *
 * React hands over a function of its newest render, which holds the state of that render. The other frameworks hand
 * over one function for good, which reads the state when it is called. The two do the same as long as nothing wrote that
 * state between the last render and the call, and React renders again after every go of an event, an effect or a timer.
 * So the question is what else the receiver can call in the same go: a function that writes `count`, and after it one
 * that reads `count`, find two different values. That is asked of the component's own form when it is at hand. Of a
 * library component the report says what is taken for granted.
 */
export function sameHanded(b: Bench, v: Term, w: Term, facts: Facts, to: Receiver, id: string, sentence: () => string): Found {
  const { comparer, link, kit } = b;
  const now = comparer.values(v, w, facts, link);
  if (now.same) return OK;
  const pairs = [0, 1].flatMap((i) => meetings(to.given[i]!));
  const blocked = (key: string): boolean =>
    [0, 1].some((i) => {
      const scope = i ? link.b.scope : link.a.scope;
      const touch = to.others[i]!;
      return key.startsWith('cell:') ? touch.writes.has(key.slice(5)) : touch.calls && !(/^(prop|rest):/.test(key) && !scope.file.propsFollowParent);
    });
  const moves = (key: string): (typeof pairs)[number][] => (/^(prop|rest):/.test(key) && !link.b.scope.file.propsFollowParent ? [] : pairs.filter((p) => p.name === key));
  const allowed = (p: (typeof pairs)[number]): boolean => !!to.child || p.first === p.second;
  const names = new Set([0, 1].flatMap((i) => to.given[i]!.flatMap((g) => [...readOf(touchOf(g.code, i ? link.b.scope : link.a.scope), true)])));
  const still = new Set([...names].filter((n) => !blocked(n) && moves(n).every(allowed)));
  if (!still.size) return found(now, sentence);
  const then: Link = { ...link, a: { ...link.a, still }, b: { ...link.b, still } };
  const same = comparer.values(v, w, facts, then);
  if (!same.same) return found(same, sentence);
  kit.by('made-in-the-newest-render');
  for (const p of [...still].flatMap(moves)) {
    if (to.child) b.claims.push({ child: to.child, ofHook: !!to.isHook, first: p.first, second: p.second, name: p.name, id, what: to.what });
    else b.sheet.outside.add(`${to.what.replace(/^w/, 'W')} calls ${quote(p.first.replace(/^it\.?/, '') || 'it')} at most once before React renders again.`);
  }
  if (!to.child) b.sheet.outside.add(`${to.what.replace(/^w/, 'W')} calls the functions of the newest render, not ones it kept from an earlier one.`);
  return OK;

  /** Every pair of functions of which the first can change what the second reads. */
  function meetings(given: Handed[]): { first: string; second: string; name: string }[] {
    const scope = given === to.given[0] ? link.a.scope : link.b.scope;
    const all = given.map((g) => ({ as: g.as, touch: touchOf(g.code, scope) }));
    return all.flatMap((f) =>
      all.flatMap((s) =>
        [...readOf(s.touch, true)]
          .filter((key) => (key.startsWith('cell:') ? f.touch.writes.has(key.slice(5)) : f.touch.calls))
          .map((name) => ({ first: f.as, second: s.as, name })),
      ),
    );
  }
}
