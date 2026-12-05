import * as t from '@babel/types';
import type { FunctionIR, ModuleIR, ScriptItem, TNode } from './model.js';

/**
 * React's state is a `const`: a test on it (`if (!sort) return rows`, `const active = sort?.key === k`) narrows it for
 * the rest of the code, inside callbacks too. Vue reads it as `sort.value` and Svelte as a `let`, and TypeScript forgets
 * a test on either inside a callback or through a const that holds the test. So where a computation tests state that
 * may be null and reads it again in a callback or after such a const, it reads the state once into a const of its own
 * (`const sortValue = sort`) and uses that: the same value, since nothing writes the state while it computes.
 *
 * Covered: values built by statements (`useMemo(() => { … })`), effect bodies (their callbacks: a frame, a timer) and
 * the values a list declares for each row.
 */
export function snapshotNullableState(mod: ModuleIR): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    const nullable = nullableState(fn.items);
    if (!nullable.size) continue;
    for (const item of fn.items) {
      // an effect's body reads the state as the render that ran it saw it, as a callback it starts does
      if (item.kind === 'effect' && !item.core) {
        for (const name of nullable) {
          const statements = item.body.body;
          if (!needsSnapshot(fn, name, statements)) continue;
          const local = snapshotName(fn, name, statements);
          replaceReads(fn, name, local, statements);
          statements.unshift(snapshotDecl(fn, name, local));
        }
        continue;
      }
      if (item.kind !== 'block') continue;
      for (const name of nullable) {
        const local = snapshotName(fn, name, item.statements);
        if (!needsSnapshot(fn, name, item.statements)) continue;
        replaceReads(fn, name, local, item.statements);
        item.statements.unshift(snapshotDecl(fn, name, local));
      }
    }
    if (fn.type === 'component') {
      visit(fn.template, (locals) => {
        for (const name of nullable) {
          const local = snapshotName(fn, name, locals);
          if (!needsSnapshot(fn, name, locals)) continue;
          replaceReads(fn, name, local, locals);
          locals.unshift(snapshotDecl(fn, name, local));
        }
      });
    }
  }
}

/** State that may hold null or undefined: no initial value, a null one, or a type that says so. */
function nullableState(items: ScriptItem[]): Set<string> {
  const out = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'state') continue;
    const init = item.init;
    const emptyInit = !init || t.isNullLiteral(init) || t.isIdentifier(init, { name: 'undefined' });
    const typed = !!item.type && t.isTSUnionType(item.type) && item.type.types.some((m) => t.isTSNullKeyword(m) || t.isTSUndefinedKeyword(m));
    if (emptyInit || typed) out.add(item.name);
  }
  return out;
}

/** The `locals` of every list in a template (a list's per-row values), deepest last. */
function visit(nodes: TNode | TNode[], each: (locals: t.VariableDeclaration[]) => void): void {
  for (const n of Array.isArray(nodes) ? nodes : [nodes]) {
    if (n.type === 'for' && n.locals.length) each(n.locals);
    if (n.type === 'if') for (const b of n.branches) visit(b.children, each);
    else if (n.type === 'slot') visit(n.fallback, each);
    else if ('children' in n) visit(n.children, each);
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') visit(a.children, each);
  }
}

/** Reads of the binding `name` under `roots`, each with whether a function lies between the root and the read. */
function readsOf(fn: FunctionIR, name: string, roots: t.Node[]): { node: t.Identifier; nested: boolean; written: boolean; root: number }[] {
  const out: { node: t.Identifier; nested: boolean; written: boolean; root: number }[] = [];
  roots.forEach((root, index) => {
    const walk = (n: t.Node, parent: t.Node | null, nested: boolean): void => {
      if (t.isIdentifier(n) && fn.refs.get(n) === name) {
        const written = !!parent && ((t.isAssignmentExpression(parent) && parent.left === n) || t.isUpdateExpression(parent));
        out.push({ node: n, nested, written, root: index });
      }
      const inner = nested || t.isFunction(n);
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const value: unknown = Reflect.get(n, key);
        for (const c of Array.isArray(value) ? value : [value]) if (t.isNode(c)) walk(c, n, inner);
      }
    };
    walk(root, null, false);
  });
  return out;
}

/** A test on the state is lost where it is read again: inside a callback, or in a later statement after a const. */
function needsSnapshot(fn: FunctionIR, name: string, roots: t.Node[]): boolean {
  const reads = readsOf(fn, name, roots);
  if (reads.length < 2 || reads.some((r) => r.written)) return false;
  if (reads.some((r) => r.nested)) return true;
  return new Set(reads.map((r) => r.root)).size > 1;
}

/** A free name for the snapshot (`sortValue`). */
function snapshotName(fn: FunctionIR, name: string, roots: t.Node[]): string {
  const taken = new Set<string>([...fn.bindings.keys()]);
  for (const root of roots) {
    t.traverseFast(root, (n) => {
      if (t.isIdentifier(n)) taken.add(n.name);
    });
  }
  let local = `${name}Value`;
  for (let i = 2; taken.has(local); i++) local = `${name}Value${i}`;
  return local;
}

function replaceReads(fn: FunctionIR, name: string, local: string, roots: t.Node[]): void {
  for (const r of readsOf(fn, name, roots)) {
    fn.refs.delete(r.node);
    r.node.name = local;
  }
}

/** `const sortValue = sort`, its read linked to the state so each target reads the state its own way. */
function snapshotDecl(fn: FunctionIR, name: string, local: string): t.VariableDeclaration {
  const read = t.identifier(name);
  fn.refs.set(read, name);
  return t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), read)]);
}
