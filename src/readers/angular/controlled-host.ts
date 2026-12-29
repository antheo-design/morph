import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import { keyOf } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';
import { THIS } from './expressions.js';
import { textOf } from './parse.js';
import type { ClassFacts, Project } from './project.js';

/**
 * `controlField(() => ({ checked: this.on() }))` in the constructor, of the file Morph writes: the element around the
 * component is a field that shows what its host bindings say after every render, as one React controls does. Null where
 * there is none, or where it holds something else than the bindings say.
 */
export function controlledHost(facts: ClassFacts, project: Project, host: t.Node | null | undefined): t.ExpressionStatement | null {
  const names = new Set<string>();
  for (const s of project.files.statements(facts.file)) {
    if (!t.isImportDeclaration(s) || project.ownFile(project.files.resolve(facts.file, s.source.value)) !== 'controlled') continue;
    for (const x of s.specifiers) if (t.isImportSpecifier(x) && t.isIdentifier(x.imported, { name: 'controlField' })) names.add(x.local.name);
  }
  const made = facts.node.body.body.find((m): m is t.ClassMethod => t.isClassMethod(m, { kind: 'constructor' }));
  const call = made?.body.body.find((s): s is t.ExpressionStatement => t.isExpressionStatement(s) && t.isCallExpression(s.expression) && t.isIdentifier(s.expression.callee) && names.has(s.expression.callee.name));
  if (!call || !t.isObjectExpression(host)) return null;
  const [held] = (call.expression as t.CallExpression).arguments;
  const object = t.isArrowFunctionExpression(held) && t.isExpression(held.body) ? unwrap(held.body) : null;
  if (!t.isObjectExpression(object) || !object.properties.length) return null;
  const isSaid = object.properties.every((p) => {
    if (!t.isObjectProperty(p) || !t.isExpression(p.value)) return false;
    const binding = host.properties.find((h): h is t.ObjectProperty => t.isObjectProperty(h) && keyOf(h) === `[${keyOf(p)}]`);
    const said = binding && t.isExpression(binding.value) ? textOf(unwrap(binding.value)) : null;
    return said !== null && isSame(said, p.value);
  });
  return isSaid ? call : null;
}

/** Whether a binding and code of the class say the same: a binding has no `this`. */
function isSame(binding: string, code: t.Expression): boolean {
  let said: t.Expression;
  try {
    said = parseExpression(binding, { plugins: ['typescript'] });
  } catch {
    return false;
  }
  return t.isNodesEquivalent(said, withoutThis(t.expressionStatement(t.cloneNode(code))).expression);
}

/** `this.on()` as `on()`, in place; the parser has put a name for `this`. */
function withoutThis<T extends t.Node>(node: T): T {
  const own = (child: t.Node): t.Node => (t.isMemberExpression(child) && t.isIdentifier(child.object, { name: THIS }) && !child.computed ? child.property : withoutThis(child));
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const slots = node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>;
    const held = slots[key];
    if (Array.isArray(held)) slots[key] = held.map((one) => one && own(one));
    else if (held) slots[key] = own(held);
  }
  return node;
}
