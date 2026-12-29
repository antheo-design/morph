import * as t from '@babel/types';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';
import { declaredIn, importedNames, importsFrom, nameOf, pathBetween } from './exports.js';

/**
 * Hooks a state library makes for an app, as hooks the app has written: a store without React and a function that reads it.
 *
 *     export const useCart = create<Cart>()((set) => …)     // zustand
 *     export const cartStore = createStore<Cart>()((set) => …); export function useCart(selector) { … }
 *
 * What is asked of the hook itself (`useCart.getState()`) is asked of the store. The typed hooks of react-redux
 * (`useSelector.withTypes<State>()`, `TypedUseSelectorHook<State>`) become functions too.
 */
export function storesOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  /** the store behind each hook, by the file that declares it */
  const stores = new Map<string, Map<string, string>>();
  const changes = new Map<GraphNode, Change[]>();
  for (const node of nodes) {
    if (node.css || node.data || !/from ['"](?:zustand|react-redux)['"]/.test(node.code)) continue;
    const found = declared(node.code, node.file);
    const own = [...found.changes, ...shallowOut(node)];
    if (own.length) changes.set(node, own);
    if (found.stores.size) stores.set(node.file, found.stores);
  }
  if (!changes.size) return null;
  const programs = new Map<string, t.Program | null>();
  const programOf = (file: string): t.Program | null => {
    const node = programs.has(file) ? undefined : nodes.find((one) => one.file === file && !one.css && !one.data);
    if (!programs.has(file)) programs.set(file, node ? parseSource(node.code, file).program : null);
    return programs.get(file) ?? null;
  };
  const out = nodes.map((node) => {
    const own = [...(changes.get(node) ?? []), ...(node.css || node.data ? [] : asked(node, stores, programOf, project))];
    if (!own.length) return node;
    const code = changed(node.code, own);
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return { nodes: out, project: { ...project, rewritten } };
}


const spanOf = (node: t.Node): { start: number; end: number } => ({ start: node.start ?? 0, end: node.end ?? 0 });

/** The hooks a file makes with a library, written out. */
function declared(code: string, file: string): { changes: Change[]; stores: Map<string, string> } {
  const { program } = parseSource(code, file);
  const names = importedNames(code, program);
  const zustand = importsFrom(program, 'zustand');
  const redux = importsFrom(program, 'react-redux');
  const changes: Change[] = [];
  const stores = new Map<string, string>();
  const textOf = (node: t.Node): string => code.slice(node.start ?? 0, node.end ?? 0);

  for (const statement of program.body) {
    const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (!t.isVariableDeclaration(declaration) || declaration.declarations.length !== 1) continue;
    const { id, init } = declaration.declarations[0]!;
    if (!t.isIdentifier(id) || !/^use[A-Z]/.test(id.name)) continue;
    const word = statement === declaration ? '' : 'export ';
    const factory = factoryOf(init);
    if (factory && ['create', 'default'].includes(zustand.get(factory.name) ?? '')) {
      const base = id.name.charAt(3).toLowerCase() + id.name.slice(4);
      const store = names.fresh(/store$/i.test(base) ? base : `${base}Store`);
      stores.set(id.name, store);
      const state = `ReturnType<typeof ${store}.getState>`;
      changes.push({ start: statement.start ?? 0, end: init!.start ?? 0, text: `${word}const ${store} = ` }, { ...spanOf(factory), text: names.of('createStore', 'zustand/vanilla', false, 'zustand') });
      const end = statement.end ?? 0;
      changes.push({ start: end, end, text: `${code[end - 1] === ';' ? '' : ';'} ${word}function ${id.name}<Picked = ${state}>(selector: (state: ${state}) => Picked = (state) => state as Picked): Picked { const state = ${names.of('useSyncExternalStore', 'react')}(${store}.subscribe, ${store}.getState); return selector(state); }` });
      continue;
    }
    const typed = typedHook(id, init, redux);
    if (typed) {
      const type = textOf(typed.type);
      const text = typed.of === 'useSelector' ? `function ${id.name}<Picked>(selector: (state: ${type}) => Picked): Picked { return ${typed.local}(selector); }` : `function ${id.name}(): ${type} { return ${typed.local}() as ${type}; }`;
      changes.push({ ...spanOf(statement), text: `${word}${text}` });
    }
  }
  if (stores.size) {
    changes.push(names.change());
    // the library's own hook maker is asked for no more
    for (const s of program.body) {
      if (!t.isImportDeclaration(s) || s.source.value !== 'zustand') continue;
      const left = s.specifiers.filter((one) => !['create', 'default'].includes(zustand.get(one.local.name) ?? '') || (code.match(new RegExp(`\\b${one.local.name}\\b`, 'g'))?.length ?? 0) > stores.size + 1);
      changes.push({ ...spanOf(s), text: left.length ? `import ${s.importKind === 'type' ? 'type ' : ''}{ ${left.map(textOf).join(', ')} } from 'zustand';` : '' });
    }
  }
  return { changes, stores };
}

/** `useShallow(selector)` picks what the selector picks; here a pick is compared where it is shown, so the selector is enough. */
function shallowOut(node: GraphNode): Change[] {
  const changes: Change[] = [];
  const ast = parseSource(node.code, node.file);
  const names = new Set(['zustand/react/shallow', 'zustand/shallow'].flatMap((source) => [...importsFrom(ast.program, source)].filter(([, of]) => of === 'useShallow').map(([local]) => local)));
  if (!names.size) return changes;
  traverse(ast, {
    CallExpression({ node: call }) {
      const [selector] = call.arguments;
      if (!t.isIdentifier(call.callee) || !names.has(call.callee.name) || !selector) return;
      changes.push({ start: call.start ?? 0, end: selector.start ?? 0, text: '(' }, { start: selector.end ?? 0, end: call.end ?? 0, text: ')' });
    },
  });
  return changes;
}

/** `create` in `create(…)`, `create<State>()(…)` and with what wraps the state in between. */
function factoryOf(node: t.Node | null | undefined): t.Identifier | null {
  let at = node;
  while (t.isCallExpression(at)) at = at.callee;
  return t.isIdentifier(at) && t.isCallExpression(node) ? at : null;
}

/** A hook of react-redux that knows the app's types. */
function typedHook(id: t.Identifier, init: t.Node | null | undefined, redux: ReadonlyMap<string, string>): { of: string; local: string; type: t.Node } | null {
  // `useSelector.withTypes<State>()`
  if (t.isCallExpression(init) && t.isMemberExpression(init.callee) && t.isIdentifier(init.callee.object) && t.isIdentifier(init.callee.property, { name: 'withTypes' })) {
    const of = redux.get(init.callee.object.name);
    const type = init.typeParameters && 'params' in init.typeParameters ? init.typeParameters.params[0] : undefined;
    return of && type ? { of, local: init.callee.object.name, type } : null;
  }
  // `const useAppSelector: TypedUseSelectorHook<State> = useSelector`, `const useAppDispatch: () => Dispatch = useDispatch`
  const of = t.isIdentifier(init) ? redux.get(init.name) : undefined;
  const said = t.isTSTypeAnnotation(id.typeAnnotation) ? id.typeAnnotation.typeAnnotation : null;
  if (!of || !t.isIdentifier(init) || !said) return null;
  if (t.isTSTypeReference(said) && t.isIdentifier(said.typeName) && redux.get(said.typeName.name) === 'TypedUseSelectorHook') return said.typeParameters?.params[0] ? { of, local: init.name, type: said.typeParameters.params[0] } : null;
  return t.isTSFunctionType(said) && said.typeAnnotation ? { of, local: init.name, type: said.typeAnnotation.typeAnnotation } : null;
}

/** `useCart.getState()` asks the store, wherever the hook is known. */
function asked(node: GraphNode, stores: ReadonlyMap<string, ReadonlyMap<string, string>>, programOf: (file: string) => t.Program | null, project: Project): Change[] {
  // a type or a word of its own can stand before the dot, so a look at the text is enough to pass most files over
  if (![...stores.values()].some((made) => [...made.keys()].some((hook) => node.code.includes(hook)))) return [];
  const changes: Change[] = [];
  const ast = parseSource(node.code, node.file);
  const own = new Map([...(stores.get(node.file) ?? [])].map(([hook, store]) => [hook, { store, from: null as string | null }]));
  for (const s of ast.program.body) {
    if (!t.isImportDeclaration(s) || s.importKind === 'type') continue;
    const file = resolveLocal(node.file, s.source.value, project);
    if (!file) continue;
    for (const one of s.specifiers) {
      const at = t.isImportSpecifier(one) ? declaredIn(file, nameOf(one.imported), programOf, project) : null;
      const store = at ? stores.get(at.file)?.get(at.name) : undefined;
      if (at && store) own.set(one.local.name, { store, from: at.file === file ? s.source.value : pathBetween(node.file, at.file) });
    }
  }
  if (!own.size) return changes;
  const wanted = new Map<string, Set<string>>();
  traverse(ast, {
    MemberExpression({ node: read, scope }) {
      if (!t.isIdentifier(read.object)) return;
      const known = own.get(read.object.name);
      const binding = scope.getBinding(read.object.name);
      if (!known || (binding && binding.scope !== scope.getProgramParent())) return;
      changes.push({ ...spanOf(read.object), text: known.store });
      if (known.from) wanted.set(known.from, new Set([...(wanted.get(known.from) ?? []), known.store]));
    },
  });
  const last = ast.program.body.findLast((s) => t.isImportDeclaration(s))?.end ?? 0;
  for (const [from, names] of wanted) changes.push({ start: last, end: last, text: ` import { ${[...names].join(', ')} } from '${from}';` });
  return changes;
}

