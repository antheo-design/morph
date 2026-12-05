import * as t from '@babel/types';
import type { AttrNode, FragmentDef, FunctionIR, ModuleIR, TNode } from './model.js';
import { containsJSX, lowerModuleFragments, unwrap } from './lower.js';
import { pureModuleFunctions } from './markup-values.js';

/**
 * Svelte: a render helper kept as module code (exported, so other files call it, or called by another helper) has no
 * value form, as a snippet is not a value a function can return with its arguments bound. It becomes a top-level
 * snippet of the module's main component (exported from its module script) with the same parameters, and a predicate
 * of the same arguments (`showsRenderIcon(icon)`) says whether it renders anything, as its own empty returns decide:
 * a call in markup renders the snippet (`{@render renderIcon(icon, 14)}`), and a call passed as a component's prop
 * passes a snippet only while the predicate holds, so the receiver's test of the prop sees what React's did.
 */

type HelperFn = t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration;

interface Helper {
  stmt: t.Statement;
  fn: HelperFn;
  exported: boolean;
  /** a `function` declaration (the predicate is one too) or a `const` arrow */
  declared: boolean;
}

/** The module's functions kept as code, by name, with the statement that declares each. */
function moduleFunctions(mod: ModuleIR): Map<string, Helper> {
  const out = new Map<string, Helper>();
  for (const stmt of mod.moduleBody) {
    const exported = t.isExportNamedDeclaration(stmt);
    const d = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (t.isFunctionDeclaration(d) && d.id) out.set(d.id.name, { stmt, fn: d, exported, declared: true });
    if (t.isVariableDeclaration(d) && d.kind === 'const' && d.declarations.length === 1) {
      const v = d.declarations[0];
      const init = v?.init ? unwrap(v.init) : null;
      if (v && t.isIdentifier(v.id) && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))) out.set(v.id.name, { stmt, fn: init, exported, declared: false });
    }
  }
  return out;
}

/** The names React's `isValidElement` is imported under, and React's namespace names. */
function elementTestNames(mod: ModuleIR): { named: Set<string>; namespaces: Set<string> } {
  const named = new Set<string>();
  const namespaces = new Set<string>();
  for (const d of mod.imports) {
    if (d.source.value !== 'react' || d.importKind === 'type') continue;
    for (const s of d.specifiers) {
      if (t.isImportSpecifier(s) && s.importKind !== 'type' && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'isValidElement') named.add(s.local.name);
      else if (!t.isImportSpecifier(s)) namespaces.add(s.local.name);
    }
  }
  return { named, namespaces };
}

/** Whether the code reads one of the names as a value (not as a property key or a member name). */
function readsAny(root: t.Node, names: Set<string>): boolean {
  let found = false;
  const walk = (n: t.Node, parent: t.Node | null, key: string | null): void => {
    if (found) return;
    if (t.isIdentifier(n) && names.has(n.name)) {
      const member = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'property' && !parent.computed;
      const prop = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && key === 'key' && !parent.computed;
      const typeKey = parent && (t.isTSPropertySignature(parent) || t.isTSMethodSignature(parent)) && key === 'key';
      if (!member && !prop && !typeKey) found = true;
    }
    for (const k of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, k);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) walk(c, n, k);
    }
  };
  walk(root, null, null);
  return found;
}

const BOOLEAN_OPS = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=', 'in', 'instanceof']);

/** Whether a predicate's expression is already a boolean (a comparison, a negation, another predicate's call). */
function isBoolean(e: t.Expression, shows: Set<string>): boolean {
  if (t.isBooleanLiteral(e) || t.isUnaryExpression(e, { operator: '!' })) return true;
  if (t.isBinaryExpression(e)) return BOOLEAN_OPS.has(e.operator);
  if (t.isLogicalExpression(e) && e.operator !== '??') return isBoolean(e.left, shows) && isBoolean(e.right, shows);
  if (t.isCallExpression(e) && t.isIdentifier(e.callee) && shows.has(e.callee.name)) return true;
  return t.isParenthesizedExpression(e) && isBoolean(e.expression, shows);
}

interface PredicateCtx {
  helpers: Set<string>;
  /** helper name → its predicate's name and arity */
  shows: Map<string, { name: string; arity: number }>;
  tests: { named: Set<string>; namespaces: Set<string> };
}

/** `isValidElement(x)` (React's element test) → `typeof x === 'function'` (Svelte's: an element value is a snippet). */
function svelteTests(e: t.Expression, ctx: PredicateCtx): t.Expression | null {
  if (readsAny(e, ctx.helpers) || containsJSX(e)) return null;
  const copy = t.cloneNode(e, true);
  const out = replaceTests(copy, ctx);
  return out;
}

function elementTestArg(e: t.Node, ctx: PredicateCtx): t.Expression | null {
  if (!t.isCallExpression(e) || e.arguments.length !== 1) return null;
  const c = e.callee;
  const named = t.isIdentifier(c) && ctx.tests.named.has(c.name);
  const spaced = t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object) && ctx.tests.namespaces.has(c.object.name) && t.isIdentifier(c.property, { name: 'isValidElement' });
  const arg = e.arguments[0];
  return (named || spaced) && t.isExpression(arg) ? arg : null;
}

function replaceTests(e: t.Expression, ctx: PredicateCtx): t.Expression {
  const arg = elementTestArg(e, ctx);
  if (arg) return t.binaryExpression('===', t.unaryExpression('typeof', replaceTests(arg, ctx)), t.stringLiteral('function'));
  for (const k of t.VISITOR_KEYS[e.type] ?? []) {
    const child: unknown = Reflect.get(e, k);
    if (Array.isArray(child)) child.forEach((c: unknown, i) => t.isNode(c) && t.isExpression(c) && (child[i] = replaceTests(c, ctx)));
    else if (t.isNode(child) && t.isExpression(child)) Reflect.set(e, k, replaceTests(child, ctx));
  }
  return e;
}

/** `!!x` unless it already is a boolean. */
function bool(e: t.Expression, ctx: PredicateCtx): t.Expression {
  return isBoolean(e, new Set([...ctx.shows.values()].map((s) => s.name))) ? e : t.unaryExpression('!', t.unaryExpression('!', e));
}

const FLIPPED: Record<string, '===' | '!==' | '==' | '!='> = { '===': '!==', '!==': '===', '==': '!=', '!=': '==' };

/** `!test`, a comparison flipped (`icon !== 'none'`). */
function not(e: t.Expression): t.Expression {
  const flipped = t.isBinaryExpression(e) ? FLIPPED[e.operator] : undefined;
  if (t.isBinaryExpression(e) && flipped && t.isExpression(e.left)) return t.binaryExpression(flipped, e.left, e.right);
  return t.unaryExpression('!', e);
}

/** `test ? a : b` for booleans, written as plainly as it reads. */
function choose(test: t.Expression, a: t.Expression, b: t.Expression, ctx: PredicateCtx): t.Expression {
  const lit = (e: t.Expression): boolean | null => (t.isBooleanLiteral(e) ? e.value : null);
  const [la, lb] = [lit(a), lit(b)];
  if (la !== null && la === lb) return a;
  if (la === true && lb === false) return bool(test, ctx);
  if (la === false && lb === true) return not(test);
  if (la === true) return t.logicalExpression('||', bool(test, ctx), b);
  if (la === false) return t.logicalExpression('&&', not(test), b);
  if (lb === false) return t.logicalExpression('&&', bool(test, ctx), a);
  if (lb === true) return t.logicalExpression('||', not(test), a);
  return t.conditionalExpression(test, a, b);
}

/**
 * Whether the value a helper returns renders anything, as a boolean expression of the same names: an element always
 * does, `null`, `undefined` and `false` never, literal text when it is not empty, another helper's call as its
 * predicate says, and a test picks between its arms; a value an element test holds to be an element always does. Null
 * for any other value (one passed through may be a number React renders where it is tested).
 */
function presence(e: t.Expression, ctx: PredicateCtx): t.Expression | null {
  const x = unwrap(e);
  if (t.isJSXElement(x) || t.isJSXFragment(x)) return t.booleanLiteral(true);
  if (t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' }) || t.isBooleanLiteral(x, { value: false })) return t.booleanLiteral(false);
  if (t.isConditionalExpression(x)) {
    const test = svelteTests(x.test, ctx);
    const element = elementTestArg(x.test, ctx);
    // `isValidElement(icon) ? icon : null`: the element (a snippet here) is always there
    const a = element && t.isNodesEquivalent(unwrap(x.consequent), element) ? t.booleanLiteral(true) : presence(x.consequent, ctx);
    const b = presence(x.alternate, ctx);
    return test && a && b ? choose(test, a, b, ctx) : null;
  }
  if (t.isLogicalExpression(x) && x.operator === '&&') {
    const left = svelteTests(x.left, ctx);
    const right = presence(x.right, ctx);
    return left && right ? choose(left, right, t.booleanLiteral(false), ctx) : null;
  }
  if (t.isCallExpression(x) && t.isIdentifier(x.callee) && ctx.helpers.has(x.callee.name)) {
    const shows = ctx.shows.get(x.callee.name);
    const args = x.arguments.filter((a): a is t.Expression => t.isExpression(a) && !containsJSX(a) && !readsAny(a, ctx.helpers));
    if (!shows || args.length !== x.arguments.length) return null;
    return t.callExpression(t.identifier(shows.name), args.slice(0, shows.arity).map((a) => replaceTests(t.cloneNode(a, true), ctx)));
  }
  // text written as a literal is there when it is not empty
  if (t.isStringLiteral(x) || t.isNumericLiteral(x)) return t.booleanLiteral(!!x.value);
  if (t.isTemplateLiteral(x) && !x.expressions.length) return t.booleanLiteral(!!x.quasis[0]?.value.cooked);
  // any other value passed through may be a number: React passes 0 on, and the receiver's test of the prop renders it,
  // where a predicate would pass nothing
  return null;
}

/** The predicate's statements: the helper's, each return giving whether its value renders anything. */
function presenceStatements(list: t.Statement[], ctx: PredicateCtx): t.Statement[] | null {
  const out: t.Statement[] = [];
  for (const s of list) {
    const one = presenceStatement(s, ctx);
    if (!one) return null;
    out.push(one);
  }
  return out;
}

function presenceStatement(s: t.Statement, ctx: PredicateCtx): t.Statement | null {
  if (t.isReturnStatement(s)) {
    const value = presence(s.argument ?? t.nullLiteral(), ctx);
    return value ? t.returnStatement(value) : null;
  }
  if (t.isBlockStatement(s)) {
    const body = presenceStatements(s.body, ctx);
    return body ? t.blockStatement(body) : null;
  }
  if (t.isIfStatement(s)) {
    const test = svelteTests(s.test, ctx);
    const yes = presenceStatement(s.consequent, ctx);
    const no = s.alternate ? presenceStatement(s.alternate, ctx) : null;
    return test && yes && (!s.alternate || no) ? t.ifStatement(test, yes, no) : null;
  }
  if (t.isSwitchStatement(s)) {
    const on = svelteTests(s.discriminant, ctx);
    const cases: t.SwitchCase[] = [];
    for (const c of s.cases) {
      const test = c.test ? svelteTests(c.test, ctx) : null;
      const body = presenceStatements(c.consequent, ctx);
      if ((c.test && !test) || !body) return null;
      cases.push(t.switchCase(test, body));
    }
    return on ? t.switchStatement(on, cases) : null;
  }
  if (t.isVariableDeclaration(s) && s.kind === 'const') {
    const decls: t.VariableDeclarator[] = [];
    for (const d of s.declarations) {
      const init = d.init ? svelteTests(d.init, ctx) : null;
      if (!init) return null;
      decls.push(t.variableDeclarator(t.cloneNode(d.id, true), init));
    }
    return t.variableDeclaration('const', decls);
  }
  return null;
}

/** The predicate of a helper: same parameters (the unread ones at the end left out), `: boolean`. */
function predicate(name: string, h: Helper, ctx: PredicateCtx): { stmt: t.Statement; arity: number } | null {
  const params = h.fn.params.filter((p): p is t.Identifier => t.isIdentifier(p));
  if (params.length !== h.fn.params.length) return null;
  let body: t.Statement[] | t.Expression | null;
  if (t.isBlockStatement(h.fn.body)) body = presenceStatements(h.fn.body.body, ctx);
  else body = presence(h.fn.body, ctx);
  if (!body) return null;
  const holder = Array.isArray(body) ? t.blockStatement(body) : body;
  // a parameter the predicate never reads: left out at the end (a call passes fewer arguments), named `_x` before
  const read = (p: t.Identifier): boolean => readsAny(holder, new Set([p.name]));
  let arity = params.length;
  for (let last = params[arity - 1]; last && !read(last); last = params[arity - 1]) arity--;
  const kept = params.slice(0, arity).map((p) => {
    const id = t.cloneNode(p, true);
    if (!read(p)) id.name = `_${id.name}`;
    return id;
  });
  const returnType = t.tsTypeAnnotation(t.tsBooleanKeyword());
  let decl: t.Declaration;
  if (h.declared) {
    const fn = t.functionDeclaration(t.identifier(name), kept, Array.isArray(body) ? t.blockStatement(body) : t.blockStatement([t.returnStatement(body)]));
    fn.returnType = returnType;
    decl = fn;
  } else {
    const fn = t.arrowFunctionExpression(kept, Array.isArray(body) ? t.blockStatement(body) : body);
    fn.returnType = returnType;
    decl = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), fn)]);
  }
  return { stmt: h.exported ? t.exportNamedDeclaration(decl) : decl, arity };
}

/**
 * Decides which of the module's helpers kept as code become snippets (see the file comment): pure ones that build
 * markup or return another such helper's call, read by no other module code, with a fragment form and a predicate.
 * Each one's statement is replaced by its predicate. Only a module with a component has a file to declare snippets in.
 */
export function settleSnippetHelpers(mod: ModuleIR): void {
  const fns = moduleFunctions(mod);
  // why each helper that builds markup stays code, said by its module-jsx error
  const reasons = new Map<string, string>();
  const refuse = (n: string, why: string): void => {
    if (!reasons.has(n) && containsJSX(fns.get(n)?.fn ?? t.nullLiteral())) reasons.set(n, why);
  };
  const settle = (): void => {
    if (reasons.size) mod.snippetRefusals = reasons;
  };
  if (!mod.components.length) {
    for (const n of fns.keys()) refuse(n, 'the file has no component whose markup could declare it');
    return settle();
  }
  const pure = pureModuleFunctions(mod, new Set());
  for (const n of fns.keys()) if (!pure.has(n)) refuse(n, 'its call does more than compute its value (it changes something, or calls a function other than the file\'s own pure ones), so the test could not repeat it');
  const returnsCall = (fn: HelperFn, names: Set<string>): boolean => readsAny(fn.body, names);
  const cands = new Set([...fns].filter(([n, h]) => pure.has(n) && containsJSX(h.fn)).map(([n]) => n));
  if (!cands.size) return settle();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [n, h] of fns) {
      if (!cands.has(n) && pure.has(n) && returnsCall(h.fn, cands)) {
        cands.add(n);
        grew = true;
      }
    }
  }
  const taken = new Set([...mod.moduleJsx.moduleNames, ...mod.components.map((c) => c.name), ...mod.hooks.map((h) => h.name)]);
  const showsName = (n: string): string => {
    const base = `shows${n.charAt(0).toUpperCase()}${n.slice(1)}`;
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
    taken.add(name);
    return name;
  };
  const names = new Map([...cands].map((n) => [n, showsName(n)]));
  const tests = elementTestNames(mod);
  let defs: FragmentDef[] | null = null;
  let preds = new Map<string, { stmt: t.Statement; arity: number }>();
  for (let changed = true; changed && cands.size; ) {
    changed = false;
    const drop = (n: string, why: string): void => {
      cands.delete(n);
      refuse(n, why);
      changed = true;
    };
    // read by other module code or a hook: it stays a value there
    for (const s of mod.moduleBody) {
      const own = [...fns].find(([n, h]) => h.stmt === s && cands.has(n));
      if (own) continue;
      for (const n of [...cands]) if (readsAny(s, new Set([n]))) drop(n, 'other code of the file reads it as a value, which a snippet is not');
    }
    for (const hook of mod.hooks) for (const n of [...cands]) if (hook.items.some((i) => 'node' in i && t.isNode(i.node) && readsAny(i.node, new Set([n])))) drop(n, `the hook ${hook.name} reads it as a value, which a snippet is not`);
    // a helper that calls one that is not a snippet (or builds markup in another helper kept as code)
    for (const n of [...cands]) {
      const h = fns.get(n);
      const others = new Set([...fns.keys()].filter((o) => o !== n && !cands.has(o) && containsJSX(fns.get(o)?.fn ?? t.nullLiteral())));
      if (h && readsAny(h.fn, others)) drop(n, 'it calls another helper of the file that builds markup and is not converted');
    }
    if (changed) continue;
    // the predicates, callees first (a predicate calls the predicates of the helpers it returns)
    preds = new Map();
    const shows = new Map<string, { name: string; arity: number }>();
    const ctx: PredicateCtx = { helpers: new Set(cands), shows, tests };
    for (let progress = true; progress; ) {
      progress = false;
      for (const n of cands) {
        if (preds.has(n)) continue;
        const h = fns.get(n);
        const callees = [...cands].filter((o) => o !== n && h && readsAny(h.fn, new Set([o])));
        if (!h || callees.some((o) => !preds.has(o))) continue;
        const p = predicate(names.get(n) ?? n, h, ctx);
        if (!p) continue;
        preds.set(n, p);
        shows.set(n, { name: names.get(n) ?? n, arity: p.arity });
        progress = true;
      }
    }
    for (const n of [...cands]) if (!preds.has(n)) drop(n, 'whether it renders anything has no exact test: it returns a value it is given (which may be a number React passes on and a receiver renders), or a value of another form');
    if (changed) continue;
    defs = lowerModuleFragments(mod, new Map([...cands].map((n) => [n, fns.get(n)?.fn ?? t.functionExpression(null, [], t.blockStatement([]))])));
    if (!defs) {
      // one at a time, with the helpers it calls, to keep those that convert
      const alone = [...cands].filter((n) => {
        const h = fns.get(n);
        const closure = new Map<string, HelperFn>();
        const add = (m: string): void => {
          const f = fns.get(m);
          if (!f || closure.has(m)) return;
          closure.set(m, f.fn);
          for (const o of cands) if (o !== m && readsAny(f.fn, new Set([o]))) add(o);
        };
        if (h) add(n);
        return !lowerModuleFragments(mod, closure);
      });
      const why = 'its body has no snippet form (only `const` values, `if` and `switch` with early returns, and returned markup convert)';
      if (!alone.length) {
        for (const n of cands) refuse(n, why);
        return settle();
      }
      for (const n of alone) drop(n, why);
    }
  }
  settle();
  if (!defs || !cands.size) return;
  mod.moduleBody = mod.moduleBody.map((s) => {
    const own = [...cands].find((n) => fns.get(n)?.stmt === s);
    return own ? (preds.get(own)?.stmt ?? s) : s;
  });
  for (const n of names.values()) mod.moduleJsx.moduleNames.add(n);
  mod.snippetHelpers = {
    defs,
    exported: new Set([...cands].filter((n) => fns.get(n)?.exported)),
    shows: new Map([...cands].map((n) => [n, { name: names.get(n) ?? n, arity: preds.get(n)?.arity ?? 0 }])),
  };
}

/** helper's local name → the local name its predicate is read under, and the predicate's arity */
export type SnippetHelperUse = Map<string, { shows: string; arity: number }>;

/**
 * Converts what a module's components do with snippet helpers (its own and the ones it imports): a call in markup
 * renders the snippet; a call passed whole as a component's prop is markup passed while its predicate holds; a call in
 * the test of passed markup (`when`) reads the predicate. Returns the helpers whose predicate it reads, and every other
 * read, which has no Svelte form (a snippet is no value a function returns).
 */
export function useSnippetHelpers(mod: ModuleIR, helpers: SnippetHelperUse): { used: Set<string>; leftover: { name: string; comp: string; line?: number }[] } {
  const used = new Set<string>();
  const leftover: { name: string; comp: string; line?: number }[] = [];
  if (!helpers.size) return { used, leftover };
  for (const comp of mod.components) {
    const live = new Map([...helpers].filter(([n]) => !comp.bindings.has(n)));
    if (!live.size) continue;
    const call = (e: t.Node): t.CallExpression | null => {
      const x = t.isExpression(e) ? unwrap(e) : e;
      return t.isCallExpression(x) && t.isIdentifier(x.callee) && live.has(x.callee.name) && x.arguments.every((a) => t.isExpression(a)) ? x : null;
    };
    const shows = (c: t.CallExpression): t.Expression => {
      const name = t.isIdentifier(c.callee) ? c.callee.name : '';
      const h = live.get(name);
      used.add(name);
      const args = c.arguments.filter((a): a is t.Expression => t.isExpression(a));
      return t.callExpression(t.identifier(h?.shows ?? name), args.slice(0, h?.arity ?? 0).map((a) => t.cloneNode(a, true)));
    };
    const render = (c: t.CallExpression): TNode => ({ type: 'render', name: t.isIdentifier(c.callee) ? c.callee.name : '', args: c.arguments.filter((a): a is t.Expression => t.isExpression(a)) });
    // a helper's call where only its truthiness counts: its predicate
    const truthiness = (e: t.Expression): t.Expression => {
      const c = call(e);
      if (c) return shows(c);
      const x = unwrap(e);
      if (t.isConditionalExpression(x)) return t.conditionalExpression(truthiness(x.test), truthiness(x.consequent), truthiness(x.alternate));
      if (t.isLogicalExpression(x)) return t.logicalExpression(x.operator, truthiness(x.left), truthiness(x.right));
      if (t.isUnaryExpression(x, { operator: '!' })) return t.unaryExpression('!', truthiness(x.argument));
      return e;
    };
    const nodes = (list: TNode[]): TNode[] => list.map(node);
    const node = (n: TNode): TNode => {
      switch (n.type) {
        case 'expr': {
          const c = call(n.expr);
          return c ? render(c) : n;
        }
        case 'element':
          n.attrs = n.attrs.map((a): AttrNode => {
            if (a.kind === 'slotProp') {
              a.children = nodes(a.children);
              if (a.when) a.when = truthiness(a.when);
              return a;
            }
            const c = a.kind === 'expr' && n.component ? call(a.expr) : null;
            return c && a.kind === 'expr' ? { kind: 'slotProp', name: a.name, children: [render(c)], when: shows(c) } : a;
          });
          n.children = nodes(n.children);
          return n;
        case 'if':
          for (const b of n.branches) b.children = nodes(b.children);
          return n;
        case 'slot':
          n.fallback = nodes(n.fallback);
          return n;
        case 'for':
        case 'fragment':
        case 'keyed':
        case 'presence':
          n.children = nodes(n.children);
          return n;
        default:
          return n;
      }
    };
    comp.template = node(comp.template);
    for (const f of comp.fragments) f.template = node(f.template);
    for (const v of comp.markupValues ?? []) v.template = node(v.template);
    // any other read: script code, a DOM attribute, an argument
    const names = new Set(live.keys());
    const seen = new Set<string>();
    const report = (root: unknown): void => {
      for (const n of nodesIn(root)) {
        for (const name of names) {
          if (seen.has(name) || !readsAny(n, new Set([name]))) continue;
          seen.add(name);
          leftover.push({ name, comp: comp.name, ...(n.loc ? { line: n.loc.start.line } : {}) });
        }
      }
    };
    report(comp.items);
    report(comp.template);
    report(comp.fragments);
    report(comp.markupValues ?? []);
  }
  for (const hook of mod.hooks) {
    const names = new Set([...helpers.keys()].filter((n) => !hook.bindings.has(n)));
    for (const i of hook.items) {
      const n = 'node' in i && t.isNode(i.node) ? i.node : null;
      const name = n ? [...names].find((x) => readsAny(n, new Set([x]))) : undefined;
      if (n && name) leftover.push({ name, comp: hook.name, ...(n.loc ? { line: n.loc.start.line } : {}) });
    }
  }
  return { used, leftover };
}

/** The Babel nodes held anywhere in IR data (arrays and plain objects), outermost first. */
function nodesIn(root: unknown, out: t.Node[] = [], seen = new WeakSet<object>()): t.Node[] {
  if (Array.isArray(root)) {
    for (const v of root) nodesIn(v, out, seen);
    return out;
  }
  if (!root || typeof root !== 'object' || seen.has(root)) return out;
  seen.add(root);
  if (t.isNode(root)) {
    out.push(root);
    return out;
  }
  if (root instanceof Map || root instanceof Set || root instanceof WeakMap) return out;
  for (const v of Object.values(root)) nodesIn(v, out, seen);
  return out;
}

/** The module-level helpers, as the function holder Svelte's element test replacement reads (`fragments`). */
export function snippetHelperHolder(mod: ModuleIR): FunctionIR & { fragments: FragmentDef[] } {
  return { name: '', file: mod.file, items: [], bindings: new Map(), refs: new WeakMap(), diagnostics: [], moduleNames: new Set(), fragments: mod.snippetHelpers?.defs ?? [] };
}
