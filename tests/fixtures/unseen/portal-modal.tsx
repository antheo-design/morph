import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function DeleteProject({ name = 'orbit', onDelete }: { name?: string; onDelete?: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [gone, setGone] = useState(false);
  const close = () => { setOpen(false); setText(''); };
  if (gone) return <p>{name} was deleted.</p>;
  return (
    <div className="p-4">
      <button className="rounded bg-red-600 px-3 py-2 text-white" onClick={() => setOpen(true)}>Delete project</button>
      <Modal open={open} onClose={close} title={`Delete ${name}?`}>
        <p className="mt-2 text-sm text-gray-600">This cannot be undone.</p>
        <input className="mt-4 w-full rounded border px-3 py-2" placeholder={`Type ${name} to confirm`} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="mt-6 flex justify-end gap-2">
          <button onClick={close}>Cancel</button>
          <button className="text-red-600 disabled:text-gray-300" disabled={text !== name} onClick={() => { close(); setGone(true); onDelete?.(name); }}>Delete forever</button>
        </div>
      </Modal>
    </div>
  );
}
