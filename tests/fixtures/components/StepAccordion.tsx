'use client';

import { useState } from 'react';

export type StepAccordionItem = { id: string; title: string; body: string };

export interface StepAccordionProps {
  items?: StepAccordionItem[];
}

const ITEMS: StepAccordionItem[] = [
  { id: 'trial', title: 'How long is the trial?', body: 'Fourteen days, and no card is needed.' },
  { id: 'refund', title: 'Can I get a refund?', body: 'Yes, within thirty days of any charge.' },
];

/** An accordion: a click on a heading opens its panel and closes the other. */
export function StepAccordion({ items = ITEMS }: StepAccordionProps) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="w-80 divide-y divide-zinc-200 rounded-xl bg-white shadow">
      {items.map((item) => {
        const isOpen = open === item.id;
        return (
          <div key={item.id}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : item.id)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-zinc-900"
            >
              {item.title}
              <span aria-hidden="true" className={`text-zinc-400 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}>▾</span>
            </button>
            {isOpen && <p className="px-4 pb-4 text-sm text-zinc-600">{item.body}</p>}
          </div>
        );
      })}
    </div>
  );
}
