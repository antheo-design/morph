import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import { generate, parseSource } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { changed, type Change } from './changes.js';

/**
 * `<input type={type} {...props} />` in a component of its own is a field of text, a box to tick, a date or a file, by
 * what each place that uses the component hands it. On a phone each of these is another control, with another look of its
 * own, so the types that are handed over and are no text get an element of their own here.
 */

/** The types that are not typed into, and a colour, which is but should not be. */
const CONTROL = new Set(['checkbox', 'radio', 'range', 'file', 'hidden', 'date', 'time', 'datetime-local', 'month', 'week', 'submit', 'reset', 'button', 'image', 'color']);

/** An element that is given a type: `input`, or a component that may hand it on to one. */
interface Site {
  file: string;
  name: string;
  /** the component it stands in */
  owner: string | null;
  /** the types written there */
  types: readonly string[];
  /** they are all it is asked to be there, whatever is spread beside them */
  isSaid: boolean;
  /** it may be given the type its owner was given */
  passes: boolean;
  node: t.JSXElement;
  parent: t.Node;
}

const isType = (one: t.JSXAttribute | t.JSXSpreadAttribute): one is t.JSXAttribute => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'type' });

/** The words an expression may come to, and whether it may be anything else. */
function wordsOf(value: t.Node | null | undefined): { types: string[]; open: boolean } {
  if (t.isStringLiteral(value)) return { types: [value.value], open: false };
  if (t.isJSXExpressionContainer(value) || t.isTSAsExpression(value) || t.isTSSatisfiesExpression(value) || t.isParenthesizedExpression(value)) return wordsOf(value.expression);
  const sides = t.isConditionalExpression(value) ? [value.consequent, value.alternate] : t.isLogicalExpression(value) ? [value.left, value.right] : null;
  if (!sides) return { types: [], open: !!value && !t.isNullLiteral(value) && !t.isIdentifier(value, { name: 'undefined' }) };
  const all = sides.map(wordsOf);
  return { types: all.flatMap((one) => one.types), open: all.some((one) => one.open) };
}

function sitesOf({ file, code }: GraphNode): Site[] {
  const sites: Site[] = [];
  const visit = (node: t.Node, parent: t.Node, owner: string | null): void => {
    let inside = owner;
    if (owner === null) {
      if (t.isFunctionDeclaration(node) || t.isClassDeclaration(node)) inside = node.id?.name ?? 'default';
      else if (t.isVariableDeclarator(node) && t.isIdentifier(node.id)) inside = node.id.name;
      else if (t.isExportDefaultDeclaration(node) && !t.isIdentifier(node.declaration)) inside = 'default';
    }
    if (t.isJSXElement(node)) {
      const { name, attributes } = node.openingElement;
      if (t.isJSXIdentifier(name) && (name.name === 'input' || /^[A-Z]/.test(name.name))) {
        const last = attributes.findLast((one) => isType(one) || (t.isJSXSpreadAttribute(one) && !attributes.some((other) => isType(other) && attributes.indexOf(other) > attributes.indexOf(one))));
        const said = attributes.find(isType);
        const { types, open } = wordsOf(said?.value);
        // what is spread after a type goes over it, and may bring one where none is written
        sites.push({ file, name: name.name, owner: inside, types, isSaid: types.length === 1 && !open, passes: open || (!!last && t.isJSXSpreadAttribute(last)), node, parent });
      }
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const one of Array.isArray(child) ? (child as unknown[]) : [child]) if (t.isNode(one)) visit(one, node, inside === 'default' && t.isFunctionDeclaration(one) && one.id ? one.id.name : inside);
    }
  };
  const { program } = parseSource(code, file);
  visit(program, program, null);
  return sites;
}

/** The files with an element for every control such an input is asked to be; null when they need none. */
export function inputsApart(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const code = nodes.filter((node) => !node.css && !node.data);
  if (!code.some((node) => /<input\b/.test(node.code) && /\btype=\{|\{\.\.\./.test(node.code))) return null;
  const sites = code.flatMap(sitesOf);
  // a default export may be imported by any name, so it is known by what its file's importers call it
  const given = new Map<string, Set<string>>();
  const names = (site: Site): string[] => (site.owner === null ? [] : [site.owner, ...renamed(nodes, site.file, site.owner)]);
  for (let grows = true; grows; ) {
    grows = false;
    for (const site of sites) {
      if (site.name === 'input') continue;
      const all = given.get(site.name) ?? new Set<string>();
      const { size } = all;
      for (const type of [...site.types, ...(site.passes ? names(site).flatMap((name) => [...(given.get(name) ?? [])]) : [])]) if (CONTROL.has(type)) all.add(type);
      if (all.size) given.set(site.name, all);
      if (all.size > size) grows = true;
    }
  }
  const rewritten = new Map(project.rewritten);
  let any = false;
  const out = nodes.map((node) => {
    const changes = sites.flatMap((site): Change[] => {
      if (site.file !== node.file || site.name !== 'input') return [];
      const types = new Set([...(site.types.length > 1 || site.passes ? site.types.filter((type) => CONTROL.has(type)) : []), ...(site.passes ? names(site).flatMap((name) => [...(given.get(name) ?? [])]) : [])]);
      // nobody hands it another type than the one that is written
      if (site.isSaid && [...types].every((type) => type === site.types[0])) return [];
      const asked = types.size ? askedType(site.node) : null;
      if (!asked) return [];
      const branches = [...types].map((type) => `${asked} === '${type}' ? ${generate(withType(site.node, type), { compact: true, comments: false }).code} : `);
      const isChild = t.isJSXElement(site.parent) || t.isJSXFragment(site.parent);
      return [{ start: site.node.start ?? 0, end: site.node.end ?? 0, text: `${isChild ? '{' : '('}${branches.join('')}${node.code.slice(site.node.start ?? 0, site.node.end ?? 0)}${isChild ? '}' : ')'}` }];
    });
    if (!changes.length) return node;
    any = true;
    const next = changed(node.code, changes);
    rewritten.set(node.file, next);
    return { ...node, code: next };
  });
  return any ? { nodes: out, project: { ...project, rewritten } } : null;
}

/** The names the project calls a component by where it is not its own: `export { Input as Field }`, `import Input from`. */
function renamed(nodes: readonly GraphNode[], file: string, owner: string): string[] {
  const own = nodes.find((node) => node.file === file)?.code ?? '';
  const names = [...own.matchAll(new RegExp(`\\b${owner} as (\\w+)`, 'g'))].map((m) => m[1]!);
  const isDefault = owner === 'default' || new RegExp(`export default (?:function |class |(?:React\\.)?(?:memo|forwardRef)\\()?${owner}\\b`).test(own);
  if (isDefault) for (const node of nodes) if (node.deps.includes(file)) names.push(...[...node.code.matchAll(/import (\w+)(?:,[^;]*?)? from/g)].map((m) => m[1]!));
  return names;
}

/** What says the type when the element is drawn: the expression that is written, or that member of what is spread. */
function askedType(node: t.JSXElement): string | null {
  const { attributes } = node.openingElement;
  const said = attributes.find(isType);
  const spread = attributes.findLast((one) => t.isJSXSpreadAttribute(one));
  const of = spread && t.isIdentifier(spread.argument) ? `${spread.argument.name}.type` : null;
  if (!said) return of;
  const value = t.isJSXExpressionContainer(said.value) && t.isExpression(said.value.expression) ? said.value.expression : said.value;
  if (!t.isExpression(value)) return null;
  // a type in the spread after it is the one that counts; what a call gives (`{...register('agree')}`) is no type
  if (t.isStringLiteral(value)) return spread && of && attributes.indexOf(spread) > attributes.indexOf(said) ? `(${of} ?? ${JSON.stringify(value.value)})` : null;
  const code = generate(value, { compact: true, comments: false }).code;
  return t.isIdentifier(value) || t.isMemberExpression(value) ? code : `(${code})`;
}

/** What a browser does nothing with on a control that is not typed into, though the text field beside it needs it. */
const TYPED = /^(?:placeholder|maxLength|minLength|pattern|inputMode|autoComplete|autoCapitalize|autoCorrect|spellCheck|size)$/;
const SPAN = /^(?:min|max|step)$/;

function withType(node: t.JSXElement, type: string): t.JSXElement {
  const copy = t.cloneNode(node);
  const { attributes } = copy.openingElement;
  const isIdle = (name: string): boolean => TYPED.test(name) || (SPAN.test(name) && !/^(?:range|date|time|datetime-local|month|week)$/.test(type)) || (/^(?:checked|defaultChecked)$/.test(name) && !/^(?:checkbox|radio)$/.test(type));
  copy.openingElement.attributes = [...attributes.filter((one) => t.isJSXSpreadAttribute(one) || !(t.isJSXIdentifier(one.name) && (one.name.name === 'type' || isIdle(one.name.name)))), t.jsxAttribute(t.jsxIdentifier('type'), t.stringLiteral(type))];
  return copy;
}
