import * as t from '@babel/types';
import { componentProp } from './attributes.js';
import { id } from './tree.js';

/**
 * The names of a component's props are React's in the form (`className`, `onClick`), so a type that lists the attributes of an
 * element is there the one React has for them.
 */

/** The element whose attributes `<X>HTMLAttributes` lists, where it is not `HTML<X>Element`. */
const ELEMENT: Record<string, string> = {
  '': 'HTMLElement',
  Blockquote: 'HTMLQuoteElement',
  Col: 'HTMLTableColElement',
  Colgroup: 'HTMLTableColElement',
  Del: 'HTMLModElement',
  Fieldset: 'HTMLFieldSetElement',
  Iframe: 'HTMLIFrameElement',
  Img: 'HTMLImageElement',
  Ins: 'HTMLModElement',
  Li: 'HTMLLIElement',
  Ol: 'HTMLOListElement',
  Optgroup: 'HTMLOptGroupElement',
  Td: 'HTMLTableCellElement',
  Textarea: 'HTMLTextAreaElement',
  Th: 'HTMLTableCellElement',
};

export interface ReactType {
  name: string;
  /** what it is a type of, for `ButtonHTMLAttributes<HTMLButtonElement>` */
  of: string | null;
}

/** React's list of the attributes of an element, by the name it has in the list: `Button`, `Textarea`, or nothing for any element. */
export function attributesOf(what: string): ReactType {
  return { name: `${what}HTMLAttributes`, of: Object.hasOwn(ELEMENT, what) ? ELEMENT[what]! : `HTML${what}Element` };
}

export function argumentsOf({ of }: ReactType): t.TSTypeParameterInstantiation | null {
  return of === null ? null : t.tsTypeParameterInstantiation([t.tsTypeReference(id(of))]);
}

/** The name of a member of such a list: `HTMLAttributes['class']` is `HTMLAttributes<HTMLElement>['className']`. */
export function memberName(index: t.TSType): t.TSType {
  return t.isTSLiteralType(index) && t.isStringLiteral(index.literal) ? t.tsLiteralType(t.stringLiteral(componentProp(index.literal.value))) : index;
}

/** `Component | string | number`: anything that can be shown, which React has one type for. `isDrawn`: whether a name is that of a type for a component or a node. */
export function isShown(union: t.TSUnionType, isDrawn: (name: string) => boolean): boolean {
  const has = (is: (x: t.TSType) => boolean): boolean => union.types.some(is);
  const plain = (x: t.TSType): boolean => t.isTSStringKeyword(x) || t.isTSNumberKeyword(x) || t.isTSBooleanKeyword(x) || t.isTSNullKeyword(x) || t.isTSUndefinedKeyword(x);
  const drawn = (x: t.TSType): boolean => t.isTSTypeReference(x) && t.isIdentifier(x.typeName) && isDrawn(x.typeName.name);
  return has(drawn) && has(t.isTSStringKeyword) && has(t.isTSNumberKeyword) && union.types.every((x) => plain(x) || drawn(x));
}
