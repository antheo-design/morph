import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { attributeOf, valueOfAttribute } from '../elements/file.js';

/** The packages whose parts hand their props to the child with `asChild`, as Radix's Slot does. */
const SLOTTED = /^(?:@radix-ui\/react-[\w-]+|radix-ui|vaul|@headlessui\/react)$/;

/**
 * `<Dialog.Trigger asChild className="truncate"><button className="px-2">`: the page has one element there, the button,
 * with the classes and the styles of both. They are put on it before any pass reads the file, so that all of them mean
 * what they mean on a button. Where a spread may say them too, only the running app knows, and the part hands them on.
 */
export function dressSlots(ast: t.File, code: string): void {
  if (!code.includes('asChild') && !/react-slot|radix-ui|@headlessui/.test(code)) return;
  traverse(ast, {
    // the outer of two comes first, so what it says goes all the way in
    JSXElement(path) {
      const { node } = path;
      if (!isSlot(path)) return;
      const [child, ...more] = node.children.filter((one) => !(t.isJSXText(one) && !one.value.trim()));
      if (more.length || !t.isJSXElement(child)) return;
      for (const [name, join] of [['className', classes], ['style', styles]] as const) {
        const own = lastOf(node, name);
        const theirs = lastOf(child, name);
        if (!own || theirs === null) continue;
        const both = theirs ? join(valueOfAttribute(own), valueOfAttribute(theirs)) : valueOfAttribute(own);
        node.openingElement.attributes = node.openingElement.attributes.filter((one) => one !== own);
        if (theirs) theirs.value = t.isStringLiteral(both) ? both : t.jsxExpressionContainer(both);
        else child.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(name), t.isStringLiteral(both) ? both : t.jsxExpressionContainer(both)));
      }
    },
  });
}

/** Whether an element is a part of such a package that gives its props to its child, whatever happens. */
function isSlot({ node, scope }: NodePath<t.JSXElement>): boolean {
  const { name } = node.openingElement;
  const first = t.isJSXMemberExpression(name) && t.isJSXIdentifier(name.object) ? name.object.name : t.isJSXIdentifier(name) ? name.name : null;
  const made = first === null ? undefined : scope.getBinding(first)?.path;
  if (!made?.parentPath?.isImportDeclaration() || !SLOTTED.test(made.parentPath.node.source.value)) return false;
  if (made.parentPath.node.source.value === '@radix-ui/react-slot' && !/Slottable/.test(t.isJSXIdentifier(name) ? name.name : '')) return true;
  const written = attributeOf(node, 'asChild');
  return !!written && (written.value === null || (t.isJSXExpressionContainer(written.value) && t.isBooleanLiteral(written.value.expression, { value: true })));
}

/** An attribute that nothing behind it can say again; undefined for none, null where a spread may say it. */
function lastOf({ openingElement: { attributes } }: t.JSXElement, name: string): t.JSXAttribute | null | undefined {
  const at = attributes.findIndex((one) => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name }));
  const spread = attributes.findLastIndex((one) => t.isJSXSpreadAttribute(one));
  return spread > at ? null : (attributes[at] as t.JSXAttribute | undefined);
}

function classes(own: t.Expression, theirs: t.Expression): t.Expression {
  if (t.isStringLiteral(own) && t.isStringLiteral(theirs)) return Object.assign(t.stringLiteral(`${own.value} ${theirs.value}`), { loc: theirs.loc });
  const text = (raw: string, tail = false): t.TemplateElement => t.templateElement({ raw, cooked: raw }, tail);
  const known = (one: t.Expression): t.Expression => (t.isStringLiteral(one) || t.isTemplateLiteral(one) ? one : t.logicalExpression('??', one, t.stringLiteral('')));
  return Object.assign(t.templateLiteral([text(''), text(' '), text('', true)], [known(own), known(theirs)]), { loc: theirs.loc });
}

const styles = (own: t.Expression, theirs: t.Expression): t.Expression => Object.assign(t.objectExpression([t.spreadElement(own), t.spreadElement(theirs)]), { loc: theirs.loc });
