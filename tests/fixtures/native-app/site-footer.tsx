const COLUMNS: Record<string, string[]> = {
  Product: ['Features', 'Pricing', 'Changelog'],
  Company: ['About', 'Careers'],
  Legal: ['Terms', 'Privacy'],
};

const slug = (text: string) => text.toLowerCase().replace(/\s+/g, '-');

export default function SiteFooter({ brand = 'Acme', year = 2026 }: { brand?: string; year?: number }) {
  return (
    <footer className="bg-neutral-950 text-neutral-400">
      <div className="mx-auto max-w-6xl px-6 py-12">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
          <div className="col-span-2 md:col-span-1">
            <p className="text-lg font-semibold text-white">{brand}</p>
            <p className="mt-2 text-sm">Small tools for busy teams.</p>
          </div>
          {Object.entries(COLUMNS).map(([title, links]) => (
            <div key={title}>
              <h4 className="text-sm font-semibold text-white">{title}</h4>
              <ul className="mt-3 space-y-2 text-sm">
                {links.map((link) => (
                  <li key={link}>
                    <a href={`https://example.com/${slug(link)}`} target="_blank" rel="noreferrer" className="transition hover:text-white">{link}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <hr className="my-8 border-neutral-800" />
        <small className="block text-xs">
          &copy; {year} {brand}, Inc. All rights reserved.
        </small>
      </div>
    </footer>
  );
}
