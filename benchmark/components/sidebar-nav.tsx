import { useState } from 'react';
import { BarChart3, ChevronDown, Folder, LayoutDashboard, Settings, Users, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const iconMap: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  projects: Folder,
  team: Users,
  reports: BarChart3,
  settings: Settings,
};

export type SidebarItem = { id: string; label: string; icon: string; badge?: number };
export type SidebarSection = { title: string; items: SidebarItem[] };

export interface SidebarNavProps {
  sections: SidebarSection[];
  activeId?: string;
  onNavigate?: (id: string) => void;
}

export function SidebarNav({ sections, activeId, onNavigate }: SidebarNavProps) {
  const [current, setCurrent] = useState(activeId);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  return (
    <aside className="w-60 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3">
      {sections.map((section) => {
        const isCollapsed = collapsed[section.title] ?? false;
        return (
          <div key={section.title} className="mb-3 last:mb-0">
            <button
              type="button"
              onClick={() => setCollapsed((c) => ({ ...c, [section.title]: !isCollapsed }))}
              className="flex w-full items-center justify-between px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-600"
            >
              {section.title}
              <ChevronDown className={cn('h-3 w-3 transition-transform', isCollapsed && '-rotate-90')} />
            </button>
            {!isCollapsed && (
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = iconMap[item.icon] ?? Folder;
                  const active = item.id === current;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          setCurrent(item.id);
                          onNavigate?.(item.id);
                        }}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors',
                          active ? 'bg-white font-medium text-zinc-900 shadow-sm ring-1 ring-zinc-200' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900',
                        )}
                      >
                        <Icon className={cn('h-4 w-4', active ? 'text-zinc-900' : 'text-zinc-400')} />
                        <span className="flex-1 text-left">{item.label}</span>
                        {item.badge ? <span className="rounded-full bg-zinc-200 px-1.5 text-[11px] font-medium text-zinc-700">{item.badge}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </aside>
  );
}
