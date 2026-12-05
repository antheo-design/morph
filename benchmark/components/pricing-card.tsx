import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { cn, formatNumber } from '@/lib/utils';

export interface PricingCardProps {
  plan: string;
  description: string;
  price: number;
  interval?: 'month' | 'year';
  features: string[];
  highlighted?: boolean;
  ctaLabel?: string;
  onSelect?: () => void;
}

export function PricingCard({ plan, description, price, interval = 'month', features, highlighted = false, ctaLabel = 'Get started', onSelect }: PricingCardProps) {
  return (
    <motion.div
      whileHover={{ y: -4 }}
      transition={{ type: 'spring', stiffness: 300, damping: 22 }}
      className={cn(
        'relative flex w-72 flex-col rounded-2xl border bg-white p-6',
        highlighted ? 'border-zinc-900 shadow-xl shadow-zinc-900/10' : 'border-zinc-200 shadow-sm',
      )}
    >
      {highlighted && (
        <span className="absolute -top-3 left-6 rounded-full bg-zinc-900 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">
          Most popular
        </span>
      )}
      <h3 className="text-sm font-semibold text-zinc-900">{plan}</h3>
      <p className="mt-1 text-sm text-zinc-500">{description}</p>
      <p className="mt-4 flex items-baseline gap-1">
        <span className="text-4xl font-semibold tracking-tight text-zinc-900">
          {price === 0 ? 'Free' : formatNumber(price, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}
        </span>
        {price > 0 && <span className="text-sm text-zinc-500">/{interval}</span>}
      </p>
      <ul className="mt-5 space-y-2.5 text-sm text-zinc-700">
        {features.map((feature) => (
          <li key={feature} className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
            {feature}
          </li>
        ))}
      </ul>
      <motion.button
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={onSelect}
        className={cn(
          'mt-6 h-10 rounded-lg text-sm font-medium transition-colors',
          highlighted ? 'bg-zinc-900 text-white hover:bg-zinc-800' : 'bg-zinc-100 text-zinc-900 hover:bg-zinc-200',
        )}
      >
        {ctaLabel}
      </motion.button>
    </motion.div>
  );
}
