import type { EmittedFile } from '../../types.js';
import { DRAWN, DRAWN_FILE } from './drawn.js';
import { BIND_REF, BIND_REF_FILE } from './refs.js';
import { SLOTTED, SLOTTED_FILE } from './slotted.js';
import { SPREAD, SPREAD_FILE } from './spread.js';
import { MOTION, MOTION_FILE, MOTION_PRESENCE } from './motion-directive.js';
// M2: layout / layoutId and drag directives (motion-layout.ts)
import { MOTION_DRAG, MOTION_DRAG_FILE, MOTION_LAYOUT, MOTION_LAYOUT_FILE } from './motion-layout.js';
import { CONTROLLED, CONTROLLED_FILE, DEFAULT_VALUE, DEFAULT_VALUE_FILE } from './controlled.js';
import { MARKUP_NODE, MARKUP_NODE_FILE, MARKUP_NODE_PATH } from './bank/runtime.js';

/**
 * The directives Angular output brings along: each is a file of its own at the root of the output, written once per
 * conversion, and every component that uses it imports it (plain code the user owns, with no runtime of morph's).
 */
export interface HelperDirective {
  /** the class a component's `imports` lists */
  name: string;
  /** the file, relative to the output root */
  path: string;
  source: string;
  /** another of them that its file imports */
  needs?: string;
}

export const HELPER_DIRECTIVES: readonly HelperDirective[] = [
  { name: BIND_REF, path: 'bind-ref.directive.ts', source: BIND_REF_FILE },
  { name: SPREAD, path: 'spread-props.directive.ts', source: SPREAD_FILE },
  { name: DRAWN, path: 'drawn.directive.ts', source: DRAWN_FILE, needs: SPREAD },
  { name: SLOTTED, path: 'slotted.directive.ts', source: SLOTTED_FILE, needs: SPREAD },
  { name: MOTION, path: 'motion.directive.ts', source: MOTION_FILE },
  { name: MOTION_PRESENCE, path: 'motion.directive.ts', source: MOTION_FILE },
  // M2: each in a file of its own, written only when a component uses it
  { name: MOTION_LAYOUT, path: 'motion-layout.directive.ts', source: MOTION_LAYOUT_FILE },
  { name: MOTION_DRAG, path: 'motion-drag.directive.ts', source: MOTION_DRAG_FILE },
  { name: CONTROLLED, path: 'controlled.directive.ts', source: CONTROLLED_FILE },
  { name: DEFAULT_VALUE, path: 'default-value.directive.ts', source: DEFAULT_VALUE_FILE },
  { name: MARKUP_NODE, path: MARKUP_NODE_PATH, source: MARKUP_NODE_FILE },
];

/** The helper files already written in one conversion (keyed by the conversion's diagnostics list, one per target run). */
const written = new WeakMap<object, Set<string>>();

/** The files of the directives a module uses that this conversion has not written yet. */
export function helperFiles(conversion: object, used: readonly HelperDirective[]): EmittedFile[] {
  const done = written.get(conversion) ?? new Set<string>();
  written.set(conversion, done);
  const out: EmittedFile[] = [];
  for (const d of used.flatMap((one) => [one, ...HELPER_DIRECTIVES.filter((other) => other.name === one.needs)])) {
    if (done.has(d.path)) continue;
    done.add(d.path);
    out.push({ path: d.path, contents: d.source, kind: 'module' });
  }
  return out;
}
