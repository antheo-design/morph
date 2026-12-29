import type { Place } from './types.js';

/** What a list of running instances must answer to get their places. */
export interface Standing<T> {
  component: (instance: T) => string;
  /** the instance it was made in, or null for the root */
  parent: (instance: T) => T | null;
  /**
   * Which of two children of one parent stands first in the page: below zero for the first. Instances are made in the
   * order of the tree, but a list that was sorted since stands in another order than it was made in.
   */
  order: (a: T, b: T) => number;
}

/** The place of every instance (types.ts). An instance whose parent is not in the list is left out. */
export function placesOf<T>(instances: readonly T[], standing: Standing<T>): Map<T, Place> {
  const children = new Map<T | null, T[]>();
  for (const instance of instances) {
    const parent = standing.parent(instance);
    const beside = children.get(parent);
    if (beside) beside.push(instance);
    else children.set(parent, [instance]);
  }
  const places = new Map<T, Place>();
  const [root] = children.get(null) ?? [];
  if (root === undefined) return places;
  places.set(root, []);
  const todo: T[] = [root];
  for (let parent = todo.pop(); parent !== undefined; parent = todo.pop()) {
    const place = places.get(parent) as Place;
    const counts = new Map<string, number>();
    for (const child of [...(children.get(parent) ?? [])].sort(standing.order)) {
      const component = standing.component(child);
      const before = counts.get(component) ?? 0;
      counts.set(component, before + 1);
      places.set(child, [...place, [component, before]]);
      todo.push(child);
    }
  }
  return places;
}

/** One text for a place, to look instances up by. */
export const placeKey = (place: Place): string => JSON.stringify(place);

/** A place for people: `Menu › MenuItem 3`, counted from one; the root is `the component itself`. */
export const placeText = (place: Place): string =>
  place.length === 0 ? 'the component itself' : place.map(([component, before]) => (before === 0 ? component : `${component} ${before + 1}`)).join(' › ');

/**
 * Which state in the source a packed cell belongs to: `Component/cell`, or `useHook/cell`. A hook's cell is packed as
 * `useList/items`, or `useList 2/items` for the second call, and belongs to the hook wherever it is called.
 */
export const sourceCell = (component: string, name: string): string => (name.includes('/') ? name.replace(/^(\S+)( \d+)?\//, '$1/') : `${component}/${name}`);
