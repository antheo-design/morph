import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'success' | 'error';
interface Toast {
  id: number;
  tone: Tone;
  text: string;
}

type Action = { type: 'add'; toast: Omit<Toast, 'id'> } | { type: 'remove'; id: number };
interface State {
  next: number;
  toasts: Toast[];
}

function reduce(state: State, action: Action): State {
  if (action.type === 'add') return { next: state.next + 1, toasts: [...state.toasts, { id: state.next, ...action.toast }] };
  return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) };
}

const ToastContext = createContext<((tone: Tone, text: string) => void) | null>(null);

function useToast() {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast needs a ToastProvider');
  return show;
}

function ToastItem({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onClose(toast.id), 4000);
    return () => clearTimeout(timer);
  }, [toast.id, onClose]);
  return (
    <div role="status" className={cn('flex items-center gap-3 rounded-lg px-4 py-3 text-sm text-white shadow-lg', toast.tone === 'success' ? 'bg-green-700' : 'bg-red-700')}>
      <span className="flex-1">{toast.text}</span>
      <button aria-label="Dismiss" onClick={() => onClose(toast.id)} className="opacity-70 hover:opacity-100">✕</button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reduce, { next: 1, toasts: [] });
  const show = useCallback((tone: Tone, text: string) => dispatch({ type: 'add', toast: { tone, text } }), []);
  const close = useCallback((id: number) => dispatch({ type: 'remove', id }), []);
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 sm:left-auto sm:w-80">
        {state.toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onClose={close} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function SaveBar() {
  const show = useToast();
  return (
    <div className="flex gap-2 p-4">
      <button className="rounded bg-black px-3 py-1.5 text-sm text-white" onClick={() => show('success', 'Changes saved')}>Save</button>
      <button className="rounded border px-3 py-1.5 text-sm" onClick={() => show('error', 'Could not publish')}>Publish</button>
    </div>
  );
}

export function ToastStack() {
  return (
    <ToastProvider>
      <SaveBar />
    </ToastProvider>
  );
}
