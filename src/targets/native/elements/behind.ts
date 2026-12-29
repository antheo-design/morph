import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeName, attributeOf, bare, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import type { Asked } from './found.js';
import { memberName } from './nodes.js';
import { pastHand } from './reach.js';

/**
 * Which elements of the file a value can be the node of: `box.current`, `el` of `const el = box.current`, `rows.current[i]`
 * of `ref={(el) => { rows.current[i] = el; }}`, the parameter of a function that is given one of them. A list or a map of
 * nodes stands for all that are put in it. What comes from anywhere else (a prop, an event, a call) leaves it open.
 */
export interface Behind {
  elements: ReadonlySet<SourceElement>;
  /** nothing else can be behind it */
  complete: boolean;
  /** some of it, or all, is what a question about the page found: `box.current.closest('li')` */
  asked: boolean;
  /** those questions */
  questions: readonly Asked[];
}

/** Calls that give one of what a list or a map holds, or go through all of it. */
const GIVES = /^(?:get|at|find|findLast|pop|shift|values|entries|slice|filter|concat|reverse|toReversed)$/;
const GOES_THROUGH = /^(?:forEach|map|flatMap|filter|some|every|find|findIndex|findLast)$/;
const ASKS = /^(?:closest|querySelector|querySelectorAll|getElementById|elementFromPoint)$/;
const PUTS = /^(?:set|add|push|unshift)$/;

export function behind(view: FileView, value: t.Expression, path: NodePath): Behind {
  const search = new Search(view);
  search.of(value, path.scope);
  return { elements: search.elements, complete: search.complete && (search.elements.size > 0 || search.asked), asked: search.asked, questions: search.questions };
}

class Search {
  readonly elements = new Set<SourceElement>();
  complete = true;
  asked = false;
  readonly questions: Asked[] = [];
  private readonly seen = new Set<Binding>();
  private readonly called = new Set<t.Node>();

  constructor(private readonly view: FileView) {}

  of(value: t.Node | null | undefined, scope: Scope): void {
    if (!value || !t.isExpression(value)) return this.open();
    const node = bare(value);
    if (isNothing(node)) return;
    if (t.isIdentifier(node)) return this.name(scope.getBinding(node.name));
    if (t.isConditionalExpression(node)) return void (this.of(node.consequent, scope), this.of(node.alternate, scope));
    if (t.isLogicalExpression(node)) {
      // `a && b` is b, or something that is no node
      if (node.operator !== '&&') this.of(node.left, scope);
      // `list ?? []`
      if (t.isArrayExpression(node.right) && !node.right.elements.length) return;
      return this.of(node.right, scope);
    }
    if (t.isAssignmentExpression(node, { operator: '=' })) return this.of(node.right, scope);
    if (memberName(node) === 'currentTarget') return this.handled((node as t.MemberExpression).object, scope);
    if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && (node.computed || memberName(node) === 'current')) return this.of(node.object, scope);
    if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) {
      const [given] = node.arguments;
      if (ASKS.test(memberName(node.callee) ?? '')) {
        this.questions.push({ call: node, scope });
        return void (this.asked = true);
      }
      if (memberName(node.callee) === 'from' && t.isExpression(given)) return this.of(given, scope);
      const fn = t.isIdentifier(node.callee) ? functionOf(scope, node.callee.name) : null;
      if (fn) return this.given(fn);
    }
    if (t.isArrayExpression(node) && node.elements.length) return node.elements.forEach((one) => this.of(t.isSpreadElement(one) ? one.argument : one, scope));
    if ((t.isCallExpression(node) || t.isOptionalCallExpression(node)) && GIVES.test(memberName(node.callee) ?? '')) return this.of((node.callee as t.MemberExpression).object, scope);
    this.open();
  }

  /** `event.currentTarget` in a function that is the handler of elements of this file and nothing else. */
  private handled(event: t.Node, scope: Scope): void {
    const binding = t.isIdentifier(event) ? scope.getBinding(event.name) : undefined;
    const fn = binding?.kind === 'param' ? (binding.path.isFunction() ? binding.path : binding.path.getFunctionParent()) : null;
    if (!fn?.isFunction() || fn.node.params[0] !== binding?.identifier) return this.open();
    const uses = handlerOf(fn) ? [fn] : (this.nameOf(fn)?.referencePaths ?? []);
    if (!uses.length) return this.open();
    for (const use of uses) {
      const attribute = handlerOf(use);
      const element = attribute ? this.view.element(attribute.parentPath.parent) : null;
      if (element) this.elements.add(element);
      else if (!use.parentPath?.isArrayExpression()) this.open();
    }
  }

  /** What a function of the file gives: `items()` of `const items = () => [...list.current.children]`. */
  private given(fn: NodePath<t.Function>): void {
    if (this.called.has(fn.node)) return;
    this.called.add(fn.node);
    if (fn.node.async || fn.node.generator) return this.open();
    const body = fn.get('body') as NodePath;
    if (body.isExpression()) return this.of(body.node, fn.scope);
    body.traverse({ Function: (inner) => inner.skip(), ReturnStatement: ({ node, scope }) => void (node.argument && this.of(node.argument, scope)) });
  }

  private open(): void {
    this.complete = false;
  }

  private name(binding: Binding | undefined): void {
    if (!binding) return this.open();
    if (this.seen.has(binding)) return;
    this.seen.add(binding);
    const { path } = binding;
    if (binding.kind === 'param') return this.parameter(binding);
    if (!path.isVariableDeclarator()) return this.open();
    if (!t.isIdentifier(path.node.id)) return this.entry(binding, path);
    const { init } = path.node;
    const loop = path.parentPath.parentPath;
    if (loop?.isForOfStatement()) return this.of(loop.node.right, path.scope);
    if (init && !isHolder(init)) this.of(init, path.scope);
    for (const change of binding.constantViolations) this.of(change.isAssignmentExpression() ? change.node.right : null, change.scope);
    if (init && isHolder(init)) this.held(binding);
  }

  /** `for (const [key, el] of rows.current)`: what a map holds, or a list by its `entries()`. */
  private entry(binding: Binding, path: NodePath<t.VariableDeclarator>): void {
    const { id } = path.node;
    const loop = path.parentPath.parentPath;
    const list = loop?.isForOfStatement() ? bare(loop.node.right as t.Expression) : null;
    if (!list || !t.isArrayPattern(id) || id.elements[1] !== binding.identifier || !binding.constant || !this.holdsPairs(list, path.scope)) return this.open();
    this.of(list, path.scope);
  }

  /** Whether going through something gives keys with values: a `Map`, or `entries()` of anything. */
  private holdsPairs(list: t.Expression, scope: Scope): boolean {
    if (t.isCallExpression(list) || t.isOptionalCallExpression(list)) return memberName(list.callee) === 'entries';
    const [name] = t.isIdentifier(list) ? [list] : memberName(list) === 'current' && t.isMemberExpression(list) ? [bare(list.object)] : [];
    const binding = t.isIdentifier(name) ? scope.getBinding(name.name) : undefined;
    const init = binding?.path.isVariableDeclarator() ? binding.path.node.init : null;
    if (!init) return false;
    const held = bare(init);
    const [made] = t.isCallExpression(held) ? held.arguments : [held];
    // `const nodes = rows.current`
    if (t.isExpression(made) && t.isMemberExpression(held) && binding) return this.holdsPairs(held, binding.path.scope);
    return t.isNewExpression(made) && t.isIdentifier(made.callee, { name: 'Map' });
  }

  /** Everything that is put in a ref, a list or a map: by the `ref` of an element, or by code. */
  private held(binding: Binding): void {
    for (const reference of binding.referencePaths) {
      const given = reference.findParent((p) => p.isJSXAttribute() || p.isStatement() || p.isFunction());
      if (given?.isJSXAttribute() && given.node.name.name === 'ref') {
        this.attached(given);
        continue;
      }
      const { path: whole, parent } = outward(reference);
      if (parent?.isAssignmentExpression() && whole.key === 'left') {
        // `rows.current[i] = el`; `box.current.title = …` puts nothing in it
        if (isPlace(whole.node, reference.node)) this.of(parent.node.right, parent.scope);
      }
      else if (parent?.isCallExpression() && whole.key === 'callee' && PUTS.test(memberName(whole.node) ?? '')) this.of(parent.node.arguments.at(-1), parent.scope);
      // handed on whole, it can be given anything there: another component's ref, a library's
      else if (parent?.isCallExpression() && whole === reference && whole.listKey === 'arguments' && !isHookOfReact(parent.node.callee)) {
        // a function of the file that puts nodes in the list it is given: `row(words, refs)`
        const inside = this.parameterOf(parent, Number(whole.key));
        if (!inside) this.open();
        else if (!this.seen.has(inside)) {
          this.seen.add(inside);
          this.held(inside);
        }
      }
      else if ((parent?.isJSXExpressionContainer() || parent?.isObjectProperty()) && whole === reference) this.open();
    }
  }

  /** The name a function of the file has for what a call gives it. */
  private parameterOf(call: NodePath<t.CallExpression>, at: number): Binding | null {
    const { callee } = call.node;
    const made = t.isIdentifier(callee) ? functionOf(call.scope, callee.name) : null;
    const name = made?.node.params[at];
    return made && t.isIdentifier(name) ? (made.scope.getBinding(name.name) ?? null) : null;
  }

  private attached(attribute: NodePath): void {
    const element = attribute.parentPath?.parentPath;
    const source = element?.isJSXElement() ? this.view.element(element.node) : null;
    if (source) this.elements.add(source);
    if (!source?.tag) this.open();
  }

  private parameter(binding: Binding): void {
    const fn = binding.path.getFunctionParent() ?? binding.path;
    if (!fn.isFunction() || !t.isIdentifier(binding.path.node)) return this.open();
    const at = fn.node.params.indexOf(binding.path.node);
    const around = pastHand(fn);
    // `ref={(el) => …}`
    if (at === 0 && around?.isJSXExpressionContainer() && around.parentPath?.isJSXAttribute() && around.parentPath.node.name.name === 'ref') return this.attached(around.parentPath);
    // `box.current?.querySelectorAll('li').forEach((row) => …)`
    if ((around?.isCallExpression() || around?.isOptionalCallExpression()) && fn.listKey === 'arguments') {
      const { callee } = around.node;
      if (at === 0 && GOES_THROUGH.test(memberName(callee) ?? '')) return this.of((callee as t.MemberExpression).object, around.scope);
      if (!t.isIdentifier(callee, { name: 'useCallback' })) return this.open();
    }
    const name = this.nameOf(fn);
    if (!name) return this.open();
    for (const use of name.referencePaths) {
      const call = use.parentPath;
      if (call?.isJSXExpressionContainer() && call.parentPath?.isJSXAttribute() && call.parentPath.node.name.name === 'ref' && at === 0) this.attached(call.parentPath);
      else if (call?.isCallExpression() && use.key === 'callee') this.of(call.node.arguments[at], call.scope);
      // `[measure]`: what an effect or a callback depends on
      else if (!call?.isArrayExpression()) this.open();
    }
  }

  private nameOf(fn: NodePath<t.Function>): Binding | null {
    if (fn.isFunctionDeclaration() && fn.node.id) return fn.parentPath.scope.getBinding(fn.node.id.name) ?? null;
    let at: NodePath | null = fn.parentPath;
    while (at?.isCallExpression() && t.isIdentifier(at.node.callee, { name: 'useCallback' })) at = at.parentPath;
    return at?.isVariableDeclarator() && t.isIdentifier(at.node.id) ? (at.scope.getBinding(at.node.id.name) ?? null) : null;
  }
}

/** The function a name of the file stands for, itself or through `useCallback`. */
function functionOf(scope: Scope, name: string): NodePath<t.Function> | null {
  const binding = scope.getBinding(name);
  let made: NodePath | null = binding?.constant ? binding.path : null;
  if (made?.isVariableDeclarator()) made = made.get('init') as NodePath;
  while (made?.isCallExpression() && t.isIdentifier(made.node.callee, { name: 'useCallback' })) made = made.get('arguments')[0] ?? null;
  return made?.isFunction() ? made : null;
}

/** The `onPointerDown={…}` a function or its name is given to as it is. */
function handlerOf(use: NodePath): NodePath<t.JSXAttribute> | null {
  const attribute = use.parentPath?.isJSXExpressionContainer() ? use.parentPath.parentPath : null;
  return attribute?.isJSXAttribute() && /^on[A-Z]/.test(attributeName(attribute.node)) ? attribute : null;
}

/** Past the members and types around a name: `rows.current[i]!` of `rows`. */
function outward(from: NodePath): { path: NodePath; parent: NodePath | null } {
  let path = from;
  for (let { parentPath: parent } = path; parent; { parentPath: parent } = path) {
    const goesOn = parent.isTSNonNullExpression() || parent.isTSAsExpression() || parent.isParenthesizedExpression() || ((parent.isMemberExpression() || parent.isOptionalMemberExpression()) && path.key === 'object');
    if (!goesOn) break;
    path = parent;
  }
  return { path, parent: path.parentPath };
}

/** Whether a member is the ref itself or a place in it: `rows.current[i]`. */
function isPlace(node: t.Node, name: t.Node): boolean {
  if (node === name) return true;
  if (t.isExpression(node) && bare(node) !== node) return isPlace(bare(node), name);
  return t.isMemberExpression(node) && (node.computed || memberName(node) === 'current') && isPlace(node.object, name);
}

const isHookOfReact = (callee: t.Node): boolean => /^use(?:Effect|LayoutEffect|InsertionEffect|Callback|Memo)$/.test(t.isIdentifier(callee) ? callee.name : (memberName(callee) ?? ''));

const isNothing = (node: t.Expression): boolean => t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' });

/** `useRef(null)`, `[]`, `new Map()`: something that nodes are put in. */
function isHolder(init: t.Expression): boolean {
  const node = bare(init);
  if (t.isCallExpression(node)) return /^(?:useRef|createRef)$/.test(t.isIdentifier(node.callee) ? node.callee.name : (memberName(node.callee) ?? ''));
  return (t.isArrayExpression(node) && !node.elements.length) || (t.isNewExpression(node) && t.isIdentifier(node.callee) && /^(?:Weak)?(?:Map|Set)$/.test(node.callee.name));
}

/** Whether an element says its ref by itself, so that what is put around it can take it over. */
export const hasRef = (element: SourceElement): boolean => {
  const given = attributeOf(element.node, 'ref');
  return !!given && !!valueOfAttribute(given);
};
