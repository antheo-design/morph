import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ToastData = { id: string; title: string; description?: string; type?: 'success' | 'error' | 'info' };

const icons = { success: CheckCircle2, error: XCircle, info: Info };
const iconColors = { success: 'text-emerald-500', error: 'text-red-500', info: 'text-sky-500' };

function ToastItem({ toast, duration, onDismiss }: { toast: ToastData; duration: number; onDismiss: (id: string) => void }) {
  const type = toast.type ?? 'info';
  const Icon = icons[type];

  useEffect(() => {
    const timeout = setTimeout(() => onDismiss(toast.id), duration);
    return () => clearTimeout(timeout);
  }, [toast.id, duration, onDismiss]);

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 16, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 40, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
      className="pointer-events-auto flex w-80 items-start gap-3 rounded-lg border border-zinc-200 bg-white p-3.5 shadow-lg"
    >
      <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', iconColors[type])} />
      <div className="flex-1">
        <p className="text-sm font-medium text-zinc-900">{toast.title}</p>
        {toast.description && <p className="mt-0.5 text-xs text-zinc-500">{toast.description}</p>}
      </div>
      <button type="button" aria-label="Close" onClick={() => onDismiss(toast.id)} className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700">
        <X className="h-4 w-4" />
      </button>
    </motion.li>
  );
}

export interface ToasterProps {
  initialToasts?: ToastData[];
  duration?: number;
}

export function Toaster({ initialToasts = [], duration = 6000 }: ToasterProps) {
  const [toasts, setToasts] = useState<ToastData[]>(initialToasts);
  const dismiss = (id: string) => setToasts((current) => current.filter((t) => t.id !== id));

  return (
    <ol aria-live="polite" className="pointer-events-none flex flex-col gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} duration={duration} onDismiss={dismiss} />
        ))}
      </AnimatePresence>
    </ol>
  );
}
