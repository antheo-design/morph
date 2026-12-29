import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import { useSyncExternalStore } from 'react';
import { browserEvent, BrowserEvents } from './browser-events';

let online = true;
const watchers = new Set<() => void>();

function heard(connected: boolean | undefined): void {
  if (connected === undefined || connected === online) return;
  online = connected;
  for (const told of watchers) told();
  networkEvents.dispatchEvent(browserEvent(online ? 'online' : 'offline', {}));
}

function follow(): () => void {
  const subscription = addNetworkStateListener((state) => heard(state.isConnected));
  getNetworkStateAsync().then((state) => heard(state.isConnected), () => {});
  return () => subscription.remove();
}

/** `online` and `offline` of the window. */
export const networkEvents = new BrowserEvents(() => follow());

/** `navigator.onLine`. The phone is taken to be online until it has said otherwise. */
export const isOnline = (): boolean => online;

/** Renders again when the connection comes or goes. */
export function useOnline(): boolean {
  return useSyncExternalStore((told) => {
    watchers.add(told);
    const stop = follow();
    return () => {
      watchers.delete(told);
      stop();
    };
  }, isOnline);
}
