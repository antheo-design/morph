import { Fragment } from 'react';
import { ChevronRight, Home } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Crumb = { label: string; href?: string };

export interface BreadcrumbProps {
  items: Crumb[];
  showHome?: boolean;
  className?: string;
}

export function Breadcrumb({ items, showHome = true, className }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-zinc-500">
        {showHome && (
          <li className="flex items-center">
            <a href="/" aria-label="Home" className="rounded p-0.5 hover:text-zinc-900">
              <Home className="h-4 w-4" />
            </a>
          </li>
        )}
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <Fragment key={`${item.label}-${index}`}>
              {(showHome || index > 0) && (
                <li role="presentation" aria-hidden className="text-zinc-300">
                  <ChevronRight className="h-3.5 w-3.5" />
                </li>
              )}
              <li>
                {isLast || !item.href ? (
                  <span aria-current={isLast ? 'page' : undefined} className={cn(isLast && 'font-medium text-zinc-900')}>
                    {item.label}
                  </span>
                ) : (
                  <a href={item.href} className="transition-colors hover:text-zinc-900">
                    {item.label}
                  </a>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
