import { useState, useRef } from 'react';
type Page = { size?: number; name?: string | null; tags: Set<string> };
function usePage(first: Page) {
  const [page, setPage] = useState<Page>(first);
  const box = useRef<HTMLParagraphElement>(null);
  return { ...page, set: setPage, box };
}
function useAll(n: number) {
  const [at, setAt] = useState(n);
  return { at, twice: at * 2, more: () => setAt((x) => x + 1), size: at > 2 ? undefined : at };
}
function usePair(): [string[], (x: string) => void, number] {
  const [all, setAll] = useState<string[]>([]);
  return [all, (x) => setAll((old) => [...old, x]), all.length];
}
export function Rest({ user = { nick: null } }: { user?: { nick?: string | null; age?: number } }) {
  const [page, setPage] = useState<Page>({ tags: new Set(['x', 'y']) });
  const { size = 10, name = 'Anon', tags: [one, two] } = page;
  const { nick = 'Nobody', age = 7 } = user;
  const { more, size: width = 99, ...counts } = useAll(1);
  const [list, addOne, howMany] = usePair(); const others = [addOne, howMany] as const;
  const [add, count] = others;
  return (
    <div>
      <p>{size} {name} {one} {two}</p>
      <p>{nick} {age}</p>
      <p>{width} {counts.at} {counts.twice}</p>
      <p>{list.join()} {count}</p>
      <button onClick={more}>more</button>
      <button onClick={() => add('q')}>add</button>
      <button onClick={() => setPage({ size: 3, name: null, tags: new Set(['z']) })}>page</button>
    </div>
  );
}
