import { createContext, use, type ComponentType, type ReactElement, type ReactNode, type Ref } from 'react';
import { StyleSheet, Text, TextInput, unstable_TextAncestorContext as InsideText, useColorScheme, type ColorValue, type HostInstance, type StyleProp, type TextInputInstance, type TextInputProps, type TextProps, type TextStyle } from 'react-native';
import { page, type Page } from './text-page';

/** The style that text takes over from the boxes around it, as it does on the web. */
type Scope = Pick<Page, 'style' | 'leading'> & {
  /** what draws it, when its style moves: the Animated.Text of Reanimated */
  as?: ComponentType<TextProps>;
  /** how many lines each text in it may take */
  lines?: Lines;
};

/** How many lines words may take, and how they end when there are more. */
export type Lines = Pick<TextProps, 'numberOfLines' | 'ellipsizeMode'>;

const Around = createContext<Scope | null>(null);

const night: Scope = { style: { ...page.style, ...page.dark }, leading: page.leading };
/** The page in the colours of the moment. Whether it has two is known for good, so the order of hooks never changes. */
const usePage = page.dark ? (): Scope => (useColorScheme() === 'dark' ? night : page) : (): Scope => page;

function useAround(): Scope {
  const bottom = usePage();
  return use(Around) ?? bottom;
}

/** The style of a text, with what Reanimated reads in it when the text moves: for the Animated.Text that `as` gives. */
/** What Reanimated reads in a style besides what React Native does. A curve or a time from a variable stands in one by itself. */
export type Moves = { [property in `transition${'Property' | 'Duration' | 'Delay' | 'TimingFunction'}` | `animation${'Name' | 'Duration' | 'Delay' | 'TimingFunction' | 'IterationCount' | 'Direction' | 'FillMode' | 'PlayState'}`]?: unknown };
export type MovingText = StyleProp<TextStyle & Moves>;

export interface TextScopeProps extends Lines {
  children?: ReactNode;
  style?: MovingText;
  /** the height of a line as a share of the size of the text, for text of any size inside */
  leading?: number;
  /** the size of the text as a share of the size around: `0.9em` */
  size?: number;
  /** draws the text inside it, when the style handed down moves to a new value (`transitionProperty`) */
  as?: ComponentType<TextProps>;
}

/** Hands a text style down to the text inside it, also through other components. */
export function TextScope({ children, style, leading, size, as, ...lines }: TextScopeProps): ReactNode {
  const around = useAround();
  const given = use(Around);
  // a style that is there at times only is no reason for what is inside to be made anew, which would lose its state
  if (!style && leading === undefined && size === undefined && lines.numberOfLines === undefined) return <Around value={given}>{children}</Around>;
  const scope = inside(around, sized(around, style, size), leading, as);
  return <Around value={lines.numberOfLines === undefined ? scope : { ...scope, lines }}>{children}</Around>;
}

/** What a portal puts on the page itself: what is around it says nothing of the text in it. */
export function PageText({ children }: { children?: ReactNode }): ReactNode {
  return <Around value={null}>{children}</Around>;
}

/** A style with its size in points, where it is said as a share of the size around. */
function sized(around: Scope, style: MovingText, size?: number): TextStyle {
  const own = StyleSheet.flatten(style) ?? {};
  return size === undefined || around.style.fontSize === undefined ? own : { ...own, fontSize: Math.round(around.style.fontSize * size * 100) / 100 };
}

function inside(around: Scope, said: TextStyle, leading?: number, as: Scope['as'] = around.as): Scope {
  // an entry without a value (`color: undefined`) is one that takes over what is around: `inherit`
  const own = Object.fromEntries(Object.entries(said).filter(([, value]) => value !== undefined)) as TextStyle;
  const style = { ...around.style, ...own };
  const share = leading ?? (own.lineHeight === undefined ? around.leading : undefined);
  // a line that is a share of its text grows with it; in points it stays what it is
  const changes = own.lineHeight === undefined && (leading !== undefined || own.fontSize !== undefined);
  if (changes && share !== undefined && style.fontSize !== undefined) style.lineHeight = Math.round(style.fontSize * share * 100) / 100;
  return { style, leading: share, ...(as ? { as } : {}), ...(around.lines ? { lines: around.lines } : {}) };
}

/** The style of text at this place: what is around it, and what is said here over it. */
export function useTextStyle(style?: StyleProp<TextStyle>, leading?: number, size?: number): TextStyle {
  const around = useAround();
  return style || leading !== undefined || size !== undefined ? inside(around, sized(around, style, size), leading).style : around.style;
}

/** Tells what stands in it the style of the text around it: `<AskText>{(around) => <Path fill={around.color} />}</AskText>`. */
export function AskText({ children }: { children: (around: TextStyle) => ReactElement }): ReactElement {
  return children(useTextStyle());
}

/** What a style that is handed to a box says about the text in it, which on a phone the box has to hand on itself. */
export function textOf(style: StyleProp<TextStyle>): TextStyle | undefined {
  const own = Object.entries(StyleSheet.flatten(style) ?? {}).filter(([name]) => /^(?:color|font|lineHeight$|letterSpacing$|text)/.test(name));
  return own.length ? Object.fromEntries(own) : undefined;
}

export type ScopedTextProps = Omit<TextProps, 'style'> & Pick<TextScopeProps, 'leading' | 'size' | 'as'> & { /** what is put among its words is told how large they are */ tells?: boolean; ref?: Ref<HostInstance>; style?: MovingText };

/** A Text that takes over what the components around it say about text. Inside another Text it already does. */
export function ScopedText({ style, leading, size, as, tells, children, ...props }: ScopedTextProps): ReactNode {
  const scoped = useTextStyle(style, leading, size);
  const around = useAround();
  const Host = as ?? around.as ?? Text;
  const words = tells ? <TextScope style={style} leading={leading} size={size}>{children}</TextScope> : children;
  const isPart = use(InsideText);
  return <Host {...(isPart ? {} : around.lines)} {...props} style={!isPart ? scoped : size === undefined ? style : sized(around, style, size)}>{words}</Host>;
}

/** A field of text in the style of the text around it. */
export function ScopedInput({ style, ...props }: TextInputProps & { ref?: Ref<TextInputInstance> }): ReactNode {
  return <TextInput {...props} style={[useFieldStyle(props.multiline), style]} />;
}

/** The style around a field. iOS moves the words of a field of one line off its middle when the line has a height. */
export function useFieldStyle(multiline = false): TextStyle {
  const { lineHeight, ...style } = useTextStyle();
  return multiline ? { ...style, lineHeight } : style;
}

export type ScopedIconProps<Props> = Props & { as: ComponentType<Props>; color?: ColorValue; ref?: Ref<any> };

/** An icon, or another drawing, in the colour of the text around it, unless it is given one: `currentColor` is none. */
export function ScopedIcon<Props extends { color?: ColorValue }>({ as: Icon, color, ...props }: ScopedIconProps<Props>): ReactNode {
  const { style } = useAround();
  const isOwn = color != null && !(typeof color === 'string' && /^(?:currentcolor|inherit)$/i.test(color));
  return <Icon {...(props as unknown as Props)} color={isOwn ? color : style.color} />;
}
