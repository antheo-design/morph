import * as t from '@babel/types';
import { withFormTypes, type TypeWords } from '../../form/live/form-types.js';
import { attributesOf, type ReactType } from '../../form/live/react-types.js';
import { id, keyOf, propertyName } from '../../form/live/tree.js';
import type { ProjectFiles } from '../../form/live/files.js';
import { membersOfType, typeArgumentsOf, type Typed } from '../../form/live/types.js';
import { copy } from '../../form/rename.js';
import type { FormUnit } from '../../form/types.js';
import { publicName } from './names.js';
import type { Project } from './project.js';

/** `HTMLButtonAttributes` lists what `ButtonHTMLAttributes<HTMLButtonElement>` does in React. */
function reactTypeOf(name: string): ReactType | null {
  if (name === 'Component' || name === 'ComponentType' || name === 'SvelteComponent') return { name: 'ElementType', of: null };
  if (name === 'SVGAttributes') return { name, of: 'SVGElement' };
  const what = /^HTML(\w*)Attributes$/.exec(name)?.[1];
  return what === undefined ? null : attributesOf(what);
}

/** `Snippet` is markup, and `Snippet<[Row]>` a function that gives markup for a row. */
function valueType(name: string, type: t.TSTypeReference): t.TSType | null {
  if (name !== 'Snippet') return null;
  const given = snippetTypes(type);
  const markup = t.tsTypeReference(id('Snippet'));
  if (!given.length) return typeArgumentsOf(type).length ? markup : null;
  const params = given.map(({ name: param, type: of }, i) => {
    const p = id(param ?? (given.length > 1 ? `value${i + 1}` : 'value'));
    p.typeAnnotation = t.tsTypeAnnotation(copy(of));
    return p;
  });
  return t.tsFunctionType(null, params, t.tsTypeAnnotation(markup));
}

const WORDS: TypeWords = {
  react: (name) => (name === 'Snippet' ? { name: 'ReactNode', of: null } : reactTypeOf(name)),
  value: valueType,
  isOwn: (from) => from === 'svelte' || from === 'svelte/elements',
};

/** The values a snippet takes, by its type: `Snippet<[row: Row, index: number]>`. */
function snippetTypes(type: t.TSType): { name: string | null; type: t.TSType }[] {
  const [list] = typeArgumentsOf(type);
  if (!t.isTSTupleType(list)) return [];
  return list.elementTypes.map((e) => (t.isTSNamedTupleMember(e) ? { name: e.label.name, type: e.elementType } : { name: null, type: e }));
}

export function snippetArguments(type: t.TSType | null): (string | undefined)[] {
  const one = t.isTSUnionType(type) ? type.types.find((x) => typeArgumentsOf(x).length) : type;
  return one ? snippetTypes(one).map((x) => x.name ?? undefined) : [];
}

/**
 * Puts the types of a file into the form's words. The props of a component have React's names in the form, so the members of a
 * type its props are written with get those too.
 */
export function withSvelteTypes(unit: FormUnit, project: Project): void {
  const { files } = project;
  for (const s of unit.types) {
    const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(inner) && describesProps(inner, unit)) inner.body.body = inner.body.body.map(withPublicName);
    else if (t.isTSTypeAliasDeclaration(inner) && describesProps(inner, unit)) inner.typeAnnotation = withPublicNames(inner.typeAnnotation);
  }
  for (const c of unit.components) if (c.propsType) c.propsType = withPublicNames(c.propsType);
  withFormTypes(unit, files, WORDS);
}

/** Whether a type says what a component takes: it is written on its props, or it extends the attributes of an element. */
function describesProps(node: t.TSInterfaceDeclaration | t.TSTypeAliasDeclaration, unit: FormUnit): boolean {
  if (unit.components.some((c) => t.isTSTypeReference(c.propsType) && t.isIdentifier(c.propsType.typeName, { name: node.id.name }))) return true;
  const lists = new Set(unit.imports.filter((i) => i.from === 'svelte/elements').map((i) => i.local));
  let found = false;
  t.traverseFast(node, (n) => {
    const name = t.isTSTypeReference(n) ? n.typeName : t.isTSExpressionWithTypeArguments(n) ? n.expression : null;
    if (t.isIdentifier(name) && lists.has(name.name)) found = true;
  });
  return found;
}

function withPublicNames(type: t.TSType): t.TSType {
  if (t.isTSTypeLiteral(type)) return { ...type, members: type.members.map(withPublicName) };
  if (t.isTSIntersectionType(type) || t.isTSUnionType(type)) return { ...type, types: type.types.map(withPublicNames) };
  if (t.isTSParenthesizedType(type)) return { ...type, typeAnnotation: withPublicNames(type.typeAnnotation) };
  return type;
}

function withPublicName(member: t.TSTypeElement): t.TSTypeElement {
  const key = t.isTSPropertySignature(member) || t.isTSMethodSignature(member) ? keyOf(member) : null;
  if (key === null || (!t.isTSPropertySignature(member) && !t.isTSMethodSignature(member))) return member;
  const name = publicName(key);
  return name === key ? member : { ...member, key: propertyName(name), computed: false };
}

/** Whether a type of props takes in all attributes of an element. */
export function listsAttributes(typed: Typed, files: ProjectFiles): boolean {
  return membersOfType(typed, files).open.some((x) => x.from === 'svelte/elements');
}

/** The type of the props without members the form has another place for: the element a parent reaches through `ref`. */
export function withoutMember(type: t.TSType, name: string): t.TSType {
  if (t.isTSTypeLiteral(type)) return { ...type, members: type.members.filter((m) => !(t.isTSPropertySignature(m) && keyOf(m) === name)) };
  if (t.isTSIntersectionType(type)) return { ...type, types: type.types.map((x) => withoutMember(x, name)) };
  if (t.isTSParenthesizedType(type)) return { ...type, typeAnnotation: withoutMember(type.typeAnnotation, name) };
  return type;
}
