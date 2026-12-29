import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { TypeOracle } from '../ir/oracle.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';
import { declaredIn, nameOf } from './exports.js';

/** More members than this and it is no longer clearer to write them one by one. */
const FEW = 8;
const FIELDS = new Set(['input', 'textarea', 'select']);

/**
 *     <Field label="Email" {...form.field('email')} />
 *     <Field label="Email" name={form.field('email').name} value={…} onChange={form.field('email').onChange} />
 *
 * An object spread on a form field, or on a component that passes what it does not know on to an element, holds handlers
 * and a value under React's names. Written one by one each gets the name and the treatment the target has for it, and the
 * field is known to be one that the component holds the value of.
 */
export function attributesOut(nodes: readonly GraphNode[], project: Project, typesOf: (project: Project, nodes: readonly GraphNode[]) => TypeOracle): { nodes: GraphNode[]; project: Project } | null {
  const isAsked = (node: GraphNode): boolean => !node.css && !node.data && /\{\s*\.\.\.[^}]/.test(node.code);
  if (!nodes.some(isAsked)) return null;
  const programs = new Map<string, t.Program | null>();
  const programOf = (file: string): t.Program | null => {
    if (!programs.has(file)) {
      const node = nodes.find((one) => one.file === file && !one.css && !one.data);
      programs.set(file, node ? parseSource(node.code, file).program : null);
    }
    return programs.get(file) ?? null;
  };
  let oracle: TypeOracle | undefined;
  const rewritten = new Map(project.rewritten);
  const codes = new Map<GraphNode, string>();
  for (const node of nodes.filter(isAsked)) {
    const changes: Change[] = [];
    const ast = parseSource(node.code, node.file);
    traverse(ast, {
      JSXOpeningElement({ node: element }: NodePath<t.JSXOpeningElement>) {
        const { name: tag, attributes } = element;
        const spreads = attributes.filter((a): a is t.JSXSpreadAttribute => t.isJSXSpreadAttribute(a));
        if (!spreads.length || !t.isJSXIdentifier(tag)) return;
        const known = FIELDS.has(tag.name) ? new Set<string>() : /^[A-Z]/.test(tag.name) ? knownProps(tag.name, node.file, programOf, project) : null;
        if (!known) return;
        for (const spread of spreads) {
          if (!isRead(spread.argument)) continue;
          const members = (oracle ??= typesOf(project, nodes)).membersOf(node.file, spread.argument.loc);
          if (!members || members.size > FEW || ![...members.keys()].some((name) => !known.has(name))) continue;
          changes.push(...(oneByOne(spread, element, members, known, node.code) ?? []));
        }
      },
    });
    if (!changes.length) continue;
    const code = changed(node.code, changes);
    codes.set(node, code);
    rewritten.set(node.file, code);
  }
  if (!codes.size) return null;
  return { nodes: nodes.map((node) => (codes.has(node) ? { ...node, code: codes.get(node)! } : node)), project: { ...project, rewritten } };
}

/** What can be asked for once for each member: a name, a member of one, what a function of the component gives for plain values. */
const isRead = (e: t.Node): boolean =>
  t.isIdentifier(e) ||
  (t.isMemberExpression(e) && isRead(e.object) && (!e.computed || isRead(e.property) || t.isLiteral(e.property))) ||
  (t.isCallExpression(e) && isRead(e.callee) && !/^use[A-Z]/.test(t.isIdentifier(e.callee) ? e.callee.name : '') && e.arguments.every((arg) => isRead(arg) || (t.isLiteral(arg) && !t.isTemplateLiteral(arg))));

/** The changes that write a spread as attributes; null when what stands beside it cannot be told apart from it. */
function oneByOne(spread: t.JSXSpreadAttribute, element: t.JSXOpeningElement, members: ReadonlyMap<string, boolean>, known: ReadonlySet<string>, code: string): Change[] | null {
  const at = element.attributes.indexOf(spread);
  const named = (attributes: typeof element.attributes): Map<string, t.JSXAttribute> => new Map(attributes.flatMap((a) => (t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) ? [[a.name.name, a]] : [])));
  const before = named(element.attributes.slice(0, at));
  const after = named(element.attributes.slice(at + 1));
  const changes: Change[] = [];
  const texts: string[] = [];
  const of = code.slice(spread.argument.start ?? 0, spread.argument.end ?? 0).replace(/\s*\n\s*/g, ' ');
  for (const [name, isOptional] of members) {
    if (!/^[A-Za-z_][\w-]*$/.test(name) || name === 'key' || name === 'ref' || name === 'children') return null;
    if (after.has(name)) continue;
    const earlier = before.get(name);
    // one that may be missing leaves what stood there before, here and where a component passes it on
    if (isOptional && (earlier || !known.has(name))) return null;
    if (earlier) changes.push({ start: earlier.start ?? 0, end: earlier.end ?? 0, text: '' });
    texts.push(`${name}={${of}${name.includes('-') ? `['${name}']` : `.${name}`}}`);
  }
  // another object spread before it may hold any of these
  if (element.attributes.slice(0, at).some((a) => t.isJSXSpreadAttribute(a)) && [...members.values()].some(Boolean)) return null;
  return [...changes, { start: spread.start ?? 0, end: spread.end ?? 0, text: texts.join(' ') }];
}

/** The props a component of the project takes by name, when it passes all others on; null for any other component. */
function knownProps(tag: string, file: string, programOf: (file: string) => t.Program | null, project: Project): Set<string> | null {
  let at: { file: string; name: string } | null = { file, name: tag };
  for (const s of programOf(file)?.body ?? []) {
    const one = t.isImportDeclaration(s) ? s.specifiers.find((x) => x.local.name === tag) : undefined;
    if (!one || !t.isImportDeclaration(s)) continue;
    const from = resolveLocal(file, s.source.value, project);
    at = from && !t.isImportNamespaceSpecifier(one) ? declaredIn(from, t.isImportSpecifier(one) ? nameOf(one.imported) : 'default', programOf, project) : null;
  }
  const program = at && programOf(at.file);
  const fn = program && at ? functionNamed(program, at.name) : null;
  const [props] = fn?.params ?? [];
  if (!t.isObjectPattern(props) || !props.properties.some((p) => t.isRestElement(p))) return null;
  return new Set(props.properties.flatMap((p) => (t.isObjectProperty(p) && !p.computed ? [t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : ''] : [])));
}

/** The function a module gives a name, in `memo` and `forwardRef` too. */
function functionNamed(program: t.Program, name: string): t.Function | null {
  const functionIn = (node: t.Node | null | undefined): t.Function | null => (t.isFunction(node) ? node : t.isCallExpression(node) ? functionIn(node.arguments[0]) : null);
  for (const s of program.body) {
    const declared = t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s) ? s.declaration : s;
    if (t.isFunctionDeclaration(declared) && (declared.id?.name === name || (name === 'default' && t.isExportDefaultDeclaration(s)))) return declared;
    if (t.isVariableDeclaration(declared)) for (const { id, init } of declared.declarations) if (t.isIdentifier(id, { name })) return functionIn(init);
    if (name === 'default' && t.isExportDefaultDeclaration(s)) return t.isIdentifier(s.declaration) ? functionNamed(program, s.declaration.name) : functionIn(s.declaration);
  }
  return null;
}
