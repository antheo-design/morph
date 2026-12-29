import type { HostInstance } from 'react-native';
import { keepTexts, keepWritten } from './element-kept';
import { tellFilter } from './element-soft';
import { cssBackground, cssColor, cssFilter, cssGradient, cssLength, cssShadow, cssTransform, shareAndPoints, type Css } from './look-css';
import { asSeen } from './look-depth';

/** What the element shows like by itself, where it is not the usual: code that hides it, or shows it again, goes back to this. */
export interface OwnLook {
  readonly opacity?: number;
  readonly pointerEvents?: 'none' | 'box-none';
  readonly visibility?: 'hidden';
}

interface Shown {
  opacity: number;
  touches: 'auto' | 'none' | 'box-none';
  isHidden: boolean;
}

/** How each element shows that code hides or fades. An element that is made anew is another one, and begins as its component says. */
const shown = new WeakMap<HostInstance, Shown>();

/** The opacity that elements have by themselves, where it hangs on something (element-showing.tsx). */
const rests = new WeakMap<HostInstance, number>();

/** Says what opacity an element has by itself. It takes the place of the one that was written; an element that is hidden stays so. */
export function restAt(element: HostInstance, opacity: number): void {
  rests.set(element, opacity);
  const now = shown.get(element);
  if (!now) return;
  now.opacity = opacity;
  if (!now.isHidden) return;
  // what the component gives its view shows on it at once
  keepWritten(element, { opacity, visibility: 'hidden' });
  element.setNativeProps({ style: { opacity: 0 } });
}

const isBack = (value: Css): value is null | '' => value === null || value === '';
const isShowing = (property: string): boolean => property === 'opacity' || property === 'visibility' || property === 'pointerEvents';

/** `0.5` or `50%`; null for what is no number. */
function share(value: string | number | null): number | null {
  const text = String(value).trim();
  const number = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : text ? Number(text) : NaN;
  return Number.isFinite(number) ? number : null;
}

/** An element that is hidden cannot be seen or touched; its opacity stays what was written, for when it shows again. */
function show(element: HostInstance, written: { readonly [property: string]: Css }, own: OwnLook): { [property: string]: unknown } {
  const now = shown.get(element) ?? { opacity: own.opacity ?? rests.get(element) ?? 1, touches: own.pointerEvents ?? 'auto', isHidden: own.visibility === 'hidden' };
  shown.set(element, now);
  const { opacity, visibility, pointerEvents } = written;
  // what is taken back is as it is where nobody says it
  if (opacity !== undefined) now.opacity = isBack(opacity) ? 1 : (share(opacity) ?? now.opacity);
  if (isBack(visibility) || visibility === 'visible') now.isHidden = false;
  else if (visibility === 'hidden' || visibility === 'collapse') now.isHidden = true;
  if (isBack(pointerEvents) || pointerEvents === 'auto') now.touches = 'auto';
  else if (pointerEvents === 'none') now.touches = 'none';
  const isTouched = visibility !== undefined || pointerEvents !== undefined;
  return { opacity: now.isHidden ? 0 : now.opacity, ...(isTouched ? { pointerEvents: now.isHidden ? 'none' : now.touches } : {}) };
}

const LENGTH = /^(?:width|height|(?:min|max)(?:Width|Height)|left|top|right|bottom|margin(?:Left|Top|Right|Bottom)?|padding(?:Left|Top|Right|Bottom)?|border(?:TopLeft|TopRight|BottomLeft|BottomRight)?Radius)$/;

/** A length; a browser takes a number without a unit for one only when it is 0. */
const length = (value: string): string | number | undefined => (value.trim() === 'auto' ? 'auto' : /^[-+]?[\d.]*[1-9][\d.]*$/.test(value.trim()) ? undefined : cssLength(value));

/** What React Native calls a property and its value; nothing for one that a browser could not read either. */
export function readCss(property: string, value: Css): { [property: string]: unknown } {
  // null is what a view has when nothing is said
  if (isBack(value)) return property === 'background' ? { backgroundColor: null, backgroundImage: null } : { [property]: null };
  const text = String(value);
  if (property === 'transform') return { transform: cssTransform(text) };
  if (property === 'filter') return { filter: cssFilter(text) };
  if (property === 'boxShadow') return { boxShadow: cssShadow(text) };
  if (property === 'backgroundImage') return { backgroundImage: cssGradient(text) };
  if (property === 'background') return { backgroundColor: cssBackground(text), backgroundImage: cssGradient(text) };
  if (property === 'zIndex') return { zIndex: text === 'auto' ? null : (share(text) ?? undefined) };
  if (/color$/i.test(property)) return { [property]: cssColor(text) };
  return { [property]: LENGTH.test(property) ? length(text) : undefined };
}

const ENDS: Readonly<Record<string, readonly [end: string, margin: string]>> = { width: ['right', 'marginRight'], height: ['bottom', 'marginBottom'] };

/**
 * `left: calc(40% - 8px)` of an element that is out of the flow: a phone has a share or points for a place and cannot add
 * the two, so the share is its place and the points are its margin there. A size is said by the end it reaches: with its
 * `left` known, `width: calc(40% + 8px)` is `right: 60%` and a margin of -8.
 */
function apart(name: string, value: Css): { [property: string]: Css } {
  const end = ENDS[name];
  const margin = `margin${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  const sum = typeof value === 'string' && /^calc\(/i.test(value.trim()) ? shareAndPoints(value) : null;
  const of = (unit: string): number => sum?.find((one) => one.unit === unit)?.value ?? 0;
  if (!end) return sum ? { [name]: `${of('%')}%`, [margin]: `${of('px')}px` } : { [name]: value, [margin]: isBack(value) ? null : '0px' };
  return sum ? { [name]: 'auto', [end[0]]: `${100 - of('%')}%`, [end[1]]: `${-of('px')}px` } : { [name]: value, [end[0]]: null, [end[1]]: null };
}

/** The same for an element whose place or size code writes as a sum of a share and points. */
export function writeSums(element: HostInstance | null | undefined, written: { readonly [property: string]: Css }, own?: OwnLook): void {
  if (!element) return;
  writeCss(element, Object.assign({}, ...Object.entries(written).map(([name, value]) => (/^(?:left|right|top|bottom|width|height)$/.test(name) && value !== undefined ? apart(name, value) : { [name]: value }))), own);
  keepTexts(element, written);
}

/**
 * `element.style.transform = value` for an element of a phone, where the value is a text of CSS that is only known when it
 * runs. Nothing is drawn again: the view is told, and keeps what was written until its component itself gives it another
 * value for the same property. `''` takes back what was written.
 */
export function writeCss(element: HostInstance | null | undefined, written: { readonly [property: string]: Css }, own: OwnLook = {}): void {
  if (!element) return;
  keepTexts(element, written);
  const style: { [property: string]: unknown } = Object.keys(written).some(isShowing) ? show(element, written, own) : {};
  for (const [property, value] of Object.entries(written)) if (value !== undefined && !isShowing(property)) Object.assign(style, readCss(property, value));
  const { filter } = style;
  if (filter !== undefined && tellFilter(element, filter === null ? null : String(filter))) delete style['filter'];
  for (const [property, value] of Object.entries(style)) if (value === undefined) delete style[property];
  if (!Object.keys(style).length) return;
  // a hidden element keeps the opacity that was written, as on a page
  const now = shown.get(element);
  keepWritten(element, now && 'opacity' in style ? { ...style, opacity: now.opacity, visibility: now.isHidden ? 'hidden' : 'visible' } : style);
  element.setNativeProps({ style: asSeen(element, style) });
}
