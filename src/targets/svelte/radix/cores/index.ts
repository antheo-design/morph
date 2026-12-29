import type { BitsPartMap } from '../part.js';
import type { SvelteCore } from './core.js';
import { collapsibleCore } from './collapsible.js';
import { directionCore } from './direction.js';
import { popoverAnchorCore } from './popover-anchor.js';

import { useSvelteCore } from './core.js';
import { sliderCore } from './slider.js';
import { alertDialogCore } from './alert-dialog.js';

export { SVELTE_CORES_FILE, svelteCoreFiles, type SvelteCore } from './core.js';

/** Records that a converted file uses a core, and the cores its files import (SvelteCore.requires). */
export function useSvelteCorePackage(conversion: object, pkg: string): void {
  const core = SVELTE_CORES[pkg]?.core ?? HELPER_CORES[pkg];
  if (!core) return;
  useSvelteCore(conversion, pkg, core);
  for (const other of core.requires ?? []) useSvelteCorePackage(conversion, other);
}

/** Cores that are no Radix package of their own: they add to bits-ui's parts what one part of Radix's needs. */
export const HELPER_CORES: Readonly<Record<string, SvelteCore>> = { 'popover-anchor': popoverAnchorCore };

/**
 * A part of a core (see core.ts): Radix's props and callbacks keep their names (the component takes Radix's own API, so
 * nothing is renamed and no state is bound), `asChild` is the `child` snippet, other attributes and DOM events reach the
 * element. `from` names morph, which writes it.
 */
function corePart(ns: string, part: string, props: readonly string[] = [], events: readonly string[] = [], element = true): BitsPartMap {
  return {
    from: 'morph',
    name: `${ns}.${part}`,
    props: Object.fromEntries(props.map((p) => [p, p])),
    events: Object.fromEntries(events.map((e) => [e, e])),
    element,
    ...(element ? { asChild: 'child' } : {}),
    core: true,
  };
}

/** Each Radix package morph writes itself for Svelte: its core and its parts by Radix part name. */
export const SVELTE_CORES: Readonly<Record<string, { core: SvelteCore; parts: Readonly<Record<string, BitsPartMap>> }>> = {
  collapsible: {
    core: collapsibleCore,
    parts: {
      Root: corePart('Collapsible', 'Root', ['open', 'defaultOpen', 'disabled'], ['onOpenChange']),
      Trigger: corePart('Collapsible', 'Trigger'),
      Content: corePart('Collapsible', 'Content', ['forceMount']),
    },
  },
  direction: {
    core: directionCore,
    parts: { Provider: corePart('Direction', 'Provider', ['dir'], [], false) },
  },
  // (asChild is not taken: the parts' elements are the slider's own, measured and focused by it)
  slider: {
    core: sliderCore,
    parts: {
      Root: noChild(corePart('Slider', 'Root', ['name', 'min', 'max', 'step', 'orientation', 'disabled', 'minStepsBetweenThumbs', 'defaultValue', 'value', 'inverted', 'dir', 'form'], ['onValueChange', 'onValueCommit'])),
      Track: noChild(corePart('Slider', 'Track')),
      Range: noChild(corePart('Slider', 'Range')),
      Thumb: noChild(corePart('Slider', 'Thumb', ['name'])),
    },
  },
  'alert-dialog': {
    core: alertDialogCore,
    parts: {
      Root: corePart('AlertDialog', 'Root', ['open', 'defaultOpen'], ['onOpenChange'], false),
      Trigger: corePart('AlertDialog', 'Trigger'),
      Portal: corePart('AlertDialog', 'Portal', ['forceMount', 'container'], [], false),
      // (asChild is not taken: the element is the layer's own, moved into the portal and watched by its presence)
      Overlay: noChild(corePart('AlertDialog', 'Overlay', ['forceMount'])),
      Content: noChild(corePart('AlertDialog', 'Content', ['forceMount'], ['onOpenAutoFocus', 'onCloseAutoFocus', 'onEscapeKeyDown'])),
      Title: corePart('AlertDialog', 'Title'),
      Description: corePart('AlertDialog', 'Description'),
      Action: corePart('AlertDialog', 'Action'),
      Cancel: corePart('AlertDialog', 'Cancel'),
    },
  },
};

function noChild(map: BitsPartMap): BitsPartMap {
  const out: BitsPartMap = { ...map };
  delete out.asChild;
  return out;
}

/**
 * bits-ui parts whose Radix counterpart reads the direction (useDirection) and writes it as its root's `dir`
 * attribute, which bits-ui's keys follow (bits-ui reads the root's computed direction): in a file that renders Radix's
 * DirectionProvider, each is rendered inside the direction core's Consumer and given its direction (see the emitter).
 * Other bits-ui parts whose Radix counterpart reads the direction are said where such a file renders them.
 */
export const DIRECTION_ROOTS: Readonly<Record<string, string>> = { 'toggle-group': 'Root', 'radio-group': 'Root' };

/** Radix packages whose parts read the direction (useDirection), read from their installed sources. */
export const READS_DIRECTION: readonly string[] = ['accordion', 'menubar', 'navigation-menu', 'radio-group', 'scroll-area', 'select', 'slider', 'tabs', 'toggle-group', 'dropdown-menu', 'context-menu'];
