import type { ReactNode } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { Checkbox, Radio, type ChoiceProps } from './form-choice';
import { Button, type ButtonProps } from './form-form';
import { Hidden } from './form-hidden';
import { Range } from './form-range';
import { TextField, type TextFieldProps } from './form-text';

export interface InputProps extends Omit<TextFieldProps, 'style'> {
  style?: StyleProp<TextStyle>;
}

/** The words on a button that is an `<input>` without a value. */
const WORDS: Readonly<Record<string, string>> = { submit: 'Submit', reset: 'Reset' };

/** An `<input>` whose `type` is only known when it runs: the control a browser shows for it. */
export function Input({ type = 'text', ...props }: InputProps): ReactNode {
  if (type === 'checkbox') return <Checkbox {...(props as ChoiceProps)} />;
  if (type === 'radio') return <Radio {...(props as ChoiceProps)} />;
  if (type === 'range') return <Range {...props} />;
  if (type === 'hidden') return <Hidden {...props} />;
  if (type === 'submit' || type === 'reset' || type === 'button') return <Button {...(props as unknown as ButtonProps)} type={type}>{props.value === undefined ? WORDS[type] : String(props.value)}</Button>;
  return <TextField {...props} type={type} />;
}

/** A `<textarea>`. */
export function TextArea(props: TextFieldProps): ReactNode {
  return <TextField {...props} multiline />;
}
