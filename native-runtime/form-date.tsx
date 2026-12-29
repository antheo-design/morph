import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { focusEvent, press, syntheticEvent } from './element-events';
import { viewProps } from './element-props';
import { readDate, sayDate, writeDate, type DateKind } from './form-dates';
import { useField } from './form-field';
import type { FieldElement, FieldRef } from './form-scope';
import { ScopedText } from './text-scope';
import type { TextFieldAttributes } from './form-text';

export interface DateFieldProps extends TextFieldAttributes {
  ref?: FieldRef;
  type?: DateKind;
  textStyle?: StyleProp<TextStyle>;
}

const text = (value: TextFieldAttributes['value']): string => (value === undefined || value === null ? '' : String(value));

/** An `<input>` of a day or a time: its box shows the value, and a press opens the system's picker. */
export function DateField(props: DateFieldProps): ReactNode {
  const { ref, id, name, type = 'date', value, defaultValue, required, readOnly, placeholder, onChange, onInput, onClick, onFocus, onBlur, style, textStyle } = props;
  const [own, setOwn] = useState(() => text(defaultValue));
  const shown = value === undefined ? own : text(value);
  const now = useRef(shown);
  const [, settle] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    now.current = shown;
  });
  const [open, setOpen] = useState(false);

  const take = (at: Date): void => {
    now.current = writeDate(type, at);
    setOwn(now.current);
    onInput?.(syntheticEvent('input', field.element(), null));
    onChange?.(syntheticEvent('change', field.element(), null));
    settle();
  };
  const limits = { minimumDate: readDate(type, text(props.min)) ?? undefined, maximumDate: readDate(type, text(props.max)) ?? undefined };
  const start = readDate(type, shown) ?? new Date();
  const left = (): void => void onBlur?.(focusEvent('blur', field.element(), null));
  const finish = (at: Date): void => {
    take(at);
    left();
  };
  const close = (): void => {
    setOpen(false);
    left();
  };
  const choose = (): void => {
    if (readOnly) return;
    onFocus?.(focusEvent('focus', field.element(), null));
    if (Platform.OS !== 'android') return setOpen(true);
    // Android's pickers are dialogs, one for the day and one for the time
    const time = (at: Date): void => DateTimePickerAndroid.open({ value: at, mode: 'time', onDismiss: left, onValueChange: (_, picked) => finish(picked) });
    if (type === 'time') time(start);
    else DateTimePickerAndroid.open({ value: start, mode: 'date', ...limits, onDismiss: left, onValueChange: (_, picked) => (type === 'datetime-local' ? time(picked) : finish(picked)) });
  };
  const field = useField(
    {
      id, name, type, disabled: props.disabled,
      read: () => now.current,
      write: setOwn,
      entries: () => [now.current],
      reset: () => setOwn(text(defaultValue)),
      problem: () => (required && !now.current ? 'Please fill out this field.' : null),
      press: choose,
      focus: choose,
      element: {
        valueAsDate: { configurable: true, get: () => readDate(type, now.current) },
        showPicker: { configurable: true, value: choose },
      },
    },
    ref,
  );
  return (
    <>
      <Pressable
        role="button"
        {...viewProps(props)}
        ref={(node) => (node ? field.ref(node as FieldElement) : undefined)}
        id={id}
        aria-label={props['aria-label'] ?? field.label}
        aria-valuetext={sayDate(type, shown)}
        disabled={field.disabled}
        onPress={press(onClick, choose)}
        style={[styles.box, style as StyleProp<ViewStyle>]}
      >
        <ScopedText numberOfLines={1} style={textStyle}>{sayDate(type, shown) || placeholder}</ScopedText>
      </Pressable>
      {Platform.OS !== 'android' && (
        <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
          <Pressable accessible={false} style={styles.outside} onPress={close} />
          <View aria-modal style={styles.sheet}>
            <DateTimePicker value={start} mode={type === 'time' ? 'time' : type === 'datetime-local' ? 'datetime' : 'date'} display={type === 'time' ? 'spinner' : 'inline'} {...limits} onValueChange={(_, picked) => take(picked)} />
          </View>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center' },
  outside: { position: 'absolute', inset: 0, backgroundColor: 'rgba(0, 0, 0, 0.3)' },
  sheet: { marginTop: 'auto', marginBottom: 'auto', marginHorizontal: 16, padding: 12, borderRadius: 16, backgroundColor: '#ffffff' },
});
