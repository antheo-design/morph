/** The days of a month and what a press on one selects. */

export interface Range {
  from?: Date;
  to?: Date;
}

export type Picked = Date | Date[] | Range | undefined;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export const monthName = (date: Date): string => `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
export const dayName = (date: Date): string => `${date.getDate()} ${monthName(date)}`;
export const weekDays = (startsOn: number): string[] => DAYS.map((_, i) => DAYS[(i + startsOn) % 7] ?? '');
export const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** The weeks that hold a month, whole: days of the months beside it fill the first and the last. */
export function monthGrid(month: Date, startsOn: number): Date[][] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() - startsOn + 7) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) }, (_, week) => Array.from({ length: 7 }, (__, day) => new Date(month.getFullYear(), month.getMonth(), 1 - lead + week * 7 + day)));
}

export interface Limits {
  /** something stays selected */
  required?: boolean;
  /** of `multiple` the fewest and the most days, of a range its shortest and longest length in nights */
  min?: number;
  max?: number;
}

/** What is selected after a press on a day, as react-day-picker works it out. */
export function picked(mode: 'single' | 'multiple' | 'range', before: Picked, day: Date, { required = false, min = 0, max = 0 }: Limits = {}): Picked {
  if (mode === 'single') return !required && before instanceof Date && sameDay(before, day) ? undefined : day;
  if (mode === 'multiple') {
    const list = Array.isArray(before) ? before : [];
    const without = list.filter((one) => !sameDay(one, day));
    // one day too many starts the choice again
    if (without.length === list.length) return max > 0 && list.length >= max ? [day] : [...list, day];
    return list.length > min && (without.length || !required) ? without : list;
  }
  const range = before && !(before instanceof Date) && !Array.isArray(before) ? before : {};
  const { from, to } = range;
  if (!from) return { from: day, to: undefined };
  const next = !to ? (day < from ? { from: day, to: from } : { from, to: day }) : day < from ? { from: day, to } : { from, to: day };
  const nights = daysBetween(next.from, next.to);
  return (max > 0 && nights > max) || (min > 1 && nights < min) ? { from: day, to: undefined } : next;
}

/** Whole days between two dates; a night in which the clock changes is one as well. */
const daysBetween = (from: Date, to: Date): number => Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86_400_000);

/** The number of a week in its year. The first week is the one with the first of January in it. */
export function weekNumber(week: readonly Date[]): number {
  const [first, last] = [week[0], week[6]];
  if (!first || !last) return 0;
  const january = new Date(last.getFullYear(), 0, 1);
  // days are counted without the hour a clock is put forward or back
  const day = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  const before = (january.getDay() - first.getDay() + 7) % 7;
  return Math.round((day(first) - (day(january) - before)) / 7) + 1;
}
