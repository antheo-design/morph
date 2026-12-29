import * as t from '@babel/types';
import { childAt, setChildAt } from './walk.js';
import type { Binding, FunctionIR } from './model.js';

/**
 * Where a rewritten expression will live. `vue-script` is `<script setup>` (refs need `.value`), `vue-template` is a
 * Vue template expression (refs are unwrapped, and assigning a ref is allowed), `svelte` is anywhere in a Svelte
 * component (runes read and assign as plain variables).
 */
export type Mode = 'vue-script' | 'vue-template' | 'svelte';

export interface RewriteOptions {
  ir: FunctionIR;
  mode: Mode;
  /** binding names left alone (the block's own locals inside a computed block) */
  skip?: Set<string>;
  /** `props.className` → `props.class` and the like, for components that take a props object */
  propRenames?: Map<string, string>;
  /**
   * A setter handed on as a value (`onChange={setShape}`) where its typed function cannot be written in place (a Vue
   * template drops type annotations): given the function as script code reads state, returns what to write instead.
   */
  setterValue?: (setter: string, fn: t.ArrowFunctionExpression) => t.Expression;
  /**
   * Vue: an element ref held in an object literal is handed on as a live `{ current }` box (the arguments of a call of
   * the conversion's own hook, whose code reads `.current`), not as the Ref (which a library such as motion-v takes).
   */
  boxHeldRefs?: boolean;
}

type Visitor = (node: t.Node, parent: t.Node | null) => t.Node | null;

/** Casts an emitter writes into TypeScript markup to state what React's types proved (an element ref's element): kept. */
export const KEPT_CASTS = new WeakSet<t.Node>();

/** The functions a setter handed on as a value becomes: their parameter's type is what makes them type-check, kept in markup. */
export const TYPED_SETTERS = new WeakSet<t.Node>();

/** Post-order walk that lets the visitor replace any node; returns the (possibly replaced) root. */
export function transform(node: t.Node, visit: Visitor, parent: t.Node | null = null): t.Node {
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const value = childAt(node, key);
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const child: unknown = value[i];
        if (child && typeof child === 'object' && 'type' in child) value[i] = transform(child as t.Node, visit, node);
      }
    } else if (value && typeof value === 'object' && 'type' in value) {
      setChildAt(node, key, transform(value as t.Node, visit, node));
    }
  }
  return visit(node, parent) ?? node;
}

/** `props.className` and `const { className, ...others } = props`: the prop under the name the target gives it. */
function renameRead(props: t.Identifier, parent: t.Node | null, renames: Map<string, string>): void {
  if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === props && !parent.computed && t.isIdentifier(parent.property)) {
    const renamed = renames.get(parent.property.name);
    if (renamed) parent.property = t.identifier(renamed);
  }
  if (!t.isVariableDeclarator(parent) || parent.init !== props || !t.isObjectPattern(parent.id)) return;
  for (const p of parent.id.properties) {
    const renamed = t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) ? renames.get(p.key.name) : undefined;
    if (!renamed || !t.isObjectProperty(p)) continue;
    p.key = t.identifier(renamed);
    p.shorthand = false;
  }
}

function isCurrentMember(n: t.Node | null, object: t.Node): n is t.MemberExpression {
  return !!n && (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && n.object === object && !n.computed && t.isIdentifier(n.property, { name: 'current' });
}

function valueOf(name: string): t.MemberExpression {
  return t.memberExpression(t.identifier(name), t.identifier('value'));
}

/** Whether a ref keeps its `{ current }` object in this mode. */
function refKeepsObject(b: Binding, mode: Mode): boolean {
  if (b.refKind === 'value') return !!b.escapes;
  return mode === 'svelte' && !!b.escapes;
}

/** The expression a state binding reads as, in this mode. */
function stateRead(name: string, mode: Mode): t.Expression {
  return mode === 'vue-script' ? valueOf(name) : t.identifier(name);
}

function needsVueValue(b: Binding): boolean {
  switch (b.kind) {
    case 'state':
    case 'reducer':
    // a component's rest is a computed in Vue (the props that were passed)
    case 'rest':
      return true;
    case 'derived':
      return b.reactive;
    case 'hook':
      return b.reactive || b.refKind === 'dom';
    default:
      return false;
  }
}

/** `setCount(n => n + 1)` as the new value, given how the state reads (`count.value` or `count`). */
function updaterValue(arg: t.Expression | undefined, read: () => t.Expression): t.Expression {
  if (!arg) return t.identifier('undefined');
  if ((t.isArrowFunctionExpression(arg) || t.isFunctionExpression(arg)) && arg.params.length <= 1) {
    const param = arg.params[0];
    if (t.isArrowFunctionExpression(arg) && t.isExpression(arg.body) && (!param || t.isIdentifier(param))) {
      if (!param) return arg.body;
      const name = param.name;
      return transform(t.cloneNode(arg.body, true), (n, parent) => {
        if (!t.isIdentifier(n) || n.name !== name) return null;
        if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
        if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) {
          if (parent.shorthand) parent.shorthand = false;
          return null;
        }
        return read();
      }) as t.Expression;
    }
    return t.callExpression(t.parenthesizedExpression(arg), [read()]);
  }
  return arg;
}

/**
 * `count = ((prev) => { const next = …; return next; })(count)`, a setter given an updater with a body: its statements
 * in place, reading the state once (`const prev = count; const next = …; count = next;`). Left as it is when the
 * updater returns early, or its parameter's name is used anywhere else in the block.
 */
function inlineUpdater(stmt: t.Statement, block: t.Statement[], owner: t.Node | null): t.Statement[] {
  if (!t.isExpressionStatement(stmt) || !t.isAssignmentExpression(stmt.expression, { operator: '=' })) return [stmt];
  const { left, right } = stmt.expression;
  if (!t.isCallExpression(right) || right.arguments.length !== 1 || !t.isParenthesizedExpression(right.callee)) return [stmt];
  const fn = right.callee.expression;
  const read = right.arguments[0];
  if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) || !t.isBlockStatement(fn.body) || fn.params.length !== 1 || !t.isIdentifier(fn.params[0]) || !t.isExpression(read)) return [stmt];
  const param = fn.params[0];
  const body = fn.body.body;
  const last = body[body.length - 1];
  if (!t.isReturnStatement(last) || !last.argument) return [stmt];
  // one return, at the end (returns inside nested functions are theirs)
  let returns = 0;
  const count = (n: t.Node): void => {
    if (t.isFunction(n)) return;
    if (t.isReturnStatement(n)) returns++;
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(value) ? value : [value]) if (t.isNode(c)) count(c);
    }
  };
  body.forEach(count);
  if (returns !== 1) return [stmt];
  // the parameter's name and the names its body declares must be free in the block around it
  const declared = new Set([param.name, ...body.flatMap((s) => (t.isVariableDeclaration(s) ? Object.keys(t.getBindingIdentifiers(s)) : []))]);
  // a parameter of the function the block is the body of counts as declared there
  if (owner && t.isFunction(owner) && owner.params.some((p) => Object.keys(t.getBindingIdentifiers(p)).some((n) => declared.has(n)))) return [stmt];
  for (const other of block) {
    if (other === stmt) continue;
    let clash = false;
    t.traverseFast(other, (x) => {
      if (t.isIdentifier(x) && declared.has(x.name)) clash = true;
    });
    if (clash) return [stmt];
  }
  const local = t.identifier(param.name);
  return [t.variableDeclaration('const', [t.variableDeclarator(local, read)]), ...body.slice(0, -1), t.expressionStatement(t.assignmentExpression('=', left, last.argument))];
}

/** Rewrites one expression or statement for a target, in place. */
export function rewrite<T extends t.Node>(node: T, options: RewriteOptions): T {
  const { ir, mode } = options;
  const skip = options.skip ?? new Set<string>();
  const binding = (n: t.Node): Binding | null => {
    if (!t.isIdentifier(n)) return null;
    const name = ir.refs.get(n);
    if (!name || skip.has(name)) return null;
    return ir.bindings.get(name) ?? null;
  };
  return transform(node, (n, parent) => {
    if (t.isBlockStatement(n)) {
      n.body = n.body.flatMap((s) => inlineUpdater(s, n.body, parent));
      return null;
    }
    // `typeof step` of a value Vue holds in a Ref (state, a computed): React's `typeof` named the value, which is
    // what the Ref holds (`typeof step.value`)
    if (mode === 'vue-script' && t.isTSTypeQuery(n) && t.isIdentifier(n.exprName)) {
      const name = ir.refs.get(n.exprName) ?? n.exprName.name;
      const b = skip.has(name) ? undefined : ir.bindings.get(name);
      if (b && needsVueValue(b)) n.exprName = t.tsQualifiedName(t.identifier(n.exprName.name), t.identifier('value'));
      return null;
    }
    if (t.isIdentifier(n)) {
      const b = binding(n);
      if (!b) return null;
      if (options.propRenames && (b.kind === 'propsObject' || b.kind === 'rest')) renameRead(n, parent, options.propRenames);
      if (b.kind === 'ref' || (b.kind === 'hook' && b.refKind === 'dom')) {
        if (isCurrentMember(parent, n)) return null;
        // an element ref handed to a function (`useStageView(wrapRef)`), or held in an object given to a hook of the
        // conversion (`useMenuEffect({ panelRef })`, see boxHeldRefs): in Vue it is a Ref read through .value, and the
        // code given it reads .current, so it gets a live { current } box over the Ref. Svelte already passes a box.
        const elementRef = b.refKind === 'dom' && !(b.kind === 'ref' && b.escapes && mode !== 'vue-script');
        const held = !!options.boxHeldRefs && !!parent && t.isObjectProperty(parent) && parent.value === n && !(parent.key === n && !parent.computed && !parent.shorthand);
        if (mode === 'vue-script' && elementRef && parent && (((t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && parent.arguments.includes(n)) || held)) {
          if (t.isObjectProperty(parent)) parent.shorthand = false;
          const value = t.memberExpression(t.identifier(n.name), t.identifier('value'));
          return t.objectExpression([
            t.objectMethod('get', t.identifier('current'), [], t.blockStatement([t.returnStatement(value)])),
            t.objectMethod('set', t.identifier('current'), [t.identifier('element')], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', t.cloneNode(value), t.identifier('element')))])),
          ]);
        }
        // otherwise the ref object itself: Vue passes its Ref, Svelte its { current } box
        return null;
      }
      if (b.kind === 'setter') {
        if (parent && t.isCallExpression(parent) && parent.callee === n) return null;
        const state = b.state ?? '';
        const read = (): t.Expression => stateRead(state, mode);
        // the parameter never shadows the state it sets (a state named `value`)
        const paramName = state === 'value' ? 'next' : 'value';
        const param = t.identifier(paramName);
        // typed as React's Dispatch takes it (the value, or a function of the previous one): a callback type the
        // setter is handed to may be narrower, and would leave the function branch typed `never`
        const declared = ir.items.find((i): i is Extract<typeof i, { kind: 'state' }> => i.kind === 'state' && i.name === state)?.type;
        // a setter function the script holds reads state as script code does
        const scriptMode = mode === 'vue-script' || (mode === 'vue-template' && !!options.setterValue);
        const valueType = (): t.TSType => (declared ? t.cloneNode(declared, true) : t.tsTypeQuery(scriptMode ? t.tsQualifiedName(t.identifier(state), t.identifier('value')) : t.identifier(state)));
        const previous = t.identifier(state === 'previous' ? 'prior' : 'previous');
        previous.typeAnnotation = t.tsTypeAnnotation(valueType());
        const updater = (): t.TSFunctionType => t.tsFunctionType(null, [t.cloneNode(previous, true)], t.tsTypeAnnotation(valueType()));
        param.typeAnnotation = t.tsTypeAnnotation(t.tsUnionType([valueType(), t.tsParenthesizedType(updater())]));
        // (a value typed by the hook's own `T` may be a function to TypeScript, which then cannot call it)
        const generic = 'typeParams' in ir && !!ir.typeParams;
        const assign = t.assignmentExpression(
          '=',
          scriptMode ? valueOf(state) : t.identifier(state),
          t.conditionalExpression(
            t.binaryExpression('===', t.unaryExpression('typeof', t.identifier(paramName)), t.stringLiteral('function')),
            t.callExpression(generic ? t.tsAsExpression(t.identifier(paramName), updater()) : t.identifier(paramName), [scriptMode ? valueOf(state) : read()]),
            generic ? t.tsAsExpression(t.identifier(paramName), valueType()) : t.identifier(paramName),
          ),
        );
        const fn = t.arrowFunctionExpression([param], assign);
        TYPED_SETTERS.add(fn);
        return mode === 'vue-template' && options.setterValue ? options.setterValue(n.name, fn) : fn;
      }
      if (mode === 'vue-script' && needsVueValue(b)) {
        if (parent && t.isObjectProperty(parent) && parent.shorthand) parent.shorthand = false;
        return valueOf(n.name);
      }
      return null;
    }
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && isCurrentMember(n, n.object)) {
      const b = binding(n.object);
      if (!b) return null;
      if (b.kind === 'ref') {
        if (refKeepsObject(b, mode)) return null;
        if (b.refKind === 'dom' && mode === 'vue-script') return valueOf((n.object as t.Identifier).name);
        return t.identifier((n.object as t.Identifier).name);
      }
      if (b.kind === 'hook' && b.refKind === 'dom') {
        if (mode === 'vue-script') return valueOf((n.object as t.Identifier).name);
        if (mode === 'vue-template') return t.identifier((n.object as t.Identifier).name);
        return null;
      }
      return null;
    }
    if (t.isCallExpression(n) && t.isIdentifier(n.callee)) {
      const b = binding(n.callee);
      if (b?.kind !== 'setter') return null;
      const state = b.state ?? '';
      const arg = n.arguments[0];
      const value = updaterValue(arg && t.isExpression(arg) ? arg : undefined, () => stateRead(state, mode));
      return t.assignmentExpression('=', mode === 'vue-script' ? valueOf(state) : t.identifier(state), value);
    }
    if (t.isObjectProperty(n) && n.shorthand && !(t.isIdentifier(n.value) && t.isIdentifier(n.key) && n.value.name === n.key.name)) {
      n.shorthand = false;
    }
    return null;
  }) as T;
}

/** A deep clone whose identifiers keep the component bindings their originals referred to (`t.cloneNode` drops them). */
export function cloneWithRefs<T extends t.Node>(node: T, ir: FunctionIR): T {
  const copy = t.cloneNode(node, true);
  const pair = (a: t.Node, b: t.Node): void => {
    if (t.isIdentifier(a)) {
      const name = ir.refs.get(a);
      if (name) ir.refs.set(b, name);
    }
    for (const key of t.VISITOR_KEYS[a.type] ?? []) {
      const x = childAt(a, key);
      const y = childAt(b, key);
      if (Array.isArray(x) && Array.isArray(y)) {
        x.forEach((child: unknown, i) => {
          const other: unknown = y[i];
          if (child && other && typeof child === 'object' && typeof other === 'object' && 'type' in child && 'type' in other) pair(child as t.Node, other as t.Node);
        });
      } else if (x && y && typeof x === 'object' && typeof y === 'object' && 'type' in x && 'type' in y) pair(x as t.Node, y as t.Node);
    }
  };
  pair(node, copy);
  return copy;
}

/**
 * Replaces free uses of the names in `map` (not property keys, not names a nested function re-declares) with clones of
 * the mapped expressions.
 */
export function renameFree<T extends t.Node>(node: T, map: Map<string, t.Expression>): T {
  if (!map.size) return node;
  const visit = (n: t.Node, parent: t.Node | null, shadow: Set<string>): t.Node => {
    if (t.isIdentifier(n)) {
      const replacement = map.get(n.name);
      if (!replacement || shadow.has(n.name)) return n;
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return n;
      if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) {
        parent.shorthand = false;
        return n;
      }
      if (parent && t.isObjectProperty(parent) && parent.value === n) parent.shorthand = false;
      return t.cloneNode(replacement, true);
    }
    let inner = shadow;
    if (t.isFunction(n)) {
      inner = new Set(shadow);
      for (const p of n.params) for (const name of Object.keys(t.getBindingIdentifiers(p, false))) inner.add(name);
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value = childAt(n, key);
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const child: unknown = value[i];
          if (child && typeof child === 'object' && 'type' in child) value[i] = visit(child as t.Node, n, inner);
        }
      } else if (value && typeof value === 'object' && 'type' in value) setChildAt(n, key, visit(value as t.Node, n, inner));
    }
    return n;
  };
  return visit(node, null, new Set()) as T;
}

/** `(row: any) => …`: written where nothing around it says a type, so the types cannot be checked without it. */
export const isAny = (type: t.Node | null | undefined): boolean => t.isTSTypeAnnotation(type) && t.isTSAnyKeyword(type.typeAnnotation);

/**
 * Removes TypeScript-only syntax from an expression (templates are plain JavaScript); `keepNonNull` and `keepCast` where
 * the output is TypeScript, which keeps what it needs.
 */
export function stripTypes<T extends t.Node>(node: T, keepNonNull = false, keepCast?: (type: t.TSType) => boolean): T {
  return transform(node, (n, parent) => {
    // `x as unknown as Key` is one step: without the second cast, the first would leave a value nobody can use
    const isHalf = t.isTSAsExpression(n) && t.isTSUnknownKeyword(n.typeAnnotation) && t.isTSAsExpression(parent) && !keepCast?.(parent.typeAnnotation);
    // `x as SortKey` stays where the output is TypeScript and declares that type under the same name
    if (t.isTSAsExpression(n) && !isHalf && keepCast?.(n.typeAnnotation)) return null;
    // `x!` stays where the output is TypeScript (a Vue template of a `lang="ts"` component): it states what React's types proved
    if (t.isTSNonNullExpression(n) && keepNonNull) return null;
    if (KEPT_CASTS.has(n)) return null;
    if (t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n) || t.isTSNonNullExpression(n) || t.isTSTypeAssertion(n)) return n.expression;
    if (t.isIdentifier(n) && n.typeAnnotation && !(keepCast && isAny(n.typeAnnotation))) n.typeAnnotation = null;
    if ((t.isArrowFunctionExpression(n) || t.isFunctionExpression(n)) && (n.returnType || n.typeParameters)) {
      n.returnType = null;
      n.typeParameters = null;
    }
    if ((t.isCallExpression(n) || t.isNewExpression(n)) && n.typeParameters) n.typeParameters = null;
    if ((t.isObjectPattern(n) || t.isArrayPattern(n) || t.isAssignmentPattern(n) || t.isRestElement(n)) && 'typeAnnotation' in n && n.typeAnnotation) {
      n.typeAnnotation = null;
    }
    return null;
  }) as T;
}

/** Whether an expression writes state or refs (a handler that must run as script, not as a template expression). */
export function writesState(node: t.Node, ir: FunctionIR): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    if (found) return;
    if (t.isCallExpression(n) && t.isIdentifier(n.callee)) {
      const name = ir.refs.get(n.callee);
      if (name && ir.bindings.get(name)?.kind === 'setter') found = true;
    }
    if (t.isAssignmentExpression(n) || t.isUpdateExpression(n)) found = true;
  });
  return found;
}

/**
 * Whether code run for what it does gives nothing back: a setter's call, `void x`, and a choice between such calls. Any
 * other expression body of a function passed to a component is what the component gets from its call
 * (`onCreate={(name) => create(name)}`), so it stays returned when the function is given a block.
 */
export function givesNothing(e: t.Expression, ir: FunctionIR): boolean {
  const x = t.isParenthesizedExpression(e) ? e.expression : e;
  if (t.isUnaryExpression(x)) return x.operator === 'void';
  if (t.isLogicalExpression(x)) return givesNothing(x.right, ir);
  if (t.isConditionalExpression(x)) return givesNothing(x.consequent, ir) && givesNothing(x.alternate, ir);
  if (t.isSequenceExpression(x)) return givesNothing(x.expressions[x.expressions.length - 1]!, ir);
  if (!t.isCallExpression(x) || !t.isIdentifier(x.callee)) return t.isIdentifier(x, { name: 'undefined' });
  const kind = ir.bindings.get(ir.refs.get(x.callee) ?? '')?.kind;
  return kind === 'setter' || kind === 'dispatch';
}

/** Component-binding names an expression reads. */
export function bindingsUsed(node: t.Node, ir: FunctionIR): Set<string> {
  const out = new Set<string>();
  t.traverseFast(node, (n) => {
    if (t.isIdentifier(n)) {
      const name = ir.refs.get(n);
      if (name) out.add(name);
    }
  });
  return out;
}
