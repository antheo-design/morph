import { useMemo, useState } from 'react';
import { useDebounced } from '@/lib/use-debounced';

interface Doc {
  title: string;
  section: string;
}

const DOCS: Doc[] = [
  { title: 'Getting started', section: 'Guides' },
  { title: 'Routing', section: 'Guides' },
  { title: 'Data fetching', section: 'Guides' },
  { title: 'Router API', section: 'Reference' },
];

function Highlight({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-yellow-200 text-inherit">{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

export function SearchResults({ docs = DOCS, onOpen }: { docs?: Doc[]; onOpen?: (title: string) => void }) {
  const [query, setQuery] = useState('');
  const settled = useDebounced(query.trim(), 200);
  const groups = useMemo(() => {
    const found = docs.filter((d) => d.title.toLowerCase().includes(settled.toLowerCase()));
    const by = new Map<string, Doc[]>();
    for (const doc of found) by.set(doc.section, [...(by.get(doc.section) ?? []), doc]);
    return [...by];
  }, [docs, settled]);

  return (
    <div className="mx-auto max-w-md">
      <div className="relative">
        <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <input type="search" aria-label="Search docs" placeholder="Search docs…" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-9 text-sm" />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400">✕</button>
        )}
      </div>
      <div className="mt-4 space-y-4">
        {groups.map(([section, items]) => (
          <div key={section}>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">{section}</h3>
            <ul className="mt-1">
              {items.map((doc) => (
                <li key={doc.title}>
                  <button type="button" onClick={() => onOpen?.(doc.title)} className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-100">
                    <Highlight text={doc.title} query={settled} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {groups.length === 0 && (
          <p className="py-10 text-center text-sm text-gray-500">
            No results for <q>{settled}</q>
          </p>
        )}
      </div>
    </div>
  );
}
