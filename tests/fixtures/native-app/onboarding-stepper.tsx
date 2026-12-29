import { Fragment, useState } from 'react';
import { cva } from 'class-variance-authority';
import { Button } from '@/ui/button';

const dot = cva('flex size-8 items-center justify-center rounded-full border-2 text-sm font-semibold', {
  variants: {
    state: {
      done: 'border-emerald-600 bg-emerald-600 text-white',
      current: 'border-emerald-600 bg-white text-emerald-600',
      upcoming: 'border-zinc-300 bg-white text-zinc-400',
    },
  },
});

const STEPS = [
  { title: 'Account', body: 'Tell us who you are.' },
  { title: 'Workspace', body: 'Name the place your team will share.' },
  { title: 'Invite', body: 'Add the people you work with.' },
] as const;

export function OnboardingStepper({ onFinish }: { onFinish?: () => void }) {
  const [step, setStep] = useState(0);
  const finished = step === STEPS.length;
  const current = STEPS[Math.min(step, STEPS.length - 1)]!;

  const next = () => {
    if (step === STEPS.length - 1) onFinish?.();
    setStep(step + 1);
  };

  return (
    <div className="mx-auto w-full max-w-md p-6">
      <ol className="flex items-center">
        {STEPS.map(({ title }, i) => {
          const state = i < step ? 'done' : i === step ? 'current' : 'upcoming';
          return (
            <Fragment key={title}>
              {i > 0 && <li aria-hidden="true" className={`mx-2 h-0.5 flex-1 ${i <= step ? 'bg-emerald-600' : 'bg-zinc-200'}`} />}
              <li className="flex flex-col items-center gap-1" aria-current={state === 'current' ? 'step' : undefined}>
                <span className={dot({ state })}>{state === 'done' ? '✓' : i + 1}</span>
                <span className="text-xs text-zinc-600">{title}</span>
              </li>
            </Fragment>
          );
        })}
      </ol>
      <div className="mt-8 min-h-24 rounded-lg bg-zinc-50 p-4">
        {finished ? (
          <p role="status" className="font-medium text-emerald-700">All set. Welcome aboard!</p>
        ) : (
          <>
            <h2 className="text-lg font-semibold">{current.title}</h2>
            <p className="text-sm text-zinc-600">{current.body}</p>
          </>
        )}
      </div>
      {!finished && (
        <div className="mt-4 flex justify-between">
          <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={step === 0}>Back</Button>
          <Button onClick={next}>{step === STEPS.length - 1 ? 'Finish' : 'Next'}</Button>
        </div>
      )}
    </div>
  );
}
