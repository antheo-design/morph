import * as t from '@babel/types';
import { parse } from '@babel/parser';
import type { ComponentIR, FunctionIR, ScriptItem } from '../../ir/model.js';
import { forEachElement } from '../../ir/radix.js';
import { unwrap } from '../../ir/lower.js';
import { childNodes } from './walk.js';


/** Helper code written into an Angular file (it may hold decorators), as statements. */
export function helperStatements(code: string): t.Statement[] {
  return parse(code, { sourceType: 'module', plugins: ['typescript', ['decorators', { decoratorsBeforeExport: true }]] }).program.body;
}

/**
 * React's `ref` attribute in Angular. A ref the component made with `useRef` and puts on one of its own elements is a
 * `viewChild()` query (see emit.ts). Every other ref an element takes (a callback ref, a ref a hook or a parent handed
 * over, a function that builds one) goes through one small directive, `[bindRef]`, which does what React does with
 * it: the element is handed to the callback, or written into the `{ current }` box, once it is in the view, and null is
 * handed over when it leaves the view (or when the binding changes to another target, which then gets the element).
 */

/** The directive's class name, as a component's `imports` list it. */
export const BIND_REF = 'BindRef';

/** The directive's file, written once per conversion and imported by every component that binds a ref this way. */
export const BIND_REF_FILE = `import { afterNextRender, Directive, effect, ElementRef, inject, Injector, input, untracked } from '@angular/core';

/**
 * React's \`ref\`: the element (or, on a component, the instance given as \`bindRefTo\`, whose members are the handle React
 * code calls) goes to a callback or into a \`{ current }\` box once it is in the view; when it leaves (or the binding
 * changes) the callback's cleanup runs, or the callback gets null, or the box is emptied.
 */
@Directive({ selector: '[bindRef]' })
export class BindRef<T> {
  readonly bindRef = input.required<((value: T | null) => void | (() => void)) | { current: T | null } | null | undefined>();
  /** null while the component has no element to give */
  readonly bindRefTo = input<T | null>();
  /** what a callback depends on: it is called again when that changes */
  readonly bindRefOn = input<readonly unknown[]>();
  private readonly element = inject<ElementRef<T>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  constructor() {
    effect((onCleanup) => {
      const target = this.bindRef();
      this.bindRefOn();
      const given = this.bindRefTo();
      const value = given === undefined ? this.element : given;
      if (value === null) return;
      const give = (): (() => void) => {
        if (typeof target === 'function') {
          const cleanup = untracked(() => target(value));
          return () => (typeof cleanup === 'function' ? cleanup() : target(null));
        }
        if (target) target.current = value;
        return () => {
          if (target) target.current = null;
        };
      };
      // an element a component gives is there before the component has written on it
      if (value === this.element || typeof Element === 'undefined' || !(value instanceof Element)) return onCleanup(give());
      let takeBack: (() => void) | undefined;
      const later = afterNextRender(() => (takeBack = give()), { injector: this.injector });
      onCleanup(() => {
        later.destroy();
        takeBack?.();
      });
    });
  }
}`;

/**
 * A ref value with a constant choice in it (`true ? glowRef : lineRef`, left by inlining a component whose prop was a
 * literal) as the branch it takes; anything else as it is.
 */
export function foldRef(e: t.Expression): t.Expression {
  const inner = unwrap(e);
  if (!t.isConditionalExpression(inner)) return inner;
  const test = constantTruth(inner.test);
  if (test === null) return inner;
  return foldRef(test ? inner.consequent : inner.alternate);
}

/** Whether an expression is a constant (literals compared with `===` / `!==`, `&&`, `||`, `!`): its truth, or null. */
function constantTruth(e: t.Expression): boolean | null {
  const value = constantValue(e);
  return value.known ? !!value.value : null;
}

type Constant = { known: true; value: unknown } | { known: false };

function constantValue(e: t.Expression): Constant {
  const n = unwrap(e);
  if (t.isBooleanLiteral(n) || t.isStringLiteral(n) || t.isNumericLiteral(n)) return { known: true, value: n.value };
  if (t.isNullLiteral(n)) return { known: true, value: null };
  if (t.isIdentifier(n, { name: 'undefined' })) return { known: true, value: undefined };
  if (t.isUnaryExpression(n, { operator: '!' })) {
    const v = constantValue(n.argument);
    return v.known ? { known: true, value: !v.value } : v;
  }
  if (t.isLogicalExpression(n)) {
    const left = constantValue(n.left);
    if (!left.known) return left;
    if (n.operator === '&&') return left.value ? constantValue(n.right) : left;
    if (n.operator === '||') return left.value ? left : constantValue(n.right);
    return left.value == null ? constantValue(n.right) : left;
  }
  if (t.isBinaryExpression(n) && (n.operator === '===' || n.operator === '!==') && t.isExpression(n.left)) {
    const left = constantValue(n.left);
    const right = constantValue(n.right);
    if (!left.known || !right.known) return { known: false };
    return { known: true, value: n.operator === '===' ? left.value === right.value : left.value !== right.value };
  }
  return { known: false };
}

/**
 * The name for a callback ref lifted into the class: from the box it fills (`el => { items.current[k] = el }` →
 * `itemsRef`), else from the element (`buttonRef`).
 */
export function refCallbackName(fn: t.Function, tag: string): string {
  let box: string | null = null;
  t.traverseFast(fn.body, (n) => {
    if (box || !t.isAssignmentExpression(n)) return;
    let target: t.Node = n.left;
    while (t.isMemberExpression(target) || t.isOptionalMemberExpression(target)) {
      if (t.isIdentifier(target.object) && !target.computed && t.isIdentifier(target.property, { name: 'current' })) {
        box = target.object.name;
        return;
      }
      target = target.object;
    }
    if (t.isIdentifier(target)) box = target.name;
  });
  const base = (box ?? tag).replace(/Ref$/, '').replace(/[^\w$]/g, '');
  return `${base || 'element'}Ref`;
}

/**
 * Whether a value is only tested or read through where it stands (`ref.current?.focus()`, `if (ref.current)`,
 * `!ref.current`), so undefined and null read the same.
 */
export function readThrough(n: t.Node, parent: t.Node | null): boolean {
  if (!parent) return false;
  if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n) return true;
  if ((t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && parent.callee === n) return true;
  if (t.isUnaryExpression(parent, { operator: '!' }) || t.isIfStatement(parent) || t.isExpressionStatement(parent)) return true;
  if (t.isConditionalExpression(parent) && parent.test === n) return true;
  if (t.isLogicalExpression(parent) && (parent.left === n || parent.operator !== '??')) return true;
  if (t.isTSNonNullExpression(parent)) return true;
  return false;
}

/** Whether an expression reads a binding of the function. */
export function readsBinding(e: t.Node, name: string, ir: FunctionIR): boolean {
  let found = false;
  t.traverseFast(e, (n) => {
    if (t.isIdentifier(n) && ir.refs.get(n) === name) found = true;
  });
  return found;
}

/**
 * A callback ref without the statements that hand the element to the forwarded ref (`if (typeof ref === 'function')
 * ref(node); else if (ref) ref.current = node;`), or null when it has none or reads the forwarded ref elsewhere.
 */
export function withoutForwarding(fn: t.ArrowFunctionExpression | t.FunctionExpression, forwardRef: string, refs: WeakMap<t.Node, string>): t.ArrowFunctionExpression | null {
  if (!t.isBlockStatement(fn.body)) return null;
  const reads = (n: t.Node): boolean => {
    let found = false;
    t.traverseFast(n, (x) => {
      if (t.isIdentifier(x) && refs.get(x) === forwardRef) found = true;
    });
    return found;
  };
  const kept = fn.body.body.filter((st) => !reads(st));
  if (kept.length === fn.body.body.length) return null;
  // what is left must not read it, and what went must only hand the element over (a test, a call, an assignment of it)
  const went = fn.body.body.filter((st) => reads(st));
  if (!went.every((st) => t.isIfStatement(st) || t.isExpressionStatement(st))) return null;
  const arrow = t.arrowFunctionExpression(fn.params, t.blockStatement(kept), fn.async);
  return arrow;
}

/** The code a script item holds. */
function itemRoots(i: ScriptItem): t.Node[] {
  switch (i.kind) {
    case 'statement':
      return [i.node];
    case 'effect':
      return [i.body, ...(i.deps ?? [])];
    case 'derived':
      return [i.init];
    case 'function':
      return [i.node];
    case 'hook':
      return [i.call];
    case 'state':
    case 'ref':
      return i.init ? [i.init] : [];
    case 'block':
      return i.statements;
    case 'expose':
      return [i.object];
    case 'handle':
      return [i.value];
    default:
      return [];
  }
}

/** `ref={setRoot}` attributes whose callback handed the element to the forwarded ref (see forwardingCallbacks). */
export const FORWARDING_REFS = new WeakSet<t.Node>();

/**
 * A component callback (`const setRoot = useCallback((node) => { rootRef.current = node; if (typeof ref === 'function')
 * ref(node); else if (ref) ref.current = node; }, [ref])`) that is read only as one element's `ref`: the element is the
 * public `el` query, as an inline callback's is, and the callback keeps the rest. Its `ref` attribute goes in
 * FORWARDING_REFS.
 */
export function forwardingCallbacks(comp: ComponentIR): void {
  const forwardRef = comp.forwardRef;
  if (!forwardRef) return;
  const attrs: { expr: t.Expression; name: string }[] = [];
  forEachElement(comp, (el) => {
    for (const a of el.attrs) if (a.kind === 'ref' && t.isIdentifier(a.expr)) attrs.push({ expr: a.expr, name: comp.refs.get(a.expr) ?? a.expr.name });
  });
  for (const { expr, name } of attrs) {
    const item = comp.items.find((i): i is Extract<ScriptItem, { kind: 'function' }> => i.kind === 'function' && i.name === name);
    if (!item || t.isFunctionDeclaration(item.node)) continue;
    // read nowhere else: not by code, not by a second attribute
    if (attrs.filter((x) => x.name === name).length > 1) continue;
    let elsewhere = false;
    for (const other of comp.items) {
      if (other === item) continue;
      for (const root of itemRoots(other))
        t.traverseFast(root, (n) => {
          if (t.isIdentifier(n) && comp.refs.get(n) === name) elsewhere = true;
        });
    }
    let inMarkup = 0;
    forEachElement(comp, (el) => {
      for (const a of el.attrs) {
        const value = a.kind === 'expr' || a.kind === 'event' || a.kind === 'spread' || a.kind === 'style' || a.kind === 'ref' ? (a.kind === 'event' ? a.handler : a.expr) : null;
        if (value) t.traverseFast(value, (n) => {
          if (t.isIdentifier(n) && comp.refs.get(n) === name) inMarkup++;
        });
      }
    });
    if (elsewhere || inMarkup > 1) continue;
    const stripped = withoutForwarding(item.node, forwardRef, comp.refs);
    if (!stripped) continue;
    item.node.body = stripped.body;
    FORWARDING_REFS.add(expr);
  }
}

/**
 * Whether code that runs when the class is built (a hook call, a render statement, a field's value) reads a binding.
 * `except`: readers that do not count (code moved to ngOnInit with it).
 */
export function readAtSetup(name: string, ir: FunctionIR, except: (item: ScriptItem) => boolean = () => false): boolean {
  const reads = (node: t.Node | null): boolean => {
    let found = false;
    if (node) t.traverseFast(node, (n) => {
      if (t.isIdentifier(n) && ir.refs.get(n) === name) found = true;
    });
    return found;
  };
  return ir.items.some((item) => {
    if (except(item)) return false;
    if (item.kind === 'hook') return reads(item.call);
    if (item.kind === 'statement') return reads(item.node);
    if (item.kind === 'ref') return item.name !== name && reads(item.init);
    if (item.kind === 'derived') return !item.names.some((n) => ir.bindings.get(n)?.reactive) && reads(item.init);
    return false;
  });
}

/** The value type of a `{ current }` box type (`RefObject<T>` as TypeScript saw it), or null. */
export function boxValueType(mapped: t.TSType | null): t.TSType | null {
  if (!mapped || !t.isTSTypeLiteral(mapped)) return null;
  const current = mapped.members.find((m): m is t.TSPropertySignature => t.isTSPropertySignature(m) && t.isIdentifier(m.key, { name: 'current' }));
  const value = current?.typeAnnotation?.typeAnnotation ?? null;
  // React 19 types `useRef(value)` as a RefObject that may hold null; a ref given a first value holds that value's type
  if (value && t.isTSUnionType(value)) {
    const rest = value.types.filter((x) => !t.isTSNullKeyword(x));
    return rest.length === 1 ? (rest[0] ?? null) : t.tsUnionType(rest);
  }
  return value;
}

/** A function the component calls, as far as the escape check needs it: its parameters and its code. */
export interface CalleeCode {
  params: t.Node[];
  body: t.Node[];
  /** the functions the callee's own module can call by name (its own and its imports), when known */
  callee?: (name: string) => CalleeCode | null;
}

/**
 * Whether a function only reads the `.current` of its parameter at `index`: it never assigns it, and passes it on whole
 * only to functions that, in turn, only read it (followed through their own modules; a cycle counts as reading).
 */
function onlyReads(code: CalleeCode, index: number, seen: Map<CalleeCode, Set<string>>, getter = false): boolean {
  const param = code.params[index];
  if (!param || !t.isIdentifier(param)) return false;
  // a walk already under way through this parameter (a cycle) counts as reading
  const key = `${index}:${getter}`;
  const own = seen.get(code) ?? new Set<string>();
  if (own.has(key)) return true;
  own.add(key);
  seen.set(code, own);
  const follow = (name: string, at: number, passedGetter: boolean): boolean => {
    const next = code.callee?.(name);
    return !!next && onlyReads(next, at, seen, passedGetter);
  };
  return !writesCurrent(code.body, [param.name], null, follow, getter);
}

/**
 * Whether an element ref passed on whole (`useOnScreen(wrapRef)`, `useThing({ ref: rootRef })`) only goes where it is
 * read: every place it escapes to is an argument (as it is, or passed live as `() => ref`) of a function this conversion
 * has the code of, which never writes the parameter's `.current` and hands it on only to functions that do the same
 * (see onlyReads). The Angular box of a query (`elementBox`) reads the element live, as React's ref object
 * does; only a write would differ. Anything else (a library, a child component, a value kept) is not known to read.
 */
export function escapesOnlyToReaders(ir: FunctionIR, roots: t.Node[], name: string, callee: (name: string) => CalleeCode | null): boolean {
  // an effect moved into a framework-free core (`mountX(element, { fillRef })`, see shared/script buildCore) takes the
  // ref as a box: its body is the core's, so a body that never writes the ref's `.current` nor hands it on only reads
  const cores = ir.items.filter((i): i is Extract<ScriptItem, { kind: 'effect' }> => i.kind === 'effect' && !!i.core?.boxes.includes(name));
  const coresRead = cores.every((i) => !writesCurrent([i.body], [name]));
  let ok = true;
  let found = false;
  const visit = (n: t.Node, parent: t.Node | null, grand: t.Node | null): void => {
    if (!ok) return;
    if (t.isIdentifier(n) && ir.refs.get(n) === name) {
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n && !parent.computed && t.isIdentifier(parent.property, { name: 'current' })) return;
      if (parent && t.isJSXExpressionContainer(parent)) return;
      found = true;
      // an argument, as it is or as a property of an object argument
      let call: t.CallExpression | null = null;
      let index = -1;
      let key: string | null = null;
      let getter = false;
      if (parent && t.isCallExpression(parent) && parent.arguments.includes(n)) {
        call = parent;
        index = parent.arguments.indexOf(n);
      } else if (parent && t.isArrowFunctionExpression(parent) && !parent.params.length && parent.body === n && grand && t.isCallExpression(grand) && grand.arguments.includes(parent)) {
        // passed live (`useWidth(() => box)`, see ir/live-args): the callee reads it through the getter
        call = grand;
        index = grand.arguments.indexOf(parent);
        getter = true;
      } else if (parent && t.isObjectProperty(parent) && parent.value === n && grand && t.isObjectExpression(grand)) {
        key = t.isIdentifier(parent.key) ? parent.key.name : t.isStringLiteral(parent.key) ? parent.key.value : null;
      }
      if (key !== null && grand && t.isObjectExpression(grand)) {
        // the object must itself be an argument of a known function (checked once the walk is done)
        objectArgs.set(grand, key);
        return;
      }
      if (!call || !t.isIdentifier(call.callee)) {
        ok = false;
        return;
      }
      const code = callee(call.callee.name);
      if (!code || !onlyReads(code, index, new Map(), getter)) ok = false;
      return;
    }
    // an object holding the ref, passed as an argument (`useThing({ ref: rootRef })`)
    if (t.isCallExpression(n) && t.isIdentifier(n.callee)) {
      n.arguments.forEach((arg, i) => {
        if (!t.isObjectExpression(arg)) return;
        pending.push({ call: n, index: i, object: arg });
      });
    }
    for (const c of childNodes(n)) visit(c.node, n, parent);
  };
  const objectArgs = new Map<t.ObjectExpression, string>();
  const pending: { call: t.CallExpression; index: number; object: t.ObjectExpression }[] = [];
  // a bare name as a whole template expression is the ref attribute that fills it (`ref={wrapRef}`)
  for (const root of roots) if (!(t.isIdentifier(root) && ir.refs.get(root) === name)) visit(root, null, null);
  if (!ok) return false;
  // every object that holds the ref must be an argument of a known function that never writes that member's `.current`
  for (const [object, key] of objectArgs) {
    const at = pending.find((p) => p.object === object);
    if (!at || !t.isIdentifier(at.call.callee)) return false;
    const code = callee(at.call.callee.name);
    const param = code?.params[at.index];
    if (!code || !param) return false;
    // `{ ref }` destructured, or `options` read as `options.ref`
    const locals: string[] = [];
    if (t.isObjectPattern(param)) {
      for (const p of param.properties) if (t.isObjectProperty(p) && t.isIdentifier(p.key, { name: key }) && t.isIdentifier(p.value)) locals.push(p.value.name);
      if (!locals.length) return false;
      if (writesCurrent(code.body, locals)) return false;
    } else if (t.isIdentifier(param)) {
      if (writesCurrent(code.body, [param.name], key)) return false;
    } else return false;
  }
  return (found || cores.length > 0) && coresRead;
}

/** Whether code assigns `<name>.current` (or `<name>.<key>.current`), or passes the name on to anything. */
function writesCurrent(body: t.Node[], names: string[], key: string | null = null, follow?: (callee: string, index: number, getter: boolean) => boolean, getter = false): boolean {
  let writes = false;
  // `getter`: each name is a function returning the box (`ref().current`)
  const box = (n: t.Node): boolean => (getter ? t.isCallExpression(n) && !n.arguments.length && t.isIdentifier(n.callee) && names.includes(n.callee.name) : t.isIdentifier(n) && names.includes(n.name));
  const holds = (n: t.Node): boolean => {
    if (key === null) return box(n) || (getter && t.isIdentifier(n) && names.includes(n.name));
    return t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object) && names.includes(n.object.name) && t.isIdentifier(n.property, { name: key });
  };
  for (const root of body) {
    t.traverseFast(root, (n) => {
      if (t.isAssignmentExpression(n) && t.isMemberExpression(n.left) && !n.left.computed && t.isIdentifier(n.left.property, { name: 'current' }) && holds(n.left.object)) writes = true;
      // passed on whole: where it goes is not known here
      // (a function known to only read it, when `follow` can tell)
      if ((t.isCallExpression(n) || t.isNewExpression(n)) && n.arguments.some((a, i) => holds(a) && !(follow && t.isCallExpression(n) && t.isIdentifier(n.callee) && follow(n.callee.name, i, getter && t.isIdentifier(a))))) writes = true;
    });
  }
  return writes;
}
