import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Step = { title: string; description?: string };

export interface StepperProps {
  steps: Step[];
  currentStep: number;
  onStepClick?: (index: number) => void;
}

export function Stepper({ steps, currentStep, onStepClick }: StepperProps) {
  return (
    <ol className="flex w-[440px] items-start">
      {steps.map((step, index) => {
        const state = index < currentStep ? 'complete' : index === currentStep ? 'current' : 'upcoming';
        const isLast = index === steps.length - 1;
        return (
          <li key={step.title} className={cn('relative flex flex-col items-center text-center', !isLast && 'flex-1')}>
            {!isLast && (
              <span aria-hidden className={cn('absolute left-1/2 top-4 h-0.5 w-full', index < currentStep ? 'bg-zinc-900' : 'bg-zinc-200')} />
            )}
            <button
              type="button"
              disabled={!onStepClick || state === 'upcoming'}
              onClick={() => onStepClick?.(index)}
              aria-current={state === 'current' ? 'step' : undefined}
              className={cn(
                'relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 text-sm font-semibold transition-colors',
                state === 'complete' && 'border-zinc-900 bg-zinc-900 text-white',
                state === 'current' && 'border-zinc-900 bg-white text-zinc-900',
                state === 'upcoming' && 'border-zinc-200 bg-white text-zinc-400',
              )}
            >
              {state === 'complete' ? <Check className="h-4 w-4" strokeWidth={3} /> : index + 1}
            </button>
            <span className={cn('mt-2 text-xs font-medium', state === 'upcoming' ? 'text-zinc-400' : 'text-zinc-900')}>{step.title}</span>
            {step.description && <span className="mt-0.5 max-w-[7rem] text-[11px] text-zinc-500">{step.description}</span>}
          </li>
        );
      })}
    </ol>
  );
}
