import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import { isDrawn } from '../ir/lower.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';

/**
 * Patterns inside patterns, taken apart one at a time: a prop of the output is a name, and so is a value it derives.
 *
 *     function Row({ user: { name, tags: [first] } }) { … }      function Row({ user }) { const { name, tags } = user; const [first] = tags; … }
 */
export function patternsOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    if (node.css || node.data || !/:\s*[{[]/.test(node.code)) return node;
    const changes = takenApart(node.code, node.file);
    if (!changes.length) return node;
    any = true;
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

type Pattern = t.ObjectPattern | t.ArrayPattern;
const isPattern = (node: t.Node | null | undefined): node is Pattern => t.isObjectPattern(node) || t.isArrayPattern(node);

function takenApart(code: string, file: string): Change[] {
  const changes: Change[] = [];
  traverse(parseSource(code, file), {
    Function(path) {
      const { node } = path;
      if (!holdsState(path)) return;
      const [props] = node.params;
      const first: string[] = [];
      if (isDrawn(node) && t.isObjectPattern(props)) first.push(...apart(props, code, path.scope, changes));
      const { body } = node;
      if (t.isBlockStatement(body)) {
        if (first.length) changes.push(at((body.start ?? 0) + 1, ` ${first.join(' ')}`));
        for (const s of body.body) {
          const [only] = t.isVariableDeclaration(s, { kind: 'const' }) && s.declarations.length === 1 ? s.declarations : [];
          // (what a hook gives back is known by its places: `const [state, { set }] = useStore()`)
          if (!only || !t.isObjectPattern(only.id) || callsHook(only.init)) continue;
          const after = apart(only.id, code, path.scope, changes);
          if (after.length) changes.push(at(s.end ?? 0, ` ${after.join(' ')}`));
        }
      } else if (first.length) {
        // (the parentheses around what an arrow gives back are not the expression's own)
        const start = (body.extra?.parenStart as number | undefined) ?? body.start ?? 0;
        changes.push(at(start, `{ ${first.join(' ')} return `), at(node.end ?? 0, '; }'));
      }
    },
  });
  return changes;
}

const at = (place: number, text: string): Change => ({ start: place, end: place, text });
const callsHook = (init: t.Node | null | undefined): boolean => t.isCallExpression(init) && /^use[A-Z]/.test(t.isIdentifier(init.callee) ? init.callee.name : t.isMemberExpression(init.callee) && t.isIdentifier(init.callee.property) ? init.callee.property.name : '');

/** Whether a function is a component or a hook, by the name it has. */
function holdsState(path: NodePath<t.Function>): boolean {
  let holder: NodePath | null = path.parentPath;
  while (holder?.isCallExpression()) holder = holder.parentPath;
  const { node } = path;
  const id = (t.isFunctionDeclaration(node) || t.isFunctionExpression(node)) && node.id ? node.id : holder?.isVariableDeclarator() ? holder.node.id : null;
  return t.isIdentifier(id) ? /^(?:[A-Z]|use[A-Z])/.test(id.name) : !!holder?.isExportDefaultDeclaration() && isDrawn(node);
}

/** Gives the patterns inside a pattern names, and says what takes those apart afterwards. */
function apart(pattern: Pattern, code: string, scope: Scope, changes: Change[]): string[] {
  const after: string[] = [];
  const inner = (key: string, value: t.Node): void => {
    const left = t.isAssignmentPattern(value) ? value.left : value;
    if (!isPattern(left)) return;
    const name = scope.hasBinding(key) || scope.hasGlobal(key) ? scope.generateUid(key) : key;
    scope.addGlobal(t.identifier(name));
    const nested: Change[] = [];
    const deeper = apart(left, code, scope, nested);
    const text = changed(code.slice(left.start ?? 0, left.end ?? 0), nested.map((c) => ({ ...c, start: c.start - (left.start ?? 0), end: c.end - (left.start ?? 0) })));
    changes.push({ start: left.start ?? 0, end: left.end ?? 0, text: name });
    after.push(`const ${text.replace(/\s*\n\s*/g, ' ')} = ${name};`, ...deeper);
  };
  if (t.isObjectPattern(pattern)) {
    for (const p of pattern.properties) if (t.isObjectProperty(p)) inner(t.isIdentifier(p.key) && !p.computed ? p.key.name : 'part', p.value);
  } else for (const [i, one] of pattern.elements.entries()) if (one && !t.isRestElement(one)) inner(`part${i + 1}`, one);
  return after;
}
