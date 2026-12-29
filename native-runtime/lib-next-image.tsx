import { Image, type ImageStyle, type ImageContentFit, type ImageContentPosition } from 'expo-image';
import type { ReactNode } from 'react';
import { PixelRatio, StyleSheet, useWindowDimensions, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { sidesOf, type Side } from './element-image-at';
import { resolved, type ByState, type Moved, type PartProps } from './lib-part';
import { IDLE } from './lib-state';

/** `next/image` on expo-image. */
export interface NextImageProps extends Omit<PartProps, 'style'> {
  style?: ByState<Moved<TextStyle | ViewStyle | ImageStyle>>;
  src: string | number | { src: string | number; width?: number; height?: number };
  alt?: string;
  width?: number | string;
  height?: number | string;
  fill?: boolean;
  priority?: boolean;
  placeholder?: string;
  blurDataURL?: string;
  sizes?: string;
  quality?: number | string;
  unoptimized?: boolean;
  loading?: 'eager' | 'lazy';
  /** makes the address of the picture, for a service that resizes it */
  loader?: (picture: { src: string; width: number; quality?: number }) => string;
  /** `object-position`, as CSS has it */
  at?: string | null;
  onLoad?: () => void;
  onError?: () => void;
}

const points = (value: number | string | undefined): number | undefined => (value === undefined ? undefined : Number.parseFloat(String(value)));

/** Its size: a side that the style leaves open while it says the other one follows from that, in the shape the picture has. */
function sizeOf(width: number | undefined, height: number | undefined, own: ImageStyle): ImageStyle {
  const isOpen = (side: 'width' | 'height'): boolean => own[side] === undefined || own[side] === 'auto';
  const aspectRatio = own.aspectRatio ?? (width && height ? width / height : undefined);
  if (aspectRatio === undefined || (!isOpen('width') && !isOpen('height'))) return { width, height };
  if (own.width === 'auto' && !isOpen('height')) return { aspectRatio };
  if (own.height === 'auto' || !isOpen('width')) return isOpen('width') ? { width, aspectRatio } : { aspectRatio };
  return { width, height };
}

/** A place of CSS as expo-image takes it: from one edge or from the other, in points or as a share of what is left over. */
function positionOf(at: string): ImageContentPosition {
  const [across, down] = sidesOf(at);
  const from = (side: Side, start: 'left' | 'top', end: 'right' | 'bottom'): object => {
    const points = side(0);
    const share = side(1) - points;
    return points && share ? { [end]: -points } : { [start]: share ? `${share * 100}%` : points };
  };
  return { ...from(across, 'left', 'right'), ...from(down, 'top', 'bottom') } as ImageContentPosition;
}

export default function NextImage({ src, alt, width, height, fill, priority, placeholder, blurDataURL, loader, quality, at, style, onLoad, onError }: NextImageProps): ReactNode {
  const held = typeof src === 'object' ? src : { src, width: undefined, height: undefined };
  const screen = useWindowDimensions();
  const wide = points(width ?? held.width) ?? screen.width;
  const source = typeof held.src === 'number' ? held.src : { uri: loader ? loader({ src: held.src, width: PixelRatio.getPixelSizeForLayoutSize(wide), quality: points(quality) }) : held.src };
  const own = StyleSheet.flatten(resolved<ViewStyle | TextStyle>(style, IDLE) as StyleProp<ImageStyle>) ?? {};
  const size = fill ? StyleSheet.absoluteFill : sizeOf(points(width ?? held.width), points(height ?? held.height), own);
  return (
    <Image
      source={source}
      accessibilityLabel={alt}
      accessible={!!alt}
      priority={priority ? 'high' : undefined}
      placeholder={placeholder === 'blur' && blurDataURL ? { uri: blurDataURL } : undefined}
      contentFit={(own.objectFit as ImageContentFit | undefined) ?? 'fill'}
      contentPosition={at ? positionOf(at) : undefined}
      onLoad={onLoad}
      onError={onError}
      style={[size, own]}
    />
  );
}

/** what `:has(> img)` looks for */
NextImage.tag = 'img';
