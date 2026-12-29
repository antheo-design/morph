import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/button';

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

function Dialog({ open, title, onClose, children, footer }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="dialog-title" className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <h2 id="dialog-title" className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-zinc-400">✕</button>
        </div>
        <div className="mt-4">{children}</div>
        {footer && <div className="mt-6 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export function ShareDialog({ url = 'https://example.com/d/8f3k', onInvite }: { url?: string; onInvite?: (people: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<string[]>([]);
  const [email, setEmail] = useState('');
  const close = () => setOpen(false);

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Share {people.length ? `(${people.length})` : null}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title="Share this document"
        footer={
          <>
            <Button variant="ghost" onClick={close}>Cancel</Button>
            <Button
              onClick={() => {
                onInvite?.(people);
                close();
              }}
            >
              Done
            </Button>
          </>
        }
      >
        <p className="text-sm text-zinc-600">
          Anyone with the link can read it: <code className="rounded bg-zinc-100 px-1 text-xs">{url}</code>
        </p>
        <div className="mt-3 flex gap-2">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" className="flex-1 rounded-md border border-zinc-300 px-3 text-sm" />
          <Button
            variant="outline"
            disabled={!email}
            onClick={() => {
              setPeople([...people, email]);
              setEmail('');
            }}
          >
            Invite
          </Button>
        </div>
        {people.length > 0 && (
          <ul className="mt-3 list-inside list-disc text-sm text-zinc-700">
            {people.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
}
