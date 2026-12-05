import { FileText, Inbox, Plus, Search, type LucideIcon } from 'lucide-react';
import { Button } from './button';

const icons: Record<'inbox' | 'search' | 'document', LucideIcon> = { inbox: Inbox, search: Search, document: FileText };

export interface EmptyStateProps {
  icon?: keyof typeof icons;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ icon = 'inbox', title, description, actionLabel, onAction }: EmptyStateProps) {
  const Icon = icons[icon];
  return (
    <div className="flex w-96 flex-col items-center rounded-xl border border-dashed border-zinc-300 px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100">
        <Icon className="h-6 w-6 text-zinc-500" />
      </div>
      <h3 className="mt-4 text-sm font-semibold text-zinc-900">{title}</h3>
      <p className="mt-1 max-w-xs text-sm text-zinc-500">{description}</p>
      {actionLabel && (
        <Button className="mt-5" size="sm" onClick={onAction}>
          <Plus className="h-4 w-4" />
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
