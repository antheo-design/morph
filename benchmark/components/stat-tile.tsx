import { useMemo } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { cn, formatNumber } from '@/lib/utils';

export interface StatTileProps {
  label: string;
  value: number;
  format?: 'number' | 'currency' | 'percent';
  change: number;
  trend: number[];
  invertColors?: boolean;
}

const WIDTH = 120;
const HEIGHT = 36;

function formatValue(value: number, format: StatTileProps['format']) {
  if (format === 'currency') return formatNumber(value, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  if (format === 'percent') return `${value.toFixed(1)}%`;
  return formatNumber(value);
}

export function StatTile({ label, value, format = 'number', change, trend, invertColors = false }: StatTileProps) {
  const isUp = change >= 0;
  const isGood = invertColors ? !isUp : isUp;

  const points = useMemo(() => {
    if (trend.length < 2) return '';
    const min = Math.min(...trend);
    const max = Math.max(...trend);
    const range = max - min || 1;
    return trend
      .map((v, i) => {
        const x = (i / (trend.length - 1)) * WIDTH;
        const y = HEIGHT - ((v - min) / range) * (HEIGHT - 4) - 2;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [trend]);

  return (
    <div className="w-72 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-zinc-500">{label}</p>
      <div className="mt-2 flex items-end justify-between gap-4">
        <div>
          <p className="text-2xl font-semibold tracking-tight text-zinc-900">{formatValue(value, format)}</p>
          <p className={cn('mt-1 inline-flex items-center gap-0.5 text-xs font-medium', isGood ? 'text-emerald-600' : 'text-red-600')}>
            {isUp ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
            {Math.abs(change).toFixed(1)}% <span className="font-normal text-zinc-400">vs last month</span>
          </p>
        </div>
        <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="overflow-visible" aria-hidden>
          <polyline points={points} fill="none" stroke={isGood ? '#10b981' : '#ef4444'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}
