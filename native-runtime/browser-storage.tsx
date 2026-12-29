import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore, type ComponentType } from 'react';

/** What a browser's storage can do, answering at once as it does there. */
export interface BrowserStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: unknown): void;
  removeItem(key: string): void;
  clear(): void;
}

type Memory = BrowserStorage & { restore(key: string, value: string): void };

function memory(save?: { set(key: string, value: string): void; remove(key: string): void }): Memory {
  const items = new Map<string, string>();
  // written or removed by the app since it started: what was saved before is older
  const touched = new Set<string>();
  return {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) {
      touched.add(key);
      items.set(key, String(value));
      save?.set(key, String(value));
    },
    removeItem(key) {
      touched.add(key);
      items.delete(key);
      save?.remove(key);
    },
    clear() {
      for (const key of [...items.keys()]) this.removeItem(key);
    },
    restore(key, value) {
      if (!touched.has(key)) items.set(key, value);
    },
  };
}

const stores = new Map<string, Memory>();

/** A store that is there again when the app starts, its items under a prefix of their own. Made while the files load. */
export function savedAs(prefix: string): BrowserStorage {
  const store = memory({
    set: (key, value) => void AsyncStorage.setItem(prefix + key, value).catch((error: unknown) => console.warn(`could not save ${key}`, error)),
    remove: (key) => void AsyncStorage.removeItem(prefix + key).catch((error: unknown) => console.warn(`could not remove ${key}`, error)),
  });
  stores.set(prefix, store);
  return store;
}

let loaded = false;
const watchers = new Set<() => void>();

async function load(): Promise<void> {
  const all = await AsyncStorage.getAllKeys();
  // by now every file has run, and every store is made
  const owner = (key: string): string | undefined => [...stores.keys()].find((prefix) => key.startsWith(prefix));
  for (const [key, value] of await AsyncStorage.multiGet(all.filter((key) => owner(key) !== undefined))) {
    const prefix = owner(key) ?? '';
    if (value !== null) stores.get(prefix)?.restore(key.slice(prefix.length), value);
  }
}

load()
  .catch((error: unknown) => console.warn('could not read what was saved', error))
  .finally(() => {
    loaded = true;
    for (const told of watchers) told();
  });

/** Kept from one start of the app to the next. */
export const localStorage: BrowserStorage = savedAs('web:');

/** Kept while the app runs, as a tab keeps it while it is open. */
export const sessionStorage: BrowserStorage = memory();

const watch = (told: () => void): (() => void) => {
  watchers.add(told);
  return () => void watchers.delete(told);
};

/**
 * A component that reads storage, shown once what was saved has been read, so that it never takes a saved value for one
 * that was never there. That takes a few milliseconds, once, when the app starts.
 */
export function afterStorage<Props extends object>(Component: ComponentType<Props>): ComponentType<Props> {
  function AfterStorage(props: Props) {
    const ready = useSyncExternalStore(watch, () => loaded);
    return ready ? <Component {...props} /> : null;
  }
  return Object.assign(AfterStorage, Component);
}
