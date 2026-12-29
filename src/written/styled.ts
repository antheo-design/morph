import * as t from '@babel/types';
import { posix, resolve } from 'node:path';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { changed, inOneLine, type Change } from './changes.js';
import { bare, itemsIn, itemsOf, LENGTH, type Item, type Piece } from './css-text.js';

/**
 * styled-components and Emotion make a style sheet while the app runs, of a page that a phone does not have. What they
 * say is written out here as what it comes to: a component with a class for each piece of its styles, picked by the props
 * they ask for, and a style sheet with those classes. From there on it is converted as any other.
 * A file with something in it that cannot be read this way is left as it is, and then the package is reported.
 */

const STYLED = new Set(['styled-components', '@emotion/styled']);
const HELPERS = new Set(['styled-components', '@emotion/react', '@emotion/css']);
const PACKAGES = new Set([...STYLED, ...HELPERS]);

/** What a file cannot be converted for: it is left to the package. */
class Unread extends Error {}
const unread = (): never => {
  throw new Unread();
};



/** A file with the names it has of these packages. */
interface Source {
  node: GraphNode;
  body: readonly t.Statement[];
  /** the local names of `styled`, `css`, `keyframes`, `createGlobalStyle` */
  names: ReadonlyMap<string, string>;
  /** the values of the names at the top of the file */
  tops: ReadonlyMap<string, t.Expression>;
  exported: ReadonlyMap<string, string>;
  /** the names that functions of the file have for themselves */
  inner: ReadonlySet<string>;
}

/** What a style asks for that is left out, at its place in a file. */
export interface LeftOut {
  file: string;
  line: number;
  what: string;
}

export function styledOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project; left: LeftOut[] } | null {
  if (!nodes.some((node) => !node.css && [...PACKAGES].some((name) => node.code.includes(name)))) return null;
  const sources = new Map<string, Source>(nodes.flatMap((node) => (node.css || node.data ? [] : [[node.file, sourceOf(node)] as const])));
  const asked = [...sources.values()].flatMap(({ node }) => [...node.code.matchAll(/<(\w+)(?=[^<>]*?\sas=)/g)].map((m) => m[1]!));
  const classes = new Names();
  const names = new Set(asked);
  const theme = themeOf(sources, project, classes);
  // drawn as another element, a component that is made of a styled one keeps the styles of both: that one is the element
  for (let size = -1; size !== names.size; ) {
    size = names.size;
    for (const source of sources.values()) for (const [name, value] of source.tops) if (names.has(name)) new Writer(source, sources, project, classes, names, theme).basesOf(value).forEach((base) => names.add(base));
  }
  const rewritten = new Map(project.rewritten);
  const out: GraphNode[] = [];
  const left: LeftOut[] = [];
  for (const node of nodes) {
    const source = sources.get(node.file);
    let next: { code: string; css: string; left: LeftOut[] } | null = null;
    if (source?.names.size) {
      try {
        next = new Writer(source, sources, project, classes, names, theme).write();
      } catch (error) {
        if (!(error instanceof Unread)) throw error;
      }
    }
    if (!next) {
      out.push(node);
      continue;
    }
    left.push(...next.left);
    const deps = [...node.deps];
    let code = next.code;
    if (next.css) {
      const rel = node.rel.replace(/\.\w+$/, '.styled.css');
      const file = resolve(project.root, rel);
      out.push({ file, rel, code: next.css, deps: [], css: true });
      rewritten.set(file, next.css);
      deps.push(file);
      code = code.replace(/^(\s*(?:\/\*[^]*?\*\/\s*|(['"])use client\2;?\s*)*)/, `$1import './${posix.basename(rel)}'; `);
    }
    rewritten.set(node.file, code);
    out.push({ ...node, code, deps });
  }
  return rewritten.size > (project.rewritten?.size ?? 0) ? { nodes: out, project: { ...project, rewritten }, left } : null;
}

/** The theme of an app that has one, the same for as long as it runs: what a style takes of it is known. */
function themeOf(sources: ReadonlyMap<string, Source>, project: Project, classes: Names): Known | null {
  const found: (Known | null)[] = [];
  for (const source of sources.values()) {
    const names = new Set(source.body.flatMap((one) => (t.isImportDeclaration(one) && PACKAGES.has(one.source.value) ? one.specifiers.filter((s) => t.isImportSpecifier(s) && t.isIdentifier(s.imported, { name: 'ThemeProvider' })).map((s) => s.local.name) : [])));
    if (!names.size) continue;
    const writer = new Writer(source, sources, project, classes, new Set(), null);
    writer.isInside = true;
    for (const statement of source.body) if (!t.isImportDeclaration(statement)) t.traverseFast(statement, (node) => {
      if (t.isJSXOpeningElement(node) && t.isJSXIdentifier(node.name) && names.has(node.name.name)) {
        const given = node.attributes.find((one) => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'theme' }));
        const code = t.isJSXAttribute(given) && t.isJSXExpressionContainer(given.value) && t.isExpression(given.value.expression) ? given.value.expression : null;
        found.push(code && writer.valueOf(code));
      } else if (t.isIdentifier(node) && names.has(node.name)) found.push(null);
    });
  }
  const [only] = found;
  return only && found.every((one) => one?.value === only.value) && t.isObjectExpression(only.value) ? only : null;
}

/** An expression with the name and the file it was found under. */
interface Known {
  value: t.Expression;
  name: string;
  source: Source;
}

function sourceOf(node: GraphNode): Source {
  const { body } = parseSource(node.code, node.file).program;
  const names = new Map<string, string>();
  const tops = new Map<string, t.Expression>();
  const exported = new Map<string, string>();
  for (const statement of body) {
    if (t.isImportDeclaration(statement) && PACKAGES.has(statement.source.value) && statement.importKind !== 'type') {
      for (const one of statement.specifiers) {
        const wanted = t.isImportDefaultSpecifier(one) ? 'styled' : t.isImportSpecifier(one) ? (t.isIdentifier(one.imported) ? one.imported.name : one.imported.value) : '*';
        if (/^(?:styled|css|keyframes|createGlobalStyle|Global)$/.test(wanted)) names.set(one.local.name, wanted);
      }
    }
    const declared = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
    if (t.isVariableDeclaration(declared, { kind: 'const' })) {
      for (const { id, init } of declared.declarations) {
        if (!t.isIdentifier(id) || !init) continue;
        tops.set(id.name, bare(init));
        if (declared !== statement) exported.set(id.name, id.name);
      }
    }
    if (t.isExportNamedDeclaration(statement) && !statement.source) for (const one of statement.specifiers) if (t.isExportSpecifier(one)) exported.set(t.isIdentifier(one.exported) ? one.exported.name : one.exported.value, one.local.name);
    if (t.isExportDefaultDeclaration(statement)) {
      if (t.isIdentifier(statement.declaration)) exported.set('default', statement.declaration.name);
      else if (t.isExpression(statement.declaration)) {
        tops.set('default', bare(statement.declaration));
        exported.set('default', 'default');
      }
    }
  }
  const inner = new Set<string>();
  const top = new Set<t.Node>(body.flatMap((one) => (t.isExportNamedDeclaration(one) && one.declaration ? [one.declaration] : [one])));
  t.traverseFast(t.program([...body]), (one) => {
    const bound = t.isFunction(one) ? one.params : t.isVariableDeclaration(one) && !top.has(one) ? one.declarations.map(({ id }) => id) : [];
    for (const each of bound) for (const name of Object.keys(t.getBindingIdentifiers(each as t.Node))) inner.add(name);
  });
  return { node, body, names, tops, exported, inner };
}

/** The names of the classes, each only once in the conversion. */
class Names {
  private readonly taken = new Set<string>();
  private readonly known = new Map<string, string>();

  /** The class of a component, the same wherever it is asked for. */
  of(file: string, name: string): string {
    const key = `${file}\0${name}`;
    let found = this.known.get(key);
    if (!found) this.known.set(key, (found = this.free(name === 'default' ? posix.basename(file.replaceAll('\\', '/')).replace(/\W.*$/, '') : name)));
    return found;
  }

  free(name: string): string {
    let found = name;
    for (let n = 2; this.taken.has(found); n++) found = `${name}-${n}`;
    this.taken.add(found);
    return found;
  }
}

/** How `styled.button.attrs(…)<Props>`…`` is put together. */
interface Styled {
  of: { tag: string } | { component: t.Expression };
  attrs: t.Expression[];
  type: string | null;
  style: t.TemplateLiteral | t.Expression;
}

const HTML = /^(?:disabled|checked|type|value|hidden|required|readOnly|href|open|selected|multiple|title|id|name|role|tabIndex|src|alt)$/;
const VOID = /^(?:input|img|br|hr|textarea|area|base|col|embed|source|track|wbr)$/;
const TAKES_SIZE = /^(?:img|svg|canvas|video|iframe|input|path|rect|circle|line|g)$/;
const isDark = (value: string): boolean => value === 'false' || value === 'null' || value === 'undefined' || value === '';

/** A value that depends on props: the words it may come to, each by its condition, or code when it can be anything. */
type Choice = { when: string | null; value: string }[] | null;

/** The class string of an element while it is put together. */
interface Dress {
  /** `Button`, and `props.$big ? 'Button-2' : ''` */
  classes: string[];
  vars: { name: string; code: string }[];
  usesTheme: boolean;
  /** the props that styles ask for */
  asked: Set<string>;
}

class Writer {
  /** set while code inside a component is read, whose names may be its own */
  isInside = false;
  private readonly css: string[] = [];
  private readonly left: LeftOut[] = [];
  private usesTheme = false;
  private readonly types = new Set<string>();
  private readonly changes: Change[] = [];

  constructor(
    private readonly source: Source,
    private readonly sources: ReadonlyMap<string, Source>,
    private readonly project: Project,
    private readonly classes: Names,
    /** components that are drawn as another element somewhere: `<Button as="a">` */
    private readonly asked: ReadonlySet<string>,
    private readonly theme: Known | null,
  ) {}

  write(): { code: string; css: string; left: LeftOut[] } {
    const { node, body, names, tops } = this.source;
    const isTyped = /\.tsx?$/.test(node.file);
    for (const [name, value] of tops) {
      const parts = this.styledOf(value);
      if (parts) this.changes.push({ ...spanOf(value), text: this.component(name, value, parts, isTyped) });
      else if (this.made(value) === 'keyframes') {
        const frames = this.framesOf(name, value);
        this.css.push(frames.css);
        this.changes.push({ ...spanOf(value), text: `'${frames.name}'` });
      } else if (this.made(value) === 'createGlobalStyle') {
        const items = this.itemsFor(value);
        this.globals(items, [], value.loc?.start.line ?? 1);
        this.changes.push({ ...spanOf(value), text: '() => null' });
      }
    }
    this.dressed(body, isTyped);
    // what is left of the package in the file has to have a form of its own
    const gone = new Set<string>();
    for (const statement of body) {
      if (!t.isImportDeclaration(statement) || !PACKAGES.has(statement.source.value) || statement.importKind === 'type') continue;
      const stay = statement.specifiers.filter((one) => !names.has(one.local.name));
      if (stay.length !== statement.specifiers.length) {
        for (const one of statement.specifiers) if (names.has(one.local.name)) gone.add(one.local.name);
        const all = stay.map((one) => (t.isImportSpecifier(one) ? inOneLine(one) : unread()));
        this.changes.push({ ...spanOf(statement), text: all.length ? `import { ${all.join(', ')} } from '${statement.source.value}';` : '' });
      }
    }
    // `const box = css`…`` that is only put into other styles is nothing by itself
    for (const [, value] of tops) if (this.made(value) === 'css') this.changes.push({ ...spanOf(value), text: "''" });
    let code = changed(node.code, this.changes);
    if (this.types.size) code = `import type { ${[...this.types].map((type) => `${type} as Styled${type}`).join(', ')} } from 'react'; ${code}`;
    if (this.usesTheme) {
      const from = [...body].find((one) => t.isImportDeclaration(one) && PACKAGES.has(one.source.value));
      const pack = t.isImportDeclaration(from) && from.source.value.startsWith('@emotion') ? '@emotion/react' : 'styled-components';
      code = `import { useTheme as useStyledTheme } from '${pack}'; ${code}`;
    }
    const after = parseSource(code, node.file).program;
    let isLeft = false;
    t.traverseFast(after, (one) => {
      if ((t.isIdentifier(one) || t.isJSXIdentifier(one)) && gone.has(one.name)) isLeft = true;
    });
    // a name of the package that is a key or a prop somewhere is not the package's
    if (isLeft && usesName(after, gone)) unread();
    return { code, css: this.css.join('\n'), left: this.left };
  }

  /** A type of React's under a name the file has not. */
  private typeOf(name: string): string {
    this.types.add(name);
    return `Styled${name}`;
  }

  /** The styled component another one is made of. */
  basesOf(value: t.Expression): string[] {
    try {
      const of = this.styledOf(value)?.of;
      const base = of && 'component' in of ? this.valueOf(of.component, this.source) : null;
      return base && this.styledOf(base.value, base.source) ? [base.name] : [];
    } catch (error) {
      if (error instanceof Unread) return [];
      throw error;
    }
  }

  /** The rules of a style for the whole page, but for what only running tells: no component wears it. */
  private globals(items: readonly Item[], around: readonly string[], line: number): void {
    for (const item of items) {
      if (item.kind === 'rule') {
        const prelude = this.prelude(item.prelude);
        const isRules = prelude.startsWith('@') && item.items.some((one) => one.kind === 'rule');
        if (isRules) this.globals(item.items, [...around, prelude], line);
        else for (const one of item.items) this.globals([one], [...around, prelude], line);
        continue;
      }
      const at = this.css.length;
      try {
        const dress: Dress = { classes: [''], vars: [], usesTheme: false, asked: new Set() };
        this.rules([item], around, '', dress);
        if (dress.vars.length || dress.classes.length > 1) unread();
      } catch (error) {
        if (!(error instanceof Unread)) throw error;
        this.css.length = at;
        this.left.push({ file: this.source.node.rel, line, what: `${around.at(-1) ?? ''} ${item.kind === 'said' ? item.name : 'styles'}`.trim() });
      }
    }
  }

  /** The package's own function a value is made with: `css`, `keyframes`. */
  private made(value: t.Node, source = this.source): string | null {
    const callee = t.isTaggedTemplateExpression(value) ? value.tag : t.isCallExpression(value) ? value.callee : null;
    return t.isIdentifier(callee) ? (source.names.get(callee.name) ?? null) : null;
  }

  private styledOf(value: t.Expression, source = this.source): Styled | null {
    const isTemplate = t.isTaggedTemplateExpression(value);
    if (!isTemplate && !t.isCallExpression(value)) return null;
    let at: t.Node = isTemplate ? value.tag : value.callee;
    const type = (isTemplate ? value.typeParameters : value.typeParameters) as t.TSTypeParameterInstantiation | null | undefined;
    const attrs: t.Expression[] = [];
    while (t.isCallExpression(at) && t.isMemberExpression(at.callee) && t.isIdentifier(at.callee.property) && /^(?:attrs|withConfig)$/.test(at.callee.property.name)) {
      const [given] = at.arguments;
      if (at.callee.property.name === 'attrs' && t.isExpression(given)) attrs.unshift(given);
      at = at.callee.object;
    }
    const isStyled = (node: t.Node): boolean => t.isIdentifier(node) && source.names.get(node.name) === 'styled';
    let of: Styled['of'] | null = null;
    if (t.isMemberExpression(at) && isStyled(at.object) && t.isIdentifier(at.property)) of = { tag: at.property.name };
    else if (t.isCallExpression(at) && isStyled(at.callee) && t.isExpression(at.arguments[0])) of = t.isStringLiteral(at.arguments[0]) ? { tag: at.arguments[0].value } : { component: at.arguments[0] };
    if (!of) return null;
    if (!isTemplate && value.arguments.length !== 1) unread();
    const style = isTemplate ? value.quasi : value.arguments[0];
    if (!t.isExpression(style)) return unread();
    // `styled.div<Props>` has its types on the template, `styled.div<Props>({…})` on the call
    return { of, attrs, type: type?.params.length ? type.params.map(inOneLine).join(' & ') : null, style };
  }

  /** The styles a value of the package has. */
  private itemsFor(value: t.Expression): Item[] {
    const style = t.isTaggedTemplateExpression(value) ? value.quasi : t.isCallExpression(value) && value.arguments.length === 1 ? value.arguments[0] : value;
    return this.itemsFrom(style);
  }

  private itemsFrom(style: t.Node | null | undefined): Item[] {
    const node = t.isExpression(style) ? bare(style) : style;
    const items = t.isTemplateLiteral(node) ? itemsOf(node) : t.isObjectExpression(node) ? itemsIn(node) : null;
    return items ?? unread();
  }

  private framesOf(name: string, value: t.Expression): { name: string; css: string } {
    const frames = this.classes.of(this.source.node.file, name);
    const inside = this.itemsFor(value).map((item) => {
      if (item.kind !== 'rule') return unread();
      const said = item.items.map((one) => (one.kind === 'said' ? `${one.name}: ${this.fixed(one.value)};` : unread()));
      return `${this.fixed(item.prelude)} { ${said.join(' ')} }`;
    });
    return { name: frames, css: `@keyframes ${frames} { ${inside.join(' ')} }` };
  }

  /** Text whose code is known while converting. */
  private fixed(pieces: readonly Piece[]): string {
    return pieces.map((piece) => (typeof piece === 'string' ? piece : (this.known(piece) ?? unread()))).join('');
  }

  /** The value of an expression that is the same wherever and whenever it runs; null when it is not. */
  private known(code: t.Expression, source = this.source, depth = 0): string | null {
    const node = bare(code);
    if (depth > 20) return null;
    if (t.isStringLiteral(node) || t.isNumericLiteral(node)) return String(node.value);
    if (t.isBooleanLiteral(node) || t.isNullLiteral(node)) return '';
    if (t.isTemplateLiteral(node)) {
      const parts = node.expressions.map((one) => (t.isExpression(one) ? this.known(one, source, depth + 1) : null));
      return parts.includes(null) ? null : node.quasis.map((quasi, i) => (quasi.value.cooked ?? '') + (parts[i] ?? '')).join('');
    }
    if (t.isUnaryExpression(node, { operator: '-' })) return minus(this.known(node.argument, source, depth + 1));
    if (t.isBinaryExpression(node) && t.isExpression(node.left)) {
      const [a, b] = [this.known(node.left, source, depth + 1), this.known(node.right, source, depth + 1)];
      if (a === null || b === null || a === '' || b === '') return null;
      const [x, y] = [Number(a), Number(b)];
      if (Number.isNaN(x) || Number.isNaN(y)) return node.operator === '+' ? a + b : null;
      return node.operator === '+' ? String(x + y) : node.operator === '-' ? String(x - y) : node.operator === '*' ? String(x * y) : node.operator === '/' ? String(x / y) : null;
    }
    if (t.isLogicalExpression(node) && node.operator !== '&&') {
      const first = this.known(node.left, source, depth + 1);
      return first === null || first === '0' ? null : first === '' ? this.known(node.right, source, depth + 1) : first;
    }
    if (t.isCallExpression(node) && t.isExpression(node.callee)) return this.answer(node, source, depth);
    const found = this.valueOf(node, source, depth);
    if (!found) return null;
    if (this.made(found.value, found.source) === 'keyframes') return this.classes.of(found.source.node.file, found.name);
    if (this.styledOf(found.value, found.source)) return `.${this.classes.of(found.source.node.file, found.name)}`;
    return found.value === node ? null : this.known(found.value, found.source, depth + 1);
  }

  /** What `theme.space(2)` or `rem(12)` gives back, of a function of the project that is one expression. */
  private answer({ callee, arguments: args }: t.CallExpression, source: Source, depth: number): string | null {
    const found = t.isExpression(callee) ? this.valueOf(callee, source, depth + 1) : null;
    const fn = found?.value;
    if (!found || !t.isArrowFunctionExpression(fn) || !t.isExpression(fn.body) || fn.async) return null;
    const names = new Map<string, t.Expression>();
    for (const [i, param] of fn.params.entries()) {
      const given = args[i];
      const [left, right] = t.isAssignmentPattern(param) ? [param.left, param.right] : [param, null];
      const said = given ? (t.isExpression(given) ? this.known(given, source, depth + 1) : null) : right && this.known(right, found.source, depth + 1);
      if (!t.isIdentifier(left) || !said) return null;
      names.set(left.name, /^[\d.]+$/.test(said) ? t.numericLiteral(Number(said)) : t.stringLiteral(said));
    }
    const body = t.program([t.expressionStatement(t.cloneNode(fn.body))]);
    let isOpen = false;
    const put = (node: t.Node): void => {
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, key);
        const isName = (t.isMemberExpression(node) && key === 'property' && !node.computed) || (t.isObjectProperty(node) && key === 'key' && !node.computed);
        const next = (one: unknown): unknown => {
          if (!t.isNode(one)) return one;
          if (t.isFunction(one)) isOpen = true;
          if (!isName && t.isIdentifier(one) && names.has(one.name)) return t.cloneNode(names.get(one.name)!);
          put(one);
          return one;
        };
        Reflect.set(node, key, Array.isArray(child) ? child.map(next) : next(child));
      }
    };
    put(body);
    const [only] = body.body;
    return isOpen || !t.isExpressionStatement(only) ? null : this.known(only.expression, found.source, depth + 1);
  }

  /** What a name, or a member of an object, was given at the top of a file of the project. */
  valueOf(code: t.Expression, source = this.source, depth = 0): Known | null {
    const node = bare(code);
    if (depth > 20) return null;
    if (t.isIdentifier(node)) {
      if (node.name === 'ownTheme') return this.theme;
      if (this.isInside && source.inner.has(node.name)) return null;
      const own = source.tops.get(node.name);
      if (own) return t.isIdentifier(own) ? this.valueOf(own, source, depth + 1) : { value: own, name: node.name, source };
      for (const statement of source.body) {
        if (!t.isImportDeclaration(statement)) continue;
        const one = statement.specifiers.find((s) => s.local.name === node.name);
        if (!one || t.isImportNamespaceSpecifier(one)) continue;
        return this.exportOf(source, statement.source.value, t.isImportDefaultSpecifier(one) ? 'default' : t.isIdentifier(one.imported) ? one.imported.name : one.imported.value, depth + 1);
      }
      return null;
    }
    if (!t.isMemberExpression(node)) return null;
    const key = !node.computed && t.isIdentifier(node.property) ? node.property.name : t.isExpression(node.property) ? this.known(node.property, source, depth + 1) : null;
    const holder = key === null ? null : this.valueOf(node.object, source, depth + 1);
    if (!holder || !t.isObjectExpression(holder.value) || holder.value.properties.some((one) => t.isSpreadElement(one))) return null;
    const member = holder.value.properties.find((one) => t.isObjectProperty(one) && (t.isIdentifier(one.key) && !one.computed ? one.key.name : t.isStringLiteral(one.key) || t.isNumericLiteral(one.key) ? String(one.key.value) : null) === key);
    return t.isObjectProperty(member) && t.isExpression(member.value) ? { value: bare(member.value), name: `${holder.name}-${key}`, source: holder.source } : null;
  }

  private exportOf(source: Source, from: string, name: string, depth: number): Known | null {
    const file = resolveLocal(source.node.file, from, this.project);
    const other = file ? this.sources.get(file) : undefined;
    if (!other || depth > 20) return null;
    const local = other.exported.get(name);
    if (local) return this.valueOf(t.identifier(local), other, depth + 1);
    for (const one of other.body) {
      if (t.isExportAllDeclaration(one)) {
        const found = this.exportOf(other, one.source.value, name, depth + 1);
        if (found) return found;
      }
      if (t.isExportNamedDeclaration(one) && one.source) {
        const passed = one.specifiers.find((s) => t.isExportSpecifier(s) && (t.isIdentifier(s.exported) ? s.exported.name : s.exported.value) === name);
        if (t.isExportSpecifier(passed)) return this.exportOf(other, one.source.value, passed.local.name, depth + 1);
      }
    }
    return null;
  }

  // ——— a component ———

  private component(name: string, whole: t.Expression, { of, attrs, type, style }: Styled, isTyped: boolean): string {
    const own = this.classes.of(this.source.node.file, name);
    const dress: Dress = { classes: [own], vars: [], usesTheme: false, asked: new Set() };
    this.fixedProps = new Map();
    const defaults = this.defaultsOf(name);
    // what `.attrs` says goes over what the component is given, for its styles too
    const given = attrs.map((one) => this.attributes(one, dress));
    const node = bare(style as t.Expression);
    // `styled.div((props) => ({ … }))`, and `styled.div((props) => css`…`)`
    this.rules(t.isFunction(node) ? [{ kind: 'code', code: node as t.Expression }] : this.itemsFrom(node), [], own, dress);
    if (!this.css.some((rule) => rule.includes(`.${own} `) || rule.includes(`.${own}{`))) this.css.push(`.${own} { }`);
    const tag = 'tag' in of ? of.tag : null;
    const drawn = tag ?? inOneLine((of as { component: t.Expression }).component);
    if (tag === null && !/^[A-Z][\w.]*$/.test(drawn)) unread();
    const isPassed = this.basesOf(whole).length > 0;
    const isAny = this.asked.has(name) && !isPassed;
    const strip = [...new Set([...dress.asked, ...(defaults ?? []).map((one) => one.key)])].filter((prop) => tag !== null && !HTML.test(prop) && !(TAKES_SIZE.test(tag) && /^(?:width|height|size|color|fill|stroke)$/.test(prop)));
    const worn = given.map((one) => (one.className ? ` \${${one.className} ?? ''}` : '')).join('');
    const words = `\`${dress.classes.join(' ')}${worn} \${className ?? ''}\``;
    const vars = dress.vars.map((one) => `'${one.name}': ${one.code}`).join(', ');
    const isEmpty = tag !== null && VOID.test(tag);
    const props = !isTyped ? '' : tag !== null ? `${this.typeOf('ComponentPropsWithRef')}<'${tag}'>` : `${this.typeOf('ComponentProps')}<typeof ${drawn}>`;
    const passed = (defaults ?? []).filter(({ key }) => !strip.includes(key)).map(({ key, local }) => `${key}={${local}}`).join(' ');
    const parts = [...(defaults ?? []).map((one) => one.code), ...strip.filter((prop) => !defaults?.some((one) => one.key === prop)).map((prop) => (/^[\w$]+$/.test(prop) ? `${prop}: _${prop.replace(/\W/g, '')}` : unread())), ...(isAny ? [`as: Tag = ${tag === null ? drawn : `'${tag}'`}`] : []), 'className', 'style', ...(isEmpty ? [] : ['children']), '...rest'];
    if (dress.usesTheme) this.usesTheme = true;
    const put = [vars, ...given.map((one) => one.style && `...${one.style}`)].filter(Boolean).join(', ');
    const styles = put ? `style={{ ${put}, ...style }${isTyped ? ` as ${this.typeOf('CSSProperties')}` : ''}}` : 'style={style}';
    const open = `${isAny ? 'Tag' : drawn} {...rest} ${passed} ${given.map((one) => one.props).join(' ')} className={${words}} ${styles}`;
    const markup = isEmpty ? `<${open} />` : `<${open}>{children}</${isAny ? 'Tag' : drawn}>`;
    const typed = isTyped ? `: ${tag === null ? props : `Omit<${props}, ${strip.length ? strip.map((prop) => `'${prop}'`).join(' | ') : 'never'}>`}${type ? ` & ${type}` : ''}${this.asked.has(name) ? ' & { as?: any; [more: string]: any }' : ''}` : '';
    return `(own${typed}) => { ${dress.usesTheme ? 'const ownTheme = useStyledTheme(); ' : ''}const { ${parts.join(', ')} } = own; return ${markup}; }`;
  }

  /** `Button.defaultProps = { size: 'sm' }`: React asks no function component for them any more, but the package does. */
  private defaultsOf(name: string): { key: string; local: string; code: string }[] | null {
    for (const statement of this.source.body) {
      const code = t.isExpressionStatement(statement) ? statement.expression : null;
      if (!t.isAssignmentExpression(code) || !t.isMemberExpression(code.left) || !t.isIdentifier(code.left.object, { name }) || !t.isIdentifier(code.left.property, { name: 'defaultProps' })) continue;
      if (!t.isObjectExpression(code.right)) return unread();
      this.changes.push({ ...spanOf(statement), text: '' });
      return code.right.properties.map((one) => {
        if (!t.isObjectProperty(one) || one.computed || !t.isIdentifier(one.key) || !t.isExpression(one.value) || one.key.name === 'theme') return unread();
        const local = `own${one.key.name.charAt(0).toUpperCase()}${one.key.name.slice(1)}`;
        this.fixedProps.set(one.key.name, t.identifier(local));
        return { key: one.key.name, local, code: `${one.key.name}: ${local} = ${inOneLine(one.value)}` };
      });
    }
    return null;
  }

  /** What `.attrs` of the component being written says of its props. */
  private fixedProps = new Map<string, t.Expression>();

  /** `.attrs({ type: 'button' })` as attributes. */
  private attributes(given: t.Expression, dress: Dress): { props: string; className: string | null; style: string | null } {
    const node = bare(given);
    const object = t.isArrowFunctionExpression(node) ? bare(t.isExpression(node.body) ? this.inProps(node, dress) : unread()) : node;
    if (!t.isObjectExpression(object)) return unread();
    const own = new Map<string, t.Expression>();
    for (const one of object.properties) {
      const key = t.isObjectProperty(one) && !one.computed ? (t.isIdentifier(one.key) ? one.key.name : keyValue(one.key)) : null;
      if (key === null || !t.isObjectProperty(one) || !t.isExpression(one.value)) return unread();
      own.set(key, one.value);
    }
    const [className, style] = ['className', 'style'].map((key) => {
      const value = own.get(key);
      own.delete(key);
      return value ? inOneLine(value) : null;
    });
    for (const [key, value] of own) this.fixedProps.set(key, value);
    const props = own.size ? `{...${inOneLine(t.objectExpression([...own].map(([key, value]) => t.objectProperty(t.isValidIdentifier(key) ? t.identifier(key) : t.stringLiteral(key), value))))}}` : '';
    return { props, className: className ?? null, style: style ? `(${style})` : null };
  }

  // ——— the rules ———

  /**
   * Writes styles as rules of the sheet in the order they are said, so that the later wins as it does there. `around` is
   * what they stand in (`@media …`, `&:hover`), `own` the class they are for, and `dress` the element that wears them.
   */
  private rules(items: readonly Item[], around: readonly string[], own: string, dress: Dress | null): void {
    let said: string[] = [];
    const close = (): void => {
      if (said.length) this.css.push(nested(around, own, said.join(' ')));
      said = [];
    };
    for (const item of items) {
      if (item.kind === 'said') {
        const value = this.value(item.value, dress);
        if (typeof value === 'string') {
          if (!isDark(value)) said.push(`${item.name}: ${value};`);
          continue;
        }
        close();
        for (const { when, value: one } of value) if (!isDark(one)) this.css.push(nested(around, this.classFor(own, when, dress), `${item.name}: ${one};`));
      } else if (item.kind === 'rule') {
        close();
        this.rules(item.items, [...around, this.prelude(item.prelude)], own, dress);
      } else {
        close();
        this.block(item.code, around, own, dress, null);
      }
    }
    close();
  }

  private readonly byTest = new Map<string, string>();

  /** The class an element wears while something holds; what is always so is the class of the element itself. */
  private classFor(own: string, when: string | null, dress: Dress | null): string {
    if (when === null) return own;
    if (!dress) return unread();
    const key = `${own}\0${when}`;
    let name = this.byTest.get(key);
    if (!name || !dress.classes.some((one) => one.includes(`'${name}'`))) {
      name = this.classes.free(`${own}-on`);
      this.byTest.set(key, name);
      dress.classes.push(`\${${when} ? '${name}' : ''}`);
    }
    return name;
  }

  private prelude(pieces: readonly Piece[]): string {
    return this.fixed(pieces).trim();
  }

  /** Code that stands where declarations do. */
  private block(code: t.Expression, around: readonly string[], own: string, dress: Dress | null, when: string | null): void {
    const node = bare(code);
    const both = (other: string): string => (when === null ? other : `${when} && ${other}`);
    if (t.isArrowFunctionExpression(node) || t.isFunctionExpression(node)) return this.block(dress ? this.inProps(node, dress) : unread(), around, own, dress, when);
    if (t.isConditionalExpression(node)) {
      const test = this.test(node.test, dress);
      this.block(node.consequent, around, own, dress, both(`(${test})`));
      return this.block(node.alternate, around, own, dress, both(`!(${test})`));
    }
    if (t.isLogicalExpression(node, { operator: '&&' })) return this.block(node.right, around, own, dress, both(`(${this.test(node.left, dress)})`));
    if (t.isStringLiteral(node)) return this.worn(itemsOf(t.templateLiteral([t.templateElement({ raw: node.value, cooked: node.value })], [])) ?? unread(), around, own, dress, when);
    if (t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isIdentifier(node, { name: 'undefined' })) return;
    if (this.made(node) === 'css' || t.isTemplateLiteral(node) || t.isObjectExpression(node)) return this.worn(this.itemsFor(node), around, own, dress, when);
    if (t.isArrayExpression(node)) return node.elements.forEach((one) => (t.isExpression(one) ? this.block(one, around, own, dress, when) : unread()));
    // `SIZES[own.size]`, of an object at the top of the file: a class for each of its keys
    if (t.isMemberExpression(node) && node.computed && t.isExpression(node.property) && this.known(node.property) === null) {
      const table = this.valueOf(node.object, this.source);
      if (!table || !t.isObjectExpression(table.value)) return unread();
      const asked = inOneLine(this.note(node.property, dress));
      for (const one of table.value.properties) {
        const key = t.isObjectProperty(one) && !one.computed ? (t.isIdentifier(one.key) ? one.key.name : keyValue(one.key)) : null;
        if (key === null || !t.isObjectProperty(one) || !t.isExpression(one.value)) return unread();
        this.elsewhere(table.source, () => this.block(one.value as t.Expression, around, own, dress, both(`${/^\w+$/.test(asked) ? asked : `(${asked})`} === ${JSON.stringify(key)}`)));
      }
      return;
    }
    const found = this.valueOf(node, this.source);
    if (!found || found.value === node) return unread();
    // `${Button}` as a piece of styles takes over what that component says
    const styled = this.styledOf(found.value, found.source);
    if (styled) return unread();
    this.elsewhere(found.source, () => this.block(found.value, around, own, dress, when));
  }

  private worn(items: readonly Item[], around: readonly string[], own: string, dress: Dress | null, when: string | null): void {
    this.rules(items, around, this.classFor(own, when, dress), dress);
  }

  /** Reads styles of another file with the names that file has. */
  private elsewhere(source: Source, read: () => void): void {
    const here = this.source;
    Object.assign(this, { source });
    try {
      read();
    } finally {
      Object.assign(this, { source: here });
    }
  }

  /** What a declaration says: text, the texts it may be by a condition, or a variable that is set when it runs. */
  private value(pieces: readonly Piece[], dress: Dress | null): string | NonNullable<Choice> {
    const parts = pieces.map((piece): string | t.Expression => (typeof piece === 'string' ? piece : (this.known(lengthless(piece)) !== null && !isLength(piece) ? this.known(piece)! : piece)));
    const open = parts.filter((part): part is t.Expression => typeof part !== 'string');
    if (!open.length) return parts.join('').trim();
    if (!dress) return unread();
    const inside = open.map((one) => {
      const length = isLength(one);
      const code = bare(lengthless(one));
      const read = t.isArrowFunctionExpression(code) || t.isFunctionExpression(code) ? bare(this.inProps(code, dress)) : bare(this.note(code, dress));
      return { read, length };
    });
    const [only] = inside;
    const choice = inside.length === 1 && only ? this.choices(only.read, dress) : null;
    if (choice) return choice.map(({ when, value }) => ({ when, value: isDark(value) ? '' : parts.map((part) => (typeof part === 'string' ? part : only!.length && /^-?[\d.]+$/.test(value) && value !== '0' ? `${value}px` : value)).join('').trim() }));
    // a variable stands for whole words: `${size}px` is one
    let at = 0;
    let out = '';
    let run: string[] | null = null;
    const end = (): void => {
      if (!run) return;
      const name = `--${dress.classes[0]}-${dress.vars.length + 1}`;
      dress.vars.push({ name, code: run.length === 1 ? run[0]!.replace(/^\$\{([^]*)\}$/, '$1') : `\`${run.join('')}\`` });
      out += `var(${name})`;
      run = null;
    };
    for (const part of parts) {
      if (typeof part !== 'string') {
        const { read, length } = inside[at++]!;
        const code = inOneLine(read);
        const word: string = /[\w%#.-]+$/.exec(run ? '' : out)?.[0] ?? '';
        if (!run) {
          out = out.slice(0, out.length - word.length);
          run = word ? [word] : [];
        }
        run.push(`\${${length ? `typeof (${code}) === 'number' ? (${code}) + 'px' : ${code}` : code}}`);
        continue;
      }
      const lead = run ? (/^[\w%#.-]+/.exec(part)?.[0] ?? '') : '';
      if (run && lead) (run as string[]).push(lead);
      if (part.length > lead.length) end();
      out += part.slice(lead.length);
    }
    end();
    return out.trim();
  }

  /** An expression as the words it may come to; null when one of them is only known when it runs. */
  private choices(node: t.Expression, dress: Dress): Choice {
    const one = bare(node);
    if (t.isIdentifier(one, { name: 'undefined' })) return [{ when: null, value: '' }];
    const known = this.known(one);
    if (known !== null) return [{ when: null, value: known }];
    const under = (test: string, choice: Choice): Choice => choice?.map(({ when, value }) => ({ when: when === null ? test : `${test} && ${when}`, value })) ?? null;
    if (t.isConditionalExpression(one)) {
      const test = this.test(one.test, dress);
      const [yes, no] = [under(`(${test})`, this.choices(one.consequent, dress)), under(`!(${test})`, this.choices(one.alternate, dress))];
      return yes && no ? [...yes, ...no] : null;
    }
    if (t.isLogicalExpression(one, { operator: '&&' })) return under(`(${this.test(one.left, dress)})`, this.choices(one.right, dress));
    if (t.isMemberExpression(one) && one.computed && t.isExpression(one.property)) {
      const table = this.valueOf(one.object, this.source);
      if (!table || !t.isObjectExpression(table.value)) return null;
      const asked = inOneLine(one.property);
      const all = table.value.properties.map((entry) => {
        if (!t.isObjectProperty(entry) || entry.computed || !t.isExpression(entry.value)) return null;
        const key = t.isIdentifier(entry.key) ? entry.key.name : t.isStringLiteral(entry.key) || t.isNumericLiteral(entry.key) ? String(entry.key.value) : null;
        const value = this.known(entry.value, table.source);
        return key === null || value === null ? null : { when: `${/^[\w.$]+$/.test(asked) ? asked : `(${asked})`} === ${JSON.stringify(key)}`, value };
      });
      return all.includes(null) ? null : (all as NonNullable<Choice>);
    }
    return null;
  }

  private test(node: t.Expression, dress: Dress | null): string {
    return inOneLine(this.note(node, dress));
  }

  /** Notes what an expression asks of the props and the theme; a name of another file cannot be asked here. */
  private note(node: t.Expression, dress: Dress | null): t.Expression {
    if (!dress) return unread();
    t.traverseFast(node, (one) => {
      if (t.isMemberExpression(one) && t.isIdentifier(one.object, { name: 'own' }) && !one.computed && t.isIdentifier(one.property)) dress.asked.add(one.property.name);
      if (t.isIdentifier(one, { name: 'ownTheme' })) dress.usesTheme = true;
      if (t.isTaggedTemplateExpression(one) || t.isFunction(one)) unread();
    });
    return node;
  }

  /** The value of `(p) => …` for the props of the component, which are called `own` there, and its theme `ownTheme`. */
  private inProps(fn: t.ArrowFunctionExpression | t.FunctionExpression, dress: Dress): t.Expression {
    const { body } = fn;
    const [only] = t.isBlockStatement(body) ? body.body : [];
    const value = t.isExpression(body) ? body : t.isBlockStatement(body) && body.body.length === 1 && t.isReturnStatement(only) ? only.argument : null;
    if (!value || fn.params.length > 1) return unread();
    const [param] = fn.params;
    const names = new Map<string, t.Expression>();
    const own = t.identifier('own');
    const member = (of: t.Expression, key: string): t.Expression => (t.isIdentifier(of, { name: 'own' }) && key === 'theme' ? t.identifier('ownTheme') : ((t.isIdentifier(of, { name: 'own' }) && this.fixedProps.get(key)) || t.memberExpression(of, t.identifier(key))));
    const open = (pattern: t.Node | undefined, of: t.Expression): void => {
      if (!pattern) return;
      if (t.isIdentifier(pattern)) names.set(pattern.name, of);
      else if (t.isAssignmentPattern(pattern)) open(pattern.left, t.logicalExpression('??', of, pattern.right));
      else if (t.isObjectPattern(pattern)) for (const one of pattern.properties) t.isObjectProperty(one) && t.isIdentifier(one.key) && !one.computed ? open(one.value, member(of, one.key.name)) : unread();
      else unread();
    };
    open(param, own);
    const put = (node: t.Node, parent: t.Node | null, key: string): t.Node => {
      if (t.isFunction(node)) return unread();
      if (t.isIdentifier(node)) {
        const isName = !(t.isMemberExpression(parent) && key === 'property' && !parent.computed) && !(t.isObjectProperty(parent) && key === 'key' && !parent.computed);
        return isName && names.has(node.name) ? t.cloneNode(names.get(node.name)!) : node;
      }
      const copy = t.cloneNode(node, false);
      for (const name of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, name);
        if (Array.isArray(child)) Reflect.set(copy, name, child.map((one: unknown) => (t.isNode(one) ? put(one, node, name) : one)));
        else if (t.isNode(child)) Reflect.set(copy, name, put(child, node, name));
      }
      if (t.isMemberExpression(copy) && t.isIdentifier(copy.object, { name: 'own' }) && !copy.computed && t.isIdentifier(copy.property)) return copy.property.name === 'theme' ? t.identifier('ownTheme') : (this.fixedProps.get(copy.property.name) ?? copy);
      return copy;
    };
    const out = put(value, null, '') as t.Expression;
    // styles in it are looked at piece by piece, a value as a whole
    t.traverseFast(out, (one) => {
      if (t.isMemberExpression(one) && t.isIdentifier(one.object, { name: 'own' }) && !one.computed && t.isIdentifier(one.property)) dress.asked.add(one.property.name);
      if (t.isIdentifier(one, { name: 'ownTheme' })) dress.usesTheme = true;
    });
    return out;
  }

  // ——— the css prop of Emotion ———

  /** `<p css={[base, isNew && css`…`]}>`: classes of the element. */
  private dressed(body: readonly t.Statement[], isTyped: boolean): void {
    const visit = (node: t.Node, name: string): void => {
      let inside = name;
      if (t.isFunctionDeclaration(node) && node.id) inside = node.id.name;
      if (t.isVariableDeclarator(node) && t.isIdentifier(node.id)) inside = node.id.name;
      if (t.isJSXOpeningElement(node)) {
        const said = node.attributes.find((one) => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'css' }));
        const value = t.isJSXAttribute(said) && t.isJSXExpressionContainer(said.value) && t.isExpression(said.value.expression) ? said.value.expression : null;
        if (said && value) {
          const own = this.classes.free(`${inside}-${t.isJSXIdentifier(node.name) ? node.name.name : 'part'}`);
          const dress: Dress = { classes: [own], vars: [], usesTheme: false, asked: new Set() };
          this.isInside = true;
          this.block(value, [], own, dress, null);
          this.isInside = false;
          const other = node.attributes.find((one) => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'className' }));
          const style = node.attributes.find((one) => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'style' }));
          if (dress.usesTheme || (style && dress.vars.length)) unread();
          const worn = t.isJSXAttribute(other) ? (t.isJSXExpressionContainer(other.value) ? ` \${${inOneLine(other.value.expression)} ?? ''}` : t.isStringLiteral(other.value) ? ` ${other.value.value}` : unread()) : '';
          if (other) this.changes.push({ ...spanOf(other), text: '' });
          const vars = dress.vars.map((one) => `'${one.name}': ${one.code}`).join(', ');
          this.changes.push({ ...spanOf(said), text: `className={\`${dress.classes.join(' ')}${worn}\`}${vars ? ` style={{ ${vars} }${isTyped ? ` as ${this.typeOf('CSSProperties')}` : ''}}` : ''}` });
        }
      }
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child: unknown = Reflect.get(node, key);
        for (const one of Array.isArray(child) ? (child as unknown[]) : [child]) if (t.isNode(one)) visit(one, inside);
      }
    };
    if (/\bcss=\{/.test(this.source.node.code)) for (const statement of body) visit(statement, 'part');
  }
}

const spanOf = (node: t.Node): { start: number; end: number } => ({ start: node.start ?? 0, end: node.end ?? 0 });
const isLength = (code: t.Expression): boolean => t.isCallExpression(code) && t.isIdentifier(code.callee, { name: LENGTH });
const lengthless = (code: t.Expression): t.Expression => (isLength(code) ? ((code as t.CallExpression).arguments[0] as t.Expression) : code);
const keyValue = (key: t.Node): string | null => (t.isStringLiteral(key) || t.isNumericLiteral(key) ? String(key.value) : null);
const minus = (value: string | null): string | null => (value === null || value === '' ? null : value.startsWith('-') ? value.slice(1) : `-${value}`);

/** Whether any of some names is used as a value, a type or an element. */
function usesName(program: t.Node, names: ReadonlySet<string>): boolean {
  let used = false;
  const visit = (node: t.Node): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const one of Array.isArray(child) ? (child as unknown[]) : [child]) {
        if (!t.isNode(one)) continue;
        const isKey = (t.isMemberExpression(node) && key === 'property' && !node.computed) || (t.isObjectProperty(node) && key === 'key' && !node.computed) || (t.isJSXAttribute(node) && key === 'name') || (t.isTSPropertySignature(node) && key === 'key');
        if ((t.isIdentifier(one) || t.isJSXIdentifier(one)) && names.has(one.name) && !isKey) used = true;
        visit(one);
      }
    }
  };
  visit(program);
  return used;
}

/** Declarations in the rules they stand in, with the class they are for in the place of `&`. */
function nested(around: readonly string[], own: string, said: string): string {
  const media = around.filter((one) => one.startsWith('@'));
  let selectors = own ? [`.${own}`] : [];
  for (const prelude of around) {
    if (prelude.startsWith('@')) continue;
    selectors = split(prelude).flatMap((one) => (selectors.length ? selectors.map((up) => (one.includes('&') ? one.replaceAll('&', up) : /^:/.test(one) ? `${up}${one}` : `${up} ${one}`)) : [one]));
  }
  const rule = selectors.length ? `${selectors.join(', ')} { ${said} }` : said;
  return media.reduceRight((inside, one) => `${one} { ${inside} }`, rule);
}

/** A list of selectors as its members: a comma in `:is(a, b)` parts none. */
function split(selectors: string): string[] {
  const out = [''];
  let depth = 0;
  for (const one of selectors) {
    if (one === '(' || one === '[') depth++;
    if (one === ')' || one === ']') depth--;
    if (one === ',' && !depth) out.push('');
    else out[out.length - 1] += one;
  }
  return out.map((one) => one.trim()).filter(Boolean);
}
