import * as t from '@babel/types';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import type { ModuleIR } from './model.js';
import { typeRefName, unwrap } from './lower.js';

export interface TypeMember {
  type: t.TSType | null;
  optional: boolean;
  /** the file that declares the member (its type's names resolve there) */
  file: string;
}

export type Members = Map<string, TypeMember>;

/** React's HTML attribute types: members come from the DOM, the targets map them on their own. */
const HTML_TYPES = /HTMLAttributes$|^SVGProps$|^SVGAttributes$|^LucideProps$|^ComponentProps(WithoutRef|WithRef)?$|^DetailedHTMLProps$|^PropsWithChildren$/;

/** What a file imports, by the names it has there. */
type Imports = ReadonlyMap<string, { file: string; name: string }>;

/**
 * Resolves a props type to its members across the compiled files: local and imported interfaces (with their
 * `extends`), type aliases, intersections, object literals and the Omit / Pick / Partial / Required utilities, with
 * keys given as string literals or as `(typeof KEYS)[number]` over a const array. Returns null when any part cannot be
 * seen into, so callers keep the type as it was.
 */
export class TypeResolver {
  /** a file being lowered (not in `modules` yet): its imports, by local name (see membersWhileLowering) */
  private lowering: { file: string; imports: Imports } | null = null;

  constructor(
    private readonly modules: Map<string, ModuleIR>,
    private readonly project: Project,
  ) {}

  /**
   * The members of a type a file being lowered names but does not declare: the file's own names resolve through its
   * imports (it is not in `modules` yet); everything else resolves as `members` does. Null when any part cannot be
   * seen into (a type the file itself declares among them included).
   */
  membersWhileLowering(type: t.TSType, file: string, imports: Imports): Members | null {
    return this.whileLowering(file, imports, () => this.members(type, file));
  }

  /** Whether every prop of such a type is known by its name: all of it can be seen into, and no element's attributes are in it. */
  isClosedWhileLowering(type: t.TSType, file: string, imports: Imports): boolean {
    return this.whileLowering(file, imports, () => this.members(type, file) !== null && !this.extendsHtml(type, file));
  }

  private whileLowering<A>(file: string, imports: Imports, ask: () => A): A {
    if (this.modules.has(file)) return ask();
    this.lowering = { file, imports };
    try {
      return ask();
    } finally {
      this.lowering = null;
    }
  }

  members(type: t.TSType, file: string, depth = 0): Members | null {
    if (depth > 12) return null;
    if (t.isTSParenthesizedType(type)) return this.members(type.typeAnnotation, file, depth + 1);
    if (t.isTSTypeLiteral(type)) return literalMembers(type.members, file);
    if (t.isTSIntersectionType(type)) {
      const out: Members = new Map();
      for (const part of type.types) {
        const m = this.members(part, file, depth + 1);
        if (!m) return null;
        for (const [k, v] of m) if (!out.has(k)) out.set(k, v);
      }
      return out;
    }
    if (!t.isTSTypeReference(type)) return null;
    const name = typeRefName(type) ?? '';
    const params = type.typeParameters?.params ?? [];
    if (HTML_TYPES.test(name)) return new Map();
    if ((name === 'Omit' || name === 'Pick') && params[0] && params[1]) {
      const base = this.members(params[0], file, depth + 1);
      const keys = this.keys(params[1], file);
      if (!base || !keys) return null;
      return new Map([...base].filter(([k]) => (name === 'Omit' ? !keys.has(k) : keys.has(k))));
    }
    if ((name === 'Partial' || name === 'Required') && params[0]) {
      const base = this.members(params[0], file, depth + 1);
      if (!base) return null;
      return new Map([...base].map(([k, v]) => [k, { ...v, optional: name === 'Partial' }]));
    }
    if (!t.isIdentifier(type.typeName)) return null;
    const found = this.declaration(type.typeName.name, file);
    if (!found) return null;
    const { decl, file: declFile } = found;
    if (t.isTSTypeAliasDeclaration(decl)) return this.members(decl.typeAnnotation, declFile, depth + 1);
    const out: Members = new Map();
    for (const h of decl.extends ?? []) {
      const ref = t.tsTypeReference(h.expression as t.Identifier | t.TSQualifiedName, h.typeParameters ?? null);
      const m = this.members(ref, declFile, depth + 1);
      if (!m) return null;
      for (const [k, v] of m) out.set(k, v);
    }
    for (const [k, v] of literalMembers(decl.body.body, declFile)) out.set(k, v);
    return out;
  }

  /** Whether a props type extends React's HTML attributes somewhere (the component forwards DOM attributes). */
  extendsHtml(type: t.TSType, file: string, depth = 0): boolean {
    if (depth > 12) return false;
    if (t.isTSIntersectionType(type)) return type.types.some((p) => this.extendsHtml(p, file, depth + 1));
    if (!t.isTSTypeReference(type)) return false;
    const name = typeRefName(type) ?? '';
    if (HTML_TYPES.test(name) && name !== 'PropsWithChildren') return true;
    const first = type.typeParameters?.params[0];
    if ((name === 'Omit' || name === 'Pick' || name === 'Partial') && first) return this.extendsHtml(first, file, depth + 1);
    if (!t.isIdentifier(type.typeName)) return false;
    const found = this.declaration(type.typeName.name, file);
    if (!found) return false;
    if (t.isTSTypeAliasDeclaration(found.decl)) return this.extendsHtml(found.decl.typeAnnotation, found.file, depth + 1);
    return (found.decl.extends ?? []).some((h) => this.extendsHtml(t.tsTypeReference(h.expression as t.Identifier, h.typeParameters ?? null), found.file, depth + 1));
  }

  /** Whether a name a file exports (or imports and re-exports) is only a type: it must be imported with `import type`. */
  isTypeOnly(name: string, file: string): boolean {
    const found = this.declaration(name, file);
    if (!found) return false;
    const mod = this.modules.get(found.file);
    if (!mod) return true;
    // a value of the same name (a const, function, class or enum) makes it a value import
    for (const stmt of mod.moduleBody) {
      const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
      if (decl && !t.isTSInterfaceDeclaration(decl) && !t.isTSTypeAliasDeclaration(decl) && Object.keys(t.getOuterBindingIdentifiers(decl)).includes(name)) return false;
      if (t.isTSEnumDeclaration(decl) && decl.id.name === name) return false;
    }
    return !mod.components.some((c) => c.name === name) && !mod.hooks.some((h) => h.name === name);
  }

  /** The string keys of `'a' | 'b'`, `keyof typeof X` or `(typeof X)[number]` over a const array of strings. */
  private keys(type: t.TSType, file: string): Set<string> | null {
    if (t.isTSLiteralType(type) && t.isStringLiteral(type.literal)) return new Set([type.literal.value]);
    if (t.isTSUnionType(type)) {
      const out = new Set<string>();
      for (const part of type.types) {
        const k = this.keys(part, file);
        if (!k) return null;
        for (const x of k) out.add(x);
      }
      return out;
    }
    if (t.isTSParenthesizedType(type)) return this.keys(type.typeAnnotation, file);
    if (t.isTSIndexedAccessType(type) && t.isTSTypeQuery(unwrapParens(type.objectType)) && t.isTSNumberKeyword(type.indexType)) {
      const query = unwrapParens(type.objectType) as t.TSTypeQuery;
      if (!t.isIdentifier(query.exprName)) return null;
      const init = this.constInit(query.exprName.name, file);
      if (!t.isArrayExpression(init)) return null;
      const out = new Set<string>();
      for (const el of init.elements) {
        if (!t.isStringLiteral(el)) return null;
        out.add(el.value);
      }
      return out;
    }
    if (t.isTSTypeOperator(type) && type.operator === 'keyof' && t.isTSTypeQuery(type.typeAnnotation) && t.isIdentifier(type.typeAnnotation.exprName)) {
      const init = this.constInit(type.typeAnnotation.exprName.name, file);
      if (!t.isObjectExpression(init)) return null;
      const out = new Set<string>();
      for (const p of init.properties) {
        if (t.isObjectProperty(p) && t.isIdentifier(p.key) && !p.computed) out.add(p.key.name);
        else if (t.isObjectProperty(p) && t.isStringLiteral(p.key)) out.add(p.key.value);
        else return null;
      }
      return out;
    }
    return null;
  }

  private constInit(name: string, file: string): t.Expression | null {
    const mod = this.modules.get(file);
    if (!mod) return null;
    for (const stmt of mod.moduleBody) {
      const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
      if (!t.isVariableDeclaration(decl)) continue;
      for (const d of decl.declarations) if (t.isIdentifier(d.id, { name }) && d.init) return unwrap(d.init);
    }
    const imported = this.importOf(name, file);
    return imported ? this.constInit(imported.name, imported.file) : null;
  }

  private importOf(name: string, file: string): { file: string; name: string } | null {
    const mod = this.modules.get(file);
    if (!mod) return (this.lowering?.file === file ? this.lowering.imports.get(name) : undefined) ?? null;
    for (const imp of mod.imports) {
      for (const s of imp.specifiers) {
        if (s.local.name !== name || t.isImportNamespaceSpecifier(s)) continue;
        const resolved = resolveLocal(file, imp.source.value, this.project);
        if (!resolved) return null;
        const importedName = t.isImportDefaultSpecifier(s) ? 'default' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
        return { file: resolved, name: importedName };
      }
    }
    return null;
  }

  private declaration(name: string, file: string, depth = 0): { decl: t.TSInterfaceDeclaration | t.TSTypeAliasDeclaration; file: string } | null {
    if (depth > 8) return null;
    const mod = this.modules.get(file);
    if (!mod) {
      const imported = this.lowering?.file === file ? this.lowering.imports.get(name) : undefined;
      return imported ? this.declaration(imported.name, imported.file, depth + 1) : null;
    }
    for (const stmt of mod.moduleBody) {
      const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
      if ((t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl)) && decl.id.name === name) return { decl, file };
    }
    const imported = this.importOf(name, file);
    if (imported) return this.declaration(imported.name, imported.file, depth + 1);
    // re-exported through a barrel: export { X } from './x' or export * from './x'
    for (const re of mod.reexports) {
      const resolved = re.source ? resolveLocal(file, re.source.value, this.project) : null;
      if (!resolved) continue;
      if (t.isExportAllDeclaration(re)) {
        const found = this.declaration(name, resolved, depth + 1);
        if (found) return found;
      } else {
        for (const s of re.specifiers) {
          if (t.isExportSpecifier(s) && (t.isIdentifier(s.exported) ? s.exported.name : s.exported.value) === name) return this.declaration(s.local.name, resolved, depth + 1);
        }
      }
    }
    return null;
  }
}

function unwrapParens(type: t.TSType): t.TSType {
  return t.isTSParenthesizedType(type) ? unwrapParens(type.typeAnnotation) : type;
}

function literalMembers(members: t.TSTypeElement[], file: string): Members {
  const out: Members = new Map();
  for (const m of members) {
    if (t.isTSPropertySignature(m) && (t.isIdentifier(m.key) || t.isStringLiteral(m.key)) && !m.computed) {
      const key = t.isIdentifier(m.key) ? m.key.name : m.key.value;
      out.set(key, { type: m.typeAnnotation?.typeAnnotation ?? null, optional: !!m.optional, file });
    } else if (t.isTSMethodSignature(m) && t.isIdentifier(m.key)) {
      out.set(m.key.name, { type: methodType(m), optional: !!m.optional, file });
    }
  }
  return out;
}

/** `onChange(value: string): void` in a type, as the function it is. */
export const methodType = (m: t.TSMethodSignature): t.TSFunctionType => t.tsFunctionType(m.typeParameters, m.parameters, m.typeAnnotation ?? t.tsTypeAnnotation(t.tsVoidKeyword()));
