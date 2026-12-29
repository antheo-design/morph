import * as t from '@babel/types';
import { markupValue } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { inScope, namesOf } from '../../form/scope.js';
import type { FormComponent, FormHook, FormStep } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { asExpression } from './body-view.js';
import { neutral } from './code.js';
import { ownNames, separateLocals } from './distinct.js';
import { REF } from './handle.js';
import { usesOf } from './hooks.js';
import { joinedRef } from './joined-ref.js';
import { readProps } from './props.js';
import { Reading, type AnyFunction, type FileReading } from './reading.js';
import { provided } from './provide.js';
import { showsRenders } from './steady.js';
import { derivedStep, readBody } from './steps.js';

/** Packages of components that are written by others and know nothing of the project. */
const PACKAGES = /^(radix-ui$|@radix-ui\/|framer-motion$|motion($|\/)|lucide-react$|vaul$|cmdk$)/;

/** How a file gives a component or hook to others. */
export interface Exported {
  exported: boolean;
  isDefault: boolean;
  defaultOnly?: true;
  exportedAs?: string;
}

/** A function found to be a component, out of its wrappers. */
export interface FoundComponent {
  name: string;
  fn: AnyFunction;
  /** the type of the props, when it is written on a wrapper or the constant (`FC<Props>`, `forwardRef<El, Props>`) */
  propsType: t.TSType | null;
  /** it is given a parent's ref as its second parameter (`forwardRef`) */
  forwardsRef: boolean;
  /** what that ref holds, when the wrapper says (`forwardRef<HTMLInputElement, Props>`) */
  refType: t.TSType | null;
  /** it stands in `memo`, so it renders only for other props, for its own state and for what it reads of a context */
  memo: boolean;
  at: t.Node;
}

export function readComponent(found: FoundComponent, exported: Exported, file: FileReading): FormComponent {
  const { fn } = found;
  const r = new Reading(file);
  r.took(fn, 'id' in fn ? fn.id : null);
  if (fn.async || fn.generator) r.unread('react-async-component', 'An async component runs on the server and has no form of its own here.', fn);
  const second = fn.params[1];
  if (second && !found.forwardsRef) r.file.account.leftOut(second);
  const refParameter = found.forwardsRef && t.isIdentifier(second) ? second : null;
  if (found.forwardsRef && second && !refParameter) r.unread('react-ref-parameter', 'The ref a component is given is taken apart, which a ref does not allow.', second);
  r.took(second);

  const given = readProps(fn, found.propsType, refParameter, r);
  if (given.ref) {
    const own = joinedRef(fn, REF, r);
    if (own && own !== REF) {
      r.forwards = own;
      r.names.delete(REF);
    } else forwardsRef(fn, given.ref, r);
  }
  const uses = usesOf(fn);
  readNames(fn, r);
  const written = found.memo ? copy(fn.body) : null;
  for (const { pattern, value, at } of given.taken) {
    if (t.isIdentifier(pattern)) {
      r.types.set(pattern.name, r.kinds.typeOf(value) ?? t.tsUnknownKeyword());
      derivedStep(pattern.name, value, null, false, at, r);
      continue;
    }
    const names = namesOf(pattern);
    names.forEach((n) => r.declare(n, 'derived'));
    r.steps.push({ kind: 'taken', pattern: neutral(pattern, r), names, value, at: r.at(at) });
  }
  const body = readBody(fn, r, uses);
  const shown = body.view();
  if (written && showsRenders(written, r)) {
    r.trust('react-memo', 'memo keeps this component as it is while its props are the same. While rendering it reads or changes something that differs each time (a ref, the time, a random number). The form has no place for memo, so that also happens when its parent renders.', found.at);
  }
  if (given.ref && r.names.get(REF) === 'prop') given.props.push({ name: REF, type: given.refType, optional: true, fallback: null, markup: false, at: r.at(given.ref) });
  const kept = withKept(r);
  const { view, provides } = provided(shown, r.needed, (name) => PACKAGES.test(r.file.imports.get(name.split('.')[0]!)?.from ?? ''));
  const steps = [...kept, ...provides];
  const refType = found.refType ?? heldBy(given.refType);
  return {
    name: found.name,
    ...exported,
    propsType: given.propsType,
    props: given.props,
    rest: given.rest,
    attributesOf: given.attributesOf,
    typeParams: t.isTSTypeParameterDeclaration(fn.typeParameters) ? fn.typeParameters : null,
    forwards: r.forwards,
    ...(refType ? { refType } : {}),
    steps,
    names: inOrder(r, steps),
    view,
    at: r.at(found.at),
  };
}

/** `ForwardedRef<HTMLInputElement>`: what the ref holds. */
function heldBy(type: t.TSType | null): t.TSType | null {
  if (!t.isTSTypeReference(type)) return null;
  const name = t.isTSQualifiedName(type.typeName) ? type.typeName.right.name : t.isIdentifier(type.typeName) ? type.typeName.name : '';
  return /^(ForwardedRef|Ref|LegacyRef)$/.test(name) ? (type.typeParameters?.params[0] ?? null) : null;
}

/**
 * The ref a parent gives. Handed to an element as it is, it is that element: the component has an element of this name and
 * forwards it. One that is only given a handle (`useImperativeHandle`) is gone with that call. False when code does anything
 * else with it: then it is a value like any other, a prop called `ref`, which is what React 19 makes of it.
 */
function forwardsRef(fn: AnyFunction, at: t.Node, r: Reading): void {
  let asRef = 0;
  let other = 0;
  let handle = 0;
  walkCode(fn.body as t.Node, {
    name(n, place) {
      if (n.name !== REF || inScope(place.scope, REF)) return;
      const container = t.isJSXExpressionContainer(place.parent);
      if (container) asRef++;
      else if (t.isCallExpression(place.parent) && r.file.imports.react(place.parent.callee) === 'useImperativeHandle') handle++;
      else other++;
    },
  });
  if (asRef > 0 && other === 0 && handle === 0) {
    r.declare(REF, 'element');
    r.steps.push({ kind: 'element', name: REF, type: null, at: r.at(at) });
    r.forwards = REF;
  } else if (other + asRef > 0) r.declare(REF, 'prop');
  else r.names.delete(REF);
}

/** The steps, with those for markup and helpers that code needs as a value put back where they were written. */
function withKept(r: Reading): FormStep[] {
  // working out one value can need another, so go on until none is asked for
  const made = new Map<string, FormStep>();
  for (let more = true; more; ) {
    more = false;
    for (const l of r.later) {
      if (made.has(l.name) || !r.needed.has(l.name)) continue;
      more = true;
      const nodes = r.held.get(l.name);
      if (l.helper) made.set(l.name, { kind: 'function', name: l.name, node: neutral(asExpression(copy(l.helper)), r), ...(l.deps ? { deps: l.deps } : {}), at: l.at });
      else if (nodes) made.set(l.name, { kind: 'derived', name: l.name, value: markupValue(copy(nodes)), memo: false, type: null, ...(l.given ? { given: copy(l.given) } : {}), at: l.at });
    }
  }
  const steps = [...r.steps];
  for (const l of [...r.later].reverse()) {
    const step = made.get(l.name);
    if (step) {
      if (step.kind === 'derived') r.declare(l.name, 'derived');
      steps.splice(l.place, 0, step);
    } else {
      r.names.delete(l.name);
      if (l.helper) r.took(l.helper, 'id' in l.helper ? l.helper.id : null);
    }
  }
  return steps;
}

export function readCustomHook(name: string, fn: AnyFunction, exported: Exported, at: t.Node, file: FileReading): FormHook {
  const r = new Reading(file);
  r.took(fn, 'id' in fn ? fn.id : null);
  separateLocals(fn, []);
  for (const n of [...ownNames(fn), ...namesAnywhere(fn)]) r.taken.add(n);
  for (const p of fn.params) {
    for (const n of namesOf(p)) r.declare(n, 'prop');
    const type = 'typeAnnotation' in p && t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null;
    if (t.isIdentifier(p) && type) r.types.set(p.name, p.optional ? t.tsUnionType([type, t.tsUndefinedKeyword()]) : type);
    if (t.isAssignmentPattern(p) && t.isIdentifier(p.left)) {
      const written = t.isTSTypeAnnotation(p.left.typeAnnotation) ? p.left.typeAnnotation.typeAnnotation : r.kinds.typeOf(p.right);
      if (written) r.types.set(p.left.name, written);
    }
  }
  const params = fn.params.map((p) => neutral(p, r)) as FormHook['params'];
  readNames(fn, r);
  const body = readBody(fn, r, usesOf(fn));
  let returns: t.Expression | null = null;
  for (const b of [...body.returns].reverse()) {
    const value = b.value ? neutral(b.value, r) : t.identifier('undefined');
    returns = b.test ? t.conditionalExpression(copy(b.test), value, returns ?? t.identifier('undefined')) : b.value ? value : null;
  }
  const steps = withKept(r);
  return {
    name,
    exported: exported.exported && !exported.defaultOnly,
    ...(exported.exportedAs ? { exportedAs: exported.exportedAs } : {}),
    ...(t.isTSTypeParameterDeclaration(fn.typeParameters) ? { typeParams: fn.typeParameters } : {}),
    ...(t.isTSTypeAnnotation(fn.returnType) ? { returnType: fn.returnType.typeAnnotation } : {}),
    params,
    steps,
    names: inOrder(r, steps),
    returns,
    at: r.at(at),
  };
}

/** The names in the order a reader of the component meets them: props first, then what each step declares. */
function inOrder(r: Reading, steps: readonly FormStep[]): FormComponent['names'] {
  const out: FormComponent['names'] = new Map();
  const add = (name: string): void => {
    const kind = r.names.get(name);
    if (kind) out.set(name, kind);
  };
  for (const [name, kind] of r.names) if (kind === 'prop' || kind === 'rest') add(name);
  for (const s of steps) {
    if ('names' in s) s.names.forEach(add);
    else if ('name' in s) add(s.name);
    if (s.kind === 'reducer') add(s.dispatch);
  }
  return out;
}

function readNames(fn: AnyFunction, r: Reading): void {
  walkCode(fn as t.Node, { name: (n, place) => void (place.role === 'read' && r.namesRead.add(n.name)) });
}

function namesAnywhere(fn: AnyFunction): string[] {
  const names: string[] = [];
  walkCode(fn as t.Node, { name: (n) => void names.push(n.name) });
  return names;
}
