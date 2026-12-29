import * as t from '@babel/types';
import { propLocal } from '../../../form/names.js';
import { allNames, copy } from '../../../form/rename.js';
import { namesOf, unwrap } from '../../../form/scope.js';
import type { FormComponent, FormHook, FormNode, FormStep, FormUnit } from '../../../form/types.js';
import { walkCode, walkComponent, walkHook } from '../../../form/walk.js';
import { elementType } from '../ref-types.js';
import { reactType } from './attributes.js';
import { isPure } from './pure.js';
import { withoutNull } from './spelling.js';

type Element = Extract<FormNode, { kind: 'element' }>;
type FunctionStep = Extract<FormStep, { kind: 'function' }>;
type Holder = Extract<FormStep, { kind: 'cell' | 'box' }>;

/**
 * Types the other frameworks work out by themselves and React's have to be told, so that a file which checked in the source
 * checks in React: a setter's parameter, a state that may start as nothing, a list a hook gives back as a pair. Where nothing
 * says what a value is, it is `any`, which is what the source had.
 */
export function typing(unit: FormUnit): void {
  for (const of of [...unit.hooks, ...unit.components]) {
    parameters(of);
    surplus(of);
    for (const s of of.steps) if ((s.kind === 'cell' || s.kind === 'box') && !s.type) s.type = openType(s.init);
    if (!('view' in of)) {
      if (t.isArrayExpression(of.returns) && !of.returnType) of.returns = t.tsAsExpression(of.returns, t.tsTypeReference(t.identifier('const')));
      continue;
    }
    startsMissing(of);
    refs(of);
    picked(of, unit);
    styles(of, unit);
  }
}

/** What a value that starts empty may come to hold. */
function openType(init: t.Expression | null): t.TSType | null {
  const value = init && unwrap(init);
  if (!value || t.isNullLiteral(value) || t.isIdentifier(value, { name: 'undefined' })) return t.tsAnyKeyword();
  if (t.isArrayExpression(value) && !value.elements.length) return t.tsArrayType(t.tsAnyKeyword());
  if (t.isObjectExpression(value) && !value.properties.length) return t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsAnyKeyword()]));
  return null;
}

/** `setName = (next) => …` beside `name` takes what `name` is; any other parameter without a type can be anything. */
function parameters(of: FormComponent | FormHook): void {
  const typed = (target: t.Identifier | t.ObjectPattern | t.ArrayPattern | t.RestElement, type: t.TSType): void => {
    if (!target.typeAnnotation) target.typeAnnotation = t.tsTypeAnnotation(type);
  };
  const fill = (fn: t.Function, first?: t.TSType | null): void => {
    fn.params.forEach((p, i) => {
      if (t.isRestElement(p)) typed(p, t.tsArrayType(t.tsAnyKeyword()));
      else if (t.isIdentifier(p) || t.isObjectPattern(p) || t.isArrayPattern(p)) typed(p, (i === 0 && first) || t.tsAnyKeyword());
    });
  };
  for (const s of of.steps) {
    if (s.kind !== 'function') continue;
    const name = /^set([A-Z].*)$/.exec(s.name)?.[1];
    fill(s.node, name ? typeOf(of, name.charAt(0).toLowerCase() + name.slice(1)) : null);
  }
  walk(of, {
    enter(n) {
      if (t.isVariableDeclarator(n) && t.isIdentifier(n.id) && !n.id.typeAnnotation && n.init && t.isFunction(unwrap(n.init))) fill(unwrap(n.init) as t.ArrowFunctionExpression);
      if (t.isFunctionDeclaration(n)) fill(n);
    },
  });
}

function typeOf(of: FormComponent | FormHook, name: string): t.TSType | null {
  const step = of.steps.find((s) => (s.kind === 'cell' || s.kind === 'derived') && s.name === name);
  if (!step || !('type' in step)) return null;
  return step.type ? copy(step.type) : t.tsTypeQuery(t.identifier(name));
}

/** What a function of the component is called with beyond its parameters. JavaScript drops it, and TypeScript does not allow it. */
function surplus(of: FormComponent | FormHook): void {
  const functions = new Map(of.steps.filter((s): s is FunctionStep => s.kind === 'function').map((s) => [s.name, s.node]));
  walk(of, {
    enter(n) {
      if (!t.isCallExpression(n) || !t.isIdentifier(n.callee)) return;
      const fn = functions.get(n.callee.name);
      if (!fn || fn.params.some((p) => t.isRestElement(p)) || (t.isFunctionExpression(fn) && allNames(fn.body).has('arguments'))) return;
      const more = n.arguments.slice(fn.params.length);
      if (more.length && more.every((a) => t.isExpression(a) && isPure(a, () => false)) && !n.arguments.some((a) => t.isSpreadElement(a))) n.arguments.length = fn.params.length;
    },
  });
}

/** A state that starts as a prop nobody has to give is undefined until somebody does. */
function startsMissing(c: FormComponent): void {
  for (const s of c.steps) {
    if (s.kind !== 'cell' || !s.type || !t.isIdentifier(s.init)) continue;
    const { name } = s.init;
    const prop = c.props.find((p) => propLocal(p.name) === name);
    if (prop?.optional && !prop.fallback) s.type = or(s.type, t.tsUndefinedKeyword());
  }
}

function or(type: t.TSType, more: t.TSNullKeyword | t.TSUndefinedKeyword): t.TSType {
  if (t.isTSAnyKeyword(type) || type.type === more.type) return type;
  const all = t.isTSUnionType(type) ? type.types : [type];
  return all.some((x) => x.type === more.type) ? type : t.tsUnionType([...all, more]);
}

/** Whether a type is one an element of the page has, but none that says which. */
function isWide(type: t.TSType | null): boolean {
  if (t.isTSUnionType(type)) return type.types.every((x) => t.isTSNullKeyword(x) || t.isTSUndefinedKeyword(x) || isWide(x));
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && /^(HTMLElement|Element|SVGElement|Node)$/.test(type.typeName.name);
}

/** React wants a ref to be of the very element it is on, and a state set by one to take the null it ends with. */
function refs(c: FormComponent): void {
  const on = new Map<string, Set<string>>();
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'element') return;
      if (t.isIdentifier(n.ref)) on.set(n.ref.name, (on.get(n.ref.name) ?? new Set()).add(n.tag));
      else if (t.isArrowFunctionExpression(n.ref) || t.isFunctionExpression(n.ref)) refFunction(n.ref, n, c);
    },
  });
  for (const s of c.steps) {
    if ((s.kind === 'element' || s.kind === 'box') && on.has(s.name) && isWide(s.type)) {
      const [tag = '', ...others] = on.get(s.name)!;
      if (!others.length) s.type = s.kind === 'box' ? or(elementType(tag), t.tsNullKeyword()) : elementType(tag);
    }
    const written = s.kind === 'function' && on.has(s.name) ? cellOfSetter(s, c) : null;
    if (written?.type) written.type = or(written.type, t.tsNullKeyword());
  }
}

/** The state behind `changeEl`, given to an element as its ref. */
function cellOfSetter(s: FunctionStep, c: FormComponent): Holder | null {
  const [param] = s.node.params;
  const type = t.isIdentifier(param) && t.isTSTypeAnnotation(param.typeAnnotation) ? param.typeAnnotation.typeAnnotation : null;
  const of = t.isTSTypeQuery(type) && t.isIdentifier(type.exprName) ? type.exprName.name : null;
  return (c.steps.find((x) => x.kind === 'cell' && x.name === of) as Holder | undefined) ?? null;
}

/** One that gives back how to undo itself is only called when there is an element. */
function refFunction(fn: t.ArrowFunctionExpression | t.FunctionExpression, n: Element, c: FormComponent): void {
  const [param] = fn.params;
  if (!t.isIdentifier(param) || !t.isBlockStatement(fn.body)) return;
  const last = fn.body.body.at(-1);
  if (!t.isReturnStatement(last) || !last.argument) return;
  param.typeAnnotation ??= t.tsTypeAnnotation(elementType(n.tag));
  const nullable = new Set(c.steps.filter((s) => s.kind === 'box' && (!s.init || t.isNullLiteral(s.init))).map((s) => (s as Holder).name));
  walkCode(last.argument, {
    enter(x) {
      if (!t.isMemberExpression(x) || !t.isMemberExpression(x.object) || !t.isIdentifier(x.object.object)) return;
      if (nullable.has(x.object.object.name) && t.isIdentifier(x.object.property, { name: 'current' })) x.object = t.tsNonNullExpression(x.object);
    },
  });
}

/** A name that is used as a tag holds a tag or a component, which `string` does not say. */
function picked(c: FormComponent, unit: FormUnit): void {
  const names = new Set<string>();
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'component' || !n.picks) return;
      if (t.isIdentifier(n.picks)) names.add(n.picks.name);
      // what it is called with depends on what is picked
      for (const { handler } of n.events) if (t.isFunction(handler)) for (const p of handler.params) if (t.isIdentifier(p)) p.typeAnnotation ??= t.tsTypeAnnotation(t.tsAnyKeyword());
    },
  });
  if (!names.size) return;
  const type = (): t.TSType => reactType('ElementType', unit);
  for (const s of c.steps) {
    if (s.kind === 'cell' && names.has(s.name)) s.type = type();
    if (s.kind === 'derived' && names.has(s.name)) [s.value, s.type] = [t.tsAsExpression(s.value, type()), null];
  }
  for (const p of c.props) {
    if (!names.has(propLocal(p.name)) || !p.type) continue;
    p.type = type();
    member(c.propsType ?? null, p.name, unit)?.set(type());
  }
}

/** React's type for a style knows no custom property, and takes undefined but not null for one that is not there. */
function styles(c: FormComponent, unit: FormUnit): void {
  const known = (e: t.Expression): t.Expression => {
    if (t.isConditionalExpression(e)) [e.consequent, e.alternate] = [known(e.consequent), known(e.alternate)];
    // `styles(…)`, which puts several together
    if (t.isCallExpression(e)) e.arguments = e.arguments.map((a) => (t.isExpression(a) ? known(a) : a));
    if (!t.isObjectExpression(e)) return e;
    for (const p of e.properties) if (t.isObjectProperty(p) && t.isExpression(p.value)) p.value = withoutNull(p.value);
    const custom = e.properties.some((p) => t.isObjectProperty(p) && t.isStringLiteral(p.key) && p.key.value.startsWith('--'));
    return custom ? t.tsAsExpression(e, reactType('CSSProperties', unit)) : e;
  };
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'element' && n.kind !== 'component') return;
      for (const a of n.kind === 'element' ? n.attrs : n.props) if (a.name === 'style' && a.value !== true) a.value = known(a.value);
    },
  });
}

/** Where the type of the props says what one of them is. */
function member(type: t.TSType | null, name: string, unit: FormUnit): { set(type: t.TSType): void } | null {
  if (!type) return null;
  const found = (members: readonly t.Node[]): { set(type: t.TSType): void } | null => {
    const m = members.find((x): x is t.TSPropertySignature => t.isTSPropertySignature(x) && namesOf(x.key)[0] === name);
    return m ? { set: (to) => void (m.typeAnnotation = t.tsTypeAnnotation(to)) } : null;
  };
  if (t.isTSTypeLiteral(type)) return found(type.members);
  if (t.isTSIntersectionType(type)) return type.types.map((x) => member(x, name, unit)).find((x) => x !== null) ?? null;
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return null;
  for (const s of unit.types) {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(d) && d.id.name === type.typeName.name) return found(d.body.body);
    if (t.isTSTypeAliasDeclaration(d) && d.id.name === type.typeName.name) return member(d.typeAnnotation, name, unit);
  }
  return null;
}

function walk(of: FormComponent | FormHook, v: Parameters<typeof walkComponent>[1]): void {
  if ('view' in of) walkComponent(of, v);
  else walkHook(of, v);
}
