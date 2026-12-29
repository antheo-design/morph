import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { TypeOracle } from '../ir/oracle.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';
import { importsFrom } from './exports.js';

/**
 *     const add = (n: number) => n + 1;  setCount(add)     setCount((previous) => add(previous))
 *     onStep={(next) => setCount(next)}                    setCount((previous) => (typeof next === 'function' ? next(previous) : next))
 *
 * React calls a function it is given for a state with the state before. What a setter becomes elsewhere stores what it is
 * given, so a function that arrives under a name is called here, where its type says that it is or may be one.
 */
export function updatersOut(nodes: readonly GraphNode[], project: Project, typesOf: (project: Project, nodes: readonly GraphNode[]) => TypeOracle): { nodes: GraphNode[]; project: Project } | null {
  let oracle: TypeOracle | undefined;
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    if (node.css || node.data || !/\buseState\b/.test(node.code)) return node;
    const changes = given(node.code, node.file, (at) => (oracle ??= typesOf(project, nodes)).mayBeCalled(node.file, at.loc));
    if (!changes.length) return node;
    any = true;
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

const PLAIN = new Set(['TSStringKeyword', 'TSNumberKeyword', 'TSBooleanKeyword', 'TSLiteralType', 'TSArrayType', 'TSTypeLiteral']);

/** Whether a name is a type parameter of a function around a place (`function useBox<T>`). */
function isTypeParameter(name: string, at: Scope): boolean {
  for (let scope: Scope | undefined = at; scope; scope = scope.parent as Scope | undefined) {
    const { block } = scope;
    if (t.isFunction(block) && t.isTSTypeParameterDeclaration(block.typeParameters) && block.typeParameters.params.some((p) => (typeof p.name === 'string' ? p.name : (p.name as t.Identifier).name) === name)) return true;
  }
  return false;
}

function given(code: string, file: string, mayBeCalled: (at: t.Expression) => boolean): Change[] {
  const changes: Change[] = [];
  const ast = parseSource(code, file);
  const react = importsFrom(ast.program, 'react');
  const isState = (call: t.Node | null | undefined): boolean => t.isCallExpression(call) && (t.isIdentifier(call.callee) ? react.get(call.callee.name) === 'useState' : t.isMemberExpression(call.callee) && t.isIdentifier(call.callee.property, { name: 'useState' }));
  traverse(ast, {
    CallExpression({ node: call, scope }) {
      const [value] = call.arguments;
      if (!t.isIdentifier(call.callee) || !t.isIdentifier(value) || call.arguments.length !== 1) return;
      const setter = scope.getBinding(call.callee.name)?.path.node;
      if (!t.isVariableDeclarator(setter) || !t.isArrayPattern(setter.id) || !t.isIdentifier(setter.id.elements[1], { name: call.callee.name }) || !isState(setter.init)) return;
      const binding = scope.getBinding(value.name);
      const declared = binding?.path.node;
      const isFunction = t.isFunctionDeclaration(declared) || (t.isVariableDeclarator(declared) && t.isIdentifier(declared.id) && t.isFunction(declared.init));
      const previous = scope.hasBinding('previous') || value.name === 'previous' ? 'prior' : 'previous';
      if (isFunction) {
        changes.push({ start: value.start ?? 0, end: value.end ?? 0, text: `(${previous}) => ${value.name}(${previous})` });
        return;
      }
      const type = binding?.identifier.typeAnnotation;
      if (binding?.kind !== 'param' || (t.isTSTypeAnnotation(type) && PLAIN.has(type.typeAnnotation.type)) || !mayBeCalled(value)) return;
      const [called, held] = apart(t.isTSTypeAnnotation(type) ? type.typeAnnotation : null, scope, code) ?? [value.name, value.name];
      changes.push({ start: value.start ?? 0, end: value.end ?? 0, text: `(${previous}) => (typeof ${value.name} === 'function' ? ${called}(${previous}) : ${held})` });

      /** `next: T | ((was: T) => T)`: a `T` may be a function itself, so TypeScript sees both after the test and can call neither. */
      function apart(written: t.TSType | null, at: Scope, source: string): [string, string] | null {
        const parts = t.isTSUnionType(written) ? written.types.map((p) => (t.isTSParenthesizedType(p) ? p.typeAnnotation : p)) : [];
        const fn = parts.find((p) => t.isTSFunctionType(p));
        const others = parts.filter((p) => p !== fn);
        const open = others.some((p) => t.isTSTypeReference(p) && t.isIdentifier(p.typeName) && isTypeParameter(p.typeName.name, at));
        if (!fn || !open) return null;
        const text = (p: t.TSType): string => source.slice(p.start ?? 0, p.end ?? 0);
        const name = t.isIdentifier(value) ? value.name : '';
        return [`(${name} as ${text(fn)})`, `(${name} as ${others.map(text).join(' | ')})`];
      }
    },
  });
  return changes;
}
