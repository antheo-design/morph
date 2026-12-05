import * as t from '@babel/types';
import type { ComponentIR, ModuleIR } from '../../ir/model.js';
import { classifyImport, isAliased, resolveLocal } from '../../analyzer/deps.js';
import { importPath } from '../shared/layout.js';
import type { WebContext } from '../shared/module.js';
import { childNodes } from './walk.js';


/**
 * Names a file imports and exports again with a local export (`import { type Frame } from './prepare'; export type {
 * Frame };`): the lowered module keeps them only in `exportedNames`, so the Angular file writes the export again (its
 * import stays, since the export reads it). Type-only imports are exported as types.
 */
export function exportedImports(mod: ModuleIR, declared: ReadonlySet<string>, classes: ReadonlySet<string>): t.Statement[] {
  const values: string[] = [];
  const types: string[] = [];
  // a name the lowered module already exports again from its source (`export type { Frame } from './prepare'`)
  const reexported = new Set(mod.reexports.flatMap((r) => (t.isExportNamedDeclaration(r) ? r.specifiers.map((s) => (t.isIdentifier(s.exported) ? s.exported.name : s.exported.value)) : [])));
  for (const decl of mod.imports) {
    for (const s of decl.specifiers) {
      const name = s.local.name;
      if (!mod.exportedNames.has(name) || reexported.has(name) || declared.has(name) || classes.has(name) || mod.aliases.has(name)) continue;
      const typeOnly = decl.importKind === 'type' || (t.isImportSpecifier(s) && s.importKind === 'type');
      (typeOnly ? types : values).push(name);
    }
  }
  const out: t.Statement[] = [];
  const specifiers = (names: string[]): t.ExportSpecifier[] => names.map((n) => t.exportSpecifier(t.identifier(n), t.identifier(n)));
  if (values.length) out.push(t.exportNamedDeclaration(null, specifiers(values)));
  if (types.length) out.push(Object.assign(t.exportNamedDeclaration(null, specifiers(types)), { exportKind: 'type' as const }));
  return out;
}

/**
 * Where a type named in a props type copied from another file comes from, for this file's import: that file imports it
 * (from a third file or a package: imported from there, under the name it has there), or declares it (imported from it).
 */
export function foreignTypeSource(name: string, file: string, outPath: string, ctx: WebContext): { source: string; imported: string } | null {
  const other = ctx.moduleOf?.(file);
  const from = ctx.layoutOf(file);
  for (const decl of other?.imports ?? []) {
    for (const s of decl.specifiers) {
      if (s.local.name !== name) continue;
      if (!t.isImportSpecifier(s)) return null;
      const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const resolved = resolveLocal(file, decl.source.value, ctx.project);
      if (!resolved) {
        const kind = classifyImport(decl.source.value);
        const aliased = isAliased(decl.source.value, ctx.project);
        return kind === 'react' || kind === 'local' || aliased ? null : { source: decl.source.value, imported };
      }
      const layout = ctx.layoutOf(resolved);
      return layout ? { source: importPath(outPath, layout.modulePath), imported } : null;
    }
  }
  return from ? { source: importPath(outPath, from.modulePath), imported: name } : null;
}

/**
 * A name a statement of the file already exports where it is declared (`export type CarouselApi = …`) leaves the file's
 * export list (`export { type CarouselApi, Carousel }` of the React source): exported twice is an error, and the Angular
 * compiler, following the second export back to the first, never returns.
 */
export function withoutDoubleExports(body: t.Statement[]): t.Statement[] {
  const declared = new Set<string>();
  for (const s of body) {
    if (!t.isExportNamedDeclaration(s) || !s.declaration) continue;
    const d = s.declaration;
    if (t.isVariableDeclaration(d)) for (const v of d.declarations) for (const name of Object.keys(t.getBindingIdentifiers(v.id))) declared.add(name);
    else if ((t.isFunctionDeclaration(d) || t.isClassDeclaration(d) || t.isTSTypeAliasDeclaration(d) || t.isTSInterfaceDeclaration(d) || t.isTSEnumDeclaration(d)) && d.id) declared.add(d.id.name);
  }
  if (!declared.size) return body;
  return body.flatMap((s) => {
    if (!t.isExportNamedDeclaration(s) || s.declaration || s.source) return [s];
    const kept = s.specifiers.filter((sp) => !(t.isExportSpecifier(sp) && t.isIdentifier(sp.local) && declared.has(sp.local.name) && (t.isIdentifier(sp.exported) ? sp.exported.name : sp.exported.value) === sp.local.name));
    if (kept.length === s.specifiers.length) return [s];
    return kept.length ? [Object.assign(t.exportNamedDeclaration(null, kept), { exportKind: s.exportKind })] : [];
  });
}

/** Angular's class decorators: a component named like one keeps that name only as its export (see below). */
export const DECORATOR_NAMES: ReadonlySet<string> = new Set(['Component', 'Directive']);

/**
 * A component named like an Angular decorator (`export const Component = …`): its class cannot have that name, which the
 * decorator import holds (and an aliased decorator import hides the component from the compiler), so the class is
 * `ComponentComponent` and is exported under its React name (`export { ComponentComponent as Component }`).
 */
/**
 * A type the file declares under a component's name (`type Signup = { … }` beside `function Signup()`): React keeps a
 * type and a function of one name apart, a class is a type itself, so the type takes another name (`SignupData`), in
 * its declaration and every type reference to it. Returns the renames (from → to), to be reported: a file that imports
 * the type by its old name gets the class.
 */
export function renameTypesNamedLikeClasses(body: t.Statement[]): Map<string, string> {
  const classes = new Set<string>();
  const declared = new Set<string>();
  for (const s of body) {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isClassDeclaration(d) && d.id) classes.add(d.id.name);
    if ((t.isTSTypeAliasDeclaration(d) || t.isTSInterfaceDeclaration(d)) && d.id) declared.add(d.id.name);
  }
  const renames = new Map<string, string>();
  for (const name of declared) {
    if (!classes.has(name)) continue;
    let to = `${name}Data`;
    for (let i = 2; classes.has(to) || declared.has(to); i++) to = `${name}Data${i}`;
    renames.set(name, to);
  }
  if (!renames.size) return renames;
  for (const s of body)
    t.traverseFast(s, (n) => {
      if ((t.isTSTypeAliasDeclaration(n) || t.isTSInterfaceDeclaration(n)) && renames.has(n.id.name)) n.id.name = renames.get(n.id.name) ?? n.id.name;
      else if (t.isTSTypeReference(n) && t.isIdentifier(n.typeName) && renames.has(n.typeName.name)) n.typeName.name = renames.get(n.typeName.name) ?? n.typeName.name;
      else if (t.isExportSpecifier(n) && n.exportKind === 'type' && t.isIdentifier(n.local) && renames.has(n.local.name)) n.local.name = renames.get(n.local.name) ?? n.local.name;
    });
  return renames;
}

export function renameDecoratorNamedClasses(body: t.Statement[]): t.Statement[] {
  const renames = new Map<string, string>();
  for (const s of body) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isClassDeclaration(decl) && decl.id && DECORATOR_NAMES.has(decl.id.name)) renames.set(decl.id.name, `${decl.id.name}Component`);
  }
  if (!renames.size) return body;
  const rename = (n: t.Node, parent: t.Node | null): void => {
    if (t.isDecorator(n)) {
      // the decorator's own name stays; its arguments (imports, providers) are renamed
      if (t.isCallExpression(n.expression)) for (const a of n.expression.arguments) rename(a, n.expression);
      return;
    }
    if (t.isImportDeclaration(n)) return;
    if (t.isIdentifier(n) && renames.has(n.name)) {
      const isKey = parent && (t.isObjectProperty(parent) || t.isClassProperty(parent) || t.isClassMethod(parent)) && parent.key === n && !parent.computed;
      const isMember = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed;
      if (!isKey && !isMember) n.name = renames.get(n.name) ?? n.name;
      return;
    }
    for (const c of childNodes(n)) rename(c.node, n);
  };
  const out: t.Statement[] = [];
  for (const s of body) {
    if (t.isExportNamedDeclaration(s) && t.isClassDeclaration(s.declaration) && s.declaration.id && renames.has(s.declaration.id.name)) {
      const name = s.declaration.id.name;
      rename(s.declaration, s);
      out.push(s.declaration, t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier(renames.get(name) ?? name), t.identifier(name))]));
      continue;
    }
    rename(s, null);
    out.push(s);
  }
  return out;
}

/**
 * React values the emitted code still names (a React hook no rule converts, such as `useSyncExternalStore`): the React
 * import is gone, so each is reported where it would otherwise fail as an unknown name.
 */
export function leftoverReactValues(mod: ModuleIR, body: t.Statement[]): string[] {
  const react = new Set<string>();
  for (const decl of mod.imports) {
    if (classifyImport(decl.source.value) !== 'react' || decl.importKind === 'type') continue;
    // named imports (`useSyncExternalStore`); the namespace (`React.Children`) is reported where it is read (react-runtime)
    for (const s of decl.specifiers) if (t.isImportSpecifier(s) && s.importKind !== 'type') react.add(s.local.name);
  }
  const found = new Set<string>();
  if (!react.size) return [];
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n) || t.isTSInterfaceDeclaration(n) || t.isTSTypeAliasDeclaration(n) || t.isImportDeclaration(n)) return;
    if (t.isIdentifier(n)) {
      const property = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed;
      const key = parent && (t.isObjectProperty(parent) || t.isClassProperty(parent) || t.isClassMethod(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed;
      if (!property && !key && react.has(n.name)) found.add(n.name);
      return;
    }
    for (const c of childNodes(n)) visit(c.node, n);
  };
  for (const s of body) visit(s, null);
  return [...found].sort();
}

/**
 * The component a file exports under a name, followed through barrels (`export { PcCase } from './shell'`,
 * `export * from './parts'`) and aliases (`export const Card = CardRoot`); `default` for the default export.
 */
export function exportedComponent(file: string, name: string, ctx: WebContext, depth = 0): ComponentIR | null {
  const mod = ctx.moduleOf?.(file);
  if (!mod || depth > 8) return null;
  const own = name === 'default' ? mod.defaultExport : name;
  const real = own ? (mod.aliases.get(own) ?? own) : null;
  const found = real ? mod.components.find((c) => c.name === real) : undefined;
  if (found) return found;
  for (const re of mod.reexports) {
    const resolved = re.source ? resolveLocal(file, re.source.value, ctx.project) : null;
    if (!resolved) continue;
    if (t.isExportAllDeclaration(re)) {
      if (name === 'default') continue;
      const c = exportedComponent(resolved, name, ctx, depth + 1);
      if (c) return c;
      continue;
    }
    for (const s of re.specifiers) {
      const exported = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
      if (exported !== name) continue;
      const local = t.isExportSpecifier(s) ? (t.isIdentifier(s.local) ? s.local.name : 'default') : t.isExportDefaultSpecifier(s) ? 'default' : null;
      if (local) return exportedComponent(resolved, local, ctx, depth + 1);
    }
  }
  return null;
}
