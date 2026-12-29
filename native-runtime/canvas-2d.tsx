import { SkiaPictureView, type SkPicture } from '@shopify/react-native-skia';
import { useSyncExternalStore, type ReactNode } from 'react';
import { PixelRatio, StyleSheet } from 'react-native';
import { Context2D } from './canvas-2d-context';
import type { CanvasRenderingContext2DSettings } from './canvas-2d-types';
import type { CanvasElement, CanvasState, CanvasSurface, Drawing } from './canvas-element';
import { CanvasView, type CanvasProps } from './element-canvas';

/** What the view of one canvas shows. A picture is given back one frame after the view has let go of it. */
export class Shown {
  private picture: SkPicture | null = null;
  private before: SkPicture | null = null;
  private readonly watchers = new Set<() => void>();

  now = (): SkPicture | null => this.picture;
  watch = (told: () => void): (() => void) => {
    this.watchers.add(told);
    return () => void this.watchers.delete(told);
  };
  /** Shows the drawing in a view of so many pixels of the phone. */
  draw({ paper }: Context2D, size: { width: number; height: number } | null): void {
    if (size?.width && size.height) this.set(paper.picture(size.width / PixelRatio.get(), size.height / PixelRatio.get(), PixelRatio.get()));
  }
  set(picture: SkPicture): void {
    this.before?.dispose();
    this.before = this.picture;
    this.picture = picture;
    for (const told of [...this.watchers]) told();
  }
}

const screens = new WeakMap<CanvasState, Shown>();
/** The view and the drawing of a canvas come in either order. */
function screenOf(state: CanvasState): Shown {
  let screen = screens.get(state);
  if (!screen) screens.set(state, (screen = new Shown()));
  return screen;
}

class SkiaDrawing implements Drawing {
  readonly context: Context2D;

  constructor(
    canvas: CanvasElement,
    private readonly state: CanvasState,
    settings: CanvasRenderingContext2DSettings | undefined,
  ) {
    this.context = new Context2D(canvas, settings ?? {}, () => this.show());
  }

  viewSize(): void {
    this.context.paper.changed();
  }
  drawingSize(): void {
    this.context.reset();
  }
  image(): object | null {
    return this.context.paper.image();
  }
  dataURL(type?: string, quality?: number): string {
    return this.context.dataURL(type, quality);
  }
  end(): void {
    this.context.paper.end();
  }
  resume(): void {
    this.context.paper.resume();
  }

  private show(): void {
    screenOf(this.state).draw(this.context, this.state.viewSize);
  }
}

const SkiaLayer = ({ state }: { state: CanvasState }): ReactNode => <SkiaScreen screen={screenOf(state)} />;

/** What draws the picture of a canvas in its box. */
export function SkiaScreen({ screen }: { screen: Shown }): ReactNode {
  const picture = useSyncExternalStore(screen.watch, screen.now);
  return <SkiaPictureView style={StyleSheet.absoluteFill} picture={picture ?? undefined} />;
}

export const skia2d: CanvasSurface = {
  draws: (kind) => kind === '2d',
  waits: false,
  open: (_kind, canvas, state, settings) => new SkiaDrawing(canvas, state, settings),
  Layer: SkiaLayer,
};

const SURFACES = [skia2d];

/** A `<canvas>` that is drawn on with a 2D context. */
export function Canvas2D(props: CanvasProps): ReactNode {
  return <CanvasView {...props} surfaces={SURFACES} />;
}
