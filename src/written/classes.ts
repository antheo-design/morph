import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import type { Diagnostic } from '../types.js';
import { errorMessage } from '../utils/errors.js';
import { changed, type Change } from './changes.js';

/**
 * Class components as the functions with hooks they would be today:
 *
 *     class Clock extends Component<Props, State> {        function Clock(props: Props) {
 *       state = { seconds: 0 };                              const [state, setState] = useState<State>({ seconds: 0 });
 *       tick = () => this.setState({ seconds: … });          const tick = () => setState((last) => ({ ...last, seconds: … }));
 *       componentDidMount() { … }                            useLayoutEffect(() => { … }, []);
 *       render() { return <p>{this.state.seconds}</p>; }     return <p>{state.seconds}</p>;
 *     }                                                    }
 *
 * `this.state` and `this.props` are what the component was last drawn with, at the moment they are read. A function reads
 * them from the render it was made in. The two are the same where nothing but that render can run the code (the render
 * itself, a listener on an element, what these call); everywhere else (a timer, a promise, what comes after an `await`, a
 * function handed to a child) the function reads a ref that every render sets.
 *
 * A class of another shape (another base class, `forceUpdate`, a lifecycle method without a counterpart) is refused by
 * name, with what stands in the way.
 */
export function classesOut(nodes: readonly GraphNode[], project: Project, diagnostics: Diagnostic[]): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node): GraphNode => {
    if (node.css || node.data || !/\bextends\s+(?:\w+\.)?(?:Pure)?Component\b/.test(node.code)) return node;
    const code = written(node, diagnostics);
    if (code === null) return node;
    any = true;
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

/** Why a class stays one. */
class NotOrdinary extends Error {
  constructor(
    readonly why: string,
    readonly at?: t.Node | null,
  ) {
    super(why);
  }
}

type ClassPath = NodePath<t.ClassDeclaration> | NodePath<t.ClassExpression>;
type Warn = (message: string, at: t.Node) => void;

function written({ code, file, rel }: GraphNode, diagnostics: Diagnostic[]): string | null {
  const ast = parseSource(code, file);
  const react = reactNames(ast.program);
  const classes: ClassPath[] = [];
  const names = new Set<string>();
  const note = (path: NodePath<t.Identifier | t.JSXIdentifier>): void => {
    if (path.isBindingIdentifier() || path.isReferencedIdentifier()) names.add(path.node.name);
  };
  traverse(ast, {
    Class: (path: NodePath<t.Class>) => {
      if (/^(?:Pure)?Component$/.test(reactName(path.node.superClass, react) ?? '')) classes.push(path as ClassPath);
    },
    Identifier: note,
    JSXIdentifier: note,
  });
  const changes: Change[] = [];
  const converted: ClassPath[] = [];
  const hooks = new Hooks(react);
  const warn: Warn = (message, at) => diagnostics.push({ code: 'class-component', severity: 'warning', message, file: rel, line: at.loc?.start.line });
  for (const path of classes) {
    try {
      changes.push(...new ClassWriter(path, code, /\.[cm]?tsx?$/.test(file), new Set(names), hooks, warn).write());
      converted.push(path);
    } catch (error) {
      if (!(error instanceof NotOrdinary)) throw error;
      diagnostics.push({ code: 'class-component', severity: 'error', message: `${nameOf(path)} is a class component that cannot be written as a function: ${error.why}.`, file: rel, line: (error.at ?? path.node).loc?.start.line });
    }
  }
  if (!converted.length) return null;
  const written = changed(code, [...changes, ...hooks.imports(code, ast.program, converted)]);
  try {
    parseSource(written, file);
  } catch (error) {
    for (const path of converted) diagnostics.push({ code: 'class-component', severity: 'error', message: `${nameOf(path)} is a class component that cannot be written as a function: what it became cannot be read (${errorMessage(error)}).`, file: rel, line: path.node.loc?.start.line });
    return null;
  }
  return written;
}

/** What a file calls React by: `React`, and its names for what it imports from it. */
interface ReactNames {
  whole: ReadonlySet<string>;
  named: ReadonlyMap<string, string>;
}

function reactNames(program: t.Program): ReactNames {
  const whole = new Set<string>();
  const named = new Map<string, string>();
  for (const statement of program.body) {
    if (!t.isImportDeclaration(statement) || statement.source.value !== 'react' || statement.importKind === 'type') continue;
    for (const one of statement.specifiers) {
      if (!t.isImportSpecifier(one)) whole.add(one.local.name);
      else if (one.importKind !== 'type') named.set(one.local.name, t.isIdentifier(one.imported) ? one.imported.name : one.imported.value);
    }
  }
  return { whole, named };
}

/** `Component` for `Component`, `React.Component` and `Base` of `import { Component as Base }`. */
function reactName(node: t.Node | null | undefined, react: ReactNames): string | null {
  if (t.isIdentifier(node)) return react.named.get(node.name) ?? null;
  if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && react.whole.has(node.object.name) && t.isIdentifier(node.property)) return node.property.name;
  return null;
}

const nameOf = (path: ClassPath): string => path.node.id?.name ?? (path.parentPath?.isVariableDeclarator() && t.isIdentifier(path.parentPath.node.id) ? path.parentPath.node.id.name : 'The class');

/** The hooks the functions call, by the names the file has for them, and the import that brings the missing ones. */
class Hooks {
  private readonly missing = new Set<string>();

  constructor(private readonly react: ReactNames) {}

  call(name: string): string {
    const own = [...this.react.named].find(([, imported]) => imported === name)?.[0];
    if (own) return own;
    const [whole] = this.react.whole;
    if (whole) return `${whole}.${name}`;
    this.missing.add(name);
    return name;
  }

  /** What the file imports from React: with the hooks, and without what only its classes asked for. */
  imports(code: string, program: t.Program, classes: readonly ClassPath[]): Change[] {
    const isIn = (path: NodePath): boolean => classes.some((one) => path === one || path.isDescendant(one));
    const isGone = (one: t.ImportDeclaration['specifiers'][number]): boolean => {
      const uses = classes[0]?.scope.getProgramParent().getBinding(one.local.name)?.referencePaths ?? [];
      return t.isImportSpecifier(one) && uses.length > 0 && uses.every(isIn) && /^(?:(?:Pure)?Component|createRef)$/.test(t.isIdentifier(one.imported) ? one.imported.name : one.imported.value);
    };
    const lines = program.body.filter((s): s is t.ImportDeclaration => t.isImportDeclaration(s) && s.source.value === 'react' && s.importKind !== 'type');
    return lines.flatMap((line, i): Change[] => {
      const kept = line.specifiers.filter((one) => !isGone(one));
      const added = i === lines.length - 1 ? [...this.missing].sort() : [];
      if (kept.length === line.specifiers.length && !added.length) return [];
      const textOf = (one: t.Node): string => code.slice(one.start ?? 0, one.end ?? 0);
      const whole = kept.filter((one) => !t.isImportSpecifier(one)).map(textOf);
      const named = [...kept.filter((one) => t.isImportSpecifier(one)).map(textOf), ...added];
      const parts = [...whole, ...(named.length ? [`{ ${named.join(', ')} }`] : [])];
      return [{ start: line.start ?? 0, end: line.end ?? 0, text: parts.length ? `import ${parts.join(', ')} from 'react';` : '' }];
    });
  }
}

/** What stands on `this` and becomes something the function declares; `isGetter`: a function called where it is read. */
type Member =
  | { kind: 'function'; name: string; isGetter: boolean }
  /** a value the instance keeps: a ref, or (`isRef`) one made by `createRef()` */
  | { kind: 'field'; name: string; isRef: boolean };

type Held = 'props' | 'state' | 'context';

/** A piece of the function's body, at the place in the order it has to run in. */
interface Piece {
  rank: number;
  start: number;
  text: string;
}

const RANK = { first: 0, state: 1, derived: 2, field: 3, method: 4, laterField: 5, effect: 6, settled: 7, render: 8 } as const;

const LIFECYCLE: ReadonlySet<string> = new Set(['constructor', 'render', 'componentDidMount', 'componentDidUpdate', 'componentWillUnmount', 'shouldComponentUpdate']);

/** Methods React calls that have no counterpart among the hooks. */
const NO_COUNTERPART: ReadonlyMap<string, string> = new Map([
  ['getSnapshotBeforeUpdate', 'it reads the page just before React changes it (getSnapshotBeforeUpdate), and no hook does'],
  ['getDerivedStateFromError', 'it catches the errors of what is inside it (getDerivedStateFromError), and no hook does'],
  ['componentDidCatch', 'it catches the errors of what is inside it (componentDidCatch), and no hook does'],
  ...['componentWillMount', 'componentWillReceiveProps', 'componentWillUpdate'].flatMap((name) => [name, `UNSAFE_${name}`].map((one): [string, string] => [one, `it uses ${one}, which React has given up`])),
]);

/** Calls on a list that run what they are given before they return. */
const RUNS_NOW = /^(?:map|forEach|filter|reduce|reduceRight|some|every|find|findIndex|findLast|findLastIndex|flatMap|sort|toSorted)$/;

class ClassWriter {
  private readonly body: NodePath<t.ClassBody>;
  private readonly members = new Map<string, Member>();
  private readonly changes: Change[] = [];
  private readonly pieces: Piece[] = [];
  /** the functions that only the render they were made in runs */
  private readonly fresh = new Set<string>();
  /** the names of the function's own props, state and context, and of the refs that hold the last ones */
  private readonly own: Record<Held, string>;
  private readonly latest: Record<Held, string>;
  private readonly setState: string;
  /** the parameter of the functions the state is set with */
  private readonly last: string;
  /** the list of what waits for a change: the second function `setState` is given */
  private readonly waiting: string;
  private readonly reads = new Set<Held>();
  private readonly readsLatest = new Set<Held>();
  private setsState = false;
  private waits = false;
  /** the props the class names; null once it uses all of them as one object */
  private propKeys: Set<string> | null = new Set();
  private defaults: t.ObjectExpression | null = null;
  private contextType: t.Expression | null = null;
  /** what the state is first, and where the class says it; `value` is null where only its type is declared */
  private stateInit: { at: t.Node; value: t.Expression | null; type: string; before: t.Statement[] } | null = null;
  /** names a parameter or a line declares that the function has no more */
  private readonly dropped = new Set<t.Node>();
  /** the fields the function declares */
  private readonly declared = new Set<Member>();
  /** a `this` that went with the code around it */
  private readonly done = new Set<t.Node>();

  constructor(
    private readonly path: ClassPath,
    private readonly code: string,
    private readonly isTyped: boolean,
    private readonly taken: Set<string>,
    private readonly hooks: Hooks,
    private readonly warn: Warn,
  ) {
    this.body = path.get('body') as NodePath<t.ClassBody>;
    // (a name declared inside the class is no matter: where one stands before `state`, the last state is read)
    const named = (name: string): string => (path.scope.hasBinding(name, true) ? this.free(name) : name);
    this.own = { props: named('props'), state: named('state'), context: named('context') };
    this.latest = { props: this.free('latestProps'), state: this.free('latestState'), context: this.free('latestContext') };
    this.setState = this.free('setState');
    this.last = this.free('last');

    this.waiting = this.free('waiting');
  }

  write(): Change[] {
    const { node } = this.path;
    if (node.decorators?.length) throw new NotOrdinary('it has a decorator', node.decorators[0]);
    this.readStatics();
    this.readMembers();
    this.findFresh();
    this.body.traverse({ ThisExpression: (path) => this.rewriteThis(path) });
    this.writeMembers();
    return this.assemble();
  }

  /** A name nothing in the file has yet. */
  private free(wanted: string): string {
    let name = wanted;
    for (let n = 1; this.taken.has(name) || !t.isValidIdentifier(name); n++) name = n === 1 ? `own${wanted.charAt(0).toUpperCase()}${wanted.slice(1)}` : `${wanted}${n}`;
    this.taken.add(name);
    return name;
  }

  private text(node: t.Node | null | undefined): string {
    return node ? this.code.slice(node.start ?? 0, node.end ?? 0) : '';
  }

  /** A part of the class as the function has it. */
  private slice(start: number, end: number): string {
    const inside = this.changes.filter((c) => c.start >= start && c.end <= end).map((c) => ({ ...c, start: c.start - start, end: c.end - start }));
    // at one place, what is put in goes before what stands in the place of something
    return changed(this.code.slice(start, end), inside.sort((a, b) => b.end - b.start - (a.end - a.start)));
  }

  private sliceOf(node: t.Node): string {
    return this.slice(node.start ?? 0, node.end ?? 0);
  }

  private put(at: number | null | undefined, text: string): void {
    const there = this.changes.find((c) => c.start === at && c.end === at);
    if (there) there.text += text;
    else this.changes.push({ start: at ?? 0, end: at ?? 0, text });
  }

  private replace(span: { start?: number | null; end?: number | null }, text: string): void {
    this.changes.push({ start: span.start ?? 0, end: span.end ?? 0, text });
  }

  /** A pattern as it is written, without the type it is given. */
  private patternText(pattern: t.ObjectPattern | t.Identifier): string {
    return this.code.slice(pattern.start ?? 0, pattern.typeAnnotation?.start ?? pattern.end ?? 0);
  }

  // ---- what the class has

  private readStatics(): void {
    const { node, scope } = this.path;
    const set = (key: string, value: t.Expression | null | undefined, at: t.Node): void => {
      if (key === 'propTypes' || key === 'displayName') return;
      if (key === 'defaultProps' && t.isObjectExpression(value)) this.defaults = value;
      else if (key === 'contextType' && value) this.contextType = value;
      else throw new NotOrdinary(`it has a static member of its own (${key})`, at);
    };
    for (const member of node.body.body) {
      if (t.isStaticBlock(member)) throw new NotOrdinary('it has a static block', member);
      if ((t.isClassProperty(member) || t.isClassPrivateProperty(member)) && member.static) set(keyOf(member), member.value, member);
    }
    // `Counter.defaultProps = { … }` below the class
    const program = scope.getProgramParent().path.node;
    if (!node.id || !t.isProgram(program)) return;
    for (const statement of program.body) {
      const e = t.isExpressionStatement(statement) ? statement.expression : null;
      if (!t.isAssignmentExpression(e, { operator: '=' }) || !t.isMemberExpression(e.left) || !t.isIdentifier(e.left.object, { name: node.id.name }) || !t.isIdentifier(e.left.property)) continue;
      const key = e.left.property.name;
      if (key !== 'defaultProps' && key !== 'contextType') continue;
      set(key, e.right, statement);
      this.replace(statement, '');
    }
  }

  private readMembers(): void {
    const { node } = this.path;
    const plain = (name: string): string => this.free(name.replace('#', ''));
    const field = (name: string, value: t.Expression | null | undefined): void => {
      if (!this.members.has(name)) this.members.set(name, { kind: 'field', name: plain(name), isRef: isCreateRef(value) });
    };
    for (const path of this.body.get('body')) {
      const member = path.node;
      if ('decorators' in member && member.decorators?.length) throw new NotOrdinary('one of its members has a decorator', member);
      if (t.isClassMethod(member) || t.isClassPrivateMethod(member)) {
        const name = keyOf(member);
        const why = NO_COUNTERPART.get(name);
        if (why) throw new NotOrdinary(why, member);
        if (member.static) {
          if (name !== 'getDerivedStateFromProps') throw new NotOrdinary(`it has a static method of its own (${name})`, member);
        } else if (member.kind === 'constructor') this.readConstructor(path as NodePath<t.ClassMethod>);
        else if (member.kind === 'set') throw new NotOrdinary(`it has a setter (${name})`, member);
        else if (!LIFECYCLE.has(name)) this.members.set(name, { kind: 'function', name: plain(name), isGetter: member.kind === 'get' });
      } else if (t.isClassProperty(member) || t.isClassPrivateProperty(member)) {
        const name = keyOf(member);
        if (member.static || name === 'props' || name === 'context') continue;
        if (name === 'state') this.firstState(member, member.value ?? null, this.typeOf(member), []);
        else if (t.isArrowFunctionExpression(member.value) || t.isFunctionExpression(member.value)) this.members.set(name, { kind: 'function', name: plain(name), isGetter: false });
        else field(name, member.value);
      } else throw new NotOrdinary('it has a member that cannot be read', member);
    }
    // a field nobody declared: `this.timer = setTimeout(…)`
    this.body.traverse({
      AssignmentExpression: ({ node: set }) => {
        if (!t.isMemberExpression(set.left) || !t.isThisExpression(set.left.object)) return;
        const name = memberName(set.left);
        if (name === null) throw new NotOrdinary('it sets a member whose name is only known when the app runs', set);
        if (name !== 'state' && this.members.get(name)?.kind !== 'function') field(name, set.right);
      },
    });
    if (!node.body.body.some((m) => t.isClassMethod(m) && keyOf(m) === 'render')) throw new NotOrdinary('it has no render method', node);
  }

  /** `state: State;` with `this.state = { … }` in the constructor is one state: the one says its type, the other its value. */
  private firstState(at: t.Node, value: t.Expression | null, type: string, before: t.Statement[]): void {
    const there = this.stateInit;
    if (there?.value && value) throw new NotOrdinary('it gives `this.state` two first values', at);
    const own = { at, value, type, before };
    this.stateInit = !there ? own : value ? { ...own, type: there.type } : { ...there, type };
  }

  /** The state, the fields, and the lines that tie methods to `this`, which a function needs none of. */
  private readConstructor(path: NodePath<t.ClassMethod>): void {
    const { node } = path;
    const [param] = node.params;
    if (node.params.length > 1 || (param && !t.isIdentifier(param))) throw new NotOrdinary('its constructor takes more than the props', node);
    const before: t.Statement[] = [];
    for (const statement of node.body.body) {
      const e = t.isExpressionStatement(statement) ? statement.expression : null;
      const isSuper = t.isCallExpression(e) && t.isSuper(e.callee);
      if (t.isAssignmentExpression(e, { operator: '=' }) && t.isMemberExpression(e.left) && t.isThisExpression(e.left.object)) {
        if (memberName(e.left) === 'state') this.firstState(statement, e.right, '', [...before]);
      } else if (t.isVariableDeclaration(statement) && !this.stateInit?.value) before.push(statement);
      else if (!isSuper) throw new NotOrdinary('its constructor does more than set the state and the fields', statement);
    }
    if (!t.isIdentifier(param)) return;
    this.dropped.add(param);
    for (const ref of referencesOf(path, param.name)) {
      if (ref.parentPath?.isCallExpression() && t.isSuper(ref.parentPath.node.callee)) continue;
      this.reads.add('props');
      this.noteProps(ref);
      this.rename(ref, this.own.props);
    }
  }

  private typeOf(member: t.ClassProperty | t.ClassPrivateProperty): string {
    return t.isTSTypeAnnotation(member.typeAnnotation) ? this.text(member.typeAnnotation.typeAnnotation) : '';
  }

  /** Which of the props a read of all of them is after. */
  private noteProps(read: NodePath): void {
    const { parent } = read;
    const pattern = t.isVariableDeclarator(parent) && parent.init === read.node ? parent.id : null;
    const keys = (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === read.node && !parent.computed ? [memberName(parent)] : pattern ? keysOf(pattern) : null;
    for (const key of keys ?? [null]) {
      if (key === null) this.propKeys = null;
      else this.propKeys?.add(key);
    }
  }

  // ---- which functions only their own render runs

  private findFresh(): void {
    for (const [name, member] of this.members) if (member.kind === 'function') this.fresh.add(name);
    const uses: { name: string; path: NodePath<t.ThisExpression>; isRun: boolean }[] = [];
    this.body.traverse({
      ThisExpression: (path) => {
        const read = path.parentPath;
        const name = read.isMemberExpression() && path.key === 'object' ? memberName(read.node) : null;
        const member = name === null ? undefined : this.members.get(name);
        if (name === null || member?.kind !== 'function' || isBinding(path)) return;
        const isRun = member.isGetter || (read.parentPath?.isCallExpression() && (read.key === 'callee' || (read.listKey === 'arguments' && runsNow(read.parentPath.node)))) || isListener(read);
        uses.push({ name, path, isRun });
      },
    });
    for (let size = -1; size !== this.fresh.size; ) {
      size = this.fresh.size;
      for (const { name, path, isRun } of uses) if (!isRun || !this.isFresh(path)) this.fresh.delete(name);
    }
  }

  /** Whether the code at a place is run by the render it belongs to, or by the page while that render shows. */
  private isFresh(path: NodePath): boolean {
    for (let at = path.parentPath; at; at = at.parentPath) {
      if (at.isFunction() && at.node.async && isAfterWait(at, path)) return false;
      const member = memberAround(at);
      if (member) {
        const name = keyOf(member);
        const isReact = LIFECYCLE.has(name) || name === 'state' || name === 'getDerivedStateFromProps';
        return isReact ? name !== 'componentWillUnmount' : this.members.get(name)?.kind === 'field' || this.fresh.has(name);
      }
      if (!at.isFunction()) continue;
      const call = at.parentPath?.isCallExpression() ? at.parentPath.node : null;
      const isRunNow = !!call && (at.key === 'callee' || (at.listKey === 'arguments' && (runsNow(call) || (at.key === 0 && isSetState(call)))));
      if (!isRunNow && !isListener(at)) return false;
    }
    return false;
  }

  // ---- `this`

  /** What `this.props`, `this.state` or `this.context` is at a place. */
  private held(kind: Held, path: NodePath): string {
    const hiding = path.scope.getBinding(this.own[kind]);
    this.reads.add(kind);
    if ((!hiding || this.dropped.has(hiding.identifier)) && this.isFresh(path)) return this.own[kind];
    this.readsLatest.add(kind);
    return `${this.latest[kind]}.current`;
  }

  private rename({ node, parent }: NodePath, text: string): void {
    if (t.isIdentifier(node, { name: text })) return;
    if (t.isObjectProperty(parent) && parent.shorthand) this.replace(parent, `${this.text(parent.key)}: ${text}`);
    else this.replace(node, text);
  }

  private rewriteThis(path: NodePath<t.ThisExpression>): void {
    const { node, parentPath } = path;
    if (this.done.has(node) || isBinding(path)) return;
    const around = path.findParent((p) => (p.isFunction() && !p.isArrowFunctionExpression()) || p.isClassProperty() || p.isClassPrivateProperty());
    if (around && !memberAround(around)) throw new NotOrdinary('a function in it has a `this` of its own', node);
    // `const { props, state } = this;`
    if (parentPath.isVariableDeclarator() && t.isObjectPattern(parentPath.node.id)) return this.rewriteTaken(path, parentPath.node.id);
    // `list.map(this.row, this)`
    if (parentPath.isCallExpression() && path.listKey === 'arguments' && path.key === 1) return this.replace({ start: parentPath.node.arguments[0]?.end, end: node.end }, '');
    if (!parentPath.isMemberExpression() && !parentPath.isOptionalMemberExpression()) throw new NotOrdinary('it hands itself on (`this`)', node);
    const read = parentPath.node;
    const name = memberName(read);
    if (name === null) throw new NotOrdinary('it reads a member whose name is only known when the app runs', node);
    const outer = parentPath.parentPath;
    const isWritten = (!!outer?.isAssignmentExpression() && outer.node.left === read) || !!outer?.isUpdateExpression();
    const inConstructor = !!path.findParent((p) => p.isClassMethod({ kind: 'constructor' }));
    if (name === 'props' || name === 'state' || name === 'context') {
      if (isWritten && inConstructor) return;
      if (isWritten) throw new NotOrdinary(`it sets \`this.${name}\` itself`, read);
      if (name === 'props') this.noteProps(parentPath);
      return this.replace(read, this.held(name, path));
    }
    if (name === 'setState') return this.rewriteSet(parentPath);
    const member = this.members.get(name);
    if (!member) throw new NotOrdinary(`it uses \`this.${name}\`, which it does not have`, read);
    if (member.kind === 'field') {
      // (the first value a constructor gives is written with the field)
      if (isWritten && inConstructor && outer?.parentPath?.isExpressionStatement()) return;
      if (member.isRef && isWritten) throw new NotOrdinary(`it puts another ref in \`this.${name}\``, read);
      return this.replace(read, member.isRef ? member.name : `${member.name}.current`);
    }
    if (isWritten) throw new NotOrdinary(`it puts another function in the place of its method ${name}`, read);
    const bound = outer?.isMemberExpression() && t.isIdentifier(outer.node.property, { name: 'bind' }) && outer.parentPath?.isCallExpression() ? outer.parentPath.node : null;
    if (bound) this.rewriteBound(read, bound);
    this.replace(read, member.isGetter ? `${member.name}()` : member.name);
  }

  /** `onClick={this.pick.bind(this, id)}`: a function with its first values given. */
  private rewriteBound(read: t.Node, bound: t.CallExpression): void {
    const [self, ...given] = bound.arguments;
    if (!t.isThisExpression(self)) throw new NotOrdinary('it ties a method to another object', bound);
    this.done.add(self);
    if (!given.length) return this.replace({ start: read.end, end: bound.end }, '');
    this.put(read.start, `(...rest${this.isTyped ? ': any[]' : ''}) => (`);
    this.replace({ start: read.end, end: given[0]?.start }, `${this.isTyped ? ' as any' : ''})(`);
    this.replace({ start: given.at(-1)?.end, end: bound.end }, ', ...rest)');
  }

  /** `const { props, state: { items } } = this;`: each from where the function has it. */
  private rewriteTaken(path: NodePath<t.ThisExpression>, pattern: t.ObjectPattern): void {
    const parts = pattern.properties.map((p) => {
      if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key)) throw new NotOrdinary('it takes all of `this` apart', p);
      const { name } = p.key;
      if (name === 'props' || name === 'state' || name === 'context') {
        if (name === 'props') {
          const inner = t.isIdentifier(p.value) ? referencesOf(path, p.value.name) : null;
          if (inner) for (const ref of inner) this.noteProps(ref);
          else for (const key of keysOf(p.value) ?? [null]) key === null ? (this.propKeys = null) : this.propKeys?.add(key);
        }
        const isSame = t.isIdentifier(p.value, { name: this.own[name] });
        if (isSame) this.dropped.add(p.value);
        const from = this.held(name, path);
        if (isSame && from === this.own[name]) return null;
        if (isSame) this.dropped.delete(p.value);
        return `${this.text(p.value)} = ${from}`;
      }
      const member = this.members.get(name);
      if (!member || !t.isIdentifier(p.value) || (member.kind === 'function' && member.isGetter)) throw new NotOrdinary(`it takes ${name} out of \`this\``, p);
      return `${p.value.name} = ${member.name}${member.kind === 'field' && !member.isRef ? '.current' : ''}`;
    });
    const kept = parts.filter((p) => p !== null);
    const whole = path.parentPath.parent;
    if (!t.isVariableDeclaration(whole) || whole.declarations.length > 1) throw new NotOrdinary('it takes `this` apart among other things', pattern);
    this.replace(whole, kept.length ? `${whole.kind} ${kept.join(', ')};` : '');
  }

  // ---- `this.setState(…)`

  private rewriteSet(read: NodePath<t.MemberExpression> | NodePath<t.OptionalMemberExpression>): void {
    const call = read.parentPath;
    if (!call?.isCallExpression() || read.key !== 'callee') throw new NotOrdinary('it hands on `this.setState` itself', read.node);
    const [change, then] = call.get('arguments');
    if (!change?.isExpression()) throw new NotOrdinary('it calls `this.setState` in a way that cannot be read', call.node);
    const isWaited = !!then && !isNothing(then.node);
    this.setsState = true;
    this.replace(read.node, this.setState);
    if (isWaited) {
      // `setState(…); waiting.current.push(…)`, in one expression where a statement cannot stand
      this.waits = true;
      const isStatement = call.parentPath.isExpressionStatement();
      const isBody = call.parentPath.isArrowFunctionExpression();
      if (isBody) this.put(call.node.start, '{ ');
      else if (!isStatement) this.put(call.node.start, '(');
      this.replace({ start: change.node.end, end: then.node.start }, `)${isStatement || isBody ? ';' : ','} ${this.waiting}.current.push(`);
      if (isBody) this.put(call.node.end, '; }');
      else if (!isStatement) this.put(call.node.end, ')');
    } else if (then) this.replace({ start: change.node.end, end: then.node.end }, '');
    if (change.isArrowFunctionExpression() || change.isFunctionExpression()) return this.rewriteUpdater(change, isWaited);
    this.put(change.node.start, `(${this.last}) => (`);
    this.merge(change.node, this.last, isWaited, change);
    this.put(change.node.end, ')');
  }

  private rewriteUpdater(path: NodePath<t.ArrowFunctionExpression> | NodePath<t.FunctionExpression>, isWaited: boolean): void {
    const { node } = path;
    if (node.async || node.generator) throw new NotOrdinary('it gives `this.setState` a function that takes time', node);
    const [state, props] = node.params;
    const lines: string[] = [];
    let name = this.last;
    if (!state) {
      const open = this.code.indexOf('(', node.start ?? 0);
      this.put(open + 1, name);
    } else if (t.isIdentifier(state)) name = state.name;
    else if (t.isObjectPattern(state)) {
      lines.push(`const ${this.patternText(state)} = ${name};`);
      this.replace({ start: state.start, end: state.typeAnnotation?.start ?? state.end }, name);
    } else throw new NotOrdinary('it gives `this.setState` a function whose parameter cannot be read', state);
    if (props) {
      this.replace({ start: state?.end, end: props.end }, '');
      if (t.isIdentifier(props)) {
        this.dropped.add(props);
        for (const ref of referencesOf(path, props.name)) {
          this.noteProps(ref);
          this.rename(ref, this.held('props', ref));
        }
      } else if (t.isObjectPattern(props)) {
        for (const key of keysOf(props) ?? [null]) key === null ? (this.propKeys = null) : this.propKeys?.add(key);
        lines.push(`const ${this.patternText(props)} = ${this.held('props', path.get('body') as NodePath)};`);
      } else throw new NotOrdinary('it gives `this.setState` a function whose parameter cannot be read', props);
    }
    const { body } = node;
    const give = (e: t.Expression, at: NodePath): void => {
      const isBare = !t.isObjectExpression(e) && !e.extra?.parenthesized;
      if (isBare) this.put(e.start, '(');
      this.merge(e, name, isWaited, at);
      if (isBare) this.put(e.end, ')');
    };
    if (!t.isBlockStatement(body)) {
      if (lines.length) {
        // `(prev) => ({ … })`: the brackets are not in the node
        this.put(this.code.indexOf('=>', node.params.at(-1)?.end ?? node.start ?? 0) + 2, ` { ${lines.join(' ')} return (`);
        give(body, path.get('body') as NodePath);
        return this.put(node.end, '); }');
      }
      return give(body, path.get('body') as NodePath);
    }
    if (lines.length) this.put((body.start ?? 0) + 1, ` ${lines.join(' ')}`);
    const same = isWaited ? `{ ...${name} }` : name;
    (path.get('body') as NodePath<t.BlockStatement>).traverse({
      Function: (inner) => inner.skip(),
      ReturnStatement: (one) => {
        const { argument } = one.node;
        if (argument) give(argument, one);
        else this.replace(one.node, `return ${same};`);
      },
    });
    const end = body.body.at(-1);
    if (!t.isReturnStatement(end) && !t.isThrowStatement(end)) this.put((body.end ?? 0) - 1, ` return ${same}; `);
  }

  /** What `setState` is given, put into the state as it was: `{ ...last, … }`; nothing given leaves it as it is. */
  private merge(e: t.Expression, name: string, isWaited: boolean, path: NodePath): void {
    // what waits for a change is run by it: there always is one then
    const same = isWaited ? `{ ...${name} }` : name;
    if (t.isObjectExpression(e)) this.put((e.start ?? 0) + 1, ` ...${name},`);
    else if (isNothing(e) || t.isIdentifier(e, { name })) this.replace(e, same);
    else if (t.isConditionalExpression(e)) {
      this.merge(e.consequent, name, isWaited, path);
      this.merge(e.alternate, name, isWaited, path);
    } else if (t.isLogicalExpression(e, { operator: '&&' })) {
      const between = { start: e.left.end ?? 0, end: e.right.start ?? 0 };
      this.replace(between, this.code.slice(between.start, between.end).replace('&&', '?'));
      this.merge(e.right, name, isWaited, path);
      this.put(e.end, ` : ${same}`);
    } else if (t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e) || t.isTSNonNullExpression(e)) this.merge(e.expression, name, isWaited, path);
    else if (isSurelyObject(e, path)) {
      this.put(e.start, `{ ...${name}, ...`);
      this.put(e.end, ' }');
    } else throw new NotOrdinary('what it gives `this.setState` is only known when the app runs', e);
  }

  // ---- the function

  private writeMembers(): void {
    for (const path of this.body.get('body')) {
      if (path.isClassMethod() || path.isClassPrivateMethod()) this.writeMethod(path as NodePath<t.ClassMethod>);
      else if (path.isClassProperty() || path.isClassPrivateProperty()) this.writeProperty(path.node);
    }
    for (const member of this.members.values()) if (member.kind === 'field' && !this.declared.has(member)) this.pieces.push({ rank: RANK.field, start: -1, text: this.fieldText(member, null, '') });
  }

  private piece(rank: number, at: t.Node, text: string): void {
    this.pieces.push({ rank, start: at.start ?? 0, text });
  }

  private writeProperty(member: t.ClassProperty | t.ClassPrivateProperty): void {
    const name = keyOf(member);
    const own = this.members.get(name);
    const { value } = member;
    if (member.static || name === 'props' || name === 'context') return this.piece(RANK.first, member, '');
    if (name === 'state') return this.stateInit?.at === member ? this.piece(RANK.state, member, this.stateText()) : this.piece(RANK.first, member, '');
    if (own?.kind === 'function' && value) return this.piece(RANK.method, member, `const ${own.name}${this.text(member.typeAnnotation)} = ${this.sliceOf(value)};`);
    if (own?.kind === 'field') this.piece(value && this.readsMethod(value) ? RANK.laterField : RANK.field, member, this.fieldText(own, value, this.typeOf(member)));
  }

  private fieldText(own: Extract<Member, { kind: 'field' }>, value: t.Expression | null | undefined, type: string): string {
    this.declared.add(own);
    const start = `const ${own.name} = ${this.hooks.call('useRef')}`;
    if (own.isRef) {
      // `createRef<HTMLInputElement>()`, or what the field is declared to be
      const given = t.isCallExpression(value) ? this.text(value.typeParameters) : '';
      const inside = /^(?:React\.)?RefObject<([\s\S]+?)(?:\s*\|\s*null)?>$/.exec(type)?.[1];
      return `${start}${given || (inside ? `<${inside}>` : this.isTyped ? '<any>' : '')}(null);`;
    }
    const isOpen = !value || isEmpty(value);
    const held = !this.isTyped ? '' : type ? `<${type}${value || /\bundefined\b/.test(type) ? '' : ' | undefined'}>` : isOpen ? '<any>' : '';
    return `${start}${held}(${value ? this.sliceOf(value) : this.isTyped ? 'undefined' : ''});`;
  }

  private readsMethod(value: t.Expression): boolean {
    let reads = false;
    t.traverseFast(value, (n) => {
      if (t.isMemberExpression(n) && t.isThisExpression(n.object) && this.members.get(memberName(n) ?? '')?.kind === 'function') reads = true;
    });
    return reads;
  }

  private superType(index: number): t.Node | undefined {
    const types = this.path.node.superTypeParameters;
    return t.isTSTypeParameterInstantiation(types) ? types.params[index] : undefined;
  }

  private stateText(): string {
    const init = this.stateInit;
    const type = this.isTyped ? this.text(this.superType(1)) || init?.type || '' : '';
    const value = init?.value ? this.sliceOf(init.value) : type ? `{} as ${type}` : '{}';
    const lines = init?.before.map((s) => this.sliceOf(s)).join(' ');
    const first = lines ? `() => { ${lines} return ${value}; }` : init?.value && callsSomething(init.value) ? `() => (${value})` : value;
    return `const [${this.own.state}, ${this.setState}] = ${this.hooks.call('useState')}${type ? `<${type}>` : ''}(${first});`;
  }

  private writeMethod(path: NodePath<t.ClassMethod>): void {
    const member = path.node;
    const name = keyOf(member);
    const own = this.members.get(name);
    const effect = `${this.hooks.call('useLayoutEffect')}(() =>`;
    if (own) {
      const from = member.typeParameters?.start ?? this.code.indexOf('(', member.key.end ?? 0);
      if (member.params.some((p) => t.isTSParameterProperty(p))) throw new NotOrdinary('a parameter of it is a member', member);
      return this.piece(RANK.method, member, `${member.async ? 'async ' : ''}function${member.generator ? '*' : ''} ${own.name}${this.slice(from, member.end ?? 0)}`);
    }
    switch (name) {
      case 'constructor':
        return this.writeConstructor(member);
      case 'render':
        return this.piece(RANK.render, member, this.bodyOf(member).trim());
      case 'getDerivedStateFromProps':
        return this.piece(RANK.derived, member, this.derivedText(path));
      case 'componentDidMount':
        return this.piece(RANK.effect, member, `${effect} {${this.asEffect(member)}}, []);`);
      case 'componentWillUnmount':
        return this.piece(RANK.effect, member, `${effect} () => {${this.bodyOf(member)}}, []);`);
      case 'componentDidUpdate':
        return this.piece(RANK.effect, member, this.updateText(path));
      case 'shouldComponentUpdate':
        this.warn(`${nameOf(this.path)} says itself when it is drawn again (shouldComponentUpdate), and that is left out: the converted component is drawn whenever something it shows changes. Look at whether it held anything back on purpose.`, member);
        return this.piece(RANK.effect, member, '');
    }
  }

  private bodyOf({ body }: t.ClassMethod): string {
    return this.slice((body.start ?? 0) + 1, (body.end ?? 0) - 1);
  }

  /** The statements of a method React waits for nothing from, in an effect, where what is given back is a clean-up. */
  private asEffect(member: t.ClassMethod): string {
    const body = this.bodyOf(member);
    return member.async ? ` void (async () => {${body}})(); ` : givesSomething(member) ? ` void (() => {${body}})(); ` : body;
  }

  private writeConstructor(member: t.ClassMethod): void {
    this.piece(RANK.first, member, '');
    for (const statement of member.body.body) {
      const e = t.isExpressionStatement(statement) ? statement.expression : null;
      if (!t.isAssignmentExpression(e) || !t.isMemberExpression(e.left)) continue;
      const name = memberName(e.left) ?? '';
      const own = this.members.get(name);
      if (name === 'state') this.piece(RANK.state, statement, this.stateText());
      if (own?.kind !== 'field') continue;
      const declared = this.path.node.body.body.find((m): m is t.ClassProperty => t.isClassProperty(m) && keyOf(m) === name);
      if (declared?.value) throw new NotOrdinary(`it gives \`this.${name}\` two first values`, statement);
      // the declaration alone says the type
      const at = this.pieces.findIndex((p) => p.start === declared?.start);
      if (at >= 0) this.pieces.splice(at, 1);
      if (declared) this.piece(RANK.first, declared, '');
      this.piece(this.readsMethod(e.right) ? RANK.laterField : RANK.field, statement, this.fieldText(own, e.right, declared ? this.typeOf(declared) : ''));
    }
  }

  /**
   * `static getDerivedStateFromProps(props, state)`, where it gives something under a condition: the state is set while
   * rendering then, and React draws again at once.
   */
  private derivedText(path: NodePath<t.ClassMethod>): string {
    const { node } = path;
    const lines: string[] = [];
    node.params.forEach((param, i) => {
      const kind = i === 0 ? 'props' : 'state';
      this.reads.add(kind);
      if (t.isIdentifier(param)) for (const ref of referencesOf(path, param.name)) {
        if (kind === 'props') this.noteProps(ref);
        this.rename(ref, this.own[kind]);
      }
      else if (t.isObjectPattern(param)) {
        if (kind === 'props') for (const key of keysOf(param) ?? [null]) key === null ? (this.propKeys = null) : this.propKeys?.add(key);
        lines.push(`const ${this.patternText(param)} = ${this.own[kind]};`);
      } else throw new NotOrdinary('its getDerivedStateFromProps cannot be read', param);
    });
    this.setsState = true;
    const isSame = (e: t.Expression | null | undefined): boolean => !e || isNothing(e) || (t.isObjectExpression(e) && !e.properties.length);
    const set = (e: t.Expression): string => {
      if (!t.isObjectExpression(e)) throw new NotOrdinary('what its getDerivedStateFromProps gives cannot be read', e);
      this.put((e.start ?? 0) + 1, ` ...${this.last},`);
      return `${this.setState}((${this.last}) => (${this.sliceOf(e)}));`;
    };
    /** Statements up to the one that gives something back: they declare what it needs, or give something back themselves. */
    const steps = ([first, ...rest]: readonly t.Statement[]): string => {
      if (!first) return '';
      if (t.isVariableDeclaration(first)) return `${this.sliceOf(first)} ${steps(rest)}`;
      if (t.isReturnStatement(first)) {
        const { argument } = first;
        if (isSame(argument)) return '';
        if (t.isConditionalExpression(argument) && isSame(argument.alternate)) return `if (${this.sliceOf(argument.test)}) { ${set(argument.consequent)} }`;
        if (t.isConditionalExpression(argument) && isSame(argument.consequent)) return `if (!(${this.sliceOf(argument.test)})) { ${set(argument.alternate)} }`;
        throw new NotOrdinary('its getDerivedStateFromProps gives something every time', first);
      }
      const inner = t.isIfStatement(first) ? blockOf(first.consequent) : [];
      const last = inner.at(-1);
      if (!t.isIfStatement(first) || !t.isReturnStatement(last) || !inner.slice(0, -1).every((s) => t.isVariableDeclaration(s))) throw new NotOrdinary('its getDerivedStateFromProps does more than compare', first);
      const then = [...inner.slice(0, -1).map((s) => this.sliceOf(s)), last.argument && !isSame(last.argument) ? set(last.argument) : ''].join(' ');
      const after = steps(first.alternate ? [...blockOf(first.alternate), ...rest] : rest);
      return `if (${this.sliceOf(first.test)}) { ${then} }${after ? ` else { ${after} }` : ''}`;
    };
    return [...lines, steps(node.body.body)].join(' ').trim();
  }

  /**
   * `componentDidUpdate(prevProps, prevState)`: an effect that keeps what it saw last. Where every statement asks first
   * whether something changed, it runs when that changed; at the first render nothing did, so it does nothing.
   */
  private updateText(path: NodePath<t.ClassMethod>): string {
    const { node } = path;
    if (node.params.length > 2) throw new NotOrdinary('it reads the page just before React changes it (getSnapshotBeforeUpdate), and no hook does', node);
    const before = this.free('before');
    const olds = new Set<string>();
    const watched = new Set<string>();
    const seen: Held[] = [];
    const lines: string[] = [];
    let isWhole = false;
    node.params.forEach((param, i) => {
      const kind = i === 0 ? 'props' : 'state';
      const names = Object.keys(t.getBindingIdentifiers(param));
      const refs = names.flatMap((name) => referencesOf(path, name));
      if (!refs.length) return;
      if (!t.isIdentifier(param) && !t.isObjectPattern(param)) throw new NotOrdinary('its componentDidUpdate cannot be read', param);
      if (names.some((name) => name === this.own.props || name === this.own.state)) throw new NotOrdinary('its componentDidUpdate calls the old values as the new ones are called', param);
      for (const name of names) olds.add(name);
      this.reads.add(kind);
      seen.push(kind);
      lines.push(`const ${this.patternText(param)} = ${before}.current.${kind};`);
      const keys = t.isObjectPattern(param) ? keysOf(param) : refs.map((ref) => (ref.key === 'object' && (t.isMemberExpression(ref.parent) || t.isOptionalMemberExpression(ref.parent)) && !ref.parent.computed ? memberName(ref.parent) : null));
      for (const key of keys ?? [null]) {
        if (kind === 'props' && key === null) this.propKeys = null;
        else if (kind === 'props' && key !== null) this.propKeys?.add(key);
        if (key !== null) watched.add(`${this.own[kind]}.${key}`);
        else if (kind === 'state') watched.add(this.own.state);
        else isWhole = true;
      }
    });
    const held = `{ ${seen.map((kind) => (this.own[kind] === kind ? kind : `${kind}: ${this.own[kind]}`)).join(', ')} }`;
    const ref = this.hooks.call('useRef');
    const keep = seen.length ? `const ${before} = ${ref}(${held}); ` : '';
    const next = seen.length ? ` ${lines.join(' ')} ${before}.current = ${held};` : '';
    const effect = `${this.hooks.call('useLayoutEffect')}(() => {${next}`;
    if (!isWhole && watched.size && asksFirst(node.body.body, olds)) return `${keep}${effect}${this.asEffect(node)}}, [${[...watched].join(', ')}]);`;
    const isDrawn = this.free('isDrawn');
    return `${keep}const ${isDrawn} = ${ref}(false); ${effect} if (!${isDrawn}.current) { ${isDrawn}.current = true; return; }${this.asEffect(node)}});`;
  }

  private assemble(): Change[] {
    const { node } = this.path;
    const latestLine = (kind: Held): string[] => (this.readsLatest.has(kind) ? [`const ${this.latest[kind]} = ${this.hooks.call('useRef')}(${this.own[kind]}); ${this.latest[kind]}.current = ${this.own[kind]};`] : []);
    const header: string[] = [...latestLine('props')];
    if (this.reads.has('context')) {
      if (!this.contextType) throw new NotOrdinary('it reads a context it does not name (`this.context`)', node);
      header.push(`const ${this.own.context} = ${this.hooks.call('useContext')}(${this.text(this.contextType)});`, ...latestLine('context'));
    }
    const isHeld = this.reads.has('state') || this.setsState;
    const afterState = [...latestLine('state'), ...(this.waits ? [`const ${this.waiting} = ${this.hooks.call('useRef')}${this.isTyped ? '<(() => unknown)[]>' : ''}([]);`] : [])];
    const stated = this.pieces.find((p) => p.rank === RANK.state);
    if (stated) stated.text = isHeld ? [stated.text, ...afterState].join(' ') : '';
    else if (isHeld) header.push(this.stateText(), ...afterState);
    if (this.waits) {
      const ready = this.free('ready');
      this.pieces.push({ rank: RANK.settled, start: -1, text: `${this.hooks.call('useLayoutEffect')}(() => { const ${ready} = ${this.waiting}.current; ${this.waiting}.current = []; for (const one of ${ready}) one(); }, [${this.own.state}]);` });
    }
    const param = this.parameter(header);
    // a comment stays before the member it stands before, and what comes after on the line it was on
    let end = (node.body.start ?? 0) + 1;
    const leads = new Map<number, { lead: string; lines: number }>();
    for (const member of node.body.body) {
      leads.set(member.start ?? 0, { lead: this.code.slice(end, member.start ?? 0), lines: this.text(member).split('\n').length });
      end = member.end ?? 0;
    }
    const body = this.pieces
      .sort((a, b) => a.rank - b.rank || a.start - b.start)
      .map(({ start, text }) => {
        const at = leads.get(start);
        return at ? `${at.lead}${text}${'\n'.repeat(Math.max(0, at.lines - text.split('\n').length))}` : `\n${text}`;
      })
      .join('');
    const name = node.id ? ` ${node.id.name}` : '';
    const text = `function${name}${this.text(node.typeParameters)}(${param}) {${header.map((line) => ` ${line}`).join('')}${body}${this.code.slice(end, (node.body.end ?? 0) - 1)}}`;
    const outside = this.changes.filter((c) => c.start < (node.start ?? 0) || c.start >= (node.end ?? 0));
    return [...outside, { start: node.start ?? 0, end: node.end ?? 0, text }];
  }


  /** The function's parameter. Props with defaults are taken apart there, and put together again with them. */
  private parameter(header: string[]): string {
    if (!this.reads.has('props')) return '';
    const type = this.isTyped ? this.text(this.superType(0)) || '{}' : '';
    const defaults = (this.defaults?.properties ?? []).map((p) => {
      if (t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key)) return { key: p.key.name, value: this.text(p.value) };
      if (t.isObjectMethod(p, { kind: 'method', computed: false }) && t.isIdentifier(p.key)) return { key: p.key.name, value: `${p.async ? 'async ' : ''}function${this.code.slice(p.key.end ?? 0, p.end ?? 0)}` };
      throw new NotOrdinary('its defaultProps cannot be read', p);
    });
    if (!defaults.length) return `${this.own.props}${type ? `: ${type}` : ''}`;
    const others = this.propKeys ? [...this.propKeys].filter((key) => !defaults.some((d) => d.key === key)) : null;
    const given = this.free('given');
    const named = [...defaults, ...(others ?? []).map((key) => ({ key, value: null }))].map((one) => ({ ...one, name: this.free(one.key) }));
    const rest = others ? [] : [`...${given}`];
    header.unshift(`const ${this.own.props} = { ${[...named.map(({ key, name }) => (key === name ? key : `${key}: ${name}`)), ...rest].join(', ')} };`);
    // (React's types let a parent leave out what has a default, whatever the type of the props says)
    const keys = defaults.map(({ key }) => `'${key}'`).join(' | ');
    const parts = [...named.map(({ key, name, value }) => `${key === name ? key : `${key}: ${name}`}${value === null ? '' : ` = ${value}`}`), ...rest];
    return `{ ${parts.join(', ')} }${type ? `: Omit<${type}, ${keys}> & Partial<Pick<${type}, ${keys}>>` : ''}`;
  }
}

/** The name of a class member; a private one with its `#`. */
function keyOf(member: t.ClassMethod | t.ClassPrivateMethod | t.ClassProperty | t.ClassPrivateProperty): string {
  if (t.isPrivateName(member.key)) return `#${member.key.id.name}`;
  if (!('computed' in member && member.computed)) {
    if (t.isIdentifier(member.key)) return member.key.name;
    if (t.isStringLiteral(member.key)) return member.key.value;
  }
  throw new NotOrdinary('the name of one of its members cannot be read', member);
}

function memberName({ property, computed }: t.MemberExpression | t.OptionalMemberExpression): string | null {
  if (t.isPrivateName(property)) return `#${property.id.name}`;
  return !computed && t.isIdentifier(property) ? property.name : t.isStringLiteral(property) ? property.value : null;
}

/** The names a pattern takes out of an object; null when it takes what is left as well, or is no such pattern. */
function keysOf(pattern: t.Node): string[] | null {
  if (!t.isObjectPattern(pattern)) return null;
  const keys = pattern.properties.map((p) => (t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null));
  return keys.every((key) => key !== null) ? keys : null;
}

/** The class member a function or a property is, or is the whole value of. */
function memberAround(path: NodePath): t.ClassMethod | t.ClassPrivateMethod | t.ClassProperty | t.ClassPrivateProperty | null {
  if (path.isClassMethod() || path.isClassPrivateMethod() || path.isClassProperty() || path.isClassPrivateProperty()) return path.node;
  const { parentPath } = path;
  return path.isFunction() && (parentPath?.isClassProperty() || parentPath?.isClassPrivateProperty()) ? parentPath.node : null;
}

const referencesOf = (path: NodePath, name: string): NodePath[] => path.scope.getBinding(name)?.referencePaths ?? [];
const blockOf = (statement: t.Statement): readonly t.Statement[] => (t.isBlockStatement(statement) ? statement.body : [statement]);
const isNothing = (e: t.Node): boolean => t.isNullLiteral(e) || t.isIdentifier(e, { name: 'undefined' });
const isEmpty = (e: t.Node): boolean => isNothing(e) || (t.isArrayExpression(e) && !e.elements.length) || (t.isObjectExpression(e) && !e.properties.length);
const isCreateRef = (e: t.Node | null | undefined): boolean => t.isCallExpression(e) && (t.isIdentifier(e.callee, { name: 'createRef' }) || (t.isMemberExpression(e.callee) && t.isIdentifier(e.callee.property, { name: 'createRef' })));
const isSetState = ({ callee }: t.CallExpression): boolean => t.isMemberExpression(callee) && t.isThisExpression(callee.object) && t.isIdentifier(callee.property, { name: 'setState' });
const runsNow = ({ callee }: t.CallExpression): boolean => t.isMemberExpression(callee) && t.isIdentifier(callee.property) && RUNS_NOW.test(callee.property.name);

/** Every `this` of `this.tick = this.tick.bind(this)`. */
function isBinding(path: NodePath<t.ThisExpression>): boolean {
  const whole = path.findParent((p) => p.isAssignmentExpression())?.node;
  if (!t.isAssignmentExpression(whole) || !t.isMemberExpression(whole.left) || !t.isThisExpression(whole.left.object)) return false;
  const { left, right } = whole;
  if (!t.isCallExpression(right) || right.arguments.length !== 1 || !t.isMemberExpression(right.callee) || !t.isIdentifier(right.callee.property, { name: 'bind' })) return false;
  const from = right.callee.object;
  return t.isMemberExpression(from) && t.isThisExpression(from.object) && memberName(from) === memberName(left);
}

/** The value of `onClick={…}` on an element of the page. */
function isListener(path: NodePath): boolean {
  const attribute = path.parentPath?.isJSXExpressionContainer() ? path.parentPath.parentPath : null;
  if (!attribute?.isJSXAttribute() || !t.isJSXIdentifier(attribute.node.name) || !/^on[A-Z]/.test(attribute.node.name.name)) return false;
  const tag = t.isJSXOpeningElement(attribute.parent) ? attribute.parent.name : null;
  return t.isJSXIdentifier(tag) && /^[a-z]/.test(tag.name);
}

/** Whether a function has waited for something by the time it comes to a place. */
function isAfterWait(fn: NodePath<t.Function>, place: NodePath): boolean {
  let first = Infinity;
  fn.traverse({
    Function: (inner) => inner.skip(),
    AwaitExpression: (wait) => {
      // in a loop, what stands before it comes after it as well
      const loop = wait.findParent((p) => p === fn || p.isLoop());
      first = Math.min(first, (loop && loop !== fn ? loop : wait).node.start ?? 0);
    },
    ForOfStatement: ({ node }) => {
      if (node.await) first = Math.min(first, node.start ?? 0);
    },
  });
  return (place.node.start ?? 0) > first;
}

/** Whether something is an object, and no function, where `setState` is given it. */
function isSurelyObject(e: t.Expression, path: NodePath): boolean {
  if (t.isCallExpression(e)) return t.isMemberExpression(e.callee) && t.isIdentifier(e.callee.object, { name: 'Object' });
  const declared = t.isIdentifier(e) ? path.scope.getBinding(e.name)?.path.node : null;
  if (!t.isVariableDeclarator(declared) || !t.isIdentifier(declared.id) || !declared.init) return false;
  const type = t.isTSTypeAnnotation(declared.id.typeAnnotation) ? declared.id.typeAnnotation.typeAnnotation : null;
  return t.isObjectExpression(declared.init) || t.isAwaitExpression(declared.init) || (!!type && !t.isTSFunctionType(type));
}

function callsSomething(e: t.Node): boolean {
  let calls = false;
  t.traverseFast(e, (n) => {
    if (t.isCallExpression(n) || t.isNewExpression(n)) calls = true;
  });
  return calls;
}

function givesSomething({ body }: t.ClassMethod): boolean {
  let gives = false;
  const visit = (n: t.Node): void => {
    if (t.isFunction(n) || t.isClass(n)) return;
    if (t.isReturnStatement(n) && n.argument) gives = true;
    for (const key of t.VISITOR_KEYS[n.type] ?? []) for (const child of [Reflect.get(n, key) as unknown].flat()) if (t.isNode(child)) visit(child);
  };
  visit(body);
  return gives;
}

/** Whether nothing of a method runs before it has asked if one of the old values is another now. */
function asksFirst(body: readonly t.Statement[], olds: ReadonlySet<string>): boolean {
  const readsOld = (e: t.Node): boolean => {
    let reads = false;
    t.traverseFast(e, (n) => {
      if (t.isIdentifier(n) && olds.has(n.name)) reads = true;
    });
    return reads;
  };
  /** `some`: the words that hold when either side does, `every`: when both do. */
  const compares = (e: t.Expression, some: '&&' | '||', signs: readonly string[]): boolean => {
    if (t.isLogicalExpression(e)) return e.operator === some ? compares(e.left, some, signs) || compares(e.right, some, signs) : compares(e.left, some, signs) && compares(e.right, some, signs);
    return t.isBinaryExpression(e) && signs.includes(e.operator) && readsOld(e.left) !== readsOld(e.right);
  };
  for (const s of body) {
    if (t.isVariableDeclaration(s)) continue;
    if (!t.isIfStatement(s)) return false;
    // `if (prev.id === this.props.id) return;`
    if (!s.alternate && t.isReturnStatement(blockOf(s.consequent)[0]) && compares(s.test, '||', ['===', '=='])) return true;
    if (!compares(s.test, '&&', ['!==', '!=']) || (s.alternate && !asksFirst(blockOf(s.alternate), olds))) return false;
  }
  return true;
}
