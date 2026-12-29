import * as t from '@babel/types';
import type { FunctionIR, ModuleIR } from '../../ir/model.js';
import { transform } from '../../ir/rewrite.js';
import type { WebContext } from './module.js';

/** The values a file imports from React: named ones by local name (to the name React exports), and namespaces (`React`). */
export interface ReactValues {
  named: Map<string, string>;
  namespaces: Set<string>;
}

export function reactValues(mod: ModuleIR): ReactValues {
  const out: ReactValues = { named: new Map(), namespaces: new Set() };
  for (const decl of mod.imports) {
    if ((decl.source.value !== 'react' && decl.source.value !== 'react-dom') || decl.importKind === 'type') continue;
    for (const s of decl.specifiers) {
      if (t.isImportSpecifier(s)) {
        if (s.importKind === 'type') continue;
        out.named.set(s.local.name, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);
      } else out.namespaces.add(s.local.name);
    }
  }
  return out;
}

/** The React export a callee names (`isValidElement`, `React.isValidElement`, `Children.map` → `Children`), if any. */
function reactExport(callee: t.Node, rv: ReactValues): string | null {
  if (t.isIdentifier(callee)) return rv.named.get(callee.name) ?? null;
  if ((t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.object)) {
    if (rv.namespaces.has(callee.object.name) && t.isIdentifier(callee.property)) return callee.property.name;
    return rv.named.get(callee.object.name) ?? null;
  }
  return null;
}

/** Whether a callee is React's element test (`isValidElement`, `React.isValidElement`). */
export function isElementTest(callee: t.Node, rv: ReactValues): boolean {
  return reactExport(callee, rv) === 'isValidElement';
}

/** Whether a value is a Babel node (TNode and AttrNode kinds are lower case, Babel's are PascalCase). */
function isBabelNode(value: unknown): value is t.Node {
  return !!value && typeof value === 'object' && 'type' in value && typeof value.type === 'string' && value.type in t.VISITOR_KEYS;
}

/** The parts of a lowered function that hold its code: script items, template, render helpers, a hook's result. */
function codeOf(ir: FunctionIR): unknown[] {
  return [ir.items, Reflect.get(ir, 'template'), Reflect.get(ir, 'fragments'), Reflect.get(ir, 'returns'), Reflect.get(ir, 'props')];
}

/** Replaces, in place, every node of the function's code for which `visit` returns a replacement. */
function replaceIn(root: unknown, visit: (n: t.Node) => t.Node | null, seen: WeakSet<object>): void {
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length; i++) {
      const v: unknown = root[i];
      if (isBabelNode(v)) root[i] = transform(v, visit);
      else replaceIn(v, visit, seen);
    }
    return;
  }
  if (!root || typeof root !== 'object' || seen.has(root)) return;
  seen.add(root);
  for (const [key, v] of Object.entries(root)) {
    if (isBabelNode(v)) Reflect.set(root, key, transform(v, visit));
    else replaceIn(v, visit, seen);
  }
}

/**
 * React's element test, `isValidElement(x)`, as the target tells an element value apart: the target gives the
 * expression. It has no React to call; the name is never left in the output.
 */
export function replaceElementTests(ir: FunctionIR, rv: ReactValues, make: (arg: t.Expression) => t.Expression): number {
  let count = 0;
  const seen = new WeakSet<object>();
  for (const part of codeOf(ir)) {
    replaceIn(
      part,
      (n) => {
        if (!t.isCallExpression(n) || reactExport(n.callee, rv) !== 'isValidElement') return null;
        const arg = n.arguments[0];
        if (n.arguments.length !== 1 || !arg || !t.isExpression(arg)) return null;
        count++;
        return make(arg);
      },
      seen,
    );
  }
  return count;
}

/** React hooks (and `use`, read as a context or reported) are lowered; `createPortal` too; the rest of React's values used only as JSX tags have no value use either. */
const LOWERED = /^(use|use[A-Z]\w*|Fragment|StrictMode|Suspense|Profiler|forwardRef|memo|createPortal)$/;

/** The React runtime values (other than hooks) the function's code still reads, with the line of the first read. */
export const reactRuntimeReads = (ir: FunctionIR, rv: ReactValues): Map<string, number | undefined> => runtimeReadsIn(codeOf(ir), rv);

/** The same of code that stands nowhere in the function yet (KeptMarkup). */
export function runtimeReadsIn(parts: readonly unknown[], rv: ReactValues): Map<string, number | undefined> {
  const out = new Map<string, number | undefined>();
  const seen = new WeakSet<object>();
  const visitNode = (n: t.Node, parent: t.Node | null): void => {
    if (t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n)) return;
    let name: string | null = null;
    if (t.isIdentifier(n) && rv.named.has(n.name) && !(parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed)) name = rv.named.get(n.name) ?? null;
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.object) && rv.namespaces.has(n.object.name) && t.isIdentifier(n.property)) name = n.property.name;
    if (name && !LOWERED.test(name) && !out.has(name)) out.set(name, n.loc?.start.line);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      if (Array.isArray(value)) {
        for (const c of value) if (isBabelNode(c)) visitNode(c, n);
      } else if (isBabelNode(value)) visitNode(value, n);
    }
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const v of value) walk(v);
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (isBabelNode(value)) {
      visitNode(value, null);
      return;
    }
    for (const v of Object.values(value)) walk(v);
  };
  for (const part of parts) walk(part);
  return out;
}

const TARGET_NAMES = { vue: 'Vue', svelte: 'Svelte', angular: 'Angular' } as const;

/** Reports each React runtime value (`cloneElement`, `Children`, `createElement`) a component or hook still reads. */
export function reportReactRuntime(ir: FunctionIR, rv: ReactValues, ctx: WebContext): void {
  for (const [name, line] of reactRuntimeReads(ir, rv)) {
    ctx.diagnostics.push({
      code: 'react-runtime',
      severity: 'error',
      message: `${ir.name} calls React's ${name}, which works on React elements and has no ${TARGET_NAMES[ctx.target]} counterpart: the code that uses it is not converted.`,
      file: ctx.sourceRel,
      target: ctx.target,
      ...(line ? { line } : {}),
    });
  }
}
