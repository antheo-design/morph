import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { resolveLocal } from '../../../analyzer/deps.js';
import { traverse } from '../../../analyzer/parse.js';
import type { NativeContext } from '../plan.js';
import { functionName, isHookName, ownerOf, type BrowserFile } from './file.js';
import { followsDrag } from './drags.js';
import { listenerOf, PRESSES } from './listeners.js';
import { browserName } from './names.js';

/**
 * A press outside an element: `document.addEventListener('mousedown', …)` with `ref.current.contains(event.target)`. The
 * element gets a layer under it that hears the presses around it, also when the listener is in a hook the component
 * gives its ref to.
 */
export interface Outside {
  /** the elements to put the layer before */
  layers: t.JSXElement[];
  /** hooks other files import that guard the ref given as this argument */
  hooks: Map<string, number>;
}

const found = new WeakMap<NativeContext, Outside>();
export const outsideOf = (ctx: NativeContext): Outside => found.get(ctx) ?? { layers: [], hooks: new Map() };

export function findOutside(ctx: NativeContext): void {
  if (!/contains|import/.test(ctx.code)) return;
  let presses: NodePath | null = null;
  const guarded = new Set<t.Node>();
  const local = new Map<string, number>();
  const imported = new Map<string, number>();
  const calls: { path: NodePath<t.CallExpression>; name: string }[] = [];
  const elements: { path: NodePath<t.JSXElement>; ref: t.Node }[] = [];
  const exportedAs = new Map<string, string>();
  const outside: Outside = { layers: [], hooks: new Map() };
  const hooksFound: { name: string; index: number }[] = [];

  traverse(ctx.ast, {
    ImportDeclaration(path) {
      const file = resolveLocal(ctx.file, path.node.source.value, ctx.project);
      const other = file ? ctx.conversion.files.get(file) : undefined;
      if (!other) return;
      for (const s of path.node.specifiers) {
        const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportSpecifier(s) && t.isIdentifier(s.imported) ? s.imported.name : null;
        const index = name === null ? undefined : outsideOf(other).hooks.get(name);
        if (index !== undefined) imported.set(s.local.name, index);
      }
    },
    CallExpression(path) {
      const listening = listenerOf(path);
      if (listening?.method === 'addEventListener' && PRESSES.test(listening.type ?? '') && !followsDrag(ctx, listening.type) && browserName(path, path.node.callee)?.startsWith('document')) presses ??= path;
      if (t.isIdentifier(path.node.callee)) calls.push({ path, name: path.node.callee.name });
    },
    JSXElement(path) {
      for (const a of path.node.openingElement.attributes) {
        if (!t.isJSXAttribute(a) || a.name.name !== 'ref' || !t.isJSXExpressionContainer(a.value) || !t.isIdentifier(a.value.expression)) continue;
        const binding = path.scope.getBinding(a.value.expression.name);
        if (binding) elements.push({ path, ref: binding.identifier });
      }
    },
    'MemberExpression|OptionalMemberExpression'(path: NodePath) {
      // `box.current.contains(…)`, `box.current?.contains(…)`
      const { node } = path;
      if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isIdentifier(node.property, { name: 'contains' })) return;
      const bare = (given: t.Node): t.Node => (t.isTSNonNullExpression(given) || t.isTSAsExpression(given) || t.isParenthesizedExpression(given) ? bare(given.expression) : given);
      let current = bare(node.object);
      // `const el = ref.current`
      if (t.isIdentifier(current)) {
        const held = path.scope.getBinding(current.name)?.path.node;
        if (t.isVariableDeclarator(held) && held.init) current = bare(held.init);
      }
      if ((!t.isMemberExpression(current) && !t.isOptionalMemberExpression(current)) || !t.isIdentifier(current.property, { name: 'current' }) || !t.isIdentifier(current.object)) return;
      const binding = path.scope.getBinding(current.object.name);
      if (!binding) return;
      guarded.add(binding.identifier);
      // a ref that a hook is given: the element is where the hook is called
      if (binding.kind !== 'param') return;
      const fn = binding.scope.path;
      if (!fn.isFunction()) return;
      const name = functionName(fn);
      const index = fn.node.params.findIndex((p) => p === binding.identifier || (t.isAssignmentPattern(p) && p.left === binding.identifier));
      if (name !== null && isHookName(name) && index !== -1) hooksFound.push({ name, index });
    },
    ExportNamedDeclaration(path) {
      const { declaration, specifiers } = path.node;
      if (t.isFunctionDeclaration(declaration) && declaration.id) exportedAs.set(declaration.id.name, declaration.id.name);
      if (t.isVariableDeclaration(declaration)) for (const d of declaration.declarations) if (t.isIdentifier(d.id)) exportedAs.set(d.id.name, d.id.name);
      for (const s of specifiers) if (t.isExportSpecifier(s) && t.isIdentifier(s.exported)) exportedAs.set(s.local.name, s.exported.name);
    },
    ExportDefaultDeclaration(path) {
      const { declaration } = path.node;
      if (t.isFunctionDeclaration(declaration) && declaration.id) exportedAs.set(declaration.id.name, 'default');
      else if (t.isIdentifier(declaration)) exportedAs.set(declaration.name, 'default');
    },
  });

  if (presses) for (const hook of hooksFound) {
    local.set(hook.name, hook.index);
    const exported = exportedAs.get(hook.name);
    if (exported) outside.hooks.set(exported, hook.index);
  }
  if (presses) for (const e of elements) if (guarded.has(e.ref)) outside.layers.push(e.path.node);
  for (const { path, name } of calls) {
    const index = local.get(name) ?? imported.get(name);
    const given = index === undefined ? undefined : path.node.arguments[index];
    if (!t.isIdentifier(given)) continue;
    const binding = path.scope.getBinding(given.name);
    for (const e of elements) if (binding && e.ref === binding.identifier) outside.layers.push(e.path.node);
  }
  // one layer for a component covers everything around the first of the elements it guards
  const seen = new Set<t.Node>();
  outside.layers = outside.layers.filter((node) => {
    const path = elements.find((e) => e.path.node === node)?.path;
    const component = path ? ownerOf(path)?.fn.node : undefined;
    if (!component || seen.has(component)) return false;
    seen.add(component);
    return true;
  });
  if (presses && !outside.layers.length && !hooksFound.length) ctx.report('native-outside', 'warning', 'This listens for presses anywhere on the page, which a phone does not tell, and no element here is guarded with ref.contains: close it with a Modal, or put a Pressable behind it.', (presses as NodePath).node);
  found.set(ctx, outside);
}

export function placeLayers(file: BrowserFile): void {
  const wanted = new Set(outsideOf(file.ctx).layers);
  if (!wanted.size) return;
  const layer = (): t.JSXElement => {
    const name = t.jsxIdentifier(file.use('press.outside.layer'));
    return t.jsxElement(t.jsxOpeningElement(name, [], true), null, [], true);
  };
  traverse(file.ctx.ast, {
    JSXElement(path) {
      if (!wanted.delete(path.node)) return;
      file.say('native-outside', 'info', 'A press outside is heard by a layer behind the element: what is drawn over that layer keeps its own presses, and the press that closes does nothing else.', path.node);
      const { parent } = path;
      if ((t.isJSXElement(parent) || t.isJSXFragment(parent)) && typeof path.key === 'number') parent.children.splice(path.key, 0, layer());
      else {
        path.replaceWith(t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), [layer(), path.node]));
      }
      path.skip();
    },
  });
}
