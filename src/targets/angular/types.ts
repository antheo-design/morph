import * as t from '@babel/types';
import { generate } from '../../analyzer/parse.js';
import { transform } from '../../ir/rewrite.js';

/** A union written once per member (`HTMLElement | null | null` → `HTMLElement | null`), nested unions flattened. */
export function dedupeUnions<T extends t.Node>(nodes: T[]): T[] {
  return nodes.map(
    (node) =>
      transform(node, (n) => {
        if (!t.isTSUnionType(n)) return null;
        const seen = new Set<string>();
        const members: t.TSType[] = [];
        const add = (x: t.TSType): void => {
          if (t.isTSUnionType(x)) return x.types.forEach(add);
          if (t.isTSParenthesizedType(x) && t.isTSUnionType(x.typeAnnotation)) return x.typeAnnotation.types.forEach(add);
          const key = generate(x).code;
          if (seen.has(key)) return;
          seen.add(key);
          members.push(x);
        };
        n.types.forEach(add);
        return members.length === 1 ? (members[0] ?? null) : members.length === n.types.length ? null : t.tsUnionType(members);
      }) as T,
  );
}

/** A type without its `undefined` member (`string | undefined` → `string`); `undefined` alone stays. */
export function withoutUndefined(type: t.TSType): t.TSType {
  if (!t.isTSUnionType(type)) return type;
  const rest = type.types.filter((x) => !t.isTSUndefinedKeyword(x));
  if (!rest.length) return type;
  return rest.length === 1 ? (rest[0] ?? type) : t.tsUnionType(rest);
}

/** `value ?? DEFAULT`, or a test for undefined alone where the type has null as a value of its own: React's default leaves null as it is. */
export function insteadOfUndefined(name: string, type: t.TSType, fallback: t.Expression): t.Expression {
  const hasNull = t.isTSNullKeyword(type) || (t.isTSUnionType(type) && type.types.some((x) => t.isTSNullKeyword(x)));
  if (!hasNull) return t.logicalExpression('??', t.identifier(name), fallback);
  return t.conditionalExpression(t.binaryExpression('===', t.identifier(name), t.identifier('undefined')), fallback, t.identifier(name));
}

/** Whether a default is a literal of exactly the input's type (`'Confirm'` for `string`), which `input()` infers itself. */
export function literalOfType(value: t.Expression, type: t.TSType): boolean {
  if (t.isStringLiteral(value) || (t.isTemplateLiteral(value) && !value.expressions.length)) return t.isTSStringKeyword(type);
  if (t.isNumericLiteral(value) || (t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument))) return t.isTSNumberKeyword(type);
  if (t.isBooleanLiteral(value)) return t.isTSBooleanKeyword(type);
  return false;
}

/** `import { Motion } from …` and `import type { MotionProps } from …` as one declaration (`import { Motion, type MotionProps }`). */
export function mergeTypeImports(declarations: t.ImportDeclaration[]): t.ImportDeclaration[] {
  const values = new Map<string, t.ImportDeclaration>();
  for (const d of declarations) if (d.importKind !== 'type' && d.specifiers.every((s) => t.isImportSpecifier(s))) values.set(d.source.value, d);
  return declarations.filter((d) => {
    const into = d.importKind === 'type' ? values.get(d.source.value) : undefined;
    if (!into || !d.specifiers.every((s) => t.isImportSpecifier(s))) return true;
    for (const s of d.specifiers) {
      if (!t.isImportSpecifier(s)) continue;
      s.importKind = 'type';
      into.specifiers.push(s);
    }
    return false;
  });
}
