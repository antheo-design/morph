import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeOf, bare, valueOfAttribute, type FileView } from '../elements/file.js';
import { memberName } from '../elements/nodes.js';
import { mayBeWebGL, reachOf, type ContextCall } from './contexts.js';

/**
 * Effects that ask a canvas for its WebGL context. The context comes from a view that has to be on the screen first, so
 * such an effect becomes `useCanvasEffect([canvasRef], …)`, which is the same effect once its canvas can answer. It is
 * the one change that keeps the author's code as it is: there is no context to give them sooner, their effect may have
 * done half of its work before it asks for one, and many of WebGL's calls want an answer at once.
 */
export interface DrawingEffect {
  node: t.CallExpression;
  path: NodePath<t.CallExpression>;
  view: FileView;
  layout: boolean;
  calls: ContextCall[];
  /** what holds its canvases, by name */
  canvases: string[];
  /** the contexts it needs for canvases that are on no screen */
  offScreen: OffScreenNeed[];
  /** it runs once its canvases can answer */
  waits: boolean;
}

export interface OffScreenNeed {
  count: number;
  /** the prop or variable that the effect leaves early on, and whether it has to be set; null when it always asks */
  when: { name: string; set: boolean } | null;
}

/** The contexts an effect asks of canvases that code has made. */
function offScreenOf(effect: Pick<DrawingEffect, 'path' | 'calls'>): OffScreenNeed[] {
  const count = effect.calls.filter((call) => call.detached && mayBeWebGL(call)).length;
  return count ? [{ count, when: leavesOn(effect.path) }] : [];
}

/** `useEffect` or `useLayoutEffect` of React behind a name: imported, on the namespace, or one of the two by where it runs. */
function effectKind(view: FileView, path: NodePath, callee: t.Node, depth = 0): 'effect' | 'layout' | null {
  if (!t.isExpression(callee) || depth > 3) return null;
  const node = bare(callee);
  const named = (name: string | null): 'effect' | 'layout' | null => (name === 'useEffect' ? 'effect' : name === 'useLayoutEffect' ? 'layout' : null);
  if (t.isMemberExpression(node)) return t.isIdentifier(node.object) && view.originOf(node.object.name, path.scope)?.from === 'react' ? named(memberName(node)) : null;
  if (t.isConditionalExpression(node)) return effectKind(view, path, node.consequent, depth + 1) && effectKind(view, path, node.alternate, depth + 1) ? 'layout' : null;
  if (!t.isIdentifier(node)) return null;
  const origin = view.originOf(node.name, path.scope);
  if (origin) return origin.from === 'react' ? named(origin.name) : null;
  const from = view.imported(node.name, path.scope);
  const held = from ? from.view.topLevel(from.exported) : view.valueOf(node.name, path.scope);
  return held && !t.isFunction(held) ? effectKind(from?.view ?? view, from?.view.program ?? path, held, depth + 1) : null;
}

/** What a component runs once it is on the screen: an effect, or a hook of the author that has some. */
interface Step {
  owner: t.Node | null;
  /** when React runs it: a ref, then layout effects, then the others */
  turn: 0 | 1 | 2;
  start: number;
  /** null for a ref, and for a hook, whose own effects are looked at where they stand */
  effect: DrawingEffect | null;
  /** what it uses and leaves something in: its canvases among them */
  shares: ReadonlySet<Binding>;
  waits: boolean;
}

const drawsOnScreen = (call: ContextCall): boolean => !call.detached && mayBeWebGL(call);

/**
 * The effects of a file that ask for a context, themselves or through what they use, and those that have to wait with
 * them: React runs the effects of a component in order, and a later one may use what an earlier one has made.
 */
export function drawingEffects(view: FileView): DrawingEffect[] {
  const reach = reachOf(view.ctx.conversion);
  const steps: Step[] = [];
  view.program.traverse({
    CallExpression(path) {
      const owner = path.getFunctionParent()?.node ?? null;
      const start = path.node.start ?? 0;
      const [body] = path.get('arguments');
      const kind = effectKind(view, path, path.node.callee);
      if (kind) {
        if (!body?.isExpression()) return;
        const calls = reach.from(body, view);
        const canvases = calls.some(drawsOnScreen) ? canvasesOf(view, body) : [];
        const effect: DrawingEffect = { node: path.node, path, view, layout: kind === 'layout', calls, canvases, offScreen: offScreenOf({ path, calls }), waits: canvases.length > 0 };
        effect.waits ||= effect.offScreen.length > 0;
        steps.push({ owner, turn: effect.layout ? 1 : 2, start, effect, shares: sharedBy(view, body), waits: effect.waits });
      } else if (t.isIdentifier(path.node.callee) && /^use[A-Z]/.test(path.node.callee.name)) {
        const hook = path.get('callee') as NodePath;
        if (!reach.from(hook, view).some(drawsOnScreen)) return;
        const { parentPath } = path;
        steps.push({ owner, turn: 2, start, effect: null, shares: sharedBy(view, path, parentPath?.isVariableDeclarator() ? parentPath : null), waits: true });
      }
    },
  });
  for (const element of view.elements) {
    const ref = askingRefOf(view, element.path);
    if (ref) steps.push({ owner: element.path.getFunctionParent()?.node ?? null, turn: 0, start: 0, effect: null, shares: sharedBy(view, ref), waits: true });
  }
  waitInOrder(view, steps);
  return steps.flatMap(({ effect }) => (effect && (effect.calls.length || effect.waits) ? [effect] : []));
}

/** Lets each effect wait that comes after one that waits and uses what that one used. */
function waitInOrder(view: FileView, steps: readonly Step[]): void {
  const ordered = [...steps].sort((a, b) => a.turn - b.turn || a.start - b.start);
  for (const [i, step] of ordered.entries()) {
    const { effect } = step;
    if (!effect) continue;
    const before = ordered.slice(0, i).filter((one) => one.waits && one.owner === step.owner && [...one.shares].some((binding) => step.shares.has(binding)));
    if (!before.length) continue;
    step.waits = effect.waits = true;
    const names = before.flatMap((one) => one.effect?.canvases ?? [...one.shares].filter((binding) => holdsCanvas(view, binding.identifier, binding)).map((binding) => binding.identifier.name));
    effect.canvases = [...new Set([...effect.canvases, ...names])];
    effect.offScreen = [...new Set([...effect.offScreen, ...before.flatMap((one) => one.effect?.offScreen ?? [])])];
    // a ref that waits is waited for by itself
    if (!effect.canvases.length && !effect.offScreen.length && before.some((one) => one.turn)) view.ctx.report('native-canvas', 'warning', 'This effect uses what a hook makes once its canvas can be drawn on, and which canvas that is cannot be told here: on a phone it may run too early. Let the hook give its canvas ref too.', effect.node);
  }
}

/** The function of a `ref` that asks the canvas it is given for its WebGL context there and then. */
export function askingRefOf(view: FileView, element: NodePath<t.JSXElement>): NodePath | null {
  const at = element.get('openingElement').get('attributes').find((one) => one.isJSXAttribute() && t.isJSXIdentifier(one.node.name, { name: 'ref' }));
  const value = at?.isJSXAttribute() ? at.get('value') : null;
  const ref = value && !Array.isArray(value) && value.isJSXExpressionContainer() ? value.get('expression') : null;
  if (!ref || Array.isArray(ref) || !ref.isExpression()) return null;
  // an object that holds a node calls nothing
  const { oracle, file } = view.ctx;
  const type = oracle.typeOfExpression(file, ref.node.loc);
  const named = t.isTSTypeReference(type) ? (t.isTSQualifiedName(type.typeName) ? type.typeName.right : type.typeName) : null;
  if (t.isTSTypeLiteral(type) || (t.isIdentifier(named) && /RefObject$/.test(named.name))) return null;
  const held = ref.isIdentifier() ? view.valueOf(ref.node.name, ref.scope) : null;
  if (t.isCallExpression(held) && /^(?:useRef|createRef)$/.test(t.isIdentifier(held.callee) ? held.callee.name : (memberName(held.callee) ?? ''))) return null;
  return reachOf(view.ctx.conversion).from(ref, view).some(drawsOnScreen) ? ref : null;
}

/**
 * The names a piece of code uses, itself or through the functions of its file, that can hold something it leaves for
 * another: refs, objects and variables, and a file of the author that it imports from. A number, a text and a function cannot.
 */
function sharedBy(view: FileView, code: NodePath, result: NodePath<t.VariableDeclarator> | null = null): ReadonlySet<Binding> {
  const found = new Set<Binding>();
  const seen = new Set<t.Node>();
  const queue: NodePath[] = [code];
  for (let next = queue.pop(); next; next = queue.pop()) {
    const root = next.node;
    if (seen.has(root)) continue;
    seen.add(root);
    const visit = (id: NodePath): void => {
      if (!id.isIdentifier()) return;
      const binding = id.scope.getBinding(id.node.name);
      if (!binding || binding.path.node === root || binding.path.findParent((p) => p.node === root)) return;
      if (binding.kind === 'module') {
        if (view.imported(id.node.name, id.scope)) found.add(firstImport(binding));
      } else if (binding.path.isFunctionDeclaration() || (binding.path.isVariableDeclarator() && isFunctionValue(binding.path.node.init))) queue.push(binding.path);
      else if (!binding.path.isClassDeclaration() && canHold(view, id, binding)) found.add(binding);
    };
    if (next.isReferencedIdentifier()) visit(next);
    next.traverse({ ReferencedIdentifier: visit });
  }
  if (result) for (const name of Object.keys(t.getBindingIdentifiers(result.node.id))) {
    const binding = result.scope.getBinding(name);
    if (binding) found.add(binding);
  }
  return found;
}

/** All that is imported by one statement stands for its file. */
function firstImport(binding: Binding): Binding {
  const statement = binding.path.parentPath;
  const [first] = statement?.isImportDeclaration() ? statement.node.specifiers : [];
  return (first && binding.scope.getBinding(first.local.name)) || binding;
}

const isFunctionValue = (init: t.Node | null | undefined): boolean => {
  if (!t.isExpression(init)) return false;
  const value = bare(init);
  return t.isFunction(value) || (t.isCallExpression(value) && t.isFunction(value.arguments[0]) && /^useCallback$/.test(t.isIdentifier(value.callee) ? value.callee.name : (memberName(value.callee) ?? '')));
};

const PLAIN = new Set(['TSStringKeyword', 'TSNumberKeyword', 'TSBooleanKeyword', 'TSBigIntKeyword', 'TSNullKeyword', 'TSUndefinedKeyword', 'TSVoidKeyword', 'TSLiteralType', 'TSTemplateLiteralType', 'TSFunctionType']);

function canHold(view: FileView, id: NodePath<t.Identifier>, binding: Binding): boolean {
  const { oracle, file } = view.ctx;
  const type = oracle.typeOfExpression(file, id.node.loc);
  const plain = (one: t.TSType): boolean => (t.isTSUnionType(one) ? one.types.every(plain) : t.isTSParenthesizedType(one) ? plain(one.typeAnnotation) : PLAIN.has(one.type) || (t.isTSTypeReference(one) && t.isIdentifier(one.typeName, { name: 'Dispatch' })));
  if (type && plain(type)) return binding.kind === 'let' && !binding.constant;
  // the second name of a useState only sets
  const { node } = binding.path;
  return !(t.isVariableDeclarator(node) && t.isArrayPattern(node.id) && node.id.elements[1] === binding.identifier);
}

/** The names an effect gets its canvases from: refs and values that hold one, read by it or by a function of the component that it calls. */
function canvasesOf(view: FileView, effect: NodePath): string[] {
  const found = new Map<string, Binding>();
  const seen = new Set<t.Node>();
  const queue: NodePath[] = [effect];
  for (let next = queue.pop(); next; next = queue.pop()) {
    if (seen.has(next.node)) continue;
    seen.add(next.node);
    const visit = (id: NodePath): void => {
      if (!id.isIdentifier()) return;
      const binding = id.scope.getBinding(id.node.name);
      // a name the effect can see and has not made itself
      if (!binding || effect.scope.getBinding(id.node.name) !== binding || binding.scope === effect.scope || binding.kind === 'module') return;
      if (holdsCanvas(view, id.node, binding)) found.set(id.node.name, binding);
      else if (binding.scope !== view.program.scope && (binding.path.isFunctionDeclaration() || binding.path.isVariableDeclarator())) queue.push(binding.path);
    };
    if (next.isReferencedIdentifier()) visit(next);
    next.traverse({ ReferencedIdentifier: visit });
  }
  return [...found.keys()];
}

function holdsCanvas(view: FileView, id: t.Node, binding: Binding): boolean {
  if (view.elements.some((e) => e.tag === 'canvas' && refersTo(e.scope.getBinding(binding.identifier.name), binding, attributeOf(e.node, 'ref')))) return true;
  const { oracle, file } = view.ctx;
  const type = oracle.typeOfExpression(file, id.loc);
  let is = false;
  if (type) t.traverseFast(type, (n) => void (is ||= t.isTSTypeReference(n) && t.isIdentifier(n.typeName, { name: 'HTMLCanvasElement' })));
  // a function that takes or gives a canvas holds none
  return is && !t.isTSFunctionType(type);
}

const refersTo = (there: Binding | undefined, binding: Binding, ref: t.JSXAttribute | undefined): boolean => there === binding && !!ref && t.isIdentifier(bare(valueOfAttribute(ref)), { name: binding.identifier.name });

/**
 * The prop an effect leaves early on (`if (!shared) return`), when it does so before anything else: what is after it is
 * only done when that is set, or for `if (shared) return` when it is not.
 */
export function leavesOn(effect: NodePath<t.CallExpression>): { name: string; set: boolean } | null {
  const [body] = effect.get('arguments');
  if (!body?.isFunction()) return null;
  const block = body.get('body');
  if (Array.isArray(block) || !block.isBlockStatement()) return null;
  for (const statement of block.get('body')) {
    if (statement.isVariableDeclaration()) continue;
    if (!statement.isIfStatement() || !leaves(statement.node.consequent)) return null;
    // any one of these is enough to leave
    const reasons = (test: t.Expression): t.Expression[] => (t.isLogicalExpression(test, { operator: '||' }) ? [...reasons(test.left), ...reasons(test.right)] : [test]);
    for (const reason of reasons(statement.node.test).map(bare)) {
      const isNot = t.isUnaryExpression(reason, { operator: '!' });
      const asked = isNot ? bare(reason.argument) : reason;
      if (t.isIdentifier(asked) && effect.scope.getBinding(asked.name)?.kind === 'param' && body.scope.getBinding(asked.name) === effect.scope.getBinding(asked.name)) return { name: asked.name, set: isNot };
    }
    return null;
  }
  return null;
}

const leaves = (s: t.Statement): boolean => t.isReturnStatement(s) || (t.isBlockStatement(s) && s.body.length === 1 && t.isReturnStatement(s.body[0]));
