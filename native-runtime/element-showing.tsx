import { useCallback, useLayoutEffect, useRef, type ReactElement, type ReactNode, type Ref } from 'react';
import { StyleSheet, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import { onInner, within } from './element-around';
import { attach } from './element-ref';
import { restAt } from './element-written';

/**
 * Stands around an element that code hides, or fades, and whose own opacity hangs on something: what comes back once it
 * shows again is what its component says by then. A new opacity of the component's own takes the place of the one that code
 * wrote, as in a browser, and shows an element no sooner that code has hidden.
 */
export function Showing({ children }: { children: ReactElement }): ReactNode {
  const { ref, style } = within(children).props as { ref?: Ref<object>; style?: StyleProp<ViewStyle> };
  const { opacity } = StyleSheet.flatten(style) ?? {};
  const own = typeof opacity === 'number' ? opacity : 1;
  const view = useRef<HostInstance | null>(null);
  const now = useRef(own);
  const hold = useCallback(
    (node: object | null) => {
      view.current = node as HostInstance | null;
      if (!node) return undefined;
      restAt(node as HostInstance, now.current);
      const undo = attach(ref, node);
      return () => {
        view.current = null;
        undo();
      };
    },
    [ref],
  );
  useLayoutEffect(() => {
    if (now.current === own) return;
    now.current = own;
    if (view.current) restAt(view.current, own);
  }, [own]);
  return onInner(children, { ref: hold });
}

/** What a library's part gives the element inside it goes past this, to the element (lib-part.tsx). */
Showing.isAround = true;
