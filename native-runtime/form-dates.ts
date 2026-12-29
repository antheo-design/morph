/** The kinds of `<input>` that hold a day or a time. */
export type DateKind = 'date' | 'time' | 'datetime-local' | 'month' | 'week';

const two = (n: number): string => String(n).padStart(2, '0');
const day = (d: Date): string => `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** The Thursday of a day's week, whose year is the week's year (ISO 8601). */
function thursday(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7));
}

/** A moment as the browser writes the value of such an input: `2026-03-09`, `17:05`, `2026-W11`. */
export function writeDate(kind: DateKind, at: Date): string {
  if (kind === 'date') return day(at);
  if (kind === 'month') return day(at).slice(0, -3);
  if (kind === 'week') {
    const middle = thursday(at);
    const start = thursday(new Date(middle.getFullYear(), 0, 4));
    return `${middle.getFullYear()}-W${two(1 + Math.round((middle.getTime() - start.getTime()) / 604_800_000))}`;
  }
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  return kind === 'time' ? time : `${day(at)}T${time}`;
}

/** The moment such a value names, in the phone's own time zone; null for an empty or a broken one. */
export function readDate(kind: DateKind, value: string): Date | null {
  if (kind === 'time') {
    const time = /^(\d{2}):(\d{2})/.exec(value);
    if (!time) return null;
    const at = new Date();
    at.setHours(Number(time[1]), Number(time[2]), 0, 0);
    return at;
  }
  if (kind === 'week') {
    const week = /^(\d{4})-W(\d{2})$/.exec(value);
    if (!week) return null;
    const first = thursday(new Date(Number(week[1]), 0, 4));
    // the Monday of that week
    return new Date(first.getFullYear(), first.getMonth(), first.getDate() - 3 + (Number(week[2]) - 1) * 7);
  }
  const parts = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!parts) return null;
  const at = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3] ?? 1), Number(parts[4] ?? 0), Number(parts[5] ?? 0));
  return Number.isNaN(at.getTime()) ? null : at;
}

/** A value as people read it, in the phone's language. */
export function sayDate(kind: DateKind, value: string): string {
  const at = readDate(kind, value);
  if (!at) return '';
  if (kind === 'time') return at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (kind === 'month') return at.toLocaleDateString(undefined, { year: 'numeric', month: 'long' });
  if (kind === 'datetime-local') return at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return at.toLocaleDateString(undefined, { dateStyle: 'medium' });
}
