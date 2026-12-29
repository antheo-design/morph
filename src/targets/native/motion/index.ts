import type { NativePass } from '../plan.js';
import { reportCalls } from './calls.js';
import { applyCss, takeCss } from './css.js';
import { analyseElements, applyElements } from './elements.js';
import { reportHandles } from './handles.js';
import { moveImports, reportUnknown } from './names.js';
import { readTargets, writeTargets } from './targets.js';
import { applyTypes } from './types.js';
import { markWorklets } from './worklets.js';
import { applyWrites, takeWrites } from './writes.js';

/**
 * Framer Motion on Reanimated. The author's markup and hooks stay: `<motion.div animate={…}>` is `<MotionView animate={…}>`,
 * a component that holds Motion's rules, and `useTransform(x, …)` is a hook of the same name on shared values. A motion
 * element is a component rather than a list of hooks in the author's, because what Motion does with it depends on where it
 * stands: variants come from the elements around it, and leaving is decided by the presence around it. It is also what
 * lets one in a loop or behind a condition have hooks at all.
 *
 * CSS transitions and `@keyframes`, which the look pass read, stay in the style: Reanimated plays them (css.ts). Code that
 * animates by writing to a node's style goes on doing so, to the view (writes.ts).
 */
export const motionPass: NativePass = {
  name: 'motion',
  analyse(ctx) {
    analyseElements(ctx);
    readTargets(ctx);
    reportUnknown(ctx);
    reportCalls(ctx);
    reportHandles(ctx);
    takeCss(ctx);
    takeWrites(ctx);
  },
  apply(ctx) {
    markWorklets(ctx);
    writeTargets(ctx);
    applyElements(ctx);
    applyCss(ctx);
    applyWrites(ctx);
    applyTypes(ctx);
    moveImports(ctx);
  },
};
