import { Skia, type SkData, type SkImage } from '@shopify/react-native-skia';
import { Image as NativeImage, type ImageSourcePropType } from 'react-native';
import { browserEvent, BrowserEvents, type BrowserEvent } from './browser-events';
import type { Pixels } from './canvas-gl-types';
import { allPixels, type Drawable } from './canvas-image';
import { dataOf } from './picture-data';

type Handler = ((event: BrowserEvent) => unknown) | null;

/** The size an SVG without one of its own has in a browser. */
const SVG_SIZE = { width: 300, height: 150 };

/** The browser's `new Image()`: it loads a picture and keeps it, to be drawn on a canvas or to be ready before it is shown. */
class LoadedImage implements Drawable {
  onload: Handler = null;
  onerror: Handler = null;
  alt = '';
  crossOrigin: string | null = null;
  decoding = 'auto';
  loading = 'eager';
  fetchPriority = 'auto';
  referrerPolicy = '';
  srcset = '';
  sizes = '';
  private address = '';
  private image: SkImage | null = null;
  private loadingNow: Promise<boolean> | null = null;
  private side: { width?: number; height?: number };
  private readonly events = new BrowserEvents();
  addEventListener = this.events.addEventListener.bind(this.events);
  removeEventListener = this.events.removeEventListener.bind(this.events);
  dispatchEvent = this.events.dispatchEvent.bind(this.events);

  constructor(width?: number, height?: number) {
    this.side = { width, height };
  }

  get src(): string {
    return this.address;
  }
  /** Also takes what `import picture from './picture.png'` gives in an app. */
  set src(source: string | ImageSourcePropType) {
    const address = typeof source === 'string' ? source : (NativeImage.resolveAssetSource(source)?.uri ?? '');
    this.address = address;
    this.image = null;
    const load = this.load(address);
    this.loadingNow = load;
    void load.then((loaded) => {
      // another address was set in the meantime, and that one tells
      if (this.loadingNow !== load) return;
      this.loadingNow = null;
      const event = browserEvent(loaded ? 'load' : 'error', {}, null);
      (loaded ? this.onload : this.onerror)?.call(this, event);
      this.events.dispatchEvent(event);
    });
  }
  get currentSrc(): string {
    return this.address;
  }

  get complete(): boolean {
    return this.loadingNow === null;
  }
  get naturalWidth(): number {
    return this.image?.width() ?? 0;
  }
  get naturalHeight(): number {
    return this.image?.height() ?? 0;
  }
  get width(): number {
    return this.side.width ?? this.naturalWidth;
  }
  set width(width: number) {
    this.side.width = width;
  }
  get height(): number {
    return this.side.height ?? this.naturalHeight;
  }
  set height(height: number) {
    this.side.height = height;
  }

  async decode(): Promise<void> {
    if (this.loadingNow) await this.loadingNow;
    if (!this.image) throw new Error(`The picture ${this.address || 'without an address'} cannot be decoded.`);
  }

  skImage(): SkImage | null {
    return this.image;
  }

  readPixels(): Pixels | null {
    return allPixels(this.image);
  }

  private async load(address: string): Promise<boolean> {
    try {
      const data = await dataOf(address);
      const image = Skia.Image.MakeImageFromEncoded(data) ?? drawnSvg(data);
      data.dispose();
      if (this.address === address) this.image = image;
      return image !== null;
    } catch {
      return false;
    }
  }
}

/** Skia reads an SVG as a drawing, not as a picture, so it is drawn once in its own size. */
function drawnSvg(data: SkData): SkImage | null {
  const svg = Skia.SVG.MakeFromData(data);
  if (!svg) return null;
  const width = Math.ceil(svg.width()) || SVG_SIZE.width;
  const height = Math.ceil(svg.height()) || SVG_SIZE.height;
  const surface = Skia.Surface.MakeOffscreen(width, height);
  if (!surface) return null;
  surface.getCanvas().drawSvg(svg, width, height);
  surface.flush();
  return surface.makeImageSnapshot().makeNonTextureImage();
}

/** What a component's types call an HTMLImageElement that code has made. */
export interface ImageElement extends Omit<LoadedImage, 'src'> {
  get src(): string;
  set src(source: string | ImageSourcePropType);
}

export const Image = LoadedImage as unknown as new (width?: number, height?: number) => ImageElement;
