import { NEVER_REDUCE_SOURCE, dragCoreSource, layoutCoreSource, layoutPropsTypes } from '../shared/motion-layout.js';

/**
 * Framer Motion's `layout`, `layoutId` and `drag` on Angular: two directives the output brings along (see helpers.ts),
 * each in a file of its own written only when a component uses it, over the framework-free `motion` package's own
 * engines (animateLayout and drag, the ones React's motion components use). The code shared with the Svelte target
 * comes from ../shared/motion-layout.ts.
 */

/** The layout directive's class name, as a component's `imports` list it. */
export const MOTION_LAYOUT = 'MotionLayout';
/** The drag directive's class name. */
export const MOTION_DRAG = 'MotionDrag';

/** The layout directive's file. */
export const MOTION_LAYOUT_FILE = `/**
 * Framer Motion's layout animations (\`layout\`, \`layoutId\`) on Angular, with the framework-free \`motion\` package's
 * animateLayout (the projection React's motion components animate layout with): every layout element is measured before
 * an event's handlers run, the updates they make are applied, then motion animates each element from its old box.
 */
import { ApplicationRef, DestroyRef, Directive, effect, ElementRef, inject, input } from '@angular/core';
import { animateLayout, flushLayoutSnapshots, hasReducedMotionListener, visualElementStore } from 'motion';
import type { LayoutAnimationBuilder, Transition } from 'motion';

${layoutPropsTypes(new Set(['layout']))}${NEVER_REDUCE_SOURCE}
/** The application each layout element renders in: an event's updates are applied by ticking it. */
const layoutApps = new Map<HTMLElement, ApplicationRef>();
${layoutCoreSource('for (const app of new Set(layoutApps.values())) app.tick();')}
/** \`[motionLayout]\`: an element with React's \`layout\` or \`layoutId\` (and the element's \`transition\`). */
@Directive({ selector: '[motionLayout]' })
export class MotionLayout {
  readonly motionLayout = input.required<LayoutProps>();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const app = inject(ApplicationRef);
    let added = false;
    // in the change detection that creates the element: marked before the update that added it ends
    effect(() => {
      const props = this.motionLayout();
      if (added) return markLayout(element, props);
      added = true;
      layoutApps.set(element, app);
      addLayout(element, props);
    });
    inject(DestroyRef).onDestroy(() => {
      layoutApps.delete(element);
      if (added) removeLayout(element);
    });
  }
}
`;

/** The drag directive's file. */
export const MOTION_DRAG_FILE = `/**
 * Framer Motion's drag gesture (\`drag\` and its props) on Angular, with the framework-free \`motion\` package's drag
 * (React's drag controls): its options read once, its callbacks live.
 */
import { afterNextRender, DestroyRef, Directive, ElementRef, inject, input } from '@angular/core';
import { animate, drag, hasReducedMotionListener } from 'motion';
import type { AnimationPlaybackControls, DragHandler, DragOptions, TargetAndTransition } from 'motion';

${layoutPropsTypes(new Set(['drag', 'whileDrag']))}${NEVER_REDUCE_SOURCE}${dragCoreSource(true)}
/** \`[motionDrag]\`: an element with React's \`drag\`. */
@Directive({ selector: '[motionDrag]' })
export class MotionDrag {
  readonly motionDrag = input.required<DragProps>();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let stop: (() => void) | undefined;
    afterNextRender(() => {
      stop = startDrag(element, () => this.motionDrag());
    });
    inject(DestroyRef).onDestroy(() => stop?.());
  }
}
`;
