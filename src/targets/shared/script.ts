import * as t from '@babel/types';
import { childAt, setChildAt } from '../../ir/walk.js';
import type { WebTarget } from '../../types.js';
import type { ComponentIR, CoreExtraction, FunctionIR, ScriptItem } from '../../ir/model.js';
import { patternNames, unwrap } from '../../ir/lower.js';
import { readsLiveMember } from '../../ir/hook-reads.js';
import { transform } from '../../ir/rewrite.js';

/** Hands out names that do not clash with anything already in the file. */
export class NameAllocator {
  private readonly used: Set<string>;
  constructor(used: Iterable<string>) {
    this.used = new Set(used);
  }
  alloc(base: string): string {
    let name = base;
    // `useSwitch()` would be kept in `switch`, which is a word of the language
    for (let i = 2; this.used.has(name) || !t.isValidIdentifier(name); i++) name = `${base}${i}`;
    this.used.add(name);
    return name;
  }
  reserve(name: string): void {
    this.used.add(name);
  }
  has(name: string): boolean {
    return this.used.has(name);
  }
}

/** Names for what a writer adds to a body (`const cleanup = …`): each is new, and none is a name the body has already. */
export function namesBeside(body: t.Node, alloc: NameAllocator = new NameAllocator([])): (base: string) => string {
  const taken = new Set<string>();
  t.traverseFast(body, (n) => void (t.isIdentifier(n) && taken.add(n.name)));
  return (base) => {
    let name = alloc.alloc(base);
    while (taken.has(name)) name = alloc.alloc(base);
    return name;
  };
}

/**
 * Rewrites every `return X` of a function body (not of functions nested inside it) with `make(X)`; plain `return;`
 * is left alone. Used to turn an effect's returned cleanup into the target's cleanup registration.
 */
export function replaceReturns(body: t.BlockStatement, make: (value: t.Expression) => t.Statement[]): t.BlockStatement {
  const visit = (node: t.Node): t.Node => {
    if (t.isFunction(node)) return node;
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = childAt(node, key);
      if (Array.isArray(value)) {
        const next = value.flatMap((child: unknown) => {
          if (!child || typeof child !== 'object' || !('type' in child)) return [child];
          const c = child as t.Node;
          if (t.isReturnStatement(c) && c.argument && !t.isIdentifier(c.argument, { name: 'undefined' })) {
            const stmts = make(c.argument);
            return [...stmts, t.returnStatement()];
          }
          return [visit(c)];
        });
        setChildAt(node, key, next);
      } else if (value && typeof value === 'object' && 'type' in value) {
        const c = value as t.Node;
        if (t.isReturnStatement(c) && c.argument && !t.isIdentifier(c.argument, { name: 'undefined' })) {
          setChildAt(node, key, t.blockStatement([...make(c.argument), t.returnStatement()]));
        } else setChildAt(node, key, visit(c));
      }
    }
    return node;
  };
  return visit(body) as t.BlockStatement;
}

/** Drops a trailing bare `return;` (left by replaceReturns at the end of a body). */
export function trimTrailingReturn(body: t.BlockStatement): t.BlockStatement {
  const last = body.body[body.body.length - 1];
  if (t.isReturnStatement(last) && !last.argument) body.body.pop();
  return body;
}

/** Whether a function body returns a value anywhere (outside nested functions). */
export function returnsValue(body: t.BlockStatement): boolean {
  let found = false;
  const visit = (node: t.Node): void => {
    if (found || t.isFunction(node)) return;
    if (t.isReturnStatement(node) && node.argument && !t.isIdentifier(node.argument, { name: 'undefined' })) {
      found = true;
      return;
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value = childAt(node, key);
      if (Array.isArray(value)) value.forEach((v) => v && typeof v === 'object' && 'type' in v && visit(v as t.Node));
      else if (value && typeof value === 'object' && 'type' in value) visit(value as t.Node);
    }
  };
  visit(body);
  return found;
}

/** The list a hook gives back, each member keeping its own type for the callers that take it apart. */
export function asTuple(list: t.ArrayExpression): t.Expression {
  return list.elements.length > 1 ? t.tsAsExpression(list, t.tsTypeReference(t.identifier('const'))) : list;
}

/** The effect dependencies that are reactive (props, state, reactive derived values, reactive hook results). */
export function reactiveDeps(deps: t.Expression[], ir: FunctionIR, seen = new Set<string>()): t.Expression[] {
  // a useCallback function in the list stands for its own dependencies: it is a plain function now, so the effect
  // follows what React re-created it on
  const expanded = deps.flatMap((dep) => {
    const name = t.isIdentifier(dep) ? ir.refs.get(dep) : undefined;
    const b = name ? ir.bindings.get(name) : undefined;
    // a hook's result kept whole is one object here, and was a new one whenever something in it changed
    if (name && b?.hookReactiveMembers)
      return b.hookReactiveMembers.map((member) => {
        const object = t.identifier(name);
        ir.refs.set(object, name);
        return t.memberExpression(object, t.identifier(member));
      });
    if (!name || b?.kind !== 'function' || !b.deps || seen.has(name)) return [dep];
    seen.add(name);
    return reactiveDeps(b.deps, ir, seen);
  });
  return expanded.filter((dep) => {
    // a live member of a hook's object (`layer.shown` of `const layer = useLayer()`, its `state !== 'closed'`)
    let reactive = readsLiveMember(dep, ir);
    t.traverseFast(dep, (n) => {
      if (!t.isIdentifier(n)) return;
      const name = ir.refs.get(n);
      const b = name ? ir.bindings.get(name) : undefined;
      if (!b) return;
      if (b.kind === 'prop' || b.kind === 'propsObject' || b.kind === 'state' || b.kind === 'reducer' || b.kind === 'rest' || ((b.kind === 'derived' || b.kind === 'hook' || b.kind === 'param') && b.reactive)) reactive = true;
    });
    return reactive;
  });
}

/** What a dependency that is no plain value is called: `toast.id` is `toastId`. `memberRead` names a root written another way. */
export function dependencyName(d: t.Expression, memberRead: (n: t.Node) => string | null = () => null): string {
  const parts: string[] = [];
  for (let at: t.Node = d; ; ) {
    if ((t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) && !t.isThisExpression(at.object) && !at.computed && t.isIdentifier(at.property)) {
      parts.unshift(at.property.name);
      at = at.object;
    } else if (t.isTSNonNullExpression(at)) at = at.expression;
    else {
      const root = memberRead(at) ?? (t.isCallExpression(at) && t.isIdentifier(at.callee) ? at.callee.name : t.isIdentifier(at) ? at.name : null);
      return root ? [root, ...parts].map((part, i) => (i ? part.charAt(0).toUpperCase() + part.slice(1) : part)).join('') : 'followed';
    }
  }
}

/** A best-effort TypeScript type for a component binding, for the core module's input interface. */
/** A type nobody wrote down: TypeScript's answer for the binding in the React source, when there is one. */
export type InferType = (name: string) => t.TSType | null;

function bindingType(ir: ComponentIR, name: string, infer?: InferType): t.TSType {
  const written = writtenType(ir, name);
  // a function with no written return type (`useCallback((t: number) => clamp01(t), [])`) returns what React's checker
  // says it does, not `unknown`
  const openReturn = t.isTSFunctionType(written) && t.isTSUnknownKeyword(written.typeAnnotation?.typeAnnotation);
  if (!t.isTSUnknownKeyword(written) && !openReturn) return written;
  const inferred = infer?.(name);
  if (openReturn) return inferred && t.isTSFunctionType(inferred) ? inferred : written;
  return inferred ?? written;
}

function writtenType(ir: ComponentIR, name: string): t.TSType {
  const prop = ir.props.find((p) => p.local === name);
  // an optional prop with no default may be undefined, as React's type of it says
  if (prop?.type) return prop.optional && !prop.defaultValue ? t.tsUnionType([t.cloneNode(prop.type, true), t.tsUndefinedKeyword()]) : t.cloneNode(prop.type, true);
  for (const item of ir.items) {
    if (item.kind === 'state' && item.name === name) return item.type ? t.cloneNode(item.type, true) : literalType(item.init);
    if (item.kind === 'derived' && item.names.includes(name)) return item.type && item.names.length === 1 ? t.cloneNode(item.type, true) : literalType(item.init);
    if (item.kind === 'function' && item.name === name) return functionType(item.node);
    if (item.kind === 'id' && item.name === name) return t.tsStringKeyword();
  }
  return t.tsUnknownKeyword();
}

function literalType(init: t.Expression | null): t.TSType {
  const e = init ? unwrap(init) : null;
  if (t.isNumericLiteral(e) || (t.isUnaryExpression(e) && t.isNumericLiteral(e.argument))) return t.tsNumberKeyword();
  if (t.isStringLiteral(e) || t.isTemplateLiteral(e)) return t.tsStringKeyword();
  if (t.isBooleanLiteral(e)) return t.tsBooleanKeyword();
  return t.tsUnknownKeyword();
}

function functionType(fn: t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression): t.TSType {
  const params = fn.params.map((p, i) => {
    const id = t.identifier(t.isIdentifier(p) ? p.name : `arg${i}`);
    const ann = 'typeAnnotation' in p && t.isTSTypeAnnotation(p.typeAnnotation) ? t.cloneNode(p.typeAnnotation, true) : t.tsTypeAnnotation(t.tsUnknownKeyword());
    id.typeAnnotation = ann;
    return id;
  });
  const ret = t.isTSTypeAnnotation(fn.returnType) ? t.cloneNode(fn.returnType, true) : t.tsTypeAnnotation(t.tsUnknownKeyword());
  return t.tsFunctionType(null, params, ret);
}

function refType(ir: ComponentIR, name: string, infer?: InferType): t.TSType {
  for (const item of ir.items) {
    if (item.kind !== 'ref' || item.name !== name) continue;
    if (item.type) return t.cloneNode(item.type, true);
    // useRef(look) with no type argument: the ref holds what the binding it starts from holds
    const init = item.init ? unwrap(item.init) : null;
    // the checker sees MutableRefObject<T>: the box's `current` is T, exactly what the ref holds (`useRef(onError)`
    // with an optional `onError` holds `… | undefined`)
    const box = infer?.(name);
    const checked = box && t.isTSTypeReference(box) ? box.typeParameters?.params[0] : undefined;
    if (t.isIdentifier(init) && init.name !== name) return checked ?? bindingType(ir, init.name, infer);
    const literal = literalType(item.init);
    if (!t.isTSUnknownKeyword(literal)) return literal;
    return checked ?? literal;
  }
  return t.tsUnknownKeyword();
}

export interface CoreModule {
  /** statements of the core file (imports are added by the caller) */
  statements: t.Statement[];
  /** module-level names the core body reads, to import */
  moduleNames: Set<string>;
  /** the effect body that replaces the original: one statement returning the core's cleanup */
  call: (target: WebTarget, read: (name: string) => t.Expression, element: t.Expression, box: (name: string) => t.Expression, setter: (name: string) => t.Expression) => t.BlockStatement;
}

/** A setter function `(value) => …value…` that first applies `value` to `current` when it is a function. */
function applyUpdater(set: t.ArrowFunctionExpression, param: string, current: t.Expression): t.ArrowFunctionExpression {
  const resolved = (): t.Expression =>
    t.conditionalExpression(t.binaryExpression('===', t.unaryExpression('typeof', t.identifier(param)), t.stringLiteral('function')), t.callExpression(t.identifier(param), [t.cloneNode(current, true)]), t.identifier(param));
  const body = transform(t.cloneNode(set.body, true), (n, parent) => {
    if (!t.isIdentifier(n, { name: param })) return null;
    if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
    return resolved();
  });
  return t.arrowFunctionExpression([t.identifier(param)], t.isBlockStatement(body) || t.isExpression(body) ? body : set.body);
}

/**
 * Moves an effect that drives a canvas or animation-frame loop into a framework-free function
 * `mountX(element, input): cleanup`, so the Vue and Svelte components only wire it up.
 */
export function buildCore(ir: ComponentIR, item: Extract<ScriptItem, { kind: 'effect' }>, core: CoreExtraction, infer?: InferType): CoreModule {
  const body = t.cloneNode(item.body, true);
  const moduleNames = new Set<string>();
  // clone keeps no identity: map references by name, respecting nested parameters
  const own = new Set([...core.inputs, ...core.setters, ...core.boxes, core.elementRef]);
  const rewritten = transform(body, (n, parent) => {
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.object, { name: core.elementRef }) && t.isIdentifier(n.property, { name: 'current' }) && !n.computed) {
      return t.identifier('element');
    }
    if (t.isIdentifier(n) && !own.has(n.name) && parent && !(t.isMemberExpression(parent) && parent.property === n && !parent.computed) && !(t.isObjectProperty(parent) && parent.key === n && !parent.computed)) {
      if (ir.moduleNames.has(n.name)) moduleNames.add(n.name);
    }
    return null;
  }) as t.BlockStatement;
  const inputName = `${core.name.charAt(0).toUpperCase()}${core.name.slice(1)}Input`;
  const members: t.TSPropertySignature[] = [];
  const sig = (name: string, type: t.TSType): t.TSPropertySignature => t.tsPropertySignature(t.identifier(name), t.tsTypeAnnotation(type));
  for (const name of core.inputs) members.push(sig(name, bindingType(ir, name, infer)));
  // setters the core calls with an updater (`setEnds((e) => …)`): they take one, and apply it to the current state
  const updaters = new Set<string>();
  t.traverseFast(rewritten, (n) => {
    if (t.isCallExpression(n) && t.isIdentifier(n.callee) && core.setters.includes(n.callee.name) && n.arguments[0] && t.isFunction(n.arguments[0])) updaters.add(n.callee.name);
  });
  for (const name of core.setters) {
    const b = ir.bindings.get(name);
    const stateType = b?.state ? bindingType(ir, b.state, infer) : t.tsUnknownKeyword();
    const value = t.identifier('value');
    const prev = Object.assign(t.identifier('prev'), { typeAnnotation: t.tsTypeAnnotation(t.cloneNode(stateType, true)) });
    value.typeAnnotation = t.tsTypeAnnotation(updaters.has(name) ? t.tsUnionType([stateType, t.tsParenthesizedType(t.tsFunctionType(null, [prev], t.tsTypeAnnotation(t.cloneNode(stateType, true))))]) : stateType);
    members.push(sig(name, t.tsFunctionType(null, [value], t.tsTypeAnnotation(t.tsVoidKeyword()))));
  }
  for (const name of core.boxes) {
    // `useRef<HTMLSpanElement>(null)`: the box starts empty, and an element box is empty again once its element goes
    const ref = ir.items.find((i): i is Extract<ScriptItem, { kind: 'ref' }> => i.kind === 'ref' && i.name === name);
    const startsEmpty = !!ref?.type && !!ref.init && t.isNullLiteral(unwrap(ref.init));
    const held = refType(ir, name, infer);
    members.push(sig(name, t.tsTypeLiteral([t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(startsEmpty ? orNull(held) : held))])));
  }
  const elementType = (() => {
    const type = refType(ir, core.elementRef, infer);
    return t.isTSUnknownKeyword(type) ? t.tsTypeReference(t.identifier('HTMLElement')) : type;
  })();
  const names = [...core.inputs, ...core.setters, ...core.boxes];
  const elementParam = t.identifier('element');
  elementParam.typeAnnotation = t.tsTypeAnnotation(elementType);
  const inputParam = t.identifier('input');
  inputParam.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier(inputName)));
  const fnBody = t.blockStatement([
    ...(names.length ? [t.variableDeclaration('const', [t.variableDeclarator(t.objectPattern(names.map((n) => t.objectProperty(t.identifier(n), t.identifier(n), false, true))), t.identifier('input'))])] : []),
    ...rewritten.body,
  ]);
  // a body that may end without a cleanup says so: the declared type admits undefined, which TypeScript wants returned
  const last = fnBody.body[fnBody.body.length - 1];
  if (!t.isReturnStatement(last) && !t.isThrowStatement(last)) fnBody.body.push(t.returnStatement(t.identifier('undefined')));
  const fn = t.functionDeclaration(t.identifier(core.name), names.length ? [elementParam, inputParam] : [elementParam], fnBody);
  fn.returnType = t.tsTypeAnnotation(t.tsUnionType([t.tsParenthesizedType(t.tsFunctionType(null, [], t.tsTypeAnnotation(t.tsVoidKeyword()))), t.tsUndefinedKeyword()]));
  const statements: t.Statement[] = [];
  if (names.length) statements.push(t.exportNamedDeclaration(t.tsInterfaceDeclaration(t.identifier(inputName), null, null, t.tsInterfaceBody(members))));
  const doc = t.exportNamedDeclaration(fn);
  t.addComment(doc, 'leading', `* Starts the ${ir.name} loop on its element; returns the cleanup. Framework-free: wrap it in any component. `, false);
  statements.push(doc);
  return {
    statements,
    moduleNames,
    call: (_target, read, element, box, setter) => {
      const props: t.ObjectProperty[] = [];
      for (const name of core.inputs) props.push(t.objectProperty(t.identifier(name), read(name), false, false));
      for (const name of core.setters) {
        const set = setter(name);
        const state = ir.bindings.get(name)?.state;
        // an updater is applied to the state as it is now: `(value) => (x.value = typeof value === 'function' ? value(x.value) : value)`
        const applied = updaters.has(name) && state && t.isArrowFunctionExpression(set) && t.isIdentifier(set.params[0]) ? applyUpdater(set, set.params[0].name, read(state)) : set;
        props.push(t.objectProperty(t.identifier(name), applied));
      }
      for (const name of core.boxes) props.push(t.objectProperty(t.identifier(name), box(name)));
      for (const p of props) if (t.isIdentifier(p.value) && t.isIdentifier(p.key) && p.value.name === p.key.name) p.shorthand = true;
      const args: t.Expression[] = names.length ? [element, t.objectExpression(props)] : [element];
      return t.blockStatement([t.returnStatement(t.callExpression(t.identifier(core.name), args))]);
    },
  };
}

/**
 * JSX that reached script code (a hook returning elements, a value assembled from elements) has no form outside a
 * template: it becomes `null` with a comment saying so, and the caller reports an error. Returns how many were cut.
 */
export function cutLeftoverJsx(stmts: t.Statement[]): number {
  let count = 0;
  for (const s of stmts) {
    transform(s, (n) => {
      if (!t.isJSXElement(n) && !t.isJSXFragment(n)) return null;
      count++;
      const replacement = t.nullLiteral();
      t.addComment(replacement, 'leading', ' antheo-morph: elements in script code are not converted ', false);
      return replacement;
    });
  }
  return count;
}

/**
 * Writes to module-level `let`s that moved into a shared module (ES imports are read-only): `seq = v` becomes
 * `setSeq(v)`, `++seq` `setSeq(seq + 1)`. Returns the names written, so the shared module can export their setters.
 */
export function routeModuleWrites(nodes: t.Node[], names: Set<string>, shadowed: Set<string>): Set<string> {
  const written = new Set<string>();
  if (!names.size) return written;
  const setter = (name: string): string => `set${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  for (const node of nodes) {
    transform(node, (n) => {
      if (t.isAssignmentExpression(n) && t.isIdentifier(n.left) && names.has(n.left.name) && !shadowed.has(n.left.name)) {
        const name = n.left.name;
        written.add(name);
        const value = n.operator === '=' ? n.right : t.binaryExpression(n.operator.slice(0, -1) as t.BinaryExpression['operator'], t.identifier(name), n.right);
        return t.callExpression(t.identifier(setter(name)), [value]);
      }
      if (t.isUpdateExpression(n) && t.isIdentifier(n.argument) && names.has(n.argument.name) && !shadowed.has(n.argument.name)) {
        const name = n.argument.name;
        written.add(name);
        const next = t.binaryExpression(n.operator === '++' ? '+' : '-', t.identifier(name), t.numericLiteral(1));
        const call = t.callExpression(t.identifier(setter(name)), [next]);
        // postfix: the value before the update
        return n.prefix ? call : t.binaryExpression(n.operator === '++' ? '-' : '+', call, t.numericLiteral(1));
      }
      return null;
    });
  }
  return written;
}

/** `export function setSeq(value) { return (seq = value); }` for each name a component writes. */
export function moduleSetters(names: Iterable<string>): t.Statement[] {
  return [...names].sort().map((name) => {
    const value = t.identifier('value');
    const fn = t.functionDeclaration(t.identifier(`set${name.charAt(0).toUpperCase()}${name.slice(1)}`), [value], t.blockStatement([t.returnStatement(t.assignmentExpression('=', t.identifier(name), t.identifier('value')))]));
    return t.exportNamedDeclaration(fn);
  });
}

/** Module-level names declared with `let` or `var` (the ones a component might reassign). */
export function moduleLets(body: t.Statement[]): Set<string> {
  const out = new Set<string>();
  for (const s of body) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isVariableDeclaration(decl) && decl.kind !== 'const') for (const n of Object.keys(t.getOuterBindingIdentifiers(decl))) out.add(n);
  }
  return out;
}

/** A typed `ref<T>()` / `$state<T>()` call. */
export function typedCall(callee: string, type: t.TSType | null, args: t.Expression[]): t.CallExpression {
  const call = t.callExpression(t.identifier(callee), args);
  if (type) call.typeParameters = t.tsTypeParameterInstantiation([t.cloneNode(type, true)]);
  return call;
}

/** Names bound by a derived item's pattern, or the block's single name. */
export function itemNames(item: ScriptItem): string[] {
  switch (item.kind) {
    case 'derived':
      return item.names;
    case 'block':
    case 'state':
    case 'ref':
    case 'function':
    case 'id':
    case 'context':
      return [item.name];
    case 'reducer':
      return [item.name, item.dispatch];
    case 'hook':
      return item.id ? patternNames(item.id) : [];
    default:
      return [];
  }
}

/** A type that admits null: as written when it already does (`HTMLElement | null`), else with null added. */
export function orNull(type: t.TSType): t.TSType {
  const admits = (x: t.TSType): boolean => t.isTSNullKeyword(x) || t.isTSAnyKeyword(x) || t.isTSUnknownKeyword(x) || (t.isTSUnionType(x) && x.types.some(admits)) || (t.isTSParenthesizedType(x) && admits(x.typeAnnotation));
  return admits(type) ? type : t.tsUnionType([type, t.tsNullKeyword()]);
}

/** A type that admits undefined: as written when it already does, else with undefined added. */
function orUndefined(type: t.TSType): t.TSType {
  const admits = (x: t.TSType): boolean => t.isTSUndefinedKeyword(x) || t.isTSVoidKeyword(x) || t.isTSAnyKeyword(x) || t.isTSUnknownKeyword(x) || (t.isTSUnionType(x) && x.types.some(admits)) || (t.isTSParenthesizedType(x) && admits(x.typeAnnotation));
  return admits(type) ? type : t.tsUnionType([type, t.tsUndefinedKeyword()]);
}

/**
 * What `useRef<T>(init)` holds, as React's types say: `T | null` from `null`, `T | undefined` from nothing or
 * `undefined` (`useRef<ReturnType<typeof setTimeout>>(undefined)`), and `T` from any other value.
 */
export function refHolds(type: t.TSType, init: t.Expression | null): t.TSType {
  if (t.isNullLiteral(init)) return orNull(type);
  if (!init || t.isIdentifier(init, { name: 'undefined' })) return orUndefined(type);
  return type;
}
