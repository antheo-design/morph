import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import type { Diagnostic } from '../types.js';
import { changed, type Change } from './changes.js';
import { importedNames, importsFrom, nameOf } from './exports.js';

/**
 * Components that are loaded when they are first shown (`lazy`, `next/dynamic`) as components that are imported. What is
 * on the screen in the end is the same; what waits for them (`<Suspense fallback>`, `loading`) has nothing to wait for.
 *
 *     const Chart = lazy(() => import('./chart'));                                          import Chart from './chart';
 *     const Notes = dynamic(() => import('./notes').then((m) => m.Notes), { ssr: false });  import { Notes } from './notes';
 */
export function lazyOut(nodes: readonly GraphNode[], project: Project, diagnostics: Diagnostic[]): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    if (node.css || node.data || !/\bimport\s*\(/.test(node.code)) return node;
    const { changes, names } = imported(node.code, node.file);
    if (!changes.length) return node;
    any = true;
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    for (const { name, line } of names) diagnostics.push({ code: 'lazy', severity: 'info', message: `${name} is imported with the file that shows it, not loaded when it is first shown: no fallback shows, and the bundle is not split there.`, file: node.rel, line });
    return { ...node, code };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

function imported(code: string, file: string): { changes: Change[]; names: { name: string; line?: number }[] } {
  const ast = parseSource(code, file);
  const { program } = ast;
  const fromReact = importsFrom(program, 'react');
  const loaders = new Set([...fromReact].flatMap(([local, name]) => (name === 'lazy' ? [local] : [])));
  for (const [local, name] of importsFrom(program, 'next/dynamic')) if (name === 'default') loaders.add(local);
  const isLoader = (callee: t.Node): boolean => (t.isIdentifier(callee) ? loaders.has(callee.name) : t.isMemberExpression(callee) && t.isIdentifier(callee.object) && fromReact.get(callee.object.name) === 'default' && t.isIdentifier(callee.property, { name: 'lazy' }));
  const changes: Change[] = [];
  const names: { name: string; line?: number }[] = [];
  const own = importedNames(code, program);
  let left = false;
  traverse(ast, {
    CallExpression(path) {
      const { node } = path;
      if (!isLoader(node.callee)) return;
      const from = path.getFunctionParent() ? null : loadedBy(node.arguments[0]);
      if (!from) {
        left = true;
        return;
      }
      const line = node.loc?.start.line;
      const write = (name: string, at: t.Node, rest: string): void => {
        const text = from.name === 'default' ? name : `{ ${from.name === name ? name : `${from.name} as ${name}`} }`;
        changes.push({ start: at.start ?? 0, end: at.end ?? 0, text: `import ${text} from '${from.source}';${rest}` });
        names.push({ name, line });
      };
      const declared = path.parentPath.isVariableDeclarator() && t.isIdentifier(path.parentPath.node.id) ? path.parentPath : null;
      const list = declared?.parentPath.isVariableDeclaration() && declared.parentPath.node.declarations.length === 1 ? declared.parentPath : null;
      if (declared && list) {
        const { name } = declared.node.id as t.Identifier;
        const isOut = list.parentPath?.isExportNamedDeclaration();
        return write(name, isOut ? list.parent : list.node, isOut ? ` export { ${name} };` : '');
      }
      // one of several, in a table of pages: the name of the import stands where it was loaded
      const name = own.fresh(from.name === 'default' ? `${(/([\w-]+)(?:\.\w+)?$/.exec(from.source)?.[1] ?? 'Part').replace(/(?:^|-)(\w)/g, (_, c: string) => c.toUpperCase())}` : from.name);
      write(name, { ...t.identifier(name), start: 0, end: 0 }, ' ');
      changes.push({ start: node.start ?? 0, end: node.end ?? 0, text: name });
    },
  });
  // (`next/dynamic` is of no use to a file that loads nothing with it)
  if (changes.length && !left) for (const s of program.body) if (t.isImportDeclaration(s) && s.source.value === 'next/dynamic') changes.push({ start: s.start ?? 0, end: s.end ?? 0, text: '' });
  return { changes, names };
}

/** What a loader loads: `() => import('./x')`, one name of it, or an object with that name as its `default`. */
function loadedBy(fn: t.Node | undefined): { source: string; name: string } | null {
  if (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) return null;
  const { body } = fn;
  if (!t.isBlockStatement(body)) return fromPromise(body);
  const statements = body.body;
  const given = statements.at(-1);
  if (!t.isReturnStatement(given) || !given.argument) return null;
  if (statements.length === 1) return fromPromise(given.argument);
  // `const m = await import('./x'); return { default: m.Name };`
  const [only] = statements.length === 2 && t.isVariableDeclaration(statements[0]) ? statements[0].declarations : [];
  const source = only && t.isAwaitExpression(only.init) ? sourceOf(only.init.argument) : null;
  const name = source && only ? nameGiven(given.argument, only.id) : null;
  return source && name ? { source, name } : null;
}

const sourceOf = (node: t.Node): string | null => (t.isCallExpression(node) && t.isImport(node.callee) && t.isStringLiteral(node.arguments[0]) ? node.arguments[0].value : null);

function fromPromise(node: t.Expression): { source: string; name: string } | null {
  const whole = sourceOf(t.isAwaitExpression(node) ? node.argument : node);
  if (whole !== null) return { source: whole, name: 'default' };
  if (!t.isCallExpression(node) || !t.isMemberExpression(node.callee) || !t.isIdentifier(node.callee.property, { name: 'then' })) return null;
  const source = sourceOf(node.callee.object);
  const [then] = node.arguments;
  if (source === null || !t.isArrowFunctionExpression(then) || t.isBlockStatement(then.body)) return null;
  const name = nameGiven(then.body, then.params[0]);
  return name ? { source, name } : null;
}

/** `m.Name`, `{ default: m.Name }`, or `{ default: Name }` of a module taken apart. */
function nameGiven(node: t.Node, module: t.Node | undefined): string | null {
  if (t.isObjectExpression(node)) {
    const [only] = node.properties;
    return node.properties.length === 1 && t.isObjectProperty(only) && !only.computed && nameOf(only.key as t.Identifier) === 'default' ? nameGiven(only.value, module) : null;
  }
  if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(module) && t.isIdentifier(node.object, { name: module.name })) return t.isIdentifier(node.property) ? node.property.name : null;
  if (!t.isIdentifier(node)) return null;
  if (t.isIdentifier(module, { name: node.name })) return 'default';
  const said = t.isObjectPattern(module) ? module.properties.find((p) => t.isObjectProperty(p) && t.isIdentifier(p.value, { name: node.name })) : undefined;
  return t.isObjectProperty(said) && !said.computed ? nameOf(said.key as t.Identifier) : null;
}
