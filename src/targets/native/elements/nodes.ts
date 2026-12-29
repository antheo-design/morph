import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { browserName } from '../browser/names.js';
import type { ElementPlan, NativeContext, NativeConversion } from '../plan.js';
import { reached } from './reach.js';
import { attributeOf, bare, valueOfAttribute, viewOf, type FileView } from './file.js';

/**
 * What the node behind a ref or an event has on a phone, by the browser's names. React Native 0.88 gives its views much of
 * what a page's elements can be read for (its ReactNativeElement class); it has nothing to write to and no document around.
 */

export const names = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/));

/** What every view has. */
export const ON_EVERY_NODE = names(`childNodes firstChild isConnected lastChild nextSibling nodeName nodeType nodeValue ownerDocument parentElement parentNode previousSibling
  textContent compareDocumentPosition contains getRootNode hasChildNodes childElementCount children clientHeight clientLeft clientTop clientWidth firstElementChild id lastElementChild
  nextElementSibling previousElementSibling scrollHeight scrollLeft scrollTop scrollWidth tagName getBoundingClientRect hasPointerCapture setPointerCapture releasePointerCapture
  offsetHeight offsetLeft offsetParent offsetTop offsetWidth blur focus`);

const FIELD = names('value valueAsNumber checked indeterminate files name type disabled form validationMessage selectionStart selectionEnd selectedIndex select setSelectionRange click showPicker checkValidity reportValidity');
const MEDIA = names('play pause load paused duration currentTime volume muted loop playbackRate');

/** What the helpers of the output add to a view, by the browser's name for the element. */
export const ON_KIND: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['HTMLInputElement', FIELD],
  ['HTMLTextAreaElement', FIELD],
  ['HTMLSelectElement', FIELD],
  ['HTMLButtonElement', names('click')],
  ['HTMLFormElement', names('submit requestSubmit reset checkValidity reportValidity')],
  ['HTMLImageElement', names('naturalWidth naturalHeight complete')],
  ['HTMLVideoElement', MEDIA],
  ['HTMLAudioElement', MEDIA],
  ['HTMLMediaElement', MEDIA],
  ['HTMLCanvasElement', names('width height getContext toDataURL toBlob addEventListener removeEventListener dispatchEvent')],
  ['HTMLDetailsElement', names('open')],
  ['HTMLDialogElement', names('open returnValue show showModal close getBoundingClientRect contains')],
]);

/** What the listeners of a canvas are told: what a finger does on it, and what happens to its context. */
export const CANVAS_TELLS = names(`pointerover pointerenter pointerdown pointermove pointerup pointercancel pointerout pointerleave touchstart touchmove touchend touchcancel
  mouseover mouseenter mousedown mousemove mouseup mouseout mouseleave click webglcontextlost webglcontextrestored`);

/** What react-native-svg's shapes can be asked; they are its components, not views. */
const ON_SHAPE = names('getBBox getCTM getScreenCTM isPointInFill isPointInStroke getTotalLength getPointAtLength');

/** What can also be set. Everything else a view has is only read. */
const WRITABLE = names('value checked indeterminate selectionStart selectionEnd selectedIndex currentTime volume muted loop playbackRate open returnValue');

/** What elements of a page have and none of a phone's does. `on…` handlers are among them too. */
export const NOT_ON_A_PHONE = names(`accessKey accessKeyLabel autocapitalize autocorrect dir draggable hidden inert innerText lang outerText popover spellcheck title translate writingSuggestions attachInternals
  click hidePopover showPopover togglePopover addEventListener removeEventListener dispatchEvent attributes classList className currentCSSZoom customElementRegistry innerHTML localName namespaceURI outerHTML part prefix
  shadowRoot slot attachShadow checkVisibility closest computedStyleMap getAttribute getAttributeNS getAttributeNames getAttributeNode getAttributeNodeNS getClientRects getElementsByClassName getElementsByTagName
  getElementsByTagNameNS getHTML hasAttribute hasAttributeNS hasAttributes insertAdjacentElement insertAdjacentHTML insertAdjacentText matches removeAttribute removeAttributeNS removeAttributeNode requestFullscreen
  requestPointerLock scroll scrollBy scrollIntoView scrollTo setAttribute setAttributeNS setAttributeNode setAttributeNodeNS setHTMLUnsafe toggleAttribute webkitMatchesSelector baseURI appendChild cloneNode
  insertBefore isDefaultNamespace isEqualNode isSameNode lookupNamespaceURI lookupPrefix normalize removeChild replaceChild role animate getAnimations after before remove replaceWith append moveBefore prepend
  querySelector querySelectorAll replaceChildren assignedSlot attributeStyleMap style contentEditable enterKeyHint inputMode isContentEditable autofocus dataset nonce tabIndex`);

/** The kinds of elements whose own members are looked at; `HTMLElement` and the like have only the common ones. */
const KINDS = /^(?:HTML(?:Input|TextArea|Select|Button|Anchor|Image|Form|Dialog|Details|Label|Video|Audio|Media|Canvas|IFrame|Meter|Progress|Option|Table|TableSection|TableRow|Li|OList)Element|SVG\w+Element)$/;
const NODE_TYPE = /^(?:HTML|SVG)\w*Element$|^(?:Element|EventTarget|Node|ParentNode|ChildNode)$/;

/** Whether the phone's element of these kinds has a member; `kinds` null is an element of which nothing more is known. */
export function has(kinds: readonly string[], member: string): boolean {
  return kinds.every((kind) => {
    if (kind === ANY_ELEMENT) return ON_EVERY_NODE.has(member) || ON_SHAPE.has(member) || [...ON_KIND.values()].some((own) => own.has(member));
    if (kind === 'HTMLDialogElement') return ON_KIND.get(kind)?.has(member) ?? false;
    if (/^SVG\w+Element$/.test(kind) && kind !== 'SVGSVGElement') return kind === 'SVGElement' ? ON_EVERY_NODE.has(member) : ON_SHAPE.has(member);
    return ON_EVERY_NODE.has(member) || (ON_KIND.get(kind)?.has(member) ?? false);
  });
}

/** Whether a member can be set there too. */
export const canSet = (kinds: readonly string[], member: string): boolean => has(kinds, member) && (WRITABLE.has(member) || (kinds.every((k) => k === 'HTMLCanvasElement') && /^(?:width|height)$/.test(member)));

/** An element that code without types asks something of: what it is cannot be told. */
export const ANY_ELEMENT = '*';

/** What the browser calls the element of a tag that has more than every element has. */
const KIND_OF_TAG: Readonly<Record<string, string>> = {
  input: 'HTMLInputElement', textarea: 'HTMLTextAreaElement', select: 'HTMLSelectElement', button: 'HTMLButtonElement', form: 'HTMLFormElement', img: 'HTMLImageElement', video: 'HTMLVideoElement', audio: 'HTMLAudioElement',
  canvas: 'HTMLCanvasElement', details: 'HTMLDetailsElement', dialog: 'HTMLDialogElement', svg: 'SVGSVGElement',
};
export const kindOfTag = (tag: string): string => KIND_OF_TAG[tag] ?? 'HTMLElement';

/** Whether a member is one an element of these kinds has in a browser, as far as it matters here. */
const isElementMember = (kinds: readonly string[], name: string): boolean => has(kinds, name) || NOT_ON_A_PHONE.has(name) || /^on[a-z]+$/.test(name) || kinds.some((kind) => KINDS.test(kind));

/**
 * The browser's names of the element a value is, by its type; by how it is written where there are no types. Null when it
 * is no element, or one of its members of that name is the author's own.
 */
export function elementKinds(view: FileView, value: t.Expression, path: NodePath, member: string): readonly string[] | null {
  const node = bare(value);
  if (isMadePicture(view, node, path) || isMadeLink(view, node, path) || isMadeSound(view, node, path) || PAGE.test(browserName(path, node) ?? '')) return null;
  const { oracle, file } = view.ctx;
  const type = oracle.typeOfExpression(file, value.loc) ?? oracle.typeOfExpression(file, node.loc);
  if (type && !t.isTSAnyKeyword(type) && !t.isTSUnknownKeyword(type)) {
    const kinds = kindsIn(type, path).filter((kind) => kind !== 'HTMLImageElement' || /^(?:currentTarget|target)$/.test(memberName(node) ?? '') || !makesPictures(view.ctx)).filter((kind) => !SOUNDS.test(kind) || !makesSounds(view.ctx));
    return kinds.length && isElementMember(kinds, member) ? kinds : null;
  }
  const kind = writtenKind(view, node, path);
  if (kind && kind !== ANY_ELEMENT) return [kind];
  if (!NOT_ON_A_PHONE.has(member)) return null;
  // without types it is known by the refs and the handlers it comes from
  const { elements, complete } = reached(view, value, path.scope);
  if (complete && [...elements].every(({ tag }) => tag !== null)) return [...new Set([...elements].map(({ tag }) => kindOfTag(tag ?? '')))];
  return kind ? [kind] : null;
}

/** The page itself, which the browser pass knows. */
const PAGE = /^document\.(?:body|documentElement|head)$/;

const PICTURE = /\bnew\s+(?:window\.)?Image\b|createElement\(\s*['"]img['"]/;

const madeIn = new WeakMap<NativeContext, boolean>();
/** Whether the pictures a file speaks of are ones that code makes with `new Image()`: it holds none of the page by a ref. */
export function makesPictures(ctx: NativeContext): boolean {
  let made = madeIn.get(ctx);
  if (made === undefined) {
    made = [...ctx.conversion.files.values()].some((file) => PICTURE.test(file.code)) && !viewOf(ctx).elements.some((e) => e.tag === 'img' && attributeOf(e.node, 'ref'));
    madeIn.set(ctx, made);
  }
  return made;
}

const SOUNDS = /^HTML(?:Audio|Media)Element$/;
const soundsIn = new WeakMap<NativeContext, boolean>();
/** Whether the sounds a file speaks of are ones that code makes with `new Audio()`, which has all a sound can do (native-runtime/browser-audio.ts): it holds none of the page. */
export function makesSounds(ctx: NativeContext): boolean {
  let made = soundsIn.get(ctx);
  if (made === undefined) {
    made = [...ctx.conversion.files.values()].some((file) => /\bnew\s+(?:window\.)?Audio\b/.test(file.code)) && ![...ctx.conversion.files.values()].some((file) => viewOf(file).elements.some((e) => e.tag === 'audio' || e.tag === 'video'));
    soundsIn.set(ctx, made);
  }
  return made;
}

/** `new Audio()`, itself or by the name it is given. */
function isMadeSound(view: FileView, node: t.Expression, path: NodePath): boolean {
  const held = t.isIdentifier(node) ? view.valueOf(node.name, path.scope) : node;
  return t.isNewExpression(held) && memberOrName(held.callee) === 'Audio';
}

/** A name for `new Image()`, or for the older `document.createElement('img')`: a picture that code loads for itself, which is no element of the page. */
function isMadePicture(view: FileView, node: t.Expression, path: NodePath): boolean {
  const held = t.isIdentifier(node) ? view.valueOf(node.name, path.scope) : node;
  if (t.isCallExpression(held)) return memberName(held.callee) === 'createElement' && t.isStringLiteral(held.arguments[0], { value: 'img' });
  return t.isNewExpression(held) && memberOrName(held.callee) === 'Image';
}

/** `document.createElement('a')`, where code presses the link itself to save a file: no element of the page either (browser/globals.ts). */
export function isMadeLink(view: FileView, node: t.Expression, path: NodePath): boolean {
  const held = bare(t.isIdentifier(node) ? (view.valueOf(node.name, path.scope) as t.Expression | null) ?? node : node);
  return makesLinks(view.ctx) && t.isCallExpression(held) && memberName(held.callee) === 'createElement' && t.isStringLiteral(held.arguments[0], { value: 'a' });
}

/** Whether a file makes links that it presses itself. */
export const makesLinks = ({ code }: NativeContext): boolean => /\.createElement\(\s*['"]a['"]/.test(code) && /\.click\(\)|['"]click['"]/.test(code);

const memberOrName = (node: t.Node): string | null => (t.isIdentifier(node) ? node.name : memberName(node));

function kindsIn(type: t.TSType, path: NodePath): string[] {
  if (t.isTSUnionType(type)) return type.types.flatMap((x) => kindsIn(x, path));
  if (t.isTSIntersectionType(type)) {
    // `EventTarget & HTMLInputElement` is an input
    const all = type.types.flatMap((x) => kindsIn(x, path));
    const own = all.filter((kind) => KINDS.test(kind));
    return own.length ? own : all;
  }
  if (t.isTSParenthesizedType(type)) return kindsIn(type.typeAnnotation, path);
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return [];
  const { name } = type.typeName;
  if (NODE_TYPE.test(name)) return [name];
  const bound = boundOf(name, path);
  return bound ? kindsIn(bound, path) : [];
}

/** What a type parameter is at least: `HTMLElement` for the T of `useSize<T extends HTMLElement>()`. */
function boundOf(name: string, path: NodePath): t.TSType | null {
  for (let around: NodePath | null = path; around; around = around.parentPath) {
    const { node } = around;
    const parameters = t.isFunction(node) || t.isClass(node) ? node.typeParameters : null;
    const found = t.isTSTypeParameterDeclaration(parameters) ? parameters.params.find((p) => p.name === name) : undefined;
    if (found) return found.constraint ?? null;
  }
  return null;
}

function writtenKind(view: FileView, value: t.Expression, path: NodePath): string | null {
  const plan = elementOf(view, value, path);
  if (plan) return kindOfTag(plan.source.split('.').pop() ?? '');
  const node = bare(value);
  if (t.isIdentifier(node)) {
    const held = view.valueOf(node.name, path.scope);
    return t.isExpression(held) && !t.isIdentifier(held) ? writtenKind(view, bare(held), path) : null;
  }
  const name = memberName(node);
  return name === 'currentTarget' || name === 'target' ? ANY_ELEMENT : null;
}

/** `el.style` of `el.style.width`, past its types. */
export const objectOf = (node: t.Node | null | undefined): t.Expression | null => ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && t.isExpression(node.object) ? bare(node.object) : null);

/** The element of the file a value is the node of: `box.current` for `<div ref={box}>`, `event.currentTarget` in a handler written on it. */
export function elementOf(view: FileView, value: t.Expression, path: NodePath): ElementPlan | null {
  const node = bare(value);
  if (t.isIdentifier(node)) {
    const held = view.valueOf(node.name, path.scope);
    return t.isExpression(held) && !t.isIdentifier(held) ? elementOf(view, held, path) : null;
  }
  const member = memberName(node);
  if (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) return null;
  if (member === 'currentTarget' || member === 'target') {
    const handler = path.findParent((p) => p.isJSXAttribute());
    const element = handler?.parentPath?.parentPath;
    const event = t.isExpression(node.object) ? bare(node.object) : null;
    const fn = handler?.isJSXAttribute() && handler.node.value && t.isJSXExpressionContainer(handler.node.value) && t.isExpression(handler.node.value.expression) ? bare(handler.node.value.expression) : null;
    const tag = element?.isJSXElement() ? view.element(element.node)?.tag : null;
    if (!tag || !element?.isJSXElement() || !t.isFunction(fn) || !t.isIdentifier(event) || !t.isIdentifier(fn.params[0], { name: event.name })) return null;
    // what an event started on is the element itself only where nothing is inside it
    return member === 'currentTarget' || /^(?:input|textarea|select|img)$/.test(tag) ? view.ctx.plan(element.node) : null;
  }
  if (member !== 'current' || !t.isExpression(node.object)) return null;
  const ref = bare(node.object);
  if (!t.isIdentifier(ref)) return null;
  const found = view.elements.filter((e) => {
    const given = attributeOf(e.node, 'ref');
    // two components of a file may both call their ref `box`
    return given && t.isIdentifier(bare(valueOfAttribute(given)), { name: ref.name }) && e.scope.getBinding(ref.name) === path.scope.getBinding(ref.name);
  });
  const [only] = found;
  return only && found.length === 1 ? view.ctx.plan(only.node) : null;
}

/** The name after the dot; null for a computed one and for everything that is no member. */
export function memberName(node: t.Node): string | null {
  if (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) return null;
  if (!node.computed && t.isIdentifier(node.property)) return node.property.name;
  return node.computed && t.isStringLiteral(node.property) ? node.property.value : null;
}

/** The path and what is around it, past what TypeScript puts between: `(el as HTMLElement).style!`. */
export function outOfTypes(inner: NodePath): { path: NodePath; parent: NodePath | null } {
  let path = inner;
  while (path.parentPath && (path.parentPath.isTSNonNullExpression() || path.parentPath.isTSAsExpression() || path.parentPath.isTSSatisfiesExpression() || path.parentPath.isParenthesizedExpression())) path = path.parentPath;
  return { path, parent: path.parentPath };
}

const asked = new WeakMap<NativeConversion, ReadonlyMap<string, ReadonlySet<string>>>();

/**
 * What the code of a conversion asks of buttons and pictures: `click()` on a button's ref, the `naturalWidth` of an image.
 * React Native's own components have no such thing; an element that is asked gets the helper that does.
 */
export function askedOf(conversion: NativeConversion): ReadonlyMap<string, ReadonlySet<string>> {
  const known = asked.get(conversion);
  if (known) return known;
  const found = new Map<string, Set<string>>();
  asked.set(conversion, found);
  for (const file of conversion.files.values()) {
    if (!/\.(?:click|naturalWidth|naturalHeight|complete)\b/.test(file.code)) continue;
    const view = viewOf(file);
    view.program.traverse({
      'MemberExpression|OptionalMemberExpression'(path: NodePath) {
        const name = memberName(path.node);
        const { node } = path;
        if (!name || !/^(?:click|naturalWidth|naturalHeight|complete)$/.test(name) || (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object)) return;
        for (const kind of elementKinds(view, node.object, path, name) ?? []) found.set(kind, (found.get(kind) ?? new Set()).add(name));
      },
    });
  }
  return found;
}

/** `itemId` of `el.dataset.itemId` as the attribute it is: `data-item-id`. */
export const dataName = (name: string): string => `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
