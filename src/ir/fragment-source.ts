import type * as t from '@babel/types';
import type { FragmentDef } from './model.js';

/**
 * M4. The function a render helper was lowered from (the module's copy when its names were renamed), by its
 * FragmentDef. Kept beside the IR, not on it: code that walks a component's IR reads every value of a fragment, and
 * the source would show it names it never saw before. A target that draws a helper the template cannot repeat (a
 * tree: `renderNode(node)` calling `renderNode(child)`) writes it from this source, as a function that draws.
 */
const sources = new WeakMap<FragmentDef, t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>();

export function setFragmentSource(def: FragmentDef, fn: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration): void {
  sources.set(def, fn);
}

export function fragmentSource(def: FragmentDef): t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration | undefined {
  return sources.get(def);
}
