import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';

const calleeOf = ({ callee }: t.CallExpression): string => (t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? callee.property.name : '');

/**
 * Puts a function around components, given by the offsets of their functions: `export function Card()` becomes `CardNow`,
 * and `Card = around(CardNow)` stands where it was. `free` makes a name of the file that is not taken.
 */
export function wrapComponents(ast: t.File, components: ReadonlySet<number>, around: () => t.Expression, free: (wanted: string) => string, each?: (component: t.Function) => void): void {
  const left = new Set(components);
  traverse(ast, {
    Function(path) {
      const start = path.node.start;
      if (start === null || start === undefined || !left.has(start)) return;
      left.delete(start);
      const { node, parentPath } = path;
      each?.(node);
      if (!t.isFunctionDeclaration(node)) {
        // forwardRef takes a function of props and ref: what is wrapped is what forwardRef and memo make of it
        let whole: NodePath = path;
        while (whole.parentPath?.isCallExpression() && /(?:^|\.)(?:memo|forwardRef)$/.test(calleeOf(whole.parentPath.node))) whole = whole.parentPath;
        whole.replaceWith(t.callExpression(around(), [whole.node as t.Expression]));
        whole.skip();
        return;
      }
      const name = node.id?.name ?? 'Component';
      const inner = free(`${name}Now`);
      node.id = t.identifier(inner);
      if (parentPath.isExportDefaultDeclaration()) parentPath.insertAfter(t.exportDefaultDeclaration(t.callExpression(around(), [t.identifier(inner)])));
      else {
        const whole = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.callExpression(around(), [t.identifier(inner)]))]);
        const statement = parentPath.isExportNamedDeclaration() ? parentPath : path;
        statement.insertAfter(statement === path ? whole : t.exportNamedDeclaration(whole));
      }
      // the function itself stays where it is, no longer the default or the exported one
      if (parentPath.isExportDefaultDeclaration() || parentPath.isExportNamedDeclaration()) parentPath.replaceWith(node);
      path.skip();
    },
  });
}
