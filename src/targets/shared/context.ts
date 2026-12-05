import * as t from '@babel/types';
import type { WebTarget } from '../../types.js';
import { resolveLocal } from '../../analyzer/deps.js';
import { resolveContexts } from '../../ir/contexts.js';
import type { ContextDecl, ContextRef, FunctionIR, ModuleIR } from '../../ir/model.js';
import { parseSource } from '../../analyzer/parse.js';
import type { WebContext } from './module.js';

/**
 * React context, the same shape in every target: the declaring module exports the context under its React name, a
 * provider hands over something live (never a snapshot of its value), and a consumer reads it where it uses it.
 *
 * - Vue: `InjectionKey<Readonly<Ref<T>>>`. The provider provides a ref (`computed(() => value)`, or its own ref); the
 *   consumer injects it, with its default in a `shallowRef`, and reads `.value` (a template unwraps it).
 * - Svelte: `contextOf<T>(fallback)`, a pair over Svelte's `createContext`. The provider sets a getter (`set(() =>
 *   value)`); the consumer reads `$derived.by(Ctx.get())`, which calls the getter in a reactive scope.
 * - Angular: `InjectionToken<Signal<T>>`, its default a root factory. The provider lists the token in its `providers`
 *   with a factory that hands over one of its `computed` signals; the consumer injects the signal and calls it.
 */

/** Resolves the contexts of one module (see ir/contexts) for a target and reports what does not resolve. */
export function linkContexts(mod: ModuleIR, ctx: WebContext): void {
  // a provider under a condition (ProvideDecl.when) is printed by Vue and Svelte; Angular reports it
  for (const p of resolveContexts(mod, contextLookup(mod, ctx), { conditional: ctx.target === 'vue' || ctx.target === 'svelte' })) {
    ctx.diagnostics.push({ code: p.code, severity: p.severity, message: p.message, file: ctx.sourceRel, target: ctx.target, ...(p.line ? { line: p.line } : {}) });
  }
}

/** Finds the context a module reads by a local name: its own, or one it imports (through barrels too). */
export function contextLookup(mod: ModuleIR, ctx: Pick<WebContext, 'moduleOf' | 'sourceFile' | 'project'>): (local: string) => ContextRef | null {
  const exportedFrom = (file: string, name: string, depth: number): ContextRef | null => {
    const other = ctx.moduleOf?.(file);
    if (!other || depth > 8) return null;
    const own = other.contexts.find((c) => c.name === name);
    if (own) return other.exportedNames.has(name) ? { decl: own, file, local: name } : null;
    for (const re of other.reexports) {
      const source = re.source ? resolveLocal(file, re.source.value, ctx.project) : null;
      if (!source) continue;
      if (t.isExportAllDeclaration(re)) {
        const found = exportedFrom(source, name, depth + 1);
        if (found) return found;
        continue;
      }
      for (const s of re.specifiers) {
        if (!t.isExportSpecifier(s)) continue;
        const exported = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
        if (exported === name) return exportedFrom(source, s.local.name, depth + 1);
      }
    }
    return null;
  };
  return (local) => {
    const own = mod.contexts.find((c) => c.name === local);
    if (own) return { decl: own, file: ctx.sourceFile, local };
    for (const decl of mod.imports) {
      if (decl.importKind === 'type') continue;
      for (const s of decl.specifiers) {
        if (!t.isImportSpecifier(s) || s.local.name !== local || s.importKind === 'type') continue;
        const file = resolveLocal(ctx.sourceFile, decl.source.value, ctx.project);
        const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
        const found = file ? exportedFrom(file, imported, 0) : null;
        return found ? { ...found, local } : null;
      }
    }
    return null;
  };
}

/** A default a consumer writes in place (a literal), or null when the declaring module keeps it as `<Ctx>Default`. */
export function inlineDefault(decl: ContextDecl): t.Expression | null {
  const v = decl.defaultValue;
  const literal = t.isNullLiteral(v) || t.isStringLiteral(v) || t.isNumericLiteral(v) || t.isBooleanLiteral(v) || t.isIdentifier(v, { name: 'undefined' }) || (t.isUnaryExpression(v, { operator: '-' }) && t.isNumericLiteral(v.argument));
  return literal ? t.cloneNode(v, true) : null;
}

/** The module constant holding a default that is not a literal. */
export function defaultName(decl: ContextDecl): string {
  return `${decl.name}Default`;
}

/** The value type of a context: as written, else the type of its default. */
function valueType(decl: ContextDecl): t.TSType {
  if (decl.type) return t.cloneNode(decl.type, true);
  const v = decl.defaultValue;
  if (t.isNullLiteral(v)) return t.tsNullKeyword();
  if (t.isIdentifier(v, { name: 'undefined' })) return t.tsUndefinedKeyword();
  if (t.isStringLiteral(v)) return t.tsStringKeyword();
  if (t.isNumericLiteral(v) || t.isUnaryExpression(v)) return t.tsNumberKeyword();
  if (t.isBooleanLiteral(v)) return t.tsBooleanKeyword();
  return t.tsTypeQuery(t.identifier(defaultName(decl)));
}

function exportIf(exported: boolean, decl: t.Declaration): t.Statement {
  return exported ? t.exportNamedDeclaration(decl) : decl;
}

function typedConst(name: string, type: t.TSType | null, init: t.Expression): t.VariableDeclaration {
  const id = t.identifier(name);
  if (type) id.typeAnnotation = t.tsTypeAnnotation(type);
  return t.variableDeclaration('const', [t.variableDeclarator(id, init)]);
}

/** What a target's context declarations need imported from the framework. */
export interface ContextImports {
  values: Set<string>;
  types: Set<string>;
  /** Svelte: the `contextOf` helper is written into the file */
  helper: boolean;
}

/** The Svelte helper over `createContext`: one per file that declares contexts. */
export const SVELTE_CONTEXT_HELPER = [
  '/**',
  " * React's createContext over Svelte's: a provider sets a getter, so what its children read stays live; a reader with no",
  ' * provider above reads the fallback.',
  ' */',
  'function contextOf<T>(fallback: T) {',
  '  const [get, set, has] = createContext<() => T>();',
  '  return { set, get: (): (() => T) => (has() ? get() : () => fallback) };',
  '}',
].join('\n');

export function svelteContextHelper(): t.Statement[] {
  return parseSource(SVELTE_CONTEXT_HELPER, 'helper.ts').program.body;
}

/**
 * The module's statements with each `createContext` declaration replaced by the target's own, in the same place (its
 * default may read constants above it, and code below may read it).
 */
export function contextModuleBody(mod: ModuleIR, target: WebTarget, vueRef = 'Ref'): { body: t.Statement[]; imports: ContextImports } {
  const imports: ContextImports = { values: new Set(), types: new Set(), helper: false };
  const body: t.Statement[] = [];
  for (const stmt of mod.moduleBody) {
    const decl = mod.contexts.find((c) => c.statement === stmt);
    if (!decl) {
      body.push(stmt);
      continue;
    }
    const out = contextDeclaration(decl, target, t.isExportNamedDeclaration(stmt), mod.exportedNames.has(decl.name), imports, vueRef);
    // its doc comment moves with it; Babel also hung it after the statement above, where it would print a second time
    const docs = new Set((stmt.leadingComments ?? []).map((c) => c.value));
    const above = body[body.length - 1];
    if (above?.trailingComments) above.trailingComments = above.trailingComments.filter((c) => !docs.has(c.value));
    if (out[0]) t.inheritLeadingComments(out[0], stmt);
    body.push(...out);
  }
  return { body, imports };
}

function contextDeclaration(decl: ContextDecl, target: WebTarget, exportedHere: boolean, exported: boolean, imports: ContextImports, vueRef: string): t.Statement[] {
  const out: t.Statement[] = [];
  // the default goes where the declaration is (Svelte, Angular), or, read by each consumer, is a constant beside it (Vue)
  const fallback = t.cloneNode(decl.defaultValue, true);
  const name = decl.name;
  if (target === 'vue') {
    if (!inlineDefault(decl)) out.push(exportIf(exported, typedConst(defaultName(decl), decl.type ? t.cloneNode(decl.type, true) : null, fallback)));
    imports.types.add('InjectionKey');
    imports.types.add(vueRef);
    const key = t.tsTypeReference(t.identifier('InjectionKey'), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier('Readonly'), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(vueRef), t.tsTypeParameterInstantiation([valueType(decl)]))]))]));
    out.push(exportIf(exportedHere, typedConst(name, key, t.callExpression(t.identifier('Symbol'), [t.stringLiteral(name)]))));
    return out;
  }
  if (target === 'svelte') {
    imports.values.add('createContext');
    imports.helper = true;
    const call = t.callExpression(t.identifier('contextOf'), [fallback]);
    if (decl.type) call.typeParameters = t.tsTypeParameterInstantiation([t.cloneNode(decl.type, true)]);
    out.push(exportIf(exportedHere, typedConst(name, null, call)));
    return out;
  }
  // Angular: the token's root factory is React's default (what `inject` gives with no provider above)
  imports.values.add('InjectionToken');
  imports.values.add('signal');
  const initial = t.callExpression(t.identifier('signal'), [fallback]);
  if (decl.type) initial.typeParameters = t.tsTypeParameterInstantiation([t.cloneNode(decl.type, true)]);
  const factory = t.arrowFunctionExpression([], t.callExpression(t.memberExpression(initial, t.identifier('asReadonly')), []));
  const token = t.newExpression(t.identifier('InjectionToken'), [
    t.stringLiteral(name),
    t.objectExpression([t.objectProperty(t.identifier('providedIn'), t.stringLiteral('root')), t.objectProperty(t.identifier('factory'), factory)]),
  ]);
  if (decl.type) {
    imports.types.add('Signal');
    token.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier('Signal'), t.tsTypeParameterInstantiation([t.cloneNode(decl.type, true)]))]);
  }
  out.push(exportIf(exportedHere, typedConst(name, null, token)));
  return out;
}

/**
 * Whether a name is a context read that a guard narrowed (`if (!ctx) throw …`): React's types see it non-null after the
 * guard, which a ref, a getter or a signal returned from a hook no longer shows. Each target says so with one narrow
 * cast on the returned value (`NonNullable` of its own type).
 */
export function guardedContext(ir: FunctionIR, e: t.Node): boolean {
  const name = t.isIdentifier(e) ? (ir.refs.get(e) ?? null) : null;
  return !!name && ir.items.some((i) => i.kind === 'context' && i.name === name && !!i.guarded);
}
