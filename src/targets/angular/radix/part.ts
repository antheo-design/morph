import * as t from '@babel/types';
import type { RadixPartMap } from '../../../ir/radix.js';

/**
 * A Radix part on Angular. `@radix-ng/primitives` is directive-based: the directive sits on the element Radix renders
 * (`<button rdxToggle>`), its inputs take Radix's props and its outputs Radix's callbacks. radix-ng is a port of Base UI,
 * not of Radix: it sets Base UI's data attributes (`data-pressed`, `data-checked`, `data-open`) and never Radix's
 * `data-state`, which shadcn's classes select on (`data-[state=on]:bg-accent`), so each part says how its `data-state`
 * reads from the directive's public state, and the element is given it.
 */

/**
 * The value types a mapped prop or a callback's payload may have (a wrapper's new input is typed from it); `style` is
 * React's style object (the emitter types a `style` input itself).
 */
export type NgValueType = 'boolean' | 'boolean | indeterminate' | 'string' | 'string[]' | 'string | string[]' | 'number' | 'number[]' | 'number | null' | 'style' | readonly string[];

/** A radix-ng directive: its class, the attribute that selects it, its `exportAs` and its entry point. */
export interface NgDirective {
  /** the exported class (`RdxToggle`) */
  name: string;
  /** the attribute of its selector (`rdxToggle` for `[rdxToggle]`) */
  attribute: string;
  /** its `exportAs` (`rdxToggle`), so the template can read its state */
  exportAs: string;
  /** the package entry point that exports it (`@radix-ng/primitives/toggle`) */
  from: string;
}

/** One Radix prop the part maps: the directive's input (or, for a plain part, an attribute computed from it). */
export interface NgProp {
  /** the directive input it binds (its public name); absent on a plain part */
  input?: string;
  type: NgValueType;
  /**
   * Radix's value as the directive's input takes it, where the two differ in shape (ToggleGroup's single `value`, a
   * string, is radix-ng's `controlledValue`, a list): the value given, and the literal value the element gives another
   * prop (`literal('type')`: undefined when not given). Absent: the value as it is.
   */
  adapt?: (value: t.Expression, ctx: NgAdaptContext) => t.Expression;
  /** the prop must be written as a string literal (another prop's adapter reads it): a value is a radix-prop error */
  literal?: boolean;
  /** the directive of NgPartMap.also that takes the input (its class name); absent: the part's own directive */
  on?: string;
  /**
   * A second input the same Radix prop feeds (Checkbox's `checked`, `boolean | 'indeterminate'`, is radix-ng's
   * `controlledChecked` and `indeterminate`): its value from the prop's, or null where none is needed.
   */
  extra?: { input: string; adapt: (value: t.Expression, ctx: NgAdaptContext) => t.Expression | null };
  /**
   * An attribute the directive owns (it binds `[attr.aria-label]` from its input of that name, which would remove the
   * element's own): bound as the input where the part's element or a host-form caller gives it, never a prop a wrapper
   * declares for its rest props (those reach the element through the rest object, set after the directive's bindings).
   */
  attribute?: boolean;
}

export interface NgPartMap extends RadixPartMap {
  /** the element Radix renders for this part (`button`) */
  tag: string;
  /** the directive on it; null for a part written as Radix's own element (`plain`) */
  directive: NgDirective | null;
  /** Radix's props, by React name, with their directive input and value type */
  inputs: Readonly<Record<string, NgProp>>;
  /**
   * Radix's callbacks, by React name: the directive's output and the type of the value Radix passes (checked equal to
   * Radix's argument); `pick`: the output emits an event object and Radix's value is this member of it
   * (`onCheckedChange` emits `{ checked, eventDetails }`).
   */
  outputs: Readonly<Record<string, NgOutput>>;
  /**
   * The part's `state` reads another part's directive (`$` is it), the nearest element above it in the same template that
   * renders that Radix part (Switch.Thumb reads its Root's `checkedState()`); on a plain part, `plainAttrs` reads that
   * part's props (Progress.Indicator reads its Root's value and max).
   */
  stateFrom?: string;
  /**
   * Radix's own attributes the element is given, each an expression in terms of `$` (the directive, by its exportAs:
   * `$.pressed() ? 'on' : 'off'`) or, on a plain part, of the props (see `plainAttrs`).
   */
  state?: Readonly<Record<string, string>>;
  /**
   * A plain part (no directive): Radix's attributes computed from the props it is given (`get(name)`: the expression the
   * element gives that prop, or null), each null when Radix sets none. Written before the element's own attributes, so
   * the element's own win, as Radix spreads them last.
   */
  plainAttrs?: (get: (prop: string) => t.Expression | null, helper: (helper: NgHelper) => string) => Record<string, t.Expression>;
  /**
   * Attributes radix-ng sets that Radix does not (`data-pressed`): a class name of the module that reads one is said in a
   * radix-data warning, as it would match on Angular only.
   */
  extraAttributes?: readonly string[];
  /**
   * What radix-ng does differently when the element is given an `onClick` (its own, or a caller's through a wrapper's
   * rest props): said as a radix-behaviour warning where one is given.
   */
  clickDiffers?: string;
  /** what radix-ng's part does differently wherever it is used: said as a radix-behaviour warning at the element */
  differs?: string;
  /**
   * radix-ng's part finds this Radix part's directive through Angular's injector (ToggleGroup.Item finds its Root's
   * `rdxToggleGroup`): it must sit inside that part's element in the same template, or inside the host element of a
   * component whose root is that part in the host form (host-form.ts); anywhere else it would silently run on its own.
   */
  within?: string;
  /**
   * radix-ng mounts the part only while it is shown, through a structural directive on an `<ng-template>` around it
   * (`<ng-template rdxAccordionPanelPresence><div rdxAccordionPanel>`), as Radix's Presence mounts its content: the
   * template's directive. Such a part is never a component's host.
   */
  presence?: Omit<NgDirective, 'exportAs'>;
  /**
   * radix-ng splits the part into two elements, as Radix's popper does (Radix: a positioned wrapper `<div>` around the
   * content): the outer element's directive, which takes the Radix props named in `inputs` (side, sideOffset, align),
   * around the part's own element, which keeps the rest.
   */
  outer?: { tag: string; directive: NgDirective; inputs: Readonly<Record<string, NgProp>> };
  /**
   * Radix props of the part that are not converted, each with the measured reason: on the part's element they are a
   * radix-prop error (they are in no map); given to a component whose rest props reach the part, the same error where
   * the caller gives them.
   */
  refusedProps?: Readonly<Record<string, string>>;
  /**
   * More radix-ng directives on the same element (Checkbox: `rdxCheckboxRoot` holds the state and `rdxCheckboxButton`
   * makes the element Radix's button, role="checkbox"): written beside the part's own, or as more host directives.
   */
  also?: readonly NgDirective[];
  /**
   * The part converts only as the root of a component in the host form (its directive has no exportAs, so a template
   * cannot read its state; the host-form class injects it): anywhere else a radix-prop error.
   */
  hostOnly?: string;
  /**
   * The part only provides a value to the parts below it through the injector (Direction's Provider): children a
   * component projects into it would not see it, so there it is refused.
   */
  providesToChildren?: boolean;
  /**
   * What radix-ng's part does differently for the props an element gives it (`type`, `orientation`, `collapsible`):
   * said as radix-behaviour warnings where the part is written (its element, or where a caller writes a host-form
   * component that is it).
   */
  differencesAt?: (ctx: NgWrittenContext) => string[];
  /** Radix props radix-ng has no input for, each with why leaving it out is exact (said otherwise by differencesAt) */
  drops?: Readonly<Record<string, string>>;
  /**
   * A plain part Radix renders inside an element of its own (AspectRatio: a sizing `<div>` around the part's): the outer
   * element's tag, attributes and style, from the part's props (`get`); the part's element keeps the rest, its style
   * given by `innerStyle` from the style it is given (null: none).
   */
  wrapper?: {
    tag: string;
    attrs: Record<string, string>;
    style: (get: (prop: string) => t.Expression | null) => t.Expression;
    innerStyle: (style: t.Expression | null) => t.Expression;
  };
}

/**
 * A module function a plain part's attributes call (Radix's own computation, written once per file that needs it):
 * `helper(...)` in plainAttrs declares it in the module and returns its local name.
 */
export interface NgHelper {
  /** the name it takes when the module has no binding of that name */
  name: string;
  /** its source, given its local name */
  source: (name: string) => string;
}

/** A Radix callback as a directive output (see NgPartMap.outputs). */
export interface NgOutput {
  output: string;
  payload: NgValueType;
  pick?: string;
  /**
   * Radix's argument read from the output's event, where it depends on another prop's literal value (ToggleGroup:
   * `$event.value` for type="multiple", `$event.value[0] ?? ''` for type="single"): template code for `$event`.
   */
  event?: (ctx: NgAdaptContext) => string;
  /** with `event`: the type of what the output emits (its `pick` member, when given), which `event` turns into `payload` */
  emits?: NgValueType;
  /**
   * The Radix prop that makes the part controlled (`open`): where an element gives it, radix-ng's own write is undone by
   * `cancel` (template code, after the handler, or alone where no handler is given), so the part shows the parent's
   * value only, as Radix's controlled part does.
   */
  controlledBy?: string;
  cancel?: string;
}

/** What a part's differences may ask about the props an element gives it. */
export interface NgWrittenContext {
  /** the string literal given for a prop; undefined when none */
  literal(prop: string): string | undefined;
  /** whether a prop is given */
  given(prop: string): boolean;
  /** whether a prop is given as true (`collapsible`, `collapsible={true}`) */
  isTrue(prop: string): boolean;
}

/** What an adapter may ask about the element it adapts a value for. */
export interface NgAdaptContext {
  /** the string literal the element gives a prop; undefined when it gives none */
  literal(prop: string): string | undefined;
  /** whether a value may be undefined by React's types (true when they do not say) */
  mayBeUndefined(e: t.Expression): boolean;
  /** whether a value may be the given string by React's types (true when they do not say) */
  mayBeText(e: t.Expression, text: string): boolean;
}

/** One package's parts, by Radix part name. */
export type NgPackageMap = Readonly<Record<string, NgPartMap>>;

/** A part carried by a radix-ng directive. `asChild` is not mapped (see index.ts). */
export function ngPart(
  tag: string,
  directive: NgDirective,
  options: { inputs?: Record<string, NgProp>; outputs?: Record<string, NgOutput>; state?: Record<string, string>; stateFrom?: string; extraAttributes?: string[]; clickDiffers?: string; differs?: string; within?: string; presence?: Omit<NgDirective, 'exportAs'>; differencesAt?: NgPartMap['differencesAt']; drops?: Record<string, string>; also?: NgDirective[]; hostOnly?: string; providesToChildren?: boolean; outer?: NgPartMap['outer']; refusedProps?: Record<string, string> } = {},
): NgPartMap {
  const inputs = options.inputs ?? {};
  const outputs = options.outputs ?? {};
  return {
    from: directive.from,
    name: directive.name,
    props: { ...Object.fromEntries([...Object.keys(inputs), ...Object.keys(options.outer?.inputs ?? {})].map((k) => [k, k])), ...Object.fromEntries(Object.entries(options.drops ?? {}).map(([k, why]) => [k, { drop: true as const, why }])) },
    events: Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, v.output])),
    element: true,
    tag,
    directive,
    inputs,
    outputs,
    ...(options.state ? { state: options.state } : {}),
    ...(options.stateFrom ? { stateFrom: options.stateFrom } : {}),
    ...(options.extraAttributes ? { extraAttributes: options.extraAttributes } : {}),
    ...(options.clickDiffers ? { clickDiffers: options.clickDiffers } : {}),
    ...(options.differs ? { differs: options.differs } : {}),
    ...(options.within ? { within: options.within } : {}),
    ...(options.presence ? { presence: options.presence } : {}),
    ...(options.differencesAt ? { differencesAt: options.differencesAt } : {}),
    ...(options.drops ? { drops: options.drops } : {}),
    ...(options.also ? { also: options.also } : {}),
    ...(options.hostOnly ? { hostOnly: options.hostOnly } : {}),
    ...(options.providesToChildren ? { providesToChildren: true } : {}),
    ...(options.outer ? { outer: options.outer } : {}),
    ...(options.refusedProps ? { refusedProps: options.refusedProps } : {}),
  };
}

/** A part written as the element Radix renders, its attributes computed from its props (no radix-ng directive). */
export function plainPart(tag: string, inputs: Record<string, NgValueType>, plainAttrs: NgPartMap['plainAttrs'], extra: { stateFrom?: string; wrapper?: NgPartMap['wrapper'] } = {}): NgPartMap {
  return {
    ...(extra.stateFrom ? { stateFrom: extra.stateFrom } : {}),
    ...(extra.wrapper ? { wrapper: extra.wrapper } : {}),
    from: 'html',
    name: tag,
    props: Object.fromEntries(Object.keys(inputs).map((k) => [k, k])),
    events: {},
    element: true,
    tag,
    directive: null,
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, type]) => [k, { type }])),
    outputs: {},
    ...(plainAttrs ? { plainAttrs } : {}),
  };
}

/** The TypeScript type of a mapped value; null for a style object (typed by the emitter as React's style). */
export function ngType(type: NgValueType): t.TSType | null {
  if (type === 'style') return null;
  if (type === 'boolean') return t.tsBooleanKeyword();
  if (type === 'boolean | indeterminate') return t.tsUnionType([t.tsBooleanKeyword(), t.tsLiteralType(t.stringLiteral('indeterminate'))]);
  if (type === 'string') return t.tsStringKeyword();
  if (type === 'number') return t.tsNumberKeyword();
  // (M3: the slider core's values)
  if (type === 'number[]') return t.tsArrayType(t.tsNumberKeyword());
  if (type === 'number | null') return t.tsUnionType([t.tsNumberKeyword(), t.tsNullKeyword()]);
  if (type === 'string[]') return t.tsArrayType(t.tsStringKeyword());
  if (type === 'string | string[]') return t.tsUnionType([t.tsStringKeyword(), t.tsArrayType(t.tsStringKeyword())]);
  return t.tsUnionType(type.map((v) => t.tsLiteralType(t.stringLiteral(v))));
}
