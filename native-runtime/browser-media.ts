import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, Appearance, Dimensions, I18nManager } from 'react-native';
import { browserEvent, BrowserEvents, type BrowserEvent } from './browser-events';
import { phoneScheme } from './browser-theme';

let reduceMotion = false;
let version = 0;
const watchers = new Set<() => void>();

function changed(): void {
  version++;
  for (const told of watchers) told();
}

function heardMotion(reduce: boolean): void {
  if (reduce === reduceMotion) return;
  reduceMotion = reduce;
  changed();
}

// the phone answers this a moment later: until then motion is taken to be wanted
AccessibilityInfo.isReduceMotionEnabled().then(heardMotion, () => {});

function follow(told: () => void): () => void {
  if (!watchers.size) {
    const size = Dimensions.addEventListener('change', changed);
    const scheme = Appearance.addChangeListener(changed);
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', heardMotion);
    stop = () => {
      size.remove();
      scheme.remove();
      motion.remove();
    };
  }
  watchers.add(told);
  return () => {
    watchers.delete(told);
    if (!watchers.size) stop?.();
  };
}
let stop: (() => void) | null = null;

const pixels = (value: string): number => parseFloat(value) * (/r?em$/.test(value) ? 16 : 1);

function feature(name: string, value: string | null): boolean {
  const { width, height } = Dimensions.get('window');
  const size = name.endsWith('width') ? width : height;
  if (name === 'min-width' || name === 'min-height') return value !== null && size >= pixels(value);
  if (name === 'max-width' || name === 'max-height') return value !== null && size <= pixels(value);
  if (name === 'orientation') return value === (width > height ? 'landscape' : 'portrait');
  if (name === 'prefers-color-scheme') return value === phoneScheme();
  if (name === 'prefers-reduced-motion') return value === 'no-preference' ? !reduceMotion : reduceMotion;
  if (name === 'hover' || name === 'any-hover') return value === 'none';
  if (name === 'pointer' || name === 'any-pointer') return value === 'coarse';
  if (name === 'display-mode') return value === 'standalone';
  if (name === 'direction' || name === 'dir') return value === (I18nManager.isRTL ? 'rtl' : 'ltr');
  return false;
}

/** `(width >= 640px)` */
function range(part: string): boolean | null {
  const found = /^(width|height)\s*(<=|>=|<|>)\s*([\d.]+\w*)$/.exec(part);
  if (!found) return null;
  const size = Dimensions.get('window')[found[1] as 'width' | 'height'];
  const limit = pixels(found[3] ?? '0');
  return found[2] === '<=' ? size <= limit : found[2] === '>=' ? size >= limit : found[2] === '<' ? size < limit : size > limit;
}

function holds(query: string): boolean {
  return query.split(',').some((alternative) => {
    let text = alternative.trim().toLowerCase().replace(/^only\s+/, '');
    const not = text.startsWith('not ');
    if (not) text = text.slice(4);
    const all = text.split(/\s+and\s+/).every((term) => {
      if (term === 'screen' || term === 'all') return true;
      const inner = /^\((.*)\)$/.exec(term.trim())?.[1]?.trim();
      if (inner === undefined) return false;
      const [name = '', value] = inner.split(':').map((s) => s.trim());
      return range(inner) ?? feature(name, value ?? null);
    });
    return all !== not;
  });
}

export interface MediaQueryList {
  readonly media: string;
  readonly matches: boolean;
  onchange: ((event: MediaQueryListEvent) => void) | null;
  addEventListener(type: 'change', listener: (event: MediaQueryListEvent) => void): void;
  removeEventListener(type: 'change', listener: (event: MediaQueryListEvent) => void): void;
  addListener(listener: (event: MediaQueryListEvent) => void): void;
  removeListener(listener: (event: MediaQueryListEvent) => void): void;
}

export interface MediaQueryListEvent extends BrowserEvent {
  readonly matches: boolean;
  readonly media: string;
}

/** `window.matchMedia`, answered from the phone's window size, colour scheme and motion setting. */
export function matchMedia(media: string): MediaQueryList {
  let heard: MediaQueryList['onchange'] = null;
  const tell = (event: MediaQueryListEvent): void => heard?.(event);
  const events = new BrowserEvents<MediaQueryListEvent>((send) => {
    let was = holds(media);
    return follow(() => {
      const matches = holds(media);
      if (matches === was) return;
      was = matches;
      send(browserEvent('change', { matches, media }));
    });
  });
  return {
    media,
    get matches() {
      return holds(media);
    },
    get onchange() {
      return heard;
    },
    // the phone is only followed while something listens, and this is a listener as well
    set onchange(listener) {
      heard = listener;
      if (listener) events.addEventListener('change', tell);
      else events.removeEventListener('change', tell);
    },
    addEventListener: (type, listener) => events.addEventListener(type, listener),
    removeEventListener: (type, listener) => events.removeEventListener(type, listener),
    addListener: (listener) => events.addEventListener('change', listener),
    removeListener: (listener) => events.removeEventListener('change', listener),
  };
}

/** Renders again when anything a media query asks about changes. */
export function useMediaChanges(): number {
  return useSyncExternalStore(follow, () => version);
}
