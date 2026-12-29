import { createContext, isValidElement, use, useCallback, useId, useLayoutEffect, useState, type ReactNode } from 'react';
import { ScrollView, type ColorValue, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { viewProps } from './element-props';
import { Part, resolved, type PartProps } from './lib-part';
import { IDLE, useControlled } from './lib-state';
import { Content } from './text-content';
import { ScopedInput } from './text-scope';

/** `cmdk`: a field over a list whose items are shown when what is typed is in them, in the order they are written. */

interface Command {
  search: string;
  setSearch: (search: string) => void;
  matches: (value: string, keywords?: readonly string[]) => boolean;
  choose: (value: string) => void;
  /** an item that is shown says so, for the empty message and the headings */
  join: (id: string, group: string | null) => () => void;
  shown: ReadonlyMap<string, string | null>;
}

const Around = createContext<Command | null>(null);
const Group_ = createContext<string | null>(null);

function useCommand(): Command {
  const command = use(Around);
  if (!command) throw new Error('A part of a command list stands outside <Command>');
  return command;
}

/** The text in some children: what an item without a `value` is found by. */
function textOf(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return (children as ReactNode[]).map(textOf).join(' ').replace(/\s+/g, ' ').trim();
  return isValidElement<{ children?: ReactNode }>(children) ? textOf(children.props.children) : '';
}

export interface CommandProps extends PartProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  filter?: (value: string, search: string, keywords?: string[]) => number;
  shouldFilter?: boolean;
  loop?: boolean;
  label?: string;
}

function CommandRoot({ children, value, defaultValue = '', onValueChange, filter, shouldFilter = true, loop: _loop, label, ...props }: CommandProps): ReactNode {
  const [, choose] = useControlled(value, defaultValue, onValueChange);
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState<ReadonlyMap<string, string | null>>(new Map());
  const join = useCallback((id: string, group: string | null) => {
    setShown((old) => new Map(old).set(id, group));
    return () =>
      setShown((old) => {
        const next = new Map(old);
        next.delete(id);
        return next;
      });
  }, []);
  const matches = (text: string, keywords?: readonly string[]): boolean => {
    if (!shouldFilter || !search) return true;
    if (filter) return filter(text, search, keywords && [...keywords]) > 0;
    return [text, ...(keywords ?? [])].join(' ').toLowerCase().includes(search.toLowerCase());
  };
  return (
    <Around value={{ search, setSearch, matches, choose, join, shown }}>
      <Part aria-label={label} {...props}>{children}</Part>
    </Around>
  );
}

function Input({ value, onValueChange, placeholder, placeholderTextColor, style, autoFocus, disabled, ...props }: PartProps & { value?: string; onValueChange?: (search: string) => void; placeholder?: string; placeholderTextColor?: ColorValue; autoFocus?: boolean }): ReactNode {
  const { search, setSearch } = useCommand();
  // a field its owner holds is searched by what the owner gives, also when that is not what was typed
  useLayoutEffect(() => {
    if (value !== undefined) setSearch(value);
  }, [value, setSearch]);
  return (
    <ScopedInput
      value={value ?? search}
      onChangeText={(next) => {
        if (value === undefined) setSearch(next);
        onValueChange?.(next);
      }}
      placeholder={placeholder}
      placeholderTextColor={placeholderTextColor}
      {...viewProps(props)}
      aria-label={props['aria-label'] ?? placeholder}
      autoFocus={autoFocus}
      editable={!disabled}
      autoCorrect={false}
      autoCapitalize="none"
      style={resolved(style, IDLE) as StyleProp<TextStyle>}
    />
  );
}

function List({ children, style, textStyle, ...props }: PartProps): ReactNode {
  return (
    <ScrollView {...viewProps(props)} keyboardShouldPersistTaps="handled" nestedScrollEnabled style={[{ flexGrow: 0 }, resolved(style, IDLE) as StyleProp<ViewStyle>]}>
      <Content style={resolved(textStyle, IDLE)}>{children}</Content>
    </ScrollView>
  );
}

function Empty(props: PartProps): ReactNode {
  return useCommand().shown.size ? null : <Part {...props} />;
}

function Group({ heading, children, value: _value, forceMount, ...props }: PartProps & { heading?: ReactNode; value?: string; forceMount?: boolean }): ReactNode {
  const id = useId();
  const command = useCommand();
  const any = [...command.shown.values()].includes(id);
  // its items stay mounted while none is shown: each decides for itself
  return (
    <Group_ value={id}>
      <Part {...props} hidden={!any && !!command.search && !forceMount}>
        {heading === undefined ? null : <Part>{heading}</Part>}
        {children}
      </Part>
    </Group_>
  );
}

function Item({ value, keywords, onSelect, children, disabled, forceMount, ...props }: PartProps & { value?: string; keywords?: string[]; onSelect?: (value: string) => void; forceMount?: boolean }): ReactNode {
  const command = useCommand();
  const group = use(Group_);
  const id = useId();
  const text = value ?? textOf(children);
  const shown = forceMount || command.matches(text, keywords);
  const join = command.join;
  useLayoutEffect(() => (shown ? join(id, group) : undefined), [shown, join, id, group]);
  if (!shown) return null;
  return (
    <Part
      role="menuitem"
      {...props}
      disabled={disabled}
      state={{ disabled }}
      act={() => {
        command.choose(text);
        onSelect?.(text);
      }}
    >
      {children}
    </Part>
  );
}

function Separator({ alwaysRender, ...props }: PartProps & { alwaysRender?: boolean }): ReactNode {
  return useCommand().search && !alwaysRender ? null : <Part role="separator" {...props} />;
}

function Loading(props: PartProps & { progress?: number }): ReactNode {
  const { progress: _progress, ...rest } = props;
  return <Part role="progressbar" {...rest} />;
}

export const Command = Object.assign(CommandRoot, { Input, List, Empty, Group, Item, Separator, Loading });
export const CommandInput = Input;
export const CommandList = List;
export const CommandEmpty = Empty;
export const CommandGroup = Group;
export const CommandItem = Item;
export const CommandSeparator = Separator;
