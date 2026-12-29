import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import { RUNS_NOW } from '../ir/render-flow.js';
import type { GraphNode } from '../pipeline.js';
import type { Diagnostic } from '../types.js';
import { changed, type Change } from './changes.js';
import { declaredIn, importedNames, importsFrom, nameOf } from './exports.js';

/**
 * A ref that an effect sets to a value, shown while drawing: what the value was when the component was last drawn.
 *
 *     const last = useRef<number>();                       const last = useBefore<number | undefined>(price, undefined, [tick]);
 *     useEffect(() => { last.current = price; });
 *     … {last.current}                                     … {last}
 *
 * React reads such a ref anew with every drawing. Elsewhere a component is not drawn as a whole, so `useBefore`
 * (web-packages.ts) holds the value and moves on when the value or anything else the component is drawn from changes: its
 * states and its props, which a hook (`usePrevious`) is handed by the components that call it.
 */
export function previousOut(nodes: readonly GraphNode[], project: Project, diagnostics: Diagnostic[]): { nodes: GraphNode[]; project: Project } | null {
  if (!nodes.some((node) => isSource(node) && SHAPE.test(node.code))) return null;
  const files = new Map(nodes.filter((node) => isSource(node) && /\buse[A-Z]/.test(node.code)).map((node) => [node.file, new SourceFile(node)]));
  const programOf = (file: string): t.Program | null => files.get(file)?.ast.program ?? (nodes.some((node) => node.file === file && isSource(node)) ? parseSource(nodes.find((node) => node.file === file)!.code, file).program : null);
  /** the hooks that give such a value, by `file name` */
  const hooks = new Map<string, Drawn>();
  for (const file of files.values()) for (const drawn of file.found) if (drawn.isHook) hooks.set(`${file.node.file} ${drawn.name}`, drawn);
  const calls: { file: SourceFile; call: t.CallExpression; around: Drawn; hook: Drawn; more: string[] }[] = [];
  if (hooks.size)
    for (const file of files.values()) {
      const hookOf = (name: string): Drawn | undefined => {
        const own = hooks.get(`${file.node.file} ${name}`);
        if (own) return own;
        for (const s of file.ast.program.body) {
          const one = t.isImportDeclaration(s) ? s.specifiers.find((x) => x.local.name === name) : undefined;
          const from = one && t.isImportSpecifier(one) && t.isImportDeclaration(s) ? resolveLocal(file.node.file, s.source.value, project) : null;
          const at = from ? declaredIn(from, nameOf((one as t.ImportSpecifier).imported), programOf, project) : null;
          if (at) return hooks.get(`${at.file} ${at.name}`);
        }
        return undefined;
      };
      for (const { call, around } of file.hookCalls()) {
        const hook = t.isIdentifier(call.callee) ? hookOf(call.callee.name) : undefined;
        if (hook) calls.push({ file, call, around, hook, more: [] });
      }
    }
  const warn = (file: SourceFile, at: t.Node, message: string): void => void diagnostics.push({ code: 'previous-value', severity: 'warning', message, file: file.node.rel, line: at.loc?.start.line });
  // a hook says what it is drawn from only when a component that calls it is drawn from more than the value
  const asking = new Set<Drawn>();
  for (const one of calls) {
    const { file, call, around, hook } = one;
    const from = around.isHook ? { names: [], isAll: false } : around.drawnFrom(file.hookNames(hooks), call.start ?? 0);
    one.more = moreThan(call.arguments, from.names);
    if (!from.isAll || (one.more.length && !hook.canTakeMore)) warn(file, call, KEPT(hook.name));
    if (one.more.length && hook.canTakeMore) asking.add(hook);
  }
  const rewritten = new Map(project.rewritten);
  const codes = new Map<string, string>();
  for (const file of files.values()) {
    const changes: Change[] = [];
    const names = importedNames(file.node.code, file.ast.program);
    for (const drawn of file.found) {
      const param = asking.has(drawn) ? names.fresh('drawnFrom') : null;
      if (param) changes.push(drawn.withParam(`${param}: unknown[] = []`));
      for (const ref of drawn.refs) {
        const from = drawn.isHook ? null : drawn.drawnFrom(file.hookNames(hooks), ref.at);
        const more = from ? moreThan([ref.value], from.names) : [];
        if (from && !from.isAll) warn(file, ref.declaration, KEPT(ref.name));
        changes.push(...ref.changes(names.of('useBefore', 'react'), param ?? (more.length ? `[${more.join(', ')}]` : ''), names.fresh));
      }
    }
    for (const { file: at, call, hook, more } of calls) {
      if (at !== file || !asking.has(hook) || !more.length) continue;
      const given = call.arguments;
      const gaps = Array.from({ length: hook.params - given.length }, () => 'undefined');
      const end = given.at(-1)?.end ?? (call.end ?? 0) - 1;
      changes.push({ start: end, end, text: `${given.length ? ', ' : ''}${[...gaps, `[${more.join(', ')}]`].join(', ')}` });
    }
    if (!changes.length) continue;
    const code = changed(file.node.code, [...changes, names.change()]);
    codes.set(file.node.file, code);
    rewritten.set(file.node.file, code);
  }
  if (!codes.size) return null;
  return { nodes: nodes.map((node) => (codes.has(node.file) ? { ...node, code: codes.get(node.file)! } : node)), project: { ...project, rewritten } };
}

const isSource = (node: GraphNode): boolean => !node.css && !node.data;
const SHAPE = /\.current\s*=[^=]/;
const KEPT = (name: string): string => `${name} is the value of the last time the component was drawn. React also draws it again when only its parent is drawn, and shows the current value then; here it stays the earlier one until something the component itself shows changes. Keep the previous value in state, set where the value is set, if that matters.`;

/** Names a component is drawn from that a value is not itself. */
function moreThan(value: readonly t.Node[], names: readonly string[]): string[] {
  const own = new Set(value.flatMap((one) => (t.isIdentifier(one) ? [one.name] : [])));
  return names.filter((name) => !own.has(name));
}

/** The name of React's own hook a call is of. */
function reactHook(call: t.Node | null | undefined, react: ReadonlyMap<string, string>): string | null {
  if (!t.isCallExpression(call)) return null;
  const { callee } = call;
  if (t.isIdentifier(callee)) return react.get(callee.name) ?? null;
  return t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object) && ['default', '*'].includes(react.get(callee.object.name) ?? '') && t.isIdentifier(callee.property) ? callee.property.name : null;
}

const EFFECTS = new Set(['useEffect', 'useLayoutEffect', 'useInsertionEffect']);
/** Hooks of React that draw a component again only through what has a name in it, or not at all. */
const QUIET = new Set([...EFFECTS, 'useRef', 'useMemo', 'useCallback', 'useId', 'useImperativeHandle', 'useDebugValue', 'useContext', 'useState', 'useReducer', 'useEffectEvent']);

class SourceFile {
  readonly ast: t.File;
  /** the components and hooks that show such a ref */
  readonly found: Drawn[] = [];
  private readonly all: Drawn[] = [];

  constructor(readonly node: GraphNode) {
    this.ast = parseSource(node.code, node.file);
    const react = importsFrom(this.ast.program, 'react');
    for (const s of this.ast.program.body) if (t.isImportDeclaration(s) && s.source.value === 'react') for (const one of s.specifiers) if (t.isImportNamespaceSpecifier(one)) react.set(one.local.name, '*');
    traverse(this.ast, {
      Function: (path) => {
        const name = nameOfFunction(path);
        if (!name || !/^(?:use)?[A-Z]/.test(name) || !t.isBlockStatement(path.node.body)) return;
        const drawn = new Drawn(name, path, react, node.code);
        this.all.push(drawn);
        if (drawn.refs.length) this.found.push(drawn);
      },
    });
  }

  /** The names this file has for hooks of the project that hand out such a value; these say what they are drawn from. */
  hookNames(hooks: ReadonlyMap<string, Drawn>): Set<string> {
    const names = new Set([...hooks.values()].map((hook) => hook.name));
    for (const s of this.ast.program.body) if (t.isImportDeclaration(s)) for (const one of s.specifiers) if (t.isImportSpecifier(one) && names.has(nameOf(one.imported))) names.add(one.local.name);
    return names;
  }

  /** The calls of hooks that stand in a component or a hook, each with what it stands in. */
  hookCalls(): { call: t.CallExpression; around: Drawn }[] {
    return this.all.flatMap((around) => around.hookCalls.map((call) => ({ call, around })));
  }
}

function nameOfFunction(path: NodePath<t.Function>): string | null {
  if (t.isFunctionDeclaration(path.node)) return path.node.id?.name ?? null;
  let { parentPath } = path;
  while (parentPath?.isCallExpression()) parentPath = parentPath.parentPath;
  return parentPath?.isVariableDeclarator() && t.isIdentifier(parentPath.node.id) ? parentPath.node.id.name : t.isFunctionExpression(path.node) ? (path.node.id?.name ?? null) : null;
}

/** A component or a hook. */
class Drawn {
  readonly refs: ShownRef[] = [];
  readonly hookCalls: t.CallExpression[] = [];
  readonly isHook: boolean;
  readonly params: number;

  constructor(
    readonly name: string,
    private readonly path: NodePath<t.Function>,
    private readonly react: ReadonlyMap<string, string>,
    private readonly code: string,
  ) {
    this.isHook = name.startsWith('use');
    this.params = path.node.params.length;
    const body = path.node.body as t.BlockStatement;
    path.traverse({
      Function: (inner) => inner.skip(),
      CallExpression: ({ node }) => {
        const { callee } = node;
        if (/^use[A-Z]/.test(t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? callee.property.name : '')) this.hookCalls.push(node);
      },
    });
    for (const statement of body.body) {
      if (!t.isVariableDeclaration(statement) || statement.declarations.length !== 1) continue;
      const { id, init } = statement.declarations[0]!;
      const binding = t.isIdentifier(id) && reactHook(init, react) === 'useRef' ? path.scope.getOwnBinding(id.name) : undefined;
      const ref = binding && ShownRef.of(statement, init as t.CallExpression, binding, path, react, code);
      if (ref) this.refs.push(ref);
    }
  }

  /** Whether a last parameter can be added. */
  get canTakeMore(): boolean {
    return !this.path.node.params.some((param) => t.isRestElement(param));
  }

  withParam(text: string): Change {
    const last = this.path.node.params.at(-1);
    const at = last?.end ?? this.code.indexOf('(', t.isFunctionDeclaration(this.path.node) ? (this.path.node.id?.end ?? 0) : (this.path.node.start ?? 0)) + 1;
    return { start: at, end: at, text: `${last ? ', ' : ''}${text}` };
  }

  /**
   * The names known at a place of what the component is drawn from, and whether that is all that draws it again. `own`: the
   * hooks that hand out such a value, which are drawn from what they are given.
   */
  drawnFrom(own: ReadonlySet<string>, at: number): { names: string[]; isAll: boolean } {
    const names: string[] = [];
    let isAll = true;
    const add = (said: string[], statement: t.Node): void => {
      if (said.length && (statement.start ?? 0) > at) isAll = false;
      else names.push(...said);
    };
    for (const param of this.path.node.params.slice(0, 1)) {
      isAll = false;
      if (!t.isObjectPattern(param)) continue;
      names.push(...param.properties.flatMap((p) => (t.isObjectProperty(p) ? Object.keys(t.getBindingIdentifiers(p.value)) : [])).filter((name) => !/^(?:children|on[A-Z]\w*)$/.test(name)));
    }
    for (const statement of (this.path.node.body as t.BlockStatement).body)
      for (const { id, init } of t.isVariableDeclaration(statement) ? statement.declarations : []) {
        const call = t.isCallExpression(init) && this.hookCalls.includes(init) ? init : null;
        if (!call) continue;
        const hook = reactHook(call, this.react);
        if (hook === 'useState' || hook === 'useReducer') {
          const value = t.isArrayPattern(id) ? id.elements[0] : null;
          if (value) add(Object.keys(t.getBindingIdentifiers(value)), statement);
          else isAll = false;
        } else if (hook === 'useContext') add(Object.keys(t.getBindingIdentifiers(id)), statement);
        else if (t.isObjectPattern(id) || t.isArrayPattern(id)) add(Object.keys(t.getBindingIdentifiers(id)).filter((name) => !/^set[A-Z]/.test(name)), statement);
      }
    for (const call of this.hookCalls) {
      const hook = reactHook(call, this.react);
      isAll &&= hook ? QUIET.has(hook) : t.isIdentifier(call.callee) && own.has(call.callee.name);
    }
    return { names: [...new Set(names)], isAll };
  }
}

/** A ref that one effect sets to a value, and that is read while drawing. */
class ShownRef {
  private constructor(
    readonly name: string,
    readonly declaration: t.VariableDeclaration,
    readonly value: t.Expression,
    private readonly init: t.CallExpression,
    private readonly write: NodePath<t.ExpressionStatement> | null,
    private readonly effect: NodePath<t.CallExpression>,
    /** what is read while drawing */
    private readonly shown: t.Node[],
    /** whether an effect or a handler reads it too */
    private readonly isAskedLater: boolean,
    /** where the value is known */
    readonly at: number,
    private readonly code: string,
  ) {}

  static of(declaration: t.VariableDeclaration, init: t.CallExpression, binding: Binding, fn: NodePath<t.Function>, react: ReadonlyMap<string, string>, code: string): ShownRef | null {
    const [first] = init.arguments;
    if (first && !(t.isLiteral(first) && !t.isTemplateLiteral(first)) && !t.isIdentifier(first)) return null;
    let written: { value: t.Expression; statement: NodePath<t.ExpressionStatement> | null; effect: NodePath<t.CallExpression> } | null = null;
    const shown: t.Node[] = [];
    let isAskedLater = false;
    for (const path of binding.referencePaths) {
      const read = path.parentPath;
      if (!read?.isMemberExpression() || read.node.object !== path.node || !t.isIdentifier(read.node.property, { name: 'current' })) return null;
      const by = read.parentPath;
      if ((by?.isAssignmentExpression() && by.node.left === read.node) || by?.isUpdateExpression()) {
        const write: ReturnType<typeof writeOf> = !written && by.isAssignmentExpression() && by.node.operator === '=' ? writeOf(by, fn, react) : null;
        if (!write) return null;
        written = { ...write, value: (by.node as t.AssignmentExpression).right };
        continue;
      }
      // what is changed inside of the value is not known here
      if (by?.isUnaryExpression({ operator: 'delete' })) return null;
      if (isWhileDrawing(read, fn)) shown.push(read.node);
      else isAskedLater = true;
    }
    if (!written || !shown.length) return null;
    const from = namesOf(written.value, written.effect.scope, fn.scope);
    if (!from) return null;
    const deps = written.effect.node.arguments[1];
    if (deps && !(t.isArrayExpression(deps) && from.every(({ identifier }) => deps.elements.some((one) => t.isExpression(one) && namesIn(one).has(identifier.name))))) return null;
    // the value has to be known before it is first shown
    const known = Math.max(declaration.end ?? 0, ...from.map(({ path }) => (path.isVariableDeclarator() ? (path.parent.end ?? 0) : 0)));
    if (shown.some((read) => (read.start ?? 0) < known)) return null;
    // … and is best asked for when all states are
    const around = written.effect.getStatementParent()!.node;
    const at = !shown.some((read) => (read.start ?? 0) < (around.start ?? 0)) ? Math.max(known, around.start ?? 0) : known;
    return new ShownRef(binding.identifier.name, declaration, written.value, init, written.statement, written.effect, shown, isAskedLater, at, code);
  }

  changes(useBefore: string, drawnFrom: string, fresh: (base: string) => string): Change[] {
    const textOf = (node: t.Node): string => this.code.slice(node.start ?? 0, node.end ?? 0);
    const [first] = this.init.arguments;
    const said = this.init.typeParameters && 'params' in this.init.typeParameters ? this.init.typeParameters.params[0] : undefined;
    const type = said ? `<${textOf(said)}${first ? '' : ' | undefined'}>` : '';
    const name = this.isAskedLater ? fresh(`${this.name}Before`) : this.name;
    const made = `const ${name} = ${useBefore}${type}(${[textOf(this.value), first ? textOf(first) : 'undefined', ...(drawnFrom ? [drawnFrom] : [])].join(', ')});`;
    const changes: Change[] = this.shown.map((read) => ({ start: read.start ?? 0, end: read.end ?? 0, text: name }));
    if (this.isAskedLater) return [...changes, { start: this.at, end: this.at, text: ` ${made}` }];
    const span = { start: this.declaration.start ?? 0, end: this.declaration.end ?? 0 };
    if (this.at === span.end) changes.push({ ...span, text: made });
    else changes.push({ ...span, text: '' }, { start: this.at, end: this.at, text: ` ${made}` });
    const around = this.effect.getStatementParent()!.node;
    const body = this.write?.parent;
    const gone = this.write && t.isBlockStatement(body) && body.body.length > 1 ? this.write.node : around;
    changes.push({ start: gone.start ?? 0, end: gone.end ?? 0, text: '' });
    return changes;
  }
}

/** The effect of a component that a write is a step of, with that step when the effect has a body of steps. */
function writeOf(write: NodePath<t.AssignmentExpression>, fn: NodePath<t.Function>, react: ReadonlyMap<string, string>): { statement: NodePath<t.ExpressionStatement> | null; effect: NodePath<t.CallExpression> } | null {
  const callback = write.getFunctionParent();
  const effect = callback?.parentPath;
  if (!callback || !effect?.isCallExpression() || effect.node.arguments[0] !== callback.node || !EFFECTS.has(reactHook(effect.node, react) ?? '')) return null;
  if (!effect.parentPath.isExpressionStatement() || effect.parentPath.parent !== fn.node.body) return null;
  if (callback.node.body === write.node) return { statement: null, effect };
  const statement = write.parentPath;
  return statement.isExpressionStatement() && statement.parent === callback.node.body ? { statement, effect } : null;
}

/** Whether something runs with every drawing: in the function itself, or in what one of its calls runs at once. */
function isWhileDrawing(path: NodePath, fn: NodePath<t.Function>): boolean {
  let around = path.getFunctionParent();
  while (around && around.node !== fn.node) {
    const { parent } = around;
    const isRunNow = t.isCallExpression(parent) && (parent.callee === around.node || (t.isMemberExpression(parent.callee) && t.isIdentifier(parent.callee.property) && RUNS_NOW.has(parent.callee.property.name)) || (t.isIdentifier(parent.callee) && RUNS_NOW.has(parent.callee.name)));
    if (!isRunNow) return false;
    around = around.getFunctionParent();
  }
  return !!around;
}

function namesIn(node: t.Node): Set<string> {
  const names = new Set<string>();
  t.traverseFast(node, (n) => void (t.isIdentifier(n) && names.add(n.name)));
  return names;
}

/** What a value is made of among the names of a component; null when it calls something, reads a ref (`runs.current + 1`), or needs what only its effect knows. */
function namesOf(value: t.Expression, inside: Scope, own: Scope): Binding[] | null {
  let isPlain = true;
  t.traverseFast(value, (n) => void (isPlain &&= !(t.isCallExpression(n) || t.isNewExpression(n) || t.isFunction(n) || t.isAssignmentExpression(n) || t.isAwaitExpression(n) || t.isJSX(n) || (t.isMemberExpression(n) && t.isIdentifier(n.property, { name: 'current' })))));
  if (!isPlain) return null;
  const found: Binding[] = [];
  for (const name of namesIn(value)) {
    const binding = inside.getBinding(name);
    if (!binding) continue;
    if (binding.scope === own) found.push(binding);
    else if (!own.getBinding(name)) return null;
  }
  return found;
}
