import { Platform, Share } from 'react-native';

/** `navigator.share`. Closing the sheet rejects with an AbortError, as in a browser. */
export async function share(data: { title?: string; text?: string; url?: string }): Promise<void> {
  const { title, text, url } = data;
  // Android takes a message only, so the address goes into it
  const message = Platform.OS === 'android' ? [text, url].filter(Boolean).join(' ') : (text ?? '');
  const content = Platform.OS === 'ios' && url ? { url, message, title } : { message: message || title || '', title };
  const result = await Share.share(content, { subject: title, dialogTitle: title });
  if (result.action === Share.dismissedAction) {
    const error = new Error('Share canceled');
    error.name = 'AbortError';
    throw error;
  }
}
