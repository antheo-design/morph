import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-label → reka-ui's Label (React's htmlFor is the label's `for`). */
export const label: PackageMap = {
  Root: rekaPart('Label', { props: { htmlFor: 'for' } }),
};
