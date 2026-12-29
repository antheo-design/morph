import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeName, bare, passesOn, type FileView, type SourceElement } from '../../elements/file.js';
import { returnsOf, shownIn } from '../../elements/shows.js';
import { goesToPage, holdsOnly, partOf } from '../../libraries/drawn.js';

/**
 * What a portal puts on the page itself: `createPortal(…)`, the Portal of a library, and a component of the project that
 * draws nothing outside of one. Nothing that is written around it is around it on the page: neither its text style nor
 * its classes reach in.
 */

/** Where a component puts what it draws and what it is given. */
interface Portals {
  /** all it draws is on the page */
  whole: boolean;
  /** the props it shows nowhere but there: `children`, `title` */
  slots: ReadonlySet<string>;
}

const STAYS: Portals = { whole: false, slots: new Set() };
const known = new WeakMap<t.Function, Portals>();

const isPortalCall = (view: FileView, node: t.Node | null | undefined, scope: Scope): node is t.CallExpression => {
  if (!t.isCallExpression(node)) return false;
  const name = t.isIdentifier(node.callee) ? node.callee.name : t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.object) && t.isIdentifier(node.callee.property, { name: 'createPortal' }) ? node.callee.object.name : null;
  const origin = name === null ? null : view.originOf(name, scope);
  return origin?.from === 'react-dom' && (t.isMemberExpression(node.callee) || origin.name === 'createPortal');
};

function componentOf(view: FileView, element: SourceElement): Portals {
  const fn = element.tag === null ? shownIn(view).functionOf(element.name, element.scope) : null;
  return fn ? portalsOf(fn.view, fn.node) : STAYS;
}

/** Whether all an element draws is on the page: a Portal, or a component that is one. */
const isPortal = (view: FileView, element: SourceElement): boolean => {
  const part = element.tag === null ? partOf(view, element) : null;
  return part ? goesToPage(part, element.node) : componentOf(view, element).whole;
};

/** Whether an element is on the page itself, with nothing it is written in around it. */
export function isOnPage(view: FileView, element: SourceElement): boolean {
  if (isPortal(view, element)) return true;
  for (let at: NodePath = element.path; at.parentPath && !at.parentPath.isJSXElement() && !at.parentPath.isFunction(); at = at.parentPath) {
    if (at.listKey === 'arguments' && at.key === 0 && isPortalCall(view, at.parentPath.node, at.scope)) return true;
  }
  return false;
}

/** Whether a component shows what it is given by a prop on the page itself, though not all that it draws is there. */
export const handsToPage = (view: FileView, element: SourceElement, prop: string): boolean => componentOf(view, element).slots.has(prop);

function portalsOf(view: FileView, fn: t.Function): Portals {
  const found = known.get(fn);
  if (found) return found;
  // a component inside itself says nothing new
  known.set(fn, STAYS);
  const scope = scopeOf(view, fn);
  if (!scope) return STAYS;
  const values = returnsOf(fn).filter((value) => !isNothing(value));
  const portals = { whole: values.length > 0 && values.every((value) => isWhole(view, value, scope)), slots: slotsOf(view, fn, scope) };
  known.set(fn, portals);
  return portals;
}

const isNothing = (node: t.Node): boolean => t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isIdentifier(node, { name: 'undefined' }) || t.isJSXEmptyExpression(node) || (t.isJSXText(node) && !node.value.trim());

function isWhole(view: FileView, node: t.Node, scope: Scope): boolean {
  const all = (nodes: readonly t.Node[]): boolean => {
    const shown = nodes.filter((one) => !isNothing(one));
    return shown.length > 0 && shown.every((one) => isWhole(view, one, scope));
  };
  if (t.isJSXExpressionContainer(node)) return isWhole(view, node.expression, scope);
  if (t.isJSXFragment(node)) return all(node.children);
  if (t.isJSXElement(node)) {
    const element = view.element(node);
    if (!element) return false;
    const part = element.tag === null ? partOf(view, element) : null;
    return isPortal(view, element) || ((part ? holdsOnly(part) : passesOn(node)) && all(node.children));
  }
  if (t.isExpression(node) && bare(node) !== node) return isWhole(view, bare(node), scope);
  if (t.isConditionalExpression(node)) return all([node.consequent, node.alternate]);
  if (t.isLogicalExpression(node, { operator: '&&' })) return isWhole(view, node.right, scope);
  return isPortalCall(view, node, scope);
}

/** The props a component shows in a portal and nowhere else. */
function slotsOf(view: FileView, fn: t.Function, scope: Scope): ReadonlySet<string> {
  const places = new Map<string, NodePath[]>();
  const add = (name: string, path: NodePath): void => void places.set(name, [...(places.get(name) ?? []), path]);
  const [props] = fn.params;
  const whole = t.isIdentifier(props) ? props.name : null;
  if (t.isObjectPattern(props)) {
    for (const property of props.properties) {
      if (!t.isObjectProperty(property) || !t.isIdentifier(property.key)) continue;
      const local = t.isAssignmentPattern(property.value) ? property.value.left : property.value;
      if (t.isIdentifier(local)) for (const path of scope.getBinding(local.name)?.referencePaths ?? []) add(property.key.name, path);
    }
  } else if (whole !== null) {
    for (const { parentPath } of scope.getBinding(whole)?.referencePaths ?? []) if (parentPath?.isMemberExpression() && t.isIdentifier(parentPath.node.property) && !parentPath.node.computed) add(parentPath.node.property.name, parentPath);
  }
  const isShown = (path: NodePath): boolean => !!path.findParent((up) => up.isJSXExpressionContainer() || up.isFunction())?.isJSXExpressionContainer();
  return new Set([...places].flatMap(([name, paths]) => {
    const shown = paths.filter(isShown);
    return shown.length && shown.every((path) => isInPortal(view, path, fn)) ? [name] : [];
  }));
}

/** Whether a place in a component is inside a portal of it. */
function isInPortal(view: FileView, path: NodePath, fn: t.Function): boolean {
  for (let at = path; at.parentPath && at.parentPath.node !== fn; at = at.parentPath) {
    const up = at.parentPath;
    if (at.listKey === 'arguments' && at.key === 0 && isPortalCall(view, up.node, up.scope)) return true;
    const through = up.isJSXAttribute() ? attributeName(up.node) : 'children';
    const around = up.isJSXAttribute() ? up.parentPath.parent : up.node;
    const element = t.isJSXElement(around) ? view.element(around) : null;
    if (element && (isPortal(view, element) || handsToPage(view, element, through))) return true;
  }
  return false;
}

function scopeOf(view: FileView, fn: t.Function): Scope | null {
  let scope: Scope | null = null;
  view.program.traverse({
    Function(path) {
      if (path.node !== fn) return;
      scope = path.scope;
      path.stop();
    },
  });
  return scope;
}
