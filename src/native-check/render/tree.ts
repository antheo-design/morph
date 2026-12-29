import type { HostNode } from './host.js';
import type { Phone } from './phone.js';
import type { Props } from './react.js';

/** What a screen reader is told about an element's state. Only what the code gave is there. */
export interface ElementStates {
  disabled?: boolean;
  selected?: boolean;
  checked?: boolean | 'mixed';
  busy?: boolean;
  expanded?: boolean;
}

/**
 * One native element as plain data: safe to print, compare and store. It is a picture of the moment it was taken; ask
 * the screen again after an action.
 */
export interface NativeElement {
  /** the component that drew it: `View`, `Text`, `Pressable`, `TextInput`, `Path` */
  type: string;
  /** the ARIA name of its role (`button`, `heading`, `switch`), whichever way the code gave it; null for none */
  role: string | null;
  /** what a screen reader calls it: its label, else the text in it when it is one accessible element */
  name: string | null;
  /** the text in it, as it is drawn */
  text: string;
  states: ElementStates;
  /** the text of an input; the number of a slider or a progress bar, or the text said for it; null for the rest */
  value: string | number | null;
  /** its style at this moment: one flat object, animated values and pressed looks worked out */
  style: Record<string, unknown>;
  /** its other props, without functions, refs and styles */
  props: Record<string, unknown>;
  /** the names of the handlers it has: `['onPress']` */
  handlers: string[];
  /** elements and strings, in the order they are drawn */
  children: (NativeElement | string)[];
}

/** React Native's own role names that ARIA calls something else. */
const ARIA: Readonly<Record<string, string>> = { header: 'heading', image: 'img', imagebutton: 'button', search: 'searchbox', adjustable: 'slider', togglebutton: 'button', dropdownlist: 'combobox', keyboardkey: 'button', text: 'text', pager: 'group', scrollview: 'group', viewgroup: 'group' };
/** The roles elements have without being given one. */
const OWN_ROLE: Readonly<Record<string, string>> = { TextInput: 'textbox', Switch: 'switch', Image: 'img', ActivityIndicator: 'progressbar', Modal: 'dialog' };
/** Props told elsewhere on the element. */
const TOLD = /^(?:\$|on[A-Z]|children$|ref$|key$|role$|accessibilityRole$|accessibilityLabel$|aria-label$|accessibilityState$|aria-(?:disabled|selected|checked|busy|expanded|valuenow|valuetext)$)|[sS]tyle$/;

const views = new WeakMap<NativeElement, number>();

/** The native view an element pictures. */
export const viewOf = (element: NativeElement): number | undefined => views.get(element);

/** Whether a view and all in it are not drawn. */
export const undrawn = (phone: Phone, node: HostNode): boolean => node.hidden || phone.styleOf(node)['display'] === 'none';

const isText = (node: HostNode): boolean => node.view === 'RCTRawText';

/** The text a view draws. Views end a line of text as they end a line on the screen. */
export function drawnText(phone: Phone, node: HostNode): string {
  if (isText(node)) return String(node.props['text']);
  if (undrawn(phone, node)) return '';
  const inline = /Text$/.test(node.view);
  return node.children
    .map((c) => drawnText(phone, c))
    .filter((t) => inline || t !== '')
    .join(inline ? '' : ' ');
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** What a screen reader says for a view: its own label, the label of the view it points at, or what is in it. */
function nameOf(phone: Phone, node: HostNode): string | null {
  const { props } = node;
  const own = text(props['aria-label']) ?? text(props['accessibilityLabel']) ?? text(props['alt']);
  if (own) return own;
  const by = props['aria-labelledby'] ?? props['accessibilityLabelledBy'];
  if (by) {
    const ids = Array.isArray(by) ? by : [by];
    const said = [...phone.host.walk()].filter(({ node: n }) => ids.includes(n.props['nativeID'] ?? n.props['id'])).map(({ node: n }) => nameOf(phone, n) ?? drawnText(phone, n));
    if (said.length) return said.join(' ');
  }
  // one accessible element speaks for all it holds; a plain View lets its children speak for themselves
  if (props['accessible'] !== true && !/Text$/.test(node.view)) return null;
  const parts = (at: HostNode): string[] => (isText(at) ? [String(at.props['text'])] : hiddenFromReaders(at) || undrawn(phone, at) ? [] : /Text$/.test(at.view) ? [at.children.flatMap(parts).join('')] : [...(at !== node && (text(at.props['aria-label']) ?? text(at.props['accessibilityLabel']) ?? text(at.props['alt'])) ? [String(at.props['aria-label'] ?? at.props['accessibilityLabel'] ?? at.props['alt'])] : at.children.flatMap(parts))]);
  return text(parts(node).join(' ').replace(/\s+/g, ' ').trim());
}

const hiddenFromReaders = (node: HostNode): boolean => node.props['aria-hidden'] === true || node.props['accessibilityElementsHidden'] === true || node.props['importantForAccessibility'] === 'no-hide-descendants';

function statesOf(props: Props): ElementStates {
  const given = (typeof props['accessibilityState'] === 'object' ? props['accessibilityState'] : null) as ElementStates | null;
  const states: Record<string, unknown> = {};
  for (const name of ['disabled', 'selected', 'checked', 'busy', 'expanded'] as const) {
    const value = props[`aria-${name}`] ?? given?.[name];
    if (value !== undefined && value !== null) states[name] = value;
  }
  if (props['$kind'] === 'Switch') states['checked'] = props['value'] === true;
  if (props['disabled'] === true || props['editable'] === false) states['disabled'] = true;
  return states as ElementStates;
}

function valueOf(phone: Phone, node: HostNode): string | number | null {
  if (/TextInput/.test(node.view)) return phone.textOf(node);
  const props = phone.propsOf(node);
  const given = props['accessibilityValue'] as { now?: number; text?: string } | undefined;
  return (props['aria-valuetext'] ?? given?.text ?? props['aria-valuenow'] ?? given?.now ?? null) as string | number | null;
}

/** A value as plain data, for the props of an element. */
function plain(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') return typeof value === 'function' ? '(function)' : value;
  if (depth > 6) return '(deep)';
  // spread into an array of this realm: one of the phone's own is never deepEqual to one a test writes
  if (Array.isArray(value)) return [...(value as unknown[])].map((v) => plain(v, depth + 1));
  // a shared value or a path drawn by Skia says what it is itself
  if ('toJSON' in value && typeof value.toJSON === 'function') return plain((value.toJSON as () => unknown)(), depth + 1);
  if ('$$typeof' in value) return '(element)';
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v, depth + 1)]));
}

/** The views that are drawn, with what is in a gesture detector in its place: it is a view that shows nothing itself. */
export const seen = (phone: Phone, nodes: readonly HostNode[]): HostNode[] => nodes.flatMap((n) => (n.props['$kind'] === 'GestureDetector' ? seen(phone, n.children) : !isText(n) && undrawn(phone, n) ? [] : [n]));

export function elementFor(phone: Phone, node: HostNode): NativeElement {
  const props = phone.propsOf(node);
  const type = String(props['$kind'] ?? node.view);
  const given = props['role'] ?? props['accessibilityRole'];
  const role = typeof given === 'string' && given !== 'none' && given !== 'presentation' ? (props['role'] === undefined ? (ARIA[given] ?? given) : given) : given ? null : (OWN_ROLE[type] ?? null);
  const element: NativeElement = {
    type,
    role: role === 'text' ? null : role,
    name: nameOf(phone, node),
    text: drawnText(phone, node),
    states: statesOf(props),
    value: valueOf(phone, node),
    style: plain(phone.styleOf(node)) as Record<string, unknown>,
    props: Object.fromEntries(Object.entries(props).filter(([name, value]) => !TOLD.test(name) && value !== undefined && typeof value !== 'function').map(([name, value]) => [name, plain(value)])),
    handlers: Object.keys(props).filter((name) => /^on[A-Z]/.test(name) && typeof props[name] === 'function'),
    children: seen(phone, node.children).map((c) => (isText(c) ? String(c.props['text']) : elementFor(phone, c))),
  };
  // strings React made apart (`{count} left`) are drawn as one
  element.children = element.children.reduce<(NativeElement | string)[]>((all, child) => {
    const last = all.at(-1);
    if (typeof child === 'string' && typeof last === 'string') all[all.length - 1] = last + child;
    else all.push(child);
    return all;
  }, []);
  views.set(element, node.tag);
  return element;
}

/** The whole screen, the views that are not drawn left out. */
export const treeOf = (phone: Phone): NativeElement[] => seen(phone, phone.host.root).map((node) => elementFor(phone, node));

/** The screen as indented lines, for a failing test to print. */
export function printed(elements: readonly (NativeElement | string)[], indent = ''): string {
  return elements
    .map((e) => {
      if (typeof e === 'string') return `${indent}${JSON.stringify(e)}`;
      const said = [e.role, e.name === null ? '' : JSON.stringify(e.name), typeof e.props['placeholder'] !== 'string' ? '' : `placeholder=${JSON.stringify(e.props['placeholder'])}`, ...Object.entries(e.states).map(([k, v]) => `${k}=${String(v)}`), e.value === null ? '' : `value=${JSON.stringify(e.value)}`, ...e.handlers].filter(Boolean).join(' ');
      const inside = printed(e.children, `${indent}  `);
      return `${indent}${e.type}${said ? ` (${said})` : ''}${inside ? `\n${inside}` : ''}`;
    })
    .join('\n');
}
