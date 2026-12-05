import { rekaPart, type PackageMap } from './part.js';

/**
 * @radix-ui/react-direction → reka-ui's ConfigProvider, whose `dir` every reka-ui part below it reads (reka's
 * useDirection), as every Radix part below a DirectionProvider reads its `dir`. Radix's `useDirection` hook is not a
 * part: a module that reads it keeps its Radix import, refused.
 */
export const direction: PackageMap = {
  Provider: rekaPart('ConfigProvider', { element: false, props: { dir: 'dir' } }),
};
