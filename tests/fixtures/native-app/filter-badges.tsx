import { useState, type ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const badge = cva('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold', {
  variants: {
    tone: {
      neutral: 'border-transparent bg-zinc-100 text-zinc-800',
      success: 'border-transparent bg-green-100 text-green-800',
      warning: 'border-amber-300 bg-amber-50 text-amber-900',
      danger: 'border-transparent bg-red-600 text-white',
    },
    interactive: { true: 'cursor-pointer' },
  },
  compoundVariants: [{ tone: 'neutral', interactive: true, className: 'hover:bg-zinc-200' }],
  defaultVariants: { tone: 'neutral' },
});

function Badge({ className, tone, interactive, ...props }: ComponentProps<'span'> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone, interactive }), className)} {...props} />;
}

type Tone = NonNullable<VariantProps<typeof badge>['tone']>;

const FILTERS: { label: string; tone: Tone }[] = [
  { label: 'Open', tone: 'success' },
  { label: 'Waiting', tone: 'warning' },
  { label: 'Overdue', tone: 'danger' },
  { label: 'Assigned to me', tone: 'neutral' },
  { label: 'Archived', tone: 'neutral' },
];

export function FilterBadges({ onChange }: { onChange?: (labels: string[]) => void }) {
  const [active, setActive] = useState(FILTERS.map((f) => f.label));
  const remove = (label: string) => {
    const next = active.filter((l) => l !== label);
    setActive(next);
    onChange?.(next);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {FILTERS.filter((f) => active.includes(f.label)).map(({ label, tone }) => (
        <Badge key={label} tone={tone} className="gap-1 pr-1">
          {label}
          <button type="button" onClick={() => remove(label)} aria-label={`Remove ${label}`} className="flex h-4 w-4 items-center justify-center rounded-full">
            &times;
          </button>
        </Badge>
      ))}
      {active.length < FILTERS.length && (
        <Badge tone="neutral" interactive onClick={() => setActive(FILTERS.map((f) => f.label))}>
          Reset
        </Badge>
      )}
    </div>
  );
}
