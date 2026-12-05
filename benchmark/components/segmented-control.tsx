import { useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

export interface SegmentedControlProps {
  options: string[];
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  size?: 'sm' | 'md';
}

export function SegmentedControl({ options, defaultValue, onValueChange, size = 'md' }: SegmentedControlProps) {
  const [selected, setSelected] = useState(defaultValue ?? options[0]);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const index = options.indexOf(selected ?? '');
    const el = buttonRefs.current[index];
    if (el) setIndicator({ left: el.offsetLeft, width: el.offsetWidth });
  }, [selected, options]);

  return (
    <div role="radiogroup" className="relative inline-flex rounded-lg bg-zinc-100 p-1">
      <motion.span
        aria-hidden
        className="absolute bottom-1 top-1 rounded-md bg-white shadow-sm ring-1 ring-black/5"
        initial={false}
        animate={{ left: indicator.left, width: indicator.width }}
        transition={{ type: 'spring', stiffness: 500, damping: 38 }}
      />
      {options.map((option, i) => (
        <button
          key={option}
          ref={(el) => {
            buttonRefs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={selected === option}
          onClick={() => {
            setSelected(option);
            onValueChange?.(option);
          }}
          className={cn(
            'relative z-10 rounded-md font-medium transition-colors',
            size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm',
            selected === option ? 'text-zinc-900' : 'text-zinc-500 hover:text-zinc-800',
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
