import * as t from '@babel/types';
import { asMarkup } from './names.js';
import { declaredIn, hoistedIn, isJsxValue, isTypeOnly, namesOf, NO_SCOPE, scopeOf, type Scope } from './scope.js';
import type { FormAttr, FormComponent, FormEvent, FormHook, FormNode, FormStep, FormUnit } from './types.js';

/**
 * Walks code and forms with the names in scope at every point. Code can hold markup (`$markup`) and markup holds code, so
 * both walks live here. One visitor serves reading and rewriting: `place.replace` puts another node where this one stands.
 */
export type NameRole = 'read' | 'write' | 'declare';

export interface Place {
  /** the names declared around this point, not counting what the node itself declares inside */
  scope: Scope;
  parent: t.Node | null;
  /** the field of the parent it is in */
  key: string;
  /** for a name or pattern: whether it is read, written or declared here */
  role: NameRole;
  /** puts another node here; the walk does not go into the new one */
  replace(node: t.Node): void;
}

export interface CodeVisitor {
  /** before a node's children; `false` leaves them out */
  enter?(node: t.Node, place: Place): void | false;
  /** after a node's children */
  leave?(node: t.Node, place: Place): void;
  /** every identifier that names a value (not a property, label, tag or type), after `enter` */
  name?(node: t.Identifier | t.JSXIdentifier, place: Place): void;
  /** every form node reached, through the view or through `$markup` */
  node?(node: FormNode, scope: Scope): void | false;
  /** a name a form node declares as plain text (the index of an `each`, a slot's argument), with the scope it opens */
  label?(name: string, scope: Scope, set: (name: string) => void): void;
  step?(step: FormStep, scope: Scope): void | false;
}

type Put = (node: t.Node) => void;

/** Walks one piece of code. Gives back the node that stands there at the end, which is another one when it was replaced. */
export function walkCode<N extends t.Node>(root: N, visitor: CodeVisitor, scope: Scope = NO_SCOPE): N {
  let result: t.Node = root;
  code(root, (n) => (result = n), visitor, scope, 'read', null, '');
  return result as N;
}

function code(node: t.Node, put: Put, v: CodeVisitor, scope: Scope, role: NameRole, parent: t.Node | null, key: string): void {
  if (isTypeOnly(node)) return;
  let here = node;
  const place: Place = {
    scope,
    parent,
    key,
    role,
    replace(n) {
      here = n;
      put(n);
    },
  };
  if (v.enter?.(node, place) === false || here !== node) return;
  if ((t.isIdentifier(node) && namesValue(node, parent, key)) || (t.isJSXIdentifier(node) && namesJsxValue(node, parent, key))) {
    v.name?.(node, place);
    if (here !== node) return;
  } else {
    inside(node, v, scope, role);
  }
  v.leave?.(node, place);
}

/** Whether an identifier in this field names a value, and not a property, a label or a name in another file. */
function namesValue(node: t.Identifier, parent: t.Node | null, key: string): boolean {
  if (!parent) return true;
  switch (parent.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return key === 'object' || parent.computed;
    case 'ObjectProperty':
    case 'ObjectMethod':
    case 'ClassMethod':
    case 'ClassProperty':
    case 'ClassAccessorProperty':
      return key !== 'key' || parent.computed === true;
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return key !== 'label';
    case 'MetaProperty':
    case 'TSEnumMember':
      return key === 'initializer';
    case 'ImportSpecifier':
      return key === 'local';
    case 'ExportSpecifier':
      return key === 'local';
    case 'ExportNamespaceSpecifier':
    case 'ExportDefaultSpecifier':
      return false;
    default:
      return node.name !== '';
  }
}

function namesJsxValue(node: t.JSXIdentifier, parent: t.Node | null, key: string): boolean {
  if (t.isJSXMemberExpression(parent)) return key === 'object';
  return (t.isJSXOpeningElement(parent) || t.isJSXClosingElement(parent)) && isJsxValue(node);
}

/** The children of a node, each with the scope and role it has there. */
function inside(node: t.Node, v: CodeVisitor, scope: Scope, role: NameRole): void {
  const fields = node as unknown as Record<string, unknown>;
  const visit = (key: string, inner: Scope = scope, as: NameRole = 'read'): void => {
    const value = fields[key];
    if (Array.isArray(value)) {
      value.forEach((child: t.Node | null, i) => {
        if (child) code(child, (n) => (value[i] = n), v, inner, as, node, key);
      });
    } else if (value) code(value as t.Node, (n) => (fields[key] = n), v, inner, as, node, key);
  };

  const markup = asMarkup(node);
  if (markup) {
    for (const n of markup) walkNode(n, v, scope);
    return;
  }
  if (t.isFunction(node)) {
    // an expression's own name, then the parameters, then the body: `var` of a parameter's name is that parameter
    const named = t.isFunctionExpression(node) && node.id ? scopeOf([node.id.name], scope) : scope;
    const params = node.params.flatMap((p) => namesOf(p));
    const outer = scopeOf(t.isArrowFunctionExpression(node) ? params : [...params, 'arguments'], named);
    if ('id' in node && node.id) visit('id', t.isFunctionExpression(node) ? named : scope, 'declare');
    if ('key' in node) visit('key');
    visit('params', outer, 'declare');
    if (!t.isBlockStatement(node.body)) return visit('body', outer);
    const taken = new Set(params);
    const body = scopeOf([...declaredIn(node.body.body), ...hoistedIn(node.body).filter((n) => !taken.has(n))], outer);
    return code(node.body, (n) => (fields.body = n), v, body, 'read', node, 'body');
  }
  switch (node.type) {
    case 'File':
    case 'Program': {
      const program = node.type === 'File' ? node.program : node;
      const inner = scopeOf([...declaredIn(program.body), ...hoistedIn(program)], scope);
      return visit(node.type === 'File' ? 'program' : 'body', inner);
    }
    case 'BlockStatement':
    case 'StaticBlock':
    case 'TSModuleBlock':
      // a function's body gets its names above, together with the function's `var`; declaring them again changes nothing
      return visit('body', scopeOf(declaredIn(node.body), scope));
    case 'ForStatement': {
      const inner = node.init && t.isVariableDeclaration(node.init) ? scopeOf(declaredIn([node.init]), scope) : scope;
      visit('init', inner);
      visit('test', inner);
      visit('update', inner);
      return visit('body', inner);
    }
    case 'ForInStatement':
    case 'ForOfStatement': {
      const declares = t.isVariableDeclaration(node.left);
      const inner = declares ? scopeOf(declaredIn([node.left]), scope) : scope;
      visit('left', inner, declares ? 'read' : 'write');
      visit('right');
      return visit('body', inner);
    }
    case 'SwitchStatement': {
      visit('discriminant');
      return visit('cases', scopeOf(declaredIn(node.cases.flatMap((c) => c.consequent)), scope));
    }
    case 'CatchClause': {
      const inner = scopeOf(namesOf(node.param), scope);
      visit('param', inner, 'declare');
      return visit('body', inner);
    }
    case 'ClassDeclaration':
    case 'ClassExpression': {
      const inner = node.type === 'ClassExpression' && node.id ? scopeOf([node.id.name], scope) : scope;
      visit('id', inner, 'declare');
      visit('decorators');
      visit('superClass', inner);
      return visit('body', inner);
    }
    case 'VariableDeclarator':
      visit('id', scope, 'declare');
      return visit('init');
    case 'TSEnumDeclaration':
      visit('id', scope, 'declare');
      return node.body ? visit('body') : visit('members');
    case 'TSModuleDeclaration':
      visit('id', scope, 'declare');
      return visit('body');
    case 'AssignmentExpression':
      visit('left', scope, 'write');
      return visit('right');
    case 'UpdateExpression':
      return visit('argument', scope, 'write');
    // patterns hand their role on to the names inside; the values in them are read
    case 'ObjectPattern':
      return visit('properties', scope, role);
    case 'ArrayPattern':
      return visit('elements', scope, role);
    case 'RestElement':
      return visit('argument', scope, role);
    case 'TSParameterProperty':
      return visit('parameter', scope, role);
    case 'AssignmentPattern':
      visit('left', scope, role);
      return visit('right');
    case 'ObjectProperty':
      if (node.computed) visit('key');
      return visit('value', scope, role);
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      return visit('local', scope, 'declare');
    case 'ImportDeclaration':
      return visit('specifiers');
    case 'ExportNamedDeclaration':
      // `export { size } from './size'` names what is in the other file
      if (!node.source) visit('specifiers');
      return visit('declaration');
    // the value of `x as T` is written through in `(x as T) = …`
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
    case 'TSTypeAssertion':
    case 'ParenthesizedExpression':
      return visit('expression', scope, role);
    default:
      for (const key of t.VISITOR_KEYS[node.type] ?? []) visit(key);
  }
}

/** Walks a view, or any node of one. */
export function walkNode(node: FormNode, v: CodeVisitor, scope: Scope = NO_SCOPE): void {
  if (v.node?.(node, scope) === false) return;
  const expr = (holder: object, key: string, inner: Scope = scope, role: NameRole = 'read'): void => {
    const fields = holder as Record<string, unknown>;
    const value = fields[key] as t.Node | null | undefined | true;
    if (value && value !== true) code(value, (n) => (fields[key] = n), v, inner, role, null, key);
  };
  const attrs = (list: FormAttr[]): void => list.forEach((a) => expr(a, 'value'));
  const events = (list: FormEvent[]): void => list.forEach((e) => expr(e, 'handler'));
  const nodes = (list: FormNode[], inner: Scope = scope): void => list.forEach((n) => walkNode(n, v, inner));
  switch (node.kind) {
    case 'element':
      attrs(node.attrs);
      events(node.events);
      expr(node, 'ref');
      node.motion?.props.forEach((p) => expr(p, 'value'));
      return nodes(node.children);
    case 'component':
      expr(node, 'picks');
      attrs(node.props);
      events(node.events);
      expr(node, 'ref');
      node.motion?.props.forEach((p) => expr(p, 'value'));
      return node.slots.forEach((s) => {
        const inner = s.args.length ? scopeOf(s.args, scope) : scope;
        s.args.forEach((a, i) => v.label?.(a, inner, (to) => (s.args[i] = to)));
        nodes(s.children, inner);
      });
    case 'text':
      return;
    case 'value':
      return expr(node, 'expr');
    case 'when':
      return node.branches.forEach((b) => {
        expr(b, 'test');
        nodes(b.children);
      });
    case 'each': {
      expr(node, 'list');
      const inner = scopeOf([...namesOf(node.item), ...(node.index ? [node.index] : []), ...node.locals.flatMap((d) => declaredIn([d]))], scope);
      expr(node, 'item', inner, 'declare');
      if (node.index) v.label?.(node.index, inner, (to) => (node.index = to));
      node.locals.forEach((d, i) => code(d, (n) => (node.locals[i] = n as t.VariableDeclaration), v, inner, 'read', null, 'locals'));
      expr(node, 'key', inner);
      return nodes(node.children, inner);
    }
    case 'slot':
      node.args.forEach((a, i) => code(a, (n) => (node.args[i] = n as t.Expression), v, scope, 'read', null, 'args'));
      return nodes(node.fallback);
    case 'group': {
      const locals = node.locals ?? [];
      const inner = locals.length ? scopeOf(declaredIn(locals), scope) : scope;
      locals.forEach((d, i) => code(d, (n) => (locals[i] = n as t.VariableDeclaration), v, inner, 'read', null, 'locals'));
      return nodes(node.children, inner);
    }
    case 'keyed':
      expr(node, 'key');
      return nodes(node.children);
    case 'presence':
      attrs(node.attrs);
      return nodes(node.children);
    case 'portal':
      expr(node, 'to');
      return nodes(node.children);
    case 'html':
      return expr(node, 'value');
  }
}

/** Walks one step; the names it declares belong to the component and are already in `scope`. */
export function walkStep(step: FormStep, v: CodeVisitor, scope: Scope = NO_SCOPE): void {
  if (v.step?.(step, scope) === false) return;
  const fields = step as unknown as Record<string, unknown>;
  const expr = (key: string, role: NameRole = 'read'): void => {
    const value = fields[key];
    if (Array.isArray(value)) value.forEach((n: t.Node, i) => code(n, (to) => (value[i] = to), v, scope, role, null, key));
    else if (value && typeof value === 'object') code(value as t.Node, (n) => (fields[key] = n), v, scope, role, null, key);
  };
  switch (step.kind) {
    case 'cell':
    case 'box':
      return expr('init');
    case 'reducer':
      expr('reduce');
      return expr('init');
    case 'derived':
      expr('given');
      expr('value');
      return expr('deps');
    case 'taken':
      expr('given');
      expr('pattern', 'declare');
      return expr('value');
    case 'function':
      expr('node');
      return expr('deps');
    case 'effect':
      expr('given');
      expr('body');
      return expr('deps');
    case 'provide':
      expr('given');
      return expr('value');
    case 'hook':
      expr('pattern', 'declare');
      return expr('call');
    case 'expose':
      expr('members');
      return expr('deps');
    case 'run':
      return expr('statements');
    case 'element':
    case 'id':
    case 'context':
      return;
  }
}

export function walkComponent(c: FormComponent, v: CodeVisitor, outer: Scope = NO_SCOPE): void {
  const scope = scopeOf(c.names.keys(), outer);
  for (const p of c.props) if (p.fallback) code(p.fallback, (n) => (p.fallback = n as t.Expression), v, scope, 'read', null, 'fallback');
  for (const s of c.steps) walkStep(s, v, scope);
  walkNode(c.view, v, scope);
}

export function walkHook(h: FormHook, v: CodeVisitor, outer: Scope = NO_SCOPE): void {
  const scope = scopeOf([...h.names.keys(), ...h.params.flatMap((p) => namesOf(p))], outer);
  h.params.forEach((p, i) => code(p, (n) => (h.params[i] = n as (typeof h.params)[number]), v, scope, 'declare', null, 'params'));
  for (const s of h.steps) walkStep(s, v, scope);
  if (h.returns) code(h.returns, (n) => (h.returns = n as t.Expression), v, scope, 'read', null, 'returns');
}

/** The names a whole file declares or imports, which every component and hook of it can read. */
export function moduleScope(unit: FormUnit): Scope {
  return scopeOf([
    ...unit.imports.filter((i) => !i.typeOnly).map((i) => i.local),
    ...declaredIn(unit.module),
    ...unit.module.flatMap((s) => (t.isVariableDeclaration(s) ? s.declarations.flatMap((d) => namesOf(d.id)) : [])),
    ...unit.contexts.map((c) => c.name),
    ...unit.components.map((c) => c.name),
    ...unit.hooks.map((h) => h.name),
  ]);
}

export function walkUnit(unit: FormUnit, v: CodeVisitor): void {
  const scope = moduleScope(unit);
  unit.module.forEach((s, i) => code(s, (n) => (unit.module[i] = n as t.Statement), v, scope, 'read', null, 'module'));
  for (const c of unit.contexts) if (c.fallback) code(c.fallback, (n) => (c.fallback = n as t.Expression), v, scope, 'read', null, 'fallback');
  for (const h of unit.hooks) walkHook(h, v, scope);
  for (const c of unit.components) walkComponent(c, v, scope);
}
