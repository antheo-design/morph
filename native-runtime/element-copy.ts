import { createElement, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import { lookOf } from './element-kept';
import { MadeElement } from './element-made';

type Props = { readonly [name: string]: unknown };
/** What React keeps of what it drew: a view, a text in one, or something that only holds others. */
interface Drawn {
  readonly type: ComponentType<Props>;
  readonly memoizedProps: unknown;
  readonly child: Drawn | null;
  readonly sibling: Drawn | null;
}

/** Where an element stands is said by the box of its copy. */
const PLACES = /^(?:position|top|right|bottom|left|start|end|inset|margin|flex|alignSelf|zIndex)/;

/** React has a name for a native view, and makes one of it as of a component. */
const isView = ({ type }: Drawn): boolean => typeof (type as unknown) === 'string';

/** The views that were drawn, as markup of the same ones. */
function redrawn(drawn: Drawn | null): ReactNode[] {
  const list: ReactNode[] = [];
  for (let one = drawn; one; one = one.sibling) {
    if (typeof one.memoizedProps === 'string') list.push(one.memoizedProps);
    else if (isView(one)) list.push(createElement(one.type, { ...without(one.memoizedProps as Props), key: list.length }, ...redrawn(one.child)));
    else list.push(...redrawn(one.child));
  }
  return list;
}

/** Nobody holds the copy, goes to it by a name or hears from it, as listeners are not copied in a browser either. */
const without = (props: Props): Props => Object.fromEntries(Object.entries(props).filter(([name, value]) => !/^(?:children|ref|nativeID|testID|id)$/.test(name) && typeof value !== 'function'));

class Copy extends MadeElement {
  private readonly of: { readonly drawn: Drawn; readonly look: Props } | null;

  constructor(element: HostInstance | null | undefined) {
    super(false);
    const { __internalInstanceHandle: drawn } = (element ?? {}) as { __internalInstanceHandle?: Drawn };
    this.of = element && drawn ? { drawn, look: lookOf(element) } : null;
    this.views = this.of ? redrawn(this.of.drawn.child) : [];
  }

  private readonly views: ReactNode[];

  /** What the element looked like when it was copied. `isSeen`: also when it was hidden then. */
  override copy(isSeen = false): ReactNode {
    const { drawn, look } = this.of ?? {};
    if (!drawn || !look) return null;
    const style = Object.fromEntries(Object.entries(look).filter(([name]) => !PLACES.test(name) && !(isSeen && name === 'opacity')));
    // a size that the copy is given is its own
    const given = StyleSheet.flatten(this.now as StyleProp<ViewStyle>) as Props;
    for (const side of ['width', 'height']) if (given[side] !== undefined) style[side] = '100%';
    return createElement(drawn.type, { ...without(drawn.memoizedProps as Props), style }, ...this.views);
  }
}

/** `element.cloneNode(true)`: the same views once more, to fly where the element is not. */
export const makeCopy = (element: HostInstance | null | undefined): Copy => new Copy(element);
