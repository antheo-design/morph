import { Canvas, ImageSVG, Skia } from '@shopify/react-native-skia';
import { useMemo } from 'react';
import { View, type DimensionValue, type ViewProps } from 'react-native';
import { Measured } from './skin-box';

export interface SketchProps extends Omit<ViewProps, 'children'> {
  /** the drawing as text: `<svg viewBox="0 0 9 9">…</svg>` */
  svg: string;
  width?: number | string;
  height?: number | string;
}

/** An `<svg>` with filter steps that react-native-svg does not draw, such as noise or light: drawn whole by the SVG reader of Skia. */
export function Sketch({ svg, width, height, style, ...props }: SketchProps) {
  const drawing = useMemo(() => Skia.SVG.MakeFromString(svg), [svg]);
  return (
    <View {...props} style={[{ width: width as DimensionValue, height: height as DimensionValue }, style]}>
      <Measured>
        {(size) => (
          <Canvas style={size}>
            <ImageSVG svg={drawing} x={0} y={0} width={size.width} height={size.height} />
          </Canvas>
        )}
      </Measured>
    </View>
  );
}
