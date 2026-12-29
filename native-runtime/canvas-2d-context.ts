import { BlendMode, ClipOp, FilterMode, ImageFormat, MipmapMode, PaintStyle, Skia, StrokeCap, StrokeJoin, type SkCanvas, type SkImage, type SkImageFilter, type SkPaint, type SkPath, type SkPicture, type SkPictureRecorder } from '@shopify/react-native-skia';
import type {
  CanvasDirection, CanvasFillRule, CanvasGradient, CanvasImageSource, CanvasLineCap, CanvasLineJoin, CanvasPattern, CanvasRenderingContext2D, CanvasRenderingContext2DSettings, CanvasTextAlign, CanvasTextBaseline, DOMMatrix2DInit, DOMPointInit,
  GlobalCompositeOperation, ImageSmoothingQuality, Path2D as Path2DType, TextMetrics,
} from './canvas-2d-types';
import { ImageData } from './canvas-image-data';
import { imageFrom, isDrawable, pixelsAt } from './canvas-image';
import { affineOf, DOMMatrix, IDENTITY, inverse, multiply, placed, rows, sameMatrix, type Affine } from './canvas-matrix';
import { BLENDS, colorOf, EVERYWHERE, filterOf, Gradient, isShading, Pattern, written, type Shading } from './canvas-paint';
import { Shape } from './canvas-path';
import { fontOf, Lettering } from './canvas-text';

type Ink = Float32Array | Shading;
type Clips = readonly SkPath[];

/** Turns of drawing that are kept as they were drawn before they are made one picture. */
const KEPT = 12;

const BLACK = Float32Array.of(0, 0, 0, 1);

/**
 * What has been drawn on a canvas. A turn of drawing is written down and shown by the phone's own renderer. Drawing that
 * covers the whole canvas forgets what was there, so an animation that begins each frame with that costs one frame;
 * what is never cleared is made into one picture from time to time.
 */
export class Paper {
  private recorder: SkPictureRecorder | null = null;
  private canvas: SkCanvas | null = null;
  /** older turns as one picture, with the pixels of the screen, so that a line looks the same before and after */
  private under: SkImage | null = null;
  private turns: SkPicture[] = [];
  /** the drawing in the author's own pixels, made when code looks at it and good until it draws again */
  private seen: SkImage | null = null;
  /** ones that are out of date: what draws one now holds it once its turn is written down */
  private stale: SkImage[] = [];
  /** the pixels of the view, once there is one */
  private view = { width: 0, height: 0 };
  private clips: Clips | null = null;
  private matrix: Affine | null = null;
  private ground = 0;
  private clipped = 0;
  private asked = false;
  private over = false;

  constructor(
    private size: { width: number; height: number },
    private readonly opaque: boolean,
    private readonly show: () => void,
  ) {}

  /** Where the next thing is drawn: inside these clips, under this transform. */
  on(clips: Clips, matrix: Affine): SkCanvas {
    this.outdate();
    const canvas = this.canvas ?? this.begin();
    if (this.clips !== clips) {
      canvas.restoreToCount(this.ground);
      canvas.save();
      for (const clip of clips) canvas.clipPath(clip, ClipOp.Intersect, true);
      this.clipped = canvas.save();
      this.clips = clips;
      this.matrix = IDENTITY;
    }
    if (this.matrix !== matrix) {
      canvas.restoreToCount(this.clipped);
      canvas.save();
      canvas.concat(Skia.Matrix(rows(matrix)));
      this.matrix = matrix;
    }
    this.changed();
    return canvas;
  }

  /** Shows the drawing once the code that draws is done, however much it draws. */
  changed(): void {
    if (this.asked || this.over) return;
    this.asked = true;
    void Promise.resolve().then(() => {
      this.asked = false;
      if (!this.over) this.show();
    });
  }

  /** Whether a box under a transform hides everything that is there. */
  covers(clips: Clips, matrix: Affine, x: number, y: number, width: number, height: number): boolean {
    if (clips.length || matrix[1] || matrix[2]) return false;
    const [left, top] = placed(matrix, x, y);
    const [right, bottom] = placed(matrix, x + width, y + height);
    return Math.min(left, right) <= 0 && Math.min(top, bottom) <= 0 && Math.max(left, right) >= this.size.width && Math.max(top, bottom) >= this.size.height;
  }

  /** An empty canvas, of another size if one is given. */
  clear(size = this.size): void {
    this.size = size;
    this.recorder?.dispose();
    this.recorder = null;
    this.canvas = null;
    this.clips = null;
    this.outdate();
    this.under?.dispose();
    this.under = null;
    for (const turn of this.turns) turn.dispose();
    this.turns = [];
  }

  end(): void {
    this.over = true;
    this.clear();
    this.giveBack();
  }

  /** Drawing shows again, on a canvas that is empty. */
  resume(): void {
    this.over = false;
  }

  private outdate(): void {
    if (this.seen) this.stale.push(this.seen);
    this.seen = null;
  }

  private giveBack(): void {
    for (const image of this.stale) image.dispose();
    this.stale = [];
  }

  private begin(): SkCanvas {
    this.recorder = Skia.PictureRecorder();
    const canvas = this.recorder.beginRecording(Skia.XYWHRect(0, 0, this.size.width, this.size.height));
    this.ground = canvas.save();
    this.canvas = canvas;
    this.clips = null;
    return canvas;
  }

  private finish(): void {
    if (this.recorder && this.canvas) {
      this.canvas.restoreToCount(this.ground);
      this.turns.push(this.recorder.finishRecordingAsPicture());
      this.recorder.dispose();
      this.recorder = null;
      this.canvas = null;
    }
    this.giveBack();
  }

  private drawOn(canvas: SkCanvas): void {
    if (this.opaque) canvas.drawRect(Skia.XYWHRect(0, 0, this.size.width, this.size.height), filled(BLACK));
    if (this.under) canvas.drawImageRectOptions(this.under, Skia.XYWHRect(0, 0, this.under.width(), this.under.height()), Skia.XYWHRect(0, 0, this.size.width, this.size.height), FilterMode.Linear, MipmapMode.None);
    for (const turn of this.turns) canvas.drawPicture(turn);
  }

  /**
   * Everything drawn so far as a picture of the canvas's own size; null where that is nothing. It is given back once
   * something else is drawn here: to read or to draw it at once is fine, and who keeps it makes a picture of their own.
   */
  image(): SkImage | null {
    this.finish();
    if (!this.turns.length && !this.under && !this.opaque) return null;
    if (this.turns.length > KEPT) this.join();
    return (this.seen ??= this.pixels(this.size.width, this.size.height));
  }

  /** The drawing in this many pixels. */
  private pixels(width: number, height: number): SkImage | null {
    const surface = width && height ? Skia.Surface.MakeOffscreen(width, height) : null;
    if (!surface) return null;
    const canvas = surface.getCanvas();
    canvas.scale(width / this.size.width, height / this.size.height);
    this.drawOn(canvas);
    surface.flush();
    // a picture in the memory of this thread's renderer cannot be shown by the one of the screen
    const shot = surface.makeImageSnapshot();
    const image = shot.makeNonTextureImage();
    shot.dispose();
    surface.dispose();
    return image;
  }

  /** Makes one picture of every turn, in the pixels of the view; in the author's own where those are more. */
  private join(): void {
    const { seen, size, view } = this;
    const image = this.pixels(Math.max(size.width, view.width), Math.max(size.height, view.height));
    if (!image) return;
    this.seen = null;
    this.clear();
    this.under = image;
    // nothing was drawn, so what code has looked at is still how it is
    this.seen = seen;
  }

  /** The drawing as a view of this size shows it, on a screen with so many pixels for each unit of it. */
  picture(width: number, height: number, density = 1): SkPicture {
    this.finish();
    this.view = { width: Math.round(width * density), height: Math.round(height * density) };
    if (this.turns.length > KEPT) this.join();
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
    if (this.size.width && this.size.height) {
      canvas.scale(width / this.size.width, height / this.size.height);
      this.drawOn(canvas);
    }
    const picture = recorder.finishRecordingAsPicture();
    recorder.dispose();
    return picture;
  }
}

function filled(color: Float32Array): SkPaint {
  const paint = Skia.Paint();
  paint.setColor(color);
  return paint;
}

interface State {
  matrix: Affine;
  clips: Clips;
  fill: Ink;
  stroke: Ink;
  alpha: number;
  blend: GlobalCompositeOperation;
  lineWidth: number;
  cap: CanvasLineCap;
  join: CanvasLineJoin;
  miter: number;
  dash: readonly number[];
  dashOffset: number;
  shadow: { color: Float32Array; blur: number; x: number; y: number };
  filter: { css: string; made: SkImageFilter | null };
  smooth: boolean;
  quality: ImageSmoothingQuality;
  font: string;
  align: CanvasTextAlign;
  baseline: CanvasTextBaseline;
  direction: CanvasDirection;
  letters: string;
  words: string;
}

const FRESH: State = {
  matrix: IDENTITY, clips: [], fill: BLACK, stroke: BLACK, alpha: 1, blend: 'source-over', lineWidth: 1, cap: 'butt', join: 'miter', miter: 10, dash: [], dashOffset: 0,
  shadow: { color: Float32Array.of(0, 0, 0, 0), blur: 0, x: 0, y: 0 }, filter: { css: 'none', made: null }, smooth: true, quality: 'low', font: '10px sans-serif', align: 'start', baseline: 'alphabetic', direction: 'ltr', letters: '0px', words: '0px',
};

const CAPS: Readonly<Record<CanvasLineCap, StrokeCap>> = { butt: StrokeCap.Butt, round: StrokeCap.Round, square: StrokeCap.Square };
const JOINS: Readonly<Record<CanvasLineJoin, StrokeJoin>> = { miter: StrokeJoin.Miter, round: StrokeJoin.Round, bevel: StrokeJoin.Bevel };

const letterings = new Map<string, Lettering | null>();
function letteringOf(css: string): Lettering | null {
  let lettering = letterings.get(css);
  if (lettering === undefined) {
    if (letterings.size > 200) letterings.clear();
    const face = fontOf(css);
    letterings.set(css, (lettering = face && new Lettering(face)));
  }
  return lettering;
}

const isRule = (value: unknown): value is CanvasFillRule | undefined => value === undefined || typeof value === 'string';
const pixels = (css: string, font: number): number | null => {
  const read = /^\s*(-?[\d.]+)(px|em)?\s*$/.exec(css);
  return read ? Number(read[1]) * (read[2] === 'em' ? font : 1) : null;
};

/** The browser's 2D context, which draws with Skia. */
export class Context2D implements CanvasRenderingContext2D {
  private now: State = { ...FRESH };
  private stack: State[] = [];
  private readonly shape = new Shape();
  private readonly brush = Skia.Paint();
  readonly paper: Paper;
  fontKerning = 'auto';
  fontStretch = 'normal';
  fontVariantCaps = 'normal';
  textRendering = 'auto';

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a canvas on the screen or off it, which code asks for its size
    readonly canvas: any,
    private readonly settings: CanvasRenderingContext2DSettings,
    show: () => void,
  ) {
    this.paper = new Paper({ width: canvas.width, height: canvas.height }, settings.alpha === false, show);
    this.brush.setAntiAlias(true);
  }

  /** A new size empties the canvas and forgets everything that was set, also when it is the size it had. */
  reset(): void {
    this.paper.clear({ width: this.canvas.width, height: this.canvas.height });
    this.now = { ...FRESH };
    this.stack = [];
    this.shape.under(IDENTITY);
    this.shape.reset();
    this.paper.changed();
  }

  getContextAttributes(): CanvasRenderingContext2DSettings {
    return { alpha: true, colorSpace: 'srgb', desynchronized: false, willReadFrequently: false, ...this.settings };
  }

  isContextLost(): boolean {
    return false;
  }

  save(): void {
    this.stack.push(this.now);
    this.now = { ...this.now };
  }

  restore(): void {
    this.now = this.stack.pop() ?? this.now;
  }

  // the transform

  private turnTo(matrix: Affine): void {
    if (matrix.every(Number.isFinite)) this.now.matrix = matrix;
  }
  getTransform(): DOMMatrix {
    return new DOMMatrix(this.now.matrix);
  }
  setTransform(a?: number | DOMMatrix2DInit, b = 0, c = 0, d = 0, e = 0, f = 0): void {
    this.turnTo(typeof a === 'number' ? [a, b, c, d, e, f] : affineOf(a));
  }
  resetTransform(): void {
    this.now.matrix = IDENTITY;
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.turnTo(multiply(this.now.matrix, [a, b, c, d, e, f]));
  }
  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }
  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }
  rotate(angle: number): void {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    this.transform(cos, sin, -sin, cos, 0, 0);
  }

  // what is set. As in a browser, a value that means nothing changes nothing.

  get fillStyle(): string | CanvasGradient | CanvasPattern {
    return said(this.now.fill);
  }
  set fillStyle(style: string | CanvasGradient | CanvasPattern) {
    this.now.fill = inkOf(style) ?? this.now.fill;
  }
  get strokeStyle(): string | CanvasGradient | CanvasPattern {
    return said(this.now.stroke);
  }
  set strokeStyle(style: string | CanvasGradient | CanvasPattern) {
    this.now.stroke = inkOf(style) ?? this.now.stroke;
  }
  get globalAlpha(): number {
    return this.now.alpha;
  }
  set globalAlpha(alpha: number) {
    if (alpha >= 0 && alpha <= 1) this.now.alpha = alpha;
  }
  get globalCompositeOperation(): GlobalCompositeOperation {
    return this.now.blend;
  }
  set globalCompositeOperation(blend: GlobalCompositeOperation) {
    if (Object.hasOwn(BLENDS, blend)) this.now.blend = blend;
  }
  get lineWidth(): number {
    return this.now.lineWidth;
  }
  set lineWidth(width: number) {
    if (width > 0 && Number.isFinite(width)) this.now.lineWidth = width;
  }
  get lineCap(): CanvasLineCap {
    return this.now.cap;
  }
  set lineCap(cap: CanvasLineCap) {
    if (Object.hasOwn(CAPS, cap)) this.now.cap = cap;
  }
  get lineJoin(): CanvasLineJoin {
    return this.now.join;
  }
  set lineJoin(join: CanvasLineJoin) {
    if (Object.hasOwn(JOINS, join)) this.now.join = join;
  }
  get miterLimit(): number {
    return this.now.miter;
  }
  set miterLimit(limit: number) {
    if (limit > 0 && Number.isFinite(limit)) this.now.miter = limit;
  }
  get lineDashOffset(): number {
    return this.now.dashOffset;
  }
  set lineDashOffset(offset: number) {
    if (Number.isFinite(offset)) this.now.dashOffset = offset;
  }
  getLineDash(): number[] {
    return [...this.now.dash];
  }
  setLineDash(segments: Iterable<number>): void {
    const dash = [...segments];
    if (dash.some((length) => !(length >= 0) || !Number.isFinite(length))) return;
    this.now.dash = dash.length % 2 ? [...dash, ...dash] : dash;
  }
  get shadowColor(): string {
    return written(this.now.shadow.color);
  }
  set shadowColor(css: string) {
    const color = colorOf(css);
    if (color) this.now.shadow = { ...this.now.shadow, color };
  }
  get shadowBlur(): number {
    return this.now.shadow.blur;
  }
  set shadowBlur(blur: number) {
    if (blur >= 0 && Number.isFinite(blur)) this.now.shadow = { ...this.now.shadow, blur };
  }
  get shadowOffsetX(): number {
    return this.now.shadow.x;
  }
  set shadowOffsetX(x: number) {
    if (Number.isFinite(x)) this.now.shadow = { ...this.now.shadow, x };
  }
  get shadowOffsetY(): number {
    return this.now.shadow.y;
  }
  set shadowOffsetY(y: number) {
    if (Number.isFinite(y)) this.now.shadow = { ...this.now.shadow, y };
  }
  get filter(): string {
    return this.now.filter.css;
  }
  set filter(css: string) {
    const made = css === this.now.filter.css ? this.now.filter.made : filterOf(css);
    if (made !== undefined) this.now.filter = { css, made };
  }
  get imageSmoothingEnabled(): boolean {
    return this.now.smooth;
  }
  set imageSmoothingEnabled(smooth: boolean) {
    this.now.smooth = !!smooth;
  }
  get imageSmoothingQuality(): ImageSmoothingQuality {
    return this.now.quality;
  }
  set imageSmoothingQuality(quality: ImageSmoothingQuality) {
    if (/^(?:low|medium|high)$/.test(quality)) this.now.quality = quality;
  }
  get font(): string {
    return this.now.font;
  }
  set font(css: string) {
    if (letteringOf(css)) this.now.font = css;
  }
  get textAlign(): CanvasTextAlign {
    return this.now.align;
  }
  set textAlign(align: CanvasTextAlign) {
    if (/^(?:start|end|left|right|center)$/.test(align)) this.now.align = align;
  }
  get textBaseline(): CanvasTextBaseline {
    return this.now.baseline;
  }
  set textBaseline(baseline: CanvasTextBaseline) {
    if (/^(?:top|hanging|middle|alphabetic|ideographic|bottom)$/.test(baseline)) this.now.baseline = baseline;
  }
  get direction(): CanvasDirection {
    return this.now.direction;
  }
  set direction(direction: CanvasDirection) {
    if (/^(?:ltr|rtl|inherit)$/.test(direction)) this.now.direction = direction;
  }
  get letterSpacing(): string {
    return this.now.letters;
  }
  set letterSpacing(css: string) {
    if (pixels(css, 1) !== null) this.now.letters = css;
  }
  get wordSpacing(): string {
    return this.now.words;
  }
  set wordSpacing(css: string) {
    if (pixels(css, 1) !== null) this.now.words = css;
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient {
    return new Gradient({ kind: 'linear', x0, y0, x1, y1 });
  }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient {
    if (r0 < 0 || r1 < 0) throw new RangeError('The radius of a gradient cannot be less than nothing.');
    return new Gradient({ kind: 'radial', x0, y0, r0, x1, y1, r1 });
  }
  createConicGradient(angle: number, x: number, y: number): CanvasGradient {
    return new Gradient({ kind: 'conic', angle, x, y });
  }
  createPattern(source: CanvasImageSource, repetition: string | null): CanvasPattern | null {
    const image = isDrawable(source) ? source.skImage() : null;
    // a pattern is drawn long after the canvas it was taken from has changed, so it has a picture of its own
    const own = image?.makeNonTextureImage();
    return own ? new Pattern(own, repetition || 'repeat') : null;
  }

  // the shape

  private path(): Shape {
    this.shape.under(this.now.matrix);
    return this.shape;
  }
  beginPath(): void {
    this.shape.reset();
  }
  closePath(): void {
    this.path().closePath();
  }
  moveTo(x: number, y: number): void {
    this.path().moveTo(x, y);
  }
  lineTo(x: number, y: number): void {
    this.path().lineTo(x, y);
  }
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.path().quadraticCurveTo(cpx, cpy, x, y);
  }
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
    this.path().bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y);
  }
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void {
    this.path().arc(x, y, radius, startAngle, endAngle, counterclockwise);
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    this.path().arcTo(x1, y1, x2, y2, radius);
  }
  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void {
    this.path().ellipse(x, y, radiusX, radiusY, rotation, startAngle, endAngle, counterclockwise);
  }
  rect(x: number, y: number, width: number, height: number): void {
    this.path().rect(x, y, width, height);
  }
  roundRect(x: number, y: number, width: number, height: number, radii?: number | DOMPointInit | readonly (number | DOMPointInit)[]): void {
    this.path().roundRect(x, y, width, height, radii);
  }

  /** The shape a call is about, its own or the one it is given, in the measure of the transform there is now. */
  private outline(given: unknown, rule: CanvasFillRule | undefined): SkPath | null {
    return typeof given === 'object' && given ? (given as Shape).path(IDENTITY, rule) : this.path().path(this.now.matrix, rule);
  }

  // drawing

  /** The paint for this ink, as everything that is set says. Null where it has nothing to show. */
  private paint(ink: Ink, style: PaintStyle): SkPaint | null {
    const { brush, now } = this;
    if (isShading(ink)) {
      const shader = ink.shader(now.smooth);
      if (!shader) return null;
      brush.setColor(BLACK);
      brush.setShader(shader);
      brush.setAlphaf(now.alpha);
    } else {
      brush.setShader(null);
      brush.setColor(ink);
      if (now.alpha !== 1) brush.setAlphaf((ink[3] ?? 1) * now.alpha);
    }
    brush.setStyle(style);
    if (style === PaintStyle.Stroke) {
      brush.setStrokeWidth(now.lineWidth);
      brush.setStrokeCap(CAPS[now.cap]);
      brush.setStrokeJoin(JOINS[now.join]);
      brush.setStrokeMiter(now.miter);
      brush.setPathEffect(now.dash.some((length) => length > 0) ? Skia.PathEffect.MakeDash([...now.dash], now.dashOffset) : null);
    } else brush.setPathEffect(null);
    return brush;
  }

  /** Draws one thing: its shadow under it, through the filter, mixed with what is there as the canvas is set to. */
  private put(paint: SkPaint | null, draw: (canvas: SkCanvas, paint: SkPaint) => void): void {
    const { blend, clips, matrix, filter, shadow } = this.now;
    if (!paint || !inverse(matrix)) return;
    const mode = BLENDS[blend];
    const through = (made: SkImageFilter | null): void => {
      const canvas = this.paper.on(clips, IDENTITY);
      const layer = Skia.Paint();
      layer.setBlendMode(mode);
      layer.setImageFilter(made);
      canvas.saveLayer(layer);
      canvas.concat(Skia.Matrix(rows(matrix)));
      paint.setBlendMode(BlendMode.SrcOver);
      draw(canvas, paint);
      canvas.restore();
    };
    if (shadow.color[3] && (shadow.blur || shadow.x || shadow.y)) through(Skia.ImageFilter.MakeDropShadowOnly(shadow.x, shadow.y, shadow.blur / 2, shadow.blur / 2, shadow.color, filter.made));
    if (filter.made || EVERYWHERE.has(blend)) return through(filter.made);
    paint.setBlendMode(mode);
    draw(this.paper.on(clips, matrix), paint);
  }

  fill(first?: Path2DType | CanvasFillRule, second?: CanvasFillRule): void {
    const path = this.outline(first, isRule(first) ? first : second);
    if (path) this.put(this.paint(this.now.fill, PaintStyle.Fill), (canvas, paint) => canvas.drawPath(path, paint));
  }

  stroke(given?: Path2DType): void {
    const path = this.outline(given, undefined);
    if (path) this.put(this.paint(this.now.stroke, PaintStyle.Stroke), (canvas, paint) => canvas.drawPath(path, paint));
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    if (![x, y, width, height].every(Number.isFinite) || !width || !height) return;
    const { fill, alpha, blend, filter, shadow, clips, matrix } = this.now;
    // a full coat of paint hides everything under it
    if (!isShading(fill) && fill[3] === 1 && alpha === 1 && (blend === 'source-over' || blend === 'copy') && !filter.made && !shadow.color[3] && this.paper.covers(clips, matrix, x, y, width, height)) this.paper.clear();
    this.put(this.paint(fill, PaintStyle.Fill), (canvas, paint) => canvas.drawRect(boxOf(x, y, width, height), paint));
  }

  strokeRect(x: number, y: number, width: number, height: number): void {
    if (![x, y, width, height].every(Number.isFinite) || (!width && !height)) return;
    this.put(this.paint(this.now.stroke, PaintStyle.Stroke), (canvas, paint) => canvas.drawRect(boxOf(x, y, width, height), paint));
  }

  clearRect(x: number, y: number, width: number, height: number): void {
    if (![x, y, width, height].every(Number.isFinite) || !width || !height) return;
    const { clips, matrix } = this.now;
    if (this.paper.covers(clips, matrix, x, y, width, height)) {
      this.paper.clear();
      return this.paper.changed();
    }
    const paint = Skia.Paint();
    paint.setAntiAlias(true);
    paint.setBlendMode(BlendMode.Clear);
    this.paper.on(clips, matrix).drawRect(boxOf(x, y, width, height), paint);
  }

  clip(first?: Path2DType | CanvasFillRule, second?: CanvasFillRule): void {
    const path = this.outline(first, isRule(first) ? first : second);
    const { clips, matrix } = this.now;
    if (path) this.now.clips = [...clips, sameMatrix(matrix, IDENTITY) ? path : Skia.PathBuilder.Make().addPath(path, Skia.Matrix(rows(matrix))).setFillType(path.getFillType()).build()];
  }

  isPointInPath(first: Path2DType | number, second: number, third?: number | CanvasFillRule, fourth?: CanvasFillRule): boolean {
    const own = typeof first === 'number';
    const [x, y] = own ? [first, second] : [second, third as number];
    const back = inverse(this.now.matrix);
    return !!back && (this.outline(first, own ? (third as CanvasFillRule | undefined) : fourth)?.contains(...placed(back, x, y)) ?? false);
  }

  isPointInStroke(first: Path2DType | number, second: number, third?: number): boolean {
    const [x, y] = typeof first === 'number' ? [first, second] : [second, third ?? NaN];
    const back = inverse(this.now.matrix);
    const { lineWidth: width, cap, join, miter } = this.now;
    const path = back && this.outline(first, undefined);
    const line = path && Skia.Path.Stroke(path, { width, miter_limit: miter, cap: CAPS[cap], join: JOINS[join] });
    return !!back && (line?.contains(...placed(back, x, y)) ?? false);
  }

  drawFocusIfNeeded(): void {}

  // text

  private text(text: string, x: number, y: number, most: number | undefined, ink: Ink, style: PaintStyle): void {
    const lettering = letteringOf(this.now.font);
    if (!lettering || !Number.isFinite(x) || !Number.isFinite(y) || (most !== undefined && !(most > 0))) return;
    const { glyphs, starts, width, shift } = this.laid(lettering, text);
    const tight = most !== undefined && width > most ? most / width : 1;
    const down = y + lettering.drop(this.now.baseline);
    const { font } = lettering;
    // each letter has its place on the canvas, so that a gradient lies where it was put
    const places = starts.map((start) => ({ x: x + (start - shift) * tight, y: down }));
    this.put(this.paint(ink, style), (canvas, paint) => {
      font.setScaleX(tight);
      canvas.drawGlyphs(glyphs, places, 0, 0, font, paint);
      font.setScaleX(1);
    });
  }
  private laid(lettering: Lettering, given: string): { glyphs: number[]; starts: number[]; width: number; shift: number } {
    const { align, direction, letters, words } = this.now;
    const { size } = lettering.face;
    const laid = lettering.laid(given.replace(/[\t\n\f\r]/g, ' '), pixels(letters, size) ?? 0, pixels(words, size) ?? 0);
    const rtl = direction === 'rtl';
    const right = align === 'right' || align === (rtl ? 'start' : 'end');
    return { ...laid, shift: align === 'center' ? laid.width / 2 : right ? laid.width : 0 };
  }
  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    this.text(String(text), x, y, maxWidth, this.now.fill, PaintStyle.Fill);
  }
  strokeText(text: string, x: number, y: number, maxWidth?: number): void {
    this.text(String(text), x, y, maxWidth, this.now.stroke, PaintStyle.Stroke);
  }
  measureText(given: string): TextMetrics {
    const text = String(given);
    const lettering = letteringOf(this.now.font) as Lettering;
    const { width, shift } = this.laid(lettering, text);
    return lettering.metrics(text, width, shift, this.now.baseline);
  }

  // pictures and pixels

  drawImage(source: CanvasImageSource, ...numbers: number[]): void {
    const image = isDrawable(source) ? source.skImage() : null;
    if (!image || !numbers.every(Number.isFinite)) return;
    const [wide, high] = [image.width(), image.height()];
    const [sx, sy, sw, sh, dx, dy, dw, dh] = (numbers.length >= 8 ? numbers : [0, 0, wide, high, numbers[0], numbers[1], numbers[2] ?? wide, numbers[3] ?? high]) as [number, number, number, number, number, number, number, number];
    const from = boxOf(sx, sy, sw, sh);
    const to = boxOf(dx, dy, dw, dh);
    // only what is inside the picture is drawn, at the place it would have had
    const left = Math.max(0, from.x);
    const top = Math.max(0, from.y);
    const right = Math.min(wide, from.x + from.width);
    const bottom = Math.min(high, from.y + from.height);
    if (right <= left || bottom <= top || !dw || !dh) return;
    const across = to.width / from.width;
    const down = to.height / from.height;
    const target = Skia.XYWHRect(to.x + (left - from.x) * across, to.y + (top - from.y) * down, (right - left) * across, (bottom - top) * down);
    const { smooth, quality } = this.now;
    const small = smooth && (across < 0.5 || down < 0.5 || quality !== 'low');
    const paint = this.paint(BLACK, PaintStyle.Fill);
    this.put(paint, (canvas, brush) => canvas.drawImageRectOptions(image, Skia.XYWHRect(left, top, right - left, bottom - top), target, smooth ? FilterMode.Linear : FilterMode.Nearest, small ? MipmapMode.Linear : MipmapMode.None, brush));
  }

  createImageData(first: number | { width: number; height: number }, height?: number): ImageData {
    return typeof first === 'number' ? new ImageData(Math.abs(Math.trunc(first)), Math.abs(Math.trunc(height ?? 0))) : new ImageData(first.width, first.height);
  }

  getImageData(x: number, y: number, width: number, height: number): ImageData {
    const box = boxOf(Math.trunc(x), Math.trunc(y), Math.trunc(width), Math.trunc(height));
    return new ImageData(pixelsAt(this.paper.image(), box.x, box.y, box.width, box.height), box.width, box.height);
  }

  putImageData(data: { data: Uint8ClampedArray; width: number; height: number }, x: number, y: number, dirtyX = 0, dirtyY = 0, dirtyWidth = data.width, dirtyHeight = data.height): void {
    const part = boxOf(dirtyX, dirtyY, dirtyWidth, dirtyHeight);
    const left = Math.max(0, part.x);
    const top = Math.max(0, part.y);
    const width = Math.min(data.width, part.x + part.width) - left;
    const height = Math.min(data.height, part.y + part.height) - top;
    if (width <= 0 || height <= 0) return;
    const image = imageFrom(data.data, data.width, data.height);
    if (!image) return;
    const [dx, dy] = [Math.trunc(x) + left, Math.trunc(y) + top];
    if (this.paper.covers([], IDENTITY, dx, dy, width, height)) this.paper.clear();
    // it takes the place of what is there, whatever is set
    const paint = Skia.Paint();
    paint.setBlendMode(BlendMode.Src);
    this.paper.on(NOWHERE, IDENTITY).drawImageRectOptions(image, Skia.XYWHRect(left, top, width, height), Skia.XYWHRect(dx, dy, width, height), FilterMode.Nearest, MipmapMode.None, paint);
    image.dispose();
  }

  /** The drawing as a `data:` address. */
  dataURL(type = 'image/png', quality = 0.92): string {
    const { width, height } = this.canvas as { width: number; height: number };
    const drawn = this.paper.image();
    const image = drawn ?? imageFrom(new Uint8ClampedArray(width * height * 4), width, height);
    if (!image) return 'data:,';
    const kind = /^image\/(?:jpeg|webp)$/.test(type) ? type : 'image/png';
    const bytes = image.encodeToBase64(kind === 'image/jpeg' ? ImageFormat.JPEG : kind === 'image/webp' ? ImageFormat.WEBP : ImageFormat.PNG, Math.round((quality >= 0 && quality <= 1 ? quality : 0.92) * 100));
    if (!drawn) image.dispose();
    return `data:${kind};base64,${bytes}`;
  }
}

const NOWHERE: Clips = [];

const said = (ink: Ink): string | CanvasGradient | CanvasPattern => (isShading(ink) ? (ink as unknown as CanvasGradient) : written(ink));
const inkOf = (style: string | CanvasGradient | CanvasPattern): Ink | null => (typeof style === 'object' && isShading(style) ? style : colorOf(String(style)));

/** A box whose sides may have been given backwards. */
const boxOf = (x: number, y: number, width: number, height: number) => Skia.XYWHRect(Math.min(x, x + width), Math.min(y, y + height), Math.abs(width), Math.abs(height));
