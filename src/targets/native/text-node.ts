import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';
import { bare } from './elements/file.js';
import { memberName } from './elements/nodes.js';

/**
 * A counter that writes to the text React made: `const text = ref.current?.firstChild; … text.nodeValue = '12'`. It is
 * done so because React keeps that text. On a phone the words of an element are written whole, and what holds them keeps
 * React's (native-runtime/element-words.tsx), so this is the element's own `textContent` there.
 */

type Member = t.MemberExpression | t.OptionalMemberExpression;
const isMember = (node: t.Node | null | undefined): node is Member => t.isMemberExpression(node) || t.isOptionalMemberExpression(node);
const isWords = (name: string | null): boolean => name === 'nodeValue' || name === 'data';

/** The element whose first child is asked for (`ref.current`), when all it shows is one text. */
function ownerOf(value: t.Node | null | undefined, single: ReadonlySet<string>): t.Expression | null {
  const from = t.isExpression(value) ? bare(value) : null;
  if (!isMember(from) || memberName(from) !== 'firstChild') return null;
  const owner = bare(from.object as t.Expression);
  return isMember(owner) && memberName(owner) === 'current' && t.isIdentifier(owner.object) && single.has(owner.object.name) ? owner : null;
}

/** The refs of elements that hold one text or one value, and nothing else. */
function singleTexts(ast: t.File): Set<string> {
  const [single, others] = [new Set<string>(), new Set<string>()];
  t.traverseFast(ast, (n) => {
    if (!t.isJSXElement(n)) return;
    for (const a of n.openingElement.attributes) {
      if (!t.isJSXAttribute(a) || !t.isJSXIdentifier(a.name, { name: 'ref' }) || !t.isJSXExpressionContainer(a.value) || !t.isIdentifier(a.value.expression)) continue;
      const shown = n.children.filter((c) => !(t.isJSXText(c) && !c.value.trim()));
      const [only] = shown;
      const isOne = shown.length === 1 && (t.isJSXText(only) || (t.isJSXExpressionContainer(only) && !t.isJSXEmptyExpression(only.expression)));
      (isOne ? single : others).add(a.value.expression.name);
    }
  });
  for (const name of others) single.delete(name);
  return single;
}

/** Whether a use of the text only asks if it is there. */
function isAsked({ parentPath: parent, key }: NodePath): boolean {
  return !!parent && (parent.isUnaryExpression({ operator: '!' }) || (parent.isLogicalExpression() && key === 'left') || ((parent.isIfStatement() || parent.isConditionalExpression()) && key === 'test') || (parent.isLogicalExpression() && isAsked(parent)));
}

/** Writes such texts as the words of their element. */
export function writeWholeTexts(ast: t.File, code: string): void {
  if (!code.includes('firstChild') || !/\.(?:nodeValue|data)\s*=[^=]/.test(code)) return;
  const single = singleTexts(ast);
  if (!single.size) return;
  const written = (member: Member, object: t.Expression): void => {
    member.object = object;
    member.property = t.identifier('textContent');
  };
  traverse(ast, {
    VariableDeclarator(path: NodePath<t.VariableDeclarator>) {
      const { id, init } = path.node;
      const owner = ownerOf(init, single);
      const binding = t.isIdentifier(id) ? path.scope.getBinding(id.name) : null;
      if (!owner || !binding?.constant) return;
      const members: NodePath[] = [];
      for (const reference of binding.referencePaths) {
        let use: NodePath = reference;
        while (use.parentPath?.isTSAsExpression() || use.parentPath?.isTSNonNullExpression()) use = use.parentPath;
        const { parentPath: parent } = use;
        if (parent && isMember(parent.node) && use.key === 'object' && isWords(memberName(parent.node))) members.push(parent);
        else if (!isAsked(use)) return;
      }
      if (!members.some((m) => m.parentPath?.isAssignmentExpression() && m.key === 'left')) return;
      path.node.init = owner;
      if (t.isIdentifier(id)) id.typeAnnotation = null;
      for (const { node } of members) if (isMember(node)) written(node, bare(node.object as t.Expression));
    },
    AssignmentExpression({ node: { left } }: NodePath<t.AssignmentExpression>) {
      if (!t.isMemberExpression(left) || !isWords(memberName(left))) return;
      const owner = ownerOf(left.object, single);
      if (owner) written(left, t.isOptionalMemberExpression(owner) ? t.tsNonNullExpression(owner) : owner);
    },
  });
}
