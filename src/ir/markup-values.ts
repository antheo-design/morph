import * as t from '@babel/types';
import type { ComponentIR, ModuleIR, TNode } from './model.js';
import type { TypeOracle } from './oracle.js';

/**
 * Markup held as a value and rendered where React renders a value (`{tab.icon}` with `icon: ReactNode`). React renders
 * an element there; a template renders text. Converted code holds an element as a snippet (Svelte) or a functional
 * component (Vue), so an expression React's types say may hold an element renders it as markup and the rest of its
 * value as text. When the types cannot say (`any`, a plain object), it stays text, as before.
 */
export function markMarkupValues(mod: ModuleIR, oracle: TypeOracle, helpers: Set<string> = new Set()): void {
  // React's element test, by the names the file imports it under (`isValidElement`, `React.isValidElement`)
  const tests = { named: new Set<string>(), namespaces: new Set<string>() };
  for (const d of mod.imports) {
    if (d.source.value !== 'react' || d.importKind === 'type') continue;
    for (const s of d.specifiers) {
      if (t.isImportSpecifier(s) && s.importKind !== 'type' && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'isValidElement') tests.named.add(s.local.name);
      else if (!t.isImportSpecifier(s)) tests.namespaces.add(s.local.name);
    }
  }
  for (const c of mod.components) {
    const at: At = { file: mod.file, oracle, comp: c, tests, elements: [], helpers };
    visit(c.template, at, []);
    for (const f of c.fragments) visit(f.template, { ...at, params: new Set(f.params.map((p) => p.name)) }, []);
  }
  // the module's render helpers declared as snippets (ir/helper-snippets): their parameters are what a caller passed
  const none: Reader = { bindings: new Map(), propsObject: null };
  for (const f of mod.snippetHelpers?.defs ?? []) visit(f.template, { file: mod.file, oracle, comp: none, tests, elements: [], helpers, params: new Set(f.params.map((p) => p.name)) }, []);
}

/**
 * The module's functions kept as code (`export function renderIcon(icon, size)`, `const triggerIcon = (…) => …`) whose
 * call only computes its value: constants, choices and returns, reading what it is given, calling nothing but React's
 * element test, `String`/`Number`/`Boolean`, and other functions like it (`imported`: those of other files). Each
 * element it builds has no effect either. A template may evaluate such a call more than once, as it reads it.
 */
export function pureModuleFunctions(mod: ModuleIR, imported: Set<string>): Set<string> {
  const fns = new Map<string, t.Function>();
  for (const s of mod.moduleBody) {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isFunctionDeclaration(d) && d.id) fns.set(d.id.name, d);
    if (t.isVariableDeclaration(d) && d.kind === 'const')
      for (const v of d.declarations) {
        let init = v.init;
        while (init && (t.isTSAsExpression(init) || t.isTSSatisfiesExpression(init) || t.isParenthesizedExpression(init))) init = init.expression;
        if (t.isIdentifier(v.id) && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))) fns.set(v.id.name, init);
      }
  }
  const tests = new Set<string>();
  const namespaces = new Set<string>();
  for (const d of mod.imports) {
    if (d.source.value !== 'react' || d.importKind === 'type') continue;
    for (const s of d.specifiers) {
      if (t.isImportSpecifier(s) && s.importKind !== 'type' && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'isValidElement') tests.add(s.local.name);
      else if (!t.isImportSpecifier(s)) namespaces.add(s.local.name);
    }
  }
  const pure = new Set(fns.keys());
  const allowed = (callee: t.Node): boolean =>
    (t.isIdentifier(callee) && (pure.has(callee.name) || imported.has(callee.name) || tests.has(callee.name) || ['String', 'Number', 'Boolean'].includes(callee.name))) ||
    (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object) && namespaces.has(callee.object.name) && t.isIdentifier(callee.property, { name: 'isValidElement' }));
  const effectFree = (fn: t.Function): boolean => {
    let ok = true;
    const walk = (n: t.Node, top: boolean): void => {
      if (!ok) return;
      // a nested function runs later (an event handler), not when the call computes its value
      if (!top && t.isFunction(n)) return;
      if (t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isNewExpression(n) || t.isTaggedTemplateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isUnaryExpression(n, { operator: 'delete' })) ok = false;
      else if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && !allowed(n.callee)) ok = false;
      else if (t.isStatement(n) && !(t.isBlockStatement(n) || t.isReturnStatement(n) || t.isIfStatement(n) || t.isSwitchStatement(n) || (t.isVariableDeclaration(n) && n.kind === 'const') || (top && t.isFunctionDeclaration(n)))) ok = false;
      if (!ok) return;
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters') continue;
        const child: unknown = Reflect.get(n, key);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) walk(c, false);
      }
    };
    walk(fn, true);
    return ok && !fn.async && !fn.generator;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, fn] of fns) {
      if (pure.has(name) && !effectFree(fn)) {
        pure.delete(name);
        changed = true;
      }
    }
  }
  return pure;
}

/**
 * A member read of data (`tab.icon`, `DEFAULT_TABS[0]?.icon`, `item.art`): read again for each form it may take, which
 * changes nothing. Its root is data the component holds or loops over, never a hook's result or the props object (a
 * prop holding markup is a slot or snippet already, a hook's members are getters).
 */
function dataRead(e: t.Expression, comp: Reader): boolean {
  // `steps[i]!.body`, `(step as Step).body`: a read with something said of its type
  const bare = (x: t.Expression): t.Expression => (t.isTSNonNullExpression(x) || t.isTSAsExpression(x) || t.isTSSatisfiesExpression(x) || t.isParenthesizedExpression(x) ? bare(x.expression) : x);
  const key = (x: t.Node): boolean => t.isIdentifier(x) || t.isStringLiteral(x) || t.isNumericLiteral(x) || (t.isBinaryExpression(x) && key(x.left) && key(x.right)) || (t.isMemberExpression(x) && !x.computed && key(x.object)) || (t.isExpression(x) && bare(x) !== x && key(bare(x)));
  let cur: t.Expression = bare(e);
  if (!(t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur))) return false;
  while (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur)) {
    if (cur.computed && !key(cur.property)) return false;
    cur = bare(cur.object);
  }
  if (!t.isIdentifier(cur)) return false;
  const b = comp.bindings.get(cur.name);
  return cur.name !== comp.propsObject && b?.kind !== 'hook' && b?.kind !== 'propsObject' && b?.kind !== 'ref';
}

/** `typeof x === 'number'` (or 'string'): the value tested, known to be text where the test holds. */
function textTested(test: t.Expression | null): t.Expression | null {
  if (!t.isBinaryExpression(test) || !/^[!=]==?$/.test(test.operator) || test.operator.startsWith('!')) return null;
  const [a, b] = [test.left, test.right];
  const of = (x: t.Node, y: t.Node): t.Expression | null => (t.isUnaryExpression(x, { operator: 'typeof' }) && (t.isStringLiteral(y, { value: 'number' }) || t.isStringLiteral(y, { value: 'string' })) ? x.argument : null);
  return of(a, b) ?? of(b, a);
}

/** The function whose markup is read: a component, or none (a module render helper's snippet reads its parameters only). */
type Reader = Pick<ComponentIR, 'bindings' | 'propsObject'>;

/** `text`: values the enclosing branches narrowed to text (the number branch ir/falsy writes for `{n && …}`). */
interface At {
  file: string;
  oracle: TypeOracle;
  comp: Reader;
  /** a render helper's parameters (`renderIcon(icon)` rendering `{icon}`): a value its caller passed, read as data */
  params?: Set<string>;
  /** the names React's `isValidElement` is imported under */
  tests: { named: Set<string>; namespaces: Set<string> };
  /** values an enclosing branch's `isValidElement(x)` test holds to be elements */
  elements: t.Expression[];
  /**
   * functions whose call may return markup held as a value (`renderIcon(opt.icon, 14)`, a module function kept as
   * code, here or in an imported file of the conversion), given for a target that returns such markup as a value (Vue)
   */
  helpers: Set<string>;
}

/** `isValidElement(x)`: the value tested, an element where the test holds. */
function elementTested(test: t.Expression | null, at: At): t.Expression | null {
  if (!t.isCallExpression(test) || test.arguments.length !== 1) return null;
  const c = test.callee;
  const named = t.isIdentifier(c) && at.tests.named.has(c.name);
  const spaced = t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object) && at.tests.namespaces.has(c.object.name) && t.isIdentifier(c.property, { name: 'isValidElement' });
  const arg = test.arguments[0];
  return (named || spaced) && t.isExpression(arg) ? arg : null;
}

function visit(n: TNode, at: At, text: t.Expression[]): void {
  switch (n.type) {
    case 'expr': {
      const param = t.isIdentifier(n.expr) && !!at.params?.has(n.expr.name);
      // a call of a module function that may return markup held as a value: rendered as markup where it is one
      const call = t.isCallExpression(n.expr) && t.isIdentifier(n.expr.callee) && at.helpers.has(n.expr.callee.name) && !at.comp.bindings.has(n.expr.callee.name);
      if (!(param || call || dataRead(n.expr, at.comp)) || !n.expr.loc || text.some((x) => t.isNodesEquivalent(x, n.expr))) return;
      const kind = at.oracle.elementKind(at.file, n.expr.loc);
      if (kind.element && !kind.unknown) n.markup = at.elements.some((x) => t.isNodesEquivalent(x, n.expr)) ? 'element' : true;
      return;
    }
    case 'element':
      for (const a of n.attrs) {
        if (a.kind !== 'slotProp') continue;
        // a render function's parameters are what the render prop hands over (`part={(root) => <b>{root}</b>}`, an
        // element the component built: MarkupArg)
        const own = a.render ? a.render.params.flatMap((p) => (t.isIdentifier(p) ? [p.name] : [])) : [];
        const inner = own.length ? { ...at, params: new Set([...(at.params ?? []), ...own]) } : at;
        for (const c of a.children) visit(c, inner, text);
      }
      for (const c of n.children) visit(c, at, text);
      return;
    case 'if':
      for (const b of n.branches) {
        const tested = textTested(b.test);
        const element = elementTested(b.test, at);
        const inner = element ? { ...at, elements: [...at.elements, element] } : at;
        for (const c of b.children) visit(c, inner, tested ? [...text, tested] : text);
      }
      return;
    case 'slot':
      for (const c of n.fallback) visit(c, at, text);
      return;
    case 'for':
    case 'fragment':
    case 'keyed':
    case 'presence':
      for (const c of n.children) visit(c, at, text);
      return;
    default:
      return;
  }
}
