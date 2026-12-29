import { Blur, Canvas, LinearGradient, rect, Rect, RoundedRect, SweepGradient, vec, type NonUniformRRect } from '@shopify/react-native-skia';
import { StyleSheet } from 'react-native';
import { cornersIn, flatOf, Measured, type SkinProps } from './skin-box';

/** A `conic-gradient()`: colours around a point. */
export function Sweep({ from = 0, at = [0.5, 0.5], colors, positions }: { /** where it starts, in degrees from the top */ from?: number; /** its middle, as shares of the box */ at?: readonly [number, number]; colors: string[]; positions: number[]; box?: unknown }) {
  return (
    <Measured>
      {({ width, height }) => {
        const middle = vec(at[0] * width, at[1] * height);
        return (
          <Canvas style={StyleSheet.absoluteFill}>
            <Rect x={0} y={0} width={width} height={height}>
              {/* Skia starts at three o'clock, CSS at twelve */}
              <SweepGradient c={middle} origin={middle} transform={[{ rotate: ((from - 90) * Math.PI) / 180 }]} colors={colors} positions={positions} />
            </Rect>
          </Canvas>
        );
      }}
    </Measured>
  );
}

export interface GlowProps extends Omit<SkinProps, 'under' | 'children'> {
  /** `filter: blur()`, in points; null while the box is one that Skia does not draw, which shows as its style says */
  blur: number | null;
  /** its background when that is a gradient: where it goes, in degrees from the top or as the corner it goes to */
  gradient?: { to: number | readonly [number, number]; colors: string[]; positions: number[] } | null;
}

/** A box with nothing in it whose edges are blurred: iOS blurs no view, so Skia draws its background. */
export function Glow({ of: Host, blur, gradient, style, ...rest }: GlowProps) {
  const box = flatOf(style);
  // three times the blur is as far as anything of it can be seen
  const room = Math.ceil((blur ?? 0) * 3);
  if (blur === null) return <Host {...rest} style={style} />;
  return (
    <Host {...rest} style={[style, styles.bare]}>
      <Measured style={{ overflow: 'visible' }}>
        {({ width, height }) => (
          <Canvas style={{ position: 'absolute', left: -room, top: -room, width: width + 2 * room, height: height + 2 * room }}>
            <RoundedRect rect={shapeOf(box, room, width, height)} color={box.backgroundColor ?? 'transparent'}>
              {gradient ? <LinearGradient {...ends(gradient.to, room, width, height)} colors={gradient.colors} positions={gradient.positions} /> : null}
              <Blur blur={blur} mode="decal" />
            </RoundedRect>
          </Canvas>
        )}
      </Measured>
    </Host>
  );
}

const styles = StyleSheet.create({
  bare: { backgroundColor: 'transparent', backgroundImage: 'none', filter: [] },
});

/** The box as Skia takes it, its corners made smaller together where they do not fit, as CSS does. */
function shapeOf(box: Record<string, any>, room: number, width: number, height: number): NonUniformRRect {
  const corners = cornersIn(box) as Record<string, any>;
  const radius = (corner: string): [number, number] => {
    const value = corners[`border${corner}Radius`] ?? 0;
    const share = typeof value === 'string' && value.endsWith('%') ? Number.parseFloat(value) / 100 : null;
    return share === null ? [Number(value) || 0, Number(value) || 0] : [share * width, share * height];
  };
  const [tl, tr, br, bl] = [radius('TopLeft'), radius('TopRight'), radius('BottomRight'), radius('BottomLeft')];
  const fits = Math.min(1, width / (tl[0] + tr[0] || 1), width / (bl[0] + br[0] || 1), height / (tl[1] + bl[1] || 1), height / (tr[1] + br[1] || 1));
  const round = ([x, y]: [number, number]) => vec(x * fits, y * fits);
  return { rect: rect(room, room, width, height), topLeft: round(tl), topRight: round(tr), bottomRight: round(br), bottomLeft: round(bl) };
}

/** Where a straight gradient of CSS begins and ends in a box: its corners have the first and the last colour. */
function ends(to: number | readonly [number, number], room: number, width: number, height: number) {
  const turn = typeof to === 'number' ? (to * Math.PI) / 180 : Math.atan2(to[0] * height, -to[1] * width);
  const [x, y] = [Math.sin(turn), -Math.cos(turn)];
  const half = (Math.abs(width * x) + Math.abs(height * y)) / 2;
  const [cx, cy] = [room + width / 2, room + height / 2];
  return { start: vec(cx - x * half, cy - y * half), end: vec(cx + x * half, cy + y * half) };
}
