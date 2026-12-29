import { Children, Fragment, isValidElement, type FunctionComponent, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Content, type ContentProps } from './text-content';
import { ScopedText } from './text-scope';

/** One of those that stand in a Grid or a List. */
export interface Listed {
  key: string;
  node: ReactElement;
  /** the element itself, where `node` has something around it */
  own: ReactElement<any>;
}

/**
 * The components that draw several elements, or at times none. A Grid and a List put a box around each element, so they
 * have to know what such a component draws, and draw it in its place. Only one without hooks may be drawn like that.
 */
const open = new WeakSet<object>();
export const inCells = (component: object): void => void open.add(component);

/** `display: contents`: no box, only what is in it. */
const isNoBox = ({ type, props }: ReactElement<any>): boolean => type === View && StyleSheet.flatten(props.style)?.display === 'contents';

const isContent = (child: ReactElement<any>): child is ReactElement<ContentProps> => child.type === Content;

/** What a child is only a name for: the children of a fragment, or what a component draws; undefined for an element. */
function insideOf(child: ReactElement<any>): ReactNode {
  if (child.type === Fragment || isNoBox(child)) return child.props.children ?? null;
  return typeof child.type === 'function' && open.has(child.type) ? ((child.type as FunctionComponent)(child.props) as ReactNode) : undefined;
}

/** The children as a page counts them, those of fragments among them. Words are an item too, and nothing is none. */
export function listed(children: ReactNode): Listed[] {
  const items: Listed[] = [];
  let words: ReactNode[] = [];
  const end = (): void => {
    const own = <ScopedText>{words}</ScopedText>;
    if (words.join('').trim()) items.push({ key: `text ${items.length}`, node: own, own });
    words = [];
  };
  for (const child of Children.toArray(children)) {
    if (!isValidElement<any>(child)) {
      words.push(child);
      continue;
    }
    end();
    if (isContent(child)) {
      // what the component is given: each has a box of its own, with the style of the text around all of them
      items.push(...listed(child.props.children).map(({ key, node, own }) => ({ key: `${child.key} ${key}`, node: <Content {...child.props}>{node}</Content>, own })));
      continue;
    }
    const inside = insideOf(child);
    if (inside === undefined) items.push({ key: String(child.key), node: child, own: child });
    else items.push(...listed(inside).map((item) => ({ ...item, key: `${child.key} ${item.key}` })));
  }
  end();
  return items;
}
