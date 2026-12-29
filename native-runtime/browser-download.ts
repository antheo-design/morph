import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { Linking } from 'react-native';
import { isBytes } from './browser-blob';

/** What has an address made for it (`URL.createObjectURL`), until that is given back. */
const kept = new Map<string, Blob>();
let made = 0;

/** `URL.createObjectURL(blob)` for a file that a link saves: Android has no address of its own for one. */
export function addressOf(blob: Blob): string {
  const address = `blob:app/${++made}`;
  kept.set(address, blob);
  return address;
}

export const forgetAddress = (address: string): void => void kept.delete(address);

const base64Of = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsDataURL(blob);
  });

/** A name a file may have: no folders in it. */
const fileName = (name: string): string => name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'download';

async function stored(address: string, blob: Blob | undefined, name: string): Promise<{ file: File; type?: string }> {
  const file = new File(Paths.cache, fileName(name));
  if (blob) {
    if (isBytes(blob)) file.writeSync(await blob.bytes());
    else file.writeSync(await base64Of(blob), { encoding: 'base64' });
    return { file, type: blob.type.split(';')[0] || undefined };
  }
  const [, type, isBase64, data = ''] = /^data:([^;,]*)[^,]*?(;base64)?,(.*)$/s.exec(address) ?? [];
  if (type !== undefined) {
    file.writeSync(isBase64 ? data : decodeURIComponent(data), { encoding: isBase64 ? 'base64' : 'utf8' });
    return { file, type: type || undefined };
  }
  if (file.exists) file.delete();
  return { file: await File.downloadFileAsync(address, file) };
}

/**
 * A link that code makes and presses to save a file: `const a = document.createElement('a')`. A phone has no folder of
 * downloads that every app may write to, so the file goes to the sheet of the system, where one saves it or sends it on.
 * Without a file name it opens its address.
 */
export class DownloadLink {
  href = '';
  download = '';
  target = '';
  rel = '';
  readonly style: Record<string, string> = {};

  setAttribute(name: string, value: string): void {
    if (name === 'href' || name === 'download' || name === 'target' || name === 'rel') this[name] = value;
  }

  click(): void {
    const { href, download } = this;
    // an address is often given back right after the press
    const blob = kept.get(href);
    void this.open(href, blob, download).catch((error: unknown) => console.warn(`${download || href} could not be opened.`, error));
  }

  dispatchEvent(event: { type: string }): boolean {
    if (event.type === 'click') this.click();
    return true;
  }

  /** It is on no page, so there is nothing to take it out of. */
  remove(): void {}

  private async open(href: string, blob: Blob | undefined, name: string): Promise<void> {
    if (!name && !blob) return void (await Linking.openURL(href));
    const { file, type } = await stored(href, blob, name || href.split(/[?#]/)[0]?.split('/').pop() || '');
    if (await isAvailableAsync()) await shareAsync(file.uri, { mimeType: type, dialogTitle: name });
  }
}
