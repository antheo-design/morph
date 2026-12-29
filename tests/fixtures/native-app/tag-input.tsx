import { useRef, useState, type KeyboardEvent } from 'react';

export function TagInput({ defaultTags = ['design', 'react'], max = 5, onChange }: { defaultTags?: string[]; max?: number; onChange?: (tags: string[]) => void }) {
  const [tags, setTags] = useState(defaultTags);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const full = tags.length >= max;

  const update = (next: string[]) => {
    setTags(next);
    onChange?.(next);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const value = text.trim().toLowerCase();
    if ((e.key === 'Enter' || e.key === ',') && value) {
      e.preventDefault();
      if (!tags.includes(value)) update([...tags, value]);
      setText('');
    } else if (e.key === 'Backspace' && !text && tags.length) {
      update(tags.slice(0, -1));
    }
  };

  return (
    <div className="space-y-2">
      <span className="text-sm font-medium" id="tags-label">Tags</span>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-300 p-2 focus-within:ring-2" onClick={() => input.current?.focus()}>
        {tags.map((tag, index) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded-md bg-zinc-100 py-1 pl-2.5 pr-1 text-sm">
            {tag}
            <button type="button" aria-label={`Remove ${tag}`} onClick={() => update(tags.filter((_, i) => i !== index))} className="grid size-5 place-items-center rounded hover:bg-zinc-200">
              ×
            </button>
          </span>
        ))}
        {!full && <input ref={input} aria-labelledby="tags-label" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={handleKeyDown} placeholder="Add a tag" className="min-w-24 flex-1 bg-transparent text-sm outline-none" />}
      </div>
      <p className="text-xs text-zinc-500" aria-live="polite">
        {full ? 'You have reached the limit.' : <>You can add {max - tags.length} more.</>}
      </p>
    </div>
  );
}
