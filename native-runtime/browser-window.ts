import { Dimensions } from 'react-native';
import { browserEvent, BrowserEvents } from './browser-events';

/** `resize` and `orientationchange` of the window. */
export const windowEvents = new BrowserEvents((send) => {
  const subscription = Dimensions.addEventListener('change', () => {
    send(browserEvent('resize', {}));
    send(browserEvent('orientationchange', {}));
  });
  return () => subscription.remove();
});
