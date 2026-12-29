import * as t from '@babel/types';
import { copy, freeNames } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormProp } from '../../form/types.js';
import type { Files } from './files.js';
import { camelize, componentProp, eventProp } from './names.js';
import type { OpenTypes } from './open-props.js';
import { Report } from './report.js';
import { parts, Shapes, type Shape } from '../../form/live/shapes.js';
import { called, funcOf, isFunc, isUndefined, keyOf, membersOf } from '../../form/live/tree.js';
import { literalsOf, membersOfType, typeArgument, type Typed } from '../../form/live/types.js';

/** One declared prop of a Vue component. */
export interface VueProp {
  /** the name in the Vue file (`class`) */
  written: string;
  /** the name in the form (`className`) */
  name: string;
  type: t.TSType | null;
  shape: Shape;
  optional: boolean;
  fallback: t.Expression | null;
  /** Vue turns a missing one into false, and an empty text into true */
  boolean: boolean;
  at: t.Node;
}

interface Context {
  file: string;
  files: Files;
  shapes: Shapes;
  report: Report;
  /** takes the types of packages among the props and events, whose members are not known here (open-props.ts) */
  open?: OpenTypes;
}

/** The props `defineProps` declares, in any of its forms, or the `props` option. */
export function declaredProps(call: t.CallExpression, c: Context): Map<string, VueProp> {
  const type = typeArgument(call);
  if (type) return fromType(type, c);
  const arg = call.arguments[0];
  return arg && t.isExpression(arg) ? fromRuntime(arg, c) : new Map();
}

function fromType(type: t.TSType, c: Context): Map<string, VueProp> {
  const typed: Typed = { type, file: c.file };
  const found = membersOfType(typed, c.files, 0, true);
  for (const open of found.open) {
    if (c.open && open.from !== null) {
      c.open.props.push({ what: open.what, node: open.node.loc ? open.node : type });
      continue;
    }
    c.report.lose('vue-props-open', `The props include ${open.what}, which is not in the files here, so which props the component has cannot be told.`, open.node.loc ? open.node : type);
  }
  const out = new Map<string, VueProp>();
  for (const m of found.members.values()) {
    const shape = m.type ? c.shapes.ofType(m.type) : ({ is: 'unknown' } as Shape);
    const boolean = parts(shape).some((p) => p.is === 'boolean');
    const hidden = parts(shape).find((p) => p.is === 'unknown' && p.from);
    if (!boolean && hidden && m.optional && 'from' in hidden) {
      c.report.trust('vue-prop-type', `The type of the prop ${m.name} comes from ${hidden.from}; it is taken not to be a boolean, which Vue would turn from missing to false.`, m.node);
    }
    out.set(m.name, prop(m.name, m.type?.type ?? null, shape, m.optional, boolean, m.node));
  }
  return out;
}

function prop(written: string, type: t.TSType | null, shape: Shape, optional: boolean, boolean: boolean, at: t.Node): VueProp {
  // Vue gives a boolean prop that is missing the value false
  return { written, name: componentProp(written), type, shape, optional, fallback: boolean && optional ? t.booleanLiteral(false) : null, boolean, at };
}

/**
 * What a constant holds, followed through imports: component libraries keep the props of a component in a file of their
 * own (`defineProps(buttonProps)`). Null when the name stands for anything else.
 */
function heldBy(node: t.Expression, c: Context, depth = 0): { value: t.Expression; c: Context } | null {
  if (!t.isIdentifier(node) || depth > 5) return null;
  const found = c.files.find(c.file, node.name);
  const declared = found?.in === 'files' && 'declared' in found ? found.declared : null;
  if (!declared || !t.isVariableDeclarator(declared.node) || !declared.node.init) return null;
  const isConst = c.files.statements(declared.file).some((x) => {
    const d = t.isExportNamedDeclaration(x) ? x.declaration : x;
    return t.isVariableDeclaration(d, { kind: 'const' }) && d.declarations.includes(declared.node as t.VariableDeclarator);
  });
  if (!isConst) return null;
  // what is said about that file belongs to its own reading; what cannot be read there is said here once
  const there: Context = { file: declared.file, files: c.files, shapes: new Shapes(c.files, declared.file), report: new Report(declared.file) };
  const value = unwrap(declared.node.init);
  return heldBy(value, there, depth + 1) ?? { value, c: there };
}

/** Reads props or events where a constant keeps them, and says here what could not be read there. */
function readHeld<T>(node: t.Expression, c: Context, read: (value: t.Expression, c: Context) => T): { of: T; c: Context } | null {
  const held = heldBy(node, c);
  if (!held) return null;
  c.report.took(node);
  const of = read(held.value, held.c);
  for (const u of held.c.report.unread) c.report.loseAll(u.code, `${u.message} (${held.c.file.split('/').at(-1)}, line ${u.at.line})`, node);
  return { of, c: held.c };
}

/** A type of another file, for a component that does not import its names: the one a name stands for, or none. */
function typeFrom(type: t.TSType | null, c: Context, depth = 0): t.TSType | null {
  if (!type) return null;
  let known = true;
  t.traverseFast(type, (n) => {
    if (t.isTSTypeReference(n) && t.isIdentifier(n.typeName) && c.files.find(c.file, n.typeName.name)) known = false;
  });
  if (known) return type;
  const found = t.isTSTypeReference(type) && t.isIdentifier(type.typeName) ? c.files.find(c.file, type.typeName.name) : null;
  const alias = found?.in === 'files' && 'declared' in found && t.isTSTypeAliasDeclaration(found.declared.node) && !found.declared.node.typeParameters ? found.declared : null;
  return alias && depth < 5 ? typeFrom((alias.node as t.TSTypeAliasDeclaration).typeAnnotation, { ...c, file: alias.file }, depth + 1) : null;
}

/** `['a', 'b']` or `{ a: String, b: { type: Number, default: 1 } }` */
export function fromRuntime(arg: t.Expression, c: Context): Map<string, VueProp> {
  const node = unwrap(arg);
  const out = new Map<string, VueProp>();
  const held = readHeld(node, c, fromRuntime);
  if (held) {
    for (const [name, p] of held.of) {
      const names = p.fallback ? [...freeNames(p.fallback)].filter((n) => c.files !== held.c.files || held.c.files.find(held.c.file, n)) : [];
      if (names.length) c.report.loseAll('vue-prop-default', `The default of the prop ${name} uses ${names[0]}, which is in ${held.c.file.split('/').at(-1)} and not here.`, arg);
      out.set(name, { ...p, type: typeFrom(p.type, held.c), fallback: names.length ? null : p.fallback, at: arg });
    }
    return out;
  }
  const unknown: Shape = { is: 'unknown' };
  if (t.isArrayExpression(node)) {
    c.report.took(node);
    for (const e of node.elements) {
      if (!t.isStringLiteral(e)) {
        if (e) c.report.loseAll('vue-props-open', 'A prop here has a name that is not written out.', e);
        continue;
      }
      c.report.took(e);
      const name = camelize(e.value);
      out.set(name, prop(name, null, unknown, true, false, e));
    }
    return out;
  }
  if (!t.isObjectExpression(node)) {
    c.report.loseAll('vue-props-open', 'The props are not written out here, so which ones the component has cannot be told.', arg);
    return out;
  }
  c.report.took(node);
  for (const p of node.properties) {
    if (t.isSpreadElement(p) && (t.isObjectExpression(unwrap(p.argument)) || heldBy(unwrap(p.argument), c))) {
      c.report.took(p);
      for (const [name, x] of fromRuntime(p.argument, c)) out.set(name, x);
      continue;
    }
    const key = t.isSpreadElement(p) ? null : keyOf(p);
    if (key === null || !t.isObjectProperty(p)) {
      c.report.loseAll('vue-props-open', 'Some props are not written out here, so which ones the component has cannot be told.', p);
      continue;
    }
    c.report.took(p, p.key);
    const name = camelize(key);
    const value = unwrap(p.value as t.Expression);
    const options = t.isObjectExpression(value) ? membersOf(value) : null;
    if (t.isObjectExpression(value) && !options) {
      c.report.loseAll('vue-props-open', `The options of the prop ${name} are not written out.`, value);
      continue;
    }
    if (options) c.report.took(value);
    const given = (option: string): t.Expression | null => {
      const m = options?.get(option);
      if (!m) return null;
      c.report.took(m, m.key);
      return t.isObjectProperty(m) ? (m.value as t.Expression) : funcOf(m);
    };
    const kinds = options ? given('type') : (p.value as t.Expression);
    const type = kinds ? runtimeType(kinds) : null;
    const listed = kinds && unwrap(kinds);
    const made = t.isArrayExpression(listed) ? listed.elements.find((e) => e && !(t.isExpression(e) && t.isIdentifier(unwrap(e)))) : null;
    if (made) c.report.loseAll('vue-prop-option', `One of the types of the prop ${name} is worked out here, so what it is cannot be told.`, made);
    if (kinds) c.report.leftOut(kinds);
    const required = given('required');
    if (required) c.report.leftOut(required);
    // a check of what the caller gives: it warns while developing and changes nothing
    const check = given('validator');
    if (check) c.report.leftOut(check);
    const written = given('default');
    const boolean = Boolean(type?.names.includes('Boolean'));
    const shape = type?.type ? c.shapes.ofType({ type: type.type, file: c.file }) : unknown;
    const read = prop(name, type?.type ?? null, shape, !t.isBooleanLiteral(required, { value: true }), boolean, p);
    if (written) read.fallback = defaultOf(written, type?.names.join() === 'Function', c);
    for (const m of options?.values() ?? []) if (!['type', 'required', 'validator', 'default'].includes(keyOf(m) ?? '')) c.report.loseAll('vue-prop-option', `A prop has no option called ${keyOf(m)}.`, m);
    out.set(name, read);
  }
  return out;
}

const RUNTIME: Record<string, () => t.TSType> = {
  String: () => t.tsStringKeyword(),
  Number: () => t.tsNumberKeyword(),
  Boolean: () => t.tsBooleanKeyword(),
  Array: () => t.tsArrayType(t.tsUnknownKeyword()),
  Object: () => t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()])),
  Function: () => t.tsTypeReference(t.identifier('Function')),
};

/** `String`, `[String, Number]`, `Object as PropType<User>`: the names Vue checks, and the type they stand for. */
function runtimeType(node: t.Expression): { names: string[]; type: t.TSType | null } {
  const written = t.isTSAsExpression(node) || t.isTSTypeAssertion(node) ? node.typeAnnotation : null;
  const inner = unwrap(node);
  const names = (t.isArrayExpression(inner) ? inner.elements : [inner]).flatMap((e) => (t.isExpression(e) && t.isIdentifier(unwrap(e)) ? [(unwrap(e) as t.Identifier).name] : []));
  if (written && t.isTSTypeReference(written)) {
    const args = (written.typeParameters ?? (written as { typeArguments?: t.TSTypeParameterInstantiation | null }).typeArguments)?.params;
    if (t.isIdentifier(written.typeName, { name: 'PropType' }) && args?.[0]) return { names, type: args[0] };
  }
  // `Array as () => string[]`, from before there was PropType
  if (t.isTSFunctionType(written) && !written.parameters.length && t.isTSTypeAnnotation(written.typeAnnotation)) return { names, type: written.typeAnnotation.typeAnnotation };
  const types = names.map((n) => RUNTIME[n]?.() ?? t.tsTypeReference(t.identifier(n)));
  return { names, type: types.length === 0 ? null : types.length === 1 ? types[0]! : t.tsUnionType(types) };
}

/** A default as a value. A function is called for it, except for a prop that is a function itself. */
export function defaultOf(written: t.Expression, isFunction: boolean, c: Context): t.Expression | null {
  const node = unwrap(written);
  if (isUndefined(node)) {
    c.report.leftOut(written);
    return null;
  }
  if (isFunction || !isFunc(node)) return copy(written);
  if (node.params.length) {
    c.report.loseAll('vue-prop-default', 'This default is worked out from the other props, which the form has no place for; give it in the code that reads the prop.', written);
    return null;
  }
  c.report.took(node, t.isBlockStatement(node.body) ? node.body : null, t.isBlockStatement(node.body) ? node.body.body[0] : null);
  return copy(called(node));
}

/** The defaults of `withDefaults(defineProps<Props>(), { … })`, put on the props. */
export function withDefaults(props: Map<string, VueProp>, given: t.Expression, c: Context): void {
  const node = unwrap(given);
  const members = t.isObjectExpression(node) ? membersOf(node) : null;
  if (!members) {
    c.report.loseAll('vue-prop-default', 'The defaults are not written out here.', given);
    return;
  }
  c.report.took(node);
  for (const [key, m] of members) {
    // a default can only be written for a prop, so a name that is not in the files is one of the package's type
    if (!props.has(key) && c.open?.props.length) props.set(key, openProp(key, c.open, c.file, m));
    const p = props.get(key);
    const value = t.isObjectProperty(m) ? (m.value as t.Expression) : funcOf(m);
    c.report.took(m, m.key);
    if (!p || !value) {
      c.report.loseAll('vue-prop-default', `There is a default here for ${key}, which is not among the props.`, m);
      continue;
    }
    p.optional = true;
    p.fallback = defaultOf(value, parts(p.shape).every((s) => s.is === 'function' || s.is === 'nothing') && parts(p.shape).some((s) => s.is === 'function'), c);
  }
}

/** A prop only a type of a package declares, read by name in the component: `props.side` of `DialogContentProps`. */
export function openProp(name: string, open: OpenTypes, file: string, at: t.Node): VueProp {
  open.read.add(name);
  const [only, more] = open.props;
  const whole = only && !more && t.isTSTypeReference(only.node) && only.node.loc && !file.endsWith('.js') ? only.node : null;
  const type = whole ? t.tsIndexedAccessType(copy(whole), t.tsLiteralType(t.stringLiteral(name))) : null;
  return { written: name, name: componentProp(name), type, shape: { is: 'unknown' }, optional: true, fallback: null, boolean: false, at };
}

export function formProp(p: VueProp, report: Report): FormProp {
  return { name: p.name, type: p.type, optional: p.optional, fallback: p.fallback, markup: false, at: report.at(p.at) };
}

/** The events a component says it sends, by name, as the function props they are for a caller. */
export function declaredEvents(call: t.CallExpression, c: Context): Map<string, FormProp> {
  const type = typeArgument(call);
  const out = new Map<string, FormProp>();
  const add = (event: string, params: t.TSFunctionType['parameters'] | null, at: t.Node): void => {
    const name = eventProp(event);
    const fn = params ? t.tsFunctionType(null, params, t.tsTypeAnnotation(t.tsVoidKeyword())) : null;
    if (!out.has(event)) out.set(event, { name, type: fn, optional: true, fallback: null, markup: false, listener: true, at: c.report.at(at) });
  };
  if (type) {
    const found = membersOfType({ type, file: c.file }, c.files);
    for (const open of found.open) if (c.open && open.from !== null) c.open.events.push({ what: open.what, node: open.node.loc ? open.node : type });
    else c.report.lose('vue-emits-open', `The events include ${open.what}, which is not in the files here, so which events the component sends cannot be told.`, open.node.loc ? open.node : type);
    for (const m of found.members.values()) {
      const given = m.type?.type;
      const params = t.isTSTupleType(given)
        ? given.elementTypes.map(paramOfTuple)
        : t.isTSFunctionType(given)
          ? given.parameters
          : null;
      add(m.name, params, m.node);
    }
    for (const call of found.calls) {
      const [first, ...rest] = call.params;
      const over = t.isIdentifier(first) && t.isTSTypeAnnotation(first.typeAnnotation) ? literalsOf({ type: first.typeAnnotation.typeAnnotation, file: call.file }, c.files) : null;
      if (!over) c.report.lose('vue-emits-open', 'The name of an event is not written out here.', call.node);
      else over.forEach((event) => add(event, rest, call.node));
    }
    return out;
  }
  const arg = call.arguments[0];
  if (!arg || !t.isExpression(arg)) return out;
  const events = (written: t.Expression, there: Context): Map<string, null> => {
    const names = new Map<string, null>();
    eventNames(written, there, (event) => names.set(event, null));
    return names;
  };
  const held = readHeld(unwrap(arg), c, events);
  if (held) for (const event of held.of.keys()) add(event, null, arg);
  else eventNames(arg, c, (event, at) => add(event, null, at));
  return out;
}

/** `['pick']` or `{ pick: (id) => true }` */
function eventNames(arg: t.Expression, c: Context, add: (event: string, at: t.Node) => void): void {
  const node = unwrap(arg);
  if (t.isArrayExpression(node)) {
    c.report.took(node);
    for (const e of node.elements) {
      if (t.isStringLiteral(e)) {
        c.report.took(e);
        add(e.value, e);
      } else if (e) c.report.loseAll('vue-emits-open', 'The name of an event is not written out here.', e);
    }
  } else if (t.isObjectExpression(node)) {
    c.report.took(node);
    for (const p of node.properties) {
      const key = t.isSpreadElement(p) ? null : keyOf(p);
      if (key === null) c.report.loseAll('vue-emits-open', 'The name of an event is not written out here.', p);
      else {
        // the function beside it checks what is sent while developing, and changes nothing
        c.report.leftOut(p);
        add(key, p);
      }
    }
  } else c.report.loseAll('vue-emits-open', 'The events are not written out here, so which ones the component sends cannot be told.', arg);
}

/** `[value: string, ...rest: number[]]`: one member of what an event gives, as the parameter of a function. */
function paramOfTuple(member: t.TSTupleType['elementTypes'][number], index: number): t.Identifier | t.RestElement {
  const e: t.Node = t.isTSRestType(member) ? member.typeAnnotation : member;
  const named = t.isTSNamedTupleMember(e) ? e : null;
  const type = named ? named.elementType : t.isTSOptionalType(e) ? e.typeAnnotation : (e as t.TSType);
  const param = t.identifier(named ? named.label.name : `value${index ? index + 1 : ''}`);
  if (!t.isTSRestType(member)) {
    param.typeAnnotation = t.tsTypeAnnotation(type);
    if (named?.optional || t.isTSOptionalType(e)) param.optional = true;
    return param;
  }
  const rest = t.restElement(param);
  rest.typeAnnotation = t.tsTypeAnnotation(type);
  return rest;
}

/** What `defineOptions` and a plain default export may say beside `<script setup>`. */
export function statedOptions(node: t.ObjectExpression, c: Context): { name: string | null; inheritAttrs: boolean } {
  const out = { name: null as string | null, inheritAttrs: true };
  c.report.took(node);
  for (const p of node.properties) {
    const key = t.isSpreadElement(p) ? null : keyOf(p);
    const value = t.isObjectProperty(p) ? unwrap(p.value as t.Expression) : null;
    if (key === 'name' && t.isStringLiteral(value)) out.name = value.value;
    else if (key === 'inheritAttrs' && t.isBooleanLiteral(value)) out.inheritAttrs = value.value;
    else {
      c.report.loseAll('vue-option', key === null ? 'An option here is not written out.' : `The option ${key} has no reading beside <script setup>.`, p);
      continue;
    }
    c.report.took(p, 'key' in p ? p.key : null, value);
  }
  return out;
}
