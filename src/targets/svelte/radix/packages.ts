import type { BitsPartMap } from './part.js';
import { accordion } from './accordion.js';
import { checkbox } from './checkbox.js';
import { dialog } from './dialog.js';
import { avatar } from './avatar.js';
import { dropdownMenu } from './dropdown-menu.js';
import { label } from './label.js';
import { popover } from './popover.js';
import { progress } from './progress.js';
import { separator } from './separator.js';
import { tooltip } from './tooltip.js';
import { switchParts } from './switch.js';
import { tabs } from './tabs.js';
import { aspectRatio } from './aspect-ratio.js';
import { collapsible } from './collapsible.js';
import { radioGroup } from './radio-group.js';
import { toggle } from './toggle.js';
import { toggleGroup } from './toggle-group.js';
import { hoverCard } from './hover-card.js';
import { scrollArea } from './scroll-area.js';
import { contextMenu } from './context-menu.js';
import { menubar } from './menubar.js';
import { navigationMenu } from './navigation-menu.js';
import { SVELTE_CORES } from './cores/index.js';

/** Each Radix package morph maps for Svelte: its bits-ui namespace and its parts, by Radix part name. */
export const BITS_PACKAGES: Readonly<Record<string, { ns: string; parts: Readonly<Record<string, BitsPartMap>> }>> = {
  dialog: { ns: 'Dialog', parts: dialog },
  popover: { ns: 'Popover', parts: popover },
  'dropdown-menu': { ns: 'DropdownMenu', parts: dropdownMenu },
  tabs: { ns: 'Tabs', parts: tabs },
  accordion: { ns: 'Accordion', parts: accordion },
  switch: { ns: 'Switch', parts: switchParts },
  checkbox: { ns: 'Checkbox', parts: checkbox },
  tooltip: { ns: 'Tooltip', parts: tooltip },
  progress: { ns: 'Progress', parts: progress },
  avatar: { ns: 'Avatar', parts: avatar },
  separator: { ns: 'Separator', parts: separator },
  label: { ns: 'Label', parts: label },
  'aspect-ratio': { ns: 'AspectRatio', parts: aspectRatio },
  toggle: { ns: 'Toggle', parts: toggle },
  collapsible: { ns: 'Collapsible', parts: collapsible },
  'radio-group': { ns: 'RadioGroup', parts: radioGroup },
  'toggle-group': { ns: 'ToggleGroup', parts: toggleGroup },
  // bits-ui's hover card is its LinkPreview
  'hover-card': { ns: 'LinkPreview', parts: hoverCard },
  'scroll-area': { ns: 'ScrollArea', parts: scrollArea },
  'context-menu': { ns: 'ContextMenu', parts: contextMenu },
  menubar: { ns: 'Menubar', parts: menubar },
  'navigation-menu': { ns: 'NavigationMenu', parts: navigationMenu },
};

/**
 * M3: every Radix package Svelte converts, by the parts that convert it: morph's own headless cores (./cores), which
 * take the place of bits-ui's map where both exist (collapsible: bits-ui keeps a closed content's children in the page),
 * then bits-ui's maps.
 */
export const SVELTE_PACKAGES: Readonly<Record<string, { ns: string; parts: Readonly<Record<string, BitsPartMap>> }>> = {
  ...BITS_PACKAGES,
  ...Object.fromEntries(Object.entries(SVELTE_CORES).map(([pkg, c]) => [pkg, { ns: c.core.ns, parts: c.parts }])),
};

/**
 * Mapped packages whose browser proof (tests/visual/radix.test.ts) has not passed on Svelte: their maps stay in
 * BITS_PACKAGES (checked against the type declarations), but they are not claimed, so each is refused, with what was
 * measured, until its proof passes.
 */
export const BITS_GATED: Readonly<Record<string, string>> = {
  'hover-card':
    "mapped, browser proof not passed: the open card matched React at 50.55% after a hover and 59.64% after a focus (re-measured 3 December, afternoon: every glyph of bits-ui's open LinkPreview content differs while the page around it matches, with no whole-pixel shift between the two cards, so the text is rasterised differently (cause not found), and bits-ui's trigger is a button with aria-expanded where Radix's is a plain link)",
  menubar:
    'mapped, browser proof not passed: an open menu differs from the first click (76.01%), and after ArrowRight bits-ui focuses the first item of the next menu where Radix focuses the menu itself (93.50%), with focus left on another trigger after picks (44.18% to 69.82% on the later steps)',
  'navigation-menu':
    "mapped, browser proof not passed: a click on the open trigger the pointer is over closes the menu in Radix, while bits-ui keeps it open, as reka-ui does (0.00% on that step; Enter, Escape, Tab, hover, leave and the first click matched at 100%), and bits-ui has no prop that changes this",
};

/**
 * Radix packages bits-ui has parts for whose behaviour differs where it shows, and no prop of bits-ui's makes up for:
 * not converted, each with why (said where the package is used). They have no map in BITS_PACKAGES: claimRadix refuses
 * each of their elements as an unmapped package.
 */
export const BITS_REFUSED: Readonly<Record<string, string>> = {
  select:
    "Radix's Select moves focus into the open list, onto the item the arrow keys reach, so the trigger loses its focus ring and the item's focus styles (shadcn's focus:bg-accent) show; bits-ui's Select keeps focus on the trigger and points at the item with aria-activedescendant, so in Svelte the trigger keeps its keyboard focus ring and the highlighted item shows no focus style, and bits-ui has no prop that moves focus into the list",
};

/**
 * A Radix part's name as the package exports it: `Content`, or its long alias (`DialogContent`), or the package's own
 * name for its Root (`Dialog`, `Separator`).
 */
export function bitsPartName(pkg: string, part: string): string | null {
  const entry = SVELTE_PACKAGES[pkg];
  if (!entry) return null;
  if (part in entry.parts) return part;
  if (part === entry.ns) return 'Root' in entry.parts ? 'Root' : null;
  if (part.startsWith(entry.ns)) {
    const rest = part.slice(entry.ns.length);
    if (rest in entry.parts) return rest;
  }
  return null;
}

/** bits-ui's part for a Radix part (undefined: none). */
export function bitsPartOf(pkg: string, part: string): BitsPartMap | undefined {
  const name = bitsPartName(pkg, part);
  return name ? SVELTE_PACKAGES[pkg]?.parts[name] : undefined;
}
