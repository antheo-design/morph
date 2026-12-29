import * as t from '@babel/types';
import { posix, relative } from 'node:path';
import { resolveLocal } from '../../analyzer/deps.js';
import { toPosix } from '../../utils/fs-safe.js';
import { importPath } from '../shared/layout.js';
import { packageRange } from './machine/index.js';
import type { NativeContext } from './plan.js';
import { namesIn, namesRead } from './tree.js';
import { isSheet } from '../../analyzer/sheets.js';

interface Asked {
  from: string;
  name: string;
  local: string;
  type: boolean;
}

/** One output file's imports: the source's own, rewritten, and the names the passes asked for. */
export class ImportBook {
  private readonly taken: Set<string>;
  private readonly asked = new Map<string, Asked>();

  /** what the source has from React already, by the name it has there: the one package both sides share */
  private readonly own = new Map<string, string>();

  constructor(ast: t.File, private readonly out: string) {
    this.taken = namesIn(ast);
    for (const s of ast.program.body) {
      if (!t.isImportDeclaration(s) || s.source.value !== 'react' || s.importKind === 'type') continue;
      for (const one of s.specifiers) if (t.isImportSpecifier(one) && one.importKind !== 'type' && t.isIdentifier(one.imported)) this.own.set(one.imported.name, one.local.name);
    }
  }

  use(from: string, name: string, options: { as?: string; type?: boolean } = {}): string {
    const own = from === 'react' ? this.own.get(name) : undefined;
    if (own) return own;
    const key = `${from}\0${name}`;
    const known = this.asked.get(key);
    if (known) {
      // a name asked for as a value and as a type is one import, of the value
      if (!options.type) known.type = false;
      return known.local;
    }
    const local = this.free(options.as ?? (name === 'default' || name === '*' ? lastPart(from) : name));
    this.asked.set(key, { from, name, local, type: options.type ?? false });
    return local;
  }

  /** `Text`, or `NativeText` when the source has a `Text` of its own, then `NativeText2`. */
  private free(wanted: string): string {
    const upper = /^[A-Z]/.test(wanted);
    const candidates = [wanted, upper ? `Native${wanted}` : `native${wanted.charAt(0).toUpperCase()}${wanted.slice(1)}`];
    let local = candidates.find((c) => !this.taken.has(c));
    for (let i = 2; !local; i++) if (!this.taken.has(`${candidates[1]}${i}`)) local = `${candidates[1]}${i}`;
    this.taken.add(local);
    return local;
  }

  /** The file's statements with its final imports first: paths resolved, removed modules gone, unused names left out. */
  write(body: t.Statement[], ctx: NativeContext): t.Statement[] {
    const code = body.filter((s) => !t.isImportDeclaration(s));
    const read = namesRead(code);
    const imports: t.ImportDeclaration[] = [];
    for (const statement of body) {
      if (!t.isImportDeclaration(statement)) continue;
      const written = statement.source.value;
      const local = resolveLocal(ctx.file, written, ctx.project);
      // a style sheet's rules are in the output's own style table (look pass)
      if (isSheet(local ?? written)) continue;
      const mapped = ctx.imports.get(written);
      if (mapped === null) continue;
      const bare = statement.specifiers.length === 0;
      statement.specifiers = statement.specifiers.filter((s) => read.has(s.local.name));
      if (!bare && !statement.specifiers.length) continue;
      if (mapped !== undefined) statement.source = t.stringLiteral(mapped);
      else if (local) statement.source = t.stringLiteral(this.localPath(local, ctx));
      imports.push(statement);
    }
    const added = [...this.asked.values()].filter((a) => read.has(a.local));
    for (const from of [...new Set(added.map((a) => a.from))].sort()) imports.push(...this.declare(from, added.filter((a) => a.from === from), imports));
    for (const from of moduleSources(imports, code)) {
      const name = packageName(from);
      if (name) ctx.conversion.packages.set(name, packageRange(name));
    }
    this.rewriteOtherSources(code, ctx);
    return [...imports, ...code];
  }

  /** Aliases (`@/lib/utils`) become relative paths, so the output needs none of the web project's settings. */
  private localPath(file: string, ctx: NativeContext): string {
    const known = ctx.conversion.files.get(file);
    const target = known ? known.out : toPosix(relative(ctx.project.root, file)).replace(/\.(jsx|js|mts|mjs)$/, '.ts');
    return target.endsWith('.json') ? withDot(posix.relative(posix.dirname(this.out), target)) : importPath(this.out, target);
  }

  /** `export … from './x'`, `import('./x')` and the type `import('./x').Size` follow the same rules as import statements. */
  private rewriteOtherSources(code: t.Statement[], ctx: NativeContext): void {
    const settle = (source: t.StringLiteral): void => {
      const local = resolveLocal(ctx.file, source.value, ctx.project);
      const next = ctx.imports.get(source.value) ?? (local && !isSheet(local) ? this.localPath(local, ctx) : null);
      if (next && next !== source.value) {
        source.value = next;
        source.extra = undefined;
      }
    };
    for (const statement of code) {
      t.traverseFast(statement, (n) => {
        if ((t.isExportNamedDeclaration(n) || t.isExportAllDeclaration(n)) && n.source) settle(n.source);
        else if (t.isCallExpression(n) && t.isImport(n.callee) && t.isStringLiteral(n.arguments[0])) settle(n.arguments[0]);
        else if (t.isImportExpression(n) && t.isStringLiteral(n.source)) settle(n.source);
        else if (t.isTSImportType(n) && t.isStringLiteral(n.argument)) settle(n.argument);
      });
    }
  }

  /** Statements for the names asked of one module; names join a statement the source already has for it. */
  private declare(from: string, asked: Asked[], existing: t.ImportDeclaration[]): t.ImportDeclaration[] {
    const made: t.ImportDeclaration[] = [];
    const specifier = (a: Asked): t.ImportSpecifier => {
      const s = t.importSpecifier(t.identifier(a.local), t.identifier(a.name));
      if (a.type) s.importKind = 'type';
      return s;
    };
    const named = asked.filter((a) => a.name !== 'default' && a.name !== '*').sort((a, b) => a.name.localeCompare(b.name, 'en'));
    const fallback = asked.find((a) => a.name === 'default');
    const namespace = asked.find((a) => a.name === '*');
    if (namespace) made.push(t.importDeclaration([t.importNamespaceSpecifier(t.identifier(namespace.local))], t.stringLiteral(from)));
    const host = existing.find((d) => d.source.value === from && d.importKind !== 'type' && !d.specifiers.some((s) => t.isImportNamespaceSpecifier(s)));
    if (host && !fallback) {
      host.specifiers.push(...named.map(specifier));
      return made;
    }
    if (!fallback && !named.length) return made;
    const onlyTypes = !fallback && named.every((a) => a.type);
    const declaration = t.importDeclaration([...(fallback ? [t.importDefaultSpecifier(t.identifier(fallback.local))] : []), ...named.map((a) => specifier(onlyTypes ? { ...a, type: false } : a))], t.stringLiteral(from));
    if (onlyTypes) declaration.importKind = 'type';
    made.push(declaration);
    return made;
  }
}

function moduleSources(imports: t.ImportDeclaration[], code: t.Statement[]): Set<string> {
  const sources = new Set<string>();
  for (const d of imports) if (d.importKind !== 'type') sources.add(d.source.value);
  for (const s of code) if ((t.isExportNamedDeclaration(s) || t.isExportAllDeclaration(s)) && s.source && s.exportKind !== 'type') sources.add(s.source.value);
  return sources;
}

/** The npm package a module path belongs to, or null for a file of the output. */
export function packageName(from: string): string | null {
  if (from.startsWith('.') || from.startsWith('/')) return null;
  const parts = from.split('/');
  return from.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? null);
}

function lastPart(from: string): string {
  const part = from.split('/').pop() ?? from;
  return part.replace(/[^A-Za-z0-9]+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/^[^A-Za-z_$]+/, '') || 'module';
}

function withDot(path: string): string {
  return path.startsWith('.') ? path : `./${path}`;
}
