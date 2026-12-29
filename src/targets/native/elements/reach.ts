import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeConversion } from '../plan.js';
import { attributeName, bare, valueOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import { forgetSaid, foundIn } from './found.js';
import { memberName } from './nodes.js';

/**
 * Which elements of the whole conversion a value can be the node of. `behind` answers within one file; a hook in a file of
 * its own is given the refs of a component (`useCarousel({ discs, root })`), a class keeps them (`this.hooks.root`), and a
 * drag remembers what it holds (`drag.current = { el: event.currentTarget }`). What is kept under a name is followed by that
 * name: everything any file puts under `el` can be what any file reads as `.el`. That may name an element too many, which
 * costs nothing but a part around it, and leaves none out.
 */
export interface Reached {
  elements: ReadonlySet<SourceElement>;
  /** nothing else can be behind it */
  complete: boolean;
}

/** An expression of a file. */
interface Site {
  view: FileView;
  value: t.Node | null | undefined;
  scope: Scope;
}

/** Where a function is called, or a name is used. */
interface Use {
  view: FileView;
  path: NodePath;
}

/** What the files of a conversion keep under names, and where they ask for it. */
class Names {
  /** by the name, all that is put under it: `{ el: node }`, `drag.el = node`, `<Row el={node}>` */
  readonly puts = new Map<string, Site[]>();
  /** by the name, every place that asks for it: `drag.el`, and what a pattern takes out */
  readonly asks = new Map<string, Use[]>();

  /** by the file and what it gives, the names other files have it by */
  private readonly taken = new Map<FileView, Map<string, { view: FileView; binding: Binding }[]>>();

  constructor(conversion: NativeConversion) {
    for (const ctx of conversion.files.values()) {
      const view = viewOf(ctx);
      this.read(view);
      this.take(view);
    }
  }

  /** The imports in other files of what a file has under a name. */
  importsOf(view: FileView, name: string): readonly { view: FileView; binding: Binding }[] {
    const names = this.taken.get(view);
    return [...(names?.get(name) ?? []), ...(isDefault(view, name) ? (names?.get('default') ?? []) : [])];
  }

  private take(view: FileView): void {
    for (const [local, binding] of Object.entries(view.program.scope.bindings)) {
      const from = binding.kind === 'module' ? view.imported(local, view.program.scope) : null;
      if (!from || from.view === view) continue;
      const names = this.taken.get(from.view) ?? new Map<string, { view: FileView; binding: Binding }[]>();
      this.taken.set(from.view, names);
      names.set(from.exported, [...(names.get(from.exported) ?? []), { view, binding }]);
    }
  }

  private put(name: string, site: Site): void {
    const known = this.puts.get(name);
    if (known) known.push(site);
    else this.puts.set(name, [site]);
  }

  private ask(name: string, use: Use): void {
    const known = this.asks.get(name);
    if (known) known.push(use);
    else this.asks.set(name, [use]);
  }

  private read(view: FileView): void {
    view.program.traverse({
      ObjectProperty: (path) => {
        const name = nameOf(path.node);
        if (name === null) return;
        if (path.parentPath.isObjectExpression()) this.put(name, { view, value: path.node.value, scope: path.scope });
        else this.ask(name, { view, path });
      },
      'ObjectMethod|ClassMethod|ClassPrivateMethod': (path: NodePath) => {
        const { node } = path;
        const name = t.isObjectMethod(node) || t.isClassMethod(node) ? nameOf(node) : null;
        if (name !== null) this.put(name, { view, value: node, scope: path.scope });
      },
      // `constructor(private host: HTMLElement)`
      TSParameterProperty: (path) => {
        const { parameter } = path.node;
        const own = t.isAssignmentPattern(parameter) ? parameter.left : parameter;
        if (t.isIdentifier(own)) this.put(own.name, { view, value: own, scope: path.scope });
      },
      ClassProperty: (path) => {
        const name = nameOf(path.node);
        if (name !== null && path.node.value) this.put(name, { view, value: path.node.value, scope: path.scope });
      },
      AssignmentExpression: (path) => {
        const name = memberName(path.node.left);
        if (name !== null && name !== 'current') this.put(name, { view, value: path.node.right, scope: path.scope });
      },
      JSXAttribute: (path) => {
        const name = attributeName(path.node);
        if (view.element(path.parentPath.parent)?.tag === null) this.put(name, { view, value: valueOfAttribute(path.node), scope: path.scope });
      },
      'MemberExpression|OptionalMemberExpression': (path: NodePath) => {
        const name = memberName(path.node);
        if (name !== null && name !== 'current') this.ask(name, { view, path });
      },
    });
  }
}

const names = new WeakMap<NativeConversion, Names>();
const namesOf = (conversion: NativeConversion): Names => {
  const known = names.get(conversion) ?? new Names(conversion);
  names.set(conversion, known);
  return known;
};

/** The source has changed: what was read of it is read again when somebody asks. */
export function forgetNames(conversion: NativeConversion): void {
  names.delete(conversion);
  forgetSaid(conversion);
}

const GIVES = /^(?:get|at|find|findLast|pop|shift|values|entries|slice|filter|concat|reverse|toReversed)$/;
const GOES_THROUGH = /^(?:forEach|map|flatMap|filter|some|every|find|findIndex|findLast)$/;
const ASKS = /^(?:closest|querySelector|querySelectorAll)$/;
const PUTS = /^(?:set|add|push|unshift)$/;
const WRAPS = /^(?:useCallback|useEffectEvent|useEvent|memo|forwardRef|useMemo)$/;
/** Hooks of packages that only look at the ref they are given. */
const LOOKS = /^use(?:Effect|LayoutEffect|InsertionEffect|Callback|Memo|InView|Scroll|DragControls|DebugValue)$/;

export function reached(view: FileView, value: t.Expression, scope: Scope): Reached {
  const search = new Search(view.ctx.conversion);
  search.of({ view, value, scope });
  return { elements: search.elements, complete: search.complete && search.elements.size > 0 };
}

const linesOf = (element: SourceElement): SourceElement[] => {
  const line = [element];
  for (let at = element.view.parentOf(element); at; at = at.view.parentOf(at)) line.push(at);
  return line;
};

/** Whether an element can stand in another: where both are written in one piece of markup, that says so. */
function mayHold(outer: SourceElement, inner: SourceElement): boolean {
  const [out, line] = [linesOf(outer), linesOf(inner)];
  return line.includes(outer) || out[out.length - 1] !== line[line.length - 1];
}

class Search {
  readonly elements = new Set<SourceElement>();
  complete = true;
  private readonly seen = new Set<unknown>();
  private readonly names: Names;

  /** `depth`: how many parents and children of others are asked for by now, as in `at = at.parentElement` of a loop */
  constructor(private readonly conversion: NativeConversion, private readonly depth = 0) {
    this.names = namesOf(conversion);
  }

  private open(): void {
    this.complete = false;
  }

  private once(what: unknown): boolean {
    if (this.seen.has(what)) return false;
    this.seen.add(what);
    return true;
  }

  /** `value` is a node, or a ref, a list or a map of nodes. */
  of({ view, value, scope }: Site): void {
    if (!value || !t.isExpression(value)) return this.open();
    const node = bare(value);
    if (t.isIdentifier(node)) return node.name === 'undefined' ? undefined : this.name(view, node.name, scope);
    if (t.isNullLiteral(node)) return;
    // what is no object holds no node
    if (t.isLiteral(node) || t.isUnaryExpression(node) || (t.isBinaryExpression(node) && node.operator !== '+')) return;
    if (!this.once(node)) return;
    const again = (inner: t.Node | null | undefined): void => this.of({ view, value: inner, scope });
    if (t.isConditionalExpression(node)) return void (again(node.consequent), again(node.alternate));
    if (t.isLogicalExpression(node)) {
      if (node.operator !== '&&') again(node.left);
      return again(node.right);
    }
    if (t.isAssignmentExpression(node, { operator: '=' })) return again(node.right);
    if (t.isArrayExpression(node)) return node.elements.forEach((one) => (one ? again(t.isSpreadElement(one) ? one.argument : one) : undefined));
    if (t.isObjectExpression(node)) return;
    if (isHolder(node)) return this.kept(view, node);
    // a sound or a picture that code makes for itself stands nowhere in the markup
    if (t.isNewExpression(node) && t.isIdentifier(node.callee) && /^(?:Audio|Image)$/.test(node.callee.name)) return;
    if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) return this.member(view, node, scope);
    if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) return this.call(view, node, scope);
    this.open();
  }

  private member(view: FileView, node: t.MemberExpression | t.OptionalMemberExpression, scope: Scope): void {
    const name = memberName(node);
    if (name === 'currentTarget') return this.handled(view, node.object, scope);
    if (name === 'current' || name === null) return this.of({ view, value: node.object, scope });
    if (name === 'children' || name === 'parentElement' || name === 'parentNode' || name === 'firstElementChild' || name === 'lastElementChild') return this.beside(view, node.object, scope, name);
    this.under(name);
  }

  /** Everything that is kept under a name. */
  private under(name: string): void {
    if (!this.once(`under ${name}`)) return;
    const puts = this.names.puts.get(name);
    if (!puts?.length) return this.open();
    for (const one of puts) {
      if (t.isFunction(one.value) || isElsewhere(one)) continue;
      this.of(one);
    }
  }

  /** `list.children`, `row.parentElement`: where the markup says it, element by element. */
  private beside(view: FileView, of: t.Expression | t.Super, scope: Scope, way: string): void {
    if (this.depth > 4) return this.open();
    const inner = new Search(this.conversion, this.depth + 1);
    inner.of({ view, value: of, scope });
    if (!inner.complete || !inner.elements.size) return this.open();
    for (const element of inner.elements) {
      if (way.startsWith('parent')) {
        const parent = element.view.parentOf(element);
        if (parent?.tag) this.elements.add(parent);
        else this.open();
        continue;
      }
      const inside = element.view.elements.filter((e) => element.view.parentOf(e) === element);
      if (!inside.length || inside.some((e) => e.tag === null)) return this.open();
      for (const one of inside) this.elements.add(one);
    }
  }

  private call(view: FileView, node: t.CallExpression | t.OptionalCallExpression, scope: Scope): void {
    const { callee } = node;
    const [given] = node.arguments;
    const method = memberName(callee);
    if (method === null) {
      if (!t.isIdentifier(callee)) return this.open();
      if (/^(?:useRef|createRef)$/.test(callee.name)) return this.kept(view, node);
      const fn = this.functionNamed(view, callee.name, scope);
      return fn ? this.returned(fn) : this.open();
    }
    if (/^(?:useRef|createRef)$/.test(method)) return this.kept(view, node);
    if (ASKS.test(method)) {
      const found = foundIn(view, { call: node, scope });
      if (!found) return this.open();
      const of = method === 'closest' || !t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee) ? [] : this.around(view, callee.object, scope);
      for (const one of found) if (!of.length || of.some((outer) => mayHold(outer, one))) this.elements.add(one);
      return;
    }
    if (method === 'from' && t.isExpression(given)) return this.of({ view, value: given, scope });
    const own = (this.names.puts.get(method) ?? []).flatMap((one) => this.functionIn(one) ?? []);
    if (GIVES.test(method) && !own.length) return this.of({ view, value: (callee as t.MemberExpression).object, scope });
    if (!own.length) return this.open();
    for (const fn of own) this.returned(fn);
  }

  /** The elements a question is asked of; none where they cannot all be told. */
  private around(view: FileView, of: t.Node, scope: Scope): readonly SourceElement[] {
    if (this.depth > 4) return [];
    const inner = new Search(this.conversion, this.depth + 1);
    inner.of({ view, value: of, scope });
    return inner.complete ? [...inner.elements] : [];
  }

  /** What a function gives. */
  private returned({ view, path }: Use): void {
    if (!path.isFunction() || !this.once(`returned ${view.ctx.file} ${path.node.start}`)) return;
    if (path.node.async || path.node.generator) return this.open();
    const body = path.get('body') as NodePath;
    if (body.isExpression()) return this.of({ view, value: body.node, scope: path.scope });
    body.traverse({ Function: (inner) => inner.skip(), ReturnStatement: ({ node, scope }) => void (node.argument && this.of({ view, value: node.argument, scope })) });
  }

  /** `event.currentTarget`: every element whose handler is given the event. */
  private handled(view: FileView, event: t.Node, scope: Scope): void {
    const binding = t.isIdentifier(event) ? scope.getBinding(event.name) : undefined;
    const fn = binding && functionOfParameter(binding);
    if (!binding || !fn) return this.open();
    if (!this.once(`event ${view.ctx.file} ${binding.identifier.start}`)) return;
    const at = fn.node.params.indexOf(binding.identifier);
    const isFollowed = this.callsOf({ view, path: fn }, `event ${at}`, (use) => {
      const attribute = use.path.isJSXAttribute() ? use.path : null;
      if (attribute) {
        if (at !== 0) return this.open();
        const element = use.view.element(attribute.parentPath.parent);
        if (element?.tag) this.elements.add(element);
        // `<Row onPress={…}>`: whoever takes the prop gives it to an element, or calls it
        else if (element) this.passed(attributeName(attribute.node), at);
        else this.open();
        return;
      }
      const argument = (use.path.node as t.CallExpression).arguments[at];
      if (t.isIdentifier(argument)) this.handled(use.view, argument, use.path.scope);
      else this.open();
    });
    if (!isFollowed) this.open();
    // `{ onPointerDown: (event) => … }` reaches the elements it is spread on
    const key = fn.isObjectMethod() ? nameOf(fn.node) : fn.parentPath?.isObjectProperty() ? nameOf(fn.parentPath.node) : null;
    if (at !== 0 || !key || !/^on[A-Z]/.test(key)) return;
    for (const ctx of this.conversion.files.values()) {
      for (const element of viewOf(ctx).elements) {
        if (element.tag && element.node.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a) && ctx.oracle.mayHoldProperty(ctx.file, a.argument.loc, key) !== false)) this.elements.add(element);
      }
    }
  }

  /** A function under a name of a component: each element that is given it as a handler, and each call of it. */
  private passed(name: string, at: number): void {
    if (!this.once(`passed ${name} ${at}`)) return;
    for (const { view, path } of this.names.asks.get(name) ?? []) {
      const uses = path.isObjectProperty() ? (bindingIn(path)?.referencePaths ?? []) : [path];
      for (const use of uses) {
        const { path: whole, parent } = outward(use);
        if (parent?.isJSXExpressionContainer() && parent.parentPath?.isJSXAttribute()) {
          const element = view.element(parent.parentPath.parentPath.parent);
          if (element?.tag) this.elements.add(element);
          else if (element) this.passed(attributeName(parent.parentPath.node), at);
        } else if ((parent?.isCallExpression() || parent?.isOptionalCallExpression()) && whole.key === 'callee') {
          const argument = parent.node.arguments[at];
          if (t.isIdentifier(argument)) this.handled(view, argument, parent.scope);
          else this.open();
        }
      }
    }
  }

  private name(view: FileView, name: string, scope: Scope): void {
    const binding = scope.getBinding(name);
    const own = binding ? null : ownParameter(name, scope);
    if (own) return this.once(own.fn.node) ? this.given(view, own.fn, own.at) : undefined;
    if (!binding) return this.open();
    if (!this.once(binding)) return;
    if (binding.kind === 'module') {
      const other = view.imported(name, scope);
      const there = other?.view.program.scope.getBinding(other.exported);
      return other && there ? this.name(other.view, other.exported, other.view.program.scope) : this.open();
    }
    const { path } = binding;
    const key = keyTaken(binding);
    if (key !== null) return this.under(key);
    if (binding.kind === 'param') return this.parameter(view, binding);
    if (!path.isVariableDeclarator()) return this.open();
    const loop = path.parentPath.parentPath;
    if (t.isArrayPattern(path.node.id)) {
      // `for (const [id, el] of rows)`, `const [first] = rows`
      const from = loop?.isForOfStatement() ? loop.node.right : path.node.init;
      return this.of({ view, value: from, scope: path.scope });
    }
    if (loop?.isForOfStatement()) return this.of({ view, value: loop.node.right, scope: path.scope });
    const { init } = path.node;
    if (init) this.of({ view, value: init, scope: path.scope });
    for (const change of binding.constantViolations) this.of({ view, value: change.isAssignmentExpression() ? change.node.right : null, scope: change.scope });
  }

  /** What a ref, a list or a map holds: all that is put in it, by whatever name it goes. */
  private kept(view: FileView, made: t.Expression): void {
    const path = pathOf(view, made);
    if (!path) return this.open();
    // what it is made with: `useRef(new Map([[…]]))` begins empty nearly always
    const { parent } = outward(path);
    if (parent?.isVariableDeclarator() && t.isIdentifier(parent.node.id)) {
      const binding = parent.scope.getBinding(parent.node.id.name);
      return binding ? this.held(view, binding.referencePaths) : this.open();
    }
    if (parent?.isObjectProperty() && parent.parentPath.isObjectExpression()) return this.heldAs(nameOf(parent.node));
    if (parent?.isClassProperty()) return this.heldAs(nameOf(parent.node));
    if (parent?.isAssignmentExpression()) {
      const { left } = parent.node;
      const name = memberName(left);
      if (name !== null && name !== 'current') return this.heldAs(name);
      const holder = t.isMemberExpression(left) ? bare(left.object as t.Expression) : left;
      const binding = t.isIdentifier(holder) ? parent.scope.getBinding(holder.name) : undefined;
      return binding ? this.held(view, binding.referencePaths) : this.open();
    }
    // `useRef(new Map())`
    if ((parent?.isCallExpression() || parent?.isLogicalExpression()) && t.isExpression(parent.node) && this.once(parent.node)) return this.kept(view, parent.node);
  }

  private heldAs(name: string | null): void {
    if (name === null) return this.open();
    if (!this.once(`held ${name}`)) return;
    for (const { view, path } of this.names.asks.get(name) ?? []) this.held(view, path.isObjectProperty() ? (bindingIn(path)?.referencePaths ?? []) : [path]);
  }

  /** Every node that is put in what these mentions stand for. `isRead`: it is what a ref holds, or a ref with an element of its own. */
  private held(view: FileView, mentions: readonly NodePath[], isRead = false): void {
    const isRef = (mention: NodePath): boolean => {
      const around = pastHand(mention)?.parentPath;
      return !!around?.isJSXAttribute() && around.node.name.name === 'ref';
    };
    const isAttached = isRead || mentions.some(isRef);
    for (const mention of mentions) {
      const given = mention.findParent((p) => p.isJSXAttribute() || p.isStatement() || p.isFunction());
      if (given?.isJSXAttribute() && given.node.name.name === 'ref') {
        this.attached(view, given);
        continue;
      }
      const { path: whole, parent } = outward(mention);
      if (parent?.isAssignmentExpression()) {
        if (whole.key === 'left') {
          if (isPlace(whole.node, mention.node)) this.of({ view, value: parent.node.right, scope: parent.scope });
        } else if (isPlace(whole.node, mention.node)) this.heldAs(memberName(parent.node.left));
      } else if ((parent?.isCallExpression() || parent?.isOptionalCallExpression()) && whole.key === 'callee') {
        if (PUTS.test(memberName(whole.node) ?? '') && isPlace((whole.node as t.MemberExpression).object, mention.node)) this.of({ view, value: parent.node.arguments.at(-1), scope: parent.scope });
      } else if (parent?.isCallExpression() && whole.listKey === 'arguments' && isPlace(whole.node, mention.node)) this.handedTo(view, parent, Number(whole.key), whole, isAttached || whole.node !== mention.node);
      else if (parent?.isVariableDeclarator() && whole.key === 'init' && isPlace(whole.node, mention.node)) {
        const { id } = parent.node;
        const binding = t.isIdentifier(id) ? parent.scope.getBinding(id.name) : undefined;
        if (binding && this.once(`mentions ${view.ctx.file} ${binding.identifier.start}`)) this.held(view, binding.referencePaths, isAttached || whole.node !== mention.node);
      } else if (parent?.isObjectProperty() && whole.key === 'value' && isPlace(whole.node, mention.node)) this.heldAs(nameOf(parent.node));
      else if (parent?.isJSXExpressionContainer() && parent.parentPath?.isJSXAttribute()) this.heldAs(attributeName(parent.parentPath.node));
      else if (parent?.isReturnStatement() || (parent?.isArrowFunctionExpression() && whole.key === 'body')) this.givenBack(view, parent.isReturnStatement() ? parent.getFunctionParent() : parent);
    }
  }

  /** A ref a hook makes and gives to who calls it: `const ref = usePull()`. */
  private givenBack(view: FileView, fn: NodePath | null): void {
    if (!fn?.isFunction() || !this.once(`given back ${view.ctx.file} ${fn.node.start}`)) return;
    this.callsOf({ view, path: fn }, 'gives', (use) => {
      const { path: whole, parent } = outward(use.path);
      const inRef = whole.findParent((p) => p.isJSXAttribute() || p.isStatement() || p.isFunction());
      if (inRef?.isJSXAttribute() && inRef.node.name.name === 'ref') return this.attached(use.view, inRef);
      if (!parent?.isVariableDeclarator()) return;
      const { id } = parent.node;
      for (const name of t.isIdentifier(id) ? [id] : t.isArrayPattern(id) ? id.elements.filter((e): e is t.Identifier => t.isIdentifier(e)) : []) {
        const binding = parent.scope.getBinding(name.name);
        if (binding) this.held(use.view, binding.referencePaths);
      }
    });
  }

  /**
   * `useSize(box)`: what the function puts in the ref it is given. A function that cannot be followed looks at a node, and
   * at a ref that an element is given as its own (`isLookedAt`); a ref that no element is given can get any node there.
   */
  private handedTo(view: FileView, call: NodePath<t.CallExpression>, at: number, whole: NodePath, isLookedAt: boolean): void {
    const { callee } = call.node;
    const name = t.isIdentifier(callee) ? callee.name : (memberName(callee) ?? '');
    if (LOOKS.test(name)) return;
    if (name === 'useImperativeHandle' && at === 0) {
      const made = call.get('arguments')[1];
      const fn = made?.isFunction() ? made : null;
      return fn ? this.returned({ view, path: fn }) : this.open();
    }
    // the map of a ref: `useRef(new Map())`
    if (/^(?:useRef|createRef|useState)$/.test(name)) return void (whole.node === call.node.arguments[0] && this.kept(view, call.node));
    const fns = t.isIdentifier(callee) ? [this.functionNamed(view, callee.name, call.scope)] : (this.names.puts.get(name) ?? []).map((one) => this.functionIn(one));
    for (const fn of fns) {
      const param = fn?.path.isFunction() ? fn.path.node.params[at] : undefined;
      const inside = t.isIdentifier(param) ? param : t.isAssignmentPattern(param) && t.isIdentifier(param.left) ? param.left : null;
      const binding = inside && fn?.path.scope.getBinding(inside.name);
      // a package can put any node in it, and a function that is written elsewhere as well
      if (!fn || !binding) return isLookedAt ? undefined : this.open();
      if (this.once(`mentions ${fn.view.ctx.file} ${binding.identifier.start}`)) this.held(fn.view, binding.referencePaths, isLookedAt);
    }
    if (!fns.length && !isLookedAt) this.open();
  }

  /** The element a `ref` is written on; for a component the one it gives its ref to. */
  private attached(view: FileView, attribute: NodePath): void {
    const node = attribute.parentPath?.parent;
    const element = node ? view.element(node) : null;
    if (!element) return this.open();
    if (element.tag) return void this.elements.add(element);
    const fn = this.componentNamed(view, element);
    if (!fn?.path.isFunction()) return this.open();
    if (!this.once(`ref of ${fn.view.ctx.file} ${fn.path.node.start}`)) return;
    const [props, ref] = fn.path.node.params;
    const second = t.isIdentifier(ref) ? fn.path.scope.getBinding(ref.name) : undefined;
    if (second) return this.held(fn.view, second.referencePaths);
    const taken = t.isObjectPattern(props) ? props.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && nameOf(p) === 'ref') : undefined;
    const own = taken && t.isIdentifier(taken.value) ? fn.path.scope.getBinding(taken.value.name) : undefined;
    // `{...props}` hands the ref on with the rest
    if (own) this.held(fn.view, own.referencePaths);
    else this.open();
  }

  private componentNamed(view: FileView, { name, scope }: SourceElement): Use | null {
    return name.includes('.') ? null : this.functionNamed(view, name, scope);
  }

  /** The function a name stands for, in whatever file it is written. */
  private functionNamed(view: FileView, name: string, scope: Scope): Use | null {
    const binding = scope.getBinding(name);
    if (!binding) return null;
    if (binding.kind === 'module') {
      const other = view.imported(name, scope);
      if (!other) return null;
      if (other.exported === 'default') {
        const made = other.view.program.get('body').find((s) => s.isExportDefaultDeclaration());
        return made ? this.functionAt(other.view, made.get('declaration') as NodePath) : null;
      }
      return this.functionNamed(other.view, other.exported, other.view.program.scope);
    }
    const { path } = binding;
    if (path.isFunctionDeclaration()) return { view, path };
    return binding.constant && path.isVariableDeclarator() && t.isIdentifier(path.node.id) ? this.functionAt(view, path.get('init') as NodePath) : null;
  }

  /** Past `memo(…)`, `useCallback(…)` and types to the function itself. */
  private functionAt(view: FileView, path: NodePath): Use | null {
    let at: NodePath | undefined = path;
    for (let i = 0; at?.node && i < 8; i++) {
      if (at.isFunction()) return { view, path: at };
      if (at.isIdentifier()) return this.functionNamed(view, at.node.name, at.scope);
      if (at.isTSAsExpression() || at.isTSSatisfiesExpression() || at.isTSNonNullExpression() || at.isParenthesizedExpression()) at = at.get('expression') as NodePath;
      else if (at.isCallExpression() && WRAPS.test(t.isIdentifier(at.node.callee) ? at.node.callee.name : (memberName(at.node.callee) ?? ''))) at = at.get('arguments')[0];
      else return null;
    }
    return null;
  }

  private functionIn({ view, value, scope }: Site): Use | null {
    if (!value) return null;
    if (t.isExpression(value) && t.isIdentifier(bare(value))) return this.functionNamed(view, (bare(value) as t.Identifier).name, scope);
    const path = pathOf(view, value);
    return path && this.functionAt(view, path);
  }

  private parameter(view: FileView, binding: Binding): void {
    const fn = functionOfParameter(binding);
    if (!fn) return this.open();
    const at = fn.node.params.findIndex((p) => isParameter(p, binding.identifier));
    this.given(view, fn, at);
  }

  private given(view: FileView, fn: NodePath<t.Function>, at: number): void {
    const around = pastHand(fn);
    // `ref={(el) => …}`
    if (around?.isJSXExpressionContainer() && around.parentPath?.isJSXAttribute() && around.parentPath.node.name.name === 'ref') return this.attached(view, around.parentPath);
    // `rows.forEach((row) => …)`
    if ((around?.isCallExpression() || around?.isOptionalCallExpression()) && fn.listKey === 'arguments' && GOES_THROUGH.test(memberName(around.node.callee) ?? '')) {
      return at === 0 ? this.of({ view, value: (around.node.callee as t.MemberExpression).object, scope: around.scope }) : undefined;
    }
    const isFollowed = this.callsOf({ view, path: fn }, `parameter ${at}`, (use) => {
      if (use.path.isJSXAttribute()) return use.path.node.name.name === 'ref' && at === 0 ? this.attached(use.view, use.path) : undefined;
      const argument = (use.path.node as t.CallExpression).arguments[at];
      if (argument) this.of({ view: use.view, value: argument, scope: use.path.scope });
    });
    if (!isFollowed) this.open();
  }

  /**
   * Tells every call of a function, and every attribute it is written in as it is (`onClick={place}`, `ref={hold}`), in all
   * files. False when it goes somewhere it cannot be followed to.
   */
  private callsOf({ view, path: fn }: Use, what: string, tell: (use: Use) => void): boolean {
    let holder: NodePath = fn;
    for (let up: NodePath | null = holder.parentPath; up; up = holder.parentPath) {
      const isAround = up.isTSAsExpression() || up.isTSSatisfiesExpression() || up.isParenthesizedExpression() || (up.isCallExpression() && holder.key === 0 && WRAPS.test(t.isIdentifier(up.node.callee) ? up.node.callee.name : (memberName(up.node.callee) ?? '')));
      if (!isAround) break;
      holder = up;
    }
    const isAttribute = holder.parentPath?.isJSXExpressionContainer() && holder.parentPath.parentPath?.isJSXAttribute() ? holder.parentPath.parentPath : null;
    if (isAttribute) return tell({ view, path: isAttribute }), true;
    const { parentPath: around } = holder;
    let named: string | null = null;
    // `new Engine(host)`
    const made = fn.isClassMethod({ kind: 'constructor' }) && fn.parentPath.parentPath?.isClassDeclaration() ? fn.parentPath.parentPath : null;
    if (made) named = null;
    else if (fn.isObjectMethod() || fn.isClassMethod()) named = nameOf(fn.node);
    else if (around?.isObjectProperty() || around?.isClassProperty()) named = nameOf(around.node);
    else if (around?.isAssignmentExpression()) named = memberName(around.node.left);
    if (named !== null) return this.callsUnder(named, what, tell);
    const name = made ? made.node.id : fn.isFunctionDeclaration() ? fn.node.id : around?.isVariableDeclarator() && t.isIdentifier(around.node.id) ? around.node.id : null;
    const binding = name && (made ? made.parentPath.scope : fn.isFunctionDeclaration() ? fn.parentPath.scope : (around?.scope ?? fn.scope)).getBinding(name.name);
    if (!name || !binding) return false;
    let isFollowed = this.callsBy(view, binding, what, tell);
    if (binding.scope === view.program.scope) for (const other of this.names.importsOf(view, name.name)) isFollowed = this.callsBy(other.view, other.binding, what, tell) && isFollowed;
    return isFollowed;
  }

  private callsBy(view: FileView, binding: Binding, what: string, tell: (use: Use) => void): boolean {
    let isFollowed = true;
    for (const use of binding.referencePaths) {
      const { path: whole, parent } = outward(use);
      if ((parent?.isCallExpression() || parent?.isOptionalCallExpression() || parent?.isNewExpression()) && whole.key === 'callee' && whole === use) tell({ view, path: parent });
      else if (parent?.isJSXExpressionContainer() && parent.parentPath?.isJSXAttribute()) tell({ view, path: parent.parentPath });
      else if (parent?.isObjectProperty() && whole.key === 'value') isFollowed = this.callsUnder(nameOf(parent.node), what, tell) && isFollowed;
      // `[measure]`, an export, a component in markup, the type of it
      else if (!use.isExportDeclaration() && !parent?.isArrayExpression() && !parent?.isExportSpecifier() && !parent?.isExportDefaultDeclaration() && !parent?.isTSTypeQuery() && !parent?.isTSTypeReference() && !use.isJSXIdentifier()) isFollowed = false;
    }
    return isFollowed;
  }

  /** The calls of what is kept under a name: `hooks.onEnd(…)`, `onEnd(…)` of `const { onEnd } = hooks`. */
  private callsUnder(name: string | null, what: string, tell: (use: Use) => void): boolean {
    if (name === null) return false;
    if (!this.once(`calls under ${name} for ${what}`)) return true;
    let isFollowed = true;
    for (const { view, path } of this.names.asks.get(name) ?? []) {
      if (path.isObjectProperty()) {
        const binding = bindingIn(path);
        if (binding) isFollowed = this.callsBy(view, binding, what, tell) && isFollowed;
        continue;
      }
      const { path: whole, parent } = outward(path);
      if ((parent?.isCallExpression() || parent?.isOptionalCallExpression()) && whole.key === 'callee') tell({ view, path: parent });
      else if (parent?.isJSXExpressionContainer() && parent.parentPath?.isJSXAttribute()) tell({ view, path: parent.parentPath });
    }
    return isFollowed;
  }
}

/** Whether what is kept under a name is, by its type, no node and nothing that holds one: another `root` than the one that is asked for. */
function isElsewhere({ view, value }: Site): boolean {
  const { ctx } = view;
  return t.isExpression(value) && !t.isIdentifier(value) && ['style', 'current', 'forEach', 'length'].every((name) => ctx.oracle.mayHoldProperty(ctx.file, value.loc, name) === false);
}

const nameOf = (node: t.ObjectProperty | t.ObjectMethod | t.ClassMethod | t.ClassProperty): string | null =>
  node.computed ? null : t.isIdentifier(node.key) ? node.key.name : t.isStringLiteral(node.key) ? node.key.value : null;

/** The name a pattern takes a binding out by: `root` of `{ root: box }`. Null for a binding that is no part of an object pattern. */
function keyTaken(binding: Binding): string | null {
  const { path, identifier } = binding;
  let root: t.Node | null = null;
  if (binding.kind === 'param') root = functionOfParameter(binding, true)?.node ?? null;
  else if (path.isVariableDeclarator()) root = path.node.id;
  if (!root) return null;
  let key: string | null = null;
  for (const pattern of t.isFunction(root) ? root.params : [root]) {
    t.traverseFast(pattern, (n) => {
      if (!t.isObjectProperty(n)) return;
      const value = t.isAssignmentPattern(n.value) ? n.value.left : n.value;
      if (value === identifier) key = nameOf(n);
    });
  }
  return key;
}

/** What an entry of a pattern gives a name to. */
function bindingIn(path: NodePath<t.ObjectProperty>): Binding | undefined {
  const { value } = path.node;
  const local = t.isAssignmentPattern(value) ? value.left : value;
  return t.isIdentifier(local) ? path.scope.getBinding(local.name) : undefined;
}

/** What is around a ref, past the hand that hands it on: `ref={boxHand.refWith((el) => …)}` (hand.ts). */
export function pastHand(ref: NodePath): NodePath | null {
  const { parentPath: around } = ref;
  return around?.isCallExpression() && ref.listKey === 'arguments' && memberName(around.node.callee) === 'refWith' ? around.parentPath : around;
}

/** Whether a parameter is only a name: `host`, `host = null`. */
const isParameter = (one: t.Node, name: t.Identifier): boolean => one === name || (t.isAssignmentPattern(one) && one.left === name);

/** `constructor(private host: HTMLElement)`, whose names a scope does not know. */
function ownParameter(name: string, scope: Scope): { fn: NodePath<t.Function>; at: number } | null {
  const fn = scope.path.isFunction() ? scope.path : scope.path.getFunctionParent();
  if (!fn) return null;
  const at = fn.node.params.findIndex((p) => t.isTSParameterProperty(p) && t.isIdentifier(t.isAssignmentPattern(p.parameter) ? p.parameter.left : p.parameter, { name }));
  return at < 0 ? ownParameter(name, fn.scope.parent) : { fn, at };
}

/** The function a binding is a parameter of; `anywhere`: also as a part of one. */
function functionOfParameter(binding: Binding, anywhere = false): NodePath<t.Function> | null {
  if (binding.kind !== 'param') return null;
  const { path, identifier } = binding;
  const fn = path.isFunction() ? path : path.getFunctionParent();
  if (!fn?.isFunction()) return null;
  return anywhere || fn.node.params.some((p) => isParameter(p, identifier)) ? fn : null;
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

/** Whether a member is the holder itself or a place in it: `rows.current[i]`. */
function isPlace(node: t.Node, mention: t.Node): boolean {
  if (node === mention) return true;
  if (t.isExpression(node) && bare(node) !== node) return isPlace(bare(node), mention);
  return (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && (memberName(node) === null || memberName(node) === 'current') && isPlace(node.object, mention);
}

/** `new Map()`, `new Set()`: something that nodes are put in. */
const isHolder = (node: t.Expression): boolean => t.isNewExpression(node) && t.isIdentifier(node.callee) && /^(?:Weak)?(?:Map|Set)$/.test(node.callee.name);

const isDefault = (view: FileView, name: string): boolean => view.ctx.ast.program.body.some((s) => t.isExportDefaultDeclaration(s) && t.isIdentifier(s.declaration, { name }));

const paths = new WeakMap<FileView, WeakMap<t.Node, NodePath>>();

/** Where a node stands in a file. */
function pathOf(view: FileView, node: t.Node): NodePath | null {
  let known = paths.get(view);
  const found = known?.get(node);
  if (found) return found;
  known = new WeakMap();
  paths.set(view, known);
  const into = known;
  view.program.traverse({ enter: (path) => void into.set(path.node, path) });
  return known.get(node) ?? null;
}
