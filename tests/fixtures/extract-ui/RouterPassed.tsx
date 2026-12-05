'use client';

import { useRouter } from 'next/navigation';

export function RouterPassed({ href }: { href: string }) {
  const router = useRouter();
  const go = router;
  return (
    <button type="button" onClick={() => go.push(href)}>
      Open
    </button>
  );
}
