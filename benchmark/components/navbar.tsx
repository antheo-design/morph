import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, Menu, X } from 'lucide-react';
import { cn, initials } from '@/lib/utils';

export type NavLink = { label: string; href: string };

export interface NavbarProps {
  brand: string;
  links: NavLink[];
  activeHref?: string;
  userName: string;
  unread?: number;
}

export function Navbar({ brand, links, activeHref, userName, unread = 0 }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="w-[460px] border-b border-zinc-200 bg-white">
      <div className="flex h-14 items-center gap-6 px-4">
        <a href="/" className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-900 text-[11px] font-bold text-white">{brand[0]}</span>
          {brand}
        </a>
        <nav className="hidden flex-1 items-center gap-1 sm:flex">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              aria-current={link.href === activeHref ? 'page' : undefined}
              className={cn(
                'rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors',
                link.href === activeHref ? 'bg-zinc-100 text-zinc-900' : 'text-zinc-500 hover:text-zinc-900',
              )}
            >
              {link.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" aria-label="Notifications" className="relative rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
            <Bell className="h-5 w-5" />
            {unread > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-white" />}
          </button>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">{initials(userName)}</span>
          <button type="button" aria-label="Open menu" onClick={() => setMobileOpen((o) => !o)} className="rounded-md p-1.5 text-zinc-600 hover:bg-zinc-100 sm:hidden">
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>
      <AnimatePresence>
        {mobileOpen && (
          <motion.nav initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} className="overflow-hidden border-t border-zinc-100 sm:hidden">
            {links.map((link) => (
              <a key={link.href} href={link.href} className="block px-4 py-2 text-sm text-zinc-700 hover:bg-zinc-50">
                {link.label}
              </a>
            ))}
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
