import * as t from '@babel/types';

/**
 * A module function that makes components (`const make = (paths: ReactNode) => function Icon({ size = 16, ...rest }: P)
 * { return <svg width={size} {...rest}>{paths}</svg>; }`), called once per component at the top of the module with
 * values fixed when the module loads (`export const IconChevron = make(<path d="m5 7 4 4 4-4" />);`). A template-based
 * target has no component made at run time, so each such call is written as the component it makes, its argument in
 * place of the parameter (`export function IconChevron({ size = 16, ...rest }: P) { return <svg …><path …/></svg>; }`),
 * and the factory goes when nothing else reads it.
 *
 * Exact only where the argument is the same value wherever the component reads it: each argument is markup, text, a
 * number or a module constant, reading only module `const`s, functions, imports and literals, with no call, assignment
 * or function in it (a JSX element made once or made at each render renders the same). The factory is a module `const`
 * (or function declaration) whose parameters are plain names, whose body is the component (an arrow or a function
 * expression, or a block that only returns one), which never assigns its parameters nor declares their names again,
 * and which declares none of the names an argument reads. Any other factory, or call of one, is left as it is (and
 * keeps its `module-jsx` error).
 */
export function componentFactoriesAsComponents(program: t.Program): void {
  const moduleConsts = new Set<string>();
  for (const s of program.body) {
    const d = t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s) ? s.declaration : s;
    if (t.isImportDeclaration(s)) for (const sp of s.specifiers) moduleConsts.add(sp.local.name);
    else if (t.isVariableDeclaration(d) && d.kind === 'const') for (const v of d.declarations) for (const n of Object.keys(t.getBindingIdentifiers(v.id))) moduleConsts.add(n);
    else if ((t.isFunctionDeclaration(d) || t.isClassDeclaration(d)) && d.id) moduleConsts.add(d.id.name);
  }
  const factories = new Map<string, { params: string[]; component: t.ArrowFunctionExpression | t.FunctionExpression; stmt: t.Statement }>();
  for (const s of program.body) {
    const found = factoryOf(s);
    if (found) factories.set(found.name, { params: found.params, component: found.component, stmt: s });
  }
  if (!factories.size) return;
  const rewritten = new Set<string>();
  program.body = program.body.map((s) => {
    const exported = t.isExportNamedDeclaration(s) && s.declaration ? s : null;
    const d = exported ? exported.declaration : s;
    if (!t.isVariableDeclaration(d) || d.kind !== 'const' || d.declarations.length !== 1) return s;
    const v = d.declarations[0];
    if (!v || !t.isIdentifier(v.id) || !t.isCallExpression(v.init) || !t.isIdentifier(v.init.callee)) return s;
    const factory = factories.get(v.init.callee.name);
    if (!factory || v.init.arguments.length > factory.params.length) return s;
    const args = v.init.arguments;
    if (!args.every((a): a is t.Expression => t.isExpression(a) && fixedValue(a, moduleConsts))) return s;
    const inner = boundNames(factory.component);
    if (args.some((a) => [...readNames(a)].some((n) => inner.has(n)))) return s;
    const values = new Map<string, t.Expression>(factory.params.map((p, i) => [p, args[i] ?? t.identifier('undefined')]));
    const fn = componentFrom(v.id.name, factory.component, values);
    fn.loc = d.loc ?? null;
    rewritten.add(v.init.callee.name);
    if (exported) {
      const out = t.exportNamedDeclaration(fn, []);
      out.loc = exported.loc ?? null;
      return out;
    }
    return fn;
  });
  // the factory goes when nothing reads it any more
  for (const name of rewritten) {
    const f = factories.get(name);
    if (!f || t.isExportNamedDeclaration(f.stmt)) continue;
    const reads = program.body.some((s) => s !== f.stmt && readNames(s).has(name));
    if (!reads) program.body = program.body.filter((s) => s !== f.stmt);
  }
}

function unwrap(e: t.Node): t.Node {
  let n = e;
  while (t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n) || t.isParenthesizedExpression(n) || t.isTSNonNullExpression(n)) n = n.expression;
  return n;
}

/** `const make = (a, b) => function C(props) { … }` (or a function declaration returning one): the factory, its parameters and the component. */
function factoryOf(s: t.Statement): { name: string; params: string[]; component: t.ArrowFunctionExpression | t.FunctionExpression } | null {
  let name: string | null = null;
  let fn: t.Function | null = null;
  if (t.isFunctionDeclaration(s) && s.id) {
    name = s.id.name;
    fn = s;
  } else if (t.isVariableDeclaration(s) && s.kind === 'const' && s.declarations.length === 1) {
    const v = s.declarations[0];
    const init = v?.init ? unwrap(v.init) : null;
    if (v && t.isIdentifier(v.id) && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))) {
      name = v.id.name;
      fn = init;
    }
  }
  if (!name || !fn || fn.async || fn.generator || !fn.params.every((p) => t.isIdentifier(p))) return null;
  let body: t.Node | null | undefined = fn.body;
  if (t.isBlockStatement(body)) body = body.body.length === 1 && t.isReturnStatement(body.body[0]) ? body.body[0].argument : null;
  const component = body ? unwrap(body) : null;
  if (!(t.isArrowFunctionExpression(component) || t.isFunctionExpression(component)) || component.async || component.generator) return null;
  // a component: it renders markup
  let jsx = false;
  t.traverseFast(component, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) jsx = true;
  });
  if (!jsx) return null;
  const params = fn.params.map((p) => (p as t.Identifier).name);
  // the parameters are read, never written nor declared again inside the component
  const inner = boundNames(component);
  if (params.some((p) => inner.has(p))) return null;
  let writes = false;
  t.traverseFast(component, (n) => {
    if (t.isAssignmentExpression(n) && t.isIdentifier(n.left) && params.includes(n.left.name)) writes = true;
    if (t.isUpdateExpression(n) && t.isIdentifier(n.argument) && params.includes(n.argument.name)) writes = true;
    if (t.isAssignmentExpression(n) && !t.isIdentifier(n.left)) for (const id of Object.keys(t.getBindingIdentifiers(n.left))) if (params.includes(id)) writes = true;
  });
  return writes ? null : { name, params, component };
}

/** Every name the function declares: its parameters, its locals, its inner functions' (a name an argument reads must be none of them). */
function boundNames(fn: t.Function): Set<string> {
  const out = new Set<string>();
  const add = (n: t.Node | null | undefined): void => {
    if (n) for (const id of Object.keys(t.getBindingIdentifiers(n))) out.add(id);
  };
  if (t.isFunctionExpression(fn) && fn.id) out.add(fn.id.name);
  for (const p of fn.params) add(p);
  t.traverseFast(fn.body, (n) => {
    if (t.isVariableDeclarator(n)) add(n.id);
    else if (t.isFunction(n)) {
      if ((t.isFunctionDeclaration(n) || t.isFunctionExpression(n)) && n.id) out.add(n.id.name);
      for (const p of n.params) add(p);
    } else if (t.isCatchClause(n)) add(n.param);
    else if (t.isClassDeclaration(n) && n.id) out.add(n.id.name);
  });
  return out;
}

/** The names an expression reads (not property keys, member names or JSX attribute names; a JSX tag of a component is read). */
function readNames(e: t.Node): Set<string> {
  const out = new Set<string>();
  const visit = (n: t.Node, parent: t.Node | null, key: string | null): void => {
    if (t.isIdentifier(n)) {
      const prop = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'property' && !parent.computed;
      const objKey = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && key === 'key' && !parent.computed;
      if (!prop && !objKey) out.add(n.name);
    }
    if (t.isJSXOpeningElement(n) || t.isJSXClosingElement(n)) {
      let tag: t.Node = n.name;
      while (t.isJSXMemberExpression(tag)) tag = tag.object;
      if (t.isJSXIdentifier(tag) && /^[A-Z_$]/.test(tag.name)) out.add(tag.name);
    }
    for (const k of t.VISITOR_KEYS[n.type] ?? []) {
      if (k === 'typeAnnotation' || k === 'typeParameters' || k === 'returnType' || k === 'typeArguments') continue;
      const v: unknown = Reflect.get(n, k);
      for (const c of Array.isArray(v) ? v : [v]) if (t.isNode(c) && !c.type.startsWith('TS')) visit(c, n, k);
    }
  };
  visit(e, null, null);
  return out;
}

/** A value fixed when the module loads: markup, literals and module constants, with no call, assignment or function. */
function fixedValue(e: t.Expression, moduleConsts: ReadonlySet<string>): boolean {
  let ok = true;
  t.traverseFast(e, (n) => {
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isFunction(n) || t.isTaggedTemplateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isJSXSpreadChild(n) || t.isUnaryExpression(n, { operator: 'delete' })) ok = false;
  });
  if (!ok) return false;
  return [...readNames(e)].every((n) => moduleConsts.has(n) || n === 'undefined');
}

/** The component the call makes: the factory's component, named, with each argument in place of its parameter. */
function componentFrom(name: string, component: t.ArrowFunctionExpression | t.FunctionExpression, values: Map<string, t.Expression>): t.FunctionDeclaration {
  const fn = t.cloneNode(component, true);
  const swap = (n: t.Node, parent: t.Node | null, key: string | null): t.Node | null => {
    // `{paths}` as a child: the markup itself, as React renders it
    if (t.isJSXExpressionContainer(n) && t.isIdentifier(n.expression) && values.has(n.expression.name) && parent && (t.isJSXElement(parent) || t.isJSXFragment(parent)) && key === 'children') {
      const v = values.get(n.expression.name);
      if (v && (t.isJSXElement(unwrap(v)) || t.isJSXFragment(unwrap(v)))) return t.cloneNode(unwrap(v), true);
    }
    if (t.isObjectProperty(n) && n.shorthand && t.isIdentifier(n.value) && values.has(n.value.name)) {
      const v = values.get(n.value.name);
      return v ? t.objectProperty(t.identifier(n.value.name), t.cloneNode(v, true)) : null;
    }
    if (t.isIdentifier(n) && values.has(n.name)) {
      const prop = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'property' && !parent.computed;
      const objKey = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && key === 'key' && !parent.computed;
      const v = values.get(n.name);
      if (!prop && !objKey && v) return t.cloneNode(v, true);
    }
    return null;
  };
  const walk = (n: t.Node, parent: t.Node | null, key: string | null): t.Node => {
    const swapped = swap(n, parent, key);
    if (swapped) return swapped;
    for (const k of t.VISITOR_KEYS[n.type] ?? []) {
      if (k === 'typeAnnotation' || k === 'typeParameters' || k === 'returnType' || k === 'typeArguments') continue;
      const v: unknown = Reflect.get(n, k);
      if (Array.isArray(v)) for (let i = 0; i < v.length; i++) {
        const c: unknown = v[i];
        if (t.isNode(c)) v[i] = walk(c, n, k);
      }
      else if (t.isNode(v)) Reflect.set(n, k, walk(v, n, k));
    }
    return n;
  };
  const params = fn.params.map((p) => walk(p, fn, 'params') as (typeof fn.params)[number]);
  const body = walk(fn.body, fn, 'body');
  const block = t.isBlockStatement(body) ? body : t.blockStatement([t.returnStatement(body as t.Expression)]);
  const out = t.functionDeclaration(t.identifier(name), params, block);
  out.typeParameters = fn.typeParameters ?? null;
  out.returnType = fn.returnType ?? null;
  return out;
}
