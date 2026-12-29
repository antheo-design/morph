import { useState } from 'react';

const WORDS = ['Terrible', 'Poor', 'Okay', 'Good', 'Great'];

export function StarRating({ max = 5, onRate, readOnly = false }: { max?: number; onRate?: (value: number) => void; readOnly?: boolean }) {
  const [value, setValue] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value;

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 6 }}>
      <div role="radiogroup" aria-label="Rating" style={{ display: 'flex', gap: 4 }} onMouseLeave={() => setHover(null)}>
        {Array.from({ length: max }, (_, i) => {
          const star = i + 1;
          const filled = star <= shown;
          return (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={value === star}
              aria-label={`${star} ${star === 1 ? 'star' : 'stars'}`}
              disabled={readOnly}
              onMouseEnter={() => setHover(star)}
              onClick={() => {
                setValue(star);
                onRate?.(star);
              }}
              style={{ background: 'none', border: 0, padding: 2, fontSize: 28, lineHeight: 1, color: filled ? '#f59e0b' : '#d4d4d8', transition: 'color 120ms' }}
            >
              <svg width="28" height="28" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5">
                <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" />
              </svg>
            </button>
          );
        })}
      </div>
      <small style={{ color: '#52525b', minHeight: 18 }}>{value ? `${WORDS[value - 1] ?? value} (${value}/${max})` : 'Not rated yet'}</small>
    </div>
  );
}
