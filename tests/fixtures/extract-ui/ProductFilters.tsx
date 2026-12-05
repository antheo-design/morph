'use client';

import { useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useAuthStore } from './auth-store';

const CATEGORIES = ['All', 'Shoes', 'Bags', 'Hats'];

interface ProductFiltersProps {
  title: string;
}

export default function ProductFilters({ title }: ProductFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const [active, setActive] = useState(searchParams.get('category') ?? 'all');

  function choose(category: string) {
    const value = category.toLowerCase();
    setActive(value);
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'all') params.delete('category');
    else params.set('category', value);
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname);
  }

  return (
    <section className="flex w-[360px] flex-col gap-3 rounded-lg bg-white p-4 font-sans text-sm text-neutral-900">
      <header className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{title}</h2>
        <button
          type="button"
          className={user ? 'rounded-md bg-neutral-100 px-3 py-1' : 'rounded-md bg-neutral-900 px-3 py-1 text-white'}
          onClick={() => (user ? logout() : router.push('/login'))}
        >
          {user ? `Sign out ${user.name}` : 'Sign in'}
        </button>
      </header>
      <div role="group" aria-label="Category" className="flex gap-2">
        {CATEGORIES.map((category) => (
          <button
            key={category}
            type="button"
            aria-pressed={active === category.toLowerCase()}
            className={active === category.toLowerCase() ? 'rounded-full bg-blue-600 px-3 py-1 text-white' : 'rounded-full bg-neutral-100 px-3 py-1'}
            onClick={() => choose(category)}
          >
            {category}
          </button>
        ))}
      </div>
    </section>
  );
}
