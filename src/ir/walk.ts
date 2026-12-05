import * as t from '@babel/types';

/**
 * The walkers over Babel nodes (and over IR records, which hold nodes by field) read and replace children by key:
 * `t.VISITOR_KEYS[node.type]` names the fields, which TypeScript cannot index on a union of node interfaces. These two
 * say what such a field holds without pretending to know more: a node, a list of nodes (with holes), anything else.
 */
export function childAt(holder: object, key: string): unknown {
  const value: unknown = Reflect.get(holder, key);
  return value;
}

/** Replaces what a node (or an IR record) holds under `key`. */
export function setChildAt(holder: object, key: string, value: unknown): void {
  Reflect.set(holder, key, value);
}

/** Whether a field's value is a Babel node (not a list, a string, a number or nothing). */
export function isNodeValue(value: unknown): value is t.Node {
  return t.isNode(value);
}
