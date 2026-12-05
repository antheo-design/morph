import { forwardRef, useEffect, useId, useImperativeHandle, useRef, type InputHTMLAttributes } from 'react';
import { Check, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  description?: string;
  indeterminate?: boolean;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(({ label, description, indeterminate = false, className, ...props }, ref) => {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <div className={cn('flex items-start gap-3', className)}>
      <span className="relative mt-0.5 flex h-4 w-4 shrink-0">
        <input
          ref={inputRef}
          id={id}
          type="checkbox"
          className="peer h-4 w-4 appearance-none rounded border border-zinc-300 bg-white shadow-sm transition checked:border-zinc-900 checked:bg-zinc-900 indeterminate:border-zinc-900 indeterminate:bg-zinc-900 hover:border-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-300"
          {...props}
        />
        {indeterminate ? (
          <Minus className="pointer-events-none absolute inset-0 m-auto h-3 w-3 text-white" strokeWidth={3} />
        ) : (
          <Check className="pointer-events-none absolute inset-0 m-auto hidden h-3 w-3 text-white peer-checked:block" strokeWidth={3} />
        )}
      </span>
      <div className="grid gap-0.5 leading-none">
        <label htmlFor={id} className="text-sm font-medium text-zinc-900">
          {label}
        </label>
        {description && <p className="text-xs text-zinc-500">{description}</p>}
      </div>
    </div>
  );
});
Checkbox.displayName = 'Checkbox';
