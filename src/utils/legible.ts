/**
 * Text for a terminal, with what would steer it made visible: escape codes, other control characters but the tab and the line
 * end, and the marks that turn the direction of writing round. Names and texts in what Morph prints may come from a stranger.
 */
export function legible(text: string): string {
  return text.replace(UNSEEN, (c) => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`);
}
const UNSEEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
