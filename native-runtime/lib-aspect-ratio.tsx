import type { ReactNode } from 'react';
import { Part, type PartProps } from './lib-part';

/** Radix AspectRatio. */
export function Root({ ratio = 1, ...props }: PartProps & { ratio?: number }): ReactNode {
  return <Part {...props} base={{ aspectRatio: ratio, width: '100%' }} />;
}

// the names Radix also gives them
export { Root as AspectRatio };
