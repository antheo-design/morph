import * as t from '@babel/types';
import type { AttrNode, ModuleIR } from '../../ir/model.js';
import { claimedParts, freeUiSdkName, renderElementOf, renderValueOf } from '../../ir/ui-sdk.js';

/**
 * UI SDK on Svelte (ir/ui-sdk): `createParts` from `@ui-sdk/svelte/primitive` makes the same parts, so a part stays a
 * part. `render={<button …/>}` becomes the part's `render` snippet, whose props the element spreads first, so its own
 * attributes win as in React (`mergeProps(slotProps, elementProps)`):
 *
 *   <MenuParts.Trigger intent={intentRef} onkeydown={mine}>
 *     {#snippet render({ props: triggerProps })}<button {...triggerProps} type="button" aria-expanded={open}>…</button>{/snippet}
 *   </MenuParts.Trigger>
 *
 * A handler for an event the slot's behaviour listens to (its `on` keys, and click for `press`) moves to the part: the
 * adapter runs it first and the slot's after it unless it called preventDefault(), React's order. On the element
 * Svelte would run it after the slot's (the slot listens on the element, Svelte delegates to the root). Its other
 * handlers stay on the element.
 */
export function prepareSvelteUiSdk(mod: ModuleIR): void {
  const taken = new Map<object, Set<string>>();
  for (const { comp, el, info, part } of claimedParts(mod)) {
    const renderParam = (local: string): t.ArrowFunctionExpression => {
      const param = t.objectPattern([t.objectProperty(t.identifier('props'), t.identifier(local))]);
      param.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral([t.tsPropertySignature(t.identifier('props'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsAnyKeyword()]))))]));
      return t.arrowFunctionExpression([param], t.nullLiteral());
    };
    // an element a render prop handed over (`render={root}`, a snippet): the render snippet renders it with the part's
    // props, which it spreads first on its element (see MarkupArg)
    const value = renderValueOf(el);
    if (value) {
      const names = taken.get(comp) ?? new Set<string>();
      taken.set(comp, names);
      const local = freeUiSdkName(mod, comp, `${part.slot.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}Props`, names);
      el.attrs = [...el.attrs.filter((a) => !(a.kind === 'expr' && a.name === 'render')), { kind: 'slotProp', name: 'render', children: [], uiSdkScope: local, uiSdkValue: value, render: renderParam(local) }];
      continue;
    }
    const element = renderElementOf(el);
    const render = el.attrs.find((a): a is Extract<AttrNode, { kind: 'slotProp' }> => a.kind === 'slotProp' && a.name === 'render');
    if (!element || !render) continue;
    const names = taken.get(comp) ?? new Set<string>();
    taken.set(comp, names);
    const local = freeUiSdkName(mod, comp, `${part.slot.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}Props`, names);
    render.uiSdkScope = local;
    render.render = renderParam(local);
    const spread: AttrNode = { kind: 'spread', expr: t.identifier(local), uiSdk: true };
    // the slot's own events (unknown: every bubbling event but focus and blur, whose element form Svelte rewrites)
    const handles = info.schema?.slots.get(part.slot)?.handles ?? null;
    const moves = (a: AttrNode): a is Extract<AttrNode, { kind: 'event' }> =>
      a.kind === 'event' && !a.capture && (handles ? handles.has(a.react.slice(2).toLowerCase()) : a.react !== 'onFocus' && a.react !== 'onBlur');
    const moved = element.attrs.filter(moves);
    element.attrs = [spread, ...element.attrs.filter((a) => !moves(a))];
    el.attrs = [...el.attrs.filter((a) => a !== render), ...moved.map((a): AttrNode => ({ ...a, name: a.react })), render];
  }
}
