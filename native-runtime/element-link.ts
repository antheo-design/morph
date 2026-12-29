import { createURL } from 'expo-linking';
import { Linking, type PressableProps, type TextProps } from 'react-native';
import { press } from './element-events';
import { given, presses, viewProps } from './element-props';
import type { LinkAttributes } from './element-types';

const ADDRESS = /^[a-z][a-z\d+.-]*:/i;

/**
 * Opens what a link points at. A full address goes to the app that handles it (the browser, mail, the phone). A path of
 * the site (`/orders/12`) is a place inside this app: it is opened as the app's own deep link, which Expo Router, or
 * React Navigation with linking set up, turns into its screen. `#part` is a place on the same page, which only a scroll
 * view can go to, so nothing opens.
 */
export async function openLink(href: string | null | undefined): Promise<void> {
  if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return;
  const isPath = !ADDRESS.test(href) && !href.startsWith('//');
  try {
    // an app without a scheme has no address of its own, and createURL throws
    await Linking.openURL(isPath ? createURL(href) : href.startsWith('//') ? `https:${href}` : href);
  } catch {
    if (__DEV__) console.warn(isPath ? `${href} opens nothing: give the app a scheme in its config, and a screen for this path` : `Nothing on this phone opens ${href}`);
  }
}

/** A press that opens an address as it is now, whatever the name it is read from holds by the time of the press. */
export const opens = (href: string | null | undefined) => (): void => void openLink(href);

/** The attributes of a link: a press runs its handler, then opens the address unless the handler prevented it. */
export function linkProps(props: LinkAttributes): PressableProps & TextProps {
  const { href, onClick, children, ...rest } = props;
  const follow = href === undefined ? {} : { onPress: press(onClick, () => void openLink(href)) };
  const { style, ...shared } = viewProps(rest);
  return { role: 'link', ...shared, ...given({ style }), ...presses(onClick, rest), ...follow, ...given({ children }) };
}
