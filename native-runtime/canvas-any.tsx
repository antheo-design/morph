import type { ReactNode } from 'react';
import { skia2d } from './canvas-2d';
import { webgl } from './canvas-webgl';
import { CanvasView, type CanvasProps } from './element-canvas';

const SURFACES = [webgl, skia2d];

/** A `<canvas>` whose code asks for WebGL or for a 2D context, which shows when it runs. */
export function Canvas(props: CanvasProps): ReactNode {
  return <CanvasView {...props} surfaces={SURFACES} />;
}
