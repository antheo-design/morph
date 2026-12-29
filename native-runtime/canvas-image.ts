import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia';
import type { Pixels } from './canvas-gl-types';

/** What can be drawn on a canvas: a picture that has loaded, or another canvas. */
export interface Drawable {
  /** null while there is nothing to draw */
  skImage(): SkImage | null;
}

export const isDrawable = (source: object): source is Drawable => typeof (source as Partial<Drawable>).skImage === 'function';

const info = (width: number, height: number, alphaType = AlphaType.Unpremul) => ({ width, height, alphaType, colorType: ColorType.RGBA_8888 });

/** The pixels of a part of a picture, row by row from the top. What is outside the picture is empty. */
export function pixelsAt(image: SkImage | null, x: number, y: number, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const all = new Uint8ClampedArray(width * height * 4);
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const wide = Math.min(x + width, image?.width() ?? 0) - left;
  const high = Math.min(y + height, image?.height() ?? 0) - top;
  if (!image || wide <= 0 || high <= 0) return all;
  const read = image.readPixels(left, top, info(wide, high));
  if (!read) return all;
  if (wide === width && high === height) {
    all.set(read);
    return all;
  }
  for (let row = 0; row < high; row += 1) all.set(read.subarray(row * wide * 4, (row + 1) * wide * 4), ((top - y + row) * width + left - x) * 4);
  return all;
}

export const allPixels = (image: SkImage | null): Pixels | null => image && { width: image.width(), height: image.height(), data: pixelsAt(image, 0, 0, image.width(), image.height()) };

export function imageFrom(data: Uint8Array | Uint8ClampedArray, width: number, height: number, alphaType?: AlphaType): SkImage | null {
  const bytes = Skia.Data.fromBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  const image = Skia.Image.MakeImage(info(width, height, alphaType), bytes, width * 4);
  bytes.dispose();
  return image;
}
