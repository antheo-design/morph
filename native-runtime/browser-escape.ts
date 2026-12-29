/** `CSS.escape`: a text as a name in a selector, whatever is in it: `[data-id="${escapeName(id)}"]`. */
export function escapeName(text: string): string {
  if (text === '-') return '\\-';
  return String(text).replace(/\0|[\x01-\x1f\x7f]|^\d|(?<=^-)\d|[^\w\-\x80-\uffff]/g, (c) => (c === '\0' ? '\ufffd' : /[\x01-\x1f\x7f\d]/.test(c) ? `\\${c.charCodeAt(0).toString(16)} ` : `\\${c}`));
}
