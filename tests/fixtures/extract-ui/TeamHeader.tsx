'use client';

import { useParams, useRouter } from 'next/navigation';

export function TeamHeader({ label }: { label: string }) {
  const params = useParams();
  const router = useRouter();
  const team = typeof params.team === 'string' ? params.team : 'none';
  return (
    <header className="flex gap-2 text-sm">
      <span>
        {label}: {team}
      </span>
      <button type="button" onClick={() => router.back()}>
        Back
      </button>
    </header>
  );
}
