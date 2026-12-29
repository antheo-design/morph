import * as t from '@babel/types';
import { bare } from '../../elements/file.js';
import { leavesOf } from './leaves.js';
import { keyOf, type Place } from './place.js';

/** What a style asks of the phone when it is worked out: the list beside `useMemo` does not name it. */
const ASKS = /^(?:.*\d[sld]?v(?:w|h|min|max)\b.*|.*(?:light-dark|currentcolor).*)$/is;
/** What the box around a component has to know of it, or what other passes do with it. */
const FOR_OTHERS = /^(?:grid|transition|animation)/;

/**
 * The name of a style that is kept from one drawing to the next (`const box = useMemo(() => ({ … }), [size])`), when it
 * can go on as it is, because every object in it is turned into a native one where it stands. Null for any other style.
 */
export function keptStyle(value: t.Expression, place: Place): t.Expression | null {
  const name = bare(value);
  const binding = t.isIdentifier(name) ? place.scope.getBinding(name.name) : null;
  const made = binding?.constant && t.isVariableDeclarator(binding.path.node) && t.isIdentifier(binding.path.node.id) ? binding.path.node.init : null;
  if (!t.isCallExpression(made) || !t.isIdentifier(t.isMemberExpression(made.callee) ? made.callee.property : made.callee, { name: 'useMemo' })) return null;
  const objects = leavesOf(name, place);
  const isRead = objects.length > 0 && objects.every(({ node, place: at }) => t.isObjectExpression(node) && at.view === place.view && node.properties.every((p) => t.isObjectProperty(p) && keyOf(p) !== null && !FOR_OTHERS.test(keyOf(p) ?? '')));
  if (!isRead) return null;
  let asks = false;
  t.traverseFast(made, (node) => {
    const text = t.isStringLiteral(node) ? node.value : t.isTemplateElement(node) ? node.value.raw : '';
    if (ASKS.test(text) || (t.isTemplateElement(node) && /^[sld]?v(?:w|h|min|max)\b/.test(text))) asks = true;
  });
  return asks ? null : name;
}
