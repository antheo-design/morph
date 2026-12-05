'use client';

import { useState } from 'react';
import { archiveOrder } from './actions';

export function ArchiveButton({ orderId }: { orderId: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="rounded-md bg-neutral-900 px-3 py-1 text-sm text-white"
      onClick={async () => {
        const result = await archiveOrder(orderId);
        setDone(result.ok);
      }}
    >
      {done ? 'Archived' : 'Archive'}
    </button>
  );
}
