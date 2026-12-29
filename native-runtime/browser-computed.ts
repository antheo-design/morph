import { I18nManager, processColor, type HostInstance, type TextStyle, type ViewStyle } from 'react-native';
import { lookOf } from './element-kept';

type Look = ViewStyle & TextStyle;
type Side = 'Top' | 'Right' | 'Bottom' | 'Left';
type Corner = `${'Top' | 'Bottom'}${'Left' | 'Right'}`;

/** What `getComputedStyle` tells of an element on a phone, as the texts a browser has for it. */
export type ComputedLook = Readonly<
  Record<
    | 'backgroundColor' | 'color' | 'columnGap' | 'direction' | 'display' | 'font' | 'fontFamily' | 'fontSize' | 'fontStyle' | 'fontWeight' | 'height' | 'letterSpacing' | 'lineHeight'
    | 'opacity' | 'overflow' | 'overflowX' | 'overflowY' | 'position' | 'rowGap' | 'textAlign' | 'visibility' | 'width' | 'zIndex' | 'paddingInlineEnd' | 'paddingInlineStart'
    | `padding${Side}` | `margin${Side}` | `border${Side}Color` | `border${Side}Width` | `border${Corner}Radius`,
    string
  >
>;

const styleOf = (element: HostInstance): Look => lookOf(element) as Look;

const elementsIn = (element: HostInstance): HostInstance[] => [...element.children] as unknown as HostInstance[];

/**
 * A look of text, which on a page comes down from what is around it. On a phone every text says its own, so an element that
 * says nothing is asked what its first text says, and then what is around it.
 */
function ofText<K extends keyof TextStyle>(element: HostInstance, name: K): TextStyle[K] | undefined {
  const own = styleOf(element)[name];
  if (own !== undefined) return own;
  const within = (at: HostInstance): TextStyle[K] | undefined => {
    for (const child of elementsIn(at)) {
      const said = styleOf(child)[name] ?? within(child);
      if (said !== undefined) return said;
    }
    return undefined;
  };
  const inside = within(element);
  if (inside !== undefined) return inside;
  for (let at = element.parentElement; at; at = at.parentElement) {
    const said = styleOf(at as unknown as HostInstance)[name];
    if (said !== undefined) return said;
  }
  return undefined;
}

/** `rgb(1, 2, 3)`, or `rgba(1, 2, 3, 0.5)` where it is see-through, as a browser writes every colour. */
function colour(value: unknown, usual: string): string {
  const number = value === undefined || value === null ? null : processColor(value as string);
  if (typeof number !== 'number') return usual;
  const [a, r, g, b] = [24, 16, 8, 0].map((by) => (number >>> by) & 255) as [number, number, number, number];
  // the shortest number that is the same step of 255
  const share = Math.round((a / 255) * 100) / 100;
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Math.round(share * 255) === a ? share : Math.round((a / 255) * 1000) / 1000})`;
}

/** A length in px; a share is of the width of what is around the element, as the padding and margin of a page are. */
function px(value: unknown, element: HostInstance, usual = '0px'): string {
  if (typeof value === 'number') return `${value}px`;
  if (typeof value !== 'string') return usual;
  return value.endsWith('%') ? `${((element.parentElement?.getBoundingClientRect().width ?? 0) * parseFloat(value)) / 100}px` : `${parseFloat(value) || 0}px`;
}

const isBackwards = (): boolean => I18nManager.isRTL;

/** `padding` and `margin` of one side: the most exact one that is said counts. */
function side(element: HostInstance, name: 'padding' | 'margin', at: Side): string {
  const style = styleOf(element) as { readonly [property: string]: unknown };
  const isAcross = at === 'Left' || at === 'Right';
  const isStart = isAcross && (at === 'Left') !== isBackwards();
  const said = [...(isAcross ? [isStart ? 'Start' : 'End', isStart ? 'InlineStart' : 'InlineEnd'] : [at === 'Top' ? 'BlockStart' : 'BlockEnd']), at, ...(isAcross ? ['Inline', 'Horizontal'] : ['Block', 'Vertical']), ''];
  return px(said.map((end) => style[name + end]).find((value) => value !== undefined), element);
}

function radius(element: HostInstance, corner: Corner): string {
  const style = styleOf(element) as { readonly [property: string]: unknown };
  const isStart = corner.endsWith('Left') !== isBackwards();
  const said = [`border${corner}Radius`, `border${corner.startsWith('Top') ? 'Top' : 'Bottom'}${isStart ? 'Start' : 'End'}Radius`, 'borderRadius'].map((name) => style[name]).find((value) => value !== undefined);
  return typeof said === 'string' && said.endsWith('%') ? said : px(said, element);
}

const NAMED_WEIGHTS: { readonly [name: string]: string } = { normal: '400', bold: '700' };

/** Whether an element scrolls: the instance of a ScrollView has its methods on it. */
const isScroller = (element: HostInstance): boolean => typeof (element as unknown as { getInnerViewRef?: unknown }).getInnerViewRef === 'function';

const SIDES: readonly Side[] = ['Top', 'Right', 'Bottom', 'Left'];
const CORNERS: readonly Corner[] = ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight'];

const overflow = (element: HostInstance): string => (isScroller(element) ? 'auto' : (styleOf(element).overflow ?? 'visible'));
const size = (element: HostInstance): number => ofText(element, 'fontSize') ?? 16;
const weight = (element: HostInstance): string => {
  const said = String(ofText(element, 'fontWeight') ?? '400');
  return NAMED_WEIGHTS[said] ?? said;
};
const family = (element: HostInstance): string => ofText(element, 'fontFamily') ?? 'system-ui';
const lineHeight = (element: HostInstance): string => px(ofText(element, 'lineHeight'), element, 'normal');
/** Nothing on a phone is only hidden: such an element is see-through and takes no touches. */
const isHidden = (element: HostInstance): boolean => {
  const { visibility, opacity, pointerEvents } = lookOf(element);
  return visibility === undefined ? opacity === 0 && pointerEvents === 'none' : visibility === 'hidden';
};
const slope = (element: HostInstance): string => ofText(element, 'fontStyle') ?? 'normal';

const READS: { readonly [name: string]: (element: HostInstance) => string } = {
  backgroundColor: (e) => colour(styleOf(e).backgroundColor, 'rgba(0, 0, 0, 0)'),
  color: (e) => colour(ofText(e, 'color'), 'rgb(0, 0, 0)'),
  columnGap: (e) => px(styleOf(e).columnGap ?? styleOf(e).gap, e, 'normal'),
  rowGap: (e) => px(styleOf(e).rowGap ?? styleOf(e).gap, e, 'normal'),
  direction: () => (isBackwards() ? 'rtl' : 'ltr'),
  display: (e) => styleOf(e).display ?? 'flex',
  font: (e) => `${slope(e) === 'normal' ? '' : `${slope(e)} `}${weight(e)} ${size(e)}px${lineHeight(e) === 'normal' ? '' : ` / ${lineHeight(e)}`} ${family(e)}`,
  fontFamily: family,
  fontSize: (e) => `${size(e)}px`,
  fontStyle: slope,
  fontWeight: weight,
  height: (e) => `${e.offsetHeight}px`,
  width: (e) => `${e.offsetWidth}px`,
  letterSpacing: (e) => px(ofText(e, 'letterSpacing'), e, 'normal'),
  lineHeight,
  opacity: (e) => String(styleOf(e).opacity ?? 1),
  overflow,
  overflowX: overflow,
  overflowY: overflow,
  position: (e) => styleOf(e).position ?? 'relative',
  textAlign: (e) => ofText(e, 'textAlign') ?? 'start',
  visibility: (e) => (isHidden(e) ? 'hidden' : 'visible'),
  zIndex: (e) => String(styleOf(e).zIndex ?? 'auto'),
  paddingInlineStart: (e) => side(e, 'padding', isBackwards() ? 'Right' : 'Left'),
  paddingInlineEnd: (e) => side(e, 'padding', isBackwards() ? 'Left' : 'Right'),
  ...Object.fromEntries(SIDES.flatMap((at) => [
    [`padding${at}`, (e: HostInstance) => side(e, 'padding', at)],
    [`margin${at}`, (e: HostInstance) => side(e, 'margin', at)],
    [`border${at}Width`, (e: HostInstance) => px(styleOf(e)[`border${at}Width`] ?? styleOf(e).borderWidth, e)],
    [`border${at}Color`, (e: HostInstance) => colour(styleOf(e)[`border${at}Color`] ?? styleOf(e).borderColor, 'rgb(0, 0, 0)')],
  ])),
  ...Object.fromEntries(CORNERS.map((at) => [`border${at}Radius`, (e: HostInstance) => radius(e, at)])),
};

/**
 * `getComputedStyle(element)`: what the component says of the element and what code has written to it, asked anew at
 * every read, as in a browser. An animation on its way does not show in it.
 */
export function computedLook(element: unknown): ComputedLook {
  const look = {};
  for (const [name, read] of Object.entries(READS)) Object.defineProperty(look, name, { enumerable: true, get: () => read(element as HostInstance) });
  return look as ComputedLook;
}
