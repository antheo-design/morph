import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeConversion } from '../plan.js';
import { bare, viewOf, type FileView } from '../elements/file.js';
import { memberName } from '../elements/nodes.js';
import { browserName } from '../browser/names.js';

/** Which code asks a canvas for a drawing context, and what for: itself, or through a function, a hook or a class it uses, in any file. */

export interface ContextCall {
  node: t.CallExpression | t.OptionalCallExpression;
  view: FileView;
  /** `2d`, `webgl2`; null when only running the code says it */
  kind: string | null;
  /** its canvas is made by code and is on no screen */
  detached: boolean;
}

/** Whether a call asks for WebGL, or may. */
export const mayBeWebGL = (call: ContextCall): boolean => call.kind === null || /^(?:experimental-)?webgl2?$/.test(call.kind);

/** `document.createElement('canvas')` or `new OffscreenCanvas(w, h)`. */
export function makesCanvas(path: NodePath, node: t.Node | null | undefined): boolean {
  if (!node || !t.isExpression(node)) return false;
  const value = bare(node);
  if (t.isConditionalExpression(value)) return makesCanvas(path, value.consequent) || makesCanvas(path, value.alternate);
  if (t.isLogicalExpression(value)) return makesCanvas(path, value.left) || makesCanvas(path, value.right);
  if (t.isAssignmentExpression(value)) return makesCanvas(path, value.right);
  if (t.isNewExpression(value)) return browserName(path, value.callee) === 'OffscreenCanvas';
  return t.isCallExpression(value) && browserName(path, value.callee) === 'document.createElement' && t.isStringLiteral(value.arguments[0], { value: 'canvas' });
}

/** Whether what `getContext` is called on was made by code: a name or a field that holds such a canvas. */
function isDetached(path: NodePath, on: t.Expression): boolean {
  const canvas = bare(on);
  if (makesCanvas(path, canvas)) return true;
  if (t.isIdentifier(canvas)) {
    const binding = path.scope.getBinding(canvas.name);
    const declared = binding?.path.node;
    if (t.isVariableDeclarator(declared) && makesCanvas(path, declared.init)) return true;
    return !!binding?.constantViolations.some((v) => v.isAssignmentExpression() && makesCanvas(v, v.node.right));
  }
  const field = memberName(canvas);
  if (field === null || !(t.isMemberExpression(canvas) || t.isOptionalMemberExpression(canvas)) || !t.isThisExpression(canvas.object)) return false;
  const owner = path.findParent((p) => p.isClass());
  let made = false;
  owner?.traverse({
    ClassProperty: (p) => void (made ||= t.isIdentifier(p.node.key, { name: field }) && makesCanvas(p, p.node.value)),
    AssignmentExpression: (p) => void (made ||= t.isMemberExpression(p.node.left) && t.isThisExpression(p.node.left.object) && memberName(p.node.left) === field && makesCanvas(p, p.node.right)),
  });
  return made;
}

/** Whether a context is that of a canvas on the screen, for sure: a name that only ever holds one. */
export function isOfScreen(path: NodePath, context: t.Expression, depth = 0): boolean {
  const value = bare(context);
  if (t.isIdentifier(value)) {
    const binding = path.scope.getBinding(value.name);
    const made = binding?.path.node;
    if (!binding || depth > 4 || !t.isVariableDeclarator(made) || !t.isIdentifier(made.id)) return false;
    const given = [...(made.init ? [{ at: binding.path as NodePath, to: made.init }] : []), ...binding.constantViolations.flatMap((one) => (one.isAssignmentExpression() ? [{ at: one as NodePath, to: one.node.right }] : []))].filter(({ to }) => !t.isNullLiteral(bare(to)));
    return given.length > 0 && given.every(({ at, to }) => isOfScreen(at, to, depth + 1));
  }
  if (!(t.isCallExpression(value) || t.isOptionalCallExpression(value)) || !(t.isMemberExpression(value.callee) || t.isOptionalMemberExpression(value.callee)) || memberName(value.callee) !== 'getContext') return false;
  const canvas = bare(value.callee.object);
  const held = t.isIdentifier(canvas) ? path.scope.getBinding(canvas.name) : null;
  const from = t.isIdentifier(canvas) && t.isVariableDeclarator(held?.path.node) ? held.path.node.init : canvas;
  // what a ref holds is an element that React has put there
  return !!from && memberName(bare(from)) === 'current' && !isDetached(path, canvas);
}

interface Direct {
  calls: ContextCall[];
  uses: { path: NodePath; view: FileView }[];
}

/** Follows code from file to file. Built once for a conversion, from the trees before any pass changes them. */
export class Reach {
  private readonly known = new Map<t.Node, Direct>();

  /** Every context that running this code may ask for. */
  from(path: NodePath, view: FileView): ContextCall[] {
    const seen = new Set<t.Node>();
    const calls: ContextCall[] = [];
    const queue = [{ path, view }];
    for (let next = queue.pop(); next; next = queue.pop()) {
      if (seen.has(next.path.node)) continue;
      seen.add(next.path.node);
      const { calls: own, uses } = this.direct(next.path, next.view);
      calls.push(...own);
      queue.push(...uses);
    }
    return [...new Map(calls.map((call) => [call.node, call])).values()];
  }

  private direct(path: NodePath, view: FileView): Direct {
    let found = this.known.get(path.node);
    if (found) return found;
    found = { calls: [], uses: [] };
    this.known.set(path.node, found);
    const { calls, uses } = found;
    const root = path.node;
    const visit = (id: NodePath): void => {
      if (!id.isIdentifier()) return;
      const { name } = id.node;
      const binding = id.scope.getBinding(name);
      if (!binding || binding.path.node === root || binding.path.findParent((p) => p.node === root)) return;
      if (binding.kind === 'module') {
        const from = view.imported(name, id.scope);
        const other = from ? from.view.program.scope.getBinding(from.exported) : undefined;
        if (from && other) uses.push({ path: other.path, view: from.view });
      } else if (binding.path.isFunctionDeclaration() || binding.path.isClassDeclaration() || (binding.path.isVariableDeclarator() && binding.path.node.init)) uses.push({ path: binding.path, view });
    };
    // `useEffect(start, [])`: a name is all there is
    if (path.isReferencedIdentifier()) visit(path);
    path.traverse({
      'CallExpression|OptionalCallExpression'(call: NodePath) {
        const { node } = call;
        if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return;
        if (memberName(node.callee) !== 'getContext' || !(t.isMemberExpression(node.callee) || t.isOptionalMemberExpression(node.callee))) return;
        const { object } = node.callee;
        const [kind] = node.arguments;
        // `getContext` is the name of other things too, and those take no word
        if (!kind || !t.isExpression(object)) return;
        const word = t.isExpression(kind) ? bare(kind) : null;
        calls.push({ node, view, kind: t.isStringLiteral(word) ? word.value : null, detached: isDetached(call, object) });
      },
      ReferencedIdentifier: visit,
    });
    return found;
  }
}

const reaches = new WeakMap<NativeConversion, Reach>();
export function reachOf(conversion: NativeConversion): Reach {
  let reach = reaches.get(conversion);
  if (!reach) reaches.set(conversion, (reach = new Reach()));
  return reach;
}

/** Whether any file of a conversion asks a canvas for a context. */
export const asksForContexts = (conversion: NativeConversion): boolean => [...conversion.files.values()].some((file) => /\bgetContext\b/.test(file.code));

/** Every call of the conversion, for a canvas whose own code cannot be told. */
export function everyCall(conversion: NativeConversion): ContextCall[] {
  return [...conversion.files.values()].filter((file) => /\bgetContext\b/.test(file.code)).flatMap((file) => reachOf(conversion).from(viewOf(file).program, viewOf(file)));
}
