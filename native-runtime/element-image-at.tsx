import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Image, StyleSheet, View, type HostInstance, type ImageStyle, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Picture } from './element-image';
import { attach } from './element-ref';
import type { ImageAttributes, ImageElement, RefTo } from './element-types';

interface Size {
  width: number;
  height: number;
}

export interface PictureAtProps extends ImageAttributes {
  /** `object-position`, as CSS has it: `50% 20%`, `right top`, `left 12px` */
  at?: string | null;
  ref?: RefTo<ImageElement>;
}

/**
 * An `<img>` with an `object-position`. React Native always shows the middle of a picture that is cut, so the picture is
 * drawn as large as all of it is, in a box that cuts it, and stands in that where it is told to.
 */
export function PictureAt({ at, style, ref, ...attributes }: PictureAtProps): ReactNode {
  const { src } = attributes;
  const [natural, setNatural] = useState<(Size & { src: string }) | null>(null);
  const [box, setBox] = useState<Size | null>(null);
  useEffect(() => {
    if (!src) return undefined;
    let shown = true;
    Image.getSize(src).then(
      (size) => shown && setNatural({ ...size, src }),
      () => {},
    );
    return () => {
      shown = false;
    };
  }, [src]);
  const inner = useRef<ImageElement>(null);
  // the box is the element to who asks for its size, and knows the picture it holds
  const take = useCallback(
    (view: HostInstance | null) =>
      view
        ? attach(
            ref as Ref<ImageElement> | undefined,
            Object.defineProperties(view, {
              naturalWidth: { configurable: true, get: () => inner.current?.naturalWidth ?? 0 },
              naturalHeight: { configurable: true, get: () => inner.current?.naturalHeight ?? 0 },
              complete: { configurable: true, get: () => inner.current?.complete ?? false },
            }) as ImageElement,
          )
        : undefined,
    [ref],
  );
  const { objectFit, resizeMode, tintColor, ...around } = (StyleSheet.flatten(style) ?? {}) as ImageStyle;
  const fit = objectFit ?? 'fill';
  // until both sizes are known it stands in the middle
  const drawn: ImageStyle = box && natural && natural.src === src && natural.width > 0 && natural.height > 0 && fit !== 'fill' ? placed(natural, box, fit, at ?? '') : { ...StyleSheet.absoluteFill, objectFit: fit };
  return (
    <View
      ref={take}
      style={[around as StyleProp<ViewStyle>, styles.box]}
      onLayout={({ nativeEvent: { layout } }: LayoutChangeEvent) => setBox((was) => (was?.width === layout.width && was.height === layout.height ? was : { width: layout.width, height: layout.height }))}
    >
      <Picture {...attributes} ref={inner} style={[{ resizeMode, tintColor }, drawn]} />
    </View>
  );
}

/** A picture as large as it is drawn, at its place in a box. */
export function placed(natural: Size, box: Size, fit: string, at: string): ImageStyle {
  const [across, down] = [box.width / natural.width, box.height / natural.height];
  const within = Math.min(across, down);
  const scale = fit === 'cover' ? Math.max(across, down) : fit === 'none' ? 1 : fit === 'scale-down' ? Math.min(1, within) : within;
  const size = { width: natural.width * scale, height: natural.height * scale };
  const [x, y] = sidesOf(at);
  return { position: 'absolute', ...size, left: x(box.width - size.width), top: y(box.height - size.height), objectFit: 'fill' };
}

/** How far from the start something stands that has so much room left over. */
export type Side = (room: number) => number;

const NAMED: Readonly<Record<string, number>> = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };

/** Both sides of a place of CSS: `top` is `50% 0%`, and `right 12px` counts from the other edge. */
export function sidesOf(at: string): [Side, Side] {
  const words = at.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const sides: { across: Side | null; down: Side | null } = { across: null, down: null };
  const free: Side[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    const share = NAMED[word];
    if (share === undefined) {
      free.push(lengthOf(word));
      continue;
    }
    // a length after a name is counted from that edge, as long as there are more than two of them
    const next = words.length > 2 && word !== 'center' && NAMED[words[i + 1] ?? 'center'] === undefined ? lengthOf(words[++i] ?? '') : null;
    const side: Side = (room) => (next ? (share ? room - next(room) : next(room)) : room * share);
    if (/^(?:left|right)$/.test(word)) sides.across = side;
    else if (/^(?:top|bottom)$/.test(word)) sides.down = side;
    else free.push(side);
  }
  const middle: Side = (room) => room / 2;
  return [sides.across ?? free.shift() ?? middle, sides.down ?? free.shift() ?? middle];
}

const lengthOf = (word: string): Side => {
  const size = Number.parseFloat(word) || 0;
  return (room) => (word.endsWith('%') ? (room * size) / 100 : size);
};

const styles = StyleSheet.create({ box: { overflow: 'hidden' } });

/** what `:has(> img)` looks for */
PictureAt.tag = 'img';
