import * as t from '@babel/types';
import type { ComponentIR, ModuleIR, TNode } from './model.js';
import type { TypeOracle } from './oracle.js';
import { cloneWithRefs } from './rewrite.js';

/**
 * `{count && <Badge/>}` renders `0` in React when `count` is 0 (and `NaN` when it is NaN): React renders a falsy number,
 * and nothing for `false`, `''`, null or undefined. A template's conditional renders nothing when its test fails, so a
 * conditional lowered from `&&` (marked `rendersFalsy`) gets the missing branch here, by the type the checker gives the
 * test where React wrote it:
 * - always a number (or null/undefined, which render nothing): an else branch that renders the value;
 * - sometimes a number (`number | boolean`, an unknown type): an else branch for when it is a number;
 * - never a number (a boolean, a string, an object): nothing to add.
 * Runs on every web target's IR before layout, so every target prints the branch its own way.
 */
export function resolveFalsyRenders(mod: ModuleIR, oracle: TypeOracle): void {
  for (const c of mod.components) {
    visit(c.template, c, mod.file, oracle);
    for (const f of c.fragments) visit(f.template, c, mod.file, oracle);
  }
}

/** What the checker says of a test; where it cannot say, the code may still show that it is no number. */
function kindOfTest(test: t.Expression, ir: ComponentIR, file: string, oracle: TypeOracle): 'number' | 'maybe' | 'never' {
  const kind = oracle.numberKind(file, test.loc);
  return kind === 'maybe' && isNoNumber(test, ir) ? 'never' : kind;
}

/** `!x`, `a > b`, a text, and a state, constant or prop of the component whose type or first value says as much. */
function isNoNumber(e: t.Node | null | undefined, ir: ComponentIR): boolean {
  if (t.isBooleanLiteral(e) || t.isStringLiteral(e) || t.isTemplateLiteral(e) || t.isUnaryExpression(e, { operator: '!' })) return true;
  if (t.isBinaryExpression(e)) return /^(?:[<>]=?|[!=]==?|in|instanceof)$/.test(e.operator);
  if (t.isLogicalExpression(e)) return isNoNumber(e.left, ir) && isNoNumber(e.right, ir);
  if (t.isConditionalExpression(e)) return isNoNumber(e.consequent, ir) && isNoNumber(e.alternate, ir);
  const name = t.isIdentifier(e) ? ir.refs.get(e) : undefined;
  if (name === undefined) return false;
  for (const item of ir.items) {
    // (a state's setter takes only what its first value or its type allows)
    if (item.kind === 'state' && item.name === name) return item.type ? isNoNumberType(item.type) : isNoNumber(item.init, ir);
    if (item.kind === 'derived' && t.isIdentifier(item.id, { name })) return item.declKind === 'const' && (item.type ? isNoNumberType(item.type) : !item.memo && isNoNumber(item.init, ir));
  }
  const prop = ir.props.find((p) => p.local === name);
  return !!prop && (prop.type ? isNoNumberType(prop.type) : isNoNumber(prop.defaultValue, ir));
}

function isNoNumberType(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) return type.types.every(isNoNumberType);
  if (t.isTSParenthesizedType(type)) return isNoNumberType(type.typeAnnotation);
  if (t.isTSLiteralType(type)) return t.isBooleanLiteral(type.literal) || t.isStringLiteral(type.literal);
  return t.isTSBooleanKeyword(type) || t.isTSStringKeyword(type) || t.isTSNullKeyword(type) || t.isTSUndefinedKeyword(type) || t.isTSArrayType(type) || t.isTSTupleType(type) || t.isTSFunctionType(type) || (t.isTSTypeLiteral(type) && type.members.length > 0);
}

/** Puts one node in the place of another. */
function become(n: TNode, other: TNode): void {
  for (const key of Object.keys(n)) Reflect.deleteProperty(n, key);
  Object.assign(n, other);
}

function visit(n: TNode, ir: ComponentIR, file: string, oracle: TypeOracle): void {
  switch (n.type) {
    case 'if': {
      for (const b of n.branches) for (const c of b.children) visit(c, ir, file, oracle);
      if (n.dropsFalsy) {
        delete n.dropsFalsy;
        // what is no number shows nothing when it is falsy, with a test and without
        const [only] = n.branches;
        if (only?.test && only.children.length === 1 && kindOfTest(only.test, ir, file, oracle) === 'never') become(n, only.children[0]!);
        return;
      }
      if (!n.rendersFalsy) return;
      delete n.rendersFalsy;
      const first = n.branches[0];
      // a later branch (`a && b` never has one) would already render something for the falsy value
      if (!first?.test || n.branches.length !== 1) return;
      const kind = kindOfTest(first.test, ir, file, oracle);
      if (kind === 'never') return;
      const value: TNode = { type: 'expr', expr: cloneWithRefs(first.test, ir) };
      const test = kind === 'number' ? null : t.binaryExpression('===', t.unaryExpression('typeof', cloneWithRefs(first.test, ir)), t.stringLiteral('number'));
      n.branches.push({ test, children: [value] });
      return;
    }
    case 'element':
      for (const a of n.attrs) if (a.kind === 'slotProp') for (const c of a.children) visit(c, ir, file, oracle);
      for (const c of n.children) visit(c, ir, file, oracle);
      return;
    case 'slot':
      for (const c of n.fallback) visit(c, ir, file, oracle);
      return;
    case 'for':
    case 'fragment':
    case 'keyed':
    case 'presence':
      for (const c of n.children) visit(c, ir, file, oracle);
      return;
    case 'text':
    case 'expr':
    case 'render':
    case 'unconverted':
      return;
  }
}
