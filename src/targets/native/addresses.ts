import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeOf, valueOfAttribute, viewOf, type FileView } from './elements/file.js';
import { itemsOf, leavesOf } from './look/read/leaves.js';
import { keyOf, placeOf, type Place } from './look/read/place.js';

/** An address that starts with one `/` is of the website itself: its public folder or its server. A phone has neither. */
export interface SiteAddress {
  /** as far as it is written out: `/api/orders/…` */
  text: string;
  /** it is the only thing the expression can be, as its own component or function says */
  always: boolean;
}

/**
 * The address of the website an expression can be; null for none. It is followed through names, tables, conditions, the
 * items of a list and what a function or a component of the project is given where it is used.
 */
export function siteAddress(value: t.Expression, view: FileView, scope: Scope): SiteAddress | null {
  const place = placeOf(view, scope);
  const isSite = (one: string | null): one is string => one !== null && /^\/(?!\/)/.test(one);
  const text = startsOf(value, place, new Set()).find(isSite);
  // what others hand to a parameter is one of the things it can be
  const own = (itemsOf(value, place) ?? leavesOf(value, place)).filter(({ node }) => t.isIdentifier(node) && node.name !== 'undefined');
  return text === undefined ? null : { text, always: !own.length && startsOf(value, place, new Set()).every(isSite) };
}

/** How every address begins that an expression can be; null for one that is not written out. */
function startsOf(value: t.Expression, place: Place, through: ReadonlySet<t.Node>): (string | null)[] {
  return [...(itemsOf(value, place) ?? leavesOf(value, place))].flatMap(({ node, place: at }) => {
    if (t.isStringLiteral(node)) return [node.value];
    if (t.isTemplateLiteral(node)) return startOf(node.quasis.flatMap((q, i) => [q.value.cooked ?? '', node.expressions[i] ?? '']), at, through);
    if (t.isBinaryExpression(node, { operator: '+' }) && t.isExpression(node.left)) return startOf([node.left, node.right], at, through);
    return (t.isIdentifier(node) ? givenTo(node, at, through) : null) ?? [null];
  });
}

/** How a text of several parts begins. The address of a server that is not known there (`process.env.API ?? ''`) stays unknown. */
function startOf([first, ...rest]: readonly (string | t.Node)[], place: Place, through: ReadonlySet<t.Node>): (string | null)[] {
  if (first === undefined) return [''];
  const starts = typeof first === 'string' ? [first] : t.isExpression(first) ? startsOf(first, place, through) : [null];
  const more = rest.some((part) => part !== '') ? '…' : '';
  return starts.flatMap((start) => (start === null || (start === '' && starts.length > 1) ? [null] : start === '' ? startOf(rest, place, through) : [`${start.replace(/…$/, '')}${more || (start.endsWith('…') ? '…' : '')}`]));
}

/** The addresses the parameter of a function is given wherever the function is used; null for a name that is none. */
function givenTo({ name }: t.Identifier, { view, scope }: Place, through: ReadonlySet<t.Node>): (string | null)[] | null {
  const binding = scope.getBinding(name);
  const fn = binding?.kind === 'param' ? binding.scope.path : null;
  if (!binding || !fn?.isFunction() || through.has(binding.identifier)) return null;
  const holds = (pattern: t.Node): boolean => (t.isAssignmentPattern(pattern) ? pattern.left : pattern) === binding.identifier;
  const at = fn.node.params.findIndex((param) => holds(param) || (t.isObjectPattern(param) && param.properties.some((p) => t.isObjectProperty(p) && holds(p.value))));
  const param = fn.node.params[at];
  if (!param) return null;
  const taken = t.isObjectPattern(param) ? param.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && holds(p.value)) : null;
  const key = taken ? keyOf(taken) : null;
  if (taken && key === null) return null;
  const more = new Set([...through, binding.identifier]);
  const found = usesOf(view, fn).flatMap(({ path, view: other }): (string | null)[] => {
    const given = argumentAt(path, at, key, other);
    return given ? startsOf(given.node, placeOf(given.view, given.scope), more) : [];
  });
  return found.length ? found : null;
}

interface Use {
  path: NodePath;
  view: FileView;
}

interface Handed {
  node: t.Expression;
  view: FileView;
  scope: Scope;
}

/** What a use of a function hands it: `load('/api')`, `<Feed url="/api"/>`, and `useSWR('/api', load)`, which calls it with its key. */
function argumentAt(path: NodePath, at: number, key: string | null, view: FileView): Handed | null {
  const { parentPath: parent } = path;
  if (!parent) return null;
  const written = (value: t.Node | null | undefined): Handed | null => {
    const node = key !== null && t.isObjectExpression(value) ? value.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && keyOf(p) === key)?.value : key === null ? value : null;
    return t.isExpression(node) ? { node, view, scope: parent.scope } : null;
  };
  if (parent.isJSXOpeningElement() && path.key === 'name' && t.isJSXElement(parent.parent)) {
    const attribute = key === null || at > 0 ? undefined : attributeOf(parent.parent, key);
    return attribute ? { node: valueOfAttribute(attribute), view, scope: parent.scope } : null;
  }
  if (!parent.isCallExpression()) return null;
  if (path.key === 'callee') return written(parent.node.arguments[at]);
  const [first] = parent.node.arguments;
  if (path.listKey !== 'arguments' || path.key === 0 || at > 0) return null;
  return written(t.isArrayExpression(first) ? first.elements[0] : first);
}

/** Every place of the conversion where a function is mentioned by its name, or by its place in an object: `api.get`. */
function usesOf(view: FileView, fn: NodePath<t.Function>): Use[] {
  let made: NodePath = fn;
  // `useCallback(load, [])`, `cache(load)`: the same function by another name
  while (made.parentPath?.isCallExpression() && made.key === 0 && made.listKey === 'arguments') made = made.parentPath;
  const { parentPath: holder } = made;
  let member: string | null = null;
  let named: NodePath | null = made.isFunctionDeclaration() ? made : holder?.isVariableDeclarator() ? holder : null;
  const table = made.isObjectMethod() ? holder : holder?.isObjectProperty() ? holder.parentPath : null;
  if (table?.isObjectExpression() && table.parentPath?.isVariableDeclarator()) {
    const entry = made.isObjectMethod() ? made.node : holder?.node;
    member = t.isObjectProperty(entry) || t.isObjectMethod(entry) ? keyOf(entry) : null;
    if (member === null) return [];
    named = table.parentPath;
  }
  const id = named && (t.isFunctionDeclaration(named.node) || t.isVariableDeclarator(named.node)) ? named.node.id : null;
  const isDefault = !id && !!holder?.isExportDefaultDeclaration();
  if (!t.isIdentifier(id) && !isDefault) return [];
  const own = t.isIdentifier(id) && named ? (named.isFunctionDeclaration() ? named.parentPath?.scope : named.scope)?.getBinding(id.name) : undefined;
  const mentions: Use[] = (own?.referencePaths ?? []).map((path) => ({ path, view }));
  if (isDefault || (own && own.scope === view.program.scope)) {
    const name = t.isIdentifier(id) ? id.name : 'default';
    for (const ctx of view.ctx.conversion.files.values()) {
      const other = viewOf(ctx);
      if (other === view) continue;
      for (const [local, binding] of Object.entries(other.program.scope.bindings)) {
        const from = binding.kind === 'module' ? other.imported(local, other.program.scope) : null;
        if (from?.view === view && from.exported === name) mentions.push(...binding.referencePaths.map((path) => ({ path, view: other })));
      }
    }
  }
  if (member === null) return mentions;
  return mentions.flatMap(({ path, view: at }) => {
    const { parentPath: taken } = path;
    return taken?.isMemberExpression() && path.key === 'object' && !taken.node.computed && t.isIdentifier(taken.node.property, { name: member }) ? [{ path: taken, view: at }] : [];
  });
}

/** What is said of a picture, a sound or another file of the website. */
export const noFile = (what: string, text: string): string => `The ${what} "${text}" is a file of the website: a phone has no such address. Give its full https address, or put the file into the app and use require().`;
