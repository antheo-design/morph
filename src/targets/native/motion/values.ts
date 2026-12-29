import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { isMotionPackage } from './names.js';

/** Motion's own names in a style: they are no CSS, or mean something else there. */
const SHORT = /^(?:x|y|z|translate[XYZ]|scale[XYZ]?|rotate[XYZ]?|skew[XY]?|origin[XYZ]|transformPerspective|path(?:Length|Offset|Spacing))$/;

/** Hooks and functions of Motion that give a motion value, or an object of them. */
const MAKERS: ReadonlySet<string> = new Set(['useMotionValue', 'motionValue', 'useSpring', 'useFollowValue', 'useTransform', 'useVelocity', 'useTime', 'useMotionTemplate', 'useScroll']);

const bare = (node: t.Node): t.Node => (t.isTSAsExpression(node) || t.isTSNonNullExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node) ? bare(node.expression) : node);

/** The name a local name has in Motion's package, or null when it is not from there. */
export function motionName(name: string, scope: Scope): string | null {
  const binding = scope.getBinding(name);
  // what is imported as a type is a binding of another kind
  if (!binding || !t.isImportDeclaration(binding.path.parent) || !isMotionPackage(binding.path.parent.source.value)) return null;
  const { node } = binding.path;
  if (!t.isImportSpecifier(node)) return null;
  return t.isIdentifier(node.imported) ? node.imported.name : node.imported.value;
}

/** Whether an expression is a motion value: it comes from a hook of Motion, or its type says so. */
export function isMotionValue(expression: t.Node, scope: Scope): boolean {
  const node = bare(expression);
  if (t.isCallExpression(node)) return t.isIdentifier(node.callee) && MAKERS.has(motionName(node.callee.name, scope) ?? '');
  if (t.isTaggedTemplateExpression(node)) return t.isIdentifier(node.tag) && motionName(node.tag.name, scope) === 'useMotionTemplate';
  if (t.isConditionalExpression(node)) return isMotionValue(node.consequent, scope) || isMotionValue(node.alternate, scope);
  if (t.isLogicalExpression(node)) return isMotionValue(node.left, scope) || isMotionValue(node.right, scope);
  // `scroll.scrollYProgress`
  if (t.isMemberExpression(node) && !node.computed) return t.isIdentifier(node.object) && isMotionValue(node.object, scope);
  if (!t.isIdentifier(node)) return false;
  const binding = scope.getBinding(node.name);
  if (!binding) return false;
  const at = binding.path.node;
  if (t.isVariableDeclarator(at) && at.init) return isMotionValue(at.init, binding.path.scope);
  return binding.kind === 'param' && isTyped(node.name, binding.path.node, binding.path.scope);
}

/** `{ progress }: { progress: MotionValue<number> }`, also with the type under a name of the same file. */
function isTyped(name: string, param: t.Node, scope: Scope): boolean {
  const pattern = t.isAssignmentPattern(param) ? param.left : param;
  const annotation = (t.isObjectPattern(pattern) || t.isIdentifier(pattern)) && t.isTSTypeAnnotation(pattern.typeAnnotation) ? pattern.typeAnnotation.typeAnnotation : null;
  if (!annotation) return false;
  if (t.isIdentifier(pattern)) return isValueType(annotation, scope);
  if (!t.isObjectPattern(pattern)) return false;
  const property = pattern.properties.find((p) => t.isObjectProperty(p) && (t.isIdentifier(p.value, { name }) || (t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left, { name }))));
  const key = t.isObjectProperty(property) && t.isIdentifier(property.key) ? property.key.name : null;
  const member = key === null ? undefined : membersOf(annotation, scope).find((m) => t.isTSPropertySignature(m) && t.isIdentifier(m.key, { name: key }));
  return t.isTSPropertySignature(member) && !!member.typeAnnotation && isValueType(member.typeAnnotation.typeAnnotation, scope);
}

function membersOf(type: t.TSType, scope: Scope): readonly t.TSTypeElement[] {
  if (t.isTSTypeLiteral(type)) return type.members;
  if (t.isTSIntersectionType(type)) return type.types.flatMap((one) => membersOf(one, scope));
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return [];
  const { name } = type.typeName;
  const program = scope.getProgramParent().path.node;
  if (!t.isProgram(program)) return [];
  for (const statement of program.body) {
    const declared = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (t.isTSInterfaceDeclaration(declared) && declared.id.name === name) return declared.body.body;
    if (t.isTSTypeAliasDeclaration(declared) && declared.id.name === name) return membersOf(declared.typeAnnotation, scope);
  }
  return [];
}

const isValueType = (type: t.TSType, scope: Scope): boolean =>
  t.isTSUnionType(type) ? type.types.some((one) => isValueType(one, scope)) : t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && motionName(type.typeName.name, scope) === 'MotionValue';

/** Whether an entry of a motion element's `style` is Motion's rather than CSS: a short name, or a motion value. */
export const isMotionStyle = (key: string, value: t.Node, scope: Scope): boolean => SHORT.test(key) || isMotionValue(value, scope);
