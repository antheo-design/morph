import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeName, valueOfAttribute, viewOf } from '../elements/file.js';
import type { NativeContext } from '../plan.js';

/**
 * Says where `controls.start(event)` is called from outside the element it drags. The gesture of an element hears the
 * touches on it and on what is in it; one that comes down elsewhere never reaches it.
 */
export function reportHandles(ctx: NativeContext): void {
  const view = viewOf(ctx);
  const dragged = new Map<Binding, t.JSXElement[]>();
  for (const { node, scope } of view.elements) {
    const controls = node.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && attributeName(a) === 'dragControls');
    const value = controls ? valueOfAttribute(controls) : null;
    const binding = t.isIdentifier(value) ? scope.getBinding(value.name) : undefined;
    if (binding) dragged.set(binding, [...(dragged.get(binding) ?? []), node]);
  }
  if (!dragged.size) return;
  view.program.traverse({
    CallExpression(path) {
      const { callee } = path.node;
      if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.object) || !t.isIdentifier(callee.property, { name: 'start' })) return;
      const binding = path.scope.getBinding(callee.object.name);
      const elements = binding ? dragged.get(binding) : undefined;
      if (!elements) return;
      const outside = handlesOf(path).filter((handle) => !handle.findParent((p) => elements.some((element) => element === p.node)));
      for (const handle of outside) ctx.report('native-drag', 'warning', `${callee.object.name}.start is called from an element outside the one it drags, and a touch there never reaches the gesture: put the handle inside the dragged element.`, handle.node);
    },
  });
}

/** The elements whose handlers make a call: the one it is written in, or those that are given the function it is in. */
function handlesOf(path: NodePath): NodePath<t.JSXElement>[] {
  const written = path.findParent((p) => p.isJSXElement() || p.isFunctionDeclaration() || (p.isVariableDeclarator() && t.isFunction(p.node.init)));
  if (!written) return [];
  if (written.isJSXElement()) return [written];
  const { id } = written.node as t.FunctionDeclaration | t.VariableDeclarator;
  const outer: Scope | undefined = written.parentPath?.scope;
  const uses = t.isIdentifier(id) ? (outer?.getBinding(id.name)?.referencePaths ?? []) : [];
  return uses.flatMap((use) => {
    const attribute = use.findParent((p) => p.isJSXAttribute());
    const element = attribute?.findParent((p) => p.isJSXElement());
    return element?.isJSXElement() ? [element] : [];
  });
}
