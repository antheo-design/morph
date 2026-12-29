/** What stands in a `data:` address: its kind, and what it holds as it is written there. */
export interface Inline {
  kind: string;
  isBase64: boolean;
  data: string;
}

export function inlineAt(address: string): Inline | null {
  const [, kind = '', coded, data] = /^data:([^;,]*)[^,]*?(;base64)?,([^]*)$/i.exec(address) ?? [];
  return data === undefined ? null : { kind: kind.toLowerCase(), isBase64: coded !== undefined, data };
}

/** `%3Csvg` as `<svg`. A `%` that stands for itself, as in `width='100%'`, stays, as in a browser. */
export const plainText = (text: string): string =>
  text.replace(/(?:%[\da-f]{2})+/gi, (coded) => {
    try {
      return decodeURIComponent(coded);
    } catch {
      return coded;
    }
  });

/** Hermes has `atob`, which the types of React Native leave out. */
const decoded = (data: string): string => (globalThis as unknown as { atob: (text: string) => string }).atob(data);

/** The text in a `data:` address. */
export const textIn = ({ isBase64, data }: Inline): string => (isBase64 ? decoded(data) : plainText(data));
