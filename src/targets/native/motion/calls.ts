import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { bare, viewOf } from '../elements/file.js';
import type { NativeContext } from '../plan.js';
import { readCalled } from './targets.js';
import { motionName } from './values.js';

/** What an animation that `animate` started can be told here. */
const PLAYBACK: ReadonlySet<string> = new Set(['stop', 'cancel', 'finished', 'then']);

/** Whether a name is Motion's `animate`, or the one `const [scope, animate] = useAnimate()` gives. */
function isAnimate(callee: t.Node, scope: Scope): boolean {
  if (!t.isIdentifier(callee)) return false;
  if (motionName(callee.name, scope) === 'animate') return true;
  const binding = scope.getBinding(callee.name);
  const at = binding?.path.node;
  if (!binding || !t.isVariableDeclarator(at) || !t.isArrayPattern(at.id) || !t.isCallExpression(at.init) || !t.isIdentifier(at.init.callee)) return false;
  return t.isIdentifier(at.id.elements[1], { name: callee.name }) && motionName(at.init.callee.name, binding.path.scope) === 'useAnimate';
}

/** Whether a call moves elements by their controls: `controls.start({ x: 10 })` of `useAnimationControls()`. */
function isStart(callee: t.Node, scope: Scope): boolean {
  if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property) || !/^(?:start|set)$/.test(callee.property.name)) return false;
  const made = written(callee.object, scope);
  return t.isCallExpression(made) && t.isIdentifier(made.callee) && /^(?:useAnimation(?:Controls)?|animationControls)$/.test(motionName(made.callee.name, scope) ?? '');
}

/** What an expression is, or what the constant it names was made as. */
function written(node: t.Node | undefined, scope: Scope): t.Node | undefined {
  const value = t.isExpression(node) ? bare(node) : node;
  const at = t.isIdentifier(value) ? scope.getBinding(value.name)?.path.node : null;
  return t.isVariableDeclarator(at) && at.init ? bare(at.init) : value;
}

/** What the text of a value begins with, or is: `0%`, `-12px`, `#fff`, `rgb(…)`. No selector of an element does. */
const VALUE = /^\s*(?:[-+]?\.?\d|(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color|calc|var)a?\(|#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\s*$)/i;

/** How `animate` was given a selector, for a message; null when what it is given is something else. */
function selectorIn(subject: t.Node | undefined): string | null {
  if (t.isStringLiteral(subject)) return VALUE.test(subject.value) ? null : `'${subject.value}'`;
  if (!t.isTemplateLiteral(subject)) return null;
  // `${n}px` begins with what is filled in
  const begins = subject.quasis[0]?.value.cooked ?? '';
  return begins.trim() && !VALUE.test(begins) ? 'a selector' : null;
}

/** Says which calls of `animate` find nothing to move on a phone, and what cannot be asked of an animation that plays. */
export function reportCalls(ctx: NativeContext): void {
  viewOf(ctx).program.traverse({
    CallExpression({ node, scope }) {
      const [first, second] = node.arguments;
      if (first && isStart(node.callee, scope)) return readCalled(ctx, first, scope, 'controls');
      if (!isAnimate(node.callee, scope)) return;
      const [subject] = node.arguments.map((a) => written(a, scope));
      const selector = selectorIn(subject);
      if (selector) {
        ctx.report('native-motion', 'error', `animate(${selector}) moves nothing: a phone has no selectors to find elements by. Give it the element (\`ref.current\`), or give the elements variants.`, node);
      } else if (t.isArrayExpression(subject) && subject.elements.some((e) => t.isArrayExpression(e))) {
        ctx.report('native-motion', 'error', 'animate() is given a sequence, which does not play here: await one animate() after the other.', node);
      } else if (second) readCalled(ctx, second, scope, 'animate()');
    },
    MemberExpression({ node, scope }) {
      if (!t.isIdentifier(node.object) || !t.isIdentifier(node.property) || node.computed) return;
      const made = written(node.object, scope);
      if (!t.isCallExpression(made) || !isAnimate(made.callee, scope) || PLAYBACK.has(node.property.name)) return;
      ctx.report('native-motion', 'error', `${node.property.name} of an animation does not work here: one that plays can be stopped and waited for.`, node);
    },
  });
}
