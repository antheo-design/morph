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
export const NG_GATED: Readonly<Record<string, string>> = {};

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
