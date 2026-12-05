import { existsSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import type { Project } from '../analyzer/deps.js';

/**
 * M6 (--extract-ui): TypeScript's checker over the React source as written (the project's tsconfig and its installed
 * types), and a printer that writes a type out in full, with no import: the sliced component and its contract file must
 * not name the router's, the store's or the server's modules. A type the printer cannot write exactly (`any`,
 * `unknown`, a type that refers to itself, an overloaded function) is null, and the caller refuses the slice.
 */
export class SliceChecker {
  private program: ts.Program | null = null;

  constructor(
    private readonly project: Project,
    private readonly files: string[],
  ) {}

  get checker(): ts.TypeChecker {
    return this.setup().getTypeChecker();
  }

  private setup(): ts.Program {
    if (this.program) return this.program;
    const configPath = join(this.project.root, 'tsconfig.json');
    let options: ts.CompilerOptions = { jsx: ts.JsxEmit.ReactJSX, strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
    if (existsSync(configPath)) {
      const config = ts.readConfigFile(configPath, ts.sys.readFile);
      if (!config.error) options = ts.parseJsonConfigFileContent(config.config, ts.sys, this.project.root).options;
    }
    this.program = ts.createProgram(this.files.filter((f) => /\.(tsx?|jsx?)$/.test(f)), { ...options, noEmit: true, skipLibCheck: true, incremental: false });
    return this.program;
  }

  /** The identifier of a file that starts at `offset` (the same text Babel parsed, so its offsets are TypeScript's). */
  identifierAt(file: string, offset: number): ts.Identifier | null {
    const sf = this.setup().getSourceFile(file);
    if (!sf) return null;
    let found: ts.Identifier | null = null;
    const visit = (n: ts.Node): void => {
      if (found || offset < n.getFullStart() || offset >= n.getEnd()) return;
      if (ts.isIdentifier(n) && n.getStart(sf) === offset) found = n;
      else ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
  }

  /** The type node of a file that starts at `offset` (a store's `create<State>()` argument). */
  typeNodeAt(file: string, offset: number): ts.TypeNode | null {
    const sf = this.setup().getSourceFile(file);
    if (!sf) return null;
    let found: ts.TypeNode | null = null;
    const visit = (n: ts.Node): void => {
      if (found || offset < n.getFullStart() || offset >= n.getEnd()) return;
      if (ts.isTypeNode(n) && n.getStart(sf) === offset) found = n;
      else ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
  }

  /** The type of the identifier at `offset`, or null when the checker has none (`any`, `unknown`, no such file). */
  typeAt(file: string, offset: number): ts.Type | null {
    const id = this.identifierAt(file, offset);
    if (!id) return null;
    const type = this.checker.getTypeAtLocation(id);
    return type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) ? null : type;
  }

  /** Whether a type is a function (one call signature, no members of its own). */
  isFunction(type: ts.Type): boolean {
    const parts = type.isUnion() ? type.types.filter((p) => !(p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null))) : [type];
    return parts.length === 1 && parts[0] !== undefined && parts[0].getCallSignatures().length > 0;
  }

  /** A property's type on an object type (`state.user`), or null. */
  member(type: ts.Type, name: string): ts.Type | null {
    const prop = this.checker.getPropertyOfType(type, name);
    if (!prop) return null;
    const out = this.checker.getTypeOfSymbol(prop);
    return out.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) ? null : out;
  }

  /** The library notes of the last print (a library class written as the standard class it extends). */
  notes: string[] = [];

  /** Writes a type out in full; null when it cannot be written exactly. */
  print(type: ts.Type, depth = 0, seen: Set<ts.Type> = new Set(), dropUndefined = false): string | null {
    const checker = this.checker;
    const f = type.flags;
    if (depth > 8 || f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return null;
    if (type.isUnion()) {
      const parts: string[] = [];
      let bools = 0;
      for (const p of type.types) {
        if (dropUndefined && p.flags & ts.TypeFlags.Undefined) continue;
        if (p.flags & ts.TypeFlags.BooleanLiteral) {
          bools++;
          continue;
        }
        const s = this.print(p, depth + 1, seen);
        if (s === null) return null;
        parts.push(/=>/.test(s) ? `(${s})` : s);
      }
      if (bools === 2) parts.push('boolean');
      else if (bools === 1) for (const p of type.types) if (p.flags & ts.TypeFlags.BooleanLiteral) parts.push(checker.typeToString(p));
      return [...new Set(parts)].join(' | ');
    }
    if (type.isIntersection()) {
      const parts = type.types.map((p) => this.print(p, depth + 1, seen));
      return parts.some((p) => p === null) ? null : parts.map((p) => (/=>|\|/.test(p ?? '') ? `(${p})` : p)).join(' & ');
    }
    const primitive = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.ESSymbol;
    if (f & primitive) return checker.typeToString(type);
    if (!(f & ts.TypeFlags.Object) || f & ts.TypeFlags.TypeParameter) return null;
    if (seen.has(type)) return null;
    const inner = new Set(seen).add(type);
    const elem = (t: ts.Type): string | null => {
      const s = this.print(t, depth + 1, inner);
      return s === null ? null : /[|&]|=>/.test(s) ? `(${s})` : s;
    };
    if (checker.isArrayType(type)) {
      const arg = checker.getTypeArguments(type as ts.TypeReference)[0];
      const s = arg ? elem(arg) : null;
      return s === null ? null : type.getSymbol()?.name === 'ReadonlyArray' ? `readonly ${s}[]` : `${s}[]`;
    }
    if (checker.isTupleType(type)) {
      const args = checker.getTypeArguments(type as ts.TypeReference).map((a) => this.print(a, depth + 1, inner));
      return args.some((a) => a === null) ? null : `[${args.join(', ')}]`;
    }
    const symbol = type.getSymbol();
    const decl = symbol?.declarations?.[0];
    const program = this.setup();
    if (symbol && decl) {
      const sf = decl.getSourceFile();
      // a standard type (Date, Promise<T>, Map<K, V>, URLSearchParams): its own name, its arguments written out
      // (an anonymous or mapped type the library declares, `Record<K, V>`'s `__type`, has no name: written out below)
      if (program.isSourceFileDefaultLibrary(sf) && symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class) && !symbol.name.startsWith('__')) return this.named(symbol.name, type, depth, inner);
      // a library's class that extends a standard one (Next's ReadonlyURLSearchParams extends URLSearchParams): the
      // standard class, which a value of the library's class is
      if (/[\\/]node_modules[\\/]/.test(sf.fileName) && symbol.flags & ts.SymbolFlags.Class) {
        for (let base = checker.getBaseTypes(type as ts.InterfaceType)[0]; base; base = checker.getBaseTypes(base as ts.InterfaceType)[0]) {
          const b = base.getSymbol()?.declarations?.[0];
          if (b && program.isSourceFileDefaultLibrary(b.getSourceFile())) {
            this.notes.push(`${symbol.name} (from its library) is written as the standard ${base.getSymbol()?.name} it extends`);
            return this.named(base.getSymbol()?.name ?? '', base, depth, inner);
          }
        }
        return null;
      }
    }
    const calls = type.getCallSignatures();
    const props = checker.getPropertiesOfType(type);
    if (calls.length) {
      if (calls.length > 1 || props.length || type.getConstructSignatures().length) return null;
      const sig = calls[0];
      return sig ? this.signature(sig, sig.parameters.length, depth, inner) : null;
    }
    if (type.getConstructSignatures().length) return null;
    const members: string[] = [];
    for (const info of checker.getIndexInfosOfType(type)) {
      const key = this.print(info.keyType, depth + 1, inner);
      const value = this.print(info.type, depth + 1, inner);
      if (key === null || value === null) return null;
      members.push(`${info.isReadonly ? 'readonly ' : ''}[key: ${key}]: ${value}`);
    }
    for (const p of props) {
      const pt = checker.getTypeOfSymbol(p);
      const optional = (p.flags & ts.SymbolFlags.Optional) !== 0;
      const s = this.print(pt, depth + 1, inner, optional);
      if (s === null) return null;
      const key = /^[A-Za-z_$][\w$]*$/.test(p.name) ? p.name : JSON.stringify(p.name);
      const readonly = p.declarations?.some((d) => ts.canHaveModifiers(d) && ts.getModifiers(d)?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)) ? 'readonly ' : '';
      members.push(`${readonly}${key}${optional ? '?' : ''}: ${s}`);
    }
    return members.length ? `{ ${members.join('; ')} }` : '{}';
  }

  /** A function type with its first `arity` parameters (a callback lifted from calls that pass that many). */
  signature(sig: ts.Signature, arity: number, depth = 0, seen: Set<ts.Type> = new Set()): string | null {
    const checker = this.checker;
    const params: string[] = [];
    for (const p of sig.parameters.slice(0, arity)) {
      const decl = p.valueDeclaration;
      if (!decl || !ts.isParameter(decl)) return null;
      const pt = checker.getTypeOfSymbolAtLocation(p, decl);
      const optional = !!decl.questionToken || !!decl.initializer;
      const s = this.print(pt, depth + 1, seen, optional);
      if (s === null) return null;
      params.push(`${decl.dotDotDotToken ? '...' : ''}${p.name}${optional ? '?' : ''}: ${s}`);
    }
    const ret = this.print(sig.getReturnType(), depth + 1, seen);
    return ret === null ? null : `(${params.join(', ')}) => ${ret}`;
  }


  private named(name: string, type: ts.Type, depth: number, seen: Set<ts.Type>): string | null {
    if (!name) return null;
    const args = (type.flags & ts.TypeFlags.Object && (type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) ? this.checker.getTypeArguments(type as ts.TypeReference) : [];
    if (!args.length) return name;
    const printed = args.map((a) => this.print(a, depth + 1, seen));
    return printed.some((p) => p === null) ? null : `${name}<${printed.join(', ')}>`;
  }
}
