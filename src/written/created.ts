import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { parseSource, traverse } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { bare } from '../targets/native/elements/file.js';
import { changed, type Change } from './changes.js';

/**
 * `createElement('li', { className: 'row' }, name)` is what `<li className="row">{name}</li>` becomes before it runs.
 * Written as JSX again it is converted as every other element is: a tag gets its form on a phone, a class its style, and
 * `createElement(as, props)` the element its name stands for when it runs.
 */
export function createdOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  // a file of plain TypeScript cannot hold JSX
  const makes = (node: GraphNode): boolean => !node.css && !node.data && /\bcreateElement\b/.test(node.code) && !/\.[cm]?ts$/.test(node.file);
  if (!nodes.some(makes)) return null;
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    const next = makes(node) ? written(node.code, node.file) : null;
    if (next === null) return node;
    any = true;
    rewritten.set(node.file, next);
    return { ...node, code: next };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

function written(code: string, file: string): string | null {
  const ast = parseSource(code, file);
  const names = new Set<string>();
  const wholes = new Set(['React']);
  for (const statement of ast.program.body) {
    if (!t.isImportDeclaration(statement) || statement.source.value !== 'react') continue;
    for (const s of statement.specifiers) {
      if (!t.isImportSpecifier(s)) wholes.add(s.local.name);
      else if (t.isIdentifier(s.imported, { name: 'createElement' })) names.add(s.local.name);
    }
  }
  const calls = new Map<t.Node, NodePath<t.CallExpression>>();
  traverse(ast, {
    CallExpression(path) {
      const { callee } = path.node;
      const isMade = t.isIdentifier(callee)
        ? names.has(callee.name) && path.scope.getBinding(callee.name)?.kind === 'module'
        : t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object) && wholes.has(callee.object.name) && t.isIdentifier(callee.property, { name: 'createElement' });
      if (isMade) calls.set(path.node, path);
    },
  });
  const writer = new Writer(code, calls);
  const changes: Change[] = [];
  let until = -1;
  for (const path of calls.values()) {
    const { start, end } = path.node;
    if (start == null || end == null || start < until) continue;
    const text = writer.element(path);
    // one that has to stay leaves those inside it their turn
    if (text === null) continue;
    changes.push({ start, end, text });
    until = end;
  }
  if (!changes.length) return null;
  changes.push(...writer.lines);
  const next = changed(code, changes);
  return names.size ? withoutImport(next, file, names) : next;
}

/** An import that nothing asks for any more goes. */
function withoutImport(code: string, file: string, names: ReadonlySet<string>): string {
  const ast = parseSource(code, file);
  const changes: Change[] = [];
  traverse(ast, {
    ImportDeclaration(path) {
      if (path.node.source.value !== 'react') return;
      const isGone = (s: t.ImportDeclaration['specifiers'][number]): boolean => t.isImportSpecifier(s) && names.has(s.local.name) && !path.scope.getBinding(s.local.name)?.referenced;
      const { specifiers, start, end } = path.node;
      if (!specifiers.some(isGone)) return;
      const left = specifiers.filter((s) => !isGone(s));
      const own = left.filter((s) => !t.isImportSpecifier(s)).map((s) => code.slice(s.start ?? 0, s.end ?? 0));
      const named = left.filter((s) => t.isImportSpecifier(s)).map((s) => code.slice(s.start ?? 0, s.end ?? 0));
      const asked = [...own, ...(named.length ? [`{ ${named.join(', ')} }`] : [])].join(', ');
      changes.push({ start: start ?? 0, end: end ?? 0, text: asked ? `import ${asked} from 'react';` : '' });
    },
  });
  return changed(code, changes);
}

const NAME = /^[A-Za-z_$][\w$-]*$/;
/** Text that stands in JSX as it is. */
const PLAIN = /^[^\s{}<>&](?:[^{}<>&\n\r\t]*[^\s{}<>&])?$/;

class Writer {
  /** What has to stand before the statement an element is made in: `const Made = as;`. */
  readonly lines: Change[] = [];
  private made = 0;

  constructor(
    private readonly code: string,
    private readonly calls: ReadonlyMap<t.Node, NodePath<t.CallExpression>>,
  ) {}

  /** The JSX a call stands for; null when it has none, as with children that are only counted when it runs. */
  element(path: NodePath<t.CallExpression>): string | null {
    const [type, props, ...children] = path.node.arguments;
    if (!t.isExpression(type) || (props && !t.isExpression(props))) return null;
    // `createElement('ul', null, ...rows)`: a component could count them, a web element shows them
    const attributes = props ? this.attributes(props, children.length > 0) : [];
    const isTag = t.isStringLiteral(bare(type));
    if (!children.every((one) => t.isExpression(one) || (isTag && t.isSpreadElement(one)))) return null;
    const inside = children.map((one) => (t.isExpression(one) ? this.child(one) : t.isSpreadElement(one) ? `{${this.text(one.argument)}}` : '')).join('');
    // last, as it may write a line of its own
    const name = this.name(type, path);
    if (name === null) return null;
    const open = [name, ...attributes].join(' ');
    return inside ? `<${open}>${inside}</${name}>` : `<${open} />`;
  }

  /** A part of the source, with the elements that are made in it. */
  private text(node: t.Node): string {
    const { start, end } = node;
    if (start == null || end == null) return '';
    let out = '';
    let at = start;
    for (const [call, path] of this.calls) {
      if (call.start == null || call.end == null || call.start < at || call.end > end) continue;
      const text = this.element(path);
      if (text === null) continue;
      out += this.code.slice(at, call.start) + text;
      at = call.end;
    }
    return out + this.code.slice(at, end);
  }

  private name(type: t.Expression, path: NodePath): string | null {
    const plain = bare(type);
    if (t.isStringLiteral(plain)) return /^[a-z][\w-]*$/.test(plain.value) ? plain.value : null;
    const isDotted = (node: t.Node): boolean => t.isThisExpression(node) || t.isIdentifier(node) || (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.property) && isDotted(node.object));
    if (t.isIdentifier(type) ? /^[A-Z]/.test(type.name) : t.isMemberExpression(type) && isDotted(type)) return this.code.slice(type.start ?? 0, type.end ?? 0);
    return this.named(type, path);
  }

  /** `createElement(as, …)`: JSX asks for a name with a capital, so the value gets one just before it is used. */
  private named(type: t.Expression, path: NodePath): string | null {
    const isStill = (node: t.Expression): boolean => {
      const plain = bare(node);
      if (t.isIdentifier(plain) || t.isStringLiteral(plain) || t.isNullLiteral(plain) || t.isBooleanLiteral(plain) || t.isNumericLiteral(plain)) return true;
      if (t.isMemberExpression(plain)) return t.isExpression(plain.property) && t.isExpression(plain.object) && isStill(plain.object) && isStill(plain.property);
      if (t.isConditionalExpression(plain)) return isStill(plain.test) && isStill(plain.consequent) && isStill(plain.alternate);
      if (t.isBinaryExpression(plain)) return t.isExpression(plain.left) && isStill(plain.left) && isStill(plain.right);
      if (t.isTemplateLiteral(plain)) return plain.expressions.every((one) => t.isExpression(one) && isStill(one));
      return t.isLogicalExpression(plain) && isStill(plain.left) && isStill(plain.right);
    };
    if (!isStill(type)) return null;
    const fn = path.getFunctionParent();
    const body = fn?.get('body');
    const statement = path.getStatementParent();
    const isWhole = body && !Array.isArray(body) && body.isExpression() && (!statement || !statement.isDescendant(body));
    if (!isWhole && !(statement?.listKey === 'body' || statement?.listKey === 'consequent')) return null;
    let name: string;
    do name = `Made${this.made++ || ''}`;
    while (new RegExp(`\\b${name}\\b`).test(this.code));
    const line = `const ${name} = ${this.code.slice(type.start ?? 0, type.end ?? 0)};`;
    if (isWhole) {
      const from = this.code.lastIndexOf('=>', body.node.start ?? 0) + 2;
      const to = Math.max(body.node.end ?? 0, fn?.node.end ?? 0);
      this.lines.push({ start: from, end: from, text: ` { ${line} return ` }, { start: to, end: to, text: '; }' });
    } else {
      const at = statement?.node.start ?? 0;
      this.lines.push({ start: at, end: at, text: `${line} ` });
    }
    return name;
  }

  private attributes(props: t.Expression, hasChildren: boolean): string[] {
    const plain = bare(props);
    if (t.isNullLiteral(plain) || t.isIdentifier(plain, { name: 'undefined' })) return [];
    if (!t.isObjectExpression(plain)) return [`{...${this.text(props)}}`];
    return plain.properties.flatMap((one): string[] => {
      if (t.isSpreadElement(one)) return [`{...${this.text(one.argument)}}`];
      const key = one.computed ? null : t.isIdentifier(one.key) ? one.key.name : t.isStringLiteral(one.key) ? one.key.value : null;
      if (key === 'children' && hasChildren) return [];
      if (key === null || !NAME.test(key) || !t.isObjectProperty(one)) return [`{...{ ${this.text(one)} }}`];
      if (t.isStringLiteral(one.value) && !/["&\\\n]/.test(one.value.value)) return [`${key}="${one.value.value}"`];
      return [`${key}={${this.text(one.value)}}`];
    });
  }

  private child(node: t.Expression): string {
    const plain = bare(node);
    if (t.isStringLiteral(plain) && PLAIN.test(plain.value)) return plain.value;
    if (t.isNullLiteral(plain) || t.isBooleanLiteral(plain) || t.isIdentifier(plain, { name: 'undefined' })) return '';
    const text = this.text(node);
    return t.isJSXElement(plain) || t.isJSXFragment(plain) || (this.calls.has(node) && text.startsWith('<')) ? text : `{${text}}`;
  }
}
