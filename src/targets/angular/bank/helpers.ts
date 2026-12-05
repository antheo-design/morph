import * as t from '@babel/types';
import type { ModuleIR, TNode } from '../../../ir/model.js';
import { containsJSX, lowerModuleMarkup, patternNames, unwrap } from '../../../ir/lower.js';

/**
 * Render helpers kept as module code on Angular (`export function renderIcon(icon, size) { … return <Icon … /> }`):
 * the function stays a function and runs as written (its tests, lookups and early returns), and each element it
 * returns becomes a value of the file's template bank, `markup(FileMarkup, 'renderIcon_1', { Icon, size })`, whose
 * `<ng-template let-Icon="Icon" let-size="size">` holds the element's markup. A React element captures the values it
 * reads when it is created, and so does the context object. React's `isValidElement` in such a helper is the runtime's
 * `isMarkup`. Where the values go (rendered by `[morphNode]`, passed to a component that renders them so) is planned
 * across the conversion in plan.ts; a helper whose values go anywhere else stays refused.
 */

export type HelperFn = t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression;

/** One element a helper returns, as a banked template. */
export interface BankPiece {
  /** the template's name in the bank (`renderIcon_1`) */
  name: string;
  /** the element as the module's code holds it (replaced by its value when the statement is written) */
  jsx: t.JSXElement | t.JSXFragment;
  template: TNode;
  /** the helper's names the markup reads: its `let-` variables and its value's context, in source order */
  params: string[];
  moduleNames: string[];
  /** React's key on the element, passed as the value's key */
  key: t.Expression | null;
}

export interface BankHelper {
  name: string;
  /** the module statement that declares it */
  stmt: t.Statement;
  fn: HelperFn;
  exported: boolean;
  pieces: BankPiece[];
}

/** The function a module statement declares under one name: `function f() {}` or `const f = () => …`. */
export function declaredFunction(stmt: t.Statement): { name: string; fn: HelperFn; exported: boolean } | null {
  const exported = t.isExportNamedDeclaration(stmt);
  const d = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
  if (t.isFunctionDeclaration(d) && d.id) return { name: d.id.name, fn: d, exported };
  if (t.isVariableDeclaration(d) && d.kind === 'const' && d.declarations.length === 1) {
    const v = d.declarations[0];
    const init = v?.init ? unwrap(v.init) : null;
    if (v && t.isIdentifier(v.id) && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))) return { name: v.id.name, fn: init, exported };
  }
  return null;
}

/**
 * The expressions a function returns (each `return x`, or an arrow's expression body), and each value one of them may
 * be through `?:` arms, the right side of `&&` / `||` / `??`, and parentheses or type assertions. Nested functions are
 * not entered.
 */
export function returnedValues(fn: HelperFn): t.Expression[] {
  const roots: t.Expression[] = [];
  if (t.isExpression(fn.body)) roots.push(fn.body);
  else {
    const visit = (n: t.Node): void => {
      if (t.isFunction(n) || t.isClass(n)) return;
      if (t.isReturnStatement(n)) {
        if (n.argument) roots.push(n.argument);
        return;
      }
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const v: unknown = Reflect.get(n, key);
        for (const c of Array.isArray(v) ? v : [v]) if (t.isNode(c)) visit(c);
      }
    };
    for (const s of fn.body.body) visit(s);
  }
  const out: t.Expression[] = [];
  const arms = (e: t.Expression): void => {
    const n = unwrap(e);
    out.push(n);
    if (t.isConditionalExpression(n)) {
      arms(n.consequent);
      arms(n.alternate);
    } else if (t.isLogicalExpression(n)) arms(n.right);
  };
  for (const r of roots) arms(r);
  return out;
}

/** Every name a function binds in its own scope: its parameters, its variables and inner function names. */
function functionLocals(fn: HelperFn): Set<string> {
  const out = new Set<string>();
  for (const p of fn.params) for (const n of patternNames(p)) out.add(n);
  const visit = (n: t.Node, top: boolean): void => {
    if (!top && t.isFunction(n)) {
      if (t.isFunctionDeclaration(n) && n.id) out.add(n.id.name);
      return;
    }
    if (t.isVariableDeclarator(n)) for (const name of patternNames(n.id)) out.add(name);
    if (t.isCatchClause(n) && n.param) for (const name of patternNames(n.param)) out.add(name);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(v) ? v : [v]) if (t.isNode(c)) visit(c, false);
    }
  };
  visit(fn.body, true);
  return out;
}

/** React's names the module imports: the named ones by local name, and namespace / default names. */
function reactLocals(mod: ModuleIR): { named: Map<string, string>; namespaces: Set<string> } {
  const named = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const d of mod.imports) {
    if (d.source.value !== 'react' || d.importKind === 'type') continue;
    for (const s of d.specifiers) {
      if (t.isImportSpecifier(s)) {
        if (s.importKind !== 'type') named.set(s.local.name, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);
      } else namespaces.add(s.local.name);
    }
  }
  return { named, namespaces };
}

/** `isValidElement(x)` (or `React.isValidElement(x)`): the calls to rewrite as the runtime's `isMarkup(x)`. */
export function elementTests(mod: ModuleIR, root: t.Node): t.CallExpression[] {
  const { named, namespaces } = reactLocals(mod);
  const out: t.CallExpression[] = [];
  t.traverseFast(root, (n) => {
    if (!t.isCallExpression(n)) return;
    const c = n.callee;
    if (t.isIdentifier(c) && named.get(c.name) === 'isValidElement') out.push(n);
    if (t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object) && namespaces.has(c.object.name) && t.isIdentifier(c.property, { name: 'isValidElement' })) out.push(n);
  });
  return out;
}

/** Whether code reads a React value other than through an element test (types do not count). */
function readsReact(mod: ModuleIR, fn: HelperFn): string | null {
  const { named, namespaces } = reactLocals(mod);
  const tests = new Set<t.Node>(elementTests(mod, fn).map((c) => c.callee));
  let found: string | null = null;
  const visit = (n: t.Node): void => {
    if (found || tests.has(n)) return;
    if (t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSTypeParameterDeclaration(n) || t.isTSTypeParameterInstantiation(n)) return;
    if (t.isIdentifier(n) && (named.has(n.name) || namespaces.has(n.name))) {
      found = named.get(n.name) ?? n.name;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters' || key === 'typeArguments') continue;
      const v: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(v) ? v : [v]) if (t.isNode(c)) visit(c);
    }
  };
  visit(fn.body);
  for (const p of fn.params) visit(p);
  return found;
}

/**
 * The module's render helpers that can become bank values, and why each other function that builds markup cannot.
 * A helper qualifies when every element it builds is one of its returned values (see returnedValues), outside nested
 * functions; it reads no React value but `isValidElement`; and each element lowers as module markup with no diagnostic.
 */
export function bankHelpers(mod: ModuleIR): { helpers: BankHelper[]; refused: Map<string, { why: string; line: number | null }> } {
  const helpers: BankHelper[] = [];
  const refused = new Map<string, { why: string; line: number | null }>();
  for (const stmt of mod.moduleBody) {
    if (!containsJSX(stmt)) continue;
    const decl = declaredFunction(stmt);
    if (!decl) continue;
    const { name, fn, exported } = decl;
    const refuse = (why: string, at: t.Node | null): void => {
      refused.set(name, { why, line: at?.loc?.start.line ?? stmt.loc?.start.line ?? null });
    };
    const returned = new Set<t.Node>(returnedValues(fn));
    // every outermost element is a returned value
    const roots: (t.JSXElement | t.JSXFragment)[] = [];
    let stray: t.Node | null = null;
    const visit = (n: t.Node, inner: boolean): void => {
      if (stray) return;
      if (t.isJSXElement(n) || t.isJSXFragment(n)) {
        if (inner || !returned.has(n)) stray = n;
        else roots.push(n);
        return;
      }
      const nested = t.isFunction(n);
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const v: unknown = Reflect.get(n, key);
        for (const c of Array.isArray(v) ? v : [v]) if (t.isNode(c)) visit(c, inner || nested);
      }
    };
    visit(fn.body, false);
    if (stray) {
      refuse(`${name} builds an element that is not one of the values it returns (in a statement, a nested function or an expression around it)`, stray);
      continue;
    }
    const react = readsReact(mod, fn);
    if (react) {
      refuse(`${name} calls React's \`${react}\``, fn);
      continue;
    }
    const locals = functionLocals(fn);
    const pieces: BankPiece[] = [];
    let failed: string | null = null;
    roots.forEach((jsx, i) => {
      if (failed) return;
      const lowered = lowerModuleMarkup(mod, jsx, locals);
      const problem = lowered.diagnostics.find((d) => d.severity === 'error' || d.severity === 'warning');
      if (problem) {
        failed = problem.message;
        return;
      }
      const keyAttr = t.isJSXElement(jsx) ? jsx.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' })) : undefined;
      const key = keyAttr && t.isJSXExpressionContainer(keyAttr.value) && t.isExpression(keyAttr.value.expression) ? keyAttr.value.expression : keyAttr && t.isStringLiteral(keyAttr.value) ? keyAttr.value : null;
      pieces.push({ name: `${name}_${i + 1}`, jsx, template: lowered.template, params: lowered.reads, moduleNames: lowered.moduleNames, key });
    });
    if (failed) {
      refuse(`its markup has no template form here: ${failed}`, fn);
      continue;
    }
    helpers.push({ name, stmt, fn, exported, pieces });
  }
  return { helpers, refused };
}

/**
 * The statement with each banked element replaced by its value (`make(piece)`) and each element test by `isMarkup`,
 * as a copy: the module's own statement is left as it was.
 */
export function withBankValues(stmt: t.Statement, replace: Map<t.Node, t.Expression>): t.Statement {
  const copy = (n: t.Node): t.Node => {
    const swap = replace.get(n);
    if (swap) return swap;
    const out = t.cloneNode(n, false);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      if (Array.isArray(v)) Reflect.set(out, key, v.map((c: unknown) => (t.isNode(c) ? copy(c) : c)));
      else if (t.isNode(v)) Reflect.set(out, key, copy(v));
    }
    return out;
  };
  const result = copy(stmt);
  if (!t.isStatement(result)) throw new Error('a statement copies as a statement');
  return result;
}
