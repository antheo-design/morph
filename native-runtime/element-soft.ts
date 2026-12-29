import type { HostInstance } from 'react-native';

/** The views that something around them draws the `filter` of, which no style tells: on iOS a view of SwiftUI (skin-filter). */
const soft = new WeakMap<HostInstance, (filter: string | null) => void>();

export const beSoft = (view: HostInstance, tell: (filter: string | null) => void): void => void soft.set(view, tell);

/** Whether something is there to be told the filter of an element. */
export const isSoft = (view: object): boolean => soft.has(view as HostInstance);

/** Says what code writes to the filter of an element, where something is there to hear it. */
export function tellFilter(view: HostInstance, filter: string | null): boolean {
  const tell = soft.get(view);
  tell?.(filter);
  return !!tell;
}
