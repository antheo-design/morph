import type { ComponentType, ElementType, ReactNode, Ref } from 'react';
import { StyleSheet, type HostInstance, type Role, type StyleProp, type TextStyle } from 'react-native';
import { Anchor } from './element-anchor';
import { Box } from './element-box';
import { textProps, unlessHidden } from './element-props';
import { tagLook } from './element-tags';
import type { ButtonAttributes, LinkAttributes } from './element-types';
import { Button } from './form-form';
import { ScopedText, TextScope, useTextStyle, type Lines } from './text-scope';

export type AnyProps = Omit<ButtonAttributes, 'type'> &
  LinkAttributes & {
    ref?: Ref<HostInstance>;
    type?: ButtonAttributes['type'];
    /** a component, or the name of a web element such as `'a'` or `'h2'`, which code without types has as any text */
    as: ElementType | string;
    textStyle?: StyleProp<TextStyle>;
    row?: boolean;
    /** the page has no style sheet that takes away how a browser shows headings, paragraphs and lists */
    plain?: boolean;
  };

/** What an element is to a screen reader by its tag alone. */
const ROLES: Readonly<Record<string, Role>> = {
  article: 'article', aside: 'complementary', dialog: 'dialog', fieldset: 'group', figure: 'figure', footer: 'contentinfo', form: 'form', header: 'banner', hr: 'separator', li: 'listitem',
  main: 'main', nav: 'navigation', ol: 'list', table: 'table', td: 'cell', th: 'columnheader', tr: 'row', ul: 'list',
};
/** The elements whose content is one piece of text. */
const WORDS = new Set(['p', 'span', 'b', 'strong', 'em', 'i', 'small', 'code', 'label', 'time', 'sub', 'sup', 'u', 's', 'ins', 'del', 'mark', 'kbd', 'samp', 'cite', 'var', 'dfn', 'abbr', 'q', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** An element whose tag is only known when it runs (`<Tag {...props}>`): what that web element is on a phone. */
export function Element({ numberOfLines, ellipsizeMode, ...props }: AnyProps & Lines): ReactNode {
  const element = <Drawn {...props} />;
  // whoever draws the words, a component or the child of one, hears how many lines they may take
  return numberOfLines === undefined ? element : <TextScope numberOfLines={numberOfLines} ellipsizeMode={ellipsizeMode}>{element}</TextScope>;
}

function Drawn({ as: tag, textStyle: said, row, plain = false, ...props }: AnyProps): ReactNode {
  const around = useTextStyle();
  if (typeof tag !== 'string') {
    const Component = tag as ComponentType<typeof props>;
    // a component takes a style for its box; the words in it take the text style from around them, as they inherit it on the web
    return <TextScope style={said}><Component {...props} /></TextScope>;
  }
  const look = tagLook(tag, around, { text: StyleSheet.flatten(said) ?? {}, box: StyleSheet.flatten(props.style) ?? {} }, plain && !(tag === 'a' && !props.href));
  const textStyle = look.text ? [look.text, said] : said;
  if (look.box) props.style = [look.box, props.style];
  if (tag === 'button') return <Button {...props} textStyle={textStyle} row={row} />;
  if (tag === 'a') return <Anchor {...props} textStyle={textStyle} row={row} />;
  if (WORDS.has(tag)) {
    const { ref, style, hidden, ...words } = props;
    return <ScopedText ref={ref} role={/^h\d$/.test(tag) ? 'heading' : undefined} {...textProps(words)} style={unlessHidden([textStyle, style], hidden)} />;
  }
  return <Box role={ROLES[tag]} {...props} textStyle={textStyle} row={row} />;
}
