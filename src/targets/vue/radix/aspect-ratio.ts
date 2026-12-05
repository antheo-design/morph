import { rekaPart, type PackageMap } from './part.js';

/**
 * @radix-ui/react-aspect-ratio → reka-ui's AspectRatio. Both render a relative wrapper whose bottom padding is the ratio
 * and an absolutely placed element inside it that takes the part's props.
 */
export const aspectRatio: PackageMap = {
  Root: rekaPart('AspectRatio', { props: { ratio: 'ratio' } }),
};
