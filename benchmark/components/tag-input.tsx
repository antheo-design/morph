import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface TagInputProps {
  label: string;
  defaultTags?: string[];
  placeholder?: string;
  maxTags?: number;
  onTagsChange?: (tags: string[]) => void;
}

export function TagInput({ label, defaultTags = [], placeholder = 'Add a tag…', maxTags = 8, onTagsChange }: TagInputProps) {
  const id = useId();
  const [tags, setTags] = useState<string[]>(defaultTags);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const update = (next: string[]) => {
    setTags(next);
    onTagsChange?.(next);
  };

  const addTag = (raw: string) => {
    const tag = raw.trim().toLowerCase();
    if (!tag || tags.includes(tag) || tags.length >= maxTags) return;
    update([...tags, tag]);
    setDraft('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addTag(draft);
    } else if (event.key === 'Backspace' && !draft && tags.length) {
      update(tags.slice(0, -1));
    }
  };

  return (
    <div className="w-80 space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-zinc-800">
        {label}
      </label>
      <div
        onClick={() => inputRef.current?.focus()}
        className="flex min-h-9 cursor-text flex-wrap items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2 py-1.5 shadow-sm focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-zinc-200"
      >
        {tags.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded bg-zinc-100 py-0.5 pl-2 pr-1 text-xs font-medium text-zinc-700">
            {tag}
            <button
              type="button"
              aria-label={`Remove ${tag}`}
              onClick={(e) => {
                e.stopPropagation();
                update(tags.filter((t) => t !== tag));
              }}
              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => addTag(draft)}
          placeholder={tags.length ? '' : placeholder}
          disabled={tags.length >= maxTags}
          className={cn('min-w-[6rem] flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-400', tags.length >= maxTags && 'hidden')}
        />
      </div>
      <p className="text-xs text-zinc-500">
        {tags.length}/{maxTags} tags · press Enter to add
      </p>
    </div>
  );
}
