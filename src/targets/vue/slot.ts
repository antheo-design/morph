import type { EmittedFile } from '../../types.js';

/** The helper file a Vue conversion writes once when a component renders Radix's Slot (ir/as-child). */
export const VUE_SLOT_FILE = 'slot.ts';
/** The component it exports. */
export const VUE_SLOT = 'Slot';

const used = new WeakSet<object>();

/** Marks the conversion (keyed by its diagnostics list, as the Svelte motion helper is) as needing the file. */
export function useVueSlot(conversion: object): void {
  used.add(conversion);
}

/** The file, when a component of the conversion uses it. */
export function vueSlotFiles(conversion: object, path: string): EmittedFile[] {
  return used.has(conversion) ? [{ path, contents: VUE_SLOT_SOURCE, kind: 'module' }] : [];
}

/**
 * Radix's Slot for Vue. Vue's own `cloneVNode(child, extra)` merges with `mergeProps(child.props, extra)`: class names
 * joined, styles merged with `extra` winning, handlers both called (the child's first), any other key taken from
 * `extra`. Radix lets the child win: so `extra` carries the slot's class and handlers as they are, its style under the
 * child's (`[slot, child]`, the child's declarations last), and of the other attributes only those the child does not
 * set itself.
 */
const VUE_SLOT_SOURCE = `import { cloneVNode, Comment, defineComponent, Fragment, isVNode, normalizeClass, Text, type VNode } from 'vue';

/** The nodes a slot renders, through fragments (\`v-for\`, \`<template>\`), without comments or blank text. */
function rendered(nodes: unknown[]): VNode[] {
  return nodes.filter(isVNode).flatMap((node) => {
    if (node.type === Fragment) return Array.isArray(node.children) ? rendered(node.children) : [];
    if (node.type === Comment) return [];
    if (node.type === Text && typeof node.children === 'string' && !node.children.trim()) return [];
    return [node];
  });
}

/**
 * Radix's Slot (\`asChild\`): renders the one element it is given, with its own attributes merged on as Radix merges
 * them. The element's own attributes win; class names are joined; styles are merged, the element's winning; a handler
 * both set runs the element's first, then the slot's. Anything but one element renders nothing.
 */
export const Slot = defineComponent({
  name: 'Slot',
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => {
      const nodes = rendered(slots.default?.() ?? []);
      const child = nodes[0];
      if (!child || nodes.length > 1 || child.type === Text) return null;
      const own: Record<string, unknown> = child.props ?? {};
      const extra: Record<string, unknown> = {};
      const classes = normalizeClass([attrs.class, own.class]);
      for (const [key, value] of Object.entries(attrs)) {
        if (key === 'class') continue;
        if (/^on[A-Z]/.test(key)) extra[key] = value;
        else if (key === 'style') extra.style = [value, own.style];
        else if (!(key in own)) extra[key] = value;
      }
      const drawn = cloneVNode(child, extra, true);
      if (classes) drawn.props = { ...drawn.props, class: classes };
      return drawn;
    };
  },
});
`;
