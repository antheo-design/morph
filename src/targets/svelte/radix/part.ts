import type { RadixDrop, RadixPartMap } from '../../../ir/radix.js';

/**
 * A bits-ui part. `name` is the namespace and its member as Svelte markup writes it (`Dialog.Root`): bits-ui exports one
 * namespace per component (`import { Dialog } from 'bits-ui'`). Every part that renders an element takes the `child`
 * snippet (bits-ui's form of Radix's `asChild`), and `ref` as a bindable prop; a part without an element takes neither.
 */
export interface BitsPartMap extends RadixPartMap {
  /**
   * Radix renders this part, bits-ui has no component for it but gives what it shows to its parent's `children` snippet
   * (`Checkbox.Indicator`: the Root's `{ checked, indeterminate }`): the emitter writes the element Radix renders, inside
   * that snippet (see ./synth).
   */
  synth?: SynthPart;
  /**
   * As `synth`, for a part that may sit in more than one parent, each giving its own snippet values
   * (DropdownMenu.ItemIndicator: a CheckboxItem's `{ checked, indeterminate }`, a RadioItem's `{ checked }`), by the
   * parent's Radix part name.
   */
  synthIn?: Record<string, SynthPart>;
  /**
   * CSS custom properties Radix sets that bits-ui sets under its own name (`--radix-accordion-content-height` →
   * `--bits-accordion-content-height`): the part is given each Radix name as an alias of bits-ui's, so a class that
   * reads the Radix name (shadcn's animations) reads the same value.
   */
  cssVars?: Record<string, string>;
  /**
   * `data-*` attributes that differ on this part: one of Radix and bits-ui sets it and the other does not, or they set
   * other values. A class name of the part that reads one (`data-[state=open]:bg-accent`) is said in a diagnostic.
   */
  dataDiffers?: string[];
  /**
   * Radix's value of this part may be 'indeterminate' (`checked: boolean | 'indeterminate'`); bits-ui takes that as a
   * boolean prop of this name beside the value.
   */
  indeterminate?: string;
  /**
   * The value's type follows another prop (Accordion's `value` is a string for `type="single"`, a list for "multiple"):
   * a component that spreads its rest props onto the part cannot hold the state for its callers, who then give bits-ui
   * the value themselves (see the emitter's callers).
   */
  discriminated?: boolean;
  /** what bits-ui's part does differently from Radix's that the map cannot make up for: said as a warning where the part is used */
  differs?: string;
  /**
   * Radix renders this part as a plain element with the props it is given and nothing else (DropdownMenu.Label:
   * `<Primitive.div {...props}>`), and bits-ui has no part of that shape: the emitter writes that element.
   */
  plain?: string;
  /**
   * bits-ui's fallback of a bindable state prop other than `false` (Tabs' `value = $bindable("")`): a state the emitter
   * keeps for a wrapper starts there when no default is given, as binding `undefined` to a prop with a fallback throws.
   */
  fallbacks?: Record<string, string>;
  /**
   * Radix's Popper arrow: Radix renders its own svg (10 by 5, `display: block`) inside a positioned span and gives the
   * part's props to the svg; bits-ui's Arrow gives them to its span. The emitter writes Radix's svg, with the props, as
   * bits-ui's children, so a class that rotates or sizes the arrow (shadcn's) applies to the same element as in Radix.
   */
  radixArrow?: boolean;
  /**
   * Radix's default of a prop where bits-ui's differs (Progress.Root's `value`: Radix `null`, indeterminate; bits-ui
   * `0`), as an expression: the part is given the prop as the source resolves it (see emit: propValue), the default
   * when that is undefined, as Radix's own destructuring default does.
   */
  defaults?: Record<string, string>;
  /**
   * What bits-ui's part does differently where a prop of these names may carry a value (Progress.Root, given a value):
   * said as a radix-data warning only then, as nothing differs while the prop keeps Radix's default.
   */
  differsWith?: { props: string[]; why: string };
  /**
   * Radix's element for this part takes no focus (no tabindex), where bits-ui's has `tabindex="-1"`, which a click
   * focuses and a closing layer then returns focus to (ContextMenu.Trigger): the part is given the tabindex the source
   * gives it, else `null`, which bits-ui's props take over its own -1, so no tabindex is rendered, as in Radix.
   */
  noFocus?: boolean;
  /**
   * Inline style Radix puts on this part under the style it is given (`{ outline: 'none', ...props.style }` on a menu's
   * content), which bits-ui does not set: written first, so a style the source gives is joined after it (a static one)
   * or, through a spread, replaces it (said as a warning).
   */
  radixStyle?: string;
  /**
   * M3: the part is morph's own (radix cores, see ./cores), not bits-ui's: it takes Radix's props and callbacks under
   * their own names, so no state is bound and nothing renamed, and the namespace is imported from the cores' barrel.
   */
  core?: true;
  /** the namespace the part is read from, where it is not its package's (a part of a helper core: cores HELPER_CORES) */
  ns?: string;
}

/** A Radix part bits-ui renders through its parent's `children` snippet (see BitsPartMap.synth). */
export interface SynthPart {
  /** the element Radix renders */
  tag: string;
  /** the parent part that gives the snippet, by its Radix part name (`Root`) */
  parent: string;
  /** the snippet's parameters bits-ui gives (`checked`, `indeterminate`), checked against its declarations */
  params: string[];
  /**
   * bits-ui's parent gives no snippet values (Progress.Root): each parameter is instead the parent's prop of that name
   * as the source gives it, or Radix's default (this map's value) when it is undefined.
   */
  fromProps?: Record<string, string>;
  /** while what holds the part renders (Radix's Presence), in terms of the parameters; unset: always */
  when?: string;
  /** the attributes Radix sets on it, in terms of the parameters (`data-state`) */
  attrs: Record<string, string>;
  /** inline style Radix sets on it */
  style?: Record<string, string>;
  /** Radix sets no data-disabled on it, even when its parent is disabled (a menu's ItemIndicator) */
  noDisabled?: true;
}

interface PartOptions {
  props?: Record<string, string | RadixDrop>;
  events?: Record<string, string>;
  /** false for a part that renders no element of its own (Root, Portal, Provider) */
  element?: boolean;
  notes?: string[];
  cssVars?: Record<string, string>;
  dataDiffers?: string[];
  indeterminate?: string;
  discriminated?: boolean;
  differs?: string;
  pressFocus?: boolean;
  /** the part renders an element but bits-ui's takes no `child` snippet (ScrollArea.Viewport): Radix's asChild is refused */
  noChild?: boolean;
}

export function bitsPart(name: string, options: PartOptions = {}): BitsPartMap {
  const element = options.element ?? true;
  return {
    from: 'bits-ui',
    name,
    props: options.props ?? {},
    events: options.events ?? {},
    element,
    ...(element && !options.noChild ? { asChild: 'child' } : {}),
    ...(options.notes ? { notes: options.notes } : {}),
    ...(options.cssVars ? { cssVars: options.cssVars } : {}),
    ...(options.dataDiffers ? { dataDiffers: options.dataDiffers } : {}),
    ...(options.indeterminate ? { indeterminate: options.indeterminate } : {}),
    ...(options.discriminated ? { discriminated: true } : {}),
    ...(options.differs ? { differs: options.differs } : {}),
    ...(options.pressFocus ? { pressFocus: true } : {}),
  };
}

/**
 * Radix's controlled state as bits-ui takes it: `open` and `defaultOpen` are both bits-ui's `open` (the emitter tells
 * them apart: a controlled value is a function binding, a default a plain prop), and the change callback keeps its name.
 */
export function state(prop: string, change = `on${prop.charAt(0).toUpperCase()}${prop.slice(1)}Change`): { props: Record<string, string>; events: Record<string, string> } {
  const def = `default${prop.charAt(0).toUpperCase()}${prop.slice(1)}`;
  return { props: { [prop]: prop, [def]: prop }, events: { [change]: change } };
}

/**
 * Radix's DismissableLayer and FocusScope callbacks on a layered content (dialog, popover, menu): bits-ui spells the
 * escape key `onEscapeKeydown`, and its `onInteractOutside` is the pointer press outside (a PointerEvent), which is
 * Radix's `onPointerDownOutside`. Radix's own `onInteractOutside` (a press or a focus outside) has no single
 * counterpart and stays unmapped.
 */
export const LAYER_EVENTS: Record<string, string> = {
  onEscapeKeyDown: 'onEscapeKeydown',
  onPointerDownOutside: 'onInteractOutside',
  onFocusOutside: 'onFocusOutside',
  onOpenAutoFocus: 'onOpenAutoFocus',
  onCloseAutoFocus: 'onCloseAutoFocus',
};

/** Radix's Popper placement props, which bits-ui's floating contents take under the same names. */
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
  updatePositionStrategy: 'updatePositionStrategy',
};

/**
 * Radix's menu ItemIndicator (DropdownMenu, ContextMenu, Menubar): bits-ui has no such part, its CheckboxItem gives
 * `{ checked, indeterminate }` and its RadioItem `{ checked }` to the item's `children` snippet. The emitter writes
 * Radix's span there, as Radix renders it: while the item is checked (or the checkbox indeterminate), with data-state
 * and no data-disabled.
 */
export function menuItemIndicator(ns: string): BitsPartMap {
  return {
    ...bitsPart(`${ns}.CheckboxItem`, { props: { forceMount: 'forceMount' } }),
    synthIn: {
      CheckboxItem: { tag: 'span', parent: 'CheckboxItem', params: ['checked', 'indeterminate'], when: 'indeterminate || checked', attrs: { 'data-state': "indeterminate ? 'indeterminate' : checked ? 'checked' : 'unchecked'" }, noDisabled: true },
      RadioItem: { tag: 'span', parent: 'RadioItem', params: ['checked'], when: 'checked', attrs: { 'data-state': "checked ? 'checked' : 'unchecked'" }, noDisabled: true },
    },
  };
}

/** A Radix Portal: its `container` is bits-ui's `to` (an element or a selector). */
export function portal(ns: string): BitsPartMap {
  return bitsPart(`${ns}.Portal`, { element: false, props: { container: 'to' } });
}

/**
 * The CSS custom properties Radix's Popper sets on a floating content (`--radix-select-content-transform-origin`, the
 * available sizes, the trigger's size), by bits-ui's one set of names for every floating content: shadcn reads them.
 */
export function popperVars(radix: string): Record<string, string> {
  return {
    [`--radix-${radix}-content-transform-origin`]: '--bits-floating-transform-origin',
    [`--radix-${radix}-content-available-width`]: '--bits-floating-available-width',
    [`--radix-${radix}-content-available-height`]: '--bits-floating-available-height',
    [`--radix-${radix}-trigger-width`]: '--bits-floating-anchor-width',
    [`--radix-${radix}-trigger-height`]: '--bits-floating-anchor-height',
  };
}
