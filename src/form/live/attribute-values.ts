import * as t from '@babel/types';
import { unwrap } from '../scope.js';
import { BOOLEAN_ATTRIBUTES } from './attributes.js';
import { parts, type Shape } from './shapes.js';

/** Attributes for which React writes `false` as a text too, so the value can stay as it is. */
const WRITTEN_OUT = /^(?:aria-.*|data-.*|contenteditable|draggable|spellcheck|value|focusable|autoreverse|externalresourcesrequired|preservealpha)$/i;

/**
 * The value of an attribute of an element as the form has it. Vue and Svelte leave an attribute out for null and undefined
 * alone and write every other value as a text, `target="false"` too; in the form, as in React, `false` and `true` leave it
 * out. So a value that can be one of the two is made the text it becomes.
 */
export function asWritten(name: string, value: t.Expression, shape: Shape, by: { framework: string; trust(message: string): void; took(node: t.Node): void }): t.Expression {
  if (BOOLEAN_ATTRIBUTES.has(name.toLowerCase()) || WRITTEN_OUT.test(name)) return value;
  const bare = unwrap(value);
  if (t.isBooleanLiteral(bare)) {
    by.took(bare);
    return t.stringLiteral(String(bare.value));
  }
  const all = parts(shape);
  // `external && '_blank'` gives what stands on its left when that is off
  if (all.some((p) => p.is === 'boolean') || (all.some((p) => p.is === 'unknown') && t.isLogicalExpression(bare, { operator: '&&' }))) {
    return t.optionalCallExpression(t.optionalMemberExpression(value, t.identifier('toString'), false, true), [], false);
  }
  if (all.some((p) => p.is === 'unknown')) by.trust(`The value of ${name} is taken to be a text, a number or nothing; ${by.framework} writes true and false as texts here, and the files do not say what it can be.`);
  return value;
}
