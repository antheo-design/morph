import type { ImageData as Pixels } from './canvas-2d-types';

/** The browser's ImageData: four numbers a pixel, their colours not multiplied by their alpha. */
export class ImageData implements Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray<ArrayBuffer>;
  readonly colorSpace = 'srgb';

  constructor(width: number, height: number, settings?: object);
  constructor(data: Uint8ClampedArray<ArrayBuffer>, width: number, height?: number, settings?: object);
  constructor(first: number | Uint8ClampedArray<ArrayBuffer>, second: number, third?: number | object) {
    const width = typeof first === 'number' ? first : second;
    const height = typeof first === 'number' ? second : typeof third === 'number' ? third : first.length / 4 / second;
    if (!Number.isInteger(height) || !(width > 0 && height > 0)) throw new RangeError(`An ImageData cannot be ${width} by ${height}.`);
    if (typeof first !== 'number' && first.length !== width * height * 4) throw new RangeError(`An ImageData of ${width} by ${height} holds ${width * height * 4} numbers, not ${first.length}.`);
    this.width = width;
    this.height = height;
    this.data = typeof first === 'number' ? new Uint8ClampedArray(width * height * 4) : first;
  }
}
