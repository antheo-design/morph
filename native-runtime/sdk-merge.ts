import type { ReactElement, Ref } from 'react';
import type { HostInstance } from 'react-native';
import { attach } from './element-ref';

type Props = Record<string, unknown>;

/** A part's own element: one that takes its props, or a function of them and of the part's state. */
export type RenderProp<State = object> = ReactElement | ((props: Record<string, any>, state: State) => ReactElement | null);

export function prevented(event: unknown): boolean {
  const heard = event as { isDefaultPrevented?(): boolean; defaultPrevented?: boolean } | null | undefined;
  return !!(heard?.isDefaultPrevented?.() ?? heard?.defaultPrevented);
}

/** Runs `first`, and then the handler that was there before, unless `first` prevented it. */
export function before(first: unknown, then: unknown): unknown {
  if (typeof first !== 'function') return then;
  if (typeof then !== 'function') return first;
  return (...args: unknown[]) => {
    const returned: unknown = (first as (...a: unknown[]) => unknown)(...args);
    if (!prevented(args[0])) (then as (...a: unknown[]) => unknown)(...args);
    return returned;
  };
}

/**
 * Props as one, as UI SDK joins them: a later value wins, handlers all run, the last one's first and as long as none
 * prevents the event, class names and styles add up, and every ref is given the element.
 */
export function mergeProps(...sources: (Props | undefined)[]): Record<string, any> {
  const result: Props = {};
  for (const source of sources) {
    for (const [name, value] of Object.entries(source ?? {})) {
      const earlier = result[name];
      if (value === undefined) continue;
      if (earlier === undefined) result[name] = value;
      else if (name === 'className') result[name] = `${String(earlier)} ${String(value)}`;
      else if (name === 'style' || name === 'textStyle') result[name] = stylesOf(earlier, value);
      else if (name === 'ref') result[name] = refsOf(earlier as Ref<HostInstance>, value as Ref<HostInstance>);
      else if (/^on[A-Z]/.test(name)) result[name] = before(value, earlier);
      else result[name] = value;
    }
  }
  return result;
}

/** Two styles as one, the second over the first, also when one of them asks what the element is in. */
export function stylesOf(under: unknown, over: unknown): unknown {
  if (under === undefined || over === undefined) return over ?? under;
  if (typeof under !== 'function' && typeof over !== 'function') return [under, over];
  const at = (style: unknown, state: unknown): unknown => (typeof style === 'function' ? (style as (state: unknown) => unknown)(state) : style);
  return (state: unknown) => [at(under, state), at(over, state)];
}

const joined = new WeakMap<object, WeakMap<object, Ref<HostInstance>>>();

/** One ref for two, the same one for the same two, so that React does not take the element away and give it again. */
export function refsOf(first: Ref<HostInstance> | undefined, second: Ref<HostInstance> | undefined): Ref<HostInstance> | undefined {
  if (!first || !second) return first ?? second;
  let inner = joined.get(first);
  if (!inner) joined.set(first, (inner = new WeakMap()));
  let both = inner.get(second);
  if (!both) {
    both = (node: HostInstance | null) => {
      if (!node) return undefined;
      const away = [attach(first, node), attach(second, node)];
      return () => away.forEach((leave) => leave());
    };
    inner.set(second, both);
  }
  return both;
}
