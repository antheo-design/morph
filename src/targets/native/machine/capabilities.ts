import type { NativeMachine } from '../plan.js';

/**
 * How each thing a browser does is done on a phone. The passes ask this table for the name to write and never name a
 * package or a helper themselves, so a later SDK changes rows here and leaves the passes alone.
 */
export interface Capability {
  /** a helper of the output (native-runtime/<helper>), or the package the name comes from */
  from: { helper: string } | { package: string };
  /** what is imported */
  name: string;
  /** works in Expo Go; false needs a development build */
  expoGo: boolean;
  /** what the person is asked to allow, when anything */
  permission: string | null;
  /** what differs between the two systems; null when they do it alike */
  ios: string | null;
  android: string | null;
}

const helper = (piece: string, name: string, more: Partial<Capability> = {}): Capability => ({ from: { helper: piece }, name, expoGo: true, permission: null, ios: null, android: null, ...more });
const from = (packageName: string, name: string, more: Partial<Capability> = {}): Capability => ({ from: { package: packageName }, name, expoGo: true, permission: null, ios: null, android: null, ...more });

const noBackButton = 'there is no back button, so Escape is never heard';

const SDK_58 = {
  'window.resize': helper('browser-window', 'windowEvents'),
  'window.size': from('react-native', 'useWindowDimensions'),
  'window.size.now': from('react-native', 'Dimensions'),
  'window.density': from('react-native', 'PixelRatio'),
  'key.escape.takes': helper('browser-keys', 'keyEvents', { ios: noBackButton }),
  'key.escape.open': helper('browser-keys', 'useBackTaken', { ios: noBackButton }),
  'key.escape.watched': helper('browser-keys', 'watchedKeyEvents', { ios: noBackButton }),
  'app.state': helper('browser-app', 'appEvents'),
  'app.hidden': helper('browser-app', 'pageHidden'),
  'app.visibility': helper('browser-app', 'visibilityState'),
  'press.outside': helper('browser-press', 'pressEvents'),
  'press.outside.layer': helper('browser-press', 'OutsidePress'),
  'network.events': helper('browser-network', 'networkEvents'),
  'network.online': helper('browser-network', 'isOnline'),
  'network.online.hook': helper('browser-network', 'useOnline'),
  'events.silent': helper('browser-events', 'unheardEvents'),
  'events.custom': helper('browser-events', 'customEvents'),
  'scroll.events': helper('browser-scroll', 'scrollEvents'),
  'scroll.x': helper('browser-scroll', 'scrollX'),
  'scroll.y': helper('browser-scroll', 'scrollY'),
  'scroll.page': helper('browser-scroll', 'scrollPage'),
  'gl.is-second': helper('canvas-gl-context', 'isWebGL2'),
  'computed.look': helper('browser-computed', 'computedLook'),
  'scroll.box': helper('browser-box', 'scrollBox'),
  'scroll.by': helper('browser-box', 'scrollBoxBy'),
  'scroll.to-end': helper('browser-box', 'scrollToEnd'),
  'scroll.into-view': helper('browser-box', 'scrollIntoView'),
  'media.query': helper('browser-media', 'matchMedia'),
  'media.changes': helper('browser-media', 'useMediaChanges'),
  'theme': from('react-native', 'Appearance'),
  'theme.set': helper('browser-theme', 'setScheme'),
  'storage.local': helper('browser-storage', 'localStorage'),
  'storage.session': helper('browser-storage', 'sessionStorage'),
  'storage.gate': helper('browser-storage', 'afterStorage'),
  cookies: helper('browser-cookies', 'cookies'),
  'clipboard': from('expo-clipboard', '*'),
  'blob.from': helper('browser-blob', 'blobFrom'),
  'download.link': helper('browser-download', 'DownloadLink', { ios: 'the file goes to the share sheet', android: 'the file goes to the share sheet' }),
  'download.address': helper('browser-download', 'addressOf'),
  'download.forget': helper('browser-download', 'forgetAddress'),
  'share': helper('browser-share', 'share', { android: 'the address is put into the message' }),
  'agent.userAgent': helper('browser-agent', 'userAgent'),
  'agent.platform': helper('browser-agent', 'platform'),
  'agent.vendor': helper('browser-agent', 'vendor'),
  'vibrate': helper('browser-vibrate', 'vibrate', { ios: 'a vibration has one length, whatever is asked' }),
  'audio': helper('browser-audio', 'Audio'),
  'sound': helper('browser-sound', 'AudioContext', { expoGo: false }),
  'geolocation': helper('browser-geolocation', 'geolocation', { permission: 'location while the app is in use' }),
  'speech': helper('browser-speech', 'speechSynthesis', { android: 'speech cannot be paused' }),
  'speech.utterance': helper('browser-speech', 'SpeechSynthesisUtterance'),
  'locales': from('expo-localization', 'getLocales'),
  'fonts': helper('browser-fonts', 'fonts'),
  'selector.escape': helper('browser-escape', 'escapeName'),
  'link.open': from('expo-linking', '*'),
  'link.go': helper('element-link', 'openLink'),
  'link.events': helper('browser-location', 'addressEvents'),
  'link.came': helper('browser-location', 'opened'),
  'route.path': from('expo-router', 'usePathname'),
  'route.router': from('expo-router', 'router'),
  'confirm': helper('browser-dialogs', 'confirm'),
  'random.values': from('expo-crypto', 'getRandomValues'),
  'random.subtle': helper('browser-crypto', 'subtle'),
  'random.uuid': helper('browser-random', 'randomUUID'),
  'intl.relative': helper('browser-relative', 'RelativeTimeFormat'),
  'intl.list': helper('browser-list', 'ListFormat'),
  'intl.plural': helper('browser-plural', 'PluralRules'),
  'observe.resize': helper('browser-observers', 'ResizeObserver'),
  'observe.intersection': helper('browser-observers', 'IntersectionObserver'),
  'portal': from('@rn-primitives/portal', 'Portal'),
  'focused.input': from('react-native', 'TextInput'),
  'type.key': helper('browser-events', 'BrowserKeyEvent'),
  'type.pointer': helper('browser-events', 'BrowserPointerEvent'),
  'type.drag': helper('element-drag-data', 'DragEvent'),
  'type.form-entry': helper('form-scope', 'FormEntry'),
  'type.event': helper('browser-events', 'BrowserEvent'),
  'type.media-event': helper('browser-media', 'MediaQueryListEvent'),
  'type.media-list': helper('browser-media', 'MediaQueryList'),
  'type.resize-entry': helper('browser-observers', 'ResizeEntry'),
  'type.intersection-entry': helper('browser-observers', 'IntersectionEntry'),
} satisfies Record<string, Capability>;

export type CapabilityId = keyof typeof SDK_58;

/** Rows a later SDK does differently. */
const CHANGES: Readonly<Record<NativeMachine['sdk'], Partial<Record<CapabilityId, Capability>>>> = { 58: {}, 59: {} };

export function capability(machine: NativeMachine, id: CapabilityId): Capability {
  return CHANGES[machine.sdk][id] ?? SDK_58[id];
}

export const CAPABILITY_IDS = Object.keys(SDK_58) as CapabilityId[];
