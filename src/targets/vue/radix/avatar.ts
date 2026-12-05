import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-avatar → reka-ui's Avatar. */
export const avatar: PackageMap = {
  Root: rekaPart('AvatarRoot'),
  Image: rekaPart('AvatarImage', { props: { src: 'src' }, events: { onLoadingStatusChange: 'loadingStatusChange' } }),
  Fallback: rekaPart('AvatarFallback', { props: { delayMs: 'delayMs' } }),
};
