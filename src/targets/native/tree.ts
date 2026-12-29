import * as t from '@babel/types';

/** `div`, `motion.span`, `svg:path`: a tag as it is written. */
export function jsxNameOf(name: t.JSXOpeningElement['name']): string {
  if (t.isJSXIdentifier(name)) return name.name;
  if (t.isJSXNamespacedName(name)) return `${name.namespace.name}:${name.name.name}`;
  return `${jsxNameOf(name.object)}.${name.property.name}`;
}

/** Renames an element, closing tag included. */
export function renameElement(element: t.JSXElement, name: string): void {
  const make = (): t.JSXIdentifier | t.JSXMemberExpression => {
    const [first = name, ...rest] = name.split('.');
    return rest.reduce<t.JSXIdentifier | t.JSXMemberExpression>((object, part) => t.jsxMemberExpression(object, t.jsxIdentifier(part)), t.jsxIdentifier(first));
  };
  element.openingElement.name = make();
  if (element.closingElement) element.closingElement.name = make();
}

/** Every name written anywhere in the tree, bound or not: what a new name must stay clear of. */
export function namesIn(root: t.Node): Set<string> {
  const names = new Set<string>();
  t.traverseFast(root, (n) => {
    if (t.isIdentifier(n) || t.isJSXIdentifier(n)) names.add(n.name);
  });
  return names;
}

/** The names the statements read, as values, types or tags. Property names and attribute names are not reads. */
export function namesRead(statements: readonly t.Statement[]): Set<string> {
  const read = new Set<string>();
  for (const statement of statements) {
    t.traverse(statement, {
      enter(node, ancestors) {
        const parent = ancestors[ancestors.length - 1]?.node;
        if (t.isJSXIdentifier(node)) {
          const isTag = t.isJSXOpeningElement(parent) || (t.isJSXMemberExpression(parent) && parent.object === node);
          if (isTag) read.add(node.name);
          return;
        }
        if (!t.isIdentifier(node) || !parent) return;
        // `Menu.Item` as a type reads `Menu`; Babel's own test does not know this position
        if (t.isTSQualifiedName(parent)) {
          if (parent.left === node) read.add(node.name);
        } else if (t.isReferenced(node, parent, ancestors[ancestors.length - 2]?.node)) read.add(node.name);
      },
    });
  }
  return read;
}

/**
 * An element is drawn by a helper with something around it, which is told what it was: nothing for a View. Each helper
 * takes that under a name of its own (`prop`), because what it was may be a helper that takes one as well.
 */
export function givesWay(node: t.JSXElement, name: string, helper: string, prop: string): void {
  renameElement(node, helper);
  if (name === 'View') return;
  const was = name.split('.').map((part): t.Expression => t.identifier(part)).reduce((from, part) => t.memberExpression(from, part));
  node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(prop), t.jsxExpressionContainer(was)));
}
