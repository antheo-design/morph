import { createHash } from 'node:crypto';
import type { Phone, StandIn } from '../phone.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { fileSystem } from './files.js';
import { glModule, glView } from './gl.js';
import { kindOf, nativeModule, nativeView, type NativeAnswers } from './native.js';

/** The classes expo-modules-core gives native code, which it also has in JavaScript for the web. */
interface Core {
  EventEmitter: new () => Emitter;
  SharedObject: new () => Emitter;
  SharedRef: new () => Emitter;
  NativeModule: new () => Emitter;
}
interface Emitter {
  emit(event: string, ...args: unknown[]): void;
}

/** Native modules an ordinary app does not have: a package asks whether they are there. */
const ABSENT = new Set(['ExpoGo', 'ExpoUpdates', 'ExpoAppMetrics', 'ExpoObserve', 'ExpoModulesCoreJSLogger', 'ExpoTopicSubscriptionModule', 'EXDevLauncher']);
/** Modules that are not named after their package. */
const PACKAGE: Readonly<Record<string, string>> = { ExpoFontLoader: 'expo-font', ExpoFontUtils: 'expo-font', FileSystem: 'expo-file-system', ExponentFileSystem: 'expo-file-system', ExpoGL: 'expo-gl' };
const packageOf = (module: string): string => PACKAGE[module] ?? `expo-${module.replace(/^Expo(?:nent)?/, '').replace(/(?<=[a-z])(?=[A-Z])/g, '-').toLowerCase()}`;

const NOTHING_PICKED = { canceled: true, assets: null };

/** What Expo's modules say on a phone in Expo Go, set to American English, with nothing on the clipboard. */
const MODULES: Readonly<Record<string, (phone: Phone, core: Core) => NativeAnswers>> = {
  ExpoClipboard: (phone) => {
    let text = '';
    return {
      setStringAsync: (given: unknown) => {
        if (typeof given !== 'string') throw new RenderError('prop', `Clipboard.setStringAsync is given ${typeof given}, where it takes text.`);
        text = given;
        phone.emit('clipboard', { contentTypes: ['plain-text'] });
        return true;
      },
      getStringAsync: () => text,
      hasStringAsync: () => text !== '',
      hasUrlAsync: () => false,
      hasImageAsync: () => false,
      getUrlAsync: () => null,
      getImageAsync: () => null,
      addListener: (_: string, listener: (event: never) => void) => phone.listen('clipboard', listener),
    };
  },
  ExpoCrypto: (phone) => {
    const byte = (): number => Math.floor(phone.realm.random() * 256);
    const digested = (algorithm: string, data: string | Uint8Array) => createHash(algorithm.replace('-', '').toLowerCase()).update(data);
    return {
      getRandomValues: (into: ArrayBufferView) => void new Uint8Array(into.buffer, into.byteOffset, into.byteLength).forEach((_, i, bytes) => (bytes[i] = byte())),
      randomUUID: () => (phone.realm.global['expo'] as { uuidv4(): string }).uuidv4(),
      digestStringAsync: (algorithm: string, data: string, { encoding }: { encoding: 'hex' | 'base64' }) => digested(algorithm, data).digest(encoding),
      // the package has another way to it on the web
      digestAsync: undefined,
      digest: (algorithm: string, into: Uint8Array, data: ArrayBufferView) => into.set(digested(algorithm, new Uint8Array(data.buffer, data.byteOffset, data.byteLength)).digest()),
    };
  },
  ExpoCryptoAES: (_, core) => ({ EncryptionKey: core.SharedObject, SealedData: core.SharedObject }),
  FileSystem: (_, { SharedObject }) => ({ FileSystemUploadTask: SharedObject, FileSystemDownloadTask: SharedObject, FileSystemWatcher: SharedObject, ...fileSystem() }),
  ExpoDocumentPicker: () => ({ getDocumentAsync: () => NOTHING_PICKED }),
  ExponentImagePicker: () => ({ launchImageLibraryAsync: () => NOTHING_PICKED, launchCameraAsync: () => NOTHING_PICKED, getPendingResultAsync: () => null }),
  ExpoWebBrowser: () => ({ openBrowserAsync: () => ({ type: 'cancel' }), openAuthSessionAsync: () => ({ type: 'cancel' }), dismissBrowser: () => ({ type: 'dismiss' }) }),
  ExpoLinking: () => ({ getLinkingURL: () => null }),
  ExpoLocalization: () => ({
    getLocales: () => [{ languageTag: 'en-US', languageCode: 'en', languageScriptCode: null, regionCode: 'US', languageRegionCode: 'US', currencyCode: 'USD', currencySymbol: '$', languageCurrencyCode: 'USD', languageCurrencySymbol: '$', decimalSeparator: '.', digitGroupingSeparator: ',', textDirection: 'ltr', measurementSystem: 'us', temperatureUnit: 'fahrenheit' }],
    getCalendars: () => [{ calendar: 'gregory', timeZone: 'UTC', uses24hourClock: false, firstWeekday: 1 }],
  }),
  ExponentConstants: (phone) => ({ manifest: '{"name":"App","slug":"app"}', name: 'ExponentConstants', appOwnership: 'expo', executionEnvironment: 'storeClient', sessionId: 'session', statusBarHeight: 47, deviceName: 'Phone', platform: { [phone.settings.platform]: {} }, systemFonts: [] }),
  ExpoGlassEffect: () => ({ isLiquidGlassAvailable: true, isGlassEffectAPIAvailable: true }),
  ExpoNetwork: () => ({ getNetworkStateAsync: () => ({ type: 'WIFI', isConnected: true, isInternetReachable: true }) }),
  ExpoLocation: () => {
    const position = { coords: { latitude: 0, longitude: 0, altitude: 0, accuracy: 5, altitudeAccuracy: 5, heading: 0, speed: 0 }, timestamp: 0 };
    return { getCurrentPositionAsync: () => position, getLastKnownPositionAsync: () => position, hasServicesEnabledAsync: () => true };
  },
  ExpoFontLoader: () => ({ getLoadedFonts: () => [] }),
  ExpoGL: glModule,
  ExpoAsset: () => ({ downloadAsync: (url: string) => url }),
  ExpoSpeech: () => ({ isSpeaking: () => false, getVoices: () => [], maxSpeechInputLength: 4000 }),
  ExpoAudio: (phone, core) => ({ AudioPlayer: player(phone, 'expo-audio', core, 'playbackStatusUpdate'), AudioRecorder: player(phone, 'expo-audio', core, 'recordingStatusUpdate'), AudioPlaylist: player(phone, 'expo-audio', core, 'playlistStatusUpdate') }),
  ExpoVideo: (phone, core) => ({ VideoPlayer: player(phone, 'expo-video', core, 'playingChange'), VideoThumbnail: core.SharedRef, isPictureInPictureSupported: () => false }),
};

/**
 * A player of sound or film. It has nothing to play, so it knows only what it was told: it is loaded, it plays from
 * `play()` to `pause()`, and it stands where `seekTo` put it.
 */
function player(phone: Phone, pack: string, { SharedObject }: Core, event: string): unknown {
  let last = 0;
  class Player extends SharedObject {
    readonly __expo_shared_object_id__ = ++last;
    playing = false;
    isLoaded = true;
    status = 'readyToPlay';
    currentTime = 0;
    duration = 60;
    volume = 1;
    muted = false;
    loop = false;
    playbackRate = 1;
    source: unknown;
    constructor(source?: unknown) {
      super();
      this.source = source;
    }
    get paused(): boolean { return !this.playing; }
    get currentStatus(): object {
      const { playing, isLoaded, currentTime, duration, loop, playbackRate, muted: mute } = this;
      return { id: String(this.__expo_shared_object_id__), playing, paused: !playing, isLoaded, isBuffering: false, didJustFinish: false, currentTime, duration, loop, playbackRate, mute, timeControlStatus: playing ? 'playing' : 'paused' };
    }
    private did(name: string, args: unknown[], change: () => void): void {
      phone.called(pack, name, args);
      change();
      phone.soon(() => this.emit(event, event === 'playingChange' ? { isPlaying: this.playing, oldIsPlaying: !this.playing } : this.currentStatus));
    }
    play(): void { this.did('play', [], () => (this.playing = true)); }
    pause(): void { this.did('pause', [], () => (this.playing = false)); }
    replay(): void { this.did('replay', [], () => Object.assign(this, { playing: true, currentTime: 0 })); }
    seekTo(seconds: number): Promise<void> {
      this.did('seekTo', [seconds], () => (this.currentTime = seconds));
      return phone.realm.Promise.resolve();
    }
    seekBy(seconds: number): void { this.did('seekBy', [seconds], () => (this.currentTime += seconds)); }
    replace(source: unknown): void { this.did('replace', [source], () => Object.assign(this, { source, currentTime: 0 })); }
    // expo-video puts a warning in the place of `replace`, which this one is not to give
    replaceAsync(source: unknown): Promise<void> {
      this.did('replaceAsync', [source], () => Object.assign(this, { source, currentTime: 0 }));
      return phone.realm.Promise.resolve();
    }
    setPlaybackRate(rate: number): void { this.did('setPlaybackRate', [rate], () => (this.playbackRate = rate)); }
    prepareToRecordAsync(): Promise<void> { return phone.realm.Promise.resolve(); }
    record(): void { this.did('record', [], () => (this.playing = true)); }
    stop(): Promise<void> {
      this.did('stop', [], () => (this.playing = false));
      return phone.realm.Promise.resolve();
    }
    getStatus(): object { return { ...this.currentStatus, isRecording: this.playing, canRecord: true, durationMillis: 0, mediaServicesDidReset: false, url: null }; }
    release(): void { this.playing = false; }
  }
  return Player;
}

/**
 * expo-modules-core, under every Expo package. The packages run as installed; what they ask of native code comes here:
 * modules answer as MODULES says or in the usual way (native.ts), and views stand in the tree.
 */
export const expoModulesCore: StandIn = (phone) => {
  const { realm } = phone;
  const FROM = 'build/';
  const library = {
    name: 'expo-modules-core',
    entry: `${FROM}index.js`,
    files: {
      [`${FROM}NativeViewManagerAdapter.js`]: () => ({
        requireNativeViewManager: (module: string, view?: string) => {
          const name = view ?? module;
          const plain = nativeView(phone, `ViewManagerAdapter_${module}_${name}`, kindOf(name));
          const View = module === 'ExpoGL' ? glView(phone, plain) : plain;
          return class extends phone.React.Component {
            static displayName = kindOf(name);
            render(): unknown {
              return phone.React.createElement(View, this.props);
            }
          };
        },
      }),
    },
  };
  const made = new Map<string, object>();
  const modules = (core: Core): object =>
    new Proxy({}, {
      get: (_, name) => {
        if (typeof name === 'symbol' || ABSENT.has(name)) return undefined;
        let module = made.get(name);
        if (!module) made.set(name, (module = nativeModule(phone, packageOf(name), new core.NativeModule(), MODULES[name]?.(phone, core) ?? {})));
        return module;
      },
    });
  // the classes come from a file that asks for nothing, so they are there before the package itself starts
  let core: Core | null = null;
  const uuidv4 = (): string => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(realm.random() * 16).toString(16));
  realm.global['expo'] = {
    get EventEmitter() { return (core as Core).EventEmitter; },
    get SharedObject() { return (core as Core).SharedObject; },
    get SharedRef() { return (core as Core).SharedRef; },
    get NativeModule() { return (core as Core).NativeModule; },
    get modules() { return modules(core as Core); },
    uuidv4,
  };
  core = realm.library({ ...library, entry: `${FROM}polyfill/CoreModule.js` }) as unknown as Core;
  const real = realm.library(library);
  return Object.fromEntries(Object.keys(real).map((name) => [name, real[name]]));
};

/** `expo` passes most of expo-modules-core on. Its start, which readies an app for its bundler, has no work here. */
export const expo: StandIn = (phone) => {
  const real = phone.realm.library({ name: 'expo', entry: 'build/Expo.js', files: { 'build/Expo.fx.js': () => ({}), 'build/launch/registerRootComponent.js': () => ({ default: () => {} }) } });
  return Object.fromEntries(Object.keys(real).map((name) => [name, real[name]]));
};

/** What a link leads to, as text: `/user/[id]` with its params filled in. */
function addressOf(href: unknown): string {
  if (typeof href === 'string') return href;
  if (typeof href !== 'object' || href === null || !('pathname' in href)) throw new RenderError('prop', `href of <Link> is ${typeof href}, where it takes text or { pathname, params }.`);
  const { pathname, params = {} } = href as { pathname: string; params?: Record<string, unknown> };
  const rest = new Map(Object.entries(params));
  const path = pathname.replace(/\[(?:\.\.\.)?([^\]]+)\]/g, (_, name: string) => {
    const value = rest.get(name);
    rest.delete(name);
    return encodeURIComponent(String(value));
  });
  const query = new URLSearchParams([...rest].map(([name, value]) => [name, String(value)])).toString();
  return query ? `${path}?${query}` : path;
}

/** expo-router, seen from one component: it stands on the first screen of an app, and where it goes is recorded. */
export const expoRouter: StandIn = (phone) => {
  const { React } = phone;
  const native = phone.package('react-native');
  const go = (name: string) => (href?: unknown): void => phone.called('expo-router', name, href === undefined ? [] : [typeof href === 'number' ? href : addressOf(href)]);
  const router = { push: go('push'), navigate: go('navigate'), replace: go('replace'), dismissTo: go('dismissTo'), prefetch: go('prefetch'), back: go('back'), dismiss: go('dismiss'), dismissAll: go('dismissAll'), canGoBack: () => false, canDismiss: () => false, reload: go('reload'), setParams: (params: unknown) => phone.called('expo-router', 'setParams', [params]) };
  const Link = (props: Props): unknown => {
    const { href, asChild, replace, push, dismissTo, target, rel, download, prefetch, withAnchor, relativeToDirectory, children, onPress, ...rest } = props;
    const to = addressOf(href);
    void [target, rel, download, prefetch, withAnchor, relativeToDirectory];
    const press = (event: { defaultPrevented?: boolean }): void => {
      (onPress as ((e: object) => void) | undefined)?.(event);
      if (event.defaultPrevented !== true) router[replace === true ? 'replace' : push === true ? 'push' : dismissTo === true ? 'dismissTo' : 'navigate'](to);
    };
    const own = { role: 'link', ...rest, onPress: press };
    return asChild === true ? React.cloneElement(React.Children.only(children), own) : React.createElement(native['Text'], own, children);
  };
  return { router, useRouter: () => router, Link, Slot: () => null, Redirect: ({ href }: Props) => (React.useEffect(() => router.replace(href), []), null), Unmatched: () => React.createElement(native['Text'], null, 'Unmatched Route'), usePathname: () => '/', useSegments: () => [], useLocalSearchParams: () => ({}), useGlobalSearchParams: () => ({}), useNavigation: () => router, useIsFocused: () => true, useFocusEffect: (effect: () => void | (() => void)) => React.useEffect(effect, [effect]) } satisfies Exports;
};
