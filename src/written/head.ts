import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { changed, inOneLine, type Change } from './changes.js';
import { importedNames } from './exports.js';

/**
 * React 19 puts a `<title>`, `<meta>` or `<link>` that a component draws into the head of the page, wherever it stands.
 *
 *     <title>{`Inbox (${unread})`}</title>        useDocumentTitle(`Inbox (${unread})`)
 *     <meta name="description" content={about} />  createPortal(<meta … />, document.head)
 */
export function headOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    const changes = !node.css && !node.data && /<(?:title|meta|link)\b/.test(node.code) ? intoHead(node.code, node.file) : [];
    if (!changes.length) return node;
    any = true;
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

/** Around these the elements have a place of their own: a drawing's name, the head itself, a package that fills it. */
const OWN_PLACE = /^(?:svg|head|noscript|template|Head|Helmet)$/;

const tagOf = (node: t.JSXElement): string => (t.isJSXIdentifier(node.openingElement.name) ? node.openingElement.name.name : '');
const attribute = (node: t.JSXElement, name: string): t.JSXAttribute | undefined => node.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name }));

function intoHead(code: string, file: string): Change[] {
  const changes: Change[] = [];
  const ast = parseSource(code, file);
  const names = importedNames(code, ast.program);
  traverse(ast, {
    JSXElement(path) {
      const { node } = path;
      const tag = tagOf(node);
      const span = { start: node.start ?? 0, end: node.end ?? 0 };
      if (!/^(?:title|meta|link)$/.test(tag) || attribute(node, 'itemProp') || path.findParent((p) => t.isJSXElement(p.node) && OWN_PLACE.test(tagOf(p.node)))) return;
      const isChild = t.isJSXElement(path.parent) || t.isJSXFragment(path.parent);
      if (tag === 'title') {
        const text = textOf(node);
        const before = drawnOnce(path);
        if (before) changes.push({ start: before.start ?? 0, end: before.start ?? 0, text: `${names.of('useDocumentTitle', 'react')}(${text}); ` }, { ...span, text: isChild ? '' : 'null' });
        else changes.push({ ...span, text: `<${names.of('DocumentTitle', 'react')} text={${text}} />` });
        return;
      }
      // `precedence` is React's own: the order it puts style sheets in
      const own = attribute(node, 'precedence');
      const element = own ? code.slice(span.start, own.start ?? 0) + code.slice(own.end ?? 0, span.end) : code.slice(span.start, span.end);
      const portal = `${names.of('createPortal', 'react-dom')}(${element}, document.head)`;
      changes.push({ ...span, text: isChild ? `{${portal}}` : portal });
    },
  });
  return changes.length ? [...changes, names.change()] : [];
}

/** The text of a title as an expression. */
function textOf(node: t.JSXElement): string {
  const children = t.react.buildChildren(node).filter((child): child is t.Expression => t.isExpression(child));
  const [only] = children;
  if (!only) return "''";
  if (children.length === 1 && (t.isStringLiteral(only) || t.isTemplateLiteral(only))) return inOneLine(only);
  return `\`${children.map((child) => (t.isStringLiteral(child) ? child.value.replace(/[`\\]|\$\{/g, '\\$&') : `\${${inOneLine(child)}}`)).join('')}\``;
}

/** The statement a title is drawn by, when it is there whenever the component is: its only return, with no condition in it. */
function drawnOnce(path: NodePath<t.JSXElement>): t.ReturnStatement | null {
  let at: NodePath = path;
  while (at.parentPath && (t.isJSXElement(at.parent) || t.isJSXFragment(at.parent) || t.isParenthesizedExpression(at.parent))) {
    at = at.parentPath;
    // what another component is given it may not draw
    if (t.isJSXElement(at.node) && !/^[a-z]/.test(tagOf(at.node))) return null;
  }
  const fn = at.getFunctionParent();
  if (!at.parentPath?.isReturnStatement() || !fn || at.parentPath.parent !== fn.node.body) return null;
  let returns = 0;
  fn.traverse({ Function: (inner) => inner.skip(), ReturnStatement: () => void returns++ });
  return returns === 1 ? at.parentPath.node : null;
}
