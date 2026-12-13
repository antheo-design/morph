import { dirname, join, relative } from 'node:path';
import { existsSync } from 'node:fs';
import ts from 'typescript';
import * as t from '@babel/types';
import { childAt } from './walk.js';
import { parseSource } from '../analyzer/parse.js';
import type { Project } from '../analyzer/deps.js';

/**
 * The types React code never writes down (`const gap = size / 4`, `useState(0)`, a prop from an imported interface),
 * asked of TypeScript's own checker on the React source, with the project's tsconfig. Targets that must state types
 * (a canvas loop's input, an Angular input or signal) use them instead of `unknown`. One program per compiled graph,
 * built on the first question.
 */
export class TypeOracle {
  private program: ts.Program | null = null;
  private checker: ts.TypeChecker | null = null;
  private readonly cache = new Map<string, t.TSType | null>();

  constructor(
    private readonly project: Project,
    private readonly files: string[],
  ) {}

  private setup(): ts.TypeChecker {
    if (this.checker) return this.checker;
    const configPath = join(this.project.root, 'tsconfig.json');
    let options: ts.CompilerOptions = { jsx: ts.JsxEmit.ReactJSX, strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
    if (existsSync(configPath)) {
      const config = ts.readConfigFile(configPath, ts.sys.readFile);
      if (!config.error) options = ts.parseJsonConfigFileContent(config.config, ts.sys, this.project.root).options;
    }
    this.program = ts.createProgram(this.files.filter((f) => /\.(tsx?|jsx?)$/.test(f)), { ...options, noEmit: true, skipLibCheck: true, incremental: false });
    this.checker = this.program.getTypeChecker();
    return this.checker;
  }

  /**
   * The type of a binding declared inside a function (a component or hook) of `file`, as a Babel type node, with types
   * from other files written as relative `import('./x').Name` and React's as `React.Name`. Null when unknown or `any`.
   */
  typeOf(file: string, fnName: string, name: string): t.TSType | null {
    const key = `${file}\0${fnName}\0${name}`;
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    let result: t.TSType | null = null;
    try {
      result = this.lookup(file, fnName, name);
    } catch {
      result = null;
    }
    this.cache.set(key, result);
    return result;
  }

  /**
   * For a value used as a JSX tag: 'component' when every possible value is callable (function components, forwardRef
   * and memo objects), 'tag' when any is a string, null when the checker cannot say.
   */
  tagKind(file: string, fnName: string, name: string): 'component' | 'tag' | null {
    try {
      const found = this.locate(file, fnName, name);
      if (!found) return null;
      const type = found.checker.getTypeAtLocation(found.id);
      if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return null;
      const parts = (type.isUnion() ? type.types : [type]).filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));
      if (!parts.length) return null;
      if (parts.some((x) => x.flags & ts.TypeFlags.StringLike)) return 'tag';
      return parts.every((x) => x.getCallSignatures().length > 0 || x.getConstructSignatures().length > 0) ? 'component' : null;
    } catch {
      return null;
    }
  }

  /**
   * Whether the expression written at `loc` in a file is a number: 'number' when every value it can hold that renders
   * is one (null and undefined render nothing), 'never' when none is, 'maybe' when some are or the checker cannot say.
   */
  numberKind(file: string, loc: t.SourceLocation | null | undefined): 'number' | 'maybe' | 'never' {
    if (!loc) return 'maybe';
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return 'maybe';
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isExpression(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      if (!found) return 'maybe';
      let num = false;
      let other = false;
      let unknown = false;
      const classify = (type: ts.Type, depth: number): void => {
        const f = type.flags;
        if (depth > 8 || f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) unknown = true;
        else if (type.isUnion()) for (const part of type.types) classify(part, depth + 1);
        else if (type.isIntersection()) {
          if (type.types.some((part) => part.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike))) num = true;
          else other = true;
        } else if (f & ts.TypeFlags.TypeParameter) {
          const constraint = checker.getBaseConstraintOfType(type);
          if (constraint && constraint !== type) classify(constraint, depth + 1);
          else unknown = true;
        } else if (f & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) return;
        else if (f & (ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike)) num = true;
        else if (f & ts.TypeFlags.Object && checker.getPropertiesOfType(type).length === 0 && !type.getCallSignatures().length) unknown = true; // `{}` holds anything
        else other = true;
      };
      classify(checker.getTypeAtLocation(found), 0);
      if (unknown) return 'maybe';
      if (!num) return 'never';
      return other ? 'maybe' : 'number';
    } catch {
      return 'maybe';
    }
  }

  /**
   * What a rendered expression written at `loc` can hold, by React's rendering: `element` (a React element or portal,
   * `JSX.Element`), `text` (strings and numbers), `unknown` when some part is neither nor nothing (`any`, a plain object,
   * a type parameter without a bound). Null, undefined and booleans render nothing. `ReactNode`'s iterables and
   * promises are not counted: converted code never makes one hold markup (a list of elements held as a value is reported).
   */
  elementKind(file: string, loc: t.SourceLocation | null | undefined): { element: boolean; text: boolean; unknown: boolean } {
    const out = { element: false, text: false, unknown: false };
    if (!loc) return { ...out, unknown: true };
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return { ...out, unknown: true };
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isExpression(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      if (!found) return { ...out, unknown: true };
      const ELEMENT = new Set(['ReactElement', 'ReactPortal', 'Element']);
      const IGNORED = new Set(['Iterable', 'Promise', 'AwaitedReactNode']);
      const classify = (type: ts.Type, depth: number): void => {
        const f = type.flags;
        if (depth > 8 || f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) out.unknown = true;
        else if (type.isUnion()) for (const part of type.types) classify(part, depth + 1);
        else if (f & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.BooleanLike)) return;
        else if (f & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike)) out.text = true;
        else if (f & ts.TypeFlags.TypeParameter) {
          const constraint = checker.getBaseConstraintOfType(type);
          if (constraint && constraint !== type) classify(constraint, depth + 1);
          else out.unknown = true;
        } else if (f & ts.TypeFlags.Object) {
          const name = (type.aliasSymbol ?? type.getSymbol())?.getName() ?? '';
          if (ELEMENT.has(name)) out.element = true;
          else if (!IGNORED.has(name)) out.unknown = true;
        } else out.unknown = true;
      };
      classify(checker.getTypeAtLocation(found), 0);
      return out;
    } catch {
      return { ...out, unknown: true };
    }
  }

  /**
   * Whether the expression written at `loc` can hold a function: 'never' when no value it holds can be called (void,
   * undefined, a number…), 'function' when every value but null and undefined can, 'maybe' when some can or the
   * checker cannot say.
   */
  functionKind(file: string, loc: t.SourceLocation | null | undefined): 'function' | 'maybe' | 'never' {
    if (!loc) return 'maybe';
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return 'maybe';
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isExpression(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      if (!found) return 'maybe';
      let callable = false;
      let other = false;
      let unknown = false;
      const classify = (type: ts.Type, depth: number): void => {
        const f = type.flags;
        if (depth > 8 || f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) unknown = true;
        else if (type.isUnion()) for (const part of type.types) classify(part, depth + 1);
        else if (f & ts.TypeFlags.TypeParameter) {
          const constraint = checker.getBaseConstraintOfType(type);
          if (constraint && constraint !== type) classify(constraint, depth + 1);
          else unknown = true;
        } else if (f & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) return;
        else if (type.getCallSignatures().length) callable = true;
        else if (f & ts.TypeFlags.Object && checker.getPropertiesOfType(type).length === 0) unknown = true; // `{}` holds anything
        else other = true;
      };
      classify(checker.getTypeAtLocation(found), 0);
      if (unknown) return 'maybe';
      if (!callable) return 'never';
      return other ? 'maybe' : 'function';
    } catch {
      return 'maybe';
    }
  }

  /**
   * The property names of the value of the expression written at `loc` (`{...animationProps}` spreads an object of
   * `MotionProps`), each with whether it is optional; null when the checker cannot say (`any`, no such expression).
   */
  propertiesOf(file: string, loc: t.SourceLocation | null | undefined): Map<string, boolean> | null {
    if (!loc) return null;
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return null;
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isExpression(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      if (!found) return null;
      const type = checker.getTypeAtLocation(found);
      if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return null;
      return new Map(checker.getPropertiesOfType(type).map((p) => [p.getName(), (p.flags & ts.SymbolFlags.Optional) !== 0]));
    } catch {
      // the checker could not type it: the types cannot say
      return null;
    }
  }

  /**
   * Whether the value of the expression written at `loc` may hold the property `name` (`{...rest}` spread after
   * `className`): true when its type, or any member of its union, has that property or an index signature that admits
   * it; false when no member does; null when the checker cannot say (`any`, `unknown`, no such expression).
   */
  mayHoldProperty(file: string, loc: t.SourceLocation | null | undefined, name: string): boolean | null {
    if (!loc) return null;
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return null;
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isExpression(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      if (!found) return null;
      const type = checker.getTypeAtLocation(found);
      const members = type.isUnion() ? type.types : [type];
      let holds = false;
      for (const m of members) {
        if (m.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) return null;
        // null, undefined, false and other primitives spread nothing
        if (m.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.BooleanLike | ts.TypeFlags.NumberLike | ts.TypeFlags.Never)) continue;
        if (checker.getPropertyOfType(m, name) || checker.getIndexInfoOfType(m, ts.IndexKind.String)) holds = true;
      }
      return holds;
    } catch {
      // the checker could not type it: the types cannot say
      return null;
    }
  }

  /**
   * The properties of the type written at `loc` in a file (a props type from a package: `VariantProps<typeof v>`), each
   * with its type as a Babel type node and whether it is optional; null when the checker cannot list them (or one of
   * them is `any`).
   */
  membersOfType(file: string, loc: t.SourceLocation | null | undefined): Map<string, { type: t.TSType; optional: boolean }> | null {
    if (!loc) return null;
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return null;
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isTypeNode(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      if (!found) return null;
      const type = checker.getTypeFromTypeNode(found);
      if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return null;
      const out = new Map<string, { type: t.TSType; optional: boolean }>();
      for (const prop of checker.getPropertiesOfType(type)) {
        const printed = this.printed(checker, sf, file, checker.getTypeOfSymbolAtLocation(prop, found));
        if (!printed) return null;
        out.set(prop.getName(), { type: printed, optional: (prop.flags & ts.SymbolFlags.Optional) !== 0 });
      }
      return out;
    } catch {
      return null;
    }
  }

  /** The type of the expression written at `loc` in a file, as a Babel type node; null when unknown or `any`. */
  typeOfExpression(file: string, loc: t.SourceLocation | null | undefined): t.TSType | null {
    if (!loc) return null;
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return null;
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isExpression(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      return found ? this.printed(checker, sf, file, checker.getTypeAtLocation(found)) : null;
    } catch {
      return null;
    }
  }

  /**
   * The values a key written at `loc` may take when its type is a union of string or number literals (an alias of one
   * included: `SpanKind`); null for any other type, or when it is unknown.
   */
  literalValues(file: string, loc: t.SourceLocation | null | undefined): Set<string | number> | null {
    if (!loc) return null;
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      if (!sf) return null;
      const start = ts.getPositionOfLineAndCharacter(sf, loc.start.line - 1, loc.start.column);
      const end = ts.getPositionOfLineAndCharacter(sf, loc.end.line - 1, loc.end.column);
      let found: ts.Node | null = null;
      const visit = (n: ts.Node): void => {
        if (found || start < n.getFullStart() || end > n.getEnd()) return;
        if (n.getStart(sf) === start && n.getEnd() === end && ts.isExpression(n)) found = n;
        else ts.forEachChild(n, visit);
      };
      visit(sf);
      if (!found) return null;
      const type = checker.getTypeAtLocation(found);
      const out = new Set<string | number>();
      for (const m of type.isUnion() ? type.types : [type]) {
        if (m.isStringLiteral() || m.isNumberLiteral()) out.add(m.value);
        else return null;
      }
      return out.size ? out : null;
    } catch {
      return null;
    }
  }

  /** The identifier that declares `name` inside the function `fnName` of a file, with the checker. */
  private locate(file: string, fnName: string, name: string): { checker: ts.TypeChecker; sf: ts.SourceFile; id: ts.Identifier } | null {
    const checker = this.setup();
    const sf = this.program?.getSourceFile(file);
    if (!sf) return null;
    let fn: ts.Node | null = null;
    const findFn = (n: ts.Node): void => {
      if (fn) return;
      if (ts.isFunctionDeclaration(n) && n.name?.text === fnName) fn = n;
      else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === fnName && n.initializer) fn = n.initializer;
      else ts.forEachChild(n, findFn);
    };
    findFn(sf);
    if (!fn) return null;
    let id: ts.Identifier | null = null;
    // the function's own declaration first (a nested function may declare the same name), then any nested one;
    // `forwardRef(function Name() {…})`: the function the call wraps is the component's own scope
    const unwrapCall = (n: ts.Node): ts.Node => (ts.isCallExpression(n) && n.arguments[0] ? unwrapCall(n.arguments[0]) : ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression(n) ? unwrapCall(n.expression) : n);
    const own = unwrapCall(fn);
    const declares = (n: ts.Node): n is ts.BindingElement | ts.VariableDeclaration | ts.ParameterDeclaration | ts.FunctionDeclaration => (ts.isBindingElement(n) || ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isFunctionDeclaration(n)) && !!n.name && ts.isIdentifier(n.name) && n.name.text === name;
    const visit = (deep: boolean) => (n: ts.Node): void => {
      if (id) return;
      if (declares(n) && n.name && ts.isIdentifier(n.name)) id = n.name;
      else if (deep || n === own || !ts.isFunctionLike(n)) ts.forEachChild(n, visit(deep));
    };
    visit(false)(own);
    if (!id) visit(true)(fn);
    return id ? { checker, sf, id } : null;
  }

  /** The same at a line and column (a copy of a source node keeps its location, not its offset). */
  typeAtLocation(file: string, line: number, column: number): t.TSType | null {
    try {
      this.setup();
      const sf = this.program?.getSourceFile(file);
      return sf ? this.typeAt(file, ts.getPositionOfLineAndCharacter(sf, line - 1, column)) : null;
    } catch {
      return null;
    }
  }

  /** The type TypeScript gives the identifier that starts at `pos` in a file (a parameter typed by its context). */
  typeAt(file: string, pos: number): t.TSType | null {
    const key = `${file}\0@${pos}`;
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    let result: t.TSType | null = null;
    try {
      const checker = this.setup();
      const sf = this.program?.getSourceFile(file);
      let id: ts.Identifier | null = null;
      const visit = (n: ts.Node): void => {
        if (id || pos < n.getFullStart() || pos >= n.getEnd()) return;
        if (ts.isIdentifier(n) && n.getStart(sf) === pos) id = n;
        else ts.forEachChild(n, visit);
      };
      if (sf) visit(sf);
      if (sf && id) result = this.printed(checker, sf, file, checker.getTypeAtLocation(id));
    } catch {
      result = null;
    }
    this.cache.set(key, result);
    return result;
  }

  private printed(checker: ts.TypeChecker, sf: ts.SourceFile, file: string, type: ts.Type): t.TSType | null {
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return null;
    const text = checker.typeToString(type, sf, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseFullyQualifiedType);
    const parsed = this.parse(text, file);
    return parsed ? this.qualify(parsed, sf, file) : null;
  }

  private lookup(file: string, fnName: string, name: string): t.TSType | null {
    const found = this.locate(file, fnName, name);
    if (!found) return null;
    const { checker, sf, id } = found;
    const type = checker.getTypeAtLocation(id);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return null;
    // printed from the file's own scope: names it imports stay bare (the output keeps those imports), aliases it cannot
    // see are written out
    const text = checker.typeToString(type, sf, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseFullyQualifiedType);
    const parsed = this.parse(text, file);
    return parsed ? this.qualify(parsed, sf, file) : null;
  }

  /** Names a file's code can see (its own declarations, its imports, the globals). */
  private readonly scopes = new Map<string, Set<string>>();
  /** Every exported type name of the project's files, with the files that export it. */
  private exported: Map<string, string[]> | null = null;

  /**
   * A bare name the checker printed that the file cannot see (`Listener`, declared in a file this one never imports)
   * becomes `import('./that-file').Listener` when exactly one project file exports it; otherwise the answer is dropped.
   */
  private qualify(type: t.TSType, sf: ts.SourceFile, file: string): t.TSType | null {
    const checker = this.checker as ts.TypeChecker;
    let scope = this.scopes.get(file);
    if (!scope) {
      // imports are alias symbols, which a Type meaning leaves out: `type KeyboardEvent as ReactKeyboardEvent` is the
      // name the checker prints for that type, and the file sees it
      scope = new Set(checker.getSymbolsInScope(sf, ts.SymbolFlags.Type | ts.SymbolFlags.Namespace | ts.SymbolFlags.Alias).map((s) => s.name));
      this.scopes.set(file, scope);
    }
    let ok = true;
    const visit = (n: t.Node): void => {
      if (!ok) return;
      if (t.isTSTypeReference(n) && t.isIdentifier(n.typeName) && !scope.has(n.typeName.name)) {
        const owners = this.exportedTypes().get(n.typeName.name) ?? [];
        if (owners.length !== 1 || !owners[0]) {
          ok = false;
          return;
        }
        let rel = relative(dirname(file), owners[0]).replace(/\\/g, '/').replace(/\.(tsx?|jsx?)$/, '');
        if (!rel.startsWith('.')) rel = `./${rel}`;
        Object.assign(n, t.tsImportType(t.stringLiteral(rel), t.identifier(n.typeName.name), n.typeParameters ?? null));
        return;
      }
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const v = childAt(n, key);
        if (Array.isArray(v)) for (const c of v) c && typeof c === 'object' && 'type' in c && visit(c as t.Node);
        else if (v && typeof v === 'object' && 'type' in v) visit(v as t.Node);
      }
    };
    visit(type);
    return ok ? type : null;
  }

  private exportedTypes(): Map<string, string[]> {
    if (this.exported) return this.exported;
    const out = new Map<string, string[]>();
    for (const sf of this.program?.getSourceFiles() ?? []) {
      if (sf.isDeclarationFile || !sf.fileName.replace(/\\/g, '/').startsWith(this.project.root.replace(/\\/g, '/'))) continue;
      for (const s of sf.statements) {
        const exported = (ts.canHaveModifiers(s) ? ts.getModifiers(s) : undefined)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (exported && (ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s))) out.set(s.name.text, [...(out.get(s.name.text) ?? []), sf.fileName]);
      }
    }
    this.exported = out;
    return out;
  }

  /** The checker's text as a type node; `import("D:/abs/x")` paths become relative to the file. */
  private parse(text: string, file: string): t.TSType | null {
    // React's own types read as React.X (each target maps those); other files' paths become relative to this one
    const fixed = text.replace(/import\("(react|react-dom)"\)\./g, 'React.').replace(/import\("([^"]+)"\)/g, (whole: string, abs: string) => {
      if (!/^([A-Za-z]:|\/)/.test(abs)) return whole;
      let rel = relative(dirname(file), abs).replace(/\\/g, '/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `import('${rel}')`;
    });
    try {
      const program = parseSource(`type __Oracle = ${fixed};`, 'oracle.ts').program;
      const decl = program.body[0];
      return decl && t.isTSTypeAliasDeclaration(decl) ? decl.typeAnnotation : null;
    } catch {
      return null;
    }
  }
}
