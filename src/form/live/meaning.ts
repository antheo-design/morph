import * as t from '@babel/types';
import type { NameKind } from '../types.js';
import { id, member } from './tree.js';
import type { Typed } from './types.js';

/**
 * What a name written in a Vue script or template stands for in the form. Vue has two worlds: in a script a ref is an
 * object read through `.value`, in a template a ref held at the top level is read by its bare name; a reactive object and
 * the props are read through their members in both. Code is rewritten by asking what each name and member chain means
 * (code.ts), so the same table serves scripts, templates, composables and the options API.
 */
export type Meaning =
  /** the value itself, under its name in the form: a constant, a function, a prop taken out by name, an import */
  | { is: 'plain'; name: string }
  /** an expression that stands for the name: a member of a slot's props */
  | { is: 'value'; value: t.Expression }
  /** a ref object: `.value` is the place it holds; `path` for one kept in an object of the cell (`mouse.x.value`) */
  | { is: 'ref'; cell: Cell; path?: Key[] }
  /** a place in the state: the whole of a cell, or something inside it */
  | { is: 'place'; cell: Cell; path: Key[] }
  /**
   * an object known by its members: the props, a reactive object whose fields are cells, what a composable gave back. A
   * key that starts with `...` is no member: its value is spread, and holds members nobody here knows the names of
   */
  | { is: 'object'; what: string; members: Map<string, Meaning>; /** its own name in the form, when it is a value there too */ whole?: string }
  /** a function without arguments that stands for a value read anew each time: `enabled()` is `enabled` */
  | { is: 'getter'; value: t.Expression }
  /** `useAttrs()`, `$attrs` */
  | { is: 'attrs'; name: string }
  | { is: 'slots' }
  /** a slot asked for by name: the markup prop it is. `orText`: the parent may give a text in its place */
  | { is: 'slot'; prop: string; orText?: true }
  /** markup the template itself keeps under a name (`{#snippet row(item)}`) */
  | { is: 'snippet'; name: string }
  | { is: 'emit' }
  /** what `watch` gives back: calling it sets the box that ends the watcher */
  | { is: 'stop'; box: string }
  /** something Vue exports, or that exists in every Vue component without an import */
  | { is: 'api'; name: string }
  /** has no exact reading; any use is reported once, where it was declared */
  | { is: 'lost' };

/** A step into an object: a fixed name, or an expression. */
export type Key = string | t.Expression;

export interface Cell {
  /** its name in the form */
  name: string;
  /** an element and a box are read through `.current`, everything else by name */
  kind: NameKind;
  write:
    | { by: 'cell' }
    /** a writable computed or a model: writing calls this function of the component */
    | { by: 'call'; name: string }
    /** a ref in an object someone else gave (`menu.open.value`), under the members `at`: writing calls the function `name` that stands beside it there */
    | { by: 'member'; at: readonly string[]; name: string }
    /** a ref a composable was given, itself or under the members `at`: whoever gave it gives what sets it too, once `setter` asks for that (given.ts) */
    | { by: 'giver'; at: readonly string[]; setter(): t.Expression }
    /** why it cannot be written, for the message */
    | { by: 'nobody'; why: string };
  /** whether Vue notices a change made inside the value (`ref`, `reactive`), and not only a new value (`shallowRef`) */
  deep: boolean;
  /** state that holds an element of the page, this many members into the cell; what happens inside an element is not the component's state */
  element?: number;
  /** a `reactive` object: Vue never puts another one in its place, so whoever is given it sees every change */
  state?: true;
  /** why nothing says which parts of it are refs, when nothing does: `.value` on one could be either */
  vague?: string;
  /** a value, a ref or a function that gives the value, by its type (`MaybeRefOrGetter`) */
  either?: true;
  /** the type of what the ref holds, where a type says it */
  holding?: Typed;
  /** the elements of a list, which are none at all (null) until the first is there */
  noneYet?: true;
  /** an element ref kept in an object: the members that lead to it (`menu.trigger`) */
  within?: readonly string[];
  /** an element ref on a component: Vue puts the component there, and its element is `$el` */
  holds?: 'motion' | 'component';
}

/** The box of an element ref, or of a plain variable that changes: what is read through `.current`. */
export function boxOf(cell: Cell): t.Expression {
  return (cell.within ?? []).reduce<t.Expression>((o, key) => member(o, key), t.identifier(cell.name));
}

/** Whether a place is the whole of what a ref holds that someone else gives a setter for, and not something inside it. */
export function isSetAt({ write }: Cell, path: readonly Key[]): boolean {
  return (write.by === 'member' || write.by === 'giver') && path.length === write.at.length && write.at.every((key, i) => key === path[i]);
}

export function placeOf(cell: Cell): Meaning {
  return { is: 'place', cell, path: [] };
}

/** `menu.setOpen`, where `menu.open` is. */
export function memberSetter(holder: string, write: { at: readonly string[]; name: string }): t.Expression {
  return [...write.at.slice(0, -1), write.name].reduce<t.Expression>((o, k) => member(o, k), id(holder));
}
