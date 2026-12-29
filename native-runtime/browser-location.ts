import { addEventListener, createURL, getLinkingURL } from 'expo-linking';
import { browserEvent, BrowserEvents } from './browser-events';

const AFTER_PATH = /(\?[^#]*)?(#.*)?$/;
/** A lone `?` or `#` has nothing behind it, and a browser says so. */
const said = (part = ''): string => (part.length > 1 ? part : '');

/** What the code itself made of the address, and the link that was the last one then: a new link is the address again. */
let kept: { link: string | null; address: string; state: unknown } | null = null;
const current = (): typeof kept => (kept && kept.link === getLinkingURL() ? kept : null);
const address = (): string => current()?.address ?? getLinkingURL() ?? '';

/** The address that opens this app; a build that was given no scheme of its own has none. */
function ownAddress(): string {
  try {
    return createURL('');
  } catch {
    return 'app:///';
  }
}

/** `?tab=two`, `#end` and `/list` as a page would go to them from where it is. */
function from(base: string, to: string): string {
  if (/^[a-z][\w+.-]*:/i.test(to)) return to;
  if (to === '') return base;
  if (to.startsWith('#')) return base.replace(/#.*$/, '') + to;
  const path = base.replace(AFTER_PATH, '');
  if (to.startsWith('?')) return path + to;
  const [root = ''] = /^[a-z][\w+.-]*:\/\/[^/]*(?:\/--(?=\/|$))?/i.exec(path) ?? [];
  return to.startsWith('/') ? root + to : `${path.length > root.length ? path.replace(/[^/]*$/, '') : `${root}/`}${to}`;
}

/** What of `window.location` and `window.history` an app has: the link that opened it, or that it was last sent, with its query and its hash. */
export const opened = {
  get href(): string {
    return address() || ownAddress();
  },
  get search(): string {
    return said(AFTER_PATH.exec(address())?.[1]);
  },
  get hash(): string {
    return said(AFTER_PATH.exec(address())?.[2]);
  },
  get state(): unknown {
    return current()?.state ?? null;
  },
  /** `history.replaceState`: nobody sees the address of an app, but the code that reads it gets what was written. */
  replaceState(state: unknown, _title?: string, to?: string | URL | null): void {
    kept = { link: getLinkingURL(), address: to === undefined || to === null ? address() : from(this.href, String(to)), state };
  },
};

/** `popstate` and `hashchange`: a link that is opened while the app runs takes it to another address. */
export const addressEvents = new BrowserEvents((send) => {
  const subscription = addEventListener('url', () => {
    send(browserEvent('popstate', { state: null }));
    send(browserEvent('hashchange', {}));
  });
  return () => subscription.remove();
});
