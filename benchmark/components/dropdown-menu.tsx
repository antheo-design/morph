import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, CreditCard, LogOut, Settings, User, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useClickOutside } from '@/hooks/use-click-outside';

const icons: Record<string, LucideIcon> = { user: User, billing: CreditCard, settings: Settings, logout: LogOut };

export type MenuItem = { id: string; label: string; icon?: keyof typeof icons; shortcut?: string; danger?: boolean };

export interface DropdownMenuProps {
  label: string;
  items: MenuItem[];
  defaultOpen?: boolean;
  onSelect?: (id: string) => void;
}

export function DropdownMenu({ label, items, defaultOpen = false, onSelect }: DropdownMenuProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [highlighted, setHighlighted] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useClickOutside(rootRef, close, open);

  function onKeyDown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((i) => (i + 1) % items.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((i) => (i - 1 + items.length) % items.length);
    } else if (event.key === 'Enter') {
      onSelect?.(items[highlighted]!.id);
      setOpen(false);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative inline-block h-60 w-56 text-left" onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-800 shadow-sm hover:bg-zinc-50"
      >
        {label}
        <ChevronDown className={cn('h-4 w-4 text-zinc-500 transition-transform', open && 'rotate-180')} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            role="menu"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.12 }}
            className="absolute left-0 top-11 z-10 w-56 origin-top-left rounded-lg border border-zinc-200 bg-white p-1 shadow-lg"
          >
            {items.map((item, index) => {
              const Icon = item.icon ? icons[item.icon] : null;
              return (
                <li key={item.id} role="none">
                  {item.danger && <div className="my-1 h-px bg-zinc-100" />}
                  <button
                    type="button"
                    role="menuitem"
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => {
                      onSelect?.(item.id);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                      item.danger ? 'text-red-600' : 'text-zinc-700',
                      highlighted === index && (item.danger ? 'bg-red-50' : 'bg-zinc-100 text-zinc-900'),
                    )}
                  >
                    {Icon && <Icon className="h-4 w-4 opacity-70" />}
                    <span className="flex-1 text-left">{item.label}</span>
                    {item.shortcut && <kbd className="font-sans text-xs text-zinc-400">{item.shortcut}</kbd>}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
