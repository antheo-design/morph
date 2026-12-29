import type { Phone, StandIn } from '../phone.js';
import type { PropKind } from '../prop-kinds.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { coreTable } from './core-props.js';

/** What a native module does when it is called: by the name of the function, or a value for a constant. */
export type NativeAnswers = Record<string, unknown>;

const ANY: PropKind = { kinds: new Set(['any']), words: new Set() };

/**
 * A view of a package's native code, by its native name. What it takes beside the props of every view is its package's
 * business: those are kept as they are, and the type check holds them.
 */
export function nativeView(phone: Phone, view: string, kind: string): (props: Props) => unknown {
  const base = coreTable(phone, 'View');
  return (props) => {
    const table = new Map(base);
    for (const name of Object.keys(props)) if (!table.has(name)) table.set(name, name === 'contentContainerStyle' ? { kinds: new Set(['style']), words: new Set() } : ANY);
    return phone.view(view, { $kind: kind }, table, props, props['children']);
  };
}

/** Questions every module answers the same way: may I, and are you there. */
const GRANTED = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };

/**
 * A native module, for a package's own JavaScript to call. Each call is recorded under the package's name; the test's
 * `answers` go first, then what `answers` here says, then what a phone says to such a question when all is well: a
 * permission is granted, an async function is done with nothing to tell.
 */
export function nativeModule(phone: Phone, pack: string, base: object, answers: NativeAnswers): object {
  const { Promise } = phone.realm;
  const made = new Map<string, unknown>();
  // values stand on the module itself, for a package may list them
  for (const [name, value] of Object.entries(answers)) if (typeof value !== 'function' && value !== undefined) Object.defineProperty(base, name, { value, enumerable: true });
  const method = (name: string) => (...args: unknown[]): unknown => {
    const own = answers[name];
    const usual = (): unknown => (typeof own === 'function' ? (own as (...a: unknown[]) => unknown)(...args) : /Permissions?Async$/.test(name) ? GRANTED : /^isAvailable|^is\w*Available/.test(name) ? true : undefined);
    const answer = phone.ask(pack, name, args, usual);
    return name.endsWith('Async') ? Promise.resolve(answer) : answer;
  };
  return new Proxy(base, {
    get: (target, name, self) => {
      if (typeof name === 'symbol' || name === 'then' || name === 'toJSON' || name in target) return Reflect.get(target, name, self);
      // a class of the module (`AudioPlayer`) is made by whoever answers for it
      if (/^[A-Z]/.test(name)) return answers[name];
      // what the package asks for and native code does not have is answered with undefined
      if (name in answers && answers[name] === undefined) return undefined;
      let known = made.get(name);
      if (!known) made.set(name, (known = method(name)));
      return known;
    },
  });
}

/** The modules React Native packages reach through TurboModuleRegistry, by native name: the package, and its answers. */
const TURBO: Readonly<Record<string, { pack: string; answers: () => NativeAnswers }>> = {
  RNCAsyncStorage: { pack: '@react-native-async-storage/async-storage', answers: storage },
};

/** AsyncStorage's native half: a store in memory, new for every render, that answers through callbacks. */
function storage(): NativeAnswers {
  const kept = new Map<string, string>();
  type Done = (errors?: unknown, result?: unknown) => void;
  const set = (pairs: [string, string][], done: Done): void => {
    for (const [key, value] of pairs) {
      if (typeof value !== 'string') throw new RenderError('prop', `AsyncStorage.setItem is given ${value === null ? 'null' : typeof value} for ${key}, where it takes text.`);
      kept.set(key, value);
    }
    done(null);
  };
  return {
    multiGet: (keys: string[], done: Done) => done(null, keys.map((key) => [key, kept.get(key) ?? null])),
    multiSet: set,
    multiMerge: (pairs: [string, string][], done: Done) => set(pairs.map(([key, value]) => [key, JSON.stringify({ ...(JSON.parse(kept.get(key) ?? '{}') as object), ...(JSON.parse(value) as object) })]), done),
    multiRemove: (keys: string[], done: Done) => {
      keys.forEach((key) => kept.delete(key));
      done(null);
    },
    getAllKeys: (done: Done) => done(null, [...kept.keys()]),
    clear: (done: Done) => {
      kept.clear();
      done(null);
    },
  };
}

/** TurboModuleRegistry, and the older NativeModules. A module nobody answers for is not there, as on a phone without it. */
export function turboModules(phone: Phone): { get: (name: string) => object | null; getEnforcing: (name: string) => object } {
  const made = new Map<string, object>();
  const get = (name: string): object | null => {
    const known = TURBO[name];
    if (!known) return null;
    let module = made.get(name);
    if (!module) made.set(name, (module = nativeModule(phone, known.pack, {}, known.answers())));
    return module;
  };
  return {
    get,
    getEnforcing: (name) => {
      const module = get(name);
      if (!module) throw new RenderError('stand-in', `The render check has no native module ${name}. Give its package a stand-in with the \`modules\` option, or add the module to src/native-check/render/stand-ins/native.ts.`);
      return module;
    },
  };
}

/** `RNCSlider` → `Slider`: what a view is called in the tree. */
export const kindOf = (view: string): string => view.replace(/^(?:RNC|RCT|RN|Expo(?:nent)?)(?=[A-Z])/, '');

/** What packages take from inside React Native that its front door does not have. */
const INSIDE: Readonly<Record<string, (phone: Phone) => Exports>> = {
  resolveAssetSource: (phone) => ({ default: (phone.package('react-native')['Image'] as Exports)['resolveAssetSource'] }),
  // what an app stands in: a box over the whole screen that takes no touches itself
  AppContainer: (phone) => ({ default: ({ children }: Props) => phone.React.createElement(phone.package('react-native')['View'], { style: { flex: 1 }, pointerEvents: 'box-none' }, children) }),
  ViewConfigIgnore: () => ({ ConditionallyIgnoredEventHandlers: (events: object) => events, DynamicallyInjectedByGestureHandler: (events: object) => events }),
  'unstable-internals-do-not-use': () => ({ AssetSourceResolver: class AssetSourceResolver {} }),
};

/** A file of React Native imported past its front door (`react-native/Libraries/…/processColor`): the export of its name. */
export function insideReactNative(path: string): StandIn | undefined {
  if (!path.startsWith('react-native/') || path.endsWith('.json')) return undefined;
  const name = path.split('/').at(-1) ?? '';
  return (phone) => {
    const inside = INSIDE[name]?.(phone);
    if (inside) return inside;
    const found = phone.package('react-native')[name];
    return { ...(typeof found === 'object' ? found : {}), default: found };
  };
}

/** `codegenNativeComponent('RNCSlider')`, the way packages name their views since the New Architecture. */
export const codegenNativeComponent: StandIn = (phone) => ({ default: (view: string) => nativeView(phone, view, kindOf(view)) });
/** Commands sent to a view: recorded, for there is nothing behind them. */
export const codegenNativeCommands: StandIn = (phone) => ({ default: ({ supportedCommands }: { supportedCommands: readonly string[] }) => Object.fromEntries(supportedCommands.map((name) => [name, (_view: unknown, ...args: unknown[]) => phone.called('element', name, args)])) });
