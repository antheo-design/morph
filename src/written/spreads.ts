import type { Binding, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import { REACT_HOOKS } from '../ir/lower.js';
import type { TypeOracle } from '../ir/oracle.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';

/**
 * `return { ...state, reload }`: what a hook gives is known by name to the components that take it, so the values that are
 * spread are written out with the names their type has: `return { data: state.data, error: state.error, reload }`. So is
 * the whole result of another hook (`const list = useList(); return list`).
 */
export function spreadsOut(nodes: readonly GraphNode[], project: Project, typesOf: (project: Project, nodes: readonly GraphNode[]) => TypeOracle): { nodes: GraphNode[]; project: Project } | null {
  const found = nodes.flatMap((node) => (node.css || node.data ? [] : returnedBy(node.code, node.file).map((given) => ({ node, given }))));
  if (!found.length) return null;
  const oracle = typesOf(project, nodes);
  const rewritten = new Map(project.rewritten);
  const changes = new Map<GraphNode, Change[]>();
  for (const { node, given } of found) {
    const text = byName(t.isObjectExpression(given) ? given.properties : [t.spreadElement(given)], node.code, (spread) => oracle.membersOf(node.file, spread.argument.loc));
    if (text !== null) changes.set(node, [...(changes.get(node) ?? []), { start: given.start ?? 0, end: given.end ?? 0, text }]);
  }
  if (!changes.size) return null;
  const out = nodes.map((node) => {
    const own = changes.get(node);
    if (!own) return node;
    const code = changed(node.code, own);
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return { nodes: out, project: { ...project, rewritten } };
}

/** The objects with a spread in them that the hooks of a file return, and the names of what another hook gave. */
function returnedBy(code: string, file: string): (t.ObjectExpression | t.Identifier)[] {
  if (!/\buse[A-Z]/.test(code)) return [];
  const out: (t.ObjectExpression | t.Identifier)[] = [];
  const add = (value: t.Node | null | undefined, scope: Scope): void => {
    const given = t.isTSAsExpression(value) || t.isTSSatisfiesExpression(value) || t.isParenthesizedExpression(value) ? value.expression : value;
    if (t.isObjectExpression(given) ? given.properties.some((p) => t.isSpreadElement(p)) : t.isIdentifier(given) && isHookResult(scope.getBinding(given.name))) out.push(given as t.ObjectExpression | t.Identifier);
  };
  traverse(parseSource(code, file), {
    Function(path) {
      const { node, parent } = path;
      const id = t.isFunctionDeclaration(node) ? node.id : t.isVariableDeclarator(parent) ? parent.id : null;
      if (!t.isIdentifier(id) || !/^use[A-Z]/.test(id.name)) return;
      if (!t.isBlockStatement(node.body)) return add(node.body, path.scope);
      path.traverse({ Function: (inner) => inner.skip(), ReturnStatement: (said) => add(said.node.argument, said.scope) });
    },
  });
  return out;
}

/** `const list = useList(items)`: a name for all that a hook of the project gives. */
function isHookResult(binding: Binding | undefined): boolean {
  const declared = binding?.path.node;
  return binding?.kind === 'const' && t.isVariableDeclarator(declared) && t.isIdentifier(declared.id) && t.isCallExpression(declared.init) && t.isIdentifier(declared.init.callee) && /^use[A-Z]/.test(declared.init.callee.name) && !REACT_HOOKS.has(declared.init.callee.name);
}

const isPlainRead = (e: t.Node): boolean => t.isIdentifier(e) || (t.isMemberExpression(e) && !e.computed && isPlainRead(e.object));

/** An object with every member under its own name; null when a spread cannot be told apart. */
function byName(properties: t.ObjectExpression['properties'], code: string, namesOf: (spread: t.SpreadElement) => ReadonlyMap<string, boolean> | null): string | null {
  const members = new Map<string, string>();
  const textOf = (node: t.Node): string => code.slice(node.start ?? 0, node.end ?? 0);
  for (const p of properties) {
    if (!t.isSpreadElement(p)) {
      if (p.computed || !t.isIdentifier(p.key)) return null;
      members.delete(p.key.name);
      members.set(p.key.name, textOf(p));
      continue;
    }
    const names = isPlainRead(p.argument) ? namesOf(p) : null;
    if (!names) return null;
    for (const [name, isOptional] of names) {
      // one that may be missing leaves what stood there before
      if (!t.isValidIdentifier(name) || (isOptional && members.has(name))) return null;
      members.delete(name);
      members.set(name, `${name}: ${textOf(p.argument)}.${name}`);
    }
  }
  return `{ ${[...members.values()].join(', ')} }`;
}
