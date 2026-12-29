import * as t from '@babel/types';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from './model.js';
import { cloneWithRefs } from './rewrite.js';

/**
 * React keeps an element when the same kind of element takes its place: `playing ? <button onClick={stop}>Stop</button> :
 * <button onClick={play}>Play</button>` is one button whose text and handler change. It keeps the keyboard focus, what was
 * typed in it, its running transition, and a component there keeps its state. The branches of a Vue, Svelte or Angular
 * template are apart: each makes its own. So where something would be lost, the two are written as one element whose
 * attributes and children follow the condition. A part with a key of its own is a `keyed` node here, and stays apart.
 */
export function keepSamePlace(mod: ModuleIR): void {
  for (const comp of mod.components) {
    comp.template = visit(comp.template, comp);
    for (const f of comp.fragments) f.template = visit(f.template, comp);
  }
}

type Branch = Extract<TNode, { type: 'if' }>['branches'][number];

function visit(n: TNode, comp: ComponentIR, among: 'presence' | null = null): TNode {
  const all = (list: TNode[]): TNode[] => list.map((c) => visit(c, comp));
  switch (n.type) {
    case 'element':
      for (const a of n.attrs) if (a.kind === 'slotProp') a.children = all(a.children);
      n.children = all(n.children);
      return n;
    case 'fragment':
    case 'keyed':
    case 'for':
      n.children = all(n.children);
      return n;
    case 'presence':
      // what stands directly in a presence enters and leaves
      n.children = n.children.map((c) => visit(c, comp, 'presence'));
      return n;
    case 'slot':
      n.fallback = all(n.fallback);
      return n;
    case 'if': {
      for (const b of n.branches) b.children = all(b.children);
      return among ? n : asOne(n, comp);
    }
    default:
      return n;
  }
}

/** The last two branches as one element while they can be, then that one with the branch before it. */
function asOne(n: Extract<TNode, { type: 'if' }>, comp: ComponentIR): TNode {
  if (n.rendersFalsy) return n;
  while (n.branches.length > 1) {
    const [a, b] = n.branches.slice(-2) as [Branch, Branch];
    const [x, y] = [a.children[0], b.children[0]];
    if ((b.test && !saysWhich(b.test)) || !a.test || a.children.length !== 1 || b.children.length !== 1 || !x || !y) break;
    const one = joined(x, y, a.test, comp);
    if (!one || !(isLost(x) || isLost(y) || one.within)) break;
    n.branches.splice(-2, 2, { test: b.test && t.logicalExpression('||', cloneWithRefs(a.test, comp), b.test), children: [one.node] });
  }
  const only = n.branches[0];
  return n.branches.length === 1 && only && !only.test && only.children[0] ? only.children[0] : n;
}

/** `view === 'a'`: a test that says nothing more of the value, so what follows it is right without it too. */
function saysWhich(test: t.Expression): boolean {
  if (t.isLogicalExpression(test, { operator: '||' })) return saysWhich(test.left) && saysWhich(test.right);
  return t.isBinaryExpression(test, { operator: '===' }) && (t.isStringLiteral(test.right) || t.isNumericLiteral(test.right));
}

interface Joined {
  node: ElementNode;
  /** a part inside it is kept too, and has something to lose */
  within: boolean;
}

/** Both as one element, or null when they are not the same to React or cannot be told apart by attributes alone. */
function joined(a: TNode, b: TNode, test: t.Expression, comp: ComponentIR): Joined | null {
  if (a.type !== 'element' || b.type !== 'element' || a.tag !== b.tag || a.component !== b.component) return null;
  if ([a, b].some((e) => e.motion || e.portal || e.asChild || e.apart)) return null;
  const attrs = joinedAttrs(a.attrs, b.attrs, test, comp);
  if (!attrs) return null;
  // a component can ask whether it was given children at all
  if (a.component && (a.children.length === 0) !== (b.children.length === 0)) return null;
  const children = joinedChildren(a.children, b.children, test, comp);
  // a part that puts its props on its one child needs that child, not a choice between two
  if (children.apart && attrs.some((x) => 'name' in x && x.name === 'asChild')) return null;
  return { node: { ...a, attrs, children: children.list }, within: children.within };
}

function joinedChildren(a: readonly TNode[], b: readonly TNode[], test: t.Expression, comp: ComponentIR): { list: TNode[]; within: boolean; apart: boolean } {
  const list: TNode[] = [];
  let within = false;
  let apart: [TNode[], TNode[]] = [[], []];
  let anyApart = false;
  const settle = (): void => {
    const [x, y] = apart;
    apart = [[], []];
    if (!x.length && !y.length) return;
    anyApart = true;
    const asked = cloneWithRefs(test, comp);
    if (!x.length) list.push({ type: 'if', branches: [{ test: t.unaryExpression('!', asked), children: y }] });
    else if (!y.length) list.push({ type: 'if', branches: [{ test: asked, children: x }] });
    else {
      const [next] = y;
      const rest: Branch[] = y.length === 1 && next?.type === 'if' && !next.rendersFalsy ? next.branches : [{ test: null, children: y }];
      list.push({ type: 'if', branches: [{ test: asked, children: x }, ...rest] });
    }
  };
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    if (x && y && same(x, y)) {
      settle();
      list.push(x);
      within ||= holdsLost(x);
      continue;
    }
    const one = x && y ? joined(x, y, test, comp) : null;
    if (x && y && one && (isLost(x) || isLost(y) || one.within)) {
      settle();
      list.push(one.node);
      within = true;
      continue;
    }
    if (x) apart[0].push(x);
    if (y) apart[1].push(y);
  }
  settle();
  return { list, within, apart: anyApart };
}

type Named = Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>;
const isNamed = (a: AttrNode): a is Named => a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool';

/** What makes two attributes the same one. */
const slotOf = (a: AttrNode): string => (isNamed(a) || a.kind === 'slotProp' ? `=${a.name}` : a.kind === 'event' ? `on ${a.react} ${a.capture}` : a.kind);

function joinedAttrs(a: readonly AttrNode[], b: readonly AttrNode[], test: t.Expression, comp: ComponentIR): AttrNode[] | null {
  if (a.length === b.length && a.every((x, i) => sameAttr(x, b[i]!))) return [...a];
  // which of a spread and an attribute wins hangs on their order
  if ([...a, ...b].some((x) => x.kind === 'spread')) return null;
  const others = new Map(b.map((x) => [slotOf(x), x]));
  if (others.size !== b.length || new Set(a.map(slotOf)).size !== a.length) return null;
  const either = (x: t.Expression | null, y: t.Expression | null): t.Expression => t.conditionalExpression(cloneWithRefs(test, comp), x ?? t.identifier('undefined'), y ?? t.identifier('undefined'));
  const out: AttrNode[] = [];
  for (const slot of new Set([...a.map(slotOf), ...others.keys()])) {
    const x = a.find((one) => slotOf(one) === slot);
    const y = others.get(slot);
    const one = x ?? y;
    if (!one) continue;
    if (x && y && sameAttr(x, y)) out.push(x);
    else if (isNamed(one) && (!x || isNamed(x)) && (!y || isNamed(y))) {
      // a field starts on one value, and is React's to hold or it is not
      if (x?.starts || y?.starts || (HELD.has(one.name) && !(x && y))) return null;
      out.push({ kind: 'expr', name: one.name, expr: either(x ? valueOf(x) : null, y ? valueOf(y) : null) });
    } else if (one.kind === 'style' && (!x || x.kind === 'style') && (!y || y.kind === 'style')) out.push({ kind: 'style', expr: either(x?.expr ?? null, y?.expr ?? null) });
    else if (one.kind === 'event' && (!x || x.kind === 'event') && (!y || y.kind === 'event')) out.push({ ...one, handler: either(x?.handler ?? null, y?.handler ?? null) });
    else return null;
  }
  return out;
}

const HELD = new Set(['value', 'checked']);

function valueOf(a: Named): t.Expression {
  return a.kind === 'static' ? t.stringLiteral(a.value) : a.kind === 'bool' ? t.booleanLiteral(true) : a.expr;
}

/** Whether two records of the template say the same: Babel nodes by what they write, everything else by its fields. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (t.isNode(a) && t.isNode(b) && isCode(a) && isCode(b)) return t.isNodesEquivalent(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return false;
  const [x, y] = [new Map(Object.entries(a)), new Map(Object.entries(b))];
  return [...new Set([...x.keys(), ...y.keys()])].every((k) => k === 'line' || same(x.get(k), y.get(k)));
}
/** A template's own nodes have a `type` too; only code is written with a capital. */
const isCode = (n: t.Node): boolean => /^[A-Z]/.test(n.type);
const sameAttr = (a: AttrNode, b: AttrNode): boolean => same(a, b);

const FOCUSED = new Set(['a', 'button', 'summary', 'input', 'textarea', 'select']);
const PLAYING = new Set(['video', 'audio', 'iframe', 'canvas', 'object', 'embed', 'details', 'dialog']);
const MOVES = /transition|animat|duration|delay-|ease/i;

/** Whether a new element in its place would lose something: focus, typed text, a component's state, a running transition. */
function isLost(n: TNode): boolean {
  if (n.type !== 'element') return false;
  if (n.component || FOCUSED.has(n.tag) || PLAYING.has(n.tag)) return true;
  return n.attrs.some((a) => {
    if (a.kind === 'ref' || a.kind === 'event') return true;
    if (a.kind === 'style') return moves(a.expr);
    if (!isNamed(a)) return false;
    return /^(tabindex|contenteditable)$/i.test(a.name) || (/^class(Name)?$/.test(a.name) && moves(valueOf(a)));
  });
}
const holdsLost = (n: TNode): boolean => isLost(n) || ('children' in n && n.children.some(holdsLost)) || (n.type === 'if' && n.branches.some((b) => b.children.some(holdsLost)));

function moves(code: t.Expression): boolean {
  let found = false;
  t.traverseFast(code, (n) => {
    if (t.isStringLiteral(n)) found ||= MOVES.test(n.value);
    else if (t.isTemplateElement(n)) found ||= MOVES.test(n.value.raw);
    else if (t.isObjectProperty(n) && t.isIdentifier(n.key)) found ||= MOVES.test(n.key.name);
  });
  return found;
}
