/** The props Framer Motion takes from an element it animates, by its own rule (isValidMotionProp); the rest go to the element. */
const FAMILIES = /^(while|drag(?!gable$)|layout|onTap|onPan|onLayout)/;
const NAMES = new Set([
  'animate', 'exit', 'variants', 'initial', 'values', 'transition', 'transformTemplate', 'custom', 'inherit', 'onBeforeLayoutMeasure',
  'onAnimationStart', 'onAnimationComplete', 'onUpdate', 'onDragStart', 'onDrag', 'onDragEnd', 'onMeasureDragConstraints', 'onDirectionLock',
  'onDragTransitionEnd', '_dragX', '_dragY', 'onHoverStart', 'onHoverEnd', 'onViewportEnter', 'onViewportLeave', 'globalTapTarget', 'tap',
  'propagate', 'ignoreStrict', 'viewport', 'pinch',
]);

/** `style` is Framer Motion's too, but it is still the element's style: it stays an attribute. */
export function isMotionProp(name: string): boolean {
  return NAMES.has(name) || FAMILIES.test(name);
}
