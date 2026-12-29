import { Children, cloneElement, Fragment, isValidElement, use, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { Text, unstable_TextAncestorContext as InsideText, type TextProps } from 'react-native';
import { ScopedText, TextScope, type MovingText } from './text-scope';

export interface ContentProps {
  children?: ReactNode;
  /** the text style of the box around it, which a Text does not take over by itself */
  style?: MovingText;
  /** its line height as a share of the size of the text, when text of another size inside takes it over */
  leading?: number;
  /** its size as a share of the size around it */
  size?: number;
  /** how many lines its words may take, and how they end when there are more */
  numberOfLines?: number;
  ellipsizeMode?: TextProps['ellipsizeMode'];
  /** the children stand in a row: each is an item of its own. Otherwise text and the Text elements beside it read as one sentence */
  row?: boolean;
  /** draws the words when their style moves: the Animated.Text of Reanimated */
  as?: ComponentType<TextProps>;
}

/**
 * Children that may be text. A phone shows text only inside a Text, and whoever renders `{children}` or `{label}` cannot
 * know which it was given: a string gets a Text here, and an element stays as it is.
 */
export function Content({ children, style, leading, size, row = false, as, ...lines }: ContentProps): ReactNode {
  const isSentence = use(InsideText);
  return <TextScope style={style} leading={leading} size={size} {...(as ? { as } : {})}>{isSentence ? children : withText(children, row, lines)}</TextScope>;
}

/**
 * The text in some children, for a screen reader: a label names the control inside it, a title the dialog around it.
 * What stands in a control (the options of a select) is its value, not its name: such a component says `isControl`.
 */
export function textOf(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      if (!isValidElement<{ children?: ReactNode }>(child) || (child.type as { isControl?: boolean }).isControl) return '';
      return textOf(child.props.children);
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type Words = string | number | bigint;
type Child = Words | ReactElement;

const isText = (child: ReactNode): child is Words => typeof child === 'string' || typeof child === 'number' || typeof child === 'bigint';
const isInline = (child: ReactNode): boolean => isValidElement(child) && (child.type === Text || child.type === ScopedText);
const isFragment = (child: ReactNode): child is ReactElement<{ children?: ReactNode }> => isValidElement(child) && child.type === Fragment;

/** The children with their words in Text: what is left is elements, which any box takes. */
function withText(children: ReactNode, row: boolean, lines: Pick<TextProps, 'numberOfLines' | 'ellipsizeMode'>): ReactElement[] {
  const out: ReactElement[] = [];
  let sentence: Child[] = [];
  const end = (): void => {
    const words = trimmed(sentence);
    sentence = [];
    // Text elements with no text beside them are paragraphs of their own
    if (words.some(isText)) out.push(<ScopedText key={`text ${out.length}`} {...lines}>{words}</ScopedText>);
    else out.push(...words.filter((word): word is ReactElement => !isText(word)));
  };
  // toArray has taken lists apart and left out what renders nothing: a child is text or an element
  for (const child of Children.toArray(children) as Child[]) {
    if (isText(child) || (!row && isInline(child))) {
      sentence.push(child);
      continue;
    }
    end();
    out.push(isFragment(child) ? cloneElement(child, undefined, withText(child.props.children, row, lines)) : child);
  }
  end();
  return out;
}

/** White space at the edges of a sentence is not shown on the web, and neither is a sentence of nothing else. */
function trimmed(sentence: Child[]): Child[] {
  const words = [...sentence];
  const [first] = words;
  if (typeof first === 'string') words[0] = first.replace(/^[ \t\n\r]+/, '');
  const last = words[words.length - 1];
  if (typeof last === 'string') words[words.length - 1] = last.replace(/[ \t\n\r]+$/, '');
  return words.filter((word) => word !== '');
}
