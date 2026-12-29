import { AppState } from 'react-native';
import { browserEvent, BrowserEvents } from './browser-events';

/** A page is hidden when the app is in the background, and loses focus when anything else has it. */
export const appEvents = new BrowserEvents((send) => {
  let hidden = AppState.currentState === 'background';
  let focused = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
  const subscription = AppState.addEventListener('change', (state) => {
    const nowFocused = state === 'active';
    if (nowFocused !== focused) {
      focused = nowFocused;
      send(browserEvent(focused ? 'focus' : 'blur', {}));
    }
    // inactive is the app switcher or a system sheet over the app: the page still shows
    const nowHidden = state === 'background' ? true : state === 'active' ? false : hidden;
    if (nowHidden !== hidden) {
      hidden = nowHidden;
      send(browserEvent('visibilitychange', {}));
    }
  });
  return () => subscription.remove();
});

export const pageHidden = (): boolean => AppState.currentState === 'background';
export const visibilityState = (): 'hidden' | 'visible' => (pageHidden() ? 'hidden' : 'visible');
