import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';

/**
 * `<div {...getRootProps({ className })}><input {...getInputProps()} /></div>` of react-dropzone. What the box is given is
 * written on it here, so that the passes read it as that of any other element, and its press asks for files. The field
 * is one nobody sees: the phone is asked without it.
 */
export function writeDropzones(ast: t.File, code: string): void {
  if (!code.includes('react-dropzone')) return;
  traverse(ast, {
    JSXSpreadAttribute(path) {
      const { argument } = path.node;
      if (!t.isCallExpression(argument)) return;
      const asked = getterOf(path, argument.callee);
      const element = path.parentPath.parentPath;
      if (asked === 'getInputProps' && element?.isJSXElement()) {
        forget(path, argument.callee);
        leaveOut(element);
      }
      else if (asked === 'getRootProps') path.replaceWithMultiple(writtenOut(argument));
    },
  });
}

/** `getRootProps` for `getRootProps` and `zone.getRootProps`, where they come from `useDropzone()`. */
function getterOf(path: NodePath, callee: t.Node): string | null {
  const member = t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) ? callee.property.name : null;
  const holder = member === null ? callee : (callee as t.MemberExpression).object;
  const made = t.isIdentifier(holder) ? path.scope.getBinding(holder.name)?.path.node : null;
  if (!t.isVariableDeclarator(made) || !t.isCallExpression(made.init) || !t.isIdentifier(made.init.callee, { name: 'useDropzone' })) return null;
  if (member !== null) return member;
  if (!t.isObjectPattern(made.id) || !t.isIdentifier(holder)) return null;
  const own = made.id.properties.find((one) => t.isObjectProperty(one) && t.isIdentifier(one.value, { name: holder.name }));
  return t.isObjectProperty(own) && t.isIdentifier(own.key) ? own.key.name : null;
}

/** Takes a name out of `const { getInputProps } = useDropzone()` with the last use of it. */
function forget(path: NodePath, callee: t.Node): void {
  const binding = t.isIdentifier(callee) ? path.scope.getBinding(callee.name) : undefined;
  if (!binding || !t.isVariableDeclarator(binding.path.node) || !t.isObjectPattern(binding.path.node.id)) return;
  binding.dereference();
  const { id } = binding.path.node;
  if (!binding.referenced) id.properties = id.properties.filter((one) => !(t.isObjectProperty(one) && t.isIdentifier(one.value, { name: binding.identifier.name })));
}

function leaveOut(element: NodePath<t.JSXElement>): void {
  if (element.parentPath.isJSXElement() || element.parentPath.isJSXFragment()) element.remove();
  else element.replaceWith(t.nullLiteral());
}

/** The props of the call as attributes, and its press. */
function writtenOut(call: t.CallExpression): (t.JSXAttribute | t.JSXSpreadAttribute)[] {
  const [own] = call.arguments;
  const at = <Node extends t.Node>(node: Node): Node => Object.assign(node, { loc: call.loc });
  const value = (of: t.Expression): t.JSXAttribute['value'] => (t.isStringLiteral(of) ? of : t.jsxExpressionContainer(of));
  const attributes = !t.isObjectExpression(own)
    ? (t.isExpression(own) ? [t.jsxSpreadAttribute(own)] : [])
    : own.properties.map((one) =>
        t.isObjectProperty(one) && !one.computed && t.isExpression(one.value) && (t.isIdentifier(one.key) || (t.isStringLiteral(one.key) && /^[\w-]+$/.test(one.key.value)))
          ? at(t.jsxAttribute(t.jsxIdentifier(t.isIdentifier(one.key) ? one.key.name : one.key.value), value(one.value)))
          : t.jsxSpreadAttribute(t.isSpreadElement(one) ? one.argument : t.objectExpression([one])),
      );
  const isPress = (one: t.JSXAttribute | t.JSXSpreadAttribute): one is t.JSXAttribute => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'onClick' });
  const press = attributes.find(isPress)?.value;
  const given = t.isJSXExpressionContainer(press) && t.isExpression(press.expression) ? [t.objectExpression([t.objectProperty(t.identifier('onClick'), press.expression)])] : [];
  const asks = t.memberExpression(Object.assign(t.callExpression(call.callee, given), { loc: call.loc }), t.identifier('onClick'));
  return [...attributes.filter((one) => !isPress(one)), at(t.jsxAttribute(t.jsxIdentifier('onClick'), t.jsxExpressionContainer(asks)))];
}
