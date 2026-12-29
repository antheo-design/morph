import type { Diagnostic, WebTarget } from '../types.js';
import type { FunctionIR, HookIR, ModuleIR, ScriptItem } from './model.js';

/**
 * React runs every layout effect of a commit before any passive one, each kind in source order. Vue, Svelte and Angular run
 * the effects of a component in the order it makes them. So the layout effects written below the first `useEffect`, or below
 * a custom hook (whose effects run where it is called), are made in front of it: `moved` goes before `before`.
 */
export function effectOrder(fn: FunctionIR): { before: ScriptItem; moved: ScriptItem[] } | null {
  const first = fn.items.findIndex((i) => (i.kind === 'effect' && i.phase === 'effect') || (i.kind === 'hook' && i.source === 'local'));
  const before = fn.items[first];
  const moved = before ? fn.items.slice(first + 1).filter((i) => i.kind === 'effect' && i.phase === 'layout') : [];
  return before && moved.length ? { before, moved } : null;
}

/** Puts the layout effects of a file's functions where they run in React's order. */
export function layoutEffectsFirst(mod: ModuleIR): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    const order = effectOrder(fn);
    if (!order) continue;
    const moved = new Set(order.moved);
    // a value kept after one of them stays where it is, after what is left above it
    for (const k of fn.keptMarkup ?? []) {
      if (k.kind !== 'value' || !k.after || !moved.has(k.after)) continue;
      k.after = fn.items.slice(0, fn.items.indexOf(k.after)).findLast((i) => !moved.has(i)) ?? null;
    }
    fn.items = fn.items.flatMap((i) => (moved.has(i) ? [] : i === order.before ? [...order.moved, i] : [i]));
  }
}

const NAMES: Record<WebTarget, string> = { vue: 'Vue', svelte: 'Svelte', angular: 'Angular' };

/** A custom hook that is passed over keeps its own layout effects where it is called: they now run after the moved ones. */
export function hooksPassedOver(mod: ModuleIR, hookOf: (name: string) => HookIR | null, target: WebTarget): Diagnostic[] {
  return [...mod.components, ...mod.hooks].flatMap((fn) => {
    const order = effectOrder(fn);
    if (!order) return [];
    return fn.items.slice(fn.items.indexOf(order.before), fn.items.indexOf(order.moved.at(-1)!)).flatMap((hook): Diagnostic[] => {
      if (hook.kind !== 'hook' || hook.source !== 'local') return [];
      const ir = hookOf(hook.hook);
      if (ir && !ir.items.some((i) => i.kind === 'effect' && i.phase === 'layout')) return [];
      const line = hook.call.loc?.start.line;
      return [{
        code: 'effect-order',
        severity: 'warning',
        message: `${hook.hook} is called before a useLayoutEffect of this component and ${ir ? 'has a layout effect of its own' : 'cannot be looked into'}. React runs the layout effects in source order before any useEffect; the ${NAMES[target]} output registers this component's layout effects ahead of its useEffects and custom hooks to match, so a layout effect inside ${hook.hook} now runs after this component's later ones.`,
        file: mod.file,
        ...(line ? { line } : {}),
        target,
      }];
    });
  });
}
