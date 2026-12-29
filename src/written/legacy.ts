import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { componentFunction } from '../targets/native/elements/shows.js';
import { changed, type Change } from './changes.js';

/**
 * What React 19 no longer asks a component for, and an app of React Native has 19: `Button.defaultProps = { size: 'md' }`
 * of a function becomes a default where the prop is taken, unless the project has React 19 itself, which leaves it out as
 * well. `propTypes` are looked at by no React that is left, so they go, and `prop-types` with them.
 */
export function legacyOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  if (!nodes.some(({ code }) => /\bdefaultProps\b|\bpropTypes\b/.test(code))) return null;
  const keeps = reactOf(project.root) >= 19;
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    if (node.css || node.data || !/\bdefaultProps\b|\bpropTypes\b/.test(node.code)) return node;
    const next = written(node.code, node.file, keeps);
    if (next === null) return node;
    any = true;
    rewritten.set(node.file, next);
    return { ...node, code: next };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

/** The major version of React a project has installed, or 18 where nobody can tell: one that writes these has not moved on. */
function reactOf(root: string): number {
  for (let dir = root; ; dir = dirname(dir)) {
    const file = join(dir, 'node_modules', 'react', 'package.json');
    if (existsSync(file)) return Number.parseInt(String((JSON.parse(readFileSync(file, 'utf8')) as { version?: string }).version), 10) || 18;
    if (dirname(dir) === dir) return 18;
  }
}

const spanOf = ({ start, end }: t.Node): { start: number; end: number } => ({ start: start ?? 0, end: end ?? 0 });

function written(code: string, file: string, keeps: boolean): string | null {
  const { program } = parseSource(code, file);
  const changes: Change[] = [];
  const functions = new Map<string, t.Function>();
  for (const statement of program.body) {
    const own = t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement) ? statement.declaration : statement;
    if (t.isFunctionDeclaration(own) && own.id) functions.set(own.id.name, own);
    if (t.isVariableDeclaration(own)) for (const { id, init } of own.declarations) {
      const fn = t.isIdentifier(id) && init ? componentFunction(init) : null;
      if (fn && t.isIdentifier(id) && !t.isClassMethod(fn)) functions.set(id.name, fn);
    }
    if (t.isClassDeclaration(own)) for (const member of own.body.body) if (t.isClassProperty(member, { static: true }) && t.isIdentifier(member.key, { name: 'propTypes' })) changes.push({ ...spanOf(member), text: '' });
  }
  for (const statement of program.body) {
    const set = t.isExpressionStatement(statement) ? statement.expression : null;
    if (!t.isAssignmentExpression(set, { operator: '=' }) || !t.isMemberExpression(set.left) || !t.isIdentifier(set.left.object)) continue;
    if (t.isIdentifier(set.left.property, { name: 'propTypes' })) changes.push({ ...spanOf(statement), text: '' });
    if (keeps || !t.isIdentifier(set.left.property, { name: 'defaultProps' })) continue;
    const fn = functions.get(set.left.object.name);
    const made = fn && t.isObjectExpression(set.right) ? withDefaults(code, fn, set.right) : null;
    if (made) changes.push(...made, { ...spanOf(statement), text: '' });
  }
  if (!changes.length) return null;
  // a package that nothing else asks for goes with what asked for it
  const isLeft = (name: string): boolean => {
    let found = false;
    t.traverseFast(program, (node) => {
      if (t.isIdentifier(node, { name }) && !changes.some(({ start, end }) => (node.start ?? 0) >= start && (node.end ?? 0) <= end)) found = true;
    });
    return found;
  };
  for (const statement of program.body) {
    if (!t.isImportDeclaration(statement) || statement.source.value !== 'prop-types') continue;
    const names = statement.specifiers.map((one) => one.local.name);
    statement.specifiers = [];
    if (!names.some(isLeft)) changes.push({ ...spanOf(statement), text: '' });
  }
  return changed(code, changes);
}

/** The defaults where a component takes its props; null when they cannot be read. */
function withDefaults(code: string, fn: t.Function, defaults: t.ObjectExpression): Change[] | null {
  const said = new Map<string, string>();
  for (const one of defaults.properties) {
    const key = t.isObjectProperty(one) && !one.computed ? (t.isIdentifier(one.key) ? one.key.name : t.isStringLiteral(one.key) ? one.key.value : null) : null;
    if (key === null || !t.isObjectProperty(one)) return null;
    said.set(key, code.slice(one.value.start ?? 0, one.value.end ?? 0));
  }
  const [param] = fn.params;
  if (!said.size || !param) return [];
  const pattern = t.isObjectPattern(param) ? param : null;
  const taken = new Map(pattern?.properties.flatMap((one) => (t.isObjectProperty(one) && t.isIdentifier(one.key) ? [[one.key.name, one] as const] : [])) ?? []);
  const hasRest = !!pattern?.properties.some((one) => t.isRestElement(one));
  if (pattern && [...said.keys()].every((key) => taken.has(key) || !hasRest)) {
    return [...said].flatMap(([key, value]): Change[] => {
      const one = taken.get(key);
      // a default of its own never counted: React gave it this one before it was called
      if (!one) return [];
      const local = t.isAssignmentPattern(one.value) ? one.value.left : one.value;
      return [{ ...spanOf(one), text: `${t.isIdentifier(local, { name: key }) ? key : `${key}: ${code.slice(local.start ?? 0, local.end ?? 0)}`} = ${value}` }];
    });
  }
  if (!t.isIdentifier(param) && !pattern) return null;
  // `props` as a whole, or what is left of it: the defaults go in before anything is taken out
  const given = 'givenProps';
  const target = pattern ?? (param as t.Identifier);
  const type = target.typeAnnotation ? code.slice(target.typeAnnotation.start ?? 0, target.typeAnnotation.end ?? 0) : '';
  const name = code.slice(target.start ?? 0, target.typeAnnotation?.start ?? target.end ?? 0);
  const line = `const ${name} = { ...${given}, ${[...said].map(([key, value]) => `${JSON.stringify(key)}: ${given}[${JSON.stringify(key)}] === undefined ? ${value} : ${given}[${JSON.stringify(key)}]`).join(', ')} };`;
  const body = fn.body;
  const start = body.start ?? 0;
  const bare = !t.isBlockStatement(body);
  // `(props) => <p/>` in brackets: the brackets are not in the node
  const [from, to] = bare ? [code.lastIndexOf('=>', start) + 2, Math.max(body.end ?? 0, fn.end ?? 0)] : [start + 1, start + 1];
  return [
    { ...spanOf(target), text: `${given}${type}` },
    bare ? { start: from, end: to, text: ` { ${line} return (${code.slice(from, to)}); }` } : { start: from, end: to, text: ` ${line}` },
  ];
}
