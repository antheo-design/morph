import type { ReactNode } from 'react';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix Toggle. */
export interface RootProps extends PartProps {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
}

export function Root({ pressed, defaultPressed = false, onPressedChange, ...props }: RootProps): ReactNode {
  const [on, set] = useControlled(pressed, defaultPressed, onPressedChange);
  return <Part role="button" {...props} aria-pressed={on} state={{ on }} act={() => set(!on)} />;
}

// the names Radix also gives them
export { Root as Toggle };
