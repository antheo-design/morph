import { use, useCallback, useEffect, useLayoutEffect, useOptimistic, useRef, useState, useTransition, type ComponentType, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, Pressable, View, type HostInstance, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import { clickOn, press, syntheticEvent, type EventHandler, type SyntheticEvent } from './element-events';
import { each } from './element-pointer';
import { attach } from './element-ref';
import { pressableProps, unlessHidden, viewProps } from './element-props';
import type { ButtonAttributes, ButtonElement, ElementAttributes, RefTo } from './element-types';
import { addControl, addForm, AT_REST, DialogAround, Disabled, Form as FormContext, FormEntries, formOf, Sending, type ButtonsOwn, type FormElement, type FormField, type FormScope } from './form-scope';
import { leaveField } from './form-leave';
import { Content } from './text-content';
import type { MovingText } from './text-scope';

/** Sent when a form is submitted: `event.currentTarget` is the form, whose fields `formData(form)` reads. */
export type SubmitEvent = SyntheticEvent<FormElement>;
export type SubmitHandler = EventHandler<SubmitEvent>;

type Action = (data: FormEntries) => unknown;
/** An address made into a function: going there is no action of React, and leaves the fields as they are. */
export type Going = Action & { readonly isAddress: true };

export interface FormAttributes extends ElementAttributes {
  onSubmit?: SubmitHandler;
  onReset?: SubmitHandler;
  /** a function given what the fields hold, after which they are as they began; a phone has no page to send an address to */
  action?: string | ((data: FormEntries) => unknown);
  /** `dialog` closes the dialog the form is in; there is no page to send it from otherwise */
  method?: string;
  noValidate?: boolean;
  autoComplete?: string;
  name?: string;
}

export interface FormProps extends FormAttributes {
  ref?: Ref<FormElement>;
  /** the text style of what is inside */
  textStyle?: StyleProp<TextStyle>;
}

/** `new FormData(form)` for a form on a phone; with the button that sent it, its name and value are among the rest. */
export function formData(form: FormElement | null | undefined, submitter?: { name?: string; value?: string } | null): FormEntries {
  return form?.data(submitter ?? undefined) ?? new FormEntries();
}

/**
 * A form as the browser runs one. A submit button in it or the return key in one of its fields checks the fields, goes to
 * the first that is not right, and otherwise calls `onSubmit`. A function as `action` runs as React runs it: in a
 * transition, which `useFormStatus` and `useActionState` tell of, with what it throws going to the error boundary, and the
 * fields are reset when it is done.
 */
export function Form({ ref, children, onSubmit, onReset, action, method, noValidate, textStyle, ...props }: FormProps): ReactNode {
  const dialog = use(DialogAround);
  const close = method === 'dialog' ? dialog : null;
  const node = useRef<FormElement>(null);
  const [, start] = useTransition();
  const [status, tell] = useOptimistic(AT_REST);
  const [sent, count] = useState(0);
  const run = (does: Action, data: FormEntries): void =>
    start(async () => {
      tell({ pending: true, data, method: method ?? 'get', action: does });
      // shown together with what the action leads to
      count((n) => n + 1);
      await does(data);
    });
  const latest = useRef({ onSubmit, onReset, action, noValidate, close, run });
  useLayoutEffect(() => {
    latest.current = { onSubmit, onReset, action, noValidate, close, run };
  });
  const [form] = useState(() => new Fields(node, () => latest.current));
  const take = useCallback(
    (view: HostInstance | null) => {
      if (!view) return undefined;
      node.current = form.extend(view);
      return attach(ref, node.current);
    },
    [ref, form],
  );
  useLayoutEffect(() => {
    if (sent) form.reset();
  }, [sent, form]);
  const { id } = props;
  useEffect(() => (id === undefined ? undefined : addForm(id, form)), [id, form]);
  const box = viewProps(props);
  return (
    <View role="form" {...box} onTouchStart={each(box.onTouchStart, leaveField)} ref={take}>
      <FormContext value={form}><Sending value={status}><Content style={textStyle}>{children}</Content></Sending></FormContext>
    </View>
  );
}

type Handlers = Pick<FormAttributes, 'onSubmit' | 'onReset' | 'action' | 'noValidate'> & { close: ((returnValue: string | undefined) => void) | null; run: (does: Action, data: FormEntries) => void };

/** The fields of one form, in the order they stand on screen. */
class Fields implements FormScope {
  private readonly fields = new Set<FormField>();

  constructor(
    private readonly view: { readonly current: FormElement | null },
    private readonly handlers: () => Handlers,
  ) {}

  get element(): FormElement | null {
    return this.view.current;
  }

  add(field: FormField): () => void {
    this.fields.add(field);
    return () => void this.fields.delete(field);
  }

  private inOrder(): FormField[] {
    const FOLLOWING = 4;
    return [...this.fields].sort((a, b) => {
      const [from, to] = [a.node(), b.node()];
      if (!from || !to || from === to) return 0;
      return from.compareDocumentPosition(to) & FOLLOWING ? -1 : 1;
    });
  }

  data(submitter?: { name?: string; value?: string }): FormEntries {
    const rows = this.inOrder().flatMap((field) => (field.name && !field.disabled ? field.entries().map((entry) => [field.name as string, entry] as [string, typeof entry]) : []));
    if (submitter?.name) rows.push([submitter.name, submitter.value ?? '']);
    return new FormEntries(rows);
  }

  /** The first field the browser would stop at, focused and its problem read out; true when there is none. */
  check(tell: boolean): boolean {
    for (const field of this.inOrder()) {
      const problem = field.disabled ? null : field.problem();
      if (problem === null) continue;
      if (tell) {
        field.focus();
        AccessibilityInfo.announceForAccessibility(problem);
      }
      return false;
    }
    return true;
  }

  submit(submitter?: { name?: string; value?: string }, own: ButtonsOwn = {}): void {
    const { onSubmit, noValidate, close, run, ...form } = this.handlers();
    const action = own.action ?? form.action;
    if (!noValidate && !own.noValidate && !this.check(true)) return;
    const event = syntheticEvent('submit', this.element as FormElement, { submitter });
    onSubmit?.(event);
    if (event.defaultPrevented) return;
    if (close) close(submitter?.value);
    else if (typeof action !== 'function') return;
    else if ('isAddress' in action) action(this.data(submitter));
    else run(action, this.data(submitter));
  }

  reset(): void {
    for (const field of this.fields) field.reset();
    this.handlers().onReset?.(syntheticEvent('reset', this.element as FormElement, null));
  }

  /** Gives the form's view what a ref to a `<form>` has. */
  extend(view: HostInstance): FormElement {
    return Object.assign(view, {
      submit: () => this.submit(),
      requestSubmit: () => this.submit(),
      reset: () => this.reset(),
      checkValidity: () => this.check(false),
      reportValidity: () => this.check(true),
      data: (submitter?: { name?: string; value?: string }) => this.data(submitter),
    });
  }
}

export type ButtonProps = Omit<ButtonAttributes, 'style'> & {
  ref?: RefTo<ButtonElement>;
  style?: ButtonAttributes['style'] | ((state: { pressed: boolean }) => ButtonAttributes['style']);
  /** the text style of what is inside */
  textStyle?: MovingText;
  /** draws the words when that style moves: the Animated.Text of Reanimated */
  wordsAs?: ComponentType<TextProps>;
  /** its children stand in a row, each an item of its own */
  row?: boolean;
};

/** A `<button>`: inside a form it sends it, unless `type` says otherwise; a fieldset that is disabled disables it. */
export function Button({ ref, children, type = 'submit', form: named, formAction, formNoValidate, onClick, style, textStyle, wordsAs, row, ...props }: ButtonProps): ReactNode {
  const around = use(FormContext);
  const disabled = use(Disabled) || !!props.disabled;
  const afterwards = (): void => {
    const form = named === undefined ? around : formOf(named);
    if (type === 'submit') form?.submit({ name: props.name, value: props.value === undefined ? undefined : String(props.value) }, { action: formAction, noValidate: formNoValidate });
    else if (type === 'reset') form?.reset();
  };
  const node = useRef<HostInstance>(null);
  // a press that comes from elsewhere: `ref.current.click()`, or the label that names this button
  const click = useRef(() => {});
  useLayoutEffect(() => {
    click.current = () => {
      if (node.current && !disabled) clickOn(node.current, onClick, afterwards);
    };
  });
  const { id } = props;
  useEffect(() => (id === undefined ? undefined : addControl(id, () => click.current())), [id]);
  const take = useCallback(
    (view: HostInstance | null) => {
      if (!view) return undefined;
      const button: ButtonElement = Object.assign(view, { click: () => click.current() });
      node.current = button;
      return attach(ref as Ref<ButtonElement> | undefined, button);
    },
    [ref],
  );
  return (
    <Pressable
      role="button"
      {...pressableProps(props)}
      ref={take}
      disabled={disabled}
      onPress={press(onClick, afterwards)}
      style={typeof style === 'function' ? (state) => unlessHidden(style(state), props.hidden) : unlessHidden(style, props.hidden)}
    >
      <Content style={textStyle} as={wordsAs} row={row}>{children}</Content>
    </Pressable>
  );
}

export interface FieldsetAttributes extends ElementAttributes {
  disabled?: boolean;
  name?: string;
}

export interface FieldsetProps extends FieldsetAttributes {
  ref?: Ref<HostInstance>;
  /** the text style of what is inside */
  textStyle?: StyleProp<TextStyle>;
}

/** A `<fieldset disabled>`: every control inside is disabled with it. */
export function Fieldset({ ref, disabled = false, children, textStyle, ...props }: FieldsetProps): ReactNode {
  const around = use(Disabled);
  return (
    <View ref={ref} role="group" {...viewProps(props)}>
      <Disabled value={around || disabled}><Content style={textStyle}>{children}</Content></Disabled>
    </View>
  );
}
