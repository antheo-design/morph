import { MorphError } from '../utils/errors.js';

/** Windows device names: refused as a path segment with or without an extension (`con`, `nul.tsx`, `COM1.json`). */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;
const MAX_PATH = 300;
const MAX_DEPTH = 12;

/**
 * A file path from registry content (untrusted), normalised to forward slashes and checked: refused when empty,
 * absolute (`/x`, `\x`), with a drive letter or a scheme (`C:`, `file:`), a `~` home path other than the documented
 * `~/` project root prefix, a `.` or `..` segment, NUL or another control character, a reserved Windows name, a
 * segment ending in a dot or a space (Windows drops those), or more than 300 characters or 12 folders. Returns the
 * relative path (`components/ui/button.tsx`).
 */
export function safeRelativePath(raw: string, what: string): string {
  if (typeof raw !== 'string' || !raw.length) throw new MorphError('registry-path', `${what}: the path is empty.`);
  if (raw.length > MAX_PATH) throw new MorphError('registry-path', `${what}: the path is over ${MAX_PATH} characters.`);
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw new MorphError('registry-path', `${what}: the path holds a control character.`);
  let p = raw.replace(/\\/g, '/');
  if (p.startsWith('~/')) p = p.slice(2);
  if (p.startsWith('/') || p.startsWith('~')) throw new MorphError('registry-path', `${what}: "${raw.slice(0, 120)}" is an absolute path.`);
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(p) || p.includes(':')) throw new MorphError('registry-path', `${what}: "${raw.slice(0, 120)}" holds a drive letter, a scheme or a colon.`);
  const segments = p.split('/').filter((s) => s.length);
  if (!segments.length) throw new MorphError('registry-path', `${what}: the path is empty.`);
  if (segments.length > MAX_DEPTH + 1) throw new MorphError('registry-path', `${what}: the path is more than ${MAX_DEPTH} folders deep.`);
  for (const s of segments) {
    if (s === '.' || s === '..') throw new MorphError('registry-path', `${what}: "${raw.slice(0, 120)}" holds a "${s}" segment.`);
    if (RESERVED.test(s)) throw new MorphError('registry-path', `${what}: "${s}" is a reserved Windows name.`);
    if (/[. ]$/.test(s)) throw new MorphError('registry-path', `${what}: the segment "${s.slice(0, 60)}" ends in a dot or a space.`);
    if (/[<>"|?*]/.test(s)) throw new MorphError('registry-path', `${what}: the segment "${s.slice(0, 60)}" holds a character Windows does not allow in a file name.`);
  }
  return segments.join('/');
}
