import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-separator → reka-ui's Separator. */
export const separator: PackageMap = {
  Root: rekaPart('Separator', { props: { orientation: 'orientation', decorative: 'decorative' } }),
};
