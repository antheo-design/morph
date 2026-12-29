import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';
import { bare } from './css-text.js';

/**
 * Elements whose tag is a value of the component.
 *
 *     const Tag = multiline ? 'textarea' : 'input';      const Tag = multiline ? 'textarea' : 'input';
 *     <Tag value={text} onChange={write} />              {Tag === 'textarea' ? <textarea … /> : <input … />}
 *
 * A form field is more than an element with attributes (what its value is, when it says that it changed), and the targets
 * know a field by its tag. And a value named `Component` gets another name: Vue, Svelte and Angular have types of it.
 */
export function tagsOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    if (node.css || node.data) return node;
    const named = /<Component\b/.test(node.code) ? changed(node.code, otherName(node.code, node.file)) : node.code;
    const code = /['"](?:input|textarea|select)['"]/.test(named) ? changed(named, fieldsApart(named, node.file)) : named;
    if (code === node.code) return node;
    any = true;
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

const RESERVED = 'Component';

/** The changes that give what a function calls `Component` another name. */
function otherName(code: string, file: string): Change[] {
  const words = new Set(code.match(/[\w$]+/g));
  const name = ['Tag', 'TagName', 'ElementTag'].find((one) => !words.has(one)) ?? 'ComponentTag';
  const changes: Change[] = [];
  traverse(parseSource(code, file), {
    Scopable(path) {
      const { block } = path.scope;
      const binding = t.isProgram(block) ? undefined : path.scope.bindings[RESERVED];
      if (!binding) return;
      const at = (node: t.Node, parent: t.Node | null | undefined, grand?: t.Node | null): void => {
        const property = t.isObjectProperty(parent) ? parent : t.isAssignmentPattern(parent) && t.isObjectProperty(grand) ? grand : null;
        const start = node.start ?? 0;
        changes.push({ start, end: start + RESERVED.length, text: property?.shorthand ? `${RESERVED}: ${name}` : name });
      };
      const declared = binding.path.isIdentifier() ? binding.path : null;
      let around: { parent: t.Node | null; grand: t.Node | null } = { parent: declared?.parent ?? null, grand: declared?.parentPath?.parent ?? null };
      binding.path.traverse({
        Identifier(inner) {
          if (inner.node === binding.identifier) around = { parent: inner.parent, grand: inner.parentPath.parent };
        },
      });
      at(binding.identifier, around.parent, around.grand);
      for (const read of [...binding.referencePaths, ...binding.constantViolations.flatMap((path) => (path.isAssignmentExpression() ? [path.get('left') as NodePath] : []))]) at(read.node, read.parent, read.parentPath?.parent);
      // (Babel counts no closing tag among the reads)
      path.traverse({
        JSXClosingElement({ node, scope }) {
          if (t.isJSXIdentifier(node.name, { name: RESERVED }) && scope.getBinding(RESERVED) === binding) at(node.name, node);
        },
      });
    },
  });
  // (a scope within the scope reads the same binding: each place once)
  return [...new Map(changes.map((change) => [change.start, change])).values()];
}

/** The strings a choice is made of (`a ? 'x' : b ? 'y' : 'z'`), or null when it gives anything else. */
function choices(node: t.Expression): string[] | null {
  const at = bare(node);
  if (t.isStringLiteral(at)) return [at.value];
  if (!t.isConditionalExpression(at)) return null;
  const [one, other] = [choices(at.consequent), choices(at.alternate)];
  return one && other ? [...new Set([...one, ...other])] : null;
}

/** The changes that write an element that is one of several fields as each of them. */
function fieldsApart(code: string, file: string): Change[] {
  const changes: Change[] = [];
  traverse(parseSource(code, file), {
    JSXElement(path) {
      const { openingElement: opening } = path.node;
      if (!t.isJSXIdentifier(opening.name) || !opening.selfClosing) return;
      const { name } = opening.name;
      const declared = path.scope.getBinding(name)?.path.node;
      const tags = t.isVariableDeclarator(declared) && t.isIdentifier(declared.id) && declared.init && path.scope.getBinding(name)?.constant ? choices(declared.init) : null;
      if (!tags || tags.length < 2 || !tags.some((tag) => /^(?:input|textarea|select)$/.test(tag))) return;
      const [start, end] = [path.node.start ?? 0, path.node.end ?? 0];
      const as = (tag: string): string => `<${tag}${code.slice(opening.name.end ?? 0, end)}`;
      const written = tags.map((tag, i) => (i < tags.length - 1 ? `${name} === '${tag}' ? ${as(tag)} : ` : as(tag))).join('');
      const isChild = t.isJSXElement(path.parent) || t.isJSXFragment(path.parent);
      changes.push({ start, end, text: isChild ? `{${written}}` : `(${written})` });
      path.skip();
    },
  });
  return changes;
}
