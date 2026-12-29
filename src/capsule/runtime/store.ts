import { CAPSULE_FORMAT, CAPSULE_VERSION, type Capsule, type CapsuleLeft, type Place } from '../types.js';
import { differences } from '../compare.js';
import { placeKey, placesOf, sourceCell } from '../place.js';
import { packer, unpacker, type PackOptions } from '../values.js';

/**
 * What an instrumented component talks to while it runs. One of these per page script; the adapters beside this file
 * (react.ts, vue.ts, svelte.ts, angular.ts) say how an instance finds the one it stands in and when it comes and goes.
 *
 * Opening a capsule has three moments. While the components are made, each state cell takes its packed value as its first
 * value, so nothing is ever shown with another one. Then the effects of a new component run, as they do for any component
 * that starts. Then value refs get their packed values, and so do the cells that an effect has just set back to where a
 * new component begins (`resets`, found in the source by instrument/resets.ts).
 */
export interface Cell {
  read: () => unknown;
  /** sets it from outside, as an event handler would; null for one only its own actions can change */
  write: ((value: unknown) => void) | null;
}

export interface Instance {
  component: string;
  parent: Instance | null;
  /** its place when it was made, by which it finds its values in a capsule that is being opened */
  made: Place;
  /** how many children of each name were made so far */
  children: Map<string, number>;
  cells: Map<string, Cell>;
  /** how often each hook was called in this pass over the component */
  hooks: Map<string, number>;
  /** the first node it shows, when the framework can say: gives the order of a list that was sorted since */
  node: (() => Node | null) | null;
  /** taken from the capsule for it; null when there was nothing */
  values: Map<string, unknown> | null;
}

interface Opening {
  values: Map<string, Map<string, unknown>>;
  taken: Set<string>;
  opened: Set<Instance>;
}

let opening: Opening | null = null;
/** the component whose setup code runs now: hooks called from it put their cells there */
let current: Instance | null = null;
const standing = new Set<Instance>();

/** Makes the record of an instance. It counts for packing only once it `stands`. */
export function enter(component: string, parent: Instance | null): Instance {
  let made: Place = [];
  if (parent) {
    const before = parent.children.get(component) ?? 0;
    parent.children.set(component, before + 1);
    made = [...parent.made, [component, before]];
  }
  const instance: Instance = { component, parent, made, children: new Map(), cells: new Map(), hooks: new Map(), node: null, values: null };
  const key = placeKey(made);
  const values = opening?.values.get(key);
  // a second instance in the same place is a new one that took the first one's: it starts fresh
  if (opening && values && !opening.taken.has(key)) {
    opening.taken.add(key);
    opening.opened.add(instance);
    instance.values = values;
  }
  return begin(instance);
}

/** Its setup code, or in React its render, starts now. */
export function begin(instance: Instance): Instance {
  current = instance;
  instance.hooks.clear();
  return instance;
}

export const stand = (instance: Instance): void => void standing.add(instance);
export const leave = (instance: Instance): void => void standing.delete(instance);

/** Where a component or hook keeps its cells. */
export interface Scope {
  /** The value a state cell starts with. `start` works out the component's own, and is not run when it is not needed. */
  first: (cell: string, start: () => unknown) => unknown;
  /** Says how to read and set a cell. Called again whenever the way changes (each render in React). */
  cell: (cell: string, read: () => unknown, write?: ((value: unknown) => void) | null) => void;
}

export function scopeOf(instance: Instance, prefix = ''): Scope {
  return {
    first: (cell, start) => (instance.values?.has(prefix + cell) ? instance.values.get(prefix + cell) : start()),
    cell: (cell, read, write = null) => void instance.cells.set(prefix + cell, { read, write }),
  };
}

const NOWHERE: Scope = { first: (_, start) => start(), cell: () => {} };

/**
 * The cells of a hook belong to the component that called it. Which call it is, is counted by the hook's name, since a
 * converted component calls the same hooks in the same order. Outside of a component (a test, a plain call) it keeps nothing.
 */
export function hookScope(hook: string): Scope {
  if (!current) return NOWHERE;
  const nth = (current.hooks.get(hook) ?? 0) + 1;
  current.hooks.set(hook, nth);
  return scopeOf(current, nth === 1 ? `${hook}/` : `${hook} ${nth}/`);
}

export interface Packing {
  root: string;
  time: number;
  unwrap?: PackOptions['unwrap'];
  /** the instances in the order of the page, when the framework knows it better than the nodes do */
  order?: (a: Instance, b: Instance) => number;
}

/** Packs every instance that stands. What the page itself holds is added by the caller (page.ts). */
export function packState({ root, time, unwrap, order = byNode }: Packing): Capsule {
  const { things, pack } = packer({ unwrap });
  const left: CapsuleLeft[] = [];
  const instances: Capsule['instances'] = [];
  const places = placesOf([...standing], { component: (i) => i.component, parent: (i) => i.parent, order });
  for (const [instance, place] of places) {
    const cells: Capsule['instances'][number]['cells'] = [];
    for (const [name, cell] of instance.cells) {
      const packed = pack(cell.read());
      if ('value' in packed) cells.push([name, packed.value]);
      else left.push({ place, name, ...packed.left });
    }
    instances.push({ place, component: instance.component, cells });
  }
  return { format: CAPSULE_FORMAT, version: CAPSULE_VERSION, time, root, instances, elements: [], things, left };
}

function byNode(a: Instance, b: Instance): number {
  const [x, y] = [a.node?.(), b.node?.()];
  if (!x || !y || x === y) return 0;
  // 4: b follows a; 2: b comes before it
  const position = x.compareDocumentPosition(y);
  return position & 4 ? -1 : position & 2 ? 1 : 0;
}

/** From now until `opened`, components that are made take their values from this capsule. It must have been checked. */
export function openState(capsule: Capsule): void {
  const value = unpacker(capsule.things);
  opening = {
    values: new Map(capsule.instances.map(({ place, cells }) => [placeKey(place), new Map(cells.map(([name, packed]) => [name, value(packed)]))])),
    taken: new Set(),
    opened: new Set(),
  };
}

/**
 * After the components stand and their first effects have run: gives the rest back and closes the capsule. `resets` are
 * the cells an effect sets when a component starts, as `Component/cell` or `useHook/cell`; `boxes` the value refs. The
 * answer names what found no place.
 */
export function opened(resets: ReadonlySet<string>, boxes: ReadonlySet<string>): CapsuleLeft[] {
  const left: CapsuleLeft[] = [];
  const done = opening;
  opening = null;
  if (!done) return left;
  const places = new Map([...done.opened].map((instance) => [placeKey(instance.made), instance]));
  for (const [key, values] of done.values) {
    const instance = places.get(key);
    const place = JSON.parse(key) as Place;
    if (!instance) {
      for (const name of values.keys()) left.push({ place, name, at: '', why: 'the component it belongs to is not shown here' });
      continue;
    }
    for (const [name, value] of values) {
      const cell = instance.cells.get(name);
      const id = sourceCell(instance.component, name);
      if (!cell) left.push({ place, name, at: '', why: 'this version has no such state' });
      else if ((boxes.has(id) || resets.has(id)) && !Object.is(cell.read(), value)) cell.write?.(value);
    }
    instance.values = null;
  }
  return left;
}

/** Why a reducer's state does not follow; the one that asked may start the component again with the capsule. */
export const ONLY_ACTIONS = 'only its own actions change it';

/**
 * Brings the running component a step closer to a capsule, by setting what differs as an event handler would. Whoever calls
 * it lets the framework work and calls again, because setting one cell may show components that have cells of their own,
 * or run an effect that sets another. `set` is false when nothing was left to set; `stuck` names what cannot be.
 */
export function follow(capsule: Capsule, packing: Packing): { set: boolean; stuck: CapsuleLeft[] } {
  const now = packState(packing);
  const standingAt = new Map([...placesOf([...standing], { component: (i) => i.component, parent: (i) => i.parent, order: packing.order ?? byNode })].map(([instance, place]) => [placeKey(place), instance]));
  const value = unpacker(capsule.things);
  const stuck: CapsuleLeft[] = [];
  let set = false;
  for (const { place, name, value: packed } of differences(now, capsule)) {
    const instance = standingAt.get(placeKey(place));
    const cell = instance?.cells.get(name);
    if (cell?.write) {
      cell.write(value(packed));
      set = true;
    } else {
      stuck.push({ place, name, at: '', why: !instance ? 'the component it belongs to is not shown here' : cell ? ONLY_ACTIONS : 'this version has no such state' });
    }
  }
  return { set, stuck };
}

/** Forgets everything: for the page script that is about to be replaced. */
export function reset(): void {
  opening = null;
  current = null;
  standing.clear();
}
