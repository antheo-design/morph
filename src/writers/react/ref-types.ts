import * as t from '@babel/types';
import type { FormNode } from '../../form/types.js';
import { walkComponent, walkHook } from '../../form/walk.js';
import { SVG_TAGS } from './react-names.js';
import type { Writing } from './writing.js';

/** DOM interfaces that are not simply called after their tag. */
const INTERFACES: Record<string, string> = {
  a: 'Anchor', p: 'Paragraph', ul: 'UList', ol: 'OList', li: 'LI', img: 'Image', h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading', tr: 'TableRow',
  td: 'TableCell', th: 'TableCell', tbody: 'TableSection', thead: 'TableSection', tfoot: 'TableSection', caption: 'TableCaption', textarea: 'TextArea', hr: 'HR', br: 'BR', blockquote: 'Quote', q: 'Quote',
  dl: 'DList', fieldset: 'FieldSet', iframe: 'IFrame', optgroup: 'OptGroup', datalist: 'DataList', del: 'Mod', ins: 'Mod',
};
const BY_NAME = new Set('div button input form label select option video audio canvas span table details dialog legend map area meter progress output object picture pre source template time track slot menu'.split(' '));

export function elementType(tag: string): t.TSType {
  const capital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
  const name = SVG_TAGS.has(tag) ? (tag === 'svg' ? 'SVGSVGElement' : `SVG${capital(tag).replace(/^Fe/, 'FE')}Element`) : INTERFACES[tag] ? `HTML${INTERFACES[tag]}Element` : BY_NAME.has(tag) ? `HTML${capital(tag)}Element` : 'HTMLElement';
  return t.tsTypeReference(t.identifier(name));
}

/** The type of what a ref holds, from the element or component it is put on. Null when nothing shows it. */
export function heldElement(ref: string, w: Writing): t.TSType | null {
  let found: t.TSType | null = null;
  const visitor = {
    node(n: FormNode): void {
      if ((n.kind !== 'element' && n.kind !== 'component') || !t.isIdentifier(n.ref, { name: ref }) || found) return;
      if (n.kind === 'element') found = elementType(n.tag);
      else if (!n.picks && /^\w+$/.test(n.name)) found = t.tsTypeReference(w.file.reactType('ComponentRef'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(n.name))]));
    },
  };
  if (w.file.unit.source === 'react' && !w.file.typed) return null;
  if ('view' in w.of) walkComponent(w.of, visitor);
  else walkHook(w.of, visitor);
  return found;
}
