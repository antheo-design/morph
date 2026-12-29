import { posix, resolve } from 'node:path';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import { kebabCase } from '../ir/style.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';

/**
 * An enum of a component's file in a file of its own: Svelte reads the TypeScript of a component by taking the types away,
 * and an enum is more than a type.
 *
 *     enum Status { Open = 'open' }      import { Status } from './status';
 *
 * (One declared in several parts goes there whole.)
 */
export function enumsOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  const taken = new Set(nodes.map((node) => node.rel.replace(/\.\w+$/, '')));
  const added: GraphNode[] = [];
  const out = nodes.map((node) => {
    if (node.css || node.data || !node.file.endsWith('x') || !/\benum\b/.test(node.code)) return node;
    const changes: Change[] = [];
    const deps = [...node.deps];
    const enums = new Map<string, { s: t.Statement; declared: t.TSEnumDeclaration }[]>();
    for (const s of parseSource(node.code, node.file).program.body) {
      const declared = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isTSEnumDeclaration(declared)) enums.set(declared.id.name, [...(enums.get(declared.id.name) ?? []), { s, declared }]);
    }
    for (const [name, parts] of enums) {
      if (parts.some(({ declared }) => declared.declare || !isWhole(declared))) continue;
      const base = posix.join(posix.dirname(node.rel), kebabCase(name).replace(/^-/, ''));
      let path = base;
      for (let n = 2; taken.has(path); n++) path = `${base}-${n}`;
      taken.add(path);
      const file = resolve(project.root, `${path}.ts`);
      const code = parts.map(({ declared }) => `export ${node.code.slice(declared.start ?? 0, declared.end ?? 0)}\n`).join('');
      added.push({ file, rel: `${path}.ts`, code, deps: [], css: false });
      rewritten.set(file, code);
      deps.push(file);
      const isExported = parts.some(({ s, declared }) => s !== declared);
      parts.forEach(({ s }, i) => changes.push({ start: s.start ?? 0, end: s.end ?? 0, text: i ? '' : `import { ${name} } from './${posix.basename(path)}';${isExported ? ` export { ${name} };` : ''}` }));
    }
    if (!changes.length) return node;
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    return { ...node, code, deps };
  });
  return added.length ? { nodes: [...added, ...out], project: { ...project, rewritten } } : null;
}

/** Whether an enum reads nothing but its own members. */
function isWhole(node: t.TSEnumDeclaration): boolean {
  const own = new Set([node.id.name, ...node.members.map((m) => (t.isIdentifier(m.id) ? m.id.name : m.id.value))]);
  let isOwn = true;
  for (const { initializer } of node.members) if (initializer) t.traverseFast(initializer, (n) => void (t.isIdentifier(n) && !own.has(n.name) && (isOwn = false)));
  return isOwn;
}
