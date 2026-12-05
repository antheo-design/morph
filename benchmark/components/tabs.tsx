import { useId, type KeyboardEvent } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { useControllableState } from '@/hooks/use-controllable-state';

export type TabItem = { id: string; label: string; content: string; count?: number };

export interface TabsProps {
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  className?: string;
}

export function Tabs({ items, value, defaultValue, onValueChange, className }: TabsProps) {
  const baseId = useId();
  const [active, setActive] = useControllableState({ value, defaultValue: defaultValue ?? items[0]?.id ?? '', onChange: onValueChange });
  const current = items.find((item) => item.id === active) ?? items[0];

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = items.findIndex((item) => item.id === active);
    if (event.key === 'ArrowRight') setActive(items[(index + 1) % items.length]!.id);
    if (event.key === 'ArrowLeft') setActive(items[(index - 1 + items.length) % items.length]!.id);
  }

  return (
    <div className={cn('w-96', className)}>
      <div role="tablist" aria-orientation="horizontal" onKeyDown={onKeyDown} className="flex gap-1 border-b border-zinc-200">
        {items.map((item) => {
          const selected = item.id === active;
          return (
            <button
              key={item.id}
              id={`${baseId}-tab-${item.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(item.id)}
              className={cn(
                'relative flex items-center gap-2 px-3 pb-2.5 pt-2 text-sm font-medium transition-colors',
                selected ? 'text-zinc-900' : 'text-zinc-500 hover:text-zinc-800',
              )}
            >
              {item.label}
              {item.count !== undefined && (
                <span className="rounded-full bg-zinc-100 px-1.5 text-[11px] font-semibold text-zinc-600">{item.count}</span>
              )}
              {selected && (
                <motion.span
                  layoutId={`${baseId}-underline`}
                  className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-zinc-900"
                  transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                />
              )}
            </button>
          );
        })}
      </div>
      {current && (
        <div role="tabpanel" id={`${baseId}-panel-${current.id}`} aria-labelledby={`${baseId}-tab-${current.id}`} className="py-4 text-sm text-zinc-600">
          {current.content}
        </div>
      )}
    </div>
  );
}
