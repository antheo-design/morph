import * as t from '@babel/types';
import type { FunctionIR, ModuleIR } from './model.js';
import type { TypeOracle } from './oracle.js';
import { cloneWithRefs } from './rewrite.js';
import { templateExpressions } from '../targets/shared/inline.js';

/**
 * `useState(start)` with a function under a name (or `props.start`, `make(3)`): React calls it for the first value, and
 * a ref or a signal would hold the function itself. The function written on the spot is taken apart by lowering.
 */
export function callStartingFunctions(mod: ModuleIR, oracle: TypeOracle): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of fn.items) {
      if (item.kind !== 'state' || !item.givenBare || !item.init) continue;
      delete item.givenBare;
      const init = item.init;
      const kind = oracle.functionKind(mod.file, init.loc);
      if (kind === 'never') continue;
      const parts = typeParts(annotated(fn, init) ?? oracle.typeOfExpression(mod.file, init.loc));
      const there = parts.filter((p) => !t.isTSUndefinedKeyword(p) && !t.isTSNullKeyword(p));
      if (kind === 'function' || (there.length > 0 && there.every((p) => t.isTSFunctionType(p)))) {
        const mayBeMissing = parts.some((p) => t.isTSUndefinedKeyword(p) || t.isTSNullKeyword(p));
        item.init = mayBeMissing ? t.optionalCallExpression(init, [], true) : t.callExpression(init, []);
        continue;
      }
      // `start: T | (() => T)`: told apart as the code runs. What nothing is known of (`any`, a bare `T`) is a value
      const called = parts.find((p) => t.isTSFunctionType(p));
      if (!called) continue;
      const test = t.binaryExpression('===', t.unaryExpression('typeof', init), t.stringLiteral('function'));
      // (the casts: a `T` may be a function itself, so TypeScript can call neither and still sees both after the test)
      const values = parts.filter((p) => p !== called);
      const value = t.tsAsExpression(cloneWithRefs(init, fn), t.cloneNode(values.length === 1 ? values[0]! : t.tsUnionType(values), true));
      item.init = t.conditionalExpression(test, t.callExpression(t.tsAsExpression(cloneWithRefs(init, fn), t.cloneNode(called, true)), []), value);
    }
  }
}

/**
 * `setCount(addOne)`, `setOpen(next)` with `next: boolean | ((was: boolean) => boolean)`: React calls a function it is
 * given with the value there is. The targets write `count.set(…)` or an assignment, so the call is said here.
 */
export function callGivenFunctions(mod: ModuleIR, oracle: TypeOracle): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    const look = (root: t.Node): void =>
      t.traverse(root, (n, ancestors) => {
        if (!t.isCallExpression(n) || !t.isIdentifier(n.callee) || n.arguments.length !== 1 || fn.bindings.get(fn.refs.get(n.callee) ?? '')?.kind !== 'setter') return;
        const arg = n.arguments[0]!;
        if (!t.isIdentifier(arg) && !t.isMemberExpression(arg) && !t.isCallExpression(arg)) return;
        if (t.isIdentifier(arg, { name: 'undefined' })) return;
        const kind = oracle.functionKind(mod.file, arg.loc);
        if (kind === 'never') return;
        const used = new Set<string>();
        t.traverseFast(arg, (x) => void (t.isIdentifier(x) && used.add(x.name)));
        const previous = ['previous', 'prior', 'latest'].find((name) => !used.has(name))!;
        const updater = (body: t.Expression): t.Expression => t.arrowFunctionExpression([t.identifier(previous)], body);
        const parts = typeParts(writtenAt(arg, ancestors) ?? annotated(fn, arg) ?? oracle.typeOfExpression(mod.file, arg.loc));
        const called = parts.find((p) => t.isTSFunctionType(p));
        if (kind === 'function') {
          if (!parts.some((p) => t.isTSUndefinedKeyword(p) || t.isTSNullKeyword(p))) n.arguments[0] = updater(t.callExpression(arg, [t.identifier(previous)]));
          return;
        }
        if (!called) return;
        const values = parts.filter((p) => p !== called);
        if (!values.length) return;
        const test = t.binaryExpression('===', t.unaryExpression('typeof', arg), t.stringLiteral('function'));
        const value = t.tsAsExpression(cloneWithRefs(arg, fn), t.cloneNode(values.length === 1 ? values[0]! : t.tsUnionType(values), true));
        n.arguments[0] = updater(t.conditionalExpression(test, t.callExpression(t.tsAsExpression(cloneWithRefs(arg, fn), t.cloneNode(called, true)), [t.identifier(previous)]), value));
      });
    for (const item of fn.items) for (const value of Object.values(item)) for (const v of Array.isArray(value) ? value : [value]) if (t.isNode(v)) look(v);
    if ('template' in fn) for (const e of templateExpressions(fn.template as Parameters<typeof templateExpressions>[0])) look(e);
    if ('returns' in fn && t.isNode(fn.returns)) look(fn.returns);
  }
}

/** The type written at the parameter a name stands for, of the functions around it. */
function writtenAt(e: t.Expression, ancestors: readonly { node: t.Node }[]): t.TSType | null {
  if (!t.isIdentifier(e)) return null;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const around = ancestors[i]!.node;
    if (!t.isFunction(around)) continue;
    const own = around.params.map((p) => (t.isAssignmentPattern(p) ? p.left : p)).find((p): p is t.Identifier => t.isIdentifier(p, { name: e.name }));
    if (own) return t.isTSTypeAnnotation(own.typeAnnotation) ? own.typeAnnotation.typeAnnotation : null;
  }
  return null;
}

const typeParts = (type: t.TSType | null): t.TSType[] => {
  if (!type) return [];
  if (t.isTSParenthesizedType(type)) return typeParts(type.typeAnnotation);
  return t.isTSUnionType(type) ? type.types.flatMap(typeParts) : [type];
};

/** The type written at a parameter or a prop: a type parameter in it has no name outside the function. */
function annotated(fn: FunctionIR, init: t.Expression): t.TSType | null {
  // (a hook's parameter is a function by now, called for its value)
  const read = t.isCallExpression(init) && !init.arguments.length && 'params' in fn;
  const e = read ? init.callee : init;
  if (!t.isIdentifier(e)) return null;
  if ('props' in fn && Array.isArray(fn.props)) {
    const prop = (fn.props as { local: string; type: t.TSType | null; optional: boolean }[]).find((p) => p.local === fn.refs.get(e));
    return prop?.type ? (prop.optional ? t.tsUnionType([prop.type, t.tsUndefinedKeyword()]) : prop.type) : null;
  }
  const params = 'params' in fn ? (fn.params as t.Function['params']) : [];
  for (const p of params) {
    const id = t.isAssignmentPattern(p) ? p.left : p;
    if (!t.isIdentifier(id, { name: e.name }) || !t.isTSTypeAnnotation(id.typeAnnotation)) continue;
    const written = id.typeAnnotation.typeAnnotation;
    const gives = t.isTSFunctionType(written) && t.isTSTypeAnnotation(written.typeAnnotation) ? written.typeAnnotation.typeAnnotation : null;
    const type = read ? gives : written;
    return type && id.optional && !read ? t.tsUnionType([type, t.tsUndefinedKeyword()]) : type;
  }
  return null;
}
