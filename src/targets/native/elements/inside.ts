import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeName, bare, valueOfAttribute, type FileView } from './file.js';
import { functionIn } from './handlers.js';
import { memberName } from './nodes.js';

/** Tags a press goes to; each is a control of its own on a phone too. */
const CONTROLS = new Set(['button', 'a', 'input', 'select', 'textarea', 'label', 'summary']);

/**
 * `if (event.target.closest('button, a')) return;` in the click handler of a card asks whether the click was on a control
 * inside it. On a phone only controls send presses, so a press that did not start on the card itself came from one: this
 * finds the event of such a question. Null for every other use of `closest`.
 */
export function asksForControl(view: FileView, call: NodePath): t.Identifier | null {
  const { node } = call;
  if ((!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) || memberName(node.callee) !== 'closest') return null;
  const [selector] = node.arguments;
  const target = (t.isMemberExpression(node.callee) || t.isOptionalMemberExpression(node.callee)) && t.isExpression(node.callee.object) ? bare(node.callee.object) : null;
  if (!t.isStringLiteral(selector) || !target || memberName(target) !== 'target' || (!t.isMemberExpression(target) && !t.isOptionalMemberExpression(target)) || !t.isIdentifier(target.object)) return null;
  const parts = selector.value.split(',').map((part) => part.trim());
  // among attributes of the author's own there has to be a tag, or it asks for something else than a control
  if (!parts.every((part) => CONTROLS.has(part) || /^\[[\w-]+(?:=[^\]]*)?\]$/.test(part)) || !parts.some((part) => /^(?:button|a|\[role=["']?button["']?\])$/.test(part))) return null;
  const binding = call.scope.getBinding(target.object.name);
  const fn = binding?.kind === 'param' ? binding.scope.path.node : null;
  const isHandler = view.elements.some(
    (e) => e.tag !== null && e.node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && /^on(?:Click|DoubleClick|ContextMenu)$/.test(attributeName(a)) && functionIn(view, valueOfAttribute(a), e.scope) === fn),
  );
  return fn && isHandler ? t.cloneNode(target.object) : null;
}
