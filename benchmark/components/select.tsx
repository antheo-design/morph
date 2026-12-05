import { forwardRef, useId, type SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export type SelectOption = { value: string; label: string; disabled?: boolean };

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: SelectOption[];
  placeholder?: string;
}

export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(({ label, options, placeholder, className, ...props }, ref) => {
  const id = useId();
  return (
    <div className="flex w-64 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-zinc-800">
        {label}
      </label>
      <div className="relative">
        <select
          ref={ref}
          id={id}
          className={cn(
            'h-9 w-full appearance-none rounded-md border border-zinc-300 bg-white pl-3 pr-9 text-sm text-zinc-900 shadow-sm outline-none',
            'hover:border-zinc-400 focus:border-zinc-500 focus:ring-2 focus:ring-zinc-200',
            className,
          )}
          {...props}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
      </div>
    </div>
  );
});
SelectField.displayName = 'SelectField';
