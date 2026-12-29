import { createContext, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, TextInput, type StyleProp, type TextInputInstance, type ViewStyle } from 'react-native';
import { resolved, type PartProps } from './lib-part';
import { IDLE, useControlled } from './lib-state';
import { Content } from './text-content';

/** `input-otp`: one field that nobody sees, over the slots that show its characters. */

export const REGEXP_ONLY_DIGITS = '^\\d+$';
export const REGEXP_ONLY_CHARS = '^[a-zA-Z]+$';
export const REGEXP_ONLY_DIGITS_AND_CHARS = '^[a-zA-Z0-9]+$';

/** One character of the code, or the place of one. */
export interface SlotProps {
  char: string | null;
  isActive: boolean;
  hasFakeCaret: boolean;
  placeholderChar: string | null;
}

/** What `render` is given, and what the context holds. */
export interface RenderProps {
  slots: SlotProps[];
  isFocused: boolean;
  isHovering: boolean;
}

export const OTPInputContext = createContext<RenderProps>({ slots: [], isFocused: false, isHovering: false });

export interface OTPInputProps extends PartProps {
  maxLength: number;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  onComplete?: (value: string) => void;
  pattern?: string;
  containerClassName?: string;
  containerStyle?: PartProps['style'];
  autoFocus?: boolean;
  inputMode?: 'numeric' | 'text';
  /** shown in the slots while nothing is typed */
  placeholder?: string;
  /** makes what is pasted into a code: `(text) => text.replaceAll('-', '')` */
  pasteTransformer?: (pasted: string) => string;
  /** draws the slots, in the place of children that read the context */
  render?: (props: RenderProps) => ReactNode;
}

export function OTPInput({ maxLength, value, defaultValue = '', onChange, onComplete, pattern, containerStyle, style, textStyle, children, disabled, autoFocus, inputMode = 'numeric', placeholder, pasteTransformer, render, ...props }: OTPInputProps): ReactNode {
  const [text, set] = useControlled(value, defaultValue, onChange);
  const [isFocused, focus] = useState(false);
  const field = useRef<TextInputInstance>(null);
  const allowed = pattern ? new RegExp(pattern) : null;
  const type = (written: string): void => {
    // more than one character at once is a paste, put where the last one was
    const isPasted = !!pasteTransformer && written.length - text.length > 1 && written.startsWith(text);
    const next = isPasted ? (text + pasteTransformer(written.slice(text.length))).slice(0, maxLength) : written;
    if (next.length > maxLength || (next && allowed && !allowed.test(next))) return;
    set(next);
    if (next.length === maxLength) onComplete?.(next);
  };
  const active = Math.min(text.length, maxLength - 1);
  const slots = Array.from({ length: maxLength }, (_, i) => ({ char: text[i] ?? null, isActive: isFocused && i === active, hasFakeCaret: isFocused && i === text.length, placeholderChar: text ? null : (placeholder?.[i] ?? null) }));
  const drawn: RenderProps = { slots, isFocused, isHovering: false };
  return (
    <Pressable accessible={false} onPress={() => field.current?.focus()} style={resolved(containerStyle ?? style, IDLE) as StyleProp<ViewStyle>}>
      <OTPInputContext value={drawn}>
        <Content style={resolved(textStyle, IDLE)}>{render ? render(drawn) : children}</Content>
      </OTPInputContext>
      <TextInput
        ref={field}
        value={text}
        onChangeText={type}
        onFocus={() => focus(true)}
        onBlur={() => focus(false)}
        editable={!disabled}
        autoFocus={autoFocus}
        maxLength={pasteTransformer ? undefined : maxLength}
        inputMode={inputMode}
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        aria-label={props['aria-label']}
        caretHidden
        style={[StyleSheet.absoluteFill, { opacity: 0.02 }]}
      />
    </Pressable>
  );
}
