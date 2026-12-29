import { useState } from 'react';

const QUESTIONS = [
  { q: 'Can I change my plan later?', a: 'Yes. You can move up or down at any time, and we work out the difference.' },
  { q: 'Do you offer refunds?', a: 'Within 30 days, no questions asked.' },
  { q: 'Is my data safe?', a: 'It is encrypted on the way and where it rests.' },
];

export function FaqSection({ questions = QUESTIONS }: { questions?: typeof QUESTIONS }) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section className="mx-auto max-w-2xl px-6 py-16">
      <h2 className="text-3xl font-semibold tracking-tight">Questions, answered</h2>
      <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
        {questions.map(({ q, a }, i) => {
          const isOpen = open === i;
          return (
            <div key={q}>
              <h3>
                <button type="button" aria-expanded={isOpen} aria-controls={`faq-${i}`} onClick={() => setOpen(isOpen ? null : i)} className="flex w-full items-center justify-between py-5 text-left text-base font-medium">
                  {q}
                  <span className={`ml-4 text-slate-400 transition-transform ${isOpen ? 'rotate-45' : ''}`}>+</span>
                </button>
              </h3>
              {isOpen && (
                <div id={`faq-${i}`} className="pb-5 pr-8 text-slate-600">{a}</div>
              )}
            </div>
          );
        })}
      </div>
      <details className="mt-8 rounded-lg bg-slate-50 p-4">
        <summary className="cursor-pointer font-medium">Still stuck?</summary>
        <p className="mt-2 text-sm text-slate-600">
          Write to <a className="underline" href="mailto:help@example.com">help@example.com</a> and a person will answer.
        </p>
      </details>
    </section>
  );
}
