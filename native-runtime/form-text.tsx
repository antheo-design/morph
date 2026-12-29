import { useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, TextInput, type ColorValue, type StyleProp, type TextInputInstance, type TextInputKeyPressEvent, type TextInputProps, type TextInputSubmitEditingEvent, type TextStyle } from 'react-native';
import { focusEvent, keyEvent, pasteEvent, press, syntheticEvent, type EventHandler, type FocusEvent, type KeyEvent, type PasteEvent } from './element-events';
import { isOn, unlessHidden, viewProps } from './element-props';
import type { ElementAttributes } from './element-types';
import { problemWith, useField, type ChangeHandler } from './form-field';
import type { FieldElement, FieldRef } from './form-scope';
import { waitToLeave } from './form-leave';
import { useFieldStyle } from './text-scope';

/** The attributes every field takes. */
export interface FieldAttributes extends Omit<ElementAttributes, 'children' | 'onFocus' | 'onBlur' | 'onKeyDown' | 'onKeyUp'> {
  name?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  form?: string;
  onChange?: ChangeHandler;
  onInput?: ChangeHandler;
  onFocus?: EventHandler<FocusEvent<FieldElement>>;
  onBlur?: EventHandler<FocusEvent<FieldElement>>;
  onKeyDown?: EventHandler<KeyEvent<FieldElement>>;
  onKeyUp?: EventHandler<KeyEvent<FieldElement>>;
}

/** The attributes of a text field, as `<input>` and `<textarea>` take them. */
export interface TextFieldAttributes extends FieldAttributes {
  type?: string;
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  placeholder?: string;
  readOnly?: boolean;
  maxLength?: number;
  minLength?: number;
  pattern?: string;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  size?: number;
  accept?: string;
  multiple?: boolean;
  checked?: boolean;
  defaultChecked?: boolean;
  list?: string;
  rows?: number;
  cols?: number;
  wrap?: string;
  autoComplete?: string;
  autoCapitalize?: string;
  autoCorrect?: string;
  spellCheck?: boolean | 'true' | 'false';
  inputMode?: 'none' | 'text' | 'decimal' | 'numeric' | 'tel' | 'search' | 'email' | 'url';
  enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send';
  onSelect?: ChangeHandler;
  /** told when several characters come in at once: a phone does not say whether they were pasted or picked over the keyboard */
  onPaste?: EventHandler<PasteEvent<FieldElement>>;
}

export interface TextFieldProps extends Omit<TextFieldAttributes, 'style'> {
  ref?: FieldRef;
  style?: StyleProp<TextStyle> | ((state: { focused: boolean }) => StyleProp<TextStyle>);
  /** a `<textarea>`: several lines, and the return key starts a new one */
  multiline?: boolean;
  /** it becomes as tall as its text, up to a height if one is given; `content` starts at one line, whatever `rows` says */
  grows?: boolean | number | 'content';
  /** the most rows it grows to from those of `rows`, 0 for no limit: more text than that scrolls */
  mostRows?: number;
  placeholderTextColor?: ColorValue;
}

const text = (value: TextFieldAttributes['value']): string => (value === undefined || value === null || Number.isNaN(value) ? '' : String(value));

/** What can stand in a number field while it is typed. */
const NUMBER = /^[-+]?\d*\.?\d*(?:e[-+]?\d*)?$/i;
const isUnfinished = (typed: string): boolean => Number.isNaN(Number(typed));

/** Whether what is typed already says the number the field is given: `1.` says 1, and a lone `-` says nothing yet. */
const says = (typed: string, value: string): boolean => (isUnfinished(typed) || !typed || !value ? isUnfinished(typed) && !value : Number(typed) === Number(value));

/** The keyboard each type brings up, and how it treats what is typed. */
const KEYBOARD: Readonly<Record<string, TextInputProps>> = {
  email: { inputMode: 'email', autoCapitalize: 'none', autoCorrect: false },
  url: { inputMode: 'url', autoCapitalize: 'none', autoCorrect: false },
  tel: { inputMode: 'tel' },
  number: { inputMode: 'decimal' },
  search: { inputMode: 'search', enterKeyHint: 'search' },
  password: { secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false },
};

/** A person, a flag or a face is one character to whoever types it, of several in the text. */
const characters = (words: string): number => (/^(?:[\u{1F1E6}-\u{1F1FF}]{2}|[^\w\s]+\u200d[^\w\s]+)$/u.test(words) ? 1 : [...words.replace(/[\ufe0f\u{1F3FB}-\u{1F3FF}]/gu, '')].length);

/**
 * What came into a text all at once in the place of what was selected; null for a letter that was typed, and for a word
 * the keyboard put right. The two systems do not tell a new selection and a new text in the same order, so both the last
 * selections are tried.
 */
export function pastedIn(before: string, after: string, selections: readonly { start: number; end: number }[]): string | null {
  for (const { start, end } of [...selections, { start: before.length, end: before.length }]) {
    const length = after.length - (before.length - (end - start));
    if (length <= 0 || !after.startsWith(before.slice(0, start)) || !after.endsWith(before.slice(end))) continue;
    const words = after.slice(start, start + length);
    if (characters(words) > 1) return words;
  }
  return null;
}

type AutoComplete = NonNullable<TextInputProps['autoComplete']>;
/** The browser's autofill words that React Native names otherwise; the rest are the same. */
const AUTOFILL: Readonly<Record<string, AutoComplete | undefined>> = {
  on: undefined, bday: 'birthdate-full', 'bday-day': 'birthdate-day', 'bday-month': 'birthdate-month', 'bday-year': 'birthdate-year', sex: 'gender',
  'cc-additional-name': 'cc-middle-name', 'country-name': 'country', 'address-level1': 'postal-address-region', 'address-level2': 'postal-address-locality', 'address-level3': 'postal-address-dependent-locality',
};

/** `section-a shipping street-address` ends in what the field is; what comes before it says whose. */
function autofill(value: string | undefined): AutoComplete | undefined {
  const word = value?.trim().split(/\s+/).pop();
  if (!word) return undefined;
  return word in AUTOFILL ? AUTOFILL[word] : (word as AutoComplete);
}

/**
 * A text field that takes what `<input>` and `<textarea>` take. It keeps its own text while no `value` is given, its ref
 * and events have the browser's `value`, `name` and `select()`, and it belongs to the form and the label around it: the
 * return key sends the form, and `required` and `type` are checked before it is sent.
 */
export function TextField(props: TextFieldProps): ReactNode {
  const {
    ref, type = 'text', multiline = false, grows = false, value, defaultValue, name, required, readOnly, rows, mostRows, style, id, placeholder, placeholderTextColor,
    maxLength, minLength, pattern, min, max, autoComplete, autoCapitalize, autoCorrect, autoFocus, spellCheck, inputMode, enterKeyHint,
    onChange, onInput, onKeyDown, onKeyUp, onFocus, onBlur, onSelect, onPaste, onClick,
  } = props;
  const [typed, setTyped] = useState(() => text(defaultValue));
  const isNumber = type === 'number' && !multiline;
  const shown = value === undefined || (isNumber && says(typed, text(value))) ? typed : text(value);
  // what the field holds at this moment, which an event handler reads before React has rendered it
  const now = useRef(shown);
  const [, settle] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    now.current = shown;
  });
  const input = useRef<TextInputInstance>(null);
  const selection = useRef({ start: shown.length, end: shown.length });
  const earlier = useRef(selection.current);
  const held = useRef(false);
  const [focused, setFocused] = useState(false);

  const put = (next: string): void => {
    now.current = next;
    setTyped(next);
  };
  const select = (start: number, end: number): void => {
    selection.current = { start, end };
    input.current?.setSelection(start, end);
  };
  const caret = (edge: 'start' | 'end'): PropertyDescriptor => ({ configurable: true, get: () => selection.current[edge], set: (at: number) => select(edge === 'start' ? at : selection.current.start, edge === 'end' ? at : selection.current.end) });

  /** The value as a browser gives it: nothing while a number is not one yet. */
  const said = (): string => (isNumber && isUnfinished(now.current) ? '' : now.current);

  const field = useField(
    {
      id, name, type: multiline ? 'textarea' : type, disabled: props.disabled,
      read: () => said(),
      write: put,
      entries: () => [said()],
      // one that is given its value keeps it
      reset: () => put(text(value ?? defaultValue)),
      problem: () => problemWith(said(), { type, required, minLength, pattern, min, max }),
      press: () => input.current?.focus(),
      element: {
        select: { configurable: true, value: () => select(0, now.current.length) },
        setSelectionRange: { configurable: true, value: select },
        selectionStart: caret('start'),
        selectionEnd: caret('end'),
      },
    },
    ref,
  );

  const change = (written: string, nativeEvent: unknown): void => {
    const pasted = onPaste ? pastedIn(now.current, written, [selection.current, earlier.current]) : null;
    if (pasted !== null) {
      const event = pasteEvent(pasted, field.element(), nativeEvent);
      onPaste?.(event);
      if (event.defaultPrevented) return;
    }
    // a field that is told what is pasted is told all of it, so that it is cut here and not by TextInput
    const fits = onPaste && maxLength !== undefined && written.length > maxLength ? written.slice(0, maxLength) : written;
    // many keyboards have a comma where a number has its point
    const next = isNumber ? fits.replace(',', '.') : fits;
    // a letter does not go into a number field; TextInput puts back the text it was given
    if (isNumber && !NUMBER.test(next)) return;
    if (held.current) {
      // a handler kept the key from the field (`event.preventDefault()`): TextInput puts back the text it was given
      held.current = false;
      return;
    }
    now.current = next;
    setTyped(next);
    onInput?.(syntheticEvent('input', field.element(), nativeEvent));
    onChange?.(syntheticEvent('change', field.element(), nativeEvent));
    // once the parent has rendered, `now` is its value again, taken or not, as with any controlled field
    settle();
  };

  /** Tells the handlers of a key, and whether they left it to the field. */
  const key = (name: string, nativeEvent: unknown): boolean => {
    const down = keyEvent('keydown', name, field.element(), nativeEvent);
    onKeyDown?.(down);
    onKeyUp?.(keyEvent('keyup', name, field.element(), nativeEvent));
    return !down.defaultPrevented;
  };
  const onKeyPress = ({ nativeEvent }: TextInputKeyPressEvent): void => {
    // the return key of a single line comes as onSubmitEditing, on some systems as a key press as well
    if (nativeEvent.key === 'Enter' && !multiline) return;
    // Backspace in an empty field changes nothing, so there is no change to hold back
    const changes = nativeEvent.key !== 'Backspace' || now.current !== '';
    held.current = !key(nativeEvent.key, nativeEvent) && changes;
  };
  const onSubmitEditing = ({ nativeEvent }: TextInputSubmitEditingEvent): void => {
    if (key('Enter', nativeEvent)) field.submit();
  };

  const look = unlessHidden([useFieldStyle(multiline), typeof style === 'function' ? style({ focused }) : style], props.hidden);
  const listens = !!(onKeyDown || onKeyUp);
  return (
    <TextInput
      {...KEYBOARD[type]}
      {...viewProps({ ...props, style: undefined })}
      {...(inputMode && { inputMode })}
      {...(enterKeyHint && { enterKeyHint })}
      {...(autoCapitalize && { autoCapitalize: (autoCapitalize === 'off' ? 'none' : autoCapitalize === 'on' ? 'sentences' : autoCapitalize) as TextInputProps['autoCapitalize'] })}
      {...(autoCorrect && { autoCorrect: autoCorrect === 'on' })}
      ref={(node: TextInputInstance | null) => {
        input.current = node;
        return field.ref(node as FieldElement | null);
      }}
      id={id}
      aria-label={props['aria-label'] ?? field.label}
      aria-disabled={field.disabled || undefined}
      value={shown}
      placeholder={placeholder}
      placeholderTextColor={placeholderTextColor}
      editable={!field.disabled}
      readOnly={readOnly}
      maxLength={onPaste ? undefined : maxLength}
      multiline={multiline}
      numberOfLines={multiline ? rows : undefined}
      autoComplete={autofill(autoComplete)}
      autoFocus={autoFocus}
      spellCheck={isOn(spellCheck)}
      // a handler for the return key decides what happens next, so the keyboard stays up as it does in a browser
      submitBehavior={listens && !multiline ? 'submit' : undefined}
      onChange={({ nativeEvent }) => change(nativeEvent.text, nativeEvent)}
      onKeyPress={listens ? onKeyPress : undefined}
      onSubmitEditing={multiline ? undefined : onSubmitEditing}
      onFocus={({ nativeEvent }) => {
        if (typeof style === 'function') setFocused(true);
        waitToLeave(onBlur ? input.current : null);
        onFocus?.(focusEvent('focus', field.element(), nativeEvent));
      }}
      onBlur={({ nativeEvent }) => {
        if (typeof style === 'function') setFocused(false);
        waitToLeave(null);
        onBlur?.(focusEvent('blur', field.element(), nativeEvent));
      }}
      onPress={onClick && press(onClick)}
      onSelectionChange={({ nativeEvent }) => {
        earlier.current = selection.current;
        selection.current = nativeEvent.selection;
        onSelect?.(syntheticEvent('select', field.element(), nativeEvent));
      }}
      style={multiline ? [linesTall(StyleSheet.flatten(look) ?? {}, rows ?? 2, grows, mostRows), look] : look}
    />
  );
}

/** The height `rows` gives a `<textarea>`: that many lines and its padding, or the least it has. iOS has no such prop. */
function linesTall(style: TextStyle, said: number, grows: TextFieldProps['grows'], most?: number): StyleProp<TextStyle> {
  const rows = grows === 'content' && most === undefined ? 1 : said;
  const line = style.lineHeight ?? (style.fontSize ?? 14) * 1.2;
  const size = (value: unknown): number => (typeof value === 'number' ? value : 0);
  const padding = size(style.paddingTop ?? style.paddingVertical ?? style.padding) + size(style.paddingBottom ?? style.paddingVertical ?? style.padding);
  const tall = (lines: number): number => Math.round(lines * line + padding + 2 * size(style.borderWidth));
  const height = tall(rows);
  return { ...(grows === false ? { height } : { minHeight: height, maxHeight: typeof grows === 'number' ? grows : most ? tall(Math.max(most, rows)) : undefined }), textAlignVertical: 'top' };
}
