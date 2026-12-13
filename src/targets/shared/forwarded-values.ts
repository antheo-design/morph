import * as t from '@babel/types';
import type { ComponentIR } from '../../ir/model.js';

/**
 * Where a component's script code reads its forwarded ref as a value (`assignRef(forwardedRef, el)`, `forwardedRef.current`),
 * beyond the forms each target converts (`ref={forwardedRef}` in the markup, `useImperativeHandle(forwardedRef, …)`).
 * React hands the component a ref object or a callback there; a Vue or Svelte parent's ref reaches the component's
 * exposed handle or the element it binds, and no object or callback is passed in to write. Null when it reads none.
 */
export function forwardedRefRead(comp: ComponentIR): t.Node | null {
  const local = comp.forwardRef;
  if (!local) return null;
  let found: t.Node | null = null;
  for (const item of comp.items) {
    if (item.kind === 'handle' || item.kind === 'forward') continue;
    for (const value of Object.values(item)) {
      for (const root of Array.isArray(value) ? value : [value]) {
        if (found || !t.isNode(root)) continue;
        t.traverseFast(root, (n) => {
          if (!found && t.isIdentifier(n) && comp.refs.get(n) === local) found = n;
        });
      }
    }
  }
  return found;
}

/** `Children.map(…)`, `React.Children.toArray(…)`: a call of React's Children tools. */
function reactChildrenCall(callee: t.Node): boolean {
  if (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) return false;
  const object = callee.object;
  return t.isIdentifier(object, { name: 'Children' }) || ((t.isMemberExpression(object) || t.isOptionalMemberExpression(object)) && t.isIdentifier(object.property, { name: 'Children' }));
}

/**
 * Where a component's script code hands its children to a function (`labelFrom(children, textValue)`): React passes the
 * string or element it was given; a Vue component's children are a slot and a Svelte component's a snippet, so the
 * function sees something else. Null when it hands them to none.
 */
export function childrenPassedOn(comp: ComponentIR, local: string): t.Node | null {
  let found: t.Node | null = null;
  for (const item of comp.items) {
    for (const value of Object.values(item)) {
      for (const root of Array.isArray(value) ? value : [value]) {
        if (found || !t.isNode(root)) continue;
        t.traverseFast(root, (n) => {
          if (found || !(t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n))) return;
          // React's own Children tools have their own rule (Vue writes them over the slot's nodes, `react-runtime` elsewhere)
          if (reactChildrenCall(n.callee)) return;
          const arg = n.arguments.find((a) => t.isIdentifier(a) && comp.refs.get(a) === local);
          if (arg) found = arg;
        });
      }
    }
  }
  return found;
}
