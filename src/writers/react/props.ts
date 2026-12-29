import * as t from '@babel/types';
import { propLocal } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import type { FormComponent, FormProp } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import { id, toReact } from './code.js';
import { attributesType, isAttribute } from './live/attributes.js';
import { heldElement } from './ref-types.js';
import type { Writing } from './writing.js';

/** The names of the component that its code reads. */
export function namesReadIn(c: FormComponent): Set<string> {
  const read = new Set<string>();
  walkComponent(c, {
    name: (n, place) => void (place.role !== 'declare' && read.add(n.name)),
    node: (n) => void (n.kind === 'slot' && read.add(n.name)),
  });
  return read;
}

/** Whether the component takes its ref among the props, as React 19 has it: its written type says so. */
export function refIsProp(c: FormComponent, w: Writing): boolean {
  return c.propsType ? (membersOf(c.propsType, w)?.has('ref') ?? false) : false;
}

/**
 * The component's parameter. The props its code reads are taken apart by name, with their defaults; one it never reads is
 * left to the type, which says that callers can give it. A component that only hands its props on gets them whole.
 */
export function propsParameter(c: FormComponent, w: Writing, takes: { ref: boolean; type: t.TSType | null }): t.Identifier | t.ObjectPattern | null {
  const { type } = takes;
  const ref: FormProp = { name: 'ref', type: null, optional: true, fallback: null, markup: false, at: c.at };
  const props = [...c.props.filter((p) => p.name !== 'ref'), ...(takes.ref ? [ref] : [])];
  if (props.length === 0 && !c.rest && !type) return null;
  const read = namesReadIn(c);
  const known = c.propsType ? membersOf(c.propsType, w) : null;
  const needed = (p: FormProp): boolean => p === ref || read.has(propLocal(p.name)) || p.fallback !== null || c.rest !== null || !known?.has(p.name);
  // the type gives back what is left out at the end, in its order; one in the middle has to stay in its place
  const last = props.findLastIndex(needed);
  const kept = w.file.unit.source === 'react' ? props.slice(0, last + 1) : props.filter(needed);
  let parameter: t.Identifier | t.ObjectPattern;
  if (kept.length) {
    const taken: (t.ObjectProperty | t.RestElement)[] = kept.map((p) => {
      const local = id(w.local(propLocal(p.name)));
      const key = t.isValidIdentifier(p.name, false) ? id(p.name) : t.stringLiteral(p.name);
      return t.objectProperty(key, p.fallback ? t.assignmentPattern(local, toReact(p.fallback, w)) : local, false, t.isIdentifier(key) && key.name === local.name);
    });
    if (c.rest) taken.push(t.restElement(id(w.local(c.rest))));
    parameter = t.objectPattern(taken);
  } else parameter = id(c.rest ? w.local(c.rest) : w.fresh('_props'));
  if (type) parameter.typeAnnotation = t.tsTypeAnnotation(type);
  return parameter;
}

/** The type written for the props; where the source has only one for each prop, those together. */
export function propsType(c: FormComponent, w: Writing): t.TSType | null {
  if (!w.file.typed) return null;
  if (w.file.unit.source === 'react') return c.propsType ? copy(c.propsType) : null;
  const written = c.propsType && membersOf(c.propsType, w);
  // events and slots are props in React, and the type of the source's props does not have them
  const own = c.props.filter((p) => p.name !== 'ref' && !isAttribute(p));
  const missing = own.filter((p) => (c.propsType ? (written ? !written.has(p.name) : p.markup || /^on[A-Z]/.test(p.name)) : true));
  const more = missing.length ? t.tsTypeLiteral(missing.map((p) => member(p, w))) : null;
  const joined = (a: t.TSType, b: t.TSTypeLiteral): t.TSType => (t.isTSTypeLiteral(a) ? t.tsTypeLiteral([...copy(a.members), ...b.members]) : t.tsIntersectionType([copy(a), b]));
  const extended = c.propsType ? (more ? joined(c.propsType, more) : copy(c.propsType)) : more;
  if (!c.rest || c.attributesOf === null) return extended;
  // the rest are the attributes of the element they go to, but for the names that are the component's own
  const attributes = attributesType(c.attributesOf, w.file.unit);
  if (!extended) return attributes;
  // Motion's type for an element is written without the `ref` in it, which joins the names left out here
  const [whole, without] = t.isTSTypeReference(attributes) && t.isIdentifier(attributes.typeName, { name: 'Omit' }) ? attributes.typeParameters!.params : [attributes];
  const names = [...own.map((p) => t.tsLiteralType(t.stringLiteral(p.name))), ...(without ? [without] : [])];
  const others = t.tsTypeReference(t.identifier('Omit'), t.tsTypeParameterInstantiation([whole!, names.length === 1 ? names[0]! : t.tsUnionType(names)]));
  return t.tsIntersectionType([...(t.isTSIntersectionType(extended) ? extended.types : [extended]), others]);
}

function member(p: FormProp, w: Writing): t.TSPropertySignature {
  const node = (): t.TSType => t.tsTypeReference(w.file.reactType('ReactNode'));
  const any = (): t.TSAnyKeyword => t.tsAnyKeyword();
  let type: t.TSType = p.type ? copy(p.type) : p.markup ? node() : any();
  if (!p.type && /^on[A-Z]/.test(p.name)) {
    const args = t.restElement(id('args'));
    args.typeAnnotation = t.tsTypeAnnotation(t.tsArrayType(any()));
    type = t.tsFunctionType(null, [args], t.tsTypeAnnotation(t.tsVoidKeyword()));
  }
  if (p.markup && p.args) {
    const params = p.args.map((a) => {
      const param = id(a);
      param.typeAnnotation = t.tsTypeAnnotation(any());
      return param;
    });
    type = t.tsFunctionType(null, params, t.tsTypeAnnotation(node()));
  }
  const signature = t.tsPropertySignature(t.isValidIdentifier(p.name, false) ? id(p.name) : t.stringLiteral(p.name), t.tsTypeAnnotation(type));
  signature.optional = p.optional;
  return signature;
}

/** The names a type of the file has for its members. Null when a part of it is written somewhere else. */
function membersOf(type: t.TSType, w: Writing, depth = 0): Set<string> | null {
  if (depth > 8) return null;
  if (t.isTSTypeLiteral(type)) return new Set(type.members.flatMap((m) => ((t.isTSPropertySignature(m) || t.isTSMethodSignature(m)) && t.isIdentifier(m.key) ? [m.key.name] : (t.isTSPropertySignature(m) || t.isTSMethodSignature(m)) && t.isStringLiteral(m.key) ? [m.key.value] : [])));
  if (t.isTSParenthesizedType(type)) return membersOf(type.typeAnnotation, w, depth);
  if (t.isTSIntersectionType(type)) {
    const names = new Set<string>();
    for (const part of type.types) for (const n of membersOf(part, w, depth + 1) ?? []) names.add(n);
    return names;
  }
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName)) return null;
  const own = w.file.type(type.typeName.name);
  return own && membersOf(own, w, depth + 1);
}

/** What a parent's ref to the component holds: as written, or from the element it reaches. Null when nothing says it. */
export function refHolds(c: FormComponent, w: Writing): t.TSType | null {
  if (c.refType) return copy(c.refType);
  // what a component hands out by name has no type of its own in the other frameworks
  if (c.forwards === 'expose' && w.file.unit.source !== 'react') return t.tsAnyKeyword();
  if (c.forwards === null || c.forwards === 'expose') return null;
  const own = c.steps.find((s) => (s.kind === 'element' || s.kind === 'box') && s.name === c.forwards);
  return (own && 'type' in own && own.type && copy(own.type)) || heldElement(c.forwards, w);
}
