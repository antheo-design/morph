import * as t from '@babel/types';
import { bare, type FileView, type SourceElement } from './file.js';
import type { Host } from './hosts.js';

/** Elements whose tag is a value: `<Tag>` with `as: Tag = 'div'`, or `asChild ? Slot : 'button'`. */

export const ANY: Host = { name: 'Element', from: 'helper:element-any', web: true, isText: false };

/** Whether a component's name stands for a value that may be the name of a web element. */
export function mayBeTag(view: FileView, element: SourceElement): boolean {
  const { name, scope, node } = element;
  if (element.tag !== null || name.includes('.')) return false;
  const binding = scope.getBinding(name);
  if (!binding || binding.kind === 'module') return false;
  const { node: declared } = binding.path;
  if (t.isFunction(declared) && binding.kind !== 'param') return false;
  if (t.isVariableDeclarator(declared) && t.isIdentifier(declared.id) && declared.init && holdsTag(declared.init)) return true;
  if (defaultOf(binding.identifier, binding.path.node)) return true;
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, node.openingElement.name.loc);
  return !!type && isTagType(type);
}

/** Whether a component's name stands for the name of a web element in every render, and never for a component: `h${level}`. */
export function isAlwaysTag(view: FileView, element: SourceElement): boolean {
  const { name, scope, node } = element;
  if (element.tag !== null || name.includes('.')) return false;
  const declared = scope.getBinding(name)?.path.node;
  if (!t.isVariableDeclarator(declared) || !t.isIdentifier(declared.id) || !declared.init) return false;
  const isText = (value: t.Expression): boolean => {
    const plain = bare(value);
    if (t.isConditionalExpression(plain)) return isText(plain.consequent) && isText(plain.alternate);
    return t.isStringLiteral(plain) || t.isTemplateLiteral(plain);
  };
  if (isText(declared.init)) return true;
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, node.openingElement.name.loc);
  const isName = (one: t.TSType): boolean => (t.isTSUnionType(one) ? one.types.every(isName) : t.isTSLiteralType(one) && t.isStringLiteral(one.literal));
  return !!type && isName(type);
}

/** The tags a name for an element can hold by its type: `'button'` of `asChild ? Slot : 'button'`; null when it can be any. */
export function tagsOf(view: FileView, name: t.Node): ReadonlySet<string> | null {
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, name.loc);
  if (!type) return null;
  const tags = new Set<string>();
  const isKnown = (one: t.TSType): boolean => {
    if (t.isTSUnionType(one)) return one.types.every(isKnown);
    if (t.isTSParenthesizedType(one)) return isKnown(one.typeAnnotation);
    if (t.isTSLiteralType(one) && t.isStringLiteral(one.literal)) return tags.add(one.literal.value), true;
    return !isTagType(one) && !t.isTSAnyKeyword(one) && !t.isTSUnknownKeyword(one) && !t.isTSTypeParameter(one);
  };
  return isKnown(type) ? tags : null;
}

/** `asChild ? Slot : 'button'`, `as ?? 'div'`, `h${level}` */
function holdsTag(value: t.Expression): boolean {
  const node = bare(value);
  // `h${level}`
  if (t.isStringLiteral(node) || t.isTemplateLiteral(node)) return true;
  if (t.isConditionalExpression(node)) return holdsTag(node.consequent) || holdsTag(node.alternate);
  return t.isLogicalExpression(node) && (holdsTag(node.left) || holdsTag(node.right));
}

/** The `'div'` of `{ as: Tag = 'div' }`. */
function defaultOf(name: t.Identifier, root: t.Node): boolean {
  let found = false;
  t.traverseFast(root, (n) => {
    if (t.isAssignmentPattern(n) && n.left === name && t.isExpression(n.right)) found = holdsTag(n.right);
  });
  return found;
}

function isTagType(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) return type.types.some(isTagType);
  if (t.isTSParenthesizedType(type)) return isTagType(type.typeAnnotation);
  if (t.isTSStringKeyword(type) || (t.isTSLiteralType(type) && t.isStringLiteral(type.literal))) return true;
  if (t.isTSTypeOperator(type)) return true;
  if (!t.isTSTypeReference(type)) return false;
  const name = t.isTSQualifiedName(type.typeName) ? type.typeName.right.name : t.isIdentifier(type.typeName) ? type.typeName.name : '';
  return name === 'ElementType' || name === 'ReactHTML';
}

/** `createElement('div', …)` makes a web element without a tag the pass could change. */
export function reportCreated(view: FileView): void {
  view.program.traverse({
    CallExpression(path) {
      const { callee, arguments: args } = path.node;
      const name = t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && t.isIdentifier(callee.object, { name: 'React' }) && t.isIdentifier(callee.property) ? callee.property.name : '';
      const [tag] = args;
      if (name !== 'createElement' || !t.isStringLiteral(tag)) return;
      view.ctx.report('native-element', 'error', `createElement('${tag.value}') makes a web element, which a phone does not have: write it as JSX (<${tag.value}>), which is converted.`, path.node);
    },
  });
}
