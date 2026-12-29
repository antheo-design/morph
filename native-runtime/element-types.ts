import type { AriaAttributes, ReactNode, Ref } from 'react';
import type { HostInstance, ImageStyle, PressableProps, ViewProps, StyleProp, TextStyle } from 'react-native';
import type { EventHandler, FocusEvent, KeyEvent, PressHandler, SyntheticEvent, UIEvent } from './element-events';
import type { PointerHandler, TouchHandler } from './element-pointer';

/**
 * The attributes a converted component takes for its element. They keep their React names (`onClick`, `className`), so
 * the components that use it stay as they were; what a phone never sends or shows is said beside it.
 */
export interface ElementAttributes extends AriaAttributes {
  children?: ReactNode;
  className?: string;
  /** a box's text style reaches the text inside it, as on the web */
  style?: StyleProp<TextStyle>;
  id?: string;
  role?: string;
  /** read out as a hint */
  title?: string;
  hidden?: boolean;
  lang?: string;
  dir?: 'ltr' | 'rtl' | 'auto';
  onClick?: PressHandler;
  onDoubleClick?: PressHandler;
  /** a long press */
  onContextMenu?: PressHandler;
  /** when a finger comes and goes, for a look that has `:active` */
  onPressIn?: PressableProps['onPressIn'];
  onPressOut?: PressableProps['onPressOut'];
  /** how large it is, for a style that is a share of it (`cqw`) */
  onLayout?: ViewProps['onLayout'];
  onPointerDown?: PointerHandler;
  onPointerMove?: PointerHandler;
  onPointerUp?: PointerHandler;
  onPointerCancel?: PointerHandler;
  onMouseDown?: PointerHandler;
  onMouseMove?: PointerHandler;
  onMouseUp?: PointerHandler;
  onTouchStart?: TouchHandler;
  onTouchMove?: TouchHandler;
  onTouchEnd?: TouchHandler;
  onTouchCancel?: TouchHandler;
  /** a finger has no hover: these run while it is on the element */
  onPointerEnter?: PointerHandler;
  onPointerLeave?: PointerHandler;
  onMouseEnter?: PointerHandler;
  onMouseLeave?: PointerHandler;
  onFocus?: EventHandler<FocusEvent>;
  onBlur?: EventHandler<FocusEvent>;
  /** only a text field sends keys on a phone */
  onKeyDown?: EventHandler<KeyEvent>;
  onKeyUp?: EventHandler<KeyEvent>;
  onScroll?: EventHandler<UIEvent>;
  /** the order of the Tab key, which a phone does not have */
  tabIndex?: number;
  draggable?: boolean;
  /** what tests find it by: its `testID` */
  'data-testid'?: string;
  [data: `data-${string}`]: unknown;
}

/** Written as a method, so that a function that asks for the `FormEntries` it is given is one too. */
type FormAction = { act(data: FormData): unknown }['act'];

export interface ButtonAttributes extends ElementAttributes {
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  name?: string;
  value?: string | number | readonly string[];
  autoFocus?: boolean;
  /** the id of the form it sends, when that is not the one around it */
  form?: string;
  /** what it does with the form's fields instead of the form's own `action` */
  formAction?: string | FormAction;
  /** it sends the form as it is, also with fields that are not right */
  formNoValidate?: boolean;
}

/** A ref to an element that has more than a view has. One that only asks for the view is given the same. */
export type RefTo<Element extends HostInstance> = Ref<Element> | { current: HostInstance | null };

/** What a ref to a button gives, when code presses it: `ref.current.click()`. */
export interface ButtonElement extends HostInstance {
  click(): void;
}

export interface LinkAttributes extends ElementAttributes {
  href?: string;
  target?: string;
  rel?: string;
  download?: unknown;
}

export interface ImageAttributes extends Omit<ElementAttributes, 'children' | 'style'> {
  style?: StyleProp<TextStyle & Pick<ImageStyle, 'objectFit' | 'resizeMode'>>;
  src?: string;
  srcSet?: string;
  alt?: string;
  width?: number | string;
  height?: number | string;
  sizes?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'async' | 'auto' | 'sync';
  crossOrigin?: 'anonymous' | 'use-credentials' | '';
  referrerPolicy?: 'no-referrer' | 'no-referrer-when-downgrade' | 'origin' | 'origin-when-cross-origin' | 'same-origin' | 'strict-origin' | 'strict-origin-when-cross-origin' | 'unsafe-url';
  onLoad?: EventHandler<SyntheticEvent<ImageElement>>;
  onError?: EventHandler<SyntheticEvent<ImageElement>>;
}

/** What a ref to a picture gives, and `event.currentTarget` once it has loaded. */
export interface ImageElement extends HostInstance {
  /** its own size, 0 until it has loaded */
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  /** it has loaded, or could not */
  readonly complete: boolean;
}

/** A table's cell. */
export interface CellAttributes extends ElementAttributes {
  colSpan?: number;
  rowSpan?: number;
  scope?: string;
  headers?: string;
}

/** The attributes of an element together with its ref, which React 19 passes as a prop. */
export type WithRef<Attributes, Instance = HostInstance> = Attributes & { ref?: Ref<Instance> };
