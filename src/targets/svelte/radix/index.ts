import type { RadixTarget } from '../../../ir/radix.js';
import { BITS_GATED, BITS_PACKAGES, SVELTE_PACKAGES, bitsPartOf } from './packages.js';
import { SVELTE_CORES } from './cores/index.js';
import { popperVars } from './part.js';

export type { BitsPartMap, SynthPart } from './part.js';
export { BITS_GATED, BITS_PACKAGES, BITS_REFUSED, SVELTE_PACKAGES, bitsPartName, bitsPartOf } from './packages.js';
export { SVELTE_CORES, SVELTE_CORES_FILE, svelteCoreFiles } from './cores/index.js';
export { passesBitsChild, prepareSvelteRadix } from './emit.js';

/**
 * Radix's CSS custom properties by bits-ui's names for them: each mapped part's (BitsPartMap.cssVars), and every
 * floating content's, which bits-ui sets under one set of names (`--bits-floating-*`).
 */
export const CSS_VARIABLES: ReadonlyMap<string, string> = new Map([
  ...Object.entries(BITS_PACKAGES)
    .filter(([pkg]) => !Object.hasOwn(SVELTE_CORES, pkg))
    .flatMap(([, p]) => Object.values(p.parts).flatMap((part) => Object.entries(part.cssVars ?? {}))),
  // (M3: a core sets Radix's own variables under Radix's names)
  ...Object.values(SVELTE_CORES).flatMap((c) => (c.core.cssVariables ?? []).map((name): [string, string] => [name, name])),
  ...['popover', 'tooltip', 'dropdown-menu', 'hover-card', 'context-menu', 'menubar'].flatMap((radix) => Object.entries(popperVars(radix))),
]);

/** Svelte's map of Radix (ir/radix): bits-ui, the Svelte 5 headless library Radix's parts have counterparts in. */
export const svelteRadix: RadixTarget = {
  label: 'Svelte',
  library: 'bits-ui',
  // a refused package has no map and a gated one is left out, so neither is claimed: claimRadix reports it, and
  // prepareSvelteRadix says why (BITS_REFUSED, BITS_GATED)
  packages: new Set(Object.keys(SVELTE_PACKAGES).filter((pkg) => !Object.hasOwn(BITS_GATED, pkg))),
  mapRadixPart: bitsPartOf,
  cssVariable: (name) => CSS_VARIABLES.get(name),
};
