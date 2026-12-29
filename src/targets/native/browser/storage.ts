import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { resolveLocal } from '../../../analyzer/deps.js';
import { traverse } from '../../../analyzer/parse.js';
import type { NativeContext } from '../plan.js';
import { isStoreOfPersist } from '../libraries/stores.js';
import { wrapComponents } from '../wrap.js';
import { functionName, isComponentName, type BrowserFile } from './file.js';
import { browserName, isValueUse } from './names.js';

/**
 * Storage answers at once in a browser. On a phone what was saved is read when the app starts, so a component that reads
 * it, itself or through a hook, is shown once that is done.
 */
export interface Reads {
  /** offsets of the components of a file to hold back */
  gated: Set<number>;
  /** the names other files import that read storage when called */
  exported: Set<string>;
}

interface Declared {
  name: string;
  start: number;
  reads: boolean;
  calls: Set<string>;
  /** a function in an object or a class of that name, which is no component whatever its name looks like */
  isMember: boolean;
}

/** The object or class at the top of the file that a function is written in: `const store = { get() {} }`. */
function holderOf(fn: NodePath): string | null {
  for (let at = fn.parentPath; at; at = at.parentPath) {
    if (at.isVariableDeclarator()) return t.isIdentifier(at.node.id) ? at.node.id.name : null;
    if (at.isClassDeclaration()) return at.node.id?.name ?? 'default';
    if (at.isExportDefaultDeclaration()) return 'default';
    if (!at.isObjectExpression() && !at.isObjectProperty() && !at.isClassBody() && !at.isTSAsExpression() && !at.isTSSatisfiesExpression() && !at.isClassProperty()) return null;
  }
  return null;
}

const found = new WeakMap<NativeContext, Reads>();
export const readsOf = (ctx: NativeContext): Reads => found.get(ctx) ?? { gated: new Set(), exported: new Set() };

/** Files are analysed dependencies first, so what an import reads is known when its importer is looked at. */
export function findReads(ctx: NativeContext): void {
  if (!/localStorage|cookie|import/.test(ctx.code)) return;
  const declared: Declared[] = [];
  const imported = new Set<string>();
  const exportedAs = new Map<string, string>();
  const top = (path: NodePath): Declared | null => {
    let outer: NodePath<t.Function> | null = null;
    for (let fn = path.getFunctionParent(); fn; fn = fn.getFunctionParent()) outer = fn;
    const own = outer ? functionName(outer) : null;
    const name = own ?? (outer ? holderOf(outer) : null);
    if (!outer || name === null) return null;
    const start = outer.node.start ?? -1;
    let one = declared.find((d) => d.start === start);
    if (!one) declared.push((one = { name, start, reads: false, calls: new Set(), isMember: own === null }));
    return one;
  };
  traverse(ctx.ast, {
    ImportDeclaration(path) {
      const file = resolveLocal(ctx.file, path.node.source.value, ctx.project);
      const other = file ? ctx.conversion.files.get(file) : undefined;
      if (!other) return;
      for (const s of path.node.specifiers) {
        const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportSpecifier(s) && t.isIdentifier(s.imported) ? s.imported.name : null;
        if (t.isImportNamespaceSpecifier(s) ? readsOf(other).exported.size : name !== null && readsOf(other).exported.has(name)) imported.add(s.local.name);
      }
    },
    // any use of the store but a write may read it: `localStorage.theme`, `localStorage[key]`, the store handed on
    'Identifier|MemberExpression|OptionalMemberExpression'(path: NodePath) {
      if ((path.isIdentifier() && !isValueUse(path)) || !path.isExpression()) return;
      const name = browserName(path, path.node);
      if (name !== 'localStorage' && name !== 'document.cookie') return;
      path.skip();
      if (name === 'document.cookie' && t.isAssignmentExpression(path.parent, { operator: '=', left: path.node })) return;
      if (isStoreOfPersist(ctx, path.node)) return;
      const { parent } = path;
      if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && !parent.computed && t.isIdentifier(parent.property) && /^(?:setItem|removeItem|clear)$/.test(parent.property.name)) return;
      const inside = top(path);
      if (inside) inside.reads = true;
      else ctx.report('native-storage', 'error', 'This reads storage while the file is loading, before anything saved can have been read on a phone: read it inside a component.', path.node);
    },
    CallExpression(path) {
      // `token()`, and `storage.get('token')` of an object whose functions read
      let { callee }: { callee: t.Node } = path.node;
      while (t.isMemberExpression(callee)) callee = callee.object;
      if (t.isIdentifier(callee)) top(path)?.calls.add(callee.name);
    },
    ExportNamedDeclaration(path) {
      const { declaration, specifiers } = path.node;
      if ((t.isFunctionDeclaration(declaration) || t.isClassDeclaration(declaration)) && declaration.id) exportedAs.set(declaration.id.name, declaration.id.name);
      if (t.isVariableDeclaration(declaration)) for (const d of declaration.declarations) if (t.isIdentifier(d.id)) exportedAs.set(d.id.name, d.id.name);
      for (const s of specifiers) if (t.isExportSpecifier(s) && t.isIdentifier(s.exported)) exportedAs.set(s.local.name, s.exported.name);
    },
    ExportDefaultDeclaration(path) {
      const { declaration } = path.node;
      if (t.isFunctionDeclaration(declaration) || t.isClassDeclaration(declaration)) exportedAs.set(declaration.id?.name ?? 'default', 'default');
      else if (t.isObjectExpression(declaration)) exportedAs.set('default', 'default');
      else if (t.isIdentifier(declaration)) exportedAs.set(declaration.name, 'default');
    },
  });
  const reading = new Set(imported);
  // a hook or function that reads hands it on to whoever calls it; a component waits for itself
  for (let size = -1; size !== reading.size; ) {
    size = reading.size;
    for (const d of declared) if (d.reads || [...d.calls].some((c) => reading.has(c))) {
      d.reads = true;
      if (d.isMember || !isComponentName(d.name)) reading.add(d.name);
    }
  }
  const reads: Reads = { gated: new Set(), exported: new Set() };
  for (const d of declared) if (d.reads && !d.isMember && isComponentName(d.name)) reads.gated.add(d.start);
  for (const [local, name] of exportedAs) if (reading.has(local)) reads.exported.add(name);
  found.set(ctx, reads);
}

/** A component that reads what was saved is shown once it has been read. */
export function gate(file: BrowserFile): void {
  const { gated } = readsOf(file.ctx);
  if (!gated.size) return;
  const said = (component: t.Function): void => file.say('native-storage', 'info', 'What is saved is read when the app starts: a component that reads storage shows once that is done.', component);
  wrapComponents(file.ctx.ast, gated, () => t.identifier(file.use('storage.gate')), (wanted) => file.free(wanted), said);
}
