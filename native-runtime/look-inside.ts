import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Image } from 'react-native';

/** The tag of HTML that a component stands for: those of these helpers that are asked for it say it themselves. */
const tagOf = (type: unknown): string | undefined => (type === Image ? 'img' : typeof type === 'string' ? type : (type as { tag?: string }).tag);

/**
 * Whether one of these tags stands right in what an element was handed: what `:has(> img)` asks of `{children}`. A
 * component of your own is not looked into, for nothing says what it draws before it does.
 */
export const holdsTag = (node: ReactNode, tags: readonly string[]): boolean =>
  Children.toArray(node).some((child) => isValidElement<{ children?: ReactNode }>(child) && (child.type === Fragment ? holdsTag(child.props.children, tags) : tags.includes(tagOf(child.type) ?? '')));
