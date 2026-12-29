import { useState } from 'react';

const LINKS = [
  { href: 'https://example.com/product', label: 'Product' },
  { href: 'https://example.com/pricing', label: 'Pricing' },
  { href: 'https://example.com/docs', label: 'Docs' },
];

export default function SiteNavbar({ cta = 'Get started', onStart }: { cta?: string; onStart?: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 border-b border-gray-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 md:px-6">
        <a href="https://example.com" className="text-lg font-bold">Acme</a>
        <nav className="hidden items-center gap-8 md:flex">
          {LINKS.map((link) => (
            <a key={link.href} href={link.href} className="text-sm text-gray-600 hover:text-gray-900">{link.label}</a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <button onClick={onStart} className="hidden rounded-md bg-gray-900 px-3 py-2 text-sm text-white sm:inline-flex">{cta}</button>
          <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)} className="rounded p-2 md:hidden">
            <span className="block h-0.5 w-5 bg-gray-900" />
            <span className="mt-1 block h-0.5 w-5 bg-gray-900" />
            <span className="mt-1 block h-0.5 w-5 bg-gray-900" />
          </button>
        </div>
      </div>
      {open && (
        <nav className="border-t border-gray-100 px-4 py-2 md:hidden">
          {LINKS.map((link) => (
            <a key={link.href} href={link.href} onClick={() => setOpen(false)} className="block rounded-md px-2 py-2 text-base font-medium text-gray-700">{link.label}</a>
          ))}
          <button onClick={onStart} className="mt-2 w-full rounded-md bg-gray-900 py-2 text-white">{cta}</button>
        </nav>
      )}
    </header>
  );
}
