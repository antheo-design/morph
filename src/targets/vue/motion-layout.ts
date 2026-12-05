import type { EmittedFile } from '../../types.js';
import { NEVER_REDUCE_SOURCE, dragCoreSource, layoutCoreSource, layoutHelperFeatures, layoutMotionImports, layoutPropsTypes, useLayoutHelper, type LayoutFeature } from '../shared/motion-layout.js';

/**
 * Framer Motion's `layout` and `drag` on Vue: motion-v plays both its own way, which differs from React's while they
 * move (measured), so an element whose Framer props are only layout props, or only drag props, is a plain element with
 * a directive over the framework-free `motion` package's own engines (animateLayout, drag), the code the Svelte and
 * Angular targets use. Written once per conversion, with only the parts it uses.
 */

/** The file, at the root of the output. */
export const VUE_LAYOUT_FILE = 'motion-layout.ts';
/** The directives it exports (`v-motion-layout`, `v-motion-drag` in a template; script setup registers `v…` imports). */
export const VUE_LAYOUT = 'vMotionLayout';
export const VUE_DRAG = 'vMotionDrag';

/** The file's source, with only what the conversion's elements use. */
export function vueLayoutSource(features: ReadonlySet<LayoutFeature>): string {
  const { values, types } = layoutMotionImports(features);
  const parts = [
    `/**
 * Framer Motion's ${[features.has('layout') && 'layout animations (\`layout\`)', features.has('drag') && 'drag gesture (\`drag\`)'].filter(Boolean).join(' and ')} on Vue, with the framework-free \`motion\` package's
 * own engines, the ones React's motion components use. Written once for all the components of the conversion.
 */
import type { Directive } from 'vue';
import { ${values.join(', ')} } from 'motion';
import type { ${types.join(', ')} } from 'motion';

${layoutPropsTypes(features)}${NEVER_REDUCE_SOURCE}`,
  ];
  if (features.has('layout')) {
    // Vue applies the updates of an event's handlers in a microtask, before the event reaches the window: nothing to flush
    parts.push(layoutCoreSource('// Vue has applied them already (its scheduler runs in a microtask after each handler)'));
    parts.push(`
/** \`v-motion-layout\`: an element with React's \`layout\` (and the element's \`transition\`). */
export const ${VUE_LAYOUT}: Directive<HTMLElement, LayoutProps> = {
  mounted(element, binding) {
    addLayout(element, binding.value);
  },
  updated(element, binding) {
    markLayout(element, binding.value);
  },
  beforeUnmount(element) {
    removeLayout(element);
  },
};
`);
  }
  if (features.has('drag')) {
    parts.push(dragCoreSource(features.has('whileDrag')));
    parts.push(`
/** Each dragged element's latest props and the function that ends its drag. */
const dragged = new WeakMap<HTMLElement, { props: DragProps; stop: () => void }>();

/** \`v-motion-drag\`: an element with React's \`drag\` and its drag props. */
export const ${VUE_DRAG}: Directive<HTMLElement, DragProps> = {
  mounted(element, binding) {
    const state: { props: DragProps; stop: () => void } = { props: binding.value, stop: () => undefined };
    state.stop = startDrag(element, () => state.props);
    dragged.set(element, state);
  },
  updated(element, binding) {
    const state = dragged.get(element);
    if (state) state.props = binding.value;
  },
  beforeUnmount(element) {
    dragged.get(element)?.stop();
    dragged.delete(element);
  },
};
`);
  }
  return parts.join('');
}

/** Records that a Vue component of the conversion uses the file (keyed by the conversion's diagnostics list). */
export function useVueLayout(conversion: object, features: Iterable<LayoutFeature>): void {
  useLayoutHelper(conversion, features);
}

/** The file, when a component of the conversion uses it; nothing otherwise. */
export function vueLayoutFiles(conversion: object, path: string): EmittedFile[] {
  const features = layoutHelperFeatures(conversion);
  return features ? [{ path, contents: vueLayoutSource(features), kind: 'module' }] : [];
}
