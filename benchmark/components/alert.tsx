import { useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

const styles = {
  info: { box: 'border-sky-200 bg-sky-50 text-sky-900', icon: Info, iconClass: 'text-sky-500' },
  success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-900', icon: CheckCircle2, iconClass: 'text-emerald-500' },
  warning: { box: 'border-amber-200 bg-amber-50 text-amber-900', icon: AlertTriangle, iconClass: 'text-amber-500' },
  error: { box: 'border-red-200 bg-red-50 text-red-900', icon: XCircle, iconClass: 'text-red-500' },
};

export interface AlertProps {
  variant?: keyof typeof styles;
  title: string;
  children?: ReactNode;
  dismissible?: boolean;
  onDismiss?: () => void;
}

export function Alert({ variant = 'info', title, children, dismissible = false, onDismiss }: AlertProps) {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;

  const { box, icon: Icon, iconClass } = styles[variant];

  return (
    <div role={variant === 'error' ? 'alert' : 'status'} className={cn('flex w-96 gap-3 rounded-lg border p-4', box)}>
      <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', iconClass)} aria-hidden />
      <div className="flex-1 space-y-1">
        <p className="text-sm font-semibold">{title}</p>
        {children && <div className="text-sm opacity-90">{children}</div>}
      </div>
      {dismissible && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => {
            setVisible(false);
            onDismiss?.();
          }}
          className="-m-1 h-fit rounded p-1 opacity-60 hover:bg-black/5 hover:opacity-100"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
