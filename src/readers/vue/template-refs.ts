import type { DirectiveNode, ElementNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { unwrap } from '../../form/scope.js';
import type { Cell } from '../../form/live/meaning.js';
import { NODE, type Markup } from './markup.js';
import { isFunc, isMember, memberKey, type Func } from '../../form/live/tree.js';

/** What a function given as `:ref` does when all it does is keep the element: the variable it keeps it in. */
export function keptIn(fn: Func | t.FunctionDeclaration): { name: string; write: t.AssignmentExpression } | null {
  const [param] = fn.params;
  if (fn.params.length !== 1 || !t.isIdentifier(param) || fn.async || fn.generator) return null;
  const only = t.isBlockStatement(fn.body) ? (fn.body.body.length === 1 ? fn.body.body[0] : null) : fn.body;
  const write = unwrap(t.isExpressionStatement(only) ? only.expression : t.isExpression(only) ? only : t.nullLiteral());
  if (!t.isAssignmentExpression(write, { operator: '=' })) return null;
  const left = unwrap(write.left);
  const target = isMember(left) && memberKey(left) === 'value' ? left.object : left;
  return t.isIdentifier(target) && isElementOf(write.right, param.name) ? { name: target.name, write } : null;
}

/** `el`, or the element of a component: `el && '$el' in el ? el.$el : el`, `el?.$el ?? el`. */
function isElementOf(node: t.Expression, el: string): boolean {
  const n = unwrap(node);
  const is = (x: t.Node): boolean => t.isIdentifier(unwrap(x), { name: el });
  const root = (x: t.Node): boolean => {
    const m = unwrap(x);
    return isMember(m) && memberKey(m) === '$el' && is(m.object);
  };
  if (is(n)) return true;
  if (t.isLogicalExpression(n, { operator: '??' }) || t.isLogicalExpression(n, { operator: '||' })) return root(n.left) && is(n.right);
  if (!t.isConditionalExpression(n) || !root(n.consequent) || !is(n.alternate)) return false;
  const test = unwrap(n.test);
  const asks = t.isLogicalExpression(test, { operator: '&&' }) && is(test.left) ? unwrap(test.right) : test;
  return t.isBinaryExpression(asks, { operator: 'in' }) && t.isStringLiteral(asks.left, { value: '$el' }) && is(asks.right);
}

/** Which refs the template fills with elements, by name (`ref="panel"`) or through a function (`:ref="keepPanel"`). */
export class TemplateRefs {
  /** functions of the script that only keep an element, and where */
  private readonly keepers = new Map<string, { ref: string; given: number }>();
  private readonly writes = new WeakSet<t.Node>();
  private readonly filled = new Set<string>();
  /** refs that one element can leave for another in a single step */
  private readonly passed = new Set<string>();
  /** the names variables have for template refs asked for by another name (`useTemplateRef('panel')`) */
  private readonly variables = new Map<string, string>();

  constructor(
    private readonly markup: Markup | null,
    statements: t.Statement[],
    /** what a ref on this tag gets when it is not the element itself */
    private readonly holder: (tag: ElementNode) => Cell['holds'] | null = () => null,
  ) {
    if (!markup) return;
    const functions = new Map<string, Func | t.FunctionDeclaration>();
    for (const s of statements) {
      if (t.isFunctionDeclaration(s) && s.id) functions.set(s.id.name, s);
      if (t.isVariableDeclaration(s)) for (const d of s.declarations) if (t.isIdentifier(d.id) && d.init && isFunc(unwrap(d.init))) functions.set(d.id.name, unwrap(d.init) as Func);
    }
    for (const [name, places] of markup.refs) if (places.length > 1 || places.some((p) => markup.remade.has(p.node))) this.passed.add(name);
    for (const { value, element } of refBindings(markup)) {
      const node = unwrap(value);
      const fn = t.isIdentifier(node) ? functions.get(node.name) : isFunc(node) ? node : undefined;
      const kept = fn && keptIn(fn);
      if (!kept) continue;
      this.writes.add(kept.write);
      if (this.filled.has(kept.name) || markup.remade.has(element)) this.passed.add(kept.name);
      this.filled.add(kept.name);
      if (t.isIdentifier(node)) this.keepers.set(node.name, { ref: kept.name, given: (this.keepers.get(node.name)?.given ?? 0) + 1 });
    }
  }

  /** Whether the template fills this ref: with one element, or with one for each row of a list. */
  kind(name: string): 'one' | 'list' | null {
    const elements = this.markup?.refs.get(name);
    if (elements?.length) return elements.some((e) => e.inList) ? 'list' : 'one';
    return this.filled.has(name) ? 'one' : null;
  }

  /** Whether one element can take the place of another in this ref while the page is drawn once. */
  passes(name: string): boolean {
    return this.passed.has(name);
  }

  /** Whether an assignment only keeps the element Vue hands to a `:ref` function. */
  isCallbackWrite(node: t.Node): boolean {
    return this.writes.has(node);
  }

  /** The ref a function fills, when it is used for nothing but that. */
  fills(name: string, uses: number): string | null {
    const keeper = this.keepers.get(name);
    return keeper && keeper.given === uses ? keeper.ref : null;
  }

  /** What stands in the ref when it is on a component: Vue gives the component and not its element. */
  holds(name: string): Cell['holds'] | null {
    for (const { node } of this.markup?.refs.get(name) ?? []) {
      const holds = this.holder(node);
      if (holds) return holds;
    }
    return null;
  }

  name(key: string, variable: string): void {
    this.variables.set(key, variable);
  }

  /** The variable a template ref is kept in: one of the same name, or the one `useTemplateRef` gives. */
  variable(key: string): string {
    return this.variables.get(key) ?? key;
  }
}

/** The value of every `:ref="…"` in a template, with the element it stands on. */
export function* refBindings(markup: Markup): Generator<{ value: t.Expression; element: ElementNode }> {
  const nodes = [...markup.nodes];
  while (nodes.length) {
    const n = nodes.pop()!;
    if (n.type !== (NODE.element as number)) continue;
    const element = n as ElementNode;
    nodes.push(...element.children);
    for (const p of element.props) {
      const d = p as DirectiveNode;
      if (p.type !== (NODE.directive as number) || d.name !== 'bind' || !d.arg || !('content' in d.arg) || d.arg.content !== 'ref') continue;
      const written = markup.written(d);
      if (written?.is === 'expression') yield { value: written.node, element };
    }
  }
}
