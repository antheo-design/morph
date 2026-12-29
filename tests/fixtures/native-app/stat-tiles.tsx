import { useState } from 'react';
import { cn } from '@/lib/cn';

interface Stat {
  label: string;
  value: string;
  change: number;
  points: number[];
}

const RANGES = { '7d': 'Last 7 days', '30d': 'Last 30 days' } as const;
type Range = keyof typeof RANGES;

const DATA: Record<Range, Stat[]> = {
  '7d': [
    { label: 'Revenue', value: '$12,480', change: 8.2, points: [4, 6, 5, 8, 7, 10, 12] },
    { label: 'Orders', value: '318', change: -2.4, points: [9, 8, 8, 7, 6, 7, 6] },
  ],
  '30d': [
    { label: 'Revenue', value: '$48,120', change: 14, points: [2, 5, 4, 8, 9, 11, 14] },
    { label: 'Orders', value: '1,204', change: 3.1, points: [3, 4, 6, 5, 7, 8, 8] },
  ],
};

function Sparkline({ points, className }: { points: number[]; className?: string }) {
  const top = Math.max(...points);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${(i / (points.length - 1)) * 100} ${30 - (p / top) * 28}`).join(' ');
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={cn('h-8 w-full', className)} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function StatTiles() {
  const [range, setRange] = useState<Range>('7d');
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{RANGES[range]}</h2>
        <div className="inline-flex rounded-md border border-gray-200">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button key={r} onClick={() => setRange(r)} aria-pressed={range === r} className="px-3 py-1 text-xs font-medium text-gray-500 first:rounded-l-md last:rounded-r-md aria-pressed:bg-gray-900 aria-pressed:text-white">
              {r}
            </button>
          ))}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-4">
        {DATA[range].map((stat) => {
          const up = stat.change >= 0;
          return (
            <div key={stat.label} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-950/5">
              <dt className="text-sm text-gray-500">{stat.label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{stat.value}</dd>
              <dd className={cn('text-xs font-medium', up ? 'text-green-600' : 'text-red-600')}>
                {up ? '▲' : '▼'} {Math.abs(stat.change)}%<span className="sr-only"> {up ? 'more' : 'less'} than before</span>
              </dd>
              <Sparkline points={stat.points} className={up ? 'text-green-500' : 'text-red-500'} />
            </div>
          );
        })}
      </dl>
    </div>
  );
}
