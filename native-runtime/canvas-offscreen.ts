import type { SkImage } from '@shopify/react-native-skia';
import { BrowserEvents } from './browser-events';
import { Context2D } from './canvas-2d-context';
import type { CanvasRenderingContext2DSettings } from './canvas-2d-types';
import { giveBlob, sizeOf, type CanvasLike } from './canvas-element';
import type { Pixels } from './canvas-gl-types';
import { allPixels, type Drawable } from './canvas-image';

/** A canvas on no screen: what `document.createElement('canvas')` and `new OffscreenCanvas(w, h)` give. */
export class OffScreen implements Drawable {
  private side: { width: number; height: number };
  protected context: Context2D | null = null;
  protected readonly events = new BrowserEvents();
  addEventListener = this.events.addEventListener.bind(this.events);
  removeEventListener = this.events.removeEventListener.bind(this.events);
  dispatchEvent = this.events.dispatchEvent.bind(this.events);

  constructor(width: number = 300, height: number = 150) {
    this.side = { width: sizeOf(width, 0), height: sizeOf(height, 0) };
  }

  get width(): number {
    return this.side.width;
  }
  set width(width: number) {
    this.side = { ...this.side, width: sizeOf(width, 300) };
    this.context?.reset();
  }
  get height(): number {
    return this.side.height;
  }
  set height(height: number) {
    this.side = { ...this.side, height: sizeOf(height, 150) };
    this.context?.reset();
  }

  get clientWidth(): number {
    return 0;
  }
  get clientHeight(): number {
    return 0;
  }
  get offsetWidth(): number {
    return this.clientWidth;
  }
  get offsetHeight(): number {
    return this.clientHeight;
  }
  get isConnected(): boolean {
    return false;
  }

  getBoundingClientRect(): ReturnType<CanvasLike['getBoundingClientRect']> {
    const box = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
    return { ...box, toJSON: () => box };
  }

  getContext(kind: string, settings: CanvasRenderingContext2DSettings = {}): object | null {
    return kind === '2d' ? (this.context ??= new Context2D(this, settings, () => this.show())) : null;
  }
  /** the code that draws is done, for one that is seen (canvas-made.tsx) */
  protected show(): void {}
  /** it has a 2D context, and so gives no other */
  protected get isDrawnOn(): boolean {
    return this.context !== null;
  }

  /** What another canvas draws of it, null while it is empty. */
  skImage(): SkImage | null {
    return this.context?.paper.image() ?? null;
  }
  readPixels(): Pixels | null {
    return allPixels(this.skImage());
  }

  toDataURL(type?: string, quality?: number): string {
    this.context ??= new Context2D(this, {}, () => this.show());
    return this.context.dataURL(type, quality);
  }
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void {
    giveBlob(this.toDataURL(type, quality), callback);
  }
  convertToBlob({ type, quality }: { type?: string; quality?: number } = {}): Promise<Blob> {
    return new Promise((done, failed) => this.toBlob((blob) => (blob ? done(blob) : failed(new Error('The canvas could not be written as a picture.'))), type, quality));
  }
}

export const OffscreenCanvas = OffScreen as unknown as new (width?: number, height?: number) => CanvasLike & Pick<OffScreen, 'convertToBlob'>;
