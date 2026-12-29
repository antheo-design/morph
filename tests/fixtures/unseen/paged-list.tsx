import { useMemo, useState } from 'react';

function usePagination(total: number, perPage: number) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(page, pages);
  const range = useMemo(() => [(current - 1) * perPage, Math.min(total, current * perPage)] as const, [current, perPage, total]);
  return { page: current, pages, range, go: (p: number) => setPage(Math.min(Math.max(1, p), pages)) };
}

const cities = Array.from({ length: 13 }, (_, i) => `City ${String.fromCharCode(65 + i)}`);

export function PagedCities() {
  const [perPage, setPerPage] = useState(5);
  const { page, pages, range: [from, to], go } = usePagination(cities.length, perPage);
  return (
    <div className="p-4">
      <label>
        Per page
        <select value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); go(1); }}>
          {[5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <ul>{cities.slice(from, to).map((c) => <li key={c}>{c}</li>)}</ul>
      <p>Showing {from + 1} to {to} of {cities.length}</p>
      <nav aria-label="Pages" className="flex gap-1">
        <button disabled={page <= 1} onClick={() => go(page - 1)}>Previous</button>
        {[...Array(pages).keys()].map((i) => <button key={i} aria-current={page === i + 1 ? 'page' : undefined} className={page === i + 1 ? 'font-bold' : ''} onClick={() => go(i + 1)}>{i + 1}</button>)}
        <button disabled={page >= pages} onClick={() => go(page + 1)}>Next</button>
      </nav>
    </div>
  );
}
