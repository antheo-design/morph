import { cloneElement, createElement, type ReactElement, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, Text, TextInput, View, type GestureResponderEvent, type HostInstance, type NativeSyntheticEvent } from 'react-native';
import { holdBack, holdPress, keyEvent, press, syntheticEvent, withFields, type PressHandler } from './element-events';
import { each } from './element-pointer';
import { given, viewProps } from './element-props';
import type { ElementAttributes } from './element-types';
import { isAround, resolved, type PartProps } from './lib-part';
import { IDLE, onSide, type PartState } from './lib-state';
import type { Side } from './lib-place';
import { before, prevented, refsOf } from './sdk-merge';
import { page, PageEvent, sendIn, sendOut, TOUCH_EVENTS, view, type PageElement } from './sdk-page';
import { Content } from './text-content';
import { ScopedText, TextScope } from './text-scope';

/** How a part's props reach the element it is drawn as: by their names on the web, or by those of React Native. */

type Props = Record<string, unknown>;

const HOSTS: ReadonlySet<unknown> = new Set([Pressable, Text, View, TextInput, ScrollView, Image, ScopedText]);

/** An element of React Native itself, also one that Reanimated moves: it takes React Native's names, where a component takes the web's. */
export function isHost(type: unknown): boolean {
  const name = (type as { displayName?: unknown } | null)?.displayName;
  return HOSTS.has(type) || (typeof name === 'string' && name.startsWith('AnimatedComponent('));
}

/** An element that words stand in as they are. */
const isWords = (type: unknown): boolean => type === Text || type === ScopedText || /Text\)$/.test((type as { displayName?: string } | null)?.displayName ?? '');

/** What a part is in, and each of its attributes by the name a style asks for it with: `dataCopied`, `dataStatusFailed`. */
export type SaidState = PartState & { readonly [attribute: `data${string}` | `aria${string}`]: boolean };

const asName = (words: string): string => words.replace(/[^\w]+(\w?)/g, (_, letter: string) => letter.toUpperCase());

function attributesOf(web: Props): Record<string, boolean> {
  const all: Record<string, boolean> = {};
  for (const [name, value] of Object.entries(web)) {
    if (!/^(?:data|aria)-/.test(name) || value === undefined || value === null) continue;
    all[asName(name)] = true;
    all[asName(`${name}-${String(value as string)}`)] = true;
  }
  return all;
}

/** What the attributes of a part say it is in: `data-state="open"`, `data-open`, `aria-checked`. */
export function stateOf(web: Props): SaidState {
  const word = web['data-state'];
  const is = (state: string): boolean => word === state || (web[`data-${state}`] !== undefined && web[`data-${state}`] !== 'false' && web[`data-${state}`] !== false);
  const direction = web['data-orientation'] ?? web['aria-orientation'];
  const side = web['data-side'];
  return {
    ...IDLE, ...attributesOf(web), ...(typeof side === 'string' ? onSide(side as Side) : null),
    open: is('open'), checked: is('checked'), indeterminate: is('indeterminate'), active: is('active'), on: is('on') || is('pressed'), highlighted: is('highlighted'), selected: is('selected'),
    disabled: web.disabled === true || is('disabled'), horizontal: direction === 'horizontal', vertical: direction === 'vertical',
  };
}

const asks = (style: unknown): boolean => typeof style === 'function' || (Array.isArray(style) && style.some(asks));

/** A part's style for the state it is in. Only what a finger presses can be told that it is `pressed`. */
export function finished(style: unknown, state: Props, options: { el?: PageElement; isPressed?: boolean } = {}): Props {
  const written = options.el && [...options.el.style.declared].flatMap(([name, value]) => declaration(name, value));
  const own = written?.length ? Object.fromEntries(written) : null;
  if (style === undefined && !own) return {};
  const now = state as unknown as PartState;
  const at = (pressed: boolean): unknown => {
    const said = resolved(style as PartProps['style'], { ...now, pressed });
    return own ? [said, own] : said;
  };
  return { style: options.isPressed && asks(style) ? ({ pressed }: { pressed: boolean }) => at(pressed) : at(false) };
}

const UNITS = /^-?\d*\.?\d+(?:px)?$/;
/** One declaration of CSS as React Native has it. What needs a style sheet (a variable, `calc()`) says nothing here. */
export function declaration(name: string, value: string): [string, unknown][] {
  if (name.startsWith('--') || /\b(?:var|calc|min|max|clamp|env)\(/.test(value)) return [];
  const property = name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
  return [[property, UNITS.test(value) ? Number.parseFloat(value) : value]];
}

/** The words inside an element take its text style. */
export function textAround(element: ReactElement, textStyle: unknown, state: Props): ReactElement {
  if (textStyle === undefined) return element;
  return <TextScope style={resolved(textStyle as PartProps['textStyle'], state as unknown as PartState)}>{element}</TextScope>;
}

/** Presses that code made, which no finger came down for. */
const byCode = new WeakSet<object>();

/** A press as React Native tells it, for `el.click()`. */
function pressBy(node: HostInstance): GestureResponderEvent {
  let isPrevented = false;
  let isStopped = false;
  const nativeEvent = { pageX: 0, pageY: 0, locationX: 0, locationY: 0, timestamp: Date.now(), touches: [], changedTouches: [], identifier: '0', target: node };
  byCode.add(nativeEvent);
  return {
    nativeEvent, currentTarget: node, target: node, timeStamp: nativeEvent.timestamp,
    preventDefault: () => void (isPrevented = true),
    stopPropagation: () => void (isStopped = true),
    isDefaultPrevented: () => isPrevented,
    isPropagationStopped: () => isStopped,
    persist: () => {},
  } as unknown as GestureResponderEvent;
}

type OnPress = (event: GestureResponderEvent) => void;

/** A press on a part: the listeners code added, the element's own handler, the part's, those of the elements around, and what listens to the document, in the order a page runs them. */
function pressing(el: () => PageElement | undefined, theirs: OnPress | undefined, onClick: PressHandler | undefined): OnPress {
  return (native) => {
    const at = el() ?? null;
    const { nativeEvent } = native;
    const isCode = byCode.has(nativeEvent);
    const { pageX: clientX, pageY: clientY } = nativeEvent;
    const source = (detail: number): object => ({ clientX, clientY, button: 0, detail, pointerType: 'touch', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: () => native.preventDefault(), stopPropagation: () => native.stopPropagation() });
    const wasDown = !isCode && page.tookTouch();
    const isTold = !isCode && page.tookLift(nativeEvent.timestamp);
    if (!isCode && !isTold && view.listens('pointerdown', 'pointerup')) {
      for (const type of wasDown ? ['pointerup'] : ['pointerdown', 'pointerup']) {
        const event = new PageEvent(type, at, source(0));
        sendIn(event, page);
        sendOut(event);
      }
    }
    const event = new PageEvent('click', at, source(isCode ? 0 : 1));
    sendIn(event, at, isTold);
    if (event.isStopped) return;
    const goUp = holdBack(native);
    theirs?.(native);
    if (onClick && !prevented(native)) press(onClick)(native);
    goUp();
    if (!isTold && !native.isPropagationStopped()) sendOut(event);
  };
}

/** What `el.click()` does for a part that is drawn by a component: what a press on that does, as far as its props say. */
export function pressWeb(el: PageElement | undefined, onClick: unknown): void {
  if (!el) return;
  const { click } = el.node as { click?: () => void };
  if (click) click.call(el.node);
  else pressing(() => el, undefined, onClick as PressHandler | undefined)(pressBy(el.node));
}

/** The attributes of an element of React Native by their names on the web, for code that reads them. */
export function onPage({ testID, editable, onPress: _press, onLongPress: _long, children: _inside, style: _style, ref: _ref, ...props }: Props): Props {
  return given({ ...props, 'data-testid': testID, disabled: props.disabled ?? (editable === false ? true : undefined) });
}

const BOTH = ['onFocus', 'onBlur', 'onTouchStart', 'onTouchMove', 'onTouchEnd', 'onTouchCancel'];

/** Touches as listeners that code added hear them. Each element is told of a touch by itself, so they do not go further up. */
function touchesFor(el: PageElement): Props {
  return Object.fromEntries(Object.entries(TOUCH_EVENTS).map(([name, types]) => [name, ({ nativeEvent: touch }: GestureResponderEvent) => {
    const source = { clientX: touch.pageX, clientY: touch.pageY, pageX: touch.pageX, pageY: touch.pageY, offsetX: touch.locationX, offsetY: touch.locationY, pointerId: Number(touch.identifier) + 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: /End|Cancel/.test(name) ? 0 : 1 };
    for (const type of types) el.hear(new PageEvent(type, el, source), false);
  }]));
}

/** An element of React Native with a part's props on it: its own win, and of two handlers its own runs first. */
export function onHost(element: ReactElement<Props>, web: Props, el: () => PageElement | undefined): { element: ReactElement; press: () => void } {
  if (isAround(element.type)) {
    const inside = onHost(element.props.children as ReactElement<Props>, web, el);
    return { element: cloneElement(element, undefined, inside.element), press: inside.press };
  }
  const theirs = element.props;
  const { onClick, onDoubleClick, onContextMenu, onKeyDown, onKeyUp, onChange, onSubmit: _submit, style, ref, children, hidden, disabled, ...rest } = web;
  const drawn = el();
  const own: Props = viewProps(rest as ElementAttributes) as Props;
  const touched = drawn?.hearsTouches ? touchesFor(drawn) : null;
  const props: Props = { ...own, ...given(theirs) };
  for (const name of BOTH) {
    const both = each(touched?.[name] as OnPress | undefined, before(theirs[name], own[name]) as OnPress | undefined);
    if (both) props[name] = both;
  }
  // an element that was given no words of its own takes the part's, and only a Text can hold them bare
  if (children !== undefined && theirs.children === undefined) props.children = isWords(element.type) ? children : <Content>{children as ReactNode}</Content>;
  if (ref) props.ref = refsOf(ref as never, theirs.ref as never);
  if (style !== undefined || hidden) props.style = styled(style, theirs.style, !!hidden);

  const isField = element.type === TextInput;
  if (disabled !== undefined && theirs.disabled === undefined) {
    if (isField) props.editable = !disabled && theirs.editable !== false;
    else if (element.type === Pressable) props.disabled = disabled;
    else props['aria-disabled'] = !!disabled;
  }
  const clicked = (onDoubleClick ? before(onClick, onDoubleClick) : onClick) as PressHandler | undefined;
  // a Pressable keeps a press to itself, also when nothing on it hears it: those around it are told
  const pressed = theirs.onPress || clicked || element.type === Pressable ? pressing(el, theirs.onPress as OnPress | undefined, clicked) : undefined;
  const held = onContextMenu ? before(theirs.onLongPress, holdPress(onContextMenu as PressHandler)) : undefined;
  if (held) props.onLongPress = held;
  if (pressed) props.onPress = pressed;
  if (isField) Object.assign(props, given(typed(theirs, { onKeyDown, onKeyUp, onChange })));

  const act = (): void => {
    const node = el()?.node;
    if (!node || props.disabled || props.editable === false) return;
    if (pressed) pressed(pressBy(node));
    if (isField) (node as { focus?(): void }).focus?.();
  };
  // a View does not hear a press; what is drawn is the same, and a screen reader still goes to what is inside it
  if ((pressed && !theirs.onPress) || held) {
    if (element.type === View) return { element: createElement(Pressable, { accessible: false, ...props, key: element.key }), press: act };
    if (element.type !== Pressable && element.type !== Text && element.type !== ScopedText && !isField && !/Pressable|Text/.test(String((element.type as { displayName?: string }).displayName))) {
      Object.assign(props, { onStartShouldSetResponder: () => true, onResponderRelease: pressed });
      delete props.onPress;
    }
  }
  return { element: cloneElement(element, props), press: act };
}

/** The part's style under the element's own, also where that asks whether it is pressed. */
function styled(under: unknown, over: unknown, isHidden: boolean): unknown {
  const gone = isHidden ? { display: 'none' } : null;
  if (typeof under !== 'function' && typeof over !== 'function') return [under, over, gone];
  const at = (style: unknown, state: unknown): unknown => (typeof style === 'function' ? (style as (state: unknown) => unknown)(state) : style);
  return (state: unknown) => [at(under, state), at(over, state), gone];
}

type Handler = ((event: object) => void) | undefined;

/** Keys and changes of a text field, for a part that hears them. A handler for the return key decides before the form is sent. */
function typed(theirs: Props, web: Props): Props {
  const { onKeyDown, onKeyUp, onChange } = web as Record<string, Handler>;
  const key = (name: string, native: NativeSyntheticEvent<object>): boolean => {
    const target = native.currentTarget as unknown as HostInstance;
    const down = keyEvent('keydown', name, target, native.nativeEvent);
    onKeyDown?.(down);
    onKeyUp?.(keyEvent('keyup', name, target, native.nativeEvent));
    return !down.defaultPrevented;
  };
  const out: Props = {};
  if (onKeyDown || onKeyUp) {
    out.onKeyPress = (native: NativeSyntheticEvent<{ key: string }>) => {
      (theirs.onKeyPress as Handler)?.(native);
      // the return key of a single line comes as onSubmitEditing
      if (native.nativeEvent.key !== 'Enter' || theirs.multiline) key(native.nativeEvent.key, native);
    };
    if (!theirs.multiline) {
      out.onSubmitEditing = (native: NativeSyntheticEvent<object>) => {
        if (key('Enter', native)) (theirs.onSubmitEditing as Handler)?.(native);
      };
      out.submitBehavior = theirs.submitBehavior ?? 'submit';
    }
  }
  if (onChange) {
    out.onChange = (native: NativeSyntheticEvent<{ text: string }>) => {
      (theirs.onChange as Handler)?.(native);
      const target = { value: native.nativeEvent.text };
      onChange(withFields(syntheticEvent('change', target, native.nativeEvent), {}));
    };
  }
  return out;
}
