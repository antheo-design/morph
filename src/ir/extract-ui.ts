import { dirname, relative } from 'node:path';
import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';
import type { Diagnostic, EmittedFile } from '../types.js';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import { toPosix } from '../utils/fs-safe.js';
import { SliceChecker } from './extract-ui-types.js';

/**
 * M6, `--extract-ui` (opt-in, CompileOptions.extractUi): program slicing at the app boundary. A component that reads
 * the app around it (Next's router, a store hook, a server action, data it awaits while it renders) is refused by
 * default. With the option on, the entry file's own component is sliced first, before anything is lowered: each value
 * it read from the app becomes a value prop, each call into the app a callback prop, and the rest of the pipeline
 * converts that pure component as any other.
 *
 * What is sliced is decided by what it is, never by a name: Next's hooks by their module (`next/navigation`), a store
 * hook by its declaration (an export of a project file whose value is zustand's `create(...)`), a server action by its
 * module's `'use server'` directive, awaited data by the component being `async`. Each kind slices only in the shapes
 * below; any other shape leaves the file exactly as without the option (refused as before), with one `ui-extract-skipped`
 * note saying what stopped it.
 *
 * The slice is a source edit that keeps every line where it was (removed code becomes spaces), so every later
 * diagnostic's line is the source's. The lifted props' types come from TypeScript's checker on the source (the project's
 * own types and the installed ones), written out in full (extract-ui-types); a type that cannot be written exactly
 * refuses the slice.
 */

/** The `next/navigation` hooks that slice, by their exported name. */
const NAV_HOOKS = new Set(['useRouter', 'usePathname', 'useSearchParams', 'useParams']);
/** The router's methods a call may use; each used one becomes a callback prop `onRouter<Method>`. */
const ROUTER_METHODS = new Set(['push', 'replace', 'back', 'forward', 'refresh', 'prefetch']);
/** zustand's store factory (`create` from 'zustand'): its result is a store hook. */
const STORE_FACTORIES: Record<string, Set<string>> = { zustand: new Set(['create']) };

/** One prop the slice added to the component. */
export interface LiftedProp {
  name: string;
  type: string;
  kind: 'value' | 'callback';
  /** what it stands for, for the warning and the contract (`usePathname() from next/navigation`) */
  from: string;
  lines: number[];
}

export interface ExtractedUi {
  component: string;
  lifted: LiftedProp[];
  /** the `ui-extracted` warning (or, when the slice was refused, the `ui-extract-skipped` note) */
  diagnostics: Diagnostic[];
  /** the contract module, written beside the component in every target's output */
  contract: EmittedFile | null;
}

/** The graph node shape the pipeline hands in (pipeline.ts GraphNode). */
interface SliceNode {
  file: string;
  rel: string;
  code: string;
  deps: string[];
  css: boolean;
  data?: boolean;
}

class Skip extends Error {
  constructor(
    message: string,
    readonly line?: number,
  ) {
    super(message);
  }
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const lineOf = (n: t.Node): number => n.loc?.start.line ?? 0;

/**
 * Slices the entry of a graph in place (its code, its deps, and the nodes only it reached through a sliced import).
 * Returns null when the entry reads nothing from the app: the conversion is then exactly what it is without the option.
 */
export function extractUi(entry: string, nodes: SliceNode[], project: Project): ExtractedUi | null {
  const node = nodes.find((n) => n.file === entry);
  if (!node || node.css || node.data || !/\.(tsx|jsx|ts|js)$/.test(entry)) return null;
  const rel = toPosix(relative(project.root, entry));
  let plan: Plan | null;
  try {
    plan = planSlice(node, nodes, project);
  } catch (error) {
    if (!(error instanceof Skip)) throw error;
    return { component: '', lifted: [], contract: null, diagnostics: [{ code: 'ui-extract-skipped', severity: 'info', message: `--extract-ui did not slice this file: ${error.message} It converts as it does without the option.`, file: rel, ...(error.line ? { line: error.line } : {}) }] };
  }
  if (!plan) return null;
  node.code = plan.code;
  node.deps = node.deps.filter((d) => !plan.dropped.has(d));
  // the files reached only through a sliced import leave the graph (the store module and what it imports)
  const byFile = new Map(nodes.map((n) => [n.file, n]));
  const reach = new Set<string>();
  const walk = (file: string): void => {
    if (reach.has(file)) return;
    reach.add(file);
    for (const d of byFile.get(file)?.deps ?? []) walk(d);
  };
  walk(entry);
  for (let i = nodes.length - 1; i >= 0; i--) if (!reach.has(nodes[i]?.file ?? '')) nodes.splice(i, 1);

  const listed = plan.lifted.map((p) => `${p.name}: ${p.type} (${p.from}, line${p.lines.length > 1 ? 's' : ''} ${p.lines.join(', ')})`).join('; ');
  const contractPath = `${dirname(node.rel) === '.' ? '' : `${toPosix(dirname(node.rel))}/`}${plan.component}.contract.ts`;
  const notes = plan.notes.length ? ` Types: ${[...new Set(plan.notes)].join('; ')}.` : '';
  const message = `${plan.component} was sliced from its app (--extract-ui): it no longer reads the router, a store or the server itself, and it takes these props in their place, which the caller must now pass and wire up: ${listed}.${notes} The exact boundary is ${contractPath} (ExtractedContract). Its props are wider than the source's, so this is not the source component.`;
  const contract = contractFile(contractPath, plan, rel);
  return { component: plan.component, lifted: plan.lifted, contract, diagnostics: [{ code: 'ui-extracted', severity: 'warning', message, file: rel, line: plan.line }] };
}

function contractFile(path: string, plan: Plan, sourceRel: string): EmittedFile {
  const members = plan.lifted.map((p) => `  /** ${p.from} (${sourceRel}, line${p.lines.length > 1 ? 's' : ''} ${p.lines.join(', ')}) */\n  ${p.name}: ${p.type};`).join('\n');
  const contents = `// antheo-morph --extract-ui: the props ${plan.component} takes in place of the app APIs it read in ${sourceRel}.\n// Its own props are unchanged; these are new, and the caller must pass every one.\nexport interface ExtractedContract {\n${members}\n}\n`;
  return { path, contents, kind: 'module' };
}

interface Plan {
  code: string;
  component: string;
  line: number;
  lifted: LiftedProp[];
  dropped: Set<string>;
  notes: string[];
}

/** What each import of the entry is, for the slice. */
type ImportRole =
  | { role: 'nav'; decl: t.ImportDeclaration }
  | { role: 'store'; decl: t.ImportDeclaration; file: string; stateType: { file: string; offset: number } | null }
  | { role: 'action'; decl: t.ImportDeclaration; file: string };

function planSlice(node: SliceNode, nodes: SliceNode[], project: Project): Plan | null {
  const code = node.code;
  const ast = parseSource(code, node.file);
  const roles = new Map<string, ImportRole>(); // local name -> role
  const sliceDecls = new Set<t.ImportDeclaration>();
  for (const stmt of ast.program.body) {
    if (!t.isImportDeclaration(stmt) || stmt.importKind === 'type') continue;
    const source = stmt.source.value;
    const values = stmt.specifiers.filter((s) => !(t.isImportSpecifier(s) && s.importKind === 'type'));
    if (source === 'next/navigation') {
      for (const s of values) {
        const imported = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : null;
        if (!imported || !NAV_HOOKS.has(imported)) throw new Skip(`it imports ${imported ?? s.local.name} from next/navigation, which is not one of the hooks it lifts (${[...NAV_HOOKS].join(', ')}).`, lineOf(stmt));
        roles.set(s.local.name, { role: 'nav', decl: stmt });
      }
      sliceDecls.add(stmt);
      continue;
    }
    const file = resolveLocal(node.file, source, project);
    const target = file ? nodes.find((n) => n.file === file) : undefined;
    if (!file || !target || target.css || target.data) continue;
    const mod = parseSource(target.code, target.file);
    const server = mod.program.directives.some((d) => d.value.value === 'use server');
    let sliced = 0;
    for (const s of values) {
      if (server) {
        if (!t.isImportSpecifier(s)) throw new Skip(`it imports the 'use server' module ${source} as a whole; only named server actions are lifted.`, lineOf(stmt));
        roles.set(s.local.name, { role: 'action', decl: stmt, file });
        sliced++;
        continue;
      }
      const name = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : t.isImportDefaultSpecifier(s) ? 'default' : null;
      const store = name ? storeDeclaration(mod, name) : null;
      if (store) {
        roles.set(s.local.name, { role: 'store', decl: stmt, file, stateType: store.stateType === null ? null : { file, offset: store.stateType } });
        sliced++;
      }
    }
    if (sliced && sliced !== values.length) throw new Skip(`it imports ${source} for more than the store hooks or server actions it lifts.`, lineOf(stmt));
    if (sliced && values.length !== stmt.specifiers.length) throw new Skip(`it imports types from ${source} beside what it lifts; that module leaves the conversion.`, lineOf(stmt));
    if (sliced) sliceDecls.add(stmt);
  }

  // the component: the top-level function whose body reads the app (or that is async)
  let program: NodePath<t.Program> | null = null;
  traverse(ast, {
    Program(path) {
      program = path;
      path.stop();
    },
  });
  if (!program) return null;
  const prog: NodePath<t.Program> = program;
  const components: NodePath<t.Function>[] = [];
  for (const stmt of prog.get('body')) {
    const fn = componentFunction(stmt);
    if (fn) components.push(fn);
  }
  const uses = components.filter((fn) => fn.node.async || [...roles.keys()].some((local) => referencedIn(prog, local, fn)));
  if (!uses.length) return null;
  if (uses.length > 1) throw new Skip(`more than one component reads the app (${uses.map((f) => functionName(f)).join(', ')}); only one is sliced per file.`, lineOf(uses[1]?.node ?? ast));
  const fn = uses[0] as NodePath<t.Function>;
  const component = functionName(fn);
  // every read of a lifted import is inside that component
  for (const local of roles.keys()) {
    const binding = prog.scope.getBinding(local);
    for (const ref of binding?.referencePaths ?? []) {
      if (!ref.findParent((p) => p === fn)) throw new Skip(`${local} is read outside ${component}.`, lineOf(ref.node));
    }
  }

  const checker = new SliceChecker(project, nodes.filter((n) => !n.css && !n.data).map((n) => n.file));
  const edits: Edit[] = [];
  const blanked: [number, number][] = [];
  const blank = (n: t.Node): void => {
    const start = n.start ?? 0;
    const end = n.end ?? 0;
    edits.push({ start, end, text: code.slice(start, end).replace(/[^\r\n]/g, ' ') });
    blanked.push([start, end]);
  };
  const lifted: LiftedProp[] = [];
  const notes: string[] = [];
  const typeOf = (id: t.Identifier, what: string): { text: string; fn: boolean } => {
    const type = checker.typeAt(node.file, id.start ?? -1);
    if (!type) throw new Skip(`TypeScript gives ${what} no type it can write (any or unknown).`, lineOf(id));
    checker.notes = [];
    const text = checker.print(type);
    notes.push(...checker.notes);
    if (text === null) throw new Skip(`the type of ${what} cannot be written out in full (it refers to itself, is overloaded, or is a library type with no standard counterpart).`, lineOf(id));
    return { text, fn: checker.isFunction(type) };
  };
  const taken = (name: string): boolean => fn.scope.hasBinding(name) && !roles.has(name);
  const add = (p: LiftedProp): void => {
    if (lifted.some((x) => x.name === p.name)) throw new Skip(`two app values would both become the prop ${p.name}.`, p.lines[0]);
    lifted.push(p);
  };
  const renameRefs = (local: string, to: string, scope: NodePath): void => {
    const binding = scope.scope.getBinding(local);
    for (const ref of binding?.referencePaths ?? []) edits.push({ start: ref.node.start ?? 0, end: ref.node.end ?? 0, text: to });
  };

  const body = fn.get('body');
  if (!body.isBlockStatement()) throw new Skip(`${component} returns its markup without a body; it has no app reads to lift.`, lineOf(fn.node));
  for (const stmt of body.get('body')) {
    if (!stmt.isVariableDeclaration()) continue;
    const decls = stmt.node.declarations;
    const call = (d: t.VariableDeclarator | undefined): t.CallExpression | null => (d && t.isCallExpression(d.init) && t.isIdentifier(d.init.callee) && roles.has(d.init.callee.name) ? d.init : null);
    const awaited = decls.some((d) => t.isAwaitExpression(d.init));
    if (!decls.some((d) => call(d)) && !awaited) continue;
    if (decls.length !== 1) throw new Skip(`one declaration reads the app beside other values; write each on its own line.`, lineOf(stmt.node));
    const d = decls[0] as t.VariableDeclarator;
    if (awaited) {
      // `const orders = await getOrders()`: the awaited value is a prop
      if (!fn.node.async || !t.isIdentifier(d.id)) throw new Skip(`an await that is not \`const name = await …\` in an async component.`, lineOf(stmt.node));
      const { text } = typeOf(d.id, d.id.name);
      add({ name: d.id.name, type: text, kind: 'value', from: `the value ${component} awaited while it rendered`, lines: [lineOf(stmt.node)] });
      blank(stmt.node);
      continue;
    }
    const c = call(d) as t.CallExpression;
    const role = roles.get((c.callee as t.Identifier).name) as ImportRole;
    const hook = (c.callee as t.Identifier).name;
    if (role.role === 'action') throw new Skip(`the server action ${hook} is called while ${component} renders; only calls from its handlers are lifted.`, lineOf(stmt.node));
    if (role.role === 'nav') {
      const imported = importedName(role.decl, hook);
      if (imported === 'useRouter') {
        if (!t.isIdentifier(d.id)) throw new Skip(`useRouter()'s router is destructured; only \`const router = useRouter()\` is lifted.`, lineOf(stmt.node));
        const routerType = checker.typeAt(node.file, d.id.start ?? -1);
        const binding = stmt.scope.getBinding(d.id.name);
        const methods = new Map<string, { arity: number; lines: number[] }>();
        for (const ref of binding?.referencePaths ?? []) {
          const member = ref.parentPath;
          const prop = member?.isMemberExpression() && member.node.object === ref.node && !member.node.computed && t.isIdentifier(member.node.property) ? member.node.property.name : null;
          const callPath = member?.parentPath;
          if (!prop || !ROUTER_METHODS.has(prop) || !callPath?.isCallExpression() || callPath.node.callee !== member?.node) throw new Skip(`${d.id.name} (useRouter()) is used other than by calling one of its methods (${[...ROUTER_METHODS].join(', ')}).`, lineOf(ref.node));
          const m = methods.get(prop) ?? { arity: 0, lines: [] };
          m.arity = Math.max(m.arity, callPath.node.arguments.length);
          if (callPath.node.arguments.some((a) => t.isSpreadElement(a))) throw new Skip(`${d.id.name}.${prop} is called with a spread argument.`, lineOf(ref.node));
          m.lines.push(lineOf(ref.node));
          methods.set(prop, m);
          const name = `onRouter${cap(prop)}`;
          if (taken(name)) throw new Skip(`${component} already declares ${name}.`, lineOf(ref.node));
          edits.push({ start: member?.node.start ?? 0, end: member?.node.end ?? 0, text: name });
        }
        for (const [method, m] of methods) {
          const sig = routerType ? checker.member(routerType, method)?.getCallSignatures()[0] : undefined;
          const type = sig ? checker.signature(sig, m.arity) : null;
          if (type === null) throw new Skip(`router.${method}'s type did not resolve from next/navigation's declarations.`, m.lines[0]);
          add({ name: `onRouter${cap(method)}`, type: type.replace(/=> [^=]*$/, '=> void'), kind: 'callback', from: `router.${method} of useRouter() from next/navigation`, lines: m.lines });
        }
        blank(stmt.node);
        continue;
      }
      if (!t.isIdentifier(d.id)) throw new Skip(`${imported}()'s value is destructured; only \`const name = ${imported}()\` is lifted.`, lineOf(stmt.node));
      const { text } = typeOf(d.id, `${imported}()`);
      add({ name: d.id.name, type: text, kind: 'value', from: `${imported}() from next/navigation`, lines: [lineOf(stmt.node)] });
      blank(stmt.node);
      continue;
    }
    // a store hook: `const user = useStore((s) => s.user)` or `const { user, logout } = useStore()`
    const lift = (local: t.Identifier, path: string[] | null): void => {
      let type = checker.typeAt(node.file, local.start ?? -1);
      let note = '';
      // the store library's types did not resolve: the state type the store declares (`create<State>()`), read along
      // the selector's path
      if (!type && role.stateType && path) {
        const stateNode = checker.typeNodeAt(role.stateType.file, role.stateType.offset);
        let at = stateNode ? checker.checker.getTypeFromTypeNode(stateNode) : null;
        for (const key of path) at = at ? checker.member(at, key) : null;
        type = at;
        note = `${local.name} is typed from the state type the store declares, as the store library's own types did not resolve`;
      }
      if (!type) throw new Skip(`TypeScript gives ${local.name} (from the store hook ${hook}) no type, and the store declares no state type morph can read along this selector.`, lineOf(local));
      checker.notes = [];
      const text = checker.print(type);
      notes.push(...checker.notes, ...(note ? [note] : []));
      if (text === null) throw new Skip(`the type of ${local.name} (from the store hook ${hook}) cannot be written out in full.`, lineOf(local));
      const isFn = checker.isFunction(type);
      const name = isFn && !/^on[A-Z]/.test(local.name) ? `on${cap(local.name)}` : local.name;
      if (name !== local.name) {
        if (taken(name)) throw new Skip(`${component} already declares ${name}.`, lineOf(local));
        renameRefs(local.name, name, stmt);
      }
      add({ name, type: text, kind: isFn ? 'callback' : 'value', from: `${path ? `${path.join('.')} of ` : ''}the store hook ${hook} (${relPath(node.file, role.role === 'store' ? role.file : '')})`, lines: [lineOf(stmt.node)] });
    };
    if (t.isIdentifier(d.id)) {
      const selector = c.arguments[0];
      if (c.arguments.length > 1) throw new Skip(`${hook} is called with more than a selector.`, lineOf(stmt.node));
      if (!selector) throw new Skip(`${hook}() is read whole into ${d.id.name}; only a selector (\`${hook}((s) => s.user)\`) or destructured fields are lifted.`, lineOf(stmt.node));
      lift(d.id, selectorPath(selector));
    } else if (t.isObjectPattern(d.id) && c.arguments.length === 0) {
      for (const p of d.id.properties) {
        if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key) || !t.isIdentifier(p.value)) throw new Skip(`${hook}()'s fields are destructured in a shape other than \`{ a, b: c }\`.`, lineOf(stmt.node));
        lift(p.value, [p.key.name]);
      }
    } else throw new Skip(`${hook}'s value is read in a shape other than \`const x = ${hook}(selector)\` or \`const { a, b } = ${hook}()\`.`, lineOf(stmt.node));
    blank(stmt.node);
  }
  // server actions: each becomes a callback prop `on<Action>`
  for (const [local, role] of roles) {
    if (role.role !== 'action') continue;
    const binding = prog.scope.getBinding(local);
    const refs = binding?.referencePaths ?? [];
    if (!refs.length) continue;
    const id = binding?.identifier;
    if (!id) continue;
    const type = checker.typeAt(node.file, id.start ?? -1);
    if (!type) throw new Skip(`TypeScript gives the server action ${local} no type.`, lineOf(id));
    checker.notes = [];
    const text = checker.print(type);
    notes.push(...checker.notes);
    if (text === null || !checker.isFunction(type)) throw new Skip(`the server action ${local}'s type cannot be written out as a function type.`, lineOf(id));
    const name = /^on[A-Z]/.test(local) ? local : `on${cap(local)}`;
    if (taken(name)) throw new Skip(`${component} already declares ${name}.`, lineOf(id));
    for (const ref of refs) edits.push({ start: ref.node.start ?? 0, end: ref.node.end ?? 0, text: name });
    add({ name, type: text, kind: 'callback', from: `the server action ${local} ('use server' in ${relPath(node.file, role.file)})`, lines: refs.map((r) => lineOf(r.node)) });
  }
  // the awaits left are not `const x = await …` at the top of the body
  if (fn.node.async) {
    let stray: t.Node | null = null;
    fn.traverse({
      AwaitExpression(p) {
        if (!stray && p.getFunctionParent() === fn && !blanked.some(([s, e]) => (p.node.start ?? 0) >= s && (p.node.end ?? 0) <= e)) stray = p.node;
      },
      ForOfStatement(p) {
        if (!stray && p.node.await && p.getFunctionParent() === fn) stray = p.node;
      },
    });
    if (stray) throw new Skip(`${component} awaits other than in \`const name = await …\` at the top of its body.`, lineOf(stray));
    const start = fn.node.start ?? 0;
    const at = code.indexOf('async', start);
    if (at < 0 || at > (fn.node.body.start ?? 0)) throw new Skip(`the async keyword of ${component} was not found.`, lineOf(fn.node));
    edits.push({ start: at, end: at + 5, text: '     ' });
  }
  if (!lifted.length) return null;

  // the imports the slice no longer reads: the app's, and any whose every read was in removed code
  const inBlank = (n: t.Node): boolean => blanked.some(([s, e]) => (n.start ?? 0) >= s && (n.end ?? 0) <= e);
  const dropped = new Set<string>();
  for (const stmt of ast.program.body) {
    if (!t.isImportDeclaration(stmt) || !stmt.specifiers.length) continue;
    const unread = stmt.specifiers.every((s) => {
      const refs = prog.scope.getBinding(s.local.name)?.referencePaths ?? [];
      return refs.length > 0 && refs.every((r) => inBlank(r.node));
    });
    if (!sliceDecls.has(stmt) && !(unread && stmt.importKind !== 'type' && fn.node.async)) continue;
    // a server action's import is gone once its reads are props
    blank(stmt);
    const file = resolveLocal(node.file, stmt.source.value, project);
    if (file) dropped.add(file);
  }
  // a file still imported by another declaration stays
  for (const stmt of ast.program.body) {
    if (!t.isImportDeclaration(stmt) || blanked.some(([s]) => s === stmt.start)) continue;
    const file = resolveLocal(node.file, stmt.source.value, project);
    if (file) dropped.delete(file);
  }

  addProps(fn, code, lifted, edits);
  const sliced = applyEdits(code, edits);
  try {
    parseSource(sliced, node.file);
  } catch {
    throw new Skip(`the sliced source did not parse.`, lineOf(fn.node));
  }
  return { code: sliced, component, line: lineOf(fn.node), lifted, dropped, notes };
}

/** `(s) => s.user.name` as ['user', 'name']; null for any other selector. */
function selectorPath(selector: t.Node): string[] | null {
  if (!t.isArrowFunctionExpression(selector) || selector.params.length !== 1 || !t.isIdentifier(selector.params[0])) return null;
  const param = selector.params[0].name;
  const path: string[] = [];
  let e: t.Node = selector.body;
  while (t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.property)) {
    path.unshift(e.property.name);
    e = e.object;
  }
  return t.isIdentifier(e) && e.name === param && path.length ? path : null;
}

/** The declaration of an export of a store module: `export const useX = create<State>()(…)` (zustand), or null. */
function storeDeclaration(mod: t.File, exported: string): { stateType: number | null } | null {
  const factories = new Set<string>();
  for (const stmt of mod.program.body) {
    if (!t.isImportDeclaration(stmt) || stmt.importKind === 'type') continue;
    const names = STORE_FACTORIES[stmt.source.value];
    if (!names) continue;
    for (const s of stmt.specifiers) {
      if (t.isImportSpecifier(s) && names.has(t.isIdentifier(s.imported) ? s.imported.name : s.imported.value)) factories.add(s.local.name);
    }
  }
  if (!factories.size) return null;
  let local = exported;
  if (exported === 'default') {
    const d = mod.program.body.find((s): s is t.ExportDefaultDeclaration => t.isExportDefaultDeclaration(s));
    if (!d || !t.isIdentifier(d.declaration)) return null;
    local = d.declaration.name;
  }
  for (const stmt of mod.program.body) {
    const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (!t.isVariableDeclaration(decl)) continue;
    for (const d of decl.declarations) {
      if (!t.isIdentifier(d.id) || d.id.name !== local || !t.isCallExpression(d.init)) continue;
      // create(fn), create<State>(fn), create<State>()(fn)
      const outer = d.init;
      const inner = t.isCallExpression(outer.callee) ? outer.callee : outer;
      if (!t.isIdentifier(inner.callee) || !factories.has(inner.callee.name)) return null;
      const arg = inner.typeParameters?.params[0];
      return { stateType: arg?.start ?? null };
    }
  }
  // `export { useX }` of a local declared above is found by the loop (the declaration need not be exported in place)
  return null;
}

function importedName(decl: t.ImportDeclaration, local: string): string | null {
  for (const s of decl.specifiers) if (s.local.name === local && t.isImportSpecifier(s)) return t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
  return null;
}

function relPath(from: string, to: string): string {
  const r = toPosix(relative(dirname(from), to)).replace(/\.(tsx|ts|jsx|js)$/, '');
  return r.startsWith('.') ? r : `./${r}`;
}

/** A top-level component: a capitalised function declaration (exported or not) or `const Name = (…) => {…}`. */
function componentFunction(stmt: NodePath<t.Statement>): NodePath<t.Function> | null {
  let target: NodePath = stmt;
  if (stmt.isExportNamedDeclaration() || stmt.isExportDefaultDeclaration()) {
    const d = stmt.get('declaration');
    if (Array.isArray(d) || !d.node) return null;
    target = d as NodePath;
  }
  if (target.isFunctionDeclaration()) return /^[A-Z]/.test(target.node.id?.name ?? (stmt.isExportDefaultDeclaration() ? 'Default' : '')) ? target : null;
  if (target.isVariableDeclaration() && target.node.declarations.length === 1) {
    const d = target.get('declarations')[0];
    const init = d?.get('init');
    if (d && t.isIdentifier(d.node.id) && /^[A-Z]/.test(d.node.id.name) && init && !Array.isArray(init) && (init.isArrowFunctionExpression() || init.isFunctionExpression())) return init as NodePath<t.Function>;
  }
  return null;
}

function functionName(fn: NodePath<t.Function>): string {
  if (t.isFunctionDeclaration(fn.node) && fn.node.id) return fn.node.id.name;
  const parent = fn.parentPath?.node;
  if (parent && t.isVariableDeclarator(parent) && t.isIdentifier(parent.id)) return parent.id.name;
  return 'Component';
}

function referencedIn(prog: NodePath<t.Program>, local: string, fn: NodePath<t.Function>): boolean {
  return (prog.scope.getBinding(local)?.referencePaths ?? []).some((r) => !!r.findParent((p) => p === fn));
}

/** Adds the lifted props to the component's first parameter and to its props type, on the lines they are written on. */
function addProps(fn: NodePath<t.Function>, code: string, lifted: LiftedProp[], edits: Edit[]): void {
  const members = lifted.map((p) => `${p.name}: ${p.type};`).join(' ');
  const names = lifted.map((p) => p.name).join(', ');
  const param = fn.node.params[0];
  const name = functionName(fn);
  if (!param) {
    // `function Page() {`: the parameter list is empty
    const from = t.isFunctionDeclaration(fn.node) && fn.node.id ? (fn.node.typeParameters?.end ?? fn.node.id.end ?? 0) : (fn.node.start ?? 0);
    const open = code.indexOf('(', from);
    if (open < 0) throw new Skip(`${name}'s parameter list was not found.`, lineOf(fn.node));
    edits.push({ start: open + 1, end: open + 1, text: `{ ${names} }: { ${members} }` });
    return;
  }
  if (!t.isObjectPattern(param)) throw new Skip(`${name} reads its props as one object (${t.isIdentifier(param) ? param.name : 'a pattern'}); only destructured props (\`{ a, b }: Props\`) take lifted props.`, lineOf(param));
  if (param.properties.some((p) => t.isRestElement(p))) throw new Skip(`${name} gathers its other props with a rest element; lifted props would land in it.`, lineOf(param));
  const last = param.properties[param.properties.length - 1];
  if (last) edits.push({ start: last.end ?? 0, end: last.end ?? 0, text: `, ${names}` });
  else {
    const open = code.indexOf('{', param.start ?? 0);
    edits.push({ start: open + 1, end: open + 1, text: ` ${names} ` });
  }
  const annotation = t.isTSTypeAnnotation(param.typeAnnotation) ? param.typeAnnotation.typeAnnotation : null;
  if (!annotation) throw new Skip(`${name}'s props have no type annotation for the lifted props' types.`, lineOf(param));
  let body: t.Node | null = null;
  if (t.isTSTypeLiteral(annotation)) body = annotation;
  else if (t.isTSTypeReference(annotation) && t.isIdentifier(annotation.typeName) && !annotation.typeParameters) {
    const typeName = annotation.typeName.name;
    const program = fn.findParent((p) => p.isProgram())?.node;
    for (const stmt of t.isProgram(program) ? program.body : []) {
      const d = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
      if (t.isTSInterfaceDeclaration(d) && d.id.name === typeName && !d.extends?.length && !d.typeParameters) body = d.body;
      if (t.isTSTypeAliasDeclaration(d) && d.id.name === typeName && t.isTSTypeLiteral(d.typeAnnotation) && !d.typeParameters) body = d.typeAnnotation;
    }
  }
  if (!body) throw new Skip(`${name}'s props type is not a type literal or an interface of this file, so the lifted props have no place to be declared.`, lineOf(param));
  const close = (body.end ?? 0) - 1;
  let i = close - 1;
  while (i > 0 && /\s/.test(code[i] ?? '')) i--;
  const sep = code[i] === ';' || code[i] === ',' || code[i] === '{' ? '' : ';';
  edits.push({ start: i + 1, end: i + 1, text: `${sep} ${members}` });
}

function applyEdits(code: string, edits: Edit[]): string {
  // an edit inside a blanked range (a rename inside a removed declaration) goes with it
  const blanks = edits.filter((e) => e.end > e.start && /^\s*$/.test(e.text) && e.text.length === e.end - e.start);
  const kept = edits.filter((e) => blanks.includes(e) || !blanks.some((b) => e.start >= b.start && e.end <= b.end));
  const sorted = [...kept].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = code;
  let floor = Number.POSITIVE_INFINITY;
  for (const e of sorted) {
    if (e.end > floor) throw new Skip('two edits of the slice overlap.');
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    floor = e.start;
  }
  return out;
}
