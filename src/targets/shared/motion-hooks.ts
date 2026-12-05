import * as t from '@babel/types';
import type { FunctionIR } from '../../ir/model.js';

/**
 * Framer Motion's DOM hooks as the framework-free `motion` package writes them (the plan; each target emits it):
 * - `useInView(ref, { root, margin, amount, once, initial })`: a value set by `inView` as Framer sets its state: true on
 *   enter, false on leave unless `once`;
 * - `useScroll({ target, container, offset, axis })`: the scroll values it returns (`scrollYProgress`, …) are
 *   `motionValue`s set from `scroll`'s info, as Framer sets them.
 * Options with no counterpart in these functions keep the hook refused, with the option named.
 */
export type MotionHookPlan =
  | { hook: 'useInView'; name: string; ref: t.Identifier; options: Map<string, t.Expression> }
  | { hook: 'useScroll'; values: Map<string, string>; options: Map<string, t.Expression> };

export const SCROLL_VALUES: ReadonlyMap<string, { axis: 'x' | 'y'; field: 'current' | 'progress' }> = new Map([
  ['scrollX', { axis: 'x', field: 'current' }],
  ['scrollY', { axis: 'y', field: 'current' }],
  ['scrollXProgress', { axis: 'x', field: 'progress' }],
  ['scrollYProgress', { axis: 'y', field: 'progress' }],
]);

const IN_VIEW_OPTIONS = new Set(['root', 'margin', 'amount', 'once', 'initial']);
const SCROLL_OPTIONS = new Set(['target', 'container', 'offset', 'axis']);

/** The Framer hooks whose results are motion values (a motion element's style takes them as they are). */
const MOTION_VALUE_HOOKS = new Set(['useMotionValue', 'useSpring', 'useTransform', 'useMotionTemplate', 'useVelocity', 'useTime', 'useScroll']);

/** Whether a binding holds a motion value from a Framer hook. */
export function isMotionValueBinding(b: { kind: string; fromHook?: string } | undefined): boolean {
  return b?.kind === 'hook' && !!b.fromHook && MOTION_VALUE_HOOKS.has(b.fromHook);
}

/** `useMotionTemplate\`…\``: Framer's template tag, under its own name. */
export function isMotionTemplate(e: t.Node): e is t.TaggedTemplateExpression {
  return t.isTaggedTemplateExpression(e) && t.isIdentifier(e.tag, { name: 'useMotionTemplate' });
}

/** Whether `name` is a motion value the component declares: from a Framer hook, or `const bg = useMotionTemplate\`…\``. */
export function holdsMotionValue(fn: FunctionIR, name: string): boolean {
  if (isMotionValueBinding(fn.bindings.get(name))) return true;
  return fn.items.some((i) => i.kind === 'derived' && t.isIdentifier(i.id, { name }) && isMotionTemplate(i.init));
}

/** An expression without its TypeScript wrappers (`ref as RefObject<Element>`, `ref!`) and parentheses. */
export function bareExpression(e: t.Expression): t.Expression {
  return t.isTSAsExpression(e) || t.isTSSatisfiesExpression(e) || t.isTSNonNullExpression(e) || t.isParenthesizedExpression(e) ? bareExpression(e.expression) : e;
}

/** An options object written out: its members by name, or why it is not one this conversion reads. */
function optionsOf(arg: t.Node | undefined, allowed: ReadonlySet<string>, hook: string): Map<string, t.Expression> | string {
  const options = new Map<string, t.Expression>();
  if (!arg) return options;
  const obj = t.isExpression(arg) ? bareExpression(arg) : null;
  if (!obj || !t.isObjectExpression(obj)) return `${hook} is given options that are not an object written out`;
  for (const p of obj.properties) {
    const key = t.isObjectProperty(p) && !p.computed ? (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null) : null;
    if (!t.isObjectProperty(p) || key === null || !t.isExpression(p.value)) return `${hook} is given options with a spread or computed member`;
    if (!allowed.has(key)) return `${hook}'s option ${key} has no counterpart in motion's ${hook === 'useInView' ? 'inView' : 'scroll'}`;
    // `{ margin }`: the shorthand's value is the same identifier node as its key; the value is what is read
    options.set(key, p.value);
  }
  return options;
}

/** The plan for a Framer hook converted to `motion`; null for another hook; a reason when this one is not converted. */
export function motionHookPlan(hook: string, call: t.CallExpression, id: t.LVal | null): MotionHookPlan | string | null {
  if (hook === 'useInView') {
    if (!id || !t.isIdentifier(id)) return 'useInView\'s value is not kept in one name';
    const ref = call.arguments[0];
    const bare = ref && t.isExpression(ref) ? bareExpression(ref) : null;
    if (!bare || !t.isIdentifier(bare)) return 'useInView is not given a ref by name';
    const options = optionsOf(call.arguments[1], IN_VIEW_OPTIONS, hook);
    if (typeof options === 'string') return options;
    const root = options.get('root');
    if (root && !t.isIdentifier(bareExpression(root))) return 'useInView\'s root is not a ref by name';
    return { hook, name: id.name, ref: bare, options };
  }
  if (hook === 'useScroll') {
    if (!id || !t.isObjectPattern(id)) return 'useScroll\'s values are not taken out by name (`const { scrollYProgress } = useScroll()`)';
    const values = new Map<string, string>();
    for (const p of id.properties) {
      const key = t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) ? p.key.name : null;
      if (!t.isObjectProperty(p) || !key || !SCROLL_VALUES.has(key) || !t.isIdentifier(p.value)) return 'useScroll\'s values are taken out with a rest, a default or a name it does not return';
      values.set(key, p.value.name);
    }
    const options = optionsOf(call.arguments[0], SCROLL_OPTIONS, hook);
    if (typeof options === 'string') return options;
    for (const key of ['target', 'container']) {
      const ref = options.get(key);
      if (ref && !t.isIdentifier(bareExpression(ref))) return `useScroll's ${key} is not a ref by name`;
    }
    return { hook, values, options };
  }
  return null;
}
