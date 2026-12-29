import * as t from '@babel/types';
import { withVariables, type Piece } from './style-holes.js';

/**
 * `<style>` in the markup. A browser reads its rules for the whole page, as it reads a style sheet a file imports, and that
 * is how they are read here too, after the sheets. The element itself goes: it shows nothing. A value in it that is only
 * known when the app runs becomes a variable of the element around it (style-holes.ts). Where more than a value is, or the
 * `<style>` is there only at times, it stays for the elements pass to say so.
 */
export function placeStyles(ast: t.File): string[] {
  placeScopes(ast);
  const texts = new Map<string, t.Expression>();
  for (const statement of ast.program.body) {
    const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (!t.isVariableDeclaration(declaration, { kind: 'const' })) continue;
    for (const { id, init } of declaration.declarations) if (t.isIdentifier(id) && init) texts.set(id.name, init);
  }
  const names = namesTwice(ast, texts);
  const known = (node: t.Expression): string | null => textOf(node, (name) => (names.has(name) ? undefined : texts.get(name)));
  const rules: string[] = [];
  const take = (element: t.JSXElement): boolean => {
    const text = textIn(element, known);
    if (text !== null) rules.push(text);
    return text !== null;
  };
  t.traverseFast(ast, (node) => {
    if (t.isJSXElement(node) || t.isJSXFragment(node)) node.children = node.children.filter((child) => !isStyle(child) || !take(child));
    else if (t.isReturnStatement(node) && isStyle(node.argument) && take(node.argument)) node.argument = t.nullLiteral();
    else if (t.isArrowFunctionExpression(node) && isStyle(node.body) && take(node.body)) node.body = t.nullLiteral();
  });
  placeRunning(ast, texts, names, rules);
  return rules;
}

type Outer = t.JSXElement | t.JSXFragment;

/** Takes the rules with values of the component in them, for a `<style>` that is always there with its outermost element. */
function placeRunning(ast: t.File, texts: ReadonlyMap<string, t.Expression>, names: ReadonlySet<string>, rules: string[]): void {
  const found: { style: t.JSXElement; when: readonly t.Expression[]; child: t.Node; parent: Outer; outer: Outer }[] = [];
  const outers: Outer[] = [];
  const locals = localTexts(ast);
  const visit = (node: t.Node, outer: Outer | null): void => {
    const isMarkup = t.isJSXElement(node) || t.isJSXFragment(node);
    if (isMarkup) {
      if (!outer) outers.push(node);
      for (const child of node.children) {
        for (const { style, when } of stylesIn(child)) found.push({ style, when, child, parent: node, outer: outer ?? node });
      }
    }
    // what a function in the markup names has no meaning outside of it
    const inner = isMarkup ? (outer ?? node) : t.isFunction(node) ? null : outer;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, inner);
    }
  };
  visit(ast.program, null);
  let taken = 0;
  for (const { style, when, child, parent, outer } of found) {
    const pieces = piecesIn(style, (name) => (locals.has(name) ? locals.get(name) : names.has(name) ? undefined : texts.get(name)));
    const [test] = when;
    const made = pieces && withVariables(test ? [{ test, yes: pieces, no: [], node: test }] : pieces, taken);
    const hosts = made && hostsOf(outer);
    if (!made || !hosts || outers.some((one) => !isIn(one, outer) && usesClassOf(one, made.css))) continue;
    for (const { openingElement } of hosts) {
      if (made.values.size) give(openingElement, made.values);
      for (const [name, when] of made.classes) giveClass(openingElement, name, when);
    }
    taken += made.values.size + made.classes.size;
    rules.push(made.css);
    parent.children = parent.children.filter((one) => one !== child);
  }
}

/** A `<style>`, and `{open && <style>…</style>}`, which is there at times. */
function stylesIn(child: t.Node): { style: t.JSXElement; when: readonly t.Expression[] }[] {
  if (isStyle(child)) return [{ style: child, when: [] }];
  const code = t.isJSXExpressionContainer(child) ? child.expression : null;
  if (t.isLogicalExpression(code, { operator: '&&' }) && isStyle(code.right)) return [{ style: code.right, when: [code.left] }];
  return t.isConditionalExpression(code) && isStyle(code.consequent) && t.isNullLiteral(code.alternate) ? [{ style: code.consequent, when: [code.test] }] : [];
}

/** Constants inside of functions that hold a text: `` const css = `.bar { width: ${share}% }` ``, declared once in the file. */
function localTexts(ast: t.File): Map<string, t.Expression | undefined> {
  const found = new Map<string, t.Expression | undefined>();
  const top = new Set<t.Node>(ast.program.body.flatMap((s) => [s, ...(t.isExportNamedDeclaration(s) && s.declaration ? [s.declaration] : [])]));
  t.traverseFast(ast, (node) => {
    if (!t.isVariableDeclaration(node) || top.has(node)) return;
    for (const { id, init } of node.declarations) if (t.isIdentifier(id)) found.set(id.name, node.kind === 'const' && !found.has(id.name) && isWritten(init) ? init : undefined);
  });
  return found;
}

/** A text with code in it, or one of two texts. */
const isWritten = (node: t.Node | null | undefined): node is t.Expression =>
  t.isTemplateLiteral(node) || (t.isConditionalExpression(node) && [node.consequent, node.alternate].every((one) => t.isStringLiteral(one) || isWritten(one)));

/** The text of a `<style>`, with the code between it. */
function piecesIn({ openingElement, children }: t.JSXElement, constant: (name: string) => t.Expression | undefined): Piece[] | null {
  const pieces = (node: t.Expression): Piece[] => {
    const inner = t.isTSAsExpression(node) || t.isParenthesizedExpression(node) ? node.expression : node;
    if (t.isStringLiteral(inner) || t.isNumericLiteral(inner)) return [String(inner.value)];
    const text = t.isIdentifier(inner) ? constant(inner.name) : null;
    if (text) return pieces(text);
    if (isWritten(inner) && t.isConditionalExpression(inner)) return [{ test: inner.test, yes: pieces(inner.consequent), no: pieces(inner.alternate), node: inner }];
    if (t.isLogicalExpression(inner, { operator: '&&' }) && isWritten(inner.right)) return [{ test: inner.left, yes: pieces(inner.right), no: [], node: inner }];
    if (!t.isTemplateLiteral(inner)) return [inner];
    return inner.quasis.flatMap((quasi, i) => [quasi.value.cooked ?? quasi.value.raw, ...inner.expressions.slice(i, i + 1).flatMap((code) => (t.isExpression(code) ? pieces(code) : []))]);
  };
  const out: Piece[] = [];
  for (const attribute of openingElement.attributes) {
    if (!t.isJSXAttribute(attribute) || ['jsx', 'media', 'children'].includes(String(attribute.name.name))) return null;
    if (attribute.name.name !== 'dangerouslySetInnerHTML') continue;
    const written = t.isJSXExpressionContainer(attribute.value) ? attribute.value.expression : null;
    const [entry] = t.isObjectExpression(written) ? written.properties : [];
    if (!t.isObjectProperty(entry) || !t.isExpression(entry.value)) return null;
    out.push(...pieces(entry.value));
  }
  for (const child of children) {
    if (t.isJSXText(child)) out.push(child.value);
    else if (!t.isJSXExpressionContainer(child)) return null;
    else if (t.isExpression(child.expression)) out.push(...pieces(child.expression));
  }
  return out;
}

/** `div`, and `motion.div`, which is one with a few more props */
const isOfPage = (name: t.JSXOpeningElement['name']): boolean => (t.isJSXIdentifier(name) ? /^[a-z]/.test(name.name) : t.isJSXMemberExpression(name) && t.isJSXIdentifier(name.object) && /^(?:motion|m)$/.test(name.object.name) && /^[a-z]/.test(name.property.name));

/** The outermost elements of a page in some markup; null when a component is among them, which may take no style. */
function hostsOf(outer: Outer): t.JSXElement[] | null {
  if (t.isJSXElement(outer)) return isOfPage(outer.openingElement.name) ? [outer] : null;
  const hosts: t.JSXElement[] = [];
  for (const child of outer.children) {
    if (isStyle(child) || t.isJSXText(child) || (t.isJSXExpressionContainer(child) && t.isJSXEmptyExpression(child.expression))) continue;
    const inner = t.isJSXElement(child) || t.isJSXFragment(child) ? hostsOf(child) : null;
    if (!inner) return null;
    hosts.push(...inner);
  }
  return hosts;
}

/** Whether some markup stands in other markup, as what a function there draws does. */
function isIn(inner: Outer, outer: Outer): boolean {
  let found = false;
  t.traverseFast(outer, (node) => void (found ||= node === inner));
  return found;
}

/** Whether some other markup of the file has a class of the rules: the variables do not reach it. */
function usesClassOf(outer: Outer, css: string): boolean {
  const classes = new Set([...css.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(([, name]) => name!));
  let uses = false;
  t.traverseFast(outer, (node) => {
    const text = t.isStringLiteral(node) ? node.value : t.isTemplateElement(node) ? (node.value.cooked ?? '') : '';
    uses ||= text.split(/\s+/).some((word) => classes.has(word));
  });
  return uses;
}

/** Sets variables in the style of an element, under what is written there. */
function give(opening: t.JSXOpeningElement, values: ReadonlyMap<string, t.Expression>): void {
  const set = [...values].map(([name, value]) => t.objectProperty(t.stringLiteral(name), t.cloneNode(value)));
  const own = opening.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && a.name.name === 'style');
  const written = own && t.isJSXExpressionContainer(own.value) && t.isExpression(own.value.expression) ? own.value.expression : null;
  const bare = t.isTSAsExpression(written) ? written.expression : written;
  if (t.isObjectExpression(bare)) bare.properties.unshift(...set);
  else {
    const style = t.jsxExpressionContainer(t.objectExpression([...set, ...(written ? [t.spreadElement(written)] : [])]));
    if (own) own.value = style;
    else opening.attributes.push(t.jsxAttribute(t.jsxIdentifier('style'), style));
  }
}

/** Gives an element a class at times, after those it has. */
function giveClass(opening: t.JSXOpeningElement, name: string, when: t.Expression): void {
  const own = opening.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && a.name.name === 'className');
  const written = own && (t.isJSXExpressionContainer(own.value) && t.isExpression(own.value.expression) ? own.value.expression : t.isStringLiteral(own.value) ? own.value : null);
  if (written && t.isCallExpression(written) && t.isIdentifier(written.callee) && /^(?:cn|cx|clsx|classNames|twMerge|twJoin)$/.test(written.callee.name)) {
    written.arguments.push(t.logicalExpression('&&', t.cloneNode(when), t.stringLiteral(name)));
    return;
  }
  const word = t.conditionalExpression(t.cloneNode(when), t.stringLiteral(name), t.stringLiteral(''));
  const text = (cooked: string, isLast = false): t.TemplateElement => t.templateElement({ raw: cooked.replace(/[\\`]|\$\{/g, '\\$&'), cooked }, isLast);
  const all = !written ? word : t.isStringLiteral(written) ? t.templateLiteral([text(`${written.value} `), text('', true)], [word]) : t.templateLiteral([text(''), text(' '), text('', true)], [t.logicalExpression('??', t.cloneNode(written), t.stringLiteral('')), word]);
  if (own) own.value = t.jsxExpressionContainer(all);
  else opening.attributes.push(t.jsxAttribute(t.jsxIdentifier('className'), t.jsxExpressionContainer(all)));
}

/**
 * `` const id = useId() ``, `` .card-${id} { … } `` and `` className={`card-${id}`} ``: a name of its own for each time the
 * component is on the page, so that the rules of one do not reach another. Here the rules reach what is around them
 * anyway, and what differs from one to the next is a variable, so where styles are read the class has a name that can be
 * read. What the code does with the name while it runs stays as it is.
 */
function placeScopes(ast: t.File): void {
  const ids = new Set<string>();
  const texts = new Map<string, t.Expression | null>();
  t.traverseFast(ast, (node) => {
    if (!t.isVariableDeclarator(node) || !t.isIdentifier(node.id) || !node.init) return;
    let asks = false;
    if (t.isCallExpression(node.init)) t.traverseFast(node.init, (n) => void (asks ||= t.isCallExpression(n) && (isNamed(n.callee, 'useId') || (t.isMemberExpression(n.callee) && isNamed(n.callee.property, 'useId')))));
    if (asks) ids.add(node.id.name);
    texts.set(node.id.name, !texts.has(node.id.name) && isWritten(node.init) ? node.init : null);
  });
  if (!ids.size) return;
  const holdsId = (node: t.Node, depth = 0): boolean => {
    let holds = false;
    t.traverseFast(node, (n) => void (holds ||= t.isIdentifier(n) && (ids.has(n.name) || (depth < 5 && !!texts.get(n.name) && holdsId(texts.get(n.name)!, depth + 1)))));
    return holds;
  };
  /** Writes the names out in some code. */
  const write = (node: t.Node): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      // `styles.id` and `{ id: 1 }` name something else
      if ((key === 'property' || key === 'key') && !(node as { computed?: boolean }).computed) continue;
      const child: unknown = Reflect.get(node, key);
      for (const [i, one] of (Array.isArray(child) ? child : [child]).entries()) {
        if (!t.isNode(one)) continue;
        const text = t.isIdentifier(one) ? texts.get(one.name) : null;
        const made = t.isIdentifier(one) && ids.has(one.name) ? t.stringLiteral(one.name) : text && holdsId(text) ? t.cloneNode(text, true) : null;
        if (made && Array.isArray(child)) child[i] = made;
        else if (made) Reflect.set(node, key, made);
        write(made ?? one);
      }
    }
    if (!t.isTemplateLiteral(node)) return;
    for (let i = node.expressions.length - 1; i >= 0; i--) {
      const inner = node.expressions[i];
      const words = t.isStringLiteral(inner) ? inner.value : t.isTemplateLiteral(inner) && !inner.expressions.length ? (inner.quasis[0]?.value.cooked ?? '') : null;
      if (words === null) continue;
      const [before, after] = [node.quasis[i]!, node.quasis[i + 1]!];
      node.expressions.splice(i, 1);
      node.quasis.splice(i, 2, t.templateElement({ raw: `${before.value.raw}${words.replace(/[\\`]|\$\{/g, '\\$&')}${after.value.raw}`, cooked: `${before.value.cooked ?? ''}${words}${after.value.cooked ?? ''}` }, after.tail));
    }
  };
  t.traverseFast(ast, (node) => {
    if (isStyle(node)) write(node);
    else if (t.isJSXAttribute(node) && /^class$|[cC]lassName$/.test(String(node.name.name))) write(node);
    else if (t.isObjectProperty(node) && /^animation(?:Name)?$/.test(t.isIdentifier(node.key) ? node.key.name : '')) write(node);
  });
}

const isNamed = (node: t.Node, name: string): boolean => t.isIdentifier(node, { name });

const isStyle = (node: t.Node | null | undefined): node is t.JSXElement => t.isJSXElement(node) && t.isJSXIdentifier(node.openingElement.name, { name: 'style' });

/** The rules of a `<style>` that are known now. `jsx` is another library's, which gives them to one component only. */
function textIn({ openingElement, children }: t.JSXElement, known: (node: t.Expression) => string | null): string | null {
  let html: t.Expression | null = null;
  let media: string | null = null;
  for (const attribute of openingElement.attributes) {
    if (!t.isJSXAttribute(attribute) || attribute.name.name === 'jsx') return null;
    const { name, value } = attribute;
    const written = t.isJSXExpressionContainer(value) ? value.expression : value;
    if (name.name === 'media') {
      media = t.isExpression(written) ? known(written) : null;
      if (media === null) return null;
    }
    if (name.name !== 'dangerouslySetInnerHTML') continue;
    const [entry] = t.isObjectExpression(written) ? written.properties : [];
    if (!t.isObjectProperty(entry) || !t.isExpression(entry.value)) return null;
    html = entry.value;
  }
  let text = html ? known(html) : '';
  for (const child of children) {
    if (t.isJSXText(child)) text = text === null ? null : text + child.value;
    else if (t.isJSXExpressionContainer(child) && t.isJSXEmptyExpression(child.expression)) continue;
    else {
      const more = t.isJSXExpressionContainer(child) && t.isExpression(child.expression) ? known(child.expression) : null;
      text = text === null || more === null ? null : text + more;
    }
  }
  return text !== null && media ? `@media ${media} { ${text} }` : text;
}

function textOf(node: t.Expression, constant: (name: string) => t.Expression | undefined): string | null {
  if (t.isStringLiteral(node) || t.isNumericLiteral(node)) return String(node.value);
  if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node)) return textOf(node.expression, constant);
  // a constant is written above what uses it, so none leads back to itself
  if (t.isIdentifier(node)) {
    const init = constant(node.name);
    return init ? textOf(init, (name) => (name === node.name ? undefined : constant(name))) : null;
  }
  if (t.isBinaryExpression(node, { operator: '+' })) {
    const [left, right] = [t.isExpression(node.left) ? textOf(node.left, constant) : null, textOf(node.right, constant)];
    // two numbers would be added up
    return left === null || right === null || (t.isNumericLiteral(node.left) && t.isNumericLiteral(node.right)) ? null : left + right;
  }
  if (!t.isTemplateLiteral(node)) return null;
  let text = '';
  for (const [i, quasi] of node.quasis.entries()) {
    text += quasi.value.cooked ?? quasi.value.raw;
    const inner = node.expressions[i];
    if (!inner) continue;
    const more = t.isExpression(inner) ? textOf(inner, constant) : null;
    if (more === null) return null;
    text += more;
  }
  return text;
}

/** The names among some that are declared again further in, as a parameter or a variable: there they may be something else. */
function namesTwice(ast: t.File, names: ReadonlyMap<string, unknown>): Set<string> {
  const count = new Map<string, number>();
  const declare = (id: t.Node | null | undefined): void => {
    if (!id) return;
    for (const name of Object.keys(t.getBindingIdentifiers(id))) if (names.has(name)) count.set(name, (count.get(name) ?? 0) + 1);
  };
  t.traverseFast(ast, (node) => {
    if (t.isVariableDeclarator(node)) declare(node.id);
    else if (t.isFunction(node)) for (const param of node.params) declare(t.isTSParameterProperty(param) ? param.parameter : param);
  });
  return new Set([...count].filter(([, times]) => times > 1).map(([name]) => name));
}
