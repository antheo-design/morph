import * as t from '@babel/types';
import type { StyleTree } from './engine.js';
import { codeValue, isCode, same, type NativeValue } from './native/values.js';
import { vary, type Question, type World } from './world.js';

/**
 * A style in every world that changes it. `style={{ color: tone }}` with a `tone` that nobody has to give is there or not,
 * and what a class says holds where it is not. That is said with the value itself where it can be: `tone`, when nothing
 * else says the colour, and `tone ?? '#ff0000'`.
 */
export const varyStyle = (compute: (world: World) => NativeValue | undefined, start?: World): StyleTree => settled(vary(compute, same, start));

export function settled(tree: StyleTree): StyleTree {
  if ('value' in tree) return tree;
  const { question } = tree;
  const [yes, no] = [settled(tree.yes), settled(tree.no)];
  const there = question.kind === 'test' ? question.there : undefined;
  if (!there || !('value' in yes) || !('value' in no) || !isCode(yes.value)) return { question, yes, no };
  const { code } = yes.value;
  const itself = codeValue(there);
  const isItself = (node: t.Node): boolean => t.isExpression(node) && same(codeValue(node), itself);
  const isPlain = isItself(code);
  // what reads a value when the app runs gives nothing for nothing
  const isRead = t.isCallExpression(code) && t.isIdentifier(code.callee) && code.arguments.length === 1 && isItself(code.arguments[0]!);
  if (no.value === undefined && (isPlain || isRead)) return yes;
  if (no.value === undefined || !isPlain || (typeof no.value !== 'string' && typeof no.value !== 'number')) return { question, yes, no };
  return { value: codeValue(t.logicalExpression('??', t.cloneNode(code), typeof no.value === 'string' ? t.stringLiteral(no.value) : t.valueToNode(no.value))) };
}

/**
 * Whether a value is code about something that a condition asks for first: `size === undefined ? 4 : Math.min(size, 9)`.
 * Such a value is worked out on that side only, where it cannot fail.
 */
export function failsWithout(value: NativeValue | undefined, question: Question): boolean {
  if (question.kind !== 'test' || !isCode(value) || !asksWhetherThere(question.code)) return false;
  const used = namesUsed(value.code);
  return [...namesUsed(question.code)].some((name) => used.has(name));
}

const isNothing = (node: t.Node): boolean => t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' });

/** `x === undefined`, `x != null`, `!x`, `x`: a condition on whether something has a value. */
function asksWhetherThere(code: t.Expression): boolean {
  if (t.isBinaryExpression(code)) return /^[!=]==?$/.test(code.operator) && (isNothing(code.left) || isNothing(code.right));
  return t.isUnaryExpression(code, { operator: '!' }) ? asksWhetherThere(code.argument) : t.isIdentifier(code) || t.isMemberExpression(code);
}

function namesUsed(code: t.Node): Set<string> {
  const names = new Set<string>();
  t.traverseFast(code, (n) => void (t.isIdentifier(n) && n.name !== 'undefined' && names.add(n.name)));
  return names;
}
