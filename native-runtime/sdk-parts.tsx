import type { OptionsOf, Primitive, PropsOf, SlotName, StateOf, TypesOf } from '@ui-sdk/core';
import { attrs, commit, handlers, keep, partState, present, ref as bindingOf, release, renderVersion, runBindWrites, sameSlotState, sameValue, schemaOf, selectedKeys, subscribe, takeOwnId, unwatched, yieldToAuthor } from '@ui-sdk/core/renderer';
import { cloneElement, createContext, isValidElement, use, useCallback, useEffect, useId, useInsertionEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type Context, type ElementType, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Pressable, type HostInstance, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Element } from './element-any';
import { hearAsPart, type PressHandler } from './element-events';
import type { ButtonAttributes } from './element-types';
import { resolved, within, type PartProps } from './lib-part';
import { useTold } from './lib-state';
import { declaration, finished, isHost, onHost, onPage, pressWeb, stateOf, textAround, type SaidState } from './sdk-draw';
import { each } from './element-pointer';
import { before, mergeProps, prevented, refsOf, type RenderProp } from './sdk-merge';
import { asProp, elementOf, onThePage, page, PageEvent, soon, type Drawn, type PageElement } from './sdk-page';
import { Outside, useLayer } from './sdk-layer';

/**
 * UI SDK's parts (`@ui-sdk/react/primitive`) on a phone. The behaviour is `@ui-sdk/core`, as it is on the web: it holds
 * the state, says what each part is and hears its events. What is here renders it: a part is a native element, its
 * attributes are accessibility and style, and the events of the phone reach it as those of a page.
 */

export { mergeProps } from './sdk-merge';
export type { RenderProp } from './sdk-merge';

type Props = Record<string, unknown>;
type Instance = ReturnType<Primitive>;
type Part = Parameters<typeof attrs>[0];
type State = object;

export interface PrimitiveHandle<P extends Primitive> {
  /** the primitive it is an instance of */
  primitive: P;
  instance: ReturnType<P>;
  /** the state this render shows */
  readonly state: TypesOf<P>['state'];
  /** the methods its definition gives */
  readonly api: TypesOf<P>['api'];
}
type Handle = PrimitiveHandle<Primitive>;

/** Options that were rendered and are not handed to the instance yet: what it shows with them. */
interface Preview {
  options: Props;
  /** the state it was worked out from */
  base: State;
  state: State | undefined;
  isHanded: boolean;
  /** parts that are drawn with it already, and need not hear of it again */
  drawn: Set<object>;
}

const previews = new WeakMap<object, Preview>();
/** The options each instance was made with: the first render hands over nothing new. */
const madeWith = new WeakMap<object, object>();
let handing: Preview | undefined;

/** What the primitive shows in this render: that of options React has not committed yet is a preview. */
function stateIn(handle: Handle): State {
  const { instance } = handle;
  const now = instance.get() as State;
  const preview = previews.get(handle);
  if (!preview || preview.isHanded) return now;
  if (preview.base !== now) Object.assign(preview, { base: now, state: instance.preview(preview.options as never) });
  return preview.state ?? now;
}

function readIn<T>(handle: Handle, read: (state: State) => T, around?: Record<string, object>): T {
  const state = stateIn(handle);
  if (state === handle.instance.get() && !around) return read(state);
  return handle.instance.view(state as never, () => read(state), around as never) as T;
}

/** What the state of an instance says of the options it had by default, for one that is made anew. */
function carried(primitive: Primitive, instance: Instance, options: Props): Props {
  const known = schemaOf(primitive).options;
  const out: Props = {};
  for (const [key, value] of Object.entries(instance.get())) {
    const start = `default${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    if (start in known && options[key] === undefined) out[start] = value;
  }
  return out;
}

/**
 * An instance of a primitive that lives as long as the component. What its owner holds (`open`, `value`) shows in the
 * render that sets it, and is handed over when React has committed that.
 */
export function usePrimitive<P extends Primitive>(primitive: P, options: OptionsOf<P>): PrimitiveHandle<P> {
  const given = options as Props;
  const id = `ui-sdk-${useId()}`;
  const make = (from: Props = {}): Instance => onThePage(() => unwatched(() => primitive({ ...given, ...from, controller: undefined, id } as never)));
  const [instance, setInstance] = useState(() => {
    const made = make();
    if (!made.derives || !made.preview({ ...given, id } as never)) madeWith.set(made, options);
    return made;
  });
  // what it does outside itself starts and stops with the component
  useLayoutEffect(() => onThePage(() => keep(instance)), [instance]);

  const isFirst = madeWith.get(instance) === options;
  const next = isFirst ? null : { ...given, id };
  const shown = next && (instance.preview(next as never) as State | undefined);
  const preview: Preview | undefined = next && shown ? { options: next, base: instance.get() as State, state: shown, isHanded: false, drawn: new Set() } : undefined;
  useLayoutEffect(() => {
    madeWith.delete(instance);
    if (isFirst && given.controller === undefined) return;
    if (preview) preview.isHanded = true;
    const outer = handing;
    handing = preview;
    try {
      instance.setOptions((next ?? { ...given, id }) as never);
    } finally {
      handing = outer;
    }
  });

  const life = useRef({ mounted: 0, isGone: false });
  useEffect(() => {
    const own = life.current;
    own.mounted++;
    if (own.isGone) {
      own.isGone = false;
      setInstance(make(carried(primitive, instance, given)));
    }
    return () => {
      own.mounted--;
      // React runs effects twice while developing: only a component that does not come back is gone
      soon(() => {
        if (own.mounted || own.isGone) return;
        own.isGone = true;
        release(instance);
        instance.destroy();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance]);
  useEffect(() => onThePage(runBindWrites));

  const steady = useMemo(() => handleOf(primitive, instance), [primitive, instance]);
  if (!preview) return steady as unknown as PrimitiveHandle<P>;
  // the parts of a preview are drawn again, so they are given another handle
  const passing = handleOf(primitive, instance);
  previews.set(passing, preview);
  return passing as unknown as PrimitiveHandle<P>;
}

function handleOf(primitive: Primitive, instance: Instance): Handle {
  const handle = {
    primitive,
    instance,
    get state() {
      return stateIn(handle as Handle);
    },
    get api() {
      return instance.api;
    },
  };
  return handle as Handle;
}

interface Scope {
  handle: Handle;
  /** the props of the parts around, by slot, which those inside may ask for */
  around: Record<string, Props>;
  shown?: Record<string, Props>;
}

interface Shared {
  context: Context<Scope | null>;
  /** slots whose props others ask for */
  gives: Set<string>;
  /** slots whose key is a value of any kind */
  keyed: Set<string>;
}

const shares = new WeakMap<Primitive, Shared>();
function sharedOf(primitive: Primitive): Shared {
  let shared = shares.get(primitive);
  if (!shared) shares.set(primitive, (shared = { context: createContext<Scope | null>(null), gives: new Set(), keyed: new Set() }));
  return shared;
}

const bases = new WeakMap<Handle, Scope>();
function baseOf(handle: Handle): Scope {
  let scope = bases.get(handle);
  if (!scope) bases.set(handle, (scope = { handle, around: {} }));
  return scope;
}

/** What a part renders: the attributes, what its `render` may ask of its state, and whether it is there at all. */
interface Shown {
  handle: Handle;
  around: Record<string, Props> | undefined;
  props: Props;
  state: State;
  own: Props;
  attrs: Record<string, string | undefined>;
  isThere: boolean;
  version: number;
}

const none = Object.freeze({});
/** Parts of an instance that ask again when the props of one of them changed. */
const askers = new WeakMap<object, Set<() => void>>();
/** The props a part was rendered with, for its binding, which comes before the effect that commits them. */
const rendered = new WeakMap<Part, Props>();
const beforeBinding = new WeakMap<Part, Props>();

const same = (a: Props, b: Props): boolean => {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => name in b && a[name] === b[name]);
};
const sameState = (a: Props, b: Props): boolean => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((name) => sameSlotState(a[name], b[name]));
/** A handler that was made anew changes nothing a part shows. */
const changesValue = (a: Props, b: Props): boolean =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].some((name) => !(typeof a[name] === 'function' && typeof b[name] === 'function') && !sameValue(a[name], b[name]));

function look(handle: Handle, part: Part, props: Props, around: Shown['around'], asksState: boolean, id?: unknown): Shown {
  return readIn(
    handle,
    (state) => {
      const isThere = present(part, props, state);
      if (isThere && id !== undefined) takeOwnId(part, id);
      return {
        handle, around, props, state, isThere,
        own: isThere && asksState ? (partState(part, props, state) as Props) : none,
        attrs: isThere ? attrs(part, props, state) : none,
        version: renderVersion(handle.instance as never),
      };
    },
    around,
  );
}

/** Renders a part with what the primitive says of it now, and again when that changes. */
function useShown(handle: Handle, slot: string, props: Props, around: Shown['around'], asksState: boolean, id: unknown): { part: Part; shown: Shown; again: () => void } {
  const { instance } = handle;
  const [, again] = useReducer((n: number) => n + 1, 0);
  const part = instance.part(slot as never, props as never, true as never) as Part;
  const shown = look(handle, part, props, around, asksState, id);
  const last = useRef(shown);
  const preview = previews.get(handle);
  if (preview && !preview.isHanded) preview.drawn.add(last);

  const check = useCallback(
    (hasNewProps: boolean) => {
      const { current } = last;
      const now = look(current.handle, part, current.props, current.around, current.own !== none);
      const changed = now.isThere !== current.isThere || !sameState(now.own, current.own) || ((hasNewProps || now.version !== current.version) && now.isThere && !same(now.attrs, current.attrs));
      current.version = now.version;
      if (changed) again();
    },
    [part],
  );
  useLayoutEffect(() => {
    const earlier = beforeBinding.get(part) ?? (part.props as Props);
    beforeBinding.delete(part);
    commit(part, props);
    preview?.drawn.delete(last);
    last.current = shown;
    // something changed between the render and now, or shows what is not committed yet
    if (preview || around || shown.state !== instance.get() || shown.version !== renderVersion(instance as never)) check(true);
    if (earlier !== props && changesValue(earlier, props)) for (const ask of askers.get(instance) ?? []) ask();
  });
  const selected = selectedKeys(part, props);
  useLayoutEffect(() => {
    const ask = (): void => check(true);
    const all = askers.get(instance) ?? new Set();
    askers.set(instance, all.add(ask));
    const stop = subscribe(part, () => void (handing?.drawn.has(last) || check(false)), last.current.props);
    return () => {
      all.delete(ask);
      stop();
    };
  }, [part, instance, selected, check]);
  return { part, shown, again };
}

/** The events React has a prop for, as the browser names them. */
const EVENTS: Readonly<Record<string, string>> = {
  click: 'onClick', dblclick: 'onDoubleClick', contextmenu: 'onContextMenu', keydown: 'onKeyDown', keyup: 'onKeyUp', pointerdown: 'onPointerDown', pointermove: 'onPointerMove', pointerup: 'onPointerUp',
  mousedown: 'onMouseDown', focus: 'onFocus', focusin: 'onFocus', blur: 'onBlur', focusout: 'onBlur', input: 'onChange', change: 'onChange', submit: 'onSubmit',
};
const HOST = { by: 'framework', attaches: Object.keys(EVENTS) } as const;

/** One event is one object to every part that hears it: what one prevents is prevented for the next. */
const heard = new WeakMap<object, PageEvent>();
function pageEvent(type: string, web: object, el: PageElement | undefined): PageEvent {
  let event = heard.get(web);
  if (!event || event.type !== type) {
    const target = (web as { target?: unknown }).target;
    const at = target && typeof (target as { contains?: unknown }).contains === 'function' ? elementOf(target as HostInstance) : (el ?? null);
    heard.set(web, (event = new PageEvent(type, at, web)));
  }
  event.currentTarget = el;
  return event;
}

type Hears = (web: object) => void;
const valueOf = (web: object): string | undefined => (web as { target?: { value?: string } }).target?.value;
/** Fields whose every change is one: those of text are changed when they are left, or with the return key. */
const AT_ONCE = /^(?:checkbox|radio|range|file|select-one|select-multiple|color|date|time|month|week|datetime-local)$/;

/** What hears `change`, by the props that say it: React's `onChange` is the `input` of a browser. */
function changes(tell: Hears): Record<'onFocus' | 'onChange' | 'onKeyDown' | 'onBlur', Hears> {
  let [start, now, isTyped]: [string | undefined, string | undefined, boolean] = [undefined, undefined, false];
  const settle = (web: object): void => {
    if (!isTyped) return;
    isTyped = false;
    const isOther = now !== start;
    start = now;
    if (isOther) tell(web);
  };
  return {
    onFocus: (web) => void (start = valueOf(web) ?? now),
    onChange(web) {
      const { type } = (web as { target?: { type?: string } }).target ?? {};
      if (type !== undefined && AT_ONCE.test(type)) return tell(web);
      now = valueOf(web);
      isTyped = true;
    },
    onKeyDown(web) {
      const { key, target } = web as { key?: string; target?: { type?: string } };
      if (key === 'Enter' && target?.type !== 'textarea' && !prevented(web)) settle(web);
    },
    onBlur: settle,
  };
}

const madeHandlers = new WeakMap<Part, { from: object; props: Props }>();
/** What a part hears, as props of React. */
function heardBy(part: Part): Props {
  const from = handlers(part);
  const known = madeHandlers.get(part);
  if (known?.from === from) return known.props;
  const props: Props = {};
  const add = (name: string, hears: Hears): void => void (props[name] = each(props[name] as Hears | undefined, hears));
  const tellOf = (type: string, handler: unknown): Hears => (web) => onThePage(() => (handler as (event: PageEvent) => void)(pageEvent(type, web, part.el as unknown as PageElement | undefined)));
  const all = from as Record<string, unknown>;
  // in the order a browser sends them where one prop stands for two
  for (const [type, name] of Object.entries(EVENTS)) if (all[type] && type !== 'change') add(name, tellOf(type, all[type]));
  if (all.change) {
    const { onBlur, ...others } = changes(tellOf('change', all.change));
    for (const [name, hears] of Object.entries(others)) add(name, hears);
    // what is typed is a change before the field is left
    props.onBlur = each(onBlur, props.onBlur as Hears | undefined);
  }
  madeHandlers.set(part, { from, props });
  return props;
}

const AUTHORS: Readonly<Record<string, string>> = { tabindex: 'tabIndex', readonly: 'readOnly', inputmode: 'inputMode', enterkeyhint: 'enterKeyHint', autocomplete: 'autoComplete', autocapitalize: 'autoCapitalize', autocorrect: 'autoCorrect', spellcheck: 'spellCheck', maxlength: 'maxLength', minlength: 'minLength', for: 'htmlFor', class: 'className', checked: 'defaultChecked' };

/** The props of a part's element: the author's, with what the part hears and what the primitive says it is. */
function propsOf(part: Part, said: Shown['attrs'], user: Props, id: unknown): Props {
  const result: Props = { ...heardBy(part) };
  for (const [name, value] of Object.entries(user)) {
    if (name === 'render' || name === 'onState' || value === undefined) continue;
    result[name] = typeof value === 'function' && typeof result[name] === 'function' ? before(value, result[name]) : value;
  }
  const own = yieldToAuthor(said, (name) => user[AUTHORS[name] ?? name] != null);
  for (const [name, value] of Object.entries(own)) {
    if (value === undefined) continue;
    const prop = AUTHORS[name] ?? name;
    if (name === 'style') result.style = mergeProps({ style: result.style }, { style: styleIn(value) }).style;
    else if (name === 'class') result.className = result.className ? `${String(result.className)} ${value}` : value;
    else result[prop] = asProp(name, value);
  }
  if (id !== undefined) result.id = id;
  return result;
}

/** The ref of a part, which binds it to the element that stands for its native view. */
const held = new WeakMap<Part, (node: HostInstance | null) => void>();
const records = new WeakMap<Part, Drawn>();
function recordOf(part: Part): Drawn {
  let record = records.get(part);
  if (!record) records.set(part, (record = { tag: 'div', props: none, press: () => {}, changed: () => {}, isHost: false }));
  return record;
}

function holding(part: Part): (node: HostInstance | null) => void {
  const known = held.get(part);
  if (known) return known;
  const binding = bindingOf(part, HOST) as unknown as (el: PageElement | null) => void;
  const bindTo = (el: PageElement | null): void => onThePage(() => binding(el));
  let isLeaving = false;
  let leave = (): void => {};
  // a component that draws the part and hears presses inside it does so with the part's handler, which it was given
  const click = (hasOwn: boolean): PressHandler | null => {
    const { props, isHost: isOurs } = recordOf(part);
    return typeof props.onClick === 'function' && !props.disabled && (isOurs || !hasOwn) ? (props.onClick as PressHandler) : null;
  };
  const hold = (node: HostInstance | null): void => {
    isLeaving = !node;
    if (!node) {
      // React takes a ref away and gives it again when it changes: only an element that does not come back has left
      soon(() => {
        if (!isLeaving) return;
        bindTo(null);
        leave();
      });
      return;
    }
    const props = rendered.get(part);
    if (props && props !== part.props) {
      if (!beforeBinding.has(part)) beforeBinding.set(part, part.props as Props);
      commit(part, props);
    }
    const el = elementOf(node);
    if (el !== (part.el as unknown)) {
      leave();
      el.drawn = recordOf(part);
      const stops = [page.join(el), hearAsPart(node, click)];
      leave = () => stops.forEach((stop) => stop());
    }
    bindTo(el);
    page.tell();
  };
  held.set(part, hold);
  return hold;
}

/** What every part takes besides its own props: what the element of the web takes, and what the look of its classes became. */
export interface PartAttributes<Own = object> extends Omit<PartProps, 'style' | 'textStyle' | 'onState' | 'children' | 'asChild' | 'ref'>, Omit<ButtonAttributes, keyof PartProps> {
  style?: StyleProp<ViewStyle | TextStyle> | ((state: SaidState) => StyleProp<ViewStyle | TextStyle>);
  textStyle?: StyleProp<TextStyle> | ((state: SaidState) => StyleProp<TextStyle>);
  onState?: (state: SaidState) => void;
  children?: ReactNode | ((state: Own) => ReactNode);
  /** renders your own element: one that takes the part's props, or a function of the props and the state */
  render?: RenderProp<Own>;
  ref?: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a part may be any element, each with attributes of its own
  [attribute: string]: any;
}

type StateIn<P extends Primitive, S extends SlotName<P>> = unknown extends StateOf<P, S> ? object : StateOf<P, S>;

/** Renders one part of a primitive: of the instance around it, or of the one it is given. */
export function usePart<P extends Primitive, S extends SlotName<P>>(handle: P | PrimitiveHandle<P>, slot: S, slotProps: PropsOf<P, S>, props: PartAttributes<StateIn<P, S>> = {}, tag: ElementType = 'div'): ReactElement | null {
  return useElement(handle as unknown as Primitive | Handle, slot, slotProps as Props, props as Props, tag);
}

function useElement(from: Primitive | Handle, slot: string, slotProps: Props, props: Props, tag: ElementType, name: string = typeof tag === 'string' ? tag : 'div'): ReactElement | null {
  const primitive = typeof from === 'function' ? from : from.primitive;
  const { context, gives, keyed } = sharedOf(primitive);
  const scope = use(context);
  const owner = typeof from === 'function' ? scope?.handle : from;
  if (!owner) throw new Error(`The ${primitive.name} ${slot} part must be used inside its root.`);
  const inside = scope?.handle === owner ? scope : baseOf(owner);
  const provided: Scope = gives.has(slot)
    ? { handle: owner, around: { ...inside.around, [slot]: keyed.has(slot) ? { ...slotProps, value: slotProps.id } : slotProps }, shown: { ...inside.shown, [slot]: slotProps } }
    : inside;

  const { render } = props as { render?: RenderProp };
  const theirs = isValidElement<Props>(render) ? render.props : null;
  const id = theirs?.id ?? props.id;
  const asksState = [render, props.style, props.children].some((one) => typeof one === 'function');
  const { part, shown, again } = useShown(owner, slot, slotProps, provided.shown, asksState, id);

  const el = part.el as unknown as PageElement | undefined;
  const web = { ...propsOf(part, shown.attrs, props, id), ...el?.ownProps() };
  const now = stateOf(web);
  useTold(props.onState as Parameters<typeof useTold>[0], now);
  const isLayer = useLayer(part);
  // the back button closes what opened last, whoever listened for it before
  useEffect(() => {
    if (isLayer) page.hearBack();
  }, [isLayer]);

  const element = shown.isThere ? drawn(part, tag, name, web, render, { ...now, ...shown.own }, el) : null;
  const record = recordOf(part);
  useInsertionEffect(() => {
    if (part.props !== slotProps) rendered.set(part, slotProps);
    record.changed = again;
    if (element) Object.assign(record, { tag: name, props: element.web, press: element.press, isHost: isValidElement(render) && isHost(render.type) });
  });
  useLayoutEffect(() => () => void (part.el && holding(part)(null)), [part]);

  if (!element) return provided === scope ? null : <context.Provider value={provided}>{null}</context.Provider>;
  const whole = isLayer ? <><Outside />{element.element}</> : element.element;
  return provided === scope ? whole : <context.Provider value={provided}>{whole}</context.Provider>;
}

interface Made {
  element: ReactElement;
  /** its attributes by their names in React, for the element that stands for it */
  web: Props;
  press: () => void;
}

const FIELDS: ReadonlySet<string> = new Set(['input', 'textarea', 'select']);

/** The element of a part: the author's own with the part's props on it, or the web element it names. */
function drawn(part: Part, tag: ElementType, name: string, { style: box, textStyle: words, children, ref, ...web }: Props, render: RenderProp | undefined, state: Props, el: PageElement | undefined): Made {
  const at = (): PageElement | undefined => part.el as unknown as PageElement | undefined;
  const isPressed = isValidElement(render) ? render.type === Pressable : tag === 'button';
  // a field draws its own words, so their style is its own too
  const isField = !render && FIELDS.has(name);
  const [style, textStyle] = isField && words !== undefined ? [(state: SaidState) => [words, box].map((one) => resolved(one as PartProps['style'], state)), undefined] : [box, words];
  const shared: Props = { ...web, ...finished(style, state, { el, isPressed }), ref: refsOf(ref as RefObject<HostInstance | null>, holding(part)) };
  const content = typeof children === 'function' ? (children as (state: Props) => ReactNode)(state) : children;
  const props = content === undefined ? shared : { ...shared, children: content };
  if (typeof render === 'function') {
    const given = textStyle === undefined ? props : { ...props, textStyle: finished(textStyle, state).style };
    return { element: render(given, state) ?? <></>, web: given, press: () => pressWeb(at(), given.onClick) };
  }
  if (isValidElement<Props>(render)) {
    if (isHost(within(render).type)) {
      const made = onHost(render, props, at);
      return { element: textAround(made.element, textStyle, state), web: { ...web, ...onPage(render.props) }, press: made.press };
    }
    const all = mergeProps(props, render.props);
    return { element: textAround(cloneElement(render, all), textStyle, state), web: all, press: () => pressWeb(at(), all.onClick) };
  }
  return { element: <Element as={tag} {...props} textStyle={finished(textStyle, state).style as never} />, web: props, press: () => pressWeb(at(), props.onClick) };
}

/** `height: 20px; --x: 1` as a style of React Native. */
function styleIn(css: string): Props {
  return Object.fromEntries(css.split(';').flatMap((one) => {
    const at = one.indexOf(':');
    return at < 1 ? [] : declaration(one.slice(0, at).trim(), one.slice(at + 1).trim());
  }));
}

type Pascal<Name extends string> = Name extends `${infer Head}-${infer Tail}` ? `${Capitalize<Head>}${Pascal<Tail>}` : Capitalize<Name>;
const pascal = (name: string): string => name.replace(/(^|-)(\w)/g, (_, _dash: string, letter: string) => letter.toUpperCase());

/** The components of a primitive: its root, which makes an instance, and one for each slot given an element. */
export type Parts<P extends Primitive, Tags> = {
  Root: (props: OptionsOf<P> & ('root' extends SlotName<P> ? PropsOf<P, 'root' & SlotName<P>> : object) & PartAttributes) => ReactElement | null;
} & {
  [S in keyof TypesOf<P>['slots'] as S extends Exclude<keyof Tags, 'root'> & string ? Pascal<S> : never]: (props: PropsOf<P, S & SlotName<P>> & PartAttributes<StateIn<P, S & SlotName<P>>>) => ReactElement | null;
};

type Spec = string | { kind: string; from: string; required?: boolean } | ((attribute: string | null) => unknown);
const kindOf = (spec: Spec | undefined): unknown => (typeof spec === 'object' ? spec.kind : spec);
const EMPTY: Props = Object.freeze({}) as Props;

function split(props: Props, named: object): [Props, Props] {
  const [own, rest]: [Props, Props] = [{}, {}];
  for (const name of Object.keys(props)) (name in named ? own : rest)[name] = props[name];
  return [own, rest];
}

/**
 * A component for each part of a primitive. `tags` names the element a part is when it is given no `render`, or the component
 * that draws it on a phone; `names` then has the element that component stands for.
 */
export function createParts<P extends Primitive, const Tags extends { readonly [S in SlotName<P>]?: ElementType }>(primitive: P, tags: Tags, names: Readonly<Record<string, string>> = {}): Parts<P, Tags> {
  const schema = schemaOf(primitive) as { options: Record<string, Spec>; slots: Record<string, Record<string, Spec>> };
  const { context, gives, keyed } = sharedOf(primitive);
  for (const [slot, props] of Object.entries(schema.slots)) {
    for (const [name, spec] of Object.entries(props)) {
      if (typeof spec === 'object') gives.add(spec.from.split('.')[0] ?? name);
      if (kindOf(spec) === 'key') keyed.add(slot);
    }
  }
  const all = tags as Record<string, ElementType | undefined>;
  const name = pascal(primitive.name);
  const ofRoot = schema.slots.root ?? {};
  const { root } = all;
  /** A root that only holds the parts. */
  function Around(props: Props): ReactNode {
    const handle = usePrimitive(primitive as Primitive, split(props, schema.options)[0] as never);
    const scope = useMemo((): Scope => ({ handle, around: {} }), [handle]);
    return <context.Provider value={scope}>{props.children as ReactNode}</context.Provider>;
  }
  function Drawn(props: Props): ReactNode {
    const [options, rest] = split(props, schema.options);
    const handle = usePrimitive(primitive as Primitive, options as never);
    const [own, attributes] = Object.keys(ofRoot).length ? split(rest, ofRoot) : [EMPTY, rest];
    return useElement(handle, 'root', own, attributes, root ?? 'div', names.root);
  }
  const Root = Object.assign(root ? Drawn : Around, { displayName: name });

  const parts: Record<string, unknown> = { Root };
  for (const [slot, tag] of Object.entries(all)) {
    if (slot === 'root' || !tag) continue;
    const own = Object.entries(schema.slots[slot] ?? {});
    const ids = own.filter(([, spec]) => kindOf(spec) === 'id').map(([prop]) => prop);
    const key = own.find(([, spec]) => kindOf(spec) === 'key')?.[0];
    const froms = own.flatMap(([prop, spec]) => {
      if (typeof spec !== 'object') return [];
      const [from = '', theirs = prop] = spec.from.split('.');
      return [{ prop, from, theirs, required: !!spec.required }];
    });
    const Part = (props: Props): ReactNode => {
      const scope = use(context);
      const made = useId();
      const [slotProps, rest] = own.length ? split(props, schema.slots[slot] ?? {}) : [EMPTY, props];
      if (own.length && props.id !== undefined) rest.id = props.id;
      ids.forEach((prop, i) => void (slotProps[prop] ??= i ? `${made}${i}` : made));
      if (key) slotProps.id ??= (scope?.handle.api as { internal?: { keyOf?(value: unknown): string } } | undefined)?.internal?.keyOf?.(slotProps[key]);
      for (const { prop, from, theirs, required } of froms) {
        if (slotProps[prop] !== undefined) continue;
        const around = scope?.around[from];
        if (!around && required) throw new Error(`<${Part.displayName}> must be used inside <${name}${pascal(from)}>.`);
        slotProps[prop] = around?.[theirs];
      }
      return useElement(primitive, slot, slotProps, rest, tag, names[slot]);
    };
    Part.displayName = name + pascal(slot);
    parts[pascal(slot)] = Part;
  }
  return parts as Parts<P, Tags>;
}

/** Renders an element the way a part does, for a component that takes `render` itself. */
export function renderElement(tag: ElementType, props: Props, render?: RenderProp, state: Props = {}): ReactElement | null {
  const { style, textStyle, children, ...rest } = props;
  const content = typeof children === 'function' ? (children as (state: Props) => ReactNode)(state) : children;
  const given: Props = { ...rest, ...finished(style, state), ...(content === undefined ? {} : { children: content }) };
  if (typeof render === 'function') return render(textStyle === undefined ? given : { ...given, textStyle: finished(textStyle, state).style }, state);
  if (isValidElement<Props>(render)) return textAround(isHost(within(render).type) ? onHost(render, given, () => undefined).element : cloneElement(render, mergeProps(given, render.props)), textStyle, state);
  return <Element as={tag} {...given} textStyle={finished(textStyle, state).style as never} />;
}
