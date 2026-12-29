import * as t from '@babel/types';

/** The roles React Native 0.88 has (its `Role` type; a test compares the two). */
export const ROLES = [
  'alert', 'alertdialog', 'application', 'article', 'banner', 'button', 'cell', 'checkbox', 'columnheader', 'combobox', 'complementary', 'contentinfo',
  'definition', 'dialog', 'directory', 'document', 'feed', 'figure', 'form', 'grid', 'group', 'heading', 'img', 'link', 'list', 'listitem', 'log', 'main',
  'marquee', 'math', 'menu', 'menubar', 'menuitem', 'meter', 'navigation', 'none', 'note', 'option', 'presentation', 'progressbar', 'radio', 'radiogroup',
  'region', 'row', 'rowgroup', 'rowheader', 'scrollbar', 'searchbox', 'separator', 'slider', 'spinbutton', 'status', 'summary', 'switch', 'tab', 'table',
  'tablist', 'tabpanel', 'term', 'timer', 'toolbar', 'tooltip', 'tree', 'treegrid', 'treeitem',
] as const;
export type Role = (typeof ROLES)[number];

const NEAREST: Readonly<Record<string, Role>> = { gridcell: 'cell', image: 'img', listbox: 'list', menuitemcheckbox: 'menuitem', menuitemradio: 'menuitem', search: 'group' };

/** An ARIA role as React Native has it: the same, the nearest, or null for none. */
export function nativeRole(role: string): Role | null {
  return ROLES.find((r) => r === role) ?? NEAREST[role] ?? null;
}

/** What an ARIA attribute is on a phone: a prop, with its value as that prop takes it. */
export type AriaRule =
  /** a true or false, which the web also writes as a word */
  | { prop: string; value: 'boolean' }
  | { prop: string; value: 'number' }
  | { prop: string; value: 'same' }
  /** `mixed` counts too */
  | { prop: string; value: 'checked' }
  /** any value but `false` is on (`aria-current="page"`) */
  | { prop: string; value: 'any' };

export const ARIA: ReadonlyMap<string, AriaRule> = new Map<string, AriaRule>([
  ['aria-label', { prop: 'aria-label', value: 'same' }],
  ['aria-labelledby', { prop: 'aria-labelledby', value: 'same' }],
  ['aria-live', { prop: 'aria-live', value: 'same' }],
  ['aria-valuetext', { prop: 'aria-valuetext', value: 'same' }],
  ['aria-roledescription', { prop: 'accessibilityHint', value: 'same' }],
  ['aria-valuemin', { prop: 'aria-valuemin', value: 'number' }],
  ['aria-valuemax', { prop: 'aria-valuemax', value: 'number' }],
  ['aria-valuenow', { prop: 'aria-valuenow', value: 'number' }],
  ['aria-modal', { prop: 'aria-modal', value: 'boolean' }],
  ['aria-hidden', { prop: 'aria-hidden', value: 'boolean' }],
  ['aria-busy', { prop: 'aria-busy', value: 'boolean' }],
  ['aria-disabled', { prop: 'aria-disabled', value: 'boolean' }],
  ['aria-expanded', { prop: 'aria-expanded', value: 'boolean' }],
  ['aria-selected', { prop: 'aria-selected', value: 'boolean' }],
  ['aria-checked', { prop: 'aria-checked', value: 'checked' }],
  // a phone has no pressed state and no "current": both are read out as selected
  ['aria-pressed', { prop: 'aria-selected', value: 'checked' }],
  ['aria-current', { prop: 'aria-selected', value: 'any' }],
]);

/**
 * ARIA that says how elements belong together or what keys do. A phone's screen readers follow the order of the screen
 * and have no keys, so these say nothing there.
 */
export const ARIA_WITHOUT_USE: ReadonlySet<string> = new Set([
  'aria-controls', 'aria-owns', 'aria-haspopup', 'aria-activedescendant', 'aria-autocomplete', 'aria-atomic', 'aria-relevant', 'aria-orientation', 'aria-level', 'aria-setsize', 'aria-posinset',
  'aria-colcount', 'aria-colindex', 'aria-colspan', 'aria-rowcount', 'aria-rowindex', 'aria-rowspan', 'aria-sort', 'aria-keyshortcuts', 'aria-flowto', 'aria-multiline', 'aria-multiselectable',
  'aria-required', 'aria-readonly', 'aria-placeholder', 'aria-details', 'aria-braillelabel', 'aria-brailleroledescription', 'aria-dropeffect', 'aria-grabbed',
]);

/** An ARIA value as its prop takes it. A literal is written out; anything else is compared or converted when it runs. */
export function ariaValue(rule: AriaRule, value: t.Expression, kind: 'boolean' | 'maybe'): t.Expression {
  const word = t.isStringLiteral(value) ? value.value : null;
  switch (rule.value) {
    case 'same':
      return value;
    case 'number':
      return word !== null ? t.numericLiteral(Number(word)) : value;
    case 'any':
      if (word !== null) return t.booleanLiteral(word !== 'false');
      if (t.isConditionalExpression(value)) return t.conditionalExpression(value.test, ariaValue(rule, value.consequent, kind), ariaValue(rule, value.alternate, kind));
      return simplified(value) ?? t.unaryExpression('!', t.unaryExpression('!', value));
    case 'checked':
    case 'boolean':
      if (word !== null) return word === 'mixed' && rule.value === 'checked' && rule.prop === 'aria-checked' ? value : t.booleanLiteral(word !== 'false');
      return kind === 'boolean' ? value : (simplified(value) ?? t.binaryExpression('===', t.callExpression(t.identifier('String'), [value]), t.stringLiteral('true')));
  }
}

/** Values that are on or off already: `open`, `!open`, `a === b`, `undefined`. */
function simplified(value: t.Expression): t.Expression | null {
  if (t.isBooleanLiteral(value) || t.isIdentifier(value, { name: 'undefined' }) || t.isUnaryExpression(value, { operator: '!' })) return value;
  if (t.isBinaryExpression(value) && /^(?:[<>]=?|[=!]==?)$/.test(value.operator)) return value;
  // `active ? 'true' : undefined`, `isActive || undefined`
  if (t.isConditionalExpression(value)) {
    const sides = [value.consequent, value.alternate].map((side) => (t.isStringLiteral(side) ? t.booleanLiteral(side.value !== 'false') : simplified(side)));
    return sides[0] && sides[1] ? t.conditionalExpression(value.test, sides[0], sides[1]) : null;
  }
  return null;
}
