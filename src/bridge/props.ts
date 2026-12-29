import ts from 'typescript';
import type { Project } from '../analyzer/deps.js';
import { reactSourceHost } from '../typecheck/react-host.js';
import { reactSourceOptions } from '../utils/tsconfig.js';

/**
 * What a bridge does with one prop of the React component:
 * - `cross`: passed to React as it is (data, callbacks);
 * - `text`: a prop typed as markup that also takes text (`ReactNode`): only its text members cross (a string, a number, a
 *   boolean, null), since a host framework's markup is not a React node;
 * - `drop`: optional and cannot cross (a render prop, a ref, markup with no text member, data that holds markup): it is
 *   left out of the wrapper's props, so React renders as if it was not passed;
 * - `refuse`: required and cannot cross: the component is not bridged.
 */
export type PropPlan = 'cross' | 'text' | 'drop' | 'refuse';

export interface BridgeProp {
  name: string;
  optional: boolean;
  plan: PropPlan;
  /** why it is text, dropped or refused */
  reason?: string;
  /** declared in the project's own source (not inherited from a library's types, like React's HTML attributes) */
  own: boolean;
  /** a union of props types declares it in some members only */
  partial: boolean;
  /** it is or holds a function whose result the component uses (`format: (n: number) => string`) */
  result: boolean;
}

export interface BridgeComponent {
  /** the export's name in the source module ('default' for the default export) */
  exportName: string;
  /** the component's own name */
  name: string;
  props: BridgeProp[];
  line: number | null;
  /** the props type is a union of object types */
  union: boolean;
  /** the component takes no props parameter */
  noProps: boolean;
}

/** A prop type member that is markup: an element, a portal, an iterable or promise of nodes. */
const MARKUP = /\b(ReactElement|ReactPortal|ReactNode|JSX\.Element|Iterable<|AsyncIterable<|Promise<AwaitedReactNode>|AwaitedReactNode)\b/;
/** A ref or an imperative handle. */
const REF = /\b(Ref|RefObject|RefCallback|LegacyRef|ForwardedRef|MutableRefObject)</;

function members(type: ts.Type): ts.Type[] {
  return type.isUnion() ? type.types : [type];
}

function isPrimitive(type: ts.Type): boolean {
  const f = type.flags;
  return (f & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
}

function isMarkupMember(checker: ts.TypeChecker, type: ts.Type): boolean {
  if (isPrimitive(type)) return false;
  if (type.getCallSignatures().length) return false;
  return MARKUP.test(checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation));
}

/** Whether a data value (an object, an array) holds markup or render functions somewhere inside, a few levels deep. */
function holdsMarkup(checker: ts.TypeChecker, type: ts.Type, node: ts.Node, depth: number, seen: Set<ts.Type>): boolean {
  if (depth > 3 || seen.has(type)) return false;
  seen.add(type);
  for (const m of members(type)) {
    if (isPrimitive(m)) continue;
    if (isMarkupMember(checker, m)) return true;
    for (const sig of m.getCallSignatures()) if (members(sig.getReturnType()).some((r) => isMarkupMember(checker, r))) return true;
    if (m.getCallSignatures().length) continue;
    const index = m.getNumberIndexType() ?? m.getStringIndexType();
    if (index && holdsMarkup(checker, index, node, depth + 1, seen)) return true;
    // an array's or a tuple's elements are its number index type, read above
    if (checker.isArrayType(m) || checker.isTupleType(m)) continue;
    // DOM objects and the like carry no markup a React tree would render
    const fromLib = m.getSymbol()?.declarations?.some((d) => d.getSourceFile().isDeclarationFile && /[\\/]typescript[\\/]lib[\\/]/.test(d.getSourceFile().fileName));
    if (fromLib) continue;
    for (const p of m.getProperties()) {
      if (holdsMarkup(checker, checker.getTypeOfSymbolAtLocation(p, node), node, depth + 1, seen)) return true;
    }
  }
  return false;
}

/** Whether a value is or holds a function that gives something back, other than a promise. */
function givesResult(checker: ts.TypeChecker, type: ts.Type, node: ts.Node, depth: number, seen: Set<ts.Type>): boolean {
  if (depth > 3 || seen.has(type)) return false;
  seen.add(type);
  return members(type).some((m) => {
    if (isPrimitive(m) || (m.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return false;
    const calls = m.getCallSignatures();
    if (calls.length) {
      return calls.some((sig) => members(sig.getReturnType()).some((r) => (r.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) === 0 && !/^Promise(?:Like)?</.test(checker.typeToString(r))));
    }
    const index = m.getNumberIndexType() ?? m.getStringIndexType();
    if (index && givesResult(checker, index, node, depth + 1, seen)) return true;
    if (checker.isArrayType(m) || checker.isTupleType(m)) return false;
    // a date, a map or an element has methods of its own, which are no part of the data
    if (m.getSymbol()?.declarations?.some((d) => d.getSourceFile().isDeclarationFile)) return false;
    return m.getProperties().some((p) => givesResult(checker, checker.getTypeOfSymbolAtLocation(p, node), node, depth + 1, seen));
  });
}

function planOf(checker: ts.TypeChecker, name: string, type: ts.Type, optional: boolean, node: ts.Node): { plan: PropPlan; reason?: string } {
  const text = checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);
  const cannot = (reason: string): { plan: PropPlan; reason: string } => ({ plan: optional ? 'drop' : 'refuse', reason });
  if (name === 'ref' || REF.test(text)) return cannot('a ref or imperative handle does not cross into a host framework');
  const list = members(type);
  const markup = list.some((m) => isMarkupMember(checker, m));
  const render = list.some((m) => m.getCallSignatures().some((sig) => members(sig.getReturnType()).some((r) => isMarkupMember(checker, r))));
  if (render) return cannot('a render prop returns React markup, which a host framework cannot write');
  if (markup) {
    const textual = list.some((m) => isPrimitive(m) && !(m.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.BooleanLike)));
    if (textual) return { plan: 'text', reason: 'markup from the host is not a React node: only text crosses' };
    return cannot('it takes React markup only, and a host framework\'s markup is not a React node');
  }
  if (list.some((m) => !m.getCallSignatures().length && holdsMarkup(checker, m, node, 0, new Set()))) return cannot('its data holds React markup, which a host framework cannot write');
  return { plan: 'cross' };
}

/** One TypeScript program per bridged entry: the project's tsconfig (as the TypeOracle reads it), React's JSX. */
export function bridgeProgram(project: Project, files: string[], extra: ts.CompilerOptions = {}): ts.Program {
  const options: ts.CompilerOptions = { ...reactSourceOptions(ts, project.root), skipLibCheck: true, incremental: false, composite: false, ...extra };
  return ts.createProgram(files, options, reactSourceHost(options, project.root));
}

/**
 * The exported class components of the entry (X6), which the analysis does not list (it converts function components
 * only): an exported class whose instances have React's `render` and `props`.
 */
export function classComponents(program: ts.Program, entry: string): { name: string; isDefault: boolean }[] {
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(entry);
  const moduleSymbol = sf ? checker.getSymbolAtLocation(sf) : undefined;
  if (!sf || !moduleSymbol) return [];
  const out: { name: string; isDefault: boolean }[] = [];
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const decl = symbol.declarations?.[0];
    const target = (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
    const classDecl = target.declarations?.find((d) => ts.isClassDeclaration(d));
    if (!classDecl || !decl) continue;
    const instance = checker.getTypeOfSymbolAtLocation(target, classDecl).getConstructSignatures()[0]?.getReturnType();
    if (!instance || !checker.getPropertyOfType(instance, 'render') || !checker.getPropertyOfType(instance, 'props')) continue;
    const isDefault = symbol.getName() === 'default';
    out.push({ name: isDefault ? (target.getName() === 'default' ? 'Component' : target.getName()) : symbol.getName(), isDefault });
  }
  return out;
}

/** The exported components of the entry, each with the plan of every prop, as React's own types state them. */
export function bridgeComponents(program: ts.Program, entry: string, wanted: { name: string; isDefault: boolean }[], projectRoot: string): BridgeComponent[] {
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(entry);
  const moduleSymbol = sf ? checker.getSymbolAtLocation(sf) : undefined;
  if (!sf || !moduleSymbol) return [];
  const exports = checker.getExportsOfModule(moduleSymbol);
  const out: BridgeComponent[] = [];
  const rootKey = projectRoot.replace(/\\/g, '/').toLowerCase();
  for (const w of wanted) {
    const exportName = w.isDefault ? 'default' : w.name;
    const symbol = exports.find((s) => s.getName() === exportName);
    if (!symbol) continue;
    const decl = symbol.declarations?.[0];
    const node = decl ?? sf;
    const type = checker.getTypeOfSymbolAtLocation(symbol, node);
    // a function component's props are its first parameter; a class component's, its constructor's (X6)
    const sig = type.getCallSignatures()[0] ?? type.getConstructSignatures()[0];
    const line = decl ? sf.getLineAndCharacterOfPosition(decl.getStart()).line + 1 : null;
    const param = sig?.getParameters()[0];
    const props: BridgeProp[] = [];
    let union = false;
    if (param) {
      const propsType = checker.getTypeOfSymbolAtLocation(param, node);
      union = propsType.isUnion();
      const seen = new Map<string, ts.Symbol>();
      for (const m of members(propsType)) for (const p of checker.getPropertiesOfType(m)) if (!seen.has(p.getName())) seen.set(p.getName(), p);
      for (const [name, p] of seen) {
        // a prop of only some members of a union is optional for the wrapper as a whole
        // (or optional in any one of them)
        const optional = members(propsType).some((m) => {
          const own = checker.getPropertyOfType(m, name);
          return !own || (own.flags & ts.SymbolFlags.Optional) !== 0;
        });
        const own = (p.declarations ?? []).some((d) => {
          const f = d.getSourceFile().fileName.replace(/\\/g, '/').toLowerCase();
          return f.startsWith(rootKey + '/') && !f.includes('/node_modules/');
        });
        const its = checker.getTypeOfSymbolAtLocation(p, node);
        const { plan, reason } = planOf(checker, name, its, optional, node);
        const partial = !members(propsType).every((m) => checker.getPropertyOfType(m, name));
        // a handler of the element's own attributes gives nothing back that anybody reads
        const result = own && givesResult(checker, its, node, 0, new Set());
        props.push({ name, optional, plan, own, partial, result, ...(reason ? { reason } : {}) });
      }
    }
    out.push({ exportName, name: w.name, props, line, union, noProps: !param });
  }
  return out;
}

/**
 * The React module's types as an ambient module declaration (`declare module '<specifier>' { … }`), from TypeScript's
 * declaration emit of the entry: a host project's type check (and the Angular compiler) sees the component's types
 * without compiling React's JSX. Null when TypeScript emits no declaration.
 */
export function ambientDeclaration(program: ts.Program, entry: string, specifier: string): string | null {
  const sf = program.getSourceFile(entry);
  if (!sf) return null;
  const emitted: string[] = [];
  const result = program.emit(sf, (file, data) => {
    if (file.endsWith('.d.ts')) emitted.push(data);
  }, undefined, true);
  const text = emitted[0];
  if (result.emitSkipped || text === undefined) return null;
  const lines = text.split('\n');
  // a sibling import (`./Card`): a declaration file of the same name beside the wrapper, as TypeScript emits it
  if (specifier.startsWith('.')) return lines.filter((l) => !/^import\s+['"]/.test(l)).join('\n');
  const body = lines
    // a side-effect import (a stylesheet) carries no types; the rest stay, read inside the ambient module
    .filter((l) => !/^import\s+['"]/.test(l))
    .map((l) => l.replace(/^export declare /, 'export ').replace(/^declare /, ''))
    .filter((l) => l.trim() !== 'export {};')
    .map((l) => (l ? `  ${l}` : l))
    .join('\n');
  return `// The types of the React component the wrapper mounts (bridge mode), for the host project's type check.\ndeclare module '${specifier}' {\n${body.trimEnd()}\n}\n`;
}
