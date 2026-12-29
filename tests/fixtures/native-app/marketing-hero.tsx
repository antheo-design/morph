import { useState } from 'react';

export function MarketingHero({ onJoin }: { onJoin?: (email: string) => void }) {
  const [joined, setJoined] = useState<string | null>(null);

  return (
    <section className="relative isolate overflow-hidden bg-gradient-to-b from-indigo-50 to-white px-6 pb-16 pt-20 sm:pt-32">
      <div className="mx-auto max-w-2xl text-center">
        <a href="https://example.com/news" className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-sm leading-6 text-gray-600 ring-1 ring-gray-900/10">
          New: shared drafts <span aria-hidden="true">→</span>
        </a>
        <h1 className="mt-6 text-4xl font-bold leading-tight tracking-tight text-gray-900 sm:text-6xl">
          Notes your whole team <br className="hidden sm:inline" />
          <span className="text-indigo-600">will actually read</span>
        </h1>
        <p className="mt-6 text-lg leading-8 text-gray-600">
          Write once, share anywhere. Everything stays in one place,&nbsp;and nothing gets lost.
        </p>
        {joined ? (
          <p className="mt-10 text-base font-medium text-green-700">Thanks! We wrote to {joined}.</p>
        ) : (
          <form
            className="mt-10 flex flex-col gap-3 sm:flex-row sm:justify-center"
            onSubmit={(event) => {
              event.preventDefault();
              const email = String(new FormData(event.currentTarget).get('email'));
              setJoined(email);
              onJoin?.(email);
            }}
          >
            <label htmlFor="hero-email" className="sr-only">Email address</label>
            <input id="hero-email" name="email" type="email" required placeholder="Enter your email" className="rounded-md border border-gray-300 px-4 py-2.5 text-base" />
            <button className="rounded-md bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500">Start for free</button>
          </form>
        )}
        <ul className="mt-8 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-gray-500">
          <li>No card needed</li>
          <li>Free for 5 people</li>
        </ul>
      </div>
    </section>
  );
}
