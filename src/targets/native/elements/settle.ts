import type { Binding, NodePath, Visitor } from '@babel/traverse';
import * as t from '@babel/types';
import type { NodeWrite } from '../plan.js';
import { ARIA_WITHOUT_USE } from './access.js';
import { attributeName, bare, isQuiet, type FileView } from './file.js';
import { asksForControl } from './inside.js';
import { elementKinds, kindOfTag, makesPictures, memberName, ON_EVERY_NODE, outOfTypes } from './nodes.js';
import { ownReads } from './refs.js';
import { isBehaviour } from '../libraries/ui-sdk.js';
import { picksFiles } from './types.js';
import { doesNothing, isEffect, isInTree, removeStatement } from './statements.js';
import { namesIn } from './unused.js';

/** Puts something in the place of what refs.ts found and no pass took over, and says what is lost with it. */

/** What a finger never does, so that a handler for it misses nothing. */
const NEVER_SENT = /^(?:wheel|mousewheel|mouse(?:enter|leave|over|out)|pointer(?:enter|leave|over|out)|drag\w*|drop|copy|cut|paste)$/;

const SAYS: Readonly<Record<NodeWrite['what'], (name: string | null, reads: boolean) => string>> = {
  style: (name, reads) =>
    reads
      ? `Reading ${name ? `style.${name}` : 'the style'} of an element gives nothing on a phone, whose elements have no style to read: keep the value in state.`
      : `Setting ${name ? `style.${name}` : 'a style'} on an element does nothing on a phone, whose elements have no style to write to: keep the value in state and give it to the element's style.`,
  class: () => 'The classes of an element cannot be read or changed on a phone: keep the condition in state and use it in className.',
  attribute: (name, reads) =>
    reads ? `${name ? `The attribute ${name}` : 'An attribute'} cannot be read from an element on a phone: read it from where it was given.` : `Setting ${name ? `the attribute ${name}` : 'an attribute'} on an element does nothing on a phone: keep the value in state and pass it as a prop.`,
  content: (name) => `${name ?? 'Writing content'} does nothing on a phone: what an element holds comes only from what React renders.`,
  scroll: (name) => `${name ?? 'Scrolling'} does nothing here: only a ScrollView scrolls on a phone, with a ref to it and its scrollTo().`,
  query: (name) => `${name ?? 'A search'}() finds nothing: a phone has no document to search. Use a ref to the element you mean.`,
  listener: (name) => (name && NEVER_SENT.test(name) ? `The handler for "${name}" is left out: a phone never sends it.` : `An element of a phone takes no listener${name ? ` for "${name}"` : ''}: give the element the prop for it, as in onPointerDown={…}.`),
  animation: () => 'This animation does not play: an element of a phone has no animate(). Animate a value in state with Motion or Reanimated.',
  other: (name) => (name === 'click' ? 'click() presses nothing on this element of a phone: call its handler.' : `An element of a phone has no ${name ?? 'such member'}: this does nothing.`),
};

const isAssignment = (node: t.Node): boolean => t.isAssignmentExpression(node) || t.isUpdateExpression(node) || t.isUnaryExpression(node) || (t.isCallExpression(node) && memberName(node.callee) === 'assign');

/**
 * Reports what no pass took over and leaves it out. The names it was made of are added to `names`: what only it used goes
 * with it.
 */
export function settleWrites(view: FileView, names: Set<Binding>): void {
  const { ctx } = view;
  const left = new Map(ctx.writes.filter((w) => w.takenBy === null || w.takenBy === 'elements').map((w) => [w.node, w]));
  const own = ownReads(view);
  if (!left.size && !own.size) return;
  const touched = new Set<NodePath<t.Function>>();
  const visitor: Visitor = {
    enter(path) {
      const value = own.get(path.node);
      if (value) {
        own.delete(path.node);
        // nothing is left to say that it is there: `dataset.id!`
        const { parentPath } = path;
        return void (parentPath?.isTSNonNullExpression() ? parentPath : path).replaceWith(value);
      }
      const write = left.get(path.node);
      if (!write || !isInTree(path)) return;
      left.delete(path.node);
      const reads = t.isMemberExpression(path.node) || t.isOptionalMemberExpression(path.node);
      for (let fn = path.getFunctionParent(); fn; fn = fn.getFunctionParent()) touched.add(fn);
      if (write.takenBy === null) {
        const isHover = !reads && write.what === 'style' && !write.isIdle && isOfMouse(view, path);
        const isUnheard = write.what === 'attribute' && !reads && ARIA_WITHOUT_USE.has(write.name ?? '');
        const isIdle = write.isIdle || isUnheard || isHover || (write.what === 'listener' && NEVER_SENT.test(write.name ?? ''));
        const says = isHover ? `${write.name ? `style.${write.name}` : 'A style'} is only written while a mouse is over the element, as an effect of hovering, which a finger has not: it is left out.` : isUnheard ? `${write.name} is left out: a phone's screen reader follows the order of the screen, and asks nobody for it.` : write.isIdle ? `Setting ${write.name ? `style.${write.name}` : 'this'} on an element means nothing on a phone, which has no mouse.` : write.why ? `Setting ${write.name ? `style.${write.name}` : 'a style'} on this element does nothing on a phone: ${write.why}.` : SAYS[write.what](write.name, reads);
        ctx.report('native-node', isIdle ? 'info' : 'error', says, path.node);
      }
      namesIn(path.node, path.scope, names);
      const answer = answerTo(view, write, path.node);
      // nothing follows from what is not there: `el.querySelector('input')!.value` goes as a whole
      const whole = isNothing(answer) ? endOfChain(path) : path;
      const { path: at, parent } = outOfTypes(whole);
      if (parent?.isExpressionStatement()) return removeStatement(parent);
      if (parent?.isArrowFunctionExpression() && at.key === 'body') return void at.replaceWith(t.blockStatement([]));
      putIn(whole, whole === path ? answer : t.identifier('undefined'));
    },
  };
  // what stood in the branch that an answer picked has moved, and is looked at again where it stands now
  for (let before = Infinity; left.size + own.size && left.size + own.size < before; ) {
    before = left.size + own.size;
    view.program.traverse(visitor);
  }
  for (const fn of touched) tidy(fn, names);
}

/** A function that lost something: an effect that does nothing any more goes, and a callback does not take what it no longer reads. */
function tidy(fn: NodePath<t.Function>, names: Set<Binding>): void {
  const call = fn.parentPath;
  if (!fn.node || !call) return;
  if (call.isJSXExpressionContainer()) {
    const { parentPath: attribute } = call;
    if (!attribute.isJSXAttribute() || !/^on[A-Z]/.test(attributeName(attribute.node)) || !doesNothing(fn.node.body)) return dropUnread(fn);
    namesIn(fn.node, fn.scope, names);
    return attribute.remove();
  }
  if (!call.isCallExpression() || fn.key !== 0 || (!isEffect(call) && !/^(?:forEach|map|flatMap|filter|some|every|find|then|catch)$/.test(memberName(call.node.callee) ?? ''))) return;
  if (isEffect(call) && call.parentPath.isExpressionStatement() && doesNothing(fn.node.body)) {
    namesIn(call.node, call.scope, names);
    call.parentPath.remove();
  } else dropUnread(fn);
}

function dropUnread(fn: NodePath<t.Function>): void {
  const last = fn.node.params.at(-1);
  if (!t.isIdentifier(last)) return;
  let read = false;
  t.traverseFast(fn.node.body, (n) => {
    if (t.isIdentifier(n, { name: last.name })) read = true;
  });
  if (!read) fn.node.params.pop();
}

/** All of `el.querySelector('input')!.value`, from its first part. */
export function endOfChain(path: NodePath): NodePath {
  const { path: at, parent } = outOfTypes(path);
  return parent && (at.key === 'object' || at.key === 'callee') ? endOfChain(parent) : path;
}

const typed = (value: t.Expression, type: t.TSType): t.Expression => t.tsAsExpression(value, type);
const reference = (name: string, ...args: t.TSType[]): t.TSType => t.tsTypeReference(t.identifier(name), args.length ? t.tsTypeParameterInstantiation(args) : null);
const orElse = (type: t.TSType, other: t.TSType): t.TSType => t.tsUnionType([type, other]);

/** The type of the element a question is for: `querySelector<HTMLInputElement>(…)`, `querySelector('input')`. */
function elementAsked(node: t.Node): t.TSType {
  if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return reference('HTMLElement');
  const [given] = t.isTSTypeParameterInstantiation(node.typeParameters) ? node.typeParameters.params : [];
  if (given) return t.cloneNode(given);
  const [selector] = node.arguments;
  return reference(kindOfTag(t.isStringLiteral(selector) ? selector.value : ''));
}

/** What code gets that uses the answer: what a browser says when there is nothing, with the type it had there. */
function answerTo(view: FileView, write: NodeWrite, node: t.Node): t.Expression {
  const { ctx } = view;
  const isTyped = /\.tsx?$/.test(ctx.file);
  const as = (value: t.Expression, type: () => t.TSType): t.Expression => (isTyped ? typed(value, type()) : value);
  // the browser's name for it, which the types of the file are turned from afterwards (types.ts)
  const element = (): t.TSType => elementAsked(node);
  const string = t.tsStringKeyword();
  const method = t.isCallExpression(node) || t.isOptionalCallExpression(node) ? memberName(node.callee) : null;
  switch (write.what) {
    case 'query':
      if (method === 'closest' || method === 'querySelector') return as(t.nullLiteral(), () => orElse(element(), t.tsNullKeyword()));
      if (method === 'getAttribute') return as(t.nullLiteral(), () => orElse(string, t.tsNullKeyword()));
      if (method === 'getAttributeNames') return as(t.arrayExpression([]), () => t.tsArrayType(string));
      return method?.startsWith('has') || method?.endsWith('atches') || method?.endsWith('Selector') ? t.booleanLiteral(false) : as(t.arrayExpression([]), () => t.tsArrayType(element()));
    case 'class':
      if (method) return t.booleanLiteral(false);
      return memberName(node) === 'classList' ? as(t.arrayExpression([]), () => t.tsArrayType(string)) : isAssignment(node) ? t.identifier('undefined') : t.stringLiteral('');
    case 'style':
      if (isAssignment(node)) return t.identifier('undefined');
      return method !== null || memberName(node) !== 'style' ? t.stringLiteral('') : as(t.objectExpression([]), () => reference('Record', string, string));
    case 'attribute':
      if (method === 'toggleAttribute') return t.booleanLiteral(false);
      if (memberName(node) === 'dataset') return as(t.objectExpression([]), () => reference('Record', string, orElse(string, t.tsUndefinedKeyword())));
      return isAssignment(node) || method !== null ? t.identifier('undefined') : as(t.identifier('undefined'), () => orElse(string, t.tsUndefinedKeyword()));
    case 'content':
      return isAssignment(node) || method !== null ? t.identifier('undefined') : t.stringLiteral('');
    case 'animation':
      return method === 'getAnimations' ? as(t.arrayExpression([]), () => t.tsArrayType(reference('Animation'))) : t.newExpression(t.identifier(ctx.helper('element-animation', 'EndedAnimation')), []);
    default:
      return t.identifier('undefined');
  }
}

/** Whether a value the output says outright holds or does not; null when it is not known by looking at it. */
function truthOf(value: t.Expression): boolean | null {
  const node = bare(value);
  if (t.isBooleanLiteral(node)) return node.value;
  if (t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' }) || t.isStringLiteral(node, { value: '' })) return false;
  return t.isArrayExpression(node) || t.isObjectExpression(node) ? true : null;
}

/** Whether only the truth of a value is asked for where it stands. */
function isCondition(path: NodePath): boolean {
  const { path: at, parent } = outOfTypes(path);
  if (parent?.isLogicalExpression() && parent.node.operator !== '??') return isCondition(parent);
  return !!parent && (parent.isUnaryExpression({ operator: '!' }) || ((parent.isIfStatement() || parent.isConditionalExpression() || parent.isLoop()) && at.key === 'test'));
}

/**
 * Puts a value that is known in the place of an expression, and settles what hangs on it: `if (el.closest('a')) return;`
 * goes, `el.getAttribute('id') ?? key` is `key`.
 */
export function putIn(path: NodePath, value: t.Expression): void {
  const { path: at, parent } = outOfTypes(path);
  const truth = truthOf(value);
  if (truth === null || !parent) return void path.replaceWith(value);
  if (parent.isUnaryExpression({ operator: '!' })) return putIn(parent, t.booleanLiteral(!truth));
  if (parent.isConditionalExpression() && at.key === 'test') return void parent.replaceWith(truth ? parent.node.consequent : parent.node.alternate);
  if (parent.isIfStatement() && at.key === 'test') return takeBranch(parent, truth ? parent.node.consequent : parent.node.alternate);
  if (parent.isLogicalExpression()) {
    const { operator, left, right } = parent.node;
    if (at.key === 'left') {
      const decides = operator === '??' ? !isNothing(value) : (operator === '||') === truth;
      return decides ? putIn(parent, value) : void parent.replaceWith(right);
    }
    // `open && false && close()` says what `open && false` does, and nothing after it runs
    if (operator === '&&' && !truth && !isCondition(parent)) {
      path.replaceWith(value);
      for (let { path: whole, parent: around } = outOfTypes(parent); around?.isLogicalExpression({ operator: '&&' }) && whole.key === 'left'; { path: whole, parent: around } = outOfTypes(around)) around.replaceWith(parent.node);
      return;
    }
    if (operator !== '??' && isCondition(parent)) return (operator === '||') === truth ? putIn(parent, t.booleanLiteral(truth)) : void parent.replaceWith(left);
  }
  path.replaceWith(value);
}

const isNothing = (value: t.Expression): boolean => t.isNullLiteral(bare(value)) || t.isIdentifier(bare(value), { name: 'undefined' });

function takeBranch(statement: NodePath<t.IfStatement>, taken: t.Statement | null | undefined): void {
  if (!taken || (t.isBlockStatement(taken) && !taken.body.length)) return removeStatement(statement);
  const body = t.isBlockStatement(taken) && statement.inList ? taken.body : [taken];
  // nothing runs after a statement that leaves
  if (statement.inList && body.some((s) => t.isReturnStatement(s) || t.isThrowStatement(s))) for (const after of statement.getAllNextSiblings()) if (!after.isFunctionDeclaration()) after.remove();
  statement.replaceWithMultiple(body);
}

/** The browser's classes a phone has too; the ones for each tag it has not, and asking for one stops the app. */
const CLASSES = new Set(['HTMLElement', 'Element', 'Node']);
const FIELDS: Readonly<Record<string, string>> = { HTMLInputElement: 'input', HTMLTextAreaElement: 'textarea', HTMLSelectElement: 'select' };

const RELATIVES = new Set(['parentElement', 'offsetParent', 'firstElementChild', 'lastElementChild', 'nextElementSibling', 'previousElementSibling']);

/** What a phone's nodes can do, but not in the browser's way. */
export function settleReads(view: FileView): void {
  const { ctx } = view;
  const isTyped = /\.tsx?$/.test(ctx.file);
  const picks = picksFiles(ctx.conversion);
  const isFile = (value: t.Expression): boolean => typeName(ctx.oracle.typeOfExpression(ctx.file, value.loc)) === 'File';
  const isBlob = (value: t.Expression): boolean => /^(?:Blob|File)$/.test(typeName(ctx.oracle.typeOfExpression(ctx.file, value.loc)));
  view.program.traverse({
    NewExpression(path) {
      const { callee, arguments: given } = path.node;
      if (picks && t.isIdentifier(callee, { name: 'FileReader' }) && !path.scope.hasBinding('FileReader', true)) path.node.callee = t.identifier(ctx.helper('form-file-reader', 'PickedFileReader'));
      // React Native's FormData starts empty: it does not read a form
      if (!t.isIdentifier(callee, { name: 'FormData' }) || path.scope.hasBinding('FormData', true) || !given.length) return;
      path.replaceWith(t.callExpression(t.identifier(ctx.helper('form-form', 'formData')), given));
    },
    BinaryExpression(path) {
      const { operator, left, right } = path.node;
      // a dialog's ref is not a view, as it is there before the dialog is; what a press started on can still be it
      if (/^[!=]==?$/.test(operator) && t.isExpression(left) && isTyped) {
        for (const side of ['left', 'right'] as const) {
          const value = path.node[side];
          if (t.isExpression(value) && memberName(bare(side === 'left' ? right : left)) === 'target' && elementKinds(view, value, path, 'showModal')?.includes('HTMLDialogElement')) path.node[side] = t.parenthesizedExpression(t.tsAsExpression(value, t.tsUnknownKeyword()));
        }
      }
      if (operator !== 'instanceof' || !t.isIdentifier(right) || !/^(?:HTML|SVG)\w*Element$/.test(right.name) || CLASSES.has(right.name) || path.scope.hasBinding(right.name, true) || isBehaviour(ctx, path)) return;
      const field = FIELDS[right.name];
      if (field && t.isExpression(left)) return void path.replaceWith(t.callExpression(t.identifier(ctx.helper('form-field', 'isField')), [left, t.stringLiteral(field)]));
      if (right.name === 'SVGGeometryElement') return void path.replaceWith(t.callExpression(t.identifier(ctx.helper('element-geometry', 'isShape')), [left as t.Expression]));
      // the pictures of these files are all made by code, with a class of their own
      if (right.name === 'HTMLImageElement' && makesPictures(ctx)) return void path.replaceWith(t.binaryExpression('instanceof', left, t.identifier(ctx.helper('browser-image', 'Image'))));
      ctx.report('native-node', 'warning', `Nothing is an instance of ${right.name} on a phone, where all elements are of one class: this is always false. Compare the element with a ref instead.`, path.node);
      putIn(path, t.booleanLiteral(false));
    },
    'MemberExpression|OptionalMemberExpression'(path: NodePath) {
      // React Native's types give the element beside another as one that can be measured but not focused; it is a whole one
      const { node } = path;
      const name = memberName(node);
      if (!isTyped || !name || !RELATIVES.has(name) || (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object)) return;
      const { path: at, parent } = outOfTypes(path);
      if (at !== path || !parent || isCondition(path) || parent.isBinaryExpression()) return;
      const next = memberName(parent.node);
      if (at.key === 'object' && next && ON_EVERY_NODE.has(next) && !/^(?:offset\w+|focus|blur)$/.test(next)) return;
      if (!elementKinds(view, node.object, path, name) || isBehaviour(ctx, path)) return;
      // `while (el.parentElement) el = el.parentElement`: the condition has asked whether it is there
      const known = t.isTSTypeReference(ctx.oracle.typeOfExpression(ctx.file, node.loc));
      path.replaceWith(typed(node, known ? reference('HTMLElement') : orElse(reference('HTMLElement'), t.tsNullKeyword())));
      path.skip();
    },
    'CallExpression|OptionalCallExpression'(path: NodePath) {
      const { node } = path;
      if ((!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) || (!t.isMemberExpression(node.callee) && !t.isOptionalMemberExpression(node.callee))) return;
      const { callee } = node;
      if (isBehaviour(ctx, path)) return;
      const event = asksForControl(view, path);
      if (event) return askTarget(path, event);
      const method = memberName(callee);
      const [first] = node.arguments;
      if (method === 'contains' && t.isExpression(first) && t.isExpression(callee.object)) {
        // it throws when it is asked for nothing, where a browser says no
        const target = bare(first);
        if (!mayBeNothing(view, first) || !isQuiet(target) || !elementKinds(view, callee.object, path, 'contains')) return;
        const { path: at, parent } = outOfTypes(path);
        // `el && x && el.contains(x)` has asked already
        if (parent?.isLogicalExpression({ operator: '&&' }) && at.key === 'right' && asksFor(parent.node.left, target)) return;
        // the focused element is asked for by a call, and TypeScript does not carry what one call gave over to the next
        node.arguments = [memberName(target) === 'activeElement' ? t.tsNonNullExpression(target) : target];
        path.replaceWith(t.logicalExpression('&&', t.unaryExpression('!', t.unaryExpression('!', t.cloneNode(target))), node));
        path.skip();
      } else if (method === 'hasPointerCapture') {
        // a finger stays with the element it went down on, without asking
        putIn(path, t.booleanLiteral(true));
      } else if (method === 'getTotalLength' && t.isExpression(callee.object) && !path.parentPath?.isLogicalExpression({ operator: '??' }) && elementKinds(view, callee.object, path, method)) {
        // a shape that is not drawn yet has none to tell
        path.replaceWith(t.logicalExpression('??', node, t.numericLiteral(0)));
        path.skip();
      } else if ((method === 'setPointerCapture' || method === 'releasePointerCapture') && path.parentPath?.isExpressionStatement() && isInTree(path)) removeStatement(path.parentPath);
      else if (method === 'focus' && first && t.isExpression(callee.object) && (isFound(callee.object) || elementKinds(view, callee.object, path, 'focus'))) node.arguments = [];
      // a file chosen on a phone has an address of its own, and Expo's File reads what is there
      else if (picks && method === 'createObjectURL' && t.isIdentifier(callee.object, { name: 'URL' }) && t.isExpression(first) && isFile(first)) path.replaceWith(t.memberExpression(first, t.identifier('uri')));
      else if (picks && (method === 'text' || method === 'arrayBuffer') && t.isExpression(callee.object) && isFile(callee.object)) {
        callee.object = t.newExpression(t.identifier(ctx.use('expo-file-system', 'File', { as: 'StoredFile' })), [t.memberExpression(callee.object, t.identifier('uri'))]);
      } else if (t.isCallExpression(node) && (method === 'text' || method === 'arrayBuffer') && !node.arguments.length && t.isExpression(callee.object) && isBlob(callee.object)) {
        path.replaceWith(t.callExpression(t.identifier(ctx.helper('browser-blob', method === 'text' ? 'textOf' : 'bytesOf')), [callee.object]));
      }
    },
  });
}

/** `box.querySelector('button')`: an element, whatever its type says. */
function isFound(value: t.Expression): boolean {
  const code = bare(value);
  if (!t.isCallExpression(code) && !t.isOptionalCallExpression(code)) return false;
  const { callee } = code;
  return ((t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property, { name: 'querySelector' })) || t.isIdentifier(callee, { name: 'query' });
}

/** Whether a value may be null or undefined, by its type; where focus went a phone never says. */
function mayBeNothing(view: FileView, value: t.Expression): boolean {
  if (memberName(bare(value)) === 'relatedTarget') return true;
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, value.loc);
  return t.isTSUnionType(type) && type.types.some((x) => t.isTSNullKeyword(x) || t.isTSUndefinedKeyword(x));
}

/** Whether a condition already asked whether a value is there. */
function asksFor(condition: t.Expression, value: t.Expression): boolean {
  if (t.isLogicalExpression(condition, { operator: '&&' })) return asksFor(condition.left, value) || asksFor(condition.right, value);
  return t.isNodesEquivalent(bare(condition), value);
}

/** `event.target !== event.currentTarget`, or the control itself where it is used. */
function askTarget(path: NodePath, event: t.Identifier): void {
  const of = (name: string): t.MemberExpression => t.memberExpression(t.cloneNode(event), t.identifier(name));
  const { parent } = outOfTypes(path);
  if (parent?.isUnaryExpression({ operator: '!' })) return void parent.replaceWith(t.binaryExpression('===', of('target'), of('currentTarget')));
  const inside = t.binaryExpression('!==', of('target'), of('currentTarget'));
  path.replaceWith(isCondition(path) ? inside : t.conditionalExpression(inside, of('target'), t.nullLiteral()));
  path.skip();
}

const typeName = (type: t.TSType | null): string => (t.isTSTypeReference(type) && t.isIdentifier(type.typeName) ? type.typeName.name : '');

const ofMouse = new WeakSet<t.Node>();
/** Whether a call of the source, `getComputedStyle(el)`, is only made while a mouse is over an element. */
export const isForMouse = (call: t.Node): boolean => ofMouse.has(call);

/** Looks for those before the handlers have their names of the phone. */
export function findMouseReads(view: FileView): void {
  if (!/\bgetComputedStyle\b/.test(view.ctx.code) || /PointerCapture\b/.test(view.ctx.code)) return;
  view.program.traverse({
    CallExpression(path) {
      const { callee } = path.node;
      if ((t.isIdentifier(callee) ? callee.name : memberName(callee)) === 'getComputedStyle' && followsMouse(path)) ofMouse.add(path.node);
    },
  });
}

/** Whether a write is an effect of hovering alone. */
export const isOfMouse = (view: FileView, path: NodePath): boolean => !/PointerCapture\b/.test(view.ctx.code) && followsMouse(path);

/** Sent while a mouse is over an element, and while a finger is dragged on it. */
const HOVERS = /^on(?:Pointer|Mouse)(?:Move|Enter|Leave|Over|Out)$/;
/** What an element listens to when it is dragged, or held. */
const HOLDS = /^on(?:PointerDown|PointerUp|PointerCancel|MouseDown|MouseUp|Touch\w+)$/;

/**
 * Whether code runs only for a mouse that is over an element: it is in the handler of a move or of coming and going, and
 * nothing in the file hears of a press on that element or holds the pointer, so it is no drag.
 */
function followsMouse(path: NodePath, depth = 0): boolean {
  const fn = path.getFunctionParent();
  if (!fn || depth > 4) return false;
  const asks = (use: NodePath): boolean => {
    const { parentPath: parent } = use;
    if (parent?.isCallExpression() && use.key === 'callee') return followsMouse(parent, depth + 1);
    if (!parent?.isJSXExpressionContainer() || !parent.parentPath?.isJSXAttribute()) return false;
    const element = parent.parentPath.parentPath;
    return HOVERS.test(attributeName(parent.parentPath.node)) && !!element?.isJSXOpeningElement() && !element.node.attributes.some((a) => t.isJSXAttribute(a) && HOLDS.test(attributeName(a)));
  };
  const name = fn.isFunctionDeclaration() ? fn.node.id : fn.parentPath?.isVariableDeclarator() && t.isIdentifier(fn.parentPath.node.id) ? fn.parentPath.node.id : null;
  if (!name) return asks(fn);
  const binding = (fn.isFunctionDeclaration() ? fn.parentPath.scope : fn.scope.parent).getBinding(name.name);
  return !!binding?.constant && binding.referencePaths.length > 0 && binding.referencePaths.every(asks);
}
