import { useEffect } from 'react';
import { BackHandler, type HostInstance } from 'react-native';
import { browserEvent, BrowserEvents, type BrowserKeyEvent } from './browser-events';

// with nothing focused a browser sends a key to the body: a listener that asks what it was typed into gets that answer
const BODY = { tagName: 'BODY' } as unknown as HostInstance;

const escape = (type: string): BrowserKeyEvent => browserEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }, BODY);

/** how many things are open that a listener closes which is always there */
let open = 0;

/** While something is open that the back button closes, it does no more than that: `useBackTaken(isOpen)`. */
export function useBackTaken(isOpen: unknown): void {
  const takes = !!isOpen;
  useEffect(() => {
    if (!takes) return undefined;
    open += 1;
    return () => {
      open -= 1;
    };
  }, [takes]);
}

/**
 * A phone without a keyboard has one key that means Escape: the back button of Android. iOS has none. `takes` says
 * whether the press is used up, so that the screen does not also go back.
 */
function keys(takes: boolean): BrowserEvents<BrowserKeyEvent> {
  return new BrowserEvents<BrowserKeyEvent>((send) => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const down = escape('keydown');
      send(down);
      send(escape('keyup'));
      return takes || open > 0 || down.defaultPrevented;
    });
    return () => subscription.remove();
  });
}

/** For listeners that are only there while there is something to close: the back button closes it and does no more. */
export const keyEvents = keys(true);

/** For listeners that are always there: the back button is heard, and still goes back unless the listener prevents it. */
export const watchedKeyEvents = keys(false);
