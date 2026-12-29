import * as t from '@babel/types';
import type { NativeContext } from '../plan.js';

/**
 * A component of Reanimated calls its ref once, when its view comes, where React calls one that is another function in a
 * later render again. `{...pressArea(() => setCount(count + 1))}` on an `Animated.View` would go on with the count of the
 * first render. So an element whose ref may change is drawn by the helper that follows it (`MovingView`). A ref made by
 * `useRef` is the same one for good, and needs none.
 */
export function followRefs(ctx: NativeContext): void {
  const animated = animatedNames(ctx.ast.program);
  if (!animated.size) return;
  const lasting = lastingNames(ctx.ast);
  t.traverseFast(ctx.ast, (node) => {
    if (!t.isJSXElement(node) || !node.openingElement.attributes.some((a) => mayChange(a, lasting))) return;
    const { openingElement, closingElement } = node;
    const own = hostOf(openingElement.name, animated);
    if (own) {
      openingElement.name = t.jsxIdentifier(ctx.helper('motion-ref', own));
      if (closingElement) closingElement.name = t.cloneNode(openingElement.name);
    }
    // what is drawn by a component it is given hands its ref on to that: `<ScopedText as={Animated.Text}>`
    for (const attribute of openingElement.attributes) {
      if (!t.isJSXAttribute(attribute) || !t.isJSXExpressionContainer(attribute.value)) continue;
      const given = hostOf(attribute.value.expression, animated);
      if (given) attribute.value.expression = t.identifier(ctx.helper('motion-ref', given));
    }
  });
}

const FOLLOWED: Readonly<Record<string, string>> = { View: 'MovingView', Text: 'MovingText', Image: 'MovingImage', ScrollView: 'MovingScrollView' };

/** The helper for `Animated.View`, written as a tag or as a value. */
function hostOf(node: t.Node, animated: ReadonlySet<string>): string | null {
  if (t.isJSXMemberExpression(node) && t.isJSXIdentifier(node.object)) return animated.has(node.object.name) ? (FOLLOWED[node.property.name] ?? null) : null;
  if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && t.isIdentifier(node.property)) return animated.has(node.object.name) ? (FOLLOWED[node.property.name] ?? null) : null;
  return null;
}

/** The names `Animated` is written by. Imports are written last, so a name that nothing here declares is the one. */
function animatedNames(program: t.Program): Set<string> {
  const names = new Set<string>();
  t.traverseFast(program, (n) => {
    if (t.isJSXMemberExpression(n) && t.isJSXIdentifier(n.object) && /^Animated\d*$/.test(n.object.name)) names.add(n.object.name);
    if (t.isMemberExpression(n) && t.isIdentifier(n.object) && /^Animated\d*$/.test(n.object.name)) names.add(n.object.name);
  });
  t.traverseFast(program, (n) => {
    if (t.isVariableDeclarator(n) || t.isFunction(n)) for (const name of boundBy(n)) names.delete(name);
  });
  return names;
}

const boundBy = (node: t.VariableDeclarator | t.Function): string[] => (t.isVariableDeclarator(node) ? Object.keys(t.getBindingIdentifiers(node.id)) : node.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))));

/** Names that hold one and the same ref in every render, whichever declaration of them is meant. */
function lastingNames(ast: t.File): Set<string> {
  const lasting = new Set<string>();
  const others = new Set<string>();
  t.traverseFast(ast, (n) => {
    if (t.isFunction(n)) for (const name of boundBy(n)) others.add(name);
    if (!t.isVariableDeclarator(n)) return;
    const { id, init } = n;
    const callee = t.isCallExpression(init) ? (t.isMemberExpression(init.callee) ? init.callee.property : init.callee) : null;
    const made = t.isIdentifier(callee) ? callee.name : '';
    const setter = t.isArrayPattern(id) && /^(?:useState|useReducer)$/.test(made) ? id.elements[1] : null;
    for (const name of boundBy(n)) ((t.isIdentifier(id) && /^(?:use\w*Ref|createRef)$/.test(made)) || (t.isIdentifier(setter) && setter.name === name) ? lasting : others).add(name);
  });
  for (const name of others) lasting.delete(name);
  return lasting;
}

/** Whether an attribute gives a ref that may be another one in the next render. */
function mayChange(attribute: t.JSXAttribute | t.JSXSpreadAttribute, lasting: ReadonlySet<string>): boolean {
  if (t.isJSXSpreadAttribute(attribute)) return t.isCallExpression(attribute.argument) && t.isIdentifier(attribute.argument.callee) && /^pressArea\d*$/.test(attribute.argument.callee.name);
  if (!t.isJSXIdentifier(attribute.name, { name: 'ref' }) || !t.isJSXExpressionContainer(attribute.value)) return false;
  const { expression } = attribute.value;
  return !(t.isIdentifier(expression) && (lasting.has(expression.name) || expression.name === 'undefined')) && !t.isNullLiteral(expression);
}
