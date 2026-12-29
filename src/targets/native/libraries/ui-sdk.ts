import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { browserName, isValueUse } from '../browser/names.js';
import { attributeOf, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import type { NativeContext, NativeConversion } from '../plan.js';

/**
 * UI SDK (`@ui-sdk/core`, `@ui-sdk/react`). A component's behaviour is a primitive: plain code that is written against the
 * elements of a page. On a phone it is given stand-ins for them (native-runtime/sdk-page.ts), so that code stays as it is
 * written, with the page of the stand-ins where it says `document` or `window`. What renders it is native
 * (native-runtime/sdk-parts.tsx), and each part is the host of what is written on it.
 */

const CORE = '@ui-sdk/core';
const REACT = '@ui-sdk/react/primitive';

const behaviours = new WeakMap<NativeConversion, ReadonlySet<t.Node>>();

/** Whether code is part of a primitive, whose elements are stand-ins that answer as those of a page do. */
export function isBehaviour(ctx: NativeContext, path: NodePath): boolean {
  const all = behavioursOf(ctx.conversion);
  if (!all.size) return false;
  for (let at: NodePath | null = path; at; at = at.parentPath) if (all.has(at.node)) return true;
  return false;
}

/** The definitions of the primitives of a conversion, and the functions only they call. */
function behavioursOf(conversion: NativeConversion): ReadonlySet<t.Node> {
  const known = behaviours.get(conversion);
  if (known) return known;
  const all = new Set<t.Node>();
  behaviours.set(conversion, all);
  const views = [...conversion.files.values()].filter((ctx) => ctx.code.includes(CORE) || ctx.code.includes('definePrimitive')).map(viewOf);
  const open: { view: FileView; path: NodePath }[] = [];
  const add = (view: FileView, path: NodePath): void => {
    if (all.has(path.node)) return;
    all.add(path.node);
    open.push({ view, path });
  };
  for (const view of views) {
    view.program.traverse({
      CallExpression(path) {
        const { callee } = path.node;
        if (!t.isIdentifier(callee)) return;
        const origin = view.originOf(callee.name, path.scope);
        if (origin?.name === 'definePrimitive' && origin.from === CORE) add(view, path);
      },
    });
  }
  // a function that components call as well is given elements of the phone too: it stays outside unless it is given none
  const waiting = new Map<t.Node, { view: FileView; path: NodePath }>();
  while (open.length) {
    for (let next = open.pop(); next; next = open.pop()) {
      const { view, path } = next;
      path.traverse({
        Identifier(name) {
          if (!name.isReferencedIdentifier()) return;
          const found = functionOf(view, name.node.name, name);
          if (found && !all.has(found.path.node)) waiting.set(found.path.node, found);
        },
      });
    }
    for (const [node, found] of waiting) {
      if (!takesElements(found.path.node) || isOnlyCalledIn(all, found)) {
        waiting.delete(node);
        add(found.view, found.path);
      }
    }
  }
  return all;
}

/** The function of the project a name stands for, at the top level of this file or of the one it is imported from. */
function functionOf(view: FileView, name: string, at: NodePath): { view: FileView; path: NodePath } | null {
  const from = view.imported(name, at.scope);
  const home = from?.view ?? view;
  const binding = from ? home.program.scope.getBinding(from.exported) : at.scope.getBinding(name);
  if (!binding || binding.scope !== home.program.scope || !binding.constant) return null;
  const { path } = binding;
  if (path.isFunctionDeclaration()) return { view: home, path };
  const init = path.isVariableDeclarator() ? path.get('init') : null;
  return init && !Array.isArray(init) && init.node && (t.isFunction(init.node) || t.isObjectExpression(init.node)) ? { view: home, path: init as NodePath } : null;
}

const ELEMENT = /^(?:HTML\w*Element|SVG\w*Element|Element|Node|EventTarget)$/;

const takesElements = (node: t.Node): boolean => t.isFunction(node) && node.params.some(namesElement);

function namesElement(param: t.Node): boolean {
  let names = false;
  t.traverseFast(param, (n) => void (names ||= t.isTSTypeReference(n) && t.isIdentifier(n.typeName) && ELEMENT.test(n.typeName.name)));
  return names;
}

function isOnlyCalledIn(all: ReadonlySet<t.Node>, { view, path }: { view: FileView; path: NodePath }): boolean {
  const name = path.isFunctionDeclaration() ? path.node.id?.name : path.parentPath?.isVariableDeclarator() && t.isIdentifier(path.parentPath.node.id) ? path.parentPath.node.id.name : undefined;
  const binding = name === undefined ? undefined : view.program.scope.getBinding(name);
  if (!binding || binding.path.findParent((p) => p.isExportNamedDeclaration())) return false;
  return binding.referencePaths.every((use) => {
    for (let at: NodePath | null = use; at; at = at.parentPath) if (all.has(at.node) || at.node === path.node) return true;
    return false;
  });
}

/** A component `createParts` made: its slot, and the elements its map names. */
interface SdkPart {
  slot: string;
  tags: t.ObjectExpression | null;
  /** its primitive listens to clicks on it; true when the primitive is not in the project to look at */
  hearsClicks(): boolean;
  /** its primitive has layers that a press outside closes; true when it is not in the project to look at */
  opensLayer(): boolean;
}

const pascal = (name: string): string => name.replace(/(^|-)(\w)/g, (_, _dash: string, letter: string) => letter.toUpperCase());

/** `<Parts.Switch>` of `const Parts = createParts(primitive, { … })`, here or in another file; `<Root>` of `const { Root } = createParts(…)`. */
export function sdkPartOf(view: FileView, element: SourceElement): SdkPart | null {
  const [first = '', member, more] = element.name.split('.');
  if (more !== undefined) return null;
  const from = view.imported(first, element.scope);
  const home = from?.view ?? view;
  const made = member === undefined ? null : from ? home.topLevel(from.exported) : view.valueOf(first, element.scope);
  if (member !== undefined) return partIn(home, made, member);
  const binding = from ? home.program.scope.getBinding(from.exported) : element.scope.getBinding(first);
  const declared = binding?.path.node;
  if (!t.isVariableDeclarator(declared)) return null;
  if (t.isObjectPattern(declared.id)) {
    const key = declared.id.properties.find((p) => t.isObjectProperty(p) && t.isIdentifier(p.value, { name: from?.exported ?? first }));
    return t.isObjectProperty(key) && t.isIdentifier(key.key) ? partIn(home, declared.init, key.key.name) : null;
  }
  // `const Switch = Parts.Switch`
  const { init } = declared;
  if (!t.isMemberExpression(init) || !t.isIdentifier(init.object) || !t.isIdentifier(init.property)) return null;
  return partIn(home, home.valueOf(init.object.name, home.program.scope), init.property.name);
}

function partIn(view: FileView, made: t.Node | null | undefined, slot: string): SdkPart | null {
  if (!t.isCallExpression(made) || !t.isIdentifier(made.callee)) return null;
  const origin = view.originOf(made.callee.name, view.program.scope);
  if (origin?.from !== REACT || origin.name !== 'createParts') return null;
  const tags = made.arguments[1];
  return { slot, tags: t.isObjectExpression(tags) ? tags : null, hearsClicks: () => slotHears(view, made.arguments[0], slot), opensLayer: () => hasLayers(view, made.arguments[0]) };
}

/** The definition of a primitive, when it is in the project. */
function definitionOf(view: FileView, primitive: t.Node | undefined): t.Node | null {
  if (!t.isIdentifier(primitive)) return null;
  const from = view.imported(primitive.name, view.program.scope);
  return from ? from.view.topLevel(from.exported) : view.valueOf(primitive.name, view.program.scope);
}

/** Whether a primitive binds a layer of the core, or listens for presses on the page itself. */
function hasLayers(view: FileView, primitive: t.Node | undefined): boolean {
  const made = definitionOf(view, primitive);
  if (!made) return true;
  let has = false;
  t.traverseFast(made, (node) => void (has ||= t.isIdentifier(node, { name: 'bindLayer' }) || (t.isStringLiteral(node) && node.value === 'pointerdown')));
  return has;
}

function slotHears(view: FileView, primitive: t.Node | undefined, slot: string): boolean {
  const made = definitionOf(view, primitive);
  if (!made) return true;
  let hears = false;
  t.traverseFast(made, (node) => {
    if (!t.isObjectProperty(node) || pascal(t.isIdentifier(node.key) ? node.key.name : t.isStringLiteral(node.key) ? node.key.value : '') !== slot) return;
    t.traverseFast(node.value, (inner) => void (hears ||= (t.isObjectProperty(inner) || t.isObjectMethod(inner)) && t.isIdentifier(inner.key, { name: 'click' })));
  });
  return hears;
}

/** Whether a part of a primitive is pressed: by what its map or its slot says, or by a handler of the author's on it. */
export function isPressedPart(part: SdkPart, element: SourceElement): boolean {
  if (attributeOf(element.node, 'onClick') || part.hearsClicks()) return true;
  const tag = part.tags?.properties.find((p) => t.isObjectProperty(p) && pascal(t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '') === part.slot);
  return t.isObjectProperty(tag) && t.isStringLiteral(tag.value) && /^(?:button|a|input|select|summary|label)$/.test(tag.value.value) && !attributeOf(element.node, 'render');
}

/** Whether a part draws an element: the root of a primitive with no root in its map only holds the others. */
export function isDrawn({ slot, tags }: SdkPart): boolean {
  return slot !== 'Root' || !tags || tags.properties.some((p) => t.isObjectProperty(p) && ((t.isIdentifier(p.key) && p.key.name === 'root') || (t.isStringLiteral(p.key) && p.key.value === 'root')));
}

/** The elements of a map that are more than a box or words are components of the output: `{ input: 'input' }`. */
const CONTROLS: Readonly<Record<string, readonly [string, string]>> = {
  input: ['form-input', 'Input'],
  textarea: ['form-input', 'TextArea'],
  select: ['form-select', 'Select'],
  option: ['form-select', 'Option'],
  form: ['form-form', 'Form'],
  img: ['element-image', 'Picture'],
  label: ['form-label', 'Label'],
};

/** What stand-ins have of a document. Another member is asked of the phone, as in all other code. */
const ON_DOCUMENT = /^document(?:$|\.(?:activeElement|body|querySelector|querySelectorAll|getElementById|addEventListener|removeEventListener|contains|defaultView|createTreeWalker)(?:$|\.))/;
const ON_WINDOW = /^(?:window|addEventListener|removeEventListener|getComputedStyle)$/;
const KIND = /^(?:HTML|SVG)(?!Element$)\w*Element$/;

/** Gives the primitives of a file the page of the stand-ins, and the maps of `createParts` the components of a phone. */
export function convertPrimitives(ctx: NativeContext): void {
  if (!ctx.code.includes('@ui-sdk/') && !behavioursOf(ctx.conversion).size) return;
  const view = viewOf(ctx);
  let hearsKeys: t.Node | null = null;
  let picks: t.StringLiteral | null = null;
  view.program.traverse({
    CallExpression(path) {
      const { callee, arguments: given } = path.node;
      if (!t.isIdentifier(callee)) return;
      handNodes(view, path);
      const origin = view.originOf(callee.name, path.scope);
      if (origin?.from !== REACT || origin.name !== 'createParts' || !t.isObjectExpression(given[1])) return;
      const names: t.ObjectProperty[] = [];
      for (const p of given[1].properties) {
        const control = t.isObjectProperty(p) && t.isStringLiteral(p.value) ? CONTROLS[p.value.value] : undefined;
        if (!control || !t.isObjectProperty(p) || !isDrawnBare(ctx, p, given[1])) continue;
        names.push(t.objectProperty(t.cloneNode(p.key), p.value));
        p.value = t.identifier(ctx.helper(control[0], control[1]));
      }
      if (names.length) given[2] = t.objectExpression(names);
    },
    BinaryExpression(path) {
      const { operator, left, right } = path.node;
      if (operator !== 'instanceof' || !t.isIdentifier(right) || !KIND.test(right.name) || path.scope.hasBinding(right.name, true) || !t.isExpression(left) || !isBehaviour(ctx, path)) return;
      path.replaceWith(t.callExpression(t.identifier(ctx.helper('sdk-page', 'isKind')), [left, t.stringLiteral(right.name)]));
    },
    'ObjectProperty|ObjectMethod'(path: NodePath) {
      if (!t.isObjectProperty(path.node) && !t.isObjectMethod(path.node)) return;
      const { node } = path;
      if (!picks && t.isObjectProperty(node) && t.isIdentifier(node.key, { name: 'type' }) && t.isStringLiteral(node.value) && PICKERS.test(node.value.value) && isInAttributes(path) && isBehaviour(ctx, path)) picks = node.value;
      if (!hearsKeys && t.isIdentifier(path.node.key, { name: 'keydown' }) && isBehaviour(ctx, path)) hearsKeys = path.node;
    },
    'Identifier|MemberExpression|OptionalMemberExpression'(path: NodePath) {
      if ((path.isIdentifier() && !isValueUse(path)) || t.isTSQualifiedName(path.parent) || t.isTSTypeQuery(path.parent)) return;
      const name = browserName(path, path.node);
      if (name === null || !(ON_DOCUMENT.test(name) || ON_WINDOW.test(name)) || !isBehaviour(ctx, path)) return;
      // `typeof document` asks whether there is a page, which there is here
      if (path.parentPath?.isUnaryExpression({ operator: 'typeof' })) return;
      if (ON_DOCUMENT.test(name)) replaceRoot(path, t.identifier(ctx.helper('sdk-page', 'pageDocument')));
      else if (name === 'window') {
        // what is read of the window is looked at as a whole: `window.matchMedia` is asked of the phone
        if ((path.parentPath?.isMemberExpression() || path.parentPath?.isOptionalMemberExpression()) && path.key === 'object') return;
        path.replaceWith(t.identifier(ctx.helper('sdk-page', 'pageWindow')));
      } else if (name === 'getComputedStyle') path.replaceWith(t.identifier(ctx.helper('sdk-page', 'computedStyle')));
      else path.replaceWith(t.memberExpression(t.identifier(ctx.helper('sdk-page', 'pageWindow')), t.identifier(name)));
      path.skip();
    },
  });
  if (picks) ctx.report('native-part-type', 'warning', `A part that is an <input type="${(picks as t.StringLiteral).value}"> is a text field on a phone, as the type comes from its primitive: nothing opens to pick from. Give the part a render={<input type="${(picks as t.StringLiteral).value}" />}, which becomes the phone's own picker.`, picks);
  if (hearsKeys) ctx.report('native-keys', 'info', 'Keys are heard in the text fields of these parts, and the back button of Android is their Escape: a phone has no keyboard for the others, whose presses stay.', hearsKeys);
}

/** `pressTrigger(context.element('box'))` in a primitive, where `pressTrigger` is a function that components call too: it is given the element of the phone that the stand-in is for. */
function handNodes(view: FileView, path: NodePath<t.CallExpression>): void {
  const { callee, arguments: given } = path.node;
  if (!t.isIdentifier(callee) || !isBehaviour(view.ctx, path)) return;
  const fn = functionOf(view, callee.name, path)?.path.node;
  if (!t.isFunction(fn) || behavioursOf(view.ctx.conversion).has(fn)) return;
  for (const [i, value] of given.entries()) {
    const param = fn.params[i];
    if (param && t.isExpression(value) && namesElement(param)) given[i] = t.callExpression(t.identifier(view.ctx.helper('sdk-page', 'nodeOf')), [value]);
  }
}

/** The types of `<input>` that open something to pick from. */
const PICKERS = /^(?:date|time|month|week|datetime-local|color|file)$/;

/** Whether code stands in what `attrs` of a slot gives. */
const isInAttributes = (path: NodePath): boolean => !!path.findParent(({ node }) => (t.isObjectProperty(node) || t.isObjectMethod(node)) && t.isIdentifier(node.key, { name: 'attrs' }));

/** Puts something in the place of the `document` a chain of members starts at. */
function replaceRoot(path: NodePath, value: t.Expression): void {
  let at = path;
  while (at.isMemberExpression() || at.isOptionalMemberExpression()) {
    const object = at.get('object') as NodePath;
    // `window.document` is the document as a whole
    if (browserName(at, at.node) === 'document') break;
    at = object;
  }
  at.replaceWith(value);
}

/** Whether a part of a map is used somewhere without an element of the author's in its place. */
function isDrawnBare(ctx: NativeContext, { key }: t.ObjectProperty, tags: t.ObjectExpression): boolean {
  const slot = t.isIdentifier(key) ? key.name : t.isStringLiteral(key) ? key.value : '';
  for (const other of ctx.conversion.files.values()) {
    for (const element of viewOf(other).elements) {
      const part = sdkPartOf(viewOf(other), element);
      if (part?.tags === tags && part.slot === pascal(slot) && !element.node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'render' }))) return true;
    }
  }
  return false;
}
