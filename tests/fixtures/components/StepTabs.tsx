'use client';

import { useState, type KeyboardEvent } from 'react';

export type StepTab = { id: string; label: string; body: string };

export interface StepTabsProps {
  tabs?: StepTab[];
}

const TABS: StepTab[] = [
  { id: 'one', label: 'Overview', body: 'Usage across every project this month.' },
  { id: 'two', label: 'Billing', body: 'Your next invoice is due on the first.' },
  { id: 'three', label: 'Members', body: 'Four people can edit this workspace.' },
];

/** Tabs: a click picks one, ArrowRight and ArrowLeft move the selection and the focus with it. */
export function StepTabs({ tabs = TABS }: StepTabsProps) {
  const [active, setActive] = useState(0);
  const current = tabs[active];

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const next = event.key === 'ArrowRight' ? (active + 1) % tabs.length : (active - 1 + tabs.length) % tabs.length;
    setActive(next);
    const buttons = event.currentTarget.querySelectorAll('button');
    buttons[next]?.focus();
  }

  return (
    <div className="w-80 rounded-xl bg-white p-4 shadow">
      <div role="tablist" onKeyDown={onKeyDown} className="flex gap-1 border-b border-zinc-200">
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={i === active}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${i === active ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-zinc-500'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <p role="tabpanel" className="pt-3 text-sm text-zinc-700">
        {current?.body}
      </p>
    </div>
  );
}
