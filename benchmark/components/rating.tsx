import { useState } from 'react';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface RatingProps {
  value?: number;
  defaultValue?: number;
  max?: number;
  readOnly?: boolean;
  size?: 'sm' | 'md' | 'lg';
  onValueChange?: (value: number) => void;
}

const starSize = { sm: 'h-4 w-4', md: 'h-6 w-6', lg: 'h-8 w-8' };

export function Rating({ value, defaultValue = 0, max = 5, readOnly = false, size = 'md', onValueChange }: RatingProps) {
  const [internal, setInternal] = useState(defaultValue);
  const [hovered, setHovered] = useState<number | null>(null);
  const current = value ?? internal;
  const shown = hovered ?? current;

  const select = (next: number) => {
    if (readOnly) return;
    const resolved = next === current ? 0 : next;
    if (value === undefined) setInternal(resolved);
    onValueChange?.(resolved);
  };

  return (
    <div className="flex items-center gap-3">
      <div role="radiogroup" aria-label="Rating" className="flex" onMouseLeave={() => setHovered(null)}>
        {Array.from({ length: max }, (_, i) => {
          const starValue = i + 1;
          const filled = starValue <= shown;
          return (
            <button
              key={starValue}
              type="button"
              role="radio"
              aria-checked={starValue === current}
              aria-label={`${starValue} star${starValue > 1 ? 's' : ''}`}
              disabled={readOnly}
              onMouseEnter={() => !readOnly && setHovered(starValue)}
              onClick={() => select(starValue)}
              className="p-0.5 transition-transform hover:scale-110 disabled:cursor-default disabled:hover:scale-100"
            >
              <Star className={cn(starSize[size], filled ? 'fill-amber-400 text-amber-400' : 'fill-transparent text-zinc-300')} />
            </button>
          );
        })}
      </div>
      <span className="text-sm tabular-nums text-zinc-600">
        {current.toFixed(1)} / {max}
      </span>
    </div>
  );
}
