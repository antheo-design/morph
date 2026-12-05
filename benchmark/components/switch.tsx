import { useId } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { useControllableState } from '@/hooks/use-controllable-state';

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  className?: string;
}

export function Switch({ checked, defaultChecked = false, onCheckedChange, label, description, disabled, className }: SwitchProps) {
  const id = useId();
  const [on, setOn] = useControllableState({ value: checked, defaultValue: defaultChecked, onChange: onCheckedChange });

  return (
    <div className={cn('flex w-80 items-start justify-between gap-4', className)}>
      {label && (
        <div className="space-y-0.5">
          <label htmlFor={id} className="text-sm font-medium text-zinc-900">
            {label}
          </label>
          {description && <p className="text-xs text-zinc-500">{description}</p>}
        </div>
      )}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        onClick={() => setOn(!on)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 disabled:opacity-50',
          on ? 'bg-zinc-900' : 'bg-zinc-200',
        )}
      >
        <motion.span
          className="block h-5 w-5 rounded-full bg-white shadow"
          animate={{ x: on ? 20 : 0 }}
          transition={{ type: 'spring', stiffness: 500, damping: 32 }}
        />
      </button>
    </div>
  );
}
