import { lazy, Suspense, useState } from 'react';

const Chart = lazy(() => import('./lazy-chart-part'));
const Notes = lazy(async () => {
  const m = await import('./lazy-chart-part');
  return { default: m.Notes };
});

export function LazyPage() {
  const [show, setShow] = useState(false);
  return (
    <div className="p-4">
      <button onClick={() => setShow((s) => !s)}>{show ? 'Hide' : 'Show'} chart</button>
      {show && (
        <Suspense fallback={<div className="h-40 animate-pulse rounded bg-gray-100">Loading chart</div>}>
          <Chart values={[3, 7, 5]} />
          <Notes />
        </Suspense>
      )}
    </div>
  );
}
