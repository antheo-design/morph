import * as t from '@babel/types';
import type { ComponentIR, FragmentDef, TNode } from '../../ir/model.js';
import { transform } from '../../ir/rewrite.js';
import { substitute, substituteTemplate, templateExpressions } from './inline.js';

/**
 * Render helpers (`ComponentIR.fragments`) for targets whose templates have no parameterised block (Vue; Angular uses
 * the same form): each call is written in place, its parameters replaced by the arguments. React evaluates a helper's
 * arguments and values once per call, so a value is written in place only where it is read once; one read more often
 * becomes a value of the loop row the call sits in (computed once per row, as React computed it once per call). A call
 * that cannot keep that count (its values read twice, outside a loop row or under a condition inside it), or a helper
 * that renders itself, stays a `render` node, reported by the caller.
 */

export interface FragmentFailure {
  name: string;
  reason: string;
}

/** An argument that may be written at each read: names, literals and member reads of them. */
function repeatable(e: t.Expression): boolean {
  if (t.isIdentifier(e) || t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e) || t.isNullLiteral(e)) return true;
  if (t.isTemplateLiteral(e)) return e.expressions.every((x) => t.isExpression(x) && repeatable(x));
  if (t.isMemberExpression(e) || t.isOptionalMemberExpression(e)) return repeatable(e.object) && (!e.computed || (t.isExpression(e.property) && repeatable(e.property)));
  if (t.isUnaryExpression(e) && (e.operator === '!' || e.operator === '-')) return repeatable(e.argument);
  // a default filled at the call (`from === undefined ? 0 : from`, lowering's withDefaults)
  if (t.isBinaryExpression(e) && /^[!=]==$/.test(e.operator)) return t.isExpression(e.left) && repeatable(e.left) && repeatable(e.right);
  if (t.isConditionalExpression(e)) return repeatable(e.test) && repeatable(e.consequent) && repeatable(e.alternate);
  return false;
}

const CHANGES = /^(random|now|push|pop|shift|unshift|splice|sort|reverse|set|add|delete|clear|next|randomUUID|getRandomValues)$/;
/** Whether an expression changes nothing and says the same each time it is worked out. */
function onlyReads(e: t.Expression): boolean {
  let does = true;
  t.traverseFast(e, (n) => {
    if (t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isNewExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isObjectExpression(n) || t.isUnaryExpression(n, { operator: 'delete' })) does = false;
    else if (t.isCallExpression(n) || t.isOptionalCallExpression(n)) {
      const { callee } = n;
      const name = t.isIdentifier(callee) ? callee.name : (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property) ? callee.property.name : 'set';
      if (CHANGES.test(name) || /^(set|use)[A-Z]/.test(name)) does = false;
    }
  });
  return does;
}

/** How often a fragment reads a name: a read inside one of its loops counts as many. */
function readsOf(def: FragmentDef, name: string): number {
  let count = 0;
  const countIn = (node: t.Node, weight: number): void => {
    t.traverseFast(node, (n) => {
      if (t.isIdentifier(n, { name })) count += weight;
    });
  };
  for (const l of def.locals) for (const d of l.declarations) if (d.init) countIn(d.init, 1);
  const walk = (n: TNode, weight: number): void => {
    if (n.type === 'for') {
      countIn(n.iterable, weight);
      for (const c of n.children) walk(c, 2);
      for (const l of n.locals) countIn(l, 2);
      if (n.key) countIn(n.key, 2);
      return;
    }
    const own: TNode = n.type === 'element' || n.type === 'if' || n.type === 'slot' || n.type === 'keyed' || n.type === 'presence' || n.type === 'fragment' ? shallow(n) : n;
    for (const e of templateExpressions(own)) countIn(e, weight);
    for (const c of childrenOf(n)) walk(c, weight);
  };
  walk(def.template, 1);
  return count;
}

/** A node without its child nodes (their expressions are counted on their own). */
function shallow(n: TNode): TNode {
  switch (n.type) {
    case 'element':
      return { ...n, children: [], attrs: n.attrs.map((a) => (a.kind === 'slotProp' ? { ...a, children: [] } : a)) };
    case 'if':
      return { type: 'if', branches: n.branches.map((b) => ({ test: b.test, children: [] })) };
    case 'slot':
      return { ...n, fallback: [] };
    case 'keyed':
    case 'presence':
    case 'fragment':
      return { ...n, children: [] };
    default:
      return n;
  }
}

function childrenOf(n: TNode): TNode[] {
  switch (n.type) {
    case 'element':
      return [...n.attrs.flatMap((a) => (a.kind === 'slotProp' ? a.children : [])), ...n.children];
    case 'if':
      return n.branches.flatMap((b) => b.children);
    case 'slot':
      return n.fallback;
    case 'for':
    case 'keyed':
    case 'presence':
    case 'fragment':
      return n.children;
    default:
      return [];
  }
}

/** The component tags of a template's elements (`<Icon>`: a lower-case tag is a DOM element, whatever names exist). */
export function elementTags(n: TNode, into: Set<string> = new Set()): Set<string> {
  if (n.type === 'element' && /^[A-Z]/.test(n.tag)) into.add(n.tag);
  for (const c of childrenOf(n)) elementTags(c, into);
  return into;
}

/** Gives elements written in place the tag their caller's value names (`<Icon>` → `<Bell>`), in place. */
function renameTags(n: TNode, tags: Map<string, string>): void {
  if (n.type === 'element') n.tag = tags.get(n.tag) ?? n.tag;
  for (const c of childrenOf(n)) renameTags(c, tags);
}

/** Folds what literal booleans decide (`!true`, `false ? a : b`, `true && x`), keeping every value as it was. */
export function fold(e: t.Expression): t.Expression {
  const inner = (x: t.Node): t.Node => (t.isParenthesizedExpression(x) ? inner(x.expression) : x);
  // a value a caller did not pass (`dark || undefined` with `dark` written in place as `undefined`)
  const nothing = (x: t.Node): boolean => t.isIdentifier(x, { name: 'undefined' }) || t.isNullLiteral(x);
  const out = transform(e, (n) => {
    if (t.isUnaryExpression(n) && n.operator === '!') {
      const arg = inner(n.argument);
      return t.isBooleanLiteral(arg) ? t.booleanLiteral(!arg.value) : nothing(arg) ? t.booleanLiteral(true) : null;
    }
    if (t.isConditionalExpression(n)) {
      const test = inner(n.test);
      if (nothing(test)) return n.alternate;
      return t.isBooleanLiteral(test) ? (test.value ? n.consequent : n.alternate) : null;
    }
    if (t.isLogicalExpression(n) && nothing(inner(n.left))) return n.operator === '&&' ? n.left : n.right;
    if (t.isLogicalExpression(n) && n.operator !== '??') {
      const left = inner(n.left);
      if (!t.isBooleanLiteral(left)) return null;
      return n.operator === '&&' ? (left.value ? n.right : left) : left.value ? left : n.right;
    }
    if (t.isParenthesizedExpression(n) && (t.isBooleanLiteral(n.expression) || t.isIdentifier(n.expression) || t.isMemberExpression(n.expression))) return n.expression;
    return null;
  });
  return t.isExpression(out) ? out : e;
}

/** What stands for markup a caller gives: `true`, or `test ? true : undefined` for markup it gives while a test holds. */
const isGivenMarkup = (e: t.Node): boolean => t.isBooleanLiteral(e, { value: true }) || (t.isConditionalExpression(e) && t.isBooleanLiteral(e.consequent, { value: true }) && t.isIdentifier(e.alternate, { name: 'undefined' }));

/** A test folded where only its truthiness counts (`x && false` is false there). */
function foldTest(e: t.Expression): t.Expression {
  const f = fold(e);
  if (t.isConditionalExpression(f) && isGivenMarkup(f)) return f.test;
  if (t.isBinaryExpression(f) && t.isUnaryExpression(f.left, { operator: 'typeof' }) && isGivenMarkup(f.left.argument) && t.isStringLiteral(f.right)) return t.booleanLiteral(/^!/.test(f.operator));
  if (t.isBinaryExpression(f) && /^[!=]==?$/.test(f.operator) && isGivenMarkup(f.left) && (t.isNullLiteral(f.right) || t.isIdentifier(f.right, { name: 'undefined' }))) {
    const isThere = f.operator.startsWith('!');
    if (t.isBooleanLiteral(f.left)) return t.booleanLiteral(isThere);
    const { test } = f.left as t.ConditionalExpression;
    return isThere ? test : t.unaryExpression('!', test);
  }
  if (t.isLogicalExpression(f) && f.operator !== '??') {
    const left = foldTest(f.left);
    const right = foldTest(f.right);
    const lit = (x: t.Expression): boolean | null => (t.isBooleanLiteral(x) ? x.value : null);
    if (f.operator === '&&') {
      if (lit(left) === false || lit(right) === false) return t.booleanLiteral(false);
      if (lit(left) === true) return right;
      if (lit(right) === true) return left;
    } else {
      if (lit(left) === true || lit(right) === true) return t.booleanLiteral(true);
      if (lit(left) === false) return right;
      if (lit(right) === false) return left;
    }
    return t.logicalExpression(f.operator, left, right);
  }
  // an array or object written in place for a parameter (`open(GRIN, [41, 15, 13])`, then `tongue && …`) is always truthy
  if (t.isArrayExpression(f) || t.isObjectExpression(f)) return t.booleanLiteral(true);
  return f;
}

/** Drops the branches a literal test rules out, folding every test and value on the way. */
export function settle(n: TNode): TNode[] {
  switch (n.type) {
    case 'if': {
      const branches: typeof n.branches = [];
      for (const b of n.branches) {
        const test = b.test ? foldTest(b.test) : null;
        if (test && t.isBooleanLiteral(test, { value: false })) continue;
        const children = b.children.flatMap(settle);
        if (!test || t.isBooleanLiteral(test, { value: true })) {
          branches.push({ test: null, children });
          break;
        }
        branches.push({ test, children });
      }
      const first = branches[0];
      if (!first) return [];
      if (first.test === null) return first.children;
      return [{ type: 'if', branches }];
    }
    case 'expr':
      // markup held as a value (markMarkupValues) stays markup where the helper is written in place
      return [{ type: 'expr', expr: fold(n.expr), ...(n.markup ? { markup: n.markup } : {}) }];
    case 'element':
      n.attrs = n.attrs.map((a) => (a.kind === 'expr' || a.kind === 'style' ? { ...a, expr: fold(a.expr) } : a.kind === 'slotProp' ? { ...a, children: a.children.flatMap(settle) } : a));
      n.children = n.children.flatMap(settle);
      return [n];
    case 'for':
    case 'keyed':
    case 'presence':
    case 'fragment':
      n.children = n.children.flatMap(settle);
      return [n];
    case 'slot':
      n.fallback = n.fallback.flatMap(settle);
      return [n];
    default:
      return [n];
  }
}

interface Place {
  /** the loop whose row holds the call, and whether every row renders it */
  row: Extract<TNode, { type: 'for' }> | null;
  always: boolean;
}

/**
 * Writes every call of the component's fragments in place, in its template. Returns the calls left as they were, with
 * the reason. `canRepeat`: a value a template has no place to hold may be worked out at each read (Angular, which has no
 * other form for the call).
 */
export function writeFragmentsInPlace(comp: ComponentIR, canRepeat = false): FragmentFailure[] {
  const failures: FragmentFailure[] = [];
  if (!comp.fragments.length) return failures;
  const defs = new Map(comp.fragments.map((f) => [f.name, f]));
  const taken = new Set<string>(comp.bindings.keys());
  const collect = (n: TNode): void => {
    for (const e of templateExpressions(n)) {
      t.traverseFast(e, (x) => {
        if (t.isIdentifier(x)) taken.add(x.name);
      });
    }
  };
  collect(comp.template);
  for (const f of comp.fragments) collect(f.template);
  const fresh = (base: string): string => {
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
    taken.add(name);
    return name;
  };
  const expand = (call: Extract<TNode, { type: 'render' }>, def: FragmentDef, place: Place, depth: number): TNode[] | null => {
    if (def.recursive) {
      failures.push({ name: def.name, reason: `${def.name} renders itself (a tree); a template repeats itself only through a component.` });
      return null;
    }
    const map = new Map<string, t.Expression>();
    const lets: t.VariableDeclaration[] = [];
    const bind = (name: string, value: t.Expression): void => {
      const reads = readsOf(def, name);
      // (outside a loop row a template has no place for it: what only reads is worked out again where it is read)
      if (reads <= 1 || repeatable(value) || (canRepeat && !(place.row && place.always) && onlyReads(value))) {
        map.set(name, value);
        return;
      }
      const local = fresh(`${def.name}${name.charAt(0).toUpperCase()}${name.slice(1)}`);
      lets.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), fold(value))]));
      map.set(name, t.identifier(local));
    };
    def.params.forEach((p, i) => bind(p.name, call.args[i] ?? t.identifier('undefined')));
    for (const l of def.locals) {
      const d = l.declarations[0];
      if (d && t.isIdentifier(d.id) && d.init) bind(d.id.name, substitute(d.init, map, comp.refs));
    }
    // a parameter or value the helper renders as an element (`const Icon = ICONS[name]; … <Icon/>`): written in place,
    // the tag is the name the caller's value already has; a value computed from the arguments has none
    const tags = new Map<string, string>();
    for (const tag of elementTags(def.template)) {
      const value = map.get(tag);
      if (!value) continue;
      if (!t.isIdentifier(value) || lets.some((l) => t.isIdentifier(l.declarations[0]?.id, { name: value.name }))) {
        failures.push({ name: def.name, reason: `${def.name} renders <${tag}>, a component it picks from its arguments; written in place, the template has no name to render it by.` });
        return null;
      }
      tags.set(tag, value.name);
    }
    if (lets.length) {
      if (!place.row || !place.always) {
        failures.push({ name: def.name, reason: `${def.name} reads a value it computes more than once, and is called ${place.row ? 'under a condition inside a loop row' : 'outside a loop'}, where a template has no place to compute it once per call.` });
        return null;
      }
      place.row.locals.push(...lets);
    }
    // an argument written in place may be a literal (`row(step, false)`): branches it decides are settled here
    const nodes = substituteTemplate(def.template, map, comp.refs).flatMap(settle);
    if (tags.size) for (const n of nodes) renameTags(n, tags);
    return depth < 8 ? nodes.flatMap((n) => walk(n, place, depth + 1)) : nodes;
  };
  const walk = (n: TNode, place: Place, depth: number): TNode[] => {
    switch (n.type) {
      case 'render': {
        const def = defs.get(n.name);
        const out = def ? expand(n, def, place, depth) : null;
        return out ?? [n];
      }
      case 'element':
        n.attrs = n.attrs.map((a) => (a.kind === 'slotProp' ? { ...a, children: a.children.flatMap((c) => walk(c, { ...place, always: false }, depth)) } : a));
        n.children = n.children.flatMap((c) => walk(c, place, depth));
        return [n];
      case 'if':
        for (const b of n.branches) b.children = b.children.flatMap((c) => walk(c, { ...place, always: false }, depth));
        return [n];
      case 'for':
        n.children = n.children.flatMap((c) => walk(c, { row: n, always: true }, depth));
        return [n];
      case 'slot':
        n.fallback = n.fallback.flatMap((c) => walk(c, { ...place, always: false }, depth));
        return [n];
      case 'keyed':
      case 'presence':
      case 'fragment':
        n.children = n.children.flatMap((c) => walk(c, place, depth));
        return [n];
      default:
        return [n];
    }
  };
  const out = walk(comp.template, { row: null, always: true }, 0);
  comp.template = out.length === 1 && out[0] ? out[0] : { type: 'fragment', children: out };
  return failures;
}
