import * as t from '@babel/types';
import type { ComponentIR, ModuleIR, TNode } from './model.js';

/**
 * A forwardRef component that keeps the element in a ref of its own and hands it on in a callback ref:
 *
 *   ref={(node) => { innerRef.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node; }}
 *
 * The parent's ref and `innerRef` hold the same element. That is what `useImperativeHandle(ref, () => innerRef.current!)`
 * says, which Vue and Svelte already print (an exposed `el`, a bindable `ref`): the callback becomes `ref={innerRef}` and
 * the component gets that `forward` item. Anything else in the callback, or another use of `ref`, leaves it as written.
 */
export function foldForwardingRefs(mod: ModuleIR): void {
  for (const comp of mod.components) {
    const forward = comp.forwardRef;
    if (!forward || comp.items.some((i) => i.kind === 'forward' || i.kind === 'handle' || i.kind === 'expose')) continue;
    const found = forwardingCallback(comp, forward);
    if (!found || usesOutside(comp, forward, found.callback) || writtenElsewhere(comp, found.ref)) continue;
    // an element ref from now on: the markup fills it, the script reads it
    const binding = comp.bindings.get(found.ref);
    if (binding) binding.refKind = 'dom';
    const id = t.identifier(found.ref);
    comp.refs.set(id, found.ref);
    found.attr.expr = id;
    comp.items.push({ kind: 'forward', ref: found.ref });
  }
}

type RefAttr = { kind: 'ref'; expr: t.Expression };

/** The element's callback ref that fills one element ref of the component and hands the element to `forward`. */
function forwardingCallback(comp: ComponentIR, forward: string): { attr: RefAttr; callback: t.Node; ref: string } | null {
  let found: { attr: RefAttr; callback: t.Node; ref: string } | null = null;
  const visit = (nodes: TNode[]): void => {
    for (const n of nodes) {
      if (found) return;
      if (n.type === 'element') {
        for (const a of n.attrs) {
          if (a.kind === 'ref' && !n.component) {
            const ref = filledRef(comp, a.expr, forward);
            if (ref) {
              found = { attr: a, callback: a.expr, ref };
              return;
            }
          }
          if (a.kind === 'slotProp') visit(a.children);
        }
      }
      if (n.type === 'if') for (const b of n.branches) visit(b.children);
      else if ('children' in n && Array.isArray(n.children)) visit(n.children);
      else if (n.type === 'slot') visit(n.fallback);
    }
  };
  visit([comp.template]);
  return found;
}

/** `(node) => { innerRef.current = node; <hand node to forward> }`: the name of `innerRef`, else null. */
function filledRef(comp: ComponentIR, expr: t.Expression, forward: string): string | null {
  const fn = t.isTSAsExpression(expr) || t.isParenthesizedExpression(expr) ? expr.expression : expr;
  if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) || fn.params.length !== 1 || !t.isIdentifier(fn.params[0]) || !t.isBlockStatement(fn.body)) return null;
  const param = fn.params[0].name;
  let filled: string | null = null;
  let handed = false;
  for (const stmt of fn.body.body) {
    const names = namesIn(stmt);
    // `innerRef.current = node`
    if (t.isExpressionStatement(stmt) && t.isAssignmentExpression(stmt.expression, { operator: '=' }) && t.isIdentifier(stmt.expression.right, { name: param })) {
      const left = stmt.expression.left;
      if (t.isMemberExpression(left) && !left.computed && t.isIdentifier(left.object) && t.isIdentifier(left.property, { name: 'current' }) && left.object.name !== forward) {
        const b = comp.bindings.get(left.object.name);
        if (filled || b?.kind !== 'ref' || b.escapes) return null;
        filled = left.object.name;
        continue;
      }
    }
    // a statement that reads only the parent's ref and the element: it hands the element on
    if (names.has(forward) && names.has(param) && [...names].every((n) => n === forward || n === param)) {
      handed = true;
      continue;
    }
    return null;
  }
  return handed ? filled : null;
}


/** Calls `visit` on every Babel node under `root` with its parent. */
function walk(root: t.Node, visit: (n: t.Node, parent: t.Node | null) => void, parent: t.Node | null = null): void {
  visit(root, parent);
  for (const key of t.VISITOR_KEYS[root.type] ?? []) {
    const value: unknown = Reflect.get(root, key);
    for (const c of Array.isArray(value) ? value : [value]) if (t.isNode(c)) walk(c, visit, root);
  }
}

/** The identifiers a statement reads (property names and type names are not reads). */
function namesIn(stmt: t.Statement): Set<string> {
  const out = new Set<string>();
  walk(stmt, (n, parent) => {
    if (!t.isIdentifier(n) || !parent) return;
    if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return;
    if (t.isTSTypeReference(parent) || t.isTSQualifiedName(parent)) return;
    out.add(n.name);
  });
  return out;
}

/** References to the component's binding `name` (by the lowering's links) under a value: Babel nodes, IR records, arrays. */
function countRefs(comp: ComponentIR, name: string, value: unknown, seen = new Set<unknown>()): number {
  if (!value || typeof value !== 'object' || seen.has(value)) return 0;
  seen.add(value);
  if (Array.isArray(value)) return value.reduce((sum: number, v) => sum + countRefs(comp, name, v, seen), 0);
  if (t.isNode(value)) {
    let count = 0;
    t.traverseFast(value, (n) => {
      if (t.isIdentifier(n) && comp.refs.get(n) === name) count++;
    });
    return count;
  }
  return Object.values(value).reduce((sum: number, v) => sum + countRefs(comp, name, v, seen), 0);
}

/** Whether the component reads `name` anywhere but inside `except`. */
function usesOutside(comp: ComponentIR, name: string, except: t.Node): boolean {
  return countRefs(comp, name, [comp.items, comp.template, comp.fragments]) > countRefs(comp, name, except);
}

/** Whether the component's script writes `name.current` (the callback that fills it is markup, not script). */
function writtenElsewhere(comp: ComponentIR, name: string): boolean {
  let written = false;
  const check = (value: unknown): void => {
    if (written || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(check);
    if (!t.isNode(value)) return Object.values(value).forEach(check);
    t.traverseFast(value, (n) => {
      if (!t.isAssignmentExpression(n) || !t.isMemberExpression(n.left)) return;
      if (t.isIdentifier(n.left.object) && comp.refs.get(n.left.object) === name) written = true;
    });
  };
  check(comp.items);
  return written;
}
