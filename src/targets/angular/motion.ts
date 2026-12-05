import * as t from '@babel/types';
import type { AttrNode, ElementNode, TNode } from '../../ir/model.js';

/**
 * Framer Motion element props on Angular. The `[motion]` directive (motion-directive.ts) takes the props it can play,
 * as written, in one object: the same set the Svelte target's motion action takes, plus `exit`, which Angular plays
 * through `animate.leave`. The rest is reported by name.
 */

/** Framer element props the directive handles. */
export const MOTION_PROPS: ReadonlySet<string> = new Set(['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'whileFocus', 'whileInView', 'viewport', 'onAnimationComplete', 'onHoverStart', 'onHoverEnd', 'onTap', 'onTapStart', 'onTapCancel']);

/** Props with no counterpart in the directive: what each one does, for the diagnostic. */
export const MOTION_UNCONVERTED: ReadonlyMap<string, string> = new Map([
  ['layout', 'layout animations (layout)'],
  ['layoutId', 'shared layout animations (layoutId)'],
  ['drag', 'drag gestures (drag)'],
  ['dragConstraints', 'drag gestures (dragConstraints)'],
  ['dragElastic', 'drag gestures (dragElastic)'],
  ['dragMomentum', 'drag gestures (dragMomentum)'],
  ['dragSnapToOrigin', 'drag gestures (dragSnapToOrigin)'],
  ['whileDrag', 'drag gestures (whileDrag)'],
  ['onDragStart', 'drag gestures (onDragStart)'],
  ['onDragEnd', 'drag gestures (onDragEnd)'],
  ['onDrag', 'drag gestures (onDrag)'],
  ['onUpdate', 'onUpdate'],
  ['onAnimationStart', 'onAnimationStart'],
  ['transformTemplate', 'transformTemplate'],
  ['custom', 'dynamic variants (custom)'],
  ['inherit', 'variant inheritance (inherit)'],
  ['onViewportEnter', 'viewport callbacks (onViewportEnter)'],
  ['onViewportLeave', 'viewport callbacks (onViewportLeave)'],
]);

/**
 * The object a motion element passes to `[motion]`: its Framer props the directive plays, as written, with the objects
 * of Framer props spread on it (`{...motionProps}`, see motionSpreads) where the source spreads them.
 */
export function motionParams(motion: Record<string, t.Expression>, styleValues: t.ObjectProperty[], spreads: t.Expression[] = []): t.ObjectExpression | null {
  const props: (t.ObjectProperty | t.SpreadElement)[] = [];
  for (const [name, value] of Object.entries(motion)) if (MOTION_PROPS.has(name)) props.push(t.objectProperty(t.identifier(name), value));
  // the spreads and the props in source order: a later one wins, as in React
  const at = (x: t.ObjectProperty | t.SpreadElement): number => (t.isSpreadElement(x) ? x.argument : x.value).start ?? 0;
  props.push(...spreads.map((s) => t.spreadElement(s)));
  if (spreads.length) props.sort((a, b) => at(a) - at(b));
  if (styleValues.length) props.push(t.objectProperty(t.identifier('values'), t.objectExpression(styleValues)));
  // only a transition or variants, with nothing to play them (`layoutId` beside a transition): no directive
  const plays = spreads.length > 0 || props.some((p) => t.isObjectProperty(p) && t.isIdentifier(p.key) && !['transition', 'variants', 'viewport'].includes(p.key.name)) || Object.keys(motion).includes('variants');
  return plays ? t.objectExpression(props) : null;
}

/**
 * The spreads on a motion element whose object is Framer's `MotionProps` by its declared type (`motionProps?:
 * MotionProps`, `const enter: MotionProps = { … }`): `[motion]` takes them, where `[spreadProps]` would write each key
 * as an attribute. `motionType(e)`: whether the expression is declared with that type. Null when one of them cannot be
 * placed in source order among the element's own Framer props.
 */
export function motionSpreads(n: ElementNode, motionType: (e: t.Expression) => boolean): Extract<AttrNode, { kind: 'spread' }>[] | null {
  const spreads = n.attrs.filter((a): a is Extract<AttrNode, { kind: 'spread' }> => a.kind === 'spread' && motionType(a.expr));
  const own = Object.entries(n.motion ?? {}).flatMap(([name, value]) => (MOTION_PROPS.has(name) ? [value] : []));
  if (spreads.length && own.length && [...spreads.map((s) => s.expr), ...own].some((e) => e.start == null)) return null;
  return spreads;
}

/** The directive's props a component takes as inputs where its props type inherits Framer's (its callbacks are not). */
const MOTION_INPUTS = ['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'whileFocus', 'whileInView', 'viewport'];

/**
 * The keys of the directive's props a props heritage type gives, when it is Framer's `MotionProps` (`names`: its local
 * names) or `Omit<MotionProps, 'children' | …>`: those it does not leave out. Null for any other type.
 */
export function motionHeritage(h: t.TSType, names: ReadonlySet<string>): string[] | null {
  if (!t.isTSTypeReference(h) || !t.isIdentifier(h.typeName)) return null;
  if (names.has(h.typeName.name) && !h.typeParameters) return [...MOTION_INPUTS];
  const [base, keys, more] = h.typeParameters?.params ?? [];
  if (h.typeName.name !== 'Omit' || !base || !keys || more || !motionHeritage(base, names)) return null;
  const left = t.isTSUnionType(keys) ? keys.types : [keys];
  const omitted = left.flatMap((k) => (t.isTSLiteralType(k) && t.isStringLiteral(k.literal) ? [k.literal.value] : []));
  return omitted.length === left.length ? MOTION_INPUTS.filter((k) => !omitted.includes(k)) : null;
}

/** Whether a component spreads its rest props once, on a motion element, and nowhere else in its markup. */
export function restOnMotion(comp: { rest: string | null; template: TNode }): boolean {
  if (!comp.rest) return false;
  let onMotion = 0;
  let elsewhere = 0;
  const visit = (n: TNode): void => {
    if (n.type === 'element') {
      for (const a of n.attrs) {
        if (a.kind === 'spread' && t.isIdentifier(a.expr, { name: comp.rest ?? '' })) {
          if (n.motion && !n.component) onMotion++;
          else elsewhere++;
        }
        if (a.kind === 'slotProp') a.children.forEach(visit);
      }
    }
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(visit);
  };
  visit(comp.template);
  return onMotion === 1 && elsewhere === 0;
}

/** `<AnimatePresence mode="wait">`: the mode, when it is written as a string. */
export function presenceMode(attrs: AttrNode[]): string | null {
  for (const a of attrs) {
    if (a.kind === 'static' && a.name === 'mode') return a.value;
    if (a.kind === 'expr' && a.name === 'mode' && t.isStringLiteral(a.expr)) return a.expr.value;
  }
  return null;
}

/** A motion element with an initial animation of its own (`initial` that is not `false`). */
function animatesIn(n: ElementNode): boolean {
  return !!n.motion?.initial && !t.isBooleanLiteral(n.motion.initial, { value: false });
}

/**
 * What the `[motionPresence]` directive cannot time for an AnimatePresence with `initial={false}` or `mode="wait"`: a
 * motion element with an initial animation inside a condition, list or key of a child (or of a component of the file a
 * child renders). React times it by the child it sits in, the directive by when the element itself is created. And with
 * `mode="wait"`, a child that is not a motion element: only a motion element can wait. Each problem, said in words.
 */
export function presenceGaps(presence: Extract<TNode, { type: 'presence' }>, componentOf: (tag: string) => { template: TNode } | null): string[] {
  const initialFalse = presence.attrs.some((a) => a.kind === 'expr' && a.name === 'initial' && t.isBooleanLiteral(a.expr, { value: false }));
  const wait = presenceMode(presence.attrs) === 'wait';
  if (!initialFalse && !wait) return [];
  const gaps = new Set<string>();
  const seen = new Set<string>();
  /** `inBlock`: a condition, list or key inside a child holds the node */
  const visit = (nodes: TNode[], top: boolean, inBlock: boolean): void => {
    for (const n of nodes) {
      switch (n.type) {
        case 'element': {
          if (top && wait && (n.component || !n.motion)) gaps.add(`<${n.tag}> is not a motion element, so with mode="wait" it enters at once instead of after the exits`);
          if (inBlock && animatesIn(n)) gaps.add(`the initial animation of <motion.${n.tag}> inside a condition, list or key of a child plays by when it appears, where React times it by its child`);
          const comp = n.component && !seen.has(n.tag) ? componentOf(n.tag) : null;
          if (comp) {
            seen.add(n.tag);
            visit([comp.template], false, inBlock);
          }
          visit(n.children, false, inBlock);
          for (const a of n.attrs) if (a.kind === 'slotProp') visit(a.children, false, inBlock);
          break;
        }
        case 'if':
          for (const b of n.branches) visit(b.children, top, !top || inBlock);
          break;
        case 'for':
        case 'keyed':
          visit(n.children, top, !top || inBlock);
          break;
        case 'fragment':
          visit(n.children, top, inBlock);
          break;
        case 'presence':
          // a nested AnimatePresence times its own children
          break;
        default:
          if (top && wait && n.type !== 'text') gaps.add('a child that is not an element enters at once instead of after the exits');
          break;
      }
    }
  };
  visit(presence.children, true, false);
  return [...gaps];
}

/** Framer Motion types with the same name and meaning in `motion` (the framework-free package). */
const MOTION_TYPES: ReadonlySet<string> = new Set(['Variants', 'Variant', 'Transition', 'TargetAndTransition', 'Target', 'MotionValue', 'Easing', 'AnimationPlaybackControls', 'SpringOptions', 'ValueAnimationTransition']);

/** Framer Motion's value hooks as the `motion` functions an Angular class calls once (the Svelte target's mapping). */
export const MOTION_VALUE_HOOKS: Readonly<Record<string, string>> = { useMotionValue: 'motionValue', useSpring: 'springValue', useTransform: 'transformValue', useMotionTemplate: 'transformValue' };

/**
 * A `framer-motion` / `motion/react` import in Angular output: types `motion` shares, and the functions it shares
 * (`animate`, `stagger`, `spring`, `motionValue`), come from `motion`; the hooks are written as their functions where they
 * are declared (see emit.ts); `motion` and `AnimatePresence` are templates' business. A type `motion` does not have is
 * returned, to be reported.
 */
export function motionImports(decl: t.ImportDeclaration, named: (source: string, imported: string, local: string) => void, type: (source: string, imported: string, local: string) => void): string[] {
  const missing: string[] = [];
  for (const s of decl.specifiers) {
    if (!t.isImportSpecifier(s)) continue;
    const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
    const isType = decl.importKind === 'type' || s.importKind === 'type';
    if (MOTION_TYPES.has(imported)) type('motion', imported, s.local.name);
    else if (isType) missing.push(imported);
    else if (imported === 'animate' || imported === 'motionValue' || imported === 'stagger' || imported === 'spring') named('motion', imported, s.local.name);
  }
  return missing;
}
