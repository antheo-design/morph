import { useState } from 'react';
import css from './month-calendar.module.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

export function MonthCalendar({ year: firstYear = 2026, month: firstMonth = 1, onSelect }: { year?: number; month?: number; onSelect?: (iso: string) => void }) {
  const [{ year, month }, setView] = useState({ year: firstYear, month: firstMonth });
  const [selected, setSelected] = useState<string | null>(null);

  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const iso = (day: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  function move(by: number) {
    const next = new Date(year, month + by, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
  }

  return (
    <div className={css.calendar}>
      <div className={css.head}>
        <h2>
          {MONTHS[month]} {year}
        </h2>
        <button className={css.nav} aria-label="Previous month" onClick={() => move(-1)}>‹</button>
        <button className={css.nav} aria-label="Next month" onClick={() => move(1)}>›</button>
      </div>
      <div className={css.week}>
        {WEEKDAYS.map((d) => (
          <span key={d} className={css.weekday}>{d}</span>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <span key={`gap-${i}`} />
        ))}
        {Array.from({ length: count }, (_, i) => i + 1).map((day) => {
          const id = iso(day);
          return (
            <button
              key={id}
              className={selected === id ? css.selected : css.day}
              aria-pressed={selected === id}
              disabled={(offset + day - 1) % 7 === 6}
              onClick={() => {
                setSelected(id);
                onSelect?.(id);
              }}
            >
              {day}
            </button>
          );
        })}
      </div>
      <p>{selected ? `Picked ${selected}` : 'Pick a day'}</p>
    </div>
  );
}
