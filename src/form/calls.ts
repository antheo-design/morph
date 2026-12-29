import * as t from '@babel/types';

/**
 * Neutral calls for what another framework does by itself and React has no expression for. They stand beside `$write`,
 * `$latest` and `$markup` (names.ts). A reader uses one only where the plain expression would mean something else in
 * React, so a call here is never decoration: whoever reads the form has to know it or stop.
 */
export const CALLS = {
  /**
   * `$text(x)`: the text Vue shows for a value: nothing for null and undefined, `true` and `false` as words, JSON for a
   * plain object or list. Left out when the value is known to be a string or a number, which every framework shows alike.
   */
  text: '$text',
  /** `$class(a, b)`: class names from strings, lists and objects (`{ on: isOn }`), joined with spaces, falsy ones left out */
  class: '$class',
  /** `$style(a, b)`: one style from strings, objects and lists of them; a later declaration wins */
  style: '$style',
  /**
   * `$merge(attrs)`, the value of a spread: its class names are joined with the element's and its style with the
   * element's, in the order they are written (of two styles for one property the later wins), and handlers of one event
   * all run; anything else is replaced as by a plain spread.
   */
  merge: '$merge',
  /**
   * `$initial(x)`, in what a hook is given or a context provides: the value when the component was set up. Those places are
   * otherwise live: the receiver sees each new value.
   */
  initial: '$initial',
  /** `$cell(name)`: the cell itself, handed to code that may write it */
  cell: '$cell',
  /** `$afterView(fn?)`: runs `fn` once the page shows every write made so far; a promise of that moment */
  afterView: '$afterView',
  /** `$composing(event)`: whether an input method is still composing the text of this input event */
  composing: '$composing',
  /** `$looseEqual(a, b)`: equal as form values are in Vue: by content for lists, objects and dates, else as text */
  looseEqual: '$looseEqual',
  /** `$looseNumber(text)`: the number the text starts with, or the text itself when it starts with none */
  looseNumber: '$looseNumber',
  /** `$items(x)`: what a Vue `v-for` goes through: a list's or iterable's items, an object's values, 1 to n, nothing for null */
  items: '$items',
} as const;

export type NeutralCall = keyof typeof CALLS;

export function neutral(call: NeutralCall, ...args: t.Expression[]): t.CallExpression {
  return t.callExpression(t.identifier(CALLS[call]), args);
}

/** The arguments of a neutral call, or null when the node is anything else. */
export function asNeutral(node: t.Node | null | undefined, call: NeutralCall): t.Expression[] | null {
  if (!t.isCallExpression(node) || !t.isIdentifier(node.callee, { name: CALLS[call] })) return null;
  return node.arguments.filter((a): a is t.Expression => t.isExpression(a));
}
