import { forwardRef, useId, useState, type ChangeEvent, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export interface TextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'defaultValue' | 'onChange'> {
  label: string;
  value?: string;
  defaultValue?: string;
  maxLength?: number;
  onValueChange?: (value: string) => void;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, value, defaultValue = '', maxLength = 280, onValueChange, className, rows = 4, ...props }, ref) => {
    const id = useId();
    const [draft, setDraft] = useState(defaultValue);
    const text = value ?? draft;
    const remaining = maxLength - text.length;

    function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
      if (value === undefined) setDraft(event.target.value);
      onValueChange?.(event.target.value);
    }

    return (
      <div className="w-80 space-y-1.5">
        <div className="flex items-baseline justify-between">
          <label htmlFor={id} className="text-sm font-medium text-zinc-800">
            {label}
          </label>
          <span className={cn('text-xs tabular-nums', remaining < 20 ? 'text-amber-600' : 'text-zinc-400')}>
            {remaining} left
          </span>
        </div>
        <textarea
          ref={ref}
          id={id}
          rows={rows}
          value={text}
          maxLength={maxLength}
          onChange={handleChange}
          className={cn(
            'block w-full resize-none rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none',
            'placeholder:text-zinc-400 focus:border-zinc-500 focus:ring-2 focus:ring-zinc-200',
            className,
          )}
          {...props}
        />
      </div>
    );
  },
);
Textarea.displayName = 'Textarea';
