import { useEffect, useRef, useState, type RefObject } from 'react';

function useOnClickOutside(ref: RefObject<HTMLElement | null>, handler: (e: MouseEvent | TouchEvent) => void) {
  useEffect(() => {
    const listener = (event: MouseEvent | TouchEvent) => {
      if (!ref.current || ref.current.contains(event.target as Node)) return;
      handler(event);
    };
    document.addEventListener('mousedown', listener);
    document.addEventListener('touchstart', listener);
    return () => {
      document.removeEventListener('mousedown', listener);
      document.removeEventListener('touchstart', listener);
    };
  }, [ref, handler]);
}

const options = [['new', 'Newest'], ['low', 'Price, low to high'], ['high', 'Price, high to low']] as const;

export function SortMenu({ onSort }: { onSort?: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string>('new');
  const box = useRef<HTMLDivElement>(null);
  useOnClickOutside(box, () => setOpen(false));
  return (
    <div className="h-80 p-4">
      <h1>Page title</h1>
      <div ref={box} className="relative inline-block">
        <button aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="rounded-md border px-3 py-2">Sort: {options.find(([id]) => id === value)?.[1]}</button>
        {open && (
          <ul className="absolute left-0 top-full z-10 mt-1 w-56 rounded-md border bg-white py-1 shadow-lg">
            {options.map(([id, label]) => (
              <li key={id}>
                <button className="w-full px-3 py-2 text-left hover:bg-gray-100" onClick={() => { setValue(id); setOpen(false); onSort?.(id); }}>{label}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
