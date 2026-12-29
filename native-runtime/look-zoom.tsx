import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { View, type HostInstance, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { attach } from './element-ref';
import { cssNumber } from './look-css';
import { splitStyle, withStyle } from './skin-split';

export interface ZoomedProps {
  /** what the element is: a View when nothing is said */
  zoomed?: ComponentType<any>;
  /** its `zoom`: `1.2`, `'120%'` */
  by?: number | string | null;
  style?: any;
  /** as they are written in the element: words are in a Text of their own by then */
  children?: any;
  ref?: any;
  onLayout?: (event: LayoutChangeEvent) => void;
  [handler: `on${string}`]: ((...given: any[]) => any) | object | null | undefined;
  [prop: string]: any;
}

/** What is no length: it is the same at every zoom. */
const PLAIN = /^(?:zIndex|flex|flexGrow|flexShrink|aspectRatio|transform.*)$/;
/** Its size, which is a share of the box around it or a length of its own. */
const LIMITS = ['minHeight', 'maxHeight'] as const;

/**
 * `zoom`: the element and everything in it is drawn larger or smaller, and takes as much room as it is drawn in. A phone
 * only knows to scale what it draws, so a box around it takes the room: it is as wide as the element is told to be, the
 * element fills it, and it is made as high as the element comes out.
 */
export function Zoomed({ zoomed: Host = View, by, style, ref, onLayout, ...props }: ZoomedProps): ReactNode {
  const zoom = Math.max(cssNumber(by) ?? 1, 0) || 1;
  const { around, own } = splitStyle(style);
  const node = useRef<HostInstance | null>(null);
  const given = useRef(ref);
  given.current = ref;
  const [take] = useState(() => (host: HostInstance | null) => {
    node.current = host;
    const detach = host ? attach(given.current, host) : undefined;
    return () => {
      node.current = null;
      detach?.();
    };
  });
  const [height, setHeight] = useState<number>();
  // measured before anything shows, so that nothing jumps
  useLayoutEffect(() => {
    if (node.current) setHeight(node.current.offsetHeight);
  });
  const isHigh = around.height !== undefined && around.height !== 'auto';
  const room: ViewStyle = { ...zoomedBy(zoom, around), ...(!isHigh && height !== undefined && { height: height * zoom }) };
  const upTo = Object.fromEntries(LIMITS.flatMap((limit) => (typeof around[limit] === 'number' ? [[limit, around[limit]]] : [])));
  const filling: ViewStyle = { width: `${100 / zoom}%`, flexShrink: 0, transformOrigin: [0, 0, 0], transform: [{ scale: zoom }], ...(isHigh ? { height: `${100 / zoom}%` } : upTo) };
  return (
    <View style={room} pointerEvents="box-none">
      <Host
        {...props}
        ref={take}
        style={withStyle(own, filling)}
        onLayout={(event: LayoutChangeEvent) => {
          onLayout?.(event);
          if (node.current) setHeight(node.current.offsetHeight);
        }}
      />
    </View>
  );
}

/** Where an element stands and how large it is, for the box that has its room: lengths are as long as they are drawn. */
function zoomedBy(zoom: number, place: ViewStyle): ViewStyle {
  const lengths = Object.entries(place).map(([name, value]) => [name, typeof value === 'number' && !PLAIN.test(name) ? value * zoom : value]);
  const room = Object.fromEntries(lengths) as ViewStyle;
  if (!Array.isArray(place.transform)) return room;
  // a move by points is one by as many zoomed ones
  const moved = place.transform.map((one) => Object.fromEntries(Object.entries(one).map(([name, value]) => [name, name.startsWith('translate') && typeof value === 'number' ? value * zoom : value])));
  return { ...room, transform: moved as unknown as ViewStyle['transform'] };
}
