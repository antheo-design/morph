import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Image, Pressable, StyleSheet, type HostInstance, type ImageErrorEvent, type ImageLoadEvent, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { syntheticEvent } from './element-events';
import { imageProps, pressableProps } from './element-props';
import { attach } from './element-ref';
import type { ImageAttributes, ImageElement, RefTo } from './element-types';

interface Size {
  width: number;
  height: number;
}

/**
 * An `<img>`. Without both a width and a height it takes what is missing from the picture itself, as on the web, once the
 * phone has read it: React Native's own Image would stay without a size. Its ref and its events know the picture's own
 * size, and one with a click handler can be pressed.
 */
export function Picture({ ref, onLoad, onError, ...attributes }: ImageAttributes & { ref?: RefTo<ImageElement> }): ReactNode {
  const { src } = attributes;
  const [natural, setNatural] = useState<Size | null>(null);
  const { width, height, style, ...props } = imageProps(attributes);
  const own = StyleSheet.flatten(style) as ImageStyle | undefined;
  // `auto` takes the size back that the picture has as an attribute
  const side = (said: ImageStyle['width'], attribute: typeof width): ImageStyle['width'] => (said === 'auto' ? undefined : (said ?? attribute));
  const given = { ...own, width: side(own?.width, width), height: side(own?.height, height) };
  const isSized = given.width !== undefined && given.height !== undefined;
  useEffect(() => {
    if (!src || isSized) return undefined;
    let shown = true;
    Image.getSize(src).then(
      (found) => shown && setNatural(found),
      () => {},
    );
    return () => {
      shown = false;
    };
  }, [src, isSized]);
  const free = given.width === undefined && given.height === undefined;
  const size = !isSized && natural ? { aspectRatio: natural.width / natural.height, width: free ? natural.width : undefined, maxWidth: '100%' as const } : null;

  const node = useRef<ImageElement>(null);
  /** the size of the picture that has loaded; null for one that could not */
  const loaded = useRef<{ src: string | undefined; size: Size | null } | null>(null);
  const latest = useRef(src);
  useEffect(() => {
    latest.current = src;
  });
  const take = useCallback(
    (view: HostInstance | null) => {
      if (!view) return undefined;
      const now = (): Size | null => (loaded.current?.src === latest.current ? (loaded.current?.size ?? null) : null);
      node.current = Object.defineProperties(view, {
        naturalWidth: { configurable: true, get: () => now()?.width ?? 0 },
        naturalHeight: { configurable: true, get: () => now()?.height ?? 0 },
        complete: { configurable: true, get: () => !latest.current || loaded.current?.src === latest.current },
      }) as ImageElement;
      return attach(ref as Ref<ImageElement> | undefined, node.current);
    },
    [ref],
  );
  const events = {
    onLoad: ({ nativeEvent }: ImageLoadEvent): void => {
      const { width: w, height: h } = nativeEvent.source;
      loaded.current = { src, size: { width: w, height: h } };
      if (node.current) onLoad?.(syntheticEvent('load', node.current, nativeEvent));
    },
    onError: ({ nativeEvent }: ImageErrorEvent): void => {
      loaded.current = { src, size: null };
      if (node.current) onError?.(syntheticEvent('error', node.current, nativeEvent));
    },
  };

  if (!attributes.onClick && !attributes.onDoubleClick && !attributes.onContextMenu) return <Image ref={take} {...props} {...events} style={[size, given]} />;
  // an Image hears no presses: the box around it has its place and its corners, and it fills that box
  const { objectFit, resizeMode, tintColor, ...box } = given;
  return (
    <Pressable aria-label={attributes.alt} {...pressableProps(attributes)} ref={take} style={[styles.box, size, box] as StyleProp<ViewStyle>}>
      <Image src={props.src} srcSet={props.srcSet} {...events} style={[StyleSheet.absoluteFill, { objectFit, resizeMode, tintColor }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({ box: { overflow: 'hidden' } });

/** what `:has(> img)` looks for */
Picture.tag = 'img';
