import type { ComponentType } from 'react';
import type { HostInstance } from 'react-native';
import { BrowserEvents, browserEvent, type BrowserEvent } from './browser-events';
import type { CanvasRenderingContext2D, CanvasRenderingContext2DSettings } from './canvas-2d-types';
import type { WebGL2RenderingContext, WebGLContextAttributes } from './canvas-gl-types';

/** A listener may ask for a narrower event than it is sent, as it may in a browser's own types. */
type Listener = { bivarianceHack(event: BrowserEvent): unknown }['bivarianceHack'] | { handleEvent(event: BrowserEvent): unknown };

/** A canvas that is on no screen: `document.createElement('canvas')` and `new OffscreenCanvas(w, h)`. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(kind: '2d', settings?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D | null;
  getContext(kind: 'webgl' | 'webgl2' | 'experimental-webgl', attributes?: WebGLContextAttributes): WebGL2RenderingContext | null;
  getContext(kind: string, settings?: object): CanvasRenderingContext2D | WebGL2RenderingContext | null;
  /** its box on the screen, which is empty for one that is on none */
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly offsetWidth: number;
  readonly offsetHeight: number;
  readonly isConnected: boolean;
  getBoundingClientRect: HostInstance['getBoundingClientRect'];
  toDataURL(type?: string, quality?: number): string;
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void;
  addEventListener(type: string, listener: Listener | null, options?: boolean | object): void;
  removeEventListener(type: string, listener: Listener | null, options?: boolean | object): void;
  dispatchEvent(event: { readonly type: string }): boolean;
}

/** What a ref to a `<canvas>` gives: the view, with a canvas's own members added. */
export interface CanvasElement extends Omit<HostInstance, 'addEventListener' | 'removeEventListener' | 'dispatchEvent'>, CanvasLike {}

/** One canvas's drawing, once code has asked for its context. */
export interface Drawing {
  /** what `getContext()` gives */
  readonly context: object;
  /** its view has this size on the screen, in pixels of the phone */
  viewSize?(width: number, height: number): void;
  /** code has set `canvas.width` or `canvas.height` */
  drawingSize?(): void;
  /** the phone had to give the view a new context: everything made in the old one is gone */
  renew?(given: object): void;
  /** the drawing as it is now, for another canvas to draw: a picture of Skia, null while there is nothing */
  image?(): object | null;
  dataURL?(type?: string, quality?: number): string;
  /** the canvas has left the screen */
  end(): void;
  /** it is there again after all: React has put back what it had taken away */
  resume(): void;
}

/** The bytes behind a `data:` address, which React Native makes a Blob of. */
export function giveBlob(address: string, callback: (blob: Blob | null) => void): void {
  void fetch(address)
    .then((answer) => answer.blob())
    .then(callback, () => callback(null));
}

/** A way to draw: OpenGL in a view of its own, or Skia. */
export interface CanvasSurface {
  draws(kind: string): boolean;
  /** its context comes from a view, so it is there only once that is on the screen */
  waits: boolean;
  open(kind: string, canvas: CanvasElement, state: CanvasState, settings: object | undefined): Drawing | null;
  /** what stands in the canvas's box and shows the drawing */
  Layer: ComponentType<{ state: CanvasState }>;
}

/** What the component of a canvas shows: whose view, and how large the canvas is without a style. */
export interface CanvasShown {
  surface: CanvasSurface | null;
  width: number;
  height: number;
}

const states = new WeakMap<object, CanvasState>();
/** The state behind a canvas's node; undefined for every other element. */
export const canvasState = (node: object): CanvasState | undefined => states.get(node);

/** A canvas's size is a whole number; what is not one counts as not given. */
export function sizeOf(value: number | string | undefined, otherwise: number): number {
  const size = typeof value === 'string' ? parseInt(value, 10) : Math.trunc(value ?? NaN);
  return size >= 0 ? size : otherwise;
}

/**
 * Code that waits for the same thing. Each has its place from the first time it asked, which for the effects of a
 * component is the order React runs them in, and keeps it when it asks again.
 */
export class Queue {
  private readonly runs = new Map<object, (() => void) | null>();

  add(place: object, run: () => void): () => void {
    this.runs.set(place, run);
    return () => {
      if (this.runs.get(place) === run) this.runs.set(place, null);
    };
  }

  /** Each runs once; one that was taken out by another before its turn does not. */
  tell(): void {
    for (const [place, run] of [...this.runs]) {
      if (!run || this.runs.get(place) !== run) continue;
      this.runs.set(place, null);
      run();
    }
  }
}

/** Who waits: a ref is there before any effect runs. */
export type Waits = 'ref' | 'effect';

/** What an effect waits for before it asks for WebGL. */
export interface Waited {
  /** whether `getContext` can answer now; asking makes it come */
  isReady(): boolean;
  whenReady(who: Waits, place: object, run: () => void): () => void;
  whenRenewed(who: Waits, place: object, undo: () => void, run: () => void): () => void;
}

/** What a `<canvas>` is besides its view: the size of its drawing, its one context, and who listens to it. */
export class CanvasState implements Waited {
  readonly events = new BrowserEvents();
  /** what the view of a surface has given: expo-gl's context. Null until it is on the screen. */
  given: object | null = null;
  private drawing: Drawing | null = null;
  private kind: string | null = null;
  private element: CanvasElement | null = null;
  private view: { width: number; height: number } | null = null;
  private readonly watchers = new Set<() => void>();
  private readonly waiting: Readonly<Record<Waits, Queue>> = { ref: new Queue(), effect: new Queue() };
  private readonly lost: Readonly<Record<Waits, Queue>> = { ref: new Queue(), effect: new Queue() };
  private readonly renewed: Readonly<Record<Waits, Queue>> = { ref: new Queue(), effect: new Queue() };

  constructor(private readonly surfaces: readonly CanvasSurface[], private now: CanvasShown) {}

  /** The size of its view in pixels of the phone, once that is known. */
  get viewSize(): { width: number; height: number } | null {
    return this.view;
  }

  shown = (): CanvasShown => this.now;

  watch = (told: () => void): (() => void) => {
    this.watchers.add(told);
    return () => void this.watchers.delete(told);
  };

  /** Gives a view what a canvas has besides. The view stays the same for as long as the canvas is on the screen. */
  attach(view: HostInstance): CanvasElement {
    if (this.element && this.element === (view as unknown)) return this.element;
    const { events } = this;
    const side = (name: 'width' | 'height'): PropertyDescriptor => ({ configurable: true, get: () => this.now[name], set: (value: number) => this.setSize({ [name]: sizeOf(value, name === 'width' ? 300 : 150) }) });
    const members = {
      getContext: (kind: string, settings?: object) => this.getContext(kind, settings),
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
      skImage: () => this.drawing?.image?.() ?? null,
      toDataURL: (type?: string, quality?: number) => this.dataURL(type, quality),
      toBlob: (callback: (blob: Blob | null) => void, type?: string, quality?: number) => giveBlob(this.dataURL(type, quality), callback),
    };
    const canvas = Object.defineProperties(view, { width: side('width'), height: side('height'), ...Object.fromEntries(Object.entries(members).map(([name, value]) => [name, { configurable: true, writable: true, value }])) }) as unknown as CanvasElement;
    states.set(canvas, this);
    this.element = canvas;
    return canvas;
  }

  /** The canvas has left the screen. */
  end(): void {
    this.drawing?.end();
  }

  /** The canvas is on the screen, for the first time or again. */
  resume(): void {
    this.drawing?.resume();
  }

  setSize(size: { width?: number; height?: number }): void {
    this.show({ ...this.now, ...size });
    this.drawing?.drawingSize?.();
  }

  setViewSize(width: number, height: number): void {
    this.view = { width, height };
    this.drawing?.viewSize?.(width, height);
  }

  /** The view a surface draws in has its context: what waited for it runs. A second one means that the first is lost. */
  give(given: object): void {
    this.given = given;
    if (!this.drawing) return this.tell(this.waiting);
    const lost = browserEvent('webglcontextlost', { statusMessage: '' }, this.element as unknown as HostInstance);
    this.events.dispatchEvent(lost);
    this.drawing.renew?.(given);
    // as in a browser: code that takes care of a lost context says so, and hears when there is one again
    if (lost.defaultPrevented) this.events.dispatchEvent(browserEvent('webglcontextrestored', { statusMessage: '' }, this.element as unknown as HostInstance));
    else {
      // all of them end before the first begins again, as React does it
      this.tell(this.lost);
      this.tell(this.renewed);
    }
  }

  private tell({ ref, effect }: Readonly<Record<Waits, Queue>>): void {
    ref.tell();
    effect.tell();
  }

  /** Whether `getContext` can answer now. Asking for it puts the view on the screen that the answer needs. */
  isReady(): boolean {
    if (this.drawing || this.given) return true;
    const surface = this.surfaces.find((s) => s.waits);
    if (!surface) return true;
    if (this.now.surface !== surface) this.show({ ...this.now, surface });
    return false;
  }

  whenReady(who: Waits, place: object, run: () => void): () => void {
    return this.waiting[who].add(place, run);
  }

  /** Tells when a lost context is there again and no code of the canvas took care of it: `undo` to all, then `run`. */
  whenRenewed(who: Waits, place: object, undo: () => void, run: () => void): () => void {
    const stop = [this.lost[who].add(place, undo), this.renewed[who].add(place, run)];
    return () => stop.forEach((one) => one());
  }

  private getContext(asked: string, settings?: object): object | null {
    const kind = asked === 'experimental-webgl' ? 'webgl' : asked;
    // a canvas has one context, and says null to who asks for another kind
    if (this.drawing) return this.kind === kind ? this.drawing.context : null;
    const surface = this.surfaces.find((s) => s.draws(kind));
    if (!surface || !this.element) return null;
    if (surface.waits && !this.given) {
      this.isReady();
      console.warn('A canvas was asked for its WebGL context before it was on the screen, and gave none. Ask in an effect that reads the ref of the canvas.');
      return null;
    }
    this.drawing = surface.open(kind, this.element, this, settings);
    if (!this.drawing) return null;
    this.kind = kind;
    if (this.now.surface !== surface) this.show({ ...this.now, surface });
    // an effect that waits for the other kind of context gets the answer a browser gives, after the one that asks now
    if (!surface.waits) void Promise.resolve().then(() => this.tell(this.waiting));
    return this.drawing.context;
  }

  private dataURL(type?: string, quality?: number): string {
    // a canvas that nobody has drawn on is an empty picture, which a 2D drawing makes
    if (!this.drawing) this.getContext('2d');
    return this.drawing?.dataURL?.(type, quality) ?? 'data:,';
  }

  private show(next: CanvasShown): void {
    this.now = next;
    for (const told of [...this.watchers]) told();
  }
}
