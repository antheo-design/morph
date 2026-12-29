import * as t from '@babel/types';
import { parseSource } from '../../../analyzer/parse.js';

/**
 * Markup that is put into the source before anything reads it, written as it would be in a file. A name with `$` before it
 * stands for a piece of the source: `{$children}` for some children, `$press` for an expression, `{...$rest}` for some
 * attributes. What is made stands at the element it was made for, for whoever is told of it, each at a place of its own.
 */
export function markupAt(at: t.Node, count: { made: number }): (source: string, pieces?: Readonly<Record<string, t.Expression | readonly t.JSXElement['children'][number][] | readonly Attribute[]>>) => t.JSXElement {
  return (source, pieces = {}) => {
    const statement = parseSource(`(${source})`, 'made.tsx').program.body[0];
    const root = t.isExpressionStatement(statement) ? (t.isParenthesizedExpression(statement.expression) ? statement.expression.expression : statement.expression) : null;
    if (!t.isJSXElement(root)) throw new Error('only an element is made here');
    const piece = (node: t.Node | null | undefined): (typeof pieces)[string] | undefined => (t.isIdentifier(node) && node.name.startsWith('$') ? pieces[node.name.slice(1)] : undefined);
    const place = (node: t.Node): void => {
      // no width: a type is looked up by the place of an expression, and that of the element is not the type of this
      node.loc = at.loc ? { ...at.loc, end: at.loc.start } : null;
      // elements and functions are known by where they begin: a place between two characters is nobody else's
      node.start = node.end = (at.start ?? 0) + ++count.made / 65536;
      if (t.isJSXElement(node) || t.isJSXFragment(node)) node.children = node.children.flatMap((child): t.JSXElement['children'] => {
        const found = t.isJSXExpressionContainer(child) ? piece(child.expression) : undefined;
        return Array.isArray(found) ? [...(found as t.JSXElement['children'])] : t.isJSXText(child) && !child.value.trim() ? [] : [child];
      });
      if (t.isJSXOpeningElement(node)) node.attributes = node.attributes.flatMap((attribute): Attribute[] => {
        const found = t.isJSXSpreadAttribute(attribute) ? piece(attribute.argument) : undefined;
        return Array.isArray(found) ? [...(found as Attribute[])] : [attribute];
      });
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, key);
        for (const [i, one] of (Array.isArray(child) ? child : [child]).entries()) {
          if (!t.isNode(one)) continue;
          const found = piece(one);
          if (found && !Array.isArray(found)) {
            if (Array.isArray(child)) child[i] = found;
            else Reflect.set(node, key, found);
          } else if (!isOf(pieces, one)) place(one);
        }
      }
    };
    place(root);
    return root;
  };
}

type Attribute = t.JSXOpeningElement['attributes'][number];

const isOf = (pieces: Readonly<Record<string, unknown>>, node: t.Node): boolean => Object.values(pieces).some((piece) => piece === node || (Array.isArray(piece) && piece.includes(node)));
