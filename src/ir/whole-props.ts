import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { isBlankText } from './walk.js';

/**
 * A component that takes its props whole and passes them on:
 *
 *   function Field(props: ComponentProps<'input'>) {
 *     return <input {...props} className={cx('field', props.className)} />;
 *   }
 *
 * React's props object holds whatever the caller gives. A component of Vue, Svelte or Angular declares what it takes,
 * and the rest reaches it another way, which is what a rest parameter stands for. So the parameter is written as the
 * same thing taken apart, `{ className, ...props }`: each prop the component names, and everything else. A prop taken
 * out of the spread is written after it (`value={value}`), unless an attribute there sets it already.
 *
 * The listeners its type declares are taken out too, from a rest parameter as well (`{ size, ...rest }`), for a
 * framework that listens to those of a spread in its own way: written by name they are what React's are (`onChange` on
 * a text field is `input`). And so is what code reads from a rest parameter (`rest.type === 'email'`): what a framework
 * hands on besides the props a component names has its own spelling and its own values there (`disabled` alone is '').
 *
 * And, where a parent listens on the component's element from outside (Angular), so is a handler the component has its own
 * of beside the spread: React keeps one of the two, and there both would be heard.
 */

/** Why a component's props cannot be taken apart: where, and what it does with them there. */
export interface KeptWhole {
  node: t.Node;
  reason: string;
}

/** Where a prop taken out of a rest was read, by its name in the parameter. */
export const READ_AT = new WeakMap<t.Node, t.SourceLocation>();

interface Spread {
  element: NodePath<t.JSXElement>;
  attribute: t.JSXSpreadAttribute;
}

interface Uses {
  spreads: Spread[];
  reads: Map<string, NodePath<t.MemberExpression>[]>;
  /** The first use that is neither. */
  other: t.Node | null;
}

const attributeName = (a: t.JSXAttribute | t.JSXSpreadAttribute): string | null => (t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) ? a.name.name : null);
const isDomTag = (name: t.JSXOpeningElement['name']): boolean => t.isJSXIdentifier(name) && /^[a-z]/.test(name.name);
const onElement = (s: Spread): boolean => isDomTag(s.element.node.openingElement.name);

/**
 * Takes the props parameter apart where it is spread on an element. `listeners` are those to take out besides what the
 * component reads; `known` says that its type names every prop: a component is given those by name, and needs nothing
 * here. Returns why it could not, or null.
 */
export function takePropsApart(fnPath: NodePath<t.Function>, listeners: readonly string[], known: boolean, heardOutside = false, leftOut: ReadonlySet<string> = new Set()): KeptWhole | null {
  const kept = apart(fnPath, listeners, known);
  const param = fnPath.node.params[0];
  if (heardOutside && t.isObjectPattern(param)) nameReplaced(fnPath, param, leftOut);
  return kept;
}

function apart(fnPath: NodePath<t.Function>, listeners: readonly string[], known: boolean): KeptWhole | null {
  const param = fnPath.node.params[0];
  if (t.isObjectPattern(param)) {
    nameReads(fnPath, param);
    nameListeners(fnPath, param, listeners);
    return null;
  }
  if (!t.isIdentifier(param)) return null;
  const uses = usesOf(fnPath, param.name);
  if (!uses?.spreads.length || (known && !uses.spreads.some(onElement))) return null;
  const { spreads, reads, other } = uses;
  if (other) return known ? null : { node: other, reason: 'also uses that object as a whole' };
  for (const key of reads.keys()) {
    const clash = spreads.find((s) => setBefore(s, key));
    if (clash) return known ? null : { node: clash.attribute, reason: `also reads ${param.name}.${key}, which an attribute or a spread before it sets too` };
  }
  const heard = spreads.some(onElement) ? listeners.filter((k) => !reads.has(k) && !spreads.some((s) => setBefore(s, k))) : [];
  const locals = localNames(fnPath, [...reads.keys(), ...heard]);
  for (const [key, paths] of reads) {
    for (const path of paths) path.replaceWith(t.inherits(t.identifier(locals.get(key)!), path.node));
  }
  writeAfter(spreads, locals);
  const rest = t.inherits(t.identifier(param.name), param);
  const pattern = t.inherits(t.objectPattern([...properties(locals), t.restElement(rest)]), param);
  pattern.typeAnnotation = param.typeAnnotation;
  rest.typeAnnotation = null;
  fnPath.node.params[0] = pattern;
  fnPath.scope.crawl();
  return null;
}

/** What code reads from the rest parameter by name (`rest.disabled`, `rest['aria-label']`), taken out of it. */
function nameReads(fnPath: NodePath<t.Function>, pattern: t.ObjectPattern): void {
  const rest = pattern.properties.at(-1);
  if (!t.isRestElement(rest) || !t.isIdentifier(rest.argument)) return;
  const uses = usesOf(fnPath, rest.argument.name);
  if (!uses || uses.other) return;
  const keys = [...uses.reads.keys()].filter((k) => !uses.spreads.some((s) => setBefore(s, k)));
  if (!keys.length) return;
  const locals = localNames(fnPath, keys);
  const at = new Map(keys.map((key) => [key, uses.reads.get(key)![0]!.node.loc]));
  for (const key of keys) for (const path of uses.reads.get(key)!) path.replaceWith(t.inherits(t.identifier(locals.get(key)!), path.node));
  writeAfter(uses.spreads, locals);
  const taken = properties(locals);
  // the type of such a prop is that of what was read
  for (const [i, key] of keys.entries()) {
    const loc = at.get(key);
    if (loc) READ_AT.set(taken[i]!.value, loc);
  }
  pattern.properties.splice(-1, 0, ...taken);
  fnPath.scope.crawl();
}

/**
 * `<button {...rest} onClick={own}>` and `<button onClick={own} {...rest}>`: `onClick` of the parent is taken by name. The
 * first has no use for it, and the second has its own only where the parent gives none (`onClick={onClick ?? own}`).
 */
function nameReplaced(fnPath: NodePath<t.Function>, pattern: t.ObjectPattern, leftOut: ReadonlySet<string>): void {
  const rest = pattern.properties.at(-1);
  if (!t.isRestElement(rest) || !t.isIdentifier(rest.argument)) return;
  const uses = usesOf(fnPath, rest.argument.name);
  if (!uses || uses.other) return;
  const isListener = (a: t.JSXAttribute | t.JSXSpreadAttribute): a is t.JSXAttribute => /^on[A-Z]/.test(attributeName(a) ?? '');
  const own = new Set(uses.spreads.filter(onElement).flatMap((s) => s.element.node.openingElement.attributes.filter(isListener).map((a) => attributeName(a)!)));
  // (another spread before it may hold one too, and which of the two stands is not known here)
  const named = namesIn(pattern);
  const keys = [...own].filter((k) => !named.has(k) && !leftOut.has(k) && !uses.spreads.some((s) => !setAfter(s, k) && s.element.node.openingElement.attributes.slice(0, s.element.node.openingElement.attributes.indexOf(s.attribute)).some((a) => t.isJSXSpreadAttribute(a))));
  if (!keys.length) return;
  const locals = localNames(fnPath, keys);
  for (const spread of uses.spreads) {
    const { attributes } = spread.element.node.openingElement;
    for (const key of keys) {
      if (!setBefore(spread, key)) continue;
      const mine = attributes.find((a): a is t.JSXAttribute => attributeName(a) === key)!;
      if (!t.isJSXExpressionContainer(mine.value) || !t.isExpression(mine.value.expression)) continue;
      const given = t.inherits(t.identifier(locals.get(key)!), spread.attribute.argument);
      attributes.splice(attributes.indexOf(mine), 1);
      attributes.splice(attributes.indexOf(spread.attribute) + 1, 0, t.jsxAttribute(mine.name, t.jsxExpressionContainer(t.logicalExpression('??', given, mine.value.expression))));
    }
  }
  writeAfter(uses.spreads, locals);
  pattern.properties.splice(-1, 0, ...properties(locals));
  fnPath.scope.crawl();
}

/** The listeners a component's type declares and its rest parameter holds, taken out by name where the rest is spread. */
function nameListeners(fnPath: NodePath<t.Function>, pattern: t.ObjectPattern, listeners: readonly string[]): void {
  const rest = pattern.properties.at(-1);
  if (!t.isRestElement(rest) || !t.isIdentifier(rest.argument)) return;
  const named = namesIn(pattern);
  const held = listeners.filter((k) => !named.has(k));
  if (!held.length) return;
  const uses = usesOf(fnPath, rest.argument.name);
  if (!uses || uses.other || !uses.spreads.some(onElement)) return;
  const keys = held.filter((k) => !uses.reads.has(k) && !uses.spreads.some((s) => setBefore(s, k)));
  if (!keys.length) return;
  const locals = localNames(fnPath, keys);
  writeAfter(uses.spreads, locals);
  pattern.properties.splice(-1, 0, ...properties(locals));
  fnPath.scope.crawl();
}

/** The props a component's type rules out (`Omit<ComponentProps<'input'>, 'onChange'>`), through the types of its own file. */
export function leftOutOf(type: t.Node | null | undefined, program: t.Program): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const read = (x: t.Node): void => {
    if (t.isTSIntersectionType(x) || t.isTSUnionType(x)) return x.types.forEach(read);
    if (t.isTSParenthesizedType(x)) return read(x.typeAnnotation);
    if (!t.isTSTypeReference(x) && !t.isTSExpressionWithTypeArguments(x)) return;
    const name = t.isTSTypeReference(x) ? x.typeName : x.expression;
    if (!t.isIdentifier(name)) return;
    const [from, names] = x.typeParameters?.params ?? [];
    if (name.name === 'Omit' && from && names) {
      for (const part of t.isTSUnionType(names) ? names.types : [names]) if (t.isTSLiteralType(part) && t.isStringLiteral(part.literal)) out.add(part.literal.value);
      return read(from);
    }
    if (seen.has(name.name)) return;
    seen.add(name.name);
    for (const s of program.body) {
      const own = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isTSInterfaceDeclaration(own) && own.id.name === name.name) (own.extends ?? []).forEach(read);
      else if (t.isTSTypeAliasDeclaration(own) && own.id.name === name.name) read(own.typeAnnotation);
    }
  };
  if (type) read(type);
  return out;
}

const namesIn = (pattern: t.ObjectPattern): Set<string> => new Set(pattern.properties.map((p) => (t.isObjectProperty(p) ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '') : '')));

/** Where a name of the parameter is used, or null when it is written to. */
function usesOf(fnPath: NodePath<t.Function>, name: string): Uses | null {
  const binding = fnPath.scope.getOwnBinding(name);
  if (!binding || binding.constantViolations.length) return null;
  const uses: Uses = { spreads: [], reads: new Map(), other: null };
  for (const use of binding.referencePaths) {
    const parent = use.parentPath;
    const element = parent?.parentPath?.parentPath;
    if (parent?.isJSXSpreadAttribute() && element?.isJSXElement()) uses.spreads.push({ element, attribute: parent.node });
    else if (parent?.isMemberExpression() && parent.node.object === use.node && !isWritten(parent) && keyOf(parent.node) !== null) {
      const key = keyOf(parent.node)!;
      uses.reads.set(key, [...(uses.reads.get(key) ?? []), parent]);
    } else uses.other ??= use.node;
  }
  return uses;
}

const keyOf = ({ computed, property }: t.MemberExpression): string | null => (computed ? (t.isStringLiteral(property) ? property.value : null) : t.isIdentifier(property) ? property.name : null);

const isWritten = (read: NodePath<t.MemberExpression>): boolean => read.parentPath.isAssignmentExpression({ left: read.node }) || read.parentPath.isUpdateExpression() || read.parentPath.isUnaryExpression({ operator: 'delete' });

/** Whether an attribute written after the spread, or children between the tags, set a prop there in any case. */
function setAfter({ element, attribute }: Spread, key: string): boolean {
  const { attributes } = element.node.openingElement;
  if (attributes.map(attributeName).includes(key, attributes.indexOf(attribute) + 1)) return true;
  return key === 'children' && element.node.children.some((c) => !(t.isJSXText(c) && isBlankText(c.value)));
}

/** React leaves what stands before a spread where the caller gives nothing; the prop written by name would clear it. */
function setBefore(spread: Spread, key: string): boolean {
  if (setAfter(spread, key)) return false;
  const { attributes } = spread.element.node.openingElement;
  return attributes.slice(0, attributes.indexOf(spread.attribute)).some((a) => t.isJSXSpreadAttribute(a) || attributeName(a) === key);
}

/** A prop keeps its name, unless something in the component or around it has that name. */
function localNames(fnPath: NodePath<t.Function>, keys: readonly string[]): Map<string, string> {
  const taken = new Set<string>();
  fnPath.traverse({
    Identifier(p) {
      if (p.key === 'property' && p.parentPath.isMemberExpression({ computed: false })) return;
      if (p.key === 'key' && p.parentPath.isObjectProperty({ computed: false, shorthand: false })) return;
      taken.add(p.node.name);
    },
  });
  const locals = new Map<string, string>();
  for (const key of keys) {
    // (`aria-label` is `ariaLabel`)
    const named = key.replace(/[^\w$]+(\w?)/g, (_, c: string) => c.toUpperCase());
    let local = named;
    for (let i = 1; taken.has(local) || fnPath.scope.hasBinding(local) || !t.isValidIdentifier(local); i++) local = `${/^\d/.test(named) ? '_' : ''}${named}Prop${i > 1 ? i : ''}`;
    taken.add(local);
    locals.set(key, local);
  }
  return locals;
}

const properties = (locals: ReadonlyMap<string, string>): t.ObjectProperty[] => [...locals].map(([key, local]) => t.objectProperty(t.isValidIdentifier(key, false) ? t.identifier(key) : t.stringLiteral(key), t.identifier(local), false, key === local));

/** Writes the props taken out of a spread after it, as they would have been in it. */
function writeAfter(spreads: readonly Spread[], locals: ReadonlyMap<string, string>): void {
  for (const spread of spreads) {
    const { element, attribute } = spread;
    const { openingElement } = element.node;
    const own = (local: string): t.JSXExpressionContainer => t.jsxExpressionContainer(t.inherits(t.identifier(local), attribute.argument));
    const missing = [...locals].filter(([key]) => !setAfter(spread, key));
    const attributes = missing.filter(([key]) => key !== 'children').map(([key, local]) => t.jsxAttribute(t.jsxIdentifier(key), own(local)));
    openingElement.attributes.splice(openingElement.attributes.indexOf(attribute) + 1, 0, ...attributes);
    const children = missing.find(([key]) => key === 'children');
    if (!children) continue;
    openingElement.selfClosing = false;
    element.node.closingElement ??= t.jsxClosingElement(t.cloneNode(openingElement.name));
    element.node.children = [own(children[1])];
  }
}
