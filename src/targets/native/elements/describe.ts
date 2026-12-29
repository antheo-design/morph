import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { not } from './build.js';
import { attributeOf, bare, isQuiet, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import { isNothing, isOnlyText, jsxText, shownIn } from './shows.js';

/**
 * `aria-describedby={error ? errorId : hintId}` points a screen reader at another element's words. A phone has no such
 * link, but it reads a hint out after a control's name: this finds the words the ids stand for, as a value the control can
 * be given itself (`error ? error : hint`). Null when an id leads to no element of the file, or to more than words.
 */
export function describedWords(view: FileView, element: SourceElement, ids: t.Expression): t.Expression | null {
  const { scope } = element;
  const node = bare(ids);
  const name = t.isIdentifier(node) ? node.name : null;
  const named = elementWithId(view, node, scope);
  if (named) {
    const words = wordsIn(view, named.node, named.scope, scope);
    return words && !isUndefined(words) ? whileShown(named, element, trimmed(words)) : null;
  }
  if (t.isNullLiteral(node) || name === 'undefined') return t.identifier('undefined');
  if (t.isStringLiteral(node)) return severalWords(view, element, node.value);
  if (t.isConditionalExpression(node)) {
    const [yes, no] = [describedWords(view, element, node.consequent), describedWords(view, element, node.alternate)];
    return yes && no ? when(node.test, yes, no) : null;
  }
  if (t.isLogicalExpression(node, { operator: '&&' })) {
    const words = describedWords(view, element, node.right);
    return words && when(node.left, words, t.identifier('undefined'));
  }
  const held = name === null ? null : view.valueOf(name, scope);
  return t.isExpression(held) ? describedWords(view, element, held) : null;
}

/** `aria-describedby="hint limit"`: the words of each, one after the other. */
function severalWords(view: FileView, element: SourceElement, ids: string): t.Expression | null {
  const parts = ids.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const words = parts.map((part) => describedWords(view, element, t.stringLiteral(part)));
  return words.every((w) => w !== null) ? joined(view, words.flatMap((w, i) => (i ? [t.stringLiteral(' '), w] : [w])), element.scope) : null;
}

/**
 * The words of the `<label htmlFor>` of a control in the same file, as a value the control can be named by. Null when no
 * label names it, or when that one holds more than words.
 */
export function labelWords(view: FileView, element: SourceElement): t.Expression | null {
  const own = attributeOf(element.node, 'id');
  const id = own && bare(valueOfAttribute(own));
  const wanted = id ? written(view, id) : null;
  if (!id || wanted === null) return null;
  const label = view.elements.find((e) => {
    const named = e.tag === 'label' ? attributeOf(e.node, 'htmlFor') : undefined;
    return !!named && written(view, bare(valueOfAttribute(named))) === wanted && sameNames(id, element.scope, e.scope);
  });
  const words = label ? wordsIn(view, label.node, label.scope, element.scope) : null;
  return label && words && !isUndefined(words) ? whileShown(label, element, trimmed(words)) : null;
}

/** Whether a control of the file says the words of a label itself, so that the label has nobody to tell them to. */
export function isLabelHeard(view: FileView, label: SourceElement): boolean {
  const target = attributeOf(label.node, 'htmlFor');
  const id = target && bare(valueOfAttribute(target));
  const wanted = id ? written(view, id) : null;
  if (!id || wanted === null) return false;
  return view.elements.some((e) => {
    const own = /^(?:input|select|textarea|button)$/.test(e.tag ?? '') ? attributeOf(e.node, 'id') : undefined;
    return !!own && written(view, bare(valueOfAttribute(own))) === wanted && sameNames(id, label.scope, e.scope) && (isNamed(e) || labelWords(view, e) !== null);
  });
}

/** Whether an element says its name itself. */
export const isNamed = ({ node }: SourceElement): boolean => !!attributeOf(node, 'aria-label') || !!attributeOf(node, 'aria-labelledby');

/** The name an SVG gives itself for screen readers: `<title>Close</title>`, also one that is only there at times. */
export function svgTitle(view: FileView, { node, scope }: SourceElement): t.Expression | null {
  const child = node.children.find((c) => {
    let holds = false;
    t.traverseFast(c, (n) => void (holds ||= t.isJSXElement(n) && view.element(n)?.tag === 'title'));
    return holds;
  });
  const words = child ? wordsIn(view, child, scope, scope) : null;
  return words && !isUndefined(words) ? trimmed(words) : null;
}

function elementWithId(view: FileView, id: t.Expression, scope: Scope): SourceElement | null {
  const wanted = written(view, id);
  if (wanted === null) return null;
  return (
    view.elements.find((e) => {
      const own = attributeOf(e.node, 'id');
      if (!own) return false;
      const value = bare(valueOfAttribute(own));
      return written(view, value) === wanted && sameNames(value, e.scope, scope);
    }) ?? null
  );
}

/** An id as it is written; a string by what it says, however it is quoted. */
function written(view: FileView, id: t.Expression): string | null {
  if (t.isStringLiteral(id)) return JSON.stringify(id.value);
  if (!t.isIdentifier(id) && !t.isTemplateLiteral(id) && !t.isMemberExpression(id) && !t.isBinaryExpression(id)) return null;
  return id.start == null || id.end == null ? null : view.ctx.code.slice(id.start, id.end);
}

/** Whether every name in a value means the same in two places. */
function sameNames(value: t.Node, there: Scope, here: Scope): boolean {
  let same = true;
  t.traverseFast(value, (n) => {
    if (t.isIdentifier(n) && there.getBinding(n.name) !== here.getBinding(n.name)) same = false;
  });
  return same;
}

/**
 * What a piece of markup says, as one value that can be read from the scope `here` too: `undefined` where it says nothing,
 * null when it holds more than words.
 */
function wordsIn(view: FileView, node: t.Node, there: Scope, here: Scope): t.Expression | null {
  if (t.isJSXText(node)) return t.stringLiteral(jsxText(node.value));
  if (t.isJSXEmptyExpression(node)) return t.identifier('undefined');
  if (t.isJSXExpressionContainer(node)) return wordsIn(view, node.expression, there, here);
  if (t.isJSXElement(node) || t.isJSXFragment(node)) {
    // an icon or a component may say something of its own
    if (t.isJSXElement(node) && !view.element(node)?.tag) return null;
    const words = node.children.map((child) => wordsIn(view, child, there, here));
    return words.every((w) => w !== null) ? joined(view, words, here) : null;
  }
  if (!t.isExpression(node) || !sameNames(node, there, here)) return null;
  const value = bare(node);
  if (t.isConditionalExpression(value)) {
    const [yes, no] = [wordsIn(view, value.consequent, there, here), wordsIn(view, value.alternate, there, here)];
    return yes && no && when(value.test, yes, no);
  }
  if (t.isLogicalExpression(value, { operator: '&&' })) {
    const words = wordsIn(view, value.right, there, here);
    return words && when(value.left, words, t.identifier('undefined'));
  }
  const shows = shownIn(view).of(value, there);
  if (isNothing(shows)) return t.identifier('undefined');
  // a name can stand for markup of words, which is not a value to read out
  const isValue = t.isStringLiteral(value) || t.isTemplateLiteral(value) || view.ctx.oracle.elementKind(view.ctx.file, value.loc).element === false;
  return isOnlyText(shows) && isValue ? t.cloneNode(value) : null;
}

/** `test ? yes : no`, asking nothing twice; words that are shown when there are any are `words || undefined`. */
function when(test: t.Expression, yes: t.Expression, no: t.Expression): t.Expression {
  const same = (other: t.Expression): boolean => t.isNodesEquivalent(test, other);
  const isOn = t.isConditionalExpression(yes) && same(yes.test) ? yes.consequent : t.isLogicalExpression(yes, { operator: '||' }) && same(yes.left) && isUndefined(yes.right) ? yes.left : yes;
  const isOff = !t.isConditionalExpression(no) ? no : same(no.test) ? no.alternate : t.isNodesEquivalent(not(test), no.test) ? no.consequent : no;
  if (isUndefined(isOn) && isUndefined(isOff)) return isOn;
  return isUndefined(isOff) && same(isOn) ? t.logicalExpression('||', isOn, isOff) : t.conditionalExpression(t.cloneNode(test), isOn, isOff);
}

/** The words of an element that is only there at times, `{error && <p id="error">…</p>}`: none while it is not. Null when that cannot be asked here. */
function whileShown(named: SourceElement, asked: SourceElement, words: t.Expression): t.Expression | null {
  let value = words;
  for (let path: NodePath = named.path; path.parentPath && !path.parentPath.isFunction(); path = path.parentPath) {
    const { node } = path.parentPath;
    // what stands around both is there for both
    if (asked.path.findParent((p) => p.node === node)) break;
    const test = t.isLogicalExpression(node, { operator: '&&' }) && path.key === 'right' ? node.left : t.isConditionalExpression(node) && path.key !== 'test' ? node.test : null;
    if (!test) continue;
    if (!isQuiet(test) || !sameNames(test, named.scope, asked.scope)) return null;
    value = when(path.key === 'alternate' ? not(t.cloneNode(test)) : test, value, t.identifier('undefined'));
  }
  return value;
}

const trimmed = (words: t.Expression): t.Expression => (t.isStringLiteral(words) ? t.stringLiteral(words.value.trim()) : words);
const isUndefined = (node: t.Expression): boolean => t.isIdentifier(node, { name: 'undefined' });

/** Words one after the other as one value. What may be missing between them adds nothing. */
function joined(view: FileView, all: readonly t.Expression[], scope: Scope): t.Expression {
  /** The value with an empty string where it is nothing. */
  const orEmpty = (part: t.Expression): t.Expression => {
    if (isUndefined(part)) return t.stringLiteral('');
    if (t.isConditionalExpression(part)) return t.conditionalExpression(part.test, orEmpty(part.consequent), orEmpty(part.alternate));
    if (t.isLogicalExpression(part, { operator: '||' }) && isUndefined(part.right)) return t.logicalExpression('||', part.left, t.stringLiteral(''));
    return !t.isStringLiteral(part) && shownIn(view).of(part, scope).empty ? t.logicalExpression('??', part, t.stringLiteral('')) : part;
  };
  const parts = all.filter((p) => !isUndefined(p) && !(t.isStringLiteral(p) && p.value === ''));
  const [only, more] = parts;
  if (!only) return t.identifier('undefined');
  if (!more) return only;
  const quasis = [''];
  const values: t.Expression[] = [];
  for (const part of parts) {
    if (t.isStringLiteral(part)) quasis[quasis.length - 1] += part.value;
    else {
      values.push(orEmpty(part));
      quasis.push('');
    }
  }
  if (!values.length) return t.stringLiteral(quasis[0] ?? '');
  return t.templateLiteral(quasis.map((q, i) => t.templateElement({ raw: q.replace(/[`\\]|\$\{/g, '\\$&'), cooked: q }, i === quasis.length - 1)), values);
}
