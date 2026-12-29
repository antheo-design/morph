import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { attributeOf, valueOfAttribute } from '../elements/file.js';

/**
 * Parts of a library that are something a page writes itself, with words of their own. They are written out before the
 * passes read the file, so that what is in them is looked up as any other markup is. `css` is what the project's own
 * sheets say.
 */
export function writeOutParts(ast: t.File, code: string, css: string): void {
  const says = `${code}\n${css}`;
  const marks: Marks = { active: /\.active\b/.test(says), current: /aria-current|aria-\[current/.test(says), status: /data-\[?status/.test(says) };
  if (/['"]react-router(?:-dom)?['"]/.test(code) && /NavLink/.test(code)) writeLinks(ast, REACT_ROUTER, marks);
  if (/['"]@tanstack\/react-router['"]/.test(code)) writeLinks(ast, TANSTACK, marks);
  if (/['"]next\/form['"]/.test(code)) writeNextForms(ast);
}

/** What a router writes on a link to where the app is, that a style asks for: `.active`, `aria-current="page"`, `data-status="active"`. */
interface Marks {
  active: boolean;
  current: boolean;
  status: boolean;
}

/** A link that knows whether it leads to where the app is. */
interface KnowingLink {
  from: RegExp;
  name: string;
  /** the props that say where it leads, which what stands around it is told as well */
  to: RegExp;
}

const REACT_ROUTER: KnowingLink = { from: /^react-router(?:-dom)?$/, name: 'NavLink', to: /^(?:to|end|key)$/ };
const TANSTACK: KnowingLink = { from: /^@tanstack\/react-router$/, name: 'Link', to: /^(?:to|from|href|params|search|hash|activeOptions|key)$/ };

/** The import of a name from one of some packages, with the name it has here. */
export function importOf(ast: t.File, from: RegExp, wanted: string): { statement: t.ImportDeclaration; local: string } | null {
  for (const statement of ast.program.body) {
    if (!t.isImportDeclaration(statement) || statement.importKind === 'type' || !from.test(statement.source.value)) continue;
    for (const s of statement.specifiers) {
      const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : null;
      if (name === wanted) return { statement, local: s.local.name };
    }
  }
  return null;
}

const elementsNamed = (ast: t.File, name: string): NodePath<t.JSXElement>[] => {
  const found: NodePath<t.JSXElement>[] = [];
  traverse(ast, { JSXElement: (path) => void (t.isJSXIdentifier(path.node.openingElement.name, { name }) && path.scope.getBinding(name)?.kind === 'module' && found.push(path)) });
  return found;
};

export const isFunction = (node: t.Node | null | undefined): node is t.ArrowFunctionExpression | t.FunctionExpression => t.isArrowFunctionExpression(node) || t.isFunctionExpression(node);

/**
 * `<NavLink className={({ isActive }) => (isActive ? 'on' : 'off')}>`, `<Link activeProps={{ className: 'on' }}>`: a link
 * whose class, style or children are told whether it leads to where the app is. What tells it stands around the link, and
 * the link has a class like any other.
 */
function writeLinks(ast: t.File, kind: KnowingLink, marks: Marks): void {
  const link = importOf(ast, kind.from, kind.name);
  if (!link) return;
  const links = elementsNamed(ast, link.local);
  let isUsed = false;
  for (const path of links) {
    const { node } = path;
    const valueOf = (name: string): t.Expression | null => {
      const attribute = attributeOf(node, name);
      return (attribute && valueOfAttribute(attribute)) ?? null;
    };
    const isTold = (value: t.Expression | null): value is t.Expression => isFunction(value) || (t.isIdentifier(value) && isFunctionName(path, value));
    const told = ['className', 'style'].filter((name) => isTold(valueOf(name)));
    const [only, ...others] = node.children.filter((c) => !(t.isJSXText(c) && !c.value.trim()));
    const inside = !others.length && t.isJSXExpressionContainer(only) && isFunction(only.expression) ? only : null;
    const more = { activeProps: propsIn(valueOf('activeProps')), inactiveProps: propsIn(valueOf('inactiveProps')) };
    const isMarked = !told.includes('className') && (marks.active || marks.current || marks.status);
    if (!told.length && !inside && !more.activeProps && !more.inactiveProps && !isMarked) continue;
    const at = path.scope.generateUid('at').replace(/^_/, '');
    const name = path.scope.hasBinding(at) ? `${at}Link` : at;
    const isActive = (yes: t.Expression, no: t.Expression): t.Expression => t.conditionalExpression(t.memberExpression(t.identifier(name), t.identifier('isActive')), yes, no);
    const put = (prop: string, value: t.Expression): void => {
      const written = attributeOf(node, prop);
      if (written) written.value = t.jsxExpressionContainer(value);
      else node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(prop), t.jsxExpressionContainer(value)));
    };
    for (const prop of told) put(prop, called(valueOf(prop)!, name));
    if (inside) inside.expression = called(inside.expression as t.Expression, name);
    // the classes of both come together, and `active` where nothing is said of a link that leads here
    const on = [more.activeProps?.className, marks.active && !told.includes('className') && !more.activeProps ? t.stringLiteral('active') : null].find((c) => c) ?? null;
    const off = more.inactiveProps?.className ?? null;
    if (on || off) put('className', classes(valueOf('className'), isActive(on ?? t.stringLiteral(''), off ?? t.stringLiteral(''))));
    const [styled, plain] = [more.activeProps?.style, more.inactiveProps?.style];
    if (styled || plain) put('style', t.objectExpression([...(valueOf('style') ? [t.spreadElement(valueOf('style')!)] : []), t.spreadElement(isActive(styled ?? t.objectExpression([]), plain ?? t.objectExpression([])))]));
    if (marks.current && !attributeOf(node, 'aria-current')) put('aria-current', isActive(t.stringLiteral('page'), t.identifier('undefined')));
    if (marks.status) put('data-status', isActive(t.stringLiteral('active'), t.identifier('undefined')));
    const { attributes, start, loc } = node.openingElement;
    const kept = attributes.filter((a) => t.isJSXAttribute(a) && kind.to.test(String(a.name.name)));
    node.openingElement.attributes = attributes.filter((a) => !(t.isJSXAttribute(a) && (a.name.name === 'key' || (more[a.name.name as keyof typeof more] && a.name.name !== 'className'))));
    // the wrapper has a place of its own, before the link that is now in it
    const opening = Object.assign(t.jsxOpeningElement(t.jsxIdentifier('AtLink'), kept.map((a) => t.cloneNode(a))), { start: typeof start === 'number' ? start - 0.5 : start, loc });
    const inner = t.cloneNode(node, false);
    path.replaceWith(Object.assign(t.jsxElement(opening, t.jsxClosingElement(t.jsxIdentifier('AtLink')), [t.jsxExpressionContainer(t.arrowFunctionExpression([t.identifier(name)], inner))]), { loc: node.loc }));
    path.skip();
    isUsed = true;
  }
  if (!isUsed) return;
  link.statement.specifiers.push(t.importSpecifier(t.identifier('AtLink'), t.identifier('AtLink')));
  // the new names are looked up like those of the source
  links[0]?.scope.getProgramParent().path.scope.crawl();
}

/** `{ className: 'on', style: { … } }` or a function that gives it, when it says nothing else. */
function propsIn(value: t.Expression | null): { className: t.Expression | null; style: t.Expression | null } | null {
  const given = isFunction(value) && !value.params.length && !t.isBlockStatement(value.body) ? value.body : value;
  const node = t.isParenthesizedExpression(given) ? given.expression : given;
  if (!t.isObjectExpression(node)) return null;
  const found: { className: t.Expression | null; style: t.Expression | null } = { className: null, style: null };
  for (const p of node.properties) {
    if (!t.isObjectProperty(p) || p.computed || !t.isExpression(p.value) || !t.isIdentifier(p.key) || !(p.key.name in found)) return null;
    found[p.key.name as 'className' | 'style'] = p.value;
  }
  return found;
}

/** A class with more behind it: `${own} ${more}`. */
const classes = (own: t.Expression | null, more: t.Expression): t.Expression => {
  if (!own) return more;
  const text = (raw: string, tail = false): t.TemplateElement => t.templateElement({ raw, cooked: raw }, tail);
  return t.isStringLiteral(own) && !/[`\\$]/.test(own.value) ? t.templateLiteral([text(`${own.value} `), text('', true)], [more]) : t.templateLiteral([text(''), text(' '), text('', true)], [t.isStringLiteral(own) ? own : t.logicalExpression('??', own, t.stringLiteral('')), more]);
};

/** Whether a name stands for a function of the file, and not for a class. */
function isFunctionName(path: NodePath, value: t.Identifier): boolean {
  const { node } = path.scope.getBinding(value.name)?.path ?? {};
  return t.isFunctionDeclaration(node) || (t.isVariableDeclarator(node) && isFunction(node.init));
}

/** What a function gives when it is told `at`: its body with the names in it written out, or a call of it. */
export function called(fn: t.Expression, at: string): t.Expression {
  const [param, ...more] = isFunction(fn) ? fn.params : [];
  const body = isFunction(fn) ? (t.isBlockStatement(fn.body) ? (fn.body.body.length === 1 && t.isReturnStatement(fn.body.body[0]) ? fn.body.body[0].argument : null) : fn.body) : null;
  if (!body || more.length) return t.callExpression(fn, [t.identifier(at)]);
  const names = new Map<string, () => t.Expression>();
  if (t.isIdentifier(param)) names.set(param.name, () => t.identifier(at));
  else if (t.isObjectPattern(param) && param.properties.every((p) => t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) && t.isIdentifier(p.value))) {
    for (const p of param.properties as t.ObjectProperty[]) names.set((p.value as t.Identifier).name, () => t.memberExpression(t.identifier(at), t.identifier((p.key as t.Identifier).name)));
  } else if (param) return t.callExpression(fn, [t.identifier(at)]);
  const holder = t.file(t.program([t.expressionStatement(body)]));
  traverse(holder, {
    Identifier(path) {
      const make = path.isReferencedIdentifier() && !path.scope.hasBinding(path.node.name, true) ? names.get(path.node.name) : undefined;
      if (!make) return;
      if (t.isObjectProperty(path.parent) && path.parent.shorthand) path.parent.shorthand = false;
      path.replaceWith(make());
      path.skip();
    },
  });
  return (holder.program.body[0] as t.ExpressionStatement).expression;
}

/** `<Form action="/search">` of `next/form` is a `<form>` that goes to an address when it is sent. */
function writeNextForms(ast: t.File): void {
  const form = importOf(ast, /^next\/form$/, 'default');
  if (!form) return;
  const forms = elementsNamed(ast, form.local);
  let isUsed = false;
  for (const { node } of forms) {
    const { openingElement: opening, closingElement: closing } = node;
    const action = attributeOf(node, 'action');
    const value = action && valueOfAttribute(action);
    // a function is what a form of React takes too; an address in a name could be either, which the helper asks when it runs
    if (!value || opening.attributes.some((a) => t.isJSXSpreadAttribute(a)) || !(t.isStringLiteral(value) || t.isTemplateLiteral(value) || isFunction(value))) continue;
    const isInPlace = attributeOf(node, 'replace');
    if (!isFunction(value)) {
      action.value = t.jsxExpressionContainer(t.callExpression(t.identifier('sendTo'), [value, ...(isInPlace ? [isInPlace.value ? valueOfAttribute(isInPlace) ?? t.booleanLiteral(true) : t.booleanLiteral(true)] : [])]));
      isUsed = true;
    }
    opening.attributes = opening.attributes.filter((a) => !(t.isJSXAttribute(a) && /^(?:replace|scroll|prefetch)$/.test(String(a.name.name))));
    for (const tag of [opening, closing]) if (tag) tag.name = Object.assign(t.jsxIdentifier('form'), { start: tag.name.start, end: tag.name.end, loc: tag.name.loc });
  }
  if (!isUsed) return;
  form.statement.specifiers.push(t.importSpecifier(t.identifier('sendTo'), t.identifier('sendTo')));
  forms[0]?.scope.getProgramParent().path.scope.crawl();
}
