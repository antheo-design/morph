import { forwardRef, useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SearchFieldProps {
  placeholder?: string;
  defaultValue?: string;
  debounceMs?: number;
  shortcut?: string;
  onSearch?: (query: string) => void;
  className?: string;
}

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
  ({ placeholder = 'Search…', defaultValue = '', debounceMs = 250, shortcut = '/', onSearch, className }, ref) => {
    const [query, setQuery] = useState(defaultValue);
    const innerRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
      const handle = setTimeout(() => onSearch?.(query.trim()), debounceMs);
      return () => clearTimeout(handle);
    }, [query, debounceMs, onSearch]);

    useEffect(() => {
      function onKeyDown(event: KeyboardEvent) {
        const target = event.target as HTMLElement;
        if (event.key === shortcut && target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA') {
          event.preventDefault();
          innerRef.current?.focus();
        }
      }
      document.addEventListener('keydown', onKeyDown);
      return () => document.removeEventListener('keydown', onKeyDown);
    }, [shortcut]);

    return (
      <div className={cn('relative w-72', className)}>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
        <input
          ref={(node) => {
            innerRef.current = node;
            if (typeof ref === 'function') ref(node);
            else if (ref) ref.current = node;
          }}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('');
          }}
          placeholder={placeholder}
          className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 pl-9 pr-16 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 hover:border-zinc-300 focus:border-zinc-400 focus:bg-white focus:ring-2 focus:ring-zinc-200 [&::-webkit-search-cancel-button]:hidden"
        />
        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
          {query ? (
            <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="rounded p-0.5 text-zinc-400 hover:text-zinc-700">
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="rounded border border-zinc-200 bg-white px-1.5 font-mono text-[11px] text-zinc-500">{shortcut}</kbd>
          )}
        </div>
      </div>
    );
  },
);
SearchField.displayName = 'SearchField';
