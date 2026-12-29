import * as t from '@babel/types';
import { attributeOf, type FileView, type SourceElement } from '../elements/file.js';
import { holdsHeadless, tagOfHeadless } from './headless.js';
import { helperOf } from './imports.js';
import { RADIX } from './table.js';

/** What the parts of a mapped library are on the page: the tag each draws there, or nothing. */

export interface Part {
  piece: string;
  /** `Content`; `Command.Input` for a member of a name that holds its parts */
  name: string;
}

/** The part of a helper an element is, also when a file of the project only passes the name on. */
export function partOf(view: FileView, element: SourceElement): (Part & { isWhole: boolean }) | null {
  const [first = '', member, more] = element.name.split('.');
  const origin = more === undefined ? view.originOf(first, element.scope) : null;
  const helper = origin && helperOf(origin.from, origin.name);
  if (!helper) return null;
  // `<Dialog.Content>` of a namespace, or of a name that holds its parts
  const isWhole = helper.name === '*';
  const name = isWhole ? member : member === undefined ? helper.name : `${helper.name}.${member}`;
  return name === undefined ? null : { piece: helper.piece, name, isWhole };
}

/** The names of the libraries whose parts also go by a long name: `DialogTrigger`, and `Dialog` for its Root. */
const LONG: ReadonlyMap<string, string> = new Map(Object.values(RADIX).map(([name, piece]) => [piece, name]));

/** `lib-dialog#Trigger` for each way to write it. */
const keyOf = ({ piece, name }: Part): string => {
  // vaul gives its parts on one name
  if (piece === 'lib-drawer') return `${piece}#${name.replace(/^Drawer(?:\.|$)/, '').replace(/^(?:Nested(?:Root)?)?$/, 'Root')}`;
  const long = LONG.get(piece);
  const short = long && name.startsWith(long) ? name.slice(long.length) || 'Root' : name;
  return `${piece}#${short}`;
};

/** Parts that draw nothing of their own, so no style is written on them. */
const UNSEEN = /^lib-(?:dialog|alert-dialog|popover|tooltip|hover-card|select|dropdown-menu|context-menu|drawer)#(?:Root|Portal|Provider|Sub)$|^lib-(?:menubar#Menu|next-themes#ThemeProvider|direction#\w+|(?:sonner|hot-toast)#Toaster|toast#Provider|react-router#(?:AtLink|Navigate|Outlet)|tanstack-router#(?:AtLink|Navigate|Outlet)|react-router-app#(?:(?:Browser|Hash|Memory)Router|Routes?)|slot#Slottable)$/;

/** Those of them that are nothing at all: what is in one is laid out by what is around it. */
const HOLDS_ONLY = /^lib-(?:dialog|alert-dialog|popover|tooltip|hover-card|select|dropdown-menu|context-menu|drawer)#(?:Root|Provider|Sub)$|^lib-(?:menubar#Menu|next-themes#ThemeProvider|direction#\w+|toast#Provider|(?:react|tanstack)-router#AtLink|react-router-app#(?:(?:Browser|Hash|Memory)Router|Routes?))$/;

/** Parts in a layer over the app: they take no place among what they are written beside. */
const HANGS = /^lib-(?:dialog|alert-dialog|popover|tooltip|hover-card|select|dropdown-menu|context-menu|menubar|drawer)#(?:Portal|Overlay|Content|SubContent)$|^lib-toast#(?:Root|Viewport)$/;

/** Parts that show words of their own when nothing is written in them. */
const WORDS = /^lib-select#Value$|^lib-command#Input$|^lib-input-otp#|^lib-day-picker#/;

/** Parts that are a field to type in, whose words are its own. */
export const isField = (part: Part | null): boolean => !!part && /^lib-command#(?:Command(?:\.|))?Input$|^lib-headless-combobox#ComboboxInput$/.test(`${part.piece}#${part.name}`);

/** Parts that are a picture, which takes its size and its shape from attributes. */
export const isPicture = (part: Part | null): boolean => part?.piece === 'lib-next-image';

/** Parts that put what is in them on the page itself, wherever they are written. */
const TO_PAGE = /^lib-[\w-]+#Portal$|^lib-command#Command\.Dialog$/;

/** Parts of Headless UI: a dialog is in a layer over the app, and so is what hangs on a button where it says `anchor`. */
const HEADLESS = /^lib-headless-/;
const isLayer = ({ piece, name }: Part, node: t.JSXElement): boolean => HEADLESS.test(piece) && (name === 'Dialog' || !!attributeOf(node, 'anchor'));

export const goesToPage = (part: Part, node: t.JSXElement): boolean => TO_PAGE.test(keyOf(part)) || isLayer(part, node);
export const drawsNothing = (part: Part): boolean => UNSEEN.test(keyOf(part)) || (HEADLESS.test(part.piece) && holdsHeadless(part.name));
export const holdsOnly = (part: Part): boolean => HOLDS_ONLY.test(keyOf(part)) || (HEADLESS.test(part.piece) && holdsHeadless(part.name));
export const hangsOver = (part: Part, node: t.JSXElement): boolean => HANGS.test(keyOf(part)) || isLayer(part, node);
/** Whether a part covers the screen, so that what is `fixed` in it is placed in it; with `asChild` its child is the box itself. */
export const coversScreen = (part: Part, node: t.JSXElement): boolean =>
  (part.piece === 'lib-headless-dialog' && part.name === 'Dialog') || /^lib-(?:dialog|alert-dialog|drawer)#(?:Portal|Overlay)$/.test(keyOf(part)) || (HANGS.test(keyOf(part)) && !!attributeOf(node, 'asChild'));
/** Whether a part is placed beside what it hangs on, so that it knows how large that is. */
export const isBeside = (part: Part, node: t.JSXElement): boolean => /^lib-(?:popover|tooltip|hover-card|select|dropdown-menu|context-menu|menubar)#Content$|^lib-select#Viewport$/.test(keyOf(part)) || (part.name !== 'Dialog' && isLayer(part, node));

/** The tags the parts draw, as the documentation of each library has them; the rows are read from the top. */
const TAGS: readonly (readonly [RegExp, string])[] = [
  [/^lib-(?:dialog|alert-dialog|drawer|popover|dropdown-menu|menubar|navigation-menu|select|accordion|collapsible|tabs|tooltip)#Trigger$/, 'button'],
  [/^lib-(?:dialog|alert-dialog|drawer|popover|toast)#(?:Close|Cancel|Action)$/, 'button'],
  [/^lib-(?:checkbox|switch|toggle)#(?:Root|default)$|^lib-(?:radio-group|toggle-group)#Item$/, 'button'],
  [/^lib-(?:dialog|alert-dialog|drawer)#Title$/, 'h2'],
  [/^lib-(?:dialog|alert-dialog|drawer)#Description$/, 'p'],
  [/^lib-accordion#Header$/, 'h3'],
  [/^lib-(?:checkbox|radio-group)#Indicator$|^lib-switch#Thumb$|^lib-avatar#(?:Root|Fallback)$|^lib-select#(?:Value|Icon|ItemText|ItemIndicator)$|^lib-(?:dropdown-menu|context-menu|menubar)#ItemIndicator$|^lib-slider#|^lib-context-menu#Trigger$|^lib-visually-hidden#/, 'span'],
  [/^lib-label#Root$/, 'label'],
  [/^lib-hover-card#Trigger$|^lib-navigation-menu#Link$|^lib-next-link#default$|^lib-(?:react|tanstack)-router#(?:Nav)?Link$/, 'a'],
  [/^lib-navigation-menu#Root$/, 'nav'],
  [/^lib-navigation-menu#List$/, 'ul'],
  [/^lib-navigation-menu#Item$|^lib-toast#Root$/, 'li'],
  [/^lib-toast#Viewport$/, 'ol'],
  [/^lib-next-form#default$/, 'form'],
  [/^lib-(?:dialog|alert-dialog|drawer|popover|tooltip|hover-card|dropdown-menu|context-menu|menubar|select)#(?:Content|SubContent|Overlay|Viewport|Group|Item|CheckboxItem|RadioItem|RadioGroup|SubTrigger|Label|Separator|Anchor|Handle)$/, 'div'],
  [/^lib-(?:accordion|collapsible|tabs|toggle-group|radio-group|scroll-area|progress|separator|aspect-ratio|menubar|navigation-menu|toast)#(?:Root|Item|Content|List|Viewport|Indicator|Title|Description|Scrollbar|Thumb|Corner)$/, 'div'],
];

/**
 * The tag a part draws on the page, by which rules for tags, what is around it and what is in it know it. Null for one
 * that gives its props to its child (`asChild`), and for parts that are no plain box: a field, a picture.
 */
export function tagOfPart(view: FileView, element: SourceElement): string | null {
  if (element.tag !== null || attributeOf(element.node, 'asChild')) return null;
  const part = partOf(view, element);
  if (!part) return null;
  if (HEADLESS.test(part.piece)) return tagOfHeadless(part.name, element.node);
  const key = keyOf(part);
  return TAGS.find(([is]) => is.test(key))?.[1] ?? null;
}

/** Whether a part shows words that are not in its children, and so asks what is around it how they look. */
export function drawsWords(view: FileView, element: SourceElement): boolean {
  const part = element.tag === null && !element.node.children.length ? partOf(view, element) : null;
  return !!part && WORDS.test(keyOf(part));
}

/** Whether a part draws its child in its own place, whatever happens: `<Dialog.Trigger asChild>`. */
export function isChildItself(view: FileView, element: SourceElement): boolean {
  if (element.tag !== null) return false;
  const written = attributeOf(element.node, 'asChild');
  const isSo = written && (written.value === null || (t.isJSXExpressionContainer(written.value) && t.isBooleanLiteral(written.value.expression, { value: true })));
  return !!isSo && partOf(view, element) !== null;
}
