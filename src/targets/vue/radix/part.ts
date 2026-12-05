import type { RadixDrop, RadixPartMap } from '../../../ir/radix.js';

/** A reka-ui part. */
export interface RekaPartMap extends RadixPartMap {
  /** what reka-ui's part does differently from Radix's that the map cannot make up for: said as a warning where the part is used */
  differs?: string;
  /** reka-ui's props type of the part where it is not `${name}Props` (AlertDialogRoot: `AlertDialogProps`) */
  propsType?: string;
  /**
   * Radix's element for this part takes no focus (no tabindex), where reka-ui's renders `tabindex="0"` unless a
   * tabindex is given (ScrollAreaViewport), so a click inside focuses it and shows a focus ring Radix does not: the part
   * is given `:tabindex="undefined"` when the source gives it none and spreads nothing onto it.
   */
  noFocus?: boolean;
}

/** One package's parts, by Radix part name. */
export type PackageMap = Readonly<Record<string, RekaPartMap>>;

interface PartOptions {
  props?: Record<string, string | RadixDrop>;
  events?: Record<string, string>;
  /** false for a part that renders no element of its own (Root, Portal, Provider) */
  element?: boolean;
  notes?: string[];
  pressFocus?: boolean;
  definedPayload?: string[];
  differs?: string;
  propsType?: string;
  /** the part renders an element but reka-ui's takes no `as-child` (MenubarRoot): Radix's asChild on it is refused */
  noAsChild?: boolean;
}

/**
 * A reka-ui part. Every part that renders an element takes `as-child` (reka's Primitive), as every Radix part that
 * renders one takes `asChild`; a part without an element takes neither.
 */
export function rekaPart(name: string, options: PartOptions = {}): RekaPartMap {
  const element = options.element ?? true;
  return {
    from: 'reka-ui',
    name,
    props: options.props ?? {},
    events: options.events ?? {},
    element,
    ...(element && !options.noAsChild ? { asChild: 'as-child' } : {}),
    ...(options.notes ? { notes: options.notes } : {}),
    ...(options.pressFocus ? { pressFocus: true } : {}),
    ...(options.definedPayload ? { definedPayload: options.definedPayload } : {}),
    ...(options.differs ? { differs: options.differs } : {}),
    ...(options.propsType ? { propsType: options.propsType } : {}),
  };
}

/** Radix's DismissableLayer and FocusScope callbacks, which reka's layered contents emit under the same names. */
export const LAYER_EVENTS: Record<string, string> = {
  onEscapeKeyDown: 'escapeKeyDown',
  onPointerDownOutside: 'pointerDownOutside',
  onFocusOutside: 'focusOutside',
  onInteractOutside: 'interactOutside',
  onOpenAutoFocus: 'openAutoFocus',
  onCloseAutoFocus: 'closeAutoFocus',
};

/** Radix's Popper placement props, which reka's floating contents take under the same names. */
export const POPPER_PROPS: Record<string, string> = {
  side: 'side',
  sideOffset: 'sideOffset',
  align: 'align',
  alignOffset: 'alignOffset',
  avoidCollisions: 'avoidCollisions',
  collisionBoundary: 'collisionBoundary',
  collisionPadding: 'collisionPadding',
  arrowPadding: 'arrowPadding',
  sticky: 'sticky',
  hideWhenDetached: 'hideWhenDetached',
};

/** A Radix Portal: its `container` is reka's `to` (an element or a selector), `forceMount` the same. */
export function portal(name: string): RekaPartMap {
  return rekaPart(name, { element: false, props: { container: 'to', forceMount: 'forceMount' } });
}
