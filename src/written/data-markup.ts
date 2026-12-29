import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { generate, parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { cleanJsxText } from '../targets/react-native/emit.js';
import { changed, type Change } from './changes.js';

/**
 * Data of a component that holds markup, as data that names it: only React has elements that are values, and a template
 * draws what it names.
 *
 *     const tabs = [{ id: 'a', content: <p>a</p> }, { id: 'b', content: <Info n={count} /> }];
 *     … {tabs.find((x) => x.id === tab)?.content}
 *
 *     const tabsContent1 = <p>a</p>; const tabsContent2 = <Info n={count} />;
 *     const tabs = [{ id: 'a', content: 'tabs-content-1' }, { id: 'b', content: 'tabs-content-2' }];
 *     const shownContent = tabs.find((x) => x.id === tab)?.content;
 *     … {shownContent === 'tabs-content-1' ? tabsContent1 : shownContent === 'tabs-content-2' ? tabsContent2 : null}
 *
 * A function that makes markup (`cell: (row) => <b>{row.name}</b>`) gives the name back and is called where it is drawn.
 * Every read of the data is followed to where it ends. One that ends anywhere else than in the markup or in a test leaves
 * the data as it is written.
 */
export function dataMarkupOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    const next = node.css || node.data || !/<[\w>]/.test(node.code) || /\.[cm]?ts$/.test(node.file) ? node.code : named(node.code, node.file);
    if (next === node.code) return node;
    any = true;
    rewritten.set(node.file, next);
    return { ...node, code: next };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

/** Markup some data holds: the text that stands for it, and the name it is drawn by. */
interface Leaf {
  id: string;
  name: string;
  /** made by a function, which is called where it is drawn */
  isMade: boolean;
}

/** What a value of the data can be, all its alternatives in one. */
interface Shape {
  items: Shape[];
  props: Map<string, Shape>[];
  leaves: Leaf[];
  /** the leaves a call of the value gives */
  made: Leaf[];
  /** may be something else that shows (a text, a number) */
  isOther: boolean;
  /** may be nothing: `undefined`, `null`, `false` */
  isNone: boolean;
}

const shapeOf = (part: Partial<Shape> = {}): Shape => ({ items: [], props: [], leaves: [], made: [], isOther: false, isNone: false, ...part });
const both = (shapes: readonly Shape[]): Shape => ({
  items: shapes.flatMap((s) => s.items),
  props: shapes.flatMap((s) => s.props),
  leaves: [...new Set(shapes.flatMap((s) => s.leaves))],
  made: [...new Set(shapes.flatMap((s) => s.made))],
  isOther: shapes.some((s) => s.isOther),
  isNone: shapes.some((s) => s.isNone),
});
const holds = (s: Shape): boolean => s.leaves.length > 0 || s.made.length > 0 || s.items.some(holds) || s.props.some((p) => [...p.values()].some(holds));
const isData = (s: Shape): boolean => s.items.length > 0 || s.props.length > 0;

/** Everything a shape says, to tell two apart. */
const says = (s: Shape): string => [...new Set([...s.leaves, ...s.made].map((leaf) => leaf.id)), s.isOther, s.isNone, ...s.items.map(says), ...s.props.flatMap((p) => [...p].map(([key, value]) => `${key}:${says(value)}`))].sort().filter((one, i, all) => one !== all[i - 1]).join('|');

/** The value under a key, or any of them for a key that is only known when the code runs. */
function under(shape: Shape, key: string | null): Shape {
  const found: Shape[] = [];
  if (shape.items.length) found.push(...(key === null || /^\d+$/.test(key) ? shape.items : [shapeOf({ isOther: true })]));
  for (const props of shape.props) found.push(...(key === null ? props.values() : [props.get(key) ?? shapeOf({ isNone: true })]));
  if (shape.isOther) found.push(shapeOf({ isOther: true, isNone: true }));
  const out = both(found);
  // `?.` and an index that is out of range give nothing
  return { ...out, isNone: out.isNone || key === null || shape.isNone || shape.items.length > 0 };
}

/** Thrown where the data is used in a way that only an element that is a value allows. */
class Kept extends Error {}
const keep = (): never => {
  throw new Kept();
};

const isAround = (node: t.Node | null | undefined): node is t.TSNonNullExpression | t.TSAsExpression | t.TSSatisfiesExpression | t.ParenthesizedExpression =>
  t.isTSNonNullExpression(node) || t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node);
const isMarkup = (node: t.Node | null | undefined): node is t.JSXElement | t.JSXFragment => t.isJSXElement(node) || t.isJSXFragment(node);
const isMember = (node: t.Node | null | undefined): node is t.MemberExpression | t.OptionalMemberExpression => t.isMemberExpression(node) || t.isOptionalMemberExpression(node);
const isCall = (node: t.Node | null | undefined): node is t.CallExpression | t.OptionalCallExpression => t.isCallExpression(node) || t.isOptionalCallExpression(node);
const isFunction = (node: t.Node | null | undefined): node is t.ArrowFunctionExpression | t.FunctionExpression => t.isArrowFunctionExpression(node) || t.isFunctionExpression(node);

function bare(node: t.Node): t.Node {
  let at = node;
  while (isAround(at)) at = at.expression;
  return at;
}

function hasMarkup(node: t.Node): boolean {
  let found = isMarkup(node);
  if (!found) t.traverseFast(node, (n) => void (found ||= isMarkup(n)));
  return found;
}

/** The name of the method a call calls on something: `rows.map(…)`. */
function methodOf(node: t.Node | null | undefined): string | null {
  if (!isCall(node) || !isMember(node.callee) || node.callee.computed || !t.isIdentifier(node.callee.property)) return null;
  return node.callee.property.name;
}

function isHook(node: t.Node | null | undefined, name: string): node is t.CallExpression {
  if (!t.isCallExpression(node)) return false;
  return t.isIdentifier(node.callee, { name }) || (t.isMemberExpression(node.callee) && !node.callee.computed && t.isIdentifier(node.callee.object, { name: 'React' }) && t.isIdentifier(node.callee.property, { name }));
}

/** The value a function without statements of its own gives. */
function valueOf(fn: t.Node | null | undefined): t.Expression | null {
  if (!isFunction(fn) || fn.async || fn.generator) return null;
  if (!t.isBlockStatement(fn.body)) return fn.body;
  const only = fn.body.body.length === 1 ? fn.body.body[0] : null;
  return t.isReturnStatement(only) ? (only.argument ?? null) : null;
}

/** An expression on one line. Text in markup that spans lines is written as React reads it. */
function onOneLine(node: t.Node): string {
  const copy = t.cloneNode(node, true);
  t.traverseFast(copy, (n) => {
    if (!isMarkup(n)) return;
    n.children = n.children.filter((child) => {
      if (!t.isJSXText(child) || !child.value.includes('\n')) return true;
      child.value = cleanJsxText(child.value);
      if (child.extra) child.extra = { rawValue: child.value, raw: child.value };
      return child.value !== '';
    });
  });
  const text = generate(copy, { compact: false, comments: false, jsescOption: { minimal: true } }).code;
  // a template string that spans lines means them
  let hasLines = false;
  t.traverseFast(node, (n) => void (hasLines ||= t.isTemplateElement(n) && n.value.raw.includes('\n')));
  return hasLines ? text : text.replace(/\s*\n\s*/g, ' ');
}

function named(source: string, file: string): string {
  let code = source;
  const left = new Set<string>();
  // one constant after the other: what is written for the first moves the second
  for (;;) {
    const changes = next(code, file, left);
    if (!changes) return code;
    code = changed(code, changes);
  }
}

/** The changes for the first constant of a file that can be written so; `left`: those that cannot. */
function next(code: string, file: string, left: Set<string>): Change[] | null {
  let changes: Change[] | null = null;
  const times = new Map<string, number>();
  traverse(parseSource(code, file), {
    VariableDeclarator(path) {
      if (changes) return path.stop();
      const { id, init } = path.node;
      if (!init || !t.isIdentifier(id) || !path.parentPath.isVariableDeclaration({ kind: 'const' }) || !hasMarkup(init)) return;
      const nth = (times.get(id.name) ?? 0) + 1;
      times.set(id.name, nth);
      const key = `${id.name} ${nth}`;
      if (left.has(key)) return;
      left.add(key);
      try {
        changes = new Data(code, path, id).changes();
      } catch (error) {
        if (!(error instanceof Kept)) throw error;
      }
    },
  });
  return changes;
}

/** Methods that call what they are given with each member, and what they give back. */
const EACH: Readonly<Record<string, 'made' | 'same' | 'one' | 'none'>> = {
  map: 'made', flatMap: 'made', filter: 'same', find: 'one', findLast: 'one', some: 'none', every: 'none', findIndex: 'none', findLastIndex: 'none', forEach: 'none',
};
const SAME = new Set(['slice', 'reverse', 'toReversed', 'values']);

class Data {
  private readonly out: Change[] = [];
  private readonly lifted: string[] = [];
  private readonly taken: Set<string>;
  private readonly statement: NodePath<t.VariableDeclaration>;
  /** what is drawn at an expression, once for all reads in it */
  private readonly drawn = new Map<t.Node, { path: NodePath; shape: Shape; last: t.Node }>();
  private readonly seen = new Map<Binding, Shape>();
  /** something in the data may be markup that is not seen here */
  private hasUnknown = false;

  constructor(private readonly code: string, private readonly path: NodePath<t.VariableDeclarator>, private readonly id: t.Identifier) {
    this.taken = new Set(code.match(/[\w$]+/g));
    this.statement = path.parentPath as NodePath<t.VariableDeclaration>;
  }

  changes(): Change[] {
    const { path, id, statement } = this;
    const home = statement.parentPath;
    const fn = path.getFunctionParent();
    // a constant of the module, or one of the outermost function's own body
    if (statement.node.declarations.length !== 1 || !(home.isProgram() || (home.isBlockStatement() && home.parent === fn?.node && !fn.getFunctionParent()))) keep();
    const binding = path.scope.getBinding(id.name);
    if (!binding || binding.constantViolations.length || !binding.referencePaths.length) return keep();
    if (binding.referencePaths.some((ref) => ref.findParent((p) => p.isExportDeclaration()) && !ref.getFunctionParent())) keep();
    const init = path.get('init') as NodePath<t.Expression>;
    let data: NodePath = init;
    if (isHook(init.node, 'useMemo')) {
      const [made, on] = init.get('arguments');
      const value = valueOf(made?.node);
      if (!value || (made!.node as t.Function).params.length || !on?.isArrayExpression()) return keep();
      this.checkDependencies(made!, on);
      const body = made!.get('body') as NodePath;
      data = body.isBlockStatement() ? (body.get('body.0.argument') as NodePath) : body;
    }
    const inner = bare(data.node);
    if (!t.isArrayExpression(inner) && !t.isObjectExpression(inner)) keep();
    // a list of elements is one already, unless a member of it is picked
    const isList = t.isArrayExpression(inner) && inner.elements.some((one) => one && isMarkup(bare(one)));
    if (isList && !binding.referencePaths.some((ref) => isPicked(ref))) keep();
    const shape = this.data(data, '', isList);
    if (!holds(shape)) keep();
    // `const ICONS = { play: <svg/>, stop: <svg/> }` of the module has a form already: one branch for each
    if (home.isProgram() && [...shape.items, ...shape.props.flatMap((props) => [...props.values()])].every((one) => !isData(one) && !one.made.length)) keep();
    this.follow(binding, shape);
    this.typed();
    for (const { path: at, shape: what, last } of this.drawn.values()) this.draw(at, what, last);
    const start = statement.node.start ?? 0;
    this.out.push({ start, end: start, text: this.lifted.map((one) => `${one} `).join('') });
    // two changes at one place would write over each other
    const sorted = [...this.out].sort((a, b) => a.start - b.start || a.end - b.end);
    if (sorted.some((one, i) => i > 0 && one.start < sorted[i - 1]!.end)) keep();
    return sorted;
  }

  // ---- the data ----

  /** Reads a part of the data, and has names written for the markup in it. */
  private data(path: NodePath, key: string, isList = false): Shape {
    let at = path;
    while (isAround(at.node)) at = at.get('expression') as NodePath;
    const { node } = at;
    if (!hasMarkup(node)) this.hasUnknown ||= mayBeMarkup(node);
    if (!hasMarkup(node)) return nothing(node) ? shapeOf({ isNone: true }) : shapeOf({ isOther: true, isNone: !t.isLiteral(node) && !isFunction(node) && !t.isTemplateLiteral(node) });
    if (at.isArrayExpression() && (isList || !at.node.elements.some((one) => one && !t.isSpreadElement(one) && isEnd(one)))) {
      return shapeOf({ items: at.get('elements').flatMap((one) => (one.isSpreadElement() ? this.spread(one.get('argument')) : one.node ? [this.data(one as NodePath, key)] : keep())) });
    }
    if (at.isObjectExpression()) {
      const props = new Map<string, Shape>();
      for (const prop of at.get('properties')) {
        if (prop.isSpreadElement()) {
          if (hasMarkup(prop.node)) keep();
          // what it brings may stand in place of any before it
          for (const [name, shape] of props) props.set(name, both([shape, shapeOf({ isOther: true })]));
          continue;
        }
        if (!prop.isObjectProperty()) {
          if (hasMarkup(prop.node)) keep();
          continue;
        }
        const name = !prop.node.computed && t.isIdentifier(prop.node.key) ? prop.node.key.name : t.isStringLiteral(prop.node.key) || t.isNumericLiteral(prop.node.key) ? String(prop.node.key.value) : keep();
        props.set(name, this.data(prop.get('value') as NodePath, name));
      }
      return shapeOf({ props: [props] });
    }
    if (at.isConditionalExpression() && [at.node.consequent, at.node.alternate].some((one) => isDataLiteral(one))) {
      if (hasMarkup(at.node.test)) keep();
      return both([this.data(at.get('consequent'), key), this.data(at.get('alternate'), key)]);
    }
    return isFunction(node) ? this.maker(at as NodePath<t.ArrowFunctionExpression | t.FunctionExpression>, key) : this.element(at, key);
  }

  private spread(path: NodePath): Shape[] {
    if (!hasMarkup(path.node)) return [shapeOf({ isOther: true })];
    const shape = this.data(path, '');
    if (shape.leaves.length || shape.made.length || shape.props.length) keep();
    return shape.items;
  }

  private leaf(key: string, isMade: boolean): Leaf {
    // (a name in capitals would be a component's)
    const own = this.id.name.toUpperCase() === this.id.name ? this.id.name.toLowerCase().replace(/_+(\w)/g, (_all, c: string) => c.toUpperCase()) : this.id.name.charAt(0).toLowerCase() + this.id.name.slice(1);
    const base = `${own}${key.replace(/[^\w$]+/g, ' ').trim().replace(/(?:^| )(.)/g, (_all, first: string) => first.toUpperCase())}`;
    let n = 1;
    while (this.taken.has(`${base}${n}`) || this.code.includes(`'${kebab(base)}-${n}'`)) n++;
    this.taken.add(`${base}${n}`);
    return { id: `${kebab(base)}-${n}`, name: `${base}${n}`, isMade };
  }

  private element(path: NodePath, key: string): Shape {
    const leaf = this.leaf(key, false);
    const shape = shapeOf({ leaves: [leaf] });
    this.ends(path, leaf, shape);
    this.lifted.push(`const ${leaf.name} = ${onOneLine(path.node)};`);
    return shape;
  }

  private maker(path: NodePath<t.ArrowFunctionExpression | t.FunctionExpression>, key: string): Shape {
    const { node } = path;
    if (node.async || node.generator || (t.isFunctionExpression(node) && usesThis(path))) keep();
    if (node.params.some((param) => hasMarkup(param))) keep();
    const leaf = this.leaf(key, true);
    const shape = shapeOf({ made: [leaf] });
    if (!t.isBlockStatement(node.body)) this.ends(path.get('body') as NodePath, leaf, shape);
    else {
      const returned: NodePath<t.ReturnStatement>[] = [];
      path.get('body').traverse({
        Function: (inner) => inner.skip(),
        ReturnStatement: (one) => void returned.push(one),
      });
      for (const one of returned) if (one.node.argument) this.ends(one.get('argument') as NodePath, leaf, shape);
      // markup in the statements (`const icon = <i />`) would stay behind
      const inReturns = new Set(returned.map((one) => one.node));
      path.get('body').traverse({
        ReturnStatement: (one) => (inReturns.has(one.node) ? one.skip() : undefined),
        JSXElement: () => keep(),
        JSXFragment: () => keep(),
      });
    }
    const type = node.returnType;
    if (type) this.retyped(type);
    this.lifted.push(`const ${leaf.name} = ${onOneLine(node)};`);
    return shape;
  }

  /** Writes the name of some markup at each end of an expression where the markup stands; the tests around it stay. */
  private ends(path: NodePath, leaf: Leaf, shape: Shape): void {
    let at = path;
    while (isAround(at.node)) at = at.get('expression') as NodePath;
    const { node } = at;
    if (at.isConditionalExpression()) {
      if (hasMarkup(at.node.test)) keep();
      this.ends(at.get('consequent'), leaf, shape);
      this.ends(at.get('alternate'), leaf, shape);
    } else if (at.isLogicalExpression()) {
      if (hasMarkup(at.node.left)) keep();
      shape.isNone = true;
      if (at.node.operator !== '&&') shape.isOther = true;
      this.ends(at.get('right'), leaf, shape);
    } else if (isMarkup(node) || (methodOf(node) === 'map' && hasMarkup(node)) || (t.isArrayExpression(node) && hasMarkup(node))) {
      this.out.push({ start: node.start ?? 0, end: node.end ?? 0, text: `'${leaf.id}'` });
    } else if (hasMarkup(node)) keep();
    else if (nothing(node)) shape.isNone = true;
    else {
      shape.isOther = true;
      this.hasUnknown ||= mayBeMarkup(node);
    }
  }

  /** Markup that is made once and kept has to be made again when something it reads changes. */
  private checkDependencies(fn: NodePath, on: NodePath<t.ArrayExpression>): void {
    const given = on.node.elements.map((one) => (one ? onOneLine(one) : ''));
    fn.traverse({
      Identifier: (ref) => {
        if (!ref.isReferencedIdentifier()) return;
        const binding = ref.scope.getBinding(ref.node.name);
        // a name of the module or of the function itself is the same for good
        if (!binding || binding.scope.block === fn.node || binding.path.findParent((p) => p === fn) || t.isProgram(binding.scope.block)) return;
        if (isSetter(binding)) return;
        let whole: NodePath = ref;
        for (;;) {
          if (given.includes(onOneLine(whole.node))) return;
          if (!isMember(whole.parent) || whole.parent.object !== whole.node || whole.parent.computed) break;
          whole = whole.parentPath!;
        }
        keep();
      },
      JSXIdentifier: (ref) => {
        if (ref.isReferencedIdentifier() && /^[A-Z]/.test(ref.node.name) && !t.isProgram(ref.scope.getBinding(ref.node.name)?.scope.block ?? null)) keep();
      },
    });
  }

  /** The type the constant is given: where it says "an element", it says "a text" now. */
  private typed(): void {
    const note = this.id.typeAnnotation;
    if (t.isTSTypeAnnotation(note)) this.retyped(note);
    const { init } = this.path.node;
    if (init) for (let at: t.Node = init; isAround(at); at = at.expression) if (t.isTSAsExpression(at) || t.isTSSatisfiesExpression(at)) this.retyped(at.typeAnnotation);
  }

  private retyped(type: t.Node, inside: ReadonlySet<string> = new Set()): void {
    t.traverseFast(type, (n) => {
      if (!t.isTSTypeReference(n)) return;
      const name = n.typeName;
      const last = t.isIdentifier(name) ? name.name : t.isTSQualifiedName(name) ? name.right.name : '';
      if (last === 'ReactElement' || (last === 'Element' && t.isTSQualifiedName(name))) {
        if (!this.out.some((one) => one.start === n.start)) this.out.push({ start: n.start ?? 0, end: n.end ?? 0, text: 'string' });
        return;
      }
      if (last === 'ReactNode') {
        // (what is left is text)
        if (!this.hasUnknown && !this.out.some((one) => one.start === n.start)) this.out.push({ start: n.start ?? 0, end: n.end ?? 0, text: '(string | number | boolean | null | undefined)' });
        return;
      }
      if (!t.isIdentifier(name) || inside.has(last)) return;
      // a type of this file that nothing else is written with
      const program = this.path.scope.getProgramParent().path as NodePath<t.Program>;
      for (const one of program.node.body) {
        const said = t.isExportNamedDeclaration(one) ? one.declaration : one;
        if (!(t.isTSTypeAliasDeclaration(said) || t.isTSInterfaceDeclaration(said)) || said.id.name !== last || !saysElement(said)) continue;
        if (said !== one || (this.code.match(new RegExp(`\\b${last}\\b`, 'g')) ?? []).length !== 2) {
          if (saysElement(said, false)) keep();
          continue;
        }
        this.retyped(said, new Set([...inside, last]));
      }
    });
  }

  // ---- the reads ----

  private follow(binding: Binding, shape: Shape): void {
    if (!holds(shape)) return;
    const before = this.seen.get(binding);
    const now = before ? both([before, shape]) : shape;
    if (before && says(before) === says(now)) return;
    this.seen.set(binding, now);
    if (binding.constantViolations.length) keep();
    for (const ref of binding.referencePaths) {
      if (ref.isExportSpecifier() || ref.parentPath?.isExportSpecifier()) keep();
      this.flow(ref, now);
    }
  }

  private follows(scope: NodePath, pattern: t.Node | null | undefined, shape: Shape): void {
    if (!pattern || !holds(shape)) return;
    if (t.isIdentifier(pattern)) {
      const binding = scope.scope.getBinding(pattern.name);
      if (!binding) keep();
      this.follow(binding!, shape);
    } else if (t.isObjectPattern(pattern)) {
      if (!isData(shape)) keep();
      for (const prop of pattern.properties) {
        if (!t.isObjectProperty(prop) || prop.computed) return keep();
        this.follows(scope, prop.value, under(shape, t.isIdentifier(prop.key) ? prop.key.name : t.isStringLiteral(prop.key) ? prop.key.value : keep()));
      }
    } else if (t.isArrayPattern(pattern)) pattern.elements.forEach((one, i) => this.follows(scope, one, under(shape, String(i))));
    else keep();
  }

  /**
   * Follows a value to where it is used. `spot`: the part to write anew when it is drawn, where that is less than the
   * whole of it (`on ? x.content : null` keeps its test).
   */
  private flow(path: NodePath, shape: Shape, spot?: NodePath): void {
    if (!holds(shape)) return;
    const { node, parentPath: up } = path;
    const parent = path.parent;
    if (!up) return keep();
    if (isAround(parent)) return this.flow(up, shape, spot);
    if (isMember(parent) && parent.object === node) {
      if (spot) keep();
      const call = up.parentPath;
      const method = isCall(call?.node) && call.node.callee === parent ? methodOf(call.node) : null;
      if (method && shape.items.length && (method in EACH || SAME.has(method) || method === 'at')) return this.method(call as NodePath<t.CallExpression>, method, shape);
      // `tabs.push(…)`, and all else that is called on it
      if (!isData(shape) || (method && !shape.props.some((props) => props.has(method)))) keep();
      const { property } = parent;
      const key = !parent.computed && t.isIdentifier(property) ? property.name : t.isStringLiteral(property) || t.isNumericLiteral(property) ? String(property.value) : null;
      return this.flow(up, under(shape, key));
    }
    if (isCall(parent) && parent.callee === node) {
      if (spot || shape.leaves.length || !shape.made.length || parent.arguments.some((arg) => hasMarkup(arg))) keep();
      return this.flow(up, { ...shape, leaves: shape.made, made: [] });
    }
    if (isCall(parent)) return this.argument(up as NodePath<t.CallExpression>, path, shape, spot);
    if (up.isConditionalExpression()) return up.node.test === node ? undefined : this.flow(up, shape, spot ?? path);
    if (up.isLogicalExpression()) {
      const isAnd = up.node.operator === '&&';
      if (up.node.left === node && isAnd) return;
      if (up.node.right === node && isAnd) return this.flow(up, shape, spot ?? path);
      if (spot) keep();
      // `views[tab] ?? views.first`: either of the two
      if (up.node.right === node) return this.flow(up, { ...shape, isOther: shape.isOther || !this.isRead(up.node.left) });
      if (hasMarkup(up.node.right)) return isData(shape) ? keep() : this.end(up, shape, path);
      const isRead = this.isRead(up.node.right);
      return this.flow(up, { ...shape, isNone: shape.isNone && (isRead || nothing(up.node.right)), isOther: shape.isOther || !(isRead || nothing(up.node.right)) });
    }
    // in a test, a name is as true as the element it stands for
    if (up.isUnaryExpression({ operator: '!' }) || (up.isIfStatement() && up.node.test === node)) return;
    if (up.isBinaryExpression() && /^[!=]==?$/.test(up.node.operator) && nothing(up.node.left === node ? up.node.right : up.node.left)) return;
    if (up.isVariableDeclarator() && up.node.init === node) {
      const hasOwn = hasMarkup(node);
      if (hasOwn || !up.parentPath.isVariableDeclaration({ kind: 'const' })) return hasOwn ? this.end(spot ?? path, shape) : keep();
      return this.follows(up, up.node.id, shape);
    }
    if (up.isJSXExpressionContainer()) {
      const holder = up.parentPath;
      // a tag of the page has no attribute that is markup
      if (holder?.isJSXAttribute() && !(t.isJSXOpeningElement(holder.parent) && isComponent(holder.parent.name))) keep();
      return this.end(spot ?? path, shape);
    }
    if (up.isReturnStatement() || (up.isArrowFunctionExpression() && up.node.body === node)) return this.returned(path, shape, spot);
    keep();
  }

  /** Whether a value is a part of the data too. */
  private isRead(node: t.Node): boolean {
    const at = bare(node);
    if (isMember(at)) return this.isRead(at.object);
    if (isCall(at)) return this.isRead(at.callee);
    return t.isIdentifier(at) && (at.name === this.id.name || [...this.seen.keys()].some((one) => one.identifier.name === at.name));
  }

  private method(call: NodePath<t.CallExpression>, method: string, shape: Shape): void {
    const item = both(shape.items);
    if (SAME.has(method)) return this.flow(call, shape);
    if (method === 'at') return this.flow(call, { ...item, isNone: true });
    const fn = call.get('arguments.0') as NodePath;
    if (t.isIdentifier(fn.node, { name: 'Boolean' }) && method === 'filter') return this.flow(call, shape);
    if (!isFunction(fn.node) || fn.node.params.length > 2) keep();
    this.follows(fn, (fn.node as t.ArrowFunctionExpression).params[0], item);
    const gives = EACH[method];
    if (gives === 'same') this.flow(call, shape);
    else if (gives === 'one') this.flow(call, { ...item, isNone: true });
  }

  private argument(call: NodePath<t.CallExpression>, arg: NodePath, shape: Shape, spot: NodePath | undefined): void {
    const { callee } = call.node;
    if (t.isIdentifier(callee, { name: 'Boolean' })) return;
    if (spot || !t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.object, { name: 'Object' }) || !t.isIdentifier(callee.property) || call.node.arguments[0] !== arg.node || !shape.props.length) keep();
    const what = ((callee as t.MemberExpression).property as t.Identifier).name;
    const values = shape.props.flatMap((props) => [...props.values()]);
    if (what === 'keys') return;
    if (what === 'values') return this.flow(call, shapeOf({ items: values }));
    if (what === 'entries') return this.flow(call, shapeOf({ items: values.map((value) => shapeOf({ props: [new Map([['0', shapeOf({ isOther: true })], ['1', value]])] })) }));
    keep();
  }

  private returned(path: NodePath, shape: Shape, spot: NodePath | undefined): void {
    const fn = path.getFunctionParent();
    const call = fn?.parentPath;
    if (fn && call?.isCallExpression() && call.node.arguments[0] === fn.node) {
      if (isHook(call.node, 'useMemo')) return spot || hasMarkup(path.node) ? this.end(spot ?? path, shape) : this.flow(call, shape);
      const method = methodOf(call.node);
      // the function of a `find` or a `filter` gives an answer, not something to draw
      if (method && method in EACH && EACH[method] !== 'made') return;
      if (method ? !isDrawn(call) : !isWrapper(call.node)) keep();
    }
    this.end(spot ?? path, shape);
  }

  /** `last`: what is drawn when it is none of the markup, where that is more than the value itself. */
  private end(path: NodePath, shape: Shape, value: NodePath = path): void {
    if (isData(shape) || shape.made.length) keep();
    const old = this.drawn.get(path.node);
    this.drawn.set(path.node, { path, shape: old ? both([old.shape, shape]) : shape, last: value.node });
  }

  /** Writes what is drawn at a place: the markup whose name the value is. */
  private draw(path: NodePath, shape: Shape, value: t.Node): void {
    const { node } = path;
    const isPart = value !== node;
    let args = '';
    const at = bare(value);
    const callOf = (n: t.Node): t.Node => {
      const inner = bare(n);
      return t.isLogicalExpression(inner) ? callOf(inner.left) : inner;
    };
    const call = callOf(at);
    if (shape.leaves.some((leaf) => leaf.isMade)) {
      if (!isCall(call) || t.isLogicalExpression(at)) return keep();
      args = call.arguments.map(onOneLine).join(', ');
    }
    const as = (leaf: Leaf): string => (leaf.isMade ? `${leaf.name}(${args})` : leaf.name);
    const [first] = shape.leaves;
    const isSure = !shape.isNone && !shape.isOther && !isPart;
    let text: string;
    if (isSure && shape.leaves.length === 1) text = as(first!);
    else {
      const said = this.read(path, value, shape);
      const arms = shape.leaves.map((leaf, i) => (isSure && i === shape.leaves.length - 1 ? as(leaf) : `${said} === '${leaf.id}' ? ${as(leaf)} : `));
      const last = isSure ? '' : isPart ? `(${onOneLine(node)})` : shape.isOther ? said : 'null';
      text = `${arms.join('')}${last}`;
    }
    const isInside = t.isConditionalExpression(path.parent) || t.isLogicalExpression(path.parent) || isAround(path.parent);
    this.out.push({ start: node.start ?? 0, end: node.end ?? 0, text: isInside ? `(${text})` : text });
  }

  /** How the value is read in each test: a longer one has a name of its own, given right before the statement it is in. */
  private read(path: NodePath, value: t.Node, shape: Shape): string {
    const whole = onOneLine(value);
    const text = t.isLogicalExpression(bare(value)) || isAround(value) ? `(${whole})` : whole;
    let isLong = false;
    t.traverseFast(value, (n) => void (isLong ||= isFunction(n) || t.isLogicalExpression(n) || t.isConditionalExpression(n)));
    if (!isLong || (shape.leaves.length === 1 && !shape.isOther)) return text;
    const statement = path.getStatementParent();
    if (!statement || !statement.parentPath?.isBlockStatement()) return text;
    for (let at: NodePath | null = path; at && at !== statement; at = at.parentPath) {
      if (at !== path && at.isFunction()) return text;
      if (at.parentPath?.isConditionalExpression() || at.parentPath?.isLogicalExpression()) return text;
    }
    const key = (() => {
      const inner = bare(value);
      return isMember(inner) && !inner.computed && t.isIdentifier(inner.property) ? inner.property.name : this.id.name;
    })();
    const base = `shown${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    let name = base;
    for (let n = 2; this.taken.has(name); n++) name = `${base}${n}`;
    this.taken.add(name);
    const start = statement.node.start ?? 0;
    this.out.push({ start, end: start, text: `const ${name} = ${whole}; ` });
    return name;
  }
}

const kebab = (name: string): string => name.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase();
const nothing = (node: t.Node | null | undefined): boolean => t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' }) || t.isBooleanLiteral(node, { value: false });
const isDataLiteral = (node: t.Node): boolean => {
  const inner = bare(node);
  return t.isObjectExpression(inner) || (t.isArrayExpression(inner) && !inner.elements.some((one) => one && !t.isSpreadElement(one) && isEnd(one)));
};
/** Whether an expression is markup itself, or a choice of it: a member of a list of elements, not of a list of data. */
function isEnd(node: t.Node): boolean {
  const inner = bare(node);
  if (t.isConditionalExpression(inner)) return isEnd(inner.consequent) || isEnd(inner.alternate);
  return t.isLogicalExpression(inner) ? isEnd(inner.right) : isMarkup(inner);
}
const isComponent = (name: t.JSXOpeningElement['name']): boolean => t.isJSXMemberExpression(name) || (t.isJSXIdentifier(name) && /^[A-Z]/.test(name.name));
/** `memo(function …)`, `forwardRef((props, ref) => …)`: what is returned is what the component draws. */
const isWrapper = (call: t.CallExpression): boolean => ['memo', 'forwardRef'].some((name) => isHook(call, name));
/** Whether a type holds an element; `orNode`: or anything React draws. */
const saysElement = (node: t.Node, orNode = true): boolean => {
  let does = false;
  t.traverseFast(node, (n) => {
    if (!t.isTSTypeReference(n)) return;
    const name = t.isTSQualifiedName(n.typeName) ? n.typeName.right.name : t.isIdentifier(n.typeName) && n.typeName.name !== 'Element' ? n.typeName.name : '';
    does ||= name === 'Element' || name === 'ReactElement' || (orNode && name === 'ReactNode');
  });
  return does;
};
/** Whether an expression without markup of its own may still hold some: a name, a call. */
const mayBeMarkup = (node: t.Node): boolean => {
  const at = bare(node);
  if (t.isObjectExpression(at)) return at.properties.some((p) => !t.isObjectProperty(p) || mayBeMarkup(p.value));
  if (t.isArrayExpression(at)) return at.elements.some((one) => one && mayBeMarkup(one));
  if (t.isConditionalExpression(at)) return mayBeMarkup(at.consequent) || mayBeMarkup(at.alternate);
  if (t.isLogicalExpression(at)) return mayBeMarkup(at.left) || mayBeMarkup(at.right);
  return !(t.isLiteral(at) || nothing(at) || t.isBinaryExpression(at) || t.isUnaryExpression(at) || isFunction(at) || (isMember(at) && t.isIdentifier(at.property, { name: 'length' })));
};
/** Whether a list made here is drawn, or held in a name to be: one handed to a function is more than its markup. */
function isDrawn(made: NodePath): boolean {
  const up = made.parentPath;
  if (!up) return false;
  if (isAround(up.node) || up.isConditionalExpression() || up.isLogicalExpression()) return isDrawn(up);
  return up.isJSXExpressionContainer() || up.isVariableDeclarator() || up.isReturnStatement() || (up.isArrowFunctionExpression() && !up.parentPath.isCallExpression()) || up.isArrayExpression();
}
/** `steps[i]`, `steps.at(-1)`: one of a list of elements. */
function isPicked(ref: NodePath): boolean {
  let at: NodePath = ref;
  while (isAround(at.parent)) at = at.parentPath!;
  const { parent } = at;
  return isMember(parent) && parent.object === at.node && (parent.computed || t.isIdentifier(parent.property, { name: 'at' }));
}
/** What `useState`, `useReducer`, `useRef` and `useId` give that never changes. */
function isSetter(binding: Binding): boolean {
  const { node } = binding.path;
  if (!t.isVariableDeclarator(node)) return false;
  if (t.isArrayPattern(node.id)) return ['useState', 'useReducer'].some((name) => isHook(node.init, name)) && t.isIdentifier(node.id.elements[1], { name: binding.identifier.name });
  return ['useRef', 'useId'].some((name) => isHook(node.init, name));
}
function usesThis(path: NodePath): boolean {
  let does = false;
  path.traverse({ ThisExpression: () => void (does = true), Identifier: (ref) => void (does ||= ref.node.name === 'arguments') });
  return does;
}
