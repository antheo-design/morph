import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { CapabilityId } from '../machine/capabilities.js';
import { followsDrag, windowDrag } from './drags.js';
import { member, ownerOf, type BrowserFile } from './file.js';
import { closedByEscape, useUpEscape } from './escapes.js';
import { bare } from '../elements/file.js';
import { memberName } from '../elements/nodes.js';
import { isOfScreen } from '../skin/contexts.js';
import { browserName } from './names.js';

/** `window.addEventListener` and `document.addEventListener`: each event goes to what tells it on a phone. */

const WINDOW: Readonly<Record<string, CapabilityId>> = { resize: 'window.resize', orientationchange: 'window.resize', online: 'network.events', offline: 'network.events', scroll: 'scroll.events', focus: 'app.state', blur: 'app.state', visibilitychange: 'app.state', popstate: 'link.events', hashchange: 'link.events' };
export const PRESSES = /^(?:pointerdown|pointerup|mousedown|mouseup|touchstart|touchend|click)$/;
const KEYS = /^key(?:down|up|press)$/;
/** Followed while a finger is dragged, or a mouse moved. */
const MOVES = /^(?:pointermove|mousemove|touchmove)$/;
/** What a phone never has, so that leaving it out loses nothing. `storage` tells of what another tab has written, and an app has no other tab. */
const NEVER = /^(?:mouse(?:over|out|enter|leave|move)|pointer(?:over|out|enter|leave)|wheel|mousewheel|contextmenu|beforeunload|unload|pagehide|pageshow|beforeprint|afterprint|selectionchange|copy|cut|paste|drag\w*|drop|storage)$/;

/** Events of the DOM that have no counterpart here. Any other name is one the app made up and sends itself. */
const DOM = /^(?:scrollend|animation\w+|transition\w+|load|DOMContentLoaded|error|message|device\w+|fullscreenchange|select|input|change|submit|reset|focusin|focusout|auxclick|dblclick|pointercancel|touchcancel|pointerlockchange)$/;

export interface Listening {
  path: NodePath<t.CallExpression | t.OptionalCallExpression>;
  /** `addEventListener`, `removeEventListener` or `dispatchEvent` */
  method: string;
  /** the event, when it is written out */
  type: string | null;
}

export function listenerOf(path: NodePath): Listening | null {
  if (!path.isCallExpression() && !path.isOptionalCallExpression()) return null;
  const name = browserName(path, path.node.callee);
  const found = name === null ? null : /^(?:(?:document|document\.body|document\.documentElement)\.)?(addEventListener|removeEventListener|dispatchEvent)$/.exec(name);
  if (!found?.[1]) return null;
  const [first] = path.node.arguments;
  return { path, method: found[1], type: t.isStringLiteral(first) ? first.value : t.isTemplateLiteral(first) && first.quasis.length === 1 ? (first.quasis[0]?.value.cooked ?? null) : null };
}

/** Whether something only now and then puts this listener there: an `if` around it, or an early return before it. */
export function isConditional(path: NodePath): boolean {
  for (let at: NodePath = path; at.parentPath && !at.isFunction(); at = at.parentPath) {
    const parent = at.parentPath;
    if ((parent.isIfStatement() && at.key !== 'test') || (parent.isLogicalExpression() && at.key === 'right')) return true;
    if (parent.isBlockStatement() && typeof at.key === 'number' && parent.node.body.slice(0, at.key).some((s) => t.isIfStatement(s) && leaves(s.consequent))) return true;
  }
  return false;
}

const leaves = (s: t.Statement): boolean => t.isReturnStatement(s) || (t.isBlockStatement(s) && s.body.some(leaves));

/** Names of extensions that no OpenGL of a phone gives: asking for one is `null` there. */
const NO_EXTENSION = /^(?:WEBGL_(?:debug_\w+|compressed_\w+)|KHR_parallel_shader_compile)$/;

/** Whether a value is always null on a phone: `const lose = gl.getExtension('WEBGL_lose_context')`. */
function isNeverThere(path: NodePath, asked: t.Expression): boolean {
  if (!t.isIdentifier(asked)) return false;
  const binding = path.scope.getBinding(asked.name);
  const made = binding?.path.node;
  if (!binding?.constant || !t.isVariableDeclarator(made) || !made.init) return false;
  const value = bare(made.init);
  if (!(t.isCallExpression(value) || t.isOptionalCallExpression(value)) || memberName(value.callee) !== 'getExtension') return false;
  const [name] = value.arguments;
  if (!t.isStringLiteral(name)) return false;
  // a context that comes with a view goes with it, and cannot be given back; one of a canvas on no screen can
  return NO_EXTENSION.test(name.value) || (name.value === 'WEBGL_lose_context' && (t.isMemberExpression(value.callee) || t.isOptionalMemberExpression(value.callee)) && isOfScreen(binding.path, value.callee.object));
}

/** Whether a phone never comes to this code: it, or every call of the function it is in, is behind something that is never there. */
export function isNeverReached(path: NodePath, seen = new Set<t.Node>()): boolean {
  for (let at: NodePath = path; at.parentPath; at = at.parentPath) {
    const { parentPath: parent } = at;
    if ((parent.isIfStatement() && at.key === 'consequent' && isNeverThere(parent, parent.node.test)) || (parent.isLogicalExpression({ operator: '&&' }) && at.key === 'right' && isNeverThere(parent, parent.node.left))) return true;
    if (!at.isFunctionDeclaration() && !(at.isFunction() && parent.isVariableDeclarator())) continue;
    const { id } = (at.isFunctionDeclaration() ? at : parent).node as t.FunctionDeclaration | t.VariableDeclarator;
    if (!t.isIdentifier(id)) return false;
    const binding = parent.scope.getBinding(id.name);
    if (!binding || seen.has(at.node)) return seen.has(at.node);
    seen.add(at.node);
    // from outside the file anyone may call it
    if ([at, parent, parent.parentPath].some((one) => one?.isExportDeclaration() || one?.parentPath?.isExportDeclaration())) return false;
    const others = binding.referencePaths.filter((use) => !use.findParent((p) => p.node === at.node));
    if (others.length) return others.every((use) => isNeverReached(use, seen));
  }
  return false;
}

/**
 * Whether all a listener does is put a timer off (`clearTimeout(timer); timer = setTimeout(done, 600)`), and the code that
 * adds it starts that timer itself. Where nothing calls the listener the timer runs all the same, only not later.
 */
function onlyPutsOff(path: NodePath, listener: t.Node | undefined): boolean {
  if (!t.isIdentifier(listener)) return false;
  const binding = path.scope.getBinding(listener.name);
  const made = binding?.path.node;
  const written = t.isVariableDeclarator(made) ? made.init : made;
  if (!binding?.constant || !(t.isArrowFunctionExpression(written) || t.isFunctionExpression(written) || t.isFunctionDeclaration(written)) || !t.isBlockStatement(written.body)) return false;
  const calls = (e: t.Node | null | undefined, name: RegExp): boolean => t.isCallExpression(e) && (t.isIdentifier(e.callee) || t.isMemberExpression(e.callee)) && name.test(t.isIdentifier(e.callee) ? e.callee.name : t.isIdentifier(e.callee.object, { name: 'window' }) ? (memberName(e.callee) ?? '') : '');
  let starts = false;
  for (const s of written.body.body) {
    const e = t.isExpressionStatement(s) ? s.expression : null;
    const isStart = t.isAssignmentExpression(e, { operator: '=' }) && calls(e.right, /^setTimeout$/);
    starts ||= isStart;
    if (!isStart && !calls(e, /^clearTimeout$/)) return false;
  }
  const home = binding.scope.getFunctionParent()?.block;
  return starts && binding.referencePaths.some((use) => t.isCallExpression(use.parent) && use.parent.callee === use.node && use.scope.getFunctionParent()?.block === home);
}

export interface FileListening {
  /** a listener of the file hears a finger come down or go */
  presses: boolean;
  /** a key listener of the file asks for Escape, which the back button can be, or for a key it is handed */
  escape: boolean;
  /** every keydown listener of the file is there only now and then */
  keysTake: boolean;
  /** the file follows a release as well as a move: a drag, not a cursor */
  drags: boolean;
}

/** `if (e.key === 'Escape') setOpen(false)` in a listener that is always there: while it is open, the back button closes it and does no more. */
function takeWhileOpen(file: BrowserFile, heard: NodePath): boolean {
  const open = closedByEscape(heard);
  const owner = ownerOf(heard);
  const { body } = owner?.fn.node ?? {};
  if (!open || !owner || !t.isBlockStatement(body)) return false;
  // where all of them are declared; not where the component does not get to
  const at = Math.max(...open.map(({ name }) => body.body.findIndex((one) => t.isVariableDeclaration(one) && one.declarations.some(({ id }) => t.isArrayPattern(id) && t.isIdentifier(id.elements[0], { name })))));
  if (at < 0 || body.body.slice(0, at).some((one) => t.isIfStatement(one) || t.isReturnStatement(one))) return false;
  const [first, ...more] = open as t.Expression[];
  if (first) body.body.splice(at + 1, 0, t.expressionStatement(t.callExpression(t.identifier(file.use('key.escape.open')), [more.reduce((all, one) => t.logicalExpression('||', all, one), first)])));
  return true;
}

export function convertListener(file: BrowserFile, listening: Listening, around: FileListening): void {
  const { path, type, method } = listening;
  const { node } = path;
  const adding = method === 'addEventListener';
  if (method !== 'dispatchEvent' && followsDrag(file.ctx, type)) {
    node.callee = member(t.identifier(windowDrag(file)), method);
    return;
  }
  // none of it is lost, since nothing on a phone comes here to miss it
  if (method === 'addEventListener' && isNeverReached(path)) {
    node.callee = member(t.identifier(file.use('events.silent')), method);
    file.say('native-listener', 'info', 'A phone never comes to this listener: what it stands behind is never there.', node);
    return;
  }
  let id: CapabilityId | null = null;
  if (method === 'dispatchEvent') id = 'events.custom';
  else if (type === null) {
    id = 'events.custom';
    file.say('native-listener', 'warning', 'The event of this listener is only known when the app runs: on a phone it hears the events the app sends itself, not those of a browser.', node);
  } else if (KEYS.test(type) && !around.escape) {
    if (adding) file.say('native-keys', 'info', 'A phone has no keyboard for shortcuts: this key listener is never called.', node);
  } else if (KEYS.test(type)) {
    id = around.keysTake ? 'key.escape.takes' : 'key.escape.watched';
    if (adding) {
      file.say('native-keys', 'info', 'A phone has no keyboard for shortcuts: of this key listener only Escape is heard, from the back button of Android.', node);
      const heard = (path as NodePath<t.CallExpression>).get('arguments.1') as NodePath;
      if (!around.keysTake && !useUpEscape(heard) && !takeWhileOpen(file, heard)) file.say('native-back', 'warning', 'This key listener is always on, so the back button of Android is heard by it and also goes back. Add it only while there is something to close.', node);
    }
  } else if (PRESSES.test(type)) id = 'press.outside';
  else if (Object.hasOwn(WINDOW, type)) {
    id = WINDOW[type] ?? null;
    if (adding && type === 'scroll' && onlyPutsOff(path, node.arguments[1])) file.say('native-page-scroll', 'info', 'This scroll listener only puts a timer off. A phone has no page that scrolls by itself, so without PageScroll of morph-native/browser-scroll around the screen the timer runs without waiting for the scroll to end.', node);
    else if (adding && type === 'scroll') file.say('native-page-scroll', 'warning', 'A phone has no page that scrolls by itself: put PageScroll from morph-native/browser-scroll around the screen, or this scroll listener hears nothing.', node);
  } else if (!NEVER.test(type) && !MOVES.test(type) && !DOM.test(type)) id = 'events.custom';
  else if (adding) {
    if (around.drags && (MOVES.test(type) || /up$|end$/.test(type))) file.say('native-drag', 'error', `A drag followed with "${type}" on the window does not work on a phone: no element of this file starts it with onPointerDown, so nothing here can tell the listener where the finger is. Put the listener into the component of the element that is dragged.`, node);
    // what a finger began ends in another way than it should when it is called off; nothing here begins with one
    else if (NEVER.test(type) || MOVES.test(type) || (/cancel$/.test(type) && !around.presses)) file.say('native-listener', 'info', `The listener for "${type}" never runs: a phone does not send it.`, node);
    else file.say('native-listener', 'warning', `The listener for "${type}" never runs: a phone has nothing that tells it.`, node);
  }
  // a remove goes where its add went
  if (!id && type !== null && !KEYS.test(type) && !NEVER.test(type) && !MOVES.test(type) && !DOM.test(type)) id = 'events.custom';
  const target = t.identifier(file.use(id ?? 'events.silent'));
  node.callee = member(target, method);
}

