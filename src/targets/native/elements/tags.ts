import type { Role } from './access.js';

/**
 * What each web element is on a phone. Every HTML and SVG tag has an entry; a tag with none is a custom element, which a
 * phone cannot run. What an element looks like is the look pass's; this says only what kind of thing it is.
 */
export type TagKind =
  /** a box in the flow of the page: `div`, `section` */
  | 'box'
  /** a paragraph: a box whose content is one piece of text (`p`, `h2`) */
  | 'phrase'
  /** part of a sentence: `span`, `b`, `code` */
  | 'inline'
  | 'link'
  | 'button'
  | 'label'
  /** a line break, and a place where a line may break */
  | 'break'
  | 'soft-break'
  | 'list'
  | 'item'
  | 'table'
  | 'rows'
  | 'row'
  | 'cell'
  /** `<colgroup>` and `<col>`: nothing of theirs shows, but the table reads them */
  | 'cols'
  | 'col'
  | 'image'
  | 'svg'
  | 'video'
  | 'audio'
  | 'frame'
  | 'canvas'
  | 'input'
  | 'textarea'
  | 'select'
  | 'option'
  | 'option-group'
  | 'form'
  | 'fieldset'
  | 'meter'
  | 'details'
  | 'summary'
  | 'dialog'
  /** only its children show: `noscript` aside, nothing on a phone reads the element itself */
  | 'children'
  /** shows nothing, on the web as well */
  | 'nothing'
  /** no phone counterpart: reported */
  | 'none';

export interface TagRule {
  kind: TagKind;
  /** the role the element has by itself */
  role?: Role;
  /** why it cannot be converted, for kind `none` */
  why?: string;
}

const rule = (kind: TagKind, role?: Role): TagRule => (role ? { kind, role } : { kind });

const each = (names: string, made: TagRule): [string, TagRule][] => names.split(' ').map((name) => [name, made]);

export const HTML_TAGS: ReadonlyMap<string, TagRule> = new Map<string, TagRule>([
  ...each('div html body address hgroup dl dd center blockquote', rule('box')),
  ...each('p dt figcaption caption legend pre', rule('phrase')),
  ...each('h1 h2 h3 h4 h5 h6', rule('phrase', 'heading')),
  ['article', rule('box', 'article')],
  ['aside', rule('box', 'complementary')],
  ['footer', rule('box', 'contentinfo')],
  ['header', rule('box', 'banner')],
  ['main', rule('box', 'main')],
  ['nav', rule('box', 'navigation')],
  ['section', rule('box')],
  ['search', rule('box')],
  ['figure', rule('box', 'figure')],
  ['hr', rule('box', 'separator')],
  ...each('span abbr acronym b bdi bdo big cite code data del dfn em font i ins kbd mark q ruby rb rt s samp small strike strong sub sup time tt u var slot', rule('inline')),
  ['output', rule('inline', 'status')],
  // the brackets around ruby text are for readers without ruby
  ...each('rp', rule('nothing')),
  ['br', rule('break')],
  ['wbr', rule('soft-break')],
  ['a', rule('link')],
  ['button', rule('button', 'button')],
  ['label', rule('label')],
  ...each('ul ol menu', rule('list', 'list')),
  ['li', rule('item', 'listitem')],
  ['table', rule('table', 'table')],
  ...each('thead tbody tfoot', rule('rows', 'rowgroup')),
  ['tr', rule('row', 'row')],
  ['colgroup', rule('cols')],
  ['col', rule('col')],
  ['td', rule('cell', 'cell')],
  ['th', rule('cell', 'columnheader')],
  ['img', rule('image')],
  ['svg', rule('svg')],
  ['video', rule('video')],
  ['audio', rule('audio')],
  ...each('iframe embed', rule('frame')),
  ['canvas', rule('canvas')],
  ['input', rule('input')],
  ['textarea', rule('textarea')],
  ['select', rule('select')],
  ['option', rule('option')],
  ['optgroup', rule('option-group')],
  ['form', rule('form', 'form')],
  ['fieldset', rule('fieldset', 'group')],
  ['progress', rule('meter', 'progressbar')],
  ['meter', rule('meter', 'meter')],
  ['details', rule('details', 'group')],
  ['summary', rule('summary')],
  ['dialog', rule('dialog', 'dialog')],
  // the picture of a `<picture>` is its `<img>`
  ...each('picture selectedcontent', rule('children')),
  // what the document, not the screen, is made of; columns take their width from the cells
  ...each('head base link meta title style script noscript template param source track datalist area map noindex', rule('nothing')),
  ['object', { kind: 'none', why: 'it needs a plug-in or another document. Show what it holds with <img>, <video> or <iframe>' }],
  ['webview', { kind: 'none', why: 'it belongs to Electron. Use <iframe>, which becomes a web view' }],
  ['keygen', { kind: 'none', why: 'browsers removed it' }],
  ['menuitem', { kind: 'none', why: 'browsers removed it' }],
  ['dir', rule('list', 'list')],
]);

/** The rule of a tag as written in JSX; null for a component or a custom element. */
export function tagRule(tag: string): TagRule | null {
  return HTML_TAGS.get(tag) ?? null;
}

/** Whether a name is a web tag (`div`, `my-element`), not a component: React decides it by the first letter too. */
export function isTag(name: string): boolean {
  return /^[a-z][\w:-]*$/.test(name);
}
