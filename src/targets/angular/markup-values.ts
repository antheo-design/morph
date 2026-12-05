import * as t from '@babel/types';
import type { ComponentIR, ModuleIR, TNode } from '../../ir/model.js';
import { templateExpressions } from '../shared/inline.js';

/**
 * A component that tells markup apart itself (`isValidElement(art) ? art : art[state]`, the "art" family): on Angular
 * the markup a parent passes is a `TemplateRef`, so React's element test is `art instanceof TemplateRef`, React's
 * `ReactNode` in the component's types also takes a `TemplateRef`, and a value that may hold markup renders through
 * `ngTemplateOutlet` where React renders it (`{picture}`). That is exact only when every read of such a value is one
 * this module can follow: a presence or `typeof` test, a member read, a value carried to a derived value (`picture`),
 * or the rendered value itself. `markupReads` says whether it is, and which rendered values are templates.
 */

/** The rendered `{picture}` nodes whose value may be a template (printed with the outlet). */
export const TEMPLATE_VALUES = new WeakSet<TNode>();

/**
 * Whether a component takes a parent's markup as templates (null) or why not, decided once per component: the
 * component's own emission and a parent's (which asks before passing templates) see the same answer, whichever file
 * is emitted first.
 */
const DECIDED = new WeakMap<ComponentIR, string | null>();

export function takesMarkupTemplates(comp: ComponentIR, testsElements: () => boolean, isElement: ((e: t.Expression) => boolean) | null, moduleFn: ModuleFn = () => null): string | null {
  const known = DECIDED.get(comp);
  if (known !== undefined) return known;
  const why = !testsElements() && !(isElement && rendersDerivedMarkup(comp, isElement)) ? `${comp.name} does not tell markup apart (no isValidElement test)` : !isElement ? 'no types to follow the value with' : markupReads(comp, isElement, moduleFn);
  DECIDED.set(comp, why);
  return why;
}

/** A function the module declares, by name (`const isPerState = (art) => …`, `function isPerState(art) {…}`), or null. */
export type ModuleFn = (name: string) => t.Function | null;

/**
 * The module functions a component's markup reads were followed into (`isPerState(art)`), each with the index of the
 * parameter that takes the value: their tests of that parameter are React's element tests too.
 */
export const FOLLOWED_FNS = new WeakMap<ComponentIR, Map<t.Function, Set<number>>>();

const WIDENED = new WeakSet<t.Function>();

/** The functions a module declares at its top level, by name. */
export function moduleFnIn(mod: ModuleIR): ModuleFn {
  return (name) => {
    for (const st of mod.moduleBody) {
      const decl = t.isExportNamedDeclaration(st) ? st.declaration : st;
      if (t.isFunctionDeclaration(decl) && decl.id?.name === name) return decl;
      if (!t.isVariableDeclaration(decl) || decl.kind !== 'const') continue;
      for (const d of decl.declarations) {
        if (t.isIdentifier(d.id, { name }) && (t.isArrowFunctionExpression(d.init) || t.isFunctionExpression(d.init))) return d.init;
      }
    }
    return null;
  };
}

/**
 * Each followed parameter of `fn` also takes a template. A parameter typed as one of the component's props
 * (`art: Props['art']`) takes that prop's type with every `ReactNode` in it widened, as the input is; any other type
 * takes a template beside it.
 */
export function templateParams(fn: t.Function, params: ReadonlySet<number>, comp: ComponentIR, templateRef: () => t.TSType): void {
  // a function two components hand their values to is widened once
  if (WIDENED.has(fn)) return;
  WIDENED.add(fn);
  for (const i of params) {
    const param = fn.params[i];
    if (!t.isIdentifier(param) || !t.isTSTypeAnnotation(param.typeAnnotation)) continue;
    const type = param.typeAnnotation.typeAnnotation;
    const key =
      t.isTSIndexedAccessType(type) && t.isTSTypeReference(type.objectType) && t.isIdentifier(type.objectType.typeName, { name: comp.propsTypeName ?? '' }) && t.isTSLiteralType(type.indexType) && t.isStringLiteral(type.indexType.literal)
        ? type.indexType.literal.value
        : null;
    const declared = key ? comp.declared.get(key) : undefined;
    const own = declared?.type ? t.cloneNode(declared.type, true) : null;
    const optional = own && declared?.optional ? t.tsUnionType([own, t.tsUndefinedKeyword()]) : own;
    param.typeAnnotation.typeAnnotation = optional ? withTemplateType(optional, templateRef) : namesReactNode(type) ? withTemplateType(type, templateRef) : t.tsUnionType([type, templateRef()]);
    // a type guard of that parameter (`art is Record<Mood, ReactNode>`) narrows to entries that take a template too
    const guard = t.isTSTypeAnnotation(fn.returnType) ? fn.returnType.typeAnnotation : null;
    if (t.isTSTypePredicate(guard) && t.isIdentifier(guard.parameterName, { name: param.name }) && guard.typeAnnotation) guard.typeAnnotation.typeAnnotation = withTemplateType(guard.typeAnnotation.typeAnnotation, templateRef);
  }
}

/** React's brand test of an element, `'$$typeof' in x`, as Angular's: `x instanceof TemplateRef` (in place). */
export function brandTestsAsTemplateTests(root: unknown, templateRef: () => t.Identifier): void {
  const seen = new WeakSet<object>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach((v, i) => {
        if (t.isNode(v) && isElementBrandTest(v)) value[i] = t.binaryExpression('instanceof', v.right, templateRef());
        walk(value[i]);
      });
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (t.isNode(value)) {
      for (const key of t.VISITOR_KEYS[value.type] ?? []) {
        const child: unknown = Reflect.get(value, key);
        if (t.isNode(child) && isElementBrandTest(child)) Reflect.set(value, key, t.binaryExpression('instanceof', child.right, templateRef()));
        walk(Reflect.get(value, key));
      }
      return;
    }
    for (const v of Object.values(value)) walk(v);
  };
  walk(root);
}

/**
 * Whether the component renders a value computed from others that React's types say may be an element
 * (`const picture = isPerState(art) ? art[state] : art`, `{picture}`): such a value holds a parent's markup as often as
 * text, so it renders as a template where it holds one, whether or not the component tells markup apart itself.
 */
export function rendersDerivedMarkup(comp: ComponentIR, isElement: (e: t.Expression) => boolean): boolean {
  const roots = new Set<t.Node>();
  const walk = (n: TNode): void => {
    if (n.type === 'expr' && t.isIdentifier(n.expr)) roots.add(n.expr);
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
    if (n.type === 'if') for (const b of n.branches) b.children.forEach(walk);
    else if (n.type === 'slot') n.fallback.forEach(walk);
    else if ('children' in n && Array.isArray(n.children)) n.children.forEach(walk);
  };
  walk(comp.template);
  for (const f of comp.fragments) walk(f.template);
  for (const r of roots) if (t.isIdentifier(r) && comp.bindings.get(r.name)?.kind === 'derived' && isElement(r)) return true;
  return false;
}

/** The keys a React element has as own properties: an `in` test of one of them tells an element from a template. */
const ELEMENT_KEYS = new Set(['$$typeof', 'type', 'props', 'key', 'ref', '_owner', '_store', '_self', '_source']);

/** `'$$typeof' in x`: React's own brand test of an element (as isValidElement), a template test on Angular. */
export function isElementBrandTest(n: t.Node): n is t.BinaryExpression & { right: t.Expression } {
  return t.isBinaryExpression(n, { operator: 'in' }) && t.isStringLiteral(n.left, { value: '$$typeof' }) && t.isExpression(n.right);
}

/**
 * Whether `x in value` (value at the right) reads only a key no element and no template has (a state name, a symbol):
 * false for both, as React's test is false for an element. A key read from a callback's parameter counts when the
 * callback runs over a list of plain string literals (`['good', 'watch'].some((k) => k in art)`).
 */
function plainKeyTest(p: t.BinaryExpression, parents: t.Node[], at: number): boolean {
  const left = p.left;
  if (t.isStringLiteral(left)) return !ELEMENT_KEYS.has(left.value);
  if (t.isMemberExpression(left) && !left.computed && t.isIdentifier(left.object, { name: 'Symbol' })) return true;
  if (!t.isIdentifier(left)) return false;
  for (let i = at - 1; i >= 1; i--) {
    const fn = parents[i];
    if (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) continue;
    if (!fn.params.some((q) => t.isIdentifier(q, { name: left.name }))) return false;
    const call = parents[i - 1];
    if (!t.isCallExpression(call) || !call.arguments.includes(fn) || !t.isMemberExpression(call.callee)) return false;
    const list = call.callee.object;
    return t.isArrayExpression(list) && list.elements.every((e) => t.isStringLiteral(e) && !ELEMENT_KEYS.has(e.value));
  }
  return false;
}

/**
 * Whether every read of parameter `index` of module function `fn` only tests the value (presence, `typeof`, React's
 * element tests, `Array.isArray`, a key test no element passes) and the parameter is never written: the value then
 * goes no further than the function, whose result is about it, not it.
 */
function testsParamOnly(fn: t.Function, index: number): boolean {
  const param = fn.params[index];
  if (!t.isIdentifier(param)) return false;
  const name = param.name;
  let ok = true;
  const visit = (n: t.Node, parents: t.Node[]): void => {
    if (!ok) return;
    if (t.isTSType(n) || t.isTSTypeAnnotation(n)) return;
    // a nested function declaring the same name hides the parameter
    if (n !== fn && t.isFunction(n) && n.params.some((q) => t.isIdentifier(q, { name }))) return;
    if (t.isIdentifier(n, { name }) && parents.length && isReadPosition(n, parents[parents.length - 1])) {
      if (!testOnly(n, parents)) ok = false;
      return;
    }
    if ((t.isAssignmentExpression(n) || t.isUpdateExpression(n)) && t.isIdentifier(t.isAssignmentExpression(n) ? n.left : n.argument, { name })) {
      ok = false;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      if (Array.isArray(value)) {
        for (const c of value) if (t.isNode(c)) visit(c, [...parents, n]);
      } else if (t.isNode(value)) visit(value, [...parents, n]);
    }
  };
  for (const [i, p] of fn.params.entries()) if (i !== index) visit(p, [fn]);
  visit(fn.body, [fn]);
  return ok;
}

/** Whether the read `n` (inside `parents`) is a test of the value and nothing else. */
function testOnly(n: t.Node, parents: t.Node[]): boolean {
  let cur: t.Node = n;
  for (let i = parents.length - 1; i >= 0; i--) {
    const p = parents[i];
    if (!p) return false;
    if (t.isTSAsExpression(p) || t.isTSNonNullExpression(p) || t.isTSSatisfiesExpression(p) || t.isParenthesizedExpression(p)) {
      cur = p;
      continue;
    }
    if (t.isUnaryExpression(p) && (p.operator === '!' || p.operator === 'typeof')) return true;
    if (t.isCallExpression(p) && p.arguments.length === 1 && p.arguments[0] === cur && isElementTestCallee(p.callee)) return true;
    if (isElementBrandTest(p) && p.right === cur) return true;
    if (t.isBinaryExpression(p, { operator: 'in' }) && p.right === cur) return plainKeyTest(p, parents, i);
    if (t.isLogicalExpression(p) && p.operator === '&&' && p.left === cur) return true;
    if (t.isConditionalExpression(p) && p.test === cur) return true;
    if (t.isIfStatement(p) && p.test === cur) return true;
    if (t.isBinaryExpression(p) && ['===', '!==', '==', '!='].includes(p.operator) && (t.isNullLiteral(p.left === cur ? p.right : p.left) || t.isIdentifier(p.left === cur ? p.right : p.left, { name: 'undefined' }))) return true;
    return false;
  }
  return false;
}

/**
 * Markup a component's own markup holds in a prop's data (`art={ink ? { list: artList } : undefined}`,
 * `ComponentIR.markupValues`): printed as `<ng-template #artList>` in the component's template, which the attribute
 * reads by name, when every read of each name is such a value of an attribute of a component that takes templates
 * for that prop (`receives` gives why not), and none is inside a loop (a template outside the loop would not see the
 * row). Null when printed; else why not.
 */
export function markupValuesPrinted(comp: ComponentIR, receives: (tag: string, prop: string) => string | null): string | null {
  const names = new Set((comp.markupValues ?? []).map((v) => v.name));
  if (!names.size) return null;
  let all = 0;
  const count = (n: t.Node): void => {
    t.traverseFast(n, (x) => {
      if (t.isIdentifier(x) && names.has(x.name)) all++;
    });
  };
  for (const e of [...templateExpressions(comp.template), ...comp.fragments.flatMap((f) => templateExpressions(f.template))]) count(e);
  for (const item of comp.items) for (const v of Object.values(item)) if (t.isNode(v)) count(v);
  for (const v of comp.markupValues ?? []) for (const e of templateExpressions(v.template)) count(e);
  let placed = 0;
  let why: string | null = null;
  const walk = (n: TNode, inLoop: boolean): void => {
    if (why) return;
    if (n.type === 'element') {
      for (const a of n.attrs) {
        if (a.kind === 'slotProp') a.children.forEach((c) => walk(c, inLoop));
        if (a.kind !== 'expr') continue;
        const refs = valueRefs(a.expr, names);
        if (refs === null) {
          why = `"${a.name}" on <${n.tag}> uses the markup in a way other than as a value of its data`;
          return;
        }
        if (!refs) continue;
        if (inLoop) {
          why = `"${a.name}" on <${n.tag}> is inside a loop`;
          return;
        }
        const no = n.component ? receives(n.tag, a.name) : `<${n.tag}> is not a component`;
        if (no) {
          why = no;
          return;
        }
        placed += refs;
      }
      n.children.forEach((c) => walk(c, inLoop));
      return;
    }
    if (n.type === 'if') for (const b of n.branches) b.children.forEach((c) => walk(c, inLoop));
    else if (n.type === 'for') n.children.forEach((c) => walk(c, true));
    else if (n.type === 'slot') n.fallback.forEach((c) => walk(c, inLoop));
    else if ('children' in n && Array.isArray(n.children)) n.children.forEach((c) => walk(c, inLoop));
  };
  walk(comp.template, false);
  if (why) return why;
  return placed === all ? null : `${comp.name} reads the markup outside the attribute that passes it`;
}

/** How many times `e` names one of `names` as a value of its data (an object member, a branch, `&&`/`||`); null when one is used otherwise. */
function valueRefs(e: t.Expression, names: ReadonlySet<string>): number | null {
  let n = 0;
  let bad = false;
  const visit = (x: t.Node, parent: t.Node | null): void => {
    if (bad) return;
    if (t.isIdentifier(x) && names.has(x.name)) {
      const ok =
        !parent ||
        (t.isObjectProperty(parent) && parent.value === x && !parent.computed) ||
        (t.isConditionalExpression(parent) && parent.test !== x) ||
        (t.isLogicalExpression(parent) && parent.right === x);
      if (ok) n++;
      else bad = true;
      return;
    }
    // a holder of the value must itself sit where a value goes
    if (parent && !(t.isObjectExpression(x) || t.isObjectProperty(x) || t.isConditionalExpression(x) || t.isLogicalExpression(x))) {
      let hit = false;
      t.traverseFast(x, (y) => {
        if (t.isIdentifier(y) && names.has(y.name)) hit = true;
      });
      if (hit) bad = true;
      return;
    }
    for (const key of t.VISITOR_KEYS[x.type] ?? []) {
      const value: unknown = Reflect.get(x, key);
      if (Array.isArray(value)) {
        for (const c of value) if (t.isNode(c)) visit(c, x);
      } else if (t.isNode(value)) visit(value, x);
    }
  };
  visit(e, null);
  return bad ? null : n;
}

/** Each name of `names` in the component's markup replaced by `undefined` (the markup is not converted). */
export function withoutMarkupValues(n: TNode, names: ReadonlySet<string>): void {
  const clear = (e: t.Expression): t.Expression => {
    if (t.isIdentifier(e) && names.has(e.name)) return t.identifier('undefined');
    t.traverseFast(e, (x) => {
      for (const key of t.VISITOR_KEYS[x.type] ?? []) {
        const value: unknown = Reflect.get(x, key);
        if (Array.isArray(value)) value.forEach((c: unknown, i) => {
          if (t.isNode(c) && t.isIdentifier(c) && names.has(c.name)) value[i] = t.identifier('undefined');
        });
        else if (t.isNode(value) && t.isIdentifier(value) && names.has(value.name) && !(t.isObjectProperty(x) && x.key === value && !x.computed) && !((t.isMemberExpression(x) || t.isOptionalMemberExpression(x)) && x.property === value && !x.computed)) Reflect.set(x, key, t.identifier('undefined'));
      }
    });
    return e;
  };
  const children = (list: TNode[]): void => list.forEach((c) => withoutMarkupValues(c, names));
  if (n.type === 'element') {
    for (const a of n.attrs) {
      if (a.kind === 'expr') a.expr = clear(a.expr);
      if (a.kind === 'slotProp') children(a.children);
    }
    children(n.children);
  } else if (n.type === 'if') for (const b of n.branches) children(b.children);
  else if (n.type === 'slot') children(n.fallback);
  else if ('children' in n && Array.isArray(n.children)) children(n.children);
}

/** Why the component's element test cannot become `instanceof TemplateRef`, or null when every read is followed. */
export function markupReads(comp: ComponentIR, isElement: (e: t.Expression) => boolean, moduleFn: ModuleFn = () => null): string | null {
  // a module function the value is handed to that only tests it (`isPerState(art)`)
  const fns = new Map<t.Function, Set<number>>();
  const intoFn = (call: t.CallExpression, at: number): boolean => {
    const fn = t.isIdentifier(call.callee) ? moduleFn(call.callee.name) : null;
    if (!fn || !testsParamOnly(fn, at)) return false;
    fns.set(fn, new Set([...(fns.get(fn) ?? []), at]));
    return true;
  };
  const tests = new Set<t.Node>();
  const rendered = new Map<t.Node, TNode>();
  const slotsOfRead: string[] = [];
  // the falsy-number branch (`@else if (typeof picture() === 'number') {{ picture() }}`) prints a number
  const numbers = new Set<t.Node>();
  // (any value tested so: `typeof (!picture && icon) === 'number'` prints `!picture && icon`, a number there)
  const numberTested = (e: t.Expression): t.Expression[] =>
    t.isLogicalExpression(e, { operator: '&&' })
      ? [...numberTested(e.left), ...numberTested(e.right)]
      : t.isBinaryExpression(e, { operator: '===' }) && t.isUnaryExpression(e.left, { operator: 'typeof' }) && t.isStringLiteral(e.right, { value: 'number' })
        ? [e.left.argument]
        : [];
  const walk = (n: TNode): void => {
    if (n.type === 'if') {
      for (const b of n.branches) {
        if (!b.test) continue;
        tests.add(b.test);
        const tested = numberTested(b.test);
        for (const c of b.children) if (c.type === 'expr' && tested.some((x) => t.isNodesEquivalent(x, c.expr))) numbers.add(c.expr);
      }
    }
    if (n.type === 'expr' && t.isIdentifier(n.expr)) rendered.set(n.expr, n);
    if (n.type === 'slot' && n.prop) slotsOfRead.push(n.prop);
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
    if (n.type === 'if') for (const b of n.branches) b.children.forEach(walk);
    else if (n.type === 'slot') n.fallback.forEach(walk);
    else if ('children' in n && Array.isArray(n.children)) n.children.forEach(walk);
  };
  walk(comp.template);
  for (const f of comp.fragments) walk(f.template);
  // a prop rendered in place (a slot) and read in code: the slot prints it as text
  const readInCode = new Set<string>();
  for (const item of comp.items) {
    for (const v of Object.values(item)) {
      if (t.isNode(v)) t.traverseFast(v, (x) => {
        if (t.isIdentifier(x)) readInCode.add(x.name);
      });
    }
  }
  const prop = slotsOfRead.find((name) => readInCode.has(name) && comp.props.some((p) => p.local === name));
  if (prop) return `${prop} is rendered in place and read in code`;
  const values: TNode[] = [];
  for (const root of [...templateExpressions(comp.template), ...comp.fragments.flatMap((f) => templateExpressions(f.template))]) {
    if (numbers.has(root)) continue;
    const node = rendered.get(root);
    if (node && t.isIdentifier(root) && isElement(root)) {
      const binding = comp.bindings.get(root.name);
      if (binding?.kind !== 'derived' && !comp.props.some((p) => p.local === root.name)) return `${root.name} renders markup held in a value that is neither a prop nor a derived value`;
      values.push(node);
      continue;
    }
    const bad = unfollowed(root, tests.has(root) ? 'test' : 'print', isElement, intoFn);
    if (bad) return bad;
  }
  for (const item of comp.items) {
    for (const v of Object.values(item)) {
      if (!t.isNode(v) || t.isTSType(v)) continue;
      const bad = unfollowed(v, item.kind === 'derived' ? 'carry' : 'print', isElement, intoFn);
      if (bad) return bad;
    }
  }
  // a prop that takes a template, handed to a module function, whatever the types say at that place: the function's
  // parameter takes a template too, so it must only test it
  const widened = new Set(comp.props.filter((p) => namesReactNode(p.type)).map((p) => p.local));
  let handed: string | null = null;
  for (const item of comp.items) {
    for (const v of Object.values(item)) {
      if (!t.isNode(v) || t.isTSType(v)) continue;
      t.traverseFast(v, (x) => {
        if (handed || !t.isCallExpression(x) || !t.isIdentifier(x.callee) || !moduleFn(x.callee.name)) return;
        x.arguments.forEach((a, i) => {
          if (!handed && t.isIdentifier(a) && widened.has(a.name) && !intoFn(x, i)) handed = `${a.name} is handed to ${t.isIdentifier(x.callee) ? x.callee.name : 'a function'}, which uses it as more than a test`;
        });
      });
    }
  }
  if (handed) return handed;
  for (const n of values) TEMPLATE_VALUES.add(n);
  if (fns.size) FOLLOWED_FNS.set(comp, fns);
  return null;
}

/**
 * The first read of a value that may hold markup in a place this module cannot follow (as source text), or null.
 * `test`: the root is a branch's test (truthiness only); `carry`: the root is a derived value's initializer, whose value
 * may hold markup (its own reads are checked where they are); `print`: the root's value is used as it is.
 */
function unfollowed(root: t.Node, mode: 'test' | 'print' | 'carry', isElement: (e: t.Expression) => boolean, intoFn: IntoFn): string | null {
  let found: string | null = null;
  const visit = (n: t.Node, parents: t.Node[]): void => {
    if (found) return;
    if (t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n)) return;
    if ((t.isIdentifier(n) || t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && n.loc && isReadPosition(n, parents[parents.length - 1]) && isElement(n)) {
      if (!followed(n, parents, mode, intoFn)) found = `${n.loc.start.line}`;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      if (Array.isArray(value)) {
        for (const c of value) if (t.isNode(c)) visit(c, [...parents, n]);
      } else if (t.isNode(value)) visit(value, [...parents, n]);
    }
  };
  visit(root, []);
  return found ? `a value that may hold markup is used at line ${found} in a way a template cannot hold` : null;
}

/** An identifier that reads a value (not a property key, a declared name or a member's name). */
function isReadPosition(n: t.Node, parent: t.Node | undefined): boolean {
  if (!parent) return true;
  if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return false;
  if (t.isObjectProperty(parent) && parent.key === n && !parent.computed) return false;
  if (t.isVariableDeclarator(parent) && parent.id === n) return false;
  if (t.isFunction(parent) && parent.params.some((p) => p === n)) return false;
  return true;
}

/** Whether the value at `n` (inside `parents`, outermost first) goes only where a template is followed. */
type IntoFn = (call: t.CallExpression, at: number) => boolean;

function followed(n: t.Node, parents: t.Node[], mode: 'test' | 'print' | 'carry', intoFn: IntoFn): boolean {
  let cur: t.Node = n;
  for (let i = parents.length - 1; i >= 0; i--) {
    const p = parents[i];
    if (!p) break;
    // a presence or type test: a template is there and an object, as an element is
    if (t.isUnaryExpression(p) && (p.operator === '!' || p.operator === 'typeof')) return true;
    // React's element test (replaced by `instanceof TemplateRef`), and `Array.isArray(x)`
    if (t.isCallExpression(p) && p.arguments.some((a) => a === cur) && isElementTestCallee(p.callee)) return true;
    // React's brand test (`'$$typeof' in x`, replaced the same way), and a key test no element and no template passes
    if (isElementBrandTest(p) && p.right === cur) return true;
    if (t.isBinaryExpression(p, { operator: 'in' }) && p.right === cur) return plainKeyTest(p, parents, i);
    // handed to a module function that only tests it
    if (t.isCallExpression(p) && p.arguments.some((a) => a === cur) && intoFn(p, p.arguments.findIndex((a) => a === cur))) return true;
    // a member read of the value: `(art as Record<…>)[state]` (the read is checked itself when it may hold markup)
    if ((t.isMemberExpression(p) || t.isOptionalMemberExpression(p)) && p.object === cur) return true;
    if (t.isConditionalExpression(p) && p.test === cur) return true;
    if (t.isLogicalExpression(p) && p.operator === '&&' && p.left === cur) return true;
    if (t.isBinaryExpression(p) && ['===', '!==', '==', '!='].includes(p.operator) && (t.isNullLiteral(p.left === cur ? p.right : p.left) || t.isIdentifier(p.left === cur ? p.right : p.left, { name: 'undefined' }))) return true;
    // the value goes on: its holder decides
    if (t.isConditionalExpression(p) || t.isLogicalExpression(p) || t.isTSAsExpression(p) || t.isTSNonNullExpression(p) || t.isTSSatisfiesExpression(p) || t.isParenthesizedExpression(p)) {
      cur = p;
      continue;
    }
    return false;
  }
  // the root itself: a test reads its truthiness; a derived value carries it to where the value is read
  return mode === 'test' || mode === 'carry';
}

function isElementTestCallee(callee: t.Node): boolean {
  if (t.isIdentifier(callee, { name: 'isValidElement' })) return true;
  if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property)) {
    if (callee.property.name === 'isValidElement') return true;
    return t.isIdentifier(callee.object, { name: 'Array' }) && callee.property.name === 'isArray';
  }
  return false;
}

const NODE_NAMES = new Set(['ReactNode', 'ReactElement']);

function isNodeTypeName(name: t.TSEntityName): boolean {
  if (t.isIdentifier(name)) return NODE_NAMES.has(name.name);
  return t.isIdentifier(name.right) && NODE_NAMES.has(name.right.name);
}

/** Whether a type names React's `ReactNode` (or `ReactElement`) itself, where withTemplateType widens it (not through an alias). */
export function namesReactNode(type: t.TSType | null): boolean {
  let found = false;
  if (type)
    t.traverseFast(type, (x) => {
      if (t.isTSTypeReference(x) && isNodeTypeName(x.typeName)) found = true;
    });
  return found;
}

/** A type that is React's `ReactNode` itself also takes a template; one that holds it is widened inside (see withTemplateNodes). */
export function withTemplateType(type: t.TSType, templateRef: () => t.TSType): t.TSType {
  if (t.isTSTypeReference(type) && isNodeTypeName(type.typeName)) return t.tsUnionType([type, templateRef()]);
  withTemplateNodes(type, templateRef);
  return type;
}

/** React's `ReactNode` (and `ReactElement`) in `node`'s types, each also taking a template: `ReactNode | TemplateRef<unknown>`. */
export function withTemplateNodes(node: t.Node, templateRef: () => t.TSType): void {
  const widen = (x: t.Node): t.Node | null => (t.isTSTypeReference(x) && isNodeTypeName(x.typeName) ? t.tsUnionType([x, templateRef()]) : null);
  const visit = (n: t.Node): void => {
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      if (Array.isArray(value)) {
        value.forEach((c: unknown, i) => {
          if (!t.isNode(c)) return;
          const wide = widen(c);
          if (wide) value[i] = wide;
          else visit(c);
        });
      } else if (t.isNode(value)) {
        const wide = widen(value);
        if (wide) Reflect.set(n, key, wide);
        else visit(value);
      }
    }
  };
  visit(node);
}
