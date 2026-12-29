import * as t from '@babel/types';
import type { FormImport } from '../types.js';

/** What every reader asks of the code of a file outside its components: what it takes from others and what it hands on. */

/** A declaration with only some of the names it declares, exported or not as it was. */
export function withDeclarations(s: t.Statement, inner: t.VariableDeclaration, declarations: t.VariableDeclarator[]): t.Statement {
  const declaration = { ...inner, declarations };
  return s === inner ? declaration : ({ ...s, declaration } as t.Statement);
}

/** The names a file exports in a list of their own, and under which name when it is another one. */
export function exportsOf(statements: t.Statement[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const s of statements) {
    if (!t.isExportNamedDeclaration(s) || s.source) continue;
    for (const x of s.specifiers) {
      if (!t.isExportSpecifier(x)) continue;
      const as = t.isIdentifier(x.exported) ? x.exported.name : x.exported.value;
      out.set(x.local.name, as === x.local.name ? null : as);
    }
  }
  return out;
}

export function declaredHere(statements: t.Statement[], name: string): boolean {
  return statements.some((s) => {
    const inner = (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) && s.declaration ? s.declaration : s;
    if (t.isVariableDeclaration(inner)) return inner.declarations.some((d) => t.isIdentifier(d.id, { name }));
    return 'id' in inner && t.isIdentifier(inner.id as t.Node | null, { name });
  });
}

export function importsOf(s: t.ImportDeclaration): FormImport[] {
  const from = s.source.value;
  const typeOnly = s.importKind === 'type' || s.importKind === 'typeof';
  if (!s.specifiers.length) return [{ from, imported: '', local: '', typeOnly }];
  return s.specifiers.map((x): FormImport => {
    if (t.isImportDefaultSpecifier(x)) return { from, imported: 'default', local: x.local.name, typeOnly };
    if (t.isImportNamespaceSpecifier(x)) return { from, imported: '*', local: x.local.name, typeOnly };
    return { from, imported: t.isIdentifier(x.imported) ? x.imported.name : x.imported.value, local: x.local.name, typeOnly: typeOnly || x.importKind === 'type' };
  });
}
