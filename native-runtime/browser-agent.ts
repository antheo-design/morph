import { Platform } from 'react-native';

const [major = '18', minor = '0'] = String(Platform.Version).split('.');
/** An iPad has asked for the pages of a Mac since iPadOS 13. */
const isPad = Platform.OS === 'ios' && Platform.isPad;
const safari = (device: string, mobile: string): string => `Mozilla/5.0 (${device}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${major}.${minor}${mobile} Safari/604.1`;

/** `navigator.userAgent` as the browser that comes with this phone says it, so that code which tells phones apart does so here too. */
export const userAgent =
  Platform.OS !== 'ios'
    ? 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
    : isPad
      ? safari('Macintosh; Intel Mac OS X 10_15_7', '')
      : safari(`iPhone; CPU iPhone OS ${major}_${minor} like Mac OS X`, ' Mobile/15E148');

/** `navigator.platform` of that browser. */
export const platform = Platform.OS !== 'ios' ? 'Linux armv81' : isPad ? 'MacIntel' : 'iPhone';

/** `navigator.vendor` of that browser. */
export const vendor = Platform.OS === 'ios' ? 'Apple Computer, Inc.' : 'Google Inc.';
