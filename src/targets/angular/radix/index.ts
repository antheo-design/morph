import type { RadixTarget } from '../../../ir/radix.js';
import { NG_RADIX } from './packages.js';
import type { NgPartMap } from './part.js';

export type { NgPartMap } from './part.js';
export { NG_RADIX } from './packages.js';
export { prepareAngularRadix } from './prepare.js';
export { angularRadixBindings, angularRadixImports } from './template.js';

/**
 * Mapped packages whose browser proof (tests/visual/radix-angular.test.ts) has not passed on Angular: their maps stay in
 * NG_RADIX (checked against the installed type declarations), but they are not claimed, so each is refused, with what
 * was measured, until its proof passes.
 */
export const NG_GATED: Readonly<Record<string, string>> = {
  popover:
    "mapped, browser proof not passed: on the real shadcn popover.tsx the open steps match React at 71.22% and 80.24% (pixelmatch 0.1, of the pixels the step changes; measured again with the CPU-rasterizing harness, unchanged). The content's place is the same to the 1/10000 px (getBoundingClientRect of the positioned wrapper 96, 88, 288 x 78 and of the text inside equal on both pages); what differs is how it is placed: Radix's popper wrapper is position: fixed at left 0, top 0 with transform: translate(96px, 88px) and z-index 50, radix-ng's positioner is position: absolute at top 88px, left 96px with no transform (and --radix-popper-available-width 470px against Radix's 480px), and Chrome rasterizes the text inside a transformed box differently. No radix-ng input places its positioner by transform, and writing a transform over its own style binding breaks its first placement (measured: 14.57% on the first open). Tooltip, dropdown-menu, select, hover-card, context-menu and menubar use the same positioner",
};

/**
 * Radix packages with no map on Angular, each with the reason measured against the installed radix-ng (said once per
 * package, at its first element). A package in neither list is refused as having no counterpart in the map.
 */
export const NG_REFUSED: Readonly<Record<string, string>> = {
  tabs: '@radix-ng/primitives 1.4.2, the installed version, has no tabs entry point (no `@radix-ng/primitives/tabs`, no tabs directive in its type declarations)',
};

/** radix-ng's part for a Radix part (undefined: none). */
export function ngPartOf(pkg: string, part: string): NgPartMap | undefined {
  const parts = NG_RADIX[pkg];
  return parts && Object.hasOwn(parts, part) ? parts[part] : undefined;
}

/** Angular's map of Radix (ir/radix): `@radix-ng/primitives`, directives on the elements Radix renders. */
export const angularRadix: RadixTarget = {
  label: 'Angular',
  library: '@radix-ng/primitives',
  packages: new Set(Object.keys(NG_RADIX).filter((pkg) => !Object.hasOwn(NG_GATED, pkg))),
  refusal: (pkg) => (Object.hasOwn(NG_GATED, pkg) ? NG_GATED[pkg] : Object.hasOwn(NG_REFUSED, pkg) ? NG_REFUSED[pkg] : undefined),
  mapRadixPart: ngPartOf,
  // radix-ng's popover positioner sets Radix's own popper variables for its content (`legacyPopperVars("popover")` in
  // its code: the transform origin, the available size, the trigger's size), under Radix's names
  cssVariable: (name) => (/^--radix-popover-(content-transform-origin|content-available-width|content-available-height|trigger-width|trigger-height)$/.test(name) ? name : undefined),
};
