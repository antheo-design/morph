import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { G } from 'react-native-svg';

type Painted = ReactElement<{ opacity?: string | number; fill?: unknown; stroke?: unknown }>;

/** `paint-order: stroke`: react-native-svg draws the line of a shape over its fill, so the line is drawn first by a shape of its own. */
export function StrokeFirst({ children: shape }: { children: ReactElement }): ReactNode {
  const { opacity } = (shape as Painted).props;
  // both together are as clear as the one was
  const part = (paint: { fill: 'none' } | { stroke: 'none' }): ReactElement => cloneElement(shape as Painted, { ...paint, ...(opacity === undefined ? {} : { opacity: 1 }) });
  return (
    <G opacity={opacity}>
      {part({ fill: 'none' })}
      {part({ stroke: 'none' })}
    </G>
  );
}
