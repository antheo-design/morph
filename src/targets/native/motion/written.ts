import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { bare } from '../elements/file.js';
import { returnsOf } from '../elements/shows.js';
import { functionCalled, heldBy, type Place } from '../look/read/place.js';
import { isDrawnAround, isOnIos, notOnIos, UNKNOWN_ON_IOS } from '../ios-filters.js';

/**
 * What code writes to a style, as far as it can be read while converting: every text a value can be, with a hole for each
 * part that is only known when it runs. What stands there tells whether native-runtime/element-written.ts, which reads
 * the whole text when the app runs, will know every function and unit in it.
 */

/** Stands for a part that is only known when it runs. */
export const HOLE = '\u0000';

const MANY = 48;

/** The texts a value can be. A value nothing is known of is one hole. */
export function textsOf(value: t.Node | null | undefined, place: Place, depth = 0): readonly string[] {
  const again = (one: t.Node | null | undefined, at = place): readonly string[] => textsOf(one, at, depth + 1);
  if (!t.isExpression(value) || depth > 8) return [HOLE];
  const node = bare(value);
  if (t.isStringLiteral(node)) return [node.value];
  if (t.isNumericLiteral(node)) return [String(node.value)];
  if (t.isNullLiteral(node)) return [''];
  if (t.isUnaryExpression(node, { operator: '-' }) && t.isNumericLiteral(node.argument)) return [String(-node.argument.value)];
  if (t.isConditionalExpression(node)) return few([...again(node.consequent), ...again(node.alternate)]);
  if (t.isLogicalExpression(node)) return few([...again(node.left), ...again(node.right)]);
  if (t.isTemplateLiteral(node)) return joined(node.quasis.flatMap((q, i) => [[q.value.cooked ?? ''], ...(node.expressions[i] ? [again(node.expressions[i])] : [])]));
  if (t.isBinaryExpression(node, { operator: '+' })) return joined([again(node.left), again(node.right)]);
  if (t.isIdentifier(node)) {
    const held = heldBy(node.name, place);
    if (held && t.isExpression(held.node) && held.node !== node) return again(held.node, held.place);
    const passed = held ? null : givenTo(place.scope.getBinding(node.name));
    return passed ? few(passed.flatMap((one) => (one ? again(one.node, { ...place, scope: one.scope }) : [HOLE]))) : [HOLE];
  }
  if (t.isCallExpression(node)) {
    if (t.isIdentifier(node.callee, { name: 'String' })) return again(node.arguments[0]);
    const called = t.isExpression(node.callee) ? functionCalled(node.callee, place) : null;
    const given = called && returnsOf(called.fn);
    if (called && given?.length) return few(given.flatMap((one) => again(one, called.place)));
  }
  return [HOLE];
}

const few = (texts: readonly string[]): readonly string[] => {
  const all = [...new Set(texts)];
  return all.length > MANY ? [HOLE] : all;
};

const joined = (parts: readonly (readonly string[])[]): readonly string[] => few(parts.reduce<string[]>((texts, part) => (texts.length > MANY ? texts : texts.flatMap((text) => part.map((next) => text + next))), ['']));

/** What the calls of a named function give for one of its parameters; null when somebody else may call it. */
export function givenTo(binding: Binding | undefined): { node: t.Expression; scope: Place['scope'] }[] | null {
  const fn = binding?.kind === 'param' && binding.constant ? binding.path.getFunctionParent() ?? (binding.path.isFunction() ? binding.path : null) : null;
  const calls = fn && callsOf(fn);
  if (!fn || !calls || !binding) return null;
  const at = fn.node.params.findIndex((p) => p === binding.identifier);
  const given = calls.map((call) => ({ node: call.node.arguments[at], scope: call.scope }));
  return at !== -1 && given.length && given.every((one): one is { node: t.Expression; scope: Place['scope'] } => t.isExpression(one.node)) ? given : null;
}

/** Every call of a function that has a name, when its name is used for nothing else. */
export function callsOf(fn: NodePath): NodePath<t.CallExpression>[] | null {
  const name = fn.isFunctionDeclaration() ? fn.node.id : fn.parentPath?.isVariableDeclarator() && t.isIdentifier(fn.parentPath.node.id) ? fn.parentPath.node.id : null;
  const binding = name && (fn.isFunctionDeclaration() ? fn.parentPath.scope : fn.scope.parent).getBinding(name.name);
  if (!binding?.constant || binding.path.parentPath?.isExportDeclaration() || binding.path.parentPath?.parentPath?.isExportDeclaration()) return null;
  const calls = binding.referencePaths.map((use) => (use.key === 'callee' && use.parentPath?.isCallExpression() ? use.parentPath : null));
  return calls.every((call): call is NodePath<t.CallExpression> => call !== null) ? calls : null;
}

const SHARED = '`var()` has its value from the style sheet, which nobody asks while the app runs';
const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
const IS_NUMBER = new RegExp(`^(?:${NUMBER})?%?$`);
const UNIT = '(?:px|%|r?em|[sld]?v(?:w|h|min|max)|in|cm|mm|pt|pc)';
const IS_LENGTH = new RegExp(`^(?:${NUMBER}${UNIT}|[-+]?0+(?:\\.0+)?|auto)$`);
const IS_ANGLE = new RegExp(`^(?:${NUMBER}(?:deg|grad|rad|turn)|0)$`);
const LENGTH = /^(?:width|height|(?:min|max)(?:Width|Height)|left|top|right|bottom|margin(?:Left|Top|Right|Bottom)?|padding(?:Left|Top|Right|Bottom)?|border(?:TopLeft|TopRight|BottomLeft|BottomRight)?Radius)$/;

/** `rotateY(4deg)` of a text, brackets inside brackets kept whole; null when something stands between the functions. */
function functionsIn(text: string): { name: string; given: string[] }[] | null {
  const found: { name: string; given: string[] }[] = [];
  let rest = text.trim();
  while (rest) {
    // a function that is put in whole
    if (rest.startsWith(HOLE)) {
      rest = rest.slice(1).trim();
      continue;
    }
    const [head = '', name = ''] = /^([a-z][\w-]*)\(/i.exec(rest) ?? [];
    if (!head) return null;
    let depth = 1;
    let end = head.length;
    const given = [''];
    for (; end < rest.length && depth > 0; end++) {
      const c = rest[end] ?? '';
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (depth === 1 && c === ',') given.push('');
      else if (depth > 0) given[given.length - 1] += c;
    }
    if (depth) return null;
    found.push({ name: name.replace(/^(translate|scale|rotate|skew)([xyz])$/i, (_, own: string, axis: string) => own.toLowerCase() + axis.toUpperCase()), given: given.map((one) => one.trim()) });
    rest = rest.slice(end).trim();
  }
  return found;
}

/** A sum of one kind of length; one that adds points to a share is none a phone can lay out. */
const isSum = (text: string): boolean => !(text.includes('%') && /[\d\u0000](?:px|r?em|v\w+)\b/.test(text));
const isLength = (text: string): boolean => (/^(?:calc|min|max|clamp)\(/.test(text) ? isSum(text) : text.includes(HOLE) || IS_LENGTH.test(text));

/** Why a phone shows a text otherwise; `isWorse` when what it shows would be wrong rather than a little less. */
export interface Unread {
  why: string;
  isWorse: boolean;
}

const no = (why: string): Unread => ({ why, isWorse: true });

function transform(text: string): Unread | null {
  if (text === 'none') return null;
  const functions = functionsIn(text);
  if (!functions) return no('it is no list of functions');
  for (const { name, given } of functions) {
    // a matrix of numbers, or a turn around any line, is one here as well
    if (/^(?:matrix(?:3d)?|rotate3d)$/.test(name)) {
      const count = { matrix: 6, matrix3d: 16, rotate3d: 4 }[name];
      const wrong = given.find((one, i) => !one.includes(HOLE) && !(name === 'rotate3d' && i === 3 ? IS_ANGLE : IS_NUMBER).test(one));
      if (wrong !== undefined || (given.length !== count && !given.some((one) => one.includes(HOLE)))) return no(`${name}(${given.join(', ').replaceAll(HOLE, '…')}) is nothing it can read`);
      continue;
    }
    const moves = /^translate(?:X|Y|Z|3d)?$/.test(name);
    if (!moves && !/^(?:scale(?:X|Y|3d)?|rotate(?:X|Y|Z)?|skew(?:X|Y)?|perspective)$/.test(name)) return no(`a phone has no ${name}() for a style that is written while it runs`);
    const isRead = (one: string): boolean => one.includes(HOLE) || (/^scale/.test(name) ? IS_NUMBER.test(one) && one !== '' : moves || name === 'perspective' ? IS_LENGTH.test(one) || /^(?:calc|min|max|clamp)\(/.test(one) : IS_ANGLE.test(one));
    const wrong = given.find((one) => !isRead(one));
    if (wrong !== undefined) return no(`${name}(${wrong.replaceAll(HOLE, '…')}) is nothing it can read`);
  }
  return null;
}

/** Whether a text adds points to a share, which a place or a size of a phone cannot be by itself. */
export const isMixed = (text: string): boolean => /^calc\(/.test(text.trim()) && !/\b(?:min|max|clamp|var|env|attr)\(/.test(text) && !isSum(text);

/** Why the text of a property cannot be read when the app runs, or shows as something else there; null when it can. `isSoft` where something around the element draws its `filter`. */
export function unread(property: string, text: string, isSoft = false): Unread | null {
  const value = text.trim();
  if (/\b(?:var|env|attr)\(/.test(value)) return no(SHARED);
  if (/^(?:inherit|initial|unset|revert|currentcolor)$/i.test(value)) return no(`'${value}' is worked out from what is around it, which is known only while converting`);
  if (value === HOLE) return property === 'filter' && !isSoft ? { why: UNKNOWN_ON_IOS, isWorse: false } : null;
  if (property === 'transform') return transform(value);
  if (LENGTH.test(property)) return isLength(value) ? null : no(`'${value.replaceAll(HOLE, '…')}' is no length it can lay out`);
  if (property === 'zIndex' && value === 'auto') return null;
  if (property === 'opacity' || property === 'zIndex') return IS_NUMBER.test(value.replaceAll(HOLE, '1')) ? null : no(`'${value.replaceAll(HOLE, '…')}' is no number`);
  if (property === 'visibility' || property === 'pointerEvents') return null;
  if (/^background(?:Image)?$/.test(property)) {
    if (/\burl\(/.test(value)) return no('a picture behind an element is put there while converting');
    const drawn = value.match(/[\w-]+-gradient\(/g) ?? [];
    return drawn.every((one) => /^(?:linear|radial)-gradient\($/.test(one)) ? null : no('it draws linear and radial gradients only');
  }
  if (property === 'filter') {
    const functions = value === 'none' ? [] : functionsIn(value);
    if (!functions || functions.some(({ name }) => name === 'url')) return no('it is no filter a phone has');
    const left = functions.find(({ name }) => !isOnIos(name) && !(isSoft && isDrawnAround(name)));
    return left ? { why: notOnIos(left.name), isWorse: false } : null;
  }
  return null;
}

/** The properties a view can be told while the app runs. `background` is its colour and its gradients. */
export const canTell = (property: string): boolean => LENGTH.test(property) || /^(?:transform|opacity|visibility|zIndex|pointerEvents|backgroundColor|background|backgroundImage|filter|boxShadow)$/.test(property);

/** What only a mouse or a browser's own drawing asks for. */
export const MEANS_NOTHING = /^(?:cursor|(?:webkit|Webkit)?[uU]serSelect|willChange|touchAction|(?:webkit|Webkit)TapHighlightColor|(?:webkit|Webkit)?[bB]ackfaceVisibility|contain)$/;

/** The words of CSS for a side in the direction of the text, by what they are in a language that is read from the left. */
export const PLAIN: Readonly<Record<string, string>> = {
  inlineSize: 'width', blockSize: 'height', minInlineSize: 'minWidth', maxInlineSize: 'maxWidth', minBlockSize: 'minHeight', maxBlockSize: 'maxHeight', insetBlockStart: 'top', insetBlockEnd: 'bottom',
};
