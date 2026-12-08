import * as t from '@babel/types';
import type { AttrNode, ModuleIR } from '../../ir/model.js';
import { claimedParts, freeUiSdkName, renderElementOf, renderValueOf } from '../../ir/ui-sdk.js';

/** A part prop given a box over an element ref, or a value ref already a plain `{ current }` object: no ref-prop warning. */
export const UI_SDK_BOXES = new WeakSet<object>();

/**
 * UI SDK on Vue (ir/ui-sdk): `createParts` from `@ui-sdk/vue/primitive` makes the same parts, so a part stays a part.
 * `render={<button …/>}` becomes the part's `render` slot, whose props the element binds:
 *
 *   <MenuParts.Trigger :intent="intentRef">
 *     <template #render="{ props: triggerProps }">
 *       <button @click="toggle" v-bind="triggerProps" type="button" :aria-expanded="open">…</button>
 *     </template>
 *   </MenuParts.Trigger>
 *
 * React clones the element with `mergeProps(slotProps, elementProps)`: the element's attributes win, class names join,
 * styles merge with the element's winning, and the element's handler runs before the slot's (which skips an event the
 * element's handler prevented). Vue's `v-bind` merges by template order: the element's listeners are written before
 * it (run first), its other attributes after it (win). The adapter binds the part's ref itself (a vnode hook), so the
 * element keeps its own `ref`.
 */
export function prepareVueUiSdk(mod: ModuleIR): void {
  const taken = new Map<object, Set<string>>();
  for (const { comp, el, part } of claimedParts(mod)) {
    // an element ref given to the part (`inside={rootRef}`) is a Vue ref, which a template unwraps to the element: the
    // part is given a live `{ current }` box over it instead, as React gives it the ref object
    for (const a of el.attrs) {
      if (a.kind !== 'expr') continue;
      const id = a.expr;
      const name = t.isIdentifier(id) ? (comp.refs.get(id) ?? id.name) : null;
      const b = name ? comp.bindings.get(name) : undefined;
      if (!name || !b || b.refKind !== 'dom' || (b.kind !== 'ref' && b.kind !== 'hook')) continue;
      const read = t.identifier(name);
      comp.refs.set(read, name);
      const current = t.memberExpression(read, t.identifier('current'));
      a.expr = t.objectExpression([t.objectMethod('get', t.identifier('current'), [], t.blockStatement([t.returnStatement(current)]))]);
      UI_SDK_BOXES.add(a);
    }
    const names = taken.get(comp) ?? new Set<string>();
    taken.set(comp, names);
    // an element a render prop handed over (`render={root}`, a functional component): the render slot renders it with
    // the part's props, which it binds on its element (see MarkupArg; the adapter's vnode hooks bind the element)
    const value = renderValueOf(el);
    if (value) {
      const local = freeUiSdkName(mod, comp, `${part.slot.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}Props`, names);
      el.attrs = [...el.attrs.filter((a) => !(a.kind === 'expr' && a.name === 'render')), { kind: 'slotProp', name: 'render', children: [], uiSdkScope: local, uiSdkValue: value }];
      continue;
    }
    const element = renderElementOf(el);
    const render = el.attrs.find((a): a is Extract<AttrNode, { kind: 'slotProp' }> => a.kind === 'slotProp' && a.name === 'render');
    if (!element || !render) continue;
    const local = freeUiSdkName(mod, comp, `${part.slot.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}Props`, names);
    render.uiSdkScope = local;
    const spread: AttrNode = { kind: 'spread', expr: t.identifier(local), uiSdk: true };
    const events = element.attrs.filter((a) => a.kind === 'event');
    element.attrs = [...events, spread, ...element.attrs.filter((a) => a.kind !== 'event')];
  }
}
