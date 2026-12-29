import { camelize, eventProp } from './names.js';

/**
 * motion-v gives Framer Motion's elements to Vue under the same names, but for the ones about a press, and with events in
 * place of handler props (`@animation-complete`). The form has Framer Motion's names. The lists are the props motion-v
 * declares (its MotionComponentProps); everything else on a motion element goes to the element it draws.
 */
const RENAMED: Record<string, string> = {
  whilePress: 'whileTap',
  onPress: 'onTap',
  onPressStart: 'onTapStart',
  onPressCancel: 'onTapCancel',
  inViewOptions: 'viewport',
  globalPressTarget: 'globalTapTarget',
  crossfade: 'layoutCrossfade',
};

const PROPS = new Set(
  ('initial animate exit variants transition custom inherit transformTemplate whileHover whilePress whileInView whileFocus whileDrag layout layoutId layoutDependency ' +
    'layoutScroll layoutRoot layoutAnchor crossfade drag dragConstraints dragSnapToOrigin dragElastic dragMomentum dragTransition dragPropagation dragDirectionLock dragControls ' +
    'dragListener inViewOptions globalPressTarget ignoreStrict').split(' '),
);
const EVENTS = new Set(
  ('onAnimationComplete onUpdate onHoverStart onHoverEnd onPress onPressStart onPressCancel onPan onPanStart onPanEnd onPanSessionStart onDrag onDragStart onDragEnd ' +
    'onDirectionLock onDragTransitionEnd onMeasureDragConstraints onViewportEnter onViewportLeave onLayoutAnimationStart onLayoutAnimationComplete onBeforeLayoutMeasure onLayoutMeasure').split(' '),
);

/** Animation props that are on when written bare (`layout`, `drag`); the rest get an empty text, as Vue casts them. */
export const MOTION_BOOLEANS: ReadonlySet<string> = new Set(
  'layout layoutScroll layoutRoot layoutAnchor layoutCrossfade inherit drag dragSnapToOrigin dragDirectionLock dragPropagation dragConstraints dragElastic dragMomentum dragListener globalTapTarget ignoreStrict'.split(' '),
);

/** Framer Motion's name for a prop or event of a motion element, or null when it belongs to the element itself. */
export function motionName(written: string, event = false): string | null {
  const name = event ? eventProp(written) : camelize(written);
  if (!(event ? EVENTS : PROPS).has(name)) return null;
  return RENAMED[name] ?? name;
}
