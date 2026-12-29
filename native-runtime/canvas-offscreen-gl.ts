import { AlphaType, type SkImage } from '@shopify/react-native-skia';
import { GLView } from 'expo-gl';
import { browserEvent } from './browser-events';
import { Queue, type CanvasLike, type Waited, type Waits } from './canvas-element';
import { CanvasGL, type ScreenGL } from './canvas-gl-context';
import type { WebGLContextAttributes } from './canvas-gl-types';
import { imageFrom } from './canvas-image';
import { OffScreen } from './canvas-offscreen';

/**
 * WebGL on a canvas that is on no screen. A browser has such a context at once, and a phone makes it in its own time. So
 * one is made ahead for the effects that will ask: they wait for it (canvas-effect.ts), and `getContext()` takes it.
 */

let ahead: ScreenGL[] = [];
let coming = 0;
/** the phone has no OpenGL to give, as a browser may have none: nobody waits for it again */
let none = false;
const waiting: Readonly<Record<Waits, Queue>> = { ref: new Queue(), effect: new Queue() };

const make = async (): Promise<ScreenGL> => (await GLView.createContextAsync()) as unknown as ScreenGL;
const drop = (gl: ScreenGL): void => void GLView.destroyContextAsync(gl as unknown as Parameters<typeof GLView.destroyContextAsync>[0]).catch(() => {});

function prepare(count: number): void {
  for (; ahead.length + coming < count && !none; coming += 1) {
    void make()
      .then((gl) => void ahead.push(gl), () => void (none = true))
      .then(() => {
        coming -= 1;
        waiting.ref.tell();
        waiting.effect.tell();
      });
  }
}

const waits = new Map<number, Waited>();

/** What an effect waits for that asks `count` canvases for WebGL which are on no screen. */
export function offScreenGL(count: number): Waited {
  let state = waits.get(count);
  if (!state) {
    state = {
      isReady() {
        prepare(count);
        return none || ahead.length >= count;
      },
      whenReady: (who, place, run) => waiting[who].add(place, run),
      // a context without a view is never taken away and given back by the phone
      whenRenewed: () => () => {},
    };
    waits.set(count, state);
  }
  return state;
}

/** Gives back the memory of a canvas that nobody holds any more, where the JavaScript engine tells of it. */
const forgotten = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry<ScreenGL>(drop) : null;

const ALPHA = { solid: AlphaType.Opaque, multiplied: AlphaType.Premul, plain: AlphaType.Unpremul } as const;

let told = false;

class OffScreenWithGL extends OffScreen {
  private on: CanvasGL | null = null;
  private native: ScreenGL | null = null;
  private asked: WebGLContextAttributes | undefined;
  private picture: { image: SkImage | null; frame: number } | null = null;

  override getContext(kind: string, settings?: object): object | null {
    if (!/^(?:experimental-)?webgl2?$/.test(kind)) return this.on ? null : super.getContext(kind, settings);
    if (this.on) return this.on.gl;
    if (this.isDrawnOn) return null;
    const native = ahead.shift();
    if (!native) {
      if (!told && !none) {
        told = true;
        console.warn('A canvas that is not on the screen was asked for WebGL before the phone had made it, and gave none. Ask in an effect, or again when the canvas is told `webglcontextrestored`.');
      }
      this.later(() => {});
      return null;
    }
    this.asked = settings;
    this.native = native;
    this.on = new CanvasGL(native, this, null, this.asked, { loseContext: () => this.lose(), restoreContext: () => this.restore() });
    forgotten?.register(this, native, this);
    return this.on.gl;
  }

  /** Once there is a context to take: `then`, and the canvas is told. */
  private later(then: () => void): void {
    const state = offScreenGL(1);
    const tell = (): void => {
      if (none) return;
      then();
      this.dispatchEvent(browserEvent('webglcontextrestored', { statusMessage: '' }));
    };
    if (!state.isReady()) state.whenReady('effect', this, tell);
  }

  private lose(): void {
    const { native } = this;
    if (!native || !this.on) return;
    this.on.end();
    this.native = null;
    forgotten?.unregister(this);
    drop(native);
    // a browser tells of it once the code that did it is through
    void Promise.resolve().then(() => this.dispatchEvent(browserEvent('webglcontextlost', { statusMessage: '' })));
  }

  private restore(): void {
    if (this.native || !this.on) return;
    const again = (): void => {
      const native = ahead.shift();
      if (!native || this.native) return;
      this.native = native;
      this.on?.renew(native, null);
      forgotten?.register(this, native, this);
    };
    if (!offScreenGL(1).isReady()) return this.later(again);
    again();
    void Promise.resolve().then(() => this.dispatchEvent(browserEvent('webglcontextrestored', { statusMessage: '' })));
  }

  /** The drawing as another canvas draws it, read again only when something was drawn since. */
  override skImage(): SkImage | null {
    if (!this.on) return super.skImage();
    const { frame } = this.on;
    if (this.picture?.frame === frame) return this.picture.image;
    // what has drawn it keeps it for as long as it needs it
    this.picture?.image?.dispose();
    const read = this.on.pixels();
    this.picture = { image: read && imageFrom(read.data, read.width, read.height, ALPHA[read.alpha]), frame };
    return this.picture.image;
  }

  override toDataURL(type?: string, quality?: number): string {
    if (!this.on) return super.toDataURL(type, quality);
    const flat = new OffScreen(this.width, this.height);
    (flat.getContext('2d') as { drawImage(source: object, x: number, y: number): void }).drawImage(this, 0, 0);
    return flat.toDataURL(type, quality);
  }
}

export const OffscreenCanvas = OffScreenWithGL as unknown as new (width?: number, height?: number) => CanvasLike & Pick<OffScreen, 'convertToBlob'>;
