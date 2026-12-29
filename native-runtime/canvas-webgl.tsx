import { GLView } from 'expo-gl';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { CanvasElement, CanvasState, CanvasSurface, Drawing } from './canvas-element';
import { CanvasGL, type ScreenGL } from './canvas-gl-context';
import type { WebGLContextAttributes } from './canvas-gl-types';
import { CanvasView, type CanvasProps } from './element-canvas';

type Given = ScreenGL & { readonly supportsWebGL2: boolean };

/** A canvas's drawing with OpenGL. expo-gl knows the size of its view when it starts, and not when that changes. */
class GLDrawing implements Drawing {
  private readonly on: CanvasGL;

  constructor(given: Given, canvas: CanvasElement, settings: WebGLContextAttributes | undefined) {
    this.on = new CanvasGL(given, canvas, { width: given.drawingBufferWidth, height: given.drawingBufferHeight }, settings);
  }

  get context(): object {
    return this.on.gl;
  }

  viewSize(width: number, height: number): void {
    this.on.resize(width, height);
  }

  renew(given: object): void {
    const gl = given as Given;
    this.on.renew(gl, { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight });
  }

  end(): void {
    this.on.end();
  }

  resume(): void {
    this.on.resume();
  }
}

/**
 * The view that OpenGL draws in. A frame is copied into it from a buffer of the author's size, and OpenGL copies only
 * into a buffer without extra samples.
 */
function GLLayer({ state }: { state: CanvasState }): ReactNode {
  return <GLView style={StyleSheet.absoluteFill} msaaSamples={0} onContextCreate={(gl) => state.give(gl)} />;
}

export const webgl: CanvasSurface = {
  draws: (kind) => kind === 'webgl' || kind === 'webgl2',
  waits: true,
  open(kind, canvas, state, settings) {
    const given = state.given as Given;
    return kind === 'webgl2' && !given.supportsWebGL2 ? null : new GLDrawing(given, canvas, settings);
  },
  Layer: GLLayer,
};

const SURFACES = [webgl];

/** A `<canvas>` that is drawn on with WebGL. */
export function WebGLCanvas(props: CanvasProps): ReactNode {
  return <CanvasView {...props} surfaces={SURFACES} />;
}
