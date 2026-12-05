import * as t from '@babel/types';
import type { FunctionIR, ScriptItem } from './model.js';

/** Whether a value is a Babel node (TNode and AttrNode kinds are lower case, Babel's are PascalCase). */
function isBabelNode(value: unknown): value is t.Node {
  return !!value && typeof value === 'object' && 'type' in value && typeof value.type === 'string' && value.type in t.VISITOR_KEYS;
}

/**
 * Renames one binding of a lowered function (component or hook) everywhere the IR holds it: its declaration, every
 * reference the lowering linked to it (script items, template, render helpers) and the names lists that mention it.
 * Shadowing locals (a parameter or a loop item of the same name) are separate bindings, never linked, so they stay.
 * Returns false, changing nothing, for a binding of a kind it does not rename (the props object, rest props).
 */
export function renameBinding(ir: FunctionIR & { props?: { local: string }[]; template?: unknown; fragments?: unknown; returns?: unknown }, from: string, to: string): boolean {
  const binding = ir.bindings.get(from);
  if (!binding || binding.kind === 'propsObject' || binding.kind === 'rest' || binding.kind === 'param' || ir.bindings.has(to)) return false;
  const seen = new WeakSet<object>();
  const renameId = (id: t.Identifier): void => {
    id.name = to;
    ir.refs.set(id, to);
  };
  const walkNode = (n: t.Node, parent: t.Node | null): void => {
    if (seen.has(n)) return;
    seen.add(n);
    if (t.isIdentifier(n)) {
      if (ir.refs.get(n) !== from) return;
      renameId(n);
      // `{ state }` keeps its key
      if (parent && t.isObjectProperty(parent) && parent.shorthand && parent.value === n) parent.shorthand = false;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      if (Array.isArray(value)) {
        for (const c of value) if (isBabelNode(c)) walkNode(c, n);
      } else if (isBabelNode(value)) walkNode(value, n);
    }
  };
  /** TNodes, AttrNodes, script items and fragments: plain objects holding Babel nodes */
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const v of value) walk(v);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (isBabelNode(value)) {
      walkNode(value, null);
      return;
    }
    if (seen.has(value)) return;
    seen.add(value);
    for (const v of Object.values(value)) walk(v);
  };
  /** The identifiers a declaration pattern binds under the old name. */
  const declare = (pattern: t.Node): void => {
    for (const [name, ids] of Object.entries(t.getBindingIdentifiers(pattern, true))) {
      if (name !== from) continue;
      for (const id of ids) renameId(id);
    }
    t.traverseFast(pattern, (n) => {
      if (t.isObjectProperty(n) && n.shorthand && t.isIdentifier(n.value, { name: to })) n.shorthand = false;
      if (t.isObjectProperty(n) && n.shorthand && t.isAssignmentPattern(n.value) && t.isIdentifier(n.value.left, { name: to })) n.shorthand = false;
    });
  };
  const item = (i: ScriptItem): void => {
    switch (i.kind) {
      case 'state':
      case 'ref':
      case 'id':
      case 'context':
        if (i.name === from) i.name = to;
        break;
      case 'reducer':
        if (i.name === from) i.name = to;
        break;
      case 'block':
        if (i.name === from) {
          i.name = to;
          for (const s of i.statements) if (t.isVariableDeclaration(s)) for (const d of s.declarations) declare(d.id);
        }
        break;
      case 'function':
        if (i.name === from) {
          i.name = to;
          if (t.isFunctionDeclaration(i.node) && i.node.id) renameId(i.node.id);
        }
        break;
      case 'derived':
        if (i.names.includes(from)) {
          i.names = i.names.map((n) => (n === from ? to : n));
          declare(i.id);
        }
        break;
      case 'hook':
        if (i.id) declare(i.id);
        break;
      case 'effect':
        if (i.core) {
          const c = i.core;
          const swap = (list: string[]): string[] => list.map((n) => (n === from ? to : n));
          c.inputs = swap(c.inputs);
          c.setters = swap(c.setters);
          c.boxes = swap(c.boxes);
          if (c.elementRef === from) c.elementRef = to;
        }
        break;
      default:
        break;
    }
  };
  for (const i of ir.items) {
    item(i);
    walk(i);
  }
  for (const p of ir.props ?? []) if (p.local === from) p.local = to;
  walk(ir.props);
  walk(ir.template);
  walk(ir.fragments);
  walk(ir.returns);
  ir.bindings.delete(from);
  binding.name = to;
  ir.bindings.set(to, binding);
  for (const b of ir.bindings.values()) if (b.state === from) b.state = to;
  return true;
}
