import { lazy, Suspense, useState } from 'react';
const Notes = lazy(() => import('./lib/part').then((m) => ({ default: m.Notes })));
const Extra = lazy(async () => { const m = await import('./lib/part'); return { default: m.Extra }; });
const pages = { main: lazy(() => import('./lib/part')), notes: Notes };
export function Later() {
  const [at, setAt] = useState<'main' | 'notes'>('main');
  const Page = pages[at];
  return <div><button onClick={() => setAt(at === 'main' ? 'notes' : 'main')}>Turn</button><Suspense fallback={<p>Loading</p>}><Page /></Suspense>{at === 'notes' && <Extra n={3} />}</div>;
}
