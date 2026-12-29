import type { Moves } from './text-scope';
import { useEffect, useLayoutEffect, useReducer, useRef, useState, use, type ComponentType, type ReactNode } from 'react';
import { Pressable, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import { press, syntheticEvent } from './element-events';
import { unlessHidden, viewProps } from './element-props';
import { useField } from './form-field';
import { Form, type FieldElement, type FieldRef, type FormScope } from './form-scope';
import type { FieldAttributes } from './form-text';

export interface ChoiceState {
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  pressed: boolean;
}

type ChoiceStyle = StyleProp<ViewStyle | Moves>;

export interface ChoiceProps extends Omit<FieldAttributes, 'style'> {
  ref?: FieldRef;
  /** what is sent for it while it is on; `on` when not given */
  value?: string | number | readonly string[];
  checked?: boolean;
  defaultChecked?: boolean;
  readOnly?: boolean;
  style?: ChoiceStyle | ((state: ChoiceState) => ChoiceStyle);
  /** the component the box is drawn with, a Pressable by itself: one that moves lets its style have a transition */
  as?: ComponentType<any>;
  /** told whether it is on, at first and at every change, for what stands beside it (`peer-checked`) */
  onChecked?: (checked: boolean) => void;
  /** told whether it shows a dash, as `onChecked` is: for a checkbox */
  onIndeterminate?: (indeterminate: boolean) => void;
  /** the fill while it is on (`accent-color`) */
  color?: ColorValue;
  /** `appearance: none`: only the style is drawn, no box, tick or dot */
  bare?: boolean;
}

const BLUE = '#0075ff';
const GREY = '#767676';

/** A checkbox with the browser's behaviour: its own state until `checked` is given, a name, a value, a label, a form. */
export function Checkbox({ onIndeterminate, ...props }: ChoiceProps): ReactNode {
  const [marked, setMarked] = useState(false);
  useLayoutEffect(() => {
    onIndeterminate?.(marked);
  }, [onIndeterminate, marked]);
  return <Choice kind="checkbox" {...props} indeterminate={marked} onMark={setMarked} />;
}

/** The radio buttons on screen by form and name: turning one on turns the others of its name off. */
const groups = new Map<FormScope | null, Map<string, Set<() => void>>>();

/** A radio button. Those with the same name in the same form are one group, whether or not their parent holds the value. */
export function Radio(props: ChoiceProps): ReactNode {
  return <Choice kind="radio" {...props} />;
}

interface ChoiceParts extends ChoiceProps {
  kind: 'checkbox' | 'radio';
  indeterminate?: boolean;
  onMark?: (marked: boolean) => void;
}

function Choice(props: ChoiceParts): ReactNode {
  const { kind, ref, id, name, value = 'on', checked, defaultChecked = false, required, readOnly, onChange, onInput, onClick, style, color = BLUE, bare, indeterminate = false, onMark, onChecked, as: Host = Pressable } = props;
  const [own, setOwn] = useState(defaultChecked);
  const on = checked ?? own;
  const now = useRef(on);
  const [, settle] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    now.current = on;
  });
  useLayoutEffect(() => {
    onChecked?.(on);
  }, [onChecked, on]);
  const form = use(Form);
  const [turnOff] = useState(() => () => {
    now.current = false;
    setOwn(false);
  });

  useEffect(() => {
    if (kind !== 'radio' || !name) return undefined;
    const names = groups.get(form) ?? new Map<string, Set<() => void>>();
    const group = names.get(name) ?? new Set();
    groups.set(form, names);
    names.set(name, group);
    group.add(turnOff);
    return () => {
      group.delete(turnOff);
      if (!group.size) names.delete(name);
      if (!names.size) groups.delete(form);
    };
  }, [kind, form, name, turnOff]);

  const turn = (next: boolean): void => {
    now.current = next;
    setOwn(next);
    if (kind === 'radio' && next && name) {
      for (const other of groups.get(form)?.get(name) ?? []) if (other !== turnOff) other();
    }
  };
  const activate = (): void => {
    if (field.disabled || readOnly) return;
    if (kind === 'radio' && now.current) return;
    turn(!now.current);
    onMark?.(false);
    onInput?.(syntheticEvent('input', field.element(), null));
    onChange?.(syntheticEvent('change', field.element(), null));
    settle();
  };

  const field = useField(
    {
      id, name, type: kind, disabled: props.disabled,
      read: () => String(value),
      write: () => {},
      entries: () => (now.current ? [String(value)] : []),
      // one that is told whether it is on stays so
      reset: () => turn(checked ?? defaultChecked),
      problem: () => (required && !now.current ? (kind === 'radio' ? 'Please select one of these options.' : 'Please check this box if you want to proceed.') : null),
      press: activate,
      element: {
        checked: { configurable: true, get: () => now.current, set: (next: boolean) => turn(!!next) },
        indeterminate: { configurable: true, get: () => indeterminate, set: (next: boolean) => onMark?.(!!next) },
      },
    },
    ref,
  );

  const look = (pressed: boolean): StyleProp<ViewStyle> => (typeof style === 'function' ? style({ checked: on, indeterminate, disabled: field.disabled, pressed }) : style) as StyleProp<ViewStyle>;
  const styled = (pressed: boolean): StyleProp<ViewStyle> => unlessHidden(bare ? look(pressed) : [box, look(pressed)], props.hidden);
  const round = kind === 'radio';
  const filled = on || indeterminate;
  const box: ViewStyle = {
    width: 13, height: 13, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: round ? 999 : 2.5,
    borderColor: filled ? color : GREY, backgroundColor: filled && !round ? color : '#ffffff', opacity: field.disabled ? 0.4 : 1,
  };
  return (
    <Host
      role={kind}
      {...viewProps({ ...props, style: undefined })}
      ref={(node: unknown) => (node ? field.ref(node as FieldElement) : undefined)}
      id={id}
      aria-label={props['aria-label'] ?? field.label}
      aria-checked={indeterminate ? 'mixed' : on}
      disabled={field.disabled}
      hitSlop={14}
      onPress={press(onClick, activate)}
      style={({ pressed }: { pressed: boolean }) => styled(pressed)}
    >
      {!bare && filled && (round ? <Dot color={color} /> : <Mark dash={indeterminate} />)}
    </Host>
  );
}

function Dot({ color }: { color: ColorValue }): ReactNode {
  return <View style={{ width: '60%', height: '60%', borderRadius: 999, backgroundColor: color }} />;
}

/** A tick is two sides of a turned box, so no icon is needed for it. */
function Mark({ dash }: { dash: boolean }): ReactNode {
  if (dash) return <View style={{ width: '60%', height: 2, backgroundColor: '#ffffff' }} />;
  return <View style={{ width: '35%', height: '65%', marginBottom: '15%', borderColor: '#ffffff', borderRightWidth: 2, borderBottomWidth: 2, transform: [{ rotate: '45deg' }] }} />;
}

