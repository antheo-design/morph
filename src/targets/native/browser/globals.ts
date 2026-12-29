import { inOwnBuild } from '../own-build.js';
import { isForMouse } from '../elements/settle.js';
import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { noFile, siteAddress } from '../addresses.js';
import { viewOf } from '../elements/file.js';
import { makesLinks, memberName } from '../elements/nodes.js';
import { putIn } from '../elements/settle.js';
import { removeStatement } from '../elements/statements.js';
import { call, constant, isComponentName, member, ownerOf, functionName, type BrowserFile, type Owner } from './file.js';
import { THEME_ATTRIBUTES } from '../look/read/tree.js';
import { browserName, isGlobal, isValueUse } from './names.js';

/** Everything a component reads, writes or calls on `window`, `document`, `navigator` and the other globals. */

const str = (value: string): t.StringLiteral => t.stringLiteral(value);
const num = (value: number): t.NumericLiteral => t.numericLiteral(value);
const bool = (value: boolean): t.BooleanLiteral => t.booleanLiteral(value);
const nothing = (): t.Identifier => t.identifier('undefined');

/** What a phone lacks entirely. A `typeof` or `in` guard for these keeps its answer; the rest is converted, so it is there. */
export const ABSENT: ReadonlySet<string> = new Set(['CompressionStream', 'DecompressionStream', 'createImageBitmap', 'ImageBitmap', 'SharedWorker', 'EventSource', 'WebTransport', 'RTCPeerConnection', 'WebAssembly', 'customElements', 'Notification', 'MutationObserver', 'MediaRecorder', 'AudioContext', 'webkitAudioContext', 'indexedDB', 'Worker', 'serviceWorker', 'mediaDevices', 'getComputedStyle', 'SpeechRecognition', 'webkitSpeechRecognition', 'EyeDropper', 'documentPictureInPicture', 'BroadcastChannel', 'CSS', 'PerformanceObserver', 'setAppBadge', 'wakeLock', 'cookieStore']);
/** What the output has in place of the browser's, so that asking whether it exists says yes. */
const PRESENT = new Set(['OffscreenCanvas', 'Path2D', 'ImageData', 'DOMMatrix', 'DOMPoint', 'WebGLRenderingContext', 'WebGL2RenderingContext', 'Image', 'Audio', 'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'matchMedia', 'ResizeObserver', 'IntersectionObserver', 'speechSynthesis', 'SpeechSynthesisUtterance', 'clipboard', 'share', 'canShare', 'vibrate', 'geolocation', 'language', 'languages', 'onLine', 'crypto', 'randomUUID', 'requestAnimationFrame', 'ontouchstart', 'addEventListener', 'PluralRules']);

/** `gl instanceof WebGL2RenderingContext`, which asks what the context can do. */
export function convertVersion(file: BrowserFile, path: NodePath): boolean {
  if (!path.isBinaryExpression({ operator: 'instanceof' })) return false;
  const { left, right } = path.node;
  if (!t.isExpression(left) || browserName(path, right) !== 'WebGL2RenderingContext') return false;
  path.replaceWith(call(file.use('gl.is-second'), left));
  return true;
}

export function convertGuard(path: NodePath): boolean {
  if (path.isBinaryExpression({ operator: 'in' })) {
    const { left, right } = path.node;
    if (!t.isStringLiteral(left) || !t.isExpression(right)) return false;
    const object = browserName(path, right);
    if (object !== 'window' && object !== 'navigator' && object !== 'Intl') return false;
    if (left.value === 'AudioContext') return putIn(path, t.binaryExpression('!==', t.memberExpression(t.identifier('window'), t.identifier('AudioContext')), nothing())), true;
    if (!PRESENT.has(left.value) && !ABSENT.has(left.value)) return false;
    putIn(path, bool(PRESENT.has(left.value)));
    return true;
  }
  if (!path.isBinaryExpression() || !/^[!=]==?$/.test(path.node.operator)) return false;
  const { left, right, operator } = path.node;
  const [asked, word] = t.isStringLiteral(right) ? [left, right] : [right, left];
  if (!t.isUnaryExpression(asked, { operator: 'typeof' }) || !t.isStringLiteral(word)) return false;
  const name = browserName(path, asked.argument);
  const last = name?.split('.').pop() ?? '';
  if (name === null || name === 'AudioContext' || (!PRESENT.has(last) && !ABSENT.has(last))) return false;
  const is = ABSENT.has(last) ? 'undefined' : /^(?:window|document|navigator|localStorage|sessionStorage|speechSynthesis|geolocation|clipboard|crypto)$/.test(last) ? 'object' : /^(?:language|languages|onLine|ontouchstart)$/.test(last) ? null : 'function';
  if (is === null) return false;
  const equal = operator === '===' || operator === '==';
  putIn(path, bool((is === word.value) === equal));
  return true;
}

/** The window's size: a hook where the component renders, so that it renders again when the phone turns. */
function windowSize(file: BrowserFile, owner: Owner | null, side: 'width' | 'height'): t.Expression {
  if (owner?.rendering) {
    const size = file.atTop(owner, 'window-size', 'windowSize', (name) => constant(name, call(file.use('window.size'))));
    return member(size, side);
  }
  return member(call(member(file.use('window.size.now'), 'get'), str('window')), side);
}

interface Spot {
  path: NodePath;
  /** the call of this member, when it is called */
  called: NodePath<t.CallExpression | t.OptionalCallExpression> | null;
  /** the assignment to it, when it is written */
  written: NodePath<t.AssignmentExpression> | null;
  args: (t.Expression | t.SpreadElement)[];
}

function spotOf(path: NodePath): Spot {
  let at = path;
  while (at.parentPath && (at.parentPath.isTSNonNullExpression() || at.parentPath.isTSAsExpression())) at = at.parentPath;
  const parent = at.parentPath;
  const called = (parent?.isCallExpression() || parent?.isOptionalCallExpression()) && at.key === 'callee' ? parent : null;
  const written = parent?.isAssignmentExpression() && at.key === 'left' ? parent : null;
  const args = called ? (called.node.arguments.filter((a) => t.isExpression(a) || t.isSpreadElement(a)) as (t.Expression | t.SpreadElement)[]) : [];
  return { path: at, called, written, args };
}

/** Takes a whole use out: a statement goes, anything else becomes `value`. */
function drop(path: NodePath, value: t.Expression = nothing()): void {
  if (path.parentPath?.isExpressionStatement()) removeStatement(path.parentPath);
  else if (path.parentPath?.isArrowFunctionExpression() && path.key === 'body') path.replaceWith(t.blockStatement([]));
  else putIn(path, value);
}

/** `value` in the place of what was called, the call with `?.` gone too: it is there. */
function replaceCall(spot: Spot, value: t.Expression): void {
  spot.called?.replaceWith(value);
}

const first = (spot: Spot): t.Expression => (t.isExpression(spot.args[0]) ? spot.args[0] : str(''));

/**
 * `if (!confirm('Sure?')) return;` waits on a phone, so the function it is in becomes async. That is safe only where
 * nobody uses what the function returns.
 */
function awaitHere(path: NodePath, value: t.Expression): boolean {
  const fn = path.getFunctionParent();
  if (!fn) return false;
  if (!fn.node.async) {
    const name = functionName(fn);
    if (isComponentName(name) || /^use[A-Z]/.test(name ?? '') || t.isClassMethod(fn.node) || t.isObjectMethod(fn.node)) return false;
    const effect = fn.parentPath.isCallExpression() && /^use\w*Effect$/.test(t.isIdentifier(fn.parentPath.node.callee) ? fn.parentPath.node.callee.name : '');
    let returns = !t.isBlockStatement(fn.node.body);
    fn.traverse({ Function: (inner) => inner.skip(), ReturnStatement: (r) => void (returns ||= !!r.node.argument) });
    if (effect || returns) return false;
    fn.node.async = true;
  }
  path.replaceWith(t.awaitExpression(value));
  return true;
}

function convertNavigator(file: BrowserFile, spot: Spot, name: string): boolean {
  const { path, called } = spot;
  const owner = ownerOf(path);
  if (name === 'clipboard.writeText' || name === 'clipboard.readText') {
    // `if (navigator.clipboard?.writeText)`: a phone has it
    if (!called && isAsked(path)) return putIn(path, bool(true)), true;
    if (!called) return false;
    const to = name.endsWith('writeText') ? 'setStringAsync' : 'getStringAsync';
    replaceCall(spot, call(member(file.use('clipboard'), to), ...spot.args));
  } else if (name === 'share' && called) replaceCall(spot, call(file.use('share'), ...spot.args));
  else if (name === 'canShare' && called) replaceCall(spot, bool(true));
  else if (name === 'vibrate' && called) replaceCall(spot, call(file.use('vibrate'), ...spot.args));
  // only asked whether it is there; `navigator.clipboard.write` stays, to be reported as what it is
  else if ((name === 'clipboard' || name === 'share' || name === 'vibrate' || name === 'canShare') && !(spot.path.parentPath?.isMemberExpression() || spot.path.parentPath?.isOptionalMemberExpression()) && !called) putIn(path, bool(true));
  else if (name === 'language' || name === 'languages') {
    const locales = call(file.use('locales'));
    const tag = t.optionalMemberExpression(t.memberExpression(locales, num(0), true), t.identifier('languageTag'), false, true);
    path.replaceWith(name === 'language' ? t.logicalExpression('??', tag, str('en-US')) : call(member(locales, 'map'), t.arrowFunctionExpression([t.identifier('locale')], member('locale', 'languageTag'))));
  } else if (name === 'onLine') {
    if (owner?.rendering) path.replaceWith(t.identifier(file.atTop(owner, 'online', 'online', (n) => constant(n, call(file.use('network.online.hook'))))));
    else path.replaceWith(call(file.use('network.online')));
  } else if (name === 'geolocation') path.replaceWith(t.identifier(file.use('geolocation')));
  else if (name === 'maxTouchPoints') path.replaceWith(num(5));
  else if (name === 'userAgent' || name === 'platform' || name === 'vendor') {
    file.say('native-user-agent', 'info', `An app has no navigator.${name}: this is what the browser of the phone says, Safari on iOS and Chrome on Android. Platform.OS tells the two apart more plainly.`, path.node);
    path.replaceWith(t.identifier(file.use(`agent.${name}`)));
  } else return false;
  return true;
}

/** The texts a value may be, or null when they are not all known. */
function textsOf(file: BrowserFile, value: t.Node): string[] | null {
  if (t.isStringLiteral(value)) return [value.value];
  if (t.isConditionalExpression(value)) {
    const [yes, no] = [textsOf(file, value.consequent), textsOf(file, value.alternate)];
    return yes && no && [...yes, ...no];
  }
  const known = file.ctx.oracle.literalValues(file.ctx.file, value.loc, true);
  return known && [...known].map(String);
}

const isScheme = (word: string): boolean => word === 'dark' || word === 'light';

/** A theme of the page as a scheme of the app: anything but the two is as the phone is set. */
function schemeOf(file: BrowserFile, value: t.Expression, rest: t.Expression): t.Expression | null {
  if (t.isStringLiteral(value)) return isScheme(value.value) ? str(value.value) : t.cloneNode(rest);
  const texts = textsOf(file, value);
  if (!texts?.includes('dark')) return null;
  if (t.isConditionalExpression(value)) {
    const [yes, no] = [schemeOf(file, value.consequent, rest), schemeOf(file, value.alternate, rest)];
    return yes && no && t.conditionalExpression(value.test, yes, no);
  }
  if (texts.every(isScheme)) return value;
  const is = (word: string): t.Expression => t.binaryExpression('===', t.cloneNode(value), str(word));
  return t.conditionalExpression(texts.includes('light') ? t.logicalExpression('||', is('dark'), is('light')) : is('dark'), texts.includes('light') ? t.cloneNode(value) : str('dark'), t.cloneNode(rest));
}

const sayTheme = (file: BrowserFile, node: t.Node): void => file.say('native-theme', 'info', 'What switched the theme of the page now sets the colour scheme of the app. While it differs from the setting of the phone, a change of that setting is not heard.', node);

/** `document.body.classList.toggle('dark', on)`: the app's colour scheme. */
function convertTheme(file: BrowserFile, spot: Spot, method: string): boolean {
  const { called, args } = spot;
  const [word, force] = args;
  if (!called || !t.isExpression(word)) return false;
  // `remove('light', 'dark')` clears the way for the one that is added next
  if (method === 'remove' && args.length > 1 && args.every((one) => t.isStringLiteral(one) && /^(?:light|dark|system)$/.test(one.value))) return drop(called), true;
  if (args.length > (method === 'toggle' ? 2 : 1)) return false;
  if (method === 'add' && !t.isStringLiteral(word)) {
    const scheme = schemeOf(file, word, t.nullLiteral());
    if (!scheme) return false;
    replaceCall(spot, call(file.use('theme.set'), scheme));
    sayTheme(file, called.node);
    return true;
  }
  if (!t.isStringLiteral(word) || !isScheme(word.value)) return false;
  const isNow = (): t.Expression => t.binaryExpression('===', call(member(file.use('theme'), 'getColorScheme')), str(word.value));
  const other = word.value === 'dark' ? 'light' : 'dark';
  if (method === 'contains') replaceCall(spot, isNow());
  else {
    let scheme: t.Expression = str(method === 'add' ? word.value : other);
    if (method === 'toggle') scheme = t.conditionalExpression(t.isExpression(force) ? force : t.unaryExpression('!', isNow()), str(word.value), str(other));
    replaceCall(spot, call(file.use('theme.set'), scheme));
  }
  sayTheme(file, called.node);
  return true;
}

const ATTRIBUTES: ReadonlySet<string> = new Set(THEME_ATTRIBUTES);

/** `root.setAttribute('data-theme', theme)`, `root.dataset.theme = theme`, `root.className = on ? 'dark' : ''`: other ways to say the same, and attributes that say something to a browser alone. */
function convertPageAttribute(file: BrowserFile, spot: Spot, part: string): boolean {
  const { called, written, args, path } = spot;
  const [named, given] = args;
  const isMethod = /^(?:set|remove|get|has)Attribute$/.test(part);
  if (isMethod && !(called && t.isStringLiteral(named))) return false;
  const name = isMethod ? (named as t.StringLiteral).value : part === 'className' ? 'class' : part.startsWith('dataset.') ? `data-${part.slice('dataset.'.length).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}` : part;
  const whole = called ?? written;
  const isSet = written ? written.isAssignmentExpression({ operator: '=' }) : part === 'setAttribute';
  const value = written ? written.node.right : given;
  if (whole && isSet && (name === 'class' || ATTRIBUTES.has(name)) && t.isExpression(value)) {
    const scheme = schemeOf(file, value, name === 'class' ? str('light') : t.nullLiteral());
    if (scheme) {
      whole.replaceWith(call(file.use('theme.set'), scheme));
      sayTheme(file, whole.node);
      return true;
    }
  }
  if (whole && part === 'removeAttribute' && ATTRIBUTES.has(name)) {
    whole.replaceWith(call(file.use('theme.set'), t.nullLiteral()));
    sayTheme(file, whole.node);
    return true;
  }
  // which way an app reads is set once for all of it, when it starts
  if (name === 'dir' && isSet) return false;
  if (!isMethod && !written) {
    if (called || !(part === 'lang' || part === 'className' || part.startsWith('dataset.'))) return false;
    putIn(path, part.startsWith('dataset.') ? nothing() : str(''));
  } else if (whole) drop(whole, part === 'getAttribute' ? t.nullLiteral() : part === 'hasAttribute' ? bool(false) : nothing());
  const isQuiet = /^(?:lang|translate)$/i.test(name);
  file.say('native-page-attribute', isQuiet ? 'info' : 'warning', isQuiet ? `An app has no page: its ${name} is left out.` : `${name === 'class' ? 'The classes of the page style' : `The attribute ${name} of the page styles`} nothing on a phone: keep the value in state.`, whole?.node ?? path.node);
  return true;
}

/** The link that code makes to save a file, the address of that file, and its place on the page for as long as the press takes. */
function convertDownload(file: BrowserFile, spot: Spot, name: string): boolean {
  const { called, path } = spot;
  if (!called || !makesLinks(file.ctx)) return false;
  const isLink = (node: t.Node | undefined): boolean => {
    const held = t.isIdentifier(node) ? path.scope.getBinding(node.name)?.path.node : node;
    const value = t.isVariableDeclarator(held) ? held.init : held;
    return (t.isCallExpression(value) && browserName(path, value.callee) === 'document.createElement' && t.isStringLiteral(value.arguments[0], { value: 'a' })) || (t.isNewExpression(value) && t.isIdentifier(value.callee, { name: file.use('download.link') }));
  };
  if (name === 'document.createElement' && isLink(called.node)) {
    file.say('native-download', 'info', 'A phone has no folder of downloads: the file goes to the share sheet, where one saves it or sends it on.', called.node);
    replaceCall(spot, t.newExpression(t.identifier(file.use('download.link')), []));
  } else if (/^document\.(?:body|documentElement)\.(?:appendChild|append|removeChild)$/.test(name) && isLink(called.node.arguments[0])) drop(called, called.node.arguments[0] as t.Expression);
  else if (name === 'URL.createObjectURL') replaceCall(spot, call(file.use('download.address'), ...spot.args));
  else if (name === 'URL.revokeObjectURL') replaceCall(spot, call(file.use('download.forget'), ...spot.args));
  else return false;
  return true;
}

/** Whether a type is only texts and blobs, which React Native makes a Blob of. */
function isBlobPart(type: t.TSType | null | undefined): boolean {
  if (t.isTSUnionType(type)) return type.types.every(isBlobPart);
  return t.isTSStringKeyword(type) || (t.isTSLiteralType(type) && t.isStringLiteral(type.literal)) || t.isTSTemplateLiteralType(type) || (t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && /^(?:Blob|File)$/.test(type.typeName.name));
}

/** `new Blob([bytes])`: React Native's own throws for bytes, so what may be given some is made by a helper that holds them. */
function makeBytes(file: BrowserFile, path: NodePath): boolean {
  const made = path.parentPath;
  if (!made?.isNewExpression() || path.key !== 'callee') return false;
  const { ctx } = file;
  const typeOf = (node: t.Node): t.TSType | null => ctx.oracle.typeOfExpression(ctx.file, node.loc) ?? null;
  const items = (node: t.Node): boolean => {
    const type = typeOf(node);
    return t.isTSArrayType(type) ? isBlobPart(t.isTSParenthesizedType(type.elementType) ? type.elementType.typeAnnotation : type.elementType) : false;
  };
  const [parts] = made.node.arguments;
  if (!parts) return false;
  const isPlain = t.isArrayExpression(parts)
    ? parts.elements.every((one) => one !== null && (t.isSpreadElement(one) ? items(one.argument) : t.isStringLiteral(one) || t.isTemplateLiteral(one) || t.isExpression(one) && isBlobPart(typeOf(one))))
    : items(parts);
  if (isPlain) return false;
  file.say('native-blob', 'info', 'A Blob of React Native holds no bytes, so this one is made by a helper: it can be read, saved and shared. To send it, send its bytes: fetch(url, { body: await blob.arrayBuffer() }).', made.node);
  made.replaceWith(call(file.use('blob.from'), ...made.node.arguments.filter((one) => !t.isArgumentPlaceholder(one))));
  return true;
}

/** `new Blob(parts, { type })`: the types of React Native ask for the time it was changed as well. */
function completeBlob(path: NodePath): void {
  const made = path.parentPath?.isNewExpression() && path.key === 'callee' ? path.parentPath.node.arguments[1] : null;
  if (!t.isObjectExpression(made) || made.properties.some((p) => t.isSpreadElement(p) || t.isIdentifier(p.key, { name: 'lastModified' }))) return;
  made.properties.push(t.objectProperty(t.identifier('lastModified'), call(member('Date', 'now'))));
}

/** The part of a member expression that names something: `document.fonts` in `document.fonts?.ready.then`. */
function objectNamed(path: NodePath, name: string): NodePath {
  let at = path;
  while (browserName(at, at.node) !== name) {
    const object = at.get('object');
    const next = Array.isArray(object) ? undefined : object.node ? object : at.get('expression');
    if (!next || Array.isArray(next) || !next.node) return path;
    at = next;
  }
  return at;
}

/** The styles of the page that keep it from scrolling, or say how a mouse looks. */
const LOCKS = /^(?:overflow\w*|touchAction|overscrollBehavior\w*|(?:padding|margin)Right|scrollbarGutter|cursor|userSelect|webkitUserSelect|position)$/;
/** The rest of a page that is held where it is: `position: fixed`, moved up by as far as it was scrolled. */
const HELD = /^(?:top|left|right|width|inset)$/;

/** What puts elements on the page or takes them away. */
const PUTS = /^(?:append|appendChild|prepend|insertBefore|insertAdjacentElement|insertAdjacentHTML|replaceChildren|removeChild)$/;

function convertDocument(file: BrowserFile, spot: Spot, name: string): boolean {
  const { path, called, written } = spot;
  const part = name.replace(/^(?:documentElement|body)\./, '');
  const onPage = part !== name;
  if (onPage && /^classList\.(?:add|remove|toggle|contains)$/.test(part)) {
    if (convertTheme(file, spot, part.slice('classList.'.length))) return true;
    if (!called) return false;
    file.say('native-page-class', 'warning', 'A class on the page styles nothing on a phone: keep the condition in state.', called.node);
    drop(called, bool(false));
  } else if (onPage && /^(?:(?:set|remove|get|has)Attribute|dataset\.\w+|className|lang|inert)$/.test(part)) {
    return convertPageAttribute(file, spot, part);
  } else if (onPage && (part === 'style' || part.startsWith('style.') || part === 'classList')) {
    const style = part.slice('style.'.length);
    const scheme = style === 'colorScheme' && written?.isAssignmentExpression({ operator: '=' }) ? schemeOf(file, written.node.right, t.nullLiteral()) : null;
    if (scheme && written) {
      written.replaceWith(call(file.use('theme.set'), scheme));
      sayTheme(file, written.node);
      return true;
    }
    const scroll = LOCKS.test(style) || (HELD.test(style) && /\bstyle\.position\b/.test(file.ctx.code));
    file.say('native-page-style', scroll || style === 'removeProperty' ? 'info' : 'warning', scroll || style === 'removeProperty' ? 'Locking the page or setting its cursor means nothing on a phone, where the page does not scroll by itself and a Modal covers what is under it.' : 'A style set on the page reaches nothing on a phone: give it to the view it is meant for.', path.node);
    if (written) drop(written);
    else if (called) drop(called);
    else {
      const whole = path.parentPath?.isMemberExpression() && path.key === 'object' ? path.parentPath : path;
      const at = spotOf(whole);
      if (at.written) drop(at.written);
      else if (at.called) drop(at.called);
      else putIn(whole, str(''));
    }
  } else if (onPage && called && PUTS.test(part)) {
    // what code makes and a phone can draw there has been taken over before this
    file.say('native-page-body', 'error', `An app has no page to put elements on: document.${name}() shows nothing on a phone. Render what it puts there, in a Modal when it covers the app.`, called.node);
    drop(called);
  } else if ((name === 'dir' || name === 'documentElement.dir') && !written) {
    path.replaceWith(t.conditionalExpression(member(file.ctx.use('react-native', 'I18nManager'), 'isRTL'), str('rtl'), str('ltr')));
  } else if (/^fonts(?:$|\.(?:ready|load|check|status)(?:\.|$))/.test(name) && !written) {
    file.say('native-font', 'info', 'An app loads its fonts before its first screen, so code that waits for document.fonts goes on at once.', path.node);
    objectNamed(path, 'document.fonts').replaceWith(t.identifier(file.use('fonts')));
  } else if (name === 'title') {
    file.say('native-title', 'info', 'An app has no tab title: setting document.title is left out.', path.node);
    if (written) drop(written);
    else putIn(path, str(''));
  } else if (name === 'hidden') path.replaceWith(call(file.use('app.hidden')));
  else if (name === 'visibilityState') path.replaceWith(call(file.use('app.visibility')));
  else if (name === 'activeElement') {
    file.say('native-focus', 'info', 'Only a text field has focus on a phone: document.activeElement is the focused one, or nothing.', path.node);
    const focused = call(member(member(file.use('focused.input'), 'State'), 'currentlyFocusedInput'));
    let at: NodePath = path;
    while (at.parentPath?.isTSAsExpression() || at.parentPath?.isParenthesizedExpression()) at = at.parentPath;
    // a page has null where nothing is focused, which is what a ref that keeps it can hold, and what other code asks for
    const { parentPath: around } = at;
    const isKept = (at.key === 'right' && !!around?.isAssignmentExpression({ operator: '=' })) || at.listKey === 'arguments' || !!around?.isVariableDeclarator() || !!around?.isReturnStatement() || (at.key === 'body' && !!around?.isArrowFunctionExpression()) || (at.key === 'value' && !!around?.isObjectProperty());
    path.replaceWith(path.isTSNonNullExpression() ? t.tsNonNullExpression(focused) : isKept ? t.logicalExpression('??', focused, t.nullLiteral()) : focused);
  } else if ((name === 'body' || name === 'documentElement') && comparedIn(path)) {
    // `document.activeElement === document.body` is how a page says that nothing has focus; no element here is the page
    const compared = comparedIn(path) as NodePath<t.BinaryExpression>;
    settle(compared, compared.node.operator.startsWith('!'));
  } else if (name === 'execCommand' && called) {
    file.say('native-exec', 'warning', 'document.execCommand does nothing on a phone and says false: copy with navigator.clipboard.writeText.', called.node);
    replaceCall(spot, bool(false));
  } else if (name === 'cookie') {
    file.say('native-cookie', 'info', 'Cookies are kept on the phone by the app itself: code can write and read them, and no server is sent them.', path.node);
    path.replaceWith(member(file.use('cookies'), 'text'));
  } else if (name === 'documentElement.clientWidth' || name === 'body.clientWidth') path.replaceWith(windowSize(file, ownerOf(path), 'width'));
  else if (name === 'documentElement.clientHeight' || name === 'body.clientHeight') path.replaceWith(windowSize(file, ownerOf(path), 'height'));
  else return false;
  return true;
}

/** An address that code goes to: a full one is opened by the app it belongs to, and a path is a screen of this app, as it is for a link. */
function open(file: BrowserFile, spot: NodePath, address: t.Expression, node: t.Node, replaces = false): void {
  const text = t.isStringLiteral(address) ? address.value : t.isTemplateLiteral(address) ? (address.quasis[0]?.value.raw ?? '') : null;
  if (text !== null && /^[#?.]/.test(text)) {
    file.say('native-route', 'error', `A phone has no page at "${text}": move between screens with your router (expo-router: router.push).`, node);
    drop(spot);
  } else if (text && /^[a-z][a-z\d+.-]*:/i.test(text)) spot.replaceWith(call(member(file.use('link.open'), 'openURL'), address));
  else {
    file.say('native-route', 'info', `${text === null ? 'An address that is a path' : `"${text}"`} is a screen of this app on a phone, a file of expo-router's app/. Nothing is loaded again as a page is: what the app holds in memory stays.`, node);
    spot.replaceWith(replaces && text?.startsWith('/') ? call(member(file.use('route.router'), 'replace'), address) : call(file.use('link.go'), address));
  }
}

/** `const url = new URL(location.href)`, of which only a part is read or set before `replaceState` keeps it: nobody is shown the address. */
function staysInside(path: NodePath): boolean {
  const made = path.parentPath;
  const held = made?.parentPath;
  if (!made?.isNewExpression() || !t.isIdentifier(made.node.callee, { name: 'URL' }) || !held?.isVariableDeclarator() || !t.isIdentifier(held.node.id)) return false;
  const uses = held.scope.getBinding(held.node.id.name)?.referencePaths ?? [];
  return uses.length > 0 && uses.every(({ parent, key, listKey, node }) =>
    (t.isMemberExpression(parent) && key === 'object' && /^(?:searchParams|search|hash)$/.test(memberName(parent) ?? '')) ||
    (t.isCallExpression(parent) && listKey === 'arguments' && parent.arguments[2] === node && memberName(parent.callee) === 'replaceState'));
}

/** One part of `window.location`, or null for one that only an address bar has. */
function partOfLocation(file: BrowserFile, path: NodePath, part: string): t.Expression | null {
  if (part === 'pathname') {
    const owner = ownerOf(path);
    if (!owner) return null;
    file.say('native-location', 'info', 'A phone has no address bar: location.pathname is the path of the screen that is shown, from expo-router.', path.node);
    return t.identifier(file.atTop(owner, 'route-path', 'pathname', (name) => constant(name, call(file.use('route.path')))));
  }
  if (part === 'search' || part === 'hash') {
    file.say('native-location', 'info', `A phone has no address bar: location.${part} is that of the link that opened the app (yourapp://open${part === 'hash' ? '#section' : '?name=value'}), and empty when no link did.`, path.node);
    return member(file.use('link.came'), part);
  }
  if (part !== 'href') return null;
  file.say('native-location', staysInside(path) ? 'info' : 'warning', 'A phone has no address bar: location.href is the link that opened the app, or the address of the app itself (yourapp://) when no link did. Where people are meant to share or open this place, put in the address of it on the web.', path.node);
  return member(file.use('link.came'), part);
}

/** `const { pathname, search } = window.location` */
function takenFromLocation(file: BrowserFile, path: NodePath): t.Expression | null {
  const pattern = path.parentPath?.isVariableDeclarator() ? path.parentPath.node.id : null;
  if (!t.isObjectPattern(pattern)) return null;
  const names = pattern.properties.map((one) => (t.isObjectProperty(one) && !one.computed && t.isIdentifier(one.key) ? one.key.name : ''));
  if (names.some((name) => !/^(?:pathname|search|hash|href)$/.test(name)) || (names.includes('pathname') && !ownerOf(path))) return null;
  return t.objectExpression(names.map((name) => t.objectProperty(t.identifier(name), partOfLocation(file, path, name) as t.Expression)));
}

/** The steps through what was opened: back is what a phone has, and there is no way forward again. */
function convertHistory(file: BrowserFile, spot: Spot, name: string): boolean {
  const { path, called, written } = spot;
  const by = spot.args[0];
  if ((name === 'replaceState' || name === 'pushState') && called) {
    file.say('native-location', name === 'pushState' ? 'warning' : 'info', `A phone has no address bar: what history.${name} writes stays in the app, where location.search, location.hash and location.href read it${name === 'pushState' ? ', and going back does not undo it' : ''}.`, called.node);
    replaceCall(spot, call(member(file.use('link.came'), 'replaceState'), ...spot.args));
  } else if (name === 'state' && !written) path.replaceWith(member(file.use('link.came'), 'state'));
  else if (called && (name === 'back' || (name === 'go' && t.isUnaryExpression(by, { operator: '-' }) && t.isNumericLiteral(by.argument, { value: 1 })))) replaceCall(spot, call(member(file.use('route.router'), 'back')));
  else if (name === 'length' && !written) path.replaceWith(t.conditionalExpression(call(member(file.use('route.router'), 'canGoBack')), t.numericLiteral(2), t.numericLiteral(1)));
  else return false;
  return true;
}

function convertLocation(file: BrowserFile, spot: Spot, name: string): boolean {
  const { path, called, written } = spot;
  if (name.startsWith('history.')) return convertHistory(file, spot, name.slice('history.'.length));
  if ((name === 'open' || name === 'location.assign' || name === 'location.replace') && called) open(file, called, first(spot), called.node, name === 'location.replace');
  else if ((name === 'location' || name === 'location.href') && written) open(file, written, written.node.right, written.node);
  else if (name === 'location.reload' && called) {
    file.say('native-reload', 'warning', 'An app is not reloaded as a page is: location.reload() is left out. Reset the state instead.', called.node);
    drop(called);
  } else if (name === 'location' || name.startsWith('location.')) {
    if (written || called) return false;
    const value = name === 'location' ? takenFromLocation(file, path) : partOfLocation(file, path, name.slice('location.'.length));
    if (value) {
      path.replaceWith(value);
      return true;
    }
    file.say('native-location', 'error', `${name} has no value on a phone, which has no address bar: take it from your router, or pass it in.`, path.node);
    putIn(path, str(''));
  } else return false;
  return true;
}

/** `localStorage.theme` is another way to write `getItem('theme')`, and an assignment to it `setItem`. */
function convertItem(file: BrowserFile, spot: Spot, key: string): boolean {
  const { path, written } = spot;
  const node = path.node;
  if (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) return false;
  const object = browserName(path, node.object) === 'sessionStorage' ? 'storage.session' : 'storage.local';
  const store = (): string => file.use(object);
  if (written) {
    if (written.node.operator !== '=') return false;
    written.replaceWith(call(member(store(), 'setItem'), str(key), written.node.right));
  } else if (path.parentPath?.isUnaryExpression({ operator: 'delete' })) path.parentPath.replaceWith(call(member(store(), 'removeItem'), str(key)));
  else path.replaceWith(t.logicalExpression('??', call(member(store(), 'getItem'), str(key)), nothing()));
  return true;
}

/** `localStorage[key]` is an item as well, and `Object.keys(localStorage)` the list of them. */
function convertStore(file: BrowserFile, spot: Spot, name: string): boolean {
  const { path } = spot;
  const { parentPath: parent, key } = path;
  const store = (): string => file.use(name === 'localStorage' ? 'storage.local' : 'storage.session');
  if (parent && (parent.isMemberExpression() || parent.isOptionalMemberExpression()) && key === 'object' && parent.node.computed && !t.isStringLiteral(parent.node.property)) {
    const item = parent.node.property as t.Expression;
    const outer = parent.parentPath;
    if (outer.isAssignmentExpression({ operator: '=' }) && parent.key === 'left') outer.replaceWith(call(member(store(), 'setItem'), item, outer.node.right));
    else if (outer.isUnaryExpression({ operator: 'delete' })) outer.replaceWith(call(member(store(), 'removeItem'), item));
    else parent.replaceWith(t.logicalExpression('??', call(member(store(), 'getItem'), item), nothing()));
    return true;
  }
  if (parent?.isCallExpression() && /^Object\.(?:keys|entries|values)$/.test(browserName(parent, parent.node.callee) ?? '')) {
    file.say('native-storage-keys', 'error', 'The keys of storage cannot be listed with Object on a phone: use localStorage.length and localStorage.key(i).', parent.node);
  }
  return false;
}

/** What `getComputedStyle` can tell of an element of a phone (native-runtime/browser-computed.ts). */
const LOOKS = /^(?:backgroundColor|color|columnGap|direction|display|font(?:Family|Size|Style|Weight)?|height|letterSpacing|lineHeight|opacity|overflow[XY]?|position|rowGap|textAlign|visibility|width|zIndex|paddingInline(?:Start|End)|(?:padding|margin)(?:Top|Right|Bottom|Left)|border(?:Top|Right|Bottom|Left)(?:Color|Width)|border(?:Top|Bottom)(?:Left|Right)Radius)$/;

/** The properties that are read of `const style = getComputedStyle(element)`; null where that cannot be told. */
function askedOf(path: NodePath<t.VariableDeclarator>): string[] | null {
  const { id } = path.node;
  if (t.isObjectPattern(id)) {
    const names = id.properties.map((p) => (t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) ? p.key.name : null));
    return names.every((name) => name !== null) ? names : null;
  }
  const binding = t.isIdentifier(id) ? path.scope.getBinding(id.name) : null;
  if (!binding?.constant) return null;
  const names = binding.referencePaths.map(({ parent, key }) => (t.isMemberExpression(parent) && key === 'object' && !parent.computed && t.isIdentifier(parent.property) ? parent.property.name : null));
  return names.every((name) => name !== null) ? names : null;
}

/** `getComputedStyle(element)` where all that is read of it is known on a phone. A part (`::before`) and the page itself are no elements there. */
function convertLook(file: BrowserFile, spot: Spot, asked: readonly string[] | null): boolean {
  const { called, args } = spot;
  const [element, part] = args;
  if (!called || !t.isExpression(element) || (part && !t.isNullLiteral(part)) || !asked?.every((name) => LOOKS.test(name))) return false;
  if (t.isMemberExpression(element) && t.isIdentifier(element.object, { name: 'document' })) return false;
  file.say('native-computed', 'info', `getComputedStyle tells what the component and code say of the element on a phone (${[...new Set(asked)].join(', ')}): an animation on its way does not show in it, nor what was written a moment before.`, called.node);
  replaceCall(spot, call(file.use('computed.look'), ...args.slice(0, 1)));
  return true;
}

/** how many languages native-runtime/browser-relative-words.ts has */
export const RELATIVE_LANGUAGES = 33;

/** The `===` or `!==` a value stands in. */
const comparedIn = ({ parentPath: parent }: NodePath): NodePath<t.BinaryExpression> | null => (parent?.isBinaryExpression() && /^[!=]==?$/.test(parent.node.operator) ? parent : null);

/** Puts the answer of a question in its place, and leaves it out where it decides nothing: `!active || false`. */
function settle(path: NodePath, answer: boolean): void {
  const { parentPath: parent, key } = path;
  if (parent?.isLogicalExpression() && parent.node.operator === (answer ? '&&' : '||')) parent.replaceWith(key === 'left' ? parent.node.right : parent.node.left);
  else path.replaceWith(bool(answer));
}

/** Whether only the truth of a value is asked for where it stands. */
function isAsked(path: NodePath): boolean {
  const { parentPath: parent, key } = path;
  if (!parent) return false;
  if (parent.isUnaryExpression({ operator: '!' }) || (key === 'test' && (parent.isIfStatement() || parent.isConditionalExpression()))) return true;
  // what stands before `||` is the value itself where it is there
  return parent.isLogicalExpression() && ((parent.node.operator === '&&' && key === 'left') || isAsked(parent));
}

/**
 * `window.AudioContext`, which is only there in an app with a build of its own: code that asks for it first works in both.
 * Made without asking, it would throw where it is missing.
 */
function convertSound(file: BrowserFile, path: NodePath, name: string): boolean {
  let at = path;
  while (at.parentPath && (at.parentPath.isLogicalExpression() || at.parentPath.isTSAsExpression() || at.parentPath.isTSNonNullExpression() || at.parentPath.isParenthesizedExpression())) at = at.parentPath;
  const isMade = !!at.parentPath?.isNewExpression() && at.key === 'callee';
  if (isMade && !file.ctx.conversion.project.ownBuild && !isSoundAsked(file, path)) return false;
  if (name === 'webkitAudioContext') {
    // no phone has the older name: `window.AudioContext ?? window.webkitAudioContext` is the first
    let side = path;
    while (side.parentPath && (side.parentPath.isTSAsExpression() || side.parentPath.isTSNonNullExpression() || side.parentPath.isParenthesizedExpression())) side = side.parentPath;
    const either = side.parentPath;
    if (either?.isLogicalExpression() && either.node.operator !== '&&' && side.key === 'right') either.replaceWith(either.node.left);
    else path.replaceWith(nothing());
    return true;
  }
  file.say('native-sound', 'warning', inOwnBuild('Sounds made with AudioContext play', 'react-native-audio-api', 'no sound is made there'), path.node);
  const sound = t.identifier(file.use('sound'));
  path.replaceWith(isMade ? t.tsNonNullExpression(sound) : sound);
  return true;
}

/** Whether a condition of the source says that there is an AudioContext, or that there is none; null for one that says neither. */
function saysSound(text: string): boolean | null {
  const name = String.raw`(?:(?:window|globalThis)\.)?AudioContext`;
  const isJoined = (by: string): boolean => text.includes(by);
  if (new RegExp(String.raw`typeof ${name}\s*!==?\s*['"]undefined|(?<!!\(\s*)['"]AudioContext['"] in |(?:^|&&)\s*\(?(?:!!)?${name}\)?\s*(?:$|&&)`).test(text)) return isJoined('||') ? null : true;
  return !isJoined('&&') && new RegExp(String.raw`typeof ${name}\s*===?\s*['"]undefined|!\(\s*['"]AudioContext['"] in |(?:^|\|\|)\s*!${name}\s*(?:$|\|\|)`).test(text) ? false : null;
}

/** Whether code only makes an AudioContext where there is one: the source has asked for it before, or catches what a browser without it throws. */
function isSoundAsked({ ctx }: BrowserFile, path: NodePath): boolean {
  // the condition as it was written: by now its own use of the name is converted
  const says = (test: t.Node): boolean | null => saysSound(ctx.code.slice(test.start ?? 0, test.end ?? 0));
  const leaves = (statement: t.Statement): boolean => (t.isBlockStatement(statement) ? statement.body.some(leaves) : t.isReturnStatement(statement) || t.isThrowStatement(statement));
  let isOwn = true;
  for (let at = path; at.parentPath; at = at.parentPath) {
    const { parentPath: up } = at;
    if (isOwn && up.isTryStatement() && at.key === 'block' && up.node.handler) return true;
    if ((up.isIfStatement() || up.isConditionalExpression()) && at.key !== 'test' && says(up.node.test) === (at.key === 'consequent')) return true;
    if (up.isLogicalExpression() && at.key === 'right' && up.node.operator !== '??' && says(up.node.left) === (up.node.operator === '&&')) return true;
    if ((up.isBlockStatement() || up.isProgram()) && typeof at.key === 'number') for (const before of up.node.body.slice(0, at.key)) if (t.isIfStatement(before) && !before.alternate && leaves(before.consequent) && says(before.test) === false) return true;
    if (up.isFunction()) isOwn = false;
  }
  return false;
}

/** Converts one use of a global. `name` is what it names, without `window.`; false when nothing is known of it. */
export function convertGlobal(file: BrowserFile, path: NodePath, name: string): boolean {
  const spot = spotOf(path);
  const { called, written } = spot;
  const node = spot.path.node;
  const to = (value: t.Expression): true => (path.replaceWith(value), true);
  if (/^(?:(?:outer|inner)Width|screen\.(?:width|availWidth)|visualViewport\.width)$/.test(name) && !written) return to(windowSize(file, ownerOf(path), 'width'));
  if (/^(?:(?:outer|inner)Height|screen\.(?:height|availHeight)|visualViewport\.height)$/.test(name) && !written) return to(windowSize(file, ownerOf(path), 'height'));
  if (name === 'devicePixelRatio') return to(call(member(file.use('window.density'), 'get')));
  if (/^(?:scrollY|pageYOffset|document\.(?:documentElement|body)\.scrollTop|scrollX|pageXOffset)$/.test(name) && !written) {
    file.say('native-page-scroll', 'warning', 'A phone has no page that scrolls by itself: put PageScroll from morph-native/browser-scroll around the screen, or the scroll position stays 0.', node);
    return to(call(file.use(/X/.test(name) ? 'scroll.x' : 'scroll.y')));
  }
  if ((name === 'scrollTo' || name === 'scroll') && called) {
    file.say('native-page-scroll', 'warning', 'A phone has no page that scrolls by itself: put PageScroll from morph-native/browser-scroll around the screen, or scrolling the window does nothing.', node);
    replaceCall(spot, call(file.use('scroll.page'), ...spot.args));
    return true;
  }
  if (name === 'getComputedStyle' && called) {
    // which way an app reads is one setting for all of it
    const asked = called.parentPath;
    if (asked?.isVariableDeclarator()) return convertLook(file, spot, askedOf(asked));
    if (!asked?.isMemberExpression() || asked.node.computed || !t.isIdentifier(asked.node.property)) return false;
    const property = asked.node.property.name;
    // what a lock on the page puts back afterwards
    if (LOCKS.test(property) && /^document\.(?:body|documentElement)$/.test(browserName(path, first(spot)) ?? '')) {
      asked.replaceWith(str(''));
      return true;
    }
    if (property !== 'direction' && isForMouse(called.node)) {
      // the empty text is what a browser has for a style that nobody set
      file.say('native-computed', 'info', `getComputedStyle().${property} is only read while a mouse is over the element, as an effect of hovering, which a finger has not: it is '' here.`, called.node);
      asked.replaceWith(str(''));
      return true;
    }
    if (property !== 'direction') return convertLook(file, spot, [property]);
    asked.replaceWith(t.conditionalExpression(member(t.identifier(file.ctx.use('react-native', 'I18nManager')), 'isRTL'), str('rtl'), str('ltr')));
    return true;
  }
  // `if (!window.matchMedia) return;` asks whether it is there: what the output has in its place is
  if (/^(?:matchMedia|document|scrollTo|crypto\.(?:randomUUID|getRandomValues))$/.test(name) && !called && !written && isAsked(spot.path)) {
    putIn(path, bool(true));
    return true;
  }
  if (name === 'matchMedia' && called) {
    const query = first(spot);
    if (t.isStringLiteral(query) && !/min-|max-|width|height|orientation|prefers-color-scheme|prefers-reduced-motion|hover|pointer|display-mode|dir/.test(query.value)) file.say('native-media', 'warning', `The media query "${query.value}" asks about something a phone does not tell: it never matches.`, node);
    const owner = ownerOf(path);
    if (owner?.rendering) file.atTop(owner, 'media', '', () => t.expressionStatement(call(file.use('media.changes'))));
    replaceCall(spot, call(file.use('media.query'), ...spot.args));
    return true;
  }
  const item = /^(?:local|session)Storage\.(?!(?:getItem|setItem|removeItem|clear|key|length)$)(\w+)$/.exec(name);
  if (item?.[1] && !called) return convertItem(file, spot, item[1]);
  if ((name === 'localStorage' || name === 'sessionStorage') && convertStore(file, spot, name)) return true;
  if (name === 'localStorage' || name === 'sessionStorage') return to(t.identifier(file.use(name === 'localStorage' ? 'storage.local' : 'storage.session')));
  if (name === 'crypto.randomUUID' && called) {
    file.say('native-random', 'info', 'The ids of crypto.randomUUID come from Math.random on a phone: they tell things apart and keep no secret.', node);
    replaceCall(spot, call(file.use('random.uuid')));
    return true;
  }
  if (name === 'crypto.getRandomValues') return to(t.identifier(file.use('random.values')));
  const subtle = /^crypto\.subtle\.(\w+)$/.exec(name);
  if (subtle?.[1] && called) {
    if (!/^(?:digest|importKey|sign|verify)$/.test(subtle[1])) return false;
    replaceCall(spot, t.callExpression(member(t.identifier(file.use('random.subtle')), subtle[1]), spot.args));
    return true;
  }
  if (name.startsWith('navigator.')) return convertNavigator(file, spot, name.slice('navigator.'.length));
  if (name === 'Audio') {
    const made = path.parentPath?.isNewExpression() && path.key === 'callee' ? path.parentPath.node.arguments[0] : null;
    const site = t.isExpression(made) ? siteAddress(made, viewOf(file.ctx), path.scope) : null;
    if (site) file.say('native-sound', site.always ? 'error' : 'warning', noFile('sound', site.text), node);
    return to(t.identifier(file.use('audio')));
  }
  if (name === 'CSS.escape') return to(t.identifier(file.use('selector.escape')));
  if (name === 'AudioContext' || name === 'webkitAudioContext') return convertSound(file, path, name);
  if (name === 'fetch' && called) {
    const site = siteAddress(first(spot), viewOf(file.ctx), path.scope);
    if (site) file.say('native-fetch', 'warning', `"${site.text}" is on the server of the website, which an app does not come from: write the whole https address, or give expo-router the \`origin\` of the server.`, node);
    return false;
  }
  if (name === 'Intl.RelativeTimeFormat') {
    file.say('native-relative-time', 'info', `A phone has no Intl.RelativeTimeFormat: its words come with the output in ${RELATIVE_LANGUAGES} languages, and in English for any other.`, node);
    return to(t.identifier(file.use('intl.relative')));
  }
  if (name === 'Intl.ListFormat') {
    file.say('native-list-words', 'info', `A phone has no Intl.ListFormat: its words come with the output in ${RELATIVE_LANGUAGES} languages, and in English for any other.`, node);
    return to(t.identifier(file.use('intl.list')));
  }
  if (name === 'Intl.PluralRules') return to(t.identifier(file.use('intl.plural')));
  if (name === 'speechSynthesis') return to(t.identifier(file.use('speech')));
  if (name === 'SpeechSynthesisUtterance') return to(t.identifier(file.use('speech.utterance')));
  if (name === 'ResizeObserver' || name === 'IntersectionObserver') {
    file.say('native-observer', 'info', `${name} measures the views it watches ten times a second on a phone.`, node);
    return to(t.identifier(file.use(name === 'ResizeObserver' ? 'observe.resize' : 'observe.intersection')));
  }
  if (name === 'confirm' && called) {
    const asked = call(file.use('confirm'), ...spot.args);
    if (!awaitHere(called, asked)) file.say('native-confirm', 'error', "confirm() cannot stop the code here on a phone: ask with Alert.alert and do the work in the button's onPress.", node);
    return true;
  }
  if (name === 'alert' && !isValueUse(path)) return to(t.identifier('alert'));
  if (name === 'prompt' && called) {
    file.say('native-prompt', 'error', 'A phone has no prompt(): ask with a TextInput in a Modal.', node);
    replaceCall(spot, t.nullLiteral());
    return true;
  }
  if (name === 'Blob') {
    if (makeBytes(file, path)) return true;
    completeBlob(path);
    return false;
  }
  if (convertDownload(file, spot, name)) return true;
  if (name.startsWith('document.')) return convertDocument(file, spot, name.slice('document.'.length));
  return convertLocation(file, spot, name);
}

/** `process.env.NEXT_PUBLIC_API` is `process.env.EXPO_PUBLIC_API` in an Expo app. */
export function convertEnv(file: BrowserFile, path: NodePath, name: string): boolean {
  const found = /^process\.env\.NEXT_PUBLIC_(\w+)$/.exec(name);
  if (!found || !isGlobal(path, 'process') || (!path.isMemberExpression() && !path.isOptionalMemberExpression())) return false;
  path.node.property = t.identifier(`EXPO_PUBLIC_${found[1]}`);
  path.node.computed = false;
  file.say('native-env', 'info', `Rename NEXT_PUBLIC_${found[1]} to EXPO_PUBLIC_${found[1]} where your environment sets it.`, path.node);
  return true;
}
