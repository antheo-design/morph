import type { AriaAttributes } from 'react';
import type { AccessibilityProps, ImageProps, PressableProps, Role, ScrollViewProps, TextProps, ViewProps } from 'react-native';
import { doublePress, focus, holdPress, press, whenScrolled, type PressHandler } from './element-events';
import { each, pointer, touch } from './element-pointer';
import type { ButtonAttributes, ElementAttributes, ImageAttributes } from './element-types';

/** The roles React Native has. */
const ROLES: ReadonlySet<string> = new Set<Role>([
  'alert', 'alertdialog', 'application', 'article', 'banner', 'button', 'cell', 'checkbox', 'columnheader', 'combobox',
  'complementary', 'contentinfo', 'definition', 'dialog', 'directory', 'document', 'feed', 'figure', 'form', 'grid', 'group',
  'heading', 'img', 'link', 'list', 'listitem', 'log', 'main', 'marquee', 'math', 'menu', 'menubar', 'menuitem', 'meter',
  'navigation', 'none', 'note', 'option', 'presentation', 'progressbar', 'radio', 'radiogroup', 'region', 'row', 'rowgroup',
  'rowheader', 'scrollbar', 'searchbox', 'separator', 'slider', 'spinbutton', 'status', 'summary', 'switch', 'tab', 'table',
  'tablist', 'tabpanel', 'term', 'timer', 'toolbar', 'tooltip', 'tree', 'treegrid', 'treeitem',
]);
/** The nearest role for those it does not have. */
const NEAREST: Readonly<Record<string, Role>> = { gridcell: 'cell', image: 'img', listbox: 'list', menuitemcheckbox: 'menuitem', menuitemradio: 'menuitem', search: 'group' };

/** An element's ARIA role as React Native's, or undefined when it has none like it. */
export function roleOf(role: string | null | undefined): Role | undefined {
  if (!role) return undefined;
  return ROLES.has(role) ? (role as Role) : NEAREST[role];
}

/** `true` and `'true'` alike: an attribute that is a word on the web is a boolean here. */
export function isOn(value: unknown): boolean | undefined {
  return value === undefined || value === null ? undefined : value === true || value === 'true';
}

const number = (value: unknown): number | undefined => (value === undefined || value === null ? undefined : Number(value));

/** Names, roles and states, from ARIA. What was not given is left out, so it does not undo what the element itself says. */
export function accessibility(props: Pick<ElementAttributes, keyof AriaAttributes | 'role' | 'title' | 'lang' | 'data-testid'>): AccessibilityProps & Pick<ViewProps, 'testID'> {
  const current = props['aria-current'];
  const selected = props['aria-selected'] ?? props['aria-pressed'] ?? (current === undefined ? undefined : !!current && current !== 'false');
  const checked = props['aria-checked'];
  return given({
    role: roleOf(props.role),
    accessibilityHint: props['aria-description'] ?? props.title,
    accessibilityLanguage: props.lang,
    testID: props['data-testid'],
    'aria-label': props['aria-label'],
    'aria-labelledby': props['aria-labelledby'],
    'aria-live': props['aria-live'],
    'aria-modal': isOn(props['aria-modal']),
    'aria-hidden': isOn(props['aria-hidden']),
    'aria-busy': isOn(props['aria-busy']),
    'aria-checked': checked === 'mixed' ? checked : isOn(checked),
    'aria-disabled': isOn(props['aria-disabled']),
    'aria-expanded': isOn(props['aria-expanded']),
    'aria-selected': selected === 'mixed' ? true : isOn(selected),
    'aria-valuemax': number(props['aria-valuemax']),
    'aria-valuemin': number(props['aria-valuemin']),
    'aria-valuenow': number(props['aria-valuenow']),
    'aria-valuetext': props['aria-valuetext'],
  });
}

/** The props that were given: one that is undefined would undo what stands before it. */
export function given<Props extends object>(props: Props): Props {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as Props;
}

/** The props that View, Text, Pressable and Image all take. */
export type SharedProps = AccessibilityProps & Pick<ViewProps, 'id' | 'testID' | 'onLayout' | 'onFocus' | 'onBlur' | 'onTouchStart' | 'onTouchMove' | 'onTouchEnd' | 'onTouchCancel'> & Pick<TextProps, 'style'>;

/** The `hidden` attribute: nothing is left of the element, whatever else its style says. */
export function unlessHidden<Style>(style: Style, hidden: ElementAttributes['hidden']): Style | (Style | { display: 'none' })[] {
  return hidden ? [style, { display: 'none' }] : style;
}

/** What every element takes: its name and state, its id, its style, and the events of a finger on it. */
export function viewProps(props: ElementAttributes): SharedProps {
  return {
    ...accessibility(props),
    ...given({
      id: props.id,
      style: unlessHidden(props.style, props.hidden),
      onLayout: props.onLayout,
      onFocus: focus('focus', props.onFocus),
      onBlur: focus('blur', props.onBlur),
      onTouchStart: each(
        pointer('pointerenter', props.onPointerEnter),
        pointer('pointerdown', props.onPointerDown),
        touch('touchstart', props.onTouchStart),
        pointer('mouseenter', props.onMouseEnter),
        pointer('mousedown', props.onMouseDown),
      ),
      onTouchMove: each(pointer('pointermove', props.onPointerMove), touch('touchmove', props.onTouchMove), pointer('mousemove', props.onMouseMove)),
      onTouchEnd: each(
        pointer('pointerup', props.onPointerUp),
        touch('touchend', props.onTouchEnd),
        pointer('mouseup', props.onMouseUp),
        pointer('pointerleave', props.onPointerLeave),
        pointer('mouseleave', props.onMouseLeave),
      ),
      onTouchCancel: each(
        pointer('pointercancel', props.onPointerCancel),
        touch('touchcancel', props.onTouchCancel),
        pointer('pointerleave', props.onPointerLeave),
        pointer('mouseleave', props.onMouseLeave),
      ),
    }),
  };
}

/** `viewProps` for a box that scrolls. */
export function scrollProps(props: ElementAttributes): SharedProps & Pick<ScrollViewProps, 'onScroll' | 'scrollEventThrottle'> {
  return { ...viewProps(props), ...given({ onScroll: whenScrolled(props.onScroll), scrollEventThrottle: props.onScroll ? 16 : undefined }) };
}

/** A click, a double click and a held finger, as a Pressable or a Text hears them. */
export function presses(onClick: PressHandler | undefined, props: ElementAttributes): Pick<PressableProps, 'onPress' | 'onLongPress'> {
  return given({
    onPress: props.onDoubleClick ? doublePress(props.onDoubleClick, onClick) : onClick && press(onClick),
    onLongPress: props.onContextMenu && holdPress(props.onContextMenu),
  });
}

/** The attributes of a clickable element as the props of a Pressable, children aside. */
export function pressableProps(props: ButtonAttributes): PressableProps {
  return { ...viewProps(props), ...presses(props.onClick, props), ...given({ disabled: props.disabled, onPressIn: props.onPressIn, onPressOut: props.onPressOut }) };
}

/** The attributes of an element that is text as the props of a Text. */
export function textProps(props: ElementAttributes): TextProps {
  return { ...accessibility(props), ...presses(props.onClick, props), ...given({ id: props.id, style: unlessHidden(props.style, props.hidden), children: props.children }) };
}

const length = (value: number | string | undefined): number | undefined => {
  const size = typeof value === 'string' ? Number.parseFloat(value) : value;
  return size === undefined || Number.isNaN(size) ? undefined : size;
};

/** The attributes of an `<img>` as the props of an Image. */
export function imageProps(props: ImageAttributes): ImageProps {
  const { style, ...shared } = viewProps(props);
  return {
    ...shared,
    ...given({
      src: props.src,
      srcSet: props.srcSet,
      alt: props.alt,
      width: length(props.width),
      height: length(props.height),
      crossOrigin: props.crossOrigin === '' ? 'anonymous' : props.crossOrigin,
      referrerPolicy: props.referrerPolicy,
    }),
    ...given({ style: style as ImageProps['style'] }),
  };
}
