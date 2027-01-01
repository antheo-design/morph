import { parse as babelParse } from '@babel/parser';
import * as t from '@babel/types';

/** `this` of a class, as this reader writes it: a name no code can have (names.ts). */
export const THIS = 'this';

/** The statements of a script with decorators in it. Throws where it does not parse. */
export function parseScript(code: string, file: string): t.Statement[] {
  const typescript = !/\.[mc]?jsx?$/.test(file);
  const { program } = babelParse(code, { sourceType: 'module', allowAwaitOutsideFunction: true, plugins: [...(typescript ? (['typescript'] as const) : []), 'decorators-legacy'] });
  program.body.forEach(withOwnThis);
  return program.body;
}

/**
 * Gives `this` of a class the name `this`, so that a member is looked up like any other name (code.ts). A function that is
 * no arrow has a `this` of its own, and that one is left as it is.
 */
function withOwnThis(statement: t.Statement): void {
  const visit = (node: t.Node, own: boolean): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = (node as unknown as Record<string, unknown>)[key];
      const inside = (child: t.Node): boolean => own && !t.isFunctionDeclaration(child) && !t.isFunctionExpression(child) && !t.isObjectMethod(child) && !t.isClass(child);
      const replaced = (child: t.Node): t.Node => {
        if (!own || !t.isThisExpression(child)) return child;
        const name = t.identifier(THIS);
        Object.assign(name, { loc: child.loc, start: child.start, end: child.end });
        return name;
      };
      if (Array.isArray(value)) (value as (t.Node | null)[]).forEach((child, i) => child && ((value[i] = replaced(child)), visit(value[i] as t.Node, inside(child))));
      else if (value && typeof value === 'object') {
        const next = replaced(value as t.Node);
        (node as unknown as Record<string, unknown>)[key] = next;
        visit(next, inside(next));
      }
    }
  };
  t.traverseFast(statement, (n) => {
    if (t.isClassBody(n)) for (const member of n.body) if (!('static' in member) || !member.static) visit(member, true);
  });
}
