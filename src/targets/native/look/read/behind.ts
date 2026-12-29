import * as t from '@babel/types';
import { bare, viewOf, type FileView, type SourceElement } from '../../elements/file.js';
import { componentFunction } from '../../elements/shows.js';
import type { NativeConversion } from '../../plan.js';
import { itemsOf, leavesOf, type Leaf } from './leaves.js';
import { keyOf, placeOf, type Place } from './place.js';
import { PASSES } from './tree.js';

/** The components of the project an element may be. */
export interface Behind {
  known: readonly t.Function[];
  /** it may be another too, one that was handed over where nobody can follow it */
  open: boolean;
}

const NOBODY: Behind = { known: [], open: false };

const found = new WeakMap<t.Node, Behind>();

/**
 * What stands behind an element whose name holds a component: `<Icons.mail />`, `<item.icon />`, `<Kind />` of
 * `const Kind = kinds[kind]`, `<Card.Title />`, one that is loaded later, or one that a function of the project puts
 * around another.
 */
export function behind(view: FileView, { name, node, scope, tag }: SourceElement): Behind {
  if (tag !== null || PASSES.test(name)) return NOBODY;
  let known = found.get(node);
  if (!known) found.set(node, (known = search(view, name, placeOf(view, scope))));
  return known;
}

function search(view: FileView, name: string, place: Place): Behind {
  const [first = '', ...members] = name.split('.');
  if (view.originOf(first, place.scope)) return NOBODY;
  const [member, more] = members;
  const own = member !== undefined && more === undefined ? hungOn(first, member, place) : null;
  const code = members.reduce<t.Expression>((object, one) => t.memberExpression(object, t.identifier(one)), t.identifier(first));
  const leaves = own ? leavesOf(own.node, own.place) : (itemsOf(code, place) ?? leavesOf(code, place));
  const functions = new Set<t.Function>();
  let open = false;
  for (const leaf of leaves) {
    const one = functionOf(leaf);
    if (one === 'unseen') open = true;
    else if (one) functions.add(one);
  }
  return { known: [...functions], open };
}

/** The component a value is; null for one of a package, a tag or nothing. */
function functionOf({ node, place }: Leaf, depth = 0): t.Function | 'unseen' | null {
  const direct = componentFunction(node);
  if (direct) return direct;
  if (t.isStringLiteral(node) || t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isTemplateLiteral(node)) return null;
  if (t.isIdentifier(node)) {
    if (node.name === 'undefined' || place.view.originOf(node.name, place.scope)) return null;
    const own = place.view.valueOf(node.name, place.scope);
    const other = own ? null : place.view.imported(node.name, place.scope);
    const value = own ?? other?.view.topLevel(other.exported) ?? null;
    const fn = componentFunction(value);
    if (fn || !t.isExpression(value) || depth > 4) return fn ?? 'unseen';
    return functionOf({ node: value, place: other ? placeOf(other.view, other.view.program.scope) : place }, depth + 1);
  }
  if (t.isMemberExpression(node) && t.isIdentifier(node.object) && place.view.originOf(node.object.name, place.scope)) return null;
  if (t.isCallExpression(node)) {
    const [made] = node.arguments;
    // `memo(Row)`, `lazy(() => import('./chart'))`
    if (t.isIdentifier(made)) return functionOf({ node: made, place }, depth + 1);
    const loaded = t.isFunction(made) ? loadedBy(made) : null;
    const from = loaded && place.view.exportOf(loaded.from, loaded.name);
    if (from) return componentFunction(from.view.topLevel(from.exported)) ?? 'unseen';
  }
  return 'unseen';
}

/** `() => import('./chart')` and `() => import('./charts').then((m) => ({ default: m.Pie }))`. */
export function loadedBy(fn: t.Function): { from: string; name: string } | null {
  let from: string | null = null;
  let name = 'default';
  t.traverseFast(fn, (node) => {
    if (t.isCallExpression(node) && t.isImport(node.callee) && t.isStringLiteral(node.arguments[0])) from = node.arguments[0].value;
    else if (t.isImportExpression(node) && t.isStringLiteral(node.source)) from = node.source.value;
    else if (t.isObjectProperty(node) && t.isIdentifier(node.key, { name: 'default' }) && t.isMemberExpression(node.value) && t.isIdentifier(node.value.property)) ({ name } = node.value.property);
  });
  return from === null ? null : { from, name };
}

/** `Card.Title = Title`, the table in `const Card = Object.assign(Root, { Title })`, and `Icons.Mail` of `import * as Icons from './icons'`. */
function hungOn(name: string, member: string, place: Place): Leaf | null {
  const here = place.scope.getBinding(name);
  if (here?.path.isImportNamespaceSpecifier() && t.isImportDeclaration(here.path.parent)) {
    const from = place.view.exportOf(here.path.parent.source.value, member);
    const node = from?.view.topLevel(from.exported);
    return from && node ? { node: t.isExpression(node) ? node : t.identifier(from.exported), place: placeOf(from.view, from.view.program.scope) } : null;
  }
  const other = here?.kind === 'module' ? place.view.imported(name, place.scope) : null;
  const view = other?.view ?? place.view;
  const binding = other ? view.program.scope.getBinding(other.exported) : here;
  if (!binding) return null;
  const at = placeOf(view, binding.scope);
  const { node } = binding.path;
  const init = t.isVariableDeclarator(node) && node.init ? bare(node.init) : null;
  if (t.isCallExpression(init) && t.isMemberExpression(init.callee) && t.isIdentifier(init.callee.object, { name: 'Object' }) && t.isIdentifier(init.callee.property, { name: 'assign' }))
    for (const table of init.arguments) if (t.isObjectExpression(table)) for (const p of table.properties) if (t.isObjectProperty(p) && keyOf(p) === member && t.isExpression(p.value)) return { node: p.value, place: at };
  for (const { parentPath } of binding.referencePaths) {
    const whole = parentPath?.isMemberExpression() && !parentPath.node.computed && t.isIdentifier(parentPath.node.property, { name: member }) ? parentPath.parentPath : null;
    if (whole?.isAssignmentExpression({ operator: '=' }) && whole.node.left === parentPath?.node) return { node: whole.node.right, place: at };
  }
  return null;
}

/**
 * The components of a conversion that are handed on as values, where only running tells what is drawn as them: in an
 * attribute (`as={Card}`), a list or a table, or to a function.
 */
export function handedOver(conversion: NativeConversion): ReadonlySet<t.Function> {
  const out = new Set<t.Function>();
  for (const ctx of conversion.files.values()) {
    const view = viewOf(ctx);
    const place = placeOf(view, view.program.scope);
    view.program.traverse({
      Identifier(path) {
        const { node, parent, parentPath } = path;
        if (!/^[A-Z]/.test(node.name) || !path.isReferencedIdentifier()) return;
        if (t.isExportSpecifier(parent) || t.isExportDefaultDeclaration(parent) || t.isMemberExpression(parent) || t.isTSEntityName(parent) || t.isTSTypeQuery(parent)) return;
        if (t.isCallExpression(parent) && parent.callee === node) return;
        // `Object.assign(Card, { Title })` is asked for by name
        const table = parentPath?.isObjectProperty() ? parentPath.parentPath.parentPath : parentPath;
        if (table?.isCallExpression() && t.isMemberExpression(table.node.callee) && t.isIdentifier(table.node.callee.object, { name: 'Object' })) return;
        if (t.isAssignmentExpression(parent) && parent.right === node && t.isMemberExpression(parent.left)) return;
        const one = functionOf({ node, place: { ...place, scope: path.scope } });
        if (one && one !== 'unseen') out.add(one);
      },
      CallExpression(path) {
        if (!t.isImport(path.node.callee)) return;
        const loaded = path.findParent((p) => p.isFunction())?.node;
        const from = t.isFunction(loaded) ? loadedBy(loaded) : null;
        const file = from && view.exportOf(from.from, from.name);
        const one = file && componentFunction(file.view.topLevel(file.exported));
        if (one) out.add(one);
      },
    });
  }
  return out;
}
