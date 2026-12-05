import { useId, useState } from 'react';
import { cn } from '@/lib/utils';

export type RadioOption = { value: string; label: string; description?: string };

export interface RadioGroupProps {
  name?: string;
  legend: string;
  options: RadioOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

export function RadioGroup({ name, legend, options, value, defaultValue, onValueChange }: RadioGroupProps) {
  const fallbackName = useId();
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? options[0]?.value);
  const selected = value ?? uncontrolled;

  const select = (next: string) => {
    setUncontrolled(next);
    onValueChange?.(next);
  };

  return (
    <fieldset className="w-80">
      <legend className="mb-2 text-sm font-medium text-zinc-900">{legend}</legend>
      <div className="space-y-2">
        {options.map((option) => {
          const checked = option.value === selected;
          return (
            <label
              key={option.value}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                checked ? 'border-zinc-900 bg-zinc-50' : 'border-zinc-200 hover:border-zinc-300',
              )}
            >
              <input
                type="radio"
                name={name ?? fallbackName}
                value={option.value}
                checked={checked}
                onChange={() => select(option.value)}
                className="mt-0.5 h-4 w-4 accent-zinc-900"
              />
              <span className="grid gap-0.5">
                <span className="text-sm font-medium text-zinc-900">{option.label}</span>
                {option.description && <span className="text-xs text-zinc-500">{option.description}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
