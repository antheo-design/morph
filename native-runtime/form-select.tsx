import { Children, Fragment, isValidElement, useLayoutEffect, useReducer, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { focusEvent, press, syntheticEvent } from './element-events';
import { viewProps } from './element-props';
import { useField } from './form-field';
import type { FieldElement, FieldRef } from './form-scope';
import { ScopedText, type MovingText } from './text-scope';
import type { FieldAttributes } from './form-text';

export interface OptionAttributes {
  value?: string | number | readonly string[];
  disabled?: boolean;
  selected?: boolean;
  label?: string;
  hidden?: boolean;
  className?: string;
  children?: ReactNode;
}

/** An `<option>`. It draws nothing itself: the select around it reads it. */
export function Option(_props: OptionAttributes): ReactNode {
  return null;
}

/** An `<optgroup>`: a heading over some options. */
export function OptionGroup(_props: { label?: string; disabled?: boolean; className?: string; children?: ReactNode }): ReactNode {
  return null;
}

export interface SelectAttributes extends FieldAttributes {
  children?: ReactNode;
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  multiple?: boolean;
  size?: number;
  autoComplete?: string;
}

export interface SelectProps extends SelectAttributes {
  ref?: FieldRef;
  textStyle?: MovingText;
  /** draws the words when that style moves: the Animated.Text of Reanimated */
  wordsAs?: ComponentType<TextProps>;
}

interface Choice {
  value: string;
  text: string;
  disabled: boolean;
  hidden: boolean;
  group: string | null;
}

function textOf(children: ReactNode): string {
  return Children.toArray(children).map((child) => (isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : String(child))).join('');
}

/** The options among some children, through fragments, lists and groups. */
function choicesIn(children: ReactNode, group: string | null = null, off = false): Choice[] {
  return Children.toArray(children).flatMap((child): Choice[] => {
    if (!isValidElement(child)) return [];
    if (child.type === Fragment) return choicesIn((child.props as { children?: ReactNode }).children, group, off);
    if (child.type === OptionGroup) {
      const { label = '', disabled = false, children: inside } = child.props as Parameters<typeof OptionGroup>[0];
      return choicesIn(inside, label, off || disabled);
    }
    if (child.type !== Option) return [];
    const { value, label, disabled = false, hidden = false, children: inside } = child.props as OptionAttributes;
    const text = label ?? textOf(inside).replace(/\s+/g, ' ').trim();
    return [{ value: value === undefined ? text : String(value), text, disabled: off || disabled, hidden, group }];
  });
}

const listed = (value: SelectAttributes['value']): string[] => (value === undefined ? [] : Array.isArray(value) ? value.map(String) : [String(value)]);

/**
 * A `<select>`. It shows its choice in its own box, as the browser does, and lists the options in a sheet from the bottom
 * of the screen. The first option that is not disabled is chosen when no value is given.
 */
export function Select(props: SelectProps): ReactNode {
  const { ref, id, name, value, defaultValue, multiple = false, required, onChange, onInput, onClick, onFocus, onBlur, children, style, textStyle, wordsAs } = props;
  const choices = choicesIn(children);
  const [own, setOwn] = useState<string[] | null>(defaultValue === undefined ? null : listed(defaultValue));
  const wanted = value !== undefined ? listed(value) : (own ?? []);
  const known = wanted.filter((v) => choices.some((c) => c.value === v));
  const first = choices.find((c) => !c.disabled);
  const chosen = known.length || multiple || !first ? known : [first.value];
  const now = useRef(chosen);
  const [, settle] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    now.current = chosen;
  });
  const [open, setOpen] = useState(false);
  /** The list takes the focus while it is open, as the browser's own does. */
  const show = (next: boolean): void => {
    if (next === open) return;
    setOpen(next);
    if (next) onFocus?.(focusEvent('focus', field.element(), null));
    else onBlur?.(focusEvent('blur', field.element(), null));
  };

  const pick = (next: string[]): void => {
    now.current = next;
    setOwn(next);
    onInput?.(syntheticEvent('input', field.element(), null));
    onChange?.(syntheticEvent('change', field.element(), null));
    settle();
  };
  const field = useField(
    {
      id, name, type: multiple ? 'select-multiple' : 'select-one', disabled: props.disabled,
      read: () => now.current[0] ?? '',
      write: (next) => setOwn([next]),
      entries: () => now.current.filter((v) => !choices.find((c) => c.value === v)?.disabled),
      reset: () => setOwn(defaultValue === undefined ? null : listed(defaultValue)),
      problem: () => (required && !(now.current[0] ?? '') ? 'Please select an item in the list.' : null),
      press: () => show(true),
      focus: () => show(true),
      element: {
        selectedIndex: { configurable: true, get: () => choices.findIndex((c) => c.value === now.current[0]), set: (index: number) => setOwn(choices[index] ? [choices[index].value] : []) },
        selectedOptions: { configurable: true, get: () => choices.filter((c) => now.current.includes(c.value)).map((c) => ({ value: c.value, text: c.text, textContent: c.text })) },
        options: { configurable: true, get: () => choices.map((c) => ({ value: c.value, text: c.text, selected: now.current.includes(c.value) })) },
      },
    },
    ref,
  );

  const shown = choices.filter((c) => chosen.includes(c.value)).map((c) => c.text).join(', ');
  return (
    <>
      <Pressable
        role="combobox"
        {...viewProps(props)}
        ref={(node) => (node ? field.ref(node as FieldElement) : undefined)}
        id={id}
        aria-label={props['aria-label'] ?? field.label}
        aria-expanded={open}
        aria-valuetext={shown}
        disabled={field.disabled}
        onPress={press(onClick, () => show(true))}
        style={[styles.box, style as StyleProp<ViewStyle>]}
      >
        <ScopedText numberOfLines={1} style={textStyle} as={wordsAs}>{shown}</ScopedText>
      </Pressable>
      <Sheet open={open} onClose={() => show(false)}>
        {choices.map((choice, index) => {
          if (choice.hidden) return null;
          const on = chosen.includes(choice.value);
          const heading = choice.group !== null && choices[index - 1]?.group !== choice.group ? choice.group : null;
          return (
            <Fragment key={`${index} ${choice.value}`}>
              {heading !== null && <SheetText style={styles.group}>{heading}</SheetText>}
              <Pressable
                role="option"
                aria-selected={on}
                disabled={choice.disabled}
                onPress={() => {
                  if (multiple) pick(on ? chosen.filter((v) => v !== choice.value) : choices.filter((c) => chosen.includes(c.value) || c === choice).map((c) => c.value));
                  else {
                    if (!on || !known.length) pick([choice.value]);
                    show(false);
                  }
                }}
                style={({ pressed }) => [styles.option, (choice.disabled || pressed) && styles.faint]}
              >
                <SheetText style={on && styles.on}>{choice.text}</SheetText>
              </Pressable>
            </Fragment>
          );
        })}
      </Sheet>
    </>
  );
}
/** The words in it are its choices, which a label around it does not say. */
Select.isControl = true;

function SheetText({ style, children }: { style?: StyleProp<TextStyle>; children: ReactNode }): ReactNode {
  return <Text style={[styles.text, useColorScheme() === 'dark' && styles.lightText, style]}>{children}</Text>;
}

/** A list that comes up from the bottom of the screen; a press beside it or the back button closes it. */
function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: readonly (ReactElement | null)[] }): ReactNode {
  const dark = useColorScheme() === 'dark';
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessible={false} style={styles.outside} onPress={onClose} />
      <View aria-modal style={[styles.sheet, dark && styles.darkSheet]}>
        <ScrollView>{children}</ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center' },
  outside: { flex: 1 },
  sheet: { maxHeight: '60%', paddingVertical: 12, paddingBottom: 32, borderTopLeftRadius: 16, borderTopRightRadius: 16, backgroundColor: '#ffffff', boxShadow: '0 -4px 24px rgba(0, 0, 0, 0.16)' },
  darkSheet: { backgroundColor: '#1c1c1e' },
  option: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 20 },
  group: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4, fontSize: 13, opacity: 0.6 },
  text: { fontSize: 16, color: '#111111' },
  lightText: { color: '#f2f2f2' },
  on: { fontWeight: '600' },
  faint: { opacity: 0.4 },
});
