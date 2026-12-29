import * as t from '@babel/types';
import { childAt } from '../ir/walk.js';
import { bareOf, childrenOf, declaredBy, declaredIn, freeNames, isName, runsLater, statementNames, walk, type Above } from './names.js';
import { REACT_NAMES, type Pattern, type Sides, type Spot } from './pattern.js';
import type { Hole, ValueType } from './rule.js';

/** What a hole stands for in one place of a file. */
export interface Found {
  nodes: readonly t.Node[];
  /** for a name: how it is written there */
  name?: string;
}

export interface Match {
  start: number;
  end: number;
  /** the matched expression is written between the tags of an element, without braces */
  child: boolean;
  found: ReadonlyMap<string, Found>;
}

/** What is known of a file before a rule is looked for in it. */
export class FileFacts {
  /** React's exports by the name they have here */
  readonly react = new Map<string, string>();
  /** the names that hold all of React (`React.useState`) */
  readonly whole = new Set<string>();
  /** every name in the file, whatever it is */
  readonly names = new Set<string>();
  private readonly declared = new Set<string>();
  /** names something is assigned to after they were declared */
  readonly changes = new Set<string>();

  constructor(readonly file: t.File) {
    for (const s of file.program.body) {
      if (!t.isImportDeclaration(s) || s.source.value !== 'react') continue;
      for (const x of s.specifiers) {
        if (t.isImportSpecifier(x)) this.react.set(x.local.name, t.isIdentifier(x.imported) ? x.imported.name : x.imported.value);
        else this.whole.add(x.local.name);
      }
    }
    walk(file.program, (n) => {
      if (t.isIdentifier(n) || t.isJSXIdentifier(n)) this.names.add(n.name);
      for (const d of t.isProgram(n) ? n.body.filter((b) => !t.isImportDeclaration(b)).flatMap(statementNames) : declaredBy(n)) this.declared.add(d.name);
      if (t.isAssignmentExpression(n)) for (const d of declaredIn(n.left)) this.changes.add(d.name);
      if (t.isUpdateExpression(n) && t.isIdentifier(n.argument)) this.changes.add(n.argument.name);
    });
  }

  /** What to write for one of React's exports; null when this file has no name for it yet. */
  nameOf(exported: string): string | null {
    for (const [local, name] of this.react) if (name === exported && !this.declared.has(local)) return local;
    const [whole] = [...this.whole].filter((n) => !this.declared.has(n));
    return whole === undefined ? null : `${whole}.${exported}`;
  }

  /** A name nothing in the file has, close to the one asked for. It is taken from then on. */
  fresh(wanted: string): string {
    let name = wanted;
    for (let i = 2; this.names.has(name) || REACT_NAMES.has(name); i++) name = `${wanted}${i}`;
    this.names.add(name);
    return name;
  }

  /** Whether a name means the same as in every other file. */
  isGlobal(name: string): boolean {
    return !this.declared.has(name) && !this.react.has(name) && !this.whole.has(name);
  }

  /** React's export behind an expression: `useMemo`, `React.useMemo`, a name it was imported under. */
  reactName(n: t.Node): string | null {
    // a name that is declared again anywhere in the file may not be React's here
    if (t.isIdentifier(n) || t.isJSXIdentifier(n)) return this.declared.has(n.name) ? null : (this.react.get(n.name) ?? null);
    if ((t.isMemberExpression(n) || t.isJSXMemberExpression(n)) && (t.isIdentifier(n.object) || t.isJSXIdentifier(n.object)) && this.whole.has(n.object.name) && (t.isIdentifier(n.property) || t.isJSXIdentifier(n.property))) return n.property.name;
    return null;
  }
}

const cleaned = (text: string): string => text.split(/\r?\n/).map((line, i, all) => (i ? line.trimStart() : line).replace(i < all.length - 1 ? /\s+$/ : /$^/, '')).filter(Boolean).join(' ');
const shownChildren = (children: readonly t.Node[]): t.Node[] => children.filter((c) => !(t.isJSXText(c) && !cleaned(c.value)) && !(t.isJSXExpressionContainer(c) && t.isJSXEmptyExpression(c.expression)));
/** A block that only returns, and a statement in braces of its own, are what is in them. */
const alone = (n: t.Node): t.Node => (t.isBlockStatement(n) && n.body.length === 1 && !n.directives.length && !t.isVariableDeclaration(n.body[0]) ? n.body[0]! : n);
/** fields that say nothing about what the code does */
const QUIET: ReadonlySet<string> = new Set(['typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeParameters', 'definite', 'declare', 'accessibility', 'decorators', 'optional', 'extra', 'directives', 'shorthand', 'expression', 'generator', 'raw', 'selfClosing', 'closingElement', 'interpreter', 'id']);

class Attempt {
  readonly found = new Map<string, Found>();
  constructor(
    private readonly holes: Readonly<Record<string, Hole>>,
    private readonly facts: FileFacts,
  ) {}

  private hole(node: t.Node | null | undefined): string | null {
    const n = t.isExpressionStatement(node) ? node.expression : t.isJSXExpressionContainer(node) ? node.expression : t.isSpreadElement(node) || t.isJSXSpreadAttribute(node) ? node.argument : node;
    return (t.isIdentifier(n) || t.isJSXIdentifier(n)) && n.name.startsWith('$') ? n.name : null;
  }

  private keep(hole: string, nodes: readonly t.Node[], name?: string): boolean {
    const before = this.found.get(hole);
    if (!before) {
      this.found.set(hole, { nodes, ...(name === undefined ? {} : { name }) });
      return true;
    }
    return name === undefined ? before.nodes.length === nodes.length && before.nodes.every((n, i) => sameCode(n, nodes[i]!)) : before.name === name;
  }

  /** The pattern's node against the file's. */
  same(p: t.Node, given: t.Node): boolean {
    const n = bareOf(given);
    const hole = t.isIdentifier(p) || t.isJSXIdentifier(p) ? this.hole(p) : null;
    if (hole) {
      const about = this.holes[hole]!;
      if (about.is === 'name') return (t.isIdentifier(n) || t.isJSXIdentifier(n)) && this.keep(hole, [n], n.name);
      if (!t.isExpression(n)) return false;
      if (about.is === 'element' && !(t.isJSXElement(n) || t.isJSXFragment(n))) return false;
      if (about.type && !isOfType(n, about.type)) return false;
      return this.keep(hole, [given]);
    }
    if (t.isIdentifier(p) || t.isJSXIdentifier(p)) {
      if (REACT_NAMES.has(p.name)) return this.facts.reactName(n) === p.name;
      return (t.isIdentifier(n) || t.isJSXIdentifier(n)) && n.name === p.name && this.facts.isGlobal(n.name);
    }
    if (t.isFunction(p) && t.isFunction(n)) return this.sameFunction(p, n);
    if (p.type !== n.type) return false;
    if (t.isJSXText(p) && t.isJSXText(n)) return cleaned(p.value) === cleaned(n.value);
    if (t.isJSXElement(p) && t.isJSXElement(n)) return this.same(p.openingElement, n.openingElement) && this.list(shownChildren(p.children), shownChildren(n.children));
    if (t.isJSXFragment(p) && t.isJSXFragment(n)) return this.list(shownChildren(p.children), shownChildren(n.children));
    if ((t.isMemberExpression(p) || t.isOptionalMemberExpression(p)) && !p.computed) {
      const m = n as t.MemberExpression;
      return !m.computed && Boolean((p as t.MemberExpression).optional) === Boolean(m.optional) && t.isIdentifier(p.property) && t.isIdentifier(m.property) && p.property.name === m.property.name && this.same(p.object, m.object);
    }
    if (t.isObjectProperty(p) && t.isObjectProperty(n) && !p.computed) return !n.computed && keyOf(p.key) === keyOf(n.key) && this.same(p.value, n.value);
    if (t.isVariableDeclarator(p) && t.isVariableDeclarator(n)) return this.declares(p.id, n.id) && (p.init && n.init ? this.same(p.init, n.init) : !p.init && !n.init);
    if (t.isVariableDeclaration(p) && t.isVariableDeclaration(n) && p.kind !== n.kind) return false;
    if (t.isIfStatement(p) && t.isIfStatement(n)) return this.same(p.test, n.test) && this.block(p.consequent, n.consequent) && (p.alternate && n.alternate ? this.block(p.alternate, n.alternate) : !p.alternate && !n.alternate);
    if ((t.isForStatement(p) && t.isForStatement(n)) || (t.isForOfStatement(p) && t.isForOfStatement(n))) {
      return Object.keys(p).filter((k) => ['init', 'test', 'update', 'left', 'right'].includes(k)).every((k) => this.field(childAt(p, k), childAt(n, k))) && this.block(p.body, n.body);
    }
    return this.fields(p, n);
  }

  private fields(p: t.Node, n: t.Node): boolean {
    return Object.keys(t.NODE_FIELDS[p.type] ?? {}).every((key) => (QUIET.has(key) && !(key === 'expression' && t.isNode(childAt(p, key)))) || this.field(childAt(p, key), childAt(n, key)));
  }

  private field(a: unknown, b: unknown): boolean {
    if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && this.list(a as t.Node[], b as t.Node[]);
    if (t.isNode(a) || t.isNode(b)) return t.isNode(a) && t.isNode(b) && this.same(a, b);
    if (typeof a === 'object' && a !== null) return JSON.stringify(a) === JSON.stringify(b);
    return (a ?? false) === (b ?? false);
  }

  private block(p: t.Node, n: t.Node): boolean {
    const [a, b] = [alone(p), alone(n)];
    if (t.isBlockStatement(a) || this.isRun(a)) return this.list(t.isBlockStatement(a) ? a.body : [a], t.isBlockStatement(b) ? b.body : [b]);
    return this.same(a, b);
  }

  private isRun(n: t.Node | null | undefined): boolean {
    const hole = this.hole(n);
    return hole !== null && hole.startsWith('$$');
  }

  /** Two lists; one of the pattern's may stand for as many as there are. */
  private list(ps: readonly (t.Node | null)[], ns: readonly (t.Node | null)[]): boolean {
    const at = ps.findIndex((p) => this.isRun(p));
    if (at < 0) return ps.length === ns.length && ps.every((p, i) => this.item(p, ns[i] ?? null));
    const after = ps.length - at - 1;
    if (ns.length < at + after || ps.slice(at + 1).some((p) => this.isRun(p))) return false;
    const run = ns.slice(at, ns.length - after);
    if (run.some((n) => !n)) return false;
    const { is, some } = this.holes[this.hole(ps[at])!]!;
    if (some && !run.length) return false;
    if (is === 'attributes' ? !run.every((n) => t.isJSXAttribute(n) || t.isJSXSpreadAttribute(n)) : is === 'values' || is === 'nodes' ? run.some((n) => t.isSpreadElement(n) || t.isJSXSpreadChild(n)) : false) return false;
    return ps.slice(0, at).every((p, i) => this.item(p, ns[i]!)) && this.keep(this.hole(ps[at])!, run as t.Node[]) && ps.slice(at + 1).every((p, i) => this.item(p, ns[ns.length - after + i]!));
  }

  private item(p: t.Node | null, n: t.Node | null): boolean {
    if (!p || !n) return p === n;
    // `{$x}` between tags is what is shown there: an expression in braces, or an element without them
    if (t.isJSXExpressionContainer(p) && !t.isJSXAttribute(n)) return t.isJSXExpressionContainer(n) ? this.same(p.expression, n.expression) : t.isJSXElement(n) || t.isJSXFragment(n) ? this.same(p.expression, n) : false;
    return this.same(p, n);
  }

  private sameFunction(p: t.Function, n: t.Function): boolean {
    if (Boolean(p.async) !== Boolean(n.async) || Boolean(p.generator) !== Boolean(n.generator) || t.isObjectMethod(n) || t.isClassMethod(n) || t.isClassPrivateMethod(n)) return false;
    if (n.params.length > p.params.length || !n.params.every((x, i) => this.declares(p.params[i]!, x))) return false;
    // names the file's function does not take: they get one of their own where the replacement needs them
    for (const x of p.params.slice(n.params.length)) if (!(t.isIdentifier(x) && this.hole(x) && this.keep(x.name, []))) return false;
    return this.block(bodyOf(p), bodyOf(n));
  }

  /** What is declared: a name, or a pattern that takes a value apart where the replacement only declares it too. */
  private declares(p: t.Node, n: t.Node): boolean {
    const hole = t.isIdentifier(p) ? this.hole(p) : null;
    if (!hole) return this.same(p, n);
    return this.keep(hole, [n], t.isIdentifier(n) ? n.name : undefined);
  }
}

/** A function's body as statements: `x => y` is `x => { return y }`. */
function bodyOf(f: t.Function): t.Node {
  return t.isBlockStatement(f.body) ? f.body : t.returnStatement(f.body);
}

const keyOf = (k: t.Node): string => (t.isIdentifier(k) ? k.name : t.isStringLiteral(k) || t.isNumericLiteral(k) ? String(k.value) : '?');

/** The same code, whatever its places, parentheses and types. */
function sameCode(a: t.Node, b: t.Node): boolean {
  const [x, y] = [bareOf(a), bareOf(b)];
  if (x.type !== y.type) return false;
  return Object.keys(t.NODE_FIELDS[x.type] ?? {}).every((key) => {
    if (QUIET.has(key) && key !== 'expression' && key !== 'id') return true;
    const [p, q] = [childAt(x, key), childAt(y, key)];
    if (Array.isArray(p) && Array.isArray(q)) return p.length === q.length && p.every((v: unknown, i) => (t.isNode(v) ? t.isNode(q[i]) && sameCode(v, q[i]) : v === q[i]));
    if (t.isNode(p) || t.isNode(q)) return t.isNode(p) && t.isNode(q) && sameCode(p, q);
    return typeof p === 'object' && p !== null ? JSON.stringify(p) === JSON.stringify(q) : (p ?? false) === (q ?? false);
  });
}

/**
 * Only what the code itself shows to be of the kind; anything else is not taken for it. Whatever is let in here has to be
 * among the ways `SHAPES` (obligations.ts) writes that kind, or a rule is used on code it was not proved for.
 */
function isOfType(n: t.Node, type: ValueType): boolean {
  switch (type) {
    case 'function':
      return t.isArrowFunctionExpression(n) || (t.isFunctionExpression(n) && !n.generator && !readsThis(n));
    case 'array':
      return t.isArrayExpression(n);
    case 'string':
      return t.isStringLiteral(n) || t.isTemplateLiteral(n);
    case 'number':
      return t.isNumericLiteral(n) || (t.isMemberExpression(n) && t.isIdentifier(n.property, { name: 'length' }) && !n.computed);
    case 'boolean':
      return t.isBooleanLiteral(n) || (t.isUnaryExpression(n) && n.operator === '!') || (t.isBinaryExpression(n) && /^[=!<>]=?=?$|^in(stanceof)?$/.test(n.operator));
  }
}

/** Whether a function looks at what it is called on, which a function around it would change. */
function readsThis(f: t.FunctionExpression): boolean {
  let found = false;
  walk(f.body, (n) => {
    if (t.isThisExpression(n) || t.isMetaProperty(n)) found = true;
    return !found && !(t.isFunction(n) && !t.isArrowFunctionExpression(n));
  });
  return found;
}

/**
 * Every place of a file one rule applies to, from the outside in; none lies in another. `whyNot` is told why a place that
 * looks like the pattern is left alone.
 */
export function matchesOf(sides: Sides, facts: FileFacts, whyNot: (reason: string) => void = () => {}): Match[] {
  const { rule, from } = sides;
  const out: Match[] = [];
  const taken = (n: t.Node): boolean => out.some((m) => m.start <= (n.start ?? 0) && (n.end ?? 0) <= m.end);
  const add = (nodes: readonly t.Node[], attempt: Attempt, above: readonly Above[]): void => {
    const not = objection(sides, attempt.found, facts);
    if (not !== null) return whyNot(not);
    const parent = above[above.length - 1]?.node;
    out.push({ start: nodes[0]!.start ?? 0, end: nodes[nodes.length - 1]!.end ?? 0, child: t.isJSXElement(parent) || t.isJSXFragment(parent), found: attempt.found });
  };
  walk(facts.file.program, (node, above) => {
    if (taken(node)) return false;
    if (rule.on === 'expression') {
      if (!t.isExpression(node) || (t.isIdentifier(node) && !isName(node, above[above.length - 1])) || !inComponent(above)) return undefined;
      if (rule.gives === 'node' && !isShown(above, facts)) return undefined;
      const attempt = new Attempt(rule.holes, facts);
      if (attempt.same(from.roots[0]!, node)) add([node], attempt, above);
      return undefined;
    }
    if (!t.isBlockStatement(node) || !isComponentBody(above)) return undefined;
    const { body } = node;
    for (let i = 0; i + from.roots.length <= body.length; i++) {
      const run = body.slice(i, i + from.roots.length);
      if (run.some(taken)) continue;
      const attempt = new Attempt(rule.holes, facts);
      if (!run.every((s, j) => attempt.same(from.roots[j]!, s))) continue;
      const lost = unreadable(sides, attempt.found, facts, body, i, run.length);
      if (lost === null) add(run, attempt, [...above, { node, key: 'body', index: i }]);
      else whyNot(lost);
    }
    return undefined;
  });
  return out.sort((a, b) => a.start - b.start);
}

/** The function a component or hook is: named with a capital, or `use…`, also inside `memo(…)` and `forwardRef(…)`. */
function componentName(above: readonly Above[], at: number): string | null {
  const f = above[at]!.node;
  if (!t.isFunction(f)) return null;
  if ((t.isFunctionDeclaration(f) || t.isFunctionExpression(f)) && f.id) return f.id.name;
  for (let i = at - 1; i >= 0; i--) {
    const { node } = above[i]!;
    if (t.isVariableDeclarator(node)) return t.isIdentifier(node.id) ? node.id.name : null;
    if (t.isExportDefaultDeclaration(node)) return 'Default';
    if (!t.isCallExpression(node)) return null;
  }
  return null;
}
const COMPONENT = /^(?:[A-Z]|use[A-Z0-9])/;
const inComponent = (above: readonly Above[]): boolean => above.some((_, i) => COMPONENT.test(componentName(above, i) ?? ''));
const isComponentBody = (above: readonly Above[]): boolean => above.length > 0 && COMPONENT.test(componentName(above, above.length - 1) ?? '') && above[above.length - 1]!.key === 'body';

/**
 * Whether React shows what stands there, and nobody else looks at it first: between the tags of an element of the page, or as
 * what a component returns. A component that is given it as children may count them or read their keys.
 */
function isShown(above: readonly Above[], facts: FileFacts): boolean {
  for (let i = above.length - 1; i >= 0; i--) {
    const { node, key } = above[i]!;
    if (t.isJSXExpressionContainer(node) || t.isParenthesizedExpression(node) || t.isTSAsExpression(node) || t.isTSNonNullExpression(node) || t.isJSXFragment(node)) continue;
    if ((t.isConditionalExpression(node) && key !== 'test') || (t.isLogicalExpression(node) && key === 'right')) continue;
    if (t.isJSXElement(node)) {
      const { name } = node.openingElement;
      if (key !== 'children') return false;
      if (t.isJSXIdentifier(name) && /^[a-z]/.test(name.name)) return true;
      if (facts.reactName(name) === 'Fragment') continue;
      return false;
    }
    // the component's own return, also under its `if`s, and not one of a function inside it
    if (t.isReturnStatement(node)) {
      const f = above.slice(0, i).findLastIndex((a) => t.isFunction(a.node));
      return f >= 0 && /^[A-Z]/.test(componentName(above, f) ?? '');
    }
    return t.isArrowFunctionExpression(node) && key === 'body' && /^[A-Z]/.test(componentName(above, i) ?? '');
  }
  return false;
}

/** Why some hole's code may not stand where the replacement puts it; null when all may. */
function objection({ rule, from, to }: Sides, found: ReadonlyMap<string, Found>, facts: FileFacts): string | null {
  const written = (hole: string): string[] => {
    const f = found.get(hole);
    if (!f) return [];
    return rule.holes[hole]!.is === 'statements' ? f.nodes.flatMap(statementNames).map((n) => n.name) : f.nodes.flatMap((n) => declaredIn(n)).map((n) => n.name);
  };
  // a name of the replacement's own, or React's, that means something else here
  for (const name of to.outside.keys()) if (!REACT_NAMES.has(name) && !facts.isGlobal(name)) return `${name} is something of the file's own here.`;
  for (const [hole, about] of Object.entries(rule.holes)) {
    const f = found.get(hole);
    if (!f) return `nothing says what ${hole} is.`;
    const [there, here] = [from, to].map((p) => p.spots.filter((s) => s.hole === hole)) as [Spot[], Spot[]];
    if (about.is === 'name') {
      // taken apart where it is declared, so there is no one name to read it by
      if (f.nodes.length && f.name === undefined && here.some((s) => s.form !== 'declared')) return `${hole} is taken apart where it is declared, and "to" reads it by one name.`;
      if (f.name !== undefined && facts.changes.has(f.name) && !from.roots.some((r) => assigns(r, hole))) return `${hole} is assigned to somewhere else.`;
      continue;
    }
    const reads = freeNames(f.nodes);
    for (const s of [...there, ...here]) {
      const near = [...s.around].filter((h) => h !== hole && !(about.uses ?? []).includes(h));
      const met = near.find((h) => written(h).some((n) => reads.has(n)));
      if (met) return `${hole} reads ${met}, which its "uses" does not list.`;
    }
    if (about.is === 'statements' && !statementsStay(f.nodes)) return `${hole} would have to hold a return, break or continue.`;
    if (!settled(f.nodes)) return `${hole} would have to hold an await, a yield or a this.`;
    if (about.lists) for (const other of about.lists) if (!listsAll(f.nodes, found.get(other)?.nodes ?? [], facts)) return `${hole} does not name everything that ${other} reads.`;
    // worked out while the component renders: React may do that as often as it likes, so it may not do anything
    const rendering = [...there, ...here].every((s) => s.rendering);
    if (rendering ? f.nodes.every((n) => !acts(n)) : f.nodes.every((n) => isPlain(n, facts))) continue;
    if (rendering) return `${hole} sets something while the component renders.`;
    if (there.length !== 1 || here.length !== 1) return `${hole} may do something, so it has to stand once in "from" and once in "to".`;
    if (there[0]!.when !== here[0]!.when) return `${hole} may do something, and "to" does it at another moment or under another condition.`;
    if (!sameOrder(from, to, rule.holes)) return `${hole} may do something, and "to" does it in another order.`;
  }
  return null;
}

const assigns = (root: t.Node, hole: string): boolean => {
  let yes = false;
  walk(root, (n) => void (yes ||= t.isAssignmentExpression(n) && t.isIdentifier(n.left, { name: hole })));
  return yes;
};

/** Holes that are worked out later come one after the other the same way on both sides. */
function sameOrder(from: Pattern, to: Pattern, holes: Readonly<Record<string, Hole>>): boolean {
  const order = (p: Pattern): string => p.spots.filter((s) => !s.rendering && holes[s.hole]!.is !== 'name').map((s) => `${s.hole}@${s.when}`).join('|');
  return order(from) === order(to);
}

/** Nothing in it leaves the function it stands in, or names that function's own `this`. */
function settled(nodes: readonly t.Node[]): boolean {
  let fine = true;
  for (const root of nodes) {
    walk(root, (n) => {
      if (t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isThisExpression(n) || t.isSuper(n) || t.isMetaProperty(n)) fine = false;
      return !t.isFunction(n) || t.isArrowFunctionExpression(n);
    });
  }
  return fine;
}
function statementsStay(nodes: readonly t.Node[]): boolean {
  let fine = true;
  for (const root of nodes) {
    walk(root, (n) => {
      if (t.isReturnStatement(n) || t.isBreakStatement(n) || t.isContinueStatement(n)) fine = false;
      return !t.isFunction(n);
    });
  }
  return fine;
}

/** It sets something as it is worked out, rather than in a function that runs later. */
function acts(root: t.Node): boolean {
  let yes = false;
  walk(root, (n, above) => {
    if (t.isAssignmentExpression(n) || t.isUpdateExpression(n) || (t.isUnaryExpression(n) && n.operator === 'delete')) yes = true;
    return !(t.isFunction(n) && runsLater(above[above.length - 1] ?? { node: root, key: '', index: 0 }) !== null);
  });
  return yes;
}

/** Gives the same whenever and however often it is worked out in one render, and does nothing. */
function isPlain(root: t.Node, facts: FileFacts): boolean {
  const n = bareOf(root);
  if (t.isFunction(n)) return true;
  if (t.isIdentifier(n)) return !facts.changes.has(n.name);
  if (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) return !(t.isIdentifier(n.property, { name: 'current' }) && !n.computed) && childrenOf(n).every((c) => (c.key === 'property' && !n.computed) || isPlain(c.node, facts));
  if (t.isObjectProperty(n)) return isPlain(n.value, facts) && (!n.computed || isPlain(n.key, facts));
  if (t.isUnaryExpression(n) && n.operator === 'delete') return false;
  if (t.isLiteral(n) || t.isUnaryExpression(n) || t.isBinaryExpression(n) || t.isLogicalExpression(n) || t.isConditionalExpression(n) || t.isArrayExpression(n) || t.isObjectExpression(n) || t.isSpreadElement(n) || t.isTemplateElement(n)) return childrenOf(n).every((c) => isPlain(c.node, facts));
  return false;
}

/** Whether a dependency list names every value of the component a piece of code reads. */
function listsAll(list: readonly t.Node[], code: readonly t.Node[], facts: FileFacts): boolean {
  const named = new Set(list.flatMap((n) => { const b = bareOf(n); return t.isIdentifier(b) ? [b.name] : []; }));
  const imported = new Set(facts.file.program.body.flatMap(statementNames).map((n) => n.name));
  return [...freeNames(code).keys()].every((n) => named.has(n) || imported.has(n) || facts.isGlobal(n));
}

/** What the code around a run of statements could no longer read as the proof of the rule supposed; null when it can. */
function unreadable({ rule, to }: Sides, found: ReadonlyMap<string, Found>, facts: FileFacts, body: readonly t.Statement[], at: number, length: number): string | null {
  const gone = new Set(body.slice(at, at + length).flatMap(statementNames).map((n) => n.name));
  const rest = [...body.slice(0, at), ...body.slice(at + length)];
  // what the runs of statements declare stays where they still stand beside the rest
  for (const r of to.roots) {
    if (t.isExpressionStatement(r) && t.isIdentifier(r.expression) && rule.holes[r.expression.name]?.is === 'statements') for (const n of found.get(r.expression.name)?.nodes ?? []) for (const d of statementNames(n)) gone.delete(d.name);
  }
  const byName = new Map(Object.entries(rule.holes).flatMap(([hole, about]) => { const f = found.get(hole); return about.is === 'name' && f?.name !== undefined ? [[f.name, about] as const] : []; }));
  let not: string | null = null;
  for (const statement of rest) {
    walk(statement, (n, above) => {
      if (not !== null || !(t.isIdentifier(n) || t.isJSXIdentifier(n)) || !gone.has(n.name) || !isName(n, above[above.length - 1])) return;
      if (above.some((a) => declaredBy(a.node).some((d) => d.name === n.name))) return;
      const about = byName.get(n.name);
      const parent = above[above.length - 1]?.node;
      if (!about?.holds || t.isJSXIdentifier(n)) not = `the code beside it reads ${n.name}, and the rule does not say what that "holds".`;
      else if (about.holds === 'node') {
        const component: Above[] = [{ node: t.functionDeclaration(t.identifier('Component'), [], t.blockStatement([])), key: 'body', index: 0 }, { node: t.blockStatement([statement]), key: 'body', index: 0 }];
        if (!isShown([...component, ...above], facts)) not = `the code beside it does more with ${n.name} than show it.`;
        // a new object on every render would run an effect again that depends on it, and is equal to no other
      } else if ((t.isArrayExpression(parent) && t.isCallExpression(above[above.length - 2]?.node)) || (t.isBinaryExpression(parent) && /^[=!]==?$/.test(parent.operator))) not = `the code beside it compares ${n.name}.`;
    });
  }
  return not;
}
