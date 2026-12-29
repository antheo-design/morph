import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { resolveLocal } from '../../../analyzer/deps.js';
import { traverse } from '../../../analyzer/parse.js';
import type { NativeContext } from '../plan.js';
import { jsxNameOf } from '../tree.js';
import { isTag } from './tags.js';

/** Where a name of a package comes from: `Check` of `lucide-react`. */
export interface Origin {
  from: string;
  name: string;
}

/** One JSX element of the source. */
export interface SourceElement {
  node: t.JSXElement;
  path: NodePath<t.JSXElement>;
  /** as written: `div`, `motion.div`, `Card` */
  name: string;
  /** the web tag it is, also inside `motion.div` and `m.div`; null for a component */
  tag: string | null;
  scope: Scope;
  /** the file it is written in */
  view: FileView;
}

const unseen = new WeakSet<t.Node>();

/** Says of an element that it draws nothing and only passes on what is in it, or what a function in it makes. */
export const passOn = (element: t.JSXElement): void => void unseen.add(element);
export const passesOn = (element: t.Node): boolean => unseen.has(element);

const callers = new WeakSet<t.Node>();

/** Says of an element that it shows what a function in it gives: `<Menu>{({ open }) => …}</Menu>`. */
export const callsChildren = (element: t.JSXElement): void => void callers.add(element);
/** Whether a function is the child of an element that shows what it gives. */
export const isRendered = (fn: NodePath): boolean => !!fn.parentPath?.isJSXExpressionContainer() && (passesOn(fn.parentPath.parent) || callers.has(fn.parentPath.parent));
/** The function an element shows the result of, when it holds one. */
export const renderIn = (node: t.JSXElement): t.ArrowFunctionExpression | t.FunctionExpression | null => {
  const container = callers.has(node) ? node.children.find((child) => t.isJSXExpressionContainer(child) && (t.isArrowFunctionExpression(child.expression) || t.isFunctionExpression(child.expression))) : null;
  return container ? ((container as t.JSXExpressionContainer).expression as t.ArrowFunctionExpression | t.FunctionExpression) : null;
};

/**
 * A source file as the elements pass reads it: its elements in the order they are written, and what names stand for.
 * Built once per file, from the tree before any pass has changed it.
 */
export class FileView {
  readonly elements: SourceElement[] = [];
  private readonly byNode = new Map<t.Node, SourceElement>();
  private readonly motion: ReadonlySet<string>;
  private readonly reorder: ReadonlySet<string>;
  program!: NodePath<t.Program>;

  constructor(readonly ctx: NativeContext) {
    this.motion = new Set([...ctx.ir.motionNames, ...importedFrom(ctx.ast, /^(?:framer-motion|motion)(?:\/|$)/, new Set(['motion', 'm']))]);
    this.reorder = new Set(importedFrom(ctx.ast, /^(?:framer-motion|motion)(?:\/|$)/, new Set(['Reorder'])));
    traverse(ctx.ast, {
      Program: (path) => void (this.program = path),
      JSXElement: (path) => {
        const name = jsxNameOf(path.node.openingElement.name);
        const element: SourceElement = { node: path.node, path, name, tag: this.tagOf(name) ?? this.reorderedTag(name, path.node), scope: path.scope, view: this };
        this.elements.push(element);
        this.byNode.set(path.node, element);
      },
    });
  }

  element(node: t.Node): SourceElement | null {
    return this.byNode.get(node) ?? null;
  }

  private tagOf(name: string): string | null {
    if (isTag(name) && !name.includes('.')) return name;
    const [first = '', second, more] = name.split('.');
    return second && more === undefined && this.motion.has(first) && isTag(second) ? second : null;
  }

  /** The list of Motion's `<Reorder.Group>` and the item of its `<Reorder.Item>`: `ul` and `li`, or what `as` says. */
  private reorderedTag(name: string, { openingElement }: t.JSXElement): string | null {
    const [first = '', part] = name.split('.');
    if (!this.reorder.has(first) || (part !== 'Group' && part !== 'Item')) return null;
    const as = openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && attributeName(a) === 'as');
    const tag = as ? valueOfAttribute(as) : null;
    return t.isStringLiteral(tag) && isTag(tag.value) ? tag.value : as ? null : part === 'Group' ? 'ul' : 'li';
  }

  /** The element around an element in its JSX, through fragments, conditions and `.map` callbacks; null at a root. */
  parentOf(element: SourceElement): SourceElement | null {
    return this.around(element.path);
  }

  around(node: NodePath): SourceElement | null {
    let path: NodePath | null = node.parentPath;
    while (path) {
      // markup in an attribute belongs to whoever takes the attribute
      if (path.isJSXAttribute()) return null;
      if (path.isJSXElement() && !passesOn(path.node)) return this.element(path.node);
      if (path.isFunction() && !isCallback(path) && !isRendered(path)) return null;
      if (path.isStatement() && !path.isReturnStatement() && !path.isBlockStatement() && !path.isIfStatement() && !path.isSwitchStatement()) return null;
      path = path.parentPath;
    }
    return null;
  }

  /** The value a name holds for good: the start value of a `const`, a function, a class. Null when it can change or is not of this file. */
  valueOf(name: string, scope: Scope): t.Node | null {
    const binding = scope.getBinding(name);
    if (!binding || !binding.constant) return null;
    const { node } = binding.path;
    if (t.isFunctionDeclaration(node) || t.isClassDeclaration(node)) return node;
    if (!t.isVariableDeclarator(node) || !t.isIdentifier(node.id) || !node.init) return null;
    return isFilledLater(binding, node.init) ? null : node.init;
  }

  private readonly files = new Map<string, string | null>();

  /** The file of the project an import leads to. Looked for once: the disk is slow, and the same name is asked for all the time. */
  private fileAt(source: string): string | null {
    let file = this.files.get(source);
    if (file === undefined) this.files.set(source, (file = resolveLocal(this.ctx.file, source, this.ctx.project)));
    return file;
  }

  /** What an imported name is in the file it comes from, when that file is part of the conversion. */
  imported(name: string, scope: Scope): { view: FileView; exported: string } | null {
    const binding = scope.getBinding(name);
    if (binding?.kind !== 'module' || !t.isImportDeclaration(binding.path.parent)) return null;
    const { node } = binding.path;
    const exported = t.isImportSpecifier(node) ? (t.isIdentifier(node.imported) ? node.imported.name : node.imported.value) : t.isImportDefaultSpecifier(node) ? 'default' : null;
    const file = this.fileAt(binding.path.parent.source.value);
    const other = file ? this.ctx.conversion.files.get(file) : undefined;
    return exported && other ? viewOf(other).behind(exported) : null;
  }

  /** The package an imported name comes from (`lucide-react`), or null for one of the project. */
  packageOf(name: string, scope: Scope): string | null {
    return this.originOf(name, scope)?.from ?? null;
  }

  /**
   * The package an imported name comes from and its name there (`default`, `*` for all of it), also when a file of the
   * project only passes it on (`export { Check } from 'lucide-react'`). Null for a name of the project.
   */
  originOf(name: string, scope: Scope): Origin | null {
    const binding = scope.getBinding(name);
    if (binding?.kind !== 'module' || !t.isImportDeclaration(binding.path.parent)) return null;
    const { node } = binding.path;
    const wanted = t.isImportSpecifier(node) ? (t.isIdentifier(node.imported) ? node.imported.name : node.imported.value) : t.isImportDefaultSpecifier(node) ? 'default' : '*';
    return this.passedOn(binding.path.parent.source.value, wanted, new Set());
  }

  private passedOn(source: string, name: string, seen: Set<NativeContext>): Origin | null {
    const file = this.fileAt(source);
    if (!file) return source.startsWith('.') ? null : { from: source, name };
    const other = this.ctx.conversion.files.get(file);
    if (!other || seen.has(other)) return null;
    seen.add(other);
    return viewOf(other).originOfExport(name, seen);
  }

  private originOfExport(name: string, seen: Set<NativeContext>): Origin | null {
    const { body } = this.ctx.ast.program;
    for (const statement of body) {
      if (t.isExportDefaultDeclaration(statement) && name === 'default') return t.isIdentifier(statement.declaration) ? this.originOf(statement.declaration.name, this.program.scope) : null;
      if (!t.isExportNamedDeclaration(statement)) continue;
      if (statement.declaration && name in t.getBindingIdentifiers(statement.declaration)) return null;
      const one = statement.specifiers.find((s) => (t.isIdentifier(s.exported) ? s.exported.name : s.exported.value) === name);
      if (!one) continue;
      const own = t.isExportSpecifier(one) ? one.local.name : '*';
      return statement.source ? this.passedOn(statement.source.value, own, seen) : this.originOf(own, this.program.scope);
    }
    // a file of the project is asked before a package, whose names are not known here
    const stars = name === 'default' ? [] : body.flatMap((s) => (t.isExportAllDeclaration(s) ? [this.passedOn(s.source.value, name, seen)] : []));
    return stars.find((origin) => origin !== null) ?? null;
  }

  /** What a file of the project gives out under a name, when it is part of the conversion. */
  exportOf(source: string, name: string): { view: FileView; exported: string } | null {
    const file = this.fileAt(source);
    const other = file ? this.ctx.conversion.files.get(file) : undefined;
    return other ? viewOf(other).behind(name) : null;
  }

  private readonly exports = new Map<string, { view: FileView; exported: string } | null>();

  private behind(name: string): { view: FileView; exported: string } | null {
    let found = this.exports.get(name);
    if (found === undefined) this.exports.set(name, (found = this.exportedAs(name, new Set())));
    return found;
  }

  /** The file and the local name behind an export, through `export { X } from` and `export *`. */
  private exportedAs(name: string, seen: Set<FileView>): { view: FileView; exported: string } | null {
    if (seen.has(this)) return null;
    seen.add(this);
    const through = (source: string, wanted: string): { view: FileView; exported: string } | null => {
      const file = this.fileAt(source);
      const other = file ? this.ctx.conversion.files.get(file) : undefined;
      return other ? viewOf(other).exportedAs(wanted, seen) : null;
    };
    for (const statement of this.ctx.ast.program.body) {
      if (t.isExportNamedDeclaration(statement)) {
        for (const s of statement.specifiers) {
          if (!t.isExportSpecifier(s)) continue;
          const as = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
          if (as === name) return statement.source ? through(statement.source.value, s.local.name) : { view: this, exported: s.local.name };
        }
        if (statement.declaration && name in t.getBindingIdentifiers(statement.declaration)) return { view: this, exported: name };
      }
      if (name === 'default' && t.isExportDefaultDeclaration(statement)) {
        const { declaration } = statement;
        if (t.isIdentifier(declaration)) return { view: this, exported: declaration.name };
        if ((t.isFunctionDeclaration(declaration) || t.isClassDeclaration(declaration)) && declaration.id) return { view: this, exported: declaration.id.name };
        return { view: this, exported: 'default' };
      }
    }
    for (const statement of this.ctx.ast.program.body) {
      const found = t.isExportAllDeclaration(statement) ? through(statement.source.value, name) : null;
      if (found) return found;
    }
    return null;
  }

  /** A name of the module's top level, or its unnamed default export. */
  topLevel(name: string): t.Node | null {
    if (name !== 'default') return this.valueOf(name, this.program.scope);
    const statement = this.ctx.ast.program.body.find((s) => t.isExportDefaultDeclaration(s));
    return t.isExportDefaultDeclaration(statement) ? statement.declaration : null;
  }
}

/** Calls that change the list they are made on. */
const CHANGES = new Set(['push', 'unshift', 'splice', 'pop', 'shift', 'sort', 'reverse', 'fill', 'copyWithin']);

/** Whether a constant holds a list or an object that is changed after it was made: `classes.push('on')`, `style.color = 'red'`. */
function isFilledLater({ referencePaths }: Binding, init: t.Expression): boolean {
  const made = bare(init);
  if (!t.isArrayExpression(made) && !t.isObjectExpression(made)) return false;
  return referencePaths.some((reference) => {
    let at: NodePath = reference;
    while (at.key === 'object' && at.parentPath && (at.parentPath.isMemberExpression() || at.parentPath.isOptionalMemberExpression())) at = at.parentPath;
    const { node, parentPath } = at;
    if (!parentPath) return false;
    if (at === reference) return parentPath.isCallExpression() && at.listKey === 'arguments' && at.key === 0 && isAssign(parentPath.node.callee);
    if (parentPath.isAssignmentExpression()) return at.key === 'left';
    if (parentPath.isUpdateExpression() || parentPath.isUnaryExpression({ operator: 'delete' })) return true;
    return at.key === 'callee' && t.isMemberExpression(node) && t.isIdentifier(node.property) && !node.computed && CHANGES.has(node.property.name);
  });
}

const isAssign = (callee: t.Node): boolean => t.isMemberExpression(callee) && t.isIdentifier(callee.object, { name: 'Object' }) && t.isIdentifier(callee.property, { name: 'assign' });

/** A function handed to a call inside markup: `items.map((item) => <li/>)`. */
function isCallback(path: NodePath): boolean {
  const { parentPath } = path;
  return (path.listKey === 'arguments' && !!parentPath?.isCallExpression()) || (path.key === 'callee' && !!parentPath?.isCallExpression());
}

function importedFrom(ast: t.File, source: RegExp, names: ReadonlySet<string>): string[] {
  return ast.program.body.flatMap((s) =>
    t.isImportDeclaration(s) && source.test(s.source.value)
      ? s.specifiers.flatMap((x) => ((t.isImportSpecifier(x) && t.isIdentifier(x.imported) && names.has(x.imported.name)) || t.isImportNamespaceSpecifier(x) ? [x.local.name] : []))
      : [],
  );
}

const views = new WeakMap<NativeContext, FileView>();

export function viewOf(ctx: NativeContext): FileView {
  let view = views.get(ctx);
  if (!view) views.set(ctx, (view = new FileView(ctx)));
  return view;
}

/** An expression without what TypeScript adds around it. */
export function bare(node: t.Expression): t.Expression {
  let inner = node;
  while (t.isTSAsExpression(inner) || t.isTSSatisfiesExpression(inner) || t.isTSNonNullExpression(inner) || t.isTSTypeAssertion(inner) || t.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
}

/** Calls that only work something out: `Math.min(…)`, `el.getBoundingClientRect()`. */
const ASKS = /^(?:Math\.\w+|String|Number|Boolean|(?:.*\.)?(?:getBoundingClientRect|getTotalLength|contains|toFixed|trim|includes))$/;

/** Whether working a value out does nothing else, so that it can be asked twice or not at all. */
export function isQuiet(value: t.Node): boolean {
  if (t.isFunction(value)) return true;
  if (t.isCallExpression(value) || t.isOptionalCallExpression(value)) {
    const { callee } = value;
    const name = t.isIdentifier(callee) ? callee.name : (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property) ? `${t.isIdentifier(callee.object) ? callee.object.name : ''}.${callee.property.name}` : '';
    if (!ASKS.test(name)) return false;
  }
  if (t.isNewExpression(value) || t.isAssignmentExpression(value) || t.isUpdateExpression(value) || t.isAwaitExpression(value) || t.isYieldExpression(value) || t.isTaggedTemplateExpression(value) || t.isJSX(value) || t.isUnaryExpression(value, { operator: 'delete' })) return false;
  return (t.VISITOR_KEYS[value.type] ?? []).every((key) => {
    const child: unknown = Reflect.get(value, key);
    return (Array.isArray(child) ? (child as unknown[]) : [child]).every((c) => !t.isNode(c) || isQuiet(c));
  });
}

/** The attribute of an element, as written; undefined when it has none by that name. */
export function attributeOf(element: t.JSXElement, name: string): t.JSXAttribute | undefined {
  return element.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && attributeName(a) === name);
}

export function attributeName(attribute: t.JSXAttribute): string {
  return t.isJSXNamespacedName(attribute.name) ? `${attribute.name.namespace.name}:${attribute.name.name.name}` : attribute.name.name;
}

/** An attribute's value as an expression: `true` for one with no value. */
export function valueOfAttribute(attribute: t.JSXAttribute): t.Expression {
  const { value } = attribute;
  if (!value) return t.booleanLiteral(true);
  if (t.isJSXExpressionContainer(value)) return t.isJSXEmptyExpression(value.expression) ? t.identifier('undefined') : value.expression;
  return value;
}

/** An attribute's value when it is a plain string, also as `{'text'}`. */
export function textOfAttribute(element: t.JSXElement, name: string): string | null {
  const attribute = attributeOf(element, name);
  if (!attribute) return null;
  const value = bare(valueOfAttribute(attribute));
  return t.isStringLiteral(value) ? value.value : t.isTemplateLiteral(value) && !value.expressions.length ? (value.quasis[0]?.value.cooked ?? null) : null;
}

/** Whether attributes the source does not name can reach the element: `{...props}`. */
export function hasSpread(element: t.JSXElement): boolean {
  return element.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a));
}
