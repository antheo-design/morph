import type { EmittedFile } from '../../types.js';
import { NEVER_REDUCE_SOURCE, dragCoreSource, layoutCoreSource, layoutHelperFeatures, layoutMotionImports, layoutPropsTypes, type LayoutFeature } from '../shared/motion-layout.js';

/** The file the layout and drag actions are written to, at the root of the output, once per conversion that uses them. */
export const LAYOUT_HELPER_FILE = 'motion-layout.ts';

/** The actions a component imports from it. */
export const MOTION_LAYOUT = 'motionLayout';
export const MOTION_DRAG = 'motionDrag';

/** The helper file's source, with only what the conversion's elements use. */
export function layoutHelperSource(features: ReadonlySet<LayoutFeature>): string {
  const { values, types } = layoutMotionImports(features);
  const parts = [
    `/**
 * Framer Motion's ${[features.has('layout') && 'layout animations (\`layout\`, \`layoutId\`)', features.has('drag') && 'drag gesture (\`drag\`)'].filter(Boolean).join(' and ')} on Svelte, with the framework-free
 * \`motion\` package's own engines, the ones React's motion components use${features.has('layout') ? ' (animateLayout: measure before the update, animate to the new box)' : ''}${features.has('drag') ? ' (drag: React\'s drag controls)' : ''}.
 * Written once for all the components of the conversion.
 */
import { ${values.join(', ')} } from 'motion';
import type { ${types.join(', ')} } from 'motion';
${features.has('layout') ? "import { flushSync } from 'svelte';\n" : ''}
${layoutPropsTypes(features)}${NEVER_REDUCE_SOURCE}`,
  ];
  if (features.has('layout')) {
    parts.push(layoutCoreSource('flushSync();'));
    parts.push(`
/** \`use:motionLayout\`: an element with React's \`layout\` or \`layoutId\` (and the element's \`transition\`). */
export function ${MOTION_LAYOUT}(node: HTMLElement, props: LayoutProps) {
  addLayout(node, props);
  return {
    update(next: LayoutProps) {
      markLayout(node, next);
    },
    destroy() {
      removeLayout(node);
    },
  };
}
`);
  }
  if (features.has('drag')) {
    parts.push(dragCoreSource(features.has('whileDrag')));
    parts.push(`
/** \`use:motionDrag\`: an element with React's \`drag\` and its drag props. */
export function ${MOTION_DRAG}(node: HTMLElement, initialProps: DragProps) {
  let props = initialProps;
  const stop = startDrag(node, () => props);
  return {
    update(next: DragProps) {
      props = next;
    },
    destroy() {
      stop();
    },
  };
}
`);
  }
  return parts.join('');
}

/** The actions each component's script imports from the helper (keyed by the script being emitted). */
const imported = new WeakMap<object, Set<string>>();

/** The actions a component's script imports from the helper; add to it as elements use them. */
export function layoutActions(script: object): Set<string> {
  const set = imported.get(script) ?? new Set<string>();
  imported.set(script, set);
  return set;
}

/** The helper file, when a component of the conversion uses it; nothing otherwise. */
export function layoutHelperFiles(conversion: object, path: string): EmittedFile[] {
  const features = layoutHelperFeatures(conversion);
  return features ? [{ path, contents: layoutHelperSource(features), kind: 'module' }] : [];
}
