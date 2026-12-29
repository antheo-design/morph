import { posix } from 'node:path';
import * as t from '@babel/types';
import { parseSource } from '../../analyzer/parse.js';
import { namesOf } from '../scope.js';

/** A value or type declared at the top of a file. */
export interface Declared {
  file: string;
  node:
    | t.TSInterfaceDeclaration
    | t.TSTypeAliasDeclaration
    | t.TSEnumDeclaration
    | t.FunctionDeclaration
    | t.ClassDeclaration
    | t.VariableDeclarator;
}

/** What a name in a file stands for: something declared in one of the files, something of a package, or neither. */
export type Found =
  | { in: 'files'; declared: Declared }
  /** a name taken out of a value by a pattern: `const [useMenu, provideMenu] = createContext()` */
  | { in: 'files'; part: { file: string; node: t.VariableDeclarator } }
  | { in: 'files'; component: string }
  | { in: 'package'; from: string; imported: string }
  | null;

/**
 * The files of one conversion, looked at by the names they declare. A component's props, a composable's results and the
 * shape of a value are often written in another file; this finds them. Only files that were handed in are opened.
 */
export abstract class ProjectFiles {
  private readonly parsed = new Map<string, t.Statement[]>();
  private readonly setups = new Map<string, t.Statement[]>();
  private readonly found = new Map<string, Found>();
  readonly paths: string[];

  constructor(protected readonly files: ReadonlyMap<string, string>) {
    this.paths = [...files.keys()];
  }

  /** How the framework's component files end (`.vue`). */
  protected abstract readonly componentEnd: string;

  /** The scripts of a component file: what stands outside the component, and what runs for each one. Null without the latter. */
  protected abstract scripts(file: string, code: string): { outside: t.Statement[]; setup: t.Statement[] | null };

  /** The members of a type of a package that the reader knows without its files. */
  packageType(_from: string, _imported: string): t.TSTypeLiteral | null {
    return null;
  }

  /** A module's statements, as the reader wants to look at them. */
  protected module(statements: t.Statement[]): t.Statement[] {
    return statements;
  }

  /** The statements of a script file; for a framework whose scripts hold more than the plain language (decorators). */
  protected parse(code: string, file: string): t.Statement[] {
    return parseSource(code, file).program.body;
  }

  text(file: string): string | undefined {
    return this.files.get(file);
  }

  isComponent(file: string): boolean {
    return file.endsWith(this.componentEnd);
  }

  /** Whether a file is written in TypeScript. */
  isTyped(file: string): boolean {
    return /\.[mc]?tsx?$/.test(file) || (this.isComponent(file) && /<script\b[^>]*\blang=["']?(?:tsx?|typescript)\b/.test(this.text(file) ?? ''));
  }

  /** The file an import of this file reaches, or null for a package and for a file that was not handed in. */
  resolve(from: string, spec: string): string | null {
    const candidates = (base: string): string[] => [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', this.componentEnd, '/index.ts', '/index.js', `/index${this.componentEnd}`].map((end) => base + end), base.replace(/\.js$/, '.ts')];
    if (/^\.{1,2}(\/|$)/.test(spec)) {
      const base = join(from.replace(/[^/]*$/, ''), spec);
      return candidates(base).find((p) => this.files.has(p)) ?? null;
    }
    // a path alias (`@/lib/utils`, `~/x`, `src/x`): from the `src` folder the file is in, or from the top; else the one
    // file whose path ends that way
    const tail = /^(?:@|~|#)?\/(.+)$/.exec(spec)?.[1] ?? /^src\/(.+)$/.exec(spec)?.[1];
    if (!tail) return null;
    for (const root of [/^(?:.*\/)?src\//.exec(from)?.[0], '', 'src/']) {
      const found = root === undefined ? undefined : candidates(root + tail).find((p) => this.files.has(p));
      if (found) return found;
    }
    const ends = new Set(candidates(tail));
    const matches = this.paths.filter((p) => [...ends].some((e) => p === e || p.endsWith(`/${e}`)));
    return matches.length === 1 ? matches[0]! : null;
  }

  /** What runs for each component of a component file; empty for every other file. */
  setup(file: string): t.Statement[] {
    this.statements(file);
    return this.setups.get(file) ?? [];
  }

  /** A file's top statements: of both scripts for a component file. Empty for one that does not parse. */
  statements(file: string): t.Statement[] {
    const known = this.parsed.get(file);
    if (known) return known;
    this.parsed.set(file, []);
    const code = this.files.get(file);
    if (code === undefined) return [];
    let read: { outside: t.Statement[]; setup: t.Statement[] | null } = { outside: [], setup: null };
    try {
      if (this.isComponent(file)) read = this.scripts(file, code);
      else if (/\.[mc]?[jt]sx?$/.test(file)) read.outside = this.parse(code, file);
    } catch {
      // a file that does not parse is reported when it is read itself
    }
    const { outside, setup } = read;
    const inside = setup && this.module(setup);
    if (inside) this.setups.set(file, inside);
    const out = [...this.module(outside), ...(inside ?? [])];
    this.parsed.set(file, out);
    return out;
  }

  /** Finds what a name means at the top of a file, through imports and re-exports. */
  find(file: string, name: string, depth = 0): Found {
    if (depth > 12) return null;
    const key = `${file}\n${name}`;
    const known = this.found.get(key);
    if (known !== undefined) return known;
    const found = this.look(file, name, depth);
    // deep inside others, null can mean that the search was given up
    if (found || !depth) this.found.set(key, found);
    return found;
  }

  private look(file: string, name: string, depth: number): Found {
    for (const s of this.statements(file)) {
      if (t.isImportDeclaration(s)) {
        for (const spec of s.specifiers) {
          if (spec.local.name !== name) continue;
          const imported = t.isImportDefaultSpecifier(spec) ? 'default' : t.isImportNamespaceSpecifier(spec) ? '*' : nameOf(spec.imported);
          return this.reach(file, s.source.value, imported, depth);
        }
        continue;
      }
      const declared = declaredIn(s, name, file);
      if (declared) return declared;
    }
    return null;
  }

  /** Where a name is imported from, when that is a file of the project that was not handed in. */
  missing(file: string, name: string): string | null {
    for (const s of this.statements(file)) {
      if (!t.isImportDeclaration(s) || !s.specifiers.some((x) => x.local.name === name)) continue;
      return /^[./]/.test(s.source.value) && !this.resolve(file, s.source.value) ? s.source.value : null;
    }
    return null;
  }

  /** Finds what a file exports under a name. */
  exported(file: string, name: string, depth = 0): Found {
    if (depth > 12) return null;
    if (name === 'default' && this.isComponent(file)) return { in: 'files', component: file };
    for (const s of this.statements(file)) {
      if (t.isExportNamedDeclaration(s)) {
        const own = s.declaration ? declaredIn(s, name, file) : null;
        if (own) return own;
        for (const spec of s.specifiers) {
          if (!t.isExportSpecifier(spec) || nameOf(spec.exported) !== name) continue;
          return s.source ? this.reach(file, s.source.value, spec.local.name, depth) : this.find(file, spec.local.name, depth + 1);
        }
      } else if (t.isExportAllDeclaration(s)) {
        const found = this.reach(file, s.source.value, name, depth);
        if (found?.in === 'files') return found;
      } else if (name === 'default' && t.isExportDefaultDeclaration(s)) {
        if (t.isFunctionDeclaration(s.declaration) || t.isClassDeclaration(s.declaration)) return { in: 'files', declared: { file, node: s.declaration } };
        if (t.isIdentifier(s.declaration)) return this.find(file, s.declaration.name, depth + 1);
      }
    }
    return null;
  }

  private reach(from: string, spec: string, imported: string, depth: number): Found {
    const file = this.resolve(from, spec);
    if (file) return imported === '*' ? null : this.exported(file, imported, depth + 1);
    return /^[./]/.test(spec) ? null : { in: 'package', from: spec, imported };
  }
}

function declaredIn(s: t.Statement, name: string, file: string): Found {
  const node = declaredAs(s, name);
  if (node) return { in: 'files', declared: { file, node } };
  const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
  const part = t.isVariableDeclaration(inner) ? inner.declarations.find((d) => !t.isIdentifier(d.id) && namesOf(d.id).includes(name)) : null;
  return part ? { in: 'files', part: { file, node: part } } : null;
}

function declaredAs(statement: t.Statement, name: string): Declared['node'] | null {
  const s = (t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)) && statement.declaration ? statement.declaration : statement;
  if (t.isVariableDeclaration(s)) return s.declarations.find((d) => t.isIdentifier(d.id, { name })) ?? null;
  const named = t.isTSInterfaceDeclaration(s) || t.isTSTypeAliasDeclaration(s) || t.isTSEnumDeclaration(s) || t.isFunctionDeclaration(s) || t.isClassDeclaration(s);
  return named && s.id?.name === name ? s : null;
}

function nameOf(node: t.Identifier | t.StringLiteral): string {
  return t.isIdentifier(node) ? node.name : node.value;
}

function join(folder: string, spec: string): string {
  // a path that starts with a slash keeps it; a file in the first folder has no folder at all
  const parts: string[] = folder.split('/').filter((p, i) => p !== '' || (i === 0 && folder !== ''));
  for (const part of spec.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/** One file as another imports it. */
export function pathTo(from: string, to: string): string {
  const path = posix.relative(posix.dirname(from), to).replace(/\.[mc]?[jt]sx?$/, '');
  return path.startsWith('.') ? path : `./${path}`;
}
