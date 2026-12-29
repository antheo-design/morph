import type { ReactNode } from 'react';
import { Button } from '@/ui/button';

interface EmptyStateProps {
  title?: string;
  description?: string;
  icon?: ReactNode;
  onCreate?: () => void;
  onImport?: () => void;
}

function FolderIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5} {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z" />
    </svg>
  );
}

export function EmptyState({ title = 'No projects yet', description = 'Create your first project, or bring one in from somewhere else.', icon = <FolderIcon className="size-6 text-zinc-500" />, onCreate, onImport }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-zinc-300 px-6 py-16 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-zinc-100">{icon}</div>
      <h3 className="text-base font-semibold text-zinc-900">{title}</h3>
      <p className="mt-1 max-w-xs text-balance text-sm text-zinc-500">{description}</p>
      <div className="mt-6 flex gap-3">
        <Button onClick={onCreate}>
          <span aria-hidden="true">+</span> New project
        </Button>
        <Button variant="outline" onClick={onImport}>Import</Button>
      </div>
    </div>
  );
}
