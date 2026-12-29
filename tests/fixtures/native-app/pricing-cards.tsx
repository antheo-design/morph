import { useState } from 'react';
import { cn } from '@/lib/cn';
import { Button } from '@/ui/button';

const PLANS = [
  { id: 'free', name: 'Free', monthly: 0, yearly: 0, features: ['1 project', 'Community support'] },
  { id: 'pro', name: 'Pro', monthly: 12, yearly: 10, features: ['Unlimited projects', 'Email support', 'Custom domains'], featured: true },
  { id: 'team', name: 'Team', monthly: 29, yearly: 24, features: ['Everything in Pro', 'SSO and audit log'] },
];

export function PricingCards({ onChoose }: { onChoose?: (plan: string, yearly: boolean) => void }) {
  const [yearly, setYearly] = useState(false);
  return (
    <section className="px-4 py-12">
      <h2 className="text-center text-3xl font-bold text-zinc-900">Simple pricing</h2>
      <div className="mx-auto mt-6 flex w-fit rounded-full bg-zinc-100 p-1" role="radiogroup" aria-label="Billing period">
        {[
          { label: 'Monthly', value: false },
          { label: 'Yearly', value: true },
        ].map((option) => (
          <button
            key={option.label}
            type="button"
            role="radio"
            aria-checked={yearly === option.value}
            onClick={() => setYearly(option.value)}
            className={cn('rounded-full px-4 py-1.5 text-sm font-medium transition', yearly === option.value ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500')}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="mt-10 grid gap-6 md:grid-cols-3">
        {PLANS.map((plan) => (
          <article key={plan.id} className={cn('relative flex flex-col rounded-2xl border p-6', plan.featured ? 'border-indigo-600 ring-1 ring-indigo-600' : 'border-zinc-200')}>
            {plan.featured && <span className="absolute -top-3 left-6 rounded-full bg-indigo-600 px-3 py-1 text-xs font-semibold text-white">Most popular</span>}
            <h3 className="text-lg font-semibold">{plan.name}</h3>
            <p className="mt-2 flex items-baseline gap-1">
              <span className="text-4xl font-bold tracking-tight">${yearly ? plan.yearly : plan.monthly}</span>
              <span className="text-sm text-zinc-500">/ month</span>
            </p>
            {yearly && plan.monthly > 0 && <p className="mt-1 text-xs text-emerald-600">Save ${(plan.monthly - plan.yearly) * 12} a year</p>}
            <ul className="mt-6 flex-1 space-y-2 text-sm text-zinc-600">
              {plan.features.map((feature) => (
                <li key={feature} className="flex items-start gap-2">
                  <svg viewBox="0 0 20 20" fill="currentColor" className="mt-0.5 size-4 shrink-0 text-indigo-600" aria-hidden="true">
                    <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
                  </svg>
                  {feature}
                </li>
              ))}
            </ul>
            <Button variant={plan.featured ? 'primary' : 'outline'} className="mt-8 w-full" onClick={() => onChoose?.(plan.id, yearly)}>
              Choose {plan.name}
            </Button>
          </article>
        ))}
      </div>
    </section>
  );
}
