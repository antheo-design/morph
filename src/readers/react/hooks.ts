import * as t from '@babel/types';
import { copy } from '../../form/rename.js';
import { namesOf, unwrap } from '../../form/scope.js';
import type { FormStep } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { mayBeFunction, neutral, whenFunction } from './code.js';
import { readHandle } from './handle.js';
import { hookOf } from './hook-names.js';
import { pathOf } from './imports.js';
import type { AnyFunction, Reading } from './reading.js';
import { isSteady } from './steady.js';
import { derivedStep, functionStep, lifted } from './steps.js';

/** How refs are used in the whole component, looked at before anything is read. */
export interface HookUse {
  /** names given to an element or component as its `ref` */
  attached: ReadonlySet<string>;
  /** names whose `.current` the code sets */
  written: ReadonlySet<string>;
}

export function usesOf(fn: AnyFunction): HookUse {
  const attached = new Set<string>();
  const written = new Set<string>();
  walkCode(fn as t.Node, {
    enter(n) {
      if (t.isJSXAttribute(n) && t.isJSXIdentifier(n.name, { name: 'ref' }) && t.isJSXExpressionContainer(n.value)) {
        const value = unwrap(n.value.expression);
        if (t.isIdentifier(value)) attached.add(value.name);
      }
      const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
      const member = target && unwrap(target);
      if (t.isMemberExpression(member) && t.isIdentifier(member.object) && t.isIdentifier(member.property, { name: 'current' })) written.add(member.object.name);
    },
  });
  return { attached, written };
}

/**
 * Tells which cell a setter writes before the body is read, since a function may call a setter that is declared further down.
 */
export function setterAhead(d: t.VariableDeclarator, r: Reading): void {
  const call = d.init && unwrap(d.init);
  if (hookOf(call, r.file.imports)?.react !== 'useState' || !t.isArrayPattern(d.id)) return;
  const [value, setter] = d.id.elements;
  if (d.id.elements.length === 2 && t.isIdentifier(setter)) r.setters.set(setter.name, cellName(value, setter.name, r));
}

/** A state is called what the code calls its value; one whose value is not taken gets its name from the setter. */
function cellName(value: t.Node | null | undefined, setter: string | null, r: Reading): string {
  if (t.isIdentifier(value)) return value.name;
  if (!setter) return r.fresh('state');
  return r.fresh(/^set[A-Z]/.test(setter) ? setter.charAt(3).toLowerCase() + setter.slice(4) : `${setter}State`);
}

/** The declarator a hook's value goes to, or null when the call stands alone. */
type Into = t.VariableDeclarator | null;

/** Hooks the form has a step of its own for, and what a call must look like to become one. */
const MUST_FIT = new Map([
  ['useReducer', 'it needs a reducer and a first state'],
  ['useMemo', 'it needs a function, and a plain list of dependencies or none'],
  ['useCallback', 'it needs a function, and a plain list of dependencies or none'],
  ['useEffect', 'it needs a function that takes nothing and is not async, and a plain list of dependencies or none'],
  ['useLayoutEffect', 'it needs a function that takes nothing and is not async, and a plain list of dependencies or none'],
  ['useInsertionEffect', 'it needs a function that takes nothing and is not async, and a plain list of dependencies or none'],
  ['useImperativeHandle', 'it needs a ref, a function that makes the handle, and a plain list of dependencies or none'],
]);

/**
 * One hook call as its step. `wanted`: the call stands inside a larger expression, so its value needs a name of its own,
 * which is given back.
 */
export function readHook(call: t.CallExpression, into: Into, r: Reading, uses: HookUse, given: t.Expression | null, wanted = false): string | null {
  const { react, name } = hookOf(call, r.file.imports)!;
  if (given) r.unread('react-hook-after-return', `${name} is called after an early return, so React does not reach it on every render. Call it above the return.`, call);
  // a hook inside the arguments of another runs before it (`useSize(useMemo(…))`)
  call.arguments = call.arguments.map((a) => (t.isExpression(a) && !t.isFunction(unwrap(a)) ? lifted(a, r, uses, given) : a));
  const waits = r.file.imports.waits(call.callee) ? call.arguments[0] : undefined;
  if (waits) {
    t.traverseFast(waits, (n) => r.took(n));
    r.trust('native-canvas-effect', `${name} runs its effect once the canvases it draws on are there, which on a phone can be a moment later than the first showing. It is read as the effect it is given.`, call);
  }
  const args = waits ? call.arguments.slice(1) : call.arguments;
  const [first, second, third] = args.map((a) => (t.isExpression(a) ? a : undefined));
  const at = r.at(into ?? call);
  const read = (): void => r.took(call, call.callee, ...(t.isMemberExpression(call.callee) ? [call.callee.object, call.callee.property] : []));
  const target = into?.id;
  /** the name the value gets; a pattern is taken apart by a step after this one */
  const nameIt = (base: string): string => {
    if (t.isIdentifier(target)) {
      r.took(target);
      return target.name;
    }
    return r.fresh(base);
  };
  const takeApart = (from: string): void => {
    if (!target || t.isIdentifier(target)) return;
    const names = namesOf(target);
    names.forEach((n) => r.declare(n, 'derived'));
    r.steps.push({ kind: 'taken', pattern: neutral(target as t.LVal, r), names, value: t.identifier(from), at });
  };

  switch (react) {
    case 'useState':
    case 'useReducer': {
      if (!t.isArrayPattern(target) || target.elements.length > 2 || target.elements.some((e) => t.isRestElement(e)) || (target.elements[1] && !t.isIdentifier(target.elements[1]))) {
        if (!into && !wanted) return void read(), null;
        r.unread('react-state-shape', `What ${react} gives is not taken apart as [value, setter] on the spot, so what sets the state cannot be followed.`, into ?? call);
        return null;
      }
      const [value, setter] = target.elements;
      const set = t.isIdentifier(setter) ? setter.name : null;
      if (react === 'useReducer' && (!first || !second)) break;
      read();
      r.took(target, value, setter);
      const cell = (set && r.setters.get(set)) ?? cellName(value, set, r);
      r.declare(cell, 'cell');
      if (react === 'useState') {
        if (set) r.setters.set(set, cell);
        const type = call.typeParameters?.params[0];
        const { init, lazy, type: made } = firstValue(first, cell, r);
        const known = (t.isTSType(type) ? type : null) ?? made;
        // `useState(null)` in a file without types says nothing about what comes later
        r.types.set(cell, known && !t.isTSNullKeyword(known) && !t.isTSUndefinedKeyword(known) ? known : t.tsUnknownKeyword());
        r.steps.push({ kind: 'cell', name: cell, init: init && neutral(init, r), lazy, type: t.isTSType(type) ? type : null, at });
      } else {
        const dispatch = set ?? r.fresh('dispatch');
        r.declare(dispatch, 'function');
        const start = third ? t.callExpression(third, [second!]) : second!;
        r.types.set(cell, r.kinds.typeOf(second!) ?? t.tsUnknownKeyword());
        r.steps.push({ kind: 'reducer', name: cell, dispatch, reduce: neutral(first!, r), init: neutral(start, r), at });
      }
      if (value && !t.isIdentifier(value)) {
        const names = namesOf(value);
        names.forEach((n) => r.declare(n, 'derived'));
        r.steps.push({ kind: 'taken', pattern: neutral(value as t.LVal, r), names, value: t.identifier(cell), at });
      }
      return null;
    }
    case 'useRef': {
      read();
      const ref = nameIt('ref');
      const type = call.typeParameters?.params[0];
      const written = t.isTSType(type) ? type : null;
      const empty = !first || t.isNullLiteral(unwrap(first)) || t.isIdentifier(unwrap(first), { name: 'undefined' });
      const element = empty && !uses.written.has(ref) && (uses.attached.has(ref) || (written !== null && isElementType(written)));
      r.declare(ref, element ? 'element' : 'box');
      r.types.set(ref, t.tsTypeLiteral(written ? [t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(empty ? t.tsUnionType([written, t.tsNullKeyword()]) : written))] : []));
      if (element) {
        r.took(first);
        r.steps.push({ kind: 'element', name: ref, type: written, at });
      } else r.steps.push({ kind: 'box', name: ref, init: first ? neutral(first, r) : null, type: written, at });
      takeApart(ref);
      return ref;
    }
    case 'useMemo': {
      if (!first) break;
      const deps = depsOf(args[1], r);
      if (deps === null) break;
      read();
      const value = calledValue(first, r);
      const result = nameIt('memo');
      const follows = deps === 'every' ? undefined : deps;
      const type = into && t.isIdentifier(target) && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : call.typeParameters?.params[0];
      r.types.set(result, (t.isTSType(type) ? type : null) ?? r.kinds.typeOf(value) ?? t.tsUnknownKeyword());
      derivedStep(result, value, t.isTSType(type) ? type : null, deps !== 'every', into ?? call, r, given, follows);
      takeApart(result);
      return result;
    }
    case 'useCallback': {
      if (!first) break;
      const deps = depsOf(args[1], r);
      if (deps === null) break;
      read();
      const follows = deps === 'every' ? undefined : deps;
      const fn = unwrap(first);
      const result = nameIt('callback');
      if (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) functionStep(result, fn, follows, into ?? call, r);
      else derivedStep(result, first, null, follows !== undefined, into ?? call, r, given, follows);
      return result;
    }
    case 'useEffect':
    case 'useLayoutEffect':
    case 'useInsertionEffect': {
      const deps = first && depsOf(args[1], r);
      const body = first && effectBody(first, r);
      if (!first || !body || deps === null || deps === undefined) break;
      read();
      const step: Extract<FormStep, { kind: 'effect' }> = { kind: 'effect', when: react === 'useEffect' ? 'after-paint' : 'before-paint', deps, body, at };
      r.steps.push(step);
      if (react === 'useInsertionEffect') r.trust('react-insertion-effect', 'An insertion effect is read as one before paint, in the order written. React runs it earlier: before every layout effect, and before refs hold their elements.', call);
      return null;
    }
    case 'useContext':
    case 'use': {
      const path = first && pathOf(first);
      const context = path?.join('.') ?? '';
      if (!path || (react === 'use' && !r.file.contexts.has(context) && !/Context$/.test(context))) break;
      read();
      r.took(first);
      r.file.contexts.add(context);
      const value = nameIt(context.split('.').pop()!.replace(/^[A-Z]+(?![a-z])|^[A-Z]/, (c) => c.toLowerCase()));
      r.declare(value, 'context');
      r.types.set(value, t.tsUnknownKeyword());
      r.steps.push({ kind: 'context', name: value, context, at });
      takeApart(value);
      return value;
    }
    case 'useId': {
      read();
      const id = nameIt('id');
      r.declare(id, 'id');
      r.types.set(id, t.tsStringKeyword());
      r.steps.push({ kind: 'id', name: id, at });
      return id;
    }
    case 'useImperativeHandle': {
      const deps = depsOf(args[2], r);
      if (!first || !second || deps === null) break;
      read();
      readHandle(first, second, deps, at, r);
      return null;
    }
    case 'useDebugValue':
      // for React's own developer tools; the page and the component never see it
      r.file.account.leftOut(call);
      return null;
  }

  if (react && MUST_FIT.has(react)) {
    r.unread('react-hook-shape', `${react} is called in a way this reader does not know: ${MUST_FIT.get(react)}.`, call);
    return null;
  }

  // any other hook, React's or not: what it gives is named, and the call stays as it is written
  const names = target ? namesOf(target) : [];
  let pattern = target ? neutral(target as t.LVal, r) : null;
  let result: string | null = null;
  if (wanted) {
    result = r.fresh(name.length > 3 ? name.charAt(3).toLowerCase() + name.slice(4) : 'value');
    names.push(result);
    pattern = t.identifier(result);
  }
  for (const n of names) {
    r.declare(n, 'hook');
    r.types.set(n, t.tsUnknownKeyword());
  }
  if (react === 'useTransition' && names[0]) r.types.set(names[0], t.tsBooleanKeyword());
  if ((react === 'useDeferredValue' || react === 'useOptimistic') && names[0] && first) r.types.set(names[0], r.kinds.typeOf(first) ?? t.tsUnknownKeyword());
  const kept = copy(call);
  if (react) kept.callee = reactName(call.callee, react, r);
  kept.arguments = kept.arguments.map((a) => neutral(a, r));
  r.steps.push({ kind: 'hook', names, pattern, call: kept, at });
  return result;
}

/** React's own hooks are called by their export name (`useTransition`), whether the code writes `React.useTransition` or an alias. */
function reactName(callee: t.CallExpression['callee'], react: string, r: Reading): t.CallExpression['callee'] {
  const { imports, moduleTypes, reactHooks } = r.file;
  const other = imports.get(react) ? imports.react(t.identifier(react)) !== react : moduleTypes.has(react);
  if (other) return copy(callee);
  r.file.account.leftOut(callee);
  reactHooks.add(react);
  return t.identifier(react);
}

/**
 * `useState(() => make())` runs the function once; a function's name does the same. When only the program can tell whether
 * the value is a function (`initial: T | (() => T)`), the choice React makes is written out, as for a setter.
 */
function firstValue(arg: t.Expression | undefined, cell: string, r: Reading): { init: t.Expression | null; lazy: boolean; type: t.TSType | null } {
  if (!arg) return { init: null, lazy: false, type: null };
  const e = unwrap(arg);
  const kinds = r.kinds.kinds(e);
  const lazily = (init: t.Expression): ReturnType<typeof firstValue> => ({ init, lazy: true, type: r.kinds.typeOf(init) });
  if (kinds?.size === 1 && kinds.has('function')) return lazily(calledValue(arg, r));
  if (t.isIdentifier(e) && (r.names.get(e.name) === 'function' || t.isFunction(r.file.moduleTypes.get(e.name)))) return lazily(t.callExpression(arg, []));
  // (a function that may be missing: called when it is there)
  if (kinds?.has('function') && [...kinds].every((k) => k === 'function' || k === 'nothing') && isSteady(arg, r)) return lazily(t.optionalCallExpression(arg, [], true));
  if (r.kinds.canBeFunction(e) && isSteady(arg, r)) return { init: whenFunction(arg, []), lazy: true, type: r.kinds.onceCalled(e) };
  if ((!kinds || kinds.has('function')) && mayBeFunction(e)) r.trust('react-first-value', `The first value of ${cell} is read as a value. If it were a function, React would call it once and take what it gives.`, e);
  return { init: arg, lazy: false, type: r.kinds.typeOf(arg) };
}

/** The value of a function that is called with nothing. */
function calledValue(fn: t.Expression, r: Reading): t.Expression {
  const f = unwrap(fn);
  if ((t.isArrowFunctionExpression(f) || t.isFunctionExpression(f)) && !f.async && !f.generator && f.params.length === 0) {
    if (t.isExpression(f.body)) {
      r.took(f);
      return f.body;
    }
    const only = f.body.body[0];
    if (f.body.body.length === 1 && t.isReturnStatement(only) && only.argument) {
      r.took(f, f.body, only);
      return only.argument;
    }
  }
  return t.callExpression(fn, []);
}

/**
 * A dependency list as written, without the setters: they never change, and the form has no name for them. Null when it is
 * no list that can be read.
 */
function depsOf(arg: t.CallExpression['arguments'][number] | undefined, r: Reading): t.Expression[] | 'mount' | 'every' | null {
  if (!arg) return 'every';
  if (!t.isExpression(arg)) return null;
  const list = unwrap(arg);
  if (t.isIdentifier(list, { name: 'undefined' })) {
    r.took(list);
    return 'every';
  }
  if (!t.isArrayExpression(list) || list.elements.some((e) => !t.isExpression(e))) return null;
  r.took(list);
  const kept = (list.elements as t.Expression[]).filter((e) => {
    const setter = t.isIdentifier(e) && r.setters.has(e.name);
    if (setter) r.took(e);
    return !setter;
  });
  return kept.length ? kept.map((e) => neutral(e, r)) : 'mount';
}

/** What an effect does. Its `return` is its cleanup, as in React. */
function effectBody(arg: t.Expression, r: Reading): t.BlockStatement | null {
  const fn = unwrap(arg);
  if (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) {
    if (fn.async || fn.generator || fn.params.length > 0) return null;
    r.took(fn, 'id' in fn ? fn.id : null);
    if (t.isBlockStatement(fn.body)) return neutral(fn.body, r);
    return t.blockStatement([t.returnStatement(neutral(fn.body, r))]);
  }
  return t.blockStatement([t.returnStatement(t.callExpression(neutral(arg, r), []))]);
}

function isElementType(type: t.TSType): boolean {
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && /^(HTML|SVG)\w*Element$|^(Element|HostInstance|CanvasElement)$/.test(type.typeName.name);
}
