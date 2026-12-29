import type { Phone, StandIn } from '../phone.js';
import type { Exports } from '../react.js';
import { RenderError } from '../errors.js';

type Fn = (...args: unknown[]) => unknown;

/** What needs a runtime beside the two, or memory they share: named here so that code which only imports them runs. */
const OTHER_RUNTIMES = ['createWorkletRuntime', 'runOnRuntime', 'runOnRuntimeAsync', 'runOnRuntimeAsyncWithId', 'runOnRuntimeSync', 'runOnRuntimeSyncWithId', 'scheduleOnRuntime', 'scheduleOnRuntimeWithId', 'getUIRuntimeHolder', 'getUISchedulerHolder', 'getCurrentThreadId', 'createSynchronizable', 'createShareable', 'registerCustomSerializable'];
const refuse = (name: string) => (): never => {
  throw new RenderError('stand-in', `The render check does not run ${name} of react-native-worklets: it has the JavaScript and the UI thread, and no other.`);
};

/** react-native-worklets: moving work between the two threads. What is sent across runs after the code that sent it. */
export const worklets: StandIn = (phone) => threads(phone, true);

/**
 * `strict` holds what is sent across to the rules of the line between the threads. A library is given the other kind:
 * the build it ships for one thread does not mark its own worklets.
 */
export function threads(phone: Phone, strict: boolean): Exports {
  const { worklets: line } = phone;
  const demand = (name: string, worklet: unknown): Fn => {
    if (!strict) return worklet as Fn;
    if (!line.is(worklet)) throw new RenderError('thread', `${name} is given a function that is no worklet. Give it the function itself, or start the function with 'worklet'.`);
    return line.toUI(worklet) as Fn;
  };
  const scheduleOnUI = (worklet: unknown, ...args: unknown[]): void => {
    const run = demand('scheduleOnUI', worklet);
    const given = strict ? args.map((a) => line.toUI(a)) : args;
    phone.soon(() => phone.worklet(() => void run(...given)));
  };
  const runOnUISync = (worklet: unknown, ...args: unknown[]): unknown => phone.worklet(() => demand('runOnUISync', worklet)(...args.map((a) => line.toUI(a))));
  const runOnUIAsync = (worklet: unknown, ...args: unknown[]): Promise<unknown> => {
    const run = demand('runOnUIAsync', worklet);
    return new phone.realm.Promise((resolve, reject) => {
      phone.soon(() => {
        try {
          resolve(phone.worklet(() => run(...args.map((a) => line.toUI(a)))));
        } catch (error) {
          reject(error as Error);
        }
      });
    });
  };
  const back = (by: string) => (fn: unknown, ...args: unknown[]): void => {
    const original = strict ? line.toJS(fn, by) : (fn as Fn);
    phone.soon(() => phone.handle(() => original(...args)));
  };
  const scheduleOnRN = back('scheduleOnRN');
  const runOnJS = (fn: unknown) => {
    if (strict) line.toJS(fn, 'runOnJS');
    return line.shared((...args: unknown[]) => back('runOnJS')(fn, ...args));
  };
  phone.realm.global['_WORKLET'] = false;
  phone.realm.global['_getAnimationTimestamp'] = () => phone.clock.elapsed;
  const identity = <T>(value: T): T => value;
  const RuntimeKind = { ReactNative: 1, UI: 2, Worker: 3 };
  const made = {
    scheduleOnUI, scheduleOnRN, runOnUISync, runOnUIAsync, runOnJS,
    runOnUI: (worklet: unknown) => (...args: unknown[]) => scheduleOnUI(worklet, ...args),
    executeOnUIRuntimeSync: (worklet: unknown) => (...args: unknown[]) => runOnUISync(worklet, ...args),
    isWorkletFunction: (fn: unknown) => line.is(fn),
    createSerializable: identity, makeShareable: identity, makeShareableCloneRecursive: identity, makeShareableCloneOnUIRecursive: identity, isSerializableRef: () => false, isShareableRef: () => false, serializableMappingCache: new Map(), shareableMappingCache: new Map(),
    RuntimeKind, getRuntimeKind: () => (phone.thread === 'ui' ? RuntimeKind.UI : RuntimeKind.ReactNative), isRNRuntime: () => phone.thread === 'js', isUIRuntime: () => phone.thread === 'ui', isWorkletRuntime: () => phone.thread === 'ui', isWorkerRuntime: () => false,
    isBundleModeEnabled: () => false, getStaticFeatureFlag: () => false, getDynamicFeatureFlag: () => false, setDynamicFeatureFlag: () => {}, callMicrotasks: () => {}, toggleSlowAnimationsOnUIRuntime: () => {}, isShareable: () => false, isSynchronizable: () => false, UIRuntimeId: 2, WorkletsModule: {},
    ...Object.fromEntries(OTHER_RUNTIMES.map((name) => [name, refuse(name)])),
  };
  return shareAll(phone, made);
}

/** Marks every function and object a package exports as working on both threads. */
export function shareAll(phone: Phone, exports: Record<string, unknown>): Record<string, unknown> {
  for (const value of Object.values(exports)) phone.worklets.shared(value);
  return exports;
}
