import ts from 'typescript';
import { bare, calleeName, functionOf } from './bindings.js';
import type { NativeProgram } from './program.js';
import { table } from './table.js';
import { givenIn } from './uses.js';

/**
 * Which functions the Babel plugin of react-native-worklets turns into worklets. The lists are the plugin's own
 * (react-native-worklets 0.13, plugin/index.js).
 *
 * A worklet differs from other functions in when it reads the names around it: all of them at the moment it is made,
 * because they are copied to the UI thread with it, and not when it runs.
 */

/** The arguments each call takes worklets in. */
const TAKES = table<readonly number[]>({
  useFrameCallback: [0], useAnimatedStyle: [0], useAnimatedProps: [0], createAnimatedPropAdapter: [0], useDerivedValue: [0], useAnimatedScrollHandler: [0], useAnimatedReaction: [0, 1],
  withTiming: [2, 3], withSpring: [2, 3], withDecay: [1], withRepeat: [3],
  runOnUI: [0], executeOnUIRuntimeSync: [0], scheduleOnUI: [0], runOnUISync: [0], runOnUIAsync: [0], runOnRuntime: [1], runOnRuntimeSync: [1], runOnRuntimeAsync: [1], scheduleOnRuntime: [1],
});
/** Hooks that take an object of worklets. */
const TAKES_OBJECT = /^use(?:AnimatedScrollHandler|(?:Tap|Pan|Pinch|Rotation|Fling|LongPress|Native|Manual|Hover)Gesture)$/;
const GESTURE_EVENTS = /^on(?:Begin|Start|End|Finalize|Update|Change|Touches(?:Down|Move|Up|Cancelled))$/;

/** Whether a chain of calls starts at the Gesture builder: `Gesture.Pan().minDistance(4)`. */
function fromGesture(node: ts.Expression): boolean {
  const at = bare(node);
  if (ts.isIdentifier(at)) return at.text === 'Gesture';
  if (ts.isCallExpression(at)) return fromGesture(at.expression);
  return ts.isPropertyAccessExpression(at) && fromGesture(at.expression);
}

function takesWorklet(call: ts.CallExpression, index: number): boolean {
  const name = calleeName(call) ?? '';
  const callee = bare(call.expression);
  return (TAKES[name] ?? []).includes(index) || (index === 0 && ts.isPropertyAccessExpression(callee) && (GESTURE_EVENTS.test(name) ? fromGesture(callee.expression) : name === 'withCallback'));
}

/** Whether a function is made as a worklet: by its directive, by where it is written, or by where its name is given to. */
export function isWorklet(program: NativeProgram, fn: ts.SignatureDeclaration): boolean {
  const body = 'body' in fn && fn.body && ts.isBlock(fn.body) ? fn.body.statements[0] : undefined;
  if (body && ts.isExpressionStatement(body) && ts.isStringLiteral(body.expression) && body.expression.text === 'worklet') return true;
  let at: ts.Node = fn;
  while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
  if (ts.isCallExpression(at.parent) && takesWorklet(at.parent, at.parent.arguments.indexOf(at as ts.Expression))) return true;
  const object = ts.isPropertyAssignment(at.parent) ? at.parent.parent : ts.isMethodDeclaration(at) ? at.parent : null;
  if (object && ts.isCallExpression(object.parent) && object.parent.arguments[0] === object && TAKES_OBJECT.test(calleeName(object.parent) ?? '')) return true;
  return givenIn(program, fn).some((call) => call.arguments.some((a, i) => takesWorklet(call, i) && functionOf(program, a) === fn));
}
