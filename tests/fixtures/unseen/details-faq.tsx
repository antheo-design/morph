const faq = [
  { q: 'What do you ship?', a: 'Coffee, tea and cups.' },
  { q: 'How long does it take?', a: 'Two to four days.' },
];

export function DetailsFaq() {
  return (
    <section className="mx-auto max-w-2xl divide-y">
      {faq.map(({ q, a }) => (
        <details key={q} className="group py-4">
          <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
            {q}
            <span className="transition group-open:rotate-180" aria-hidden="true">⌄</span>
          </summary>
          <p className="mt-3 text-gray-600">{a}</p>
        </details>
      ))}
    </section>
  );
}
