import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { PixelRatio, StyleSheet, View, type HostInstance } from 'react-native';
import { CanvasState, sizeOf, type CanvasElement, type CanvasSurface } from './canvas-element';
import { fingersFor } from './canvas-listeners';
import { each } from './element-pointer';
import { attach } from './element-ref';
import { viewProps } from './element-props';
import type { ElementAttributes } from './element-types';

export interface CanvasAttributes extends ElementAttributes {
  /** the size of the drawing, which is also that of the box where no style says another */
  width?: number | string;
  height?: number | string;
}

export type CanvasProps = CanvasAttributes & {
  ref?: Ref<CanvasElement>;
};

interface Surfaces {
  /** the ways to draw that the code around it asks for */
  surfaces?: readonly CanvasSurface[];
}

const NONE: readonly CanvasSurface[] = [];

/**
 * A `<canvas>`: a view whose node has the canvas's own members, with the view of whatever draws in it. Which one that is
 * shows once the code asks for a context; where there is one way only, its view is there from the start.
 */
export function CanvasView({ ref, width: givenWidth, height: givenHeight, surfaces = NONE, ...props }: CanvasProps & Surfaces): ReactNode {
  const width = sizeOf(givenWidth, 300);
  const height = sizeOf(givenHeight, 150);
  const [state] = useState(() => new CanvasState(surfaces, { surface: surfaces.length === 1 ? (surfaces[0] ?? null) : null, width, height }));
  const shown = useSyncExternalStore(state.watch, state.shown);

  // the attributes set the size again when they change, not when code has set another in between
  const attributes = useRef({ width, height });
  useLayoutEffect(() => {
    const was = attributes.current;
    if (was.width === width && was.height === height) return;
    attributes.current = { width, height };
    state.setSize({ width, height });
  }, [state, width, height]);

  // not a layout effect: React ends those too while a Suspense boundary hides the canvas, and it is only out of sight then
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    state.resume();
    return () => {
      mounted.current = false;
      // React's strict mode takes a component away and puts it back at once
      void Promise.resolve().then(() => {
        if (!mounted.current) state.end();
      });
    };
  }, [state]);

  const hold = useCallback(
    (view: HostInstance | null) => {
      if (!view) return undefined;
      return attach(ref, state.attach(view));
    },
    [ref, state],
  );

  const [fingers] = useState(() => fingersFor(state.events));
  const { style, ...shared } = viewProps(props);
  const { surface } = shown;
  return (
    <View
      {...shared}
      ref={hold}
      onTouchStart={each(fingers.onTouchStart, shared.onTouchStart)}
      onTouchMove={each(fingers.onTouchMove, shared.onTouchMove)}
      onTouchEnd={each(fingers.onTouchEnd, shared.onTouchEnd)}
      onTouchCancel={each(fingers.onTouchCancel, shared.onTouchCancel)}
      onLayout={({ nativeEvent: { layout } }) => state.setViewSize(PixelRatio.getPixelSizeForLayoutSize(layout.width), PixelRatio.getPixelSizeForLayoutSize(layout.height))}
      style={[styles.canvas, sizeIn(StyleSheet.flatten(style), shown), style]}
    >
      {surface && <surface.Layer state={state} />}
    </View>
  );
}

/** What the size of a drawing gives its box: both sides, or its proportions where the style gives one of them. */
export function sizeIn(style: { width?: unknown; height?: unknown } | null | undefined, { width, height }: { width: number; height: number }): object | null {
  const wide = style?.width !== undefined && style.width !== 'auto';
  const high = style?.height !== undefined && style.height !== 'auto';
  if (wide && high) return null;
  return wide || high ? { aspectRatio: height ? width / height : undefined } : { width, height };
}

const styles = StyleSheet.create({ canvas: { overflow: 'hidden' } });
