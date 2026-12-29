import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { memberName } from '../elements/nodes.js';
import { call, ownerOf, type BrowserFile } from './file.js';

/**
 * `createPortal(content, document.body)`: what is `fixed` there is drawn over the app by its own style, so it stays where
 * it is written, with the React context around it. Anything else goes to the OverlayHost.
 */

/** The function of `react-dom` a call names, by itself or as `ReactDOM.createPortal`; null for any other call. */
function fromReactDom({ node: { callee }, scope }: NodePath<t.CallExpression>): string | null {
  const [name, member] = t.isIdentifier(callee) ? [callee.name, null] : t.isMemberExpression(callee) && t.isIdentifier(callee.object) ? [callee.object.name, memberName(callee)] : [null, null];
  const made = name === null ? undefined : scope.getBinding(name)?.path;
  if (!made?.parentPath?.isImportDeclaration() || made.parentPath.node.source.value !== 'react-dom') return null;
  if (!t.isImportSpecifier(made.node)) return member;
  return member !== null ? null : t.isIdentifier(made.node.imported) ? made.node.imported.name : made.node.imported.value;
}

export function convertPortals(file: BrowserFile): void {
  traverse(file.ctx.ast, {
    CallExpression(path) {
      const which = fromReactDom(path);
      if (which === null) return;
      const [content, to] = path.node.arguments;
      if (which === 'flushSync' && t.isExpression(content)) {
        file.say('native-flush', 'warning', 'flushSync has no place on a phone: the update runs as usual, so code right after it may still see the old screen.', path.node);
        path.replaceWith(call(content));
        return;
      }
      const owner = ownerOf(path);
      if (which !== 'createPortal' || !t.isExpression(content)) return;
      if (!owner?.rendering) {
        file.say('native-portal', 'error', 'createPortal outside what a component renders cannot be converted: return it from a component.', path.node);
        return;
      }
      const isElsewhere = !!to && memberName(to) === 'current';
      // what is `fixed` stands over the app by itself, wherever it is written
      if (!isElsewhere && isOver(file, content, path.scope)) return void path.replaceWith(onPage(file, content));
      file.say('native-portal', 'warning', `${isElsewhere ? 'What is put into another element of the page' : 'What is put on the page itself'} is drawn over the whole app once <OverlayHost> of morph-native/look-overlay is around the app, and React context from here does not reach it there; without that it is placed in the box it is in.`, path.node);
      const overlay = t.jsxIdentifier(file.ctx.helper('look-overlay', 'Overlay'));
      path.replaceWith(onPage(file, t.jsxElement(t.jsxOpeningElement(overlay, []), t.jsxClosingElement(overlay), [childOf(content)])));
    },
  });
}

const childOf = (content: t.Expression): t.JSXElement['children'][number] => (t.isJSXElement(content) || t.isJSXFragment(content) ? content : t.jsxExpressionContainer(content));

/** Elements that take over nothing of the text around them when the app runs. */
const PLAIN = /^(?:View|Text|Pressable|Image|ScrollView|(?:Native)?Overlay\d*)$/;

/** On the page itself no text style reaches what is shown, so what asks for one when the app runs asks the page. */
function onPage(file: BrowserFile, content: t.Expression): t.Expression {
  let asks = false;
  t.traverseFast(content, (node) => {
    asks ||= t.isJSXOpeningElement(node) ? !(t.isJSXIdentifier(node.name) && PLAIN.test(node.name.name)) : t.isJSXExpressionContainer(node) && t.isIdentifier(node.expression, { name: 'children' });
  });
  if (!asks) return content;
  const page = t.jsxIdentifier(file.ctx.helper('text-scope', 'PageText'));
  return t.jsxElement(t.jsxOpeningElement(page, []), t.jsxClosingElement(page), [childOf(content)]);
}

/** Whether all that some content shows stands over the app by its own style. */
function isOver(file: BrowserFile, content: t.Node, scope: Scope): boolean {
  const over = (node: t.Node): boolean => isOver(file, node, scope);
  if (t.isJSXExpressionContainer(content) || t.isTSAsExpression(content) || t.isTSNonNullExpression(content) || t.isParenthesizedExpression(content)) return over(content.expression);
  if (t.isNullLiteral(content) || t.isBooleanLiteral(content) || t.isJSXEmptyExpression(content)) return true;
  if (t.isLogicalExpression(content, { operator: '&&' })) return over(content.right);
  if (t.isConditionalExpression(content)) return over(content.consequent) && over(content.alternate);
  if (t.isIdentifier(content)) {
    if (content.name === 'undefined') return true;
    const binding = scope.getBinding(content.name);
    const held = binding?.constant && binding.path.isVariableDeclarator() ? binding.path.node.init : null;
    return !!held && isOver(file, held, binding?.path.scope ?? scope);
  }
  if (!t.isJSXElement(content) && !t.isJSXFragment(content)) return false;
  if (t.isJSXElement(content)) {
    const { start } = content.openingElement;
    const plan = start == null ? undefined : file.ctx.elements.get(start);
    if (plan?.isOver || (start == null && t.isJSXIdentifier(content.openingElement.name) && /^Overlay\d*$/.test(content.openingElement.name.name))) return true;
    // a box around them has nothing of its own to show, nor has what a pass put there
    if (start != null && !plan) return false;
    if (plan && !/^(?:[a-z][\w.]*|(?:[\w.]*\.)?(?:Fragment|\w*Presence|\w*Provider|\w*Trap|\w*FocusScope))$/.test(plan.source)) return false;
  }
  const children = content.children.filter((child) => !(t.isJSXText(child) && !child.value.trim()));
  return children.length > 0 && children.every(over);
}
