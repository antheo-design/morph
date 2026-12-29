import type { ReactNode } from 'react';
import { Part, type PartProps } from './lib-part';

/** Radix VisuallyHidden: not seen, still read out. */
export function Root(props: PartProps): ReactNode {
  return <Part {...props} base={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }} />;
}

export const VisuallyHidden = Root;
