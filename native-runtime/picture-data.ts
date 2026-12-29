import { FilterMode, MipmapMode, Skia, type SkCanvas, type SkData } from '@shopify/react-native-skia';
import { inlineAt, plainText, textIn } from './data-address';

/** The bytes at an address; what a `data:` address holds is read here. */
export async function dataOf(address: string): Promise<SkData> {
  if (!address) throw new Error('A picture needs an address.');
  const inline = inlineAt(address);
  if (!inline) return Skia.Data.fromURI(address);
  return inline.isBase64 ? Skia.Data.fromBase64(inline.data) : Skia.Data.fromBytes(bytesOf(plainText(inline.data)));
}

/** Text as UTF-8. */
const bytesOf = (text: string): Uint8Array => Uint8Array.from(encodeURIComponent(text).replace(/%(..)/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), (sign) => sign.charCodeAt(0));

/** The size a picture has by itself. An SVG may have only a shape, or neither. */
export interface OwnSize {
  width: number | null;
  height: number | null;
  /** width to height */
  ratio: number | null;
}

/** A picture that is ready to be drawn in any size. */
export interface Drawing {
  size: OwnSize;
  draw(canvas: SkCanvas, width: number, height: number): void;
}

/** Loads what is at an address; null where that is no picture. */
export async function drawingAt(address: string): Promise<Drawing | null> {
  try {
    const data = await dataOf(address);
    const image = Skia.Image.MakeImageFromEncoded(data);
    if (image) {
      const [width, height] = [image.width(), image.height()];
      const whole = Skia.XYWHRect(0, 0, width, height);
      return { size: { width, height, ratio: width / height }, draw: (canvas, wide, high) => canvas.drawImageRectOptions(image, whole, Skia.XYWHRect(0, 0, wide, high), FilterMode.Linear, MipmapMode.Linear) };
    }
    // an SVG stays a drawing, so that it is sharp in every size
    const svg = Skia.SVG.MakeFromData(data);
    if (!svg) return null;
    const size = sizeOfSvg(await textAt(address));
    return {
      size,
      draw: (canvas, wide, high) => {
        const [width, height] = size.width && size.height ? [size.width, size.height] : [wide, high];
        canvas.save();
        canvas.scale(wide / width, high / height);
        canvas.drawSvg(svg, width, height);
        canvas.restore();
      },
    };
  } catch {
    return null;
  }
}

/** The text of an SVG, for the size that it names. */
async function textAt(address: string): Promise<string> {
  const inline = inlineAt(address);
  return inline ? textIn(inline) : (await fetch(address)).text();
}

/** What the first tag of an SVG says of its size: `width="24"`, `viewBox="0 0 24 24"`. */
export function sizeOfSvg(text: string): OwnSize {
  const [tag = ''] = /<svg\b[^>]*>/i.exec(text) ?? [];
  const said = (name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag)?.[2];
  const side = (name: string): number | null => {
    const [, length] = /^\s*(\d*\.?\d+)(?:px)?\s*$/.exec(said(name) ?? '') ?? [];
    return Number(length) || null;
  };
  const [, , across = 0, down = 0] = (said('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const [width, height] = [side('width'), side('height')];
  const ratio = width && height ? width / height : across > 0 && down > 0 ? across / down : null;
  return { width: width ?? (height && ratio ? height * ratio : null), height: height ?? (width && ratio ? width / ratio : null), ratio };
}
