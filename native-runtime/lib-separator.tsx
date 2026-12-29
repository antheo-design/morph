import type { ReactNode } from 'react';
import { Part, type PartProps } from './lib-part';

/** Radix Separator. */
export function Root({ orientation = 'horizontal', decorative = false, ...props }: PartProps & { orientation?: 'horizontal' | 'vertical'; decorative?: boolean }): ReactNode {
  return <Part role={decorative ? 'none' : 'separator'} {...props} state={{ horizontal: orientation === 'horizontal', vertical: orientation === 'vertical' }} />;
}

// the names Radix also gives them
export { Root as Separator };
