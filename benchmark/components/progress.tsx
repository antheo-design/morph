import { motion } from 'framer-motion';
import { clamp, cn } from '@/lib/utils';

export interface ProgressProps {
  value: number;
  max?: number;
  label?: string;
  showValue?: boolean;
  tone?: 'default' | 'success' | 'warning';
  className?: string;
}

const barTone = {
  default: 'bg-zinc-900',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
};

export function Progress({ value, max = 100, label, showValue = true, tone = 'default', className }: ProgressProps) {
  const percent = Math.round((clamp(value, 0, max) / max) * 100);

  return (
    <div className={cn('w-72 space-y-1.5', className)}>
      {(label || showValue) && (
        <div className="flex items-center justify-between text-sm">
          {label && <span className="font-medium text-zinc-800">{label}</span>}
          {showValue && <span className="tabular-nums text-zinc-500">{percent}%</span>}
        </div>
      )}
      <div role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label} className="h-2 overflow-hidden rounded-full bg-zinc-100">
        <motion.div
          className={cn('h-full rounded-full', barTone[tone])}
          initial={{ width: 0 }}
          animate={{ width: `${percent}%` }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
    </div>
  );
}
