/** The types of the browser's 2D drawing, by the names of its specification: a project without the DOM's types has none of them. */

export type GlobalCompositeOperation =
  | 'color' | 'color-burn' | 'color-dodge' | 'copy' | 'darken' | 'destination-atop' | 'destination-in' | 'destination-out' | 'destination-over' | 'difference' | 'exclusion' | 'hard-light' | 'hue'
  | 'lighten' | 'lighter' | 'luminosity' | 'multiply' | 'overlay' | 'saturation' | 'screen' | 'soft-light' | 'source-atop' | 'source-in' | 'source-out' | 'source-over' | 'xor';
export type CanvasLineCap = 'butt' | 'round' | 'square';
export type CanvasLineJoin = 'bevel' | 'miter' | 'round';
export type CanvasTextAlign = 'center' | 'end' | 'left' | 'right' | 'start';
export type CanvasTextBaseline = 'alphabetic' | 'bottom' | 'hanging' | 'ideographic' | 'middle' | 'top';
export type CanvasDirection = 'inherit' | 'ltr' | 'rtl';
export type CanvasFillRule = 'evenodd' | 'nonzero';
export type ImageSmoothingQuality = 'high' | 'low' | 'medium';

export interface CanvasRenderingContext2DSettings {
  alpha?: boolean;
  colorSpace?: string;
  desynchronized?: boolean;
  willReadFrequently?: boolean;
}

export interface CanvasGradient {
  addColorStop(offset: number, color: string): void;
}

/** A 2D matrix as code writes one down. */
export interface DOMMatrix2DInit {
  a?: number;
  b?: number;
  c?: number;
  d?: number;
  e?: number;
  f?: number;
  m11?: number;
  m12?: number;
  m21?: number;
  m22?: number;
  m41?: number;
  m42?: number;
}

export interface CanvasPattern {
  setTransform(transform?: DOMMatrix2DInit): void;
}

export interface ImageData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray<ArrayBuffer>;
  readonly colorSpace: string;
}

export interface TextMetrics {
  readonly width: number;
  readonly actualBoundingBoxLeft: number;
  readonly actualBoundingBoxRight: number;
  readonly actualBoundingBoxAscent: number;
  readonly actualBoundingBoxDescent: number;
  readonly fontBoundingBoxAscent: number;
  readonly fontBoundingBoxDescent: number;
  readonly emHeightAscent: number;
  readonly emHeightDescent: number;
  readonly alphabeticBaseline: number;
  readonly hangingBaseline: number;
  readonly ideographicBaseline: number;
}

export interface DOMPointInit {
  x?: number;
  y?: number;
}

/** What draws a shape: a path, and the context itself while it builds one. */
export interface CanvasPath {
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  closePath(): void;
  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void;
  lineTo(x: number, y: number): void;
  moveTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  rect(x: number, y: number, width: number, height: number): void;
  roundRect(x: number, y: number, width: number, height: number, radii?: number | DOMPointInit | readonly (number | DOMPointInit)[]): void;
}

export interface Path2D extends CanvasPath {
  addPath(path: Path2D, transform?: DOMMatrix2DInit): void;
}

/** What `drawImage` and `createPattern` take: a picture that has loaded, a canvas, or an ImageBitmap. */
export type CanvasImageSource = object;
export interface ImageBitmap {
  readonly width: number;
  readonly height: number;
  close(): void;
}

export interface CanvasRenderingContext2D extends CanvasPath {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a canvas on the screen or off it, which code asks for its size
  readonly canvas: any;
  direction: CanvasDirection;
  fillStyle: string | CanvasGradient | CanvasPattern;
  filter: string;
  font: string;
  fontKerning: string;
  fontStretch: string;
  fontVariantCaps: string;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: ImageSmoothingQuality;
  letterSpacing: string;
  lineCap: CanvasLineCap;
  lineDashOffset: number;
  lineJoin: CanvasLineJoin;
  lineWidth: number;
  miterLimit: number;
  shadowBlur: number;
  shadowColor: string;
  shadowOffsetX: number;
  shadowOffsetY: number;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  textRendering: string;
  wordSpacing: string;
  beginPath(): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  clip(fillRule?: CanvasFillRule): void;
  clip(path: Path2D, fillRule?: CanvasFillRule): void;
  createConicGradient(startAngle: number, x: number, y: number): CanvasGradient;
  createImageData(width: number, height: number, settings?: object): ImageData;
  createImageData(like: ImageData): ImageData;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
  createPattern(image: CanvasImageSource, repetition: string | null): CanvasPattern | null;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient;
  drawImage(image: CanvasImageSource, dx: number, dy: number): void;
  drawImage(image: CanvasImageSource, dx: number, dy: number, dWidth: number, dHeight: number): void;
  drawImage(image: CanvasImageSource, sx: number, sy: number, sWidth: number, sHeight: number, dx: number, dy: number, dWidth: number, dHeight: number): void;
  drawFocusIfNeeded(element: object): void;
  fill(fillRule?: CanvasFillRule): void;
  fill(path: Path2D, fillRule?: CanvasFillRule): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  getContextAttributes(): CanvasRenderingContext2DSettings;
  getImageData(x: number, y: number, width: number, height: number, settings?: object): ImageData;
  getLineDash(): number[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a DOMMatrix, which has far more than the six numbers
  getTransform(): any;
  isContextLost(): boolean;
  isPointInPath(x: number, y: number, fillRule?: CanvasFillRule): boolean;
  isPointInPath(path: Path2D, x: number, y: number, fillRule?: CanvasFillRule): boolean;
  isPointInStroke(x: number, y: number): boolean;
  isPointInStroke(path: Path2D, x: number, y: number): boolean;
  measureText(text: string): TextMetrics;
  putImageData(data: ImageData, x: number, y: number, dirtyX?: number, dirtyY?: number, dirtyWidth?: number, dirtyHeight?: number): void;
  reset(): void;
  resetTransform(): void;
  restore(): void;
  rotate(angle: number): void;
  save(): void;
  scale(x: number, y: number): void;
  setLineDash(segments: Iterable<number>): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setTransform(transform?: DOMMatrix2DInit): void;
  stroke(path?: Path2D): void;
  strokeRect(x: number, y: number, width: number, height: number): void;
  strokeText(text: string, x: number, y: number, maxWidth?: number): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
}
