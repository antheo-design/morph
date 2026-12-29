import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Key = 'email' | 'push' | 'digest' | 'marketing';

const ROWS: { key: Key; title: string; description: ReactNode }[] = [
  { key: 'email', title: 'Email', description: 'Mentions, replies and invites.' },
  { key: 'push', title: 'Push', description: <>Only when you are <strong>away</strong> from the app.</> },
  { key: 'digest', title: 'Weekly digest', description: 'A summary every Monday.' },
  { key: 'marketing', title: 'Product news', description: 'About once a month.' },
];

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-40', checked ? 'bg-emerald-500' : 'bg-zinc-200')}
    >
      <span className={cn('inline-block size-5 transform rounded-full bg-white shadow transition-transform', checked ? 'translate-x-5.5' : 'translate-x-0.5')} />
    </button>
  );
}

export function NotificationSettings({ onChange }: { onChange?: (values: Record<Key, boolean>) => void }) {
  const [paused, setPaused] = useState(false);
  const [values, setValues] = useState<Record<Key, boolean>>({ email: true, push: true, digest: false, marketing: false });

  const set = (key: Key, next: boolean) => {
    const after = { ...values, [key]: next };
    setValues(after);
    onChange?.(after);
  };
  const on = Object.values(values).filter(Boolean).length;

  return (
    <div className="mx-auto max-w-lg divide-y divide-zinc-200 rounded-lg border border-zinc-200 bg-white">
      <header className="flex items-center justify-between gap-4 p-4">
        <div>
          <h2 className="font-semibold text-zinc-900">Notifications</h2>
          <p className="text-sm text-zinc-500">{paused ? 'Paused for everyone' : `${on} of ${ROWS.length} on`}</p>
        </div>
        <Toggle label="Pause all" checked={paused} onChange={setPaused} />
      </header>
      {ROWS.map(({ key, title, description }) => (
        <div key={key} className="flex items-center gap-4 p-4 last:rounded-b-lg last:bg-zinc-50">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-zinc-900">{title}</p>
            <p className="truncate text-sm text-zinc-500">{description}</p>
          </div>
          <Toggle label={title} checked={!paused && values[key]} disabled={paused} onChange={(next) => set(key, next)} />
        </div>
      ))}
    </div>
  );
}
